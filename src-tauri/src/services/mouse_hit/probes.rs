use std::sync::atomic::{AtomicI64, Ordering};
use windows::Win32::Foundation::HWND;
use super::state::now_ms;

pub(in crate::services) fn monitor_rect_for_hwnd(hwnd: HWND) -> Option<(i32, i32, i32, i32)> {
    use windows::Win32::Graphics::Gdi::{MonitorFromWindow, GetMonitorInfoA, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    unsafe {
        let h_monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        if GetMonitorInfoA(h_monitor, &mut mi).as_bool() {
            let r = mi.rcMonitor;
            Some((r.left, r.top, r.right - r.left, r.bottom - r.top))
        } else {
            None
        }
    }
}

struct CaptionProbe {
    point: windows::Win32::Foundation::POINT,
    own_pid: u32,
    over_buttons: bool,
}

unsafe extern "system" fn caption_probe_proc(hwnd: HWND, lparam: windows::Win32::Foundation::LPARAM) -> windows::core::BOOL {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CAPTION_BUTTON_BOUNDS, DWMWA_CLOAKED};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetWindowLongW, GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible, GWL_EXSTYLE,
        WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
    };
    let probe = &mut *(lparam.0 as *mut CaptionProbe);
    if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
        return true.into();
    }
    let mut pid = 0u32;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == probe.own_pid {
        return true.into();
    }
    let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
    if ex & (WS_EX_TOOLWINDOW.0 | WS_EX_TRANSPARENT.0) != 0 {
        return true.into();
    }
    let mut cloaked = 0u32;
    if DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut cloaked as *mut _ as *mut _, 4).is_ok() && cloaked != 0 {
        return true.into();
    }
    let mut class = [0u16; 64];
    let len = GetClassNameW(hwnd, &mut class).max(0) as usize;
    if matches!(String::from_utf16_lossy(&class[..len]).as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") {
        return true.into();
    }
    let mut wr = RECT::default();
    if GetWindowRect(hwnd, &mut wr).is_err() {
        return true.into();
    }
    let p = probe.point;
    if p.x < wr.left || p.x >= wr.right || p.y < wr.top || p.y >= wr.bottom {
        return true.into();
    }
    let mut cb = RECT::default();
    let known = DwmGetWindowAttribute(hwnd, DWMWA_CAPTION_BUTTON_BOUNDS, &mut cb as *mut _ as *mut _, std::mem::size_of::<RECT>() as u32).is_ok()
        && cb.right > cb.left && cb.bottom > cb.top;
    probe.over_buttons = if known {
        let (x, y) = (p.x - wr.left, p.y - wr.top);
        x >= cb.left && x < cb.right && y >= cb.top && y < cb.bottom
    } else {
        p.y - wr.top < 40 && wr.right - p.x < 150
    };
    false.into()
}

/// True when the top-most app window under the cursor has its close, minimize or maximize buttons there.
pub(super) fn caption_buttons_under(point: windows::Win32::Foundation::POINT) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::EnumWindows;
    let mut probe = CaptionProbe { point, own_pid: std::process::id(), over_buttons: false };
    unsafe {
        let _ = EnumWindows(Some(caption_probe_proc), windows::Win32::Foundation::LPARAM(&mut probe as *mut _ as isize));
    }
    probe.over_buttons
}

fn is_known_transient_menu_class(class: &str) -> bool {
    matches!(
        class,
        "#32768"
            | "TopLevelWindowForOverflowXamlIsland"
            | "NotifyIconOverflowWindow"
            | "Xaml_WindowedPopupClass"
            | "PopupWindowSiteBridge"
    )
}

#[allow(clippy::too_many_arguments)]
pub(super) fn is_blocking_foreign_popup(
    is_own_process: bool,
    is_visible: bool,
    is_iconic: bool,
    is_cloaked: bool,
    is_start_menu: bool,
    style: u32,
    ex_style: u32,
    class: &str,
    contains_cursor: bool,
) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{WS_CAPTION, WS_EX_TOPMOST, WS_EX_TRANSPARENT};
    if is_own_process || !is_visible || is_iconic || is_cloaked || is_start_menu || !contains_cursor {
        return false;
    }
    if (ex_style & WS_EX_TRANSPARENT.0) != 0 {
        return false;
    }
    if matches!(
        class,
        "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
    ) {
        return false;
    }
    if is_known_transient_menu_class(class) {
        return true;
    }
    (ex_style & WS_EX_TOPMOST.0) != 0 && (style & WS_CAPTION.0) == 0
}

