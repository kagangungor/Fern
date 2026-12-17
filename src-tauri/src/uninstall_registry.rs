use windows::Win32::System::Registry::{
    RegCreateKeyExW, RegSetValueExW, RegCloseKey, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
    KEY_WRITE, REG_DWORD, REG_OPTION_NON_VOLATILE, REG_SZ,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    IPersistFile,
};
use windows::Win32::UI::Shell::{
    IShellLinkW, SHGetKnownFolderPath, ShellLink, FOLDERID_CommonPrograms, FOLDERID_CommonStartMenu,
    FOLDERID_Desktop, FOLDERID_Programs, FOLDERID_PublicDesktop, FOLDERID_StartMenu, KF_FLAG_CREATE,
};
use windows::core::{Interface, GUID, PCWSTR};
use std::path::{Path, PathBuf};

pub const UNINSTALL_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Fern";

pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

// SAFETY: `hkey` must be a valid writable registry key handle; `name_w` and `value_w` are NUL-terminated UTF-16 buffers with exact byte length.
unsafe fn set_string(hkey: HKEY, name: &str, value: &str) -> windows::core::Result<()> {
    let name_w = wide(name);
    let value_w = wide(value);
    let bytes = std::slice::from_raw_parts(value_w.as_ptr() as *const u8, value_w.len() * 2);
    RegSetValueExW(hkey, PCWSTR(name_w.as_ptr()), Some(0), REG_SZ, Some(bytes)).ok()
}

// SAFETY: `hkey` must be a valid writable registry key handle; `name_w` is NUL-terminated UTF-16 and `bytes` is a 4-byte `REG_DWORD`.
unsafe fn set_dword(hkey: HKEY, name: &str, value: u32) -> windows::core::Result<()> {
    let name_w = wide(name);
    let bytes = value.to_le_bytes();
    RegSetValueExW(hkey, PCWSTR(name_w.as_ptr()), Some(0), REG_DWORD, Some(&bytes)).ok()
}

fn dir_size_kb(path: &std::path::Path) -> u32 {
    fn walk(dir: &std::path::Path, total: &mut u64) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(&path, total);
            } else if let Ok(meta) = entry.metadata() {
                *total += meta.len();
            }
        }
    }
    let mut total = 0u64;
    walk(path, &mut total);
    (total / 1024) as u32
}

fn known_folder(rfid: *const GUID) -> Option<PathBuf> {
    // SAFETY: `rfid` points to a static `FOLDERID_*` GUID and the returned `PWSTR` is freed via `pwstr_to_string_and_free`.
    unsafe {
        let pwstr = SHGetKnownFolderPath(rfid, KF_FLAG_CREATE, None).ok()?;
        // SAFETY: `SHGetKnownFolderPath` returns a COM-allocated NUL-terminated UTF-16 string.
        Some(PathBuf::from(crate::utils::pwstr_to_string_and_free(pwstr)))
    }
}

pub fn start_menu_programs_dir(all_users: bool) -> Option<PathBuf> {
    known_folder(if all_users { &FOLDERID_CommonPrograms } else { &FOLDERID_Programs })
}

pub fn legacy_start_menu_dir(all_users: bool) -> Option<PathBuf> {
    known_folder(if all_users { &FOLDERID_CommonStartMenu } else { &FOLDERID_StartMenu })
}

pub fn desktop_dir(all_users: bool) -> Option<PathBuf> {
    known_folder(if all_users { &FOLDERID_PublicDesktop } else { &FOLDERID_Desktop })
}

fn create_shortcut(lnk_path: &Path, target: &Path) -> windows::core::Result<()> {
    // SAFETY: Caller initializes COM on this thread before calling; all path/description buffers are NUL-terminated UTF-16.
    unsafe {
        let shell_link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_ALL)?;

        let target_w = wide(&target.to_string_lossy());
        shell_link.SetPath(PCWSTR(target_w.as_ptr()))?;

        if let Some(dir) = target.parent() {
            let dir_w = wide(&dir.to_string_lossy());
            shell_link.SetWorkingDirectory(PCWSTR(dir_w.as_ptr()))?;
        }

        shell_link.SetIconLocation(PCWSTR(target_w.as_ptr()), 0)?;

        let desc_w = wide("Fern");
        shell_link.SetDescription(PCWSTR(desc_w.as_ptr()))?;

        let persist_file: IPersistFile = shell_link.cast()?;
        let lnk_w = wide(&lnk_path.to_string_lossy());
        persist_file.Save(PCWSTR(lnk_w.as_ptr()), true)?;
    }
    Ok(())
}

