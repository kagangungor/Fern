//! Native Windows Shell context menu (`IContextMenu`) for Dock app items.
//!
//! Runs on a dedicated COM STA thread so the UI thread and Tokio workers never block,
//! filters out file-management verbs that do not belong in an app launcher (`delete`,
//! `cut`, `copy`, `link`, `rename`), cleans up redundant separators, and holds
//! `MENU_IS_OPEN` while the popup is visible so Smart/Peek Dock stays open.

use std::sync::atomic::Ordering;
use std::sync::{mpsc, OnceLock};
use std::time::Instant;

use windows::core::{Interface, PCSTR, PCWSTR, PSTR};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::System::Com::{
    CoInitializeEx, CoTaskMemFree, COINIT_APARTMENTTHREADED,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    IContextMenu, IContextMenu2, IContextMenu3, IShellFolder, SHBindToParent, SHParseDisplayName,
    CMIC_MASK_PTINVOKE, CMF_NORMAL, CMINVOKECOMMANDINFO, CMINVOKECOMMANDINFOEX, GCS_VERBW,
    SEE_MASK_UNICODE,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreatePopupMenu, CreateWindowExW, DefWindowProcW, DeleteMenu, DestroyMenu, DestroyWindow,
    GetCursorPos, GetMenuItemCount, GetMenuItemInfoW, GetWindowLongPtrW, GetWindowRect,
    PostMessageW, RegisterClassW, SetForegroundWindow, SetWindowLongPtrW, SetWindowPos,
    TrackPopupMenuEx, GWLP_USERDATA, HMENU, HWND_TOPMOST, MENUITEMINFOW, MF_BYPOSITION,
    MFT_SEPARATOR, MIIM_FTYPE, MIIM_ID, MIIM_SUBMENU, SWP_NOACTIVATE, SWP_NOSIZE, SW_SHOWNORMAL,
    TPM_BOTTOMALIGN, TPM_CENTERALIGN, TPM_RETURNCMD, TPM_RIGHTBUTTON, WM_DRAWITEM,
    WM_INITMENUPOPUP, WM_MEASUREITEM, WM_MENUCHAR, WM_NULL, WNDCLASSW, WS_EX_TOOLWINDOW,
    WS_EX_TOPMOST, WS_POPUP,
};

const CMD_FIRST: u32 = 1;
const CMD_LAST: u32 = 0x7FFF;

/// Canonical Windows Shell verbs that make sense on a file in Explorer, not on a dock launcher.
const DISALLOWED_VERBS: &[&str] = &["delete", "cut", "copy", "link", "rename"];

pub(crate) fn is_disallowed_shell_verb(verb: &str) -> bool {
    let clean = verb.trim().to_ascii_lowercase();
    DISALLOWED_VERBS.contains(&clean.as_str())
}

/// Returns the 0-based indices of separator items that should be removed to avoid leading,
/// trailing, or consecutive separators after filtering verbs.
pub(crate) fn redundant_separator_indices(is_separator: &[bool]) -> Vec<usize> {
    let mut to_remove = Vec::new();
    let mut last_kept_was_sep = true; // treats leading separators as redundant
    let mut last_kept_sep_idx: Option<usize> = None;

    for (idx, &sep) in is_separator.iter().enumerate() {
        if sep {
            if last_kept_was_sep {
                to_remove.push(idx);
            } else {
                last_kept_was_sep = true;
                last_kept_sep_idx = Some(idx);
            }
        } else {
            last_kept_was_sep = false;
            last_kept_sep_idx = None;
        }
    }

    if let Some(trailing_sep) = last_kept_sep_idx {
        to_remove.push(trailing_sep);
    }

    to_remove
}

fn is_non_shell_dock_target(path: &str) -> bool {
    let trimmed = path.trim();
    trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("start")
        || trimmed.eq_ignore_ascii_case("fern-calendar")
        || trimmed.eq_ignore_ascii_case("fern-settings")
}

fn resolve_target_parsing_name(path: &str, hwnd: Option<isize>) -> Option<String> {
    if is_non_shell_dock_target(path) {
        return None;
    }

    let trimmed = path.trim().trim_matches('"');
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("shell:") {
        return Some(trimmed.to_string());
    }
    if crate::commands::is_aumid_path(trimmed) {
        return Some(crate::commands::shell_parsing_name_for_aumid(trimmed));
    }

    let mut candidate = trimmed.to_string();
    if !candidate.contains('\\') && !candidate.contains('/') {
        if let Some(resolved) = crate::utils::resolve_executable_path(&candidate) {
            candidate = resolved;
        }
    }
    if let Some(moved) = crate::utils::moved_squirrel_exe(&candidate) {
        candidate = moved;
    }

    if std::path::Path::new(&candidate).exists() {
        return Some(candidate);
    }

    if let Some(h) = hwnd {
        if let Some(live) = process_exe_for_hwnd(h) {
            if std::path::Path::new(&live).exists() {
                return Some(live);
            }
        }
    }

    None
}

