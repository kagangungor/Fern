use windows::core::PWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, RECT};
use windows::Win32::Graphics::Dwm::{
    DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromRect, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    MONITOR_DEFAULTTONULL,
};
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetWindowLongW, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId,
    IsIconic, IsWindow, IsWindowVisible, IsZoomed, GWL_EXSTYLE, GWL_STYLE,
};

/// A number under `HKEY_CURRENT_USER`, `None` when it isn't set.
pub fn hkcu_dword(key: windows::core::PCWSTR, name: windows::core::PCWSTR) -> Option<u32> {
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
    let mut value = 0u32;
    let mut size = std::mem::size_of::<u32>() as u32;
    // SAFETY: Callers pass `w!` literals and `&mut value` matches `size` (`size_of::<u32>()`).
    let read = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key,
            name,
            RRF_RT_REG_DWORD,
            None,
            Some(&mut value as *mut u32 as *mut core::ffi::c_void),
            Some(&mut size),
        )
    };
    read.is_ok().then_some(value)
}

/// RAII wrapper around a Win32 `HANDLE` that always closes it on drop.
pub struct OwnedHandle(HANDLE);

impl OwnedHandle {
    /// Opens a process handle with `PROCESS_QUERY_LIMITED_INFORMATION` access.
    pub fn open_process_limited(pid: u32) -> Option<Self> {
        if pid == 0 {
            return None;
        }
        // SAFETY: `OpenProcess` with `PROCESS_QUERY_LIMITED_INFORMATION` is a read-only
        // query handle; any returned `Ok(handle)` is owned by `OwnedHandle` and closed in `Drop`.
        unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }
            .ok()
            .map(Self)
    }

    pub fn raw(&self) -> HANDLE {
        self.0
    }

    /// Queries the full Win32 executable path using this already-open process handle.
    pub fn query_image_path(&self) -> Option<String> {
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        // SAFETY: `self.0` is a valid process handle, `buf` is writable for `len` UTF-16 code units,
        // and on success `len` holds the number of written code units (excluding NUL).
        let ok = unsafe {
            QueryFullProcessImageNameW(
                self.0,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut len,
            )
            .is_ok()
        };
        if ok && len > 0 {
            Some(String::from_utf16_lossy(&buf[..len as usize]))
        } else {
            None
        }
    }
}

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_invalid() && !self.0.0.is_null() {
            // SAFETY: `self.0` is a valid owned handle returned by a Win32 API and is closed once here.
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

/// Queries the full Win32 executable path of process `pid`, automatically closing the handle.
pub fn query_process_image_path(pid: u32) -> Option<String> {
    OwnedHandle::open_process_limited(pid)?.query_image_path()
}

/// Converts a COM-allocated `PWSTR` to a `String` and frees it with `CoTaskMemFree`.
///
/// # Safety
/// `pwstr` must either be null or point to a valid NUL-terminated UTF-16 buffer allocated
/// by the COM task allocator (`CoTaskMemAlloc`).
// SAFETY: Caller guarantees `pwstr` is null or a valid COM-allocated NUL-terminated UTF-16 buffer freed once here.
pub unsafe fn pwstr_to_string_and_free(pwstr: PWSTR) -> String {
    if pwstr.0.is_null() {
        return String::new();
    }
    // SAFETY: Caller guarantees `pwstr` is a valid NUL-terminated COM-allocated UTF-16 string.
    let text = String::from_utf16_lossy(unsafe { pwstr.as_wide() });
    // SAFETY: Caller guarantees `pwstr` was allocated with `CoTaskMemAlloc`; freed exactly once.
    unsafe {
        CoTaskMemFree(Some(pwstr.0 as *const _));
    }
    text
}

/// Returns `true` when DWM reports `hwnd` as cloaked (e.g. UWP suspended or on another virtual desktop).
pub fn is_window_cloaked(hwnd: HWND) -> bool {
    if hwnd.0.is_null() {
        return false;
    }
    let mut cloaked = 0u32;
    // SAFETY: `&mut cloaked` is a valid, properly aligned `u32` buffer matching `size_of::<u32>()`.
    unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut _,
            std::mem::size_of::<u32>() as u32,
        )
        .is_ok()
            && cloaked != 0
    }
}

