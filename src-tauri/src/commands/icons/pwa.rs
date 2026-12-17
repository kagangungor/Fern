use windows::Win32::Foundation::HWND;

use crate::utils::*;

pub(in crate::commands) fn extract_arg(args: &str, key: &str) -> Option<String> {
    let idx = args.find(key)?;
    let rest = &args[idx + key.len()..];
    let value = if let Some(stripped) = rest.strip_prefix('"') {
        stripped.split('"').next().unwrap_or("")
    } else {
        rest.split_whitespace().next().unwrap_or("")
    };
    let value = value.trim().trim_matches('"');
    if value.is_empty() { None } else { Some(value.to_string()) }
}

/// Normalizes an AppsFolder entry or AUMID into a shell parsing name.
pub(crate) fn shell_parsing_name_for_aumid(path: &str) -> String {
    let p = path.trim().trim_matches('"');
    if p.is_empty() {
        return String::new();
    }
    let lower = p.to_ascii_lowercase();
    if lower.starts_with("shell:appsfolder\\") {
        let rest = &p["shell:AppsFolder\\".len()..];
        if rest.is_empty() {
            return String::new();
        }
        return format!("shell:AppsFolder\\{}", rest);
    }
    if p.starts_with("::") || lower.starts_with("shell:") {
        return p.to_string();
    }
    format!("shell:AppsFolder\\{}", p)
}

/// True for shell app ids (PackageFamily!App, {GUID}\..., ::{CLSID}\..., etc.), not file paths.
pub fn is_aumid_path(path: &str) -> bool {
    let p = path.trim().trim_matches('"');
    if p.is_empty() || p.len() < 3 { return false; }
    if p.to_lowercase().starts_with("shell:appsfolder\\") { return true; }
    if p.starts_with("::{") { return true; }
    if p.starts_with('{') && p.contains("}\\") { return true; }
    if p.contains('\\') || p.contains('/') { return false; }
    // Some installers (e.g. CapCut) register dot-flattened path AppIDs in AppsFolder like
    // `c:.users.user.appdata.local.capcut.apps.9.7.0.4153.capcut.exe`.
    let bytes = p.as_bytes();
    if bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'.' {
        return true;
    }
    if p.contains(':') { return false; }
    if p.to_lowercase().ends_with(".exe") { return false; }
    if !p.contains('.') && !p.contains('!') { return false; }
    if std::path::Path::new(p).exists() { return false; }
    true
}

pub(crate) fn is_browser_host_process(path: &str) -> bool {
    let p = path.to_lowercase();
    p.contains("msedge.exe")
        || p.contains("msedge_proxy.exe")
        || p.contains("chrome.exe")
        || p.contains("chrome_proxy.exe")
        || p.contains("brave.exe")
        || p.contains("vivaldi.exe")
        || p.contains("firefox.exe")
}

pub(in crate::commands) fn browser_window_profile(hwnd: HWND, path: &str) -> Option<crate::utils::BrowserProfile> {
    if !is_browser_host_process(path) {
        return None;
    }
    crate::utils::get_window_app_user_model_id(hwnd)
        .filter(|id| !is_browser_pwa_aumid(id))?;
    crate::utils::get_window_browser_profile(hwnd)
}

pub(super) fn icon_from_resource(location: &str) -> Option<String> {
    use windows::Win32::UI::Shell::ExtractIconExW;
    use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, HICON};

    let (file, index) = match location.rsplit_once(',') {
        Some((f, idx)) => match idx.trim().parse::<i32>() {
            Ok(n) => (f.trim(), n),
            Err(_) => (location.trim(), 0),
        },
        None => (location.trim(), 0),
    };
    let file = crate::taskbar_pins::expand_env(file.trim_matches('"'));
    if file.is_empty() || !std::path::Path::new(&file).exists() {
        return None;
    }
    let wide: Vec<u16> = file.encode_utf16().chain(std::iter::once(0)).collect();
    let mut large = HICON::default();
    // SAFETY: `wide` is NUL-terminated UTF-16 and `&mut large` is a valid stack `HICON` out-parameter.
    let count = unsafe { ExtractIconExW(windows::core::PCWSTR(wide.as_ptr()), index, Some(&mut large), None, 1) };
    if count == 0 || large.is_invalid() {
        return None;
    }
    // SAFETY: `large` is a valid `HICON` returned by `ExtractIconExW`.
    let icon = unsafe { icon_to_base64(large) };
    // SAFETY: `large` is owned by this function from `ExtractIconExW` and destroyed once.
    let _ = unsafe { DestroyIcon(large) };
    icon
}

