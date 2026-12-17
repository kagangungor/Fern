use std::sync::atomic::Ordering;
use std::sync::mpsc::Sender;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use windows::Win32::Foundation::HWND;
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::UI::WindowsAndMessaging::{GetWindowThreadProcessId, IsWindowVisible};
use crate::types::SystemCommand;
use crate::state::*;
use crate::utils::*;
use super::super::hooks::{COVERS_DIRTY, CURRENT_START_ON_DOCK, START_TAP_GRACE_MS, START_TAP_MS, VISIBILITY_THREAD};
use super::super::mouse_hit::{CAPTURE_LAST_SCAN_MS, CAPTURE_RECHECK, CAPTURE_UI_ACTIVE, apply_capture_ui_state, is_capture_ui_present, monitor_rect_for_hwnd, now_ms};
use super::geometry::*;

pub(super) fn spawn_visibility_worker(handle_visibility: AppHandle, tx_clone: Sender<SystemCommand>) {
    std::thread::spawn(move || {
        use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowRect, IsZoomed, IsIconic, GetWindowLongW, GWL_STYLE, WS_MAXIMIZE, GetClientRect};
        use windows::Win32::Graphics::Gdi::ClientToScreen;
        use windows::Win32::Foundation::{RECT, POINT};
        let _ = VISIBILITY_THREAD.set(std::thread::current());
        let mut last_visible = true;
        let mut last_dock_overlap: Option<bool> = None;
        let mut last_dock_fullscreen: Option<bool> = None;
        let mut last_dock_shell_surface: Option<bool> = None;
        let mut last_notch_fullscreen: Option<bool> = None;
        let mut last_secondary_dock_fullscreen = std::collections::HashMap::<String, (bool, Instant)>::new();
        let mut last_secondary_dock_shell_surface = std::collections::HashMap::<String, (bool, Instant)>::new();
        let mut last_secondary_overlap = std::collections::HashMap::<String, (bool, Instant)>::new();
        let mut last_notch_overlap: Option<bool> = None;
        let mut last_dock_maximized: Option<bool> = None;
        let mut last_fg_maximized = false;
        let mut last_hwnd = HWND(std::ptr::null_mut());
        let mut last_emit = Instant::now();
        let mut is_known_shell = false;
        let mut is_desktop_focused = false;
        let mut was_desktop_active = false;
        let mut last_desktop_stop: Option<isize> = None;
        let my_process_id = std::process::id();
        let mut last_monitor_update = Instant::now() - Duration::from_secs(5);
        let mut cached_scale = 1.0f64;
        let mut last_start_check = HWND(std::ptr::null_mut());
        let mut start_open = false;
        let mut start_focused_at = Instant::now();
        let mut cached_covers: Vec<MonitorCover> = Vec::new();
        let mut last_covers_scan = Instant::now() - Duration::from_secs(10);

        loop {
            if SHUTTING_DOWN.load(Ordering::Relaxed) {
                std::thread::sleep(std::time::Duration::from_millis(150));
                continue;
            }
            unsafe {
                let now = Instant::now();
                // Start and Search open above the screen's bottom edge, where the dock would cover
                // them. The check opens the process, so only redo it when the foreground changes.
                let foreground = GetForegroundWindow();
                if foreground != last_start_check {
                    last_start_check = foreground;
                    start_open = crate::commands::is_start_menu_window(foreground);
                    start_focused_at = now;
                    COVERS_DIRTY.store(true, Ordering::Relaxed);
                }
                let root_fg = windows::Win32::UI::WindowsAndMessaging::GetAncestor(foreground, windows::Win32::UI::WindowsAndMessaging::GA_ROOT);
                let target_fg = if !root_fg.is_invalid() && !root_fg.0.is_null() { root_fg } else { foreground };
                let start_on_screen = start_open && IsWindowVisible(target_fg).as_bool() && {
                    let mut cloaked = 0u32;
                    DwmGetWindowAttribute(target_fg, windows::Win32::Graphics::Dwm::DWMWA_CLOAKED, &mut cloaked as *mut _ as *mut _, 4).is_err() || cloaked == 0
                };
                let start_shown = start_counts_as_shown(start_open, start_on_screen, now.duration_since(start_focused_at));
                let hide_on_start = crate::utils::get_setting_str(&handle_visibility, "fern-dock-hide-on-start")
                    .map(|v| v != "false")
                    .unwrap_or(true);
                let start_tap_monitor = if !hide_on_start
                    && !start_shown
                    && now_ms() - START_TAP_MS.load(Ordering::Relaxed) < START_TAP_GRACE_MS
                {
                    cursor_monitor_origin()
                } else {
                    None
                };
                let start_monitor = if start_shown { monitor_rect_for_hwnd(target_fg) } else { None };
                let start_on = |window: HWND| {
                    let win_mon = monitor_rect_for_hwnd(window);
                    let detected = match (start_monitor, win_mon) {
                        (Some((sx, sy, _, _)), Some((x, y, _, _))) => sx == x && sy == y,
                        _ => false,
                    };
                    let tapped = match (start_tap_monitor, win_mon) {
                        (Some((cx, cy)), Some((x, y, _, _))) => cx == x && cy == y,
                        _ => false,
                    };
                    detected || tapped
                };
                if now.duration_since(last_monitor_update) > Duration::from_millis(1000) {
                    if let Some(m) = handle_visibility.primary_monitor().ok().flatten() {
                        cached_scale = m.scale_factor();
                        last_monitor_update = now;
                    }
                }
                use windows::Win32::Graphics::Gdi::{MonitorFromRect, GetMonitorInfoA, MONITORINFO, MONITOR_DEFAULTTONULL};
                let settings_hwnd = handle_visibility.get_webview_window("settings").and_then(|w| w.hwnd().ok()).map(|h| h.0 as isize);
                let calendar_hwnd = handle_visibility.get_webview_window("calendar").and_then(|w| w.hwnd().ok()).map(|h| h.0 as isize);
                use windows::Win32::UI::WindowsAndMessaging::{GWL_EXSTYLE, WS_EX_TOOLWINDOW};
                let mut hwnd = GetForegroundWindow();
                
                // Find the first meaningful window for overlap detection.
                let mut check_count = 0;
                let mut found_meaningful = false;
                while !hwnd.is_invalid() && check_count < 15 {
                    let mut process_id = 0u32;
                    GetWindowThreadProcessId(hwnd, Some(&mut process_id));
                    
                    let hwnd_val = hwnd.0 as isize;
                    let is_user_panel = settings_hwnd == Some(hwnd_val) || calendar_hwnd == Some(hwnd_val);
                    let is_fern = process_id == my_process_id && !is_user_panel;
                    let is_visible = IsWindowVisible(hwnd).as_bool();
                    let is_iconic = IsIconic(hwnd).as_bool();
                    
                    let mut cloaked = 0u32;
                    let is_cloaked = DwmGetWindowAttribute(hwnd, windows::Win32::Graphics::Dwm::DWMWA_CLOAKED, &mut cloaked as *mut _ as *mut _, 4).is_ok() && cloaked != 0;

                    let mut rect = RECT::default();
                    let has_valid_rect = GetWindowRect(hwnd, &mut rect).is_ok()
                        && (rect.right - rect.left) > 0
                        && (rect.bottom - rect.top) > 0
                        && !MonitorFromRect(&rect, MONITOR_DEFAULTTONULL).is_invalid();
                    let is_bg_toolwindow = check_count > 0
                        && (GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0) != 0;
                    
                    if is_fern || !is_visible || is_iconic || is_cloaked || !has_valid_rect || is_bg_toolwindow {
                        hwnd = windows::Win32::UI::WindowsAndMessaging::GetWindow(hwnd, windows::Win32::UI::WindowsAndMessaging::GW_HWNDNEXT).unwrap_or_default();
                        check_count += 1;
                    } else {
                        found_meaningful = true;
                        break;
                    }
                }
                if !found_meaningful {
                    hwnd = HWND(std::ptr::null_mut());
                }

                let mut should_overlap = false;
                let mut should_notch_overlap = false;
                let mut should_maximized = false;
                // Foreground window's monitor, rect and whether it covers that monitor (maximized or fullscreen).
                let mut fg_info: Option<(RECT, RECT, bool)> = None;
                let mut current_is_fs = false;
                let mut is_exclusive_d3d: Option<bool> = None;

                // Checked every tick, the foreground hwnd doesn't change on maximize so the adaptive dock
                // would wait for the 3s refresh.
                let fg_is_maximized = !hwnd.is_invalid() && IsZoomed(hwnd).as_bool();

                if !hwnd.is_invalid() && (hwnd != last_hwnd || fg_is_maximized != last_fg_maximized || last_emit.elapsed() >= Duration::from_secs(3)) {
                    last_hwnd = hwnd;
                    last_fg_maximized = fg_is_maximized;
                    let mut class_name = [0u8; 256];
                    let len = windows::Win32::UI::WindowsAndMessaging::GetClassNameA(hwnd, &mut class_name);
                    let class_str = std::str::from_utf8(&class_name[..len as usize]).unwrap_or("");
                    let mut text = [0u16; 512];
                    let text_len = windows::Win32::UI::WindowsAndMessaging::GetWindowTextW(hwnd, &mut text);
                    let title = String::from_utf16_lossy(&text[..text_len as usize]);

                    let is_desktop = class_str == "Progman" || class_str == "WorkerW";
                    let is_start = (hwnd == foreground && start_open)
                        || ((class_str == "Windows.UI.Core.CoreWindow" || class_str == "SimpleWindow")
                            && (title == "Start" || title == "Search"));
                    let is_shell = class_str == "Shell_TrayWnd" || class_str == "Shell_SecondaryTrayWnd" || is_start;
                    
                    is_known_shell = is_desktop || is_shell;
                    is_desktop_focused = is_desktop;
                }

                if !hwnd.is_invalid() {
                    if is_known_shell {
                        should_overlap = false;
                        current_is_fs = false;
                    } else {
                        // Current hwnd is now guaranteed to be visible, non-iconic and non-cloaked
                        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
                        let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
                        
                        let is_transient = (ex_style & WS_EX_TOOLWINDOW.0) != 0;
                        
                        if !is_transient {
                            let mut rect = RECT::default();
                            let dwm_res = DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &mut rect as *mut _ as *mut _, std::mem::size_of::<RECT>() as u32);
                            let has_rect = dwm_res.is_ok() || GetWindowRect(hwnd, &mut rect).is_ok();

                            if has_rect {
                                // Use MONITOR_DEFAULTTONULL against the measured rect so windows mid-restore
                                // from Windows' off-screen minimized park (-32000, -32000) never get blamed on
                                // the nearest monitor (primary) while IsZoomed() is already true.
                                let h_monitor = MonitorFromRect(&rect, MONITOR_DEFAULTTONULL);
                                let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
                                
                                if !h_monitor.is_invalid() && GetMonitorInfoA(h_monitor, &mut mi).as_bool() && rect_intersects_monitor(rect, mi.rcMonitor) {
                                    let screen_rect = mi.rcMonitor;
                                    let is_maximized = IsZoomed(hwnd).as_bool() || (style & WS_MAXIMIZE.0) != 0;

                                    
                                    let mut is_client_fullscreen = false;
                                    let mut client_rect = RECT::default();
                                    if GetClientRect(hwnd, &mut client_rect).is_ok() {
                                        let mut top_left = POINT { x: client_rect.left, y: client_rect.top };
                                        let mut bottom_right = POINT { x: client_rect.right, y: client_rect.bottom };
                                        let _ = ClientToScreen(hwnd, &mut top_left);
                                        let _ = ClientToScreen(hwnd, &mut bottom_right);
                                        
                                        is_client_fullscreen = top_left.x <= screen_rect.left + 2 && top_left.y <= screen_rect.top + 2 &&
                                                               bottom_right.x >= screen_rect.right - 2 && bottom_right.y >= screen_rect.bottom - 2;
                                    }

                                    let is_matches_screen = rect.left <= screen_rect.left + 2 && rect.top <= screen_rect.top + 2 && 
                                                            rect.right >= screen_rect.right - 2 && rect.bottom >= screen_rect.bottom - 2;
                                    
                                    let is_d3d_fs = windows::Win32::UI::Shell::SHQueryUserNotificationState()
                                        .is_ok_and(|state| state == windows::Win32::UI::Shell::QUNS_RUNNING_D3D_FULL_SCREEN);
                                    is_exclusive_d3d = Some(is_d3d_fs);

                                    current_is_fs = ((is_client_fullscreen || is_matches_screen)
                                        && !crate::utils::is_captioned_maximized(is_maximized, style))
                                        || is_d3d_fs;
                                    fg_info = Some((screen_rect, rect, current_is_fs || is_maximized));

                                    if current_is_fs || is_maximized {
                                        should_overlap = true;
                                        should_notch_overlap = true;
                                        // Maximized (not fullscreen) windows leave the dock strip empty, so it can stretch to a full taskbar.
                                        should_maximized = is_maximized && !current_is_fs;
                                    } else {
                                        should_overlap = false;
                                        if let Some(dr) = crate::state::dock_overlap_rect("dock") {
                                            should_overlap = rect_overlaps_dock(screen_rect.left, screen_rect.bottom, rect, dr, cached_scale);
                                        }

                                        if let Some(nr) = crate::state::notch_rects().lock().ok().and_then(|m| m.get("main").copied()) {
                                            should_notch_overlap = rect_overlaps_notch(screen_rect.left, screen_rect.top, rect, nr, cached_scale);
                                        }
                                    }
                                }
                            }
                        } else {
                            should_overlap = false;
                            current_is_fs = false;
                        }
                    }
                } else {
                    last_hwnd = hwnd;
                    should_overlap = false;
                    let is_d3d_fs = windows::Win32::UI::Shell::SHQueryUserNotificationState()
                        .is_ok_and(|state| state == windows::Win32::UI::Shell::QUNS_RUNNING_D3D_FULL_SCREEN);
                    is_exclusive_d3d = Some(is_d3d_fs);
                    current_is_fs = is_d3d_fs;
                    is_known_shell = false;
                    is_desktop_focused = false;
                }

                // Maximized-owner protection: keep Smart Dock and Notch hidden when a popup or
                // dialog opens over a maximized owner window on the same monitor, without hiding
                // Smart Dock while the hidden-icons overflow flyout is active.
                if !hwnd.is_invalid() && !is_known_shell && !should_overlap {
                    let dock_overflow_active = is_overflow_flyout_active(hwnd);
                    let owner_monitor = if dock_overflow_active {
                        None
                    } else {
                        maximized_owner_monitor(hwnd)
                    };
                    if should_inherit_maximized_owner(
                        !hwnd.is_invalid(),
                        is_known_shell,
                        should_overlap,
                        dock_overflow_active,
                        owner_monitor.is_some(),
                    ) {
                        if let Some((owner_screen, owner_rect)) = owner_monitor {
                            should_overlap = true;
                            should_notch_overlap = true;
                            if let Some((_, _, covers)) = fg_info.as_mut() {
                                *covers = true;
                            } else {
                                fg_info = Some((owner_screen, owner_rect, true));
                            }
                        }
                    }
                }

                let startup_ready = crate::state::SPLASH_FINISHED.load(Ordering::Relaxed)
                    && !crate::state::OVERLAY_IN_SPLASH.load(Ordering::Relaxed);
                let menu_open = crate::state::MENU_IS_OPEN.load(Ordering::Relaxed);
                let desktop_active = is_desktop_focused
                    || (foreground.is_invalid() && hwnd.is_invalid() && !current_is_fs);
                let trigger_desktop_recovery = should_trigger_desktop_recovery(
                    was_desktop_active,
                    desktop_active,
                    startup_ready && !menu_open,
                );
                if was_desktop_active && !desktop_active {
                    DESKTOP_RECOVERY_GEN.fetch_add(1, Ordering::SeqCst);
                }
                was_desktop_active = desktop_active;
                if trigger_desktop_recovery {
                    COVERS_DIRTY.store(true, Ordering::Relaxed);
                    last_dock_overlap = None;
                    last_notch_overlap = None;
                    last_dock_fullscreen = None;
                    last_notch_fullscreen = None;
                    last_dock_shell_surface = None;
                    last_dock_maximized = None;
                    last_secondary_overlap.clear();
                    last_secondary_dock_fullscreen.clear();
                    last_secondary_dock_shell_surface.clear();
                }

                // Overlap only counts on the monitor the foreground window is on, unless another
                // monitor has a maximized/fullscreen/covering window in front on its z-order.
                let monitor_of = |label: &str| {
                    handle_visibility.get_webview_window(label)
                        .and_then(|w| w.hwnd().ok())
                        .and_then(monitor_rect_for_hwnd)
                };
                let fg_on = |label: &str| match (fg_info, monitor_of(label)) {
                    (Some((screen, _, _)), Some((mx, my, _, _))) => screen.left == mx && screen.top == my,
                    _ => true,
                };
                let focused_monitor = resolve_focused_monitor(
                    !hwnd.is_invalid(),
                    is_desktop_focused,
                    is_known_shell,
                    if is_known_shell { cursor_monitor_origin() } else { None },
                    fg_info.map(|(screen, _, _)| (screen.left, screen.top)),
                );
                let desktop_stop_hwnd = if is_desktop_focused && !hwnd.is_invalid() {
                    Some(hwnd.0 as isize)
                } else {
                    None
                };
                if COVERS_DIRTY.swap(false, Ordering::Relaxed)
                    || desktop_stop_hwnd != last_desktop_stop
                    || now.duration_since(last_covers_scan) >= Duration::from_secs(2)
                {
                    cached_covers = scan_monitor_covers(my_process_id, desktop_stop_hwnd);
                    last_desktop_stop = desktop_stop_hwnd;
                    last_covers_scan = now;
                }
                let covers = &cached_covers;
                let fullscreen_monitors: Vec<(i32, i32)> = covers.iter().filter(|c| c.fullscreen).map(|c| c.origin).collect();
                let is_exclusive_d3d = is_exclusive_d3d.unwrap_or_else(|| {
                    windows::Win32::UI::Shell::SHQueryUserNotificationState()
                        .is_ok_and(|state| state == windows::Win32::UI::Shell::QUNS_RUNNING_D3D_FULL_SCREEN)
                });
                let mut all_fs_origins = fullscreen_monitors.clone();
                if current_is_fs {
                    if let Some(origin) = focused_monitor {
                        if !all_fs_origins.contains(&origin) {
                            all_fs_origins.push(origin);
                        }
                    }
                }
                crate::media_toast::update_fullscreen_snapshot(is_exclusive_d3d, all_fs_origins);
                let unfocused_panel_overlap = |label: &str, is_dock: bool| -> Option<bool> {
                    let (mx, my, _, _) = monitor_of(label)?;
                    if focused_monitor == Some((mx, my)) {
                        return None;
                    }
                    let Some(cover) = covers.iter().find(|c| c.origin == (mx, my)) else { return Some(false) };
                    if cover.covered {
                        return Some(true);
                    }
                    Some(if is_dock {
                        crate::state::dock_overlap_rect(label)
                            .is_some_and(|dr| cover.rects.iter().any(|r| rect_overlaps_dock(mx, cover.bottom, *r, dr, cached_scale)))
                    } else {
                        crate::state::notch_rects().lock().ok().and_then(|m| m.get(label).copied())
                            .is_some_and(|nr| cover.rects.iter().any(|r| rect_overlaps_notch(mx, my, *r, nr, cached_scale)))
                    })
                };
                if !fg_on("dock") {
                    should_overlap = false;
                    should_maximized = false;
                }
                if !fg_on("main") {
                    should_notch_overlap = false;
                }
                if let Some(overlap) = unfocused_panel_overlap("dock", true) {
                    should_overlap = overlap;
                }
                if let Some(overlap) = unfocused_panel_overlap("main", false) {
                    should_notch_overlap = overlap;
                }
                should_notch_overlap = notch_overlap_during_start(start_shown, should_notch_overlap, last_notch_overlap.unwrap_or(should_notch_overlap));

                // Only report dock overlap when the dock window is actually visible.
                // On autostart, the overlap thread starts before init_dock shows the window,
                // and without this guard it emits dock-overlap:true which hides the dock
                // right after init_dock emits dock-overlap:false.
                let dock_visible = handle_visibility.get_webview_window("dock")
                    .is_some_and(|w| w.is_visible().unwrap_or(false) || crate::direct_flip::is_hidden("dock"));
                let effective_dock_overlap = should_overlap && dock_visible;

                crate::state::set_overlap(crate::state::dock_overlap(), "dock", if effective_dock_overlap { 1 } else { 0 });
                crate::state::set_overlap(crate::state::notch_overlap(), "main", if should_notch_overlap { 1 } else { 0 });
                CURRENT_FOREGROUND_FULLSCREEN.store(current_is_fs, Ordering::Relaxed);
                // Start counts as fullscreen for the dock when fern-dock-hide-on-start is enabled;
                // otherwise it reveals the dock on that monitor via dock-shell-surface.
                let start_on_dock = handle_visibility.get_webview_window("dock")
                    .and_then(|w| w.hwnd().ok())
                    .is_some_and(start_on);
                CURRENT_START_ON_DOCK.store(start_on_dock, Ordering::Relaxed);
                let fullscreen_on = |label: &str| match monitor_of(label) {
                    Some((mx, my, _, _)) => monitor_fullscreen((mx, my), focused_monitor, current_is_fs, &fullscreen_monitors),
                    None => current_is_fs && fg_on(label),
                };
                let fullscreen_on_dock = fullscreen_on("dock") || (hide_on_start && start_on_dock);
                crate::state::set_flag(crate::state::dock_fullscreen(), "dock", fullscreen_on_dock);
                CURRENT_FOREGROUND_FULLSCREEN_ON_DOCK.store(fullscreen_on_dock, Ordering::Relaxed);
                let heartbeat_due = last_emit.elapsed() >= Duration::from_secs(30);
                if Some(fullscreen_on_dock) != last_dock_fullscreen || heartbeat_due {
                    let _ = handle_visibility.emit_to("dock", "dock-fullscreen", fullscreen_on_dock);
                    last_dock_fullscreen = Some(fullscreen_on_dock);
                }
                let shell_surface_on_dock = !hide_on_start && start_on_dock;
                if Some(shell_surface_on_dock) != last_dock_shell_surface || heartbeat_due {
                    let _ = handle_visibility.emit_to("dock", "dock-shell-surface", shell_surface_on_dock);
                    last_dock_shell_surface = Some(shell_surface_on_dock);
                }
                let fullscreen_on_notch = fullscreen_on("main");
                crate::state::set_flag(crate::state::notch_fullscreen(), "main", fullscreen_on_notch);
                if Some(fullscreen_on_notch) != last_notch_fullscreen || heartbeat_due {
                    let _ = handle_visibility.emit_to("main", "notch-fullscreen", fullscreen_on_notch);
                    last_notch_fullscreen = Some(fullscreen_on_notch);
                }

                if Some(effective_dock_overlap) != last_dock_overlap || heartbeat_due {
                    let _ = handle_visibility.emit_to("dock", "dock-overlap", effective_dock_overlap);
                    last_dock_overlap = Some(effective_dock_overlap);
                    last_emit = Instant::now();
                }

                if Some(should_notch_overlap) != last_notch_overlap || heartbeat_due {
                    let _ = handle_visibility.emit_to("main", "notch-overlap", should_notch_overlap);
                    last_notch_overlap = Some(should_notch_overlap);
                }

                // Docks and notches on other monitors get their own overlap state.
                for (label, win) in handle_visibility.webview_windows() {
                    let is_dock = is_dock_label(&label);
                    if !(is_dock || is_notch_label(&label)) || crate::state::monitor_suffix(&label).is_none() {
                        continue;
                    }
                    let Ok(w_hwnd) = win.hwnd() else { continue };
                    let Some((mx, my, _mw, _mh)) = monitor_rect_for_hwnd(w_hwnd) else { continue };
                    {
                        let fullscreen_here = monitor_fullscreen((mx, my), focused_monitor, current_is_fs, &fullscreen_monitors)
                            || (is_dock && hide_on_start && start_on(w_hwnd));
                        if is_dock {
                            crate::state::set_flag(crate::state::dock_fullscreen(), &label, fullscreen_here);
                        } else {
                            crate::state::set_flag(crate::state::notch_fullscreen(), &label, fullscreen_here);
                        }
                        let needs_update = last_secondary_dock_fullscreen.get(&label)
                            .is_none_or(|(previous, sent_at)| *previous != fullscreen_here || sent_at.elapsed() >= Duration::from_secs(30));
                        if needs_update {
                            let event = if is_dock { "dock-fullscreen" } else { "notch-fullscreen" };
                            let _ = handle_visibility.emit_to(label.as_str(), event, fullscreen_here);
                            last_secondary_dock_fullscreen.insert(label.clone(), (fullscreen_here, now));
                        }
                        if is_dock {
                            let shell_here = !hide_on_start && start_on(w_hwnd);
                            let needs_shell_update = last_secondary_dock_shell_surface.get(&label)
                                .is_none_or(|(previous, sent_at)| *previous != shell_here || sent_at.elapsed() >= Duration::from_secs(30));
                            if needs_shell_update {
                                let _ = handle_visibility.emit_to(label.as_str(), "dock-shell-surface", shell_here);
                                last_secondary_dock_shell_surface.insert(label.clone(), (shell_here, now));
                            }
                        }
                    }
                    let overlap = match fg_info {
                        Some((screen, rect, covers)) if screen.left == mx && screen.top == my => {
                            if covers {
                                true
                            } else if is_dock {
                                crate::state::dock_overlap_rect(&label).is_some_and(|dr| {
                                    rect_overlaps_dock(mx, screen.bottom, rect, dr, cached_scale)
                                })
                            } else {
                                crate::state::notch_rects().lock().ok().and_then(|m| m.get(&label).copied()).is_some_and(|nr| {
                                    rect_overlaps_notch(mx, screen.top, rect, nr, cached_scale)
                                })
                            }
                        }
                        // Another monitor has focus: a maximized or fullscreen window there still covers the panel.
                        _ => unfocused_panel_overlap(label.as_str(), is_dock).unwrap_or(false),
                    };
                    // Same visibility guard as the primary dock.
                    let overlap = overlap && (!is_dock || win.is_visible().unwrap_or(false) || crate::direct_flip::is_hidden(&label));
                    let map = if is_dock { crate::state::dock_overlap() } else { crate::state::notch_overlap() };
                    let overlap = if is_dock {
                        overlap
                    } else {
                        notch_overlap_during_start(start_shown, overlap, crate::state::get_overlap(map, &label) == 1)
                    };
                    let new_val = if overlap { 1 } else { 0 };
                    let changed = crate::state::get_overlap(map, &label) != new_val;
                    if changed {
                        crate::state::set_overlap(map, &label, new_val);
                    }
                    let needs_overlap_emit = changed
                        || last_secondary_overlap.get(&label)
                            .is_none_or(|(previous, sent_at)| *previous != overlap || sent_at.elapsed() >= Duration::from_secs(30));
                    if needs_overlap_emit {
                        let event = if is_dock { "dock-overlap" } else { "notch-overlap" };
                        let _ = handle_visibility.emit_to(label.as_str(), event, overlap);
                        last_secondary_overlap.insert(label.clone(), (overlap, now));
                    }
                }

                // Maximized signal for the adaptive dock. Not tied to dock visibility so init_dock can send the current value.
                CURRENT_FOREGROUND_MAXIMIZED.store(should_maximized, Ordering::Relaxed);
                if Some(should_maximized) != last_dock_maximized || heartbeat_due {
                    let _ = handle_visibility.emit_to("dock", "dock-maximized", should_maximized);
                    last_dock_maximized = Some(should_maximized);
                }

                // Update full-screen visibility (hides primary TopBar/Corners only when primary monitor is fullscreen)
                if fullscreen_on_notch && last_visible {
                    let _ = tx_clone.send(SystemCommand::ToggleVisibility(false));
                    last_visible = false;
                } else if !fullscreen_on_notch && !last_visible {
                    let _ = tx_clone.send(SystemCommand::ToggleVisibility(true));
                    last_visible = true;
                }

                // DWM Direct-Flip Protection: natively SW_HIDE Smart/Peek panels & HUD overlay on
                // monitors covered by a real fullscreen window (never Start menu), and relax Fern's
                // background polling loops while fullscreen is active.
                // Never hide panels while startup splash is still running so Direct-Flip cannot race
                // with `init_dock_window` / `register_appbar` on boot.
                let df_enabled = crate::direct_flip::is_enabled(&handle_visibility);
                if !df_enabled {
                    crate::direct_flip::restore_all(&handle_visibility);
                    crate::memory_saver::set_fullscreen_relaxed(false);
                } else if startup_ready {
                    let kb_focus_label = crate::state::KEYBOARD_FOCUS_LABEL
                        .lock()
                        .ok()
                        .and_then(|g| g.clone());
                    let dock_busy = crate::state::MENU_IS_OPEN.load(Ordering::Relaxed)
                        || crate::state::DOCK_IS_DRAGGING.load(Ordering::Relaxed);
                    let mut any_real_fullscreen = fullscreen_on_notch || fullscreen_on("dock") || current_is_fs;

                    if let Some(win) = handle_visibility.get_webview_window("main") {
                        let mode = crate::monitors::resolve_mode_for_label(&handle_visibility, crate::types::WindowKind::Notch, "main");
                        let should_hide = crate::direct_flip::should_hide_panel(
                            true,
                            fullscreen_on_notch,
                            &mode,
                            kb_focus_label.as_deref() == Some("main"),
                            false,
                        );
                        crate::direct_flip::sync_window(&win, "main", should_hide);
                    }

                    if let Some(win) = handle_visibility.get_webview_window("dock") {
                        let real_fs_on_dock = fullscreen_on("dock");
                        let mode = crate::monitors::resolve_mode_for_label(&handle_visibility, crate::types::WindowKind::Dock, "dock");
                        let should_hide = crate::direct_flip::should_hide_panel(
                            true,
                            real_fs_on_dock,
                            &mode,
                            kb_focus_label.as_deref() == Some("dock"),
                            dock_busy,
                        );
                        crate::direct_flip::sync_window(&win, "dock", should_hide);
                    }

                    for (label, win) in handle_visibility.webview_windows() {
                        let is_dock = is_dock_label(&label);
                        if !(is_dock || is_notch_label(&label)) || crate::state::monitor_suffix(&label).is_none() {
                            continue;
                        }
                        let Ok(w_hwnd) = win.hwnd() else { continue };
                        let Some((mx, my, _, _)) = monitor_rect_for_hwnd(w_hwnd) else { continue };
                        let real_fs_here = monitor_fullscreen((mx, my), focused_monitor, current_is_fs, &fullscreen_monitors);
                        if real_fs_here {
                            any_real_fullscreen = true;
                        }
                        let kind = if is_dock { crate::types::WindowKind::Dock } else { crate::types::WindowKind::Notch };
                        let mode = crate::monitors::resolve_mode_for_label(&handle_visibility, kind, &label);
                        let should_hide = crate::direct_flip::should_hide_panel(
                            true,
                            real_fs_here,
                            &mode,
                            kb_focus_label.as_deref() == Some(label.as_str()),
                            is_dock && dock_busy,
                        );
                        crate::direct_flip::sync_window(&win, &label, should_hide);
                    }

                    if let Some(ov_win) = handle_visibility.get_webview_window("overlay") {
                        let should_hide = crate::direct_flip::should_hide_overlay(
                            true,
                            fullscreen_on_notch,
                            crate::state::OVERLAY_IN_SPLASH.load(Ordering::Relaxed),
                        );
                        crate::direct_flip::sync_window(&ov_win, "overlay", should_hide);
                    }

                    let any_panel_still_visible = handle_visibility
                        .webview_windows()
                        .into_iter()
                        .any(|(label, win)| {
                            (is_dock_label(&label) || is_notch_label(&label))
                                && win.hwnd().ok().is_some_and(|h| IsWindowVisible(h).as_bool())
                        });
                    let pause_hooks_enabled = crate::direct_flip::is_pause_hooks_enabled(&handle_visibility);
                    let shutting_down = crate::state::SHUTTING_DOWN.load(Ordering::Relaxed);
                    let pause_kb = crate::direct_flip::should_pause_keyboard_hook(
                        df_enabled,
                        pause_hooks_enabled,
                        current_is_fs && !shutting_down,
                        kb_focus_label.is_some(),
                        dock_busy,
                    );
                    let pause_mouse = crate::direct_flip::should_pause_mouse_hook(
                        df_enabled,
                        pause_hooks_enabled,
                        current_is_fs && !shutting_down,
                        kb_focus_label.is_some(),
                        dock_busy,
                        any_panel_still_visible,
                    );
                    crate::direct_flip::sync_input_hooks(&handle_visibility, pause_kb, pause_mouse);

                    crate::memory_saver::set_fullscreen_relaxed(any_real_fullscreen);
                }

                if trigger_desktop_recovery {
                    let gen = DESKTOP_RECOVERY_GEN.fetch_add(1, Ordering::SeqCst) + 1;
                    schedule_desktop_surface_recovery(handle_visibility.clone(), gen);
                }

                // Enforce native taskbar hiding (periodic check)
                if NATIVE_TASKBAR_HIDDEN.load(Ordering::Relaxed) {
                    use windows::Win32::UI::WindowsAndMessaging::{FindWindowA, IsWindowVisible};
                    let tray_class = windows::core::PCSTR(c"Shell_TrayWnd".as_ptr() as *const u8);

                    let mut should_rehide = false;
                    if let Ok(tray_hwnd) = FindWindowA(tray_class, windows::core::PCSTR::null()) {
                        if IsWindowVisible(tray_hwnd).as_bool() { should_rehide = true; }
                    }
                    if !should_rehide {
                        should_rehide = crate::utils::secondary_taskbars().iter().any(|&hwnd| IsWindowVisible(hwnd).as_bool());
                    }

                    if should_rehide {
                        set_taskbar_visibility(false, false);
                    }
                }
            }

            // Capture UI state is event-driven: WinEvent callbacks set the
            // recheck flag on top-level window show/hide/destroy and foreground
            // changes, so the scan below only runs when something changed
            // (throttled to coalesce bursts of window events).
            let scan_now = now_ms();
            if CAPTURE_RECHECK.load(Ordering::Relaxed)
                && scan_now - CAPTURE_LAST_SCAN_MS.load(Ordering::Relaxed) >= 400
            {
                CAPTURE_RECHECK.store(false, Ordering::Relaxed);
                CAPTURE_LAST_SCAN_MS.store(scan_now, Ordering::Relaxed);
                let active = is_capture_ui_present();
                if active != CAPTURE_UI_ACTIVE.load(Ordering::Relaxed) {
                    CAPTURE_UI_ACTIVE.store(active, Ordering::Relaxed);
                    apply_capture_ui_state(&handle_visibility, active);
                }
            }
            std::thread::park_timeout(crate::memory_saver::poll_interval_idle_only(std::time::Duration::from_millis(250)));
        }
    });
}
