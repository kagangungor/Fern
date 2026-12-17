use std::collections::HashMap;
use tauri::{AppHandle, Manager};
use windows::Win32::Foundation::{HWND, LPARAM};
use windows::Win32::UI::WindowsAndMessaging::EnumWindows;

use crate::services::enum_windows_proc;
use crate::types::AppInfo;

use super::start_menu::{
    dismiss_start_menu_if_open, is_shell_tray_window, is_start_menu_window,
    should_minimize_on_focus_click,
};

#[tauri::command]
pub async fn get_active_windows(app: AppHandle) -> Vec<AppInfo> {
    let split_profiles = crate::utils::get_setting_str(&app, "fern-dock-split-profiles").as_deref() == Some("true")
        || crate::utils::setting_flag("fern-dock-split-profiles");
    tauri::async_runtime::spawn_blocking(move || {
        // COM is needed here, each window's AppUserModelID comes from the shell property store.
        let _com = crate::utils::ComGuard::mta();

        let mut apps: Vec<AppInfo> = Vec::new();
        // SAFETY: `apps` lives on the stack for the synchronous duration of `EnumWindows`.
        unsafe {
            let _ = EnumWindows(Some(enum_windows_proc), LPARAM(&mut apps as *mut Vec<AppInfo> as isize));
        }

        if split_profiles {
            for app in &mut apps {
                if let Some(profile) = app
                    .hwnd
                    .and_then(|h| super::super::icons::browser_window_profile(HWND(h as *mut _), &app.path))
                {
                    app.name = profile.name;
                    app.args = profile.directory.map(|dir| format!("--profile-directory=\"{dir}\""));
                }
            }
        }

        let mut grouped: HashMap<String, AppInfo> = HashMap::new();
        
        for app in apps {
            let path = app.path.to_lowercase();
            let name = app.name.to_lowercase();
            
            // For host processes (Edge, Chrome, Brave, ApplicationFrameHost), use path + name 
            // so that different PWAs/UWP apps are separate dock items.
            let key = if path.contains("msedge.exe") || path.contains("chrome.exe") || path.contains("brave.exe") || path.contains("applicationframehost.exe") {
                format!("{}:{}", path, name)
            } else if let Some(ref exe) = app.executable {
                format!("{}:{}", path, exe.to_lowercase())
            } else {
                path.clone()
            };

            if let Some(existing) = grouped.get_mut(&key) {
                let items_to_add = app.all_hwnds.unwrap_or_else(|| vec![(app.hwnd.unwrap_or(0), app.name.clone())]);
                if let Some(ref mut hwnds) = existing.all_hwnds {
                    hwnds.extend(items_to_add);
                } else {
                    let mut list = vec![(existing.hwnd.unwrap_or(0), existing.name.clone())];
                    list.extend(items_to_add);
                    existing.all_hwnds = Some(list);
                }
            } else {
                let mut new_app = app.clone();
                if new_app.all_hwnds.is_none() {
                    new_app.all_hwnds = Some(vec![(app.hwnd.unwrap_or(0), app.name.clone())]);
                }
                grouped.insert(key, new_app);
            }
        }

        let focus_guard = if let Some(map) = crate::state::FOCUS_TIMESTAMPS.get() {
            map.lock().ok()
        } else {
            None
        };

        let mut result_apps: Vec<AppInfo> = grouped.into_values().collect();

        for app in &mut result_apps {
            if let Some(ref mut hwnds) = app.all_hwnds {
                hwnds.sort_by(|a, b| {
                    let ts_a = focus_guard.as_ref()
                        .and_then(|g| g.get(&a.0))
                        .copied()
                        .unwrap_or(0);
                    let ts_b = focus_guard.as_ref()
                        .and_then(|g| g.get(&b.0))
                        .copied()
                        .unwrap_or(0);
                    ts_b.cmp(&ts_a)
                });
            }
        }

        result_apps
    }).await.unwrap_or_default()
}

