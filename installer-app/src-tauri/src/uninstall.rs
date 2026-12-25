use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;

fn fern_running() -> bool {
    std::process::Command::new("tasklist")
        .args(["/FI", "IMAGENAME eq fern.exe"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .is_ok_and(|o| String::from_utf8_lossy(&o.stdout).contains("fern.exe"))
}

pub(crate) fn stop_running_fern() {
    let _ = std::process::Command::new("taskkill")
        .args(["/IM", "fern.exe"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    for _ in 0..12 {
        if !fern_running() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }

    let _ = std::process::Command::new("taskkill")
        .args(["/F", "/T", "/IM", "fern.exe"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    for _ in 0..12 {
        if !fern_running() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
}

fn run_once_key(all_users: bool) -> &'static str {
    if all_users {
        r"HKLM:\Software\Microsoft\Windows\CurrentVersion\RunOnce"
    } else {
        r"HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce"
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

// True when the folder belongs to Fern alone and can be removed as a whole.
// The installer extracts straight into the picked folder, so it may be shared (e.g. D:\Apps).
fn is_dedicated_install_dir(dir: &Path) -> bool {
    let Some(name) = dir.file_name().map(|n| n.to_string_lossy().to_lowercase()) else {
        return false;
    };

    if !is_fern_folder_name(&name) || !holds_only_app_files(dir) {
        return false;
    }

    if dir.parent().is_none() {
        return false;
    }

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

fn run_agent_hooks(exe: &Path, command: &str) {
    let _ = std::process::Command::new(exe)
        .args(["agent", command])
        .creation_flags(CREATE_NO_WINDOW)
        .status();
}

fn remove_logon_task() {
    for task in ["Fern", "Nectar"] {
        let _ = std::process::Command::new("schtasks")
            .args(["/delete", "/tn", task, "/f"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
}

pub fn uninstall(install_dir: &Path, all_users: bool, shortcuts: &[PathBuf]) -> Result<(), String> {
    let exe = install_dir.join("fern.exe");
    if exe.exists() {
        run_agent_hooks(&exe, "remove-hooks");
    }

    stop_running_fern();
    remove_logon_task();

    for s in shortcuts {
        let _ = std::fs::remove_file(s);
    }

    let _ = crate::registry::remove_uninstall_entry(all_users);

    let dedicated = is_dedicated_install_dir(install_dir);
    let run_once_cmd = build_run_once_command(install_dir, dedicated);
    let pid = std::process::id().to_string();
    let mode = if dedicated { "dir" } else { "files" };

    let spawn = |flags: u32| {
        std::process::Command::new("powershell")
            .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", CLEANUP_SCRIPT])
            .env("FERN_UNINSTALL_PID", &pid)
            .env("FERN_UNINSTALL_DIR", install_dir.as_os_str())
            .env("FERN_UNINSTALL_MODE", mode)
            .env("FERN_UNINSTALL_RUNONCE_KEY", run_once_key(all_users))
            .env("FERN_UNINSTALL_RUNONCE_CMD", &run_once_cmd)
            .current_dir(std::env::temp_dir())
            .creation_flags(flags)
            .spawn()
    };
    spawn(CREATE_NO_WINDOW | CREATE_BREAKAWAY_FROM_JOB)
        .or_else(|_| spawn(CREATE_NO_WINDOW))
        .map_err(|e| e.to_string())?;

    Ok(())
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
