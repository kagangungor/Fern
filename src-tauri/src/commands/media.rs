use std::sync::atomic::Ordering;
use tauri::AppHandle;

use crate::state::*;

#[tauri::command]
pub fn select_media_session(id: Option<String>) {
    if let Ok(mut selected) = crate::services::SELECTED_MEDIA_SOURCE.lock() {
        *selected = id.filter(|s| !s.is_empty());
    }
    crate::services::MEDIA_REFRESH.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub fn media_play_pause() { if let Some(sender) = COMMAND_SENDER.get() { let _ = sender.send(crate::types::SystemCommand::MediaPlayPause); } }

#[tauri::command]
pub fn media_next() { if let Some(sender) = COMMAND_SENDER.get() { let _ = sender.send(crate::types::SystemCommand::MediaNext); } }

#[tauri::command]
pub fn media_previous() { if let Some(sender) = COMMAND_SENDER.get() { let _ = sender.send(crate::types::SystemCommand::MediaPrevious); } }

#[tauri::command]
pub fn media_seek(position_ms: f64) { if let Some(sender) = COMMAND_SENDER.get() { let _ = sender.send(crate::types::SystemCommand::MediaSeek(position_ms as i64)); } }

#[derive(serde::Serialize)]
pub struct AppMediaSession {
    pub app_id: String,
    pub title: String,
    pub artist: String,
    pub is_playing: bool,
}

/// A hung media app never completes its SMTC calls, so they are given up on.
async fn media_call<T, C>(call: windows::core::Result<C>, limit_ms: u64) -> Option<T>
where
    C: std::future::IntoFuture<Output = windows::core::Result<T>>,
{
    tokio::time::timeout(std::time::Duration::from_millis(limit_ms), call.ok()?.into_future())
        .await
        .ok()?
        .ok()
}

async fn media_sessions() -> Option<Vec<windows::Media::Control::GlobalSystemMediaTransportControlsSession>> {
    use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager;
    let mgr = media_call(GlobalSystemMediaTransportControlsSessionManager::RequestAsync(), 1500).await?;
    Some(mgr.GetSessions().ok()?.into_iter().collect())
}

#[tauri::command]
pub async fn get_app_media_sessions() -> Vec<AppMediaSession> {
    use windows::Media::Control::GlobalSystemMediaTransportControlsSessionPlaybackStatus;

    let mut found = Vec::new();
    for session in media_sessions().await.unwrap_or_default() {
        let Ok(app_id) = session.SourceAppUserModelId() else { continue };
        let Some(props) = media_call(session.TryGetMediaPropertiesAsync(), 500).await else { continue };
        let Ok(title) = props.Title() else { continue };
        let is_playing = session.GetPlaybackInfo().ok().and_then(|p| p.PlaybackStatus().ok())
            == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing);
        found.push(AppMediaSession {
            app_id: app_id.to_string(),
            title: title.to_string(),
            artist: props.Artist().map(|a| a.to_string()).unwrap_or_default(),
            is_playing,
        });
    }
    found
}

