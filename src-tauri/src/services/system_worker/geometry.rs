use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Manager};
use windows::core::BOOL;
use windows::Win32::Foundation::{HWND, LPARAM};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::UI::WindowsAndMessaging::{GetWindowLongW, GetWindowThreadProcessId, IsWindowVisible, GWL_EXSTYLE};
use crate::state::*;
use super::super::hooks::{COVERS_DIRTY, VISIBILITY_THREAD};
use super::super::mouse_hit::monitor_rect_for_hwnd;

pub(super) static DESKTOP_RECOVERY_GEN: AtomicU64 = AtomicU64::new(0);
const DESKTOP_RECOVERY_DELAYS_MS: [u64; 3] = [0, 120, 300];

/// Start takes the foreground a moment before it appears, and judging the windows under it in that
/// moment would flash the dock. But its window can also stay foreground after closing, off screen,
/// so this only holds for a moment or the dock could stay hidden with Start gone.
pub(super) fn start_counts_as_shown(start_open: bool, on_screen: bool, since_focused: Duration) -> bool {
    const APPEARING: Duration = Duration::from_millis(1000);
    start_open && (on_screen || since_focused < APPEARING)
}

/// Start doesn't reach the top of the screen, so it has no say over the notch. Judged like any other
/// window it would count as "nothing overlaps", and a Smart notch hidden by a maximized window would
/// come down for as long as Start is open.
pub(super) fn notch_overlap_during_start(start_shown: bool, computed: bool, last: bool) -> bool {
    if start_shown { last } else { computed }
}

pub(super) fn cursor_monitor_origin() -> Option<(i32, i32)> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoA, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    unsafe {
        let mut pt = POINT::default();
        if GetCursorPos(&mut pt).is_err() {
            return None;
        }
        let h_monitor = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        if GetMonitorInfoA(h_monitor, &mut mi).as_bool() {
            Some((mi.rcMonitor.left, mi.rcMonitor.top))
        } else {
            None
        }
    }
}

/// What the z-order shows on one monitor: the windows down to (and including) the first maximized
/// or monitor-sized one, which hides everything below it.
pub(super) struct MonitorCover {
    pub(super) origin: (i32, i32),
    pub(super) bottom: i32,
    pub(super) rects: Vec<windows::Win32::Foundation::RECT>,
    pub(super) covered: bool,
    pub(super) fullscreen: bool,
}

struct CoverScan {
    own_pid: u32,
    desktop_stop_hwnd: Option<isize>,
    monitors: Vec<MonitorCover>,
}

/// True when `EnumWindows` (top-to-bottom z-order) has reached the focused desktop window
/// (e.g. `WorkerW` raised by Win+D). Any window behind it is hidden beneath the desktop and
/// must not keep overlap or fullscreen state latched.
pub(super) fn should_stop_cover_scan_at_desktop(hwnd_raw: isize, desktop_stop_hwnd: Option<isize>) -> bool {
    desktop_stop_hwnd == Some(hwnd_raw)
}

/// Trigger desktop surface recovery only on a fresh transition into the desktop once startup
/// splash has finished, so idling on the desktop or starting on an empty desktop never loops.
pub(super) fn should_trigger_desktop_recovery(
    was_desktop_active: bool,
    desktop_active: bool,
    startup_ready: bool,
) -> bool {
    startup_ready && !was_desktop_active && desktop_active
}

/// Guard for each delayed step of the Win+D / Win+M surface recovery burst.
pub(super) fn should_run_recovery_step(
    shutting_down: bool,
    current_gen: u64,
    expected_gen: u64,
    foreground_fullscreen: bool,
) -> bool {
    !shutting_down && current_gen == expected_gen && !foreground_fullscreen
}

