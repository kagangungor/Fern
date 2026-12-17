use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager};
use windows::Win32::Foundation::HWND;

use crate::state::*;
use crate::utils::*;

use super::process::{
    get_cache_key, is_application_frame_host, log_failed_icon_lookup, resolve_live_exe_for_hwnd,
    sanitize_filename, should_try_hwnd_exe_fallback,
};
use super::pwa::{
    browser_window_profile, extract_arg, find_browser_pwa_icon, icon_from_aumid,
    icon_from_resource, is_aumid_path, is_browser_host_process, packaged_exe_icon,
    pwa_icon_for_window, url_shortcut_icon,
};

static LAST_ICON_SAVE_REQUEST: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);

pub fn schedule_icon_cache_save(app: AppHandle) {
    let now = crate::utils::get_now_ms();
    LAST_ICON_SAVE_REQUEST.store(now, Ordering::Relaxed);

    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(tokio::time::Duration::from_millis(1000)).await;
        let last = LAST_ICON_SAVE_REQUEST.load(Ordering::Relaxed);
        if now == last || crate::utils::get_now_ms() - last >= 950 {
            if let Ok(dir) = app.path().app_config_dir() {
                let cache_path = dir.join("icons_cache.json");
                if let Some(c) = crate::state::ICON_CACHE.get() {
                    let snapshot = if let Ok(lock) = c.lock() {
                        serde_json::to_string(&*lock).unwrap_or_default()
                    } else {
                        String::new()
                    };
                    if !snapshot.is_empty() {
                        let _ = tauri::async_runtime::spawn_blocking(move || {
                            let _ = std::fs::write(&cache_path, snapshot);
                        }).await;
                    }
                }
            }
        }
    });
}

fn generic_exe_icon() -> Option<&'static str> {
    use std::sync::OnceLock;
    static GENERIC: OnceLock<Option<String>> = OnceLock::new();
    GENERIC
        // SAFETY: `name` is NUL-terminated UTF-16, `shfi` is zero-initialized with matching size, `hIcon` is destroyed via `DestroyIcon`, and COM uninit is balanced.
        .get_or_init(|| unsafe {
            use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_NORMAL;
            use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
            use windows::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON, SHGFI_USEFILEATTRIBUTES};
            use windows::Win32::UI::WindowsAndMessaging::DestroyIcon;

            let com = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let mut shfi: SHFILEINFOW = std::mem::zeroed();
            let name: Vec<u16> = "placeholder.exe".encode_utf16().chain(std::iter::once(0)).collect();
            let res = SHGetFileInfoW(
                windows::core::PCWSTR(name.as_ptr()),
                FILE_ATTRIBUTE_NORMAL,
                Some(&mut shfi),
                std::mem::size_of::<SHFILEINFOW>() as u32,
                SHGFI_ICON | SHGFI_LARGEICON | SHGFI_USEFILEATTRIBUTES,
            );
            let icon = if res != 0 && !shfi.hIcon.is_invalid() {
                let icon = icon_to_base64(shfi.hIcon);
                let _ = DestroyIcon(shfi.hIcon);
                icon
            } else {
                None
            };
            if com { CoUninitialize(); }
            icon
        })
        .as_deref()
}

fn is_generic_icon(icon: &str) -> bool {
    generic_exe_icon().is_some_and(|g| g == icon)
}

fn icon_from_exe_neighbourhood(exe: &str) -> Option<String> {
    use windows::Win32::UI::Shell::ExtractIconExW;
    use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, HICON};

    let wide: Vec<u16> = exe.encode_utf16().chain(std::iter::once(0)).collect();
    let mut large = HICON::default();
    // SAFETY: `wide` is NUL-terminated UTF-16 and `&mut large` is a valid stack `HICON` out-parameter.
    let extracted = unsafe { ExtractIconExW(windows::core::PCWSTR(wide.as_ptr()), 0, Some(&mut large), None, 1) };
    if extracted > 0 && !large.is_invalid() {
        // SAFETY: `large` is a valid `HICON` returned by `ExtractIconExW`.
        let icon = unsafe { icon_to_base64(large) };
        // SAFETY: `large` is owned by this function from `ExtractIconExW` and destroyed once.
        let _ = unsafe { DestroyIcon(large) };
        if let Some(icon) = icon.filter(|i| !is_generic_icon(i)) {
            return Some(icon);
        }
    }

    let dir = std::path::Path::new(exe).parent()?;
    let stem = std::path::Path::new(exe).file_stem()?.to_string_lossy().to_string();
    let candidates = [
        dir.join(format!("{}.ico", stem)),
        dir.join("icon.ico"),
        dir.join("app.ico"),
        dir.parent()?.join(format!("{}.ico", stem)),
        dir.parent()?.join("icon.ico"),
    ];
    candidates
        .iter()
        .filter(|p| p.is_file())
        .find_map(|p| image_file_to_base64(&p.to_string_lossy()))
        .filter(|i| !is_generic_icon(i))
}

