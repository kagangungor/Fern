use std::collections::HashSet;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Manager};
use windows::Win32::Foundation::{HWND, LPARAM};

use super::pwa::is_aumid_path;

static FAILED_ICON_LOGS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

pub(super) fn is_application_frame_host(path: &str) -> bool {
    path.to_ascii_lowercase().contains("applicationframehost.exe")
}

pub(super) fn should_try_hwnd_exe_fallback(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    is_application_frame_host(path)
        || is_aumid_path(path)
        || lower.starts_with("shell:")
        || !std::path::Path::new(path).exists()
}

pub(super) fn record_failed_icon_once(key: &str) -> bool {
    let set = FAILED_ICON_LOGS.get_or_init(|| Mutex::new(HashSet::new()));
    set.lock().map(|mut s| s.insert(key.to_string())).unwrap_or(false)
}

pub(super) fn clear_failed_icon_logs() {
    if let Some(set) = FAILED_ICON_LOGS.get() {
        if let Ok(mut s) = set.lock() {
            s.clear();
        }
    }
}

pub(super) fn log_failed_icon_lookup(
    cache_key: &str,
    original_path: &str,
    resolved_path: &str,
    name: Option<&str>,
    hwnd: Option<isize>,
) {
    if !record_failed_icon_once(cache_key) {
        return;
    }
    let name_display = name.unwrap_or("<none>");
    let hwnd_display = hwnd
        .map(|h| format!("0x{:x}", h as usize))
        .unwrap_or_else(|| "<none>".to_string());
    crate::diagnostics::log(&format!(
        "icon lookup failed: path='{original_path}' resolved='{resolved_path}' name='{name_display}' hwnd={hwnd_display}"
    ));
}

fn process_exe_path_for_pid(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    unsafe {
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        };
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            windows::core::PWSTR(buf.as_mut_ptr()),
            &mut len,
        )
        .is_ok();
        let _ = CloseHandle(handle);
        if ok && len > 0 {
            Some(String::from_utf16_lossy(&buf[..len as usize]))
        } else {
            None
        }
    }
}

/// For UWP windows hosted by `ApplicationFrameHost.exe`, locate the real packaged child window
/// (typically `Windows.UI.Core.CoreWindow` running under a different PID) and return its exe path.
fn find_uwp_child_exe_path(host_hwnd: HWND, host_pid: u32) -> Option<String> {
    struct Search {
        host_pid: u32,
        preferred_pid: Option<u32>,
        fallback_pid: Option<u32>,
    }

    unsafe extern "system" fn enum_child_proc(
        child: HWND,
        lparam: LPARAM,
    ) -> windows::core::BOOL {
        use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetWindowThreadProcessId};
        let state = &mut *(lparam.0 as *mut Search);
        let mut pid = 0u32;
        GetWindowThreadProcessId(child, Some(&mut pid));
        if pid != 0 && pid != state.host_pid {
            let mut class_buf = [0u16; 64];
            let len = GetClassNameW(child, &mut class_buf).max(0) as usize;
            let class = String::from_utf16_lossy(&class_buf[..len]);
            if class == "Windows.UI.Core.CoreWindow" {
                state.preferred_pid = Some(pid);
                return false.into();
            }
            if state.fallback_pid.is_none() {
                state.fallback_pid = Some(pid);
            }
        }
        true.into()
    }

    let mut search = Search {
        host_pid,
        preferred_pid: None,
        fallback_pid: None,
    };
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::EnumChildWindows;
        let _ = EnumChildWindows(
            Some(host_hwnd),
            Some(enum_child_proc),
            LPARAM(&mut search as *mut Search as isize),
        );
    }
    let child_pid = search.preferred_pid.or(search.fallback_pid)?;
    process_exe_path_for_pid(child_pid).filter(|p| !is_application_frame_host(p))
}

/// Resolves a live window HWND to a real executable path on disk (unwrapping UWP
/// `ApplicationFrameHost.exe` to its hosted package executable).
pub(super) fn resolve_live_exe_for_hwnd(hwnd_raw: isize) -> Option<String> {
    use windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;
    let hwnd = HWND(hwnd_raw as *mut _);
    if hwnd.is_invalid() {
        return None;
    }
    let mut pid = 0u32;
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
    }
    let exe = process_exe_path_for_pid(pid)?;
    if is_application_frame_host(&exe) {
        find_uwp_child_exe_path(hwnd, pid)
    } else {
        Some(exe)
    }
}

pub(super) fn get_cache_key(path: &str, name: Option<&str>) -> String {
    let path_lc = path.to_lowercase();
    let name_lc = name.map(|n| n.to_lowercase()).unwrap_or_default();
    if path_lc.contains("msedge.exe") || path_lc.contains("chrome.exe") || path_lc.contains("brave.exe") || path_lc.contains("applicationframehost.exe") {
        format!("{}:{}", path, name_lc)
    } else {
        path.to_string()
    }
}

pub(super) fn get_custom_icons_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?.join("custom_icons");
    let _ = std::fs::create_dir_all(&dir);
    Ok(dir)
}

pub(super) fn sanitize_filename(key: &str) -> String {
    key.replace(|c: char| c == ':' || c == '\\' || c == '/' || c == '*' || c == '?' || c == '"' || c == '<' || c == '>' || c == '|', "_")
}