fn process_exe_for_hwnd(hwnd_raw: isize) -> Option<String> {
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

struct MenuMessageCtx {
    cm2: Option<IContextMenu2>,
    cm3: Option<IContextMenu3>,
}

// SAFETY: Win32 window procedure; `GWLP_USERDATA` points to a stack-pinned `MenuMessageCtx` on the STA thread until zeroed before `DestroyWindow`.
unsafe extern "system" fn shell_menu_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const MenuMessageCtx;
    if !ptr.is_null() {
        let ctx = &*ptr;
        if msg == WM_MENUCHAR {
            if let Some(ref cm3) = ctx.cm3 {
                let mut result = LRESULT(0);
                if cm3.HandleMenuMsg2(msg, wparam, lparam, Some(&mut result)).is_ok() {
                    return result;
                }
            }
        }
        if matches!(msg, WM_INITMENUPOPUP | WM_DRAWITEM | WM_MEASUREITEM) {
            if let Some(ref cm3) = ctx.cm3 {
                if cm3.HandleMenuMsg2(msg, wparam, lparam, None).is_ok() {
                    return LRESULT(0);
                }
            } else if let Some(ref cm2) = ctx.cm2 {
                if cm2.HandleMenuMsg(msg, wparam, lparam).is_ok() {
                    return LRESULT(0);
                }
            }
        }
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn ensure_owner_class_registered() -> Result<(), String> {
    static REGISTERED: OnceLock<Result<(), String>> = OnceLock::new();
    REGISTERED
        // SAFETY: `class_name` is a NUL-terminated UTF-16 string and `shell_menu_wnd_proc` is a valid `WNDPROC` registered once.
        .get_or_init(|| unsafe {
            let class_name: Vec<u16> = "FernShellMenuHost\0".encode_utf16().collect();
            let hinstance = GetModuleHandleW(None).map_err(|e| e.to_string())?;
            let wc = WNDCLASSW {
                lpfnWndProc: Some(shell_menu_wnd_proc),
                hInstance: hinstance.into(),
                lpszClassName: PCWSTR(class_name.as_ptr()),
                ..Default::default()
            };
            let atom = RegisterClassW(&wc);
            if atom == 0 {
                return Err("RegisterClassW failed for FernShellMenuHost".into());
            }
            Ok(())
        })
        .clone()
}

// SAFETY: Caller must invoke on the STA thread owning `cm`; `buf` is a 128-`u16` writable out-buffer matching `GCS_VERBW` character count.
unsafe fn query_verb_wide(cm: &IContextMenu, offset: usize) -> Option<String> {
    let mut buf = [0u16; 128];
    let ok = cm
        .GetCommandString(
            offset,
            GCS_VERBW,
            None,
            PSTR(buf.as_mut_ptr() as *mut u8),
            buf.len() as u32,
        )
        .is_ok();
    if !ok {
        return None;
    }
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    if len == 0 {
        None
    } else {
        Some(String::from_utf16_lossy(&buf[..len]))
    }
}

// SAFETY: `hmenu` must be a valid popup menu populated by `cm` on the calling STA thread.
unsafe fn filter_shell_menu(hmenu: HMENU, cm: &IContextMenu) {
    let count = GetMenuItemCount(Some(hmenu));
    if count <= 0 {
        return;
    }

    // Remove disallowed verbs from back to front so earlier indices stay valid.
    for idx in (0..count as u32).rev() {
        let mut mii = MENUITEMINFOW {
            cbSize: std::mem::size_of::<MENUITEMINFOW>() as u32,
            fMask: MIIM_ID | MIIM_FTYPE | MIIM_SUBMENU,
            ..Default::default()
        };
        if GetMenuItemInfoW(hmenu, idx, true, &mut mii).is_err() {
            continue;
        }
        // Separators and submenus (e.g. WinRAR, Send to) are never in DISALLOWED_VERBS;
        // skipping GetCommandString on them avoids slow 3rd-party shell extension queries.
        if (mii.fType.0 & MFT_SEPARATOR.0) != 0 || !mii.hSubMenu.is_invalid() {
            continue;
        }
        if mii.wID >= CMD_FIRST && mii.wID <= CMD_LAST {
            let offset = (mii.wID - CMD_FIRST) as usize;
            if let Some(verb) = query_verb_wide(cm, offset) {
                if is_disallowed_shell_verb(&verb) {
                    let _ = DeleteMenu(hmenu, idx, MF_BYPOSITION);
                }
            }
        }
    }

    // Remove leading, trailing, or consecutive separators left behind by deletions.
    let after_count = GetMenuItemCount(Some(hmenu));
    if after_count <= 0 {
        return;
    }
    let mut is_sep = Vec::with_capacity(after_count as usize);
    for idx in 0..after_count as u32 {
        let mut mii = MENUITEMINFOW {
            cbSize: std::mem::size_of::<MENUITEMINFOW>() as u32,
            fMask: MIIM_FTYPE,
            ..Default::default()
        };
        let sep = GetMenuItemInfoW(hmenu, idx, true, &mut mii).is_ok()
            && (mii.fType.0 & MFT_SEPARATOR.0) != 0;
        is_sep.push(sep);
    }

    let mut remove_indices = redundant_separator_indices(&is_sep);
    remove_indices.sort_unstable();
    for idx in remove_indices.into_iter().rev() {
        let _ = DeleteMenu(hmenu, idx as u32, MF_BYPOSITION);
    }
}

struct MenuOpenGuard;

impl MenuOpenGuard {
    fn enter() -> Self {
        crate::state::MENU_IS_OPEN.store(true, Ordering::Relaxed);
        Self
    }
}

impl Drop for MenuOpenGuard {
    fn drop(&mut self) {
        crate::state::MENU_IS_OPEN.store(false, Ordering::Relaxed);
    }
}

pub(crate) fn resolve_menu_screen_point(
    win_left: i32,
    win_top: i32,
    scale: f64,
    anchor_x: Option<f64>,
    anchor_y: Option<f64>,
) -> Option<(i32, i32)> {
    let (ax, ay) = (anchor_x?, anchor_y?);
    if !ax.is_finite() || !ay.is_finite() || !scale.is_finite() || scale <= 0.0 {
        return None;
    }
    let sx = win_left + (ax * scale).round() as i32;
    let sy = win_top + (ay * scale).round() as i32;
    Some((sx, sy))
}

struct ShellMenuRequest {
    target: String,
    anchor_screen: Option<(i32, i32)>,
    reply: tokio::sync::oneshot::Sender<Result<bool, String>>,
}

/// Persistent COM STA worker so Shell extensions (WinRAR, PowerToys, etc.) stay warm across
/// invocations instead of unloading and reloading DLLs on every click, while creating a fresh
/// hidden owner window per popup so stale window/menu messages never auto-dismiss TrackPopupMenuEx.
fn shell_menu_worker() -> &'static mpsc::Sender<ShellMenuRequest> {
    static TX: OnceLock<mpsc::Sender<ShellMenuRequest>> = OnceLock::new();
    TX.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<ShellMenuRequest>();
        let _ = std::thread::Builder::new()
            .name("fern-shell-menu-sta".into())
            .spawn(move || {
                // SAFETY: Initializes COM STA once at startup of the dedicated `fern-shell-menu-sta` worker thread.
                let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
                while let Ok(req) = rx.recv() {
                    let res = show_shell_menu_on_sta(req.target, req.anchor_screen);
                    let _ = req.reply.send(res);
                }
            });
        tx
    })
}

