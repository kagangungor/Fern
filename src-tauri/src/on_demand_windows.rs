//! Settings and Calendar only exist while they are open: each is built on demand and destroyed on
//! close, so its WebView2 renderer doesn't sit in memory unused. Closing one any other way (Alt+F4)
//! also destroys it, since nothing prevents the default close.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, Theme, WebviewWindow};
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_USE_IMMERSIVE_DARK_MODE};

pub const SETTINGS: &str = "settings";
pub const CALENDAR: &str = "calendar";

fn is_light_hex_color(hex: &str) -> bool {
    let raw = hex.trim().trim_start_matches('#');
    let expanded = match raw.len() {
        3 => raw.chars().flat_map(|c| [c, c]).collect::<String>(),
        6 => raw.to_string(),
        _ => return false,
    };
    let (Ok(r), Ok(g), Ok(b)) = (
        u8::from_str_radix(&expanded[0..2], 16),
        u8::from_str_radix(&expanded[2..4], 16),
        u8::from_str_radix(&expanded[4..6], 16),
    ) else {
        return false;
    };
    let linear = |v: u8| {
        let c = f64::from(v) / 255.0;
        if c <= 0.03928 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
    };
    let luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    luminance > 0.4
}

pub(crate) fn preferred_window_theme(theme_mode: Option<&str>, custom_color: Option<&str>) -> Option<Theme> {
    match theme_mode.map(str::trim) {
        Some(mode) if mode.eq_ignore_ascii_case("light") => Some(Theme::Light),
        Some(mode) if mode.eq_ignore_ascii_case("auto") => None,
        Some(mode) if mode.eq_ignore_ascii_case("custom") => {
            if custom_color.is_some_and(is_light_hex_color) {
                Some(Theme::Light)
            } else {
                Some(Theme::Dark)
            }
        }
        _ => Some(Theme::Dark),
    }
}

pub(crate) fn configured_window_theme(app: &AppHandle) -> Option<Theme> {
    let mode = crate::utils::get_setting_str(app, "fern-theme-mode");
    let custom_color = crate::utils::get_setting_str(app, "fern-theme-color");
    preferred_window_theme(mode.as_deref(), custom_color.as_deref())
}

fn immersive_dark_mode_value(theme: Option<Theme>) -> Option<i32> {
    match theme {
        Some(Theme::Light) => Some(0),
        Some(Theme::Dark) => Some(1),
        _ => None,
    }
}

static SETTINGS_CREATING: AtomicBool = AtomicBool::new(false);
static CALENDAR_CREATING: AtomicBool = AtomicBool::new(false);
static WAITING_FOR_PAINT: Mutex<Option<HashSet<&'static str>>> = Mutex::new(None);
const PAINT_WAIT: std::time::Duration = std::time::Duration::from_millis(2500);

fn take_waiting(label: &str) -> bool {
    let Ok(mut guard) = WAITING_FOR_PAINT.lock() else { return false };
    guard.as_mut().is_some_and(|set| set.remove(label))
}

fn start_waiting(label: &'static str) {
    if let Ok(mut guard) = WAITING_FOR_PAINT.lock() {
        guard.get_or_insert_with(HashSet::new).insert(label);
    }
}


fn creating_flag(label: &str) -> Option<&'static AtomicBool> {
    match label {
        SETTINGS => Some(&SETTINGS_CREATING),
        CALENDAR => Some(&CALENDAR_CREATING),
        _ => None,
    }
}

struct Navigation {
    /// The current settings page has its `settings-navigate` listener in place.
    listening: bool,
    /// A page requested before that, handed over by `take_settings_page`.
    pending: Option<String>,
}

static NAVIGATION: Mutex<Navigation> = Mutex::new(Navigation { listening: false, pending: None });

/// Windows turns acrylic into a solid color while the window is inactive. The glass styles use the
/// dock's live blur instead, which stays.
fn apply_live_glass(window: &WebviewWindow) -> bool {
    let style = crate::utils::get_setting_str(window.app_handle(), "fern-theme-style");
    matches!(style.as_deref(), Some("frosted" | "liquid"))
        && window.hwnd().is_ok_and(|hwnd| crate::live_glass::cover(window.label(), hwnd))
}

