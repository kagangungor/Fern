//! OS drop target for the notch (files and text), adapted from Bloom by Sehajveer Singh (GPLv3).
//! WebView2 recreates its render child after the window is built, so the target is registered again after first paint.

use std::cell::Cell;
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager};
use windows::core::{implement, Ref, BOOL};
use windows::Win32::Foundation::{HWND, LPARAM, POINT, POINTL};
use windows::Win32::Graphics::Gdi::ScreenToClient;
use windows::Win32::System::Com::{
    CoInitializeEx, IDataObject, COINIT_APARTMENTTHREADED, DVASPECT_CONTENT, FORMATETC,
    TYMED_HGLOBAL,
};
use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
use windows::Win32::System::Ole::{
    IDropTarget, IDropTarget_Impl, RegisterDragDrop, ReleaseStgMedium, RevokeDragDrop, CF_HDROP,
    CF_UNICODETEXT, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE,
};
use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};
use windows::Win32::UI::WindowsAndMessaging::EnumChildWindows;
const MAX_TEXT_UNITS: usize = 1 << 17;
struct TargetStore(#[allow(dead_code)] Vec<IDropTarget>);
// SAFETY: `TargetStore` only retains COM refcounts for the process lifetime; all `IDropTarget` callbacks execute on the STA UI thread.
unsafe impl Send for TargetStore {}

static SHELF_DROP_TARGETS: Mutex<Option<TargetStore>> = Mutex::new(None);
enum DragPayload {
    Files(Vec<String>),
    Text(String),
}

#[implement(IDropTarget)]
struct ShelfDropTarget {
    app: AppHandle,
    hwnd: HWND,
    label: String,
    enter_valid: Cell<bool>,
    cursor_effect: Cell<DROPEFFECT>,
}

impl ShelfDropTarget {
    // SAFETY: `data` is a live COM `IDataObject` passed by OLE drag-and-drop on the STA thread.
    unsafe fn extract(data: &IDataObject) -> Option<DragPayload> {
        if let Some(paths) = unsafe { Self::extract_files(data) } {
            return Some(DragPayload::Files(paths));
        }
        // SAFETY: `data` is a live COM `IDataObject` forwarded from `extract`'s OLE drag-and-drop caller.
        unsafe { Self::extract_text(data) }.map(DragPayload::Text)
    }
    // SAFETY: Queries `CF_HDROP` from `data` and always releases the `STGMEDIUM` before returning.
    unsafe fn extract_files(data: &IDataObject) -> Option<Vec<String>> {
        let format = FORMATETC {
            cfFormat: CF_HDROP.0,
            ptd: std::ptr::null_mut(),
            dwAspect: DVASPECT_CONTENT.0,
            lindex: -1,
            tymed: TYMED_HGLOBAL.0 as u32,
        };
        let mut medium = data.GetData(&format).ok()?;
        let hdrop = HDROP(medium.u.hGlobal.0 as _);
        let count = DragQueryFileW(hdrop, 0xFFFFFFFF, None);
        if count == 0 {
            ReleaseStgMedium(&mut medium);
            return None;
        }
        let mut paths = Vec::with_capacity(count as usize);
        for i in 0..count {
            let len = DragQueryFileW(hdrop, i, None) as usize;
            let mut buf = vec![0u16; len + 1];
            DragQueryFileW(hdrop, i, Some(&mut buf));
            paths.push(String::from_utf16_lossy(&buf[..len]));
        }
        ReleaseStgMedium(&mut medium);
        Some(paths)
    }
    // SAFETY: Locks `CF_UNICODETEXT` HGLOBAL bounded by `GlobalSize` and `MAX_TEXT_UNITS`, then unlocks and releases `STGMEDIUM`.
    unsafe fn extract_text(data: &IDataObject) -> Option<String> {
        let format = FORMATETC {
            cfFormat: CF_UNICODETEXT.0,
            ptd: std::ptr::null_mut(),
            dwAspect: DVASPECT_CONTENT.0,
            lindex: -1,
            tymed: TYMED_HGLOBAL.0 as u32,
        };
        let mut medium = data.GetData(&format).ok()?;
        let ptr = GlobalLock(medium.u.hGlobal) as *const u16;
        if ptr.is_null() {
            ReleaseStgMedium(&mut medium);
            return None;
        }
        let alloc_units = (GlobalSize(medium.u.hGlobal) / 2) as usize;
        let max_units = alloc_units.min(MAX_TEXT_UNITS);
        let mut len = 0usize;
        while len < max_units && *ptr.add(len) != 0 {
            len += 1;
        }
        let text = if len >= MAX_TEXT_UNITS || len >= max_units {
            None
        } else {
            Some(String::from_utf16_lossy(std::slice::from_raw_parts(
                ptr, len,
            )))
        };
        let _ = GlobalUnlock(medium.u.hGlobal);
        ReleaseStgMedium(&mut medium);

        match text {
            Some(t) if !t.trim().is_empty() => Some(t),
            _ => None,
        }
    }

    fn client_point(&self, pt: &POINTL) -> POINT {
        let mut point = POINT { x: pt.x, y: pt.y };
        // SAFETY: `&mut point` is a valid writable `POINT` out-parameter.
        unsafe { let _ = ScreenToClient(self.hwnd, &mut point); }
        point
    }
}

#[allow(non_snake_case)]
impl IDropTarget_Impl for ShelfDropTarget_Impl {
    fn DragEnter(
        &self,
        pdata: Ref<'_, IDataObject>,
        _keys: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        effect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        let payload = pdata
            .as_ref()
            // SAFETY: OLE passes a live `IDataObject` for the duration of `DragEnter`.
            .and_then(|data| unsafe { ShelfDropTarget::extract(data) });
        let Some(payload) = payload else {
            self.enter_valid.set(false);
            self.cursor_effect.set(DROPEFFECT_NONE);
            if !effect.is_null() {
                // SAFETY: OLE passes a valid writable `effect` out-pointer when non-null.
                unsafe { *effect = DROPEFFECT_NONE; }
            }
            return Ok(());
        };

        self.enter_valid.set(true);
        self.cursor_effect.set(DROPEFFECT_COPY);
        if !effect.is_null() {
            // SAFETY: OLE passes a valid writable `effect` out-pointer when non-null.
            unsafe { *effect = DROPEFFECT_COPY; }
        }

        let point = self.client_point(pt);
        match payload {
            DragPayload::Files(paths) => {
                let _ = self.app.emit(
                    "shelf-drag-enter",
                    serde_json::json!({ "label": self.label, "paths": paths, "position": { "x": point.x, "y": point.y } }),
                );
            }
            DragPayload::Text(text) => {
                let _ = self.app.emit(
                    "shelf-drag-enter",
                    serde_json::json!({ "label": self.label, "text": text, "position": { "x": point.x, "y": point.y } }),
                );
            }
        }
        Ok(())
    }

    fn DragOver(
        &self,
        _keys: MODIFIERKEYS_FLAGS,
        _pt: &POINTL,
        effect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        if !effect.is_null() {
            // SAFETY: OLE passes a valid writable `effect` out-pointer when non-null.
            unsafe { *effect = self.cursor_effect.get(); }
        }
        Ok(())
    }

    fn DragLeave(&self) -> windows::core::Result<()> {
        if self.enter_valid.replace(false) {
            let _ = self.app.emit("shelf-drag-leave", serde_json::json!({ "label": self.label }));
        }
        Ok(())
    }

    fn Drop(
        &self,
        pdata: Ref<'_, IDataObject>,
        _keys: MODIFIERKEYS_FLAGS,
        _pt: &POINTL,
        effect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        if self.enter_valid.replace(false) {
            let payload = pdata
                .as_ref()
                // SAFETY: OLE passes a live `IDataObject` for the duration of `Drop`.
                .and_then(|data| unsafe { ShelfDropTarget::extract(data) });
            if !effect.is_null() {
                // SAFETY: OLE passes a valid writable `effect` out-pointer when non-null.
                unsafe {
                    *effect = if payload.is_some() { self.cursor_effect.get() } else { DROPEFFECT_NONE };
                }
            }
            match payload {
                Some(DragPayload::Files(paths)) => {
                    let _ = self
                        .app
                        .emit("shelf-drag-drop", serde_json::json!({ "label": self.label, "paths": paths }));
                }
                Some(DragPayload::Text(text)) => {
                    let _ = self
                        .app
                        .emit("shelf-drag-drop", serde_json::json!({ "label": self.label, "text": text }));
                }
                None => {}
            }
        } else if !effect.is_null() {
            // SAFETY: OLE passes a valid writable `effect` out-pointer when non-null.
            unsafe { *effect = DROPEFFECT_NONE };
        }
        Ok(())
    }
}
pub fn setup(app: &AppHandle) {
    struct Ctx {
        app: AppHandle,
        label: String,
        targets: Vec<IDropTarget>,
    }

    // SAFETY: `EnumChildWindows` callback; `lparam` points to the stack `Ctx` in `setup`.
    unsafe extern "system" fn child_proc(child: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx);
        unsafe { inject(child, &ctx.app, &ctx.label, &mut ctx.targets) };
        BOOL(1)
    }

    let mut all_targets: Vec<IDropTarget> = Vec::new();
    for (label, win) in app.webview_windows() {
        if !crate::state::is_notch_label(&label) {
            continue;
        }
        let Ok(hwnd) = win.hwnd() else { continue };
        // SAFETY: Runs on the STA UI thread; registers OLE drop targets on our notch window and its children.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let mut ctx = Ctx { app: app.clone(), label, targets: Vec::new() };
            inject(hwnd, app, &ctx.label, &mut ctx.targets);
            let _ = EnumChildWindows(Some(hwnd), Some(child_proc), LPARAM(&mut ctx as *mut Ctx as isize));
            all_targets.append(&mut ctx.targets);
        }
    }
    if let Ok(mut guard) = SHELF_DROP_TARGETS.lock() {
        *guard = Some(TargetStore(all_targets));
    }
}

// SAFETY: Caller has initialized STA COM on this thread; `hwnd` belongs to our notch window hierarchy.
unsafe fn inject(hwnd: HWND, app: &AppHandle, label: &str, out: &mut Vec<IDropTarget>) {
    let target: IDropTarget = ShelfDropTarget {
        app: app.clone(),
        hwnd,
        label: label.to_string(),
        enter_valid: Cell::new(false),
        cursor_effect: Cell::new(DROPEFFECT_NONE),
    }
    .into();
    // SAFETY: STA COM is initialized by the caller and `hwnd` is a valid notch window or child handle.
    let _ = unsafe { RevokeDragDrop(hwnd) };
    // SAFETY: STA COM is initialized by the caller, `hwnd` is valid, and `&target` is a live COM `IDropTarget`.
    if unsafe { RegisterDragDrop(hwnd, &target) }.is_ok() {
        out.push(target);
    }
}
