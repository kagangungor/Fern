use std::sync::atomic::Ordering;
use windows::core::BOOL;
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, FindWindowA, GetAncestor, GetForegroundWindow, GetShellWindow,
    GetWindowThreadProcessId, IsWindow, SetForegroundWindow, ShowWindow, GA_ROOT,
    SW_HIDE,
};
use super::placement::{OPEN_COUNT, PREVIOUS_FOREGROUND};

pub(super) fn find_window(class: &std::ffi::CStr) -> windows::core::Result<HWND> {
    // SAFETY: `class` is a valid NUL-terminated C string.
    unsafe { FindWindowA(windows::core::PCSTR(class.as_ptr() as *const u8), windows::core::PCSTR::null()) }
}

pub(super) fn foreground_description() -> String {
    // SAFETY: `GetForegroundWindow` is a stateless Win32 query.
    let fg = unsafe { GetForegroundWindow() };
    if fg.0.is_null() {
        return "none".into();
    }
    let pid = crate::utils::window_pid(fg);
    format!("{} (pid {pid})", class_name(fg))
}

pub(super) fn is_flyout_focus_class(class: &str) -> bool {
    matches!(
        class,
        "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "TopLevelWindowForOverflowXamlIsland"
            | "NotifyIconOverflowWindow"
    )
}

pub(super) fn flyout_owns_focus() -> bool {
    // SAFETY: `GetForegroundWindow` and `GetAncestor` are read-only window queries.
    let fg = unsafe { GetForegroundWindow() };
    if fg.0.is_null() {
        return false;
    }
    // SAFETY: `fg` was checked non-null above and `GetAncestor` is a read-only Win32 query.
    let root = unsafe { GetAncestor(fg, GA_ROOT) };
    let root = if root.0.is_null() { fg } else { root };
    is_flyout_focus_class(class_name(root).as_str())
}

pub(super) fn visible_win32_menu_exists() -> bool {
    find_window(c"#32768")
        .ok()
        .is_some_and(|h| !h.0.is_null() && crate::utils::is_window_visible(h))
}

pub(super) fn foreground_is_overflow_flyout(flyout: HWND) -> bool {
    // SAFETY: `GetForegroundWindow` and `GetAncestor` are read-only window queries.
    let fg = unsafe { GetForegroundWindow() };
    if fg.0.is_null() {
        return false;
    }
    // SAFETY: `fg` was checked non-null above and `GetAncestor` is a read-only Win32 query.
    let root = unsafe { GetAncestor(fg, GA_ROOT) };
    let root = if root.0.is_null() { fg } else { root };
    fg == flyout
        || root == flyout
        || matches!(
            class_name(root).as_str(),
            "TopLevelWindowForOverflowXamlIsland" | "NotifyIconOverflowWindow"
        )
}

pub(super) fn find_overflow_window() -> Option<HWND> {
    find_window(c"TopLevelWindowForOverflowXamlIsland")
        .or_else(|_| find_window(c"NotifyIconOverflowWindow"))
        .ok()
}

pub(super) fn send_keys(keys: &[(windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY, bool)]) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP};
    let inputs: Vec<INPUT> = keys
        .iter()
        .map(|&(vk, up)| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: if up { KEYEVENTF_KEYUP } else { Default::default() }, time: 0, dwExtraInfo: 0 },
            },
        })
        .collect();
    // SAFETY: `inputs` is a valid slice of `INPUT` structs with matching `cbSize`.
    unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
}

pub(super) fn class_name(hwnd: HWND) -> String {
    crate::utils::window_class_name(hwnd)
}

pub(super) fn taskbar_has_focus() -> bool {
    // SAFETY: `GetForegroundWindow` is a stateless Win32 query.
    let fg = unsafe { GetForegroundWindow() };
    !fg.0.is_null() && matches!(class_name(fg).as_str(), "Shell_TrayWnd" | "Shell_SecondaryTrayWnd")
}

