use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};

use windows::core::PCWSTR;
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    BeginPaint, BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, CreateDIBSection, CreatePen,
    DeleteDC, DeleteObject, EndPaint, GetDC, GetDIBits, GetStockObject, InvalidateRect, Rectangle,
    ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC,
    HGDIOBJ, NULL_BRUSH, PAINTSTRUCT, PS_SOLID, SRCCOPY,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture, VK_ESCAPE};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
    GetSystemMetrics, GetWindowLongPtrW, LoadCursorW, PostQuitMessage, RegisterClassW,
    SetForegroundWindow, SetWindowLongPtrW, ShowWindow, TranslateMessage, UnregisterClassW,
    CS_HREDRAW, CS_VREDRAW, GWLP_USERDATA, IDC_CROSS, MSG, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN,
    SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_SHOW, WM_DESTROY, WM_ERASEBKGND, WM_KEYDOWN,
    WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_PAINT, WM_RBUTTONDOWN, WNDCLASSW,
    WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
};

use super::capture::{encode_bgra_to_jpeg_data_url, NotchExclusionGuard};

const MIN_SNIP_DIM: u32 = 12;
static SNIP_ACTIVE: AtomicBool = AtomicBool::new(false);

struct SnipActiveGuard;

impl SnipActiveGuard {
    fn try_acquire() -> Option<Self> {
        SNIP_ACTIVE
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| Self)
    }
}

impl Drop for SnipActiveGuard {
    fn drop(&mut self) {
        SNIP_ACTIVE.store(false, Ordering::SeqCst);
    }
}

/// Normalizes two drag endpoints into a clamped `(x, y, width, height)` rectangle in pixel space.
/// Returns `None` when the resulting region is smaller than `MIN_SNIP_DIM` on either axis.
pub(super) fn normalize_snip_rect(
    x0: i32,
    y0: i32,
    x1: i32,
    y1: i32,
    bounds_w: u32,
    bounds_h: u32,
) -> Option<(u32, u32, u32, u32)> {
    if bounds_w == 0 || bounds_h == 0 {
        return None;
    }
    let max_x = bounds_w as i32;
    let max_y = bounds_h as i32;
    let left = x0.min(x1).clamp(0, max_x);
    let right = x0.max(x1).clamp(0, max_x);
    let top = y0.min(y1).clamp(0, max_y);
    let bottom = y0.max(y1).clamp(0, max_y);
    let w = (right - left) as u32;
    let h = (bottom - top) as u32;
    if w < MIN_SNIP_DIM || h < MIN_SNIP_DIM {
        return None;
    }
    Some((left as u32, top as u32, w, h))
}

/// Crops a `(x, y, w, h)` sub-rectangle from a top-down 32-bit BGRA pixel buffer.
pub(super) fn crop_bgra_region(
    bgra: &[u8],
    src_w: u32,
    src_h: u32,
    x: u32,
    y: u32,
    w: u32,
    h: u32,
) -> Result<Vec<u8>, String> {
    if w == 0 || h == 0 || x.saturating_add(w) > src_w || y.saturating_add(h) > src_h {
        return Err("Snip crop rectangle is out of bounds".to_string());
    }
    let expected = (src_w as usize)
        .checked_mul(src_h as usize)
        .and_then(|n| n.checked_mul(4))
        .ok_or_else(|| "Source image dimensions overflow".to_string())?;
    if bgra.len() < expected {
        return Err("Source BGRA buffer is smaller than expected".to_string());
    }

    let row_bytes = (w as usize) * 4;
    let src_stride = (src_w as usize) * 4;
    let mut out = vec![0u8; row_bytes * (h as usize)];
    for row in 0..(h as usize) {
        let src_start = ((y as usize) + row) * src_stride + (x as usize) * 4;
        let dst_start = row * row_bytes;
        out[dst_start..dst_start + row_bytes]
            .copy_from_slice(&bgra[src_start..src_start + row_bytes]);
    }
    Ok(out)
}

