use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, WebviewWindow};
use windows::Win32::Foundation::{HWND, POINT, RECT};

use crate::types::{MediaInfo, MonitorMode};

pub const LABEL_PRIMARY: &str = "media-toast";
const LABEL_PREFIX: &str = "media-toast--";

const LOGICAL_WIDTH: f64 = 380.0;
const LOGICAL_HEIGHT: f64 = 104.0;
const LOGICAL_MARGIN: f64 = 20.0;

const TRIGGER_FALLBACK_MS: i64 = 450;
const TRIGGER_EXPIRE_MS: i64 = 1500;
const ARTWORK_PATCH_WINDOW_MS: i64 = 2500;
const RESTART_DROP_THRESHOLD_MS: i64 = 2000;

static MEDIA_TOAST_ENABLED: AtomicBool = AtomicBool::new(false);
static MEDIA_TOAST_SHOW_GEN: AtomicU64 = AtomicU64::new(0);
static MEDIA_TOAST_WIN_LOCK: OnceLock<Mutex<HashMap<String, WindowShowState>>> = OnceLock::new();
static READY_WINDOWS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
static PENDING_PAYLOADS: OnceLock<Mutex<HashMap<String, PendingReveal>>> = OnceLock::new();
static CREATING_WINDOWS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
static TRIGGER_TRACKER: OnceLock<Mutex<TriggerTracker>> = OnceLock::new();
static FULLSCREEN_SNAPSHOT: OnceLock<Mutex<FullscreenSnapshot>> = OnceLock::new();

#[derive(Clone, Copy, Debug, Default)]
struct WindowShowState {
    generation: u64,
    want_visible: bool,
    cloaked: bool,
}

#[derive(Clone, Debug, Default)]
struct FullscreenSnapshot {
    is_exclusive_d3d_fs: bool,
    fullscreen_origins: Vec<(i32, i32)>,
}

