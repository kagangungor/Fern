use serde::Serialize;
use std::collections::HashMap;
use std::sync::mpsc::{channel, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use windows::core::HSTRING;
use windows::Devices::Enumeration::{
    DeviceInformation, DeviceInformationKind, DeviceInformationUpdate, DeviceWatcher,
};
use windows::Foundation::TypedEventHandler;

use super::devices::{list_sync, CONTAINERS};
use super::types::{
    com_init, connection_changes, device_address_from_id, find_all, props, selectors,
    BtBatteryEvent, BtBudsEvent, BtDevice, PROP_CONNECTED, PROP_CONTAINER,
};

// ── Watching ─────────────────────────────────────────────────────────────────

static APP: OnceLock<AppHandle> = OnceLock::new();
/// Keeps the paired-device watchers alive for the app's lifetime.
static PAIRED_WATCHERS: Mutex<Vec<DeviceWatcher>> = Mutex::new(Vec::new());

pub(super) fn emit<S: Serialize + Clone>(event: &str, payload: S) {
    if let Some(app) = APP.get() {
        let _ = app.emit(event, payload);
    }
}

/// The battery level of a connected device, found by id, by Bluetooth address when
/// the id switched between classic and LE endpoints, or by name only when no address is known.
pub(super) fn connected_battery(devices: &[BtDevice], id: &str, name: &str) -> Option<u8> {
    let target_addr = device_address_from_id(id);
    devices
        .iter()
        .find(|d| d.id == id)
        .or_else(|| {
            if let Some(addr) = target_addr.as_deref() {
                devices.iter().find(|d| d.address.as_deref() == Some(addr))
            } else {
                devices.iter().find(|d| d.name == name)
            }
        })
        .filter(|d| d.connected)
        .and_then(|d| d.battery)
}

/// Windows often reports a device's battery a moment after it connects, so
/// a connection reported without one is checked again shortly after, and
/// the level sent as `bluetooth-battery` once it's known.
fn follow_up_battery(id: String, name: String) {
    std::thread::spawn(move || {
        com_init();
        for wait in [1500, 2000] {
            std::thread::sleep(Duration::from_millis(wait));
            if let Some(battery) = connected_battery(&list_sync(), &id, &name) {
                emit("bluetooth-battery", BtBatteryEvent { id, battery });
                return;
            }
        }
    });
}

/// When each device's buds were last read, keyed by address (or id if unavailable).
static BUDS_READ: Mutex<Option<HashMap<String, Instant>>> = Mutex::new(None);
/// How soon a device's buds can be read again for Battery hub.
const BUDS_REFRESH: Duration = Duration::from_secs(90);

fn buds_cache_key(id: &str) -> String {
    device_address_from_id(id).unwrap_or_else(|| id.to_string())
}

/// Whether a device's buds were read too recently to read again.
fn buds_read_recently(id: &str) -> bool {
    let key = buds_cache_key(id);
    BUDS_READ
        .lock()
        .ok()
        .and_then(|read| read.as_ref()?.get(&key).copied())
        .is_some_and(|at| at.elapsed() < BUDS_REFRESH)
}

/// Reads each bud's and the case's battery again for the connected audio
/// devices, for Battery hub; results arrive as `bluetooth-buds`. A device
/// read in the last 90 seconds is skipped.
#[tauri::command]
pub async fn bluetooth_refresh_buds() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        com_init();
        for device in list_sync() {
            if device.connected && device.kind == "audio" && !buds_read_recently(&device.id) {
                follow_up_buds(device.id, device.name);
            }
        }
    })
    .await
    .map_err(|e| e.to_string())
}