/// Icon for a shell app id via shell:AppsFolder (SHGetFileInfoW can't do these).
pub(super) fn icon_from_aumid(aumid: &str) -> Option<String> {
    // SAFETY: Caller has initialized COM on this thread and `wide` is a NUL-terminated UTF-16 shell parsing name.
    unsafe {
        use windows::Win32::UI::Shell::{IShellItemImageFactory, SHCreateItemFromParsingName};

        let parsing_name = shell_parsing_name_for_aumid(aumid);
        if parsing_name.is_empty() { return None; }

        let wide: Vec<u16> = parsing_name.encode_utf16().chain(std::iter::once(0)).collect();
        let factory: IShellItemImageFactory = SHCreateItemFromParsingName(windows::core::PCWSTR(wide.as_ptr()), None).ok()?;
        crate::utils::image_factory_to_base64(&factory)
    }
}

/// Package family name (Name_PublisherId) from a WindowsApps exe path.
pub(in crate::commands) fn package_family_from_windows_apps_path(path: &str) -> Option<String> {
    let lower = path.to_lowercase();
    let idx = lower.find("\\windowsapps\\")?;
    let rest = &path[idx + "\\windowsapps\\".len()..];
    let folder = rest.split(['\\', '/']).next()?;
    let (before_publisher, publisher) = folder.rsplit_once("__")?;
    let name = before_publisher.split('_').next()?;
    if name.is_empty() || publisher.is_empty() { return None; }
    Some(format!("{}_{}", name, publisher))
}

/// Looks up the exact AUMID of a package family by walking shell:AppsFolder.
pub(in crate::commands) fn find_aumid_by_family(family: &str) -> Option<String> {
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::UI::Shell::{SHGetKnownFolderIDList, FOLDERID_AppsFolder, SHGetDesktopFolder, IShellFolder, IEnumIDList, SHGetNameFromIDList, ILCombine, ILFree, SIGDN_DESKTOPABSOLUTEPARSING, SHCONTF_FOLDERS, SHCONTF_NONFOLDERS};

    // SAFETY: Caller has initialized COM on this thread; every PIDL from `SHGetKnownFolderIDList`/`Next`/`ILCombine` is null-checked and freed with `CoTaskMemFree`/`ILFree`.
    unsafe {
        let pidl_apps = SHGetKnownFolderIDList(&FOLDERID_AppsFolder, 0, None).ok()?;
        let result = (|| -> Option<String> {
            let desktop = SHGetDesktopFolder().ok()?;
            let apps_folder: IShellFolder = desktop.BindToObject(pidl_apps, None).ok()?;
            let mut enum_id: Option<IEnumIDList> = None;
            if apps_folder.EnumObjects(HWND(std::ptr::null_mut()), (SHCONTF_FOLDERS.0 | SHCONTF_NONFOLDERS.0) as u32, &mut enum_id).is_err() { return None; }
            let enum_id = enum_id?;

            let prefix = format!("{}!", family);
            let mut pidl_buf: [*mut windows::Win32::UI::Shell::Common::ITEMIDLIST; 1] = [std::ptr::null_mut()];
            let mut fetched = 0;
            while enum_id.Next(&mut pidl_buf, Some(&mut fetched)).is_ok() && fetched > 0 {
                let pidl_item = pidl_buf[0];
                pidl_buf[0] = std::ptr::null_mut();
                if pidl_item.is_null() { continue; }

                let absolute_pidl = ILCombine(Some(pidl_apps as *const _), Some(pidl_item as *const _));
                if absolute_pidl.is_null() {
                    CoTaskMemFree(Some(pidl_item as *const _));
                    continue;
                }

                let mut found = None;
                if let Ok(p_ptr) = SHGetNameFromIDList(absolute_pidl, SIGDN_DESKTOPABSOLUTEPARSING) {
                    // SAFETY: `SHGetNameFromIDList` returns a COM-allocated NUL-terminated UTF-16 string.
                    let s = crate::utils::pwstr_to_string_and_free(p_ptr);
                    if s.starts_with(&prefix) { found = Some(s); }
                }
                ILFree(Some(absolute_pidl as *const _));
                CoTaskMemFree(Some(pidl_item as *const _));
                if found.is_some() { return found; }
            }
            None
        })();
        CoTaskMemFree(Some(pidl_apps as *const _));
        result
    }
}

