use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use serde::Serialize;

use crate::types::MediaInfo;

pub const LABEL_PRIMARY: &str = "media-toast";
pub(super) const LABEL_PREFIX: &str = "media-toast--";

pub(super) const LOGICAL_WIDTH: f64 = 380.0;
pub(super) const LOGICAL_HEIGHT: f64 = 104.0;
pub(super) const LOGICAL_MARGIN: f64 = 20.0;

pub(super) const TRIGGER_FALLBACK_MS: i64 = 450;
pub(super) const TRIGGER_EXPIRE_MS: i64 = 1500;
pub(super) const ARTWORK_PATCH_WINDOW_MS: i64 = 2500;
pub(super) const RESTART_DROP_THRESHOLD_MS: i64 = 2000;
pub(super) const IDLE_DESTROY_SECS: u64 = 300; // 5 minutes hidden before freeing WebView2 memory

pub(super) static MEDIA_TOAST_ENABLED: AtomicBool = AtomicBool::new(false);
pub(super) static IDLE_TRIM_LOOP_STARTED: AtomicBool = AtomicBool::new(false);
pub(super) static MEDIA_TOAST_SHOW_GEN: AtomicU64 = AtomicU64::new(0);
pub(super) static MEDIA_TOAST_WIN_LOCK: OnceLock<Mutex<HashMap<String, WindowShowState>>> = OnceLock::new();
pub(super) static READY_WINDOWS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
pub(super) static PENDING_PAYLOADS: OnceLock<Mutex<HashMap<String, PendingReveal>>> = OnceLock::new();
pub(super) static CREATING_WINDOWS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
pub(super) static TRIGGER_TRACKER: OnceLock<Mutex<TriggerTracker>> = OnceLock::new();
pub(super) static FULLSCREEN_SNAPSHOT: OnceLock<Mutex<FullscreenSnapshot>> = OnceLock::new();

#[derive(Clone, Copy, Debug, Default)]
pub(super) struct WindowShowState {
    pub(super) generation: u64,
    pub(super) want_visible: bool,
    pub(super) cloaked: bool,
    pub(super) last_hidden_at: Option<Instant>,
}

#[derive(Clone, Debug, Default)]
pub(super) struct FullscreenSnapshot {
    pub(super) is_exclusive_d3d_fs: bool,
    pub(super) fullscreen_origins: Vec<(i32, i32)>,
}

#[derive(Clone, Debug)]
pub(super) struct PendingReveal {
    pub(super) payload: MediaToastPayload,
    pub(super) position: MediaToastPosition,
    pub(super) monitor_is_fs: bool,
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
    pub fullscreen: bool,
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
pub(super) struct PendingTrigger {
    seq: u64,
    armed_at_ms: i64,
    baseline_title: String,
    baseline_artist: String,
    baseline_pos_ms: i64,
}

#[derive(Clone, Debug)]
pub(super) struct VisibleToastState {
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

pub(super) fn win_lock() -> &'static Mutex<HashMap<String, WindowShowState>> {
    MEDIA_TOAST_WIN_LOCK.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(super) fn ready_windows() -> &'static Mutex<HashSet<String>> {
    READY_WINDOWS.get_or_init(|| Mutex::new(HashSet::new()))
}

pub(super) fn pending_payloads() -> &'static Mutex<HashMap<String, PendingReveal>> {
    PENDING_PAYLOADS.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(super) fn creating_windows() -> &'static Mutex<HashSet<String>> {
    CREATING_WINDOWS.get_or_init(|| Mutex::new(HashSet::new()))
}

pub(super) fn trigger_tracker() -> &'static Mutex<TriggerTracker> {
    TRIGGER_TRACKER.get_or_init(|| Mutex::new(TriggerTracker::default()))
}

pub(super) fn fullscreen_snapshot() -> &'static Mutex<FullscreenSnapshot> {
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
