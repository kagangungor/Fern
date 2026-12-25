use std::sync::atomic::{AtomicBool, AtomicI32, AtomicI64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use crate::state::{is_dock_label, is_notch_label, SHUTTING_DOWN};

pub(in crate::services) static MH_LAST_MAIN_IGNORE: AtomicI32 = AtomicI32::new(-1);
pub(in crate::services) static MH_LAST_DOCK_IGNORE: AtomicI32 = AtomicI32::new(-1);
pub(in crate::services) static MH_LAST_OV_IGNORE: AtomicI32 = AtomicI32::new(-1);
pub(super) static MH_LAST_EDGE_HOVER: AtomicI32 = AtomicI32::new(-1);
pub(super) static MH_LAST_TOP_EDGE_HOVER: AtomicI32 = AtomicI32::new(-1);
pub(super) static MH_LAST_LEFT_EDGE_HOVER: AtomicI32 = AtomicI32::new(-1);
pub(super) static MH_LAST_RIGHT_EDGE_HOVER: AtomicI32 = AtomicI32::new(-1);
pub(super) static MH_DOCK_EXPIRY_MS: AtomicI64 = AtomicI64::new(0);
pub(super) static MH_TOPBAR_EXPIRY_MS: AtomicI64 = AtomicI64::new(0);
pub(super) static MH_LEFT_EXPIRY_MS: AtomicI64 = AtomicI64::new(0);
pub(super) static MH_VOLUME_ENTER_MS: AtomicI64 = AtomicI64::new(0);
pub(super) static MH_BRIGHTNESS_ENTER_MS: AtomicI64 = AtomicI64::new(0);

pub(super) fn edge_dwell_met(entered: &AtomicI64, inside: bool, now: i64, dwell_ms: i64) -> bool {
    if !inside {
        entered.store(0, Ordering::Relaxed);
        return false;
    }
    let since = entered.load(Ordering::Relaxed);
    if since == 0 {
        entered.store(now, Ordering::Relaxed);
    }
    dwell_ms <= 0 || (since != 0 && now - since >= dwell_ms)
}

pub(super) fn edge_dwell_waiting(inside: bool, confirmed: bool) -> bool {
    inside && !confirmed
}
pub(super) static MH_RIGHT_EXPIRY_MS: AtomicI64 = AtomicI64::new(0);
pub(super) static MH_LAST_MONITOR_UPDATE_MS: AtomicI64 = AtomicI64::new(0);
pub(super) static MH_CACHED_MON_POS: Mutex<Option<(i32, i32)>> = Mutex::new(None);
pub(super) static MH_CACHED_MON_SIZE: Mutex<Option<(u32, u32)>> = Mutex::new(None);
pub(super) static MH_CACHED_DOCK_MON_POS: Mutex<Option<(i32, i32)>> = Mutex::new(None);
pub(super) static MH_CACHED_DOCK_MON_SIZE: Mutex<Option<(u32, u32)>> = Mutex::new(None);
pub(super) static MH_CACHED_NOTCH_MON_POS: Mutex<Option<(i32, i32)>> = Mutex::new(None);
pub(super) static MH_CACHED_NOTCH_MON_SIZE: Mutex<Option<(u32, u32)>> = Mutex::new(None);

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}

pub(super) static MOUSE_X: AtomicI32 = AtomicI32::new(0);
pub(super) static MOUSE_Y: AtomicI32 = AtomicI32::new(0);
/// The cursor moved without the hook hearing of it, as it does over elevated windows, so no click reaches it either.
pub(super) static MOUSE_HOOK_SILENT: AtomicBool = AtomicBool::new(false);
pub(super) static MENU_DISMISS_PENDING: AtomicBool = AtomicBool::new(false);
pub(super) static MOUSE_DIRTY: AtomicBool = AtomicBool::new(false);
pub(super) static MOUSE_WORKER: OnceLock<std::thread::Thread> = OnceLock::new();
pub(super) static MOUSE_WORKER_LAST_MS: AtomicI64 = AtomicI64::new(0);
pub(super) static MOUSE_WORKER_LAST_PANIC_MS: AtomicI64 = AtomicI64::new(0);

