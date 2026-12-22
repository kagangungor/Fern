use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{UpdaterBuilder, UpdaterExt};

/// Minimum time between background update checks. Manual checks bypass this.
const CHECK_INTERVAL_SECS: i64 = 3 * 60 * 60;
/// Upper bound of the per-check jitter added to periodic checks so clients don't align.
const PERIODIC_JITTER_MAX_SECS: u64 = 5 * 60;
/// Network timeout for a single manifest request (allows TCP SYN retries on slow routes).
const CHECK_TIMEOUT_SECS: u64 = 60;
/// A release must be at least this old before auto-update installs it, so a
/// broken release cannot reach everyone within minutes of being published.
const MIN_AUTO_INSTALL_AGE_SECS: i64 = 24 * 60 * 60;
/// Minimum time before auto-install retries a version whose installer was already launched.
const AUTO_INSTALL_RETRY_SECS: i64 = 24 * 60 * 60;
/// A download that receives nothing for this long is given up on.
const DOWNLOAD_STALL_SECS: u64 = 60;
const STATE_FILE: &str = "update-state.json";
const RELEASES_API: &str = "https://api.github.com/repos/kagangungor/Fern/releases?per_page=10";
const RELEASES_PAGE: &str = "https://github.com/kagangungor/Fern/releases/latest";

/// Serializes manifest requests so concurrent callers share a single network hit.
static CHECK_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static UPDATE_BUSY: AtomicBool = AtomicBool::new(false);
static LAST_CHECK: Mutex<Option<UpdateCheckResult>> = Mutex::new(None);

#[derive(Clone, Default, Serialize)]
pub struct UpdateCheckResult {
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
}

#[derive(Default, Serialize, Deserialize)]
struct PersistedUpdateState {
    last_check: i64,
    app_version: String,
    version: String,
    date: String,
    #[serde(default)]
    channel: String,
    #[serde(default)]
    last_install_attempt: i64,
    #[serde(default)]
    last_install_version: String,
}

fn prerelease_channel(app: &AppHandle) -> bool {
    crate::utils::get_setting_str(app, "fern-update-channel").as_deref() == Some("prerelease")
}

fn channel_name(app: &AppHandle) -> &'static str {
    if prerelease_channel(app) { "prerelease" } else { "stable" }
}

/// Manifest of the newest release, pre-releases included (GitHub's `latest` skips them).
async fn newest_release_manifest() -> Option<tauri::Url> {
    let client = reqwest::Client::builder()
        .user_agent("Fern")
        .timeout(Duration::from_secs(CHECK_TIMEOUT_SECS))
        .build()
        .ok()?;
    let body = client.get(RELEASES_API).send().await.ok()?.text().await.ok()?;
    let releases: Vec<serde_json::Value> = serde_json::from_str(&body).ok()?;
    releases
        .iter()
        .filter(|release| release["draft"] != true)
        .find_map(|release| {
            release["assets"].as_array()?.iter().find_map(|asset| {
                (asset["name"] == "latest.json")
                    .then(|| asset["browser_download_url"].as_str())
                    .flatten()
                    .and_then(|url| url.parse().ok())
            })
        })
}

/// Updater for the chosen channel, falling back to stable if the release list cannot be read.
async fn channel_updater(app: &AppHandle) -> UpdaterBuilder {
    let builder = app.updater_builder();
    if !prerelease_channel(app) {
        return builder;
    }
    match newest_release_manifest().await {
        Some(url) => builder.endpoints(vec![url]).unwrap_or_else(|_| app.updater_builder()),
        None => builder,
    }
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn state_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join(STATE_FILE))
}

fn read_state(app: &AppHandle) -> PersistedUpdateState {
    state_path(app)
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|content| serde_json::from_str(&content).ok())
        .unwrap_or_default()
}

fn write_state(app: &AppHandle, state: &PersistedUpdateState) {
    if let Some(path) = state_path(app) {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(content) = serde_json::to_string(state) {
            let _ = std::fs::write(path, content);
        }
    }
}