pub(super) fn should_reassert_topmost_on_ignore_change(should_ignore: bool, blocked_by_popup: bool) -> bool {
    !should_ignore && !blocked_by_popup
}

struct ForeignPopupProbe {
    target_hwnd: HWND,
    point: windows::Win32::Foundation::POINT,
    own_pid: u32,
    found: bool,
}

unsafe fn window_is_blocking_foreign_popup(
    hwnd: HWND,
    point: windows::Win32::Foundation::POINT,
    own_pid: u32,
) -> bool {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetWindowLongW, GetWindowRect, GetWindowThreadProcessId, IsIconic,
        IsWindowVisible, GWL_EXSTYLE, GWL_STYLE, WS_CAPTION, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
    };

    let is_visible = IsWindowVisible(hwnd).as_bool();
    let is_iconic = IsIconic(hwnd).as_bool();
    if !is_visible || is_iconic {
        return false;
    }
    let mut pid = 0u32;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == own_pid {
        return false;
    }
    let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
    if (ex_style & WS_EX_TRANSPARENT.0) != 0 {
        return false;
    }
    let mut wr = RECT::default();
    if GetWindowRect(hwnd, &mut wr).is_err() {
        return false;
    }
    let contains_cursor =
        point.x >= wr.left && point.x < wr.right && point.y >= wr.top && point.y < wr.bottom;
    if !contains_cursor {
        return false;
    }
    let mut class_buf = [0u16; 96];
    let len = GetClassNameW(hwnd, &mut class_buf).max(0) as usize;
    let class = String::from_utf16_lossy(&class_buf[..len]);
    let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
    let candidate = is_known_transient_menu_class(&class)
        || ((ex_style & WS_EX_TOPMOST.0) != 0 && (style & WS_CAPTION.0) == 0);
    if !candidate {
        return false;
    }
    let mut cloaked = 0u32;
    let is_cloaked = DwmGetWindowAttribute(
        hwnd,
        DWMWA_CLOAKED,
        &mut cloaked as *mut _ as *mut _,
        std::mem::size_of::<u32>() as u32,
    )
    .is_ok()
        && cloaked != 0;
    if is_cloaked {
        return false;
    }
    let is_start_menu = !is_known_transient_menu_class(&class)
        && crate::commands::is_start_menu_window(hwnd);
    is_blocking_foreign_popup(
        false,
        is_visible,
        is_iconic,
        is_cloaked,
        is_start_menu,
        style,
        ex_style,
        &class,
        contains_cursor,
    )
}

unsafe extern "system" fn foreign_popup_probe_proc(
    hwnd: HWND,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::core::BOOL {
    let probe = &mut *(lparam.0 as *mut ForeignPopupProbe);
    if hwnd == probe.target_hwnd {
        return false.into();
    }
    if window_is_blocking_foreign_popup(hwnd, probe.point, probe.own_pid) {
        probe.found = true;
        return false.into();
    }
    true.into()
}

/// True when a foreign topmost popup/context menu sits above `target_hwnd` at `point`,
/// or a visible Win32 `#32768` popup menu covers `point`.
pub(super) fn foreign_popup_over_window(target_hwnd: HWND, point: windows::Win32::Foundation::POINT) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, FindWindowA};
    let own_pid = std::process::id();
    let mut probe = ForeignPopupProbe {
        target_hwnd,
        point,
        own_pid,
        found: false,
    };
    unsafe {
        let _ = EnumWindows(
            Some(foreign_popup_probe_proc),
            windows::Win32::Foundation::LPARAM(&mut probe as *mut _ as isize),
        );
        if probe.found {
            return true;
        }
        if let Ok(menu_hwnd) = FindWindowA(
            windows::core::PCSTR(c"#32768".as_ptr() as *const u8),
            windows::core::PCSTR::null(),
        ) {
            if !menu_hwnd.0.is_null()
                && window_is_blocking_foreign_popup(menu_hwnd, point, own_pid)
            {
                return true;
            }
        }
    }
    false
}

/// Held long enough to be a drag rather than a click.
pub(super) fn left_button_held() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    static DOWN_SINCE_MS: AtomicI64 = AtomicI64::new(0);
    let down = unsafe { (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0 };
    if !down {
        DOWN_SINCE_MS.store(0, Ordering::Relaxed);
        return false;
    }
    let now = now_ms();
    let since = DOWN_SINCE_MS.load(Ordering::Relaxed);
    if since == 0 {
        DOWN_SINCE_MS.store(now, Ordering::Relaxed);
        return false;
    }
    now - since >= 200
}
