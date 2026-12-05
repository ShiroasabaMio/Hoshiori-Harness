#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod core_process;
mod updater;
mod webview;

use std::{
    io,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
};
use tauri::{
    AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::NewWindowResponse,
};
use tauri_plugin_notification::NotificationExt;

const MAIN: &str = "main";

enum SupervisorCommand {
    Restart,
    Quit,
}

struct Desktop {
    commands: mpsc::Sender<SupervisorCommand>,
    current_stop: Mutex<Option<mpsc::Sender<()>>>,
    allowed: Arc<Mutex<Option<Url>>>,
    auth: Arc<webview::AuthState>,
    checking_update: AtomicBool,
    quitting: AtomicBool,
    stopped: AtomicBool,
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn show_shell_page(app: &AppHandle, page: &str) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    let url = Url::parse(&format!("http://tauri.localhost/{page}")).expect("valid shell URL");
    let _ = window.navigate(url);
}

fn notify(app: &AppHandle, body: &str) {
    if let Err(error) = app
        .notification()
        .builder()
        .title("Hoshiori")
        .body(body)
        .show()
    {
        eprintln!("Windows notification failed: {error}");
    }
}

fn fail(app: &AppHandle) {
    let state = app.state::<Desktop>();
    if state.quitting.load(Ordering::Acquire) {
        return;
    }
    *state.allowed.lock().expect("navigation state") = None;
    state.auth.clear();
    show_shell_page(app, "failure.html");
    notify(
        app,
        "Hoshiori Core 已停止。可从系统托盘点击「重启 Hoshiori Core」，或打开诊断日志目录。",
    );
}

fn stop_current_core(state: &Desktop) {
    if let Some(stop) = state.current_stop.lock().expect("core stop handle").take() {
        let _ = stop.send(());
    }
}

fn restart_core(app: &AppHandle) {
    let state = app.state::<Desktop>();
    if state.quitting.load(Ordering::Acquire) {
        return;
    }
    *state.allowed.lock().expect("navigation state") = None;
    state.auth.clear();
    show_shell_page(app, "index.html");
    show(app);
    let _ = state.commands.send(SupervisorCommand::Restart);
    stop_current_core(&state);
}

fn check_updates(app: &AppHandle) {
    let state = app.state::<Desktop>();
    if state.checking_update.swap(true, Ordering::AcqRel) {
        return;
    }
    let app = app.clone();
    let current = app.package_info().version.to_string();
    thread::spawn(move || {
        let outcome = updater::check_for_updates(&current);
        let ui = app.clone();
        let _ = app.run_on_main_thread(move || {
            ui.state::<Desktop>()
                .checking_update
                .store(false, Ordering::Release);
            match outcome {
                updater::UpdateOutcome::Available { latest, url } => {
                    notify(
                        &ui,
                        &format!("发现新版本 {latest}（当前 v{current}），正在打开下载页面…"),
                    );
                    updater::open_release_url(&url);
                }
                updater::UpdateOutcome::UpToDate { current } => {
                    notify(&ui, &format!("当前已是最新版本（v{current}）。"));
                }
                updater::UpdateOutcome::NoReleaseYet { current } => {
                    notify(
                        &ui,
                        &format!("当前版本 v{current}，暂未检测到已发布的更新包。"),
                    );
                }
                updater::UpdateOutcome::Failed(reason) => {
                    eprintln!("Update check failed: {reason}");
                    notify(&ui, "检查更新失败，请检查网络连接后重试。");
                }
            }
        });
    });
}

fn quit(app: &AppHandle) {
    let state = app.state::<Desktop>();
    state.quitting.store(true, Ordering::Release);
    let _ = state.commands.send(SupervisorCommand::Quit);
    stop_current_core(&state);
    if state.stopped.load(Ordering::Acquire) {
        app.exit(0);
    }
}