fn create_temp_owner_window() -> Result<HWND, String> {
    ensure_owner_class_registered()?;
    // SAFETY: `FernShellMenuHost` class was registered above and `class_name` is a NUL-terminated UTF-16 buffer.
    unsafe {
        let class_name: Vec<u16> = "FernShellMenuHost\0".encode_utf16().collect();
        let hinstance = GetModuleHandleW(None).map_err(|e| e.to_string())?;
        CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
            PCWSTR(class_name.as_ptr()),
            PCWSTR::null(),
            WS_POPUP,
            0,
            0,
            0,
            0,
            None,
            None,
            Some(hinstance.into()),
            None,
        )
        .map_err(|e| format!("CreateWindowExW failed: {e}"))
    }
}

// SAFETY: Caller must run on an initialized COM thread and free the returned non-null `ITEMIDLIST` via `CoTaskMemFree`.
unsafe fn parse_target_pidl(target: &str) -> Result<*mut ITEMIDLIST, String> {
    let wide_target: Vec<u16> = target.encode_utf16().chain(std::iter::once(0)).collect();
    let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
    SHParseDisplayName(PCWSTR(wide_target.as_ptr()), None, &mut pidl, 0, None)
        .map_err(|e| format!("SHParseDisplayName failed for '{target}': {e}"))?;
    if pidl.is_null() {
        return Err(format!("SHParseDisplayName returned null PIDL for '{target}'"));
    }
    Ok(pidl)
}

