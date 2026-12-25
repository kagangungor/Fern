
use std::os::windows::ffi::OsStrExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
use windows::Win32::System::Registry::{
    RegDeleteKeyValueW, RegDeleteTreeW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
};
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::{
    MessageBoxW, IDYES, MB_ICONINFORMATION, MB_ICONQUESTION, MB_OK, MB_TOPMOST, MB_YESNO, SW_SHOWNORMAL,
};
use windows::core::PCWSTR;

use crate::uninstall_registry::{
    desktop_dir, legacy_start_menu_dir, start_menu_programs_dir, wide, UNINSTALL_SUBKEY,
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const TITLE: &str = "Fern";

pub fn requested() -> bool {
    let by_arg = std::env::args().skip(1).any(|a| a == "--uninstall");
    let by_name = std::env::current_exe()
        .ok()
        .and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase()))
        .is_some_and(|n| n == "uninstall.exe");
    by_arg || by_name
}

fn message(text: &str, flags: windows::Win32::UI::WindowsAndMessaging::MESSAGEBOX_STYLE) -> windows::Win32::UI::WindowsAndMessaging::MESSAGEBOX_RESULT {
    let text_w = wide(text);
    let title_w = wide(TITLE);
    // SAFETY: `text_w` and `title_w` are NUL-terminated UTF-16 buffers that outlive the synchronous `MessageBoxW` call.
    unsafe { MessageBoxW(None, PCWSTR(text_w.as_ptr()), PCWSTR(title_w.as_ptr()), flags | MB_TOPMOST) }
}

