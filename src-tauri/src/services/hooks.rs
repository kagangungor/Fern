use std::sync::atomic::{AtomicBool, AtomicU8, AtomicI64, Ordering};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use windows::Win32::Foundation::HWND;
use crate::types::*;
use crate::state::*;
use crate::utils::*;
use super::mouse_hit::{CAPTURE_RECHECK, now_ms};

static KEYBOARD_HOOK_APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static KEYBOARD_HOOK_THREAD: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
static KEYBOARD_HOOK_PAUSED: AtomicBool = AtomicBool::new(false);
const KEYBOARD_HOOK_SYNC: u32 = windows::Win32::UI::WindowsAndMessaging::WM_APP + 11;

/// Whether a HUD overlay is enabled. When it's off, its keys and the native flyout stay with Windows.
pub(super) fn overlay_enabled(app: &AppHandle, key: &str) -> bool {
    crate::utils::get_setting_str(app, key).map(|v| v != "false").unwrap_or(true)
}

fn hook_overlay_enabled(key: &str) -> bool {
    KEYBOARD_HOOK_APP_HANDLE.get().is_none_or(|app| overlay_enabled(app, key))
}

/// Win key state, tracked so Win+1-9 can be claimed while Win itself still reaches the shell.
static WIN_KEY_DOWN: AtomicBool = AtomicBool::new(false);
/// Digit of the held Win+Number combo (0 = none). Auto-repeat re-fires keydown, only the first press counts.
static WIN_NUMBER_HELD: AtomicU8 = AtomicU8::new(0);
static WIN_B_HELD: AtomicBool = AtomicBool::new(false);
/// Another key went down while Win was held, so the Win release won't open Start.
static WIN_COMBO_USED: AtomicBool = AtomicBool::new(false);
/// When a lone Win tap was released (ms). Start opens cloaked and takes a moment to be detected as
/// foreground, so the dock treats this as "Start opening" right away instead of waiting for it.
pub(super) static START_TAP_MS: AtomicI64 = AtomicI64::new(0);
pub(super) const START_TAP_GRACE_MS: i64 = 700;
/// Whether Start/Search is currently detected on the primary dock monitor.
pub(super) static CURRENT_START_ON_DOCK: AtomicBool = AtomicBool::new(false);
/// Visibility/overlap loop thread, unparked on foreground or Win tap changes.
pub(super) static VISIBILITY_THREAD: OnceLock<std::thread::Thread> = OnceLock::new();
/// Set by WinEvent hooks when top-level windows change so `scan_monitor_covers` only enumerates on demand.
pub(super) static COVERS_DIRTY: AtomicBool = AtomicBool::new(true);
/// Unassigned virtual key used as the mask key (see send_start_menu_mask).
const MASK_VK: u16 = 0xE8;

/// Runs `WH_KEYBOARD_LL` on its own thread: Windows holds every key press until the hook returns, so
/// it must not share the main thread with commands and window work.
pub fn setup_keyboard_hook(app: AppHandle) {
    let _ = KEYBOARD_HOOK_APP_HANDLE.set(app);
    // SAFETY: Dedicated Win32 message-loop thread installing/uninstalling `WH_KEYBOARD_LL` on itself.
    let spawned = std::thread::Builder::new().name("keyboard-hook".into()).spawn(|| unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{
            DispatchMessageW, GetMessageW, PeekMessageW, SetWindowsHookExW, TranslateMessage,
            UnhookWindowsHookEx, MSG, PM_NOREMOVE, WH_KEYBOARD_LL, WM_USER,
        };
        let mut hook = None;
        let mut sync = || {
            let paused = KEYBOARD_HOOK_PAUSED.load(Ordering::SeqCst);
            if paused == hook.is_none() {
                return;
            }
            reset_win_key_state();
            if let Some(current) = hook.take() {
                let _ = UnhookWindowsHookEx(current);
            } else {
                hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_hook_proc), None, 0)
                    .inspect_err(|e| crate::diagnostics::log(&format!("keyboard hook install failed: {e}")))
                    .ok();
            }
        };
        let mut msg = MSG::default();
        let _ = PeekMessageW(&mut msg, None, WM_USER, WM_USER, PM_NOREMOVE);
        KEYBOARD_HOOK_THREAD.store(
            windows::Win32::System::Threading::GetCurrentThreadId(),
            Ordering::SeqCst,
        );
        sync();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            if msg.hwnd.is_invalid() && msg.message == KEYBOARD_HOOK_SYNC {
                sync();
                continue;
            }
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    });
    if let Err(e) = spawned {
        crate::diagnostics::log(&format!("keyboard hook thread failed: {e}"));
    }
}

