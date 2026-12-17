
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use windows::Win32::System::Com::{CoCreateInstance, CoTaskMemFree, IPersistFile, CLSCTX_ALL, STGM};
use windows::Win32::UI::Shell::{
    ExtractIconExW, IShellLinkW, SHGetNameFromIDList, ShellLink,
    SIGDN_DESKTOPABSOLUTEPARSING,
};
use windows::Win32::UI::WindowsAndMessaging::DestroyIcon;
use windows::core::{Interface, PCWSTR};

use crate::types::AppInfo;
use crate::utils::{icon_to_base64, resolve_shortcut};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn taskbar_dir() -> Option<PathBuf> {
    let appdata = std::env::var("APPDATA").ok()?;
    Some(Path::new(&appdata).join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"))
}

fn lnk_files() -> Vec<PathBuf> {
    let Some(dir) = taskbar_dir() else { return Vec::new() };
    let Ok(read) = std::fs::read_dir(dir) else { return Vec::new() };
    read.filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case("lnk")))
        .collect()
}

fn web_app_shortcut_candidates() -> Vec<PathBuf> {
    let mut out = lnk_files();
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Ok(appdata) = std::env::var("APPDATA") {
        dirs.push(Path::new(&appdata).join(r"Microsoft\Windows\Start Menu\Programs"));
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        dirs.push(Path::new(&profile).join("Desktop"));
    }
    while let Some(dir) = dirs.pop() {
        let Ok(read) = std::fs::read_dir(&dir) else { continue };
        for entry in read.flatten() {
            let p = entry.path();
            if p.is_dir() {
                dirs.push(p);
            } else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("lnk")) {
                out.push(p);
            }
        }
    }
    out
}

fn extract_flag_value_ci(args: &str, key_lower: &str) -> Option<String> {
    let lower = args.to_ascii_lowercase();
    let idx = lower.find(key_lower)?;
    let rest = &args[idx + key_lower.len()..];
    let value = if let Some(stripped) = rest.strip_prefix('"') {
        stripped.split('"').next().unwrap_or("")
    } else {
        rest.split_whitespace().next().unwrap_or("")
    };
    let value = value.trim().trim_matches('"');
    if value.is_empty() { None } else { Some(value.to_string()) }
}

/// Returns match priority for a web app shortcut's arguments:
/// `Some(2)` when both `--app-id` and `--profile-directory` match,
/// `Some(1)` when `--app-id` matches, or `None` when it does not match.
fn args_match_web_app(args: &str, app_id: &str, profile: Option<&str>) -> Option<u8> {
    let found_id = extract_flag_value_ci(args, "--app-id=")?;
    if !found_id.eq_ignore_ascii_case(app_id) {
        return None;
    }
    if let Some(expected_profile) = profile.filter(|p| !p.trim().is_empty()) {
        if let Some(found_profile) = extract_flag_value_ci(args, "--profile-directory=") {
            if found_profile.eq_ignore_ascii_case(expected_profile) {
                return Some(2);
            }
        }
    }
    Some(1)
}

pub fn shortcut_for_web_app(app_id: &str, profile: Option<&str>) -> Option<String> {
    static CACHE: std::sync::Mutex<Option<std::collections::HashMap<(String, Option<String>), String>>> =
        std::sync::Mutex::new(None);
    let key = (app_id.to_ascii_lowercase(), profile.map(|p| p.to_ascii_lowercase()));
    if let Some(hit) = CACHE.lock().ok().and_then(|g| g.as_ref().and_then(|m| m.get(&key).cloned())) {
        if Path::new(&hit).exists() {
            return Some(hit);
        }
    }
    let mut fallback: Option<String> = None;
    for lnk in web_app_shortcut_candidates() {
        let lnk_str = lnk.to_string_lossy().to_string();
        let Some((_, args)) = resolve_shortcut(&lnk_str) else { continue };
        match args_match_web_app(&args, app_id, profile) {
            Some(2) => {
                if let Ok(mut g) = CACHE.lock() {
                    g.get_or_insert_with(Default::default).insert(key, lnk_str.clone());
                }
                return Some(lnk_str);
            }
            Some(1) if fallback.is_none() => {
                fallback = Some(lnk_str);
            }
            _ => {}
        }
    }
    if let Some(ref found) = fallback {
        if let Ok(mut g) = CACHE.lock() {
            g.get_or_insert_with(Default::default).insert(key, found.clone());
        }
    }
    fallback
}

