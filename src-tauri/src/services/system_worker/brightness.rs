use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager};
use wmi::{COMLibrary, WMIConnection};
use crate::types::{BrightnessChangeEvent, WmiMonitorBrightness};
use crate::state::{CURRENT_BRIGHTNESS, LAST_BRIGHTNESS_CHANGE};
use crate::utils::get_now_ms;

pub(super) fn spawn_brightness_worker(handle_brightness: AppHandle) {
    std::thread::spawn(move || {
        let com_lib = match COMLibrary::new() { Ok(lib) => lib, Err(_) => return };
        let wmi_con = match WMIConnection::with_namespace_path("root\\WMI", com_lib) { Ok(con) => con, Err(_) => return };
        let first = wmi_con.query::<WmiMonitorBrightness>();
        let supported = first.as_ref().map(|r| !r.is_empty()).unwrap_or(false);
        let poll = if supported { 5000 } else { 30_000 };
        let saved_brightness = if supported { None } else {
            handle_brightness.path().app_config_dir().ok()
                .and_then(|d| std::fs::read_to_string(d.join("last_brightness.txt")).ok())
                .and_then(|t| t.trim().parse::<u32>().ok())
                .map(|v| v.min(100))
        };
        let initial_brightness = match first.ok().and_then(|res| res.first().map(|b| b.current_brightness as u32)) { Some(v) => v, None => saved_brightness.unwrap_or(50) };
        CURRENT_BRIGHTNESS.store(initial_brightness, Ordering::Relaxed);
        let _ = handle_brightness.emit("brightness-sync", BrightnessChangeEvent { brightness: initial_brightness });
        loop {
            if get_now_ms() - LAST_BRIGHTNESS_CHANGE.load(Ordering::Relaxed) < 2000 { std::thread::sleep(std::time::Duration::from_millis(500)); continue; }
            if let Ok(results) = wmi_con.query::<WmiMonitorBrightness>() {
                if let Some(b) = results.first() {
                    let brightness = b.current_brightness as u32;
                    if brightness != CURRENT_BRIGHTNESS.load(Ordering::Relaxed) {
                        CURRENT_BRIGHTNESS.store(brightness, Ordering::Relaxed);
                        let _ = handle_brightness.emit("brightness-change", BrightnessChangeEvent { brightness });
                    }
                }
            }
            std::thread::sleep(crate::memory_saver::poll_interval(std::time::Duration::from_millis(poll)));
        }
    });
}