fn reset_win_key_state() {
    WIN_KEY_DOWN.store(false, Ordering::Relaxed);
    WIN_NUMBER_HELD.store(0, Ordering::Relaxed);
    WIN_B_HELD.store(false, Ordering::Relaxed);
    WIN_COMBO_USED.store(false, Ordering::Relaxed);
}

/// Pauses or resumes the low-level keyboard hook (`WH_KEYBOARD_LL`). Callable from any thread.
pub fn set_keyboard_hook_paused(paused: bool) {
    KEYBOARD_HOOK_PAUSED.store(paused, Ordering::SeqCst);
    let thread = KEYBOARD_HOOK_THREAD.load(Ordering::SeqCst);
    if thread != 0 {
        // SAFETY: `thread` is the Win32 thread ID of the message-pumping `keyboard-hook` thread.
        unsafe {
            let _ = windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW(
                thread,
                KEYBOARD_HOOK_SYNC,
                windows::Win32::Foundation::WPARAM(0),
                windows::Win32::Foundation::LPARAM(0),
            );
        }
    }
}

/// Top-row digits 1-9 to a zero-based dock slot.
fn win_number_index(vk: u16) -> Option<u8> {
    match vk {
        0x31..=0x39 => Some((vk - 0x31) as u8),
        _ => None,
    }
}

/// Win+Number can be turned off in Settings > Dock.
fn dock_win_number_enabled() -> bool {
    let Some(app) = KEYBOARD_HOOK_APP_HANDLE.get() else { return true };
    crate::utils::get_setting_str(app, "fern-dock-win-number-enabled")
        .map(|v| v != "false")
        .unwrap_or(true)
}

/// Win state straight from the OS. The tracked flag goes stale if a keyup never arrives.
fn win_key_physically_down() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LWIN, VK_RWIN};
    // SAFETY: `GetAsyncKeyState` is a stateless key-state query.
    unsafe {
        (GetAsyncKeyState(VK_LWIN.0 as i32) as u16 & 0x8000) != 0
            || (GetAsyncKeyState(VK_RWIN.0 as i32) as u16 & 0x8000) != 0
    }
}

/// Explorer opens Start on a lone Win down/up, and a swallowed Win+Number looks exactly like that.
/// Tapping an unassigned key first (AutoHotkey's #MenuMaskKey trick) makes it treat Win as a modifier.
fn send_start_menu_mask() {
    use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY};
    let mask = VIRTUAL_KEY(MASK_VK);
    let inputs = [
        INPUT {
            r#type: windows::Win32::UI::Input::KeyboardAndMouse::INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: mask, wScan: 0, dwFlags: Default::default(), time: 0, dwExtraInfo: 0 } },
        },
        INPUT {
            r#type: windows::Win32::UI::Input::KeyboardAndMouse::INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: mask, wScan: 0, dwFlags: KEYEVENTF_KEYUP, time: 0, dwExtraInfo: 0 } },
        },
    ];
    // SAFETY: `inputs` is a valid slice of `INPUT` structs with matching `cbSize`.
    unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32); }
}

/// Hands the slot to the dock, its click handler already focuses or launches.
fn emit_dock_win_number(index: u8) {
    let Some(app) = KEYBOARD_HOOK_APP_HANDLE.get().cloned() else { return };
    // Don't block input on webview IPC.
    tauri::async_runtime::spawn(async move {
        let _ = app.emit_to("dock", "dock-win-number", index);
    });
}