// SAFETY: Activates a caller-supplied top-level `HWND`; thread input attachment is always paired with detach.
pub(super) unsafe fn force_set_foreground(hwnd: HWND) {
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId,
        SetForegroundWindow, SwitchToThisWindow,
    };

    let _ = SetForegroundWindow(hwnd);
    if GetForegroundWindow() != hwnd || crate::utils::is_window_iconic(hwnd) {
        SwitchToThisWindow(hwnd, true);
    }
    if GetForegroundWindow() != hwnd {
        let mine = GetCurrentThreadId();
        let front = GetWindowThreadProcessId(GetForegroundWindow(), None);
        let attached = front != 0 && front != mine && AttachThreadInput(mine, front, true).as_bool();
        let _ = SetForegroundWindow(hwnd);
        let _ = BringWindowToTop(hwnd);
        if attached {
            let _ = AttachThreadInput(mine, front, false);
        }
    }
}

static PREVIOUS_FOREGROUND: std::sync::Mutex<Option<(isize, isize)>> = std::sync::Mutex::new(None);

static LAST_FOCUS_CLICK: std::sync::Mutex<Option<(isize, i64)>> = std::sync::Mutex::new(None);

fn is_repeat_click(hwnd: isize) -> bool {
    let now = crate::utils::get_now_ms();
    let Ok(mut guard) = LAST_FOCUS_CLICK.lock() else { return false };
    let repeat = matches!(*guard, Some((last_hwnd, at)) if last_hwnd == hwnd && now - at < 350);
    if !repeat {
        *guard = Some((hwnd, now));
    }
    repeat
}

// SAFETY: Walks z-order from `hwnd` using Win32 window queries and activates the first eligible window behind it.
unsafe fn send_behind(hwnd: HWND) {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindow, GetWindowTextLengthW, IsWindow, GW_HWNDNEXT, WS_EX_TOOLWINDOW,
    };
    let my_pid = std::process::id();
    let usable = |h: HWND| {
        if h == hwnd
            || !IsWindow(Some(h)).as_bool()
            || !crate::utils::is_window_visible(h)
            || crate::utils::is_window_iconic(h)
        {
            return false;
        }
        crate::utils::window_pid(h) != my_pid
    };

    let previous = PREVIOUS_FOREGROUND.lock().ok().and_then(|g| *g).filter(|(target, _)| *target == hwnd.0 as isize);
    if let Some((_, prev)) = previous {
        let prev = HWND(prev as *mut _);
        if usable(prev) {
            force_set_foreground(prev);
            crate::diagnostics::log(&format!("focus: sent {:?} behind by activating the previous window {:?}", hwnd.0, prev.0));
            return;
        }
    }

    let mut next = GetWindow(hwnd, GW_HWNDNEXT);
    while let Ok(candidate) = next {
        let is_tool = (crate::utils::window_ex_style(candidate) & WS_EX_TOOLWINDOW.0) != 0;
        if usable(candidate) && !is_tool && GetWindowTextLengthW(candidate) > 0 {
            force_set_foreground(candidate);
            crate::diagnostics::log(&format!("focus: sent {:?} behind by activating the next window {:?}", hwnd.0, candidate.0));
            return;
        }
        next = GetWindow(candidate, GW_HWNDNEXT);
    }
    crate::diagnostics::log(&format!("focus: found no window to activate behind {:?}", hwnd.0));
}

fn workspace_offset(
    monitor: &windows::Win32::Graphics::Gdi::MONITORINFO,
    tool_window: bool,
) -> (i32, i32) {
    if tool_window {
        (0, 0)
    } else {
        (
            monitor.rcWork.left - monitor.rcMonitor.left,
            monitor.rcWork.top - monitor.rcMonitor.top,
        )
    }
}

fn shift_rect(
    rect: windows::Win32::Foundation::RECT,
    (dx, dy): (i32, i32),
) -> windows::Win32::Foundation::RECT {
    windows::Win32::Foundation::RECT {
        left: rect.left + dx,
        top: rect.top + dy,
        right: rect.right + dx,
        bottom: rect.bottom + dy,
    }
}