/// Icon for exes inside an MSIX package. The exe has none, so use the manifest logo.
pub(super) fn packaged_exe_icon(path: &str) -> Option<String> {
    let family = package_family_from_windows_apps_path(path)?;
    let aumid = find_aumid_by_family(&family)?;
    icon_from_aumid(&aumid)
}

/// Process command line via WMI, used to spot PWAs inside browser processes.
pub(super) fn process_command_line(pid: u32) -> Option<String> {
    use serde::Deserialize;
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Win32Process {
        command_line: Option<String>,
    }

    let com = wmi::COMLibrary::new().ok()?;
    let connection = wmi::WMIConnection::new(com).ok()?;
    let results: Vec<Win32Process> = connection
        .raw_query(format!("SELECT CommandLine FROM Win32_Process WHERE ProcessId = {}", pid))
        .ok()?;
    results.into_iter().next().and_then(|p| p.command_line)
}

pub(super) fn pwa_icon_from_command_line(process_path: &str, command_line: &str) -> Option<String> {
    // Store PWAs from Edge carry their package id here.
    if let Some(aumid) = extract_arg(command_line, "--ip-aumid=") {
        if let Some(icon) = icon_from_aumid(&aumid) { return Some(icon); }
    }
    // Installed web app windows carry the web app id.
    if command_line.contains("--app-id=") {
        if let Some(icon_path) = find_browser_pwa_icon(process_path, command_line) {
            if let Some(icon) = crate::utils::image_file_to_base64(&icon_path) { return Some(icon); }
        }
    }
    None
}

/// Web app ids are 32 chars, a-p.
pub(crate) fn browser_web_app_id_from_aumid(id: &str) -> Option<String> {
    let is_web_app_id = |s: &str| s.len() == 32 && s.bytes().all(|b| (b'a'..=b'p').contains(&b));
    if let Some(segment) = id.rsplit('.').next() {
        if is_web_app_id(segment) { return Some(segment.to_string()); }
    }
    if let Some(idx) = id.find("_crx_") {
        if let Some(segment) = id[idx + 5..].split('.').next() {
            if is_web_app_id(segment) { return Some(segment.to_string()); }
        }
    }
    None
}

/// True if an AUMID belongs to a browser-hosted app (PWA) and not the browser itself.
/// Brave uses a shortened id, so the _crx_ marker is checked directly.
pub(crate) fn is_browser_pwa_aumid(id: &str) -> bool {
    id.contains('!') || id.contains("_crx_") || browser_web_app_id_from_aumid(id).is_some()
}

