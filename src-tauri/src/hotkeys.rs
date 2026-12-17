use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use tauri::{AppHandle, Emitter};
use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, MOD_WIN,
    VIRTUAL_KEY, VK_ADD, VK_BACK, VK_DECIMAL, VK_DELETE, VK_DIVIDE, VK_DOWN, VK_END, VK_ESCAPE, VK_F1, VK_F10,
    VK_F11, VK_F12, VK_F13, VK_F14, VK_F15, VK_F16, VK_F17, VK_F18, VK_F19, VK_F2, VK_F20, VK_F21, VK_F22, VK_F23,
    VK_F24, VK_F3, VK_F4, VK_F5, VK_F6, VK_F7, VK_F8, VK_F9, VK_HOME, VK_INSERT, VK_LCONTROL, VK_LEFT, VK_LMENU,
    VK_LSHIFT, VK_LWIN, VK_MULTIPLY, VK_NEXT, VK_NUMPAD0, VK_NUMPAD1, VK_NUMPAD2, VK_NUMPAD3, VK_NUMPAD4, VK_NUMPAD5,
    VK_NUMPAD6, VK_NUMPAD7, VK_NUMPAD8, VK_NUMPAD9, VK_OEM_1, VK_OEM_2, VK_OEM_3, VK_OEM_4, VK_OEM_5, VK_OEM_6,
    VK_OEM_7, VK_OEM_COMMA, VK_OEM_MINUS, VK_OEM_PERIOD, VK_OEM_PLUS, VK_PRIOR, VK_RETURN, VK_RIGHT, VK_SPACE,
    VK_SUBTRACT, VK_TAB, VK_UP,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetMessageW, PeekMessageW, PostThreadMessageW, MSG, PM_NOREMOVE, WM_APP, WM_HOTKEY, WM_USER,
};

const NOTCH_HOTKEY_ID: i32 = 1;
const MIC_MUTE_HOTKEY_ID: i32 = 2;
const LAUNCHER_HOTKEY_ID: i32 = 3;
const AI_HOTKEY_ID: i32 = 4;
const NOTCH_CYCLE_HOTKEY_ID: i32 = 5;
const MEDIA_NEXT_HOTKEY_ID: i32 = 6;
const MEDIA_PREV_HOTKEY_ID: i32 = 7;
const RELOAD: u32 = WM_APP + 1;

static THREAD_ID: AtomicU32 = AtomicU32::new(0);
static LAUNCHER_HOTKEY_REGISTERED: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn get_launcher_hotkey_status() -> bool {
    LAUNCHER_HOTKEY_REGISTERED.load(Ordering::SeqCst)
}

