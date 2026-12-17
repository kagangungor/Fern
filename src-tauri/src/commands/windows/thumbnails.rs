use tauri::AppHandle;

const ELECTRON_THUMBAR_BUTTON_ID_BASE: u16 = 40001;

const THBN_CLICKED: usize = 0x1800;

const MAX_THUMBAR_BUTTONS: u16 = 7;

pub(crate) fn thumbar_command_wparam(button_index: u16) -> Option<usize> {
    if button_index >= MAX_THUMBAR_BUTTONS {
        return None;
    }
    Some((THBN_CLICKED << 16) | (ELECTRON_THUMBAR_BUTTON_ID_BASE + button_index) as usize)
}

/// Triggers an Electron window's registered thumbnail toolbar button without focusing it.
#[tauri::command]
pub fn trigger_thumbar_button(hwnd: isize, button_index: u16) -> Result<(), String> {
    let wparam = thumbar_command_wparam(button_index)
        .ok_or_else(|| format!("Invalid thumbar button index: {button_index}"))?;
    // SAFETY: Validates `target` with `IsWindow` before posting a thumbnail toolbar `WM_COMMAND`.
    unsafe {
        use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{IsWindow, PostMessageW, WM_COMMAND};
        let target = HWND(hwnd as *mut _);
        if !IsWindow(Some(target)).as_bool() {
            return Err("Target window is no longer valid".to_string());
        }
        PostMessageW(Some(target), WM_COMMAND, WPARAM(wparam), LPARAM(0))
            .map_err(|e| format!("Failed to post thumbar command: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn capture_window_thumbnail(hwnd: isize, max_width: u32, max_height: u32) -> Result<Option<(String, i64)>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::IsWindow;

        let hwnd = HWND(hwnd as *mut _);
        // SAFETY: `IsWindow` safely validates any raw `HWND` value.
        if !unsafe { IsWindow(Some(hwnd)).as_bool() } { return None; }

        let hwnd_key = hwnd.0 as isize;
        let is_minimized = crate::utils::is_window_iconic(hwnd);

        let mut focus_time = 0i64;
        if let Some(map) = crate::state::FOCUS_TIMESTAMPS.get() {
            if let Ok(guard) = map.lock() {
                focus_time = guard.get(&hwnd_key).copied().unwrap_or(0);
            }
        }

        let cached_entry = || {
            crate::state::THUMBNAIL_CACHE.get()
                .and_then(|cache| cache.lock().ok())
                .and_then(|g| g.get(&hwnd_key).cloned())
        };

        // Chromium/Electron windows (Chrome, Brave, Helium, Spotify, Discord, Antigravity, etc.)
        // skip PrintWindow and fall back to screen BitBlt, which bakes the topmost dock and preview
        // tooltip into the thumbnail (and poisons THUMBNAIL_CACHE when minimized). Use the native
        // DWM live thumbnail host for both active and minimized states whenever DWM is enabled.
        if crate::utils::is_chrome_window(hwnd) && crate::live_preview::is_composition_enabled() {
            return None;
        }

        if is_minimized {
            // Minimized windows can't be captured by PrintWindow or WGC without flashing on screen.
            // Return the cached PNG immediately; if empty (cold start), the frontend uses the DWM
            // thumbnail host as a zero-flash fallback until the window is next restored/minimized.
            return cached_entry().map(|(img, _)| (img, focus_time));
        }

        if let Some((img, captured_at)) = cached_entry() {
            if crate::utils::get_now_ms().saturating_sub(captured_at) < 2000 {
                return Some((img, focus_time));
            }
        }

        let result = crate::utils::capture_hwnd_to_base64(hwnd, max_width, max_height);

        // An elevated window behind others can't be captured, the last time it was in front is
        // the best there is.
        if result.is_none() {
            return cached_entry().map(|(img, _)| (img, focus_time));
        }

        if let Some(ref img) = result {
            if let Some(cache) = crate::state::THUMBNAIL_CACHE.get() {
                if let Ok(mut guard) = cache.lock() {
                    guard.insert(hwnd_key, (img.clone(), crate::utils::get_now_ms()));
                    // Prune dead windows if cache size exceeds 15
                    // Minimized windows (IsWindow == true) are kept intact
                    if guard.len() > 15 {
                        guard.retain(|&k, _| {
                            // SAFETY: `IsWindow` safely checks whether cached `HWND` entries are still valid.
                            unsafe { IsWindow(Some(HWND(k as *mut _))).as_bool() }
                        });
                    }
                }
            }
        }

        result.map(|img| (img, focus_time))
    }).await.map_err(|e| e.to_string())
}

// Live Previews
#[tauri::command]
pub async fn set_live_thumbnails(
    app: AppHandle,
    window: tauri::Window,
    targets: Vec<crate::live_preview::LiveThumbnailTarget>,
    client_area_only: Option<bool>,
    session_id: Option<u64>,
) -> Result<Vec<isize>, String> {
    let dest_hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let client_only = client_area_only.unwrap_or(false);
    let scale_factor = window.scale_factor().unwrap_or(1.0);
    crate::live_preview::set_live_thumbnails(&app, dest_hwnd, targets, client_only, session_id, scale_factor).await
}

#[tauri::command]
pub async fn clear_live_thumbnails(app: AppHandle, session_id: Option<u64>) -> Result<(), String> {
    crate::live_preview::clear_all_thumbnails(&app, session_id).await
}

#[tauri::command]
pub async fn set_live_thumbnails_opacity(
    app: AppHandle,
    opacity: u8,
    session_id: Option<u64>,
) -> Result<(), String> {
    crate::live_preview::set_opacity(&app, opacity, session_id).await
}

#[tauri::command]
pub fn is_dwm_composition_enabled() -> Result<bool, String> {
    Ok(crate::live_preview::is_composition_enabled())
}
