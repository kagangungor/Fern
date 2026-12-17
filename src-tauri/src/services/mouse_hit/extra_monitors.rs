use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager};
use crate::state::*;
use crate::utils::re_assert_topmost;
use super::super::appbar::notch_target_top;
use super::probes::{
    caption_buttons_under, foreign_popup_over_window, left_button_held, monitor_rect_for_hwnd,
    should_reassert_topmost_on_ignore_change,
};
use super::state::*;

pub(super) fn hit_test_extra_dock_windows(app_handle: &AppHandle, cursor: windows::Win32::Foundation::POINT, now: i64, _fg_fs: bool) {
    let windows: Vec<(String, tauri::WebviewWindow)> = app_handle.webview_windows().into_iter()
        .filter(|(l, _)| is_dock_label(l) && crate::state::monitor_suffix(l).is_some())
        .collect();

    for (label, dock_win) in windows {
        if !dock_win.is_visible().unwrap_or(false) {
            if crate::state::get_i32(crate::state::dock_extra_last_ignore(), &label, -1) != 1 {
                crate::utils::set_window_click_through(&dock_win, true);
                crate::state::set_i32(crate::state::dock_extra_last_ignore(), &label, 1);
            }
            continue;
        }
        let Ok(hwnd) = dock_win.hwnd() else { continue };
        let Some((mon_x, mon_y, mon_w, mon_h)) = monitor_rect_for_hwnd(hwnd) else { continue };

        let mut is_click_interactive = false;
        let mut dock_span: Option<(i32, i32)> = None;
        let scale = dock_win.scale_factor().unwrap_or(1.0);

        let dock_rect_val = crate::state::dock_window_rects().lock().ok().and_then(|m| m.get(&label).copied());
        if let Some((win_pos, win_size)) = dock_rect_val {
            let in_window = cursor.x >= win_pos.x && cursor.x <= (win_pos.x + win_size.width as i32) &&
                             cursor.y >= win_pos.y && cursor.y <= (win_pos.y + win_size.height as i32);
            if in_window {
                if let Some(r) = crate::state::dock_rects().lock().ok().and_then(|m| m.get(&label).copied()) {
                    let (css_sx, css_sy) = crate::state::get_window_css_scale(&label, scale);
                    let pad_x = (5.0 * css_sx) as i32;
                    let pad_y_top = (8.0 * css_sy) as i32;
                    let pad_y_bottom = (5.0 * css_sy) as i32;
                    let last_ignore = crate::state::get_i32(crate::state::dock_extra_last_ignore(), &label, -1);
                    let hyst = if last_ignore == 0 { (10.0 * css_sx) as i32 } else { 0 };
                    let (left, top, right, bottom) = css_rect_to_physical_bounds_xy(win_pos.x, win_pos.y, r, css_sx, css_sy);
                    let rx = left - pad_x - hyst;
                    let ry = top - pad_y_top - hyst;
                    let rw = (right - left) + (pad_x * 2) + (hyst * 2);
                    let rh = (bottom - top) + pad_y_top + pad_y_bottom + (hyst * 2);
                    if cursor.x >= rx && cursor.x <= (rx + rw) && cursor.y >= ry && cursor.y <= (ry + rh) {
                        is_click_interactive = true;
                    }
                    dock_span = Some((rx, rx + rw));
                }
            }

            if !is_click_interactive && MENU_IS_OPEN.load(Ordering::Relaxed) {
                if let Ok(rect) = MENU_RECT.lock() {
                    if let Some(r) = *rect {
                        let (css_sx, css_sy) = crate::state::get_window_css_scale(&label, scale);
                        let (left, top, right, bottom) = css_rect_to_physical_bounds_xy(win_pos.x, win_pos.y, r, css_sx, css_sy);
                        let rx = left - (5.0 * css_sx) as i32;
                        let ry = top - (5.0 * css_sy) as i32;
                        let rw = (right - left) + (10.0 * css_sx) as i32;
                        let rh = (bottom - top) + (10.0 * css_sy) as i32;
                        if cursor.x >= rx && cursor.x <= (rx + rw) && cursor.y >= ry && cursor.y <= (ry + rh) {
                            is_click_interactive = true;
                        }
                    }
                }
            }
        }

        let in_dock_hover = crate::state::get_flag(crate::state::dock_hovered(), &label);
        let over_dock_span = edge_area_allows_x(
            edge_area_narrow(app_handle, "fern-dock-edge-area"),
            dock_span,
            cursor.x,
            (60.0 * scale) as i32,
        );
        let at_bottom_edge = cursor.y >= (mon_y + mon_h - (8.0 * scale) as i32) &&
                             cursor.x >= mon_x && cursor.x <= (mon_x + mon_w) && over_dock_span;

        let dock_fs = crate::state::get_flag(crate::state::dock_fullscreen(), &label);
        if dock_fs {
            crate::state::set_i64(crate::state::dock_extra_expiry_ms(), &label, 0);
        }

        let blocked_by_popup = (is_click_interactive || at_bottom_edge)
            && foreign_popup_over_window(hwnd, cursor);
        if blocked_by_popup {
            is_click_interactive = false;
        }

        let mut is_hovered = false;
        if dock_edge_hover_allowed(dock_fs, at_bottom_edge && !blocked_by_popup, in_dock_hover && !blocked_by_popup) {
            is_hovered = true;
            crate::state::set_i64(crate::state::dock_extra_expiry_ms(), &label, now + 500);
        }

        if at_bottom_edge && !dock_fs && !blocked_by_popup {
            handoff_other_dock_windows(app_handle, &label);
            if let Some((span_left, span_right)) = dock_span {
                let edge_pad = (60.0 * scale) as i32;
                if cursor.x >= span_left - edge_pad && cursor.x <= span_right + edge_pad {
                    is_click_interactive = true;
                }
            }
        }

        let expiry = crate::state::get_i64(crate::state::dock_extra_expiry_ms(), &label, 0);
        let final_dock_hover = is_hovered || now < expiry;
        if hover_waits_on_expiry(is_hovered, final_dock_hover) {
            CURSOR_RECHECK_PENDING.store(true, Ordering::Relaxed);
        }
        let prev_hover = crate::state::get_i32(crate::state::dock_extra_last_edge_hover(), &label, -1);
        let new_hover = if final_dock_hover { 1 } else { 0 };
        if prev_hover != new_hover {
            let _ = app_handle.emit_to(label.as_str(), "dock-edge-hover", final_dock_hover);
            crate::state::set_i32(crate::state::dock_extra_last_edge_hover(), &label, new_hover);
        }

        let should_ignore = dock_fs || blocked_by_popup || (!is_click_interactive
            && !MENU_IS_OPEN.load(Ordering::Relaxed)
            && !DOCK_IS_DRAGGING.load(Ordering::Relaxed));
        if dock_hover_went_stale(should_ignore, in_dock_hover) {
            crate::state::set_flag(crate::state::dock_hovered(), &label, false);
            let _ = app_handle.emit_to(label.as_str(), "dock-cursor-left", ());
        }
        let prev_ignore = crate::state::get_i32(crate::state::dock_extra_last_ignore(), &label, -1);
        let new_ignore = if should_ignore { 1 } else { 0 };
        if prev_ignore != new_ignore {
            if should_reassert_topmost_on_ignore_change(should_ignore, blocked_by_popup) {
                re_assert_topmost(hwnd);
            }
            crate::utils::set_window_click_through(&dock_win, should_ignore);
            crate::state::set_i32(crate::state::dock_extra_last_ignore(), &label, new_ignore);
        }
    }
}