// SAFETY: OS `WH_KEYBOARD_LL` callback; when `code >= 0`, `lparam` points to a valid `KBDLLHOOKSTRUCT`.
unsafe extern "system" fn keyboard_hook_proc(code: i32, wparam: windows::Win32::Foundation::WPARAM, lparam: windows::Win32::Foundation::LPARAM) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::UI::WindowsAndMessaging::{KBDLLHOOKSTRUCT, WM_KEYDOWN, WM_SYSKEYDOWN, WM_KEYUP, WM_SYSKEYUP, LLKHF_INJECTED};
    use windows::Win32::UI::Input::KeyboardAndMouse::{VK_VOLUME_MUTE, VK_VOLUME_UP, VK_VOLUME_DOWN, VK_MEDIA_NEXT_TRACK, VK_MEDIA_PREV_TRACK, VK_LWIN, VK_RWIN, VIRTUAL_KEY};
    if code >= 0 {
        crate::memory_saver::note_input();
        let kb = *(lparam.0 as *const KBDLLHOOKSTRUCT);
        let vk_code = VIRTUAL_KEY(kb.vkCode as u16);
        let is_down = wparam.0 == WM_KEYDOWN as usize || wparam.0 == WM_SYSKEYDOWN as usize;
        let is_up = wparam.0 == WM_KEYUP as usize || wparam.0 == WM_SYSKEYUP as usize;

        // Only physical keys count, our own injected taps must not loop back in.
        if (kb.flags.0 & LLKHF_INJECTED.0) == 0 {
            if vk_code == VK_LWIN || vk_code == VK_RWIN {
                if is_down {
                    // Auto-repeat re-sends keydown while held, only the first press starts a combo.
                    if !WIN_KEY_DOWN.swap(true, Ordering::Relaxed) {
                        WIN_COMBO_USED.store(false, Ordering::Relaxed);
                    }
                    // A new Win press starts a fresh combo, even if a digit keyup got missed.
                    WIN_NUMBER_HELD.store(0, Ordering::Relaxed);
                    WIN_B_HELD.store(false, Ordering::Relaxed);
                } else if is_up {
                    let was_down = WIN_KEY_DOWN.swap(false, Ordering::Relaxed);
                    // A lone tap opens Start, unless Start is already up (then it closes it).
                    if was_down && !WIN_COMBO_USED.load(Ordering::Relaxed)
                        && !CURRENT_START_ON_DOCK.load(Ordering::Relaxed)
                    {
                        START_TAP_MS.store(now_ms(), Ordering::Relaxed);
                        if let Some(t) = VISIBILITY_THREAD.get() { t.unpark(); }
                    }
                    WIN_NUMBER_HELD.store(0, Ordering::Relaxed);
                    WIN_B_HELD.store(false, Ordering::Relaxed);
                }
            } else if WIN_KEY_DOWN.load(Ordering::Relaxed) {
                if is_down { WIN_COMBO_USED.store(true, Ordering::Relaxed); }
                if vk_code.0 == 0x42 {
                    if is_up {
                        WIN_B_HELD.store(false, Ordering::Relaxed);
                    } else if is_down && win_key_physically_down()
                        && NATIVE_TASKBAR_HIDDEN.load(Ordering::Relaxed)
                    {
                        if !WIN_B_HELD.swap(true, Ordering::Relaxed) {
                            send_start_menu_mask();
                            if let Some(app) = KEYBOARD_HOOK_APP_HANDLE.get().cloned() {
                                // Reads window state through the main thread, so don't hold the key for it.
                                std::thread::spawn(move || crate::commands::open_tray_window(app));
                            }
                        }
                        return windows::Win32::Foundation::LRESULT(1);
                    }
                }
                if let Some(index) = win_number_index(vk_code.0) {
                    let slot = index + 1;
                    if is_up {
                        let _ = WIN_NUMBER_HELD.compare_exchange(slot, 0, Ordering::Relaxed, Ordering::Relaxed);
                    } else if is_down {
                        if !win_key_physically_down() {
                            WIN_KEY_DOWN.store(false, Ordering::Relaxed);
                            WIN_NUMBER_HELD.store(0, Ordering::Relaxed);
                        } else if NATIVE_TASKBAR_HIDDEN.load(Ordering::Relaxed)
                            && dock_win_number_enabled()
                        {
                            if WIN_NUMBER_HELD.swap(slot, Ordering::Relaxed) != slot {
                                send_start_menu_mask();
                                emit_dock_win_number(index);
                            }
                            return windows::Win32::Foundation::LRESULT(1);
                        }
                    }
                }
            }
        }

        if (vk_code == VK_VOLUME_MUTE || vk_code == VK_VOLUME_UP || vk_code == VK_VOLUME_DOWN)
            && hook_overlay_enabled("fern-volume-overlay-enabled")
        {
            if is_down { handle_volume_key_event(vk_code); }
            return windows::Win32::Foundation::LRESULT(1);
        }
        if (vk_code.0 == 0x216 || vk_code.0 == 0x217)
            && hook_overlay_enabled("fern-brightness-overlay-enabled")
        {
            if is_down { handle_brightness_key_event(vk_code); }
            return windows::Win32::Foundation::LRESULT(1);
        }
        if is_down
            && (vk_code == VK_MEDIA_NEXT_TRACK || vk_code == VK_MEDIA_PREV_TRACK)
            && crate::media_toast::is_enabled_fast()
        {
            handle_media_skip_key_event();
        }
    }
    windows::Win32::UI::WindowsAndMessaging::CallNextHookEx(None, code, wparam, lparam)
}

