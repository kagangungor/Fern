use std::collections::HashSet;
use std::sync::atomic::Ordering;

use tauri::{AppHandle, Emitter, Manager};

use crate::types::MediaInfo;

use super::layout::{
    monitor_for_toast_label, read_enabled, resolve_target_windows, source_app_display_name,
};
use super::state::{
    fullscreen_snapshot, is_enabled_fast, is_media_toast_label, pending_payloads, ready_windows,
    trigger_tracker, win_lock, MediaToastArtworkPatch, ToastPollAction, MEDIA_TOAST_ENABLED,
};
use super::window::{
    clear_label_tracking, ensure_window_created, reveal_ready_window, show_toast_on_targets,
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

    for (label, _) in targets {
        if app.get_webview_window(&label).is_none() {
            ensure_window_created(app, &label);
        }
    }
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
    }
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
            }
        }
    }
}
