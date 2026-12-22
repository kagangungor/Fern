use super::geometry::*;
use super::media::*;
use crate::types::MediaInfo;
use std::time::Duration;

#[test]
fn media_update_sends_artwork_only_when_it_changed() {
    let info = MediaInfo { title: "t".into(), artist: "a".into(), is_playing: true, has_media: true, artwork: Some(vec!["data:image/png;base64,AAAA".into()]), position_ms: 5, duration_ms: 10, seek_enabled: true, position_updated_at: 1, source_id: "s".into() };
    let same = serde_json::to_value(MediaUpdateEvent::new(&info, true)).unwrap();
    assert!(same["artwork"].is_null());
    assert_eq!(same["artwork_unchanged"], true);
    assert_eq!(same["title"], "t");
    assert_eq!(same["position_ms"], 5);
    let changed = serde_json::to_value(MediaUpdateEvent::new(&info, false)).unwrap();
    assert_eq!(changed["artwork"][0], "data:image/png;base64,AAAA");
    assert_eq!(changed["artwork_unchanged"], false);
}

#[test]
fn start_leaves_the_notch_as_it_was() {
    assert!(notch_overlap_during_start(true, false, true), "hidden stays hidden");
    assert!(!notch_overlap_during_start(true, true, false), "visible stays visible");
    assert!(notch_overlap_during_start(false, true, false), "without Start the computed value counts");
    assert!(!notch_overlap_during_start(false, false, true));
}

#[test]
fn start_counts_while_opening_but_not_forever() {
    let just_now = Duration::from_millis(100);
    let long_ago = Duration::from_millis(1000);
    assert!(start_counts_as_shown(true, true, long_ago), "on screen");
    assert!(start_counts_as_shown(true, false, just_now), "focused but still appearing");
    assert!(!start_counts_as_shown(true, false, long_ago), "focused but closed, the dock must come back");
    assert!(!start_counts_as_shown(false, true, just_now), "not Start");
}

#[test]
fn primary_overlap_helpers_account_for_monitor_origin() {
    use crate::types::IntRect;
    use windows::Win32::Foundation::RECT;

    let dock_rect = IntRect { x: 600, y: 0, width: 720, height: 60 };
    // Specific monitor placed at x=1920..3840
    let fg_on_right = RECT { left: 2600, top: 800, right: 3100, bottom: 1060 };
    assert!(rect_overlaps_dock(1920, 1080, fg_on_right, dock_rect, 1.0, 1.0));
    // Window only on primary monitor (0..1920) must not overlap dock on monitor at x=1920
    let fg_on_primary = RECT { left: 600, top: 800, right: 1300, bottom: 1060 };
    assert!(!rect_overlaps_dock(1920, 1080, fg_on_primary, dock_rect, 1.0, 1.0));

    let notch_rect = IntRect { x: 760, y: 0, width: 400, height: 36 };
    let fg_top_right = RECT { left: 2700, top: 10, right: 2900, bottom: 500 };
    assert!(rect_overlaps_notch(1920, 0, fg_top_right, notch_rect, 1.0, 1.0));
    assert!(!rect_overlaps_notch(1920, 0, fg_on_primary, notch_rect, 1.0, 1.0));
}

#[test]
fn smtc_artwork_retry_backs_off_after_eight_attempts() {
    for a in 0..8 {
        assert!(should_retry_artwork(a), "attempt {a} should retry");
    }
    assert!(should_retry_artwork(8));
    for a in 9..23 {
        assert!(!should_retry_artwork(a), "attempt {a} should skip");
    }
    assert!(should_retry_artwork(23));
}

