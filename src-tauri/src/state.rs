use std::sync::{atomic::{AtomicBool, AtomicU8, AtomicU32, AtomicU64, AtomicI64, AtomicIsize, Ordering}, Mutex, OnceLock};
use std::sync::mpsc::Sender;
use std::collections::HashMap;
use crate::types::{SystemCommand, IntRect, AppInfo, MediaInfo};
use tauri::{AppHandle, PhysicalPosition, PhysicalSize};

pub static COMMAND_SENDER: OnceLock<Sender<SystemCommand>> = OnceLock::new();
pub static NATIVE_TASKBAR_HIDDEN: AtomicBool = AtomicBool::new(false);
pub static KEEP_AWAKE_ACTIVE: AtomicBool = AtomicBool::new(false);
/// Set first on every quit/restart path. Window calls while the webviews are torn down panic
/// ("already mutably borrowed"), so hooks and loops stand down once it's set.
pub static SHUTTING_DOWN: AtomicBool = AtomicBool::new(false);
/// This launch follows a restart or a crash, so calendars should sync right away.
pub static RELAUNCHED: AtomicBool = AtomicBool::new(false);
pub static KEYBOARD_FOCUS_LABEL: Mutex<Option<String>> = Mutex::new(None);
pub static LAST_MEDIA: Mutex<Option<MediaInfo>> = Mutex::new(None);
/// The foreground window at the last left press. The mouse hook only records it, checking whether
/// it is Start there would slow down every click in the system.
pub static FOREGROUND_AT_PRESS: AtomicIsize = AtomicIsize::new(0);

macro_rules! label_map {
    ($fn_name:ident, $val_ty:ty) => {
        pub fn $fn_name() -> &'static Mutex<HashMap<String, $val_ty>> {
            static CELL: OnceLock<Mutex<HashMap<String, $val_ty>>> = OnceLock::new();
            CELL.get_or_init(|| Mutex::new(HashMap::new()))
        }
    };
}

label_map!(dock_rects, IntRect);
// Dock footprint while shown and expanded. Overlap checks use it so the collapsed pill a hidden
// dock reports doesn't shrink the overlap area and make the dock flicker in and out.
label_map!(dock_overlap_rects, IntRect);
label_map!(dock_expanded_rects, IntRect);
label_map!(notch_rects, IntRect);
// Notch resting footprint while shown and unhovered. Overlap checks use it so the collapsed 39px
// pill a hidden notch reports doesn't shrink the overlap area and make the notch flicker, and
// hovered panels don't artificially inflate the overlap zone.
label_map!(notch_overlap_rects, IntRect);
label_map!(dock_hovered, bool);
label_map!(notch_hovered, bool);
// Frontend says the notch is off screen (smart/peek), keep it click-through then.
label_map!(notch_hidden, bool);
// A fullscreen window covers this notch's monitor.
label_map!(notch_fullscreen, bool);
label_map!(dock_fullscreen, bool);
// Top edge hover intent: when the cursor entered the band, and whether it rested long enough.
label_map!(notch_edge_enter_ms, i64);
label_map!(notch_edge_armed, bool);
label_map!(dock_overlap, i32);
label_map!(notch_overlap, i32);
label_map!(dock_window_rects, (PhysicalPosition<i32>, PhysicalSize<u32>));
label_map!(main_window_rects, (PhysicalPosition<i32>, PhysicalSize<u32>));
// Effective CSS-pixel -> physical-pixel scale (scale_x, scale_y) reported by each webview.
// Preferred over Win32 GetDpiForWindow (`window.scale_factor()`) because WebView2 zoom,
// Windows Accessibility Text Scale, or mixed-DPI transitions can diverge from Win32 DPI.
label_map!(window_css_scales, (f64, f64));
label_map!(dock_appbar_registered, bool);
label_map!(main_appbar_registered, bool);

label_map!(dock_extra_last_ignore, i32);
label_map!(notch_extra_last_ignore, i32);
label_map!(dock_extra_last_edge_hover, i32);
label_map!(notch_extra_last_edge_hover, i32);
label_map!(dock_extra_expiry_ms, i64);
label_map!(notch_extra_expiry_ms, i64);

pub fn get_flag(map: &'static Mutex<HashMap<String, bool>>, label: &str) -> bool {
    map.lock().ok().and_then(|m| m.get(label).copied()).unwrap_or(false)
}