fn apply_window_backdrop(window: &WebviewWindow, theme: Option<Theme>) {
    let _ = window.set_theme(theme);
    if apply_live_glass(window) {
        let _ = window_vibrancy::clear_acrylic(window);
    } else {
        crate::live_glass::detach(window.label());
        let _ = window_vibrancy::apply_acrylic(window, Some((10, 10, 15, 20)));
    }
    if let (Some(dark_mode), Ok(hwnd)) = (immersive_dark_mode_value(theme), window.hwnd()) {
        // SAFETY: `hwnd` is owned by this window and `dark_mode` is a stack-owned `i32` matching `size_of::<i32>()`.
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                (&dark_mode as *const i32).cast(),
                std::mem::size_of::<i32>() as u32,
            );
        }
    }
}

fn apply_backdrops_once(app: &AppHandle) {
    let theme = configured_window_theme(app);
    for label in [SETTINGS, CALENDAR] {
        if let Some(window) = app.get_webview_window(label) {
            let target = window.clone();
            let _ = window.run_on_main_thread(move || {
                apply_window_backdrop(&target, theme);
            });
        }
    }
    if let Some(launcher) = app.get_webview_window("launcher") {
        let _ = launcher.set_theme(theme);
    }
}

/// Immediately syncs Tauri window theme and DWM backdrop on any open Settings/Calendar/Launcher window.
pub fn sync_window_themes(app: &AppHandle) {
    apply_backdrops_once(app);
}

/// Re-applies DWM Acrylic + dark-mode frame attributes to any open Settings/Calendar window.
/// Needed after taskbar state broadcasts (`ABM_SETSTATE` / `WM_SETTINGCHANGE "TraySettings"`),
/// which can cause Windows 11 DWM to drop legacy Acrylic onto a lighter solid fallback surface.
pub fn refresh_backdrops(app: &AppHandle) {
    apply_backdrops_once(app);
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        if !crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
            apply_backdrops_once(&handle);
        }
    });
}

/// Runs `f` with the window, creating the window first if needed. If a creation is already under way
/// `f` is dropped, so it should only do what the first caller's closure does as well.
fn with_window<F>(app: &AppHandle, label: &'static str, f: F)
where
    F: FnOnce(&WebviewWindow) + Send + 'static,
{
    if let Some(window) = app.get_webview_window(label) {
        f(&window);
        return;
    }
    let Some(creating) = creating_flag(label) else { return };
    if creating.swap(true, Ordering::SeqCst) {
        return;
    }

    let app = app.clone();
    // Building a webview from a sync command or event handler deadlocks on Windows, and those are
    // where the callers run. So build off the main thread.
    tauri::async_runtime::spawn(async move {
        let built = build(&app, label);
        creating.store(false, Ordering::SeqCst);
        match built {
            Ok(window) => {
                let target = window.clone();
                let theme = configured_window_theme(&app);
                // SetWindowSubclass only works on the thread that owns the window.
                let scheduled = window.run_on_main_thread(move || {
                    apply_window_backdrop(&target, theme);
                    if let Ok(hwnd) = target.hwnd() {
                        crate::active_look::keep_active_look(hwnd);
                    }
                    let _ = target.center();
                });
                if let Err(e) = scheduled {
                    crate::diagnostics::log(&format!("{label} window setup failed: {e}"));
                }
                start_waiting(label);
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(PAINT_WAIT).await;
                    if take_waiting(label) {
                        crate::commands::bring_window_to_front(&handle, label);
                    }
                });
            }
            Err(e) => crate::diagnostics::log(&format!("{label} window creation failed: {e}")),
        }
    });
}