#[test]
fn media_session_selection_prefers_current_and_fresh_over_stale_first() {

    let stale = MediaSessionCandidate {
        index: 0,
        source_id: "Brave".into(),
        title: "Stale Video".into(),
        is_playing: true,
        last_updated_ticks: 100,
    };
    let active = MediaSessionCandidate {
        index: 1,
        source_id: "Brave".into(),
        title: "Current Video".into(),
        is_playing: true,
        last_updated_ticks: 500,
    };
    let paused_spotify = MediaSessionCandidate {
        index: 2,
        source_id: "Spotify.exe".into(),
        title: "Paused Song".into(),
        is_playing: false,
        last_updated_ticks: 900,
    };
    let entries = vec![stale, active, paused_spotify];

    // When Windows GetCurrentSession points to index 1, choose it over stale index 0
    assert_eq!(
        choose_media_session_index(&entries, None, "Brave", "Stale Video", Some(("Brave", "Current Video"))),
        Some(1)
    );
    // Even with SELECTED_MEDIA_SOURCE="Brave", prefer current/fresh playing session
    assert_eq!(
        choose_media_session_index(&entries, Some("Brave"), "Brave", "Stale Video", Some(("Brave", "Current Video"))),
        Some(1)
    );
    // Without GetCurrentSession, fresher last_updated_ticks wins among playing sessions
    assert_eq!(
        choose_media_session_index(&entries, None, "Brave", "Stale Video", None),
        Some(1)
    );
    // When selected source is paused but has a playing entry vs paused entry, playing wins
    let mixed = vec![
        MediaSessionCandidate {
            index: 0,
            source_id: "Brave".into(),
            title: "Paused Stale".into(),
            is_playing: false,
            last_updated_ticks: 100,
        },
        MediaSessionCandidate {
            index: 1,
            source_id: "Brave".into(),
            title: "Playing Now".into(),
            is_playing: true,
            last_updated_ticks: 200,
        },
    ];
    assert_eq!(
        choose_media_session_index(&mixed, Some("Brave"), "", "", None),
        Some(1)
    );
}

#[test]
fn fullscreen_monitor_stays_hidden_when_focus_moves_to_another_monitor() {
    let covered = [(0, 0)];
    assert!(monitor_fullscreen((0, 0), Some((1920, 0)), false, &covered));
    assert!(!monitor_fullscreen((1920, 0), Some((1920, 0)), false, &covered));
}

#[test]
fn focused_monitor_follows_the_foreground_window() {
    assert!(!monitor_fullscreen((0, 0), Some((0, 0)), false, &[(0, 0)]));
    assert!(monitor_fullscreen((0, 0), Some((0, 0)), true, &[]));
    assert!(!monitor_fullscreen((0, 0), None, false, &[]));
}

#[test]
fn resolve_focused_monitor_never_claims_monitor_for_unmeasured_window() {

    // Invalid HWND -> None (all monitors fall back to z-order scan).
    assert_eq!(resolve_focused_monitor(false, false, false, Some((0, 0)), Some((0, 0))), None);
    // Desktop focused -> None.
    assert_eq!(resolve_focused_monitor(true, true, true, Some((0, 0)), Some((0, 0))), None);
    // Known shell (Start/Taskbar) -> cursor monitor origin.
    assert_eq!(resolve_focused_monitor(true, false, true, Some((1920, 0)), None), Some((1920, 0)));
    // Transient/unmeasured window (fg_info is None) -> None (must NOT claim primary (0, 0)).
    assert_eq!(resolve_focused_monitor(true, false, false, Some((0, 0)), None), None);
    // Measured foreground window -> its monitor origin.
    assert_eq!(resolve_focused_monitor(true, false, false, Some((0, 0)), Some((1920, 0))), Some((1920, 0)));
}

#[test]
fn off_screen_minimized_park_rect_does_not_intersect_any_monitor() {
    use windows::Win32::Foundation::RECT;

    let primary = RECT { left: 0, top: 0, right: 1920, bottom: 1080 };
    let secondary = RECT { left: 1920, top: 0, right: 3840, bottom: 1080 };
    let parked = RECT { left: -31992, top: -32000, right: -31848, bottom: -31980 };

    assert!(!rect_intersects_monitor(parked, primary));
    assert!(!rect_intersects_monitor(parked, secondary));
    assert!(rect_intersects_monitor(RECT { left: 1920, top: 0, right: 3840, bottom: 1080 }, secondary));
    assert!(rect_intersects_monitor(RECT { left: -100, top: 100, right: 200, bottom: 400 }, primary));
    // Touching edge only (zero overlap area) does not intersect.
    assert!(!rect_intersects_monitor(RECT { left: 1920, top: 0, right: 2500, bottom: 600 }, primary));
}

