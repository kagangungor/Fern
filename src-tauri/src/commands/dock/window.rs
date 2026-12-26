use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager, Window};
use windows::Win32::Foundation::HWND;

use crate::services::{register_appbar, register_dock_appbar, sync_overlays, unregister_appbar_native};
use crate::state::*;
use crate::types::IntRect;
use crate::utils::*;

use super::super::notch::wait_for_splash;

#[tauri::command]
pub async fn set_dock_hovered(window: Window, hovered: bool) {
    crate::state::set_flag(crate::state::dock_hovered(), window.label(), hovered);
}

#[tauri::command]
pub async fn set_dock_dragging(dragging: bool) {
    crate::state::DOCK_IS_DRAGGING.store(dragging, Ordering::Relaxed);
}

/// Forgets what a window's page last reported. A page that reloads or crashes can't take back its open
/// menu, its hit box or its glass, and the window would keep the lower half of the screen from getting
/// clicks. Runs on the main thread, for the glass.
pub fn release_page(label: &str) {
    if crate::live_glass::page_draws_glass(label) {
        crate::live_glass::detach(label);
    }
    if !crate::state::is_dock_label(label) {
        return;
    }
    crate::state::set_window_menu_state(label, false, None);
    crate::state::DOCK_IS_DRAGGING.store(false, Ordering::Relaxed);
    crate::state::set_flag(crate::state::dock_hovered(), label, false);
    if let Ok(mut m) = crate::state::dock_rects().lock() {
        m.remove(label);
    }
    crate::services::request_cursor_recheck();
}

// Not async: commands like this run on the main thread.
#[tauri::command]
pub fn dock_page_gone(window: Window) {
    release_page(window.label());
}

#[tauri::command]
pub async fn update_dock_rect(
    window: Window,
    rect: IntRect,
    expanded: Option<bool>,
    viewport_width: Option<f64>,
    viewport_height: Option<f64>,
    dpr: Option<f64>,
) {
    crate::window_region::update_window_css_scale(&window, viewport_width, viewport_height, dpr);
    if expanded == Some(true) {
        if let Ok(mut m) = crate::state::dock_overlap_rects().lock() {
            m.insert(window.label().to_string(), rect);
        }
    }
    if let Ok(mut m) = crate::state::dock_rects().lock() {
        m.insert(window.label().to_string(), rect);
    }
    // A preview closing under a still cursor changes what the cursor is over.
    crate::services::request_cursor_recheck();
}

#[tauri::command]
pub async fn update_dock_expanded_rect(window: Window, rect: IntRect) {
    if let Ok(mut m) = crate::state::dock_expanded_rects().lock() {
        m.insert(window.label().to_string(), rect);
    }
}

#[tauri::command]
pub async fn init_dock(app: AppHandle, mode: String) {
    // Backend guard: bail if dock is disabled in settings.
    // The frontend already checks this, but settings.json may have a stale
    // value if the write didn't complete before restart. Reading here too
    // makes the dock reliably stay hidden regardless of frontend timing.
    let enabled = get_setting_str(&app, "fern-dock-enabled")
        .unwrap_or_else(|| "true".to_string());
    if enabled != "true" {
        if let Some(dock_win) = app.get_webview_window("dock") {
            let _ = dock_win.hide();
            crate::state::set_flag(crate::state::dock_appbar_registered(), "dock", false);
        }
        crate::startup::settle("dock disabled");
        return;
    }

    wait_for_splash().await;

    let effective_mode = if crate::monitors::is_per_monitor_active(&app, crate::types::WindowKind::Dock) {
        crate::monitors::resolve_mode_for_label(&app, crate::types::WindowKind::Dock, "dock")
    } else {
        mode
    };
    if let Some(dock_win) = app.get_webview_window("dock") {
        init_dock_window(&app, dock_win, &effective_mode).await;
    }
    crate::on_demand_windows::refresh_backdrops(&app);
    crate::startup::mark("dock shown");
    crate::startup::settle("dock shown");
}

