mod flyout;
mod placement;
mod uia;
mod win32;
#[cfg(test)]
mod tests;

pub use flyout::{open_native_tray, schedule_taskbar_layout_refresh};
pub use placement::handle_flyout_location_change;
pub use uia::{list_tray_app_names, trigger_tray_app, warm_up};
pub(crate) use win32::restore_foreground;
