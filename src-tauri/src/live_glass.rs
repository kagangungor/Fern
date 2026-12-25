//! Live blur of what is really behind a window, for the glass styles when the wallpaper copy is off.
//!
//! A webview can't see what is behind its own window, so CSS has nothing to blur there. Windows can:
//! a host backdrop brush (Windows 11) samples the screen below the window, already blurred. It is
//! drawn beneath the webview in the same window, so hiding, z-order, the window region and
//! click-through need nothing extra. The webview reports the shape it draws, and a geometric clip
//! gives the blur the same silhouette (see SurfaceShape.tsx).

use std::cell::RefCell;
use std::collections::HashMap;

use tauri::Window;
use windows::core::{implement, Interface, Ref, Result};
use windows::Graphics::{IGeometrySource2D, IGeometrySource2D_Impl};
use windows::System::{DispatcherQueue, DispatcherQueueController};
use windows::Win32::Foundation::{E_NOTIMPL, HWND};
use windows::Win32::Graphics::Direct2D::Common::{
    D2D1_FIGURE_BEGIN_FILLED, D2D1_FIGURE_END_CLOSED, D2D1_FILL_MODE_WINDING, D2D_SIZE_F,
};
use windows::Win32::Graphics::Direct2D::{
    D2D1CreateFactory, ID2D1Factory, ID2D1Geometry, ID2D1GeometrySink, D2D1_ARC_SEGMENT, D2D1_ARC_SIZE_SMALL,
    D2D1_FACTORY_TYPE_SINGLE_THREADED, D2D1_SWEEP_DIRECTION_CLOCKWISE,
    D2D1_SWEEP_DIRECTION_COUNTER_CLOCKWISE,
};
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_USE_HOSTBACKDROPBRUSH};
use windows::Win32::System::WinRT::Composition::ICompositorDesktopInterop;
use windows::Win32::System::WinRT::Graphics::Direct2D::{
    IGeometrySource2DInterop, IGeometrySource2DInterop_Impl,
};
use windows::Win32::System::WinRT::{
    CreateDispatcherQueueController, DispatcherQueueOptions, DQTAT_COM_NONE, DQTYPE_THREAD_CURRENT,
};
use windows::UI::Composition::Desktop::DesktopWindowTarget;
use windows::UI::Composition::{CompositionClip, CompositionPath, CompositionPathGeometry, Compositor, SpriteVisual};
use windows_numerics::Vector2;

#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
enum Edge {
    Top,
    Bottom,
    Left,
    Right,
}

impl Edge {
    fn is_side(self) -> bool {
        matches!(self, Edge::Left | Edge::Right)
    }
}

/// A surface sitting on a screen edge: its body, the flares beside its feet, and its radii.
#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlassShape {
    edge: Edge,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    flare: f32,
    radius: f32,
    edge_radius: f32,
}

impl GlassShape {
    fn scaled(self, scale_x: f32, scale_y: f32) -> Self {
        Self {
            edge: self.edge,
            x: self.x * scale_x,
            y: self.y * scale_y,
            width: self.width * scale_x,
            height: self.height * scale_y,
            flare: self.flare * scale_y,
            radius: self.radius * scale_y,
            edge_radius: self.edge_radius * scale_y,
        }
    }

    /// The shape with radii that fit its body, or `None` when there is nothing to draw.
    fn drawable(self) -> Option<Self> {
        let values = [self.x, self.y, self.width, self.height, self.flare, self.radius, self.edge_radius];
        if values.iter().any(|v| !v.is_finite()) || self.width <= 0.0 || self.height <= 0.0 {
            return None;
        }
        let (along, depth) = if self.edge.is_side() { (self.height, self.width) } else { (self.width, self.height) };
        let max = (along / 2.0).min(depth);
        let radius = self.radius.clamp(0.0, max);
        let room = depth - radius;
        Some(Self {
            radius,
            flare: self.flare.clamp(0.0, room),
            edge_radius: self.edge_radius.clamp(0.0, max.min(room)),
            ..self
        })
    }
}