fn try_position_autohide_dock(dock_win: &tauri::WebviewWindow) -> bool {
    let Ok(hwnd) = dock_win.hwnd() else { return false };
    let ph = dock_win.outer_size().map(|s| s.height as i32).unwrap_or(0);
    if ph <= 10 {
        return false;
    }
    let Some(monitor) = crate::monitors::monitor_for_window_label(
        dock_win.app_handle(),
        crate::types::WindowKind::Dock,
        dock_win.label(),
    ) else {
        return false;
    };
    let m_size = *monitor.size();
    let m_pos = *monitor.position();
    let final_y = m_pos.y + m_size.height as i32 - ph;
    // SAFETY: `hwnd` comes from a live Tauri `WebviewWindow` and `SetWindowPos` receives valid monitor-derived coordinates.
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOZORDER,
        };
        let _ = SetWindowPos(
            hwnd,
            None,
            m_pos.x,
            final_y,
            m_size.width as i32,
            ph,
            SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
    if let Ok(mut map) = crate::state::dock_window_rects().lock() {
        map.insert(
            dock_win.label().to_string(),
            (
                tauri::PhysicalPosition::new(m_pos.x, final_y),
                tauri::PhysicalSize::new(m_size.width, ph.max(0) as u32),
            ),
        );
    }
    true
}

pub(crate) fn should_recover_startup_dock(
    dock_enabled: bool,
    shutting_down: bool,
    direct_flip_hidden: bool,
    visible: bool,
    outer_x: Option<i32>,
) -> bool {
    if !dock_enabled || shutting_down || direct_flip_hidden {
        return false;
    }
    !visible || outer_x.is_some_and(|x| x <= -10000)
}

/// Backend safety-net for autostart/cold-boot races: if `fern-dock-enabled` is on and
/// `dock` is still hidden or parked off-screen shortly after splash finishes, re-run `init_dock`.
pub fn spawn_dock_startup_watchdog(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        wait_for_splash().await;
        tokio::time::sleep(std::time::Duration::from_secs(4)).await;
        let shutting_down = crate::state::SHUTTING_DOWN.load(Ordering::Relaxed);
        let dock_enabled = get_setting_str(&app, "fern-dock-enabled")
            .unwrap_or_else(|| "true".to_string())
            == "true";
        let df_hidden = crate::direct_flip::is_hidden("dock");
        let Some(dock_win) = app.get_webview_window("dock") else { return };
        let visible = dock_win.is_visible().unwrap_or(false);
        let outer_x = dock_win.outer_position().ok().map(|p| p.x);
        if should_recover_startup_dock(dock_enabled, shutting_down, df_hidden, visible, outer_x) {
            crate::diagnostics::log(&format!(
                "startup: dock watchdog recovering dock (visible={visible}, outer_x={outer_x:?})"
            ));
            let saved_mode = crate::monitors::resolve_mode_for_label(&app, crate::types::WindowKind::Dock, "dock");
            init_dock(app, saved_mode).await;
        }
    });
}

pub async fn init_dock_window(app: &AppHandle, dock_win: tauri::WebviewWindow, mode: &str) {
    let label = dock_win.label().to_string();
    let keep_df_hidden = crate::direct_flip::should_keep_hidden_on_init(
        mode,
        crate::direct_flip::is_hidden(&label),
    );

    // 1. Position before showing when possible so the window never flashes or gets stuck at -32000.
    let positioned_sync = mode != "fixed" && try_position_autohide_dock(&dock_win);
    if !keep_df_hidden {
        if !positioned_sync && !dock_win.is_visible().unwrap_or(false) {
            let _ = dock_win.set_position(tauri::PhysicalPosition::new(-32000, -32000));
        }
        crate::direct_flip::ensure_visible(&dock_win, &label);
        if let Ok(hwnd) = dock_win.hwnd() { re_assert_topmost(hwnd); }
    }

    // 2. Register as appbar (fixed) or manually position (auto-hide)
    if mode == "fixed" {
        // register_dock_appbar calls show() internally too, and handles retries
        register_dock_appbar(dock_win.clone());
    } else if !positioned_sync {
        let dock_clone = dock_win.clone();
        let label_clone = label.clone();
        tauri::async_runtime::spawn(async move {
            for attempt in 0..20 {
                if try_position_autohide_dock(&dock_clone) {
                    if !crate::direct_flip::is_hidden(&label_clone) {
                        crate::direct_flip::ensure_visible(&dock_clone, &label_clone);
                        if let Ok(hwnd) = dock_clone.hwnd() { re_assert_topmost(hwnd); }
                    }
                    break;
                }
                if attempt < 19 {
                    tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;
                }
            }
        });
    }

    // 3. Hide taskbar after showing dock (not before, so user always has something)
    set_taskbar_visibility(false, false);
    NATIVE_TASKBAR_HIDDEN.store(true, Ordering::Relaxed);
    crate::tray_icons::schedule_taskbar_layout_refresh();

    // 4. Reset overlap state so the overlap thread re-syncs cleanly. The state goes last: the thread answers
    // it with the real value, which must not arrive before this one.
    let _ = app.emit_to(label.as_str(), "dock-overlap", false);
    crate::state::set_overlap(crate::state::dock_overlap(), &label, 0);
    // Sync the maximized state so the adaptive dock expands right away.
    if label == "dock" {
        let _ = app.emit_to(label.as_str(), "dock-maximized", CURRENT_FOREGROUND_MAXIMIZED.load(Ordering::Relaxed));
    }
}

