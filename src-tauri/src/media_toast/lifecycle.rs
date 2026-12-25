use std::collections::HashSet;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};

use crate::types::MediaInfo;

use super::layout::{
    monitor_for_toast_label, read_enabled, resolve_target_windows, source_app_display_name,
};
use super::state::{
    fullscreen_snapshot, is_enabled_fast, is_media_toast_label, pending_payloads, ready_windows,
    trigger_tracker, win_lock, MediaToastArtworkPatch, ToastPollAction, IDLE_DESTROY_SECS,
    IDLE_TRIM_LOOP_STARTED, MEDIA_TOAST_ENABLED,
};
use super::window::{
    clear_label_tracking, reveal_ready_window, show_toast_on_targets,
};

pub fn init(app: &AppHandle) {
    let enabled = read_enabled(app);
    MEDIA_TOAST_ENABLED.store(enabled, Ordering::Relaxed);
    if enabled {
        sync_windows(app);
    }
}

pub fn sync_settings(app: &AppHandle) {
    let enabled = read_enabled(app);
    MEDIA_TOAST_ENABLED.store(enabled, Ordering::Relaxed);
    if !enabled {
        if let Ok(mut tracker) = trigger_tracker().lock() {
            tracker.reset();
        }
        close_all(app);
        return;
    }
    sync_windows(app);
}

pub fn sync_windows(app: &AppHandle) {
    if crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
        return;
    }
    if !is_enabled_fast() {
        close_all(app);
        return;
    }

    let targets = resolve_target_windows(app);
    let desired: HashSet<String> = targets.iter().map(|(label, _)| label.clone()).collect();

    let existing: Vec<String> = app
        .webview_windows()
        .keys()
        .filter(|l| is_media_toast_label(l))
        .cloned()
        .collect();

    let mut destroyed_any = false;
    for label in existing {
        if !desired.contains(&label) {
            clear_label_tracking(&label);
            if let Some(win) = app.get_webview_window(&label) {
                let _ = win.hide();
                let _ = win.destroy();
                destroyed_any = true;
            }
        }
    }
    if destroyed_any {
        crate::memory_saver::trim_soon();
    }
    // Toast windows are created lazily on first `show_toast_on_targets` so they don't occupy
    // WebView2/GPU memory at startup when no track notifications are shown.
}

pub(crate) fn should_destroy_idle_toast(
    want_visible: bool,
    cloaked: bool,
    has_pending: bool,
    hidden_elapsed: Option<Duration>,
) -> bool {
    !want_visible
        && !cloaked
        && !has_pending
        && hidden_elapsed.is_some_and(|d| d >= Duration::from_secs(IDLE_DESTROY_SECS))
}

pub(super) fn start_idle_trim_loop(app: &AppHandle) {
    if IDLE_TRIM_LOOP_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            if crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
                return;
            }
            let candidates: Vec<String> = {
                let pending_labels: HashSet<String> = pending_payloads()
                    .lock()
                    .ok()
                    .map(|p| p.keys().cloned().collect())
                    .unwrap_or_default();
                win_lock()
                    .lock()
                    .ok()
                    .map(|map| {
                        map.iter()
                            .filter(|(label, st)| {
                                should_destroy_idle_toast(
                                    st.want_visible,
                                    st.cloaked,
                                    pending_labels.contains(*label),
                                    st.last_hidden_at.map(|t| t.elapsed()),
                                )
                            })
                            .map(|(label, _)| label.clone())
                            .collect()
                    })
                    .unwrap_or_default()
            };

            for label in candidates {
                let Some(win) = handle.get_webview_window(&label) else {
                    clear_label_tracking(&label);
                    continue;
                };
                let target = win.clone();
                let label_owned = label.clone();
                let _ = win.run_on_main_thread(move || {
                    let still_idle = {
                        let has_pending = pending_payloads()
                            .lock()
                            .ok()
                            .is_some_and(|p| p.contains_key(&label_owned));
                        win_lock().lock().ok().is_some_and(|map| {
                            map.get(&label_owned).is_some_and(|st| {
                                should_destroy_idle_toast(
                                    st.want_visible,
                                    st.cloaked,
                                    has_pending,
                                    st.last_hidden_at.map(|t| t.elapsed()),
                                )
                            })
                        })
                    };
                    if still_idle {
                        clear_label_tracking(&label_owned);
                        let _ = target.hide();
                        let _ = target.destroy();
                        crate::memory_saver::trim_soon();
                    }
                });
            }
        }
    });
}

pub fn close_all(app: &AppHandle) {
    let labels: Vec<String> = app
        .webview_windows()
        .keys()
        .filter(|l| is_media_toast_label(l))
        .cloned()
        .collect();

    for label in labels {
        clear_label_tracking(&label);
        if let Some(win) = app.get_webview_window(&label) {
            if let Ok(hwnd) = win.hwnd() {
                // SAFETY: `hwnd` comes from a live toast `WebviewWindow`; `cloak_off` is a stack-owned `u32` matching `size_of::<u32>()` for `DWMWA_CLOAK`.
                unsafe {
                    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CLOAK};
                    use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
                    let _ = ShowWindow(hwnd, SW_HIDE);
                    let cloak_off: u32 = 0;
                    let _ = DwmSetWindowAttribute(
                        hwnd,
                        DWMWA_CLOAK,
                        &cloak_off as *const u32 as *const _,
                        std::mem::size_of::<u32>() as u32,
                    );
                }
            }
            let _ = win.hide();
            let _ = win.destroy();
        }
    }
    if let Ok(mut pending) = pending_payloads().lock() {
        pending.clear();
    }
    crate::memory_saver::trim_soon();
}