fn taskband_favorites() -> Option<Vec<u8>> {
    let out = std::process::Command::new("reg")
        .args(["query", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\Taskband", "/v", "Favorites"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let hex = text.lines().find(|l| l.contains("REG_BINARY"))?.split("REG_BINARY").nth(1)?.trim().to_string();
    (0..hex.len() / 2).map(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).ok()).collect()
}

fn find_bytes(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() { return None; }
    hay.windows(needle.len()).position(|w| w == needle)
}

// SAFETY: Caller invokes on a COM-initialized thread; all UTF-16 paths are NUL-terminated and returned PIDL/PWSTR allocations are freed.
unsafe fn store_item_path(lnk: &Path) -> Option<String> {
    let shell_link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_ALL).ok()?;
    let persist: IPersistFile = shell_link.cast().ok()?;
    let wide: Vec<u16> = lnk.to_string_lossy().encode_utf16().chain(std::iter::once(0)).collect();
    persist.Load(PCWSTR(wide.as_ptr()), STGM(0)).ok()?;

    let pidl = shell_link.GetIDList().ok()?;
    if pidl.is_null() {
        return None;
    }
    let name = SHGetNameFromIDList(pidl, SIGDN_DESKTOPABSOLUTEPARSING).ok();
    CoTaskMemFree(Some(pidl as *const _));
    let name = name?;
    // SAFETY: `SHGetNameFromIDList` returns a COM-allocated NUL-terminated UTF-16 string.
    let s = crate::utils::pwstr_to_string_and_free(name);

    let lower = s.to_lowercase();
    lower.strip_prefix("shell:appsfolder\\").map(|_| format!("shell:AppsFolder\\{}", &s["shell:AppsFolder\\".len()..]))
}

fn effective_target(target: &str, args: &str) -> String {
    if target.to_lowercase().ends_with("\\update.exe") && args.to_lowercase().contains("--processstart") {
        let exe_name = args
            .split_whitespace()
            .skip_while(|a| !a.eq_ignore_ascii_case("--processStart"))
            .nth(1)
            .map(|s| s.trim_matches('"').to_string());
        if let (Some(exe_name), Some(root)) = (exe_name, Path::new(target).parent()) {
            let mut dirs: Vec<PathBuf> = std::fs::read_dir(root)
                .into_iter()
                .flatten()
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.is_dir() && p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("app-")))
                .collect();
            let version = |p: &PathBuf| -> Vec<u32> {
                p.file_name()
                    .map(|n| n.to_string_lossy().trim_start_matches("app-").split('.').filter_map(|s| s.parse().ok()).collect())
                    .unwrap_or_default()
            };
            dirs.sort_by_key(version);
            if let Some(found) = dirs.iter().rev().map(|d| d.join(&exe_name)).find(|p| p.exists()) {
                return found.to_string_lossy().to_string();
            }
        }
    }
    target.to_string()
}

fn is_explorer_pin(lnk: &Path) -> bool {
    let needle: Vec<u8> = "Microsoft.Windows.Explorer".encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    std::fs::read(lnk).ok().is_some_and(|b| find_bytes(&b, &needle).is_some())
}

fn is_package_aumid(token: &str) -> bool {
    let Some((family, app)) = token.split_once('!') else { return false };
    let Some((_, hash)) = family.rsplit_once('_') else { return false };
    hash.len() == 13
        && hash.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        && !app.is_empty()
        && !app.contains('!')
}

// Store apps pinned to the taskbar have no shortcut file, only an entry in the Taskband blob
fn store_pins(blob: &[u8]) -> Vec<(usize, String)> {
    let mut found: Vec<(usize, String)> = Vec::new();
    for parity in 0..2 {
        let mut token = String::new();
        let mut start = 0usize;
        let flush = |token: &mut String, start: usize, found: &mut Vec<(usize, String)>| {
            if is_package_aumid(token) && !found.iter().any(|(_, t)| t.eq_ignore_ascii_case(token)) {
                found.push((start, token.clone()));
            }
            token.clear();
        };
        let mut i = parity;
        while i + 1 < blob.len() {
            let unit = u16::from_le_bytes([blob[i], blob[i + 1]]);
            match char::from_u32(unit as u32) {
                Some(c) if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '!') => {
                    if token.is_empty() { start = i; }
                    token.push(c);
                }
                _ => flush(&mut token, start, &mut found),
            }
            i += 2;
        }
        flush(&mut token, start, &mut found);
    }
    found
}

// SAFETY: Caller invokes on a COM-initialized thread; `wide` is NUL-terminated UTF-16 and the returned `PWSTR` is freed via `pwstr_to_string_and_free`.
unsafe fn store_display_name(aumid: &str) -> Option<String> {
    use windows::Win32::UI::Shell::{IShellItem, SHCreateItemFromParsingName, SIGDN_NORMALDISPLAY};
    let wide: Vec<u16> = format!("shell:AppsFolder\\{aumid}").encode_utf16().chain(std::iter::once(0)).collect();
    let item: IShellItem = SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None).ok()?;
    let name = item.GetDisplayName(SIGDN_NORMALDISPLAY).ok()?;
    // SAFETY: `IShellItem::GetDisplayName` returns a COM-allocated NUL-terminated UTF-16 string.
    let text = crate::utils::pwstr_to_string_and_free(name);
    (!text.trim().is_empty()).then_some(text)
}

