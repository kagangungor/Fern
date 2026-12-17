use windows::Win32::Foundation::{HWND, LPARAM};

use super::focus::force_set_foreground;

fn terminate_process(pid: u32) -> Result<(), bool> {
    use windows::Win32::Foundation::{CloseHandle, ERROR_ACCESS_DENIED};
    use windows::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
    // SAFETY: `OpenProcess(PROCESS_TERMINATE)` returns an owned handle that is terminated and closed below.
    match unsafe { OpenProcess(PROCESS_TERMINATE, false, pid) } {
        Ok(handle) => {
            let terminated = unsafe { TerminateProcess(handle, 1).is_ok() };
            unsafe { let _ = CloseHandle(handle); }
            if terminated { Ok(()) } else { Err(false) }
        }
        Err(e) => Err(e.code() == windows::core::HRESULT::from_win32(ERROR_ACCESS_DENIED.0)),
    }
}

fn kill_elevated(pid: u32) -> bool {
    use windows::core::PCWSTR;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;
    let verb = crate::uninstall_registry::wide("runas");
    let file = crate::uninstall_registry::wide("taskkill");
    let args = crate::uninstall_registry::wide(&format!("/F /T /PID {pid}"));
    // SAFETY: `verb`, `file`, and `args` are NUL-terminated UTF-16 buffers that stay alive across `ShellExecuteW`.
    let result = unsafe {
        ShellExecuteW(None, PCWSTR(verb.as_ptr()), PCWSTR(file.as_ptr()), PCWSTR(args.as_ptr()), None, SW_HIDE)
    };
    (result.0 as isize) > 32
}

#[tauri::command]
pub async fn end_task(hwnd: isize, all_hwnds: Option<Vec<isize>>) {
    use std::os::windows::process::CommandExt;
    use windows::Win32::UI::WindowsAndMessaging::{EnumChildWindows, PostMessageW, WM_CLOSE};

    struct HostScan { host_pid: u32, found: u32 }
    // SAFETY: `EnumChildWindows` callback; `lparam` points to the stack `HostScan` in `app_pid`.
    unsafe extern "system" fn child_proc(child: HWND, lparam: LPARAM) -> windows::core::BOOL {
        let scan = &mut *(lparam.0 as *mut HostScan);
        let pid = crate::utils::window_pid(child);
        if pid != 0 && pid != scan.host_pid {
            scan.found = pid;
            return windows::core::BOOL(0);
        }
        windows::core::BOOL(1)
    }

    fn app_pid(hwnd: HWND) -> Option<u32> {
        let pid = crate::utils::window_pid(hwnd);
        if pid == 0 { return None; }
        let name = crate::utils::query_process_image_path(pid)?.to_lowercase();
        if name.ends_with("\\explorer.exe") { return None; }
        if name.ends_with("\\applicationframehost.exe") {
            let mut scan = HostScan { host_pid: pid, found: 0 };
            // SAFETY: `scan` lives on the stack for the synchronous duration of `EnumChildWindows`.
            unsafe {
                let _ = EnumChildWindows(Some(hwnd), Some(child_proc), LPARAM(&mut scan as *mut HostScan as isize));
            }
            return if scan.found != 0 { Some(scan.found) } else { None };
        }
        Some(pid)
    }

    tauri::async_runtime::spawn_blocking(move || {
        let mut handles = vec![hwnd];
        handles.extend(all_hwnds.unwrap_or_default());

        let own_pid = std::process::id();
        let mut by_pid: std::collections::BTreeMap<u32, Vec<isize>> = std::collections::BTreeMap::new();
        let mut politely = Vec::new();
        for h in handles {
            match app_pid(HWND(h as *mut _)) {
                Some(pid) if pid != own_pid => by_pid.entry(pid).or_default().push(h),
                Some(_) => {}
                None => politely.push(h),
            }
        }

        for (pid, hwnds) in by_pid {
            let killed = std::process::Command::new("taskkill")
                .args(["/F", "/T", "/PID", &pid.to_string()])
                .creation_flags(0x0800_0000)
                .output()
                .is_ok_and(|o| o.status.success());
            if killed {
                crate::diagnostics::log(&format!("end task: taskkill ended pid {pid}"));
                continue;
            }
            match terminate_process(pid) {
                Ok(()) => {
                    crate::diagnostics::log(&format!("end task: terminated pid {pid} directly"));
                    continue;
                }
                Err(denied) => {
                    crate::diagnostics::log(&format!("end task: could not terminate pid {pid}, access denied: {denied}"));
                    if denied {
                        let asked = kill_elevated(pid);
                        crate::diagnostics::log(&format!("end task: elevation prompt for pid {pid} started: {asked}"));
                    }
                }
            }
            politely.extend(hwnds);
        }
        for h in politely {
            // SAFETY: `PostMessageW` safely rejects invalid/stale window handles.
            unsafe {
                let _ = PostMessageW(Some(HWND(h as *mut _)), WM_CLOSE, windows::Win32::Foundation::WPARAM(0), windows::Win32::Foundation::LPARAM(0));
            }
        }
    }).await.unwrap_or_default();
}