#[test]
fn window_over_the_panel_strip_counts_as_overlap_on_any_monitor() {
    use windows::Win32::Foundation::RECT;

    let dock = crate::types::IntRect { x: 880, y: 0, width: 800, height: 64 };
    let near_bottom = RECT { left: 2560 + 1000, top: 600, right: 2560 + 1600, bottom: 1420 };
    let above_dock = RECT { left: 2560 + 1000, top: 200, right: 2560 + 1600, bottom: 900 };
    let beside_dock = RECT { left: 2560 + 100, top: 600, right: 2560 + 600, bottom: 1420 };
    assert!(rect_overlaps_dock(2560, 1440, near_bottom, dock, 1.0, 1.0));
    assert!(!rect_overlaps_dock(2560, 1440, above_dock, dock, 1.0, 1.0));
    assert!(!rect_overlaps_dock(2560, 1440, beside_dock, dock, 1.0, 1.0));

    let notch = crate::types::IntRect { x: 1080, y: 0, width: 400, height: 40 };
    let at_top = RECT { left: 2560 + 1200, top: 0, right: 2560 + 1800, bottom: 700 };
    let lower = RECT { left: 2560 + 1200, top: 300, right: 2560 + 1800, bottom: 900 };
    assert!(rect_overlaps_notch(2560, 0, at_top, notch, 1.0, 1.0));
    assert!(!rect_overlaps_notch(2560, 0, lower, notch, 1.0, 1.0));
}

#[test]
fn cover_scan_skips_transparent_overlays_and_tolerates_dpi_rounding() {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT};

    assert!(should_skip_cover_window(100, 100, 0));
    assert!(should_skip_cover_window(100, 200, WS_EX_TOOLWINDOW.0));
    assert!(should_skip_cover_window(100, 200, WS_EX_TRANSPARENT.0));
    assert!(!should_skip_cover_window(100, 200, 0));

    let screen = RECT { left: 1920, top: 0, right: 3840, bottom: 1080 };
    // Exact cover and 2px fractional-DPI inset both count as covering.
    assert!(rect_covers_monitor(screen, screen));
    assert!(rect_covers_monitor(
        RECT { left: 1922, top: 2, right: 3838, bottom: 1078 },
        screen
    ));
    // Smaller window (e.g. inset by 3px) does not cover.
    assert!(!rect_covers_monitor(
        RECT { left: 1923, top: 0, right: 3840, bottom: 1080 },
        screen
    ));
}

#[test]
fn maximized_owner_inheritance_respects_shell_and_dock_overflow_guards() {

    // Popup/dialog owned by a maximized window on the same monitor inherits overlap.
    assert!(should_inherit_maximized_owner(true, false, false, false, true));

    // Any guard condition blocks inheritance.
    assert!(!should_inherit_maximized_owner(false, false, false, false, true));
    assert!(!should_inherit_maximized_owner(true, true, false, false, true));
    assert!(!should_inherit_maximized_owner(true, false, true, false, true));
    assert!(!should_inherit_maximized_owner(true, false, false, true, true));
    assert!(!should_inherit_maximized_owner(true, false, false, false, false));

    // Both Windows 11 XAML and Windows 10 legacy overflow flyout classes are recognized.
    assert!(is_overflow_flyout_class("TopLevelWindowForOverflowXamlIsland"));
    assert!(is_overflow_flyout_class("NotifyIconOverflowWindow"));
    assert!(!is_overflow_flyout_class("#32768"));
    assert!(!is_overflow_flyout_class("Chrome_WidgetWin_1"));
    assert!(!is_overflow_flyout_class("Shell_TrayWnd"));
    assert!(!is_overflow_flyout_class(""));
}

