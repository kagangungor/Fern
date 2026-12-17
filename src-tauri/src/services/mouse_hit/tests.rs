use super::capture::*;
use super::hook::*;
use super::probes::*;
use super::state::*;
use std::sync::atomic::AtomicI64;
use std::time::Duration;

#[test]
fn hover_goes_stale_only_once_the_window_stopped_taking_input() {
    assert!(dock_hover_went_stale(true, true));
    assert!(!dock_hover_went_stale(false, true), "still taking input, the webview sees the leave itself");
    assert!(!dock_hover_went_stale(true, false));
}

#[test]
fn a_hover_kept_only_by_its_expiry_needs_a_recheck() {
    assert!(hover_waits_on_expiry(false, true));
    assert!(!hover_waits_on_expiry(true, true), "the cursor is really there");
    assert!(!hover_waits_on_expiry(false, false));
}

#[test]
fn cursor_watch_takes_over_after_the_hook_misses_a_move() {
    assert_eq!(cursor_watch_interval(None), Duration::from_millis(400));
    assert_eq!(cursor_watch_interval(Some(Duration::from_millis(999))), Duration::from_millis(32));
    assert_eq!(cursor_watch_interval(Some(Duration::from_millis(1000))), Duration::from_millis(400));
}

#[test]
fn fullscreen_dock_does_not_reveal_on_edge_or_hover() {
    assert!(!dock_edge_hover_allowed(true, true, false));
    assert!(!dock_edge_hover_allowed(true, false, true));
    assert!(!dock_edge_hover_allowed(true, true, true));
}

#[test]
fn ordinary_dock_preserves_edge_and_hover_reveal() {
    assert!(dock_edge_hover_allowed(false, true, false));
    assert!(dock_edge_hover_allowed(false, false, true));
    assert!(!dock_edge_hover_allowed(false, false, false));
}

#[test]
fn edge_area_allows_x_respects_narrow_mode_and_pad() {

    assert!(edge_area_allows_x(false, Some((700, 1220)), 0, 60));
    assert!(edge_area_allows_x(false, Some((700, 1220)), 1900, 60));
    assert!(edge_area_allows_x(true, Some((700, 1220)), 640, 60));
    assert!(edge_area_allows_x(true, Some((700, 1220)), 1280, 60));
    assert!(!edge_area_allows_x(true, Some((700, 1220)), 639, 60));
    assert!(!edge_area_allows_x(true, Some((700, 1220)), 1281, 60));
    assert!(edge_area_allows_x(true, None, 0, 60));
}

#[test]
fn notch_suppression_keeps_fixed_mode_interactive() {
    assert!(!should_suppress_notch_for_mode("fixed"));
    assert!(should_suppress_notch_for_mode("smart"));
    assert!(should_suppress_notch_for_mode("peek"));

    assert!(should_ignore_notch_cursor(true, true));
    assert!(should_ignore_notch_cursor(true, false));
    assert!(should_ignore_notch_cursor(false, false));
    assert!(!should_ignore_notch_cursor(false, true));
}

#[test]
fn edge_dwell_met_waits_until_elapsed_and_resets_outside() {
    let entered = AtomicI64::new(0);
    // First entry records timestamp and stays unconfirmed when dwell_ms > 0.
    assert!(!edge_dwell_met(&entered, true, 1000, 300));
    assert_eq!(entered.load(std::sync::atomic::Ordering::Relaxed), 1000);
    // Before dwell_ms elapses, still unconfirmed.
    assert!(!edge_dwell_met(&entered, true, 1299, 300));
    // At and after dwell_ms, confirmed.
    assert!(edge_dwell_met(&entered, true, 1300, 300));
    assert!(edge_dwell_met(&entered, true, 1500, 300));
    // Leaving resets the entry timestamp.
    assert!(!edge_dwell_met(&entered, false, 1600, 300));
    assert_eq!(entered.load(std::sync::atomic::Ordering::Relaxed), 0);
    // Zero dwell confirms immediately on first entry.
    assert!(edge_dwell_met(&entered, true, 2000, 0));
}