// SAFETY: Caller has initialized COM on this thread; `GetWindowThreadProcessId` validates `hwnd` and writes to stack `&mut pid`.
pub(super) unsafe fn pwa_icon_for_window(hwnd: HWND, process_path: &str) -> Option<String> {
    // The window's own AUMID is the most reliable, the command line isn't (Edge reuses its browser process).
    match crate::utils::get_window_app_user_model_id(hwnd) {
        Some(id) if id.contains('!') => {
            if let Some(icon) = icon_from_aumid(&id) { return Some(icon); }
        }
        Some(id) if is_browser_pwa_aumid(&id) => {
            // PWA window: app id from the AUMID, else from the command line.
            let mut pid = 0u32;
            windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 { return None; }
            if let Some(app_id) = browser_web_app_id_from_aumid(&id) {
                if let Some(icon_path) = find_browser_pwa_icon(process_path, &format!("--app-id={}", app_id)) {
                    if let Some(icon) = crate::utils::image_file_to_base64(&icon_path) { return Some(icon); }
                }
            }
            if let Some(command_line) = process_command_line(pid) {
                if let Some(icon) = pwa_icon_from_command_line(process_path, &command_line) { return Some(icon); }
            }
            return None;
        }
        // Plain browser window. Its process command line can carry an --app-id from another
        // window, so skip it and let the caller use the window icon.
        Some(_) => return None,
        None => {}
    }
    // Fall back to the command line when the window has no id.
    let mut pid = 0u32;
    windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == 0 { return None; }
    let command_line = process_command_line(pid)?;
    pwa_icon_from_command_line(process_path, &command_line)
}

/// Finds a web app's icon in the browser profile (Manifest Resources/<id>/Icons,
/// or the old _crx_ layout).
pub(super) fn find_browser_pwa_icon(executable_path: &str, args: &str) -> Option<String> {
    let app_id = extract_arg(args, "--app-id=")?;
    let local = std::env::var("LOCALAPPDATA").ok()?;

    let chrome_base = format!("{}\\Google\\Chrome\\User Data", local);
    let edge_base = format!("{}\\Microsoft\\Edge\\User Data", local);
    let brave_base = format!("{}\\BraveSoftware\\Brave-Browser\\User Data", local);
    let vivaldi_base = format!("{}\\Vivaldi\\User Data", local);
    let browser_path = executable_path.to_lowercase();
    let bases = if browser_path.contains("msedge") {
        vec![edge_base, chrome_base]
    } else if browser_path.contains("brave") {
        vec![brave_base, chrome_base]
    } else if browser_path.contains("vivaldi") {
        vec![vivaldi_base, chrome_base]
    } else {
        vec![chrome_base, edge_base]
    };

    let profile = extract_arg(args, "--profile-directory=").unwrap_or_else(|| "Default".to_string());

    for base in bases {
        if !std::path::Path::new(&base).is_dir() { continue; }

        let mut profiles = vec![profile.clone()];
        if let Ok(entries) = std::fs::read_dir(&base) {
            for entry in entries.flatten() {
                if entry.path().is_dir() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if !profiles.iter().any(|p| p.eq_ignore_ascii_case(&name)) { profiles.push(name); }
                }
            }
        }

        for prof in profiles {
            let web_apps = std::path::Path::new(&base).join(&prof).join("Web Applications");
            if !web_apps.is_dir() { continue; }

            let candidates = [
                web_apps.join("Manifest Resources").join(&app_id),
                web_apps.join(&app_id),
                web_apps.join(format!("_crx_{}", app_id)),
            ];
            for dir in candidates {
                if let Some(icon) = find_largest_image_in_dir(&dir) { return Some(icon); }
            }
        }
    }
    None
}

fn find_largest_image_in_dir(dir: &std::path::Path) -> Option<String> {
    if !dir.is_dir() { return None; }
    let mut best: Option<(u64, String)> = None;
    collect_images(dir, 0, &mut best);
    best.map(|(_, path)| path)
}

fn collect_images(dir: &std::path::Path, depth: u32, best: &mut Option<(u64, String)>) {
    if depth > 3 { return; }
    let Ok(entries) = std::fs::read_dir(dir) else { return; };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_images(&path, depth + 1, best);
            continue;
        }
        let Some(ext) = path.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()) else { continue; };
        if !matches!(ext.as_str(), "png" | "ico" | "jpg" | "jpeg" | "bmp" | "webp") { continue; }
        let score = image_size_score(&path);
        let is_better = match best.as_ref() {
            Some((best_score, _)) => score > *best_score,
            None => true,
        };
        if is_better {
            *best = Some((score, path.to_string_lossy().to_string()));
        }
    }
}