fn key_for(name: &str) -> Option<VIRTUAL_KEY> {
    let lower = name.to_lowercase();
    match lower.as_str() {
        "space" => Some(VK_SPACE),
        "enter" | "return" => Some(VK_RETURN),
        "tab" => Some(VK_TAB),
        "esc" | "escape" => Some(VK_ESCAPE),
        "backspace" => Some(VK_BACK),
        "delete" | "del" => Some(VK_DELETE),
        "insert" | "ins" => Some(VK_INSERT),
        "home" => Some(VK_HOME),
        "end" => Some(VK_END),
        "pageup" | "pgup" => Some(VK_PRIOR),
        "pagedown" | "pgdn" => Some(VK_NEXT),
        "up" => Some(VK_UP),
        "down" => Some(VK_DOWN),
        "left" => Some(VK_LEFT),
        "right" => Some(VK_RIGHT),
        "f1" => Some(VK_F1),
        "f2" => Some(VK_F2),
        "f3" => Some(VK_F3),
        "f4" => Some(VK_F4),
        "f5" => Some(VK_F5),
        "f6" => Some(VK_F6),
        "f7" => Some(VK_F7),
        "f8" => Some(VK_F8),
        "f9" => Some(VK_F9),
        "f10" => Some(VK_F10),
        "f11" => Some(VK_F11),
        "f12" => Some(VK_F12),
        "f13" => Some(VK_F13),
        "f14" => Some(VK_F14),
        "f15" => Some(VK_F15),
        "f16" => Some(VK_F16),
        "f17" => Some(VK_F17),
        "f18" => Some(VK_F18),
        "f19" => Some(VK_F19),
        "f20" => Some(VK_F20),
        "f21" => Some(VK_F21),
        "f22" => Some(VK_F22),
        "f23" => Some(VK_F23),
        "f24" => Some(VK_F24),
        "numpad0" => Some(VK_NUMPAD0),
        "numpad1" => Some(VK_NUMPAD1),
        "numpad2" => Some(VK_NUMPAD2),
        "numpad3" => Some(VK_NUMPAD3),
        "numpad4" => Some(VK_NUMPAD4),
        "numpad5" => Some(VK_NUMPAD5),
        "numpad6" => Some(VK_NUMPAD6),
        "numpad7" => Some(VK_NUMPAD7),
        "numpad8" => Some(VK_NUMPAD8),
        "numpad9" => Some(VK_NUMPAD9),
        "numpadadd" => Some(VK_ADD),
        "numpadsubtract" => Some(VK_SUBTRACT),
        "numpadmultiply" => Some(VK_MULTIPLY),
        "numpaddivide" => Some(VK_DIVIDE),
        "numpaddecimal" => Some(VK_DECIMAL),
        "`" | "~" => Some(VK_OEM_3),
        "-" | "_" => Some(VK_OEM_MINUS),
        "=" | "+" => Some(VK_OEM_PLUS),
        "[" | "{" => Some(VK_OEM_4),
        "]" | "}" => Some(VK_OEM_6),
        "\\" | "|" => Some(VK_OEM_5),
        ";" | ":" => Some(VK_OEM_1),
        "'" | "\"" => Some(VK_OEM_7),
        "," | "<" => Some(VK_OEM_COMMA),
        "." | ">" => Some(VK_OEM_PERIOD),
        "/" | "?" => Some(VK_OEM_2),
        s if s.len() == 1 => {
            let b = s.as_bytes()[0];
            if b.is_ascii_alphanumeric() {
                Some(VIRTUAL_KEY(b.to_ascii_uppercase() as u16))
            } else {
                None
            }
        }
        _ => None,
    }
}

pub fn parse_shortcut(spec: &str) -> Option<(Vec<VIRTUAL_KEY>, VIRTUAL_KEY)> {
    let mut modifiers = Vec::new();
    let mut key = None;
    for part in spec.split('+').map(str::trim).filter(|p| !p.is_empty()) {
        match part.to_lowercase().as_str() {
            "ctrl" | "control" => modifiers.push(VK_LCONTROL),
            "alt" => modifiers.push(VK_LMENU),
            "shift" => modifiers.push(VK_LSHIFT),
            "win" | "windows" | "meta" | "super" => modifiers.push(VK_LWIN),
            _ if key.is_none() => key = Some(key_for(part)),
            _ => return None,
        }
    }
    if key.is_none() && spec.trim_end().ends_with("++") {
        key = Some(Some(VK_OEM_PLUS));
    }
    let Some(Some(key)) = key else { return None };
    Some((modifiers, key))
}

fn should_skip_launcher_hotkey(search_launcher: &str, launcher_spec: &str) -> bool {
    let is_external_alt_space = matches!(
        search_launcher.trim().to_ascii_lowercase().as_str(),
        "powertoys" | "raycast" | "flow" | "listary"
    );
    is_external_alt_space && launcher_spec.trim().eq_ignore_ascii_case("alt+space")
}

