use std::collections::HashMap;
use std::sync::Mutex;
use windows::core::{GUID, HSTRING};
use windows::Devices::Enumeration::DeviceInformationKind;
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_ContainerId;
use windows::Win32::Media::Audio::{
    eAll, IDeviceTopology, IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE,
    DEVICE_STATE_ACTIVE, DEVICE_STATE_UNPLUGGED,
};
use windows::Win32::Media::KernelStreaming::{
    IKsControl, KSPROPSETID_BtAudio, KSIDENTIFIER, KSIDENTIFIER_0, KSIDENTIFIER_0_0,
    KSPROPERTY_ONESHOT_DISCONNECT, KSPROPERTY_ONESHOT_RECONNECT, KSPROPERTY_TYPE_GET,
};
use windows::Win32::System::Com::StructuredStorage::PropVariantToGUID;
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL, STGM_READ};

use super::types::{
    battery_level, com_init, device_address_from_id, device_type, find_all, normalize_bt_address,
    prop, same_device, selectors, BtDevice, PROP_ADDRESS, PROP_CONNECTED, PROP_CONTAINER,
};

fn audio_filters() -> HashMap<GUID, Vec<String>> {
    let mut filters: HashMap<GUID, Vec<String>> = HashMap::new();
    // SAFETY: Called after `com_init()` on this thread; COM interfaces are reference-counted and `filter_id` is freed via `pwstr_to_string_and_free`.
    unsafe {
        let Ok(enumerator) =
            CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return filters;
        };
        let Ok(endpoints) = enumerator.EnumAudioEndpoints(
            eAll,
            DEVICE_STATE(DEVICE_STATE_ACTIVE.0 | DEVICE_STATE_UNPLUGGED.0),
        ) else {
            return filters;
        };
        for i in 0..endpoints.GetCount().unwrap_or(0) {
            let Ok(endpoint) = endpoints.Item(i) else {
                continue;
            };
            let container = endpoint
                .OpenPropertyStore(STGM_READ)
                .and_then(|store| store.GetValue(&PKEY_Device_ContainerId))
                .and_then(|value| PropVariantToGUID(&value));
            let Ok(container) = container else {
                continue;
            };
            // The endpoint's first connector leads to the driver filter that
            // owns the Bluetooth audio link.
            let filter_id = endpoint
                .Activate::<IDeviceTopology>(CLSCTX_ALL, None)
                .and_then(|topology| topology.GetConnector(0))
                .and_then(|connector| connector.GetDeviceIdConnectedTo());
            let Ok(filter_id) = filter_id else {
                continue;
            };
            // SAFETY: `GetDeviceIdConnectedTo` returns a COM-allocated NUL-terminated UTF-16 string.
            let id = crate::utils::pwstr_to_string_and_free(filter_id);
            let entry = filters.entry(container).or_default();
            if !id.is_empty() && !entry.contains(&id) {
                entry.push(id);
            }
        }
    }
    filters
}

/// Sends a one-shot reconnect or disconnect to a Bluetooth audio filter.
/// Fails for filters that aren't Bluetooth audio.
fn send_oneshot(filter_id: &str, connect: bool) -> windows::core::Result<()> {
    // SAFETY: Called after `com_init()`; `property` and `returned` are stack-owned with exact `size_of::<KSIDENTIFIER>()` and null/0 data buffer.
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let filter = enumerator.GetDevice(&HSTRING::from(filter_id))?;
        let control: IKsControl = filter.Activate(CLSCTX_ALL, None)?;
        let request = if connect {
            KSPROPERTY_ONESHOT_RECONNECT
        } else {
            KSPROPERTY_ONESHOT_DISCONNECT
        };
        let property = KSIDENTIFIER {
            Anonymous: KSIDENTIFIER_0 {
                Anonymous: KSIDENTIFIER_0_0 {
                    Set: KSPROPSETID_BtAudio,
                    Id: request.0 as u32,
                    Flags: KSPROPERTY_TYPE_GET,
                },
            },
        };
        let mut returned = 0u32;
        control.KsProperty(
            &property,
            std::mem::size_of::<KSIDENTIFIER>() as u32,
            std::ptr::null_mut(),
            0,
            &mut returned,
        )
    }
}

/// Paired devices' containers, from the last listing, for connect requests.
pub(super) static CONTAINERS: Mutex<Option<HashMap<String, GUID>>> = Mutex::new(None);