/// Without the hook a click beside an open menu would close nothing, so the dock window has to catch it.
pub(super) fn menu_takes_all_clicks(label: &str) -> bool {
    if crate::state::menu_holds_window(label) {
        return true;
    }
    if !MOUSE_HOOK_SILENT.load(Ordering::Relaxed) || !crate::state::MENU_IS_OPEN.load(Ordering::Relaxed) {
        return false;
    }
    crate::state::MENU_OWNER_LABEL
        .lock()
        .ok()
        .and_then(|owner| owner.as_deref().map(|o| o == label))
        .unwrap_or(true)
}

pub fn mouse_worker_report() -> String {
    let last = MOUSE_WORKER_LAST_MS.load(Ordering::Relaxed);
    let ago = if last == 0 {
        "never".to_string()
    } else {
        format!("{}ms ago", now_ms() - last)
    };
    format!(
        "Mouse worker: last pass {ago}, click-through dock={} notch={} overlay={}",
        MH_LAST_DOCK_IGNORE.load(Ordering::Relaxed),
        MH_LAST_MAIN_IGNORE.load(Ordering::Relaxed),
        MH_LAST_OV_IGNORE.load(Ordering::Relaxed),
    )
}

/// Hover intent for the top edge: touching the band starts a dwell clock, and the edge only arms
/// (peek, claim input) after resting there for fern-notch-edge-delay ms (0 = instant).
/// Stops a pass-through to a maximized window's title bar from triggering it.
pub(super) const TOP_EDGE_DWELL_MS: i64 = 200;
pub(super) const TOP_EDGE_POLL_MS: u64 = 40;
pub(super) static CURSOR_RECHECK_PENDING: AtomicBool = AtomicBool::new(false);

/// The webview only learns the cursor left through mouse events, and a click-through window gets none.
/// So when the hit test makes the dock click-through with the hover still on (the cursor was over a
/// preview that closed, say), only the backend can end it. Left on, it keeps a Smart dock from hiding.
pub(super) fn dock_hover_went_stale(should_ignore: bool, hovered: bool) -> bool {
    should_ignore && hovered
}

/// A hover running out needs another look when it expires, and a still cursor won't trigger one.
pub(super) fn hover_waits_on_expiry(is_hovered: bool, final_hover: bool) -> bool {
    final_hover && !is_hovered
}

/// Returns the sibling panel labels to dismiss immediately when `active_label` triggers an active
/// edge hover on its monitor. On single-monitor setups (or when `active_edge` is false), returns empty.
pub(super) fn cross_monitor_handoff_targets<'a>(
    active_label: &str,
    active_edge: bool,
    all_labels: &[&'a str],
) -> Vec<&'a str> {
    if !active_edge {
        return Vec::new();
    }
    all_labels
        .iter()
        .copied()
        .filter(|&label| label != active_label)
        .collect()
}

pub(super) fn handoff_other_dock_windows(app_handle: &AppHandle, active_label: &str) {
    let labels: Vec<String> = app_handle
        .webview_windows()
        .into_keys()
        .filter(|l| is_dock_label(l))
        .collect();
    let label_refs: Vec<&str> = labels.iter().map(String::as_str).collect();
    for other in cross_monitor_handoff_targets(active_label, true, &label_refs) {
        if other == "dock" {
            MH_DOCK_EXPIRY_MS.store(0, Ordering::Relaxed);
            if crate::state::get_flag(crate::state::dock_hovered(), "dock") {
                crate::state::set_flag(crate::state::dock_hovered(), "dock", false);
                let _ = app_handle.emit_to("dock", "dock-cursor-left", ());
            }
            if MH_LAST_EDGE_HOVER
                .compare_exchange(1, 0, Ordering::Relaxed, Ordering::Relaxed)
                .is_ok()
            {
                let _ = app_handle.emit_to("dock", "dock-edge-hover", false);
            }
        } else {
            crate::state::set_i64(crate::state::dock_extra_expiry_ms(), other, 0);
            if crate::state::get_flag(crate::state::dock_hovered(), other) {
                crate::state::set_flag(crate::state::dock_hovered(), other, false);
                let _ = app_handle.emit_to(other, "dock-cursor-left", ());
            }
            if crate::state::get_i32(crate::state::dock_extra_last_edge_hover(), other, 0) == 1 {
                crate::state::set_i32(crate::state::dock_extra_last_edge_hover(), other, 0);
                let _ = app_handle.emit_to(other, "dock-edge-hover", false);
            }
        }
    }
}