#[tauri::command]
pub async fn toggle_dock(app: AppHandle, enable: bool) {
    if let Some(dock_win) = app.get_webview_window("dock") {
        if enable {
            // Resolved dock mode (respecting per-monitor overrides when active).
            let saved_mode = crate::monitors::resolve_mode_for_label(&app, crate::types::WindowKind::Dock, "dock");
            init_dock(app.clone(), saved_mode).await;
        } else {
            let _ = dock_win.hide();
            if let Ok(hwnd) = dock_win.hwnd() {
                let hwnd_val = hwnd.0 as isize;
                tauri::async_runtime::spawn_blocking(move || {
                    unregister_appbar_native(HWND(hwnd_val as *mut _));
                });
            }
            crate::state::set_flag(crate::state::dock_appbar_registered(), "dock", false);
            set_taskbar_visibility(true, true);
            NATIVE_TASKBAR_HIDDEN.store(false, Ordering::Relaxed);

            // Re-sync other appbars
            if let Some(main_win) = app.get_webview_window("main") {
                if crate::state::get_flag(crate::state::main_appbar_registered(), "main") {
                    register_appbar(main_win);
                }
            }
        }
        crate::on_demand_windows::refresh_backdrops(&app);
    }
}

#[tauri::command]
pub async fn sync_appbar(app: AppHandle) {
    let dock_enabled = get_setting_str(&app, "fern-dock-enabled")
        .unwrap_or_else(|| "true".to_string());
    for (label, win) in app.webview_windows() {
        if crate::state::is_notch_label(&label) {
            if crate::state::get_flag(crate::state::main_appbar_registered(), &label) {
                register_appbar(win);
            } else if let Ok(hwnd) = win.hwnd() {
                re_assert_topmost(hwnd);
            }
        } else if crate::state::is_dock_label(&label) {
            if dock_enabled == "true" && crate::state::get_flag(crate::state::dock_appbar_registered(), &label) {
                register_dock_appbar(win);
            } else if let Ok(hwnd) = win.hwnd() {
                re_assert_topmost(hwnd);
            }
        }
    }
    sync_overlays(&app);
}

#[tauri::command]
pub async fn change_dock_mode(app: AppHandle, mode: String) {
    // A disabled dock keeps the mode in settings (init_dock applies it on re-enable),
    // just don't show it now.
    let enabled = get_setting_str(&app, "fern-dock-enabled").unwrap_or_else(|| "true".to_string());
    if enabled != "true" {
        return;
    }
    wait_for_splash().await;
    let per_monitor = crate::monitors::is_per_monitor_active(&app, crate::types::WindowKind::Dock);
    let labels: Vec<String> = app.webview_windows().keys()
        .filter(|l| crate::state::is_dock_label(l))
        .cloned()
        .collect();
    for label in labels {
        let effective = if per_monitor {
            crate::monitors::resolve_mode_for_label(&app, crate::types::WindowKind::Dock, &label)
        } else {
            mode.clone()
        };
        if let Some(dock_win) = app.get_webview_window(&label) {
            change_dock_mode_for_window(&app, dock_win, &effective).await;
        }
    }
}