fn build(app: &AppHandle, label: &str) -> Result<WebviewWindow, String> {
    let config = app.config().app.windows.iter()
        .find(|c| c.label == label)
        .ok_or_else(|| format!("{label} window is missing from tauri.conf.json"))?;
    if label == SETTINGS {
        if let Ok(mut nav) = NAVIGATION.lock() {
            nav.listening = false;
        }
    }
    let theme = configured_window_theme(app);
    let window = tauri::WebviewWindowBuilder::from_config(app, config)
        .map_err(|e| e.to_string())?
        .theme(theme)
        .background_color(tauri::window::Color(10, 10, 15, 0))
        .build()
        .map_err(|e| e.to_string())?;
    // Covers every way of closing, Alt+F4 included.
    let win = window.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = win.hide();
            let _ = win.destroy();
            let _ = win.emit("windows-changed", ());
        }
        if matches!(event, tauri::WindowEvent::Destroyed) {
            crate::live_glass::detach(win.label());
            crate::memory_saver::trim_soon();
            let _ = win.emit("windows-changed", ());
        }
    });
    crate::services::watch_webview_process(app, &window);
    Ok(window)
}

pub fn open(app: &AppHandle, label: &'static str) {
    let handle = app.clone();
    with_window(app, label, move |_| {
        crate::commands::bring_window_to_front(&handle, label);
        let _ = handle.emit("windows-changed", ());
    });
}

/// Opens Settings on `page`. A window created by this call has no listener yet, so the page is kept
/// until the frontend collects it with `take_settings_page`.
pub fn open_settings_page(app: &AppHandle, page: String) {
    if let Ok(mut nav) = NAVIGATION.lock() {
        if nav.listening && app.get_webview_window(SETTINGS).is_some() {
            let _ = app.emit_to(SETTINGS, "settings-navigate", page);
        } else {
            nav.pending = Some(page);
        }
    }
    open(app, SETTINGS);
}

pub fn take_settings_page() -> Option<String> {
    let mut nav = NAVIGATION.lock().ok()?;
    nav.listening = true;
    nav.pending.take()
}

pub fn close(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.hide();
        let _ = window.destroy();
        let _ = app.emit("windows-changed", ());
    }
}

pub fn close_all(app: &AppHandle) {
    close(app, SETTINGS);
    close(app, CALENDAR);
}

/// True while the on-demand Settings window is open or being created.
pub fn is_settings_open(app: &AppHandle) -> bool {
    SETTINGS_CREATING.load(Ordering::Relaxed) || app.get_webview_window(SETTINGS).is_some()
}

#[tauri::command]
pub fn on_demand_window_ready(app: AppHandle, window: tauri::Window) {
    if take_waiting(window.label()) {
        crate::commands::bring_window_to_front(&app, window.label());
        let _ = app.emit("windows-changed", ());
    }
}

#[cfg(test)]
mod tests {
    use super::{immersive_dark_mode_value, preferred_window_theme};
    use tauri::Theme;

    #[test]
    fn preferred_window_theme_locks_dark_or_light_and_follows_os_only_in_auto() {
        assert_eq!(preferred_window_theme(None, None), Some(Theme::Dark));
        assert_eq!(preferred_window_theme(Some("dark"), None), Some(Theme::Dark));
        assert_eq!(preferred_window_theme(Some("system"), None), Some(Theme::Dark));
        assert_eq!(preferred_window_theme(Some("adaptive"), None), Some(Theme::Dark));
        assert_eq!(preferred_window_theme(Some("light"), None), Some(Theme::Light));
        assert_eq!(preferred_window_theme(Some(" light "), None), Some(Theme::Light));
        assert_eq!(preferred_window_theme(Some("auto"), None), None);
        assert_eq!(preferred_window_theme(Some("custom"), Some("#161618")), Some(Theme::Dark));
        assert_eq!(preferred_window_theme(Some("custom"), Some("#f5f2f0")), Some(Theme::Light));
        assert_eq!(immersive_dark_mode_value(Some(Theme::Dark)), Some(1));
        assert_eq!(immersive_dark_mode_value(Some(Theme::Light)), Some(0));
        assert_eq!(immersive_dark_mode_value(None), None);
    }
}
