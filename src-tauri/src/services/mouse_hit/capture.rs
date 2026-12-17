use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use tauri::{AppHandle, Manager};
use windows::core::BOOL;
use windows::Win32::Foundation::{HWND, LPARAM};
use crate::state::SHUTTING_DOWN;
use crate::utils::re_assert_topmost;
use super::super::appbar::position_notch_window;
use super::probes::monitor_rect_for_hwnd;
use super::state::{MH_LAST_DOCK_IGNORE, MH_LAST_MAIN_IGNORE, MH_LAST_OV_IGNORE};

pub(in crate::services) static CAPTURE_UI_ACTIVE: AtomicBool = AtomicBool::new(false);
pub(in crate::services) static CAPTURE_RECHECK: AtomicBool = AtomicBool::new(true);
pub(in crate::services) static CAPTURE_LAST_SCAN_MS: AtomicI64 = AtomicI64::new(0);

/// Pure predicate that distinguishes an active screen-capture overlay from a
/// normal captioned/maximized Snipping Tool editor window.
pub(super) fn is_capture_overlay_window(exe_name: &str, style: u32, ex_style: u32, covers_monitor: bool) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{WS_CAPTION, WS_EX_TOPMOST};
    if !covers_monitor {
        return false;
    }
    if exe_name.eq_ignore_ascii_case("screenclippinghost.exe") {
        return true;
    }
    if exe_name.eq_ignore_ascii_case("snippingtool.exe")
        || exe_name.eq_ignore_ascii_case("screensketch.exe")
    {
        return (style & WS_CAPTION.0) == 0 || (ex_style & WS_EX_TOPMOST.0) != 0;
    }
    false
}

/// True while a screen-capture UI (Windows Snipping Tool) has a visible window.
/// the way even if the capture window isn't recognised as fullscreen.
// SAFETY: `EnumWindows` callback; `lparam` points to the stack `bool` in `is_capture_ui_present`.
unsafe extern "system" fn capture_ui_enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    use windows::Win32::UI::WindowsAndMessaging::{WS_CAPTION, WS_EX_TOPMOST};
    let found = &mut *(lparam.0 as *mut bool);
    if *found { return BOOL(0); }
    if !crate::utils::is_window_visible(hwnd) || crate::utils::is_window_iconic(hwnd) { return BOOL(1); }

    if crate::utils::is_window_cloaked(hwnd) {
        return BOOL(1);
    }

    let covers_monitor = crate::utils::window_rect(hwnd).is_some_and(|rect| {
        monitor_rect_for_hwnd(hwnd).is_some_and(|(_, _, mw, mh)| {
            (rect.right - rect.left) * 10 >= mw * 9 && (rect.bottom - rect.top) * 10 >= mh * 9
        })
    });
    if !covers_monitor { return BOOL(1); }

    let style = crate::utils::window_style(hwnd);
    let ex_style = crate::utils::window_ex_style(hwnd);

    let pid = crate::utils::window_pid(hwnd);
    if pid != 0 && pid != std::process::id() {
        if let Some(path) = crate::utils::query_process_image_path(pid) {
            let lower = path.to_lowercase();
            let name = lower.rsplit('\\').next().unwrap_or("");
            if is_capture_overlay_window(name, style, ex_style, covers_monitor) {
                *found = true;
            }
        }
    }

    if !*found && ((style & WS_CAPTION.0) == 0 || (ex_style & WS_EX_TOPMOST.0) != 0) {
        let class = crate::utils::window_class_name(hwnd).to_lowercase();
        if class.contains("snipping") { *found = true; }
    }

    BOOL(1)
}

pub(in crate::services) fn is_capture_ui_present() -> bool {
    use windows::Win32::UI::WindowsAndMessaging::EnumWindows;
    let mut found = false;
    // SAFETY: `found` lives on the stack for the synchronous duration of `EnumWindows`.
    unsafe {
        let _ = EnumWindows(Some(capture_ui_enum_proc), LPARAM(&mut found as *mut bool as isize));
    }
    found
}

pub(in crate::services) fn apply_capture_ui_state(app: &AppHandle, active: bool) {
    if SHUTTING_DOWN.load(Ordering::Relaxed) {
        return;
    }
    let should_show_notch = crate::state::SPLASH_FINISHED.load(Ordering::Relaxed)
        && crate::utils::get_setting_str(app, "fern-notch-enabled").as_deref() != Some("false");
    for (label, win) in app.webview_windows() {
        if crate::state::is_notch_label(&label) {
            if active {
                crate::utils::set_window_click_through(&win, true);
                if let Ok(hwnd) = win.hwnd() {
                    // SAFETY: `hwnd` belongs to a live Tauri `WebviewWindow`; `ShowWindow(SW_HIDE)` is safe on valid handles.
                    unsafe {
                        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
                        let _ = ShowWindow(hwnd, SW_HIDE);
                    }
                }
            } else {
                position_notch_window(&win);
                if should_show_notch {
                    if let Ok(hwnd) = win.hwnd() {
                        // SAFETY: `hwnd` belongs to a live Tauri `WebviewWindow`; `ShowWindow(SW_SHOWNOACTIVATE)` is safe on valid handles.
                        unsafe {
                            use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};
                            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                        }
                        re_assert_topmost(hwnd);
                    }
                }
            }
        } else if crate::state::is_dock_label(&label) && active {
            crate::utils::set_window_click_through(&win, true);
        }
    }
    if active {
        if let Some(ov_win) = app.get_webview_window("overlay") {
            crate::utils::set_window_click_through(&ov_win, true);
        }
    }
    // Force the mouse hook to re-evaluate hit-testing on the next move.
    MH_LAST_MAIN_IGNORE.store(-1, Ordering::Relaxed);
    MH_LAST_DOCK_IGNORE.store(-1, Ordering::Relaxed);
    MH_LAST_OV_IGNORE.store(-1, Ordering::Relaxed);
    if let Ok(mut m) = crate::state::dock_extra_last_ignore().lock() { for v in m.values_mut() { *v = -1; } }
    if let Ok(mut m) = crate::state::notch_extra_last_ignore().lock() { for v in m.values_mut() { *v = -1; } }
}