pub fn set_flag(map: &'static Mutex<HashMap<String, bool>>, label: &str, value: bool) {
    if let Ok(mut m) = map.lock() {
        m.insert(label.to_string(), value);
    }
}

pub fn get_overlap(map: &'static Mutex<HashMap<String, i32>>, label: &str) -> i32 {
    map.lock().ok().and_then(|m| m.get(label).copied()).unwrap_or(-1)
}

pub fn set_overlap(map: &'static Mutex<HashMap<String, i32>>, label: &str, value: i32) {
    if let Ok(mut m) = map.lock() {
        m.insert(label.to_string(), value);
    }
}

pub fn get_i32(map: &'static Mutex<HashMap<String, i32>>, label: &str, default: i32) -> i32 {
    map.lock().ok().and_then(|m| m.get(label).copied()).unwrap_or(default)
}

pub fn set_i32(map: &'static Mutex<HashMap<String, i32>>, label: &str, value: i32) {
    if let Ok(mut m) = map.lock() {
        m.insert(label.to_string(), value);
    }
}

pub fn get_i64(map: &'static Mutex<HashMap<String, i64>>, label: &str, default: i64) -> i64 {
    map.lock().ok().and_then(|m| m.get(label).copied()).unwrap_or(default)
}

pub fn set_i64(map: &'static Mutex<HashMap<String, i64>>, label: &str, value: i64) {
    if let Ok(mut m) = map.lock() {
        m.insert(label.to_string(), value);
    }
}

pub fn get_window_css_scale(label: &str, fallback: f64) -> (f64, f64) {
    window_css_scales()
        .lock()
        .ok()
        .and_then(|m| m.get(label).copied())
        .unwrap_or((fallback, fallback))
}

pub fn set_window_css_scale(label: &str, scale: (f64, f64)) {
    if let Ok(mut m) = window_css_scales().lock() {
        m.insert(label.to_string(), scale);
    }
}

pub fn clear_window_state(label: &str) {
    if let Ok(mut m) = dock_rects().lock() { m.remove(label); }
    if let Ok(mut m) = dock_overlap_rects().lock() { m.remove(label); }
    if let Ok(mut m) = dock_expanded_rects().lock() { m.remove(label); }
    if let Ok(mut m) = notch_rects().lock() { m.remove(label); }
    if let Ok(mut m) = notch_overlap_rects().lock() { m.remove(label); }
    if let Ok(mut m) = dock_hovered().lock() { m.remove(label); }
    if let Ok(mut m) = notch_hovered().lock() { m.remove(label); }
    if let Ok(mut m) = notch_hidden().lock() { m.remove(label); }
    if let Ok(mut m) = notch_fullscreen().lock() { m.remove(label); }
    if let Ok(mut m) = dock_fullscreen().lock() { m.remove(label); }
    if let Ok(mut m) = notch_edge_enter_ms().lock() { m.remove(label); }
    if let Ok(mut m) = notch_edge_armed().lock() { m.remove(label); }
    if let Ok(mut m) = dock_overlap().lock() { m.remove(label); }
    if let Ok(mut m) = notch_overlap().lock() { m.remove(label); }
    if let Ok(mut m) = dock_window_rects().lock() { m.remove(label); }
    if let Ok(mut m) = main_window_rects().lock() { m.remove(label); }
    if let Ok(mut m) = window_css_scales().lock() { m.remove(label); }
    if let Ok(mut m) = dock_appbar_registered().lock() { m.remove(label); }
    if let Ok(mut m) = main_appbar_registered().lock() { m.remove(label); }
    if let Ok(mut m) = dock_extra_last_ignore().lock() { m.remove(label); }
    if let Ok(mut m) = notch_extra_last_ignore().lock() { m.remove(label); }
    if let Ok(mut m) = dock_extra_last_edge_hover().lock() { m.remove(label); }
    if let Ok(mut m) = notch_extra_last_edge_hover().lock() { m.remove(label); }
    if let Ok(mut m) = dock_extra_expiry_ms().lock() { m.remove(label); }
    if let Ok(mut m) = notch_extra_expiry_ms().lock() { m.remove(label); }
    crate::direct_flip::clear_hidden(label);
}

pub fn dock_label_for_monitor(monitor_id: &str) -> String {
    format!("dock-{monitor_id}")
}

