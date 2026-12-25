use std::sync::atomic::Ordering;

use tauri::{AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, WebviewWindow};
use windows::Win32::Foundation::{HWND, RECT};

use super::layout::{
    compute_toast_origin, monitor_work_bottom, read_duration_ms, read_enabled,
    read_over_fullscreen, read_position, resolve_target_windows, should_show_on_monitor,
};
use super::state::{
    creating_windows, fullscreen_snapshot, is_enabled_fast, pending_payloads, ready_windows,
    win_lock, MediaToastPayload, MediaToastPosition, PendingReveal, LABEL_PRIMARY, LOGICAL_HEIGHT,
    LOGICAL_MARGIN, LOGICAL_WIDTH, MEDIA_TOAST_ENABLED, MEDIA_TOAST_SHOW_GEN,
};

fn apply_toast_window_styles(hwnd: HWND) {
    crate::utils::re_assert_topmost(hwnd);
    // SAFETY: `hwnd` is a live media-toast window handle; `GetWindowLongPtrW`/`SetWindowLongPtrW` only update `GWL_EXSTYLE` flags.
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_LAYERED, WS_EX_NOACTIVATE,
            WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
        };
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as usize;
        let required = (WS_EX_TOOLWINDOW.0
            | WS_EX_NOACTIVATE.0
            | WS_EX_LAYERED.0
            | WS_EX_TRANSPARENT.0) as usize;
        if (ex & required) != required {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (ex | required) as isize);
        }
    }
    crate::utils::set_click_through(hwnd, true);
}

pub(super) fn clear_label_tracking(label: &str) {
    if let Ok(mut map) = win_lock().lock() {
        map.remove(label);
    }
    if let Ok(mut ready) = ready_windows().lock() {
        ready.remove(label);
    }
    if let Ok(mut pending) = pending_payloads().lock() {
        pending.remove(label);
    }
    if let Ok(mut creating) = creating_windows().lock() {
        creating.remove(label);
    }
}

fn build_toast_window(app: &AppHandle, label: &str) -> Result<WebviewWindow, String> {
    let base_config = app
        .config()
        .app
        .windows
        .iter()
        .find(|c| c.label == LABEL_PRIMARY)
        .cloned()
        .ok_or_else(|| "media-toast window is missing from tauri.conf.json".to_string())?;

    let mut conf = base_config;
    conf.label = label.to_string();
    conf.visible = false;

    let window = tauri::WebviewWindowBuilder::from_config(app, &conf)
        .map_err(|e| e.to_string())?
        .background_color(tauri::window::Color(0, 0, 0, 0))
        .build()
        .map_err(|e| e.to_string())?;

    let _ = window.set_ignore_cursor_events(true);

    let win_for_setup = window.clone();
    let _ = window.run_on_main_thread(move || {
        let _ = win_for_setup.set_ignore_cursor_events(true);
        if let Ok(hwnd) = win_for_setup.hwnd() {
            crate::active_look::prevent_minimize(hwnd);
            apply_toast_window_styles(hwnd);
            // SAFETY: Runs on the main thread with a live toast `hwnd`; `SW_HIDE` hides the newly built window.
            unsafe {
                use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
                let _ = ShowWindow(hwnd, SW_HIDE);
            }
        }
    });

    let win_for_close = window.clone();
    let label_for_events = label.to_string();
    window.on_window_event(move |event| match event {
        tauri::WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            super::lifecycle::mark_hidden_now(&label_for_events);
            let _ = win_for_close.hide();
            crate::memory_saver::set_window_low_memory(&win_for_close, true);
        }
        tauri::WindowEvent::Destroyed => {
            clear_label_tracking(&label_for_events);
            crate::live_glass::detach(&label_for_events);
        }
        _ => {}
    });

    crate::services::watch_webview_process(app, &window);
    super::lifecycle::start_idle_trim_loop(app);
    Ok(window)
}