fn result_from_state(state: &PersistedUpdateState) -> UpdateCheckResult {
    if state.version.is_empty() {
        return UpdateCheckResult::default();
    }
    UpdateCheckResult {
        available: true,
        version: Some(state.version.clone()),
        date: (!state.date.is_empty()).then(|| state.date.clone()),
        body: None,
    }
}

/// Returns a cached result only when the last check is recent and was made
/// against the version currently running (so updating invalidates the cache).
fn cached_result(app: &AppHandle) -> Option<UpdateCheckResult> {
    let state = read_state(app);
    if state.last_check == 0 || now_secs() - state.last_check >= CHECK_INTERVAL_SECS {
        return None;
    }
    if state.app_version != app.package_info().version.to_string() || state.channel != channel_name(app) {
        return None;
    }
    Some(result_from_state(&state))
}

pub fn release_is_old_enough(result: &UpdateCheckResult) -> bool {
    match result.date.as_deref().and_then(parse_rfc3339_utc) {
        Some(published) => now_secs() - published >= MIN_AUTO_INSTALL_AGE_SECS,
        None => false,
    }
}

/// Checks for an update at most once per `CHECK_INTERVAL_SECS` unless `force`
/// is set. Development builds skip the automatic network check because their
/// version never tracks releases; manual checks still work.
pub async fn check(app: &AppHandle, force: bool) -> Result<UpdateCheckResult, String> {
    if !force {
        if let Some(cached) = cached_result(app) {
            return Ok(cached);
        }
        #[cfg(debug_assertions)]
        {
            return Ok(UpdateCheckResult::default());
        }
    }

    let _guard = CHECK_LOCK.lock().await;

    // Another caller may have completed a check while we waited for the lock.
    if !force {
        if let Some(cached) = cached_result(app) {
            return Ok(cached);
        }
    }

    let updater = channel_updater(app).await.build().map_err(|e| e.to_string())?;
    let update = tokio::time::timeout(Duration::from_secs(CHECK_TIMEOUT_SECS), updater.check())
        .await
        .map_err(|_| "update check timed out".to_string())?
        .map_err(|e| e.to_string())?;

    let result = match &update {
        Some(update) => UpdateCheckResult {
            available: true,
            version: Some(update.version.clone()),
            date: update
                .raw_json
                .get("pub_date")
                .and_then(|value| value.as_str())
                .map(str::to_string),
            body: update.body.clone(),
        },
        None => UpdateCheckResult::default(),
    };

    let prev = read_state(app);
    write_state(
        app,
        &PersistedUpdateState {
            last_check: now_secs(),
            app_version: app.package_info().version.to_string(),
            version: result.version.clone().unwrap_or_default(),
            date: result.date.clone().unwrap_or_default(),
            channel: channel_name(app).to_string(),
            last_install_attempt: prev.last_install_attempt,
            last_install_version: prev.last_install_version,
        },
    );
    if let Ok(mut cached) = LAST_CHECK.lock() {
        *cached = Some(result.clone());
    }
    Ok(result)
}

/// Downloads and installs the available update. On Windows the updater plugin
/// launches the NSIS installer and terminates this process, which then
/// relaunches the app; on other platforms this returns after restarting.
pub async fn install(app: &AppHandle) -> Result<(), String> {
    if !is_installed_copy() {
        crate::diagnostics::log("update: this copy is not installed (portable or development build), opening the release page instead of running the installer");
        let _ = tauri_plugin_opener::open_url(RELEASES_PAGE, None::<&str>);
        let _ = app.emit("auto-update-status", serde_json::json!({ "status": "done" }));
        return Ok(());
    }
    if UPDATE_BUSY.swap(true, Ordering::SeqCst) {
        return Err("an update is already in progress".to_string());
    }
    let result = install_inner(app).await;
    UPDATE_BUSY.store(false, Ordering::SeqCst);
    if let Err(e) = &result {
        crate::diagnostics::log(&format!("update install failed: {e}"));
    }
    result
}

