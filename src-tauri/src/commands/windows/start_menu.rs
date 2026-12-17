use std::sync::atomic::Ordering;
use windows::Win32::Foundation::HWND;

use crate::state::LAST_START_TOGGLE_MS;
use crate::utils::get_now_ms;

/// Coalesces duplicate events, has to stay below the double-click interval.
const START_TOGGLE_DEBOUNCE_MS: i64 = 80;

/// How long Win is held so the shell registers the tap.
const START_WIN_KEY_HOLD_MS: u64 = 40;

fn send_key_tap(vk: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY, hold_ms: u64) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, KEYBDINPUT, KEYEVENTF_KEYUP};
    let down = [INPUT {
        r#type: windows::Win32::UI::Input::KeyboardAndMouse::INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: Default::default(), time: 0, dwExtraInfo: 0 },
        },
    }];
    let up = [INPUT {
        r#type: windows::Win32::UI::Input::KeyboardAndMouse::INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: KEYEVENTF_KEYUP, time: 0, dwExtraInfo: 0 },
        },
    }];
    unsafe {
        SendInput(&down, std::mem::size_of::<INPUT>() as i32);
        if hold_ms > 0 {
            std::thread::sleep(std::time::Duration::from_millis(hold_ms));
        }
        SendInput(&up, std::mem::size_of::<INPUT>() as i32);
    }
}

/// Start is hosted by StartMenuExperienceHost, or SearchHost on 24H2+. Search by SearchHost, or
/// SearchApp/SearchUI on older builds. Window titles are localized, so the executable decides.
pub(super) fn is_start_menu_exe(path: &str) -> bool {
    let file = path.rsplit(['\\', '/']).next().unwrap_or("").to_lowercase();
    matches!(file.as_str(), "startmenuexperiencehost.exe" | "searchhost.exe" | "searchapp.exe" | "searchui.exe" | "shellexperiencehost.exe")
}

/// True while the native Start menu or Search has focus.
pub fn is_start_menu_open() -> bool {
    is_start_menu_window(unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() })
}

pub(crate) fn is_start_menu_window(window: HWND) -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, GetClassNameW, GetWindowTextW, GetWindowThreadProcessId, GA_ROOT};

    unsafe {
        if window.0.is_null() {
            return false;
        }
        let root = GetAncestor(window, GA_ROOT);
        let target = if !root.is_invalid() && !root.0.is_null() { root } else { window };

        let mut pid = 0u32;
        GetWindowThreadProcessId(target, Some(&mut pid));
        if pid != 0 {
            if let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                let mut buf = [0u16; 260];
                let mut len = buf.len() as u32;
                let ok = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, windows::core::PWSTR(buf.as_mut_ptr()), &mut len);
                let _ = CloseHandle(process);
                if ok.is_ok() && is_start_menu_exe(&String::from_utf16_lossy(&buf[..len as usize])) {
                    return true;
                }
            }
        }

        let mut class = [0u16; 128];
        let class_len = GetClassNameW(target, &mut class).max(0) as usize;
        let class_str = String::from_utf16_lossy(&class[..class_len]);

        let mut text = [0u16; 128];
        let text_len = GetWindowTextW(target, &mut text).max(0) as usize;
        let title = String::from_utf16_lossy(&text[..text_len]);

        (class_str == "Windows.UI.Core.CoreWindow" || class_str == "SimpleWindow" || class_str == "XamlExplorerHostIslandWindow")
            && (title == "Start" || title == "Search" || title.is_empty())
    }
}