#[derive(Clone, Debug)]
struct PendingReveal {
    payload: MediaToastPayload,
    position: MediaToastPosition,
    monitor_is_fs: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct MediaToastPayload {
    pub generation: u64,
    pub seq: u64,
    pub title: String,
    pub artist: String,
    pub source_name: String,
    pub artwork: Option<String>,
    pub position: String,
    pub duration_ms: u64,
    pub scale: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct MediaToastArtworkPatch {
    pub seq: u64,
    pub artwork: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MediaToastPosition {
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
}

impl MediaToastPosition {
    pub fn from_setting(raw: Option<&str>) -> Self {
        match raw.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
            Some("top-right") => Self::TopRight,
            Some("bottom-left") => Self::BottomLeft,
            Some("bottom-right") => Self::BottomRight,
            _ => Self::TopLeft,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::TopLeft => "top-left",
            Self::TopRight => "top-right",
            Self::BottomLeft => "bottom-left",
            Self::BottomRight => "bottom-right",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum ToastPollAction {
    None,
    Show { seq: u64 },
    PatchArtwork { seq: u64, artwork: String },
}

#[derive(Clone, Debug)]
struct PendingTrigger {
    seq: u64,
    armed_at_ms: i64,
    baseline_title: String,
    baseline_artist: String,
    baseline_pos_ms: i64,
}

#[derive(Clone, Debug)]
struct VisibleToastState {
    seq: u64,
    shown_at_ms: i64,
    title: String,
    artist: String,
    had_artwork: bool,
}

#[derive(Default)]
pub(crate) struct TriggerTracker {
    next_seq: u64,
    pending: Option<PendingTrigger>,
    visible: Option<VisibleToastState>,
}

impl TriggerTracker {
    pub(crate) fn arm(
        &mut self,
        baseline_title: String,
        baseline_artist: String,
        baseline_pos_ms: i64,
        now_ms: i64,
    ) -> u64 {
        self.next_seq = self.next_seq.wrapping_add(1).max(1);
        let seq = self.next_seq;
        self.pending = Some(PendingTrigger {
            seq,
            armed_at_ms: now_ms,
            baseline_title,
            baseline_artist,
            baseline_pos_ms,
        });
        seq
    }

    pub(crate) fn next_preview_seq(&mut self) -> u64 {
        self.next_seq = self.next_seq.wrapping_add(1).max(1);
        self.next_seq
    }

    pub(crate) fn reset(&mut self) {
        self.pending = None;
        self.visible = None;
    }

    pub(crate) fn evaluate_poll(&mut self, now_ms: i64, media: &MediaInfo) -> ToastPollAction {
        let first_artwork = media.artwork.as_ref().and_then(|a| a.first());

        if let Some(p) = self.pending.clone() {
            let elapsed = now_ms.saturating_sub(p.armed_at_ms);
            if elapsed > TRIGGER_EXPIRE_MS {
                self.pending = None;
            } else if media.has_media && !media.title.is_empty() {
                let track_changed =
                    media.title != p.baseline_title || media.artist != p.baseline_artist;
                let restarted =
                    p.baseline_pos_ms.saturating_sub(media.position_ms) > RESTART_DROP_THRESHOLD_MS;
                let fallback_due = elapsed >= TRIGGER_FALLBACK_MS;

                if track_changed || restarted || fallback_due {
                    self.pending = None;
                    self.visible = Some(VisibleToastState {
                        seq: p.seq,
                        shown_at_ms: now_ms,
                        title: media.title.clone(),
                        artist: media.artist.clone(),
                        had_artwork: first_artwork.is_some(),
                    });
                    return ToastPollAction::Show { seq: p.seq };
                }
                return ToastPollAction::None;
            } else if elapsed >= TRIGGER_FALLBACK_MS {
                self.pending = None;
                return ToastPollAction::None;
            } else {
                return ToastPollAction::None;
            }
        }

        if let Some(v) = self.visible.as_mut() {
            let since_show = now_ms.saturating_sub(v.shown_at_ms);
            if since_show > ARTWORK_PATCH_WINDOW_MS {
                self.visible = None;
            } else if !v.had_artwork
                && media.has_media
                && v.title == media.title
                && v.artist == media.artist
            {
                if let Some(art) = first_artwork.cloned() {
                    v.had_artwork = true;
                    return ToastPollAction::PatchArtwork {
                        seq: v.seq,
                        artwork: art,
                    };
                }
            }
        }

        ToastPollAction::None
    }
}

fn win_lock() -> &'static Mutex<HashMap<String, WindowShowState>> {
    MEDIA_TOAST_WIN_LOCK.get_or_init(|| Mutex::new(HashMap::new()))
}

fn ready_windows() -> &'static Mutex<HashSet<String>> {
    READY_WINDOWS.get_or_init(|| Mutex::new(HashSet::new()))
}

fn pending_payloads() -> &'static Mutex<HashMap<String, PendingReveal>> {
    PENDING_PAYLOADS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn creating_windows() -> &'static Mutex<HashSet<String>> {
    CREATING_WINDOWS.get_or_init(|| Mutex::new(HashSet::new()))
}

fn trigger_tracker() -> &'static Mutex<TriggerTracker> {
    TRIGGER_TRACKER.get_or_init(|| Mutex::new(TriggerTracker::default()))
}

fn fullscreen_snapshot() -> &'static Mutex<FullscreenSnapshot> {
    FULLSCREEN_SNAPSHOT.get_or_init(|| Mutex::new(FullscreenSnapshot::default()))
}

pub fn is_enabled_fast() -> bool {
    MEDIA_TOAST_ENABLED.load(Ordering::Relaxed)
}

pub fn is_media_toast_label(label: &str) -> bool {
    label == LABEL_PRIMARY || label.starts_with(LABEL_PREFIX)
}

pub fn media_toast_monitor_suffix(label: &str) -> Option<&str> {
    label.strip_prefix(LABEL_PREFIX)
}

fn sanitize_for_label(raw: &str) -> String {
    raw.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect()
}

fn toast_label_for_monitor(sanitized_id: &str) -> String {
    format!("{LABEL_PREFIX}{sanitized_id}")
}

pub(crate) fn compute_toast_origin(
    monitor_rect: (i32, i32, i32, i32),
    work_bottom: i32,
    monitor_is_fullscreen: bool,
    toast_size: (i32, i32),
    margin: i32,
    position: MediaToastPosition,
) -> (i32, i32) {
    let (ml, mt, mw, mh) = monitor_rect;
    let (tw, th) = toast_size;
    let bottom_ref = if monitor_is_fullscreen {
        mt + mh
    } else {
        work_bottom.min(mt + mh)
    };
    let x = match position {
        MediaToastPosition::TopLeft | MediaToastPosition::BottomLeft => ml + margin,
        MediaToastPosition::TopRight | MediaToastPosition::BottomRight => {
            (ml + mw - tw - margin).max(ml)
        }
    };
    let y = match position {
        MediaToastPosition::TopLeft | MediaToastPosition::TopRight => mt + margin,
        MediaToastPosition::BottomLeft | MediaToastPosition::BottomRight => {
            (bottom_ref - th - margin).max(mt)
        }
    };
    (x, y)
}