#[implement(IGeometrySource2D, IGeometrySource2DInterop)]
struct GeometrySource(ID2D1Geometry);

impl IGeometrySource2D_Impl for GeometrySource_Impl {}

impl IGeometrySource2DInterop_Impl for GeometrySource_Impl {
    fn GetGeometry(&self) -> Result<ID2D1Geometry> {
        Ok(self.0.clone())
    }

    fn TryGetGeometryUsingFactory(&self, _factory: Ref<ID2D1Factory>) -> Result<ID2D1Geometry> {
        Err(E_NOTIMPL.into())
    }
}

/// Drawn as sitting on the bottom edge; for the other edges the same figure is mirrored, turned or both.
fn add_figure(sink: &ID2D1GeometrySink, s: GlassShape) {
    let (mut left, mut top, mut right, mut bottom) = (s.x, s.y, s.x + s.width, s.y + s.height);
    let turned = s.edge.is_side();
    if turned {
        (left, top, right, bottom) = (top, left, bottom, right);
    }
    let far = matches!(s.edge, Edge::Top | Edge::Left);
    let mirrored = far != turned;
    let point = |x: f32, y: f32| {
        let y = if far { top + bottom - y } else { y };
        if turned { Vector2 { X: y, Y: x } } else { Vector2 { X: x, Y: y } }
    };
    let arc = |x: f32, y: f32, r: f32, clockwise: bool| {
        // SAFETY: Adds a segment to the figure that is open on this sink; the struct lives for the call.
        unsafe {
            if r <= 0.0 {
                sink.AddLine(point(x, y));
                return;
            }
            sink.AddArc(&D2D1_ARC_SEGMENT {
                point: point(x, y),
                size: D2D_SIZE_F { width: r, height: r },
                rotationAngle: 0.0,
                sweepDirection: if clockwise != mirrored { D2D1_SWEEP_DIRECTION_CLOCKWISE } else { D2D1_SWEEP_DIRECTION_COUNTER_CLOCKWISE },
                arcSize: D2D1_ARC_SIZE_SMALL,
            });
        }
    };
    let (r, f, e) = (s.radius, s.flare, s.edge_radius);
    let foot = if f > 0.0 { f } else { e };
    // SAFETY: One complete figure on an open sink.
    unsafe {
        sink.BeginFigure(point(if f > 0.0 { left - f } else { left + e }, bottom), D2D1_FIGURE_BEGIN_FILLED);
        arc(left, bottom - foot, foot, f <= 0.0);
        sink.AddLine(point(left, top + r));
        arc(left + r, top, r, true);
        sink.AddLine(point(right - r, top));
        arc(right, top + r, r, true);
        sink.AddLine(point(right, bottom - foot));
        arc(if f > 0.0 { right + f } else { right - e }, bottom, foot, f <= 0.0);
        sink.EndFigure(D2D1_FIGURE_END_CLOSED);
    }
}

fn shapes_path(factory: &ID2D1Factory, shapes: &[GlassShape]) -> Result<CompositionPath> {
    // SAFETY: Direct2D COM calls on objects created here; the sink is closed before the geometry is used.
    unsafe {
        let geometry = factory.CreatePathGeometry()?;
        let sink = geometry.Open()?;
        sink.SetFillMode(D2D1_FILL_MODE_WINDING);
        for shape in shapes {
            add_figure(&sink, *shape);
        }
        sink.Close()?;
        let source: IGeometrySource2D = GeometrySource(geometry.cast()?).into();
        CompositionPath::Create(&source)
    }
}

struct Glass {
    hwnd: isize,
    target: DesktopWindowTarget,
    visual: SpriteVisual,
    geometry: CompositionPathGeometry,
}

struct Engine {
    /// Keeps the thread's dispatcher queue alive, which the compositor needs.
    _queue: Option<DispatcherQueueController>,
    compositor: Compositor,
    factory: ID2D1Factory,
    windows: HashMap<String, Glass>,
}

thread_local! {
    static ENGINE: RefCell<Option<Engine>> = const { RefCell::new(None) };
}