/// Reads each bud's and the case's battery for an audio device that just
/// connected, if it's earbuds that report them, and sends it as
/// `bluetooth-buds`.
fn follow_up_buds(id: String, name: String) {
    let key = buds_cache_key(&id);
    if let Ok(mut read) = BUDS_READ.lock() {
        read.get_or_insert_with(HashMap::new)
            .insert(key, Instant::now());
    }
    std::thread::spawn(move || {
        com_init();
        let Some(container) = CONTAINERS
            .lock()
            .ok()
            .and_then(|cache| cache.as_ref()?.get(&id).copied())
        else {
            return;
        };
        let aqs = HSTRING::from(format!("System.Devices.ContainerId:=\"{{{container:?}}}\""));
        let apple_model = find_all(&aqs, &[], DeviceInformationKind::Device)
            .iter()
            .filter_map(|info| info.Id().ok())
            .filter_map(|id| crate::buds::vendor_product(&id.to_string()))
            .find(|(vendor, _)| *vendor == crate::buds::APPLE_VENDOR)
            .map(|(_, product)| product);
        let battery = match apple_model {
            Some(model) => crate::buds::read_apple(model, Duration::from_secs(6)),
            None => {
                // RFCOMM runs over the classic link.
                let classic = CONTAINERS.lock().ok().and_then(|cache| {
                    cache
                        .as_ref()?
                        .iter()
                        .find(|(id, c)| **c == container && id.starts_with("Bluetooth#"))
                        .map(|(id, _)| id.clone())
                });
                classic.and_then(|classic| {
                    crate::buds::read_rfcomm_battery(&classic, &name, Duration::from_secs(4))
                })
            }
        };
        if let Some(battery) = battery.filter(crate::buds::BudsBattery::is_split) {
            emit("bluetooth-buds", BtBudsEvent { id, battery });
        }
    });
}

fn notify_paired_change(tx: &Sender<()>) {
    emit("bluetooth-changed", ());
    let _ = tx.send(());
}

pub(super) fn watch(
    selector: &HSTRING,
    on_added: impl Fn(&DeviceInformation) + Send + Sync + 'static,
    on_updated: impl Fn(&DeviceInformationUpdate) + Send + Sync + 'static,
    on_removed: impl Fn(&DeviceInformationUpdate) + Send + Sync + 'static,
) -> windows::core::Result<DeviceWatcher> {
    let watcher = DeviceInformation::CreateWatcherWithKindAqsFilterAndAdditionalProperties(
        selector,
        &props(&[PROP_CONNECTED, PROP_CONTAINER]),
        DeviceInformationKind::AssociationEndpoint,
    )?;
    watcher.Added(&TypedEventHandler::new(
        move |_, info: windows::core::Ref<DeviceInformation>| {
            if let Some(info) = info.as_ref() {
                on_added(info);
            }
            Ok(())
        },
    ))?;
    watcher.Updated(&TypedEventHandler::new(
        move |_, update: windows::core::Ref<DeviceInformationUpdate>| {
            if let Some(update) = update.as_ref() {
                on_updated(update);
            }
            Ok(())
        },
    ))?;
    watcher.Removed(&TypedEventHandler::new(
        move |_, update: windows::core::Ref<DeviceInformationUpdate>| {
            if let Some(update) = update.as_ref() {
                on_removed(update);
            }
            Ok(())
        },
    ))?;
    watcher.Start()?;
    Ok(watcher)
}

/// Watches paired devices so the view and the controls tile update when a
/// device connects, disconnects, pairs or is removed.
pub fn setup_bluetooth_notifications(app: AppHandle) {
    let _ = APP.set(app);
    std::thread::spawn(|| {
        com_init();
        // Take a baseline before starting the watchers. Their initial Added
        // callbacks describe devices already connected at startup.
        let baseline = list_sync();
        let (changed_tx, changed_rx) = channel::<()>();
        std::thread::spawn(move || {
            com_init();
            let started = Instant::now();
            let mut previous = baseline;
            while changed_rx.recv().is_ok() {
                // Coalesce classic and LE updates for the same physical device.
                std::thread::sleep(Duration::from_millis(250));
                while changed_rx.try_recv().is_ok() {}
                let current = list_sync();
                if started.elapsed() >= Duration::from_secs(5) {
                    for change in connection_changes(&previous, &current) {
                        let needs_battery = change.connected && change.battery.is_none();
                        let earbuds = change.connected && change.kind == "audio";
                        let (id, name) = (change.id.clone(), change.name.clone());
                        emit("bluetooth-connection", change);
                        if needs_battery {
                            follow_up_battery(id.clone(), name.clone());
                        }
                        if earbuds {
                            follow_up_buds(id, name);
                        }
                    }
                }
                previous = current;
            }
        });
        let mut watchers = Vec::new();
        for selector in selectors(true) {
            let added_tx = changed_tx.clone();
            let updated_tx = changed_tx.clone();
            let removed_tx = changed_tx.clone();
            if let Ok(watcher) = watch(
                &selector,
                move |_| notify_paired_change(&added_tx),
                move |_| notify_paired_change(&updated_tx),
                move |_| notify_paired_change(&removed_tx),
            ) {
                watchers.push(watcher);
            }
        }
        if let Ok(mut kept) = PAIRED_WATCHERS.lock() {
            *kept = watchers;
        }
    });
}