pub(super) fn ensure_window_created(app: &AppHandle, label: &str) {
    if app.get_webview_window(label).is_some() {
        return;
    }
    let Ok(mut creating) = creating_windows().lock() else {
        return;
    };
    if !creating.insert(label.to_string()) {
        return;
    }
    drop(creating);

    let handle = app.clone();
    let label_owned = label.to_string();
    tauri::async_runtime::spawn(async move {
        let built = build_toast_window(&handle, &label_owned);
        if let Ok(mut creating) = creating_windows().lock() {
            creating.remove(&label_owned);
        }
        match built {
            Ok(window) => {
                if !is_enabled_fast() || crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
                    clear_label_tracking(&label_owned);
                    let _ = window.hide();
                    let _ = window.destroy();
                    crate::memory_saver::trim_soon();
                }
            }
            Err(e) => {
                crate::diagnostics::log(&format!(
                    "media_toast: failed to create window '{label_owned}': {e}"
                ));
            }
        }
    });
}

pub(super) fn reveal_ready_window(
    app: &AppHandle,
    win: &WebviewWindow,
    label: &str,
    monitor: &Monitor,
    monitor_is_fs: bool,
    position: MediaToastPosition,
    payload: MediaToastPayload,
) {
    crate::memory_saver::set_window_low_memory(win, false);

    let dpi = monitor.scale_factor();
    let fern_scale = payload.scale;
    let phys_w = (LOGICAL_WIDTH * fern_scale * dpi).round().max(1.0) as u32;
    let phys_h = (LOGICAL_HEIGHT * fern_scale * dpi).round().max(1.0) as u32;
    let margin = (LOGICAL_MARGIN * fern_scale * dpi).round() as i32;
    let m_pos = monitor.position();
    let m_size = monitor.size();
    let work_bottom =
        monitor_work_bottom(m_pos.x, m_pos.y, m_size.width as i32, m_size.height as i32);
    let (x, y) = compute_toast_origin(
        (m_pos.x, m_pos.y, m_size.width as i32, m_size.height as i32),
        work_bottom,
        monitor_is_fs,
        (phys_w as i32, phys_h as i32),
        margin,
        position,
    );

    let hwnd_res = win.hwnd();
    // SAFETY: `hwnd` comes from a live `WebviewWindow` and `rect` is a stack-owned `RECT` out-parameter for `GetWindowRect`.
    let needs_bounds_update = hwnd_res.as_ref().ok().map_or(true, |&hwnd| unsafe {
        use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;
        let mut rect = RECT::default();
        GetWindowRect(hwnd, &mut rect).is_err()
            || rect.left != x
            || rect.top != y
            || (rect.right - rect.left) != phys_w as i32
            || (rect.bottom - rect.top) != phys_h as i32
    });

    if needs_bounds_update {
        let _ = win.set_size(PhysicalSize::new(phys_w, phys_h));
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }

    let _ = win.set_ignore_cursor_events(true);
    let Ok(hwnd) = hwnd_res else {
        let _ = app.emit_to(label, "media-toast-show", payload);
        return;
    };
    apply_toast_window_styles(hwnd);

    let generation = payload.generation;
    let (already_visible, need_cloaked_reveal) = {
        let mut map = win_lock().lock().unwrap_or_else(|e| e.into_inner());
        let entry = map.entry(label.to_string()).or_default();
        entry.generation = generation;
        entry.want_visible = true;
        entry.last_hidden_at = None;

        // SAFETY: `hwnd` comes from a live `WebviewWindow`; `IsWindowVisible` validates the handle.
        let visible_now = unsafe {
            use windows::Win32::UI::WindowsAndMessaging::IsWindowVisible;
            IsWindowVisible(hwnd).as_bool()
        };
        let is_already_shown = visible_now && !entry.cloaked;
        if is_already_shown || entry.cloaked {
            (is_already_shown, false)
        } else {
            entry.cloaked = true;
            (false, true)
        }
    };

    let _ = app.emit_to(label, "media-toast-show", payload);

    if already_visible {
        apply_toast_window_styles(hwnd);
        return;
    }

    if !need_cloaked_reveal {
        return;
    }

    let raw_hwnd = hwnd.0 as isize;
    let label_owned = label.to_string();
    // SAFETY: `raw_hwnd` is the toast window's `HWND`; `cloak_on`/`cloak_off` are stack-owned `u32` values matching `size_of::<u32>()` for `DWMWA_CLOAK`.
    let _ = tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::Win32::Graphics::Dwm::{DwmFlush, DwmSetWindowAttribute, DWMWA_CLOAK};
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE, SW_SHOWNA};

        let h = HWND(raw_hwnd as *mut _);
        let should_flush = {
            let mut map = win_lock().lock().unwrap_or_else(|e| e.into_inner());
            match map.get_mut(&label_owned) {
                Some(state) if state.want_visible => true,
                Some(state) => {
                    state.cloaked = false;
                    false
                }
                None => false,
            }
        };

        if !should_flush {
            return;
        }

        let cloak_on: u32 = 1;
        let _ = DwmSetWindowAttribute(
            h,
            DWMWA_CLOAK,
            &cloak_on as *const u32 as *const _,
            std::mem::size_of::<u32>() as u32,
        );
        let _ = ShowWindow(h, SW_SHOWNA);

        let _ = DwmFlush();
        let _ = DwmFlush();

        let still_want_visible = {
            let mut map = win_lock().lock().unwrap_or_else(|e| e.into_inner());
            map.get_mut(&label_owned)
                .map(|state| {
                    state.cloaked = false;
                    state.want_visible
                })
                .unwrap_or(false)
        };

        if still_want_visible {
            let cloak_off: u32 = 0;
            let _ = DwmSetWindowAttribute(
                h,
                DWMWA_CLOAK,
                &cloak_off as *const u32 as *const _,
                std::mem::size_of::<u32>() as u32,
            );
            apply_toast_window_styles(h);
        } else {
            let _ = ShowWindow(h, SW_HIDE);
            let cloak_off: u32 = 0;
            let _ = DwmSetWindowAttribute(
                h,
                DWMWA_CLOAK,
                &cloak_off as *const u32 as *const _,
                std::mem::size_of::<u32>() as u32,
            );
        }
    });
}

