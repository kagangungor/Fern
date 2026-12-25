//! Recent files and app tasks in the right-click menu of the dock's apps.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use windows::Win32::Foundation::HWND;

use super::super::icons::{
    extract_arg, find_aumid_by_family, is_aumid_path, is_browser_host_process, is_browser_pwa_aumid,
    package_family_from_windows_apps_path,
};
use super::actions::take_foreground;
use super::default_apps::file_manager;
use super::start_tools::{start, Launch};
use crate::jump_list::{self, Identity, JumpSection, JumpTarget, Parts};

const APPS_FOLDER: &str = "shell:appsfolder\\";

/// The app ids of the Start menu's desktop apps by their program, in lower case. Browsers' web apps are left out, they
/// share the browser's program.
fn start_menu_app_ids() -> HashMap<String, String> {
    use windows::Win32::Foundation::PROPERTYKEY;
    use windows::Win32::UI::Shell::{
        BHID_EnumItems, FOLDERID_AppsFolder, IEnumShellItems, IShellItem, IShellItem2, SHGetKnownFolderItem,
        KF_FLAG_DEFAULT,
    };
    use windows::core::{Interface, GUID};
    const APP_ID: PROPERTYKEY =
        PROPERTYKEY { fmtid: GUID::from_u128(0x9F4C2855_9F79_4B39_A8D0_E1D42DE1D5F3), pid: 5 };
    const LINK_TARGET: PROPERTYKEY =
        PROPERTYKEY { fmtid: GUID::from_u128(0xB9B4B3FC_2B51_4A42_B5D8_324146AFCF25), pid: 2 };
    let mut found = HashMap::new();
    // SAFETY: COM is ready on this thread; the keys outlive the calls and each returned string is freed once.
    unsafe {
        let Ok(folder) = SHGetKnownFolderItem::<IShellItem>(&FOLDERID_AppsFolder, KF_FLAG_DEFAULT, None) else {
            return found;
        };
        let Ok(items) = folder.BindToHandler::<_, IEnumShellItems>(None, &BHID_EnumItems) else { return found };
        loop {
            let mut next = [None];
            let _ = items.Next(&mut next, None);
            let Some(item) = next[0].take() else { return found };
            let Ok(item) = item.cast::<IShellItem2>() else { continue };
            let text = |key| item.GetString(key).ok().map(|s| crate::utils::pwstr_to_string_and_free(s));
            if let (Some(target), Some(id)) = (text(&LINK_TARGET), text(&APP_ID)) {
                if !is_browser_pwa_aumid(&id) {
                    found.entry(target.to_lowercase()).or_insert(id);
                }
            }
        }
    }
}

/// Read once, and refreshed at most once a minute on a miss so portable apps without an AppID don't rescan every click.
fn start_menu_app_id(exe: &str) -> Option<String> {
    use std::time::{Duration, Instant};
    const REFRESH_TTL: Duration = Duration::from_secs(60);
    static IDS: Mutex<Option<(Instant, HashMap<String, String>)>> = Mutex::new(None);
    let mut cache = IDS.lock().ok()?;
    let exe = exe.to_lowercase();
    if let Some((scanned_at, ids)) = cache.as_ref() {
        if let Some(id) = ids.get(&exe) {
            return Some(id.clone());
        }
        if scanned_at.elapsed() < REFRESH_TTL {
            return None;
        }
    }
    let fresh = start_menu_app_ids();
    let found = fresh.get(&exe).cloned();
    *cache = Some((Instant::now(), fresh));
    found
}

