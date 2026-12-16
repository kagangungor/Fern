use std::collections::HashMap;
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use windows::core::HSTRING;
use windows::Devices::Enumeration::{
    DeviceInformation, DevicePairingKinds, DevicePairingRequestedEventArgs,
    DevicePairingResultStatus, DeviceUnpairingResultStatus, DeviceWatcher,
};
use windows::Foundation::TypedEventHandler;

use super::notifications::{emit, watch};
use super::types::{
    com_init, device_kind, selectors, BtNearbyDevice, BtPairingRequest, PAIRING_ANSWER_TIMEOUT,
};

static NEARBY: Mutex<Option<HashMap<String, BtNearbyDevice>>> = Mutex::new(None);
static NEARBY_WATCHERS: Mutex<Vec<DeviceWatcher>> = Mutex::new(Vec::new());

fn emit_nearby() {
    let list = NEARBY
        .lock()
        .ok()
        .and_then(|nearby| {
            let mut list: Vec<_> = nearby.as_ref()?.values().cloned().collect();
            list.sort_by_key(|d| d.name.to_lowercase());
            Some(list)
        })
        .unwrap_or_default();
    emit("bluetooth-nearby", list);
}

/// Starts or stops looking for devices that can be paired. Results arrive as
/// `bluetooth-nearby` events with the full list.
#[tauri::command]
pub async fn bluetooth_discovery(active: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        com_init();
        if let Ok(mut watchers) = NEARBY_WATCHERS.lock() {
            for watcher in watchers.drain(..) {
                let _ = watcher.Stop();
            }
        }
        if let Ok(mut nearby) = NEARBY.lock() {
            *nearby = active.then(HashMap::new);
        }
        if !active {
            return Ok(());
        }
        emit_nearby();
        let mut started = Vec::new();
        for selector in selectors(false) {
            let watcher = watch(
                &selector,
                |info| {
                    let (Ok(id), Ok(name)) = (info.Id(), info.Name()) else {
                        return;
                    };
                    // Unnamed advertisements (beacons, trackers) aren't pairable
                    // in any useful way; Windows' own list hides them too.
                    if name.is_empty() {
                        return;
                    }
                    let device = BtNearbyDevice {
                        id: id.to_string(),
                        name: name.to_string(),
                        kind: device_kind(&id),
                    };
                    if let Ok(mut nearby) = NEARBY.lock() {
                        if let Some(nearby) = nearby.as_mut() {
                            nearby.insert(device.id.clone(), device);
                        }
                    }
                    emit_nearby();
                },
                |_| {},
                |update| {
                    let Ok(id) = update.Id() else { return };
                    if let Ok(mut nearby) = NEARBY.lock() {
                        if let Some(nearby) = nearby.as_mut() {
                            nearby.remove(&id.to_string());
                        }
                    }
                    emit_nearby();
                },
            )
            .map_err(|e| e.message())?;
            started.push(watcher);
        }
        if let Ok(mut watchers) = NEARBY_WATCHERS.lock() {
            *watchers = started;
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ── Pairing ──────────────────────────────────────────────────────────────────

/// Where the view's answer to the current pairing prompt goes: None rejects,
/// Some(pin) accepts (the PIN is only used when the device asked for one).
static PAIRING_ANSWER: Mutex<Option<Sender<Option<String>>>> = Mutex::new(None);

fn answer_request(id: &str, args: &DevicePairingRequestedEventArgs) -> windows::core::Result<()> {
    let kinds = args.PairingKind()?;
    let pin = args
        .Pin()
        .ok()
        .map(|p| p.to_string())
        .filter(|p| !p.is_empty());
    let kind = if kinds == DevicePairingKinds::ConfirmOnly {
        // The user already chose to pair by clicking Pair.
        return args.Accept();
    } else if kinds == DevicePairingKinds::DisplayPin {
        "display"
    } else if kinds == DevicePairingKinds::ConfirmPinMatch {
        "confirm"
    } else if kinds == DevicePairingKinds::ProvidePin {
        "provide"
    } else {
        return Ok(());
    };

    // The handler may block: Windows waits for it (or its deferral) before
    // continuing, and this runs on a thread-pool thread.
    let (tx, rx) = channel();
    if let Ok(mut answer) = PAIRING_ANSWER.lock() {
        *answer = Some(tx);
    }
    emit(
        "bluetooth-pairing-request",
        BtPairingRequest {
            id: id.to_string(),
            kind,
            pin,
        },
    );
    if kind == "display" {
        // Nothing to answer: the user types the PIN on the device itself.
        return args.Accept();
    }
    match rx.recv_timeout(PAIRING_ANSWER_TIMEOUT) {
        Ok(Some(pin)) if kind == "provide" => args.AcceptWithPin(&HSTRING::from(pin)),
        Ok(Some(_)) => args.Accept(),
        _ => Ok(()),
    }
}

fn pairing_error(status: DevicePairingResultStatus) -> String {
    match status {
        DevicePairingResultStatus::AuthenticationTimeout => "timeout".into(),
        DevicePairingResultStatus::AuthenticationFailure
        | DevicePairingResultStatus::RejectedByHandler
        | DevicePairingResultStatus::PairingCanceled
        | DevicePairingResultStatus::OperationAlreadyInProgress => "cancelled".into(),
        DevicePairingResultStatus::ConnectionRejected
        | DevicePairingResultStatus::NoSupportedProfiles
        | DevicePairingResultStatus::Failed => "failed".into(),
        DevicePairingResultStatus::NotReadyToPair => "not-ready".into(),
        other => format!("Couldn't pair ({})", other.0),
    }
}

/// Pairs with a nearby device. PIN prompts arrive as
/// `bluetooth-pairing-request` events, answered with bluetooth_pairing_respond.
#[tauri::command]
pub async fn bluetooth_pair(id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        com_init();
        let info = DeviceInformation::CreateFromIdAsync(&HSTRING::from(id.as_str()))
            .and_then(|op| op.join())
            .map_err(|e| e.message())?;
        let custom = info
            .Pairing()
            .and_then(|p| p.Custom())
            .map_err(|e| e.message())?;
        let handler_id = id.clone();
        let token = custom
            .PairingRequested(&TypedEventHandler::new(
                move |_, args: windows::core::Ref<DevicePairingRequestedEventArgs>| {
                    if let Some(args) = args.as_ref() {
                        answer_request(&handler_id, args)?;
                    }
                    Ok(())
                },
            ))
            .map_err(|e| e.message())?;
        let kinds = DevicePairingKinds(
            DevicePairingKinds::ConfirmOnly.0
                | DevicePairingKinds::DisplayPin.0
                | DevicePairingKinds::ProvidePin.0
                | DevicePairingKinds::ConfirmPinMatch.0,
        );
        let result = custom.PairAsync(kinds).and_then(|op| op.join());
        let _ = custom.RemovePairingRequested(token);
        if let Ok(mut answer) = PAIRING_ANSWER.lock() {
            *answer = None;
        }
        let status = result.and_then(|r| r.Status()).map_err(|e| e.message())?;
        if status == DevicePairingResultStatus::Paired
            || status == DevicePairingResultStatus::AlreadyPaired
        {
            emit("bluetooth-changed", ());
            Ok(())
        } else {
            Err(pairing_error(status))
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Answers the pending pairing prompt.
#[tauri::command]
pub fn bluetooth_pairing_respond(accept: bool, pin: Option<String>) {
    if let Ok(mut answer) = PAIRING_ANSWER.lock() {
        if let Some(tx) = answer.take() {
            let _ = tx.send(accept.then(|| pin.unwrap_or_default()));
        }
    }
}

/// Removes a paired device.
#[tauri::command]
pub async fn bluetooth_unpair(id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        com_init();
        let status = DeviceInformation::CreateFromIdAsync(&HSTRING::from(id.as_str()))
            .and_then(|op| op.join())
            .and_then(|info| info.Pairing())
            .and_then(|pairing| pairing.UnpairAsync())
            .and_then(|op| op.join())
            .and_then(|result| result.Status())
            .map_err(|e| e.message())?;
        if status == DeviceUnpairingResultStatus::Unpaired
            || status == DeviceUnpairingResultStatus::AlreadyUnpaired
        {
            emit("bluetooth-changed", ());
            Ok(())
        } else {
            Err(format!("Couldn't remove the device ({})", status.0))
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