/// Dismisses the native Windows Start/Search flyout if it currently owns foreground focus.
/// Zero-cost no-op when Start is not open. Sends a second Escape if the first only cleared
/// a search query inside Start.
pub(crate) fn dismiss_start_menu_if_open() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::VK_ESCAPE;
    if !is_start_menu_open() {
        return false;
    }
    send_key_tap(VK_ESCAPE, 0);
    for _ in 0..12 {
        std::thread::sleep(std::time::Duration::from_millis(10));
        if !is_start_menu_open() {
            return true;
        }
    }
    // A populated search box inside Start consumes the first Escape to clear text.
    if is_start_menu_open() {
        send_key_tap(VK_ESCAPE, 0);
        for _ in 0..15 {
            std::thread::sleep(std::time::Duration::from_millis(10));
            if !is_start_menu_open() {
                break;
            }
        }
    }
    true
}

pub(super) fn is_shell_tray_window(hwnd: HWND) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, GetClassNameA, GA_ROOT};
    if hwnd.0.is_null() {
        return false;
    }
    unsafe {
        let root = GetAncestor(hwnd, GA_ROOT);
        let target = if !root.is_invalid() && !root.0.is_null() { root } else { hwnd };
        let mut buf = [0u8; 64];
        let len = GetClassNameA(target, &mut buf).max(0) as usize;
        matches!(
            std::str::from_utf8(&buf[..len]).unwrap_or(""),
            "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
        )
    }
}

pub(crate) fn should_minimize_on_focus_click(
    target_hwnd: isize,
    fg_hwnd: isize,
    fg_root_owner: isize,
    is_dock_fg: bool,
    dismissed_start: bool,
    fg_is_shell_surface: bool,
    last_focused: Option<isize>,
) -> bool {
    let effective_fg = if is_dock_fg || (dismissed_start && (fg_hwnd == 0 || fg_is_shell_surface)) {
        last_focused.unwrap_or(fg_hwnd)
    } else {
        fg_hwnd
    };
    if effective_fg == 0 {
        return false;
    }
    effective_fg == target_hwnd
        || (effective_fg == fg_hwnd && fg_root_owner == target_hwnd)
}

/// Toggles the native Start menu. If it's open, Escape closes it, otherwise tap Win.
/// Tapping Win blindly replayed the open animation on a quick second click.
pub(in crate::commands) fn toggle_start_menu() {
    let now = get_now_ms();
    if now - LAST_START_TOGGLE_MS.load(Ordering::Relaxed) < START_TOGGLE_DEBOUNCE_MS {
        return;
    }
    LAST_START_TOGGLE_MS.store(now, Ordering::Relaxed);
    let foreground_at_press = crate::state::FOREGROUND_AT_PRESS.swap(0, Ordering::Relaxed);

    tauri::async_runtime::spawn_blocking(move || {
        use windows::Win32::UI::Input::KeyboardAndMouse::{VK_ESCAPE, VK_LWIN};
        let open_at_press = foreground_at_press != 0 && is_start_menu_window(HWND(foreground_at_press as *mut _));
        if is_start_menu_open() {
            send_key_tap(VK_ESCAPE, 0);
        } else if !open_at_press && !ask_explorer_to_open_start() {
            send_key_tap(VK_LWIN, START_WIN_KEY_HOLD_MS);
        }
    });
}

/// SendInput is silently dropped while an elevated app owns the foreground (Task Manager), so the
/// Start button asks Explorer directly instead.
fn ask_explorer_to_open_start() -> bool {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowW, PostMessageW, SC_TASKLIST, WM_SYSCOMMAND};
    unsafe {
        let Ok(tray) = FindWindowW(windows::core::w!("Shell_TrayWnd"), None) else {
            return false;
        };
        PostMessageW(Some(tray), WM_SYSCOMMAND, WPARAM(SC_TASKLIST as usize), LPARAM(0)).is_ok()
    }
}

pub fn send_win_chord(key: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_LWIN};
    let input = |vk: VIRTUAL_KEY, up: bool| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: if up { KEYEVENTF_KEYUP } else { Default::default() }, time: 0, dwExtraInfo: 0 },
        },
    };
    let inputs = [input(VK_LWIN, false), input(key, false), input(key, true), input(VK_LWIN, true)];
    unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
}
