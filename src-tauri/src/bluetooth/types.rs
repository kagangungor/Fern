use serde::Serialize;
use std::collections::HashMap;
use std::time::Duration;
use windows::core::{Interface, GUID, HSTRING};
use windows::Devices::Bluetooth::{BluetoothDevice, BluetoothLEDevice};
use windows::Devices::Enumeration::{DeviceInformation, DeviceInformationKind};
use windows::Foundation::IReference;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows_collections::IIterable;

pub(super) const PROP_CONNECTED: &str = "System.Devices.Aep.IsConnected";
pub(super) const PROP_CONTAINER: &str = "System.Devices.Aep.ContainerId";
pub(super) const PROP_ADDRESS: &str = "System.Devices.Aep.DeviceAddress";
/// The battery level Windows shows in Settings, on the device's PnP nodes.
pub(super) const PROP_BATTERY: &str = "{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2";
/// How long Windows waits for the user to answer a pairing prompt.
pub(super) const PAIRING_ANSWER_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Clone, Serialize)]
pub struct BtDevice {
    pub id: String,
    pub name: String,
    #[serde(skip)]
    pub(super) address: Option<String>,
    /// "audio", "phone", "computer", "keyboard", "mouse", "gamepad",
    /// "wearable" or "other".
    pub kind: &'static str,
    /// For audio devices, the form their class or appearance reports:
    /// "earbuds", "headphones", "headset", "neckband" or "speaker".
    pub form: Option<&'static str>,
    pub connected: bool,
    /// Percent, when the device reports it.
    pub battery: Option<u8>,
    /// Bloom can connect and disconnect it (headphones and speakers).
    pub can_connect: bool,
}

/// Normalizes a Bluetooth MAC address (e.g. `aa:bb:cc:dd:ee:ff` or `AA-BB-CC-DD-EE-FF`)
/// to 12 lowercase hex digits.
pub(super) fn normalize_bt_address(raw: &str) -> Option<String> {
    let hex: String = raw
        .chars()
        .filter(|c| *c != ':' && *c != '-' && !c.is_whitespace())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    (hex.len() == 12 && hex.chars().all(|c| c.is_ascii_hexdigit())).then_some(hex)
}

/// Extracts the remote Bluetooth MAC address from a Windows AEP ID like
/// `Bluetooth#Bluetooth<local>-<remote>` or `BluetoothLE#BluetoothLE<local>-<remote>`.
pub(super) fn device_address_from_id(id: &str) -> Option<String> {
    let (_, remote) = id.rsplit_once('-')?;
    normalize_bt_address(remote)
}

/// Two endpoints refer to the same physical device when their IDs match, or when both carry a
/// Bluetooth address and those addresses match. Name fallback is only used when an endpoint lacks
/// an address so two distinct devices sharing a name are never merged or mixed up.
pub(super) fn same_device(a: &BtDevice, b: &BtDevice) -> bool {
    if a.id == b.id {
        return true;
    }
    match (&a.address, &b.address) {
        (Some(addr_a), Some(addr_b)) => addr_a == addr_b,
        _ => a.name == b.name,
    }
}

#[derive(Clone, Serialize)]
pub struct BtConnectionEvent {
    pub id: String,
    pub name: String,
    pub kind: &'static str,
    pub form: Option<&'static str>,
    pub connected: bool,
    pub battery: Option<u8>,
}

pub(super) fn connection_changes(before: &[BtDevice], after: &[BtDevice]) -> Vec<BtConnectionEvent> {
    let previous: HashMap<&str, &BtDevice> = before.iter().map(|d| (d.id.as_str(), d)).collect();
    after
        .iter()
        .filter_map(|device| {
            // The representative ID can switch between a device's classic
            // and LE endpoints as Windows updates their metadata.
            let old = previous
                .get(device.id.as_str())
                .copied()
                .or_else(|| before.iter().find(|old| same_device(old, device)))?;
            let was_connected = old.connected;
            (was_connected != device.connected).then(|| BtConnectionEvent {
                id: device.id.clone(),
                name: device.name.clone(),
                kind: device.kind,
                form: device.form,
                connected: device.connected,
                battery: device.battery,
            })
        })
        .collect()
}

#[derive(Clone, Serialize)]
pub struct BtNearbyDevice {
    pub id: String,
    pub name: String,
    pub kind: &'static str,
}

#[derive(Clone, Serialize)]
pub struct BtPairingRequest {
    pub id: String,
    /// "confirm" (does this PIN match the device?), "display" (type this PIN
    /// on the device) or "provide" (enter the PIN shown by the device).
    pub kind: &'static str,
    pub pin: Option<String>,
}

pub(super) fn com_init() {
    // SAFETY: Initializes COM MTA on the calling worker thread; `RPC_E_CHANGED_MODE` or `S_FALSE` is safely ignored.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

pub(super) fn props(keys: &[&str]) -> IIterable<HSTRING> {
    keys.iter()
        .map(|k| HSTRING::from(*k))
        .collect::<Vec<_>>()
        .into()
}

pub(super) fn prop<T: windows::core::RuntimeType + 'static>(info: &DeviceInformation, key: &str) -> Option<T> {
    info.Properties()
        .ok()?
        .Lookup(&HSTRING::from(key))
        .ok()?
        .cast::<IReference<T>>()
        .ok()?
        .Value()
        .ok()
}