#[tauri::command]
pub async fn get_app_icon(
    app: AppHandle,
    path: String,
    name: Option<String>,
    hwnd: Option<isize>,
    args: Option<String>,
) -> Result<Option<String>, String> {
    let original_path = path.clone();
    let is_pwa_args = args.as_deref().is_some_and(|a| a.contains("--app-id="));
    let cache_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let cache_path = cache_dir.join("icons_cache.json");
    let cache_key = get_cache_key(&path, name.as_deref());

    if path == "fern-settings" {
        if let Some(icon) = app.default_window_icon() {
            if let Some(rgba) = image::RgbaImage::from_raw(icon.width(), icon.height(), icon.rgba().to_vec()) {
                let mut out = Vec::new();
                if image::DynamicImage::ImageRgba8(rgba).write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png).is_ok() {
                    use base64::Engine;
                    let b64 = base64::engine::general_purpose::STANDARD.encode(&out);
                    return Ok(Some(format!("data:image/png;base64,{}", b64)));
                }
            }
        }
    }

    // Strategy 0: Check for custom icon first
    let custom_icons_dir = cache_dir.join("custom_icons");
    let custom_file = custom_icons_dir.join(format!("{}.png", sanitize_filename(&cache_key)));
    if custom_file.exists() {
        if let Ok(data) = std::fs::read(&custom_file) {
            use base64::Engine;
            let b64 = base64::engine::general_purpose::STANDARD.encode(&data);
            return Ok(Some(format!("data:image/png;base64,{}", b64)));
        }
    }

    // Java programs share one javaw.exe, so the exe icon is the same for all of them. Use the window's own icon.
    if let Some(h) = hwnd {
        let path_lc = path.to_lowercase();
        if path_lc.ends_with("\\javaw.exe") || path_lc.ends_with("\\java.exe") {
            // SAFETY: `h_hwnd` is queried with `SMTO_ABORTIFHUNG` and stack `&mut res`; any borrowed `HICON` is checked valid before `icon_to_base64` and not destroyed.
            let icon = tauri::async_runtime::spawn_blocking(move || unsafe {
                use windows::Win32::UI::WindowsAndMessaging::{GetClassLongPtrW, GCLP_HICON, WM_GETICON, ICON_BIG, SendMessageTimeoutW, SMTO_ABORTIFHUNG};
                let h_hwnd = HWND(h as *mut _);
                let mut res = 0usize;
                let _ = SendMessageTimeoutW(h_hwnd, WM_GETICON, windows::Win32::Foundation::WPARAM(ICON_BIG as usize), windows::Win32::Foundation::LPARAM(0), SMTO_ABORTIFHUNG, 250, Some(&mut res));
                let mut h_icon = windows::Win32::UI::WindowsAndMessaging::HICON(res as *mut _);
                if h_icon.is_invalid() {
                    h_icon = windows::Win32::UI::WindowsAndMessaging::HICON(GetClassLongPtrW(h_hwnd, GCLP_HICON) as *mut _);
                }
                if h_icon.is_invalid() { None } else { icon_to_base64(h_icon) }
            }).await.unwrap_or(None);
            if let Some(icon) = icon {
                return Ok(Some(icon));
            }
        }
    }

    // Browser profile badge icons (Chromium relaunch icon / named taskbar pin).
    // Resolved before ICON_CACHE and returned uncached so toggling split-profiles
    // never serves stale icons.
    let browser_check_path = if !path.contains('\\') && !path.contains('/') && !is_aumid_path(&path) {
        resolve_executable_path(&path).unwrap_or_else(|| path.clone())
    } else {
        path.clone()
    };
    if !is_pwa_args && is_browser_host_process(&browser_check_path) && (hwnd.is_some() || name.is_some()) {
        let split = crate::utils::get_setting_str(&app, "fern-dock-split-profiles").as_deref() == Some("true")
            || crate::utils::setting_flag("fern-dock-split-profiles");
        let path_owned = browser_check_path.clone();
        let name_owned = name.clone();
        let profile_icon = tauri::async_runtime::spawn_blocking(move || {
            let _com = crate::utils::ComGuard::mta();
            hwnd.filter(|_| split)
                .and_then(|h| browser_window_profile(HWND(h as *mut _), &path_owned))
                .and_then(|profile| profile.icon)
                .and_then(|loc| icon_from_resource(&loc))
                .or_else(|| {
                    name_owned.and_then(|n| crate::taskbar_pins::icon_for_named_pin(&path_owned, &n))
                })
        })
        .await
        .unwrap_or(None);

        if let Some(icon) = profile_icon {
            return Ok(Some(icon));
        }
    }

    let cache = ICON_CACHE.get_or_init(|| {
        let version_marker = cache_dir.join("icons_cache_v2");
        if !version_marker.exists() {
            let _ = std::fs::remove_file(&cache_path);
            let _ = std::fs::create_dir_all(&cache_dir);
            let _ = std::fs::write(&version_marker, b"1");
        }
        let mut map = std::collections::HashMap::new();
        if let Ok(content) = std::fs::read_to_string(&cache_path) {
            if let Ok(existing) = serde_json::from_str::<std::collections::HashMap<String, String>>(&content) {
                map = existing;
            }
        }
        std::sync::Mutex::new(map)
    });

    if path.to_ascii_lowercase().ends_with(".url") {
        let p = path.clone();
        if let Ok(Some(icon)) = tauri::async_runtime::spawn_blocking(move || url_shortcut_icon(&p)).await {
            if let Ok(mut c) = cache.lock() {
                c.insert(cache_key.clone(), icon.clone());
            }
            schedule_icon_cache_save(app.clone());
            return Ok(Some(icon));
        }
    }

    let is_uwp_host = path.to_lowercase().contains("applicationframehost.exe");
    let stale_store_path = path.to_lowercase().contains("\\windowsapps\\") && !std::path::Path::new(&path).exists();
    let match_by_name = is_uwp_host || stale_store_path;
    let lookup_name: Option<String> = name.clone().or_else(|| {
        if stale_store_path {
            std::path::Path::new(&path).file_stem().map(|s| s.to_string_lossy().to_string())
        } else {
            None
        }
    });

    if match_by_name {
        let apps_cache = INSTALLED_APPS_CACHE.get_or_init(|| std::sync::Mutex::new(Vec::new()));
        let empty = apps_cache.lock().map(|a| a.is_empty()).unwrap_or(true);
        if empty && !IS_SCANNING.load(Ordering::Relaxed) { crate::services::trigger_app_scan(); }
        let start = std::time::Instant::now();
        while IS_SCANNING.load(Ordering::Relaxed) && start.elapsed() < std::time::Duration::from_secs(10) {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
    }

    let mut matched_app_path: Option<String> = None;
    if let Some(apps_cache) = INSTALLED_APPS_CACHE.get() {
        if let Ok(apps) = apps_cache.lock() {
            let scanned = apps.iter().find(|a| {
                a.icon.is_some()
                    && ((a.path == path && (!is_pwa_args || a.args == args))
                        || (match_by_name && lookup_name.as_deref().is_some_and(|n| a.name.eq_ignore_ascii_case(n))))
            });
            if let Some(scanned) = scanned {
                let icon = scanned.icon.clone().unwrap();
                if let Ok(mut c) = cache.lock() {
                    c.insert(cache_key.clone(), icon.clone());
                }
                schedule_icon_cache_save(app.clone());
                return Ok(Some(icon));
            }
            if match_by_name {
                matched_app_path = apps
                    .iter()
                    .find(|a| lookup_name.as_deref().is_some_and(|n| a.name.eq_ignore_ascii_case(n)))
                    .map(|a| a.path.clone());
            }
        }
    }

    if !is_browser_host_process(&browser_check_path) || name.is_none() {
        let path_for_pin = path.clone();
        // SAFETY: Initializes MTA COM on this blocking worker thread and balances `CoUninitialize` only when `CoInitializeEx` succeeds.
        let pin_icon = tauri::async_runtime::spawn_blocking(move || unsafe {
            use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED, CoUninitialize};
            let com = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let icon = crate::taskbar_pins::icon_for_target(&path_for_pin);
            if com { CoUninitialize(); }
            icon
        }).await.unwrap_or(None);

        if let Some(icon) = pin_icon {
            if let Ok(mut c) = cache.lock() { c.insert(cache_key.clone(), icon.clone()); }
            schedule_icon_cache_save(app.clone());
            return Ok(Some(icon));
        }
    }

    let cached = cache.lock().ok().and_then(|c| c.get(&cache_key).cloned());
    if let Some(icon) = cached {
        let stale = tauri::async_runtime::spawn_blocking({
            let icon = icon.clone();
            move || is_generic_icon(&icon)
        })
        .await
        .unwrap_or(false);
        if !stale {
            return Ok(Some(icon));
        }
        if let Ok(mut c) = cache.lock() { c.remove(&cache_key); }
    }

    // Resolve bare names (notepad.exe) first so Store packages get their own logo, not the System32 stub.
    let mut path = matched_app_path.unwrap_or(path);
    if !path.contains('\\') && !path.contains('/') {
        if let Some(resolved) = resolve_executable_path(&path) {
            path = resolved;
        }
    }
    if let Some(moved) = crate::utils::moved_squirrel_exe(&path) {
        path = moved;
    }

    // Strategy 2: shell-resolved icons for Store/UWP/PWA ids and exes inside MSIX packages.
    let aumid_opt = if is_aumid_path(&path) {
        Some(path.trim().to_string())
    } else {
        None
    };
    let packaged_exe = path.to_lowercase().contains("\\windowsapps\\");
    if aumid_opt.is_some() || packaged_exe {
        let path_owned = path.clone();
        let result = tauri::async_runtime::spawn_blocking(move || {
            // SAFETY: Initializes STA COM on this blocking worker thread before Shell COM calls.
            let com_ok = unsafe { windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_APARTMENTTHREADED).is_ok() };
            let icon = match aumid_opt {
                Some(aumid) => icon_from_aumid(&aumid),
                None => packaged_exe_icon(&path_owned),
            };
            // SAFETY: Balances the matching successful `CoInitializeEx` on this thread after Shell COM objects are dropped.
            if com_ok { unsafe { windows::Win32::System::Com::CoUninitialize(); } }
            icon
        }).await.unwrap_or(None);

        if let Some(base64) = result {
            if let Ok(mut c) = cache.lock() { c.insert(cache_key.clone(), base64.clone()); }
            schedule_icon_cache_save(app);
            return Ok(Some(base64));
        }
    }

    // Strategy 3: Extract icon from live window HWND
    if let Some(h) = hwnd {
        let path_owned = path.clone();
        // SAFETY: Runs on a blocking worker thread with RAII `ComGuard::mta()`; `h_hwnd` is queried with `SMTO_ABORTIFHUNG` and borrowed `HICON` handles are checked valid before `icon_to_base64`.
        let result = tauri::async_runtime::spawn_blocking(move || unsafe {
            use windows::Win32::UI::WindowsAndMessaging::{GetClassLongPtrW, GCLP_HICON, WM_GETICON, ICON_BIG, SendMessageTimeoutW, SMTO_ABORTIFHUNG};

            let _com = crate::utils::ComGuard::mta();

            // Browser-hosted PWAs only show the browser icon on the window, so go by the
            // window's AUMID (command line as fallback).
            if is_browser_host_process(&path_owned) {
                if let Some(icon) = pwa_icon_for_window(HWND(h as *mut _), &path_owned) {
                    return Some(icon);
                }
            }

            let h_hwnd = HWND(h as *mut _);
            
            // Qt apps such as VLC register their windows with the stock application icon.
            let stock = windows::Win32::UI::WindowsAndMessaging::LoadIconW(
                None,
                windows::Win32::UI::WindowsAndMessaging::IDI_APPLICATION,
            )
            .unwrap_or_default();
            let mut h_icon = windows::Win32::UI::WindowsAndMessaging::HICON(GetClassLongPtrW(h_hwnd, GCLP_HICON) as *mut _);
            if h_icon.is_invalid() {
                h_icon = windows::Win32::UI::WindowsAndMessaging::HICON(GetClassLongPtrW(h_hwnd, windows::Win32::UI::WindowsAndMessaging::GCL_HICON) as *mut _);
            }

            if h_icon.is_invalid() || h_icon == stock {
                let mut res = 0usize;
                let _ = SendMessageTimeoutW(h_hwnd, WM_GETICON, windows::Win32::Foundation::WPARAM(ICON_BIG as usize), windows::Win32::Foundation::LPARAM(0), SMTO_ABORTIFHUNG, 250, Some(&mut res));
                if res != 0 { h_icon = windows::Win32::UI::WindowsAndMessaging::HICON(res as *mut _); }
            }
            
            if !h_icon.is_invalid() && h_icon != stock {
                icon_to_base64(h_icon).filter(|b64| !is_generic_icon(b64))
            } else {
                None
            }
        }).await.unwrap_or(None);

        if let Some(base64) = result {
            if let Ok(mut c) = cache.lock() {
                c.insert(cache_key.clone(), base64.clone());
            }
            schedule_icon_cache_save(app);
            return Ok(Some(base64));
        }

        // Strategy 3b: If `path` is a shell ID, missing path, or `ApplicationFrameHost.exe`,
        // resolve the real executable from the live window's process (or hosted UWP CoreWindow)
        // so packaged Store apps get their manifest logo and desktop apps like Brave fall through
        // to their real `.exe` in Strategy 4 instead of leaving a letter tile.
        if should_try_hwnd_exe_fallback(&path) {
            let live_exe = tauri::async_runtime::spawn_blocking(move || resolve_live_exe_for_hwnd(h))
                .await
                .unwrap_or(None);
            if let Some(exe) = live_exe {
                if exe.to_ascii_lowercase().contains("\\windowsapps\\") {
                    let exe_for_pkg = exe.clone();
                    let pkg_icon = tauri::async_runtime::spawn_blocking(move || {
                        // SAFETY: Initializes STA COM on this blocking worker thread before Shell COM calls.
                        let com_ok = unsafe {
                            windows::Win32::System::Com::CoInitializeEx(
                                None,
                                windows::Win32::System::Com::COINIT_APARTMENTTHREADED,
                            )
                            .is_ok()
                        };
                        let icon = packaged_exe_icon(&exe_for_pkg);
                        if com_ok {
                            // SAFETY: Balances the matching successful `CoInitializeEx` on this thread after `packaged_exe_icon` drops its COM objects.
                            unsafe { windows::Win32::System::Com::CoUninitialize(); }
                        }
                        icon
                    })
                    .await
                    .unwrap_or(None);
                    if let Some(base64) = pkg_icon {
                        if let Ok(mut c) = cache.lock() {
                            c.insert(cache_key.clone(), base64.clone());
                        }
                        schedule_icon_cache_save(app);
                        return Ok(Some(base64));
                    }
                }
                path = exe;
            }
        }
    }

    // Strategy 4: Extract icon from file path
    let path_clone = path.clone();
    let ck_clone = cache_key.clone();
    let extra_args = args.clone();
    // SAFETY: Initializes STA COM with balanced `CoUninitialize`, passes NUL-terminated `path_u16` and zeroed `SHFILEINFOW` to `SHGetFileInfoW`, and destroys `shfi.hIcon` via `DestroyIcon`.
    let file_icon = tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED, CoUninitialize};
        use windows::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON};
        use windows::Win32::UI::WindowsAndMessaging::DestroyIcon;
        
        let com_ok = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
        let result = {
            let (mut actual_path, mut resolved_args) = if path_clone.to_lowercase().ends_with(".lnk") {
                resolve_shortcut(&path_clone).unwrap_or((path_clone.clone(), String::new()))
            } else {
                (path_clone.clone(), String::new())
            };
            if resolved_args.is_empty() {
                if let Some(a) = extra_args {
                    resolved_args = a;
                }
            }

            // Shortcuts can have their own icon file (Firefox web apps).
            let mut icon_data = if path_clone.to_lowercase().ends_with(".lnk") {
                get_shortcut_icon_location(&path_clone).and_then(|p| image_file_to_base64(&p))
            } else {
                None
            };

            // Web apps keep their icon in the browser profile.
            if icon_data.is_none() {
                if let Some(pwa_icon_path) = find_browser_pwa_icon(&actual_path, &resolved_args) {
                    icon_data = image_file_to_base64(&pwa_icon_path);
                }
            }

            // UWP shortcuts launch `explorer.exe shell:AppsFolder\<AUMID>`.
            if icon_data.is_none() {
                if let Some(aumid) = extract_arg(&resolved_args, "shell:AppsFolder\\") {
                    icon_data = icon_from_aumid(&aumid);
                }
            }

            if let Some(icon) = icon_data {
                if let Ok(mut lock) = ICON_CACHE.get().unwrap().lock() { lock.insert(ck_clone, icon.clone()); }
                if com_ok { CoUninitialize(); }
                return Some(icon);
            }

            // Robust path resolution for common apps
            if !std::path::Path::new(&actual_path).is_absolute() {
                let lower = actual_path.to_lowercase();
                if lower == "code" || lower == "code.exe" {
                    if let Ok(home) = std::env::var("USERPROFILE") {
                        let p = format!("{}\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe", home);
                        if std::path::Path::new(&p).exists() { actual_path = p; }
                    }
                } else if lower == "msedge" || lower == "msedge.exe" {
                    let candidates = [
                        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                    ];
                    for c in &candidates {
                        if std::path::Path::new(c).exists() { actual_path = c.to_string(); break; }
                    }
                } else if lower == "notepad" || lower == "notepad.exe" {
                    let candidates = [
                        r"C:\Windows\System32\notepad.exe",
                        r"C:\Windows\notepad.exe",
                    ];
                    for c in &candidates {
                        if std::path::Path::new(c).exists() { actual_path = c.to_string(); break; }
                    }
                } else if lower == "explorer" || lower == "explorer.exe" {
                    let p = r"C:\Windows\explorer.exe";
                    if std::path::Path::new(p).exists() { actual_path = p.to_string(); }
                }
            }

            if actual_path.to_lowercase().starts_with("shell:") {
                if let Some(icon) = crate::utils::icon_from_parsing_name(&actual_path) {
                    if let Ok(mut lock) = ICON_CACHE.get().unwrap().lock() { lock.insert(ck_clone, icon.clone()); }
                    if com_ok { CoUninitialize(); }
                    return Some(icon);
                }
            }

            if is_application_frame_host(&actual_path) {
                if com_ok { CoUninitialize(); }
                return None;
            }

            let mut shfi: SHFILEINFOW = std::mem::zeroed();
            let icon_path = &actual_path;
            let path_u16: Vec<u16> = icon_path.encode_utf16().chain(std::iter::once(0)).collect();
            let res = SHGetFileInfoW(windows::core::PCWSTR(path_u16.as_ptr()), Default::default(), Some(&mut shfi), std::mem::size_of::<SHFILEINFOW>() as u32, SHGFI_ICON | SHGFI_LARGEICON);

            if res != 0 && !shfi.hIcon.is_invalid() {
                let shfi_icon = icon_to_base64(shfi.hIcon);
                let _ = DestroyIcon(shfi.hIcon);
                let is_generic = shfi_icon.as_deref().is_some_and(is_generic_icon);
                let (base64_icon, should_cache) = if is_generic {
                    match icon_from_exe_neighbourhood(&actual_path) {
                        Some(better) => (Some(better), true),
                        // Keep the shell fallback uncached so the dock doesn't render a blank icon
                        // while still allowing a real icon to replace it later (#170).
                        None => (shfi_icon, false),
                    }
                } else {
                    (shfi_icon, true)
                };
                if should_cache {
                    if let Some(ref base64) = base64_icon {
                        if let Ok(mut lock) = ICON_CACHE.get().unwrap().lock() { lock.insert(ck_clone, base64.clone()); }
                    }
                }
                Some(base64_icon)
            } else { None }
        };
        if com_ok { CoUninitialize(); }
        result.flatten()
    }).await.map_err(|e| e.to_string())?;

    if file_icon.is_some() {
        schedule_icon_cache_save(app);
    } else {
        log_failed_icon_lookup(&cache_key, &original_path, &path, name.as_deref(), hwnd);
    }
    Ok(file_icon)
}