pub(super) fn show_toast_on_targets(
    app: &AppHandle,
    seq: u64,
    title: String,
    artist: String,
    source_name: String,
    artwork: Option<String>,
    is_preview: bool,
) {
    if crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
        return;
    }
    let enabled = read_enabled(app);
    MEDIA_TOAST_ENABLED.store(enabled, Ordering::Relaxed);
    if !enabled {
        return;
    }

    let snapshot = fullscreen_snapshot()
        .lock()
        .ok()
        .map(|g| g.clone())
        .unwrap_or_default();
    let direct_flip_enabled = crate::direct_flip::is_enabled(app);
    let allow_over_fullscreen = read_over_fullscreen(app);
    let position = read_position(app);
    let duration_ms = read_duration_ms(app);
    let scale = crate::utils::get_fern_scale(app).clamp(0.5, 2.5);

    let targets = resolve_target_windows(app);
    for (label, monitor) in targets {
        let m_pos = monitor.position();
        let monitor_is_fs = snapshot.fullscreen_origins.contains(&(m_pos.x, m_pos.y));
        if !is_preview
            && !should_show_on_monitor(
                enabled,
                snapshot.is_exclusive_d3d_fs,
                monitor_is_fs,
                direct_flip_enabled,
                allow_over_fullscreen,
            )
        {
            continue;
        }

        let generation = MEDIA_TOAST_SHOW_GEN.fetch_add(1, Ordering::SeqCst) + 1;
        let payload = MediaToastPayload {
            generation,
            seq,
            title: title.clone(),
            artist: artist.clone(),
            source_name: source_name.clone(),
            artwork: artwork.clone(),
            position: position.as_str().to_string(),
            duration_ms,
            scale,
            fullscreen: monitor_is_fs,
        };

        let is_ready = ready_windows()
            .lock()
            .ok()
            .is_some_and(|set| set.contains(&label));

        if let Some(win) = app.get_webview_window(&label) {
            if is_ready {
                reveal_ready_window(app, &win, &label, &monitor, monitor_is_fs, position, payload);
            } else if let Ok(mut pending) = pending_payloads().lock() {
                pending.insert(
                    label.clone(),
                    PendingReveal {
                        payload,
                        position,
                        monitor_is_fs,
                    },
                );
            }
        } else {
            if let Ok(mut pending) = pending_payloads().lock() {
                pending.insert(
                    label.clone(),
                    PendingReveal {
                        payload,
                        position,
                        monitor_is_fs,
                    },
                );
            }
            ensure_window_created(app, &label);
        }
    }
}
