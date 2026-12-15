use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationElement3,
    IUIAutomationExpandCollapsePattern, IUIAutomationInvokePattern,
    IUIAutomationLegacyIAccessiblePattern, IUIAutomationTogglePattern, TreeScope_Descendants,
    UIA_ExpandCollapsePatternId, UIA_InvokePatternId, UIA_LegacyIAccessiblePatternId,
    UIA_TogglePatternId,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, FindWindowA, FindWindowExA, GetAncestor, GetClassNameA, GetCursorPos, GetForegroundWindow,
    GetShellWindow, GetWindowLongA, GetWindowRect, GetWindowThreadProcessId, IsWindow, IsWindowVisible,
    SendMessageA, SetForegroundWindow, SetLayeredWindowAttributes, SetWindowLongA, SetWindowPos, ShowWindow,
    GA_ROOT, GWL_EXSTYLE, HWND_TOPMOST, LWA_ALPHA, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    SWP_NOZORDER, SWP_SHOWWINDOW, SW_HIDE, SW_SHOWNA, WM_CHANGEUISTATE, WS_EX_LAYERED,
};
use windows::core::{Interface, BOOL};

static AUTOMATION_LOCK: Mutex<()> = Mutex::new(());
static FLYOUT_OPEN: AtomicBool = AtomicBool::new(false);
static OPEN_COUNT: AtomicU64 = AtomicU64::new(0);
static PREVIOUS_FOREGROUND: AtomicIsize = AtomicIsize::new(0);
static OPENING: AtomicBool = AtomicBool::new(false);
static TEMP_TRAY_REVEAL: Mutex<Option<(isize, i32)>> = Mutex::new(None);
static ACTIVE_FLYOUT_HWND: AtomicIsize = AtomicIsize::new(0);
static ACTIVE_FLYOUT_ANCHOR: Mutex<Option<(u64, (i32, i32))>> = Mutex::new(None);
static REANCHORING_FLYOUT: AtomicBool = AtomicBool::new(false);
static HELD_DOCK_LABEL: Mutex<Option<(u64, String)>> = Mutex::new(None);

fn automation() -> windows::core::Result<IUIAutomation> {
    unsafe { CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER) }
}

fn find_window(class: &std::ffi::CStr) -> windows::core::Result<HWND> {
    unsafe { FindWindowA(windows::core::PCSTR(class.as_ptr() as *const u8), windows::core::PCSTR::null()) }
}

fn foreground_description() -> String {
    let fg = unsafe { GetForegroundWindow() };
    if fg.0.is_null() {
        return "none".into();
    }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(fg, Some(&mut pid)) };
    format!("{} (pid {pid})", class_name(fg))
}

fn is_flyout_focus_class(class: &str) -> bool {
    matches!(
        class,
        "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "TopLevelWindowForOverflowXamlIsland"
            | "NotifyIconOverflowWindow"
    )
}

fn flyout_owns_focus() -> bool {
    let fg = unsafe { GetForegroundWindow() };
    if fg.0.is_null() {
        return false;
    }
    let root = unsafe { GetAncestor(fg, GA_ROOT) };
    let root = if root.0.is_null() { fg } else { root };
    is_flyout_focus_class(class_name(root).as_str())
}

fn visible_win32_menu_exists() -> bool {
    find_window(c"#32768")
        .ok()
        .is_some_and(|h| !h.0.is_null() && unsafe { IsWindowVisible(h) }.as_bool())
}