pub fn update_fullscreen_snapshot(is_exclusive_d3d_fs: bool, fullscreen_origins: Vec<(i32, i32)>) {
    if let Ok(mut snap) = fullscreen_snapshot().lock() {
        snap.is_exclusive_d3d_fs = is_exclusive_d3d_fs;
        snap.fullscreen_origins = fullscreen_origins;
    }
}

pub fn arm_skip_trigger(baseline: Option<&MediaInfo>, now_ms: i64) {
    if !is_enabled_fast() {
        return;
    }
    let (title, artist, pos_ms) = match baseline {
        Some(m) if m.has_media => (m.title.clone(), m.artist.clone(), m.position_ms),
        _ => (String::new(), String::new(), 0),
    };
    if let Ok(mut tracker) = trigger_tracker().lock() {
        tracker.arm(title, artist, pos_ms, now_ms);
    }
}

pub fn on_media_polled(app: &AppHandle, current: &MediaInfo) {
    if !is_enabled_fast() || crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
        return;
    }
    let now_ms = crate::utils::get_now_ms();
    let action = {
        let Ok(mut tracker) = trigger_tracker().lock() else {
            return;
        };
        tracker.evaluate_poll(now_ms, current)
    };

    match action {
        ToastPollAction::None => {}
        ToastPollAction::Show { seq } => {
            let artwork = current.artwork.as_ref().and_then(|a| a.first()).cloned();
            let source_name = source_app_display_name(&current.source_id);
            show_toast_on_targets(
                app,
                seq,
                current.title.clone(),
                current.artist.clone(),
                source_name,
                artwork,
                false,
            );
        }
        ToastPollAction::PatchArtwork { seq, artwork } => {
            if let Ok(mut pending) = pending_payloads().lock() {
                for entry in pending.values_mut() {
                    if entry.payload.seq == seq {
                        entry.payload.artwork = Some(artwork.clone());
                    }
                }
            }
            let patch = MediaToastArtworkPatch { seq, artwork };
            for (label, _) in resolve_target_windows(app) {
                if app.get_webview_window(&label).is_some() {
                    let _ = app.emit_to(label.as_str(), "media-toast-patch-artwork", patch.clone());
                }
            }
        }
    }
}

#[tauri::command]
pub async fn preview_media_toast(app: AppHandle) {
    let media = crate::state::LAST_MEDIA
        .lock()
        .ok()
        .and_then(|g| g.clone());

    let (title, artist, source_name, artwork) = match media {
        Some(m) if m.has_media && !m.title.is_empty() => (
            m.title,
            m.artist,
            source_app_display_name(&m.source_id),
            m.artwork.and_then(|mut v| if v.is_empty() { None } else { Some(v.remove(0)) }),
        ),
        _ => (
            "Midnight City".to_string(),
            "M83".to_string(),
            "Spotify".to_string(),
            None,
        ),
    };

    let seq = trigger_tracker()
        .lock()
        .ok()
        .map(|mut t| t.next_preview_seq())
        .unwrap_or(1);

    show_toast_on_targets(&app, seq, title, artist, source_name, artwork, true);
}

#[tauri::command]
pub fn hide_media_toast_window(app: AppHandle, label: String, generation: u64) {
    if !is_media_toast_label(&label) {
        return;
    }
    {
        let mut map = win_lock().lock().unwrap_or_else(|e| e.into_inner());
        let Some(state) = map.get_mut(&label) else {
            return;
        };
        if state.generation != generation {
            return;
        }
        state.want_visible = false;
        state.cloaked = false;
        state.last_hidden_at = Some(Instant::now());
    }

    if let Some(win) = app.get_webview_window(&label) {
        if let Ok(hwnd) = win.hwnd() {
            // SAFETY: `hwnd` comes from a live toast `WebviewWindow`; `cloak_off` is a stack-owned `u32` matching `size_of::<u32>()` for `DWMWA_CLOAK`.
            unsafe {
                use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CLOAK};
                use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
                let _ = ShowWindow(hwnd, SW_HIDE);
                let cloak_off: u32 = 0;
                let _ = DwmSetWindowAttribute(
                    hwnd,
                    DWMWA_CLOAK,
                    &cloak_off as *const u32 as *const _,
                    std::mem::size_of::<u32>() as u32,
                );
            }
        }
        crate::memory_saver::set_window_low_memory(&win, true);
    }
}

pub(super) fn mark_hidden_now(label: &str) {
    let mut map = win_lock().lock().unwrap_or_else(|e| e.into_inner());
    let entry = map.entry(label.to_string()).or_default();
    entry.want_visible = false;
    entry.cloaked = false;
    entry.last_hidden_at = Some(Instant::now());
}

#[tauri::command]
pub fn media_toast_ready(app: AppHandle, window: tauri::Window) {
    let label = window.label().to_string();
    if !is_media_toast_label(&label) {
        return;
    }
    if let Ok(mut ready) = ready_windows().lock() {
        ready.insert(label.clone());
    }
    if !is_enabled_fast() || crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
        return;
    }
    let pending = pending_payloads()
        .lock()
        .ok()
        .and_then(|mut map| map.remove(&label));
    if let Some(pending) = pending {
        if let Some(win) = app.get_webview_window(&label) {
            if let Some(monitor) = monitor_for_toast_label(&app, &label) {
                reveal_ready_window(
                    &app,
                    &win,
                    &label,
                    &monitor,
                    pending.monitor_is_fs,
                    pending.position,
                    pending.payload,
                );
                return;
            }
            mark_hidden_now(&label);
            crate::memory_saver::set_window_low_memory(&win, true);
        }
        return;
    }
    mark_hidden_now(&label);
    if let Some(win) = app.get_webview_window(&label) {
        crate::memory_saver::set_window_low_memory(&win, true);
    }
}
