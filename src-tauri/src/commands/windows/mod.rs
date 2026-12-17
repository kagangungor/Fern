mod focus;
mod lifecycle;
mod start_menu;
mod thumbnails;
#[cfg(test)]
mod tests;

pub use focus::*;
pub use lifecycle::*;
pub use start_menu::*;
pub use thumbnails::*;

pub(crate) use start_menu::{dismiss_start_menu_if_open, is_start_menu_window};
pub(super) use start_menu::toggle_start_menu;
#[cfg(test)]
pub(super) use focus::on_screen_restore_rect;
#[cfg(test)]
pub(crate) use thumbnails::thumbar_command_wparam;