pub fn notch_label_for_monitor(monitor_id: &str) -> String {
    format!("main-{monitor_id}")
}

pub fn is_dock_label(label: &str) -> bool {
    label == "dock" || label.starts_with("dock-")
}

pub fn is_notch_label(label: &str) -> bool {
    label == "main" || label.starts_with("main-")
}

pub fn monitor_suffix(label: &str) -> Option<&str> {
    label.split_once('-').map(|(_, id)| id)
}

pub static MONITOR_SYNC_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

pub static MENU_IS_OPEN: AtomicBool = AtomicBool::new(false);
pub static MENU_RECT: Mutex<Option<IntRect>> = Mutex::new(None);
pub static MENU_OWNER_LABEL: Mutex<Option<String>> = Mutex::new(None);
/// The dock window with the open menu, for the mouse hook.
pub static MENU_OWNER_HWND: AtomicIsize = AtomicIsize::new(0);
pub static MENU_OPENED_MS: AtomicI64 = AtomicI64::new(0);

/// Updates dock menu open state and hit-test rect scoped to `owner_label`.
/// Closing from a window that does not own the currently open menu is ignored so
/// switching menus across monitors cannot race and dismiss the newly opened menu.
pub fn set_window_menu_state(owner_label: &str, open: bool, rect: Option<IntRect>) {
    if let Ok(mut owner) = MENU_OWNER_LABEL.lock() {
        if open {
            if owner.as_deref() != Some(owner_label) {
                MENU_OPENED_MS.store(crate::utils::get_now_ms(), Ordering::Relaxed);
            }
            *owner = Some(owner_label.to_string());
            if let Ok(mut r) = MENU_RECT.lock() {
                *r = rect;
            }
            MENU_IS_OPEN.store(true, Ordering::Relaxed);
        } else if owner.is_none() || owner.as_deref() == Some(owner_label) {
            *owner = None;
            if let Ok(mut r) = MENU_RECT.lock() {
                *r = None;
            }
            MENU_IS_OPEN.store(false, Ordering::Relaxed);
        }
    }
}

/// Returns the active menu rect only for the dock window that owns the open menu.
pub fn menu_rect_for_window(label: &str) -> Option<IntRect> {
    if !MENU_IS_OPEN.load(Ordering::Relaxed) {
        return None;
    }
    let matches_owner = MENU_OWNER_LABEL
        .lock()
        .ok()
        .is_some_and(|owner| owner.as_deref() == Some(label));
    if !matches_owner {
        return None;
    }
    MENU_RECT.lock().ok().and_then(|r| *r)
}

/// Whether a dock window has to take the mouse everywhere because of an open menu: until the menu has a place, for a
/// native menu, and for a popup with a text field, which closes on a click beside it. Beside any other menu clicks
/// go to what is under them, and the mouse hook closes the menu.
pub fn menu_holds_window(label: &str) -> bool {
    if !MENU_IS_OPEN.load(Ordering::Relaxed) {
        return false;
    }
    let is_label = |held: &Mutex<Option<String>>| held.lock().ok().and_then(|l| l.as_deref().map(|l| l == label));
    match is_label(&MENU_OWNER_LABEL) {
        None => true,
        Some(false) => false,
        Some(true) => menu_rect_for_window(label).is_none() || is_label(&KEYBOARD_FOCUS_LABEL) == Some(true),
    }
}
pub static DOCK_IS_DRAGGING: AtomicBool = AtomicBool::new(false);
pub static ICON_CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

pub static INSTALLED_APPS_CACHE: OnceLock<Mutex<Vec<AppInfo>>> = OnceLock::new();
pub static IS_SCANNING: AtomicBool = AtomicBool::new(false);

pub static BRIGHTNESS_SENDER: OnceLock<Sender<u32>> = OnceLock::new();
pub static CURRENT_BRIGHTNESS: AtomicU32 = AtomicU32::new(50);
pub static CURRENT_VOLUME: AtomicU32 = AtomicU32::new(50);
pub static LAST_BRIGHTNESS_CHANGE: AtomicI64 = AtomicI64::new(0);
pub static ANY_MEDIA_PLAYING: AtomicBool = AtomicBool::new(false);
pub static LAST_START_TOGGLE_MS: AtomicI64 = AtomicI64::new(0);
pub static OVERLAY_IN_SPLASH: AtomicBool = AtomicBool::new(false);
pub static SPLASH_FINISHED: AtomicBool = AtomicBool::new(false);