pub(super) fn handoff_other_notch_windows(app_handle: &AppHandle, active_label: &str) {
    let labels: Vec<String> = app_handle
        .webview_windows()
        .into_keys()
        .filter(|l| is_notch_label(l))
        .collect();
    let label_refs: Vec<&str> = labels.iter().map(String::as_str).collect();
    for other in cross_monitor_handoff_targets(active_label, true, &label_refs) {
        if other == "main" {
            MH_TOPBAR_EXPIRY_MS.store(0, Ordering::Relaxed);
            if crate::state::get_flag(crate::state::notch_hovered(), "main") {
                crate::state::set_flag(crate::state::notch_hovered(), "main", false);
                let _ = app_handle.emit_to("main", "notch-cursor-left", ());
            }
            if MH_LAST_TOP_EDGE_HOVER
                .compare_exchange(1, 0, Ordering::Relaxed, Ordering::Relaxed)
                .is_ok()
            {
                let _ = app_handle.emit_to("main", "notch-edge-hover", false);
            }
        } else {
            crate::state::set_i64(crate::state::notch_extra_expiry_ms(), other, 0);
            if crate::state::get_flag(crate::state::notch_hovered(), other) {
                crate::state::set_flag(crate::state::notch_hovered(), other, false);
                let _ = app_handle.emit_to(other, "notch-cursor-left", ());
            }
            if crate::state::get_i32(crate::state::notch_extra_last_edge_hover(), other, 0) == 1 {
                crate::state::set_i32(crate::state::notch_extra_last_edge_hover(), other, 0);
                let _ = app_handle.emit_to(other, "notch-edge-hover", false);
            }
        }
    }
}

/// Re-runs the hit test for a cursor that hasn't moved, when what's under it changed.
pub fn request_cursor_recheck() {
    if SHUTTING_DOWN.load(Ordering::Relaxed) {
        return;
    }
    MOUSE_DIRTY.store(true, Ordering::Relaxed);
    if let Some(worker) = MOUSE_WORKER.get() {
        worker.unpark();
    }
}

/// Marks the overlay hit-test cache as click-through immediately (used when hiding or going idle).
pub fn mark_overlay_click_through() {
    MH_LAST_OV_IGNORE.store(1, Ordering::Relaxed);
}

pub(super) fn should_ignore_overlay_cursor(
    window_visible: bool,
    in_splash: bool,
    active_mode: u8,
    over_volume: bool,
    over_brightness: bool,
    in_mixer: bool,
) -> bool {
    if !window_visible || in_splash {
        return true;
    }
    match active_mode {
        crate::state::OVERLAY_MODE_VOLUME => !(over_volume || in_mixer),
        crate::state::OVERLAY_MODE_BRIGHTNESS => !over_brightness,
        _ => true,
    }
}

pub(super) fn top_edge_armed(app_handle: &AppHandle, label: &str, in_band: bool, now: i64) -> bool {
    let enter = crate::state::notch_edge_enter_ms();
    let armed = crate::state::notch_edge_armed();
    // A fixed notch is always visible, so no gate.
    let fixed = crate::monitors::resolve_mode_for_label(app_handle, crate::types::WindowKind::Notch, label) == "fixed";
    if !in_band || fixed {
        crate::state::set_i64(enter, label, 0);
        crate::state::set_flag(armed, label, false);
        return false;
    }
    if crate::state::get_flag(armed, label) {
        return true;
    }
    let dwell_ms = crate::utils::get_setting_str(app_handle, "fern-notch-edge-delay")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(TOP_EDGE_DWELL_MS)
        .clamp(0, 2000);
    if dwell_ms <= 0 {
        crate::state::set_flag(armed, label, true);
        return true;
    }
    let entered = crate::state::get_i64(enter, label, 0);
    if entered == 0 {
        crate::state::set_i64(enter, label, now);
        CURSOR_RECHECK_PENDING.store(true, Ordering::Relaxed);
        return false;
    }
    if now - entered >= dwell_ms {
        crate::state::set_flag(armed, label, true);
        return true;
    }
    CURSOR_RECHECK_PENDING.store(true, Ordering::Relaxed);
    false
}