#[test]
fn volume_and_brightness_dwell_timers_are_independent_on_same_side() {
    // Regression test for #172: when volume and brightness are both assigned to the right edge,
    // brightness_band is false and must not reset volume's dwell timer.
    let volume_entered = AtomicI64::new(0);
    let brightness_entered = AtomicI64::new(0);
    assert!(!edge_dwell_met(&volume_entered, true, 1000, 300));
    assert!(!edge_dwell_met(&brightness_entered, false, 1000, 300));
    assert_eq!(volume_entered.load(std::sync::atomic::Ordering::Relaxed), 1000);
    assert!(edge_dwell_met(&volume_entered, true, 1300, 300));
}

#[test]
fn edge_dwell_waiting_only_while_inside_and_unconfirmed() {
    assert!(edge_dwell_waiting(true, false));
    assert!(!edge_dwell_waiting(true, true));
    assert!(!edge_dwell_waiting(false, false));
    assert!(!edge_dwell_waiting(false, true));
}

#[test]
fn overlay_edge_y_span_centers_card_on_monitor() {

    // 1080p at 1.0 scale -> centered 196px card spans y = 442..638; ±60px pad -> 382..698.
    let span = overlay_edge_y_span(0, 1080, 1.0);
    assert_eq!(span, (442, 638));
    // Full mode allows corners.
    assert!(edge_area_allows_x(false, Some(span), 0, 60));
    assert!(edge_area_allows_x(false, Some(span), 1079, 60));
    // Narrow mode allows near the centered card and ignores top/bottom corners.
    assert!(edge_area_allows_x(true, Some(span), 382, 60));
    assert!(edge_area_allows_x(true, Some(span), 698, 60));
    assert!(!edge_area_allows_x(true, Some(span), 381, 60));
    assert!(!edge_area_allows_x(true, Some(span), 699, 60));
    assert!(!edge_area_allows_x(true, Some(span), 0, 60));
    assert!(!edge_area_allows_x(true, Some(span), 1079, 60));
}

#[test]
fn css_rect_to_physical_bounds_rounds_outwards_at_fractional_dpi() {

    // 1.25x scale: x=10 -> 12.5 (floor 12), right=111 -> 138.75 (ceil 139),
    // y=1 -> 1.25 (floor 1), bottom=46 -> 57.5 (ceil 58).
    let r125 = crate::types::IntRect { x: 10, y: 1, width: 101, height: 45 };
    assert_eq!(css_rect_to_physical_bounds(100, 200, r125, 1.25), (112, 201, 239, 258));

    // 1.5x scale: x=251 -> 376.5 (floor 376), right=852 -> 1278.0 (ceil 1278),
    // y=15 -> 22.5 (floor 22), bottom=76 -> 114.0 (ceil 114).
    // Truncating x and width separately would have clipped right to 1277 and bottom to 1013.
    let r150 = crate::types::IntRect { x: 251, y: 15, width: 601, height: 61 };
    assert_eq!(css_rect_to_physical_bounds(0, 900, r150, 1.5), (376, 922, 1278, 1014));
}

#[test]
fn capture_overlay_predicate_distinguishes_overlay_from_editor() {
    use windows::Win32::UI::WindowsAndMessaging::{WS_CAPTION, WS_EX_TOPMOST};

    // ScreenClippingHost.exe covering the monitor is always a capture overlay.
    assert!(is_capture_overlay_window("screenclippinghost.exe", WS_CAPTION.0, 0, true));
    assert!(!is_capture_overlay_window("screenclippinghost.exe", 0, WS_EX_TOPMOST.0, false));

    // Borderless or topmost SnippingTool.exe covering the monitor is a capture overlay.
    assert!(is_capture_overlay_window("snippingtool.exe", 0, 0, true));
    assert!(is_capture_overlay_window("snippingtool.exe", WS_CAPTION.0, WS_EX_TOPMOST.0, true));

    // Normal captioned maximized SnippingTool.exe / ScreenSketch.exe editor must NOT trigger.
    assert!(!is_capture_overlay_window("snippingtool.exe", WS_CAPTION.0, 0, true));
    assert!(!is_capture_overlay_window("screensketch.exe", WS_CAPTION.0, 0, true));
    assert!(is_capture_overlay_window("screensketch.exe", 0, 0, true));

    // Non-capture apps must never match, even when borderless and topmost.
    assert!(!is_capture_overlay_window("notepad.exe", 0, WS_EX_TOPMOST.0, true));
    assert!(!is_capture_overlay_window("chrome.exe", 0, WS_EX_TOPMOST.0, true));
}