fn is_installed_dir(dir: Option<&std::path::Path>) -> bool {
    dir.is_some_and(|d| crate::uninstall_registry::install_scope(d).is_some())
}

fn is_installed_copy() -> bool {
    let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from));
    is_installed_dir(exe_dir.as_deref())
}

fn installer_scope_args() -> Vec<String> {
    let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)) else { return Vec::new() };
    let Some(all_users) = crate::uninstall_registry::install_scope(&dir) else { return Vec::new() };
    vec![
        if all_users { "/ALLUSERS" } else { "/CURRENTUSER" }.to_string(),
        format!("/D={}", dir.display()),
    ]
}

fn install_needs_unavailable_elevation() -> bool {
    let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)) else { return false };
    crate::uninstall_registry::install_scope(&dir) == Some(true) && !crate::native_uninstall::is_elevated()
}

/// Runs `work` until it finishes, or returns `None` once `progress` stands still for `limit`.
async fn until_stalled<T>(work: impl std::future::Future<Output = T>, progress: &AtomicU64, limit: Duration) -> Option<T> {
    let mut work = std::pin::pin!(work);
    let mut seen = progress.load(Ordering::Relaxed);
    loop {
        if let Ok(done) = tokio::time::timeout(limit, work.as_mut()).await {
            return Some(done);
        }
        let now = progress.load(Ordering::Relaxed);
        if now == seen {
            return None;
        }
        seen = now;
    }
}

async fn install_inner(app: &AppHandle) -> Result<(), String> {
    // Hold the check lock so a concurrent check cannot mutate state mid-install.
    let _guard = CHECK_LOCK.lock().await;

    let hook_handle = app.clone();
    let updater = channel_updater(app)
        .await
        .installer_args(installer_scope_args())
        .on_before_exit(move || {
            crate::state::SHUTTING_DOWN.store(true, Ordering::SeqCst);
            crate::commands::unregister_all_appbars(&hook_handle);
            crate::utils::set_taskbar_visibility(true, true);
            crate::state::NATIVE_TASKBAR_HIDDEN.store(false, Ordering::Relaxed);
            let _ = hook_handle.emit("auto-update-status", serde_json::json!({ "status": "installing" }));
            hook_handle.cleanup_before_exit();
        })
        .build()
        .map_err(|e| e.to_string())?;

    let update = tokio::time::timeout(Duration::from_secs(CHECK_TIMEOUT_SECS), updater.check())
        .await
        .map_err(|_| "update check timed out".to_string())?
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no update available".to_string())?;

    let _ = app.emit("auto-update-status", serde_json::json!({ "status": "downloading", "progress": 0 }));

    let progress_handle = app.clone();
    let downloaded = Arc::new(AtomicU64::new(0));
    let downloaded_cb = downloaded.clone();
    let download = update
        .download(
            move |chunk_len, total| {
                let current = downloaded_cb.fetch_add(chunk_len as u64, Ordering::Relaxed) + chunk_len as u64;
                if let Some(total) = total {
                    if total > 0 {
                        let progress = (current.saturating_mul(100) / total) as u32;
                        let _ = progress_handle.emit(
                            "auto-update-status",
                            serde_json::json!({ "status": "downloading", "progress": progress }),
                        );
                    }
                }
            },
            || {},
        );
    let installer = until_stalled(download, &downloaded, Duration::from_secs(DOWNLOAD_STALL_SECS))
        .await
        .ok_or("the update download stalled")?
        .map_err(|e| e.to_string())?;

    // Recorded only now, so a failed download can be retried on the next start.
    let mut state = read_state(app);
    state.last_install_attempt = now_secs();
    state.last_install_version = update.version.clone();
    write_state(app, &state);

    update.install(installer).map_err(|e| e.to_string())?;

    // Windows: `install` launches the installer and exits inside
    // the plugin, so this is only reached on other platforms.
    #[cfg(not(windows))]
    {
        let _ = app.emit("auto-update-status", serde_json::json!({ "status": "done" }));
        app.restart()
    }

    #[cfg(windows)]
    Ok(())
}

