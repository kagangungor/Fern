use crate::types::MediaInfo;

use super::layout::{
    compute_toast_origin, should_show_on_monitor, source_app_display_name,
};
use super::state::{
    is_media_toast_label, media_toast_monitor_suffix, MediaToastPosition, ToastPollAction,
    TriggerTracker, LABEL_PRIMARY, TRIGGER_EXPIRE_MS, TRIGGER_FALLBACK_MS,
};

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

#[test]
fn idle_toast_destroy_requires_hidden_uncloaked_no_pending_and_elapsed_threshold() {
    use super::lifecycle::should_destroy_idle_toast;
    use super::state::IDLE_DESTROY_SECS;
    use std::time::Duration;

    let ready = Some(Duration::from_secs(IDLE_DESTROY_SECS));
    assert!(should_destroy_idle_toast(false, false, false, ready));
    assert!(should_destroy_idle_toast(false, false, false, Some(Duration::from_secs(IDLE_DESTROY_SECS + 30))));
    assert!(!should_destroy_idle_toast(false, false, false, None));
    assert!(!should_destroy_idle_toast(false, false, false, Some(Duration::from_secs(IDLE_DESTROY_SECS - 1))));
    assert!(!should_destroy_idle_toast(true, false, false, ready));
    assert!(!should_destroy_idle_toast(false, true, false, ready));
    assert!(!should_destroy_idle_toast(false, false, true, ready));
}