pub fn is_elevated() -> bool {
    // SAFETY: `token`, `elevation`, and `size` are valid stack-owned out-params, and `token` is closed with `CloseHandle`.
    unsafe {
        let mut token = HANDLE::default();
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

fn relaunch_elevated(exe: &Path) -> bool {
    let exe_w: Vec<u16> = exe.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let verb_w = wide("runas");
    let args_w = wide("--uninstall");
    // SAFETY: `verb_w`, `exe_w`, and `args_w` are NUL-terminated UTF-16 buffers valid for the duration of `ShellExecuteW`.
    let result = unsafe {
        ShellExecuteW(None, PCWSTR(verb_w.as_ptr()), PCWSTR(exe_w.as_ptr()), PCWSTR(args_w.as_ptr()), None, SW_SHOWNORMAL)
    };
    (result.0 as isize) > 32
}

fn run_hidden(program: &str, args: &[&str]) -> Option<String> {
    std::process::Command::new(program)
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
}

fn remove_logon_task() {
    for task in ["Fern", "Nectar"] {
        let _ = run_hidden("schtasks", &["/delete", "/tn", task, "/f"]);
    }
}

fn stop_running_fern() {
    let not_self = format!("PID ne {}", std::process::id());
    let filters = ["/FI", "IMAGENAME eq fern.exe", "/FI", not_self.as_str()];

    let still_running = || {
        run_hidden("tasklist", &filters).is_some_and(|out| out.to_lowercase().contains("fern.exe"))
    };

    let _ = run_hidden("taskkill", &filters);
    for _ in 0..16 {
        if !still_running() { return; }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }

    let mut forced = vec!["/F"];
    forced.extend_from_slice(&filters);
    let _ = run_hidden("taskkill", &forced);
    for _ in 0..8 {
        if !still_running() { return; }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
}

fn restore_taskbar_if_left_hidden() {
    let Ok(appdata) = std::env::var("APPDATA") else { return };
    let flag: PathBuf = Path::new(&appdata).join("com.kagangungor.fern").join("taskbar_hidden.flag");
    if flag.exists() {
        crate::utils::set_taskbar_visibility(true, true);
        let _ = std::fs::remove_file(&flag);
    }
}

fn remove_shortcuts(all_users: bool) {
    let mut lnks = Vec::new();
    if let Some(d) = start_menu_programs_dir(all_users) { lnks.push(d.join("Fern.lnk")); }
    if let Some(d) = legacy_start_menu_dir(all_users) { lnks.push(d.join("Fern.lnk")); }
    if let Some(d) = desktop_dir(all_users) { lnks.push(d.join("Fern.lnk")); }
    for lnk in lnks {
        let _ = std::fs::remove_file(lnk);
    }
}

fn remove_registry(all_users: bool) {
    // SAFETY: All registry key/value arguments are NUL-terminated UTF-16 buffers paired with predefined root HKEYs.
    unsafe {
        let root = if all_users { HKEY_LOCAL_MACHINE } else { HKEY_CURRENT_USER };
        let subkey_w = wide(UNINSTALL_SUBKEY);
        let _ = RegDeleteTreeW(root, PCWSTR(subkey_w.as_ptr()));
        let install_key = wide(r"Software\kagangungor\fern");
        let _ = RegDeleteTreeW(root, PCWSTR(install_key.as_ptr()));

        let run_key = wide(r"Software\Microsoft\Windows\CurrentVersion\Run");
        let approved_key = wide(r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run");
        let value = wide("fern");
        let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, PCWSTR(run_key.as_ptr()), PCWSTR(value.as_ptr()));
        let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, PCWSTR(approved_key.as_ptr()), PCWSTR(value.as_ptr()));
    }
}

// Files Fern itself puts in the install folder (the payload is just fern.exe)
const APP_FILES: &[&str] = &["fern.exe", "uninstall.exe", ".install-scope"];

// A short name like "fern" also appears in other words, and a match means the whole folder gets deleted.
fn is_fern_folder_name(name: &str) -> bool {
    name == "fern" || ["fern-", "fern_", "fern "].iter().any(|prefix| name.starts_with(prefix))
}

// The uninstaller deletes a dedicated folder with everything in it. Someone may have installed into
// an existing folder that happens to be called "fern-projects", so anything that isn't ours rules it out.
fn holds_only_app_files(dir: &Path) -> bool {
    match std::fs::read_dir(dir) {
        Ok(entries) => entries.flatten().all(|entry| {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            entry.path().is_file() && APP_FILES.iter().any(|file| file.eq_ignore_ascii_case(&name))
        }),
        Err(error) => error.kind() == std::io::ErrorKind::NotFound,
    }
}

// True when the folder belongs to Fern alone and can be removed as a whole
fn is_dedicated_install_dir(dir: &Path) -> bool {
    let Some(name) = dir.file_name().map(|n| n.to_string_lossy().to_lowercase()) else {
        return false;
    };

    // Folder name must identify a Fern install
    if !is_fern_folder_name(&name) || !holds_only_app_files(dir) {
        return false;
    }

    // Never a drive root
    if dir.parent().is_none() {
        return false;
    }

    // Never the user profile, Desktop or Downloads
    if let Ok(userprofile) = std::env::var("USERPROFILE") {
        let user_path = Path::new(&userprofile);
        if dir == user_path || dir == user_path.join("Desktop") || dir == user_path.join("Downloads") {
            return false;
        }
    }

    true
}

const CLEANUP_SCRIPT: &str = "\
$targetPid = [int]$env:FERN_UNINSTALL_PID; \
$dir = $env:FERN_UNINSTALL_DIR; \
$mode = $env:FERN_UNINSTALL_MODE; \
$runOnceKey = $env:FERN_UNINSTALL_RUNONCE_KEY; \
$runOnceCmd = $env:FERN_UNINSTALL_RUNONCE_CMD; \
Wait-Process -Id $targetPid -ErrorAction SilentlyContinue; \
if ($dir -and $mode -eq 'dir') { \
  for ($i = 0; $i -lt 40 -and (Test-Path -LiteralPath $dir); $i++) { \
    Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue -ErrorVariable failed; \
    if (Test-Path -LiteralPath $dir) { Start-Sleep -Milliseconds 500 } \
  }; \
  if (Test-Path -LiteralPath $dir) { \
    Add-Content -LiteralPath (Join-Path $env:TEMP 'fern-uninstall.log') -Value ('Could not remove ' + $dir + ': ' + ($failed | Out-String)); \
    New-ItemProperty -Path $runOnceKey -Name 'FernCleanup' -Value $runOnceCmd -Force -ErrorAction SilentlyContinue | Out-Null \
  } \
} elseif ($dir -and $mode -eq 'files') { \
  $files = @('fern.exe', 'uninstall.exe', '.install-scope') | ForEach-Object { Join-Path $dir $_ }; \
  $left = { @($files | Where-Object { Test-Path -LiteralPath $_ }) }; \
  $failed = @(); \
  for ($i = 0; $i -lt 40 -and (& $left).Count; $i++) { \
    & $left | ForEach-Object { Remove-Item -LiteralPath $_ -Force -ErrorAction SilentlyContinue -ErrorVariable +failed }; \
    if ((& $left).Count) { Start-Sleep -Milliseconds 500 } \
  }; \
  if ((& $left).Count) { \
    Add-Content -LiteralPath (Join-Path $env:TEMP 'fern-uninstall.log') -Value ('Could not remove Fern files from ' + $dir + ': ' + ($failed | Out-String)); \
    New-ItemProperty -Path $runOnceKey -Name 'FernCleanup' -Value $runOnceCmd -Force -ErrorAction SilentlyContinue | Out-Null \
  } \
}";

fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3f) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn encode_utf16le_base64(script: &str) -> String {
    let bytes: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    base64_encode(&bytes)
}

fn build_run_once_command(install_dir: &Path, dedicated: bool) -> String {
    let inner = if dedicated {
        let encoded_dir = base64_encode(install_dir.to_string_lossy().as_bytes());
        format!(
            "$p = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{encoded_dir}')); \
             Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction SilentlyContinue"
        )
    } else {
        let encoded_files: Vec<String> = APP_FILES
            .iter()
            .map(|f| {
                let encoded = base64_encode(install_dir.join(f).to_string_lossy().as_bytes());
                format!(
                    "[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{encoded}'))"
                )
            })
            .collect();
        format!(
            "@({}) | ForEach-Object {{ Remove-Item -LiteralPath $_ -Force -ErrorAction SilentlyContinue }}",
            encoded_files.join(", ")
        )
    };
    format!(
        "powershell.exe -NoProfile -WindowStyle Hidden -EncodedCommand {}",
        encode_utf16le_base64(&inner)
    )
}

pub fn run() {
    let Ok(exe) = std::env::current_exe() else { return };
    let Some(install_dir) = exe.parent().map(Path::to_path_buf) else { return };

    let all_users = crate::uninstall_registry::install_scope(&install_dir).unwrap_or(false);

    if all_users && !is_elevated() {
        if !relaunch_elevated(&exe) {
            message("Fern was installed for all users, so uninstalling it needs administrator permission.", MB_OK | MB_ICONINFORMATION);
        }
        return;
    }

    if message(
        "Uninstall Fern?\n\nThis removes the app and its shortcuts. Your settings are kept in case you reinstall.",
        MB_YESNO | MB_ICONQUESTION,
    ) != IDYES
    {
        return;
    }

    stop_running_fern();
    restore_taskbar_if_left_hidden();
    remove_logon_task();
    remove_shortcuts(all_users);
    remove_registry(all_users);

    let dedicated = is_dedicated_install_dir(&install_dir);
    let run_once_key = if all_users {
        r"HKLM:\Software\Microsoft\Windows\CurrentVersion\RunOnce"
    } else {
        r"HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce"
    };
    let run_once_cmd = build_run_once_command(&install_dir, dedicated);
    let pid = std::process::id().to_string();
    let mode = if dedicated { "dir" } else { "files" };
    let spawn = |flags: u32| {
        std::process::Command::new("powershell")
            .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", CLEANUP_SCRIPT])
            .env("FERN_UNINSTALL_PID", &pid)
            .env("FERN_UNINSTALL_DIR", install_dir.as_os_str())
            .env("FERN_UNINSTALL_MODE", mode)
            .env("FERN_UNINSTALL_RUNONCE_KEY", run_once_key)
            .env("FERN_UNINSTALL_RUNONCE_CMD", &run_once_cmd)
            .current_dir(std::env::temp_dir())
            .creation_flags(flags)
            .spawn()
    };
    let spawned = spawn(CREATE_NO_WINDOW | 0x0100_0000).or_else(|_| spawn(CREATE_NO_WINDOW));

    if spawned.is_err() {
        let text = if dedicated {
            format!("Fern was unregistered, but its folder couldn't be removed automatically. You can delete it yourself:\n\n{}", install_dir.display())
        } else {
            format!("Fern was unregistered, but its files couldn't be removed automatically. You can delete {} yourself from:\n\n{}", APP_FILES.join(", "), install_dir.display())
        };
        message(&text, MB_OK | MB_ICONINFORMATION);
        return;
    }
    message("Fern has been uninstalled.", MB_OK | MB_ICONINFORMATION);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base64_decode(input: &str) -> Vec<u8> {
        let val = |b: u8| -> u8 {
            match b {
                b'A'..=b'Z' => b - b'A',
                b'a'..=b'z' => b - b'a' + 26,
                b'0'..=b'9' => b - b'0' + 52,
                b'+' => 62,
                b'/' => 63,
                other => panic!("unexpected base64 byte: {other}"),
            }
        };
        let bytes = input.as_bytes();
        assert_eq!(bytes.len() % 4, 0, "base64 length must be a multiple of 4");
        let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
        for chunk in bytes.chunks_exact(4) {
            let v0 = val(chunk[0]) as u32;
            let v1 = val(chunk[1]) as u32;
            let pad2 = chunk[2] == b'=';
            let pad3 = chunk[3] == b'=';
            let v2 = if pad2 { 0 } else { val(chunk[2]) as u32 };
            let v3 = if pad3 { 0 } else { val(chunk[3]) as u32 };
            let triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
            out.push(((triple >> 16) & 0xff) as u8);
            if !pad2 {
                out.push(((triple >> 8) & 0xff) as u8);
            }
            if !pad3 {
                out.push((triple & 0xff) as u8);
            }
        }
        out
    }

    fn decode_run_once_inner(cmd: &str) -> String {
        let prefix = "powershell.exe -NoProfile -WindowStyle Hidden -EncodedCommand ";
        let encoded = cmd
            .strip_prefix(prefix)
            .expect("run_once command must start with EncodedCommand prefix");
        let utf16_bytes = base64_decode(encoded);
        assert_eq!(utf16_bytes.len() % 2, 0);
        let units: Vec<u16> = utf16_bytes
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16(&units).expect("valid UTF-16LE payload")
    }

    fn extract_inner_paths(inner: &str) -> Vec<String> {
        let marker = "FromBase64String('";
        let mut rest = inner;
        let mut paths = Vec::new();
        while let Some(idx) = rest.find(marker) {
            let after = &rest[idx + marker.len()..];
            let end = after.find('\'').expect("closing quote for base64 literal");
            let decoded = String::from_utf8(base64_decode(&after[..end])).expect("valid UTF-8 path");
            paths.push(decoded);
            rest = &after[end + 1..];
        }
        paths
    }

    #[test]
    fn dedicated_dir_rejects_a_folder_holding_other_files() {
        let dir = std::env::temp_dir().join(format!("fern-dedicated-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("FERN.EXE"), "x").unwrap();
        std::fs::write(dir.join("uninstall.exe"), "x").unwrap();
        assert!(is_dedicated_install_dir(&dir), "only the app's own files");

        std::fs::write(dir.join("notes.txt"), "x").unwrap();
        assert!(!is_dedicated_install_dir(&dir), "a file that isn't ours");
        std::fs::remove_file(dir.join("notes.txt")).unwrap();

        std::fs::create_dir(dir.join("projects")).unwrap();
        assert!(!is_dedicated_install_dir(&dir), "a folder that isn't ours");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn dedicated_dir_rejects_lookalikes() {
        assert!(is_dedicated_install_dir(Path::new(r"C:\Users\u\AppData\Local\Programs\Fern")));
        assert!(is_dedicated_install_dir(Path::new(r"D:\Apps\fern-beta")));
        assert!(is_dedicated_install_dir(Path::new(r"D:\Apps\Fern 2")));
        assert!(!is_dedicated_install_dir(Path::new(r"D:\Apps\Fernando")));
        assert!(!is_dedicated_install_dir(Path::new(r"D:\Apps\Ferndale")));
        assert!(!is_dedicated_install_dir(Path::new(r"D:\Apps\my-fern")));
    }

    #[test]
    fn dedicated_dir_needs_fern_in_its_name() {
        assert!(is_dedicated_install_dir(Path::new(r"C:\Users\u\AppData\Local\Programs\Fern")));
        assert!(is_dedicated_install_dir(Path::new(r"D:\Apps\fern-beta")));
        assert!(!is_dedicated_install_dir(Path::new(r"D:\Apps")));
    }

    #[test]
    fn drive_root_is_never_dedicated() {
        assert!(!is_dedicated_install_dir(Path::new(r"D:\")));
    }

    #[test]
    fn run_once_command_never_uses_cmd() {
        for dedicated in [true, false] {
            let cmd = build_run_once_command(Path::new(r"D:\Apps\Fern"), dedicated);
            assert!(cmd.starts_with("powershell.exe -NoProfile -WindowStyle Hidden -EncodedCommand "));
            assert!(!cmd.to_lowercase().contains("cmd /c"));
            let inner = decode_run_once_inner(&cmd);
            assert!(!inner.to_lowercase().contains("cmd /c"));
        }
    }

    #[test]
    fn run_once_command_preserves_tricky_paths_verbatim() {
        let tricky_paths = [
            r"D:\Apps\O'Connor & $(calc)\Fern",
            r#"C:\Temp\a"b%PATH%\fern-beta"#,
            r"C:\Users\Çağrı\İş `id`;|&\Fern",
        ];

        for raw in tricky_paths {
            let dir = Path::new(raw);

            let dedicated_cmd = build_run_once_command(dir, true);
            let dedicated_inner = decode_run_once_inner(&dedicated_cmd);
            assert!(dedicated_inner.contains("-Recurse"));
            assert_eq!(extract_inner_paths(&dedicated_inner), vec![raw.to_string()]);

            let shared_cmd = build_run_once_command(dir, false);
            let shared_inner = decode_run_once_inner(&shared_cmd);
            assert!(!shared_inner.contains("-Recurse"));
            let expected: Vec<String> = APP_FILES
                .iter()
                .map(|f| dir.join(f).to_string_lossy().into_owned())
                .collect();
            assert_eq!(extract_inner_paths(&shared_inner), expected);
        }
    }

    #[test]
    fn shared_folder_run_once_only_targets_app_files() {
        let dir = Path::new(r"D:\Apps");
        let cmd = build_run_once_command(dir, false);
        let inner = decode_run_once_inner(&cmd);
        assert!(!inner.contains("-Recurse"));
        assert!(!inner.contains("rd /s"));
        assert_eq!(
            extract_inner_paths(&inner),
            vec![
                r"D:\Apps\fern.exe".to_string(),
                r"D:\Apps\uninstall.exe".to_string(),
                r"D:\Apps\.install-scope".to_string(),
            ]
        );
    }

    #[test]
    fn dedicated_folder_run_once_uses_recurse() {
        let dir = Path::new(r"D:\Apps\Fern");
        let cmd = build_run_once_command(dir, true);
        let inner = decode_run_once_inner(&cmd);
        assert!(inner.contains("-Recurse"));
        assert_eq!(extract_inner_paths(&inner), vec![r"D:\Apps\Fern".to_string()]);
    }

    #[test]
    fn static_cleanup_script_never_uses_cmd_or_double_quoted_dir() {
        assert!(!CLEANUP_SCRIPT.to_lowercase().contains("cmd /c"));
        assert!(!CLEANUP_SCRIPT.contains("rd /s"));
        assert!(!CLEANUP_SCRIPT.contains('"'));
        assert!(CLEANUP_SCRIPT.contains("$env:FERN_UNINSTALL_PID"));
        assert!(CLEANUP_SCRIPT.contains("$env:FERN_UNINSTALL_DIR"));
        assert!(CLEANUP_SCRIPT.contains("$env:FERN_UNINSTALL_MODE"));
        assert!(CLEANUP_SCRIPT.contains("$env:FERN_UNINSTALL_RUNONCE_KEY"));
        assert!(CLEANUP_SCRIPT.contains("$env:FERN_UNINSTALL_RUNONCE_CMD"));
        let files_branch = CLEANUP_SCRIPT
            .split("elseif ($dir -and $mode -eq 'files')")
            .nth(1)
            .expect("files branch must exist");
        assert!(!files_branch.contains("-Recurse"));
        assert!(files_branch.contains("'fern.exe', 'uninstall.exe', '.install-scope'"));
    }
}