fn set_host_backdrop(hwnd: HWND, on: bool) -> Result<()> {
    let value = i32::from(on);
    // SAFETY: `value` is a stack-owned `BOOL`-sized integer matching the size passed; DWM validates `hwnd`.
    unsafe {
        DwmSetWindowAttribute(hwnd, DWMWA_USE_HOSTBACKDROPBRUSH, (&value as *const i32).cast(), std::mem::size_of::<i32>() as u32)
    }
}

impl Engine {
    fn new() -> Result<Self> {
        let queue = if DispatcherQueue::GetForCurrentThread().is_ok() {
            None
        } else {
            // SAFETY: Creates a queue for the calling thread, which runs the app's message loop.
            Some(unsafe {
                CreateDispatcherQueueController(DispatcherQueueOptions {
                    dwSize: std::mem::size_of::<DispatcherQueueOptions>() as u32,
                    threadType: DQTYPE_THREAD_CURRENT,
                    apartmentType: DQTAT_COM_NONE,
                })?
            })
        };
        Ok(Self {
            _queue: queue,
            compositor: Compositor::new()?,
            // SAFETY: Creates a Direct2D factory used only on this thread.
            factory: unsafe { D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)? },
            windows: HashMap::new(),
        })
    }

    fn attach(&self, hwnd: HWND) -> Result<Glass> {
        // Windows 10 doesn't know the attribute and fails here, before anything is on the window.
        set_host_backdrop(hwnd, true)?;
        let interop: ICompositorDesktopInterop = self.compositor.cast()?;
        // SAFETY: `hwnd` belongs to this thread. Not topmost: the webview, a child window, stays above it.
        let target = unsafe { interop.CreateDesktopWindowTarget(hwnd, false)? };
        let visual = self.compositor.CreateSpriteVisual()?;
        visual.SetRelativeSizeAdjustment(Vector2 { X: 1.0, Y: 1.0 })?;
        visual.SetBrush(&self.compositor.CreateHostBackdropBrush()?)?;
        visual.SetIsVisible(false)?;
        let geometry = self.compositor.CreatePathGeometry()?;
        visual.SetClip(&self.compositor.CreateGeometricClipWithGeometry(&geometry)?)?;
        target.SetRoot(&visual)?;
        Ok(Glass { hwnd: hwnd.0 as isize, target, visual, geometry })
    }

    fn ensure(&mut self, label: &str, hwnd: HWND) -> Result<()> {
        if self.windows.get(label).is_none_or(|g| g.hwnd != hwnd.0 as isize) {
            self.windows.remove(label);
            let glass = self.attach(hwnd)?;
            self.windows.insert(label.to_string(), glass);
        }
        Ok(())
    }

    fn cover(&mut self, label: &str, hwnd: HWND) -> Result<()> {
        self.ensure(label, hwnd)?;
        let Some(glass) = self.windows.get(label) else { return Ok(()) };
        glass.visual.SetClip(None::<&CompositionClip>)?;
        glass.visual.SetIsVisible(true)
    }

    fn show(&mut self, label: &str, hwnd: HWND, shapes: &[GlassShape]) -> Result<()> {
        self.ensure(label, hwnd)?;
        let Some(glass) = self.windows.get(label) else { return Ok(()) };
        let shapes: Vec<GlassShape> = shapes.iter().filter_map(|s| s.drawable()).collect();
        if shapes.is_empty() {
            return glass.visual.SetIsVisible(false);
        }
        glass.geometry.SetPath(&shapes_path(&self.factory, &shapes)?)?;
        glass.visual.SetIsVisible(true)
    }

    fn detach(&mut self, label: &str) {
        if let Some(glass) = self.windows.remove(label) {
            let _ = glass.target.Close();
            let _ = set_host_backdrop(HWND(glass.hwnd as *mut _), false);
        }
    }
}

fn with_engine(label: &str, draw: impl FnOnce(&mut Engine) -> Result<()>) -> Result<()> {
    ENGINE.with_borrow_mut(|engine| {
        if engine.is_none() {
            *engine = Some(Engine::new()?);
        }
        let Some(engine) = engine.as_mut() else { return Ok(()) };
        let shown = draw(engine);
        if shown.is_err() {
            engine.detach(label);
        }
        shown
    })
}

