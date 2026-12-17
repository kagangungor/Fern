use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager};
use crate::state::*;
use crate::utils::re_assert_topmost;
use super::super::appbar::notch_target_top;
use super::capture::CAPTURE_UI_ACTIVE;
use super::extra_monitors::{hit_test_extra_dock_windows, hit_test_extra_notch_windows};
use super::hook::volume_mixer_physical_rect_for;
use super::probes::{
    caption_buttons_under, foreign_popup_over_window, left_button_held,
    should_reassert_topmost_on_ignore_change,
};
use super::state::*;

pub(super) unsafe fn process_mouse_move(app_handle: &AppHandle, cursor: windows::Win32::Foundation::POINT) {
    let now = now_ms();
    CURSOR_RECHECK_PENDING.store(false, Ordering::Relaxed);
    {
        {

            // click-through and skipped entirely so the tool owns the screen.
            if CAPTURE_UI_ACTIVE.load(Ordering::Relaxed) {
                if MH_LAST_MAIN_IGNORE.load(Ordering::Relaxed) != 1 {
                    if let Some(w) = app_handle.get_webview_window("main") { crate::utils::set_window_click_through(&w, true); }
                    MH_LAST_MAIN_IGNORE.store(1, Ordering::Relaxed);
                }
                if MH_LAST_DOCK_IGNORE.load(Ordering::Relaxed) != 1 {
                    if let Some(w) = app_handle.get_webview_window("dock") { crate::utils::set_window_click_through(&w, true); }
                    MH_LAST_DOCK_IGNORE.store(1, Ordering::Relaxed);
                }
                if MH_LAST_OV_IGNORE.load(Ordering::Relaxed) != 1 {
                    if let Some(w) = app_handle.get_webview_window("overlay") { crate::utils::set_window_click_through(&w, true); }
                    MH_LAST_OV_IGNORE.store(1, Ordering::Relaxed);
                }
                if MH_LAST_EDGE_HOVER.swap(0, Ordering::Relaxed) != 0 {
                    let _ = app_handle.emit_to("dock", "dock-edge-hover", false);
                }
                if MH_LAST_TOP_EDGE_HOVER.swap(0, Ordering::Relaxed) != 0 {
                    let _ = app_handle.emit_to("main", "notch-edge-hover", false);
                }
                return;
            }

            // Refresh cached monitor info every 1s
            if now - MH_LAST_MONITOR_UPDATE_MS.load(Ordering::Relaxed) > 1000 {
                if let Ok(Some(monitor)) = app_handle.primary_monitor() {
                    let pos = *monitor.position();
                    let size = *monitor.size();
                    *MH_CACHED_MON_POS.lock().unwrap() = Some((pos.x, pos.y));
                    *MH_CACHED_MON_SIZE.lock().unwrap() = Some((size.width, size.height));
                }
                if let Some(monitor) = crate::monitors::monitor_for_window_label(app_handle, crate::types::WindowKind::Dock, "dock") {
                    let pos = *monitor.position();
                    let size = *monitor.size();
                    *MH_CACHED_DOCK_MON_POS.lock().unwrap() = Some((pos.x, pos.y));
                    *MH_CACHED_DOCK_MON_SIZE.lock().unwrap() = Some((size.width, size.height));
                }
                if let Some(monitor) = crate::monitors::monitor_for_window_label(app_handle, crate::types::WindowKind::Notch, "main") {
                    let pos = *monitor.position();
                    let size = *monitor.size();
                    *MH_CACHED_NOTCH_MON_POS.lock().unwrap() = Some((pos.x, pos.y));
                    *MH_CACHED_NOTCH_MON_SIZE.lock().unwrap() = Some((size.width, size.height));
                }
                MH_LAST_MONITOR_UPDATE_MS.store(now, Ordering::Relaxed);
            }

            let cached_pos = MH_CACHED_MON_POS.lock().unwrap().unwrap_or((0, 0));
            let cached_size = MH_CACHED_MON_SIZE.lock().unwrap().unwrap_or((1920, 1080));
            let mon_x = cached_pos.0;
            let mon_y = cached_pos.1;
            let mon_w = cached_size.0 as i32;
            let mon_h = cached_size.1 as i32;

            let dock_cached_pos = MH_CACHED_DOCK_MON_POS.lock().unwrap().unwrap_or((mon_x, mon_y));
            let dock_cached_size = MH_CACHED_DOCK_MON_SIZE.lock().unwrap().unwrap_or((mon_w as u32, mon_h as u32));
            let (dock_mon_x, dock_mon_y) = dock_cached_pos;
            let (dock_mon_w, dock_mon_h) = (dock_cached_size.0 as i32, dock_cached_size.1 as i32);

            let notch_cached_pos = MH_CACHED_NOTCH_MON_POS.lock().unwrap().unwrap_or((mon_x, mon_y));
            let notch_cached_size = MH_CACHED_NOTCH_MON_SIZE.lock().unwrap().unwrap_or((mon_w as u32, mon_h as u32));
            let (notch_mon_x, notch_mon_y) = notch_cached_pos;
            let (notch_mon_w, notch_mon_h) = (notch_cached_size.0 as i32, notch_cached_size.1 as i32);

            let fg_fs = CURRENT_FOREGROUND_FULLSCREEN.load(Ordering::Relaxed);
            let dock_fg_fs = CURRENT_FOREGROUND_FULLSCREEN_ON_DOCK.load(Ordering::Relaxed);

            // --- Dock Interaction ---
            if let Some(dock_win) = app_handle.get_webview_window("dock") {
                if dock_win.is_visible().unwrap_or(false) {
                    let mut is_click_interactive = false;
                    let mut is_hovered = false;
                    let mut dock_span: Option<(i32, i32)> = None;
                    let mut dbg_box: Option<(i32, i32, i32, i32)> = None;
                    let mut dbg_rect: Option<crate::types::IntRect> = None;
                    let mut dbg_scale = 1.0;

                    let dock_rect_val = crate::state::dock_window_rects().lock().ok().and_then(|m| m.get("dock").copied());

                    if let Some((win_pos, win_size)) = dock_rect_val {
                        let in_window = cursor.x >= win_pos.x && cursor.x <= (win_pos.x + win_size.width as i32) &&
                                         cursor.y >= win_pos.y && cursor.y <= (win_pos.y + win_size.height as i32);

                        if in_window {
                            if let Ok(region) = crate::state::dock_rects().lock() {
                                if let Some(r) = region.get("dock").copied() {
                                    let scale = dock_win.scale_factor().unwrap_or(1.0);
                                    let (css_sx, css_sy) = crate::state::get_window_css_scale("dock", scale);
                                    let pad_x = (5.0 * css_sx) as i32;
                                    let pad_y_top = (8.0 * css_sy) as i32;
                                    let pad_y_bottom = (5.0 * css_sy) as i32;
                                    // Hysteresis keeps the dock interactive a little past
                                    // its bounds once grabbed, so removing the edge-forced
                                    // interactivity doesn't reintroduce boundary flicker.
                                    let hyst = if MH_LAST_DOCK_IGNORE.load(Ordering::Relaxed) == 0 { (10.0 * css_sx) as i32 } else { 0 };
                                    let (left, top, right, bottom) = css_rect_to_physical_bounds_xy(win_pos.x, win_pos.y, r, css_sx, css_sy);
                                    let rx = left - pad_x - hyst;
                                    let ry = top - pad_y_top - hyst;
                                    let rw = (right - left) + (pad_x * 2) + (hyst * 2);
                                    let rh = (bottom - top) + pad_y_top + pad_y_bottom + (hyst * 2);
                                    if cursor.x >= rx && cursor.x <= (rx + rw) && cursor.y >= ry && cursor.y <= (ry + rh) {
                                        is_click_interactive = true;
                                    }
                                    dock_span = Some((rx, rx + rw));
                                    dbg_box = Some((rx, ry, rw, rh));
                                    dbg_rect = Some(r);
                                    dbg_scale = css_sx;
                                }
                            }

                            if !is_click_interactive && MENU_IS_OPEN.load(Ordering::Relaxed) {
                                if let Ok(rect) = MENU_RECT.lock() {
                                    if let Some(r) = *rect {
                                        let scale = dock_win.scale_factor().unwrap_or(1.0);
                                        let (css_sx, css_sy) = crate::state::get_window_css_scale("dock", scale);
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
                    }

                    // Hot-edge detection (Bottom edge)
                    let in_dock_hover = crate::state::get_flag(crate::state::dock_hovered(), "dock");
                    let scale = dock_win.scale_factor().unwrap_or(1.0);
                    let over_dock_span = edge_area_allows_x(
                        edge_area_narrow(app_handle, "fern-dock-edge-area"),
                        dock_span,
                        cursor.x,
                        (60.0 * scale) as i32,
                    );
                    let at_bottom_edge = cursor.y >= (dock_mon_y + dock_mon_h - (8.0 * scale) as i32) &&
                                         cursor.x >= dock_mon_x && cursor.x <= (dock_mon_x + dock_mon_w) && over_dock_span;
                    let blocked_by_popup = (is_click_interactive || at_bottom_edge)
                        && dock_win.hwnd().ok().is_some_and(|h| foreign_popup_over_window(h, cursor));
                    if blocked_by_popup {
                        is_click_interactive = false;
                    }

                    if dock_fg_fs {
                        MH_DOCK_EXPIRY_MS.store(0, Ordering::Relaxed);
                    }
                    if dock_edge_hover_allowed(dock_fg_fs, at_bottom_edge && !blocked_by_popup, in_dock_hover && !blocked_by_popup) {
                        is_hovered = true;
                        MH_DOCK_EXPIRY_MS.store(now + 500, Ordering::Relaxed);
                    }

                    // Approaching along the bottom edge keeps the dock interactive
                    // while near its horizontal span, so the reveal can't be clicked
                    if at_bottom_edge && !dock_fg_fs && !blocked_by_popup {
                        handoff_other_dock_windows(app_handle, "dock");
                        if let Some((span_left, span_right)) = dock_span {
                            let edge_pad = (60.0 * scale) as i32;
                            if cursor.x >= span_left - edge_pad && cursor.x <= span_right + edge_pad {
                                is_click_interactive = true;
                            }
                        }
                    }

                    let final_dock_hover = is_hovered || now < MH_DOCK_EXPIRY_MS.load(Ordering::Relaxed);
                    if hover_waits_on_expiry(is_hovered, final_dock_hover) {
                        CURSOR_RECHECK_PENDING.store(true, Ordering::Relaxed);
                    }
                    let prev = MH_LAST_EDGE_HOVER.load(Ordering::Relaxed);
                    let new_val = if final_dock_hover { 1 } else { 0 };
                    if prev != new_val {
                        let _ = app_handle.emit_to("dock", "dock-edge-hover", final_dock_hover);
                        MH_LAST_EDGE_HOVER.store(new_val, Ordering::Relaxed);
                    }

                    crate::diagnostics::hitbox_log(0, now, || format!(
                        "hit dock cursor=({},{}) window={:?} css_rect={:?} scale={} box={:?} interactive={} ignore_before={}",
                        cursor.x, cursor.y,
                        dock_rect_val.map(|(p, sz)| (p.x, p.y, sz.width, sz.height)),
                        dbg_rect.map(|r| (r.x, r.y, r.width, r.height)),
                        dbg_scale, dbg_box, is_click_interactive, MH_LAST_DOCK_IGNORE.load(Ordering::Relaxed),
                    ));

                    let should_ignore = dock_fg_fs || blocked_by_popup || (!is_click_interactive
                        && !MENU_IS_OPEN.load(Ordering::Relaxed)
                        && !DOCK_IS_DRAGGING.load(Ordering::Relaxed));
                    if dock_hover_went_stale(should_ignore, in_dock_hover) {
                        crate::state::set_flag(crate::state::dock_hovered(), "dock", false);
                        let _ = app_handle.emit_to("dock", "dock-cursor-left", ());
                    }
                    let prev_ignore = MH_LAST_DOCK_IGNORE.load(Ordering::Relaxed);
                    let new_ignore = if should_ignore { 1 } else { 0 };
                    if prev_ignore != new_ignore {
                        if should_reassert_topmost_on_ignore_change(should_ignore, blocked_by_popup) {
                            if let Ok(hwnd) = dock_win.hwnd() { re_assert_topmost(hwnd); }
                        }
                        crate::utils::set_window_click_through(&dock_win, should_ignore);
                        MH_LAST_DOCK_IGNORE.store(new_ignore, Ordering::Relaxed);
                    }
                } else {
                    if MH_LAST_EDGE_HOVER.swap(0, Ordering::Relaxed) != 0 {
                        let _ = app_handle.emit_to("dock", "dock-edge-hover", false);
                    }
                    if MH_LAST_DOCK_IGNORE.swap(1, Ordering::Relaxed) != 1 {
                        crate::utils::set_window_click_through(&dock_win, true);
                    }
                }
            }

            // --- Main (TopBar) Interaction ---
            {
                if let Some(main_win) = app_handle.get_webview_window("main") {
                    if main_win.is_visible().unwrap_or(false) {
                        let notch_fs = notch_suppressed(app_handle, "main");
                        let in_notch_hover = !notch_fs && crate::state::get_flag(crate::state::notch_hovered(), "main");
                        let mut is_notch_hovered = false;
                        let scale = main_win.scale_factor().unwrap_or(1.0);
                        let over_notch_span = edge_area_allows_x(
                            edge_area_narrow(app_handle, "fern-notch-edge-area"),
                            notch_x_span_for("main", scale),
                            cursor.x,
                            (60.0 * scale) as i32,
                        );
                        let notch_top_y = notch_target_top(notch_mon_x, notch_mon_y, notch_mon_w, notch_mon_h);
                        let in_top_band = (notch_top_y == notch_mon_y || cursor.y >= notch_top_y)
                            && cursor.y <= (notch_top_y + (8.0 * scale) as i32)
                            && cursor.x >= notch_mon_x && cursor.x <= (notch_mon_x + notch_mon_w) && over_notch_span;
                        let at_top_edge = top_edge_armed(app_handle, "main", in_top_band && !notch_fs, now);

                        if notch_fs {
                            MH_TOPBAR_EXPIRY_MS.store(0, Ordering::Relaxed);
                        }
                        if at_top_edge || in_notch_hover {
                            is_notch_hovered = true;
                            MH_TOPBAR_EXPIRY_MS.store(now + 500, Ordering::Relaxed);
                        }

                        let mut is_click_interactive = false;
                        let mut dbg_box: Option<(i32, i32, i32, i32)> = None;
                        let mut dbg_rect: Option<crate::types::IntRect> = None;
                        let main_rect_val = crate::state::main_window_rects().lock().ok().and_then(|m| m.get("main").copied());

                        if let Some((win_pos, _)) = main_rect_val {
                            if let Ok(region) = crate::state::notch_rects().lock() {
                                if let Some(r) = region.get("main").copied() {
                                    if r.width > 0 && r.height > 0 {
                                        let scale = main_win.scale_factor().unwrap_or(1.0);
                                        let (css_sx, css_sy) = crate::state::get_window_css_scale("main", scale);
                                        let pad_x = (20.0 * css_sx) as i32;
                                        let pad_y_bottom = (5.0 * css_sy) as i32;
                                        // Hysteresis keeps the notch interactive a little past
                                        // its bounds once grabbed, so removing the edge-forced
                                        // interactivity doesn't reintroduce boundary flicker.
                                        let hyst = if MH_LAST_MAIN_IGNORE.load(Ordering::Relaxed) == 0 { (10.0 * css_sx) as i32 } else { 0 };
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

                                        // A hidden notch must not eat clicks, in smart/peek it's off screen most of the time.
                                        let notch_hidden = crate::state::get_flag(crate::state::notch_hidden(), "main");
                                        let hover_active = is_notch_hovered || now < MH_TOPBAR_EXPIRY_MS.load(Ordering::Relaxed);
                                        if (!notch_hidden || hover_active)
                                            && cursor.x >= rx && cursor.x <= (rx + rw) && cursor.y >= ry_top && cursor.y <= ry_bottom {
                                            is_click_interactive = true;
                                        }
                                        dbg_box = Some((rx, ry_top, rw, ry_bottom - ry_top));
                                        dbg_rect = Some(r);

                                        // Approaching along the top edge keeps the window
                                        // interactive while near the notch's horizontal
                                        // span, so peek/hover can't flicker at the
                                        // boundary. The screen corners stay click-through.
                                        // Keep this immediate (not dwell-gated), the notch rect lags the animation and flipping
                                        // click-through mid-hover makes it flicker. Still gated on the notch being visible or hovered.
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
                        }

                        if is_click_interactive && !in_notch_hover && !left_button_held() && caption_buttons_under(cursor) {
                            is_click_interactive = false;
                            is_notch_hovered = false;
                            MH_TOPBAR_EXPIRY_MS.store(0, Ordering::Relaxed);
                        }

                        let blocked_by_popup = (is_click_interactive || in_top_band)
                            && main_win.hwnd().ok().is_some_and(|h| foreign_popup_over_window(h, cursor));
                        if blocked_by_popup {
                            is_click_interactive = false;
                            is_notch_hovered = false;
                            MH_TOPBAR_EXPIRY_MS.store(0, Ordering::Relaxed);
                        }

                        if at_top_edge && !notch_fs && is_notch_hovered {
                            handoff_other_notch_windows(app_handle, "main");
                        }

                        let final_notch_hover = is_notch_hovered || now < MH_TOPBAR_EXPIRY_MS.load(Ordering::Relaxed);
                        if hover_waits_on_expiry(is_notch_hovered, final_notch_hover) {
                            CURSOR_RECHECK_PENDING.store(true, Ordering::Relaxed);
                        }
                        let prev = MH_LAST_TOP_EDGE_HOVER.load(Ordering::Relaxed);
                        let new_val = if final_notch_hover { 1 } else { 0 };
                        if prev != new_val {
                            let _ = app_handle.emit_to("main", "notch-edge-hover", final_notch_hover);
                            MH_LAST_TOP_EDGE_HOVER.store(new_val, Ordering::Relaxed);
                        }

                        crate::diagnostics::hitbox_log(1, now, || format!(
                            "hit notch cursor=({},{}) window={:?} css_rect={:?} scale={} box={:?} interactive={} at_top_edge={} ignore_before={}",
                            cursor.x, cursor.y,
                            main_rect_val.map(|(p, sz)| (p.x, p.y, sz.width, sz.height)),
                            dbg_rect.map(|r| (r.x, r.y, r.width, r.height)),
                            scale, dbg_box, is_click_interactive, at_top_edge, MH_LAST_MAIN_IGNORE.load(Ordering::Relaxed),
                        ));

                        let final_ignore = should_ignore_notch_cursor(
                            notch_fs,
                            is_click_interactive,
                        );
                        if dock_hover_went_stale(final_ignore, in_notch_hover) {
                            crate::state::set_flag(crate::state::notch_hovered(), "main", false);
                            let _ = app_handle.emit_to("main", "notch-cursor-left", ());
                        }
                        let prev_ignore = MH_LAST_MAIN_IGNORE.load(Ordering::Relaxed);
                        let new_ignore = if final_ignore { 1 } else { 0 };
                        if prev_ignore != new_ignore {
                            if should_reassert_topmost_on_ignore_change(final_ignore, blocked_by_popup) {
                                if let Ok(hwnd) = main_win.hwnd() { re_assert_topmost(hwnd); }
                            }
                            crate::utils::set_window_click_through(&main_win, final_ignore);
                            MH_LAST_MAIN_IGNORE.store(new_ignore, Ordering::Relaxed);
                        }
                    } else {
                        let prev = MH_LAST_TOP_EDGE_HOVER.load(Ordering::Relaxed);
                        if prev != 0 {
                            let _ = app_handle.emit_to("main", "notch-edge-hover", false);
                            MH_LAST_TOP_EDGE_HOVER.store(0, Ordering::Relaxed);
                        }
                        if MH_LAST_MAIN_IGNORE.swap(1, Ordering::Relaxed) != 1 {
                            crate::utils::set_window_click_through(&main_win, true);
                        }
                    }
                }
            }

            // Mixer open: its rect covers notch + panel, so it stays clickable.
            let mixer_rect = volume_mixer_physical_rect_for(app_handle);
            let in_mixer = mixer_rect.is_some_and(|(rx, ry, rw, rh)| {
                cursor.x >= rx && cursor.x <= rx + rw && cursor.y >= ry && cursor.y <= ry + rh
            });

            // The overlay zooms by fern-scale, so the cards are bigger than 42x196 off the default scale.
            let overlay_fern_scale = crate::utils::get_fern_scale(app_handle);

            let side_of = |key: &str, default: &str| -> bool {
                crate::utils::get_setting_str(app_handle, key).unwrap_or_else(|| default.to_string()) == "right"
            };
            let edge_dwell = crate::utils::get_setting_str(app_handle, "fern-edge-delay")
                .and_then(|v| v.parse::<i64>().ok())
                .unwrap_or(300)
                .clamp(0, 3000);
            let volume_right = side_of("fern-volume-side", "left");
            let brightness_right = side_of("fern-brightness-side", "right");

            if !fg_fs {
                let overlay_narrow = edge_area_narrow(app_handle, "fern-overlay-edge-area");
                let overlay_y_allowed = if !overlay_narrow {
                    true
                } else {
                    let (span, pad) = app_handle.primary_monitor().ok().flatten().map_or((None, 0), |m| {
                        let ms = m.size();
                        let mp = m.position();
                        let sc = m.scale_factor() * overlay_fern_scale;
                        (Some(overlay_edge_y_span(mp.y, ms.height as i32, sc)), (60.0 * sc) as i32)
                    });
                    edge_area_allows_x(true, span, cursor.y, pad)
                };
                let at_edge = |right: bool| {
                    overlay_y_allowed
                        && cursor.y >= mon_y && cursor.y <= (mon_y + mon_h)
                        && if right { cursor.x >= (mon_x + mon_w - 8) && cursor.x <= mon_x + mon_w } else { cursor.x >= mon_x && cursor.x <= (mon_x + 8) }
                };

                // The collapsed card sticks out past the 8px edge band, keep the hover alive over it too
                // or the HUD hides mid-click.
                let over_side_card = |right: bool| {
                    app_handle.primary_monitor().ok().flatten().is_some_and(|m| {
                        let ms = m.size();
                        let mp = m.position();
                        let (css_sx, css_sy) = crate::state::get_window_css_scale("overlay", m.scale_factor());
                        let nw = (42.0 * css_sx * overlay_fern_scale) as i32;
                        let nh = (196.0 * css_sy * overlay_fern_scale) as i32;
                        let nx = if right { mp.x + ms.width as i32 - nw } else { mp.x };
                        let ny = mp.y + (ms.height as i32 / 2) - (nh / 2);
                        cursor.x >= nx && cursor.x <= nx + nw && cursor.y >= ny && cursor.y <= ny + nh
                    })
                };

                let at_volume_edge = at_edge(volume_right);
                let over_card = !at_volume_edge
                    && !in_mixer
                    && MH_LAST_LEFT_EDGE_HOVER.load(Ordering::Relaxed) != 0
                    && over_side_card(volume_right);

                // Keep Volume and Brightness dwell timers independent so assigning both to the
                // same edge (e.g. both "right") cannot reset Volume's dwell timestamp (#172).
                let volume_confirmed = edge_dwell_met(&MH_VOLUME_ENTER_MS, at_volume_edge, now, edge_dwell);
                if edge_dwell_waiting(at_volume_edge, volume_confirmed) {
                    CURSOR_RECHECK_PENDING.store(true, Ordering::Relaxed);
                }
                let volume_active = volume_confirmed || in_mixer || over_card;
                if volume_active {
                    MH_LEFT_EXPIRY_MS.store(now + 200, Ordering::Relaxed);
                }

                let final_volume_hover = now < MH_LEFT_EXPIRY_MS.load(Ordering::Relaxed);
                if hover_waits_on_expiry(volume_active, final_volume_hover) {
                    CURSOR_RECHECK_PENDING.store(true, Ordering::Relaxed);
                }
                let prev = MH_LAST_LEFT_EDGE_HOVER.load(Ordering::Relaxed);
                let new_val = if final_volume_hover { 1 } else { 0 };
                if prev != new_val {
                    let _ = app_handle.emit("volume-edge-hover", final_volume_hover);
                    MH_LAST_LEFT_EDGE_HOVER.store(new_val, Ordering::Relaxed);
                }

                let brightness_band = at_edge(brightness_right) && brightness_right != volume_right;
                let over_brightness_card = !brightness_band
                    && brightness_right != volume_right
                    && MH_LAST_RIGHT_EDGE_HOVER.load(Ordering::Relaxed) != 0
                    && over_side_card(brightness_right);
                let brightness_confirmed = edge_dwell_met(&MH_BRIGHTNESS_ENTER_MS, brightness_band, now, edge_dwell);
                if edge_dwell_waiting(brightness_band, brightness_confirmed) {
                    CURSOR_RECHECK_PENDING.store(true, Ordering::Relaxed);
                }
                let brightness_active = brightness_confirmed || over_brightness_card;
                if brightness_active {
                    MH_RIGHT_EXPIRY_MS.store(now + 200, Ordering::Relaxed);
                }

                let final_brightness_hover = now < MH_RIGHT_EXPIRY_MS.load(Ordering::Relaxed);
                if hover_waits_on_expiry(brightness_active, final_brightness_hover) {
                    CURSOR_RECHECK_PENDING.store(true, Ordering::Relaxed);
                }
                let prev = MH_LAST_RIGHT_EDGE_HOVER.load(Ordering::Relaxed);
                let new_val = if final_brightness_hover { 1 } else { 0 };
                if prev != new_val {
                    let _ = app_handle.emit("brightness-edge-hover", final_brightness_hover);
                    MH_LAST_RIGHT_EDGE_HOVER.store(new_val, Ordering::Relaxed);
                }
            } else {
                if MH_LAST_LEFT_EDGE_HOVER.swap(0, Ordering::Relaxed) != 0 {
                    let _ = app_handle.emit("volume-edge-hover", false);
                }
                if MH_LAST_RIGHT_EDGE_HOVER.swap(0, Ordering::Relaxed) != 0 {
                    let _ = app_handle.emit("brightness-edge-hover", false);
                }
            }

            // --- Overlay cursor passthrough ---
            if let Some(ov_win) = app_handle.get_webview_window("overlay") {
                if crate::direct_flip::is_hidden("overlay") {
                    // Natively hidden for DWM Direct-Flip; avoid touching Z-order or ex-style.
                } else {
                    let ov_visible = ov_win.is_visible().unwrap_or(false);
                    if !ov_visible || fg_fs {
                        if MH_LAST_OV_IGNORE.swap(1, Ordering::Relaxed) != 1 {
                            crate::utils::set_window_click_through(&ov_win, true);
                        }
                    } else {
                        let over_edge = |right: bool| {
                            if let Ok(Some(m)) = ov_win.primary_monitor() {
                                let ms = m.size();
                                let mp = m.position();
                                let (css_sx, css_sy) = crate::state::get_window_css_scale("overlay", m.scale_factor());
                                let nw = (42.0 * css_sx * overlay_fern_scale) as i32;
                                let nh = (196.0 * css_sy * overlay_fern_scale) as i32;
                                let nx = if right { mp.x + ms.width as i32 - nw } else { mp.x };
                                let ny = mp.y + (ms.height as i32 / 2) - (nh / 2);
                                cursor.x >= nx && cursor.x <= nx + nw && cursor.y >= ny && cursor.y <= ny + nh
                            } else {
                                false
                            }
                        };

                        let active_mode = crate::state::OVERLAY_ACTIVE_MODE.load(Ordering::Relaxed);
                        let in_splash = crate::state::OVERLAY_IN_SPLASH.load(Ordering::Relaxed);
                        let over_volume = active_mode == crate::state::OVERLAY_MODE_VOLUME && over_edge(volume_right);
                        let over_brightness = active_mode == crate::state::OVERLAY_MODE_BRIGHTNESS && over_edge(brightness_right);

                        let should_ignore = should_ignore_overlay_cursor(
                            ov_visible,
                            in_splash,
                            active_mode,
                            over_volume,
                            over_brightness,
                            in_mixer,
                        );
                        let prev = MH_LAST_OV_IGNORE.load(Ordering::Relaxed);
                        let new_val = if should_ignore { 1 } else { 0 };
                        if prev != new_val {
                            if !should_ignore {
                                if let Ok(hwnd) = ov_win.hwnd() { re_assert_topmost(hwnd); }
                            }
                            crate::utils::set_window_click_through(&ov_win, should_ignore);
                            MH_LAST_OV_IGNORE.store(new_val, Ordering::Relaxed);
                        }
                    }
                }
            }

            hit_test_extra_dock_windows(app_handle, cursor, now, fg_fs);
            hit_test_extra_notch_windows(app_handle, cursor, now, fg_fs);
        }
    }
}
