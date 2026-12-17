use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::Once;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use windows::core::{w, BOOL, PCWSTR};
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{
    DwmIsCompositionEnabled, DwmQueryThumbnailSourceSize, DwmRegisterThumbnail,
    DwmUnregisterThumbnail, DwmUpdateThumbnailProperties, DWM_THUMBNAIL_PROPERTIES,
    DWM_TNP_OPACITY, DWM_TNP_RECTDESTINATION, DWM_TNP_SOURCECLIENTAREAONLY, DWM_TNP_VISIBLE,
};
use windows::Win32::Graphics::Gdi::{
    CombineRgn, CreateRoundRectRgn, DeleteObject, SetWindowRgn, HBRUSH, HRGN, RGN_OR,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, GetAncestor, RegisterClassW,
    SetLayeredWindowAttributes, SetWindowPos, ShowWindow, GA_ROOT, HTTRANSPARENT,
    HWND_TOPMOST, LWA_ALPHA, MA_NOACTIVATE, SWP_NOACTIVATE, SW_HIDE, SW_SHOWNOACTIVATE,
    WINDOW_EX_STYLE, WM_ERASEBKGND, WM_MOUSEACTIVATE, WM_NCHITTEST, WNDCLASSW, WS_EX_LAYERED,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
};

const HOST_CLASS_NAME: PCWSTR = w!("FernLivePreviewHost");
/// Base CSS ellipse diameter for `CreateRoundRectRgn` matching `.preview-surface` `border-radius: 8px`.
const CORNER_DIAMETER_CSS_PX: i32 = 16;

fn corner_diameter_for_scale(scale_factor: f64) -> i32 {
    if !scale_factor.is_finite() || scale_factor <= 0.0 {
        return CORNER_DIAMETER_CSS_PX;
    }
    ((CORNER_DIAMETER_CSS_PX as f64 * scale_factor).round() as i32).max(2)
}
/// Full-opacity alpha for the layered host window so DWM thumbnail opacity alone
/// controls the 120ms fade-out without attenuating live previews.
const HOST_LAYERED_ALPHA: u8 = 255;

fn host_window_ex_style() -> WINDOW_EX_STYLE {
    WS_EX_TOOLWINDOW
        | WS_EX_NOACTIVATE
        | WS_EX_LAYERED
        | WS_EX_TRANSPARENT
        | WS_EX_TOPMOST
}

#[derive(Deserialize, Serialize, Clone, Debug)]
pub struct LiveThumbnailTarget {
    pub hwnd: isize,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug)]
struct ThumbnailRecord {
    handle: isize,
    rect: RECT,
    opacity: u8,
}

struct HostState {
    thumbnails: HashMap<(isize, isize), ThumbnailRecord>,
    host_windows: HashMap<isize, isize>,
    host_rects: HashMap<isize, RECT>,
    host_region_rects: HashMap<isize, (Vec<RECT>, i32)>,
    host_visible: HashMap<isize, bool>,
    active_session: u64,
    dismissed_session: u64,
    opacity: u8,
}

impl Default for HostState {
    fn default() -> Self {
        Self {
            thumbnails: HashMap::new(),
            host_windows: HashMap::new(),
            host_rects: HashMap::new(),
            host_region_rects: HashMap::new(),
            host_visible: HashMap::new(),
            active_session: 0,
            dismissed_session: 0,
            opacity: 255,
        }
    }
}

static REGISTER_HOST_CLASS: Once = Once::new();

thread_local! {
    static HOST_STATE: RefCell<HostState> = RefCell::new(HostState::default());
}

// SAFETY: Win32 window procedure for the click-through `FernLivePreviewHost` popup window.
unsafe extern "system" fn host_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_ERASEBKGND => LRESULT(1),
        // Defense-in-depth alongside WS_EX_LAYERED | WS_EX_TRANSPARENT: WebView2's
        // input window runs out-of-process (msedgewebview2.exe), so OS-level layered
        // click-through is what passes hover, click, and drag-over through to the DOM.
        WM_NCHITTEST => LRESULT(HTTRANSPARENT as isize),
        WM_MOUSEACTIVATE => LRESULT(MA_NOACTIVATE as isize),
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