async fn change_dock_mode_for_window(app: &AppHandle, dock_win: tauri::WebviewWindow, mode: &str) {
    let label = dock_win.label().to_string();
    if mode == "fixed" {
        register_dock_appbar(dock_win.clone());
    } else {
        if !crate::direct_flip::is_hidden(&label) {
            crate::direct_flip::ensure_visible(&dock_win, &label);
        }
        if let Ok(hwnd) = dock_win.hwnd() {
            let hwnd_val = hwnd.0 as isize;
            tauri::async_runtime::spawn_blocking(move || {
                unregister_appbar_native(HWND(hwnd_val as *mut _));
            });
            crate::state::set_flag(crate::state::dock_appbar_registered(), &label, false);

            let dock_clone = dock_win.clone();
            tauri::async_runtime::spawn(async move {
                for attempt in 0..10 {
                    // Never fall back to a hardcoded pixel height.
                    // Extract HWND as isize before any await (raw pointer is not Send).
                    let hwnd_val = dock_clone.hwnd().map(|h| h.0 as isize).unwrap_or(0);
                    let ph = dock_clone.outer_size().map(|s| s.height as i32).unwrap_or(0);
                    let monitor_info = crate::monitors::monitor_for_window_label(dock_clone.app_handle(), crate::types::WindowKind::Dock, dock_clone.label()).map(|m| {
                        let s = m.size();
                        let p = m.position();
                        (tauri::PhysicalSize::new(s.width, s.height), tauri::PhysicalPosition::new(p.x, p.y))
                    });

                    if hwnd_val != 0 {
                        if let Some((m_size, m_pos)) = monitor_info {
                            if ph <= 10 {
                                if attempt < 9 {
                                    tokio::time::sleep(tokio::time::Duration::from_millis(300)).await;
                                }
                                continue;
                            }
                            let final_y = m_pos.y + m_size.height as i32 - ph;
                            // SAFETY: `hwnd_val` was just fetched non-zero from `dock_clone.hwnd()` in this iteration and passed to `SetWindowPos`.
                            unsafe {
                                use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOZORDER, SWP_NOACTIVATE, SWP_FRAMECHANGED};
                                use windows::Win32::Foundation::HWND;
                                let _ = SetWindowPos(HWND(hwnd_val as *mut _), None, m_pos.x, final_y, m_size.width as i32, ph, SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
                            }
                            if let Ok(mut map) = crate::state::dock_window_rects().lock() {
                                map.insert(
                                    dock_clone.label().to_string(),
                                    (
                                        tauri::PhysicalPosition::new(m_pos.x, final_y),
                                        tauri::PhysicalSize::new(m_size.width, ph.max(0) as u32),
                                    ),
                                );
                            }
                            if let Ok(hwnd) = dock_clone.hwnd() { re_assert_topmost(hwnd); }
                            break;
                        }
                    }
                    if attempt < 9 {
                        tokio::time::sleep(tokio::time::Duration::from_millis(300)).await;
                    }
                }
            });
        }
    }

    // Ensure always on top and native taskbar stays hidden
    if let Ok(hwnd) = dock_win.hwnd() { re_assert_topmost(hwnd); }
    set_taskbar_visibility(false, false);
    NATIVE_TASKBAR_HIDDEN.store(true, Ordering::Relaxed);

    // Sync the current overlap state immediately to the frontend
    let current = crate::state::get_overlap(crate::state::dock_overlap(), &label);
    if current != -1 {
        let _ = app.emit_to(label.as_str(), "dock-overlap", current == 1);
    }
    if label == "dock" {
        let _ = app.emit_to(label.as_str(), "dock-maximized", CURRENT_FOREGROUND_MAXIMIZED.load(Ordering::Relaxed));
    }

    // Double sync after a short delay to catch any layout changes
    let dock_clone = dock_win.clone();
    let label_clone = label.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;
        if crate::state::get_flag(crate::state::dock_appbar_registered(), &label_clone) {
            register_dock_appbar(dock_clone);
        }
    });
}