pub(super) fn dismiss_taskbar_tooltips() {
    // SAFETY: `EnumWindows` callback; hides visible tooltip/popup windows owned by Explorer's tray PID.
    unsafe extern "system" fn enum_tooltips(hwnd: HWND, _: windows::Win32::Foundation::LPARAM) -> BOOL {
        let pid = crate::utils::window_pid(hwnd);
        if let Ok(tray) = find_window(c"Shell_TrayWnd") {
            let tray_pid = crate::utils::window_pid(tray);
            if pid != 0 && pid == tray_pid {
                let name = class_name(hwnd);
                if name == "tooltips_class32"
                    || name.contains("PopupWindowSiteBridge")
                    || name.contains("Xaml_WindowedPopupClass")
                {
                    if crate::utils::is_window_visible(hwnd) {
                        // SAFETY: `hwnd` is a currently visible Explorer tooltip/popup enumerated by `EnumWindows`.
                        unsafe { let _ = ShowWindow(hwnd, SW_HIDE); }
                    }
                }
            }
        }
        BOOL(1)
    }
    // SAFETY: Synchronous `EnumWindows` traversal with no user-data pointer.
    unsafe {
        let _ = EnumWindows(Some(enum_tooltips), windows::Win32::Foundation::LPARAM(0));
    }
}

pub(crate) fn restore_foreground(target: HWND) -> bool {
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    // SAFETY: Validates `target` via `IsWindow`; thread input attachment is always paired with detach.
    unsafe {
        if !IsWindow(Some(target)).as_bool() {
            return false;
        }
        if SetForegroundWindow(target).as_bool() {
            return true;
        }
        let ours = GetCurrentThreadId();
        let theirs = GetWindowThreadProcessId(GetForegroundWindow(), None);
        let attached = theirs != 0 && theirs != ours && AttachThreadInput(ours, theirs, true).as_bool();
        let restored = SetForegroundWindow(target).as_bool();
        if attached {
            let _ = AttachThreadInput(ours, theirs, false);
        }
        restored
    }
}

pub(super) fn leave_taskbar_focus(flyout: HWND, open_count: u64) {
    for _ in 0..30 {
        std::thread::sleep(std::time::Duration::from_millis(10));
        if !crate::utils::is_window_visible(flyout) {
            break;
        }
    }
    for _ in 0..20 {
        if OPEN_COUNT.load(Ordering::SeqCst) != open_count {
            return;
        }
        dismiss_taskbar_tooltips();
        if taskbar_has_focus() {
            let mut previous = HWND(PREVIOUS_FOREGROUND.load(Ordering::SeqCst) as *mut _);
            // SAFETY: `IsWindow` and `GetShellWindow` are read-only Win32 queries.
            if previous.0.is_null() || !unsafe { IsWindow(Some(previous)) }.as_bool() {
                previous = unsafe { GetShellWindow() };
            }
            let restored = restore_foreground(previous);
            crate::diagnostics::log(&format!("tray: taskbar kept focus after closing, gave focus back to {}: {restored}", class_name(previous)));
            dismiss_taskbar_tooltips();
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
}

pub(super) fn give_focus_back() {
    if !taskbar_has_focus() {
        return;
    }
    let mut previous = HWND(PREVIOUS_FOREGROUND.load(Ordering::SeqCst) as *mut _);
    // SAFETY: `IsWindow` and `GetShellWindow` are read-only Win32 queries.
    if previous.0.is_null() || !unsafe { IsWindow(Some(previous)) }.as_bool() {
        previous = unsafe { GetShellWindow() };
    }
    let restored = restore_foreground(previous);
    crate::diagnostics::log(&format!(
        "tray: gave focus back to {} after a failed open: {restored}",
        class_name(previous)
    ));
}

pub(super) fn all_taskbars() -> Vec<HWND> {
    let mut taskbars = Vec::new();
    if let Ok(primary) = find_window(c"Shell_TrayWnd") {
        taskbars.push(primary);
    }
    taskbars.extend(crate::utils::secondary_taskbars());
    taskbars
}
