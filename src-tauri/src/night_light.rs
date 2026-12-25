//! Windows 10/11 Night Light (Blue Light Reduction) state reader and toggle.
//!
//! Windows exposes no public Win32/WinRT API for Night Light. Settings stores
//! the state as a Bond Compact Binary v1 (`CB\x01\x00`) record in the
//! CloudStore registry key, with both an outer Unix timestamp (varint) and an
//! inner manual-state payload containing the active flag (`0x10 0x00`), the
//! manual-toggle marker (`0xD0 0x0A 0x02`), and a Windows FILETIME timestamp.

use std::time::{SystemTime, UNIX_EPOCH};
use windows::Win32::System::Registry::{
    RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_BINARY, RRF_RT_REG_BINARY,
};
use windows::core::{w, PCWSTR};

const STATE_KEY_WIN11: PCWSTR = w!(
    "Software\\Microsoft\\Windows\\CurrentVersion\\CloudStore\\Store\\DefaultAccount\\Current\\default$windows.data.bluelightreduction.bluelightreductionstate\\windows.data.bluelightreduction.bluelightreductionstate"
);
const STATE_KEY_WIN10: PCWSTR = w!(
    "Software\\Microsoft\\Windows\\CurrentVersion\\CloudStore\\Store\\Cache\\DefaultAccount\\$$windows.data.bluelightreduction.bluelightreductionstate\\Current"
);
const VALUE_NAME: PCWSTR = w!("Data");

const BOND_HEADER: [u8; 4] = [0x43, 0x42, 0x01, 0x00];
const ENABLED_TAG: [u8; 2] = [0x10, 0x00];
const MANUAL_TIME_PREFIX: [u8; 5] = [0xD0, 0x0A, 0x02, 0xC6, 0x14];
const UNIX_TO_FILETIME_SECS: u64 = 11_644_473_600;

fn encode_varint(mut value: u64, out: &mut Vec<u8>) {
    while value >= 0x80 {
        out.push((value as u8) | 0x80);
        value >>= 7;
    }
    out.push(value as u8);
}

/// Builds a complete CloudStore Night Light state record for the given state and Unix timestamp.
pub fn build_state_record(enabled: bool, unix_secs: u64) -> Vec<u8> {
    let mut inner = BOND_HEADER.to_vec();
    if enabled {
        inner.extend_from_slice(&ENABLED_TAG);
    }
    inner.extend_from_slice(&MANUAL_TIME_PREFIX);
    let filetime_ticks = unix_secs
        .saturating_add(UNIX_TO_FILETIME_SECS)
        .saturating_mul(10_000_000);
    encode_varint(filetime_ticks, &mut inner);
    inner.push(0x00);

    let mut data = BOND_HEADER.to_vec();
    data.extend_from_slice(&[0x0A, 0x02, 0x01, 0x00, 0x2A, 0x06]);
    encode_varint(unix_secs, &mut data);
    data.extend_from_slice(&[0x2A, 0x2B, 0x0E, inner.len() as u8]);
    data.extend_from_slice(&inner);
    data.extend_from_slice(&[0x00, 0x00, 0x00]);
    data
}

/// Checks whether a CloudStore Night Light blob represents the enabled state.
///
/// The inner Bond struct starts at the second `CB\x01\x00` header; when Night
/// Light is active, it begins with the `[0x10, 0x00]` flag immediately after
/// that header (followed by either the manual marker or schedule payload).
pub fn parse_enabled(data: &[u8]) -> bool {
    data.windows(BOND_HEADER.len())
        .enumerate()
        .filter(|(_, window)| *window == BOND_HEADER)
        .nth(1)
        .map(|(offset, _)| data[offset + BOND_HEADER.len()..].starts_with(&ENABLED_TAG))
        .unwrap_or(false)
}

fn read_key(key: PCWSTR) -> Option<Vec<u8>> {
    let mut buf = vec![0u8; 256];
    let mut size = buf.len() as u32;
    // SAFETY: `key` and `VALUE_NAME` are static NUL-terminated UTF-16 strings; `buf` is writable for `size` bytes.
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key,
            VALUE_NAME,
            RRF_RT_REG_BINARY,
            None,
            Some(buf.as_mut_ptr().cast()),
            Some(&mut size),
        )
    };
    status.is_ok().then(|| {
        buf.truncate(size as usize);
        buf
    })
}

fn active_key() -> PCWSTR {
    if read_key(STATE_KEY_WIN11).is_some() {
        STATE_KEY_WIN11
    } else if read_key(STATE_KEY_WIN10).is_some() {
        STATE_KEY_WIN10
    } else {
        STATE_KEY_WIN11
    }
}

pub fn get_state() -> bool {
    read_key(STATE_KEY_WIN11)
        .or_else(|| read_key(STATE_KEY_WIN10))
        .map(|data| parse_enabled(&data))
        .unwrap_or(false)
}

pub fn set_state(enabled: bool) -> Result<bool, String> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_secs();
    let data = build_state_record(enabled, now);
    let key = active_key();
    // SAFETY: `key` and `VALUE_NAME` are static UTF-16 strings; `data` lives for the full duration of the call.
    let status = unsafe {
        RegSetKeyValueW(
            HKEY_CURRENT_USER,
            key,
            VALUE_NAME,
            REG_BINARY.0,
            Some(data.as_ptr().cast()),
            data.len() as u32,
        )
    };
    if let Err(err) = status.ok() {
        open_settings();
        return Err(format!("Could not write Night Light state: {err}"));
    }
    Ok(enabled)
}

pub fn open_settings() {
    // SAFETY: `ShellExecuteA` receives static NUL-terminated ASCII C strings.
    unsafe {
        use windows::Win32::UI::Shell::ShellExecuteA;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let _ = ShellExecuteA(
            None,
            windows::core::PCSTR(c"open".as_ptr() as *const u8),
            windows::core::PCSTR(c"ms-settings:nightlight".as_ptr() as *const u8),
            windows::core::PCSTR::null(),
            windows::core::PCSTR::null(),
            SW_SHOWNORMAL,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::{build_state_record, parse_enabled};

    #[test]
    fn builds_expected_windows_record_lengths_and_parses_state() {
        let on = build_state_record(true, 1_797_000_000);
        let off = build_state_record(false, 1_797_000_000);

        assert_eq!(on.len(), 43);
        assert_eq!(off.len(), 41);
        assert!(parse_enabled(&on));
        assert!(!parse_enabled(&off));
    }

    #[test]
    fn handles_empty_and_truncated_blobs_safely() {
        assert!(!parse_enabled(&[]));
        assert!(!parse_enabled(&[0x43, 0x42, 0x01, 0x00, 0x0A, 0x02, 0x01, 0x00]));
    }
}