fn next_periodic_delay(seed: u64) -> Duration {
    let jitter = seed % PERIODIC_JITTER_MAX_SECS;
    Duration::from_secs(CHECK_INTERVAL_SECS as u64 + jitter)
}

/// Startup entry point: runs the startup check (with auto-install when eligible),
/// then silently polls for new versions every `CHECK_INTERVAL_SECS` without
/// forcing mid-session installs or showing a "checking" HUD.
pub async fn run_startup_and_periodic_checks(app: AppHandle) {
    run_startup_check(&app).await;

    let pid = std::process::id() as u64;
    let mut tick: u64 = 0;
    loop {
        tick = tick.wrapping_add(1);
        let seed = pid.wrapping_mul(31).wrapping_add(now_secs() as u64).wrapping_add(tick);
        tokio::time::sleep(next_periodic_delay(seed)).await;

        if crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
            break;
        }
        if UPDATE_BUSY.load(Ordering::Relaxed) {
            continue;
        }
        if let Ok(result) = check(&app, false).await {
            if result.available {
                let _ = app.emit("update-available", &result);
            }
        }
    }
}

/// Startup check: always checks so the UI can show an update badge, and
/// auto-installs only when the user enabled it and the release has aged.
pub async fn run_startup_check(app: &AppHandle) {
    let auto_update = crate::utils::get_setting_str(app, "fern-auto-update").as_deref() == Some("true");

    if auto_update {
        let _ = app.emit("auto-update-status", serde_json::json!({ "status": "checking" }));
    }

    let ready_to_install = |result: &UpdateCheckResult| prerelease_channel(app) || release_is_old_enough(result);

    let result = match check(app, false).await {
        Ok(result) => result,
        Err(_) => {
            if auto_update {
                let _ = app.emit("auto-update-status", serde_json::json!({ "status": "done" }));
            }
            return;
        }
    };

    let _ = app.emit("update-available", &result);

    if !result.available {
        if auto_update {
            let _ = app.emit("auto-update-status", serde_json::json!({ "status": "done" }));
        }
        return;
    }

    let state = read_state(app);
    let recently_attempted = !state.last_install_version.is_empty()
        && result.version.as_deref() == Some(state.last_install_version.as_str())
        && now_secs() - state.last_install_attempt < AUTO_INSTALL_RETRY_SECS;

    if auto_update && ready_to_install(&result) && recently_attempted {
        crate::diagnostics::log("auto-update: skipping silent install, this version was already launched recently");
        let _ = app.emit("auto-update-status", serde_json::json!({ "status": "done" }));
    } else if auto_update && ready_to_install(&result) && !is_installed_copy() {
        crate::diagnostics::log("auto-update: skipping silent install, this copy is not installed (portable or development build); leaving update available");
        let _ = app.emit("auto-update-status", serde_json::json!({ "status": "done" }));
    } else if auto_update && ready_to_install(&result) && install_needs_unavailable_elevation() {
        crate::diagnostics::log("auto-update: skipping silent install, all-users install needs elevation this process doesn't have; leaving update available for manual install");
        let _ = app.emit("auto-update-status", serde_json::json!({ "status": "done" }));
    } else if auto_update && ready_to_install(&result) {
        // On Windows this never returns: the installer exits the process.
        if install(app).await.is_err() {
            let _ = app.emit("auto-update-status", serde_json::json!({ "status": "done" }));
        }
    } else if auto_update {
        let _ = app.emit("auto-update-status", serde_json::json!({ "status": "done" }));
    }
}

#[tauri::command]
pub async fn check_for_updates(app: AppHandle, force: bool) -> Result<UpdateCheckResult, String> {
    let result = check(&app, force).await?;
    let _ = app.emit("update-available", &result);
    Ok(result)
}

#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    install(&app).await
}

#[tauri::command]
pub fn get_update_state(app: AppHandle) -> UpdateCheckResult {
    if let Ok(cached) = LAST_CHECK.lock() {
        if let Some(result) = cached.as_ref() {
            return result.clone();
        }
    }
    result_from_state(&read_state(&app))
}