fn apply(
    app: &AppHandle,
    reg_notch: &mut bool,
    reg_mic: &mut bool,
    reg_launcher: &mut bool,
    reg_ai: &mut bool,
    reg_notch_cycle: &mut bool,
    reg_media_next: &mut bool,
    reg_media_prev: &mut bool,
) {
    // SAFETY: Called only on the dedicated hotkey message thread; registers/unregisters thread-associated hotkeys (`HWND = None`) by unique IDs.
    unsafe {
        if *reg_notch {
            let _ = UnregisterHotKey(None, NOTCH_HOTKEY_ID);
            *reg_notch = false;
        }
        if *reg_mic {
            let _ = UnregisterHotKey(None, MIC_MUTE_HOTKEY_ID);
            *reg_mic = false;
        }
        if *reg_launcher {
            let _ = UnregisterHotKey(None, LAUNCHER_HOTKEY_ID);
            *reg_launcher = false;
        }
        if *reg_ai {
            let _ = UnregisterHotKey(None, AI_HOTKEY_ID);
            *reg_ai = false;
        }
        if *reg_notch_cycle {
            let _ = UnregisterHotKey(None, NOTCH_CYCLE_HOTKEY_ID);
            *reg_notch_cycle = false;
        }
        if *reg_media_next {
            let _ = UnregisterHotKey(None, MEDIA_NEXT_HOTKEY_ID);
            *reg_media_next = false;
        }
        if *reg_media_prev {
            let _ = UnregisterHotKey(None, MEDIA_PREV_HOTKEY_ID);
            *reg_media_prev = false;
        }

        // Notch Hotkey
        if let Some(spec) = crate::utils::get_setting_str(app, "fern-notch-hotkey").filter(|s| !s.trim().is_empty()) {
            if let Some((modifiers, key)) = parse_shortcut(&spec) {
                let mut mods = MOD_NOREPEAT;
                for m in modifiers {
                    mods |= match m {
                        VK_LCONTROL => MOD_CONTROL,
                        VK_LMENU => MOD_ALT,
                        VK_LSHIFT => MOD_SHIFT,
                        VK_LWIN => MOD_WIN,
                        _ => HOT_KEY_MODIFIERS(0),
                    };
                }
                match RegisterHotKey(None, NOTCH_HOTKEY_ID, mods, key.0 as u32) {
                    Ok(()) => *reg_notch = true,
                    Err(e) => crate::diagnostics::log(&format!("hotkey: could not register notch \"{spec}\": {e}")),
                }
            } else {
                crate::diagnostics::log(&format!("hotkey: could not read notch \"{spec}\""));
            }
        }

        // Universal Microphone Mute Hotkey (defaults to Ctrl+F1)
        let mic_spec = crate::utils::get_setting_str(app, "fern-mic-mute-hotkey")
            .unwrap_or_else(|| "Ctrl+F1".to_string());
        if !mic_spec.trim().is_empty() {
            if let Some((modifiers, key)) = parse_shortcut(&mic_spec) {
                let mut mods = MOD_NOREPEAT;
                for m in modifiers {
                    mods |= match m {
                        VK_LCONTROL => MOD_CONTROL,
                        VK_LMENU => MOD_ALT,
                        VK_LSHIFT => MOD_SHIFT,
                        VK_LWIN => MOD_WIN,
                        _ => HOT_KEY_MODIFIERS(0),
                    };
                }
                match RegisterHotKey(None, MIC_MUTE_HOTKEY_ID, mods, key.0 as u32) {
                    Ok(()) => *reg_mic = true,
                    Err(e) => crate::diagnostics::log(&format!("hotkey: could not register mic mute \"{mic_spec}\": {e}")),
                }
            } else {
                crate::diagnostics::log(&format!("hotkey: could not read mic mute \"{mic_spec}\""));
            }
        }

        // Fern Quick Launcher Hotkey (defaults to Alt+Space; empty string or external Alt+Space launcher disables without conflict)
        let search_launcher = crate::utils::get_setting_str(app, "fern-search-launcher")
            .unwrap_or_else(|| "fern".to_string());
        let launcher_spec = crate::utils::get_setting_str(app, "fern-launcher-hotkey")
            .unwrap_or_else(|| "Alt+Space".to_string());
        if launcher_spec.trim().is_empty()
            || should_skip_launcher_hotkey(&search_launcher, &launcher_spec)
        {
            LAUNCHER_HOTKEY_REGISTERED.store(true, Ordering::SeqCst);
        } else if let Some((modifiers, key)) = parse_shortcut(&launcher_spec) {
            let mut mods = MOD_NOREPEAT;
            for m in modifiers {
                mods |= match m {
                    VK_LCONTROL => MOD_CONTROL,
                    VK_LMENU => MOD_ALT,
                    VK_LSHIFT => MOD_SHIFT,
                    VK_LWIN => MOD_WIN,
                    _ => HOT_KEY_MODIFIERS(0),
                };
            }
            match RegisterHotKey(None, LAUNCHER_HOTKEY_ID, mods, key.0 as u32) {
                Ok(()) => {
                    *reg_launcher = true;
                    LAUNCHER_HOTKEY_REGISTERED.store(true, Ordering::SeqCst);
                }
                Err(e) => {
                    LAUNCHER_HOTKEY_REGISTERED.store(false, Ordering::SeqCst);
                    crate::diagnostics::log(&format!(
                        "hotkey: could not register launcher \"{launcher_spec}\": {e}"
                    ));
                }
            }
        } else {
            LAUNCHER_HOTKEY_REGISTERED.store(false, Ordering::SeqCst);
            crate::diagnostics::log(&format!("hotkey: could not read launcher \"{launcher_spec}\""));
        }

        // AI Chat Hotkey (opt-in, default empty)
        if let Some(spec) = crate::utils::get_setting_str(app, "fern-ai-hotkey").filter(|s| !s.trim().is_empty()) {
            if let Some((modifiers, key)) = parse_shortcut(&spec) {
                let mut mods = MOD_NOREPEAT;
                for m in modifiers {
                    mods |= match m {
                        VK_LCONTROL => MOD_CONTROL,
                        VK_LMENU => MOD_ALT,
                        VK_LSHIFT => MOD_SHIFT,
                        VK_LWIN => MOD_WIN,
                        _ => HOT_KEY_MODIFIERS(0),
                    };
                }
                match RegisterHotKey(None, AI_HOTKEY_ID, mods, key.0 as u32) {
                    Ok(()) => *reg_ai = true,
                    Err(e) => crate::diagnostics::log(&format!("hotkey: could not register ai \"{spec}\": {e}")),
                }
            } else {
                crate::diagnostics::log(&format!("hotkey: could not read ai \"{spec}\""));
            }
        }

        // Notch Cycle Hotkey (opt-in, default empty)
        if let Some(spec) =
            crate::utils::get_setting_str(app, "fern-notch-cycle-hotkey").filter(|s| !s.trim().is_empty())
        {
            if let Some((modifiers, key)) = parse_shortcut(&spec) {
                let mut mods = MOD_NOREPEAT;
                for m in modifiers {
                    mods |= match m {
                        VK_LCONTROL => MOD_CONTROL,
                        VK_LMENU => MOD_ALT,
                        VK_LSHIFT => MOD_SHIFT,
                        VK_LWIN => MOD_WIN,
                        _ => HOT_KEY_MODIFIERS(0),
                    };
                }
                match RegisterHotKey(None, NOTCH_CYCLE_HOTKEY_ID, mods, key.0 as u32) {
                    Ok(()) => *reg_notch_cycle = true,
                    Err(e) => crate::diagnostics::log(&format!(
                        "hotkey: could not register notch cycle \"{spec}\": {e}"
                    )),
                }
            } else {
                crate::diagnostics::log(&format!("hotkey: could not read notch cycle \"{spec}\""));
            }
        }

        // Media Next Hotkey (opt-in, default empty — registered after existing hotkeys)
        if let Some(spec) =
            crate::utils::get_setting_str(app, "fern-media-next-hotkey").filter(|s| !s.trim().is_empty())
        {
            if let Some((modifiers, key)) = parse_shortcut(&spec) {
                let mut mods = MOD_NOREPEAT;
                for m in modifiers {
                    mods |= match m {
                        VK_LCONTROL => MOD_CONTROL,
                        VK_LMENU => MOD_ALT,
                        VK_LSHIFT => MOD_SHIFT,
                        VK_LWIN => MOD_WIN,
                        _ => HOT_KEY_MODIFIERS(0),
                    };
                }
                match RegisterHotKey(None, MEDIA_NEXT_HOTKEY_ID, mods, key.0 as u32) {
                    Ok(()) => *reg_media_next = true,
                    Err(e) => crate::diagnostics::log(&format!(
                        "hotkey: could not register media next \"{spec}\": {e}"
                    )),
                }
            } else {
                crate::diagnostics::log(&format!("hotkey: could not read media next \"{spec}\""));
            }
        }

        // Media Previous Hotkey (opt-in, default empty — registered after existing hotkeys)
        if let Some(spec) =
            crate::utils::get_setting_str(app, "fern-media-prev-hotkey").filter(|s| !s.trim().is_empty())
        {
            if let Some((modifiers, key)) = parse_shortcut(&spec) {
                let mut mods = MOD_NOREPEAT;
                for m in modifiers {
                    mods |= match m {
                        VK_LCONTROL => MOD_CONTROL,
                        VK_LMENU => MOD_ALT,
                        VK_LSHIFT => MOD_SHIFT,
                        VK_LWIN => MOD_WIN,
                        _ => HOT_KEY_MODIFIERS(0),
                    };
                }
                match RegisterHotKey(None, MEDIA_PREV_HOTKEY_ID, mods, key.0 as u32) {
                    Ok(()) => *reg_media_prev = true,
                    Err(e) => crate::diagnostics::log(&format!(
                        "hotkey: could not register media prev \"{spec}\": {e}"
                    )),
                }
            } else {
                crate::diagnostics::log(&format!("hotkey: could not read media prev \"{spec}\""));
            }
        }
    }
}