fn ensure_host_class_registered() {
    // SAFETY: Registers static `HOST_CLASS_NAME` once for the process lifetime.
    REGISTER_HOST_CLASS.call_once(|| unsafe {
        let hinstance = GetModuleHandleW(None).unwrap_or_default();
        let wc = WNDCLASSW {
            lpfnWndProc: Some(host_wnd_proc),
            hInstance: hinstance.into(),
            lpszClassName: HOST_CLASS_NAME,
            hbrBackground: HBRUSH::default(),
            ..Default::default()
        };
        let _ = RegisterClassW(&wc);
    });
}

fn create_host_window(owner: Option<HWND>) -> Result<HWND, String> {
    ensure_host_class_registered();

    // SAFETY: Creates an owned layered popup window for our registered `HOST_CLASS_NAME` and cleans up on error.
    unsafe {
        let hinstance = GetModuleHandleW(None).unwrap_or_default();
        let host_hwnd = CreateWindowExW(
            host_window_ex_style(),
            HOST_CLASS_NAME,
            w!(""),
            WS_POPUP,
            0,
            0,
            0,
            0,
            owner,
            None,
            Some(hinstance.into()),
            None,
        )
        .map_err(|e| format!("Failed to create live preview host window: {e}"))?;

        if let Err(e) = SetLayeredWindowAttributes(
            host_hwnd,
            COLORREF(0),
            HOST_LAYERED_ALPHA,
            LWA_ALPHA,
        ) {
            let _ = DestroyWindow(host_hwnd);
            return Err(format!(
                "Failed to initialize layered live preview host window: {e}"
            ));
        }

        Ok(host_hwnd)
    }
}

fn ensure_host_window(state: &mut HostState, dest_hwnd_val: isize) -> Result<HWND, String> {
    if let Some(&existing_val) = state.host_windows.get(&dest_hwnd_val) {
        let existing = HWND(existing_val as *mut _);
        if crate::utils::is_valid_window(existing) {
            return Ok(existing);
        }
        state.host_windows.remove(&dest_hwnd_val);
    }

    let dest_hwnd = HWND(dest_hwnd_val as *mut _);
    let host_hwnd = create_host_window(Some(dest_hwnd))?;

    state.host_windows.insert(dest_hwnd_val, host_hwnd.0 as isize);
    Ok(host_hwnd)
}

fn apply_host_region(host_hwnd: HWND, rects: &[RECT], corner_diameter: i32) {
    if rects.is_empty() {
        return;
    }
    // SAFETY: Intermediate GDI `HRGN`s are deleted immediately; final region ownership transfers to `SetWindowRgn` on success or is deleted on failure.
    unsafe {
        let mut combined: Option<HRGN> = None;
        for r in rects {
            let rgn = CreateRoundRectRgn(
                r.left,
                r.top,
                r.right + 1,
                r.bottom + 1,
                corner_diameter,
                corner_diameter,
            );
            if rgn.is_invalid() {
                continue;
            }
            if let Some(acc) = combined {
                let _ = CombineRgn(Some(acc), Some(acc), Some(rgn), RGN_OR);
                let _ = DeleteObject(rgn.into());
            } else {
                combined = Some(rgn);
            }
        }
        if let Some(region) = combined {
            // SetWindowRgn takes ownership of the HRGN on success (non-zero return).
            // Use bRedraw = false so DWM updates the clip region on the next composition
            // frame without triggering a synchronous GDI erase/repaint flash.
            if SetWindowRgn(host_hwnd, Some(region), false) == 0 {
                let _ = DeleteObject(region.into());
            }
        }
    }
}