fn parse_rfc3339_utc(value: &str) -> Option<i64> {
    if value.len() < 20 || !value.ends_with('Z') {
        return None;
    }
    let bytes = value.as_bytes();
    if bytes[4] != b'-' || bytes[7] != b'-' || bytes[10] != b'T' {
        return None;
    }
    let year: i64 = value.get(0..4)?.parse().ok()?;
    let month: i64 = value.get(5..7)?.parse().ok()?;
    let day: i64 = value.get(8..10)?.parse().ok()?;
    let hour: i64 = value.get(11..13)?.parse().ok()?;
    let minute: i64 = value.get(14..16)?.parse().ok()?;
    let second: i64 = value.get(17..19)?.parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || minute > 59 || second > 60 {
        return None;
    }
    let days = days_from_civil(year, month, day);
    Some(days * 86_400 + hour * 3_600 + minute * 60 + second)
}

/// Howard Hinnant's days-from-civil algorithm.
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let year_of_era = year - era * 400;
    let shifted_month = if month > 2 { month - 3 } else { month + 9 };
    let day_of_year = (153 * shifted_month + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

#[cfg(test)]
mod tests {
    use super::{
        days_from_civil, is_installed_dir, next_periodic_delay, parse_rfc3339_utc, until_stalled,
        CHECK_INTERVAL_SECS, PERIODIC_JITTER_MAX_SECS,
    };
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::Duration;

    #[test]
    fn only_a_download_without_progress_counts_as_stalled() {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let limit = Duration::from_millis(200);
        runtime.block_on(async {
            let progress = AtomicU64::new(0);
            assert_eq!(until_stalled(std::future::pending::<()>(), &progress, limit).await, None);

            let slow_but_moving = async {
                for _ in 0..10 {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    progress.fetch_add(1, Ordering::Relaxed);
                }
                7
            };
            assert_eq!(until_stalled(slow_but_moving, &progress, limit).await, Some(7));
        });
    }

    #[test]
    fn periodic_check_interval_is_three_hours_with_bounded_jitter() {
        assert_eq!(CHECK_INTERVAL_SECS, 3 * 60 * 60);
        let min = Duration::from_secs(3 * 60 * 60);
        let max = Duration::from_secs(3 * 60 * 60 + PERIODIC_JITTER_MAX_SECS);
        for seed in [0, 1, 42, 299, 300, 12_345, u64::MAX] {
            let delay = next_periodic_delay(seed);
            assert!(delay >= min && delay < max, "delay {delay:?} out of range for seed {seed}");
        }
    }

    #[test]
    fn is_installed_dir_detects_installed_vs_portable_copy() {
        assert!(!is_installed_dir(None));
        let portable = std::env::temp_dir().join(format!("fern_portable_test_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&portable);
        assert!(!is_installed_dir(Some(&portable)));

        let scope = portable.join(".install-scope");
        std::fs::write(&scope, "user").unwrap();
        assert!(is_installed_dir(Some(&portable)));
        let _ = std::fs::remove_dir_all(&portable);
    }

    #[test]
    fn parses_tauri_action_pub_date() {
        assert_eq!(parse_rfc3339_utc("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_rfc3339_utc("2026-09-13T18:14:46Z"), Some(1_789_323_286));
        assert_eq!(parse_rfc3339_utc("2026-09-13T18:14:46.123Z"), Some(1_789_323_286));
    }

    #[test]
    fn rejects_non_utc_and_malformed_dates() {
        assert_eq!(parse_rfc3339_utc("2026-09-13T18:14:46+02:00"), None);
        assert_eq!(parse_rfc3339_utc("not-a-date"), None);
        assert_eq!(parse_rfc3339_utc("2026-13-40T99:99:99Z"), None);
    }

    #[test]
    fn computes_civil_days() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(days_from_civil(2026, 9, 13), 20_709);
    }
}
