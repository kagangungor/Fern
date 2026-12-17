//! Clips a notch, dock or overlay window to the parts of the screen its UI actually draws on.
//!
//! These windows are large transparent rectangles. Wherever such a window catches input it swallows
//! clicks meant for what's underneath, even where it draws nothing. A window region limits both
//! drawing and hit testing to the given rectangles, so outside them the window doesn't exist for
//! input at all, whatever its click-through state. Each webview reports the rectangles it needs, in
//! its own CSS pixels, whenever they change. Adapted from Bloom (GPL-3.0).

use tauri::Window;
use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Gdi::{CombineRgn, CreateRectRgn, DeleteObject, SetWindowRgn, RGN_OR};

use crate::types::IntRect;

/// Computes the effective `(scale_x, scale_y)` converting a webview's CSS pixels into physical
/// window pixels.
///
/// Prefers `physical_window_size / viewport_css_size`, which is exact even when WebView2 zoom,
/// Windows Accessibility Text Scale, fractional DPI rounding, or mixed-DPI monitor transitions
/// cause `window.scale_factor()` (Win32 `GetDpiForWindow`) to diverge from CSS pixels.
pub fn resolve_css_scale(
    phys_size: Option<(u32, u32)>,
    viewport: Option<(f64, f64)>,
    dpr: Option<f64>,
    fallback: f64,
) -> (f64, f64) {
    if let (Some((pw, ph)), Some((vw, vh))) = (phys_size, viewport) {
        if pw > 0 && ph > 0 && vw > 0.0 && vh > 0.0 && vw.is_finite() && vh.is_finite() {
            let sx = pw as f64 / vw;
            let sy = ph as f64 / vh;
            if (0.25..=8.0).contains(&sx) && (0.25..=8.0).contains(&sy) {
                return (sx, sy);
            }
        }
    }
    if let Some(d) = dpr {
        if d.is_finite() && (0.25..=8.0).contains(&d) {
            return (d, d);
        }
    }
    let s = if fallback.is_finite() && (0.25..=8.0).contains(&fallback) {
        fallback
    } else {
        1.0
    };
    (s, s)
}

/// Resolves and caches the effective CSS->physical scale for `window`.
pub fn update_window_css_scale(
    window: &Window,
    viewport_width: Option<f64>,
    viewport_height: Option<f64>,
    dpr: Option<f64>,
) -> (f64, f64) {
    let phys_size = window
        .inner_size()
        .or_else(|_| window.outer_size())
        .ok()
        .map(|s| (s.width, s.height));
    let viewport = match (viewport_width, viewport_height) {
        (Some(vw), Some(vh)) => Some((vw, vh)),
        _ => None,
    };
    let fallback = window.scale_factor().unwrap_or(1.0);
    let scale = resolve_css_scale(phys_size, viewport, dpr, fallback);
    if viewport.is_some() || dpr.is_some() {
        crate::state::set_window_css_scale(window.label(), scale);
    }
    scale
}

/// The rectangles in physical window pixels: scaled by `(scale_x, scale_y)`, rounded outwards so
/// nothing drawn at a fractional edge is clipped, and with empty ones dropped.
fn physical_rects(rects: &[IntRect], scale_x: f64, scale_y: f64) -> Vec<RECT> {
    rects
        .iter()
        .filter(|r| r.width > 0 && r.height > 0)
        .map(|r| RECT {
            left: (r.x as f64 * scale_x).floor() as i32,
            top: (r.y as f64 * scale_y).floor() as i32,
            right: ((r.x + r.width) as f64 * scale_x).ceil() as i32,
            bottom: ((r.y + r.height) as f64 * scale_y).ceil() as i32,
        })
        .collect()
}

fn takes_regions(label: &str) -> bool {
    crate::state::is_notch_label(label) || crate::state::is_dock_label(label) || label == "overlay"
}

