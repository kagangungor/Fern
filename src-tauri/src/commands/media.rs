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

#[tauri::command(async)]
pub fn open_media_source_app() {
    // SAFETY: `h_app_id` is a valid NUL-terminated `HSTRING`, `hwnd` is validated before Win32 calls, and `data` stays alive on the stack across synchronous `EnumWindows`.
    unsafe {
        use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager;
        use windows::Win32::UI::WindowsAndMessaging::{SetForegroundWindow, ShowWindow, SW_RESTORE, IsIconic, IsWindowVisible, FindWindowW, EnumWindows, GetWindowThreadProcessId};
        use windows::Win32::Foundation::{HWND, LPARAM};

        let mgr = match GlobalSystemMediaTransportControlsSessionManager::RequestAsync().and_then(|op| op.join()) {
            Ok(m) => m,
            Err(_) => return,
        };
        let session = match mgr.GetCurrentSession() {
            Ok(s) => s,
            Err(_) => return,
        };
        let app_id = match session.SourceAppUserModelId() {
            Ok(id) => id.to_string(),
            Err(_) => return,
        };
        if app_id.is_empty() { return; }

        // First try: FindWindow with the AppUserModelId directly (works for UWP)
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

        // Second try: find window by process name extracted from app_id
        let process_name = app_id.split('.').next().unwrap_or(&app_id).to_lowercase();

        struct EnumData { process_name: String, found_hwnd: Option<HWND> }

        // SAFETY: Invoked synchronously by `EnumWindows` with `lparam` pointing to the caller's live stack `EnumData` and a valid `HWND`.
        unsafe extern "system" fn enum_callback(hwnd: HWND, lparam: LPARAM) -> windows::core::BOOL {
            let data = &mut *(lparam.0 as *mut EnumData);
            if !IsWindowVisible(hwnd).as_bool() {
                return windows::core::BOOL(1);
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 { return windows::core::BOOL(1); }

            if let Some(path) = crate::utils::query_process_image_path(pid) {
                let file_name = path.rsplit('\\').next().unwrap_or("").to_lowercase().replace(".exe", "");
                if file_name == data.process_name {
                    data.found_hwnd = Some(hwnd);
                    return windows::core::BOOL(0);
                }
            }
            windows::core::BOOL(1)
        }

        let mut data = EnumData { process_name, found_hwnd: None };
        // SAFETY: `data` outlives the synchronous `EnumWindows` call and is only accessed by `enum_callback` on this thread.
        let callback: unsafe extern "system" fn(HWND, LPARAM) -> windows::core::BOOL = enum_callback;
        let _ = EnumWindows(Some(callback), LPARAM(&mut data as *mut EnumData as isize));

        if let Some(hwnd) = data.found_hwnd {
            if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            let _ = SetForegroundWindow(hwnd);
        }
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
