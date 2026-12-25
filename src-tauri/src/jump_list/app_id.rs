//! The name of an app's jump list files: a CRC-64 of the identity Windows knows the app by, in hexadecimal without
//! leading zeros.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const POLY: u64 = 0x92C6_4265_D321_39A4;

fn table() -> &'static [u64; 256] {
    static TABLE: OnceLock<[u64; 256]> = OnceLock::new();
    TABLE.get_or_init(|| {
        std::array::from_fn(|i| {
            (0..8).fold(i as u64, |c, _| if c & 1 != 0 { (c >> 1) ^ POLY } else { c >> 1 })
        })
    })
}

/// Upper case the way Windows hashes it: a letter whose upper case isn't a single letter stays as it is.
fn upper(c: char) -> char {
    let mut up = c.to_uppercase();
    match (up.next(), up.next()) {
        (Some(u), None) => u,
        _ => c,
    }
}

pub(super) fn file_stem(identity: &str) -> String {
    let mut units = [0u16; 2];
    let mut crc = u64::MAX;
    for c in identity.chars() {
        for unit in upper(c).encode_utf16(&mut units) {
            for byte in unit.to_le_bytes() {
                crc = table()[((crc ^ byte as u64) & 0xFF) as usize] ^ (crc >> 8);
            }
        }
    }
    format!("{crc:x}")
}

fn known_folders() -> &'static [(String, PathBuf)] {
    use windows::Win32::UI::Shell::{
        FOLDERID_LocalAppData, FOLDERID_Profile, FOLDERID_ProgramData, FOLDERID_ProgramFilesCommonX64,
        FOLDERID_ProgramFilesCommonX86, FOLDERID_ProgramFilesX64, FOLDERID_ProgramFilesX86, FOLDERID_RoamingAppData,
        FOLDERID_System, FOLDERID_SystemX86, FOLDERID_Windows, SHGetKnownFolderPath, KF_FLAG_DEFAULT,
    };
    static FOLDERS: OnceLock<Vec<(String, PathBuf)>> = OnceLock::new();
    FOLDERS.get_or_init(|| {
        [
            FOLDERID_ProgramFilesX64,
            FOLDERID_ProgramFilesX86,
            FOLDERID_ProgramFilesCommonX64,
            FOLDERID_ProgramFilesCommonX86,
            FOLDERID_System,
            FOLDERID_SystemX86,
            FOLDERID_Windows,
            FOLDERID_LocalAppData,
            FOLDERID_RoamingAppData,
            FOLDERID_ProgramData,
            FOLDERID_Profile,
        ]
        .iter()
        .filter_map(|id| {
            // SAFETY: `id` is a valid known folder id; the returned COM string is read and freed once.
            let path = unsafe {
                crate::utils::pwstr_to_string_and_free(SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?)
            };
            Some((format!("{{{id:?}}}"), PathBuf::from(path)))
        })
        .collect()
    })
}

/// What follows `prefix` in `path`, ignoring case. Compared letter by letter, since a letter such as "İ" changes length
/// in lower case.
fn strip_prefix_ignore_case<'a>(path: &'a str, prefix: &str) -> Option<&'a str> {
    let mut rest = path.chars();
    for p in prefix.chars() {
        if !rest.next()?.to_lowercase().eq(p.to_lowercase()) {
            return None;
        }
    }
    Some(rest.as_str())
}

/// `C:\Program Files\X\x.exe` as `{6D809377-...}\X\x.exe`, by the longest known folder the path is in.
fn known_folder_form(path: &str, folders: &[(String, PathBuf)]) -> Option<String> {
    folders
        .iter()
        .filter_map(|(guid, dir)| {
            let rest = strip_prefix_ignore_case(path, dir.to_str()?.trim_end_matches('\\'))?;
            rest.starts_with('\\').then_some((rest, guid))
        })
        .min_by_key(|(rest, _)| rest.len())
        .map(|(rest, guid)| format!("{guid}{rest}"))
}

/// The identities Windows may know a program by when the app doesn't state one itself, the likelier first.
pub(super) fn for_program(exe: &Path) -> Vec<String> {
    let path = exe.to_string_lossy().into_owned();
    known_folder_form(&path, known_folders()).into_iter().chain([path]).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_files_as_windows_does() {
        assert_eq!(file_stem("Microsoft.Windows.Explorer"), "f01b4d95cf55d32a");
        assert_eq!(file_stem("microsoft.windows.explorer"), "f01b4d95cf55d32a");
        assert_eq!(file_stem(r"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\notepad.exe"), "9b9cdc69c1c24e2b");
    }

    #[test]
    fn a_program_in_a_known_folder_is_named_by_it_first() {
        let windir = std::env::var("SystemRoot").unwrap();
        let ids = for_program(Path::new(&format!(r"{windir}\System32\notepad.exe")));
        assert_eq!(ids[0].to_uppercase(), r"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\NOTEPAD.EXE");
        assert_eq!(ids.len(), 2);
        assert_eq!(for_program(Path::new(r"Q:\tools\a.exe")), vec![r"Q:\tools\a.exe".to_string()]);
    }

    #[test]
    fn takes_the_longest_folder_and_only_whole_folder_names() {
        let folders = vec![
            ("{A}".to_string(), PathBuf::from(r"C:\Program Files")),
            ("{B}".to_string(), PathBuf::from("C:\\Users\\\u{130}brahim")),
            ("{C}".to_string(), PathBuf::from("C:\\Users\\\u{130}brahim\\AppData\\Local")),
        ];
        let form = |p: &str| known_folder_form(p, &folders);
        assert_eq!(form(r"c:\program files\X\x.exe").as_deref(), Some(r"{A}\X\x.exe"));
        assert_eq!(form(r"C:\Program Files2\x.exe"), None);
        assert_eq!(form("C:\\Users\\\u{130}brahim\\AppData\\Local\\x.exe").as_deref(), Some(r"{C}\x.exe"));
    }
}