/// Puts the blur behind `shapes` (physical pixels of the window), or takes it out of sight for none.
/// Has to run on the thread that owns the window.
pub(crate) fn show(label: &str, hwnd: HWND, shapes: &[GlassShape]) -> Result<()> {
    with_engine(label, |engine| engine.show(label, hwnd, shapes))
}

pub(crate) fn detach(label: &str) {
    ENGINE.with_borrow_mut(|engine| {
        if let Some(engine) = engine {
            engine.detach(label);
        }
    });
}

/// Puts the blur behind the whole window, at any size. Answers whether it is there. Has to run on the
/// thread that owns the window.
pub(crate) fn cover(label: &str, hwnd: HWND) -> bool {
    if !transparency_effects_enabled() {
        return false;
    }
    match with_engine(label, |engine| engine.cover(label, hwnd)) {
        Ok(()) => true,
        Err(e) => {
            crate::diagnostics::log(&format!("live_glass: not available on '{label}': {e}"));
            false
        }
    }
}

/// Windows whose page asks for the blur and reports its shape. Settings and Calendar get it from `on_demand_windows`.
pub(crate) fn page_draws_glass(label: &str) -> bool {
    crate::state::is_dock_label(label)
        || crate::state::is_notch_label(label)
        || crate::media_toast::is_media_toast_label(label)
        || label == crate::launcher_window::LAUNCHER
        || label == "overlay"
}

/// Settings › Personalization › Colors › Transparency effects. Without it Windows blurs nothing.
fn transparency_effects_enabled() -> bool {
    crate::utils::hkcu_dword(
        windows::core::w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
        windows::core::w!("EnableTransparency"),
    ) != Some(0)
}