/// Produces a dimmed copy of a BGRA buffer for the frozen overlay backdrop.
pub(super) fn dim_bgra_copy(bgra: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bgra.len());
    for px in bgra.chunks_exact(4) {
        out.push(((px[0] as u32 * 148) >> 8) as u8);
        out.push(((px[1] as u32 * 148) >> 8) as u8);
        out.push(((px[2] as u32 * 148) >> 8) as u8);
        out.push(255);
    }
    out
}

fn capture_virtual_screen_bgra() -> Result<(i32, i32, u32, u32, Vec<u8>), String> {
    // SAFETY: Virtual screen metrics and GDI capture handles are validated and released on every exit path.
    unsafe {
        let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        if vw <= 0 || vh <= 0 {
            return Err("Failed to determine virtual screen dimensions".to_string());
        }

        let screen_dc = GetDC(None);
        if screen_dc.is_invalid() {
            return Err("GetDC(None) failed".to_string());
        }
        let mem_dc = CreateCompatibleDC(Some(screen_dc));
        if mem_dc.is_invalid() {
            let _ = ReleaseDC(None, screen_dc);
            return Err("CreateCompatibleDC failed".to_string());
        }
        let bitmap = CreateCompatibleBitmap(screen_dc, vw, vh);
        if bitmap.is_invalid() {
            let _ = DeleteDC(mem_dc);
            let _ = ReleaseDC(None, screen_dc);
            return Err("CreateCompatibleBitmap failed".to_string());
        }

        let prev = SelectObject(mem_dc, HGDIOBJ(bitmap.0));
        let blt_res = BitBlt(mem_dc, 0, 0, vw, vh, Some(screen_dc), vx, vy, SRCCOPY);
        let _ = SelectObject(mem_dc, prev);

        if blt_res.is_err() {
            let _ = DeleteObject(HGDIOBJ(bitmap.0));
            let _ = DeleteDC(mem_dc);
            let _ = ReleaseDC(None, screen_dc);
            return Err("Virtual screen BitBlt failed".to_string());
        }

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: vw,
                biHeight: -vh,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut buf = vec![0u8; (vw as usize) * (vh as usize) * 4];
        let lines = GetDIBits(
            mem_dc,
            bitmap,
            0,
            vh as u32,
            Some(buf.as_mut_ptr() as *mut c_void),
            &mut bmi,
            DIB_RGB_COLORS,
        );

        let _ = DeleteObject(HGDIOBJ(bitmap.0));
        let _ = DeleteDC(mem_dc);
        let _ = ReleaseDC(None, screen_dc);

        if lines == 0 {
            return Err("GetDIBits failed for virtual screen".to_string());
        }
        Ok((vx, vy, vw as u32, vh as u32, buf))
    }
}