pub fn start(app: AppHandle) {
    // SAFETY: Dedicated hotkey thread initializes its Win32 message queue via `PeekMessageW` and pumps `GetMessageW` into a stack-owned `MSG`.
    std::thread::spawn(move || unsafe {
        let mut msg = MSG::default();
        let _ = PeekMessageW(&mut msg, None, WM_USER, WM_USER, PM_NOREMOVE);
        THREAD_ID.store(GetCurrentThreadId(), Ordering::SeqCst);
        let mut reg_notch = false;
        let mut reg_mic = false;
        let mut reg_launcher = false;
        let mut reg_ai = false;
        let mut reg_notch_cycle = false;
        let mut reg_media_next = false;
        let mut reg_media_prev = false;
        apply(
            &app,
            &mut reg_notch,
            &mut reg_mic,
            &mut reg_launcher,
            &mut reg_ai,
            &mut reg_notch_cycle,
            &mut reg_media_next,
            &mut reg_media_prev,
        );
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            match msg.message {
                WM_HOTKEY => {
                    let id = msg.wParam.0 as i32;
                    if id == NOTCH_HOTKEY_ID {
                        let _ = app.emit("notch-hotkey-toggle", ());
                    } else if id == MIC_MUTE_HOTKEY_ID {
                        let _ = crate::privacy_hud::toggle_microphone_mute_internal(&app);
                    } else if id == LAUNCHER_HOTKEY_ID {
                        crate::launcher_window::toggle(&app);
                    } else if id == AI_HOTKEY_ID {
                        let _ = app.emit("ai-hotkey-open", ());
                    } else if id == NOTCH_CYCLE_HOTKEY_ID {
                        let _ = app.emit("notch-hotkey-cycle", ());
                    } else if id == MEDIA_NEXT_HOTKEY_ID {
                        if let Some(tx) = crate::state::COMMAND_SENDER.get() {
                            let _ = tx.send(crate::types::SystemCommand::MediaNext);
                            if crate::media_toast::is_enabled_fast() {
                                let _ = tx.send(crate::types::SystemCommand::MediaToastSkip);
                            }
                        }
                    } else if id == MEDIA_PREV_HOTKEY_ID {
                        if let Some(tx) = crate::state::COMMAND_SENDER.get() {
                            let _ = tx.send(crate::types::SystemCommand::MediaPrevious);
                            if crate::media_toast::is_enabled_fast() {
                                let _ = tx.send(crate::types::SystemCommand::MediaToastSkip);
                            }
                        }
                    }
                }
                RELOAD => apply(
                    &app,
                    &mut reg_notch,
                    &mut reg_mic,
                    &mut reg_launcher,
                    &mut reg_ai,
                    &mut reg_notch_cycle,
                    &mut reg_media_next,
                    &mut reg_media_prev,
                ),
                _ => {}
            }
        }
    });
}