/// Whether a process runs with more rights than ours. Windows lets anyone open an elevated process
/// for basic queries but refuses to show its token, so that refusal is the answer.
pub(super) fn process_outranks_us(pid: u32) -> bool {
    use windows::Win32::Foundation::{CloseHandle, ERROR_ACCESS_DENIED, HANDLE};
    use windows::Win32::Security::TOKEN_QUERY;
    use windows::Win32::System::Threading::OpenProcessToken;
    let Some(process) = crate::utils::OwnedHandle::open_process_limited(pid) else {
        return false;
    };
    let mut token = HANDLE::default();
    // SAFETY: `process.raw()` is a valid owned process handle; if `OpenProcessToken` succeeds, `token` is closed immediately.
    unsafe {
        match OpenProcessToken(process.raw(), TOKEN_QUERY, &mut token) {
            Ok(()) => {
                let _ = CloseHandle(token);
                false
            }
            Err(e) => e.code() == windows::core::HRESULT::from_win32(ERROR_ACCESS_DENIED.0),
        }
    }
}

/// Asks the window to close. Returns false if it is still open because Windows wouldn't let us ask:
/// an elevated window (Task Manager) doesn't take WM_CLOSE from us. It's then brought to the front so
/// the user can close it, rather than killing it and losing whatever it holds.
#[tauri::command]
pub async fn close_window(hwnd: isize) -> bool {
    // SAFETY: Sends `WM_CLOSE` / polite `EndTask` to a user-selected `HWND` on the blocking pool.
    tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::Win32::Foundation::{LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{IsWindow, PostMessageW, WM_CLOSE};
        #[link(name = "user32")]
        extern "system" {
            fn EndTask(hwnd: HWND, shutdown: windows::core::BOOL, force: windows::core::BOOL) -> windows::core::BOOL;
        }

        let hwnd = HWND(hwnd as *mut _);
        let pid = crate::utils::window_pid(hwnd);
        let posted = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0)).is_ok();
        if posted && !process_outranks_us(pid) {
            return true;
        }

        // Without force this only tries the same polite close, but through the system.
        let _ = EndTask(hwnd, false.into(), false.into());
        std::thread::sleep(std::time::Duration::from_millis(400));
        if !IsWindow(Some(hwnd)).as_bool() {
            crate::diagnostics::log(&format!("close window: pid {pid} closed through EndTask"));
            return true;
        }
        crate::diagnostics::log(&format!("close window: pid {pid} refused, bringing it to the front"));
        force_set_foreground(hwnd);
        false
    }).await.unwrap_or(true)
}

#[tauri::command]
pub async fn close_app(hwnd: isize, all_hwnds: Option<Vec<isize>>) {
    use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_CLOSE};
    // SAFETY: Checks `IsWindow` before posting `WM_CLOSE` to each user-selected `HWND`.
    tauri::async_runtime::spawn_blocking(move || unsafe {
        let mut handles = vec![hwnd];
        handles.extend(all_hwnds.unwrap_or_default());
        for h in handles {
            let win = HWND(h as *mut _);
            if windows::Win32::UI::WindowsAndMessaging::IsWindow(Some(win)).as_bool() {
                let _ = PostMessageW(Some(win), WM_CLOSE, windows::Win32::Foundation::WPARAM(0), windows::Win32::Foundation::LPARAM(0));
            }
        }
    }).await.unwrap_or(());
}
