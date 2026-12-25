use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

use crate::state::{INSTALLED_APPS_CACHE, IS_SCANNING};
use crate::types::AppInfo;

#[tauri::command]
pub fn save_pinned_apps(app: AppHandle, apps: Vec<AppInfo>) -> Result<(), String> {
    let path = app.path().app_config_dir().map_err(|e| e.to_string())?.join("pinned_apps.json");
    let content = serde_json::to_string(&apps).map_err(|e| e.to_string())?;
    crate::utils::write_json_atomic_with_backup(&path, &content).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn load_pinned_apps(app: AppHandle) -> Vec<AppInfo> {
    let cfg_dir = app.path().app_config_dir().unwrap_or_default();
    let path = cfg_dir.join("pinned_apps.json");
    let synced_marker = cfg_dir.join("taskbar_pins_synced");

    if !synced_marker.exists() {
        let imported = tauri::async_runtime::spawn_blocking(import_taskbar_pins).await.ok().flatten();
        if let Some(imported) = imported {
            if !imported.is_empty() {
                let _ = save_pinned_apps(app.clone(), imported.clone());
                let _ = std::fs::write(&synced_marker, b"1");
                return imported;
            }
        }
    }

    match crate::utils::read_json_with_fallback::<Option<Vec<AppInfo>>>(&path) {
        Ok(Some(apps)) => return apps,
        Ok(None) => {}
        Err(e) => {
            // The defaults below replace the file on the next pin change, so keep a copy of it.
            crate::diagnostics::log(&format!("Dock pins unavailable: {e}"));
            let _ = std::fs::copy(&path, path.with_extension("json.broken"));
        }
    }

    vec![
        AppInfo { name: crate::taskbar_pins::shell_app_name("Microsoft.Windows.Explorer", "File Explorer"), path: "C:\\Windows\\explorer.exe".into(), icon: None, is_running: false, hwnd: None, executable: Some("explorer.exe".into()), all_hwnds: None, args: None, aliases: None },
        AppInfo { name: "Microsoft Edge".into(), path: "msedge.exe".into(), icon: None, is_running: false, hwnd: None, executable: Some("msedge.exe".into()), all_hwnds: None, args: None, aliases: None },
        AppInfo { name: crate::taskbar_pins::shell_app_name("Microsoft.WindowsNotepad_8wekyb3d8bbwe!App", "Notepad"), path: "notepad.exe".into(), icon: None, is_running: false, hwnd: None, executable: Some("notepad.exe".into()), all_hwnds: None, args: None, aliases: None },
        AppInfo { name: "Settings".into(), path: "fern-settings".into(), icon: None, is_running: false, hwnd: None, executable: None, all_hwnds: None, args: None, aliases: None },
    ]
}

fn import_taskbar_pins() -> Option<Vec<AppInfo>> {
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
    // SAFETY: Initializes MTA COM on this blocking worker thread and balances `CoUninitialize` only when `CoInitializeEx` succeeds.
    unsafe {
        let com = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        let pins = crate::taskbar_pins::read_pins();
        if com { CoUninitialize(); }
        pins
    }
}

#[tauri::command]
pub async fn get_installed_apps() -> Vec<AppInfo> {
    let cache = INSTALLED_APPS_CACHE.get_or_init(|| std::sync::Mutex::new(Vec::new()));
    let is_empty = if let Ok(lock) = cache.lock() { lock.is_empty() } else { true };
    let stale = crate::services::is_app_scan_stale();
    if (is_empty || stale) && !IS_SCANNING.load(Ordering::Relaxed) {
        crate::services::trigger_app_scan();
    }
    // Wait for completion when cache is empty, or briefly on a stale refresh so newly installed apps appear right away (#170).
    let wait_budget = if is_empty {
        std::time::Duration::from_secs(5)
    } else {
        std::time::Duration::from_millis(800)
    };
    let start = std::time::Instant::now();
    while IS_SCANNING.load(Ordering::Relaxed) && start.elapsed() < wait_budget {
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    if let Ok(cache_lock) = cache.lock() { cache_lock.clone() } else { Vec::new() }
}

pub fn format_picked_program_name(stem: Option<&str>) -> String {
    let raw = stem.filter(|s| !s.trim().is_empty()).unwrap_or("App");
    let mut chars = raw.chars();
    match chars.next() {
        Some(first) if first.is_lowercase() => first.to_uppercase().chain(chars).collect(),
        _ => raw.to_string(),
    }
}

#[tauri::command]
pub async fn pick_program(app: AppHandle, window: tauri::Window) -> Result<Option<(String, String)>, String> {
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Choose a program")
        .add_filter("Programs", &["exe", "lnk", "bat", "cmd", "url"]);
    if let Some(parent) = app.get_webview_window(window.label()) {
        dialog = dialog.set_parent(&parent);
    }
    let Some(path) = dialog.blocking_pick_file() else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    let name = format_picked_program_name(path.file_stem().and_then(|s| s.to_str()));
    Ok(Some((name, path.to_string_lossy().into_owned())))
}
