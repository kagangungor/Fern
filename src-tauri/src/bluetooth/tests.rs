use super::notifications::connected_battery;
use super::types::{
    classic_form, classic_kind, connection_changes, le_form, le_kind, BtDevice,
};


fn sample_device(id: &str, connected: bool) -> BtDevice {
    BtDevice {
        id: id.into(),
        name: id.into(),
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