pub fn reload() {
    let id = THREAD_ID.load(Ordering::SeqCst);
    if id != 0 {
        // SAFETY: `id` is the Win32 thread ID recorded after the hotkey thread created its message queue; `PostThreadMessageW` fails cleanly if the thread has exited.
        unsafe {
            let _ = PostThreadMessageW(id, RELOAD, WPARAM(0), LPARAM(0));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_modifiers_letters_function_and_numpad_keys() {
        let (mods, key) = parse_shortcut("Ctrl+Shift+N").unwrap();
        assert_eq!(mods, vec![VK_LCONTROL, VK_LSHIFT]);
        assert_eq!(key, VIRTUAL_KEY(b'N' as u16));

        let (mods, key) = parse_shortcut("F9").unwrap();
        assert!(mods.is_empty());
        assert_eq!(key, VK_F9);

        let (mods, key) = parse_shortcut("Ctrl+Numpad1").unwrap();
        assert_eq!(mods, vec![VK_LCONTROL]);
        assert_eq!(key, VK_NUMPAD1);

        let (mods, key) = parse_shortcut("Alt+NumpadAdd").unwrap();
        assert_eq!(mods, vec![VK_LMENU]);
        assert_eq!(key, VK_ADD);

        let (mods, key) = parse_shortcut("Ctrl++").unwrap();
        assert_eq!(mods, vec![VK_LCONTROL]);
        assert_eq!(key, VK_OEM_PLUS);
    }

    #[test]
    fn rejects_empty_modifier_only_and_unknown_shortcuts() {
        assert!(parse_shortcut("").is_none());
        assert!(parse_shortcut("Ctrl+Shift").is_none());
        assert!(parse_shortcut("Ctrl+UnknownKey").is_none());
    }

    #[test]
    fn parses_alt_space_default_launcher_hotkey() {
        assert_eq!(parse_shortcut("Alt+Space"), Some((vec![VK_LMENU], VK_SPACE)));
    }

    #[test]
    fn parses_media_skip_hotkeys() {
        assert_eq!(
            parse_shortcut("Ctrl+Alt+Right"),
            Some((vec![VK_LCONTROL, VK_LMENU], VK_RIGHT))
        );
        assert_eq!(
            parse_shortcut("Ctrl+Alt+Left"),
            Some((vec![VK_LCONTROL, VK_LMENU], VK_LEFT))
        );
    }

    #[test]
    fn skips_default_alt_space_when_external_alt_space_launcher_selected() {
        for ext in ["powertoys", "raycast", "flow", "listary", "PowerToys", " raycast "] {
            assert!(should_skip_launcher_hotkey(ext, "Alt+Space"));
            assert!(should_skip_launcher_hotkey(ext, "alt+space"));
            assert!(!should_skip_launcher_hotkey(ext, "Ctrl+Space"));
        }
        assert!(!should_skip_launcher_hotkey("fern", "Alt+Space"));
        assert!(!should_skip_launcher_hotkey("windows", "Alt+Space"));
        assert!(!should_skip_launcher_hotkey("everything", "Alt+Space"));
    }
}