pub fn is_composition_enabled() -> bool {
    // SAFETY: `DwmIsCompositionEnabled` is a stateless DWM query.
    unsafe {
        DwmIsCompositionEnabled()
            .map(|b| b.as_bool())
            .unwrap_or(false)
    }
}

fn fit_rect(handle: isize, dest: RECT) -> RECT {
    // SAFETY: `handle` is an active DWM thumbnail handle registered in `HOST_STATE`.
    let size = unsafe { DwmQueryThumbnailSourceSize(handle) }.unwrap_or_default();
    let (dw, dh) = (dest.right - dest.left, dest.bottom - dest.top);
    if size.cx <= 0 || size.cy <= 0 || dw <= 0 || dh <= 0 {
        return dest;
    }
    let scale = (dw as f64 / size.cx as f64).min(dh as f64 / size.cy as f64);
    let w = ((size.cx as f64 * scale).round() as i32).clamp(1, dw);
    let h = ((size.cy as f64 * scale).round() as i32).clamp(1, dh);
    let left = dest.left + (dw - w) / 2;
    let top = dest.top + (dh - h) / 2;
    RECT {
        left,
        top,
        right: left + w,
        bottom: top + h,
    }
}

fn should_accept_set_session(
    active_session: &mut u64,
    dismissed_session: u64,
    session_id: Option<u64>,
) -> bool {
    if let Some(sid) = session_id {
        if sid < *active_session || (sid == *active_session && dismissed_session == sid) {
            return false;
        }
        *active_session = sid;
    }
    true
}

fn should_accept_session_update(active_session: u64, session_id: Option<u64>) -> bool {
    match session_id {
        Some(sid) => sid == active_session,
        None => true,
    }
}

fn set_host_visible(state: &mut HostState, dest_hwnd_val: isize, host_hwnd: HWND, visible: bool) {
    let was_visible = state.host_visible.get(&dest_hwnd_val).copied().unwrap_or(false);
    if was_visible == visible {
        return;
    }
    state.host_visible.insert(dest_hwnd_val, visible);
    // SAFETY: `host_hwnd` is a validated `FernLivePreviewHost` window owned by this thread.
    unsafe {
        let _ = ShowWindow(
            host_hwnd,
            if visible { SW_SHOWNOACTIVATE } else { SW_HIDE },
        );
    }
}

