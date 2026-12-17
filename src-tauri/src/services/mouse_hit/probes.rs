use std::sync::atomic::{AtomicI64, Ordering};
use windows::Win32::Foundation::HWND;
use super::state::now_ms;

pub(in crate::services) fn monitor_rect_for_hwnd(hwnd: HWND) -> Option<(i32, i32, i32, i32)> {
    let r = crate::utils::monitor_info_from_window(hwnd)?.rcMonitor;
    Some((r.left, r.top, r.right - r.left, r.bottom - r.top))
}

struct CaptionProbe {
    point: windows::Win32::Foundation::POINT,
    own_pid: u32,
    over_buttons: bool,
}

// SAFETY: `EnumWindows` callback; `lparam` points to the stack `CaptionProbe` in `caption_buttons_under`.
unsafe extern "system" fn caption_probe_proc(hwnd: HWND, lparam: windows::Win32::Foundation::LPARAM) -> windows::core::BOOL {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CAPTION_BUTTON_BOUNDS};
    use windows::Win32::UI::WindowsAndMessaging::{WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT};
    let probe = &mut *(lparam.0 as *mut CaptionProbe);
    if !crate::utils::is_window_visible(hwnd) || crate::utils::is_window_iconic(hwnd) {
        return true.into();
    }
    if crate::utils::window_pid(hwnd) == probe.own_pid {
        return true.into();
    }
    if crate::utils::window_ex_style(hwnd) & (WS_EX_TOOLWINDOW.0 | WS_EX_TRANSPARENT.0) != 0 {
        return true.into();
    }
    if crate::utils::is_window_cloaked(hwnd) {
        return true.into();
    }
    if matches!(crate::utils::window_class_name(hwnd).as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") {
        return true.into();
    }
    let Some(wr) = crate::utils::window_rect(hwnd) else {
        return true.into();
    };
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
    // SAFETY: `probe` lives on the stack for the synchronous duration of `EnumWindows`.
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

fn window_is_blocking_foreign_popup(
    hwnd: HWND,
    point: windows::Win32::Foundation::POINT,
    own_pid: u32,
) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{WS_CAPTION, WS_EX_TOPMOST, WS_EX_TRANSPARENT};

    let is_visible = crate::utils::is_window_visible(hwnd);
    let is_iconic = crate::utils::is_window_iconic(hwnd);
    if !is_visible || is_iconic {
        return false;
    }
    if crate::utils::window_pid(hwnd) == own_pid {
        return false;
    }
    let ex_style = crate::utils::window_ex_style(hwnd);
    if (ex_style & WS_EX_TRANSPARENT.0) != 0 {
        return false;
    }
    let Some(wr) = crate::utils::window_rect(hwnd) else {
        return false;
    };
    let contains_cursor =
        point.x >= wr.left && point.x < wr.right && point.y >= wr.top && point.y < wr.bottom;
    if !contains_cursor {
        return false;
    }
    let class = crate::utils::window_class_name(hwnd);
    let style = crate::utils::window_style(hwnd);
    let candidate = is_known_transient_menu_class(&class)
        || ((ex_style & WS_EX_TOPMOST.0) != 0 && (style & WS_CAPTION.0) == 0);
    if !candidate {
        return false;
    }
    let is_cloaked = crate::utils::is_window_cloaked(hwnd);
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

// SAFETY: `EnumWindows` callback; `lparam` points to the stack `ForeignPopupProbe` in `foreign_popup_over_window`.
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
    // SAFETY: `probe` lives on the stack for the synchronous duration of `EnumWindows`, and `c"#32768"` is a valid NUL-terminated class name.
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
    // SAFETY: `GetAsyncKeyState` is a stateless key-state query.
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