fn handle_media_skip_key_event() {
    use std::sync::atomic::AtomicU64;
    static LAST_MEDIA_SKIP_MS: AtomicU64 = AtomicU64::new(0);
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let last = LAST_MEDIA_SKIP_MS.load(Ordering::Relaxed);
    if now.saturating_sub(last) < 120 {
        return;
    }
    LAST_MEDIA_SKIP_MS.store(now, Ordering::Relaxed);
    if let Some(sender) = crate::state::COMMAND_SENDER.get() {
        let _ = sender.send(SystemCommand::MediaToastSkip);
    }
}

fn brightness_key_command(vk_code: u16) -> Option<SystemCommand> {
    match vk_code {
        0x216 => Some(SystemCommand::BrightnessDown),
        0x217 => Some(SystemCommand::BrightnessUp),
        _ => None,
    }
}

fn handle_brightness_key_event(vk_code: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY) {
    if let Some(sender) = crate::state::COMMAND_SENDER.get() {
        if let Some(cmd) = brightness_key_command(vk_code.0) {
            let _ = sender.send(cmd);
        }
    }
}

fn handle_volume_key_event(vk_code: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY) {
    use std::sync::atomic::AtomicU64;
    static LAST_TIME: AtomicU64 = AtomicU64::new(0);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let last = LAST_TIME.load(std::sync::atomic::Ordering::Relaxed);
    if now.saturating_sub(last) < 50 { return; }
    LAST_TIME.store(now, std::sync::atomic::Ordering::Relaxed);
    if let Some(sender) = crate::state::COMMAND_SENDER.get() {
        use windows::Win32::UI::Input::KeyboardAndMouse::{VK_VOLUME_MUTE, VK_VOLUME_UP, VK_VOLUME_DOWN};
        let cmd = match vk_code {
            VK_VOLUME_MUTE => Some(SystemCommand::VolumeMute),
            VK_VOLUME_UP => Some(SystemCommand::VolumeUp),
            VK_VOLUME_DOWN => Some(SystemCommand::VolumeDown),
            _ => None,
        };
        if let Some(cmd) = cmd { let _ = sender.send(cmd); }
    }
}
pub fn setup_taskbar_hook() {
    // SAFETY: Installs process-lifetime out-of-context WinEvent hooks on the calling message-loop thread.
    unsafe {
        use windows::Win32::UI::Accessibility::SetWinEventHook;
        use windows::Win32::UI::WindowsAndMessaging::{EVENT_OBJECT_SHOW, EVENT_OBJECT_LOCATIONCHANGE, WINEVENT_OUTOFCONTEXT};

        // Hook both "Show" and "Location Change" (happen when maximizing/switching apps)
        let _show_hook = SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_SHOW, None, Some(taskbar_event_proc), 0, 0, WINEVENT_OUTOFCONTEXT);
        let _loc_hook = SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, None, Some(taskbar_event_proc), 0, 0, WINEVENT_OUTOFCONTEXT);
    }
}