fn foreground_is_overflow_flyout(flyout: HWND) -> bool {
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

fn find_overflow_window() -> Option<HWND> {
    find_window(c"TopLevelWindowForOverflowXamlIsland")
        .or_else(|_| find_window(c"NotifyIconOverflowWindow"))
        .ok()
}

fn invoke_element(el: &IUIAutomationElement) -> bool {
    unsafe {
        if let Ok(pattern) = el.GetCurrentPattern(UIA_InvokePatternId) {
            if let Ok(invoke_pattern) = pattern.cast::<IUIAutomationInvokePattern>() {
                if invoke_pattern.Invoke().is_ok() {
                    return true;
                }
            }
        }
        if let Ok(pattern) = el.GetCurrentPattern(UIA_TogglePatternId) {
            if let Ok(toggle_pattern) = pattern.cast::<IUIAutomationTogglePattern>() {
                if toggle_pattern.Toggle().is_ok() {
                    return true;
                }
            }
        }
        if let Ok(pattern) = el.GetCurrentPattern(UIA_ExpandCollapsePatternId) {
            if let Ok(expand_pattern) = pattern.cast::<IUIAutomationExpandCollapsePattern>() {
                if expand_pattern.Expand().is_ok() {
                    return true;
                }
            }
        }
        if let Ok(pattern) = el.GetCurrentPattern(UIA_LegacyIAccessiblePatternId) {
            if let Ok(legacy) = pattern.cast::<IUIAutomationLegacyIAccessiblePattern>() {
                if legacy.DoDefaultAction().is_ok() {
                    return true;
                }
            }
        }
        false
    }
}

fn is_show_hidden_icons_button(el: &IUIAutomationElement) -> bool {
    unsafe {
        let automation_id = el.CurrentAutomationId().map(|s| s.to_string()).unwrap_or_default();
        // 1502 is the chevron on Windows 10, whose name depends on the display language.
        if automation_id == "NotificationChevron" || automation_id == "OverflowButton" || automation_id == "1502" {
            return true;
        }
        let name = el.CurrentName().map(|s| s.to_string()).unwrap_or_default();
        let lower: String = name.chars().flat_map(|c| c.to_lowercase()).collect();
        if lower.contains("hidden") || lower.contains("gizli") || lower.contains("chevron") || lower.contains("overflow") {
            return true;
        }
        automation_id == "SystemTrayIcon"
            && (lower.contains("simgeler") || lower.contains("icons") || lower.contains("bildirim") || lower.contains("notification"))
    }
}

fn find_show_hidden_icons_button(automation: &IUIAutomation, tray_hwnd: HWND) -> Option<IUIAutomationElement> {
    unsafe {
        let mut candidates = Vec::new();

        // 1. Windows 11 modern taskbar hosts the buttons in DesktopWindowContentBridge
        let bridge = FindWindowExA(
            Some(tray_hwnd),
            None,
            windows::core::PCSTR(c"Windows.UI.Composition.DesktopWindowContentBridge".as_ptr() as *const u8),
            windows::core::PCSTR::null(),
        ).unwrap_or_default();
        if !bridge.0.is_null() {
            candidates.push(bridge);
        }

        // 2. Windows 10 legacy taskbar hosts it in TrayNotifyWnd
        let notify = FindWindowExA(
            Some(tray_hwnd),
            None,
            windows::core::PCSTR(c"TrayNotifyWnd".as_ptr() as *const u8),
            windows::core::PCSTR::null(),
        ).unwrap_or_default();
        if !notify.0.is_null() {
            candidates.push(notify);
        }

        // 3. Fallback to tray_hwnd itself
        candidates.push(tray_hwnd);

        for hwnd in candidates {
            if let Ok(root) = automation.ElementFromHandle(hwnd) {
                if let Ok(condition) = automation.CreateTrueCondition() {
                    if let Ok(all) = root.FindAll(TreeScope_Descendants, &condition) {
                        for i in 0..all.Length().unwrap_or(0) {
                            if let Ok(el) = all.GetElement(i) {
                                if is_show_hidden_icons_button(&el) {
                                    return Some(el);
                                }
                            }
                        }
                    }
                }
            }
        }
        None
    }
}

fn send_keys(keys: &[(windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY, bool)]) {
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

fn class_name(hwnd: HWND) -> String {
    let mut buf = [0u8; 64];
    let len = unsafe { GetClassNameA(hwnd, &mut buf) }.max(0) as usize;
    String::from_utf8_lossy(&buf[..len]).into_owned()
}

fn taskbar_has_focus() -> bool {
    let fg = unsafe { GetForegroundWindow() };
    !fg.0.is_null() && matches!(class_name(fg).as_str(), "Shell_TrayWnd" | "Shell_SecondaryTrayWnd")
}

fn dismiss_taskbar_tooltips() {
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

fn leave_taskbar_focus(flyout: HWND, open_count: u64) {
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

fn give_focus_back() {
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

fn open_with_shortcut(anchor: Option<(i32, i32)>) -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{VK_B, VK_LWIN, VK_RETURN};
    send_keys(&[(VK_LWIN, false), (VK_B, false), (VK_B, true), (VK_LWIN, true)]);

    let mut focused = false;
    for _ in 0..60 {
        std::thread::sleep(std::time::Duration::from_millis(10));
        if taskbar_has_focus() {
            focused = true;
            break;
        }
    }
    if !focused {
        crate::diagnostics::log("tray: taskbar never took focus, not sending Return");
        return false;
    }

    // Right after Explorer starts, Win+B can leave keyboard focus on the Start button
    // instead of the hidden icons button, and Return would then open Start.
    let Ok(auto) = automation() else {
        crate::diagnostics::log("tray: UI Automation unavailable, not sending Return");
        give_focus_back();
        return false;
    };
    let mut focused_desc = String::from("nothing");
    let mut on_button = false;
    for _ in 0..30 {
        if let Ok(el) = unsafe { auto.GetFocusedElement() } {
            if is_show_hidden_icons_button(&el) {
                on_button = true;
                break;
            }
            let id = unsafe { el.CurrentAutomationId() }.map(|s| s.to_string()).unwrap_or_default();
            let name = unsafe { el.CurrentName() }.map(|s| s.to_string()).unwrap_or_default();
            focused_desc = format!("{id}|{name}");
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }

    let spawn_placer = || {
        let (stop_tx, stop_rx) = std::sync::mpsc::channel();
        let placer = std::thread::spawn(move || {
            for _ in 0..200 {
                if stop_rx.try_recv().is_ok() {
                    break;
                }
                if let Some(flyout) = find_overflow_window() {
                    if unsafe { IsWindowVisible(flyout) }.as_bool() {
                        place_flyout(flyout, anchor);
                        break;
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
        });
        (stop_tx, placer)
    };
    let wait_flyout = || {
        for _ in 0..100 {
            if let Some(flyout) = find_overflow_window() {
                if unsafe { IsWindowVisible(flyout) }.as_bool() {
                    place_flyout(flyout, anchor);
                    return true;
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        false
    };

    if on_button {
        let (stop_tx, placer) = spawn_placer();
        send_keys(&[(VK_RETURN, false), (VK_RETURN, true)]);
        let opened = wait_flyout();
        let _ = stop_tx.send(());
        let _ = placer.join();
        if !opened {
            give_focus_back();
        }
        return opened;
    }

    crate::diagnostics::log(&format!(
        "tray: Win+B focused {focused_desc}, not the hidden icons button; invoking it instead of sending Return"
    ));
    let button = find_window(c"Shell_TrayWnd")
        .ok()
        .and_then(|tray| find_show_hidden_icons_button(&auto, tray));
    if let Some(button) = button {
        let (stop_tx, placer) = spawn_placer();
        let opened = invoke_element(&button) && wait_flyout();
        let _ = stop_tx.send(());
        let _ = placer.join();
        if opened {
            return true;
        }
    }
    give_focus_back();
    false
}

fn compute_flyout_origin(anchor: (i32, i32), size: (i32, i32), work: RECT) -> (i32, i32) {
    let (ax, ay) = anchor;
    let (w, h) = size;
    let x = (ax - w / 2).clamp(work.left + 8, (work.right - w - 8).max(work.left + 8));
    let below = ay + 10;
    let y = if below + h <= work.bottom - 8 {
        below
    } else {
        (ay - h - 10).max(work.top + 8)
    };
    (x, y)
}

fn flyout_needs_reanchor(current_left: i32, current_top: i32, target_x: i32, target_y: i32) -> bool {
    (current_left - target_x).abs() > 2 || (current_top - target_y).abs() > 2
}

fn clear_active_flyout_anchor_for_session(
    slot: &mut Option<(u64, (i32, i32))>,
    my_open_count: u64,
    current_open_count: u64,
) -> bool {
    if is_current_open_session(my_open_count, current_open_count) {
        slot.take().is_some()
    } else {
        false
    }
}

struct ActiveFlyoutAnchorCleanup(u64);

impl Drop for ActiveFlyoutAnchorCleanup {
    fn drop(&mut self) {
        let mut guard = ACTIVE_FLYOUT_ANCHOR.lock().unwrap_or_else(|e| e.into_inner());
        if clear_active_flyout_anchor_for_session(
            &mut guard,
            self.0,
            OPEN_COUNT.load(Ordering::SeqCst),
        ) {
            ACTIVE_FLYOUT_HWND.store(0, Ordering::SeqCst);
        }
    }
}

/// Records the dock window label held open by `my_open_count`.
/// Returns any previously held dock label that should immediately be released.
fn record_held_dock(
    slot: &mut Option<(u64, String)>,
    my_open_count: u64,
    source_dock_label: Option<String>,
) -> Option<String> {
    let prev = slot.take().map(|(_, label)| label);
    match source_dock_label {
        Some(label) => {
            let displaced = prev.filter(|old| old != &label);
            *slot = Some((my_open_count, label));
            displaced
        }
        None => prev,
    }
}

fn take_held_dock_for_session(
    slot: &mut Option<(u64, String)>,
    my_open_count: u64,
    current_open_count: u64,
) -> Option<String> {
    if is_current_open_session(my_open_count, current_open_count) {
        slot.take().map(|(_, label)| label)
    } else {
        None
    }
}

fn release_held_dock_for_session(app: Option<&AppHandle>, session_count: u64) {
    let label = {
        let mut guard = HELD_DOCK_LABEL.lock().unwrap_or_else(|e| e.into_inner());
        take_held_dock_for_session(&mut guard, session_count, OPEN_COUNT.load(Ordering::SeqCst))
    };
    if let (Some(a), Some(lbl)) = (app, label) {
        let _ = a.emit_to(lbl.as_str(), "dock-tray-hold", false);
    }
}

struct DockTrayHoldCleanup {
    open_count: u64,
    app: Option<AppHandle>,
}

impl Drop for DockTrayHoldCleanup {
    fn drop(&mut self) {
        release_held_dock_for_session(self.app.as_ref(), self.open_count);
    }
}

struct ReanchorGuard;

impl Drop for ReanchorGuard {
    fn drop(&mut self) {
        REANCHORING_FLYOUT.store(false, Ordering::SeqCst);
    }
}

fn set_active_flyout_anchor(flyout: HWND, open_count: u64, anchor: (i32, i32)) {
    if is_current_open_session(open_count, OPEN_COUNT.load(Ordering::SeqCst)) {
        if let Ok(mut guard) = ACTIVE_FLYOUT_ANCHOR.lock() {
            *guard = Some((open_count, anchor));
        }
        ACTIVE_FLYOUT_HWND.store(flyout.0 as isize, Ordering::SeqCst);
    }
}

fn reanchor_flyout_if_drifted(flyout: HWND) {
    if REANCHORING_FLYOUT.swap(true, Ordering::SeqCst) {
        return;
    }
    let _guard = ReanchorGuard;
    unsafe {
        if !IsWindow(Some(flyout)).as_bool() || !IsWindowVisible(flyout).as_bool() {
            return;
        }
        let anchor = {
            let Ok(guard) = ACTIVE_FLYOUT_ANCHOR.try_lock() else { return };
            match *guard {
                Some((_, a)) => a,
                None => return,
            }
        };
        let mut rect = RECT::default();
        if GetWindowRect(flyout, &mut rect).is_err() {
            return;
        }
        let (w, h) = (rect.right - rect.left, rect.bottom - rect.top);
        if w <= 50 || h <= 20 {
            return;
        }
        let point = POINT { x: anchor.0, y: anchor.1 };
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        let _ = GetMonitorInfoW(MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST), &mut mi);
        let (target_x, target_y) = compute_flyout_origin(anchor, (w, h), mi.rcWork);
        if flyout_needs_reanchor(rect.left, rect.top, target_x, target_y) {
            let _ = SetWindowPos(
                flyout,
                None,
                target_x,
                target_y,
                0,
                0,
                SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOZORDER | SWP_ASYNCWINDOWPOS,
            );
        }
    }
}

/// Event-driven WinEvent hook entry point: snaps the overflow flyout back to its Fern anchor
/// immediately if Windows Explorer repositions or resizes it (e.g. after `NIM_DELETE`).
pub fn handle_flyout_location_change(hwnd: HWND) {
    if !FLYOUT_OPEN.load(Ordering::Relaxed) {
        return;
    }
    let active = ACTIVE_FLYOUT_HWND.load(Ordering::Relaxed);
    if active == 0 || active != hwnd.0 as isize {
        return;
    }
    reanchor_flyout_if_drifted(hwnd);
}

fn place_flyout(flyout: HWND, anchor: Option<(i32, i32)>) {
    unsafe {
        let mut cursor = POINT::default();
        let _ = GetCursorPos(&mut cursor);
        let (ax, ay) = anchor.unwrap_or((cursor.x, cursor.y - 4));
        let point = POINT { x: ax, y: ay };
        let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        let _ = GetMonitorInfoW(MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST), &mut mi);
        let work = mi.rcWork;

        let mut rect = RECT::default();
        let _ = GetWindowRect(flyout, &mut rect);
        if rect.right - rect.left <= 50 {
            for _ in 0..10 {
                std::thread::sleep(std::time::Duration::from_millis(1));
                let _ = GetWindowRect(flyout, &mut rect);
                if rect.right - rect.left > 50 { break; }
            }
        }
        let (w, h) = if rect.right - rect.left > 50 {
            (rect.right - rect.left, rect.bottom - rect.top)
        } else {
            (280, 220)
        };

        let (x, y) = compute_flyout_origin((ax, ay), (w, h), work);
        let _ = SetWindowPos(flyout, Some(HWND_TOPMOST), x, y, 0, 0, SWP_NOSIZE | SWP_SHOWWINDOW);
        if !SetForegroundWindow(flyout).as_bool() {
            let _ = restore_foreground(flyout);
        }
        // Suppress any keyboard focus cue on the first item
        let _ = SendMessageA(flyout, WM_CHANGEUISTATE, windows::Win32::Foundation::WPARAM(0x00010001), windows::Win32::Foundation::LPARAM(0));
    }
}

pub fn warm_up() {
    let _com = crate::utils::ComGuard::mta();
    let Ok(_guard) = AUTOMATION_LOCK.try_lock() else { return };
    let (Ok(tray), Ok(auto)) = (find_window(c"Shell_TrayWnd"), automation()) else { return };
    let _ = find_show_hidden_icons_button(&auto, tray);
}

struct OpeningFlag;

impl Drop for OpeningFlag {
    fn drop(&mut self) {
        OPENING.store(false, Ordering::SeqCst);
    }
}

fn is_current_open_session(my_open_count: u64, current_open_count: u64) -> bool {
    my_open_count == current_open_count
}

fn record_temp_tray_reveal(
    slot: &mut Option<(isize, i32)>,
    tray_hwnd: isize,
    tray_is_visible: bool,
    original_ex: i32,
) -> bool {
    if slot.is_some() {
        return false;
    }
    if !tray_is_visible {
        *slot = Some((tray_hwnd, original_ex));
        return true;
    }
    false
}

fn take_temp_tray_reveal_for_session(
    slot: &mut Option<(isize, i32)>,
    my_open_count: u64,
    current_open_count: u64,
) -> Option<(isize, i32)> {
    if is_current_open_session(my_open_count, current_open_count) {
        slot.take()
    } else {
        None
    }
}

struct TempTrayRevealCleanup(u64);

impl Drop for TempTrayRevealCleanup {
    fn drop(&mut self) {
        let mut reveal = TEMP_TRAY_REVEAL.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((raw_hwnd, original_ex)) =
            take_temp_tray_reveal_for_session(&mut reveal, self.0, OPEN_COUNT.load(Ordering::SeqCst))
        {
            let tray = HWND(raw_hwnd as *mut _);
            unsafe {
                let _ = ShowWindow(tray, SW_HIDE);
                SetWindowLongA(tray, GWL_EXSTYLE, original_ex);
            }
        }
    }
}

fn wait_flyout_hidden(flyout: HWND, max_steps: usize) -> bool {
    for _ in 0..max_steps {
        if !unsafe { IsWindowVisible(flyout) }.as_bool() {
            return true;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    !unsafe { IsWindowVisible(flyout) }.as_bool()
}

/// Reliably dismisses a visible system tray overflow flyout regardless of whether it currently
/// owns foreground focus, without ever sending blind VK_ESCAPE to an unrelated app window.
fn close_overflow_flyout(flyout: HWND) {
    use windows::Win32::UI::Input::KeyboardAndMouse::VK_ESCAPE;

    // 1. Fast path: flyout or taskbar already owns focus (never send Escape to a NULL foreground).
    if !unsafe { GetForegroundWindow() }.0.is_null() && flyout_owns_focus() {
        send_keys(&[(VK_ESCAPE, false), (VK_ESCAPE, true)]);
        if wait_flyout_hidden(flyout, 12) {
            return;
        }
    }

    if !unsafe { IsWindowVisible(flyout) }.as_bool() {
        return;
    }

    // 2. Focus is elsewhere (e.g. Start menu or a desktop app): bring focus to flyout first,
    //    then send Escape only once the overflow flyout actually owns focus.
    if restore_foreground(flyout) {
        for _ in 0..5 {
            if foreground_is_overflow_flyout(flyout) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        if foreground_is_overflow_flyout(flyout) {
            send_keys(&[(VK_ESCAPE, false), (VK_ESCAPE, true)]);
            if wait_flyout_hidden(flyout, 15) {
                return;
            }
        }
    }

    if !unsafe { IsWindowVisible(flyout) }.as_bool() {
        return;
    }

    // 3. Fallback: toggle the native hidden-icons chevron via UI Automation.
    let wait_start = std::time::Instant::now();
    let guard = loop {
        if let Ok(g) = AUTOMATION_LOCK.try_lock() {
            break Some(g);
        }
        if wait_start.elapsed().as_millis() > 400 {
            break None;
        }
        std::thread::sleep(std::time::Duration::from_millis(15));
    };
    if let Some(_guard) = guard {
        if let (Ok(tray), Ok(auto)) = (find_window(c"Shell_TrayWnd"), automation()) {
            if let Some(button) = find_show_hidden_icons_button(&auto, tray) {
                if !unsafe { IsWindowVisible(flyout) }.as_bool() {
                    return;
                }
                if invoke_element(&button) && wait_flyout_hidden(flyout, 15) {
                    return;
                }
            }
        }
    }

    // 4. Hard guarantee: never leave the overflow window stuck visible on screen.
    if unsafe { IsWindowVisible(flyout) }.as_bool() {
        unsafe {
            let _ = ShowWindow(flyout, SW_HIDE);
        }
        crate::diagnostics::log("tray: forced SW_HIDE on unfocused overflow flyout");
    }
}

pub fn open_native_tray(
    app: Option<AppHandle>,
    anchor: Option<(i32, i32)>,
    source_dock_label: Option<String>,
) {
    let _com = crate::utils::ComGuard::mta();

    crate::diagnostics::log(&format!("tray: open requested, anchor={anchor:?}, flyout_open={}", FLYOUT_OPEN.load(Ordering::SeqCst)));
    if let Some(flyout) = find_overflow_window().filter(|&w| unsafe { IsWindowVisible(w) }.as_bool()) {
        let close_open_count = OPEN_COUNT.load(Ordering::SeqCst);
        close_overflow_flyout(flyout);
        dismiss_taskbar_tooltips();
        leave_taskbar_focus(flyout, close_open_count);
        if is_current_open_session(close_open_count, OPEN_COUNT.load(Ordering::SeqCst)) {
            FLYOUT_OPEN.store(false, Ordering::SeqCst);
            let mut guard = ACTIVE_FLYOUT_ANCHOR.lock().unwrap_or_else(|e| e.into_inner());
            if clear_active_flyout_anchor_for_session(
                &mut guard,
                close_open_count,
                OPEN_COUNT.load(Ordering::SeqCst),
            ) {
                ACTIVE_FLYOUT_HWND.store(0, Ordering::SeqCst);
            }
            if let Some(ref a) = app {
                let _ = a.emit("tray-flyout-state", false);
            }
            release_held_dock_for_session(app.as_ref(), close_open_count);
        }
        return;
    }
    if OPENING.swap(true, Ordering::SeqCst) {
        crate::diagnostics::log("tray: another open is still running");
        return;
    }
    let mut opening = Some(OpeningFlag);
    let my_open_count = OPEN_COUNT.fetch_add(1, Ordering::SeqCst) + 1;
    let _reveal_cleanup = TempTrayRevealCleanup(my_open_count);
    let _anchor_cleanup = ActiveFlyoutAnchorCleanup(my_open_count);
    let _dock_hold_cleanup = DockTrayHoldCleanup {
        open_count: my_open_count,
        app: app.clone(),
    };
    let displaced = {
        let mut guard = HELD_DOCK_LABEL.lock().unwrap_or_else(|e| e.into_inner());
        record_held_dock(&mut guard, my_open_count, source_dock_label.clone())
    };
    if let Some(ref a) = app {
        if let Some(old_label) = displaced {
            let _ = a.emit_to(old_label.as_str(), "dock-tray-hold", false);
        }
        if let Some(ref lbl) = source_dock_label {
            let _ = a.emit_to(lbl.as_str(), "dock-tray-hold", true);
        }
    }
    let resolved_anchor = anchor.unwrap_or_else(|| {
        let mut c = POINT::default();
        unsafe {
            let _ = GetCursorPos(&mut c);
        }
        (c.x, c.y - 4)
    });
    let _ = crate::commands::dismiss_start_menu_if_open();
    let previous = unsafe { GetForegroundWindow() };
    let usable = !previous.0.is_null()
        && !taskbar_has_focus()
        && find_overflow_window() != Some(previous)
        && !crate::commands::is_start_menu_window(previous);
    PREVIOUS_FOREGROUND.store(if usable { previous.0 as isize } else { 0 }, Ordering::SeqCst);

    let waiting = std::time::Instant::now();
    let _guard = loop {
        if let Ok(guard) = AUTOMATION_LOCK.try_lock() {
            break guard;
        }
        if waiting.elapsed().as_millis() > 2000 {
            crate::diagnostics::log("tray: another tray action is still running");
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    };
    if waiting.elapsed().as_millis() >= 20 {
        crate::diagnostics::log(&format!("tray: waited {}ms for another tray action to finish", waiting.elapsed().as_millis()));
    }

    let Ok(tray) = find_window(c"Shell_TrayWnd") else {
        crate::diagnostics::log("tray: Shell_TrayWnd not found");
        return;
    };

    let revealed_now = {
        let mut reveal = TEMP_TRAY_REVEAL.lock().unwrap_or_else(|e| e.into_inner());
        let tray_is_visible = unsafe { IsWindowVisible(tray) }.as_bool();
        let original_ex = unsafe { GetWindowLongA(tray, GWL_EXSTYLE) };
        if record_temp_tray_reveal(&mut reveal, tray.0 as isize, tray_is_visible, original_ex) {
            unsafe {
                SetWindowLongA(tray, GWL_EXSTYLE, original_ex | WS_EX_LAYERED.0 as i32);
                let _ = SetLayeredWindowAttributes(tray, windows::Win32::Foundation::COLORREF(0), 0, LWA_ALPHA);
                let _ = ShowWindow(tray, SW_SHOWNA);
            }
            true
        } else {
            false
        }
    };
    if revealed_now {
        std::thread::sleep(std::time::Duration::from_millis(50));
    }

    let mut opened = false;
    if let Ok(auto) = automation() {
        let button = find_show_hidden_icons_button(&auto, tray);
        if button.is_none() {
            crate::diagnostics::log("tray: hidden icons button not found in tray or children");
        }
        if let Some(button) = button {
            crate::diagnostics::log("tray: invoking hidden icons button via UIA");
            let (stop_tx, stop_rx) = std::sync::mpsc::channel();
            let placer = std::thread::spawn(move || {
                for _ in 0..200 {
                    if stop_rx.try_recv().is_ok() {
                        break;
                    }
                    if let Some(flyout) = find_overflow_window() {
                        if unsafe { IsWindowVisible(flyout) }.as_bool() {
                            place_flyout(flyout, Some(resolved_anchor));
                            break;
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_millis(1));
                }
            });

            if invoke_element(&button) {
                for _ in 0..60 {
                    if let Some(flyout) = find_overflow_window() {
                        if unsafe { IsWindowVisible(flyout) }.as_bool() {
                            place_flyout(flyout, Some(resolved_anchor));
                            opened = true;
                            break;
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_millis(2));
                }
            }
            let _ = stop_tx.send(());
            let _ = placer.join();
        }
    }

    if !opened {
        opened = open_with_shortcut(Some(resolved_anchor));
        crate::diagnostics::log(&format!("tray: open_with_shortcut opened={opened}"));
    }

    // Release UIA/automation lock before waiting for the user to close the flyout
    drop(_guard);

    if opened {
        if let Some(flyout) = find_overflow_window() {
            set_active_flyout_anchor(flyout, my_open_count, resolved_anchor);
        }
        FLYOUT_OPEN.store(true, Ordering::SeqCst);
        if let Some(ref a) = app {
            let _ = a.emit("tray-flyout-state", true);
        }
        crate::diagnostics::log("tray: flyout opened and placed");
        opening.take();
        std::thread::sleep(std::time::Duration::from_millis(150));
        let mut last_fg = String::new();
        for _ in 0..2400 {
            if !is_current_open_session(my_open_count, OPEN_COUNT.load(Ordering::SeqCst)) {
                break;
            }
            let fg = foreground_description();
            if fg != last_fg {
                crate::diagnostics::log(&format!("tray: flyout open, foreground is now {fg}"));
                last_fg = fg;
            }
            match find_overflow_window().filter(|&w| unsafe { IsWindowVisible(w) }.as_bool()) {
                Some(flyout) => unsafe {
                    if ACTIVE_FLYOUT_HWND.load(Ordering::Relaxed) != flyout.0 as isize {
                        set_active_flyout_anchor(flyout, my_open_count, resolved_anchor);
                    }
                    reanchor_flyout_if_drifted(flyout);
                    if foreground_is_overflow_flyout(flyout) && !visible_win32_menu_exists() {
                        let _ = SetWindowPos(
                            flyout,
                            Some(HWND_TOPMOST),
                            0,
                            0,
                            0,
                            0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                        );
                    }
                },
                None => {
                    // Confirm closure across a brief 2x30ms window so a 1-frame Explorer XAML
                    // rebuild on NIM_DELETE does not prematurely tear down the session.
                    let mut reappeared = false;
                    for _ in 0..2 {
                        std::thread::sleep(std::time::Duration::from_millis(30));
                        if !is_current_open_session(my_open_count, OPEN_COUNT.load(Ordering::SeqCst)) {
                            break;
                        }
                        if let Some(flyout) = find_overflow_window().filter(|&w| unsafe { IsWindowVisible(w) }.as_bool()) {
                            if ACTIVE_FLYOUT_HWND.load(Ordering::Relaxed) != flyout.0 as isize {
                                set_active_flyout_anchor(flyout, my_open_count, resolved_anchor);
                            }
                            reanchor_flyout_if_drifted(flyout);
                            reappeared = true;
                            break;
                        }
                    }
                    if !reappeared {
                        crate::diagnostics::log("tray: flyout closed");
                        break;
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        if is_current_open_session(my_open_count, OPEN_COUNT.load(Ordering::SeqCst)) {
            FLYOUT_OPEN.store(false, Ordering::SeqCst);
            if let Some(ref a) = app {
                let _ = a.emit("tray-flyout-state", false);
            }
            release_held_dock_for_session(app.as_ref(), my_open_count);
            dismiss_taskbar_tooltips();
            if let Some(flyout) = find_overflow_window() {
                leave_taskbar_focus(flyout, my_open_count);
            }
        }
    }
}

fn all_taskbars() -> Vec<HWND> {
    let mut taskbars = Vec::new();
    if let Ok(primary) = find_window(c"Shell_TrayWnd") {
        taskbars.push(primary);
    }
    taskbars.extend(crate::utils::secondary_taskbars());
    taskbars
}

pub fn schedule_taskbar_layout_refresh() {
    static SCHEDULED: AtomicBool = AtomicBool::new(false);
    struct ScheduledReset;
    impl Drop for ScheduledReset {
        fn drop(&mut self) {
            SCHEDULED.store(false, Ordering::SeqCst);
        }
    }
    if SCHEDULED.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(|| {
        let _reset = ScheduledReset;
        std::thread::sleep(std::time::Duration::from_millis(2500));
        if FLYOUT_OPEN.load(Ordering::SeqCst) {
            return;
        }
        let Ok(_guard) = AUTOMATION_LOCK.try_lock() else { return };
        if !crate::state::NATIVE_TASKBAR_HIDDEN.swap(false, Ordering::SeqCst) {
            return;
        }

        let taskbars = all_taskbars();
        let originals: Vec<(HWND, i32)> = taskbars
            .iter()
            .map(|&hwnd| (hwnd, unsafe { GetWindowLongA(hwnd, GWL_EXSTYLE) }))
            .collect();
        for &(hwnd, ex) in &originals {
            unsafe {
                SetWindowLongA(hwnd, GWL_EXSTYLE, ex | WS_EX_LAYERED.0 as i32);
                let _ = SetLayeredWindowAttributes(hwnd, windows::Win32::Foundation::COLORREF(0), 0, LWA_ALPHA);
                let _ = ShowWindow(hwnd, SW_SHOWNA);
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
        for &(hwnd, ex) in &originals {
            unsafe {
                let _ = ShowWindow(hwnd, SW_HIDE);
                SetWindowLongA(hwnd, GWL_EXSTYLE, ex);
            }
        }
        crate::utils::set_taskbar_visibility(false, false);
        crate::state::NATIVE_TASKBAR_HIDDEN.store(true, Ordering::SeqCst);
    });
}

fn is_bridge_tray_icon(automation_id: &str) -> bool {
    let id = automation_id.trim();
    id.eq_ignore_ascii_case("NotifyItemIcon")
        || id
            .get(..10)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("NotifyIcon"))
}

fn collect_tray_elements(automation: &IUIAutomation) -> Vec<(String, IUIAutomationElement)> {
    let mut out = Vec::new();
    unsafe {
        let Ok(cond) = automation.CreateTrueCondition() else {
            return out;
        };
        // (hwnd, is_xaml_taskbar_bridge): DesktopWindowContentBridge hosts the entire Windows 11
        // taskbar (Start, Search, all pinned app buttons, clock, language indicator, etc.), so we
        // must only accept real notification-area icons from it.
        let mut roots: Vec<(HWND, bool)> = Vec::new();
        if let Ok(tray) = find_window(c"Shell_TrayWnd") {
            let bridge = FindWindowExA(
                Some(tray),
                None,
                windows::core::PCSTR(c"Windows.UI.Composition.DesktopWindowContentBridge".as_ptr() as *const u8),
                windows::core::PCSTR::null(),
            )
            .unwrap_or_default();
            if !bridge.0.is_null() {
                roots.push((bridge, true));
            }
            let notify = FindWindowExA(
                Some(tray),
                None,
                windows::core::PCSTR(c"TrayNotifyWnd".as_ptr() as *const u8),
                windows::core::PCSTR::null(),
            )
            .unwrap_or_default();
            if !notify.0.is_null() {
                roots.push((notify, false));
            }
        }
        if let Some(overflow) = find_overflow_window() {
            if IsWindowVisible(overflow).as_bool() {
                roots.push((overflow, false));
            }
        }
        for (root_hwnd, is_bridge) in roots {
            let Ok(root) = automation.ElementFromHandle(root_hwnd) else {
                continue;
            };
            let Ok(arr) = root.FindAll(TreeScope_Descendants, &cond) else {
                continue;
            };
            let count = arr.Length().unwrap_or(0);
            for i in 0..count {
                let Ok(el) = arr.GetElement(i) else {
                    continue;
                };
                if is_bridge {
                    let aid = el.CurrentAutomationId().map(|s| s.to_string()).unwrap_or_default();
                    if !is_bridge_tray_icon(&aid) {
                        continue;
                    }
                }
                let name = el.CurrentName().map(|s| s.to_string()).unwrap_or_default();
                let trimmed = name.trim();
                if !trimmed.is_empty() && !is_system_tray_label(trimmed) {
                    out.push((trimmed.to_string(), el));
                }
            }
        }
    }
    out
}

fn is_system_tray_label(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "show hidden icons"
            | "gizli simgeleri göster"
            | "system tray overflow window."
            | "notification chevron"
    )
}

fn contains_whole_phrase(haystack: &str, needle: &str) -> bool {
    if needle.len() < 3 || needle.len() > haystack.len() {
        return false;
    }
    let mut start = 0;
    while let Some(pos) = haystack[start..].find(needle) {
        let abs = start + pos;
        let end = abs + needle.len();
        let before_ok = haystack[..abs]
            .chars()
            .next_back()
            .is_none_or(|c| !c.is_alphanumeric());
        let after_ok = haystack[end..]
            .chars()
            .next()
            .is_none_or(|c| !c.is_alphanumeric());
        if before_ok && after_ok {
            return true;
        }
        start = abs + needle.chars().next().map_or(1, char::len_utf8);
    }
    false
}

pub(crate) fn matches_tray_name(tray_label: &str, app_name: &str) -> bool {
    let tray = tray_label.trim().to_ascii_lowercase();
    let app = app_name.trim().to_ascii_lowercase();
    if tray.is_empty() || app.is_empty() {
        return false;
    }
    tray == app || contains_whole_phrase(&tray, &app) || contains_whole_phrase(&app, &tray)
}

pub fn list_tray_app_names() -> Vec<String> {
    let Ok(_guard) = AUTOMATION_LOCK.try_lock() else {
        return Vec::new();
    };
    let _com = crate::utils::ComGuard::mta();
    let Ok(auto) = automation() else {
        return Vec::new();
    };
    let mut names: Vec<String> = collect_tray_elements(&auto)
        .into_iter()
        .map(|(n, _)| n)
        .collect();
    names.sort();
    names.dedup();
    names
}

pub fn trigger_tray_app(app_name: &str, context_menu: bool) -> bool {
    let Ok(_guard) = AUTOMATION_LOCK.lock() else {
        return false;
    };
    let _com = crate::utils::ComGuard::mta();
    let Ok(auto) = automation() else {
        return false;
    };
    let elements = collect_tray_elements(&auto);
    let Some((_, el)) = elements.into_iter().find(|(label, _)| matches_tray_name(label, app_name)) else {
        return false;
    };
    if context_menu {
        unsafe {
            if let Ok(el3) = el.cast::<IUIAutomationElement3>() {
                if el3.ShowContextMenu().is_ok() {
                    return true;
                }
            }
        }
        return false;
    }
    invoke_element(&el)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_tray_name_case_insensitively() {
        assert!(matches_tray_name("Discord - 2 unread", "Discord"));
        assert!(matches_tray_name("Steam", "steam"));
        assert!(matches_tray_name("Telegram", "Telegram Desktop"));
        assert!(!matches_tray_name("Show hidden icons", "Discord"));
        assert!(!matches_tray_name("TR", "Control Panel"));
        assert!(!matches_tray_name("AI", "Mail"));
        assert!(!matches_tray_name("Arc", "Search"));
    }

    #[test]
    fn bridge_filter_keeps_only_notify_icons() {
        assert!(is_bridge_tray_icon("NotifyItemIcon"));
        assert!(is_bridge_tray_icon("NotifyIconGeneratedAumid_12345"));
        assert!(!is_bridge_tray_icon("Appid: Chrome"));
        assert!(!is_bridge_tray_icon("StartButton"));
        assert!(!is_bridge_tray_icon("SystemTrayIcon"));
        assert!(!is_bridge_tray_icon(""));
    }

    #[test]
    fn tray_session_ownership_prevents_stale_cleanup() {
        assert!(is_current_open_session(3, 3));
        assert!(!is_current_open_session(3, 4));
        assert!(!is_current_open_session(0, 1));
    }

    #[test]
    fn temp_tray_reveal_handoff_preserves_original_ex_and_restores_once() {
        let mut slot = None;

        // Visible native taskbar does not record a temporary reveal.
        assert!(!record_temp_tray_reveal(&mut slot, 0x1000, true, 0x0008));
        assert_eq!(slot, None);

        // Session 1 reveals a hidden taskbar and records its original exstyle.
        assert!(record_temp_tray_reveal(&mut slot, 0x1000, false, 0x0008));
        assert_eq!(slot, Some((0x1000, 0x0008)));

        // Session 2 inherits the active temporary reveal without overwriting original_ex.
        assert!(!record_temp_tray_reveal(&mut slot, 0x1000, true, 0x0008_0008));
        assert_eq!(slot, Some((0x1000, 0x0008)));

        // Stale Session 1 skips cleanup when Session 2 is current.
        assert_eq!(take_temp_tray_reveal_for_session(&mut slot, 1, 2), None);
        assert_eq!(slot, Some((0x1000, 0x0008)));

        // Current Session 2 takes and clears the reveal so it restores SW_HIDE + original_ex once.
        assert_eq!(
            take_temp_tray_reveal_for_session(&mut slot, 2, 2),
            Some((0x1000, 0x0008))
        );
        assert_eq!(slot, None);
        assert_eq!(take_temp_tray_reveal_for_session(&mut slot, 2, 2), None);
    }

    #[test]
    fn compute_flyout_origin_reanchors_flush_above_dock_when_height_shrinks() {
        let work = RECT { left: 0, top: 0, right: 1920, bottom: 1080 };
        let anchor = (942, 1029);

        // Initial 2-row overflow (280x140): opens above dock, centered on anchor.x.
        assert_eq!(compute_flyout_origin(anchor, (280, 140), work), (802, 879));

        // After quitting an app (NIM_DELETE), overflow shrinks to 1-row (160x56):
        // must re-center on anchor.x and sit flush above anchor.y (no floating gap).
        assert_eq!(compute_flyout_origin(anchor, (160, 56), work), (862, 963));

        // Top anchor (from Notch): opens below anchor.y.
        let top_anchor = (960, 44);
        assert_eq!(compute_flyout_origin(top_anchor, (240, 120), work), (840, 54));

        // Clamps inside monitor work area near screen edges.
        assert_eq!(compute_flyout_origin((20, 1029), (240, 100), work), (8, 919));
        assert_eq!(compute_flyout_origin((1910, 1029), (240, 100), work), (1672, 919));
    }

    #[test]
    fn flyout_needs_reanchor_ignores_sub_2px_jitter_and_catches_corner_teleport() {
        assert!(!flyout_needs_reanchor(862, 963, 862, 963));
        assert!(!flyout_needs_reanchor(864, 961, 862, 963));
        assert!(flyout_needs_reanchor(865, 963, 862, 963));
        // Explorer teleporting to Windows bottom-right corner (~1700, 960).
        assert!(flyout_needs_reanchor(1700, 960, 862, 963));
    }

    #[test]
    fn flyout_focus_class_rejects_empty_and_unrelated_windows() {
        assert!(is_flyout_focus_class("TopLevelWindowForOverflowXamlIsland"));
        assert!(is_flyout_focus_class("NotifyIconOverflowWindow"));
        assert!(is_flyout_focus_class("Shell_TrayWnd"));
        assert!(is_flyout_focus_class("Shell_SecondaryTrayWnd"));
        assert!(!is_flyout_focus_class(""));
        assert!(!is_flyout_focus_class("#32768"));
        assert!(!is_flyout_focus_class("Gemini.AppLauncher.MessageWindow"));
        assert!(!is_flyout_focus_class("Chrome_WidgetWin_1"));
    }

    #[test]
    fn active_flyout_anchor_cleanup_respects_session_ownership() {
        let mut slot = Some((2u64, (942, 1029)));
        // Stale session 1 must not clear session 2's anchor.
        assert!(!clear_active_flyout_anchor_for_session(&mut slot, 1, 2));
        assert_eq!(slot, Some((2, (942, 1029))));
        // Owning session 2 clears it.
        assert!(clear_active_flyout_anchor_for_session(&mut slot, 2, 2));
        assert_eq!(slot, None);
    }

    #[test]
    fn held_dock_session_handoff_isolates_source_dock_and_releases_once() {
        let mut slot: Option<(u64, String)> = None;

        // Opening from Notch/Win+B (None) does not hold any dock.
        assert_eq!(record_held_dock(&mut slot, 1, None), None);
        assert_eq!(slot, None);

        // Opening from primary dock records hold and returns no displaced label.
        assert_eq!(record_held_dock(&mut slot, 2, Some("dock".into())), None);
        assert_eq!(slot, Some((2, "dock".into())));

        // Stale session 1 cannot release session 2's hold.
        assert_eq!(take_held_dock_for_session(&mut slot, 1, 2), None);
        assert_eq!(slot, Some((2, "dock".into())));

        // Opening from a second monitor's dock displaces and returns the previous dock to release.
        assert_eq!(
            record_held_dock(&mut slot, 3, Some("dock-mon2".into())),
            Some("dock".into())
        );
        assert_eq!(slot, Some((3, "dock-mon2".into())));

        // Current session 3 releases its hold once.
        assert_eq!(
            take_held_dock_for_session(&mut slot, 3, 3),
            Some("dock-mon2".into())
        );
        assert_eq!(slot, None);
        assert_eq!(take_held_dock_for_session(&mut slot, 3, 3), None);

        // Opening from Notch while a dock was held displaces and releases that dock.
        let _ = record_held_dock(&mut slot, 4, Some("dock".into()));
        assert_eq!(record_held_dock(&mut slot, 5, None), Some("dock".into()));
        assert_eq!(slot, None);
    }
}
