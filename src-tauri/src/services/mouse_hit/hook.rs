use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, SetWindowsHookExW, MSLLHOOKSTRUCT, WH_MOUSE_LL, WM_LBUTTONDOWN, WM_MBUTTONDOWN, WM_MOUSEMOVE,
    WM_RBUTTONDOWN, WM_XBUTTONDOWN,
};
use crate::state::{CURRENT_FOREGROUND_FULLSCREEN, SHUTTING_DOWN};
use super::hit_test::process_mouse_move;
use super::state::{
    now_ms, CURSOR_RECHECK_PENDING, MENU_DISMISS_PENDING, MH_CACHED_DOCK_MON_POS,
    MH_CACHED_DOCK_MON_SIZE, MH_LAST_LEFT_EDGE_HOVER, MH_LEFT_EXPIRY_MS, MOUSE_DIRTY,
    MOUSE_HOOK_SILENT, MOUSE_WORKER, MOUSE_WORKER_LAST_MS, MOUSE_WORKER_LAST_PANIC_MS, MOUSE_X,
    MOUSE_Y, TOP_EDGE_POLL_MS,
};

fn start_mouse_worker(app_handle: AppHandle) {
    let worker = std::thread::Builder::new()
        .name("mouse-worker".into())
        .spawn(move || loop {
            // A pending dwell has to finish with a still cursor, but the hook only fires on movement,
            // so also wake on a timer.
            if CURSOR_RECHECK_PENDING.load(Ordering::Relaxed) {
                std::thread::park_timeout(Duration::from_millis(TOP_EDGE_POLL_MS));
                MOUSE_DIRTY.store(true, Ordering::Relaxed);
            } else {
                std::thread::park();
            }
            if MENU_DISMISS_PENDING.swap(false, Ordering::Relaxed) {
                crate::services::dismiss_dock_menu();
            }
            if !MOUSE_DIRTY.swap(false, Ordering::Relaxed) {
                continue;
            }
            let cursor = windows::Win32::Foundation::POINT {
                x: MOUSE_X.load(Ordering::Relaxed),
                y: MOUSE_Y.load(Ordering::Relaxed),
            };
            if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                process_mouse_move(&app_handle, cursor)
            }))
            .is_err()
            {
                let now = now_ms();
                let last_panic = MOUSE_WORKER_LAST_PANIC_MS.load(Ordering::Relaxed);
                if last_panic == 0 || now - last_panic >= 10_000 {
                    MOUSE_WORKER_LAST_PANIC_MS.store(now, Ordering::Relaxed);
                    crate::diagnostics::log("mouse-worker: recovered from panic in process_mouse_move");
                }
            }
            MOUSE_WORKER_LAST_MS.store(now_ms(), Ordering::Relaxed);
            std::thread::sleep(Duration::from_millis(32));
        });
    if let Ok(worker) = worker {
        let _ = MOUSE_WORKER.set(worker.thread().clone());
    }
}

static MOUSE_HOOK_THREAD: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
const MOUSE_HOOK_PAUSE: u32 = windows::Win32::UI::WindowsAndMessaging::WM_APP + 10;

pub fn set_mouse_hook_paused(paused: bool) {
    let thread = MOUSE_HOOK_THREAD.load(Ordering::SeqCst);
    if thread != 0 {
        // SAFETY: `thread` is the Win32 thread ID of the message-pumping `mouse-hook` thread.
        unsafe {
            let _ = windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW(
                thread,
                MOUSE_HOOK_PAUSE,
                WPARAM(paused as usize),
                LPARAM(0),
            );
        }
    }
}

fn start_mouse_hook_thread() {
    // SAFETY: Dedicated Win32 message-loop thread installing/uninstalling `WH_MOUSE_LL` on itself.
    let _ = std::thread::Builder::new().name("mouse-hook".into()).spawn(|| unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{
            DispatchMessageW, GetMessageW, PeekMessageW, TranslateMessage, UnhookWindowsHookEx,
            MSG, PM_NOREMOVE, WM_USER,
        };
        let install = || {
            SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook_proc), None, 0)
                .inspect_err(|e| crate::diagnostics::log(&format!("mouse hook install failed: {e}")))
                .ok()
        };
        let mut hook = install();
        if hook.is_none() {
            return;
        }
        let mut msg = MSG::default();
        let _ = PeekMessageW(&mut msg, None, WM_USER, WM_USER, PM_NOREMOVE);
        MOUSE_HOOK_THREAD.store(
            windows::Win32::System::Threading::GetCurrentThreadId(),
            Ordering::SeqCst,
        );
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            if msg.hwnd.is_invalid() && msg.message == MOUSE_HOOK_PAUSE {
                if msg.wParam.0 == 1 {
                    if let Some(current) = hook.take() {
                        let _ = UnhookWindowsHookEx(current);
                    }
                    MOUSE_DIRTY.store(false, Ordering::Relaxed);
                } else if hook.is_none() {
                    hook = install();
                }
                continue;
            }
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    });
}