static WINDOW_CHANGE_APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static LAST_WINDOW_CHANGE_MS: AtomicI64 = AtomicI64::new(0);
pub fn setup_window_change_hook(app_handle: AppHandle) {
    // SAFETY: Installs process-lifetime out-of-context WinEvent hooks on the calling message-loop thread.
    unsafe {
        let _ = WINDOW_CHANGE_APP_HANDLE.set(app_handle);

        use windows::Win32::UI::Accessibility::SetWinEventHook;
        use windows::Win32::UI::WindowsAndMessaging::{
            WINEVENT_OUTOFCONTEXT, EVENT_OBJECT_CREATE, EVENT_OBJECT_DESTROY,
            EVENT_OBJECT_SHOW, EVENT_OBJECT_HIDE,
        };
        const EVENT_OBJECT_CLOAKED: u32 = 0x8017;
        const EVENT_OBJECT_UNCLOAKED: u32 = 0x8018;

        // Hook create and destroy events for top-level windows
        let _create_hook = SetWinEventHook(
            EVENT_OBJECT_CREATE, EVENT_OBJECT_CREATE,
            None, Some(window_change_event_proc), 0, 0, WINEVENT_OUTOFCONTEXT,
        );
        let _destroy_hook = SetWinEventHook(
            EVENT_OBJECT_DESTROY, EVENT_OBJECT_DESTROY,
            None, Some(window_change_event_proc), 0, 0, WINEVENT_OUTOFCONTEXT,
        );
        // Hook show/hide events (fires when windows become visible/invisible)
        let _show_hook = SetWinEventHook(
            EVENT_OBJECT_SHOW, EVENT_OBJECT_SHOW,
            None, Some(window_change_event_proc), 0, 0, WINEVENT_OUTOFCONTEXT,
        );
        let _hide_hook = SetWinEventHook(
            EVENT_OBJECT_HIDE, EVENT_OBJECT_HIDE,
            None, Some(window_change_event_proc), 0, 0, WINEVENT_OUTOFCONTEXT,
        );
        // Hook cloak/uncloak events so UWP Snipping Tool dismissal is detected promptly
        let _cloak_hook = SetWinEventHook(
            EVENT_OBJECT_CLOAKED, EVENT_OBJECT_UNCLOAKED,
            None, Some(window_change_event_proc), 0, 0, WINEVENT_OUTOFCONTEXT,
        );

        // Store hooks to prevent them from being dropped
        Box::leak(Box::new(_create_hook));
        Box::leak(Box::new(_destroy_hook));
        Box::leak(Box::new(_show_hook));
        Box::leak(Box::new(_hide_hook));
        Box::leak(Box::new(_cloak_hook));
    }
}

/// The dock never takes the focus, so its page doesn't notice when the user goes on elsewhere with a menu open.
pub(super) fn dismiss_dock_menu() {
    let owner = MENU_OWNER_LABEL.lock().ok().and_then(|owner| owner.clone());
    let (Some(app), Some(owner)) = (WINDOW_CHANGE_APP_HANDLE.get().cloned(), owner) else { return };
    tauri::async_runtime::spawn(async move {
        let _ = app.emit_to(owner.as_str(), "dock-menu-dismiss", ());
    });
}