#[tauri::command]
pub async fn app_media_control(app_id: String, action: String) -> Result<(), String> {
    let session = media_sessions()
        .await
        .ok_or("Media sessions unavailable")?
        .into_iter()
        .find(|s| s.SourceAppUserModelId().map(|id| id.to_string() == app_id).unwrap_or(false))
        .ok_or("No media session for that app")?;

    match action.as_str() {
        "play_pause" => session.TryTogglePlayPauseAsync(),
        "next" => session.TrySkipNextAsync(),
        "previous" => session.TrySkipPreviousAsync(),
        _ => return Err("Unknown media action".into()),
    }
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// Extracts candidate process image stems (lowercase, without `.exe`) from an SMTC `SourceAppUserModelId`.
fn candidate_process_names(app_id: &str) -> Vec<String> {
    let trimmed = app_id.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    let mut names: Vec<String> = Vec::new();
    let mut push_unique = |raw: &str| {
        let cleaned = raw
            .trim()
            .rsplit(['\\', '/'])
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();
        let stem = cleaned.strip_suffix(".exe").unwrap_or(&cleaned).trim();
        if !stem.is_empty() && !matches!(stem, "app" | "application" | "main") && !names.iter().any(|n| n == stem) {
            names.push(stem.to_string());
        }
    };

    // UWP AUMID: `Publisher.AppName_hash!EntryId` (e.g. `SpotifyAB.SpotifyMusic_... !Spotify`)
    if let Some((pkg, entry)) = trimmed.split_once('!') {
        push_unique(entry);
        let pkg_base = pkg.split('_').next().unwrap_or(pkg);
        if let Some((_, app_part)) = pkg_base.rsplit_once('.') {
            push_unique(app_part);
            if let Some(stripped) = app_part.to_ascii_lowercase().strip_suffix("win") {
                push_unique(stripped);
            }
        }
        push_unique(pkg_base);
    } else {
        // Win32 / browser IDs (e.g. `Spotify.exe`, `MSEdge`, `Chrome.FXY...`, `C:\...\vlc.exe`)
        let leaf = trimmed.rsplit(['\\', '/']).next().unwrap_or(trimmed);
        push_unique(leaf);
        if let Some((first, _)) = leaf.split_once('.') {
            push_unique(first);
        }
    }

    names
}

#[tauri::command(async)]
pub fn open_media_source_app(source_id: Option<String>) {
    let _com = crate::utils::ComGuard::sta();
    // SAFETY: `h_app_id` / `wide_target` are live NUL-terminated UTF-16 buffers, `hwnd` is validated before Win32 calls, and `data` stays alive on the stack across synchronous `EnumWindows`.
    unsafe {
        use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager;
        use windows::Win32::Foundation::{HWND, LPARAM};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, FindWindowW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
            SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOWNORMAL,
        };

        let explicit_id = source_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let selected_id = crate::services::SELECTED_MEDIA_SOURCE
            .lock()
            .ok()
            .and_then(|s| s.clone());

        let app_id = explicit_id
            .or(selected_id)
            .or_else(|| {
                let mgr = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
                    .and_then(|op| op.join())
                    .ok()?;
                let session = mgr.GetCurrentSession().ok()?;
                session.SourceAppUserModelId().ok().map(|id| id.to_string())
            })
            .unwrap_or_default();

        if app_id.is_empty() {
            return;
        }

        // First try: FindWindow with the AppUserModelId directly
        let h_app_id = windows::core::HSTRING::from(&app_id);
        if let Ok(hwnd) = FindWindowW(None, windows::core::PCWSTR(h_app_id.as_ptr())) {
            if !hwnd.is_invalid() {
                if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                }
                let _ = SetForegroundWindow(hwnd);
                return;
            }
        }

        // Second try: find visible top-level window matching any candidate process name
        let candidates = candidate_process_names(&app_id);

        struct EnumData {
            candidates: Vec<String>,
            found_hwnd: Option<HWND>,
        }

        // SAFETY: Invoked synchronously by `EnumWindows` with `lparam` pointing to the caller's live stack `EnumData` and a valid `HWND`.
        unsafe extern "system" fn enum_callback(hwnd: HWND, lparam: LPARAM) -> windows::core::BOOL {
            let data = &mut *(lparam.0 as *mut EnumData);
            if !IsWindowVisible(hwnd).as_bool() {
                return windows::core::BOOL(1);
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 {
                return windows::core::BOOL(1);
            }

            if let Some(path) = crate::utils::query_process_image_path(pid) {
                let file_name = path
                    .rsplit('\\')
                    .next()
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let stem = file_name.strip_suffix(".exe").unwrap_or(&file_name);
                if data.candidates.iter().any(|c| c == stem) {
                    data.found_hwnd = Some(hwnd);
                    return windows::core::BOOL(0);
                }
            }
            windows::core::BOOL(1)
        }

        if !candidates.is_empty() {
            let mut data = EnumData {
                candidates,
                found_hwnd: None,
            };
            let callback: unsafe extern "system" fn(HWND, LPARAM) -> windows::core::BOOL = enum_callback;
            let _ = EnumWindows(Some(callback), LPARAM(&mut data as *mut EnumData as isize));

            if let Some(hwnd) = data.found_hwnd {
                if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                }
                let _ = SetForegroundWindow(hwnd);
                return;
            }
        }

        // Third try: UWP / Store apps (minimized or hosted in ApplicationFrameHost) open/focus cleanly via AppsFolder
        if app_id.contains('!') {
            let target = format!("shell:AppsFolder\\{app_id}");
            let wide_open: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
            let wide_target: Vec<u16> = target.encode_utf16().chain(std::iter::once(0)).collect();
            let _ = ShellExecuteW(
                None,
                windows::core::PCWSTR(wide_open.as_ptr()),
                windows::core::PCWSTR(wide_target.as_ptr()),
                None,
                None,
                SW_SHOWNORMAL,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::candidate_process_names;

    #[test]
    fn candidate_process_names_handles_win32_browsers_and_uwp() {
        assert_eq!(candidate_process_names("Spotify.exe"), vec!["spotify"]);
        assert_eq!(
            candidate_process_names("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"),
            vec!["spotify", "spotifymusic", "spotifyab.spotifymusic"]
        );
        assert_eq!(
            candidate_process_names("AppleInc.AppleMusicWin_nzyj5cx40ttqa!App"),
            vec!["applemusicwin", "applemusic", "appleinc.applemusicwin"]
        );
        assert_eq!(candidate_process_names("MSEdge"), vec!["msedge"]);
        assert_eq!(
            candidate_process_names("Chrome.FXY5Y2A6473WAQIG6DR72LISH4"),
            vec!["chrome.fxy5y2a6473waqig6dr72lish4", "chrome"]
        );
    }
}

#[tauri::command]
pub fn get_media_info() -> Option<crate::types::MediaInfo> {
    crate::state::LAST_MEDIA.lock().ok().and_then(|last| last.clone())
}

#[tauri::command]
pub async fn get_lyrics(
    app: AppHandle,
    title: String,
    artist: String,
    duration_ms: Option<u64>,
) -> Result<Option<crate::lyrics::LyricsPayload>, String> {
    crate::lyrics::fetch_lyrics(&app, &title, &artist, duration_ms).await
}