#[test]
fn cross_monitor_handoff_targets_only_other_monitors_on_active_edge() {

    // Single monitor: never returns targets even on active edge.
    assert!(cross_monitor_handoff_targets("dock", true, &["dock"]).is_empty());
    assert!(cross_monitor_handoff_targets("main", true, &["main"]).is_empty());

    // Multi-monitor without active edge: never dismisses other monitors.
    assert!(cross_monitor_handoff_targets("dock", false, &["dock", "dock-mon2"]).is_empty());
    assert!(cross_monitor_handoff_targets("main-mon2", false, &["main", "main-mon2"]).is_empty());

    // Multi-monitor with active edge: dismisses every sibling of the same kind, never self.
    assert_eq!(
        cross_monitor_handoff_targets("dock", true, &["dock", "dock-mon2", "dock-mon3"]),
        vec!["dock-mon2", "dock-mon3"]
    );
    assert_eq!(
        cross_monitor_handoff_targets("main-mon2", true, &["main", "main-mon2", "main-mon3"]),
        vec!["main", "main-mon3"]
    );
}

#[test]
fn notch_stale_hover_and_expiry_recheck_predicates() {

    assert!(dock_hover_went_stale(true, true));
    assert!(!dock_hover_went_stale(false, true));
    assert!(!dock_hover_went_stale(true, false));

    assert!(hover_waits_on_expiry(false, true));
    assert!(!hover_waits_on_expiry(true, true));
    assert!(!hover_waits_on_expiry(false, false));
}

#[test]
fn overlay_cursor_is_click_through_when_hidden_or_idle() {
    use crate::state::{
        OVERLAY_MODE_BRIGHTNESS, OVERLAY_MODE_IDLE, OVERLAY_MODE_SPLASH, OVERLAY_MODE_VOLUME,
    };

    assert!(should_ignore_overlay_cursor(false, false, OVERLAY_MODE_VOLUME, true, true, true));
    assert!(should_ignore_overlay_cursor(false, false, OVERLAY_MODE_BRIGHTNESS, true, true, false));

    assert!(should_ignore_overlay_cursor(true, false, OVERLAY_MODE_IDLE, true, false, false));
    assert!(should_ignore_overlay_cursor(true, false, OVERLAY_MODE_IDLE, false, true, false));
    assert!(should_ignore_overlay_cursor(true, false, OVERLAY_MODE_IDLE, true, true, true));

    assert!(should_ignore_overlay_cursor(true, true, OVERLAY_MODE_SPLASH, true, true, false));
    assert!(should_ignore_overlay_cursor(true, false, OVERLAY_MODE_SPLASH, true, true, false));
    assert!(should_ignore_overlay_cursor(true, true, OVERLAY_MODE_VOLUME, true, false, true));
    assert!(should_ignore_overlay_cursor(true, true, OVERLAY_MODE_BRIGHTNESS, false, true, false));

    assert!(!should_ignore_overlay_cursor(true, false, OVERLAY_MODE_VOLUME, true, false, false));
    assert!(!should_ignore_overlay_cursor(true, false, OVERLAY_MODE_VOLUME, false, false, true));
    assert!(should_ignore_overlay_cursor(true, false, OVERLAY_MODE_VOLUME, false, true, false));
    assert!(should_ignore_overlay_cursor(true, false, OVERLAY_MODE_VOLUME, false, false, false));

    assert!(!should_ignore_overlay_cursor(true, false, OVERLAY_MODE_BRIGHTNESS, false, true, false));
    assert!(should_ignore_overlay_cursor(true, false, OVERLAY_MODE_BRIGHTNESS, true, false, false));
    assert!(should_ignore_overlay_cursor(true, false, OVERLAY_MODE_BRIGHTNESS, false, false, true));
    assert!(should_ignore_overlay_cursor(true, false, OVERLAY_MODE_BRIGHTNESS, false, false, false));
}