pub const OVERLAY_MODE_IDLE: u8 = 0;
pub const OVERLAY_MODE_VOLUME: u8 = 1;
pub const OVERLAY_MODE_BRIGHTNESS: u8 = 2;
pub const OVERLAY_MODE_SPLASH: u8 = 3;

pub static OVERLAY_ACTIVE_MODE: AtomicU8 = AtomicU8::new(OVERLAY_MODE_IDLE);
pub static OVERLAY_SHOW_GEN: AtomicU64 = AtomicU64::new(0);

pub fn parse_overlay_mode(mode: &str) -> u8 {
    match mode {
        "volume" => OVERLAY_MODE_VOLUME,
        "brightness" => OVERLAY_MODE_BRIGHTNESS,
        "splash" | "updating" => OVERLAY_MODE_SPLASH,
        _ => OVERLAY_MODE_IDLE,
    }
}
pub static CURRENT_FOREGROUND_FULLSCREEN: AtomicBool = AtomicBool::new(false);
pub static CURRENT_FOREGROUND_FULLSCREEN_ON_DOCK: AtomicBool = AtomicBool::new(false);
pub static CURRENT_FOREGROUND_MAXIMIZED: AtomicBool = AtomicBool::new(false);

pub static SINGLE_INSTANCE_MUTEX_HANDLE: OnceLock<isize> = OnceLock::new();
pub static SINGLE_INSTANCE_EVENT_HANDLE: OnceLock<isize> = OnceLock::new();
static SINGLE_INSTANCE_HANDLES_CLOSED: AtomicBool = AtomicBool::new(false);

pub fn close_single_instance_handles() {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::Foundation::HANDLE;
    if SINGLE_INSTANCE_HANDLES_CLOSED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    if let Some(&h) = SINGLE_INSTANCE_MUTEX_HANDLE.get() {
        if h != 0 {
            // SAFETY: `h` is the non-zero single-instance mutex `HANDLE` created at startup; `SINGLE_INSTANCE_HANDLES_CLOSED` ensures it is closed at most once.
            unsafe { let _ = CloseHandle(HANDLE(h as *mut _)); }
        }
    }
    if let Some(&h) = SINGLE_INSTANCE_EVENT_HANDLE.get() {
        if h != 0 {
            // SAFETY: `h` is the non-zero single-instance event `HANDLE` created at startup; `SINGLE_INSTANCE_HANDLES_CLOSED` ensures it is closed at most once.
            unsafe { let _ = CloseHandle(HANDLE(h as *mut _)); }
        }
    }
}

pub static DISPLAY_MONITOR_HANDLE: OnceLock<AppHandle> = OnceLock::new();
pub static LAST_DISPLAY_CHANGE_MS: AtomicI64 = AtomicI64::new(0);

/// Mixer panel bounds (x, y, w, h) in overlay CSS px, None when collapsed.
pub static VOLUME_MIXER_RECT: Mutex<Option<(f64, f64, f64, f64)>> = Mutex::new(None);

/// Exe path to friendly name (FileDescription). Cached since the mixer polls every 2s.
pub static PROCESS_NAME_CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

pub static THUMBNAIL_CACHE: OnceLock<Mutex<HashMap<isize, (String, i64)>>> = OnceLock::new();
pub static FOCUS_TIMESTAMPS: OnceLock<Mutex<HashMap<isize, i64>>> = OnceLock::new();
pub static SETTINGS_CACHE: OnceLock<Mutex<HashMap<String, serde_json::Value>>> = OnceLock::new();

/// Rect to test window overlap against: the expanded footprint, or the live rect before one is known.
pub fn dock_overlap_rect(label: &str) -> Option<IntRect> {
    dock_overlap_rects().lock().ok().and_then(|m| m.get(label).copied())
        .or_else(|| dock_rects().lock().ok().and_then(|m| m.get(label).copied()))
}

/// Rect to test notch overlap against: the resting footprint, or the live rect before one is known.
pub fn notch_overlap_rect(label: &str) -> Option<IntRect> {
    notch_overlap_rects().lock().ok().and_then(|m| m.get(label).copied())
        .or_else(|| notch_rects().lock().ok().and_then(|m| m.get(label).copied()))
}

#[cfg(test)]
mod overlay_mode_tests {
    use super::*;