unsafe fn create_topdown_dib_dc(
    screen_dc: HDC,
    width: u32,
    height: u32,
    bgra: &[u8],
) -> Result<(HDC, HBITMAP), String> {
    let dc = CreateCompatibleDC(Some(screen_dc));
    if dc.is_invalid() {
        return Err("CreateCompatibleDC failed".to_string());
    }
    let bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width as i32,
            biHeight: -(height as i32),
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut bits: *mut c_void = std::ptr::null_mut();
    let bmp = CreateDIBSection(Some(dc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0)
        .map_err(|e| format!("CreateDIBSection failed: {e}"))?;
    if bmp.is_invalid() || bits.is_null() {
        let _ = DeleteDC(dc);
        return Err("CreateDIBSection returned null buffer".to_string());
    }
    std::ptr::copy_nonoverlapping(bgra.as_ptr(), bits as *mut u8, bgra.len());
    let _ = SelectObject(dc, HGDIOBJ(bmp.0));
    Ok((dc, bmp))
}

struct SnipState {
    width: u32,
    height: u32,
    orig_dc: HDC,
    dim_dc: HDC,
    back_dc: HDC,
    dragging: bool,
    start_x: i32,
    start_y: i32,
    curr_x: i32,
    curr_y: i32,
    result: Option<(u32, u32, u32, u32)>,
}

fn lparam_xy(lparam: LPARAM) -> (i32, i32) {
    let x = (lparam.0 & 0xFFFF) as i16 as i32;
    let y = ((lparam.0 >> 16) & 0xFFFF) as i16 as i32;
    (x, y)
}

unsafe extern "system" fn snip_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut SnipState;
    if ptr.is_null() {
        return DefWindowProcW(hwnd, msg, wparam, lparam);
    }
    let state = &mut *ptr;

    match msg {
        WM_ERASEBKGND => LRESULT(1),
        WM_KEYDOWN => {
            if wparam.0 as u16 == VK_ESCAPE.0 {
                state.result = None;
                let _ = DestroyWindow(hwnd);
            }
            LRESULT(0)
        }
        WM_RBUTTONDOWN => {
            state.result = None;
            let _ = ReleaseCapture();
            let _ = DestroyWindow(hwnd);
            LRESULT(0)
        }
        WM_LBUTTONDOWN => {
            let (x, y) = lparam_xy(lparam);
            state.dragging = true;
            state.start_x = x;
            state.start_y = y;
            state.curr_x = x;
            state.curr_y = y;
            let _ = SetCapture(hwnd);
            let _ = InvalidateRect(Some(hwnd), None, false);
            LRESULT(0)
        }
        WM_MOUSEMOVE => {
            if state.dragging {
                let (x, y) = lparam_xy(lparam);
                state.curr_x = x;
                state.curr_y = y;
                let _ = InvalidateRect(Some(hwnd), None, false);
            }
            LRESULT(0)
        }
        WM_LBUTTONUP => {
            if state.dragging {
                let (x, y) = lparam_xy(lparam);
                state.dragging = false;
                state.curr_x = x;
                state.curr_y = y;
                let _ = ReleaseCapture();
                state.result = normalize_snip_rect(
                    state.start_x,
                    state.start_y,
                    state.curr_x,
                    state.curr_y,
                    state.width,
                    state.height,
                );
                let _ = DestroyWindow(hwnd);
            }
            LRESULT(0)
        }
        WM_PAINT => {
            let mut ps = PAINTSTRUCT::default();
            let hdc = BeginPaint(hwnd, &mut ps);
            let w = state.width as i32;
            let h = state.height as i32;

            let _ = BitBlt(state.back_dc, 0, 0, w, h, Some(state.dim_dc), 0, 0, SRCCOPY);

            if state.dragging {
                let left = state.start_x.min(state.curr_x).clamp(0, w);
                let right = state.start_x.max(state.curr_x).clamp(0, w);
                let top = state.start_y.min(state.curr_y).clamp(0, h);
                let bottom = state.start_y.max(state.curr_y).clamp(0, h);
                let sel_w = right - left;
                let sel_h = bottom - top;
                if sel_w > 1 && sel_h > 1 {
                    let _ = BitBlt(
                        state.back_dc,
                        left,
                        top,
                        sel_w,
                        sel_h,
                        Some(state.orig_dc),
                        left,
                        top,
                        SRCCOPY,
                    );
                    let pen = CreatePen(PS_SOLID, 2, COLORREF(0x00FF_FFFF));
                    let prev_pen = SelectObject(state.back_dc, HGDIOBJ(pen.0));
                    let prev_brush = SelectObject(state.back_dc, GetStockObject(NULL_BRUSH));
                    let _ = Rectangle(state.back_dc, left, top, right, bottom);
                    let _ = SelectObject(state.back_dc, prev_brush);
                    let _ = SelectObject(state.back_dc, prev_pen);
                    let _ = DeleteObject(HGDIOBJ(pen.0));
                }
            }

            let _ = BitBlt(hdc, 0, 0, w, h, Some(state.back_dc), 0, 0, SRCCOPY);
            let _ = EndPaint(hwnd, &ps);
            LRESULT(0)
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            LRESULT(0)
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

fn run_snip_overlay(
    vx: i32,
    vy: i32,
    vw: u32,
    vh: u32,
    orig_bgra: &[u8],
) -> Result<Option<(u32, u32, u32, u32)>, String> {
    let dim_bgra = dim_bgra_copy(orig_bgra);

    // SAFETY: Creates a short-lived modal Win32 overlay on this dedicated worker thread;
    // all GDI objects, window handles, and class registrations are released before returning.
    unsafe {
        let screen_dc = GetDC(None);
        if screen_dc.is_invalid() {
            return Err("GetDC(None) failed".to_string());
        }

        let (orig_dc, orig_bmp) = match create_topdown_dib_dc(screen_dc, vw, vh, orig_bgra) {
            Ok(v) => v,
            Err(e) => {
                let _ = ReleaseDC(None, screen_dc);
                return Err(e);
            }
        };
        let (dim_dc, dim_bmp) = match create_topdown_dib_dc(screen_dc, vw, vh, &dim_bgra) {
            Ok(v) => v,
            Err(e) => {
                let _ = DeleteDC(orig_dc);
                let _ = DeleteObject(HGDIOBJ(orig_bmp.0));
                let _ = ReleaseDC(None, screen_dc);
                return Err(e);
            }
        };
        let back_dc = CreateCompatibleDC(Some(screen_dc));
        let back_bmp = CreateCompatibleBitmap(screen_dc, vw as i32, vh as i32);
        let _ = ReleaseDC(None, screen_dc);

        if back_dc.is_invalid() || back_bmp.is_invalid() {
            if !back_dc.is_invalid() {
                let _ = DeleteDC(back_dc);
            }
            if !back_bmp.is_invalid() {
                let _ = DeleteObject(HGDIOBJ(back_bmp.0));
            }
            let _ = DeleteDC(dim_dc);
            let _ = DeleteObject(HGDIOBJ(dim_bmp.0));
            let _ = DeleteDC(orig_dc);
            let _ = DeleteObject(HGDIOBJ(orig_bmp.0));
            return Err("Failed to allocate snip back buffer".to_string());
        }
        let _ = SelectObject(back_dc, HGDIOBJ(back_bmp.0));

        let class_name: Vec<u16> = "FernSnipOverlay\0".encode_utf16().collect();
        let hinstance = GetModuleHandleW(None).unwrap_or_default();
        let wc = WNDCLASSW {
            style: CS_HREDRAW | CS_VREDRAW,
            lpfnWndProc: Some(snip_wnd_proc),
            hInstance: hinstance.into(),
            hCursor: LoadCursorW(None, IDC_CROSS).unwrap_or_default(),
            lpszClassName: PCWSTR(class_name.as_ptr()),
            ..Default::default()
        };
        let _ = RegisterClassW(&wc);

        let mut state = Box::new(SnipState {
            width: vw,
            height: vh,
            orig_dc,
            dim_dc,
            back_dc,
            dragging: false,
            start_x: 0,
            start_y: 0,
            curr_x: 0,
            curr_y: 0,
            result: None,
        });

        let hwnd = CreateWindowExW(
            WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
            PCWSTR(class_name.as_ptr()),
            PCWSTR::null(),
            WS_POPUP,
            vx,
            vy,
            vw as i32,
            vh as i32,
            None,
            None,
            Some(hinstance.into()),
            None,
        );

        let result = match hwnd {
            Ok(hwnd) if !hwnd.is_invalid() => {
                SetWindowLongPtrW(hwnd, GWLP_USERDATA, (&mut *state as *mut SnipState) as isize);
                let _ = ShowWindow(hwnd, SW_SHOW);
                let _ = SetForegroundWindow(hwnd);
                let _ = InvalidateRect(Some(hwnd), None, false);

                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                Ok(state.result)
            }
            Ok(_) => Err("CreateWindowExW returned invalid HWND".to_string()),
            Err(e) => Err(format!("CreateWindowExW failed: {e}")),
        };

        let _ = UnregisterClassW(PCWSTR(class_name.as_ptr()), Some(hinstance.into()));
        let _ = DeleteDC(back_dc);
        let _ = DeleteObject(HGDIOBJ(back_bmp.0));
        let _ = DeleteDC(dim_dc);
        let _ = DeleteObject(HGDIOBJ(dim_bmp.0));
        let _ = DeleteDC(orig_dc);
        let _ = DeleteObject(HGDIOBJ(orig_bmp.0));

        result
    }
}

/// Captures a user-selected screen region across all monitors and returns a JPEG data URL,
/// or `Ok(None)` if the user cancels the selection.
pub fn capture_snip_for_ai(app: &tauri::AppHandle) -> Result<Option<String>, String> {
    let Some(_active_guard) = SnipActiveGuard::try_acquire() else {
        return Ok(None);
    };

    let (vx, vy, vw, vh, bgra) = {
        let _notch_guard = NotchExclusionGuard::acquire(app);
        capture_virtual_screen_bgra()?
    };

    let Some((rx, ry, rw, rh)) = run_snip_overlay(vx, vy, vw, vh, &bgra)? else {
        return Ok(None);
    };

    let cropped = crop_bgra_region(&bgra, vw, vh, rx, ry, rw, rh)?;
    let data_url = encode_bgra_to_jpeg_data_url(&cropped, rw, rh)?;
    Ok(Some(data_url))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_snip_rect_handles_reverse_drag_clamping_and_min_size() {
        assert_eq!(
            normalize_snip_rect(300, 200, 100, 50, 1920, 1080),
            Some((100, 50, 200, 150))
        );
        assert_eq!(
            normalize_snip_rect(-20, -10, 50, 40, 1920, 1080),
            Some((0, 0, 50, 40))
        );
        assert_eq!(
            normalize_snip_rect(1900, 1060, 2000, 1200, 1920, 1080),
            Some((1900, 1060, 20, 20))
        );
        assert_eq!(normalize_snip_rect(100, 100, 108, 120, 1920, 1080), None);
        assert_eq!(normalize_snip_rect(100, 100, 100, 100, 1920, 1080), None);
    }

    #[test]
    fn crop_bgra_region_extracts_exact_pixels_and_rejects_out_of_bounds() {
        // 4x3 image where each pixel encodes (x, y, 100, 255)
        let mut src = Vec::with_capacity(4 * 3 * 4);
        for y in 0..3u8 {
            for x in 0..4u8 {
                src.extend_from_slice(&[x, y, 100, 255]);
            }
        }
        let cropped = crop_bgra_region(&src, 4, 3, 1, 1, 2, 2).unwrap();
        assert_eq!(
            cropped,
            vec![
                1, 1, 100, 255, 2, 1, 100, 255, // row y=1, x=1..2
                1, 2, 100, 255, 2, 2, 100, 255, // row y=2, x=1..2
            ]
        );
        assert!(crop_bgra_region(&src, 4, 3, 3, 0, 2, 1).is_err());
        assert!(crop_bgra_region(&src, 4, 3, 0, 0, 0, 2).is_err());
    }

    #[test]
    fn dim_bgra_copy_darkens_rgb_and_preserves_opaque_alpha() {
        let dimmed = dim_bgra_copy(&[200, 100, 0, 128]);
        assert_eq!(dimmed.len(), 4);
        assert!(dimmed[0] < 200 && dimmed[0] > 100);
        assert!(dimmed[1] < 100 && dimmed[1] > 40);
        assert_eq!(dimmed[2], 0);
        assert_eq!(dimmed[3], 255);
    }
}