pub(super) fn list_sync() -> Vec<BtDevice> {
    com_init();
    let audio = audio_filters();
    let mut by_container: HashMap<GUID, BtDevice> = HashMap::new();
    let mut unknown_container = Vec::new();
    let mut containers = HashMap::new();

    for selector in selectors(true) {
        for info in find_all(
            &selector,
            &[PROP_CONNECTED, PROP_CONTAINER, PROP_ADDRESS],
            DeviceInformationKind::AssociationEndpoint,
        ) {
            let Ok(id) = info.Id() else { continue };
            let id_str = id.to_string();
            let name = info.Name().map(|n| n.to_string()).unwrap_or_default();
            let connected = prop::<bool>(&info, PROP_CONNECTED).unwrap_or(false);
            let container = prop::<GUID>(&info, PROP_CONTAINER);
            let address = prop::<HSTRING>(&info, PROP_ADDRESS)
                .and_then(|s| normalize_bt_address(&s.to_string()))
                .or_else(|| device_address_from_id(&id_str));
            let (kind, form) = device_type(&id);
            let device = BtDevice {
                id: id_str,
                name,
                address,
                kind,
                form,
                connected,
                battery: None,
                can_connect: container.is_some_and(|c| audio.contains_key(&c)),
            };
            match container {
                // A device paired over both classic and LE shows up twice;
                // keep one entry, connected if either link is.
                Some(container) => {
                    containers.insert(device.id.clone(), container);
                    by_container
                        .entry(container)
                        .and_modify(|existing| {
                            existing.connected |= device.connected;
                            existing.can_connect |= device.can_connect;
                            existing.address = existing.address.take().or(device.address.clone());
                            existing.form = existing.form.or(device.form);
                            if existing.kind == "other" {
                                existing.kind = device.kind;
                            }
                        })
                        .or_insert(device);
                }
                None => unknown_container.push(device),
            }
        }
    }

    let devices: Vec<BtDevice> = by_container
        .into_iter()
        .map(|(container, mut device)| {
            device.battery = if device.connected {
                battery_level(&container)
            } else {
                None
            };
            device
        })
        .chain(unknown_container)
        .filter(|d| !d.name.is_empty())
        .collect();
    let mut devices = merge_devices(devices);
    devices.sort_by(|a, b| {
        b.connected
            .cmp(&a.connected)
            .then(a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    if let Ok(mut cache) = CONTAINERS.lock() {
        *cache = Some(containers);
    }
    devices
}

/// Windows can file a device's classic and LE links under different containers
/// (phones do this). Merge only entries that share the same physical device identity
/// (MAC address when present), never distinct devices that happen to share a name.
pub(super) fn merge_devices(devices: Vec<BtDevice>) -> Vec<BtDevice> {
    let mut merged: Vec<BtDevice> = Vec::with_capacity(devices.len());
    for device in devices {
        match merged.iter_mut().find(|d| same_device(d, &device)) {
            Some(existing) => {
                existing.connected |= device.connected;
                existing.can_connect |= device.can_connect;
                existing.battery = existing.battery.or(device.battery);
                existing.form = existing.form.or(device.form);
                existing.address = existing.address.take().or(device.address);
                // Keep the entry whose type is known, as it's the one Windows
                // describes fully.
                if existing.kind == "other" && device.kind != "other" {
                    existing.id = device.id;
                    existing.kind = device.kind;
                }
            }
            None => merged.push(device),
        }
    }
    merged
}

#[tauri::command]
pub async fn bluetooth_list_devices() -> Result<Vec<BtDevice>, String> {
    tauri::async_runtime::spawn_blocking(list_sync)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn bluetooth_devices() -> Result<Vec<BtDevice>, String> {
    tauri::async_runtime::spawn_blocking(list_sync)
        .await
        .map_err(|e| e.to_string())
}

/// Connects or disconnects a paired audio device.
#[tauri::command]
pub async fn bluetooth_set_connected(id: String, connected: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        com_init();
        let container = CONTAINERS
            .lock()
            .ok()
            .and_then(|cache| cache.as_ref()?.get(&id).copied())
            .ok_or("not-found")?;
        let filters = audio_filters().remove(&container).ok_or("unsupported")?;
        // A headset has a filter per profile (stereo audio, hands-free); a
        // request on any of them moves the whole device.
        let mut last_error = None;
        let mut any_ok = false;
        for filter in &filters {
            match send_oneshot(filter, connected) {
                Ok(()) => {
                    any_ok = true;
                    if connected {
                        break;
                    }
                }
                Err(e) => last_error = Some(e),
            }
        }
        if any_ok {
            Ok(())
        } else {
            Err(last_error
                .map(|e| e.message())
                .unwrap_or_else(|| "unsupported".into()))
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
