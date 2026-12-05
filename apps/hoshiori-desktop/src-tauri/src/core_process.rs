//! Windows owns one Core process tree and an inherited control channel.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::Deserialize;
use std::{
    fs::{self, OpenOptions},
    io::{self, BufRead, BufReader, Write},
    mem::{size_of, zeroed},
    os::windows::{
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::CommandExt,
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc::{self, Receiver, TryRecvError},
    thread,
    time::{Duration, Instant},
};
use tauri::Url;
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_BREAKAWAY_OK,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectExtendedLimitInformation, SetInformationJobObject,
};

const PROTOCOL: &str = "hoshiori-core/1";
const STARTUP_TIMEOUT: Duration = Duration::from_secs(45);
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(7);
const POLL: Duration = Duration::from_millis(100);

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
enum CoreMessage {
    Ready { port: std::num::NonZeroU16 },
    Failed,
}

#[derive(Clone)]
pub(crate) struct Endpoint {
    pub(crate) url: Url,
    pub(crate) secret: String,
}

fn previous_log_path(log_path: &Path) -> PathBuf {
    let stem = log_path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("core");
    let ext = log_path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("log");
    log_path.with_file_name(format!("{stem}.prev.{ext}"))
}

fn rotate_log(log_path: &Path) -> io::Result<()> {
    if let Ok(meta) = fs::metadata(log_path) {
        if meta.len() > 0 {
            let prev = previous_log_path(log_path);
            let _ = fs::remove_file(&prev);
            let _ = fs::rename(log_path, &prev);
        }
    }
    if log_path.exists() {
        let _ = fs::remove_file(log_path);
    }
    Ok(())
}

fn create_job() -> io::Result<OwnedHandle> {
    // The handle is non-inheritable and has a single owner. Closing it reaps descendants.
    unsafe {
        let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(handle);
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
        // Allow explicitly detached services (e.g. external OneBot protocol bridges) to break away
        // while keeping Core and its normal worker subprocesses reaped when the job closes.
        limits.BasicLimitInformation.LimitFlags =
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
        if SetInformationJobObject(
            handle,
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(job)
    }
}

fn read_status(
    input: impl io::Read,
    mut log: std::fs::File,
    status: mpsc::SyncSender<io::Result<CoreMessage>>,
) {
    let mut reader = BufReader::new(input);
    let mut line = Vec::new();
    let mut remaining = 1024 * 1024;
    while let Ok(count) = reader.read_until(b'\n', &mut line) {
        if count == 0 {
            break;
        }
        if let Some(message) = line.strip_prefix(b"hoshiori-core/1 ") {
            let message = serde_json::from_slice(message).map_err(io::Error::other);
            // One startup result is sufficient. Keep draining plugin output while Core runs.
            let _ = status.try_send(message);
        } else if remaining > 0 {
            let size = remaining.min(line.len());
            let _ = log.write_all(&line[..size]);
            remaining -= size;
        }
        line.clear();
    }
}

/// Boot a Core, publish its endpoint once, and wait until the owner requests exit.
pub(crate) fn supervise(
    node: &Path,
    script: Option<&Path>,
    cwd: &Path,
    log_path: &Path,
    stop: Receiver<()>,
    ready: impl FnOnce(Endpoint) -> io::Result<()>,
) -> io::Result<()> {
    let job = create_job()?;
    rotate_log(log_path)?;
    let log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path)?;
    let mut secret = [0; 32];
    getrandom::fill(&mut secret).map_err(|error| io::Error::other(error.to_string()))?;
    let mut address = [0; 3];
    getrandom::fill(&mut address).map_err(|error| io::Error::other(error.to_string()))?;
    let host = format!(
        "127.{}.{}.{}",
        1 + u16::from(address[0]) % 254,
        1 + u16::from(address[1]) % 254,
        1 + u16::from(address[2]) % 254
    );
    let secret = URL_SAFE_NO_PAD.encode(secret);
    let mut cmd = Command::new(node);
    if let Some(script) = script {
        cmd.arg(script);
    }
    let mut child = cmd
        .current_dir(cwd)
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(log.try_clone()?)
        .spawn()?;
    // Until the start message, Core waits on stdin and cannot start any application plugins.
    if unsafe { AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) } == 0 {
        let error = io::Error::last_os_error();
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    let mut control = child.stdin.take().expect("piped Core stdin");
    let output = child.stdout.take().expect("piped Core stdout");
    let (status, messages) = mpsc::sync_channel(1);
    thread::spawn(move || read_status(output, log, status));
    writeln!(
        control,
        "{}",
        serde_json::json!({ "protocol": PROTOCOL, "type": "start", "secret": secret, "host": host })
    )?;
    let result = (|| {
        let expires = Instant::now() + STARTUP_TIMEOUT;
        let mut ready = Some(ready);
        loop {
            match stop.recv_timeout(POLL) {
                Ok(()) | Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(()),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
            if let Some(exit) = child.try_wait()? {
                return Err(io::Error::other(format!("Core exited ({exit})")));
            }
            if let Some(publish) = ready.take() {
                match messages.try_recv() {
                    Ok(Ok(CoreMessage::Ready { port })) => {
                        let url = Url::parse(&format!("http://{host}:{port}/"))
                            .expect("valid loopback URL");
                        publish(Endpoint {
                            url,
                            secret: secret.clone(),
                        })?;
                    }
                    Ok(Ok(CoreMessage::Failed)) => {
                        return Err(io::Error::other("Core reported startup failure"));
                    }
                    Ok(Err(error)) => return Err(error),
                    Err(TryRecvError::Disconnected) => {
                        return Err(io::Error::other("Core closed its status pipe"));
                    }
                    Err(TryRecvError::Empty) if Instant::now() < expires => ready = Some(publish),
                    Err(TryRecvError::Empty) => {
                        return Err(io::Error::new(
                            io::ErrorKind::TimedOut,
                            "Core startup timed out",
                        ));
                    }
                }
            }
        }
    })();
    let _ = writeln!(
        control,
        "{{\"protocol\":\"{PROTOCOL}\",\"type\":\"shutdown\"}}"
    );
    drop(control);
    let expires = Instant::now() + SHUTDOWN_TIMEOUT;
    while child.try_wait()?.is_none() && Instant::now() < expires {
        thread::sleep(POLL);
    }
    drop(job);
    child.wait()?;
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn rotate_log_preserves_previous_non_empty_session() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("hoshiori-log-rotate-{nonce}"));
        fs::create_dir_all(&dir).unwrap();
        let current = dir.join("core.log");
        let prev = previous_log_path(&current);

        // First boot with no existing log succeeds cleanly.
        rotate_log(&current).unwrap();
        assert!(!current.exists());
        assert!(!prev.exists());

        // Non-empty log rotates to core.prev.log.
        fs::write(&current, b"first crash\n").unwrap();
        rotate_log(&current).unwrap();
        assert!(!current.exists());
        assert_eq!(fs::read_to_string(&prev).unwrap(), "first crash\n");

        // Subsequent non-empty log replaces core.prev.log.
        fs::write(&current, b"second crash\n").unwrap();
        rotate_log(&current).unwrap();
        assert!(!current.exists());
        assert_eq!(fs::read_to_string(&prev).unwrap(), "second crash\n");

        let _ = fs::remove_dir_all(&dir);
    }
}