fn handle_set_thumbnails(
    state: &mut HostState,
    dest_hwnd_val: isize,
    targets: Vec<LiveThumbnailTarget>,
    client_area_only: bool,
    session_id: Option<u64>,
    scale_factor: f64,
) -> Result<Vec<isize>, String> {
    if !should_accept_set_session(
        &mut state.active_session,
        state.dismissed_session,
        session_id,
    ) {
        return Ok(Vec::new());
    }

    let dest_hwnd = HWND(dest_hwnd_val as *mut _);
    if !crate::utils::is_valid_window(dest_hwnd) {
        return Err("Destination window is invalid".to_string());
    }

    // Prune host windows whose owner dock window no longer exists.
    let dead_dests: Vec<isize> = state
        .host_windows
        .keys()
        .copied()
        .filter(|&d| !crate::utils::is_valid_window(HWND(d as *mut _)))
        .collect();
    for d in dead_dests {
        state.host_rects.remove(&d);
        state.host_region_rects.remove(&d);
        state.host_visible.remove(&d);
        if let Some(h) = state.host_windows.remove(&d) {
            let hwnd = HWND(h as *mut _);
            if crate::utils::is_valid_window(hwnd) {
                // SAFETY: `hwnd` is our own main-thread host window whose owner dock is gone.
                unsafe { let _ = DestroyWindow(hwnd); }
            }
        }
    }

    let targets: Vec<LiveThumbnailTarget> = targets
        .into_iter()
        .filter(|t| crate::utils::is_valid_window(HWND(t.hwnd as *mut _)))
        .collect();

    state.opacity = 255;

    let target_hwnds: HashSet<isize> = targets.iter().map(|t| t.hwnd).collect();
    let to_remove: Vec<(isize, isize)> = state
        .thumbnails
        .keys()
        .copied()
        .filter(|&(d_hwnd, src_hwnd_val)| {
            (d_hwnd == dest_hwnd_val && !target_hwnds.contains(&src_hwnd_val))
                || !crate::utils::is_valid_window(HWND(d_hwnd as *mut _))
                || !crate::utils::is_valid_window(HWND(src_hwnd_val as *mut _))
        })
        .collect();

    for key in to_remove {
        if let Some(record) = state.thumbnails.remove(&key) {
            // SAFETY: `record.handle` is removed from `state.thumbnails` and unregistered once.
            unsafe {
                let _ = DwmUnregisterThumbnail(record.handle);
            }
        }
    }

    if targets.is_empty() {
        if let Some(&host_val) = state.host_windows.get(&dest_hwnd_val) {
            let host_hwnd = HWND(host_val as *mut _);
            if crate::utils::is_valid_window(host_hwnd) {
                set_host_visible(state, dest_hwnd_val, host_hwnd, false);
            }
        }
        return Ok(Vec::new());
    }

    let host_hwnd = ensure_host_window(state, dest_hwnd_val)?;

    let is_currently_visible = state.host_visible.get(&dest_hwnd_val).copied().unwrap_or(false);
    if let Some(dest_rect) = crate::utils::window_rect(dest_hwnd) {
        let rect_changed = state.host_rects.get(&dest_hwnd_val) != Some(&dest_rect);
        if rect_changed || !is_currently_visible {
            let dest_w = (dest_rect.right - dest_rect.left).max(1);
            let dest_h = (dest_rect.bottom - dest_rect.top).max(1);
            // SAFETY: `host_hwnd` is our valid host popup window aligned over `dest_hwnd`.
            unsafe {
                let _ = SetWindowPos(
                    host_hwnd,
                    Some(HWND_TOPMOST),
                    dest_rect.left,
                    dest_rect.top,
                    dest_w,
                    dest_h,
                    SWP_NOACTIVATE,
                );
            }
            state.host_rects.insert(dest_hwnd_val, dest_rect);
        }
    }

    let mut successfully_active = Vec::new();
    let mut fitted_rects = Vec::new();

    for target in targets {
        let raw_hwnd = HWND(target.hwnd as *mut _);
        if !crate::utils::is_valid_window(raw_hwnd) {
            continue;
        }
        // SAFETY: `raw_hwnd` was just validated via `is_valid_window`.
        let root = unsafe { GetAncestor(raw_hwnd, GA_ROOT) };
        let src_hwnd = if crate::utils::is_valid_window(root) { root } else { raw_hwnd };

        let rc_dest = RECT {
            left: target.x,
            top: target.y,
            right: target.x + target.width.max(1),
            bottom: target.y + target.height.max(1),
        };

        let key = (dest_hwnd_val, target.hwnd);
        let existing_stale = state.thumbnails.get(&key).map(|existing| {
            // SAFETY: `existing.handle` is a live DWM thumbnail handle owned by `state.thumbnails`.
            let size = unsafe { DwmQueryThumbnailSourceSize(existing.handle) }.unwrap_or_default();
            let is_iconic = crate::utils::is_window_iconic(src_hwnd) || crate::utils::is_window_iconic(raw_hwnd);
            (is_iconic && (size.cx < 64 || size.cy < 64)) || size.cx < 64 || size.cy < 64
        });

        if existing_stale == Some(true) {
            if let Some(record) = state.thumbnails.remove(&key) {
                // SAFETY: `record.handle` is removed from `state.thumbnails` and unregistered once.
                unsafe {
                    let _ = DwmUnregisterThumbnail(record.handle);
                }
            }
            continue;
        }

        if let Some(existing) = state.thumbnails.get_mut(&key) {
            let fitted = fit_rect(existing.handle, rc_dest);
            if existing.rect != fitted || existing.opacity != 255 {
                existing.rect = fitted;
                existing.opacity = 255;
                let props = DWM_THUMBNAIL_PROPERTIES {
                    dwFlags: DWM_TNP_RECTDESTINATION
                        | DWM_TNP_VISIBLE
                        | DWM_TNP_OPACITY
                        | DWM_TNP_SOURCECLIENTAREAONLY,
                    rcDestination: fitted,
                    rcSource: RECT::default(),
                    opacity: 255,
                    fVisible: BOOL(1),
                    fSourceClientAreaOnly: if client_area_only { BOOL(1) } else { BOOL(0) },
                };
                // SAFETY: `existing.handle` is a live DWM thumbnail handle and `&props` is stack-owned.
                unsafe {
                    let _ = DwmUpdateThumbnailProperties(existing.handle, &props);
                }
            }
            successfully_active.push(target.hwnd);
            fitted_rects.push(fitted);
        } else {
            // SAFETY: `host_hwnd` and `src_hwnd` are validated top-level windows; any rejected handle is immediately unregistered.
            unsafe {
                if let Ok(handle) = DwmRegisterThumbnail(host_hwnd, src_hwnd) {
                    if crate::utils::is_window_iconic(raw_hwnd) || crate::utils::is_window_iconic(src_hwnd) {
                        let size = DwmQueryThumbnailSourceSize(handle).unwrap_or_default();
                        if size.cx < 64 || size.cy < 64 {
                            let _ = DwmUnregisterThumbnail(handle);
                            continue;
                        }
                    }
                    let fitted = fit_rect(handle, rc_dest);
                    let props = DWM_THUMBNAIL_PROPERTIES {
                        dwFlags: DWM_TNP_RECTDESTINATION
                            | DWM_TNP_VISIBLE
                            | DWM_TNP_OPACITY
                            | DWM_TNP_SOURCECLIENTAREAONLY,
                        rcDestination: fitted,
                        rcSource: RECT::default(),
                        opacity: 255,
                        fVisible: BOOL(1),
                        fSourceClientAreaOnly: if client_area_only { BOOL(1) } else { BOOL(0) },
                    };
                    let _ = DwmUpdateThumbnailProperties(handle, &props);
                    state.thumbnails.insert(
                        key,
                        ThumbnailRecord {
                            handle,
                            rect: fitted,
                            opacity: 255,
                        },
                    );
                    successfully_active.push(target.hwnd);
                    fitted_rects.push(fitted);
                }
            }
        }
    }

    if !fitted_rects.is_empty() {
        let corner_diameter = corner_diameter_for_scale(scale_factor);
        let region_key = (fitted_rects, corner_diameter);
        let region_changed = state.host_region_rects.get(&dest_hwnd_val) != Some(&region_key);
        if region_changed {
            apply_host_region(host_hwnd, &region_key.0, region_key.1);
            state.host_region_rects.insert(dest_hwnd_val, region_key);
        }
        set_host_visible(state, dest_hwnd_val, host_hwnd, true);
    } else {
        set_host_visible(state, dest_hwnd_val, host_hwnd, false);
    }

    Ok(successfully_active)
}