pub(super) fn find_all(aqs: &HSTRING, keys: &[&str], kind: DeviceInformationKind) -> Vec<DeviceInformation> {
    let Ok(found) = DeviceInformation::FindAllAsyncWithKindAqsFilterAndAdditionalProperties(
        aqs,
        &props(keys),
        kind,
    )
    .and_then(|op| op.join()) else {
        return Vec::new();
    };
    (0..found.Size().unwrap_or(0))
        .filter_map(|i| found.GetAt(i).ok())
        .collect()
}

/// Device type from a classic device's class of device: the major class, and
/// for peripherals the keyboard/pointer bits and joystick/gamepad minor class.
pub(super) fn classic_kind(raw: u32) -> &'static str {
    let major = (raw >> 8) & 0x1F;
    let minor = (raw >> 2) & 0x3F;
    match major {
        1 => "computer",
        2 => "phone",
        4 => "audio",
        5 if minor & 0x10 != 0 => "keyboard",
        5 if minor & 0x20 != 0 => "mouse",
        5 if matches!(minor & 0x0F, 1 | 2) => "gamepad",
        7 => "wearable",
        _ => "other",
    }
}

/// Device type from a Bluetooth LE appearance category (and HID subcategory).
pub(super) fn le_kind(category: u16, subcategory: u16) -> &'static str {
    match category {
        0x01 => "phone",
        0x02 => "computer",
        0x03 | 0x31 => "wearable",
        0x0F => match subcategory {
            0x01 => "keyboard",
            0x02 => "mouse",
            0x03 | 0x04 => "gamepad",
            _ => "other",
        },
        0x21 | 0x22 | 0x25 | 0x29 => "audio",
        _ => "other",
    }
}

/// The form of a classic audio device from its minor class: headsets and
/// hands-free kits, headphones, or speakers (loudspeaker, portable, hi-fi).
pub(super) fn classic_form(raw: u32) -> Option<&'static str> {
    let major = (raw >> 8) & 0x1F;
    let minor = (raw >> 2) & 0x3F;
    match (major, minor) {
        (4, 1 | 2) => Some("headset"),
        (4, 6) => Some("headphones"),
        (4, 5 | 7 | 10) => Some("speaker"),
        _ => None,
    }
}

/// The form of an LE audio device from its appearance: a speaker, a
/// wearable audio device's subcategory, or a hearing aid (worn like earbuds).
pub(super) fn le_form(category: u16, subcategory: u16) -> Option<&'static str> {
    match (category, subcategory) {
        (0x21, _) => Some("speaker"),
        (0x25, 0x01) => Some("earbuds"),
        (0x25, 0x02) => Some("headset"),
        (0x25, 0x03) => Some("headphones"),
        (0x25, 0x04) => Some("neckband"),
        (0x29, _) => Some("earbuds"),
        _ => None,
    }
}

/// A device's kind and, for audio devices, its form.
pub(super) fn device_type(id: &HSTRING) -> (&'static str, Option<&'static str>) {
    if let Ok(device) = BluetoothDevice::FromIdAsync(id).and_then(|op| op.join()) {
        if let Ok(raw) = device.ClassOfDevice().and_then(|c| c.RawValue()) {
            return (classic_kind(raw), classic_form(raw));
        }
    }
    if let Ok(device) = BluetoothLEDevice::FromIdAsync(id).and_then(|op| op.join()) {
        if let Ok(appearance) = device.Appearance() {
            let category = appearance.Category().unwrap_or(0);
            let subcategory = appearance.SubCategory().unwrap_or(0);
            return (
                le_kind(category, subcategory),
                le_form(category, subcategory),
            );
        }
    }
    ("other", None)
}

pub(super) fn device_kind(id: &HSTRING) -> &'static str {
    device_type(id).0
}

pub(super) fn battery_level(container: &GUID) -> Option<u8> {
    let aqs = HSTRING::from(format!("System.Devices.ContainerId:=\"{{{container:?}}}\""));
    find_all(&aqs, &[PROP_BATTERY], DeviceInformationKind::Device)
        .iter()
        .find_map(|info| prop::<u8>(info, PROP_BATTERY))
        .filter(|level| *level <= 100)
}

pub(super) fn selectors(paired: bool) -> Vec<HSTRING> {
    [
        BluetoothDevice::GetDeviceSelectorFromPairingState(paired),
        BluetoothLEDevice::GetDeviceSelectorFromPairingState(paired),
    ]
    .into_iter()
    .filter_map(Result::ok)
    .collect()
}

/// Bluetooth audio driver filters for each device container, so audio devices

#[derive(Clone, Serialize)]
pub struct BtBatteryEvent {
    pub id: String,
    pub battery: u8,
}

#[derive(Clone, Serialize)]
pub struct BtBudsEvent {
    pub id: String,
    #[serde(flatten)]
    pub battery: crate::buds::BudsBattery,
}
