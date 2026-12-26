use super::devices::merge_devices;
use super::notifications::connected_battery;
use super::types::{
    classic_form, classic_kind, connection_changes, device_address_from_id, le_form, le_kind,
    normalize_bt_address, BtDevice,
};


fn sample_device(id: &str, connected: bool) -> BtDevice {
    BtDevice {
        id: id.into(),
        name: id.into(),
        address: device_address_from_id(id),
        kind: "audio",
        form: None,
        connected,
        battery: Some(72),
        can_connect: true,
    }
}

#[test]
fn reports_only_existing_device_connection_transitions() {
    let before = [sample_device("a", false), sample_device("b", true)];
    let after = [
        sample_device("a", true),
        sample_device("b", true),
        sample_device("c", true),
    ];
    let changes = connection_changes(&before, &after);
    assert_eq!(changes.len(), 1);
    assert_eq!(changes[0].id, "a");
    assert!(changes[0].connected);
    assert_eq!(changes[0].battery, Some(72));

    let changes = connection_changes(&after, &before);
    assert_eq!(changes.len(), 1);
    assert_eq!(changes[0].id, "a");
    assert!(!changes[0].connected);

    let mut renamed_endpoint = sample_device("new-le-id", true);
    renamed_endpoint.name = "Headphones".into();
    let mut old_endpoint = sample_device("old-classic-id", true);
    old_endpoint.name = "Headphones".into();
    assert!(connection_changes(&[old_endpoint], &[renamed_endpoint]).is_empty());
}

#[test]
fn maps_classic_classes() {
    // Major class in bits 8-12, minor in bits 2-7.
    assert_eq!(classic_kind(0x24_0404), "audio");
    assert_eq!(classic_kind(0x5A_020C), "phone");
    assert_eq!(classic_kind(0x00_0540), "keyboard");
    assert_eq!(classic_kind(0x00_0580), "mouse");
    assert_eq!(classic_kind(0x00_0508), "gamepad");
    assert_eq!(classic_kind(0x00_010C), "computer");
    assert_eq!(classic_kind(0x00_0000), "other");
}

#[test]
fn maps_le_appearance() {
    assert_eq!(le_kind(0x0F, 0x01), "keyboard");
    assert_eq!(le_kind(0x0F, 0x02), "mouse");
    assert_eq!(le_kind(0x03, 0), "wearable");
    assert_eq!(le_kind(0x25, 0), "audio");
    assert_eq!(le_kind(0x00, 0), "other");
}

#[test]
fn finds_a_connected_device_battery_by_id_or_name() {
    let mut le = sample_device("le-id", true);
    le.name = "Headphones".into();
    le.battery = Some(64);
    let mut off = sample_device("off", false);
    off.battery = Some(10);
    let devices = [le, off];
    assert_eq!(connected_battery(&devices, "le-id", "x"), Some(64));
    // The id moved to the other endpoint: found by name.
    assert_eq!(
        connected_battery(&devices, "classic-id", "Headphones"),
        Some(64)
    );
    // Disconnected or unknown devices report nothing.
    assert_eq!(connected_battery(&devices, "off", "off"), None);
    assert_eq!(connected_battery(&devices, "nope", "nope"), None);
}

#[test]
fn maps_audio_forms() {
    // Audio/video major class (4) with the headset, headphones,
    // loudspeaker and car audio minor classes.
    assert_eq!(classic_form(0x24_0404), Some("headset"));
    assert_eq!(classic_form(0x24_0418), Some("headphones"));
    assert_eq!(classic_form(0x24_0414), Some("speaker"));
    assert_eq!(classic_form(0x24_0420), None);
    assert_eq!(classic_form(0x5A_020C), None);
    assert_eq!(le_form(0x25, 0x01), Some("earbuds"));
    assert_eq!(le_form(0x25, 0x04), Some("neckband"));
    assert_eq!(le_form(0x21, 0x00), Some("speaker"));
    assert_eq!(le_form(0x0F, 0x01), None);
}

#[test]
fn extracts_remote_address_from_classic_and_le_ids() {
    assert_eq!(
        device_address_from_id("Bluetooth#Bluetooth00:11:22:33:44:55-aa:bb:cc:dd:ee:ff").as_deref(),
        Some("aabbccddeeff")
    );
    assert_eq!(
        device_address_from_id("BluetoothLE#BluetoothLE00:11:22:33:44:55-AA:BB:CC:DD:EE:FF").as_deref(),
        Some("aabbccddeeff")
    );
    assert_eq!(normalize_bt_address("AA-BB-CC-DD-EE-FF").as_deref(), Some("aabbccddeeff"));
    assert_eq!(device_address_from_id("not-a-bt-id"), None);
}

#[test]
fn merges_same_address_links_without_mixing_distinct_same_name_devices() {
    let mut phone_classic = sample_device("Bluetooth#Bluetooth00:11:22:33:44:55-aa:bb:cc:dd:ee:01", true);
    phone_classic.name = "AirPods".into();
    phone_classic.kind = "audio";
    phone_classic.battery = None;

    let mut phone_le = sample_device("BluetoothLE#BluetoothLE00:11:22:33:44:55-aa:bb:cc:dd:ee:01", false);
    phone_le.name = "AirPods".into();
    phone_le.kind = "other";
    phone_le.battery = Some(88);

    let mut second_pair = sample_device("Bluetooth#Bluetooth00:11:22:33:44:55-aa:bb:cc:dd:ee:02", false);
    second_pair.name = "AirPods".into();
    second_pair.battery = Some(40);

    let merged = merge_devices(vec![phone_classic, phone_le, second_pair]);
    assert_eq!(merged.len(), 2);
    assert_eq!(merged[0].address.as_deref(), Some("aabbccddee01"));
    assert!(merged[0].connected);
    assert_eq!(merged[0].battery, Some(88));
    assert_eq!(merged[1].address.as_deref(), Some("aabbccddee02"));
    assert!(!merged[1].connected);

    // Distinct devices sharing a name must not bleed battery or connection state into each other.
    assert_eq!(
        connected_battery(
            &merged,
            "BluetoothLE#BluetoothLE00:11:22:33:44:55-aa:bb:cc:dd:ee:02",
            "AirPods"
        ),
        None
    );
    assert_eq!(
        connected_battery(
            &merged,
            "BluetoothLE#BluetoothLE00:11:22:33:44:55-aa:bb:cc:dd:ee:01",
            "AirPods"
        ),
        Some(88)
    );

    let mut second_connected = merged[1].clone();
    second_connected.connected = true;
    let changes = connection_changes(&[merged[0].clone()], &[merged[0].clone(), second_connected]);
    assert!(changes.is_empty());
}