fn identify(path: &str, args: Option<&str>, hwnd: Option<isize>) -> Identity {
    if let Some(id) = hwnd.and_then(|h| crate::utils::get_window_app_user_model_id(HWND(h as _))) {
        let exe = (!is_browser_pwa_aumid(&id)).then(|| PathBuf::from(path));
        return Identity { ids: vec![id], exe };
    }
    let lower = path.to_lowercase();
    if let Some(id) = lower.starts_with(APPS_FOLDER).then(|| &path[APPS_FOLDER.len()..]) {
        return Identity { ids: vec![id.to_string()], exe: None };
    }
    if is_aumid_path(path) {
        return Identity { ids: vec![path.to_string()], exe: None };
    }
    if lower.ends_with(".lnk") {
        if let Some(id) = jump_list::shortcut_app_id(path.as_ref()) {
            return Identity { ids: vec![id], exe: None };
        }
        return match crate::utils::resolve_shortcut(path) {
            Some((exe, args)) if !exe.to_lowercase().ends_with(".lnk") => identify(&exe, Some(&args), None),
            _ => Identity::default(),
        };
    }
    if is_browser_host_process(path) {
        if let Some(web_app) = args.and_then(|args| extract_arg(args, "--app-id=")) {
            let profile = args.and_then(|args| extract_arg(args, "--profile-directory="));
            let shortcut = crate::taskbar_pins::shortcut_for_web_app(&web_app, profile.as_deref());
            let id = shortcut.and_then(|lnk| jump_list::shortcut_app_id(lnk.as_ref()));
            return Identity { ids: id.into_iter().collect(), exe: None };
        }
    }
    let id = if lower.ends_with("\\explorer.exe") {
        Some(jump_list::EXPLORER_ID.to_string())
    } else if let Some(family) = package_family_from_windows_apps_path(path) {
        find_aumid_by_family(&family)
    } else {
        start_menu_app_id(path)
    };
    Identity { ids: id.into_iter().collect(), exe: Some(PathBuf::from(path)) }
}

#[tauri::command]
pub async fn get_jump_list(
    path: String,
    args: Option<String>,
    hwnd: Option<isize>,
    tasks: bool,
    recent: bool,
) -> Vec<JumpSection> {
    tauri::async_runtime::spawn_blocking(move || {
        let _com = crate::utils::ComGuard::sta();
        jump_list::read(&identify(&path, args.as_deref(), hwnd), Parts { tasks, recent })
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn open_jump_item(
    app: tauri::AppHandle,
    window: tauri::Window,
    target: JumpTarget,
    path: String,
    args: Option<String>,
    hwnd: Option<isize>,
) {
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let _com = crate::utils::ComGuard::sta();
        take_foreground(&window);
        if target.is_folder() {
            if let Some(file) = file_manager(&app) {
                let folder_args = Some(folder_arg(target.file()));
                start(&Launch { file, args: folder_args, elevate: false });
                return;
            }
        }
        if let Err(e) = jump_list::open(&target, &identify(&path, args.as_deref(), hwnd)) {
            crate::diagnostics::log(&format!("jump list: could not open an item ({e})"));
        }
    })
    .await;
}

/// A drive's own backslash would escape the closing quote.
fn folder_arg(folder: &str) -> String {
    let folder = folder.replace('"', "");
    if folder.ends_with('\\') { folder } else { format!("\"{folder}\"") }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apps_are_known_by_their_id_where_they_have_one() {
        let ids = |path: &str, args| identify(path, args, None).ids;
        assert_eq!(ids(r"shell:AppsFolder\Claude_pzs8sxrjxfjjc!Claude", None), ["Claude_pzs8sxrjxfjjc!Claude"]);
        assert_eq!(ids("Claude_pzs8sxrjxfjjc!Claude", None), ["Claude_pzs8sxrjxfjjc!Claude"]);
        assert_eq!(ids(r"C:\Windows\explorer.exe", None), ["Microsoft.Windows.Explorer"]);
    }

    #[test]
    fn a_web_app_never_gets_its_browser_s_list() {
        let app = identify(r"C:\x\chrome.exe", Some("--app-id=aaaabbbbccccddddeeeeffffgggghhhh"), None);
        assert_eq!(app, Identity::default());
    }

    #[test]
    fn a_folder_is_quoted_unless_it_is_a_drive() {
        assert_eq!(folder_arg(r"C:\a b"), r#""C:\a b""#);
        assert_eq!(folder_arg(r"D:\"), r"D:\");
        assert_eq!(folder_arg(r#"C:\a "b""#), r#""C:\a b""#);
    }
}
