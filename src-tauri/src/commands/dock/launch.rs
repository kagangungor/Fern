use crate::state::INSTALLED_APPS_CACHE;
use crate::types::AppInfo;

use super::super::icons::{
    extract_arg, find_aumid_by_family, is_aumid_path, is_browser_host_process,
    package_family_from_windows_apps_path, shell_parsing_name_for_aumid,
};

fn get_uwp_launch_cmd(exe_path: &str) -> Option<String> {
    let path = std::path::Path::new(exe_path);
    let mut is_windows_apps = false;
    let mut package_folder = String::new();
    
    for component in path.components() {
        if let std::path::Component::Normal(s) = component {
            let s_str = s.to_string_lossy();
            if is_windows_apps {
                package_folder = s_str.to_string();
                break;
            }
            if s_str.eq_ignore_ascii_case("WindowsApps") {
                is_windows_apps = true;
            }
        }
    }
    
    if !package_folder.is_empty() {
        // package_folder format: PackageName_Version_Architecture__PublisherId
        // We want: PackageName_PublisherId!App
        if let Some(publisher_idx) = package_folder.rfind("__") {
            let publisher_id = &package_folder[publisher_idx + 2..];
            if let Some(first_underscore) = package_folder.find('_') {
                let package_name = &package_folder[..first_underscore];
                return Some(format!("shell:AppsFolder\\{}_{}!App", package_name, publisher_id));
            }
        }
    }
    None
}

/// Finds the Start Menu shortcut for a running PWA (same title, same browser).
pub(in crate::commands) fn pwa_launch_target(path: &str, name: Option<&str>) -> Option<String> {
    let name = name?.trim();
    if name.is_empty() || !is_browser_host_process(path) {
        return None;
    }
    let host_exe = std::path::Path::new(path).file_name()?.to_str()?.to_lowercase();
    let apps = INSTALLED_APPS_CACHE.get()?.lock().ok()?;
    apps.iter()
        .find(|app| is_pwa_shortcut_for(app, name, &host_exe))
        .map(|app| app.path.clone())
}

pub(in crate::commands) fn is_pwa_shortcut_for(app: &AppInfo, name: &str, host_exe: &str) -> bool {
    app.name.eq_ignore_ascii_case(name)
        && app.executable.as_deref().is_some_and(|exe| exe.eq_ignore_ascii_case(host_exe))
}

fn pe_subsystem(path: &str) -> Option<u16> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path).ok()?;
    let mut dos = [0u8; 64];
    file.read_exact(&mut dos).ok()?;
    let pe_offset = u32::from_le_bytes(dos[60..64].try_into().ok()?) as u64;
    file.seek(SeekFrom::Start(pe_offset)).ok()?;
    let mut header = [0u8; 24 + 70];
    file.read_exact(&mut header).ok()?;
    if &header[..4] != b"PE\0\0" {
        return None;
    }
    Some(u16::from_le_bytes([header[24 + 68], header[24 + 69]]))
}

fn gui_launcher_for(path: &str) -> Option<String> {
    let exe = std::path::Path::new(path);
    if pe_subsystem(path)? != 3 {
        return None;
    }
    let stem = exe.file_stem()?.to_str()?;
    let twin = exe.parent()?.join(format!("run{}.exe", stem));
    let twin_str = twin.to_str()?;
    (twin.exists() && pe_subsystem(twin_str) == Some(2)).then(|| twin_str.to_string())
}

/// ShellExecuteW can't resolve some shell:AppsFolder ids; explorer.exe can.
fn open_with_explorer(target: &str) {
    use std::os::windows::process::CommandExt;
    let _ = std::process::Command::new("explorer.exe")
        .arg(target)
        .creation_flags(0x0800_0000)
        .spawn();
}

/// A browser started with --app-id gets the browser's taskbar identity;
/// launching the web app's own shortcut keeps its taskbar icon and identity.
fn web_app_shortcut(path: &str, args: Option<&str>) -> Option<String> {
    if !is_browser_host_process(path) {
        return None;
    }
    let args = args?;
    let app_id = extract_arg(args, "--app-id=")?;
    let profile = extract_arg(args, "--profile-directory=");
    crate::taskbar_pins::shortcut_for_web_app(&app_id, profile.as_deref())
}

/// Resolves a direct executable alias for packaged apps whose AUMID does not accept `runas`.
fn elevated_uwp_exe_override(path: &str) -> Option<String> {
    let lower = path.to_ascii_lowercase();
    if lower.contains("microsoft.windowsterminal") || lower.ends_with("\\windowsterminal.exe") {
        let local_app_data = std::env::var("LOCALAPPDATA").ok()?;
        let wt = std::path::PathBuf::from(local_app_data)
            .join("Microsoft")
            .join("WindowsApps")
            .join("wt.exe");
        if wt.exists() {
            return wt.to_str().map(|s| s.to_string());
        }
    }
    None
}

/// Opens a path, shortcut or shell app id through the shell.
pub(super) fn launch_path(path: &str, args: Option<&str>) {
    launch_path_inner(path, args, false);
}

