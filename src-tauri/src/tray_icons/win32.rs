use std::sync::atomic::Ordering;
use windows::core::BOOL;
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, FindWindowA, GetAncestor, GetClassNameA, GetForegroundWindow, GetShellWindow,
    GetWindowThreadProcessId, IsWindow, IsWindowVisible, SetForegroundWindow, ShowWindow, GA_ROOT,
    SW_HIDE,
};
use super::placement::{OPEN_COUNT, PREVIOUS_FOREGROUND};

pub(super) fn find_window(class: &std::ffi::CStr) -> windows::core::Result<HWND> {
    unsafe { FindWindowA(windows::core::PCSTR(class.as_ptr() as *const u8), windows::core::PCSTR::null()) }
}

pub(super) fn foreground_description() -> String {
    let fg = unsafe { GetForegroundWindow() };
    if fg.0.is_null() {
        return "none".into();
    }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(fg, Some(&mut pid)) };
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
    let fg = unsafe { GetForegroundWindow() };
    if fg.0.is_null() {
        return false;
    }
    let root = unsafe { GetAncestor(fg, GA_ROOT) };
    let root = if root.0.is_null() { fg } else { root };
    is_flyout_focus_class(class_name(root).as_str())
}

pub(super) fn visible_win32_menu_exists() -> bool {
    find_window(c"#32768")
        .ok()
        .is_some_and(|h| !h.0.is_null() && unsafe { IsWindowVisible(h) }.as_bool())
}

pub(super) fn foreground_is_overflow_flyout(flyout: HWND) -> bool {
    let fg = unsafe { GetForegroundWindow() };
    if fg.0.is_null() {
        return false;
    }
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
    unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
}

pub(super) fn class_name(hwnd: HWND) -> String {
    let mut buf = [0u8; 64];
    let len = unsafe { GetClassNameA(hwnd, &mut buf) }.max(0) as usize;
    String::from_utf8_lossy(&buf[..len]).into_owned()
}

pub(super) fn taskbar_has_focus() -> bool {
    let fg = unsafe { GetForegroundWindow() };
    !fg.0.is_null() && matches!(class_name(fg).as_str(), "Shell_TrayWnd" | "Shell_SecondaryTrayWnd")
}

pub(super) fn dismiss_taskbar_tooltips() {
    unsafe extern "system" fn enum_tooltips(hwnd: HWND, _: windows::Win32::Foundation::LPARAM) -> BOOL {
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        if let Ok(tray) = find_window(c"Shell_TrayWnd") {
            let mut tray_pid = 0u32;
            unsafe { GetWindowThreadProcessId(tray, Some(&mut tray_pid)) };
            if pid != 0 && pid == tray_pid {
                let name = class_name(hwnd);
                if name == "tooltips_class32"
                    || name.contains("PopupWindowSiteBridge")
                    || name.contains("Xaml_WindowedPopupClass")
                {
                    if unsafe { IsWindowVisible(hwnd) }.as_bool() {
                        unsafe { let _ = ShowWindow(hwnd, SW_HIDE); }
                    }
                }
            }
        }
        BOOL(1)
    }
    unsafe {
        let _ = EnumWindows(Some(enum_tooltips), windows::Win32::Foundation::LPARAM(0));
    }
}

pub(crate) fn restore_foreground(target: HWND) -> bool {
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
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
        if !unsafe { IsWindowVisible(flyout) }.as_bool() {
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