pub(super) fn edge_area_narrow(app_handle: &AppHandle, key: &str) -> bool {
    crate::utils::get_setting_str(app_handle, key).as_deref() == Some("narrow")
}

pub(super) fn edge_area_allows_x(narrow: bool, span: Option<(i32, i32)>, cursor_x: i32, pad: i32) -> bool {
    !narrow || span.map_or(true, |(l, r)| cursor_x >= l - pad && cursor_x <= r + pad)
}

pub(super) fn overlay_edge_y_span(mon_y: i32, mon_h: i32, scale: f64) -> (i32, i32) {
    let nh = (196.0 * scale) as i32;
    let ny = mon_y + (mon_h / 2) - (nh / 2);
    (ny, ny + nh)
}

pub(super) fn notch_x_span_for(label: &str, scale: f64) -> Option<(i32, i32)> {
    let (win_pos, _) = crate::state::main_window_rects().lock().ok().and_then(|m| m.get(label).copied())?;
    let r = crate::state::notch_overlap_rects()
        .try_lock()
        .ok()
        .and_then(|m| m.get(label).copied())
        .or_else(|| {
            crate::state::notch_rects()
                .try_lock()
                .ok()
                .and_then(|m| m.get(label).copied())
        })?;
    if r.width <= 0 || r.height <= 0 {
        return None;
    }
    let (scale_x, _) = crate::state::get_window_css_scale(label, scale);
    let left = win_pos.x + (r.x as f64 * scale_x).floor() as i32;
    Some((left, win_pos.x + ((r.x + r.width) as f64 * scale_x).ceil() as i32))
}

pub(super) fn should_suppress_notch_for_mode(mode: &str) -> bool {
    mode != "fixed"
}

pub(super) fn should_ignore_notch_cursor(suppressed: bool, interactive: bool) -> bool {
    suppressed || !interactive
}

/// Smart and Peek notches stay hidden while a fullscreen window covers their monitor,
/// or whenever the notch is permanently turned off via `fern-notch-enabled`.
pub(super) fn notch_suppressed(app_handle: &AppHandle, label: &str) -> bool {
    if crate::utils::get_setting_str(app_handle, "fern-notch-enabled").as_deref() == Some("false") {
        return true;
    }
    crate::state::get_flag(crate::state::notch_fullscreen(), label)
        && should_suppress_notch_for_mode(&crate::monitors::resolve_mode_for_label(
            app_handle,
            crate::types::WindowKind::Notch,
            label,
        ))
}

pub(super) fn dock_edge_hover_allowed(fullscreen_on_dock: bool, at_bottom_edge: bool, dock_hovered: bool) -> bool {
    !fullscreen_on_dock && (at_bottom_edge || dock_hovered)
}

/// Converts a CSS-pixel rect inside a window at `(win_x, win_y)` to physical screen bounds
/// `(left, top, right, bottom)`, rounding outwards so fractional DPI edges are never clipped.
pub(super) fn css_rect_to_physical_bounds_xy(
    win_x: i32,
    win_y: i32,
    r: crate::types::IntRect,
    scale_x: f64,
    scale_y: f64,
) -> (i32, i32, i32, i32) {
    let left = win_x + (r.x as f64 * scale_x).floor() as i32;
    let top = win_y + (r.y as f64 * scale_y).floor() as i32;
    let right = win_x + ((r.x + r.width) as f64 * scale_x).ceil() as i32;
    let bottom = win_y + ((r.y + r.height) as f64 * scale_y).ceil() as i32;
    (left, top, right, bottom)
}

#[cfg(test)]
pub(super) fn css_rect_to_physical_bounds(win_x: i32, win_y: i32, r: crate::types::IntRect, scale: f64) -> (i32, i32, i32, i32) {
    css_rect_to_physical_bounds_xy(win_x, win_y, r, scale, scale)
}
