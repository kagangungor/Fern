use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Receiver;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use crate::types::*;
use crate::state::*;
use crate::utils::*;
use super::super::hooks::overlay_enabled;

pub static SELECTED_MEDIA_SOURCE: Mutex<Option<String>> = Mutex::new(None);
static ACTIVE_MEDIA_SOURCE: Mutex<String> = Mutex::new(String::new());
static ACTIVE_MEDIA_TITLE: Mutex<String> = Mutex::new(String::new());
pub static MEDIA_REFRESH: AtomicBool = AtomicBool::new(false);

const WINDOWS_EPOCH_OFFSET_TICKS: i64 = 116_444_736_000_000_000;

/// Compensates Windows SMTC `timeline.Position()` using `timeline.LastUpdatedTime()`.
/// Players update SMTC position sporadically; without compensation, progress bars and
/// synced lyrics lag by the elapsed time since the last SMTC update.
pub(super) fn compensate_smtc_position(
    raw_pos_ms: i64,
    duration_ms: i64,
    is_playing: bool,
    last_updated_ticks: i64,
    now_unix_ms: u64,
    playback_rate: f64,
) -> i64 {
    if !is_playing || duration_ms <= 0 || last_updated_ticks <= WINDOWS_EPOCH_OFFSET_TICKS {
        return raw_pos_ms;
    }
    let last_updated_ms = ((last_updated_ticks - WINDOWS_EPOCH_OFFSET_TICKS) / 10_000) as u64;
    if now_unix_ms <= last_updated_ms {
        return raw_pos_ms;
    }
    let elapsed_ms = (now_unix_ms - last_updated_ms) as f64;
    let rate = if playback_rate.is_finite() && (0.25..=4.0).contains(&playback_rate) {
        playback_rate
    } else {
        1.0
    };
    let delta_ms = (elapsed_ms * rate).round() as i64;
    raw_pos_ms
        .saturating_add(delta_ms)
        .clamp(raw_pos_ms, duration_ms.max(raw_pos_ms))
}

/// Decides whether the compensated playback position has drifted far enough from what
/// the frontend is already counting to warrant emitting a new `media-update` event.
pub(super) fn should_emit_position_drift(
    last_pos_ms: i64,
    last_emitted_at_ms: u64,
    current_pos_ms: i64,
    now_unix_ms: u64,
    is_playing: bool,
    duration_ms: i64,
) -> bool {
    let expected_ms = if is_playing && now_unix_ms > last_emitted_at_ms {
        let elapsed = (now_unix_ms - last_emitted_at_ms) as i64;
        let advanced = last_pos_ms.saturating_add(elapsed);
        if duration_ms > 0 {
            advanced.min(duration_ms.max(last_pos_ms))
        } else {
            advanced
        }
    } else {
        last_pos_ms
    };
    (current_pos_ms - expected_ms).abs() > 1000
}

pub(super) fn keep_awake_execution_flags(enabled: bool) -> windows::Win32::System::Power::EXECUTION_STATE {
    use windows::Win32::System::Power::{ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED};
    if enabled {
        ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED
    } else {
        ES_CONTINUOUS
    }
}

#[derive(Clone, Debug)]
pub(super) struct MediaSessionCandidate {
    pub(super) index: u32,
    pub(super) source_id: String,
    pub(super) title: String,
    pub(super) is_playing: bool,
    pub(super) last_updated_ticks: i64,
}

/// `media-update` payload. Artwork is a large data URL, so it is only sent when it changes;
/// `artwork_unchanged` tells the notch to keep the one it has.
#[derive(serde::Serialize, Clone)]
pub(super) struct MediaUpdateEvent {
    #[serde(flatten)]
    info: MediaInfo,
    artwork_unchanged: bool,
}

impl MediaUpdateEvent {
    pub(super) fn new(current: &MediaInfo, artwork_unchanged: bool) -> Self {
        let info = MediaInfo {
            title: current.title.clone(),
            artist: current.artist.clone(),
            is_playing: current.is_playing,
            has_media: current.has_media,
            artwork: if artwork_unchanged { None } else { current.artwork.clone() },
            position_ms: current.position_ms,
            duration_ms: current.duration_ms,
            seek_enabled: current.seek_enabled,
            position_updated_at: current.position_updated_at,
            source_id: current.source_id.clone(),
        };
        Self { info, artwork_unchanged }
    }
}

