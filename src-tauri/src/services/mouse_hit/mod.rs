mod capture;
mod extra_monitors;
mod hit_test;
mod hook;
mod probes;
mod state;
#[cfg(test)]
mod tests;

pub use hook::{set_mouse_hook_paused, setup_mouse_hook};
pub use state::{mark_overlay_click_through, mouse_worker_report, now_ms, request_cursor_recheck};

pub(super) use capture::{
    apply_capture_ui_state, is_capture_ui_present, CAPTURE_LAST_SCAN_MS, CAPTURE_RECHECK,
    CAPTURE_UI_ACTIVE,
};
pub(super) use probes::monitor_rect_for_hwnd;
pub(super) use state::{MH_LAST_DOCK_IGNORE, MH_LAST_MAIN_IGNORE, MH_LAST_OV_IGNORE};