    #[test]
    fn parse_overlay_mode_maps_known_modes_and_defaults_to_idle() {
        assert_eq!(parse_overlay_mode("idle"), OVERLAY_MODE_IDLE);
        assert_eq!(parse_overlay_mode("volume"), OVERLAY_MODE_VOLUME);
        assert_eq!(parse_overlay_mode("brightness"), OVERLAY_MODE_BRIGHTNESS);
        assert_eq!(parse_overlay_mode("splash"), OVERLAY_MODE_SPLASH);
        assert_eq!(parse_overlay_mode("updating"), OVERLAY_MODE_SPLASH);
        assert_eq!(parse_overlay_mode("unknown"), OVERLAY_MODE_IDLE);
        assert_eq!(parse_overlay_mode(""), OVERLAY_MODE_IDLE);
    }

    #[test]
    fn window_label_helpers_classify_primary_and_multi_monitor_windows() {
        assert!(is_dock_label("dock"));
        assert!(is_dock_label(&dock_label_for_monitor("mon2")));
        assert!(!is_dock_label("main"));
        assert!(!is_dock_label("overlay"));

        assert!(is_notch_label("main"));
        assert!(is_notch_label(&notch_label_for_monitor("mon2")));
        assert!(!is_notch_label("dock"));
        assert!(!is_notch_label("settings"));

        assert_eq!(monitor_suffix("dock"), None);
        assert_eq!(monitor_suffix("dock-mon2"), Some("mon2"));
        assert_eq!(monitor_suffix("main-mon-2"), Some("mon-2"));
    }

    #[test]
    fn close_single_instance_handles_is_idempotent() {
        close_single_instance_handles();
        close_single_instance_handles();
    }

    #[test]
    fn notch_overlap_rect_prefers_resting_footprint_and_clears_on_window_cleanup() {
        let label = "main-test-overlap-rect";
        clear_window_state(label);

        let tuple = |r: IntRect| (r.x, r.y, r.width, r.height);
        let live_shrunk = IntRect { x: 940, y: -100, width: 39, height: 29 };
        let resting = IntRect { x: 840, y: 6, width: 240, height: 36 };

        notch_rects().lock().unwrap().insert(label.to_string(), live_shrunk);
        assert_eq!(notch_overlap_rect(label).map(tuple), Some(tuple(live_shrunk)));

        notch_overlap_rects().lock().unwrap().insert(label.to_string(), resting);
        assert_eq!(notch_overlap_rect(label).map(tuple), Some(tuple(resting)));

        clear_window_state(label);
        assert!(notch_overlap_rect(label).is_none());
    }

    #[test]
    fn menu_state_is_scoped_to_owner_window_and_ignores_other_window_close() {
        let rect_a = IntRect { x: 100, y: 800, width: 200, height: 260 };
        let rect_b = IntRect { x: 400, y: 820, width: 200, height: 260 };
        let tuple = |r: IntRect| (r.x, r.y, r.width, r.height);

        // The whole window takes the mouse until the menu has a place, then only the menu does.
        assert!(!menu_holds_window("dock"));
        set_window_menu_state("dock", true, None);
        assert!(menu_holds_window("dock"));
        assert!(!menu_holds_window("dock-mon2"));

        set_window_menu_state("dock", true, Some(rect_a));
        assert!(!menu_holds_window("dock"));
        assert_eq!(menu_rect_for_window("dock").map(tuple), Some(tuple(rect_a)));
        assert!(menu_rect_for_window("dock-mon2").is_none());

        // Switching menu to another monitor transfers ownership.
        set_window_menu_state("dock-mon2", true, Some(rect_b));
        assert!(menu_rect_for_window("dock").is_none());
        assert_eq!(menu_rect_for_window("dock-mon2").map(tuple), Some(tuple(rect_b)));

        // Stale close from previous monitor must not dismiss the new monitor's menu.
        set_window_menu_state("dock", false, None);
        assert!(MENU_IS_OPEN.load(Ordering::Relaxed));
        assert_eq!(menu_rect_for_window("dock-mon2").map(tuple), Some(tuple(rect_b)));

        // Owner close clears menu state.
        set_window_menu_state("dock-mon2", false, None);
        assert!(!MENU_IS_OPEN.load(Ordering::Relaxed));
        assert!(menu_rect_for_window("dock-mon2").is_none());
    }
}