pub(in crate::commands) fn on_screen_restore_rect(
    normal: windows::Win32::Foundation::RECT,
    work: windows::Win32::Foundation::RECT,
) -> windows::Win32::Foundation::RECT {
    let work_w = work.right - work.left;
    let work_h = work.bottom - work.top;
    let fit = |size: i32, available: i32| {
        if size >= available / 3 {
            size.min(available)
        } else {
            available * 2 / 3
        }
    };
    let w = fit(normal.right - normal.left, work_w);
    let h = fit(normal.bottom - normal.top, work_h);
    let left = work.left + (work_w - w) / 2;
    let top = work.top + (work_h - h) / 2;
    windows::Win32::Foundation::RECT {
        left,
        top,
        right: left + w,
        bottom: top + h,
    }
}

fn restore_rect_on_monitor(
    on_screen: windows::Win32::Foundation::RECT,
    target: &windows::Win32::Graphics::Gdi::MONITORINFO,
    tool_window: bool,
) -> windows::Win32::Foundation::RECT {
    let (dx, dy) = workspace_offset(target, tool_window);
    shift_rect(on_screen_restore_rect(on_screen, target.rcWork), (-dx, -dy))
}

// SAFETY: Reads/updates `WINDOWPLACEMENT` on a valid top-level `HWND` with initialized struct sizes.
unsafe fn bring_restore_position_on_screen(hwnd: HWND) {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromPoint, MonitorFromRect, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        MONITOR_DEFAULTTOPRIMARY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetWindowPlacement, SetWindowPlacement, WINDOWPLACEMENT, WS_EX_TOOLWINDOW,
    };

    let mut placement = WINDOWPLACEMENT {
        length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
        ..Default::default()
    };
    if GetWindowPlacement(hwnd, &mut placement).is_err() {
        return;
    }

    let monitor_info = |monitor| {
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        GetMonitorInfoW(monitor, &mut info)
            .as_bool()
            .then_some(info)
    };
    let tool_window = (crate::utils::window_ex_style(hwnd) & WS_EX_TOOLWINDOW.0) != 0;
    let normal = placement.rcNormalPosition;
    let Some(source) = monitor_info(MonitorFromRect(&normal, MONITOR_DEFAULTTONEAREST)) else {
        return;
    };
    let on_screen = shift_rect(normal, workspace_offset(&source, tool_window));
    if crate::utils::monitor_info_from_rect(&on_screen).is_some() {
        return;
    }

    let mut cursor = POINT::default();
    let _ = GetCursorPos(&mut cursor);
    let Some(target) = monitor_info(MonitorFromPoint(cursor, MONITOR_DEFAULTTOPRIMARY)) else {
        return;
    };
    placement.rcNormalPosition = restore_rect_on_monitor(on_screen, &target, tool_window);
    let _ = SetWindowPlacement(hwnd, &placement);
}

fn last_focused_window() -> Option<HWND> {
    let map = crate::state::FOCUS_TIMESTAMPS.get()?.lock().ok()?;
    let (&last, _) = map.iter().max_by_key(|(_, &at)| at)?;
    let last = HWND(last as *mut _);
    // SAFETY: `IsWindow` safely validates any raw `HWND` value.
    unsafe { windows::Win32::UI::WindowsAndMessaging::IsWindow(Some(last)) }
        .as_bool()
        .then_some(last)
}