/// The Windows display name of a shell app (e.g. "Microsoft.Windows.Explorer" is "Dosya Gezgini" on
/// Turkish Windows), cached per id, or `fallback` when the shell can't resolve it.
pub fn shell_app_name(aumid: &str, fallback: &str) -> String {
    use std::collections::HashMap;
    use std::sync::Mutex;
    static NAMES: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
    let cache = NAMES.get_or_init(Default::default);
    if let Some(cached) = cache.lock().ok().and_then(|c| c.get(aumid).cloned()) {
        return cached.unwrap_or_else(|| fallback.to_string());
    }
    let resolved = {
        let _com = crate::utils::ComGuard::mta();
        // SAFETY: COM is initialized on this thread via `_com` for the duration of `store_display_name`.
        unsafe { store_display_name(aumid) }
    };
    if let Ok(mut c) = cache.lock() {
        c.insert(aumid.to_string(), resolved.clone());
    }
    resolved.unwrap_or_else(|| fallback.to_string())
}

enum Pin {
    Shortcut(PathBuf),
    Store(String),
}

pub fn read_pins() -> Option<Vec<AppInfo>> {
    let mut files = lnk_files();
    let blob = taskband_favorites().unwrap_or_default();
    let stores = store_pins(&blob);
    if files.is_empty() && stores.is_empty() { return None; }

    let mut keyed: Vec<(usize, std::time::SystemTime, Pin)> = files
        .drain(..)
        .map(|p| {
            let file_name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            let utf16: Vec<u8> = file_name.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
            let pos = find_bytes(&blob, &utf16).unwrap_or(usize::MAX);
            let created = std::fs::metadata(&p).and_then(|m| m.created()).unwrap_or(std::time::UNIX_EPOCH);
            (pos, created, Pin::Shortcut(p))
        })
        .collect();
    for (pos, aumid) in stores {
        keyed.push((pos, std::time::UNIX_EPOCH, Pin::Store(aumid)));
    }
    keyed.sort_by_key(|(pos, created, _)| (*pos, *created));

    let mut apps: Vec<AppInfo> = Vec::new();
    for (_, _, pin) in keyed {
        let lnk = match pin {
            Pin::Shortcut(lnk) => lnk,
            Pin::Store(aumid) => {
                let path = format!("shell:AppsFolder\\{aumid}");
                if apps.iter().any(|a| a.path.eq_ignore_ascii_case(&path)) { continue; }
                // SAFETY: `store_display_name` handles COM errors cleanly if COM is uninitialized and frees its own `PWSTR`.
                let name = unsafe { store_display_name(&aumid) }
                    .unwrap_or_else(|| aumid.split_once('!').map(|(_, a)| a.to_string()).unwrap_or_else(|| aumid.clone()));
                apps.push(AppInfo { name, path, icon: None, is_running: false, hwnd: None, executable: None, all_hwnds: None, args: None, aliases: None });
                continue;
            }
        };
        let name = lnk.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        let lnk_str = lnk.to_string_lossy().to_string();

        let (path, executable, args) = if let Some((target, args)) = resolve_shortcut(&lnk_str) {
            let relaunched = effective_target(&target, &args) != target;
            let target = effective_target(&target, &args);
            let exe = Path::new(&target).file_name().map(|s| s.to_string_lossy().to_string());
            let args = (!relaunched && !args.trim().is_empty()).then_some(args);
            (target, exe, args)
        } else if is_explorer_pin(&lnk) {
            let windir = std::env::var("WINDIR").unwrap_or_else(|_| r"C:\Windows".to_string());
            (format!(r"{}\explorer.exe", windir), Some("explorer.exe".to_string()), None)
        // SAFETY: `store_item_path` returns `None` on COM errors and frees all returned Shell allocations.
        } else if let Some(item) = unsafe { store_item_path(&lnk) } {
            (item, None, None)
        } else {
            continue;
        };

        if path.to_lowercase().starts_with("shell:appsfolder") && apps.iter().any(|a| a.path.eq_ignore_ascii_case(&path)) { continue; }
        apps.push(AppInfo { name, path, icon: None, is_running: false, hwnd: None, executable, all_hwnds: None, args, aliases: None });
    }
    Some(apps)
}

fn pin_shortcuts() -> &'static Vec<(String, PathBuf)> {
    static PINS: OnceLock<Vec<(String, PathBuf)>> = OnceLock::new();
    PINS.get_or_init(|| {
        lnk_files()
            .into_iter()
            .filter_map(|lnk| {
                resolve_shortcut(&lnk.to_string_lossy()).map(|(t, args)| (effective_target(&t, &args).to_lowercase(), lnk))
            })
            .collect()
    })
}