pub(super) fn schedule_desktop_surface_recovery(app: AppHandle, gen: u64) {
    crate::diagnostics::log("desktop_recovery: Win+D/Win+M desktop focus detected, scheduling topmost+repaint burst");
    std::thread::spawn(move || {
        for delay_ms in DESKTOP_RECOVERY_DELAYS_MS {
            if delay_ms > 0 {
                std::thread::sleep(Duration::from_millis(delay_ms));
            }
            if !should_run_recovery_step(
                SHUTTING_DOWN.load(Ordering::Relaxed) || MENU_IS_OPEN.load(Ordering::Relaxed),
                DESKTOP_RECOVERY_GEN.load(Ordering::SeqCst),
                gen,
                CURRENT_FOREGROUND_FULLSCREEN.load(Ordering::Relaxed),
            ) {
                return;
            }
            if delay_ms > 0 {
                COVERS_DIRTY.store(true, Ordering::Relaxed);
                if let Some(t) = VISIBILITY_THREAD.get() {
                    t.unpark();
                }
            }
            for (label, win) in app.webview_windows() {
                if !(is_dock_label(&label) || is_notch_label(&label)) {
                    continue;
                }
                if crate::direct_flip::is_hidden(&label) {
                    continue;
                }
                if let Ok(hwnd) = win.hwnd() {
                    let visible = unsafe { IsWindowVisible(hwnd).as_bool() };
                    if visible {
                        crate::utils::re_assert_topmost_and_repaint(hwnd);
                    }
                }
            }
        }
    });
}

/// True when a window rect actually intersects the monitor's bounds. Filters out
/// Windows' off-screen minimized park around (-32000, -32000) during SW_RESTORE.
pub(super) fn rect_intersects_monitor(rect: windows::Win32::Foundation::RECT, screen: windows::Win32::Foundation::RECT) -> bool {
    rect.left < screen.right
        && rect.right > screen.left
        && rect.top < screen.bottom
        && rect.bottom > screen.top
}

/// True when a window should be ignored during z-order monitor cover scanning:
/// our own process windows, tool windows, and click-through transparent overlays.
pub(super) fn should_skip_cover_window(own_pid: u32, pid: u32, ex_style: u32) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT};
    pid == own_pid || (ex_style & (WS_EX_TOOLWINDOW.0 | WS_EX_TRANSPARENT.0)) != 0
}

/// True when `rect` covers `screen` within a 2px DPI rounding tolerance (matching `is_window_fullscreen`).
pub(super) fn rect_covers_monitor(rect: windows::Win32::Foundation::RECT, screen: windows::Win32::Foundation::RECT) -> bool {
    rect.left <= screen.left + 2
        && rect.top <= screen.top + 2
        && rect.right >= screen.right - 2
        && rect.bottom >= screen.bottom - 2
}

unsafe extern "system" fn cover_scan_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Dwm::DWMWA_CLOAKED;
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoA, MonitorFromRect, MONITORINFO, MONITOR_DEFAULTTONULL};
    use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetWindowRect, IsIconic, IsZoomed};
    let scan = &mut *(lparam.0 as *mut CoverScan);
    if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
        return true.into();
    }
    if should_stop_cover_scan_at_desktop(hwnd.0 as isize, scan.desktop_stop_hwnd) {
        return false.into();
    }
    let mut pid = 0u32;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
    if should_skip_cover_window(scan.own_pid, pid, ex_style) {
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
    let mut rect = RECT::default();
    let has_rect = DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &mut rect as *mut _ as *mut _, std::mem::size_of::<RECT>() as u32).is_ok()
        || GetWindowRect(hwnd, &mut rect).is_ok();
    if !has_rect {
        return true.into();
    }
    let monitor = MonitorFromRect(&rect, MONITOR_DEFAULTTONULL);
    if monitor.is_invalid() {
        return true.into();
    }
    let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
    if !GetMonitorInfoA(monitor, &mut mi).as_bool() {
        return true.into();
    }
    let screen = mi.rcMonitor;
    if !rect_intersects_monitor(rect, screen) {
        return true.into();
    }
    let origin = (screen.left, screen.top);
    let index = match scan.monitors.iter().position(|m| m.origin == origin) {
        Some(i) => i,
        None => {
            scan.monitors.push(MonitorCover { origin, bottom: screen.bottom, rects: Vec::new(), covered: false, fullscreen: false });
            scan.monitors.len() - 1
        }
    };
    let entry = &mut scan.monitors[index];
    if entry.covered {
        return true.into();
    }
    entry.rects.push(rect);
    // Small windows (popups, picture-in-picture) above a fullscreen app don't decide whether the
    // monitor is fullscreen; a maximized or monitor-sized window does.
    let covers = rect_covers_monitor(rect, screen);
    if covers || IsZoomed(hwnd).as_bool() {
        entry.covered = true;
        entry.fullscreen = crate::utils::is_window_fullscreen(hwnd);
    }
    true.into()
}