fn handle_set_opacity(
    state: &mut HostState,
    opacity: u8,
    session_id: Option<u64>,
) -> Result<(), String> {
    if !should_accept_session_update(state.active_session, session_id) {
        return Ok(());
    }
    if state.opacity == opacity {
        return Ok(());
    }
    state.opacity = opacity;
    for record in state.thumbnails.values_mut() {
        record.opacity = opacity;
        let props = DWM_THUMBNAIL_PROPERTIES {
            dwFlags: DWM_TNP_OPACITY,
            opacity,
            ..Default::default()
        };
        // SAFETY: `record.handle` is a live DWM thumbnail handle and `&props` is stack-owned.
        unsafe {
            let _ = DwmUpdateThumbnailProperties(record.handle, &props);
        }
    }

    let hosts: Vec<(isize, isize)> = state.host_windows.iter().map(|(&d, &h)| (d, h)).collect();
    for (dest_val, host_val) in hosts {
        let host_hwnd = HWND(host_val as *mut _);
        if !crate::utils::is_valid_window(host_hwnd) {
            continue;
        }
        let should_show = opacity != 0 && state.thumbnails.keys().any(|&(d, _)| d == dest_val);
        set_host_visible(state, dest_val, host_hwnd, should_show);
    }

    Ok(())
}

