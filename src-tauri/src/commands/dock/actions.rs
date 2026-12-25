use tauri::AppHandle;
use windows::Win32::Foundation::HWND;

use super::super::icons::is_aumid_path;
use super::super::windows::{send_win_chord, toggle_start_menu};
use super::default_apps::{file_manager, show_in_folder_args, supports_recycle_bin_uri};
use super::launch::{launch_path, launch_path_inner, pwa_launch_target};
use super::start_tools::{start, Launch};

#[derive(serde::Serialize)]
pub struct DockDrive {
    letter: String,
    label: String,
    removable: bool,
}

#[tauri::command]
pub async fn get_drives() -> Vec<DockDrive> {
    tauri::async_runtime::spawn_blocking(get_drives_blocking).await.unwrap_or_default()
}

fn get_drives_blocking() -> Vec<DockDrive> {
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW};
    const DRIVE_REMOVABLE: u32 = 2;
    const DRIVE_FIXED: u32 = 3;
    // SAFETY: `GetLogicalDrives` takes no pointers and has no preconditions.
    let mask = unsafe { GetLogicalDrives() };
    let mut drives = Vec::new();
    for i in 0..26u32 {
        if mask & (1 << i) == 0 { continue; }
        let letter = (b'A' + i as u8) as char;
        let root: Vec<u16> = format!("{letter}:\\").encode_utf16().chain(std::iter::once(0)).collect();
        // SAFETY: `root` is a NUL-terminated UTF-16 drive root string.
        let kind = unsafe { GetDriveTypeW(PCWSTR(root.as_ptr())) };
        if kind != DRIVE_FIXED && kind != DRIVE_REMOVABLE { continue; }
        let mut name = [0u16; 64];
        // SAFETY: `root` is NUL-terminated UTF-16 and `&mut name` is a valid stack buffer passed with its slice length.
        let label = unsafe {
            GetVolumeInformationW(PCWSTR(root.as_ptr()), Some(&mut name), None, None, None, None)
                .map(|_| String::from_utf16_lossy(&name[..name.iter().position(|&c| c == 0).unwrap_or(name.len())]))
                .unwrap_or_default()
        };
        drives.push(DockDrive { letter: letter.to_string(), label, removable: kind == DRIVE_REMOVABLE });
    }
    drives
}

#[tauri::command]
pub async fn open_dock_extra(app: AppHandle, window: tauri::Window, target: String) -> Result<(), String> {
    let path = if target == "recycle" {
        "shell:RecycleBinFolder".to_string()
    } else if target.len() == 1 && target.as_bytes()[0].is_ascii_uppercase() {
        format!("{target}:\\")
    } else {
        return Err(format!("unknown dock extra: {target}"));
    };
    if crate::commands::is_start_menu_open() {
        let _ = tauri::async_runtime::spawn_blocking(crate::commands::dismiss_start_menu_if_open).await;
    }
    if let Some(file) = file_manager(&app) {
        if target != "recycle" || supports_recycle_bin_uri(&file) {
            let _ = tauri::async_runtime::spawn_blocking(move || {
                take_foreground(&window);
                start(&Launch { file, args: Some(path), elevate: false });
            })
            .await;
            return Ok(());
        }
    }
    std::process::Command::new("explorer.exe").arg(path).spawn().map(|_| ()).map_err(|e| e.to_string())
}

pub(crate) fn has_picked_file_manager(app: &AppHandle) -> bool {
    file_manager(app).is_some()
}

/// Shows a file in the file manager picked in Settings. False when none is picked, Windows File Explorer is meant then.
pub(crate) fn show_in_picked_file_manager(app: &AppHandle, target: &str) -> bool {
    let Some(file) = file_manager(app) else { return false };
    let args = Some(show_in_folder_args(&file, target));
    start(&Launch { file, args, elevate: false });
    true
}

// The dock never activates on click, so a UAC prompt requested by a background process
// can open minimized on the hidden Windows taskbar. Taking foreground first lets Windows
// present the elevation dialog on screen.
pub(super) fn take_foreground(window: &tauri::Window) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT};
    let Ok(hwnd) = window.hwnd() else { return };
    // SAFETY: Passes a valid 1-element `INPUT` slice with matching `cbSize == size_of::<INPUT>()`.
    unsafe { SendInput(&[INPUT::default()], std::mem::size_of::<INPUT>() as i32) };
    if !crate::tray_icons::restore_foreground(HWND(hwnd.0 as _)) {
        crate::diagnostics::log("launch: could not take the foreground first");
    }
}