pub(super) fn choose_media_session_index(
    entries: &[MediaSessionCandidate],
    selected_source: Option<&str>,
    prev_active_source: &str,
    prev_active_title: &str,
    current_session: Option<(&str, &str)>,
) -> Option<u32> {
    if entries.is_empty() {
        return None;
    }

    let is_current = |e: &MediaSessionCandidate| {
        current_session.is_some_and(|(cid, ctitle)| e.source_id == cid && e.title == ctitle)
    };
    let is_prev_exact = |e: &MediaSessionCandidate| {
        !prev_active_source.is_empty()
            && e.source_id == prev_active_source
            && e.title == prev_active_title
    };

    if let Some(sel) = selected_source {
        if let Some(chosen) = entries
            .iter()
            .filter(|e| e.source_id == sel)
            .max_by_key(|e| {
                (
                    e.is_playing,
                    is_current(e),
                    e.last_updated_ticks,
                    is_prev_exact(e),
                    std::cmp::Reverse(e.index),
                )
            })
        {
            return Some(chosen.index);
        }
    }

    if let Some(chosen) = entries
        .iter()
        .filter(|e| e.is_playing)
        .max_by_key(|e| {
            (
                is_current(e),
                e.last_updated_ticks,
                is_prev_exact(e),
                std::cmp::Reverse(e.index),
            )
        })
    {
        return Some(chosen.index);
    }

    entries
        .iter()
        .max_by_key(|e| {
            (
                is_prev_exact(e),
                !prev_active_source.is_empty() && e.source_id == prev_active_source,
                is_current(e),
                e.last_updated_ticks,
                std::cmp::Reverse(e.index),
            )
        })
        .map(|e| e.index)
}

