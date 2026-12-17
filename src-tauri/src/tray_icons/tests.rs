use super::placement::*;
use super::uia::*;
use super::win32::*;
use windows::Win32::Foundation::RECT;

#[test]
fn matches_tray_name_case_insensitively() {
    assert!(matches_tray_name("Discord - 2 unread", "Discord"));
    assert!(matches_tray_name("Steam", "steam"));
    assert!(matches_tray_name("Telegram", "Telegram Desktop"));
    assert!(!matches_tray_name("Show hidden icons", "Discord"));
    assert!(!matches_tray_name("TR", "Control Panel"));
    assert!(!matches_tray_name("AI", "Mail"));
    assert!(!matches_tray_name("Arc", "Search"));
}

#[test]
fn bridge_filter_keeps_only_notify_icons() {
    assert!(is_bridge_tray_icon("NotifyItemIcon"));
    assert!(is_bridge_tray_icon("NotifyIconGeneratedAumid_12345"));
    assert!(!is_bridge_tray_icon("Appid: Chrome"));
    assert!(!is_bridge_tray_icon("StartButton"));
    assert!(!is_bridge_tray_icon("SystemTrayIcon"));
    assert!(!is_bridge_tray_icon(""));
}

#[test]
fn tray_session_ownership_prevents_stale_cleanup() {
    assert!(is_current_open_session(3, 3));
    assert!(!is_current_open_session(3, 4));
    assert!(!is_current_open_session(0, 1));
}

#[test]
fn temp_tray_reveal_handoff_preserves_original_ex_and_restores_once() {
    let mut slot = None;

    // Visible native taskbar does not record a temporary reveal.
    assert!(!record_temp_tray_reveal(&mut slot, 0x1000, true, 0x0008));
    assert_eq!(slot, None);

    // Session 1 reveals a hidden taskbar and records its original exstyle.
    assert!(record_temp_tray_reveal(&mut slot, 0x1000, false, 0x0008));
    assert_eq!(slot, Some((0x1000, 0x0008)));

    // Session 2 inherits the active temporary reveal without overwriting original_ex.
    assert!(!record_temp_tray_reveal(&mut slot, 0x1000, true, 0x0008_0008));
    assert_eq!(slot, Some((0x1000, 0x0008)));

    // Stale Session 1 skips cleanup when Session 2 is current.
    assert_eq!(take_temp_tray_reveal_for_session(&mut slot, 1, 2), None);
    assert_eq!(slot, Some((0x1000, 0x0008)));

    // Current Session 2 takes and clears the reveal so it restores SW_HIDE + original_ex once.
    assert_eq!(
        take_temp_tray_reveal_for_session(&mut slot, 2, 2),
        Some((0x1000, 0x0008))
    );
    assert_eq!(slot, None);
    assert_eq!(take_temp_tray_reveal_for_session(&mut slot, 2, 2), None);
}

#[test]
fn compute_flyout_origin_reanchors_flush_above_dock_when_height_shrinks() {
    let work = RECT { left: 0, top: 0, right: 1920, bottom: 1080 };
    let anchor = (942, 1029);

    // Initial 2-row overflow (280x140): opens above dock, centered on anchor.x.
    assert_eq!(compute_flyout_origin(anchor, (280, 140), work), (802, 879));

    // After quitting an app (NIM_DELETE), overflow shrinks to 1-row (160x56):
    // must re-center on anchor.x and sit flush above anchor.y (no floating gap).
    assert_eq!(compute_flyout_origin(anchor, (160, 56), work), (862, 963));

    // Top anchor (from Notch): opens below anchor.y.
    let top_anchor = (960, 44);
    assert_eq!(compute_flyout_origin(top_anchor, (240, 120), work), (840, 54));

    // Clamps inside monitor work area near screen edges.
    assert_eq!(compute_flyout_origin((20, 1029), (240, 100), work), (8, 919));
    assert_eq!(compute_flyout_origin((1910, 1029), (240, 100), work), (1672, 919));
}

#[test]
fn flyout_needs_reanchor_ignores_sub_2px_jitter_and_catches_corner_teleport() {
    assert!(!flyout_needs_reanchor(862, 963, 862, 963));
    assert!(!flyout_needs_reanchor(864, 961, 862, 963));
    assert!(flyout_needs_reanchor(865, 963, 862, 963));
    // Explorer teleporting to Windows bottom-right corner (~1700, 960).
    assert!(flyout_needs_reanchor(1700, 960, 862, 963));
}

#[test]
fn flyout_focus_class_rejects_empty_and_unrelated_windows() {
    assert!(is_flyout_focus_class("TopLevelWindowForOverflowXamlIsland"));
    assert!(is_flyout_focus_class("NotifyIconOverflowWindow"));
    assert!(is_flyout_focus_class("Shell_TrayWnd"));
    assert!(is_flyout_focus_class("Shell_SecondaryTrayWnd"));
    assert!(!is_flyout_focus_class(""));
    assert!(!is_flyout_focus_class("#32768"));
    assert!(!is_flyout_focus_class("Gemini.AppLauncher.MessageWindow"));
    assert!(!is_flyout_focus_class("Chrome_WidgetWin_1"));
}

#[test]
fn active_flyout_anchor_cleanup_respects_session_ownership() {
    let mut slot = Some((2u64, (942, 1029)));
    // Stale session 1 must not clear session 2's anchor.
    assert!(!clear_active_flyout_anchor_for_session(&mut slot, 1, 2));
    assert_eq!(slot, Some((2, (942, 1029))));
    // Owning session 2 clears it.
    assert!(clear_active_flyout_anchor_for_session(&mut slot, 2, 2));
    assert_eq!(slot, None);
}

#[test]
fn held_dock_session_handoff_isolates_source_dock_and_releases_once() {
    let mut slot: Option<(u64, String)> = None;

    // Opening from Notch/Win+B (None) does not hold any dock.
    assert_eq!(record_held_dock(&mut slot, 1, None), None);
    assert_eq!(slot, None);

    // Opening from primary dock records hold and returns no displaced label.
    assert_eq!(record_held_dock(&mut slot, 2, Some("dock".into())), None);
    assert_eq!(slot, Some((2, "dock".into())));

    // Stale session 1 cannot release session 2's hold.
    assert_eq!(take_held_dock_for_session(&mut slot, 1, 2), None);
    assert_eq!(slot, Some((2, "dock".into())));

    // Opening from a second monitor's dock displaces and returns the previous dock to release.
    assert_eq!(
        record_held_dock(&mut slot, 3, Some("dock-mon2".into())),
        Some("dock".into())
    );
    assert_eq!(slot, Some((3, "dock-mon2".into())));

    // Current session 3 releases its hold once.
    assert_eq!(
        take_held_dock_for_session(&mut slot, 3, 3),
        Some("dock-mon2".into())
    );
    assert_eq!(slot, None);
    assert_eq!(take_held_dock_for_session(&mut slot, 3, 3), None);

    // Opening from Notch while a dock was held displaces and releases that dock.
    let _ = record_held_dock(&mut slot, 4, Some("dock".into()));
    assert_eq!(record_held_dock(&mut slot, 5, None), Some("dock".into()));
    assert_eq!(slot, None);
}