#[tauri::command]
pub async fn focus_window(app: AppHandle, hwnd: isize) {
    if is_repeat_click(hwnd) {
        return;
    }
    let dock_hwnds: Vec<isize> = app
        .webview_windows()
        .iter()
        .filter(|(label, _)| crate::state::is_dock_label(label))
        .filter_map(|(_, window)| window.hwnd().ok().map(|h| h.0 as isize))
        .collect();
    // SAFETY: Runs Win32 show/restore/minimize/foreground calls on the blocking pool for a user-selected `HWND`.
    tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{
            GA_ROOTOWNER, GetAncestor, GetForegroundWindow, ShowWindow,
            SW_MINIMIZE, SW_RESTORE, SW_SHOW,
        };
        let hwnd = HWND(hwnd as *mut _);
        let my_pid = std::process::id();

        let dismissed_start = dismiss_start_menu_if_open();
        let foreground_before = GetForegroundWindow();
        if !foreground_before.is_invalid()
            && foreground_before != hwnd
            && !is_start_menu_window(foreground_before)
        {
            if crate::utils::window_pid(foreground_before) != my_pid {
                if let Ok(mut guard) = PREVIOUS_FOREGROUND.lock() {
                    *guard = Some((hwnd.0 as isize, foreground_before.0 as isize));
                }
            }
        }

        if !crate::utils::is_window_visible(hwnd) {
            crate::diagnostics::log(&format!("focus: showing hidden {:?} with SW_RESTORE", hwnd.0));
            let _ = ShowWindow(hwnd, SW_SHOW);
            bring_restore_position_on_screen(hwnd);
            let _ = ShowWindow(hwnd, SW_RESTORE);
            force_set_foreground(hwnd);
        } else if crate::utils::is_window_iconic(hwnd) {
            crate::diagnostics::log(&format!("focus: restoring iconic {:?} with SW_RESTORE", hwnd.0));
            bring_restore_position_on_screen(hwnd);
            let _ = ShowWindow(hwnd, SW_RESTORE);
            force_set_foreground(hwnd);
        } else {
            // Only minimize when this exact window (or an owned popup/dialog via GA_ROOTOWNER)
            // is in front, never when another window from the same process is active.
            let fg = GetForegroundWindow();
            let fg_raw = if fg.is_invalid() { 0 } else { fg.0 as isize };
            let fg_root_owner = if fg_raw != 0 {
                GetAncestor(fg, GA_ROOTOWNER).0 as isize
            } else {
                0
            };
            let is_dock_fg = dock_hwnds.contains(&fg_raw);
            let fg_is_shell_surface = fg_raw != 0 && (is_start_menu_window(fg) || is_shell_tray_window(fg));
            let last_focused = last_focused_window().map(|h| h.0 as isize);
            let should_minimize = should_minimize_on_focus_click(
                hwnd.0 as isize,
                fg_raw,
                fg_root_owner,
                is_dock_fg,
                dismissed_start,
                fg_is_shell_surface,
                last_focused,
            );

            if should_minimize {
                // Only grab a ~2ms raw pixel copy if THUMBNAIL_CACHE doesn't already have a recent
                // entry, then minimize IMMEDIATELY and resize/PNG-encode on a background thread so
                // clicking the dock icon feels instantaneous.
                let hwnd_key = hwnd.0 as isize;
                let skip_gdi_snapshot = crate::utils::is_chrome_window(hwnd)
                    && crate::live_preview::is_composition_enabled();
                let has_fresh_cache = skip_gdi_snapshot
                    || crate::state::THUMBNAIL_CACHE
                        .get()
                        .and_then(|c| c.lock().ok())
                        .and_then(|g| g.get(&hwnd_key).map(|(_, ts)| *ts))
                        .is_some_and(|ts| crate::utils::get_now_ms().saturating_sub(ts) < 5_000);
                let raw_snapshot = if has_fresh_cache {
                    None
                } else {
                    crate::utils::capture_hwnd_raw_bgra_in_front(hwnd)
                };
                let _ = ShowWindow(hwnd, SW_MINIMIZE);
                if let Some((pixels, w, h)) = raw_snapshot {
                    std::thread::spawn(move || {
                        if let Some(img) = crate::utils::encode_thumbnail(pixels, w, h, 320, 200) {
                            let cache = crate::state::THUMBNAIL_CACHE.get_or_init(|| {
                                std::sync::Mutex::new(std::collections::HashMap::new())
                            });
                            if let Ok(mut guard) = cache.lock() {
                                guard.insert(hwnd_key, (img, crate::utils::get_now_ms()));
                            }
                        }
                    });
                }
                if !crate::utils::is_window_iconic(hwnd) {
                    use windows::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, SC_MINIMIZE, SMTO_ABORTIFHUNG, WM_SYSCOMMAND};
                    let _ = SendMessageTimeoutW(
                        hwnd,
                        WM_SYSCOMMAND,
                        windows::Win32::Foundation::WPARAM(SC_MINIMIZE as usize),
                        windows::Win32::Foundation::LPARAM(0),
                        SMTO_ABORTIFHUNG,
                        300,
                        None,
                    );
                }
                let minimized = crate::utils::is_window_iconic(hwnd);
                crate::diagnostics::log(&format!("focus: minimize of {:?} worked: {minimized}", hwnd.0));
                if !minimized {
                    send_behind(hwnd);
                }
            } else {
                crate::diagnostics::log(&format!("focus: bringing {:?} to foreground", hwnd.0));
                force_set_foreground(hwnd);
            }
        }
    }).await.unwrap_or_default();
}