pub(crate) fn expand_env(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(start) = rest.find('%') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        match after.find('%') {
            Some(end) => {
                out.push_str(&std::env::var(&after[..end]).unwrap_or_default());
                rest = &after[end + 1..];
            }
            None => { out.push_str(&rest[start..]); rest = ""; break; }
        }
    }
    out.push_str(rest);
    out
}

// SAFETY: Caller invokes on a COM-initialized thread; `buf` is stack-owned, paths are NUL-terminated UTF-16, and the extracted `HICON` is destroyed.
unsafe fn shortcut_custom_icon(lnk: &Path) -> Option<String> {
    let shell_link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_ALL).ok()?;
    let persist: IPersistFile = shell_link.cast().ok()?;
    let wide: Vec<u16> = lnk.to_string_lossy().encode_utf16().chain(std::iter::once(0)).collect();
    persist.Load(PCWSTR(wide.as_ptr()), STGM(0)).ok()?;

    let mut buf = [0u16; 260];
    let mut index = 0i32;
    shell_link.GetIconLocation(&mut buf, &mut index).ok()?;
    let loc = String::from_utf16_lossy(&buf).trim_matches(char::from(0)).to_string();
    if loc.trim().is_empty() { return None; }
    let loc = expand_env(&loc);
    if !Path::new(&loc).exists() { return None; }

    let loc_w: Vec<u16> = loc.encode_utf16().chain(std::iter::once(0)).collect();
    let mut large = windows::Win32::UI::WindowsAndMessaging::HICON::default();
    let n = ExtractIconExW(PCWSTR(loc_w.as_ptr()), index, Some(&mut large), None, 1);
    if n == 0 || large.is_invalid() { return None; }
    let icon = icon_to_base64(large);
    let _ = DestroyIcon(large);
    icon
}

pub fn icon_for_target(target: &str) -> Option<String> {
    if target.to_lowercase().starts_with("shell:") { return None; }
    let lower = target.to_lowercase();
    let (_, lnk) = pin_shortcuts().iter().find(|(t, _)| *t == lower)?;
    // SAFETY: `shortcut_custom_icon` fails cleanly if COM is uninitialized and destroys any extracted `HICON`.
    unsafe { shortcut_custom_icon(lnk) }
}

pub fn icon_for_named_pin(target: &str, name: &str) -> Option<String> {
    if target.to_lowercase().starts_with("shell:") || name.is_empty() { return None; }
    let lower = target.to_lowercase();
    let name_lower = name.to_lowercase();
    let (_, lnk) = pin_shortcuts().iter().find(|(t, lnk)| {
        *t == lower
            && lnk
                .file_stem()
                .is_some_and(|stem| stem.to_string_lossy().to_lowercase() == name_lower)
    })?;
    // SAFETY: `shortcut_custom_icon` fails cleanly if COM is uninitialized and destroys any extracted `HICON`.
    unsafe { shortcut_custom_icon(lnk) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utf16(s: &str) -> Vec<u8> {
        s.encode_utf16().flat_map(|u| u.to_le_bytes()).collect()
    }

    #[test]
    fn finds_store_pins_at_either_alignment() {
        let mut blob = vec![1u8, 2, 3];
        blob.extend(utf16("Claude_pzs8sxrjxfjjc!Claude"));
        blob.extend([0, 0, 9]);
        blob.extend(utf16("com.squirrel.Discord.Discord"));
        blob.extend([0, 0]);
        blob.extend(utf16("Claude_3.6556.1.0_x64__pzs8sxrjxfjjc"));
        let found: Vec<String> = store_pins(&blob).into_iter().map(|(_, t)| t).collect();
        assert_eq!(found, vec!["Claude_pzs8sxrjxfjjc!Claude".to_string()]);
    }

    #[test]
    fn rejects_invalid_package_aumids() {
        assert!(!is_package_aumid("Claude_short!App"));
        assert!(!is_package_aumid("Claude_pzs8sxrjxfjjc!"));
        assert!(!is_package_aumid("Claude_pzs8sxrjxfjjc!App!Extra"));
        assert!(is_package_aumid("Microsoft.WindowsTerminal_8wekyb3d8bbwe!App"));
    }

    #[test]
    fn matches_web_app_args_and_prefers_matching_profile() {
        let args = r#"--profile-directory="Profile 1" --app-id=AbCdEf123"#;
        assert_eq!(args_match_web_app(args, "abcdef123", Some("Profile 1")), Some(2));
        assert_eq!(args_match_web_app(args, "abcdef123", Some("Default")), Some(1));
        assert_eq!(args_match_web_app(args, "abcdef123", None), Some(1));
        assert_eq!(args_match_web_app(args, "other_id", Some("Profile 1")), None);
        assert_eq!(args_match_web_app("--new-window", "abcdef123", None), None);
    }
}
