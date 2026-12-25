use std::os::windows::ffi::OsStrExt;
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows::core::PCWSTR;

pub fn is_elevated() -> bool {
    unsafe {
        let mut token = windows::Win32::Foundation::HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
            return false;
        }
        let mut elevation = TOKEN_ELEVATION::default();
        let mut size = 0u32;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            Some(&mut elevation as *mut _ as *mut _),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut size,
        )
        .is_ok();
        let _ = CloseHandle(token);
        ok && elevation.TokenIsElevated != 0
    }
}

fn wide(s: &std::ffi::OsStr) -> Vec<u16> {
    s.encode_wide().chain(std::iter::once(0)).collect()
}

/// Quotes a single argument following Windows `CommandLineToArgvW` rules so spaces,
/// quotes, and trailing backslashes (e.g. `C:\Program Files\Fern\`) survive elevation.
fn quote_windows_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.chars().any(|c| matches!(c, ' ' | '\t' | '\n' | '\r' | '"')) {
        return arg.to_string();
    }
    let mut out = String::with_capacity(arg.len() + 2);
    out.push('"');
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        if ch == '\\' {
            backslashes += 1;
        } else if ch == '"' {
            for _ in 0..(backslashes * 2 + 1) {
                out.push('\\');
            }
            out.push('"');
            backslashes = 0;
        } else {
            for _ in 0..backslashes {
                out.push('\\');
            }
            backslashes = 0;
            out.push(ch);
        }
    }
    for _ in 0..(backslashes * 2) {
        out.push('\\');
    }
    out.push('"');
    out
}

fn join_windows_args(args: &[String]) -> String {
    args.iter()
        .map(|arg| quote_windows_arg(arg))
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn relaunch_elevated(args: &[String]) -> windows::core::Result<()> {
    unsafe {
        let exe = std::env::current_exe().map_err(|_| windows::core::Error::from_thread())?;
        let exe_w = wide(exe.as_os_str());
        let args_joined = join_windows_args(args);
        let args_w = wide(std::ffi::OsStr::new(&args_joined));
        let verb_w = wide(std::ffi::OsStr::new("runas"));

        let result = ShellExecuteW(
            None,
            PCWSTR(verb_w.as_ptr()),
            PCWSTR(exe_w.as_ptr()),
            PCWSTR(args_w.as_ptr()),
            None,
            SW_SHOWNORMAL,
        );

        if (result.0 as isize) <= 32 {
            return Err(windows::core::Error::from_thread());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::{join_windows_args, quote_windows_arg};

    #[test]
    fn quotes_spaces_and_trailing_backslashes() {
        assert_eq!(quote_windows_arg("--auto-install"), "--auto-install");
        assert_eq!(
            quote_windows_arg(r"--install-dir=C:\Program Files\Fern\"),
            r#""--install-dir=C:\Program Files\Fern\\""#
        );
        assert_eq!(
            join_windows_args(&[
                r"--install-dir=C:\Program Files\Fern\".to_string(),
                "--auto-install".to_string(),
                "--all-users".to_string(),
            ]),
            r#""--install-dir=C:\Program Files\Fern\\" --auto-install --all-users"#
        );
    }

    #[test]
    fn escapes_embedded_quotes_and_empty_args() {
        assert_eq!(quote_windows_arg(""), r#""""#);
        assert_eq!(quote_windows_arg(r#"a\"b"#), r#""a\\\"b""#);
    }
}
