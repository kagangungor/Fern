use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, IsWindow, SendMessageA, SetForegroundWindow,
    SetWindowLongA, SetWindowPos, ShowWindow, GWL_EXSTYLE, HWND_TOPMOST, SWP_ASYNCWINDOWPOS,
    SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, SW_HIDE, WM_CHANGEUISTATE,
};
use super::win32::restore_foreground;

pub(super) static AUTOMATION_LOCK: Mutex<()> = Mutex::new(());
pub(super) static FLYOUT_OPEN: AtomicBool = AtomicBool::new(false);
pub(super) static OPEN_COUNT: AtomicU64 = AtomicU64::new(0);
pub(super) static PREVIOUS_FOREGROUND: AtomicIsize = AtomicIsize::new(0);
pub(super) static OPENING: AtomicBool = AtomicBool::new(false);
pub(super) static TEMP_TRAY_REVEAL: Mutex<Option<(isize, i32)>> = Mutex::new(None);
pub(super) static ACTIVE_FLYOUT_HWND: AtomicIsize = AtomicIsize::new(0);
pub(super) static ACTIVE_FLYOUT_ANCHOR: Mutex<Option<(u64, (i32, i32))>> = Mutex::new(None);
pub(super) static REANCHORING_FLYOUT: AtomicBool = AtomicBool::new(false);
pub(super) static HELD_DOCK_LABEL: Mutex<Option<(u64, String)>> = Mutex::new(None);

pub(super) fn compute_flyout_origin(anchor: (i32, i32), size: (i32, i32), work: RECT) -> (i32, i32) {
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

pub(super) fn flyout_needs_reanchor(current_left: i32, current_top: i32, target_x: i32, target_y: i32) -> bool {
    (current_left - target_x).abs() > 2 || (current_top - target_y).abs() > 2
}

pub(super) fn clear_active_flyout_anchor_for_session(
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

pub(super) struct ActiveFlyoutAnchorCleanup(pub(super) u64);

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
pub(super) fn record_held_dock(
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

pub(super) fn take_held_dock_for_session(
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

pub(super) fn release_held_dock_for_session(app: Option<&AppHandle>, session_count: u64) {
    let label = {
        let mut guard = HELD_DOCK_LABEL.lock().unwrap_or_else(|e| e.into_inner());
        take_held_dock_for_session(&mut guard, session_count, OPEN_COUNT.load(Ordering::SeqCst))
    };
    if let (Some(a), Some(lbl)) = (app, label) {
        let _ = a.emit_to(lbl.as_str(), "dock-tray-hold", false);
    }
}

pub(super) struct DockTrayHoldCleanup {
    pub(super) open_count: u64,
    pub(super) app: Option<AppHandle>,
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

pub(super) fn set_active_flyout_anchor(flyout: HWND, open_count: u64, anchor: (i32, i32)) {
    if is_current_open_session(open_count, OPEN_COUNT.load(Ordering::SeqCst)) {
        if let Ok(mut guard) = ACTIVE_FLYOUT_ANCHOR.lock() {
            *guard = Some((open_count, anchor));
        }
        ACTIVE_FLYOUT_HWND.store(flyout.0 as isize, Ordering::SeqCst);
    }
}

pub(super) fn reanchor_flyout_if_drifted(flyout: HWND) {
    if REANCHORING_FLYOUT.swap(true, Ordering::SeqCst) {
        return;
    }
    let _guard = ReanchorGuard;
    // SAFETY: Validates `flyout` via `IsWindow` before reading monitor work area and repositioning it.
    unsafe {
        if !IsWindow(Some(flyout)).as_bool() || !crate::utils::is_window_visible(flyout) {
            return;
        }
        let anchor = {
            let Ok(guard) = ACTIVE_FLYOUT_ANCHOR.try_lock() else { return };
            match *guard {
                Some((_, a)) => a,
                None => return,
            }
        };
        let Some(rect) = crate::utils::window_rect(flyout) else {
            return;
        };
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

pub(super) fn place_flyout(flyout: HWND, anchor: Option<(i32, i32)>) {
    // SAFETY: Queries cursor/monitor/flyout bounds with stack-owned structs, then positions and focuses `flyout`.
    unsafe {
        let mut cursor = POINT::default();
        let _ = GetCursorPos(&mut cursor);
        let (ax, ay) = anchor.unwrap_or((cursor.x, cursor.y - 4));
        let point = POINT { x: ax, y: ay };
        let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        let _ = GetMonitorInfoW(MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST), &mut mi);
        let work = mi.rcWork;

        let mut rect = crate::utils::window_rect(flyout).unwrap_or_default();
        if rect.right - rect.left <= 50 {
            for _ in 0..10 {
                std::thread::sleep(std::time::Duration::from_millis(1));
                rect = crate::utils::window_rect(flyout).unwrap_or(rect);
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

pub(super) struct OpeningFlag;

impl Drop for OpeningFlag {
    fn drop(&mut self) {
        OPENING.store(false, Ordering::SeqCst);
    }
}

pub(super) fn is_current_open_session(my_open_count: u64, current_open_count: u64) -> bool {
    my_open_count == current_open_count
}

pub(super) fn record_temp_tray_reveal(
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

pub(super) fn take_temp_tray_reveal_for_session(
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

pub(super) struct TempTrayRevealCleanup(pub(super) u64);

impl Drop for TempTrayRevealCleanup {
    fn drop(&mut self) {
        let mut reveal = TEMP_TRAY_REVEAL.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((raw_hwnd, original_ex)) =
            take_temp_tray_reveal_for_session(&mut reveal, self.0, OPEN_COUNT.load(Ordering::SeqCst))
        {
            let tray = HWND(raw_hwnd as *mut _);
            // SAFETY: Restores the original ex-style saved before temporarily revealing `Shell_TrayWnd`.
            unsafe {
                let _ = ShowWindow(tray, SW_HIDE);
                SetWindowLongA(tray, GWL_EXSTYLE, original_ex);
            }
        }
    }
}