/// Per monitor, the windows that are not hidden behind a maximized or monitor-sized one. Read from
/// the z-order rather than focus, so a window keeps its monitor's panels hidden while another
/// monitor has focus.
pub(super) fn scan_monitor_covers(own_pid: u32, desktop_stop_hwnd: Option<isize>) -> Vec<MonitorCover> {
    use windows::Win32::UI::WindowsAndMessaging::EnumWindows;
    let mut scan = CoverScan { own_pid, desktop_stop_hwnd, monitors: Vec::new() };
    unsafe {
        let _ = EnumWindows(Some(cover_scan_proc), LPARAM(&mut scan as *mut CoverScan as isize));
    }
    scan.monitors
}

/// Monitor whose overlap and fullscreen state follow the foreground window rather than the
/// z-order scan. Returns `None` unless the foreground window was actually measured (`fg_info`)
/// or is a known shell surface, so transient/unmeasured windows never claim a monitor.
pub(super) fn resolve_focused_monitor(
    hwnd_valid: bool,
    is_desktop_focused: bool,
    is_known_shell: bool,
    cursor_origin: Option<(i32, i32)>,
    fg_screen_origin: Option<(i32, i32)>,
) -> Option<(i32, i32)> {
    if !hwnd_valid || is_desktop_focused {
        None
    } else if is_known_shell {
        cursor_origin
    } else {
        fg_screen_origin
    }
}

/// Fullscreen state of the monitor at `origin`. The focused monitor keeps the foreground check;
/// the others use the z-order scan.
pub(super) fn monitor_fullscreen(origin: (i32, i32), focused_monitor: Option<(i32, i32)>, focused_is_fullscreen: bool, covered: &[(i32, i32)]) -> bool {
    if focused_monitor == Some(origin) { focused_is_fullscreen } else { covered.contains(&origin) }
}

pub(super) fn rect_overlaps_dock(
    monitor_left: i32,
    monitor_bottom: i32,
    fg_rect: windows::Win32::Foundation::RECT,
    dr: crate::types::IntRect,
    scale: f64,
) -> bool {
    let d_left = monitor_left + (dr.x as f64 * scale) as i32;
    let d_right = d_left + (dr.width as f64 * scale) as i32;
    let trigger_y = monitor_bottom - (56.0 * scale) as i32;
    fg_rect.left < d_right - 4 && fg_rect.right > d_left + 4 && fg_rect.bottom > trigger_y + 4
}

pub(super) fn rect_overlaps_notch(
    monitor_left: i32,
    monitor_top: i32,
    fg_rect: windows::Win32::Foundation::RECT,
    nr: crate::types::IntRect,
    scale: f64,
) -> bool {
    if nr.width <= 0 || nr.height <= 0 {
        return false;
    }
    let n_left = monitor_left + (nr.x as f64 * scale) as i32;
    let n_right = n_left + (nr.width as f64 * scale) as i32;
    let trigger_y = monitor_top + ((nr.y.max(0) + 36) as f64 * scale) as i32;
    fg_rect.left < n_right - 4 && fg_rect.right > n_left + 4 && fg_rect.top < trigger_y - 4
}

pub(super) fn is_overflow_flyout_class(class: &str) -> bool {
    matches!(
        class,
        "TopLevelWindowForOverflowXamlIsland" | "NotifyIconOverflowWindow"
    )
}