/// Sets the calling window's region to the union of `rects`.
#[tauri::command]
pub fn set_window_regions(
    window: Window,
    rects: Vec<IntRect>,
    viewport_width: Option<f64>,
    viewport_height: Option<f64>,
    dpr: Option<f64>,
) {
    if !takes_regions(window.label()) {
        return;
    }
    let (scale_x, scale_y) = update_window_css_scale(&window, viewport_width, viewport_height, dpr);
    let physical = physical_rects(&rects, scale_x, scale_y);
    // An empty region would make the window vanish until the next call, with nothing to bring it back
    // if that call never comes. The frontend always has something to draw, so this is a bad request.
    if physical.is_empty() {
        return;
    }
    let Ok(hwnd) = window.hwnd() else { return };
    // A region on a window that isn't layered turns its transparent pixels opaque, so make sure it
    // is layered before the region lands, keeping the click-through state it has.
    // Avoid touching GWL_EXSTYLE when WS_EX_LAYERED is already set so we never race with
    // process_mouse_move updating WS_EX_TRANSPARENT.
    // SAFETY: `hwnd` is owned by this Tauri window and `GetWindowLongPtrW` is a read-only style query.
    let ex_style = unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, GWL_EXSTYLE};
        GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32
    };
    use windows::Win32::UI::WindowsAndMessaging::{WS_EX_LAYERED, WS_EX_TRANSPARENT};
    if ex_style & WS_EX_LAYERED.0 == 0 {
        let click_through = ex_style & WS_EX_TRANSPARENT.0 != 0;
        crate::utils::set_click_through(hwnd, click_through);
    }
    // SAFETY: Each temporary `part` HRGN is deleted after `CombineRgn`, and `region` is deleted if `SetWindowRgn` fails (otherwise owned by the OS).
    unsafe {
        let region = CreateRectRgn(0, 0, 0, 0);
        for rect in physical {
            let part = CreateRectRgn(rect.left, rect.top, rect.right, rect.bottom);
            CombineRgn(Some(region), Some(region), Some(part), RGN_OR);
            let _ = DeleteObject(part.into());
        }
        // The system owns the region from here on, so it isn't deleted on success.
        // Pass bRedraw = false so layered DirectComposition/WebView2 windows don't flash
        // with a synchronous GDI erase/repaint when the hit-test region updates.
        if SetWindowRgn(hwnd, Some(region), false) == 0 {
            let _ = DeleteObject(region.into());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: i32, y: i32, width: i32, height: i32) -> IntRect {
        IntRect { x, y, width, height }
    }

    #[test]
    fn scales_and_rounds_outwards() {
        let scaled = physical_rects(&[rect(10, 0, 101, 45)], 1.25, 1.25);
        assert_eq!(scaled, vec![RECT { left: 12, top: 0, right: 139, bottom: 57 }]);
    }

    #[test]
    fn only_the_large_transparent_windows_take_regions() {
        assert!(takes_regions("main"));
        assert!(takes_regions("dock"));
        assert!(takes_regions("overlay"));
        assert!(!takes_regions("settings"));
        assert!(!takes_regions("calendar"));
    }

    #[test]
    fn drops_empty_rectangles() {
        assert!(physical_rects(&[rect(0, -100, 140, 0), rect(5, 5, 0, 10)], 2.0, 2.0).is_empty());
    }

    #[test]
    fn resolve_css_scale_prefers_exact_viewport_ratio_over_stale_win32_dpi() {
        // Simulates a 1920x1080 window whose WebView2 CSS viewport is 1536x864 (1.25x)
        // while Win32 window.scale_factor() reports 1.0 (e.g. zoom or mixed-DPI mismatch).
        let (sx, sy) = resolve_css_scale(Some((1920, 1080)), Some((1536.0, 864.0)), Some(1.25), 1.0);
        assert!((sx - 1.25).abs() < 1e-6);
        assert!((sy - 1.25).abs() < 1e-6);

        // Right-edge overlay card at x=1462, w=74 in 1536px viewport must land flush at 1920px.
        let right_card = physical_rects(&[rect(1462, 300, 74, 260)], sx, sy);
        assert_eq!(right_card[0].right, 1920);
    }

    #[test]
    fn resolve_css_scale_falls_back_to_dpr_then_win32_scale() {
        assert_eq!(resolve_css_scale(None, None, Some(1.5), 1.0), (1.5, 1.5));
        assert_eq!(resolve_css_scale(None, None, None, 1.25), (1.25, 1.25));
        assert_eq!(resolve_css_scale(Some((0, 0)), Some((1536.0, 864.0)), Some(1.25), 1.0), (1.25, 1.25));
        assert_eq!(resolve_css_scale(None, None, Some(f64::NAN), 0.0), (1.0, 1.0));
    }
}