/// Returns the DWM extended frame bounds of `hwnd` (excluding invisible drop-shadow borders).
pub fn window_extended_frame_bounds(hwnd: HWND) -> Option<RECT> {
    if hwnd.0.is_null() {
        return None;
    }
    let mut rect = RECT::default();
    // SAFETY: `&mut rect` is a valid, properly aligned `RECT` buffer matching `size_of::<RECT>()`.
    let ok = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut rect as *mut RECT as *mut _,
            std::mem::size_of::<RECT>() as u32,
        )
        .is_ok()
    };
    ok.then_some(rect)
}

/// Returns the Win32 `GetWindowRect` bounds of `hwnd`.
pub fn window_rect(hwnd: HWND) -> Option<RECT> {
    if hwnd.0.is_null() {
        return None;
    }
    let mut rect = RECT::default();
    // SAFETY: `&mut rect` is a valid writable `RECT` out-parameter.
    unsafe { GetWindowRect(hwnd, &mut rect) }.ok().map(|()| rect)
}

/// Returns DWM extended frame bounds if available, falling back to `GetWindowRect`.
pub fn window_rect_or_frame(hwnd: HWND) -> Option<RECT> {
    window_extended_frame_bounds(hwnd).or_else(|| window_rect(hwnd))
}

/// Returns the Win32 class name of `hwnd`, or an empty string if invalid/unavailable.
pub fn window_class_name(hwnd: HWND) -> String {
    if hwnd.0.is_null() {
        return String::new();
    }
    let mut buf = [0u16; 256];
    // SAFETY: `buf` is a valid writable UTF-16 buffer; `GetClassNameW` returns at most `buf.len()`.
    let len = unsafe { GetClassNameW(hwnd, &mut buf) }.max(0) as usize;
    String::from_utf16_lossy(&buf[..len.min(buf.len())])
}

/// Returns the Win32 window title of `hwnd`, or an empty string if invalid/unavailable.
pub fn window_title(hwnd: HWND) -> String {
    if hwnd.0.is_null() {
        return String::new();
    }
    let mut buf = [0u16; 512];
    // SAFETY: `buf` is a valid writable UTF-16 buffer; `GetWindowTextW` returns at most `buf.len()`.
    let len = unsafe { GetWindowTextW(hwnd, &mut buf) }.max(0) as usize;
    String::from_utf16_lossy(&buf[..len.min(buf.len())])
}

/// Returns the owning process ID of `hwnd`, or `0` if invalid/unavailable.
pub fn window_pid(hwnd: HWND) -> u32 {
    if hwnd.0.is_null() {
        return 0;
    }
    let mut pid = 0u32;
    // SAFETY: `&mut pid` is a valid writable out-parameter.
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
    }
    pid
}

/// Returns `true` if `hwnd` refers to an existing Win32 window (`IsWindow`).
pub fn is_valid_window(hwnd: HWND) -> bool {
    if hwnd.0.is_null() {
        return false;
    }
    // SAFETY: `IsWindow` safely validates any non-null `HWND`.
    unsafe { IsWindow(Some(hwnd)).as_bool() }
}

/// Returns `true` if `hwnd` has the `WS_VISIBLE` flag set.
pub fn is_window_visible(hwnd: HWND) -> bool {
    if hwnd.0.is_null() {
        return false;
    }
    // SAFETY: `IsWindowVisible` accepts any non-null `HWND` and returns `FALSE` for stale handles.
    unsafe { IsWindowVisible(hwnd).as_bool() }
}

/// Returns `true` if `hwnd` is currently minimized (`IsIconic`).
pub fn is_window_iconic(hwnd: HWND) -> bool {
    if hwnd.0.is_null() {
        return false;
    }
    // SAFETY: `IsIconic` accepts any non-null `HWND` and returns `FALSE` for stale handles.
    unsafe { IsIconic(hwnd).as_bool() }
}

/// Returns `true` if `hwnd` is currently maximized (`IsZoomed`).
pub fn is_window_zoomed(hwnd: HWND) -> bool {
    if hwnd.0.is_null() {
        return false;
    }
    // SAFETY: `IsZoomed` accepts any non-null `HWND` and returns `FALSE` for stale handles.
    unsafe { IsZoomed(hwnd).as_bool() }
}