/// Called by the notch, dock, side panels, song notification and launcher while a glass style is on without the wallpaper copy. Answers whether the blur
/// is there, so the page keeps its denser plain fill where it isn't.
// Not async: commands like this run on the main thread, which owns the windows.
#[tauri::command]
pub fn set_live_glass(
    window: Window,
    enabled: bool,
    shapes: Vec<GlassShape>,
    viewport_width: Option<f64>,
    viewport_height: Option<f64>,
    dpr: Option<f64>,
) -> bool {
    let label = window.label();
    if !page_draws_glass(label) {
        return false;
    }
    if !enabled || !transparency_effects_enabled() {
        detach(label);
        return false;
    }
    let Ok(hwnd) = window.hwnd() else { return false };
    let (scale_x, scale_y) = crate::window_region::update_window_css_scale(&window, viewport_width, viewport_height, dpr);
    let shapes: Vec<GlassShape> = shapes.into_iter().map(|s| s.scaled(scale_x as f32, scale_y as f32)).collect();
    match show(label, hwnd, &shapes) {
        Ok(()) => true,
        Err(e) => {
            crate::diagnostics::log(&format!("live_glass: not available on '{label}': {e}"));
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DOCK: GlassShape = GlassShape { edge: Edge::Bottom, x: 100.0, y: 540.0, width: 400.0, height: 60.0, flare: 13.0, radius: 18.0, edge_radius: 0.0 };

    #[test]
    fn a_loading_settings_or_calendar_page_keeps_the_glass_its_window_put_there() {
        assert!(page_draws_glass("dock") && page_draws_glass("main") && page_draws_glass("launcher") && page_draws_glass("overlay") && page_draws_glass("media-toast"));
        assert!(!page_draws_glass("settings") && !page_draws_glass("calendar"));
    }

    #[test]
    fn scales_to_physical_pixels() {
        let s = DOCK.scaled(1.5, 1.5);
        assert_eq!((s.x, s.y, s.width, s.height, s.flare, s.radius), (150.0, 810.0, 600.0, 90.0, 19.5, 27.0));
    }

    #[test]
    fn nothing_to_draw_without_a_real_size() {
        assert_eq!(GlassShape { width: 0.0, ..DOCK }.drawable(), None);
        assert_eq!(GlassShape { height: -1.0, ..DOCK }.drawable(), None);
        assert_eq!(GlassShape { y: f32::NAN, ..DOCK }.drawable(), None);
    }

    #[test]
    fn radii_never_exceed_the_body() {
        let s = GlassShape { width: 20.0, height: 12.0, radius: 18.0, edge_radius: 18.0, ..DOCK }.drawable().unwrap();
        assert_eq!((s.radius, s.flare, s.edge_radius), (10.0, 2.0, 2.0));
        assert_eq!(DOCK.drawable(), Some(DOCK));
    }

    fn factory() -> ID2D1Factory {
        // SAFETY: Creates a Direct2D factory used only by the calling test's thread.
        unsafe { D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None).unwrap() }
    }

    fn contains(shapes: &[GlassShape], x: f32, y: f32) -> bool {
        // SAFETY: Direct2D calls on objects of this test; `hit` outlives the call that writes it.
        unsafe {
            let geometry = factory().CreatePathGeometry().unwrap();
            let sink = geometry.Open().unwrap();
            sink.SetFillMode(D2D1_FILL_MODE_WINDING);
            shapes.iter().for_each(|s| add_figure(&sink, *s));
            sink.Close().unwrap();
            geometry.FillContainsPoint(Vector2 { X: x, Y: y }, None, 0.25).unwrap().as_bool()
        }
    }

    #[test]
    fn builds_a_path_for_docked_floating_and_square_shapes() {
        for shape in [
            DOCK,
            GlassShape { flare: 0.0, edge_radius: 18.0, ..DOCK },
            GlassShape { flare: 0.0, radius: 0.0, ..DOCK },
        ] {
            assert!(shapes_path(&factory(), &[shape]).is_ok(), "{shape:?}");
        }
    }

    #[test]
    fn flares_sit_on_the_surfaces_own_edge() {
        // Just beside the body: glass at the foot, none at the rounded end.
        assert!(contains(&[DOCK], 98.0, 599.5) && !contains(&[DOCK], 98.0, 540.5));
        assert!(!contains(&[DOCK], 101.0, 541.0));
        let notch = GlassShape { edge: Edge::Top, y: 0.0, ..DOCK };
        assert!(contains(&[notch], 98.0, 0.5) && !contains(&[notch], 98.0, 59.5));
        assert!(!contains(&[notch], 101.0, 59.0) && contains(&[notch], 101.0, 1.0));
    }

    #[test]
    fn a_side_panel_flares_along_its_own_edge() {
        let left = GlassShape { edge: Edge::Left, x: 0.0, y: 400.0, width: 42.0, height: 196.0, flare: 13.0, radius: 18.0, edge_radius: 0.0 };
        assert!(contains(&[left], 0.5, 398.0) && contains(&[left], 0.5, 598.0) && contains(&[left], 41.0, 500.0));
        assert!(!contains(&[left], 41.0, 398.0) && !contains(&[left], 41.0, 401.0) && !contains(&[left], 43.0, 500.0));
        let right = GlassShape { edge: Edge::Right, x: 1878.0, ..left };
        assert!(contains(&[right], 1919.5, 398.0) && contains(&[right], 1919.5, 598.0) && contains(&[right], 1879.0, 500.0));
        assert!(!contains(&[right], 1879.0, 398.0) && !contains(&[right], 1879.0, 401.0));
    }

    #[test]
    fn a_menu_is_glass_next_to_the_dock_and_the_gap_is_not() {
        let menu = GlassShape { y: 300.0, height: 200.0, width: 228.0, flare: 0.0, radius: 14.0, edge_radius: 14.0, ..DOCK };
        let both = [DOCK, menu];
        assert!(contains(&both, 200.0, 400.0) && contains(&both, 200.0, 570.0));
        assert!(!contains(&both, 200.0, 520.0) && !contains(&both, 101.0, 301.0));
        // A submenu overlapping its menu must not cut a hole.
        let submenu = GlassShape { x: 300.0, ..menu };
        assert!(contains(&[menu, submenu], 310.0, 400.0));
    }
}