#[test]
fn desktop_recovery_triggers_only_on_fresh_desktop_transition() {
    // Only fires on false -> true transition after startup is ready.
    assert!(should_trigger_desktop_recovery(false, true, true));
    assert!(!should_trigger_desktop_recovery(true, true, true));
    assert!(!should_trigger_desktop_recovery(true, false, true));
    assert!(!should_trigger_desktop_recovery(false, false, true));
    assert!(!should_trigger_desktop_recovery(false, true, false));

    // Cover scan stops when reaching the raised desktop HWND (Win+D).
    assert!(should_stop_cover_scan_at_desktop(0x1234, Some(0x1234)));
    assert!(!should_stop_cover_scan_at_desktop(0x5678, Some(0x1234)));
    assert!(!should_stop_cover_scan_at_desktop(0x1234, None));

    // Recovery burst steps abort on shutdown, newer generation, or fullscreen return.
    assert!(should_run_recovery_step(false, 5, 5, false));
    assert!(!should_run_recovery_step(true, 5, 5, false));
    assert!(!should_run_recovery_step(false, 6, 5, false));
    assert!(!should_run_recovery_step(false, 5, 5, true));
}

#[test]
fn split_screen_overlap_stays_stable_across_scales_and_offcenter_splits() {
    use crate::types::IntRect;
    use windows::Win32::Foundation::RECT;

    // 1920x1080 monitor with 110% text scale (viewport = 1745 CSS px, css_scale = 1.1).
    let resting_110 = IntRect { x: 752, y: 6, width: 240, height: 36 };
    let hidden_shrunk_110 = IntRect { x: 853, y: -100, width: 39, height: 29 };
    let right_half = RECT { left: 960, top: 0, right: 1920, bottom: 1080 };

    // Reproduces the bug when Win32 DPI (1.0) was used against the shrunk 39px pill:
    assert!(!rect_overlaps_notch(0, 0, right_half, hidden_shrunk_110, 1.0, 1.0));
    // Resting footprint with actual CSS scale stays true (no flicker).
    assert!(rect_overlaps_notch(0, 0, right_half, resting_110, 1.1, 1.1));

    // Off-center split (60/40 right window starting at x = 1000 on 1920px @ 100%):
    let resting_100 = IntRect { x: 840, y: 6, width: 240, height: 36 };
    let hidden_shrunk_100 = IntRect { x: 940, y: -100, width: 39, height: 29 };
    let right_40 = RECT { left: 1000, top: 0, right: 1920, bottom: 1080 };
    assert!(rect_overlaps_notch(0, 0, right_40, resting_100, 1.0, 1.0));
    assert!(!rect_overlaps_notch(0, 0, right_40, hidden_shrunk_100, 1.0, 1.0));

    // Disabled notch (zero rect) never reports overlap.
    let disabled = IntRect { x: 0, y: 0, width: 0, height: 0 };
    assert!(!rect_overlaps_notch(0, 0, right_half, disabled, 1.0, 1.0));
}

#[test]
fn secondary_monitor_mixed_dpi_overlap_uses_its_own_css_scale() {
    use crate::types::IntRect;
    use windows::Win32::Foundation::RECT;

    // Secondary 1920x1080 monitor at x=1920..3840 running at 125% DPI (viewport = 1536 CSS px).
    let resting = IntRect { x: 648, y: 0, width: 240, height: 36 };
    let right_half_secondary = RECT { left: 2880, top: 0, right: 3840, bottom: 1080 };

    // Primary DPI (1.0) wrongly puts n_right at 1920 + 888 = 2808 < 2880 -> missed overlap.
    assert!(!rect_overlaps_notch(1920, 0, right_half_secondary, resting, 1.0, 1.0));
    // Window's actual CSS scale (1.25) puts n_left=2730, n_right=3030 -> accurate overlap.
    assert!(rect_overlaps_notch(1920, 0, right_half_secondary, resting, 1.25, 1.25));
}

