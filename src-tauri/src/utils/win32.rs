use windows::core::PWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, RECT};
use windows::Win32::Graphics::Dwm::{
    DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
};
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;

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
    }

    #[test]
    fn pwstr_to_string_and_free_handles_null_pointer() {
        let s = unsafe { pwstr_to_string_and_free(PWSTR::null()) };
        assert!(s.is_empty());
    }
}