pub(super) fn launch_path_inner(path: &str, args: Option<&str>, elevate: bool) {
    // ShellExecuteW and IShellFolder (find_aumid_by_family) require STA COM on worker threads.
    let _com = crate::utils::ComGuard::sta();
    if let Some(lnk) = web_app_shortcut(path, args) {
        return launch_path_inner(&lnk, None, elevate);
    }
    if elevate {
        if let Some(exe_override) = elevated_uwp_exe_override(path) {
            return launch_path_inner(&exe_override, args, true);
        }
    }
    const SE_ERR_ACCESSDENIED: usize = 5;
    // SAFETY: `_com` initializes STA COM on this thread, and every `PCWSTR` passed to `ShellExecuteW` points to a live NUL-terminated UTF-16 `Vec<u16>` or null.
    unsafe {
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let verb_str = if elevate { "runas" } else { "open" };
        let wide_verb: Vec<u16> = verb_str.encode_utf16().chain(std::iter::once(0)).collect();
        let wide_open: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();

        // Shortcuts and shell app ids go through the shell so args and package identity survive.
        let shell_target = if path.to_lowercase().ends_with(".lnk") {
            Some(path.to_string())
        } else if is_aumid_path(path) {
            let target = shell_parsing_name_for_aumid(path);
            (!target.is_empty()).then_some(target)
        } else {
            None
        };

        if let Some(target) = shell_target {
            let wide_target: Vec<u16> = target.encode_utf16().chain(std::iter::once(0)).collect();
            let res = ShellExecuteW(
                None,
                windows::core::PCWSTR(wide_verb.as_ptr()),
                windows::core::PCWSTR(wide_target.as_ptr()),
                None,
                None,
                SW_SHOWNORMAL,
            );
            let code = res.0 as usize;
            if code <= 32 {
                if elevate && code == SE_ERR_ACCESSDENIED {
                    return;
                }
                let msg = format!(
                    "launch_path: failed to {} {} (error {})",
                    verb_str, target, code
                );
                eprintln!("{msg}");
                crate::diagnostics::log(&msg);
                if target.starts_with("shell:AppsFolder\\") {
                    if elevate {
                        let fallback = ShellExecuteW(
                            None,
                            windows::core::PCWSTR(wide_open.as_ptr()),
                            windows::core::PCWSTR(wide_target.as_ptr()),
                            None,
                            None,
                            SW_SHOWNORMAL,
                        );
                        if fallback.0 as usize <= 32 {
                            open_with_explorer(&target);
                        }
                    } else {
                        open_with_explorer(&target);
                    }
                }
            }
            return;
        }

        if let Some(derived_cmd) = get_uwp_launch_cmd(path) {
            let exact = package_family_from_windows_apps_path(path)
                .and_then(|family| find_aumid_by_family(&family))
                .map(|id| format!("shell:AppsFolder\\{}", id.trim_start_matches("shell:AppsFolder\\")));
            let uwp_cmd = exact.clone().unwrap_or(derived_cmd);
            let wide_cmd: Vec<u16> = uwp_cmd.encode_utf16().chain(std::iter::once(0)).collect();

            let res = ShellExecuteW(
                None,
                windows::core::PCWSTR(wide_verb.as_ptr()),
                windows::core::PCWSTR(wide_cmd.as_ptr()),
                None,
                None,
                SW_SHOWNORMAL,
            );

            let code = res.0 as usize;
            if code <= 32 {
                if elevate && code == SE_ERR_ACCESSDENIED {
                    return;
                }
                let msg = format!(
                    "launch_path: failed to {} UWP app {} (error {})",
                    verb_str, uwp_cmd, code
                );
                eprintln!("{msg}");
                crate::diagnostics::log(&msg);
                if uwp_cmd.starts_with("shell:AppsFolder\\") {
                    if elevate {
                        let fallback = ShellExecuteW(
                            None,
                            windows::core::PCWSTR(wide_open.as_ptr()),
                            windows::core::PCWSTR(wide_cmd.as_ptr()),
                            None,
                            None,
                            SW_SHOWNORMAL,
                        );
                        if fallback.0 as usize <= 32 {
                            open_with_explorer(&uwp_cmd);
                        }
                    } else {
                        open_with_explorer(&uwp_cmd);
                    }
                }
            }
            return;
        }

        use std::path::Path;
        let mut final_path = path.to_string();

        if let Some(moved) = crate::utils::moved_squirrel_exe(&final_path) {
            final_path = moved;
        }

        if let Some(twin) = gui_launcher_for(&final_path) {
            final_path = twin;
        }

        let wide_path: Vec<u16> = final_path.encode_utf16().chain(std::iter::once(0)).collect();
        let wide_args: Option<Vec<u16>> = args
            .filter(|a| !a.trim().is_empty())
            .map(|a| a.encode_utf16().chain(std::iter::once(0)).collect());
        let wide_dir: Option<Vec<u16>> = Path::new(&final_path)
            .parent()
            .filter(|d| d.is_dir())
            .map(|d| d.to_string_lossy().encode_utf16().chain(std::iter::once(0)).collect());

        let res = ShellExecuteW(
            None,
            windows::core::PCWSTR(wide_verb.as_ptr()),
            windows::core::PCWSTR(wide_path.as_ptr()),
            wide_args.as_ref().map_or(windows::core::PCWSTR::null(), |a| windows::core::PCWSTR(a.as_ptr())),
            wide_dir.as_ref().map_or(windows::core::PCWSTR::null(), |d| windows::core::PCWSTR(d.as_ptr())),
            SW_SHOWNORMAL,
        );

        let code = res.0 as usize;
        if code <= 32 && !(elevate && code == SE_ERR_ACCESSDENIED) {
            let msg = format!(
                "launch_path: failed to {} app {} (error {})",
                verb_str, final_path, code
            );
            eprintln!("{msg}");
            crate::diagnostics::log(&msg);
        }
    }
}