/// Returns `GWL_STYLE` bits of `hwnd` (or `0` for null/invalid handles).
pub fn window_style(hwnd: HWND) -> u32 {
    if hwnd.0.is_null() {
        return 0;
    }
    // SAFETY: `GetWindowLongW(hwnd, GWL_STYLE)` is a read-only window property query.
    unsafe { GetWindowLongW(hwnd, GWL_STYLE) as u32 }
}

/// Returns `GWL_EXSTYLE` bits of `hwnd` (or `0` for null/invalid handles).
pub fn window_ex_style(hwnd: HWND) -> u32 {
    if hwnd.0.is_null() {
        return 0;
    }
    // SAFETY: `GetWindowLongW(hwnd, GWL_EXSTYLE)` is a read-only window property query.
    unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 }
}

/// Returns `MONITORINFO` for the monitor nearest to `hwnd`.
pub fn monitor_info_from_window(hwnd: HWND) -> Option<MONITORINFO> {
    if hwnd.0.is_null() {
        return None;
    }
    // SAFETY: `MonitorFromWindow` accepts any `HWND`; `mi.cbSize` is initialized before `GetMonitorInfoW`.
    unsafe {
        let h_monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        if h_monitor.is_invalid() {
            return None;
        }
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        GetMonitorInfoW(h_monitor, &mut mi).as_bool().then_some(mi)
    }
}

/// Returns `MONITORINFO` for the monitor intersecting `rect`, or `None` if `rect` is off-screen.
pub fn monitor_info_from_rect(rect: &RECT) -> Option<MONITORINFO> {
    // SAFETY: `rect` is a valid shared reference; `mi.cbSize` is initialized before `GetMonitorInfoW`.
    unsafe {
        let h_monitor = MonitorFromRect(rect, MONITOR_DEFAULTTONULL);
        if h_monitor.is_invalid() {
            return None;
        }
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        GetMonitorInfoW(h_monitor, &mut mi).as_bool().then_some(mi)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_process_image_path_resolves_current_process_and_rejects_pid_zero() {
        assert_eq!(query_process_image_path(0), None);
        let path = query_process_image_path(std::process::id())
            .expect("current test process image path should resolve");
        assert!(
            path.to_ascii_lowercase().ends_with(".exe"),
            "expected .exe path, got: {path}"
        );
    }

    #[test]
    fn dwm_and_rect_wrappers_handle_null_hwnd_safely() {
        let null = HWND(std::ptr::null_mut());
        assert!(!is_window_cloaked(null));
        assert_eq!(window_extended_frame_bounds(null), None);
        assert_eq!(window_rect(null), None);
        assert_eq!(window_rect_or_frame(null), None);
        assert!(window_class_name(null).is_empty());
        assert!(window_title(null).is_empty());
        assert_eq!(window_pid(null), 0);
        assert!(!is_valid_window(null));
        assert!(!is_window_visible(null));
        assert!(!is_window_iconic(null));
        assert!(!is_window_zoomed(null));
        assert_eq!(window_style(null), 0);
        assert_eq!(window_ex_style(null), 0);
        assert!(monitor_info_from_window(null).is_none());
    }

    #[test]
    fn pwstr_to_string_and_free_handles_null_pointer() {
        // SAFETY: Passing `PWSTR::null()` satisfies `pwstr_to_string_and_free`'s null-pointer precondition.
        let s = unsafe { pwstr_to_string_and_free(PWSTR::null()) };
        assert!(s.is_empty());
    }

    #[test]
    fn monitor_info_from_rect_rejects_offscreen_minimized_park_coords() {
        let parked = RECT {
            left: -32_000,
            top: -32_000,
            right: -31_800,
            bottom: -31_900,
        };
        assert!(monitor_info_from_rect(&parked).is_none());
    }

    #[test]
    fn owned_handle_rejects_pid_zero_and_resolves_current_process() {
        assert!(OwnedHandle::open_process_limited(0).is_none());
        let handle = OwnedHandle::open_process_limited(std::process::id())
            .expect("current process handle should open");
        assert!(!handle.raw().is_invalid());
        assert!(handle
            .query_image_path()
            .is_some_and(|p| p.to_ascii_lowercase().ends_with(".exe")));
    }
}