pub(super) fn hit_test_extra_notch_windows(app_handle: &AppHandle, cursor: windows::Win32::Foundation::POINT, now: i64, fg_fs: bool) {
    let windows: Vec<(String, tauri::WebviewWindow)> = app_handle.webview_windows().into_iter()
        .filter(|(l, _)| is_notch_label(l) && crate::state::monitor_suffix(l).is_some())
        .collect();

    for (label, main_win) in windows {
        if !main_win.is_visible().unwrap_or(false) {
            if crate::state::get_i32(crate::state::notch_extra_last_ignore(), &label, -1) != 1 {
                crate::utils::set_window_click_through(&main_win, true);
                crate::state::set_i32(crate::state::notch_extra_last_ignore(), &label, 1);
            }
            continue;
        }
        let Ok(hwnd) = main_win.hwnd() else { continue };
        let Some((mon_x, mon_y, mon_w, mon_h)) = monitor_rect_for_hwnd(hwnd) else { continue };

        let scale = main_win.scale_factor().unwrap_or(1.0);
        let notch_fs = notch_suppressed(app_handle, &label);
        let in_notch_hover = !notch_fs && crate::state::get_flag(crate::state::notch_hovered(), &label);
        let over_notch_span = edge_area_allows_x(
            edge_area_narrow(app_handle, "fern-notch-edge-area"),
            notch_x_span_for(&label, scale),
            cursor.x,
            (60.0 * scale) as i32,
        );
        let notch_top_y = notch_target_top(mon_x, mon_y, mon_w, mon_h);
        let in_top_band = (notch_top_y == mon_y || cursor.y >= notch_top_y)
            && cursor.y <= (notch_top_y + (8.0 * scale) as i32)
            && cursor.x >= mon_x && cursor.x <= (mon_x + mon_w) && over_notch_span;
        let at_top_edge = top_edge_armed(app_handle, &label, in_top_band && !notch_fs, now);

        let mut is_notch_hovered = false;
        if notch_fs {
            crate::state::set_i64(crate::state::notch_extra_expiry_ms(), &label, 0);
        }
        if at_top_edge || in_notch_hover {
            is_notch_hovered = true;
            crate::state::set_i64(crate::state::notch_extra_expiry_ms(), &label, now + 500);
        }

        let mut is_click_interactive = false;
        let main_rect_val = crate::state::main_window_rects().lock().ok().and_then(|m| m.get(&label).copied());
        if let Some((win_pos, _)) = main_rect_val {
            if let Some(r) = crate::state::notch_rects().lock().ok().and_then(|m| m.get(&label).copied()) {
                if r.width > 0 && r.height > 0 {
                    let (css_sx, css_sy) = crate::state::get_window_css_scale(&label, scale);
                    let pad_x = (20.0 * css_sx) as i32;
                    let pad_y_bottom = (5.0 * css_sy) as i32;
                    let last_ignore = crate::state::get_i32(crate::state::notch_extra_last_ignore(), &label, -1);
                    let hyst = if last_ignore == 0 { (10.0 * css_sx) as i32 } else { 0 };
                    let (left, _, right, _) = css_rect_to_physical_bounds_xy(win_pos.x, win_pos.y, r, css_sx, css_sy);
                    let rx = left - pad_x - hyst;
                    let rw = (right - left) + (pad_x * 2) + (hyst * 2);
                    let y_off = (r.y.max(0) as f64 * css_sy).floor() as i32;
                    let ry_top = if r.y > 0 {
                        (win_pos.y + y_off - (5.0 * css_sy) as i32 - hyst).max(win_pos.y)
                    } else {
                        win_pos.y
                    };
                    let ry_bottom = win_pos.y + y_off + (r.height as f64 * css_sy).ceil() as i32 + pad_y_bottom + hyst;

                    let notch_hidden = crate::state::get_flag(crate::state::notch_hidden(), &label);
                    let hover_active = is_notch_hovered
                        || now < crate::state::get_i64(crate::state::notch_extra_expiry_ms(), &label, 0);
                    if (!notch_hidden || hover_active)
                        && cursor.x >= rx && cursor.x <= (rx + rw) && cursor.y >= ry_top && cursor.y <= ry_bottom {
                        is_click_interactive = true;
                    }

                    let edge_pad = (60.0 * scale) as i32;
                    if !fg_fs && in_top_band && (!notch_hidden || hover_active)
                        && cursor.x >= rx - edge_pad && cursor.x <= rx + rw + edge_pad {
                        is_click_interactive = true;
                    }

                    if left_button_held() {
                        let over_span = cursor.x >= rx - edge_pad && cursor.x <= rx + rw + edge_pad;
                        let over_box = cursor.x >= rx && cursor.x <= rx + rw && cursor.y >= ry_top && cursor.y <= ry_bottom;
                        if over_box || (in_top_band && over_span) {
                            is_click_interactive = true;
                        }
                    }
                }
            }
        }

        if is_click_interactive && !in_notch_hover && !left_button_held() && caption_buttons_under(cursor) {
            is_click_interactive = false;
            is_notch_hovered = false;
            crate::state::set_i64(crate::state::notch_extra_expiry_ms(), &label, 0);
        }

        let blocked_by_popup = (is_click_interactive || in_top_band)
            && foreign_popup_over_window(hwnd, cursor);
        if blocked_by_popup {
            is_click_interactive = false;
            is_notch_hovered = false;
            crate::state::set_i64(crate::state::notch_extra_expiry_ms(), &label, 0);
        }

        if at_top_edge && !notch_fs && is_notch_hovered {
            handoff_other_notch_windows(app_handle, &label);
        }

        let expiry = crate::state::get_i64(crate::state::notch_extra_expiry_ms(), &label, 0);
        let final_notch_hover = is_notch_hovered || now < expiry;
        if hover_waits_on_expiry(is_notch_hovered, final_notch_hover) {
            CURSOR_RECHECK_PENDING.store(true, Ordering::Relaxed);
        }
        let prev_hover = crate::state::get_i32(crate::state::notch_extra_last_edge_hover(), &label, -1);
        let new_hover = if final_notch_hover { 1 } else { 0 };
        if prev_hover != new_hover {
            let _ = app_handle.emit_to(label.as_str(), "notch-edge-hover", final_notch_hover);
            crate::state::set_i32(crate::state::notch_extra_last_edge_hover(), &label, new_hover);
        }

        let final_ignore = should_ignore_notch_cursor(
            notch_fs,
            is_click_interactive,
        );
        if dock_hover_went_stale(final_ignore, in_notch_hover) {
            crate::state::set_flag(crate::state::notch_hovered(), &label, false);
            let _ = app_handle.emit_to(label.as_str(), "notch-cursor-left", ());
        }
        let prev_ignore = crate::state::get_i32(crate::state::notch_extra_last_ignore(), &label, -1);
        let new_ignore = if final_ignore { 1 } else { 0 };
        if prev_ignore != new_ignore {
            if should_reassert_topmost_on_ignore_change(final_ignore, blocked_by_popup) {
                re_assert_topmost(hwnd);
            }
            crate::utils::set_window_click_through(&main_win, final_ignore);
            crate::state::set_i32(crate::state::notch_extra_last_ignore(), &label, new_ignore);
        }
    }
}