fn handle_clear_all(state: &mut HostState, session_id: Option<u64>) -> Result<(), String> {
    if !should_accept_session_update(state.active_session, session_id) {
        return Ok(());
    }
    if session_id.is_none() {
        state.dismissed_session = state.active_session;
    }
    state.opacity = 255;
    for (_, record) in state.thumbnails.drain() {
        // SAFETY: Each drained thumbnail handle is unregistered exactly once.
        unsafe {
            let _ = DwmUnregisterThumbnail(record.handle);
        }
    }
    let hosts: Vec<(isize, isize)> = state.host_windows.iter().map(|(&d, &h)| (d, h)).collect();
    for (dest_val, host_val) in hosts {
        let host_hwnd = HWND(host_val as *mut _);
        if crate::utils::is_valid_window(host_hwnd) {
            set_host_visible(state, dest_val, host_hwnd, false);
        }
    }
    Ok(())
}

pub async fn set_live_thumbnails(
    app: &AppHandle,
    dest_hwnd_val: isize,
    targets: Vec<LiveThumbnailTarget>,
    client_area_only: bool,
    session_id: Option<u64>,
    scale_factor: f64,
) -> Result<Vec<isize>, String> {
    if !is_composition_enabled() {
        return Err("DWM composition is not enabled".to_string());
    }

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let res = HOST_STATE.with(|cell| {
            handle_set_thumbnails(
                &mut cell.borrow_mut(),
                dest_hwnd_val,
                targets,
                client_area_only,
                session_id,
                scale_factor,
            )
        });
        let _ = tx.send(res);
    })
    .map_err(|e| format!("Failed to dispatch live preview update: {e}"))?;

    rx.await
        .map_err(|e| format!("Live preview host did not reply: {e}"))?
}

pub async fn set_opacity(
    app: &AppHandle,
    opacity: u8,
    session_id: Option<u64>,
) -> Result<(), String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let res = HOST_STATE.with(|cell| {
            handle_set_opacity(&mut cell.borrow_mut(), opacity, session_id)
        });
        let _ = tx.send(res);
    })
    .map_err(|e| format!("Failed to dispatch live preview opacity: {e}"))?;

    rx.await
        .map_err(|e| format!("Live preview host did not reply: {e}"))?
}