fn migrate_start_menu_shortcut(exe: &Path, all_users: bool) {
    let (Some(legacy_dir), Some(programs_dir)) =
        (legacy_start_menu_dir(all_users), start_menu_programs_dir(all_users))
    else {
        return;
    };
    let legacy = legacy_dir.join("Fern.lnk");
    if !legacy.exists() {
        return;
    }

    let fixed = programs_dir.join("Fern.lnk");
    if !fixed.exists() {
        // SAFETY: `CoInitializeEx` is paired with `CoUninitialize` whenever initialization succeeded (`S_OK`/`S_FALSE`), after COM objects drop.
        let created = unsafe {
            let com = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let res = create_shortcut(&fixed, exe);
            if com { CoUninitialize(); }
            res.is_ok()
        };
        if !created {
            return;
        }
    }
    let _ = std::fs::remove_file(&legacy);
}

fn installer_marker() -> Vec<u8> {
    let reversed: &[u8] = std::hint::black_box(b"ssergorp-llatsninu");
    reversed.iter().rev().copied().collect()
}

fn is_installer_binary(path: &Path) -> bool {
    let marker = installer_marker();
    let Ok(bytes) = std::fs::read(path) else { return false };
    bytes.windows(marker.len()).any(|w| w == marker.as_slice())
}

fn repair_uninstaller(exe: &Path, uninstall_exe: &Path) {
    let Ok(exe_meta) = std::fs::metadata(exe) else { return };
    if let Ok(meta) = std::fs::metadata(uninstall_exe) {
        if meta.len() == exe_meta.len() && meta.modified().ok() == exe_meta.modified().ok() {
            return;
        }
        if is_installer_binary(uninstall_exe) {
            return;
        }
    }
    let _ = std::fs::copy(exe, uninstall_exe);
}

pub fn install_scope(install_dir: &Path) -> Option<bool> {
    if let Ok(scope) = std::fs::read_to_string(install_dir.join(".install-scope")) {
        return Some(scope.trim() == "all-users");
    }
    let dir = format!("{}\\", install_dir.to_string_lossy().to_lowercase());
    let under = |var: &str, sub: &str| {
        std::env::var(var).is_ok_and(|base| dir.starts_with(&format!("{}\\{}", base.to_lowercase(), sub)))
    };
    if under("ProgramFiles", "") || under("ProgramW6432", "") || under("ProgramFiles(x86)", "") {
        Some(true)
    } else if under("LOCALAPPDATA", "programs\\") {
        Some(false)
    } else {
        None
    }
}

pub fn heal_uninstall_registration() {
    let Ok(current_exe) = std::env::current_exe() else { return };
    let Some(install_dir) = current_exe.parent() else { return };

    let Some(all_users) = install_scope(install_dir) else { return };
    let scope_file = install_dir.join(".install-scope");
    if !scope_file.exists() {
        let _ = std::fs::write(&scope_file, if all_users { "all-users" } else { "user" });
    }

    let uninstall_exe = install_dir.join("uninstall.exe");
    repair_uninstaller(&current_exe, &uninstall_exe);
    migrate_start_menu_shortcut(&current_exe, all_users);

    let uninstall_string = format!("\"{}\" --uninstall", uninstall_exe.to_string_lossy());
    let install_location = install_dir.to_string_lossy().to_string();
    let icon_str = format!("{},0", current_exe.to_string_lossy());
    let size_kb = dir_size_kb(install_dir);

    // SAFETY: `subkey_w` is NUL-terminated UTF-16, `hkey` is a valid writable handle on success, and `RegCloseKey` closes it before returning.
    unsafe {
        let root = if all_users { HKEY_LOCAL_MACHINE } else { HKEY_CURRENT_USER };
        let subkey_w = wide(UNINSTALL_SUBKEY);
        let mut hkey = HKEY::default();

        let created = RegCreateKeyExW(
            root,
            PCWSTR(subkey_w.as_ptr()),
            Some(0),
            PCWSTR::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut hkey,
            None,
        );
        if created.is_err() {
            return;
        }

        let _ = set_string(hkey, "DisplayName", "Fern");
        let _ = set_string(hkey, "DisplayIcon", &icon_str);
        let _ = set_string(hkey, "DisplayVersion", env!("CARGO_PKG_VERSION"));
        let _ = set_string(hkey, "Publisher", "Kağan Güngör");
        let _ = set_string(hkey, "InstallLocation", &install_location);
        let _ = set_string(hkey, "UninstallString", &uninstall_string);
        let _ = set_dword(hkey, "NoModify", 1);
        let _ = set_dword(hkey, "NoRepair", 1);
        let _ = set_dword(hkey, "EstimatedSize", size_kb);

        let _ = RegCloseKey(hkey);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installer_marker_spells_the_event_name() {
        assert_eq!(String::from_utf8(installer_marker()).unwrap(), "uninstall-progress");
    }
}