fn media_app_name(source_id: &str) -> String {
    let id = source_id.rsplit('!').next().unwrap_or(source_id);
    let id = id.trim_end_matches(".exe").trim_end_matches(".EXE");
    let name = id.rsplit('.').next().unwrap_or(id);
    let mut chars = name.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

fn media_control_session(
    mgr: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager,
) -> windows::core::Result<windows::Media::Control::GlobalSystemMediaTransportControlsSession> {
    let active = ACTIVE_MEDIA_SOURCE.lock().map(|g| g.clone()).unwrap_or_default();
    let active_title = ACTIVE_MEDIA_TITLE.lock().map(|g| g.clone()).unwrap_or_default();
    if !active.is_empty() {
        if let Ok(sessions) = mgr.GetSessions() {
            let mut source_fallback = None;
            for i in 0..sessions.Size().unwrap_or(0) {
                if let Ok(session) = sessions.GetAt(i) {
                    if session.SourceAppUserModelId().map(|s| s.to_string()).unwrap_or_default() == active {
                        if !active_title.is_empty() {
                            let title = session
                                .TryGetMediaPropertiesAsync()
                                .and_then(|op| op.join())
                                .and_then(|p| p.Title())
                                .map(|t| t.to_string())
                                .unwrap_or_default();
                            if title == active_title {
                                return Ok(session);
                            }
                        }
                        if source_fallback.is_none() {
                            source_fallback = Some(session);
                        }
                    }
                }
            }
            if let Some(session) = source_fallback {
                return Ok(session);
            }
        }
    }
    mgr.GetCurrentSession()
}

pub(super) fn should_retry_artwork(attempts: u32) -> bool {
    attempts < 8 || (attempts - 8) % 15 == 0
}

pub(super) fn spawn_media_audio_worker(handle_system: AppHandle, rx: Receiver<SystemCommand>) {
    std::thread::spawn(move || {
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED, CoCreateInstance, CLSCTX_ALL};
        use windows::Win32::Media::Audio::{IMMDeviceEnumerator, eRender, eConsole};
        use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
        use windows::Media::Control::{GlobalSystemMediaTransportControlsSessionManager, GlobalSystemMediaTransportControlsSessionPlaybackStatus};
        use base64::{Engine as _, engine::general_purpose};
        use windows::Storage::Streams::DataReader;

        // SAFETY: Dedicated MTA worker thread managing CoreAudio COM endpoints and WinRT SMTC sessions.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let enumerator = CoCreateInstance::<_, IMMDeviceEnumerator>(&windows::Win32::Media::Audio::MMDeviceEnumerator, None, CLSCTX_ALL).ok();
            let mut device = enumerator.as_ref().and_then(|e| e.GetDefaultAudioEndpoint(eRender, eConsole).ok());
            let mut audio_endpoint_volume: Option<IAudioEndpointVolume> = device.as_ref().and_then(|d| d.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None).ok());
            
            let mut current_device_id = String::new();
            if let Some(ref d) = device {
                if let Ok(id) = d.GetId() {
                    // SAFETY: `IMMDevice::GetId` returns a COM-allocated NUL-terminated UTF-16 string.
                    current_device_id = crate::utils::pwstr_to_string_and_free(id);
                }
            }

            let mut manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync().and_then(|op| op.join()).ok();
            let mut last_processed_media = std::time::Instant::now();
            let mut media_burst_until: Option<std::time::Instant> = None;
            let mut media_toast_burst_until: Option<std::time::Instant> = None;
            let mut last_device_check = std::time::Instant::now();
            #[allow(clippy::type_complexity)]
            let mut last_emitted_info: Option<(String, String, bool, bool, Option<String>, i64, i64)> = None;
            let mut last_emitted_at_ms: u64 = 0;
            let mut art_attempts: (String, u32) = (String::new(), 0);
            let mut last_volume: f32 = -1.0;
            let mut last_sessions_json = String::new();
            let mut last_muted: bool = false;

            // Only hide the native flyout when our overlay replaces it.
            let hide_osd = |overlay_key: &str| {
                if !overlay_enabled(&handle_system, overlay_key) { return; }
                use windows::Win32::UI::WindowsAndMessaging::{FindWindowA, ShowWindow, SW_HIDE};
                let class1 = windows::core::PCSTR(c"NativeHWNDHost".as_ptr() as *const u8);
                if let Ok(hwnd1) = FindWindowA(class1, windows::core::PCSTR::null()) { let _ = ShowWindow(hwnd1, SW_HIDE); }
            };

            let mut pending_cmd: Option<SystemCommand> = None;

            loop {
                // Check for device change
                if last_device_check.elapsed().as_secs() >= 4 {
                    last_device_check = std::time::Instant::now();
                    if let Some(ref enum_ref) = enumerator {
                        if let Ok(new_device) = enum_ref.GetDefaultAudioEndpoint(eRender, eConsole) {
                            if let Ok(id) = new_device.GetId() {
                                // SAFETY: `IMMDevice::GetId` returns a COM-allocated NUL-terminated UTF-16 string.
                                let new_id = crate::utils::pwstr_to_string_and_free(id);
                                if new_id != current_device_id || audio_endpoint_volume.is_none() {
                                    current_device_id = new_id;
                                    device = Some(new_device);
                                    audio_endpoint_volume = device.as_ref().and_then(|d| d.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None).ok());
                                    // Reset last_volume to force an update event
                                    last_volume = -1.0;
                                }
                            }
                        }
                    }
                }

                if manager.is_none() { manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync().and_then(|op| op.join()).ok(); }
                while let Some(cmd) = pending_cmd.take().or_else(|| rx.try_recv().ok()) {
                    // Only the volume commands need the audio endpoint, the rest must work with no output device.
                    {
                        match cmd {
                            SystemCommand::VolumeMute => { if let Some(aev) = audio_endpoint_volume.as_ref() { if let Ok(muted) = aev.GetMute() { let _ = aev.SetMute(!muted.as_bool(), std::ptr::null()); hide_osd("fern-volume-overlay-enabled"); } } }
                            SystemCommand::VolumeUp => {
                                if let Some(aev) = audio_endpoint_volume.as_ref() {
                                    if let (Ok(vol), Ok(muted)) = (aev.GetMasterVolumeLevelScalar(), aev.GetMute()) {
                                        let _ = aev.SetMasterVolumeLevelScalar((vol + 0.05).min(1.0), std::ptr::null());
                                        if muted.as_bool() { let _ = aev.SetMute(false, std::ptr::null()); }
                                        hide_osd("fern-volume-overlay-enabled");
                                    }
                                }
                            }
                            SystemCommand::VolumeDown => { if let Some(aev) = audio_endpoint_volume.as_ref() { if let Ok(vol) = aev.GetMasterVolumeLevelScalar() { let _ = aev.SetMasterVolumeLevelScalar((vol - 0.05).max(0.0), std::ptr::null()); hide_osd("fern-volume-overlay-enabled"); } } }
                            SystemCommand::SetVolume(volume) => {
                                if let Some(aev) = audio_endpoint_volume.as_ref() {
                                    let _ = aev.SetMasterVolumeLevelScalar(volume.clamp(0.0, 1.0), std::ptr::null());
                                    if volume > 0.0 { let _ = aev.SetMute(false, std::ptr::null()); }
                                    hide_osd("fern-volume-overlay-enabled");
                                }
                            }
                            SystemCommand::BrightnessUp => {
                                let new_val = (CURRENT_BRIGHTNESS.load(Ordering::Relaxed) + 10).min(100);
                                CURRENT_BRIGHTNESS.store(new_val, Ordering::Relaxed);
                                LAST_BRIGHTNESS_CHANGE.store(get_now_ms(), Ordering::Relaxed);
                                let _ = handle_system.emit("brightness-change", BrightnessChangeEvent { brightness: new_val });
                                if let Some(tx) = BRIGHTNESS_SENDER.get() { let _ = tx.send(new_val); }
                                hide_osd("fern-brightness-overlay-enabled");
                            }
                            SystemCommand::BrightnessDown => {
                                let current = CURRENT_BRIGHTNESS.load(Ordering::Relaxed);
                                let new_val = current.saturating_sub(10);
                                CURRENT_BRIGHTNESS.store(new_val, Ordering::Relaxed);
                                LAST_BRIGHTNESS_CHANGE.store(get_now_ms(), Ordering::Relaxed);
                                let _ = handle_system.emit("brightness-change", BrightnessChangeEvent { brightness: new_val });
                                if let Some(tx) = BRIGHTNESS_SENDER.get() { let _ = tx.send(new_val); }
                                hide_osd("fern-brightness-overlay-enabled");
                            }
                            SystemCommand::MediaPlayPause => { if let Some(ref mgr) = manager { if let Ok(session) = media_control_session(mgr) { let _ = session.TryTogglePlayPauseAsync(); MEDIA_REFRESH.store(true, Ordering::Relaxed); media_burst_until = Some(std::time::Instant::now() + std::time::Duration::from_millis(1500)); } } }
                            SystemCommand::MediaNext => { if let Some(ref mgr) = manager { if let Ok(session) = media_control_session(mgr) { let _ = session.TrySkipNextAsync(); MEDIA_REFRESH.store(true, Ordering::Relaxed); media_burst_until = Some(std::time::Instant::now() + std::time::Duration::from_millis(1500)); } } }
                            SystemCommand::MediaPrevious => { if let Some(ref mgr) = manager { if let Ok(session) = media_control_session(mgr) { let _ = session.TrySkipPreviousAsync(); MEDIA_REFRESH.store(true, Ordering::Relaxed); media_burst_until = Some(std::time::Instant::now() + std::time::Duration::from_millis(1500)); } } }
                            SystemCommand::MediaSeek(position_ms) => {
                                if let Some(ref mgr) = manager {
                                    if let Ok(session) = media_control_session(mgr) {
                                        let ticks = position_ms * 10_000;
                                        let _ = session.TryChangePlaybackPositionAsync(ticks);
                                        MEDIA_REFRESH.store(true, Ordering::Relaxed);
                                        media_burst_until = Some(std::time::Instant::now() + std::time::Duration::from_millis(1500));
                                    }
                                }
                            }
                            SystemCommand::MediaToastSkip => {
                                if crate::media_toast::is_enabled_fast() {
                                    let baseline = crate::state::LAST_MEDIA.lock().ok().and_then(|g| g.clone());
                                    crate::media_toast::arm_skip_trigger(baseline.as_ref(), get_now_ms());
                                    MEDIA_REFRESH.store(true, Ordering::Relaxed);
                                    media_toast_burst_until = Some(std::time::Instant::now() + std::time::Duration::from_millis(2000));
                                }
                            }
                            SystemCommand::ToggleVisibility(visible) => {
                                let _ = handle_system.emit("visibility-change", visible);
                                if let Some(w) = handle_system.get_webview_window("bottom-corners") { if visible { let _ = w.show(); } else { let _ = w.hide(); } }
                            }
                            SystemCommand::SetKeepAwake(enabled) => {
                                use windows::Win32::System::Power::SetThreadExecutionState;
                                let flags = keep_awake_execution_flags(enabled);
                                // SAFETY: `SetThreadExecutionState` only mutates this worker thread's execution flags (inside worker unsafe block).
                                let prev = SetThreadExecutionState(flags);
                                if prev.0 != 0 {
                                    KEEP_AWAKE_ACTIVE.store(enabled, Ordering::SeqCst);
                                    let _ = handle_system.emit("keep-awake-changed", enabled);
                                }
                            }
                        }
                    }
                }
                if let Some(ref aev) = audio_endpoint_volume {
                    if let (Ok(vol), Ok(muted)) = (aev.GetMasterVolumeLevelScalar(), aev.GetMute()) {
                        let is_muted: bool = muted.into();
                        if (vol - last_volume).abs() > 0.001 || is_muted != last_muted {
                            last_volume = vol; last_muted = is_muted;
                            crate::state::CURRENT_VOLUME.store((vol * 100.0) as u32, Ordering::Relaxed);
                            let _ = handle_system.emit("volume-change", VolumeChangeEvent { volume: vol, is_muted });
                            hide_osd("fern-volume-overlay-enabled");
                        }
                    }
                }
                let toast_burst_active = media_toast_burst_until.is_some_and(|t| t > std::time::Instant::now());
                let media_poll_ms = if toast_burst_active {
                    80
                } else if media_burst_until.is_some_and(|t| t > std::time::Instant::now()) {
                    100
                } else if ANY_MEDIA_PLAYING.load(Ordering::Relaxed) {
                    500
                } else {
                    1500
                };
                if last_processed_media.elapsed().as_millis() >= media_poll_ms || MEDIA_REFRESH.swap(false, Ordering::Relaxed) {
                    last_processed_media = std::time::Instant::now();
                    let mut best_info: Option<MediaInfo> = None;
                    if let Some(ref mgr) = manager {
                        if let Ok(sessions) = mgr.GetSessions() {
                            let current_session = mgr.GetCurrentSession().ok().and_then(|s| {
                                let cid = s.SourceAppUserModelId().map(|v| v.to_string()).unwrap_or_default();
                                let ctitle = s
                                    .TryGetMediaPropertiesAsync()
                                    .and_then(|op| op.join())
                                    .and_then(|p| p.Title())
                                    .map(|t| t.to_string())
                                    .unwrap_or_default();
                                if cid.is_empty() || ctitle.is_empty() { None } else { Some((cid, ctitle)) }
                            });
                            let mut entries: Vec<MediaSessionCandidate> = Vec::new();
                            for i in 0..sessions.Size().unwrap_or(0) {
                                if let Ok(session) = sessions.GetAt(i) {
                                    let title = session
                                        .TryGetMediaPropertiesAsync()
                                        .and_then(|op| op.join())
                                        .and_then(|p| p.Title())
                                        .map(|t| t.to_string())
                                        .unwrap_or_default();
                                    if title.is_empty() { continue; }
                                    let id = session.SourceAppUserModelId().map(|s| s.to_string()).unwrap_or_default();
                                    let playing = session.GetPlaybackInfo().ok().and_then(|p| p.PlaybackStatus().ok()) == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing);
                                    let last_updated_ticks = session
                                        .GetTimelineProperties()
                                        .ok()
                                        .and_then(|tl| tl.LastUpdatedTime().ok())
                                        .map(|dt| dt.UniversalTime)
                                        .unwrap_or(0);
                                    entries.push(MediaSessionCandidate {
                                        index: i,
                                        source_id: id,
                                        title,
                                        is_playing: playing,
                                        last_updated_ticks,
                                    });
                                }
                            }
                            let selected = SELECTED_MEDIA_SOURCE.lock().ok().and_then(|g| g.clone());
                            let prev_active = ACTIVE_MEDIA_SOURCE.lock().ok().map(|g| g.clone()).unwrap_or_default();
                            let prev_title = ACTIVE_MEDIA_TITLE.lock().ok().map(|g| g.clone()).unwrap_or_default();
                            let chosen_i = choose_media_session_index(
                                &entries,
                                selected.as_deref(),
                                &prev_active,
                                &prev_title,
                                current_session.as_ref().map(|(id, t)| (id.as_str(), t.as_str())),
                            );
                            let chosen_entry = entries.iter().find(|e| Some(e.index) == chosen_i);
                            let active_id = chosen_entry.map(|e| e.source_id.clone()).unwrap_or_default();
                            let active_title = chosen_entry.map(|e| e.title.clone()).unwrap_or_default();
                            if let Ok(mut g) = ACTIVE_MEDIA_SOURCE.lock() { *g = active_id.clone(); }
                            if let Ok(mut g) = ACTIVE_MEDIA_TITLE.lock() { *g = active_title; }
                            let list: Vec<serde_json::Value> = entries
                                .iter()
                                .map(|e| serde_json::json!({ "id": e.source_id, "name": media_app_name(&e.source_id), "title": e.title, "is_playing": e.is_playing, "active": Some(e.index) == chosen_i }))
                                .collect();
                            let list_json = serde_json::to_string(&list).unwrap_or_default();
                            if list_json != last_sessions_json {
                                let _ = handle_system.emit("media-sessions", list);
                                last_sessions_json = list_json;
                            }
                            for i in 0..sessions.Size().unwrap_or(0) {
                                if Some(i) != chosen_i { continue; }
                                if let Ok(session) = sessions.GetAt(i) {
                                    let is_playing = session.GetPlaybackInfo().ok().and_then(|p| p.PlaybackStatus().ok()) == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing);
                                    if let Ok(props) = session.TryGetMediaPropertiesAsync().and_then(|op| op.join()) {
                                        let title = props.Title().unwrap_or_default().to_string();
                                        if !title.is_empty() {
                                            let artist = props.Artist().unwrap_or_default().to_string();
                                            let mut artwork = None;
                                            let mut got_art_from_cache = false;
                                            let track_key = format!("{}|{}", title, artist);
                                            if art_attempts.0 != track_key {
                                                art_attempts = (track_key, 0);
                                            }
                                            if let Some((ref last_title, ref last_artist, _, _, ref last_art, _, _)) = last_emitted_info {
                                                // A track whose artwork failed to load is retried every poll at first, then every 15th poll, the player may not have it ready yet
                                                let retry_due = should_retry_artwork(art_attempts.1);
                                                if last_title == &title && last_artist == &artist && (last_art.is_some() || !retry_due) {
                                                    artwork = last_art.as_ref().map(|art| vec![art.clone()]);
                                                    got_art_from_cache = true;
                                                    if last_art.is_none() {
                                                        art_attempts.1 += 1;
                                                    }
                                                }
                                            }

                                            if !got_art_from_cache {
                                                artwork = (|| -> Option<Vec<String>> {
                                                    let stream = props.Thumbnail().ok()?.OpenReadAsync().ok()?.join().ok()?;
                                                    let content_type = stream.ContentType().ok()?.to_string().split(',').next().unwrap_or("image/jpeg").trim().to_string();
                                                    let reader = DataReader::CreateDataReader(&stream).ok()?;
                                                    let mut all_bytes = Vec::new();
                                                    let chunk_size = 65536u32;
                                                    loop {
                                                        let loaded = reader.LoadAsync(chunk_size).ok()?.join().ok()?;
                                                        if loaded == 0 { break; }
                                                        let mut chunk = vec![0u8; loaded as usize];
                                                        reader.ReadBytes(&mut chunk).ok()?;
                                                        all_bytes.extend_from_slice(&chunk);
                                                    }
                                                    if all_bytes.is_empty() { return None; }
                                                    Some(vec![format!("data:{};base64,{}", content_type, general_purpose::STANDARD.encode(all_bytes))])
                                                })();
                                                if artwork.is_none() {
                                                    art_attempts.1 += 1;
                                                }
                                            }

                                            let now_ms = std::time::SystemTime::now()
                                                .duration_since(std::time::UNIX_EPOCH)
                                                .map(|d| d.as_millis() as u64)
                                                .unwrap_or(0);

                                            // Extract timeline properties for progress bar and synced lyrics
                                            let (position_ms, duration_ms, seek_enabled) = {
                                                let defaults = (0i64, 0i64, false);
                                                match session.GetTimelineProperties() {
                                                    Ok(timeline) => {
                                                        let start = timeline.StartTime().map(|t| t.Duration / 10_000).unwrap_or(0);
                                                        let end = timeline.EndTime().map(|t| t.Duration / 10_000).unwrap_or(0);
                                                        let raw_pos = timeline.Position().map(|t| t.Duration / 10_000).unwrap_or(0);
                                                        let dur = (end - start).max(0);
                                                        let effective_dur = if dur > 0 { dur } else { 0 };
                                                        let last_updated_ticks = timeline
                                                            .LastUpdatedTime()
                                                            .map(|dt| dt.UniversalTime)
                                                            .unwrap_or(0);
                                                        let playback_info = session.GetPlaybackInfo().ok();
                                                        let playback_rate = playback_info
                                                            .as_ref()
                                                            .and_then(|pi| pi.PlaybackRate().ok())
                                                            .and_then(|r| r.Value().ok())
                                                            .unwrap_or(1.0);
                                                        let pos = compensate_smtc_position(
                                                            raw_pos,
                                                            effective_dur,
                                                            is_playing,
                                                            last_updated_ticks,
                                                            now_ms,
                                                            playback_rate,
                                                        );
                                                        // Check if seeking is supported
                                                        let seek = playback_info
                                                            .and_then(|pi| pi.Controls().ok())
                                                            .map(|c| c.IsPlaybackPositionEnabled().unwrap_or(false))
                                                            .unwrap_or(false);
                                                        (pos, effective_dur, seek)
                                                    }
                                                    Err(_) => defaults,
                                                }
                                            };

                                            let info = MediaInfo { title, artist, is_playing, has_media: true, artwork, position_ms, duration_ms, seek_enabled, position_updated_at: now_ms, source_id: active_id.clone() };
                                            if is_playing { best_info = Some(info); break; } else if best_info.is_none() { best_info = Some(info); }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    let current = best_info.unwrap_or(MediaInfo { title: "".into(), artist: "".into(), is_playing: false, has_media: false, artwork: None, position_ms: 0, duration_ms: 0, seek_enabled: false, position_updated_at: 0, source_id: String::new() });
                    let art_str = current.artwork.as_ref().and_then(|a| a.first()).cloned();
                    if last_emitted_info.as_ref().is_none_or(|(t, a, p, h, art, pos, dur)| {
                        t != &current.title || a != &current.artist || p != &current.is_playing || h != &current.has_media || art != &art_str || dur != &current.duration_ms ||
                        should_emit_position_drift(
                            *pos,
                            last_emitted_at_ms,
                            current.position_ms,
                            current.position_updated_at,
                            current.is_playing,
                            current.duration_ms,
                        )
                    }) {
                        if let Ok(mut guard) = crate::state::LAST_MEDIA.lock() {
                            *guard = Some(current.clone());
                        }
                        let artwork_unchanged = art_str.is_some()
                            && last_emitted_info.as_ref().is_some_and(|(_, _, _, _, art, _, _)| art == &art_str);
                        let _ = handle_system.emit("media-update", MediaUpdateEvent::new(&current, artwork_unchanged));
                        ANY_MEDIA_PLAYING.store(current.is_playing, Ordering::Relaxed);
                        last_emitted_at_ms = current.position_updated_at;
                        last_emitted_info = Some((current.title.clone(), current.artist.clone(), current.is_playing, current.has_media, art_str, current.position_ms, current.duration_ms));
                    }
                    crate::media_toast::on_media_polled(&handle_system, &current);
                }
                let wait_dur = if media_toast_burst_until.is_some_and(|t| t > std::time::Instant::now()) {
                    std::time::Duration::from_millis(64)
                } else {
                    let base_wait_ms = if media_burst_until.is_some_and(|t| t > std::time::Instant::now()) { 64 } else { 250 };
                    crate::memory_saver::poll_interval(std::time::Duration::from_millis(base_wait_ms))
                };
                match rx.recv_timeout(wait_dur) {
                    Ok(cmd) => pending_cmd = Some(cmd),
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                    Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
        }
    });
}