/// Mixer bounds (notch + panel) in physical pixels, converted from the overlay's CSS px.
pub(super) fn volume_mixer_physical_rect_for(app: &AppHandle) -> Option<(i32, i32, i32, i32)> {
    let (x, y, width, height) = (*crate::state::VOLUME_MIXER_RECT.lock().ok()?)?;
    let ov_win = app.get_webview_window("overlay")?;
    let monitor = ov_win.primary_monitor().ok().flatten()?;
    let (scale_x, scale_y) = crate::state::get_window_css_scale("overlay", monitor.scale_factor());
    let pos = monitor.position();
    Some((
        pos.x + (x * scale_x).floor() as i32,
        pos.y + (y * scale_y).floor() as i32,
        (width * scale_x).ceil() as i32,
        (height * scale_y).ceil() as i32,
    ))
}

/// The hook only fires on movement, so a cursor that stops just outside the mixer would leave it
/// open. This closes the card once the cursor is off it.
fn setup_volume_mixer_watchdog(app_handle: AppHandle) {
    let mut hook_missed_at: Option<Instant> = None;
    std::thread::spawn(move || loop {
        std::thread::sleep(cursor_watch_interval(hook_missed_at.map(|at| at.elapsed())));
        if SHUTTING_DOWN.load(Ordering::Relaxed) {
            continue;
        }
        let mut pt = windows::Win32::Foundation::POINT::default();
        // SAFETY: `&mut pt` is a valid writable `POINT` out-parameter.
        if unsafe { windows::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut pt) }.is_err() {
            continue;
        }
        // The hook goes silent over elevated windows and while one has the foreground (Task Manager).
        // The cursor being somewhere the hook didn't report proves that, and from then on this loop
        // does the hook's job, or the dock would stay click-through with its clicks going underneath.
        if pt.x != MOUSE_X.load(Ordering::Relaxed) || pt.y != MOUSE_Y.load(Ordering::Relaxed) {
            hook_missed_at = Some(Instant::now());
            MOUSE_HOOK_SILENT.store(true, Ordering::Relaxed);
            crate::memory_saver::note_input();
            MOUSE_X.store(pt.x, Ordering::Relaxed);
            MOUSE_Y.store(pt.y, Ordering::Relaxed);
            MOUSE_DIRTY.store(true, Ordering::Relaxed);
            if let Some(worker) = MOUSE_WORKER.get() {
                worker.unpark();
            }
        }
        let Some((rx, ry, rw, rh)) = volume_mixer_physical_rect_for(&app_handle) else {
            continue;
        };
        let inside = pt.x >= rx && pt.x <= rx + rw && pt.y >= ry && pt.y <= ry + rh;
        if inside {
            continue;
        }
        let at_left_edge = app_handle
            .primary_monitor()
            .ok()
            .flatten()
            .is_some_and(|m| {
                let pos = m.position();
                let size = m.size();
                let on_right = crate::utils::get_setting_str(&app_handle, "fern-volume-side").as_deref() == Some("right");
                let in_band = if on_right { pt.x >= pos.x + size.width as i32 - 8 && pt.x <= pos.x + size.width as i32 } else { pt.x >= pos.x && pt.x <= pos.x + 8 };
                in_band && pt.y >= pos.y && pt.y <= pos.y + size.height as i32
            });
        if !at_left_edge && MH_LAST_LEFT_EDGE_HOVER.swap(0, Ordering::Relaxed) != 0 {
            MH_LEFT_EXPIRY_MS.store(0, Ordering::Relaxed);
            let _ = app_handle.emit("volume-edge-hover", false);
        }
    });
}