/// Scores an icon by the size in its file name (256.png, 192x192.png).
pub(super) fn image_size_score(path: &std::path::Path) -> u64 {
    let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
    let mut score: u64 = 0;
    for token in name.split(|c: char| !c.is_ascii_digit() && c != 'x') {
        if token.is_empty() { continue; }
        if let Some(idx) = token.find('x') {
            let (w, h) = token.split_at(idx);
            let h = &h[1..];
            if let (Ok(w), Ok(h)) = (w.parse::<u64>(), h.parse::<u64>()) {
                score = score.max(w * h);
            }
        } else if let Ok(n) = token.parse::<u64>() {
            score = score.max(n * n);
        }
    }
    score
}

pub(crate) fn parse_url_shortcut_icon(content: &str) -> Option<(String, i32)> {
    let mut icon_file = None;
    let mut icon_index = 0i32;
    for line in content.lines() {
        let trimmed = line.trim();
        if let Some((k, v)) = trimmed.split_once('=') {
            if k.trim().eq_ignore_ascii_case("IconFile") {
                let val = crate::taskbar_pins::expand_env(v.trim());
                if !val.is_empty() {
                    icon_file = Some(val);
                }
            } else if k.trim().eq_ignore_ascii_case("IconIndex") {
                icon_index = v.trim().parse::<i32>().unwrap_or(0);
            }
        }
    }
    icon_file.map(|f| (f, icon_index))
}

pub(super) fn url_shortcut_icon(path: &str) -> Option<String> {
    let content = std::fs::read_to_string(path).ok()?;
    let (icon_file, icon_index) = parse_url_shortcut_icon(&content)?;
    let icon_path = std::path::Path::new(&icon_file);
    if !icon_path.exists() {
        return None;
    }
    let ext = icon_path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if matches!(ext.as_str(), "png" | "ico" | "jpg" | "jpeg" | "bmp" | "webp") {
        if let Ok(img) = image::open(icon_path) {
            let mut png = Vec::new();
            if img.thumbnail(128, 128).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).is_ok() {
                use base64::Engine;
                return Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&png)));
            }
        }
    }
    // SAFETY: `wide` is NUL-terminated UTF-16, `&mut large` is a stack out-parameter, and any returned `HICON` is destroyed with `DestroyIcon`.
    unsafe {
        use windows::Win32::UI::Shell::ExtractIconExW;
        use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, HICON};
        let wide: Vec<u16> = icon_file.encode_utf16().chain(Some(0)).collect();
        let mut large = HICON::default();
        let count = ExtractIconExW(windows::core::PCWSTR(wide.as_ptr()), icon_index, Some(&mut large), None, 1);
        if count > 0 && !large.is_invalid() {
            let b64 = icon_to_base64(large);
            let _ = DestroyIcon(large);
            return b64;
        }
    }
    None
}

#[cfg(test)]
pub(crate) fn repair_legacy_pwa_path(path: &str, args: Option<&str>) -> Option<String> {
    let lower = path.to_ascii_lowercase();
    if lower.starts_with("shell:appsfolder\\") {
        return None;
    }
    let args_str = args?;
    let app_id = args_str
        .split_whitespace()
        .find_map(|tok| tok.strip_prefix("--app-id="))
        .map(|s| s.trim_matches('"'))?;
    if app_id.is_empty() {
        return None;
    }
    if lower.ends_with("msedge.exe") {
        Some(format!("shell:AppsFolder\\MSEdge._crx_{app_id}"))
    } else if lower.ends_with("chrome.exe") {
        Some(format!("shell:AppsFolder\\Chrome._crx_{app_id}"))
    } else if lower.ends_with("brave.exe") {
        Some(format!("shell:AppsFolder\\Brave._crx_{app_id}"))
    } else {
        None
    }
}