fn show_shell_menu_on_sta(
    target: String,
    anchor_screen: Option<(i32, i32)>,
) -> Result<bool, String> {
    let _menu_guard = MenuOpenGuard::enter();
    let started = Instant::now();

    // SAFETY: Runs on the STA worker thread; PIDL, `HMENU`, and owner `HWND` are freed/destroyed, and `GWLP_USERDATA` is cleared before `ctx` drops.
    unsafe {
        let pidl = parse_target_pidl(&target)?;
        let mut child_pidl: *mut ITEMIDLIST = std::ptr::null_mut();
        let folder_res: windows::core::Result<IShellFolder> =
            SHBindToParent(pidl, Some(&mut child_pidl));
        let folder = match folder_res {
            Ok(f) => f,
            Err(e) => {
                CoTaskMemFree(Some(pidl as *const _));
                return Err(format!("SHBindToParent failed: {e}"));
            }
        };

        let child_const = child_pidl as *const ITEMIDLIST;
        let cm_res: windows::core::Result<IContextMenu> =
            folder.GetUIObjectOf(HWND::default(), &[child_const], None);
        CoTaskMemFree(Some(pidl as *const _));
        let cm = cm_res.map_err(|e| format!("GetUIObjectOf(IContextMenu) failed: {e}"))?;

        let hmenu = CreatePopupMenu().map_err(|e| format!("CreatePopupMenu failed: {e}"))?;
        let t_query = Instant::now();
        let hr = cm.QueryContextMenu(hmenu, 0, CMD_FIRST, CMD_LAST, CMF_NORMAL);
        let query_ms = t_query.elapsed().as_millis();
        if hr.is_err() {
            let _ = DestroyMenu(hmenu);
            return Err(format!("QueryContextMenu failed: {hr:?}"));
        }

        let t_filter = Instant::now();
        filter_shell_menu(hmenu, &cm);
        let filter_ms = t_filter.elapsed().as_millis();
        let item_count = GetMenuItemCount(Some(hmenu));
        if item_count <= 0 {
            let _ = DestroyMenu(hmenu);
            return Ok(false);
        }

        let owner = match create_temp_owner_window() {
            Ok(w) => w,
            Err(e) => {
                let _ = DestroyMenu(hmenu);
                return Err(e);
            }
        };

        let ctx = MenuMessageCtx {
            cm2: cm.cast::<IContextMenu2>().ok(),
            cm3: cm.cast::<IContextMenu3>().ok(),
        };
        SetWindowLongPtrW(owner, GWLP_USERDATA, &ctx as *const MenuMessageCtx as isize);

        let pt = match anchor_screen {
            Some((x, y)) => POINT { x, y },
            None => {
                let mut cursor = POINT::default();
                let _ = GetCursorPos(&mut cursor);
                cursor
            }
        };
        let _ = SetWindowPos(
            owner,
            Some(HWND_TOPMOST),
            pt.x,
            pt.y,
            0,
            0,
            SWP_NOSIZE | SWP_NOACTIVATE,
        );
        let _ = SetForegroundWindow(owner);

        let t_track = Instant::now();
        let chosen = TrackPopupMenuEx(
            hmenu,
            (TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_BOTTOMALIGN | TPM_CENTERALIGN).0,
            pt.x,
            pt.y,
            owner,
            None,
        );
        let track_ms = t_track.elapsed().as_millis();
        let _ = PostMessageW(Some(owner), WM_NULL, WPARAM(0), LPARAM(0));

        let total_prep_ms = started.elapsed().as_millis().saturating_sub(track_ms);
        if total_prep_ms >= 250 || (chosen.0 == 0 && track_ms < 50) {
            crate::diagnostics::log(&format!(
                "shell_menu: prep={total_prep_ms}ms (query={query_ms}ms filter={filter_ms}ms) track={track_ms}ms items={item_count} chosen={} for '{target}'",
                chosen.0
            ));
        }

        let mut invoked = false;
        if chosen.0 > 0 {
            let cmd = chosen.0 as u32;
            if cmd >= CMD_FIRST && cmd <= CMD_LAST {
                let offset = (cmd - CMD_FIRST) as usize;
                let ici = CMINVOKECOMMANDINFOEX {
                    cbSize: std::mem::size_of::<CMINVOKECOMMANDINFOEX>() as u32,
                    fMask: SEE_MASK_UNICODE | CMIC_MASK_PTINVOKE,
                    hwnd: owner,
                    lpVerb: PCSTR(offset as *const u8),
                    lpVerbW: PCWSTR(offset as *const u16),
                    nShow: SW_SHOWNORMAL.0,
                    ptInvoke: pt,
                    ..Default::default()
                };
                if let Err(e) = cm.InvokeCommand(&ici as *const _ as *const CMINVOKECOMMANDINFO) {
                    crate::diagnostics::log(&format!(
                        "shell_menu: InvokeCommand failed for '{target}': {e}"
                    ));
                } else {
                    invoked = true;
                }
            }
        }

        SetWindowLongPtrW(owner, GWLP_USERDATA, 0);
        let _ = DestroyWindow(owner);
        let _ = DestroyMenu(hmenu);
        Ok(invoked)
    }
}