pub(crate) fn should_show_on_monitor(
    feature_enabled: bool,
    is_exclusive_d3d_fs: bool,
    monitor_is_fullscreen: bool,
    direct_flip_enabled: bool,
    allow_over_fullscreen: bool,
) -> bool {
    if !feature_enabled || is_exclusive_d3d_fs {
        return false;
    }
    if monitor_is_fullscreen && direct_flip_enabled && !allow_over_fullscreen {
        return false;
    }
    true
}

pub(crate) fn source_app_display_name(source_id: &str) -> String {
    let trimmed = source_id.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.contains("spotify") {
        return "Spotify".to_string();
    }
    if lower.contains("applemusic") || lower.contains("apple.music") {
        return "Apple Music".to_string();
    }
    if lower.contains("helium") {
        return "Helium".to_string();
    }
    if lower.contains("msedge") || lower.contains("microsoftedge") {
        return "Edge".to_string();
    }
    if lower.contains("chrome") {
        return "Chrome".to_string();
    }
    if lower.contains("chromium") {
        return "Chromium".to_string();
    }
    if lower.contains("firefox") {
        return "Firefox".to_string();
    }
    if lower.contains("brave") {
        return "Brave".to_string();
    }
    if lower.contains("opera") {
        return "Opera".to_string();
    }
    if lower.contains("vivaldi") {
        return "Vivaldi".to_string();
    }
    if lower.contains("zen") && (lower.contains("browser") || lower.contains("mozilla") || trimmed.contains('.')) {
        return "Zen".to_string();
    }
    if lower.contains("floorp") {
        return "Floorp".to_string();
    }
    if lower.contains("waterfox") {
        return "Waterfox".to_string();
    }
    if lower.contains("librewolf") {
        return "LibreWolf".to_string();
    }
    if lower.contains("thorium") {
        return "Thorium".to_string();
    }
    if lower.contains("yandex") {
        return "Yandex".to_string();
    }
    if lower.contains("vlc") {
        return "VLC".to_string();
    }
    if lower.contains("foobar2000") {
        return "foobar2000".to_string();
    }
    if lower.contains("musicbee") {
        return "MusicBee".to_string();
    }
    if lower.contains("tidal") {
        return "TIDAL".to_string();
    }
    if lower.contains("deezer") {
        return "Deezer".to_string();
    }
    if lower.contains("youtube") {
        return "YouTube".to_string();
    }
    if lower.contains("soundcloud") {
        return "SoundCloud".to_string();
    }
    if lower.contains("zunemusic") || lower.contains("mediaplayer") {
        return "Media Player".to_string();
    }
    if lower.contains("potplayer") {
        return "PotPlayer".to_string();
    }
    if lower.contains("mpv") {
        return "mpv".to_string();
    }
    if lower.contains("discord") {
        return "Discord".to_string();
    }

    let candidate = match trimmed.rsplit_once('!') {
        Some((before, after)) => {
            let after_lower = after.trim().to_ascii_lowercase();
            if after_lower.is_empty()
                || matches!(after_lower.as_str(), "app" | "application" | "main")
                || is_opaque_id_segment(after.trim())
            {
                before.split('_').next().unwrap_or(before)
            } else {
                after
            }
        }
        None => trimmed,
    };
    let file_part = candidate.rsplit(['\\', '/']).next().unwrap_or(candidate);
    let no_exe = file_part
        .strip_suffix(".exe")
        .or_else(|| file_part.strip_suffix(".EXE"))
        .unwrap_or(file_part);
    let stem = no_exe
        .rsplit('.')
        .find(|part| !part.is_empty() && !is_opaque_id_segment(part))
        .unwrap_or("");
    let mut chars = stem.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

fn is_opaque_id_segment(seg: &str) -> bool {
    let s = seg.trim_matches(|c| c == '{' || c == '}');
    if s.len() < 8 {
        return false;
    }
    let without_dashes: String = s.chars().filter(|&c| c != '-').collect();
    if without_dashes.len() >= 16 && without_dashes.chars().all(|c| c.is_ascii_hexdigit()) {
        return true;
    }
    if s.len() >= 10
        && s.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        && s.chars().any(|c| c.is_ascii_digit())
    {
        return true;
    }
    if s.len() >= 12
        && s.chars().all(|c| c.is_ascii_hexdigit())
        && s.chars().any(|c| c.is_ascii_digit())
        && s.chars().any(|c| c.is_ascii_alphabetic())
    {
        return true;
    }
    false
}

fn read_enabled(app: &AppHandle) -> bool {
    crate::utils::get_setting_str(app, "fern-media-toast-enabled").as_deref() == Some("true")
}

fn read_position(app: &AppHandle) -> MediaToastPosition {
    MediaToastPosition::from_setting(
        crate::utils::get_setting_str(app, "fern-media-toast-position").as_deref(),
    )
}

fn read_duration_ms(app: &AppHandle) -> u64 {
    let raw = crate::utils::get_setting_str(app, "fern-media-toast-duration");
    let canonical =
        crate::settings_schema::normalize_media_toast_duration(raw.as_deref().unwrap_or("3000"));
    canonical.parse::<u64>().unwrap_or(3000)
}

fn read_over_fullscreen(app: &AppHandle) -> bool {
    crate::utils::get_setting_str(app, "fern-media-toast-over-fullscreen").as_deref()
        == Some("true")
}

fn same_monitor(a: &Monitor, b: &Monitor) -> bool {
    *a.position() == *b.position() && *a.size() == *b.size()
}

fn find_primary_index(app: &AppHandle, monitors: &[Monitor]) -> usize {
    if let Ok(Some(primary)) = app.primary_monitor() {
        if let Some(i) = monitors.iter().position(|m| same_monitor(m, &primary)) {
            return i;
        }
    }
    0
}

fn resolve_target_windows(app: &AppHandle) -> Vec<(String, Monitor)> {
    let monitors = app.available_monitors().unwrap_or_default();
    if monitors.is_empty() {
        return Vec::new();
    }
    let mode = MonitorMode::from_setting(
        crate::utils::get_setting_str(app, "fern-media-toast-monitor-mode").as_deref(),
    );
    let primary_index = find_primary_index(app, &monitors);

    match mode {
        MonitorMode::Primary => vec![(LABEL_PRIMARY.to_string(), monitors[primary_index].clone())],
        MonitorMode::Specific => {
            let chosen_id =
                crate::utils::get_setting_str(app, "fern-media-toast-monitor-id").unwrap_or_default();
            let chosen = monitors
                .iter()
                .enumerate()
                .find(|(i, m)| crate::monitors::monitor_stable_id(m, *i) == chosen_id)
                .map(|(_, m)| m.clone())
                .unwrap_or_else(|| monitors[primary_index].clone());
            vec![(LABEL_PRIMARY.to_string(), chosen)]
        }
        MonitorMode::All => monitors
            .iter()
            .enumerate()
            .map(|(i, m)| {
                let label = if i == primary_index {
                    LABEL_PRIMARY.to_string()
                } else {
                    let sanitized = sanitize_for_label(&crate::monitors::monitor_stable_id(m, i));
                    toast_label_for_monitor(&sanitized)
                };
                (label, m.clone())
            })
            .collect(),
    }
}

fn monitor_for_toast_label(app: &AppHandle, label: &str) -> Option<Monitor> {
    let monitors = app.available_monitors().unwrap_or_default();
    if monitors.is_empty() {
        return None;
    }
    if let Some(suffix) = media_toast_monitor_suffix(label) {
        return monitors
            .iter()
            .enumerate()
            .find(|(i, m)| sanitize_for_label(&crate::monitors::monitor_stable_id(m, *i)) == suffix)
            .map(|(_, m)| m.clone());
    }
    resolve_target_windows(app)
        .into_iter()
        .find(|(l, _)| l == label)
        .map(|(_, m)| m)
        .or_else(|| app.primary_monitor().ok().flatten())
}

fn monitor_work_bottom(ml: i32, mt: i32, mw: i32, mh: i32) -> i32 {
    unsafe {
        use windows::Win32::Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        };
        let pt = POINT {
            x: ml + mw / 2,
            y: mt + mh / 2,
        };
        let hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
        if !hmon.is_invalid() {
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if GetMonitorInfoW(hmon, &mut info).as_bool() {
                return info.rcWork.bottom;
            }
        }
    }
    mt + mh
}