#[tauri::command]
pub async fn open_app(app: AppHandle, window: tauri::Window, app_name: String, args: Option<String>) {
    if app_name == "start" {
        toggle_start_menu();
        return;
    }

    if app_name == "search" {
        let launcher = crate::utils::get_setting_str(&app, "fern-search-launcher");
        tauri::async_runtime::spawn_blocking(move || {
            crate::commands::dismiss_start_menu_if_open();
            crate::launchers::trigger_search_launcher(app, launcher);
        });
        return;
    }

    if app_name == "taskview" {
        tauri::async_runtime::spawn_blocking(|| {
            crate::commands::dismiss_start_menu_if_open();
            send_win_chord(windows::Win32::UI::Input::KeyboardAndMouse::VK_TAB);
        });
        return;
    }

    if app_name == "taskmgr" {
        tauri::async_runtime::spawn_blocking(move || {
            crate::commands::dismiss_start_menu_if_open();
            take_foreground(&window);
            let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
            let exe = format!("{root}\\System32\\Taskmgr.exe");
            let wide_exe: Vec<u16> = exe.encode_utf16().chain(std::iter::once(0)).collect();
            let wide_open: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
            // SAFETY: `wide_open` and `wide_exe` are NUL-terminated UTF-16 strings with null optional parameters.
            let res = unsafe {
                windows::Win32::UI::Shell::ShellExecuteW(
                    None,
                    windows::core::PCWSTR(wide_open.as_ptr()),
                    windows::core::PCWSTR(wide_exe.as_ptr()),
                    None,
                    None,
                    windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL,
                )
            };
            if res.0 as usize <= 32 {
                crate::diagnostics::log(&format!("task manager failed to start: error {}", res.0 as usize));
            }
        });
        return;
    }

    if app_name == "fern-settings" {
        if crate::commands::is_start_menu_open() {
            let _ = tauri::async_runtime::spawn_blocking(crate::commands::dismiss_start_menu_if_open).await;
        }
        crate::on_demand_windows::open(&app, crate::on_demand_windows::SETTINGS);
        return;
    }

    if app_name == "fern-calendar" {
        if crate::commands::is_start_menu_open() {
            let _ = tauri::async_runtime::spawn_blocking(crate::commands::dismiss_start_menu_if_open).await;
        }
        crate::on_demand_windows::open(&app, crate::on_demand_windows::CALENDAR);
        return;
    }

    tauri::async_runtime::spawn_blocking(move || {
        crate::commands::dismiss_start_menu_if_open();
        take_foreground(&window);
        launch_path(&app_name, args.as_deref());
    });
}

/// Starts another instance of an app. Running PWAs go through their Start Menu
/// shortcut so the new window belongs to the web app.
#[tauri::command]
pub async fn launch_new_instance(window: tauri::Window, app_path: String, app_name: Option<String>, args: Option<String>) {
    tauri::async_runtime::spawn_blocking(move || {
        if app_path == "start" || app_path == "fern-settings" || app_path == "fern-calendar" {
            return;
        }
        take_foreground(&window);
        let target = pwa_launch_target(&app_path, app_name.as_deref()).unwrap_or(app_path);
        launch_path(&target, args.as_deref());
    });
}

/// Starts an app with administrator privileges via Windows UAC (`runas`).
#[tauri::command]
pub async fn launch_as_admin(window: tauri::Window, app_path: String, app_name: Option<String>, args: Option<String>) {
    tauri::async_runtime::spawn_blocking(move || {
        if app_path == "start" || app_path == "fern-settings" || app_path == "fern-calendar" {
            return;
        }
        crate::commands::dismiss_start_menu_if_open();
        take_foreground(&window);
        let target = pwa_launch_target(&app_path, app_name.as_deref()).unwrap_or(app_path);
        launch_path_inner(&target, args.as_deref(), true);
    });
}

fn process_exe_from_hwnd(hwnd_raw: isize) -> Option<String> {
    use windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;

    let hwnd = HWND(hwnd_raw as *mut _);
    if hwnd.is_invalid() {
        return None;
    }
    let mut pid = 0u32;
    // SAFETY: `hwnd` is non-null and `&mut pid` is a valid out-parameter.
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
    }
    crate::utils::query_process_image_path(pid)
}

pub(crate) fn resolve_file_location_path(app_path: &str, hwnd: Option<isize>) -> Option<String> {
    let trimmed = app_path.trim().trim_matches('"');
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("start")
        || trimmed.eq_ignore_ascii_case("fern-settings")
        || trimmed.eq_ignore_ascii_case("fern-calendar")
    {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("shell:") || is_aumid_path(trimmed) {
        if let Some(h) = hwnd {
            if let Some(live) = process_exe_from_hwnd(h) {
                if std::path::Path::new(&live).exists() {
                    return Some(live);
                }
            }
        }
        return None;
    }

    let mut candidate = trimmed.to_string();
    if !candidate.contains('\\') && !candidate.contains('/') {
        if let Some(resolved) = crate::utils::resolve_executable_path(&candidate) {
            candidate = resolved;
        }
    }

    if candidate.to_ascii_lowercase().ends_with(".lnk") && std::path::Path::new(&candidate).exists() {
        let _com = crate::utils::ComGuard::sta();
        if let Some((target, _)) = crate::utils::resolve_shortcut(&candidate) {
            let resolved = crate::utils::moved_squirrel_exe(&target).unwrap_or(target);
            if std::path::Path::new(&resolved).exists() {
                return Some(resolved);
            }
        }
        return Some(candidate);
    }

    if let Some(moved) = crate::utils::moved_squirrel_exe(&candidate) {
        candidate = moved;
    }

    if std::path::Path::new(&candidate).exists() {
        return Some(candidate);
    }

    if let Some(h) = hwnd {
        if let Some(live) = process_exe_from_hwnd(h) {
            if std::path::Path::new(&live).exists() {
                return Some(live);
            }
        }
    }

    None
}

/// Opens the file manager with the app's executable (or shortcut target) selected.
#[tauri::command]
pub async fn open_file_location(app: AppHandle, window: tauri::Window, app_path: String, hwnd: Option<isize>) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(target) = resolve_file_location_path(&app_path, hwnd) else {
            return false;
        };
        crate::commands::dismiss_start_menu_if_open();
        if file_manager(&app).is_some() {
            take_foreground(&window);
        }
        if show_in_picked_file_manager(&app, &target) {
            return true;
        }
        use std::os::windows::process::CommandExt;
        let sanitized = target.replace('"', "");
        std::process::Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{}\"", sanitized))
            .spawn()
            .is_ok()
    })
    .await
    .unwrap_or(false)
}