/// Opens the native Windows Shell context menu for a Dock app anchored above the Dock icon.
/// Returns `true` if a command was invoked, `false` if cancelled or unsupported.
#[tauri::command]
pub async fn show_native_app_menu(
    window: tauri::WebviewWindow,
    path: String,
    hwnd: Option<isize>,
    anchor_x: Option<f64>,
    anchor_y: Option<f64>,
) -> Result<bool, String> {
    let Some(target) = resolve_target_parsing_name(&path, hwnd) else {
        return Ok(false);
    };

    let anchor_screen = window.hwnd().ok().and_then(|win_hwnd| {
        let mut rect = windows::Win32::Foundation::RECT::default();
        // SAFETY: `win_hwnd` is a valid Tauri window handle and `&mut rect` is a stack-owned writable out-param.
        let ok = unsafe { GetWindowRect(win_hwnd, &mut rect).is_ok() };
        if !ok {
            return None;
        }
        let scale = window.scale_factor().unwrap_or(1.0);
        resolve_menu_screen_point(rect.left, rect.top, scale, anchor_x, anchor_y)
    });

    let (tx, rx) = tokio::sync::oneshot::channel();
    shell_menu_worker()
        .send(ShellMenuRequest {
            target,
            anchor_screen,
            reply: tx,
        })
        .map_err(|e| format!("Failed to send shell menu request: {e}"))?;

    rx.await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_file_management_verbs_and_keeps_launcher_verbs() {
        for blocked in ["delete", "DELETE", " cut ", "copy", "link", "rename"] {
            assert!(is_disallowed_shell_verb(blocked), "expected blocked: {blocked}");
        }
        for allowed in ["open", "runas", "properties", "sendto", "pintostartscreen", ""] {
            assert!(!is_disallowed_shell_verb(allowed), "expected allowed: {allowed}");
        }
    }

    #[test]
    fn compacts_leading_trailing_and_consecutive_separators() {
        // [sep, item, sep, sep, item, sep] -> remove 0, 3, 5
        assert_eq!(
            redundant_separator_indices(&[true, false, true, true, false, true]),
            vec![0, 3, 5]
        );
        // All separators -> remove every one
        assert_eq!(redundant_separator_indices(&[true, true]), vec![0, 1]);
        // Clean menu -> remove nothing
        assert_eq!(redundant_separator_indices(&[false, true, false]), Vec::<usize>::new());
        // Empty -> nothing
        assert_eq!(redundant_separator_indices(&[]), Vec::<usize>::new());
    }

    #[test]
    fn skips_virtual_fern_dock_targets() {
        assert!(is_non_shell_dock_target(""));
        assert!(is_non_shell_dock_target("start"));
        assert!(is_non_shell_dock_target("fern-calendar"));
        assert!(is_non_shell_dock_target("fern-settings"));
        assert!(!is_non_shell_dock_target(r"C:\Windows\notepad.exe"));
    }

    #[test]
    fn resolves_dock_anchor_to_physical_screen_coordinates() {
        assert_eq!(
            resolve_menu_screen_point(0, 600, 1.25, Some(400.0), Some(380.0)),
            Some((500, 1075))
        );
        // Secondary monitor with negative coordinates.
        assert_eq!(
            resolve_menu_screen_point(-1920, 500, 1.0, Some(960.0), Some(420.0)),
            Some((-960, 920))
        );
        // Invalid or missing inputs fall back to cursor position (None).
        assert_eq!(resolve_menu_screen_point(0, 0, 1.0, None, Some(100.0)), None);
        assert_eq!(resolve_menu_screen_point(0, 0, 0.0, Some(100.0), Some(100.0)), None);
        assert_eq!(resolve_menu_screen_point(0, 0, 1.0, Some(f64::NAN), Some(100.0)), None);
    }
}