pub(super) fn is_overflow_flyout_active(hwnd: HWND) -> bool {
    use windows::Win32::Graphics::Dwm::DWMWA_CLOAKED;
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowA, GetAncestor, GetClassNameA, GA_ROOT,
    };

    const OVERFLOW_CLASSES: [&std::ffi::CStr; 2] = [
        c"TopLevelWindowForOverflowXamlIsland",
        c"NotifyIconOverflowWindow",
    ];

    unsafe {
        if !hwnd.is_invalid() {
            let root = GetAncestor(hwnd, GA_ROOT);
            let target = if !root.is_invalid() && !root.0.is_null() {
                root
            } else {
                hwnd
            };
            let mut buf = [0u8; 64];
            let len = GetClassNameA(target, &mut buf).max(0) as usize;
            if let Ok(class) = std::str::from_utf8(&buf[..len]) {
                if is_overflow_flyout_class(class) {
                    return true;
                }
            }
        }

        OVERFLOW_CLASSES.iter().any(|class| {
            FindWindowA(
                windows::core::PCSTR(class.as_ptr() as *const u8),
                windows::core::PCSTR::null(),
            )
            .ok()
            .is_some_and(|w| {
                if w.is_invalid() || !IsWindowVisible(w).as_bool() {
                    return false;
                }
                let mut cloaked = 0u32;
                !(DwmGetWindowAttribute(
                    w,
                    DWMWA_CLOAKED,
                    &mut cloaked as *mut _ as *mut _,
                    std::mem::size_of::<u32>() as u32,
                )
                .is_ok()
                    && cloaked != 0)
            })
        })
    }
}

pub(super) fn should_inherit_maximized_owner(
    has_hwnd: bool,
    is_known_shell: bool,
    should_overlap: bool,
    dock_overflow_active: bool,
    has_maximized_owner: bool,
) -> bool {
    has_hwnd && !is_known_shell && !should_overlap && !dock_overflow_active && has_maximized_owner
}

/// Walks `GW_OWNER` up to 8 hops to find a visible, non-minimized, maximized owner on the
/// same monitor as `hwnd`, returning `(owner_monitor_rect, owner_window_rect)`.
pub(super) fn maximized_owner_monitor(
    hwnd: HWND,
) -> Option<(
    windows::Win32::Foundation::RECT,
    windows::Win32::Foundation::RECT,
)> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Dwm::DWMWA_CLOAKED;
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoA, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindow, GetWindowRect, IsIconic, IsZoomed, GW_OWNER,
    };

    if hwnd.is_invalid() {
        return None;
    }
    let hwnd_mon = monitor_rect_for_hwnd(hwnd)?;
    let mut current = hwnd;
    unsafe {
        for _ in 0..8 {
            let Ok(owner) = GetWindow(current, GW_OWNER) else {
                break;
            };
            if owner.is_invalid() || owner == current {
                break;
            }
            let mut cloaked = 0u32;
            let is_cloaked = DwmGetWindowAttribute(
                owner,
                DWMWA_CLOAKED,
                &mut cloaked as *mut _ as *mut _,
                std::mem::size_of::<u32>() as u32,
            )
            .is_ok()
                && cloaked != 0;
            if !is_cloaked
                && IsWindowVisible(owner).as_bool()
                && !IsIconic(owner).as_bool()
                && IsZoomed(owner).as_bool()
                && monitor_rect_for_hwnd(owner) == Some(hwnd_mon)
            {
                let h_monitor = MonitorFromWindow(owner, MONITOR_DEFAULTTONEAREST);
                let mut mi = MONITORINFO {
                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                    ..Default::default()
                };
                let mut owner_rect = RECT::default();
                if !h_monitor.is_invalid()
                    && GetMonitorInfoA(h_monitor, &mut mi).as_bool()
                    && GetWindowRect(owner, &mut owner_rect).is_ok()
                    && rect_intersects_monitor(owner_rect, mi.rcMonitor)
                {
                    return Some((mi.rcMonitor, owner_rect));
                }
            }
            current = owner;
        }
    }
    None
}