/// Brings a window to the foreground and restores it if minimized.
/// Unlike `focus_window`, this NEVER minimizes the window, making it safe for hover-to-activate / drag-and-drop.
#[tauri::command]
pub async fn bring_hwnd_to_front(hwnd: isize) {
    // SAFETY: Restores and raises a target `HWND`; thread input attachment is always paired with detach.
    tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
        use windows::Win32::UI::WindowsAndMessaging::{
            BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId, SetWindowPos,
            ShowWindow, HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOMOVE, SWP_NOSIZE, SW_RESTORE, SW_SHOW, WS_EX_TOPMOST,
        };
        dismiss_start_menu_if_open();
        let hwnd = windows::Win32::Foundation::HWND(hwnd as *mut _);
        if !crate::utils::is_window_visible(hwnd) {
            let _ = ShowWindow(hwnd, SW_SHOW);
            bring_restore_position_on_screen(hwnd);
            let _ = ShowWindow(hwnd, SW_RESTORE);
        } else if crate::utils::is_window_iconic(hwnd) {
            bring_restore_position_on_screen(hwnd);
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }

        let mine = GetCurrentThreadId();
        let front = GetWindowThreadProcessId(GetForegroundWindow(), None);
        let attached = front != 0 && front != mine && AttachThreadInput(mine, front, true).as_bool();

        force_set_foreground(hwnd);
        let _ = BringWindowToTop(hwnd);
        if (crate::utils::window_ex_style(hwnd) & WS_EX_TOPMOST.0) == 0 {
            let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
            let _ = SetWindowPos(hwnd, Some(HWND_NOTOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
        }

        if attached {
            let _ = AttachThreadInput(mine, front, false);
        }
    })
    .await
    .unwrap_or_default();
}

/// Focuses one window of a multi-window item. hwnds are most recent first: if none is
/// in front take the first, otherwise go to the next one so clicks cycle through all of them.
#[tauri::command]
pub async fn focus_app_windows(hwnds: Vec<isize>) {
    if let Some(&first) = hwnds.first() {
        if is_repeat_click(first) {
            return;
        }
    }
    // SAFETY: Cycles foreground focus across a user-selected app's top-level `HWND` ring.
    tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{
            GetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOW,
        };
        dismiss_start_menu_if_open();
        let Some(&most_recent) = hwnds.first() else {
            return;
        };
        let foreground = GetForegroundWindow().0 as isize;
        let mut ring = hwnds.clone();
        ring.sort_unstable();
        let target = match ring.iter().position(|&h| h == foreground) {
            Some(i) => ring[(i + 1) % ring.len()],
            None => most_recent,
        };

        let hwnd = HWND(target as *mut _);
        if !crate::utils::is_window_visible(hwnd) {
            crate::diagnostics::log(&format!("focus_app_windows: showing hidden {:?} with SW_SHOW", hwnd.0));
            let _ = ShowWindow(hwnd, SW_SHOW);
        }
        if crate::utils::is_window_iconic(hwnd) {
            crate::diagnostics::log(&format!("focus_app_windows: restoring iconic {:?} with SW_RESTORE", hwnd.0));
            bring_restore_position_on_screen(hwnd);
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        if crate::utils::is_window_iconic(hwnd) {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        force_set_foreground(hwnd);
        let fg_ok = GetForegroundWindow() == hwnd;
        crate::diagnostics::log(&format!("focus_app_windows: SetForegroundWindow({:?}) -> {fg_ok}", hwnd.0));
    })
    .await
    .unwrap_or_default();
}