/// Slow while the hook reports the cursor, at the hook's own pace for a while after it missed a move.
pub(super) fn cursor_watch_interval(since_hook_missed: Option<Duration>) -> Duration {
    const TAKEOVER: Duration = Duration::from_millis(1000);
    match since_hook_missed {
        Some(elapsed) if elapsed < TAKEOVER => Duration::from_millis(32),
        _ => crate::memory_saver::poll_interval(Duration::from_millis(400)),
    }
}

pub fn setup_mouse_hook(app_handle: AppHandle) {
    setup_volume_mixer_watchdog(app_handle.clone());
    start_mouse_worker(app_handle);
    start_mouse_hook_thread();
}

// SAFETY: OS `WH_MOUSE_LL` callback; when `code >= 0`, `lparam` points to a valid `MSLLHOOKSTRUCT`.
unsafe extern "system" fn mouse_hook_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> windows::Win32::Foundation::LRESULT {
    if code >= 0 && wparam.0 == WM_MOUSEMOVE as usize && !SHUTTING_DOWN.load(Ordering::Relaxed) {
        crate::memory_saver::note_input();
        crate::diagnostics::HOOK_EVENTS.fetch_add(1, Ordering::Relaxed);
        crate::diagnostics::HOOK_LAST_EVENT_MS.store(now_ms(), Ordering::Relaxed);
        let pt = &*(lparam.0 as *const MSLLHOOKSTRUCT);
        MOUSE_X.store(pt.pt.x, Ordering::Relaxed);
        MOUSE_Y.store(pt.pt.y, Ordering::Relaxed);
        MOUSE_HOOK_SILENT.store(false, Ordering::Relaxed);
        MOUSE_DIRTY.store(true, Ordering::Relaxed);
        if let Some(worker) = MOUSE_WORKER.get() {
            worker.unpark();
        }
    }
    if code >= 0 && wparam.0 == WM_LBUTTONDOWN as usize && !SHUTTING_DOWN.load(Ordering::Relaxed) {
        crate::state::FOREGROUND_AT_PRESS.store(windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow().0 as isize, Ordering::Relaxed);
        let pt = (*(lparam.0 as *const MSLLHOOKSTRUCT)).pt;
        if in_show_desktop_corner(pt.x, pt.y) {
            std::thread::spawn(|| crate::commands::send_win_chord(windows::Win32::UI::Input::KeyboardAndMouse::VK_D));
        }
    }
    if code >= 0
        && matches!(wparam.0 as u32, WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_MBUTTONDOWN | WM_XBUTTONDOWN)
        && crate::state::MENU_IS_OPEN.load(Ordering::Relaxed)
        && !on_menu_owner((*(lparam.0 as *const MSLLHOOKSTRUCT)).pt)
    {
        MENU_DISMISS_PENDING.store(true, Ordering::Relaxed);
        if let Some(worker) = MOUSE_WORKER.get() {
            worker.unpark();
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

/// Whether a press goes to the dock window with the open menu, which then closes the menu itself.
fn on_menu_owner(pt: windows::Win32::Foundation::POINT) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, WindowFromPoint, GA_ROOT};
    // SAFETY: Both calls only look windows up and accept any point or handle.
    let root = unsafe { GetAncestor(WindowFromPoint(pt), GA_ROOT) };
    root.0 as isize == crate::state::MENU_OWNER_HWND.load(Ordering::Relaxed)
}

fn in_show_desktop_corner(x: i32, y: i32) -> bool {
    const CORNER: i32 = 6;
    if CURRENT_FOREGROUND_FULLSCREEN.load(Ordering::Relaxed) {
        return false;
    }
    let setting = |key: &str| {
        crate::state::SETTINGS_CACHE
            .get()
            .and_then(|cache| cache.lock().ok())
            .and_then(|guard| guard.get(key).and_then(|v| v.as_str().map(|s| s.to_string())))
    };
    if setting("fern-dock-show-desktop-corner").as_deref() != Some("true") || setting("fern-dock-enabled").as_deref() == Some("false") {
        return false;
    }
    let (Some((mx, my)), Some((mw, mh))) = (
        MH_CACHED_DOCK_MON_POS.lock().ok().and_then(|g| *g),
        MH_CACHED_DOCK_MON_SIZE.lock().ok().and_then(|g| *g),
    ) else {
        return false;
    };
    let (right, bottom) = (mx + mw as i32, my + mh as i32);
    x >= right - CORNER && x < right && y >= bottom - CORNER && y < bottom
}
