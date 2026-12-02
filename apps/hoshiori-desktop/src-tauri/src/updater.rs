//! Lightweight release check against GitHub Releases using Windows system curl.
use serde::Deserialize;
use std::{
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Command, Stdio},
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const RELEASES_API: &str =
    "https://api.github.com/repos/ShiroasabaMio/Hoshiori-Harness/releases/latest";
const ALLOWED_RELEASE_PREFIX: &str =
    "https://github.com/ShiroasabaMio/Hoshiori-Harness/releases/";

#[derive(Deserialize)]
struct ReleasePayload {
    tag_name: String,
    html_url: String,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum UpdateOutcome {
    Available { latest: String, url: String },
    UpToDate { current: String },
    NoReleaseYet { current: String },
    Failed(String),
}

fn parse_semver(raw: &str) -> Option<(Vec<u64>, bool)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let (core, is_prerelease) = match trimmed.split_once('-') {
        Some((head, _)) => (head, true),
        None => (trimmed, false),
    };
    let core = core.split('+').next().unwrap_or(core);
    let mut parts = Vec::new();
    for segment in core.split('.') {
        parts.push(segment.parse::<u64>().ok()?);
    }
    if parts.is_empty() {
        return None;
    }
    Some((parts, is_prerelease))
}

pub(crate) fn is_newer_version(current: &str, latest: &str) -> bool {
    let (Some((cur, cur_pre)), Some((lat, lat_pre))) =
        (parse_semver(current), parse_semver(latest))
    else {
        return false;
    };
    let max_len = cur.len().max(lat.len());
    for i in 0..max_len {
        let c = *cur.get(i).unwrap_or(&0);
        let l = *lat.get(i).unwrap_or(&0);
        if l != c {
            return l > c;
        }
    }
    // Equal numeric core: stable release is newer than pre-release.
    cur_pre && !lat_pre
}

fn system_tool(name: &str) -> Option<PathBuf> {
    std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .map(|root| root.join("System32").join(name))
}

pub(crate) fn open_release_url(url: &str) {
    if !url.starts_with(ALLOWED_RELEASE_PREFIX) {
        return;
    }
    if let Some(explorer) = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .map(|root| root.join("explorer.exe"))
    {
        let _ = Command::new(explorer).arg(url).spawn();
    }
}

pub(crate) fn check_for_updates(current_version: &str) -> UpdateOutcome {
    let Some(curl) = system_tool("curl.exe") else {
        return UpdateOutcome::Failed("System curl.exe not found".into());
    };
    let user_agent = format!("Hoshiori/{current_version}");
    let output = match Command::new(curl)
        .args([
            "-sSL",
            "--max-time",
            "10",
            "-H",
            "Accept: application/vnd.github+json",
            "-H",
            &format!("User-Agent: {user_agent}"),
            "-w",
            "\n%{http_code}",
            RELEASES_API,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .output()
    {
        Ok(output) => output,
        Err(error) => return UpdateOutcome::Failed(error.to_string()),
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return UpdateOutcome::Failed(format!("curl failed: {}", stderr.trim()));
    }

    let text = String::from_utf8_lossy(&output.stdout);
    let Some((body, status_line)) = text.trim_end().rsplit_once('\n') else {
        return UpdateOutcome::Failed("Unexpected update response".into());
    };
    match status_line.trim() {
        "404" => return UpdateOutcome::NoReleaseYet {
            current: current_version.to_string(),
        },
        "200" => {}
        code => return UpdateOutcome::Failed(format!("GitHub API returned HTTP {code}")),
    }

    let release: ReleasePayload = match serde_json::from_str(body) {
        Ok(payload) => payload,
        Err(error) => return UpdateOutcome::Failed(format!("Invalid release JSON: {error}")),
    };

    if !release.html_url.starts_with(ALLOWED_RELEASE_PREFIX) {
        return UpdateOutcome::Failed("Unexpected release URL".into());
    }

    if is_newer_version(current_version, &release.tag_name) {
        UpdateOutcome::Available {
            latest: release.tag_name,
            url: release.html_url,
        }
    } else {
        UpdateOutcome::UpToDate {
            current: current_version.to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_handles_prefixes_and_prereleases() {
        assert!(is_newer_version("0.1.2", "v0.1.3"));
        assert!(is_newer_version("0.1.2", "0.2.0"));
        assert!(is_newer_version("0.1.2-alpha.1", "0.1.2"));
        assert!(!is_newer_version("0.1.2", "v0.1.2"));
        assert!(!is_newer_version("0.1.2", "0.1.1"));
        assert!(!is_newer_version("0.1.2", "0.1.2-beta.1"));
        assert!(!is_newer_version("0.1.2", "invalid"));
    }
}