// SAFETY: OS WinEvent callback invoked on the message-loop thread for top-level window lifecycle events.
unsafe extern "system" fn window_change_event_proc(
    _hook: windows::Win32::UI::Accessibility::HWINEVENTHOOK,
    event: u32,
    hwnd: HWND,
    id_object: i32,
    id_child: i32,
    _event_thread: u32,
    _ms_event_time: u32,
) {
    if hwnd.0.is_null() { return; }

    // Only process window-level events (OBJID_WINDOW = 0, CHILDID_SELF = 0).
    // Child controls, carets, scrollbars and menus must NOT trigger dock rescans.
    if id_object != 0 || id_child != 0 { return; }

    // A top-level window appeared/disappeared (or cloaked/uncloaked): capture UI
    // state may have changed. Cheap flag; the worker thread does the scan.
    {
        use windows::Win32::UI::WindowsAndMessaging::{EVENT_OBJECT_SHOW, EVENT_OBJECT_HIDE, EVENT_OBJECT_DESTROY};
        const EVENT_OBJECT_CLOAKED: u32 = 0x8017;
        const EVENT_OBJECT_UNCLOAKED: u32 = 0x8018;
        if event == EVENT_OBJECT_CLOAKED || event == EVENT_OBJECT_UNCLOAKED {
            CAPTURE_RECHECK.store(true, Ordering::Relaxed);
            COVERS_DIRTY.store(true, Ordering::Relaxed);
            return;
        }
        if event == EVENT_OBJECT_SHOW || event == EVENT_OBJECT_HIDE || event == EVENT_OBJECT_DESTROY {
            CAPTURE_RECHECK.store(true, Ordering::Relaxed);
        }
        COVERS_DIRTY.store(true, Ordering::Relaxed);
        if let Some(t) = VISIBILITY_THREAD.get() { t.unpark(); }
    }

    use windows::Win32::UI::WindowsAndMessaging::{
        IsWindow, WS_EX_TOOLWINDOW, EVENT_OBJECT_DESTROY,
    };

    // For non-destroy events, verify the window is valid and not a tool window or our own process.
    // When event == EVENT_OBJECT_DESTROY, the window is already destroyed so IsWindow returns false;
    // we must not drop the destroy event.
    if event != EVENT_OBJECT_DESTROY {
        if !IsWindow(Some(hwnd)).as_bool() { return; }

        // Skip tool windows (docks, trays, etc.)
        if (window_ex_style(hwnd) & WS_EX_TOOLWINDOW.0) != 0 { return; }

        // Skip our own process
        if window_pid(hwnd) == std::process::id() { return; }
    }

    // Debounce: 50ms groups rapid bursts (e.g. window creations/closing) while
    // feeling instant to the user.
    let now = crate::utils::get_now_ms();
    LAST_WINDOW_CHANGE_MS.store(now, Ordering::Relaxed);

    if let Some(app_handle) = WINDOW_CHANGE_APP_HANDLE.get().cloned() {
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(tokio::time::Duration::from_millis(50)).await;
            if LAST_WINDOW_CHANGE_MS.load(Ordering::Relaxed) == now {
                let _ = app_handle.emit("windows-changed", ());
            }
        });
    }
}

// SAFETY: OS WinEvent callback invoked on the message-loop thread for taskbar/flyout show & move events.
unsafe extern "system" fn taskbar_event_proc(
    _h_win_event_hook: windows::Win32::UI::Accessibility::HWINEVENTHOOK,
    event: u32,
    hwnd: HWND,
    id_object: i32,
    id_child: i32,
    _dw_event_thread: u32,
    _dwms_event_time: u32,
) {
    use windows::Win32::UI::WindowsAndMessaging::{EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_SHOW};
    if id_object == 0
        && id_child == 0
        && (event == EVENT_OBJECT_LOCATIONCHANGE || event == EVENT_OBJECT_SHOW)
    {
        crate::tray_icons::handle_flyout_location_change(hwnd);
    }

    if NATIVE_TASKBAR_HIDDEN.load(Ordering::Relaxed) {
        let class_str = window_class_name(hwnd);
        if class_str == "Shell_TrayWnd" || class_str == "Shell_SecondaryTrayWnd" {
            // Taskbar is trying to show or move: slap it back down.
            set_taskbar_visibility(false, false);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn win_number_maps_top_row_digits_only() {
        assert_eq!(win_number_index(0x31), Some(0));
        assert_eq!(win_number_index(0x35), Some(4));
        assert_eq!(win_number_index(0x39), Some(8));
        // 0, letters and numpad digits are not dock slots
        assert_eq!(win_number_index(0x30), None);
        assert_eq!(win_number_index(0x41), None);
        assert_eq!(win_number_index(0x61), None);
    }

    #[test]
    fn brightness_key_maps_0x216_and_0x217() {
        use crate::types::SystemCommand;
        assert!(matches!(super::brightness_key_command(0x216), Some(SystemCommand::BrightnessDown)));
        assert!(matches!(super::brightness_key_command(0x217), Some(SystemCommand::BrightnessUp)));
        assert!(super::brightness_key_command(0x215).is_none());
    }
}