fn runtime(app: &AppHandle) -> tauri::Result<(PathBuf, Option<PathBuf>, PathBuf)> {
    if !tauri::is_dev() {
        let root = app.path().resource_dir()?.join("runtime");
        let sea = root.join("hoshiori-core.exe");
        if sea.is_file() {
            return Ok((sea, None, app.path().home_dir()?));
        }
        return Ok((
            root.join("node.exe"),
            Some(root.join("core.mjs")),
            app.path().home_dir()?,
        ));
    }
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let app_dir = root.parent().expect("desktop app dir").to_path_buf();
    let node = std::env::var_os("HOSHIORI_DEV_NODE")
        .map(PathBuf::from)
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                "Launch with pnpm run dev:desktop or pnpm run start:desktop",
            )
        })?;
    if !node.is_absolute() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "HOSHIORI_DEV_NODE must be absolute",
        )
        .into());
    }
    let cwd = app_dir.join("../..").canonicalize()?;
    Ok((node, Some(app_dir.join("core.mjs")), cwd))
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let (commands, command_rx) = mpsc::channel();
    let allowed = Arc::new(Mutex::new(None::<Url>));
    let auth = Arc::new(webview::AuthState::default());
    app.manage(Desktop {
        commands,
        current_stop: Mutex::new(None),
        allowed: Arc::clone(&allowed),
        auth: Arc::clone(&auth),
        checking_update: AtomicBool::new(false),
        quitting: AtomicBool::new(false),
        stopped: AtomicBool::new(false),
    });
    let log_dir = app.path().app_log_dir()?;
    std::fs::create_dir_all(&log_dir)?;
    let log_file = log_dir.join("core.log");
    let log_menu_dir = log_dir.clone();
    let open = MenuItem::with_id(app, "open", "打开 Hoshiori", true, None::<&str>)?;
    let restart = MenuItem::with_id(app, "restart", "重启 Hoshiori Core", true, None::<&str>)?;
    let update = MenuItem::with_id(app, "update", "检查更新", true, None::<&str>)?;
    let test = MenuItem::with_id(app, "notify", "发送测试通知", true, None::<&str>)?;
    let logs = MenuItem::with_id(app, "logs", "打开日志目录", true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "quit", "退出 Hoshiori", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &restart, &update, &test, &logs, &exit])?;
    TrayIconBuilder::with_id("hoshiori")
        .icon(
            app.default_window_icon()
                .expect("bundled Hoshiori icon")
                .clone(),
        )
        .tooltip("Hoshiori")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show(tray.app_handle());
            }
        })
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "open" => show(app),
            "restart" => restart_core(app),
            "update" => check_updates(app),
            "notify" => notify(app, "Hoshiori 可以发送 Windows 通知。"),
            "logs" => {
                let explorer = std::env::var_os("SystemRoot")
                    .map(PathBuf::from)
                    .map(|root| root.join("explorer.exe"));
                if let Some(explorer) = explorer {
                    let _ = std::process::Command::new(explorer)
                        .arg(&log_menu_dir)
                        .spawn();
                }
            }
            "quit" => quit(app),
            _ => {}
        })
        .build(app)?;

    let navigation = Arc::clone(&allowed);
    let window = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("index.html".into()))
        .title("Hoshiori")
        .inner_size(1260.0, 850.0)
        .min_inner_size(640.0, 480.0)
        .incognito(true)
        .drag_and_drop(false)
        .initialization_script("Object.defineProperty(window, '__HOSHIORI_DESKTOP__', { value: true });")
        .devtools(tauri::is_dev())
        .on_navigation(move |url| {
            if url.scheme() != "http" {
                return false;
            }
            if url.host_str() == Some("tauri.localhost")
                && url.port().is_none()
                && matches!(url.path(), "/" | "/index.html" | "/failure.html")
            {
                return true;
            }
            navigation
                .lock()
                .expect("navigation state")
                .as_ref()
                .is_some_and(|core| webview::matches_core(url, core))
        })
        .on_new_window(|url, _| {
            let is_https = url.scheme() == "https";
            let is_loopback_http = url.scheme() == "http"
                && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
            if is_https || is_loopback_http {
                let _ = std::process::Command::new("rundll32.exe")
                    .args(["url.dll,FileProtocolHandler", url.as_str()])
                    .spawn();
            }
            NewWindowResponse::Deny
        })
        .build()?;
    let close_window = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = close_window.hide();
        }
    });

    let app = app.handle().clone();
    thread::spawn(move || {
        loop {
            if app.state::<Desktop>().quitting.load(Ordering::Acquire) {
                break;
            }
            let (stop_tx, stop_rx) = mpsc::channel();
            *app.state::<Desktop>()
                .current_stop
                .lock()
                .expect("core stop handle") = Some(stop_tx);
            // Re-check after publishing stop_tx so a concurrent tray quit cannot be missed.
            if app.state::<Desktop>().quitting.load(Ordering::Acquire) {
                *app.state::<Desktop>()
                    .current_stop
                    .lock()
                    .expect("core stop handle") = None;
                break;
            }

            let result = runtime(&app)
                .map_err(io::Error::other)
                .and_then(|(node, script, cwd)| {
                    core_process::supervise(
                        &node,
                        script.as_deref(),
                        &cwd,
                        &log_file,
                        stop_rx,
                        |endpoint| {
                        let app = app.clone();
                        let ui = app.clone();
                        let window = window.clone();
                        let allowed = Arc::clone(&allowed);
                        let auth = Arc::clone(&auth);
                        app.run_on_main_thread(move || {
                            if ui.state::<Desktop>().quitting.load(Ordering::Acquire) {
                                return;
                            }
                            *allowed.lock().expect("navigation state") = Some(endpoint.url.clone());
                            let ui_error = ui.clone();
                            let target = window.clone();
                            let result = window.with_webview(move |view| {
                                let result = auth
                                    .authenticate(view, endpoint.url.clone(), endpoint.secret)
                                    .map_err(io::Error::other)
                                    .and_then(|()| {
                                        target.navigate(endpoint.url).map_err(io::Error::other)
                                    });
                                if let Err(error) = result {
                                    eprintln!("Core WebView initialization failed: {error}");
                                    stop_current_core(&ui_error.state::<Desktop>());
                                    fail(&ui_error);
                                }
                            });
                            if let Err(error) = result {
                                eprintln!("Core WebView dispatch failed: {error}");
                                stop_current_core(&ui.state::<Desktop>());
                                fail(&ui);
                            }
                        })
                        .map_err(io::Error::other)
                    })
                });

            *app.state::<Desktop>()
                .current_stop
                .lock()
                .expect("core stop handle") = None;

            let mut restart_requested = false;
            let mut quit_requested = app.state::<Desktop>().quitting.load(Ordering::Acquire);
            while let Ok(command) = command_rx.try_recv() {
                match command {
                    SupervisorCommand::Restart => restart_requested = true,
                    SupervisorCommand::Quit => quit_requested = true,
                }
            }
            if quit_requested {
                break;
            }
            if restart_requested {
                continue;
            }

            if let Err(error) = &result {
                eprintln!("{error}");
                if let Ok(mut log) = std::fs::OpenOptions::new()
                    .append(true)
                    .create(true)
                    .open(&log_file)
                {
                    use std::io::Write;
                    let _ = writeln!(log, "Hoshiori: {error}");
                }
                let ui = app.clone();
                let _ = app.run_on_main_thread(move || fail(&ui));
            }

            // Wait for user-initiated restart or application exit.
            match command_rx.recv() {
                Ok(SupervisorCommand::Restart) => continue,
                Ok(SupervisorCommand::Quit) | Err(_) => break,
            }
        }

        let ui = app.clone();
        let _ = app.run_on_main_thread(move || {
            let state = ui.state::<Desktop>();
            state.stopped.store(true, Ordering::Release);
            if state.quitting.load(Ordering::Acquire) {
                ui.exit(0);
            }
        });
    });
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_notification::init())
        .setup(setup)
        .build(tauri::generate_context!())
        .expect("initialize Hoshiori desktop")
        .run(|app, event| {
            if let RunEvent::ExitRequested { api, .. } = event {
                let state = app.state::<Desktop>();
                if !state.stopped.load(Ordering::Acquire) {
                    api.prevent_exit();
                    quit(app);
                }
            }
        });
}