pub async fn clear_all_thumbnails(
    app: &AppHandle,
    session_id: Option<u64>,
) -> Result<(), String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let res = HOST_STATE.with(|cell| {
            handle_clear_all(&mut cell.borrow_mut(), session_id)
        });
        let _ = tx.send(res);
    })
    .map_err(|e| format!("Failed to dispatch live preview clear: {e}"))?;

    rx.await
        .map_err(|e| format!("Live preview host did not reply: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newer_session_supersedes_older_set_and_rejects_stale_updates() {
        let mut active = 0u64;
        let dismissed = 0u64;
        assert!(should_accept_set_session(&mut active, dismissed, Some(1)));
        assert_eq!(active, 1);

        assert!(should_accept_set_session(&mut active, dismissed, Some(2)));
        assert_eq!(active, 2);

        // Stale set from session 1 must be ignored.
        assert!(!should_accept_set_session(&mut active, dismissed, Some(1)));
        assert_eq!(active, 2);

        // Stale opacity/clear from exiting session 1 must be ignored.
        assert!(!should_accept_session_update(active, Some(1)));
        // Current session 2 updates are accepted.
        assert!(should_accept_session_update(active, Some(2)));
        // Unscoped global clear/update is always accepted.
        assert!(should_accept_session_update(active, None));
    }

    #[test]
    fn repeated_global_clears_dismiss_current_session_without_blocking_next_session() {
        let mut active = 0u64;
        let mut dismissed = 0u64;

        assert!(should_accept_set_session(&mut active, dismissed, Some(1)));
        // Simulate clicking dock icons multiple times (unscoped clear_live_thumbnails).
        for _ in 0..5 {
            dismissed = active;
        }
        // Late in-flight set from dismissed session 1 is rejected.
        assert!(!should_accept_set_session(&mut active, dismissed, Some(1)));
        // Next preview session (2) must be accepted immediately.
        assert!(should_accept_set_session(&mut active, dismissed, Some(2)));
        assert_eq!(active, 2);
    }

    #[test]
    fn host_window_ex_style_enables_cross_process_click_through_without_activation() {
        let style = host_window_ex_style();
        assert_ne!(style.0 & WS_EX_LAYERED.0, 0, "WS_EX_LAYERED is required for cross-process click-through to WebView2");
        assert_ne!(style.0 & WS_EX_TRANSPARENT.0, 0, "WS_EX_TRANSPARENT is required for hit-test passthrough");
        assert_ne!(style.0 & WS_EX_NOACTIVATE.0, 0, "WS_EX_NOACTIVATE is required so previews never steal focus");
        assert_ne!(style.0 & WS_EX_TOOLWINDOW.0, 0, "WS_EX_TOOLWINDOW hides the host from Alt+Tab and taskbar");
        assert_ne!(style.0 & WS_EX_TOPMOST.0, 0, "WS_EX_TOPMOST keeps live thumbnails above the topmost dock");
    }

    #[test]
    fn corner_diameter_scales_with_dpi_and_guards_invalid_values() {
        assert_eq!(corner_diameter_for_scale(1.0), 16);
        assert_eq!(corner_diameter_for_scale(1.25), 20);
        assert_eq!(corner_diameter_for_scale(1.5), 24);
        assert_eq!(corner_diameter_for_scale(2.0), 32);
        assert_eq!(corner_diameter_for_scale(0.0), 16);
        assert_eq!(corner_diameter_for_scale(-1.0), 16);
        assert_eq!(corner_diameter_for_scale(f64::NAN), 16);
    }

    #[test]
    fn host_layered_alpha_is_fully_opaque() {
        assert_eq!(HOST_LAYERED_ALPHA, 255);
    }

    #[test]
    fn created_host_window_has_layered_click_through_attributes() {
        use windows::Win32::UI::WindowsAndMessaging::{
            GetLayeredWindowAttributes, GetWindowLongW, GWL_EXSTYLE, LAYERED_WINDOW_ATTRIBUTES_FLAGS,
        };

        let hwnd = create_host_window(None).expect("create_host_window should succeed");
        // SAFETY: `hwnd` was just created on this test thread; `alpha` and `flags` are stack-owned out-parameters, and `DestroyWindow` cleans up `hwnd`.
        unsafe {
            let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
            assert_ne!(ex_style & WS_EX_LAYERED.0, 0);
            assert_ne!(ex_style & WS_EX_TRANSPARENT.0, 0);
            assert_ne!(ex_style & WS_EX_NOACTIVATE.0, 0);
            assert_ne!(ex_style & WS_EX_TOOLWINDOW.0, 0);
            assert_ne!(ex_style & WS_EX_TOPMOST.0, 0);

            let mut alpha = 0u8;
            let mut flags = LAYERED_WINDOW_ATTRIBUTES_FLAGS(0);
            GetLayeredWindowAttributes(hwnd, None, Some(&mut alpha), Some(&mut flags))
                .expect("GetLayeredWindowAttributes should succeed on initialized layered host window");
            assert_eq!(alpha, 255);
            assert_eq!(flags, LWA_ALPHA);

            let _ = DestroyWindow(hwnd);
        }
    }
}
