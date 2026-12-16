use super::actions::resolve_file_location_path;
use super::window::should_recover_startup_dock;

#[test]
fn startup_watchdog_recovers_only_unexpectedly_hidden_or_offscreen_dock() {
    // Hidden on boot while enabled -> recover
    assert!(should_recover_startup_dock(true, false, false, false, Some(0)));
    // Parked off-screen at -32000 while visible -> recover
    assert!(should_recover_startup_dock(true, false, false, true, Some(-32000)));
    // Normal visible dock on monitor (including negative left monitor coords like -1920) -> do not touch
    assert!(!should_recover_startup_dock(true, false, false, true, Some(0)));
    assert!(!should_recover_startup_dock(true, false, false, true, Some(-1920)));
    // Disabled by user, shutting down, or legitimately hidden by Direct-Flip -> never recover
    assert!(!should_recover_startup_dock(false, false, false, false, Some(0)));
    assert!(!should_recover_startup_dock(true, true, false, false, Some(0)));
    assert!(!should_recover_startup_dock(true, false, true, false, Some(0)));
}

#[test]
fn resolve_file_location_rejects_internal_and_shell_targets() {
    assert_eq!(resolve_file_location_path("", None), None);
    assert_eq!(resolve_file_location_path("start", None), None);
    assert_eq!(resolve_file_location_path("fern-calendar", None), None);
    assert_eq!(resolve_file_location_path("fern-settings", None), None);
    assert_eq!(resolve_file_location_path("shell:AppsFolder\\SomeApp!App", None), None);
    assert_eq!(resolve_file_location_path("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", None), None);
    assert_eq!(resolve_file_location_path("Z:\\definitely\\missing\\fern_nonexistent.exe", None), None);
}

#[test]
fn resolve_file_location_accepts_existing_file() {
    let dir = std::env::temp_dir().join("fern_open_location_test");
    let _ = std::fs::create_dir_all(&dir);
    let file = dir.join("sample.exe");
    std::fs::write(&file, b"ok").unwrap();
    let file_str = file.to_string_lossy().into_owned();
    assert_eq!(resolve_file_location_path(&file_str, None), Some(file_str));
    let _ = std::fs::remove_file(&file);
    let _ = std::fs::remove_dir(&dir);
}
