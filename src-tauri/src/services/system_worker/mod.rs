mod brightness;
mod geometry;
mod media;
mod visibility;
#[cfg(test)]
mod tests;

use std::sync::mpsc::{channel, Sender};
use tauri::AppHandle;
use crate::types::SystemCommand;

pub use media::{MEDIA_REFRESH, SELECTED_MEDIA_SOURCE};

pub fn setup_system_worker(app_handle: AppHandle) -> Sender<SystemCommand> {
    let (tx, rx) = channel::<SystemCommand>();
    media::spawn_media_audio_worker(app_handle.clone(), rx);
    brightness::spawn_brightness_worker(app_handle.clone());
    visibility::spawn_visibility_worker(app_handle, tx.clone());
    tx
}
