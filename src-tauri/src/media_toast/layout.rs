use tauri::{AppHandle, Monitor};
use windows::Win32::Foundation::POINT;

use crate::types::MonitorMode;

use super::state::{media_toast_monitor_suffix, MediaToastPosition, LABEL_PREFIX, LABEL_PRIMARY};

pub(super) fn sanitize_for_label(raw: &str) -> String {
    raw.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect()
}

pub(super) fn toast_label_for_monitor(sanitized_id: &str) -> String {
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

pub(super) fn read_enabled(app: &AppHandle) -> bool {
    crate::utils::get_setting_str(app, "fern-media-toast-enabled").as_deref() == Some("true")
}

pub(super) fn read_position(app: &AppHandle) -> MediaToastPosition {
    MediaToastPosition::from_setting(
        crate::utils::get_setting_str(app, "fern-media-toast-position").as_deref(),
    )
}

pub(super) fn read_duration_ms(app: &AppHandle) -> u64 {
    let raw = crate::utils::get_setting_str(app, "fern-media-toast-duration");
    let canonical =
        crate::settings_schema::normalize_media_toast_duration(raw.as_deref().unwrap_or("3000"));
    canonical.parse::<u64>().unwrap_or(3000)
}

pub(super) fn read_over_fullscreen(app: &AppHandle) -> bool {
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

pub(super) fn resolve_target_windows(app: &AppHandle) -> Vec<(String, Monitor)> {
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

pub(super) fn monitor_for_toast_label(app: &AppHandle, label: &str) -> Option<Monitor> {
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

pub(super) fn monitor_work_bottom(ml: i32, mt: i32, mw: i32, mh: i32) -> i32 {
    // SAFETY: `hmon` is checked via `!is_invalid()` before calling `GetMonitorInfoW` with a stack-owned `MONITORINFO` whose `cbSize` is set.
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