fn apply_toast_window_styles(hwnd: HWND) {
    crate::utils::re_assert_topmost(hwnd);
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

fn clear_label_tracking(label: &str) {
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
            let _ = win_for_close.hide();
        }
        tauri::WindowEvent::Destroyed => {
            clear_label_tracking(&label_for_events);
        }
        _ => {}
    });

    crate::services::watch_webview_process(app, &window);
    Ok(window)
}

fn ensure_window_created(app: &AppHandle, label: &str) {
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

fn reveal_ready_window(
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
    let _ = tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::Win32::Graphics::Dwm::{DwmFlush, DwmSetWindowAttribute, DWMWA_CLOAK};
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE, SW_SHOWNA};

        let h = HWND(raw_hwnd as *mut _);
        let should_flush = {
            let mut map = win_lock().lock().unwrap_or_else(|e| e.into_inner());
            match map.get_mut(&label_owned) {
                Some(state) if state.want_visible => {
                    let cloak_on: u32 = 1;
                    let _ = DwmSetWindowAttribute(
                        h,
                        DWMWA_CLOAK,
                        &cloak_on as *const u32 as *const _,
                        std::mem::size_of::<u32>() as u32,
                    );
                    let _ = ShowWindow(h, SW_SHOWNA);
                    true
                }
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

        let _ = DwmFlush();
        let _ = DwmFlush();

        let mut map = win_lock().lock().unwrap_or_else(|e| e.into_inner());
        let still_want_visible = map
            .get_mut(&label_owned)
            .map(|state| {
                state.cloaked = false;
                state.want_visible
            })
            .unwrap_or(false);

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

fn show_toast_on_targets(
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
    let mut map = win_lock().lock().unwrap_or_else(|e| e.into_inner());
    let Some(state) = map.get_mut(&label) else {
        return;
    };
    if state.generation != generation {
        return;
    }
    state.want_visible = false;
    state.cloaked = false;

    if let Some(win) = app.get_webview_window(&label) {
        if let Ok(hwnd) = win.hwnd() {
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

#[cfg(test)]
mod tests {
    use super::*;

    fn make_media(
        title: &str,
        artist: &str,
        position_ms: i64,
        has_media: bool,
        artwork: Option<&str>,
    ) -> MediaInfo {
        MediaInfo {
            title: title.to_string(),
            artist: artist.to_string(),
            is_playing: has_media,
            has_media,
            artwork: artwork.map(|a| vec![a.to_string()]),
            position_ms,
            duration_ms: 210_000,
            seek_enabled: true,
            position_updated_at: 0,
            source_id: "Spotify.exe".to_string(),
        }
    }

    #[test]
    fn should_show_matrix_blocks_exclusive_d3d_everywhere() {
        // System-wide exclusive D3D fullscreen blocks on every monitor, even desktop secondary monitors
        // and even when over_fullscreen is enabled or Direct-Flip is off.
        for monitor_fs in [false, true] {
            for df in [false, true] {
                for over_fs in [false, true] {
                    assert!(
                        !should_show_on_monitor(true, true, monitor_fs, df, over_fs),
                        "exclusive D3D must block (monitor_fs={monitor_fs}, df={df}, over_fs={over_fs})"
                    );
                }
            }
        }
        // Disabled feature never shows.
        assert!(!should_show_on_monitor(false, false, false, false, true));
    }

    #[test]
    fn should_show_matrix_respects_borderless_and_direct_flip() {
        // Desktop (not fullscreen): always allowed when enabled and not exclusive D3D.
        assert!(should_show_on_monitor(true, false, false, true, false));
        assert!(should_show_on_monitor(true, false, false, false, false));

        // Borderless fullscreen + Direct-Flip ON + over_fullscreen OFF => blocked.
        assert!(!should_show_on_monitor(true, false, true, true, false));

        // Borderless fullscreen + Direct-Flip ON + over_fullscreen ON => allowed.
        assert!(should_show_on_monitor(true, false, true, true, true));

        // Borderless fullscreen + Direct-Flip OFF => allowed regardless of over_fullscreen.
        assert!(should_show_on_monitor(true, false, true, false, false));
        assert!(should_show_on_monitor(true, false, true, false, true));
    }

    #[test]
    fn trigger_tracker_shows_immediately_on_track_change() {
        let mut tracker = TriggerTracker::default();
        let seq = tracker.arm("Song A".into(), "Artist A".into(), 30_000, 1000);
        assert_eq!(seq, 1);

        let next = make_media("Song B", "Artist B", 500, true, Some("data:image/png;base64,A"));
        assert_eq!(
            tracker.evaluate_poll(1080, &next),
            ToastPollAction::Show { seq: 1 }
        );
        // Subsequent polls for the same track do not re-trigger.
        assert_eq!(tracker.evaluate_poll(1200, &next), ToastPollAction::None);
    }

    #[test]
    fn trigger_tracker_ignores_auto_advance_without_trigger() {
        let mut tracker = TriggerTracker::default();
        let auto_next = make_media("Auto Next", "Band", 0, true, None);
        assert_eq!(tracker.evaluate_poll(1000, &auto_next), ToastPollAction::None);

        // Even after a trigger, once TRIGGER_EXPIRE_MS elapses, auto-advance is ignored.
        tracker.arm("Song A".into(), "Artist A".into(), 10_000, 2000);
        assert_eq!(
            tracker.evaluate_poll(2000 + TRIGGER_EXPIRE_MS + 1, &auto_next),
            ToastPollAction::None
        );
    }

    #[test]
    fn trigger_tracker_shows_on_same_track_restart_and_fallback() {
        let mut tracker = TriggerTracker::default();

        // Same track restarted (position dropped by > 2000 ms) shows immediately.
        tracker.arm("Song A".into(), "Artist A".into(), 45_000, 1000);
        let restarted = make_media("Song A", "Artist A", 500, true, None);
        assert_eq!(
            tracker.evaluate_poll(1090, &restarted),
            ToastPollAction::Show { seq: 1 }
        );

        // Same track with no position drop waits until TRIGGER_FALLBACK_MS, then shows.
        tracker.arm("Song A".into(), "Artist A".into(), 500, 3000);
        let unchanged = make_media("Song A", "Artist A", 700, true, None);
        assert_eq!(tracker.evaluate_poll(3200, &unchanged), ToastPollAction::None);
        assert_eq!(
            tracker.evaluate_poll(3000 + TRIGGER_FALLBACK_MS, &unchanged),
            ToastPollAction::Show { seq: 2 }
        );
    }

    #[test]
    fn trigger_tracker_cancels_when_no_media_after_fallback() {
        let mut tracker = TriggerTracker::default();
        tracker.arm(String::new(), String::new(), 0, 1000);

        let empty = make_media("", "", 0, false, None);
        assert_eq!(tracker.evaluate_poll(1200, &empty), ToastPollAction::None);
        assert_eq!(
            tracker.evaluate_poll(1000 + TRIGGER_FALLBACK_MS, &empty),
            ToastPollAction::None
        );

        // Pending trigger was dropped, so later media starting does not open the toast.
        let later = make_media("Later Track", "Artist", 0, true, None);
        assert_eq!(tracker.evaluate_poll(1600, &later), ToastPollAction::None);
    }

    #[test]
    fn trigger_tracker_patches_late_artwork_without_reshowing() {
        let mut tracker = TriggerTracker::default();
        tracker.arm("Song A".into(), "Artist A".into(), 10_000, 1000);

        let without_art = make_media("Song B", "Artist B", 0, true, None);
        assert_eq!(
            tracker.evaluate_poll(1100, &without_art),
            ToastPollAction::Show { seq: 1 }
        );

        let with_art = make_media("Song B", "Artist B", 500, true, Some("data:image/jpeg;base64,XYZ"));
        assert_eq!(
            tracker.evaluate_poll(1600, &with_art),
            ToastPollAction::PatchArtwork {
                seq: 1,
                artwork: "data:image/jpeg;base64,XYZ".to_string(),
            }
        );

        // Already patched once — subsequent polls return None.
        assert_eq!(tracker.evaluate_poll(1800, &with_art), ToastPollAction::None);
    }

    #[test]
    fn trigger_tracker_rapid_skips_advance_seq() {
        let mut tracker = TriggerTracker::default();

        let s1 = tracker.arm("Song A".into(), "Artist".into(), 10_000, 1000);
        let s2 = tracker.arm("Song A".into(), "Artist".into(), 10_000, 1120);
        assert_eq!(s1, 1);
        assert_eq!(s2, 2);

        let track_c = make_media("Song C", "Artist", 0, true, None);
        assert_eq!(
            tracker.evaluate_poll(1180, &track_c),
            ToastPollAction::Show { seq: 2 }
        );

        let s3 = tracker.arm("Song C".into(), "Artist".into(), 0, 1250);
        assert_eq!(s3, 3);
        let track_d = make_media("Song D", "Artist", 0, true, None);
        assert_eq!(
            tracker.evaluate_poll(1310, &track_d),
            ToastPollAction::Show { seq: 3 }
        );
    }

    #[test]
    fn compute_toast_origin_handles_all_four_corners_and_work_area() {
        let monitor = (0, 0, 1920, 1080);
        let work_bottom = 1032; // e.g. 48px reserved taskbar/fixed dock
        let size = (380, 104);
        let margin = 20;

        assert_eq!(
            compute_toast_origin(monitor, work_bottom, false, size, margin, MediaToastPosition::TopLeft),
            (20, 20)
        );
        assert_eq!(
            compute_toast_origin(monitor, work_bottom, false, size, margin, MediaToastPosition::TopRight),
            (1920 - 380 - 20, 20)
        );
        assert_eq!(
            compute_toast_origin(monitor, work_bottom, false, size, margin, MediaToastPosition::BottomLeft),
            (20, 1032 - 104 - 20)
        );
        assert_eq!(
            compute_toast_origin(monitor, work_bottom, false, size, margin, MediaToastPosition::BottomRight),
            (1920 - 380 - 20, 1032 - 104 - 20)
        );

        // Fullscreen ignores work_bottom and anchors to monitor bottom.
        assert_eq!(
            compute_toast_origin(monitor, work_bottom, true, size, margin, MediaToastPosition::BottomRight),
            (1920 - 380 - 20, 1080 - 104 - 20)
        );

        // Secondary monitor with negative x origin and 150% DPI scaled size/margin.
        let secondary = (-2560, 0, 2560, 1440);
        assert_eq!(
            compute_toast_origin(secondary, 1400, false, (570, 156), 30, MediaToastPosition::TopLeft),
            (-2530, 30)
        );
        assert_eq!(
            compute_toast_origin(secondary, 1400, false, (570, 156), 30, MediaToastPosition::BottomRight),
            (-2560 + 2560 - 570 - 30, 1400 - 156 - 30)
        );
    }

    #[test]
    fn label_helpers_never_match_dock_or_notch() {
        assert!(is_media_toast_label("media-toast"));
        assert!(is_media_toast_label("media-toast--____DISPLAY2"));
        assert_eq!(media_toast_monitor_suffix("media-toast"), None);
        assert_eq!(
            media_toast_monitor_suffix("media-toast--____DISPLAY2"),
            Some("____DISPLAY2")
        );

        for other in ["main", "main-DISPLAY2", "dock", "dock-DISPLAY2", "overlay", "launcher", "media-toast-invalid"] {
            assert!(!is_media_toast_label(other), "unexpected match for {other}");
            assert_eq!(media_toast_monitor_suffix(other), None);
        }

        assert!(!crate::state::is_dock_label(LABEL_PRIMARY));
        assert!(!crate::state::is_notch_label(LABEL_PRIMARY));
        assert!(!crate::state::is_dock_label("media-toast--DISPLAY2"));
        assert!(!crate::state::is_notch_label("media-toast--DISPLAY2"));
    }

    #[test]
    fn source_app_display_name_formats_common_sources() {
        assert_eq!(source_app_display_name("Spotify.exe"), "Spotify");
        assert_eq!(
            source_app_display_name("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"),
            "Spotify"
        );
        assert_eq!(source_app_display_name("MSEdge"), "Edge");
        assert_eq!(source_app_display_name("AppleInc.AppleMusicWin_nzyj5cx40ttqa!App"), "Apple Music");
        assert_eq!(source_app_display_name("vlc.exe"), "VLC");
        assert_eq!(source_app_display_name("Helium.FXY5Y2A6473WAQIG6DR72LISH4"), "Helium");
        assert_eq!(source_app_display_name("Chromium.FXY5Y2A6473WAQIG6DR72LISH4"), "Chromium");
        assert_eq!(source_app_display_name("CustomBrowser.FXY5Y2A6473WAQIG6DR72LISH4"), "CustomBrowser");
        assert_eq!(source_app_display_name("FXY5Y2A6473WAQIG6DR72LISH4"), "");
        assert_eq!(source_app_display_name("308046B0AF4A39CB"), "");
        assert_eq!(source_app_display_name(""), "");
    }
}