#[test]
fn smtc_position_compensation_handles_lag_pause_bounds_and_rate() {
    const EPOCH_OFFSET_TICKS: i64 = 116_444_736_000_000_000;
    let unix_ms_to_ticks = |ms: u64| EPOCH_OFFSET_TICKS + (ms as i64) * 10_000;

    let now_ms = 1_750_000_010_000u64;
    let four_sec_ago = unix_ms_to_ticks(now_ms - 4_000);

    // Playing track with 4s stale SMTC update advances by 4s.
    assert_eq!(
        compensate_smtc_position(10_000, 180_000, true, four_sec_ago, now_ms, 1.0),
        14_000
    );

    // Paused track never advances.
    assert_eq!(
        compensate_smtc_position(10_000, 180_000, false, four_sec_ago, now_ms, 1.0),
        10_000
    );

    // Missing/pre-1970 LastUpdatedTime falls back to raw position.
    assert_eq!(
        compensate_smtc_position(10_000, 180_000, true, 0, now_ms, 1.0),
        10_000
    );
    assert_eq!(
        compensate_smtc_position(10_000, 180_000, true, EPOCH_OFFSET_TICKS, now_ms, 1.0),
        10_000
    );

    // Future LastUpdatedTime (clock skew) never moves backwards.
    let future_ticks = unix_ms_to_ticks(now_ms + 5_000);
    assert_eq!(
        compensate_smtc_position(10_000, 180_000, true, future_ticks, now_ms, 1.0),
        10_000
    );

    // Compensated position clamps to track duration.
    assert_eq!(
        compensate_smtc_position(178_000, 180_000, true, four_sec_ago, now_ms, 1.0),
        180_000
    );

    // Live stream / unknown duration (0) is not compensated.
    assert_eq!(
        compensate_smtc_position(10_000, 0, true, four_sec_ago, now_ms, 1.0),
        10_000
    );

    // Playback rate (e.g. 1.5x) scales elapsed time; invalid rates fall back to 1.0x.
    assert_eq!(
        compensate_smtc_position(10_000, 180_000, true, four_sec_ago, now_ms, 1.5),
        16_000
    );
    assert_eq!(
        compensate_smtc_position(10_000, 180_000, true, four_sec_ago, now_ms, f64::NAN),
        14_000
    );
    assert_eq!(
        compensate_smtc_position(10_000, 180_000, true, four_sec_ago, now_ms, 0.0),
        14_000
    );
}

#[test]
fn position_drift_check_avoids_poll_spam_but_catches_seeks() {
    // Normal playback: 3s elapsed and compensated position moved by 3s -> no emit.
    assert!(!should_emit_position_drift(10_000, 1_000, 13_000, 4_000, true, 180_000));
    // Minor jitter within 1s -> no emit.
    assert!(!should_emit_position_drift(10_000, 1_000, 13_800, 4_000, true, 180_000));
    // User seeked forward by 5s -> emit immediately.
    assert!(should_emit_position_drift(10_000, 1_000, 18_000, 4_000, true, 180_000));
    // User seeked backward while playing -> emit immediately.
    assert!(should_emit_position_drift(10_000, 1_000, 5_000, 4_000, true, 180_000));
    // While paused, elapsed wall-clock time does not shift expectation, but seek emits.
    assert!(!should_emit_position_drift(10_000, 1_000, 10_000, 9_000, false, 180_000));
    assert!(should_emit_position_drift(10_000, 1_000, 15_000, 9_000, false, 180_000));
}

#[test]
fn keep_awake_execution_flags_toggle_display_and_system_requirements() {
    use windows::Win32::System::Power::{ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED};
    assert_eq!(
        keep_awake_execution_flags(true),
        ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED
    );
    assert_eq!(keep_awake_execution_flags(false), ES_CONTINUOUS);
}