#[test]
fn blocking_foreign_popup_matches_menus_and_borderless_topmost_popups_only() {
    use windows::Win32::UI::WindowsAndMessaging::{
        WS_CAPTION, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
    };

    // Win32 native context menu (#32768) blocks Dock/Notch under cursor.
    assert!(is_blocking_foreign_popup(
        false, true, false, false, false, WS_POPUP.0, WS_EX_TOPMOST.0, "#32768", true
    ));
    // Even if a #32768 menu lacks WS_EX_TOPMOST flag in a mock check, known transient class blocks.
    assert!(is_blocking_foreign_popup(
        false, true, false, false, false, WS_POPUP.0, 0, "#32768", true
    ));
    // Windows 11 / 10 Hidden Icons overflow flyout and XAML popups block.
    assert!(is_blocking_foreign_popup(
        false, true, false, false, false, WS_POPUP.0, WS_EX_TOPMOST.0, "TopLevelWindowForOverflowXamlIsland", true
    ));
    assert!(is_blocking_foreign_popup(
        false, true, false, false, false, WS_POPUP.0, WS_EX_TOPMOST.0, "NotifyIconOverflowWindow", true
    ));
    assert!(is_blocking_foreign_popup(
        false, true, false, false, false, WS_POPUP.0, WS_EX_TOPMOST.0, "Xaml_WindowedPopupClass", true
    ));
    assert!(is_blocking_foreign_popup(
        false, true, false, false, false, WS_POPUP.0, WS_EX_TOPMOST.0, "PopupWindowSiteBridge", true
    ));
    // Custom borderless topmost popup (e.g. Electron/Chromium/Qt/WPF tray context menu) blocks.
    assert!(is_blocking_foreign_popup(
        false, true, false, false, false, WS_POPUP.0, WS_EX_TOPMOST.0, "Chrome_WidgetWin_2", true
    ));

    // Own process (Fern's Dock menu, live preview, notch, overlay) never blocks.
    assert!(!is_blocking_foreign_popup(
        true, true, false, false, false, WS_POPUP.0, WS_EX_TOPMOST.0, "#32768", true
    ));
    // Click-through overlay (WS_EX_TRANSPARENT) never blocks.
    assert!(!is_blocking_foreign_popup(
        false, true, false, false, false, WS_POPUP.0, WS_EX_TOPMOST.0 | WS_EX_TRANSPARENT.0, "Chrome_WidgetWin_2", true
    ));
    // Hidden, minimized, cloaked, or cursor outside rect never block.
    assert!(!is_blocking_foreign_popup(
        false, false, false, false, false, WS_POPUP.0, WS_EX_TOPMOST.0, "#32768", true
    ));
    assert!(!is_blocking_foreign_popup(
        false, true, true, false, false, WS_POPUP.0, WS_EX_TOPMOST.0, "#32768", true
    ));
    assert!(!is_blocking_foreign_popup(
        false, true, false, true, false, WS_POPUP.0, WS_EX_TOPMOST.0, "#32768", true
    ));
    assert!(!is_blocking_foreign_popup(
        false, true, false, false, false, WS_POPUP.0, WS_EX_TOPMOST.0, "#32768", false
    ));
    // Windows Start Menu must NEVER block Dock interaction (2026-12-06 spec).
    assert!(!is_blocking_foreign_popup(
        false, true, false, false, true, WS_POPUP.0, WS_EX_TOPMOST.0, "Windows.UI.Core.CoreWindow", true
    ));
    // Captioned Always-on-Top normal app (e.g. Task Manager) must NEVER block Dock.
    assert!(!is_blocking_foreign_popup(
        false, true, false, false, false, WS_CAPTION.0, WS_EX_TOPMOST.0, "TaskManagerWindow", true
    ));
    // Normal non-topmost app window never blocks.
    assert!(!is_blocking_foreign_popup(
        false, true, false, false, false, WS_POPUP.0, 0, "Chrome_WidgetWin_1", true
    ));
    // Desktop / native taskbar shell windows never block.
    assert!(!is_blocking_foreign_popup(
        false, true, false, false, false, WS_POPUP.0, WS_EX_TOPMOST.0, "Shell_TrayWnd", true
    ));
    assert!(!is_blocking_foreign_popup(
        false, true, false, false, false, WS_POPUP.0, WS_EX_TOPMOST.0, "Progman", true
    ));
}

#[test]
fn reassert_topmost_runs_only_when_becoming_interactive_and_unblocked() {
    assert!(should_reassert_topmost_on_ignore_change(false, false));
    assert!(!should_reassert_topmost_on_ignore_change(true, false));
    assert!(!should_reassert_topmost_on_ignore_change(false, true));
    assert!(!should_reassert_topmost_on_ignore_change(true, true));
}
