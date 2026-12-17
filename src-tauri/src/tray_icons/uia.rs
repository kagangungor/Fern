use windows::core::Interface;
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationElement3,
    IUIAutomationExpandCollapsePattern, IUIAutomationInvokePattern,
    IUIAutomationLegacyIAccessiblePattern, IUIAutomationTogglePattern, TreeScope_Descendants,
    UIA_ExpandCollapsePatternId, UIA_InvokePatternId, UIA_LegacyIAccessiblePatternId,
    UIA_TogglePatternId,
};
use windows::Win32::UI::WindowsAndMessaging::FindWindowExA;
use super::placement::AUTOMATION_LOCK;
use super::win32::{find_overflow_window, find_window};

pub(super) fn automation() -> windows::core::Result<IUIAutomation> {
    // SAFETY: Caller has initialized COM on this thread (`ComGuard::mta()`).
    unsafe { CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER) }
}

pub(super) fn invoke_element(el: &IUIAutomationElement) -> bool {
    // SAFETY: `el` is a valid COM `IUIAutomationElement` reference on an initialized COM thread.
    unsafe {
        if let Ok(pattern) = el.GetCurrentPattern(UIA_InvokePatternId) {
            if let Ok(invoke_pattern) = pattern.cast::<IUIAutomationInvokePattern>() {
                if invoke_pattern.Invoke().is_ok() {
                    return true;
                }
            }
        }
        if let Ok(pattern) = el.GetCurrentPattern(UIA_TogglePatternId) {
            if let Ok(toggle_pattern) = pattern.cast::<IUIAutomationTogglePattern>() {
                if toggle_pattern.Toggle().is_ok() {
                    return true;
                }
            }
        }
        if let Ok(pattern) = el.GetCurrentPattern(UIA_ExpandCollapsePatternId) {
            if let Ok(expand_pattern) = pattern.cast::<IUIAutomationExpandCollapsePattern>() {
                if expand_pattern.Expand().is_ok() {
                    return true;
                }
            }
        }
        if let Ok(pattern) = el.GetCurrentPattern(UIA_LegacyIAccessiblePatternId) {
            if let Ok(legacy) = pattern.cast::<IUIAutomationLegacyIAccessiblePattern>() {
                if legacy.DoDefaultAction().is_ok() {
                    return true;
                }
            }
        }
        false
    }
}

pub(super) fn is_show_hidden_icons_button(el: &IUIAutomationElement) -> bool {
    // SAFETY: `el` is a valid COM `IUIAutomationElement` reference on an initialized COM thread.
    unsafe {
        let automation_id = el.CurrentAutomationId().map(|s| s.to_string()).unwrap_or_default();
        // 1502 is the chevron on Windows 10, whose name depends on the display language.
        if automation_id == "NotificationChevron" || automation_id == "OverflowButton" || automation_id == "1502" {
            return true;
        }
        let name = el.CurrentName().map(|s| s.to_string()).unwrap_or_default();
        let lower: String = name.chars().flat_map(|c| c.to_lowercase()).collect();
        if lower.contains("hidden") || lower.contains("gizli") || lower.contains("chevron") || lower.contains("overflow") {
            return true;
        }
        automation_id == "SystemTrayIcon"
            && (lower.contains("simgeler") || lower.contains("icons") || lower.contains("bildirim") || lower.contains("notification"))
    }
}

pub(super) fn find_show_hidden_icons_button(automation: &IUIAutomation, tray_hwnd: HWND) -> Option<IUIAutomationElement> {
    // SAFETY: `automation` is a valid COM `IUIAutomation` instance and class literals are NUL-terminated.
    unsafe {
        let mut candidates = Vec::new();

        // 1. Windows 11 modern taskbar hosts the buttons in DesktopWindowContentBridge
        let bridge = FindWindowExA(
            Some(tray_hwnd),
            None,
            windows::core::PCSTR(c"Windows.UI.Composition.DesktopWindowContentBridge".as_ptr() as *const u8),
            windows::core::PCSTR::null(),
        ).unwrap_or_default();
        if !bridge.0.is_null() {
            candidates.push(bridge);
        }

        // 2. Windows 10 legacy taskbar hosts it in TrayNotifyWnd
        let notify = FindWindowExA(
            Some(tray_hwnd),
            None,
            windows::core::PCSTR(c"TrayNotifyWnd".as_ptr() as *const u8),
            windows::core::PCSTR::null(),
        ).unwrap_or_default();
        if !notify.0.is_null() {
            candidates.push(notify);
        }

        // 3. Fallback to tray_hwnd itself
        candidates.push(tray_hwnd);

        for hwnd in candidates {
            if let Ok(root) = automation.ElementFromHandle(hwnd) {
                if let Ok(condition) = automation.CreateTrueCondition() {
                    if let Ok(all) = root.FindAll(TreeScope_Descendants, &condition) {
                        for i in 0..all.Length().unwrap_or(0) {
                            if let Ok(el) = all.GetElement(i) {
                                if is_show_hidden_icons_button(&el) {
                                    return Some(el);
                                }
                            }
                        }
                    }
                }
            }
        }
        None
    }
}

pub fn warm_up() {
    let _com = crate::utils::ComGuard::mta();
    let Ok(_guard) = AUTOMATION_LOCK.try_lock() else { return };
    let (Ok(tray), Ok(auto)) = (find_window(c"Shell_TrayWnd"), automation()) else { return };
    let _ = find_show_hidden_icons_button(&auto, tray);
}

pub(super) fn is_bridge_tray_icon(automation_id: &str) -> bool {
    let id = automation_id.trim();
    id.eq_ignore_ascii_case("NotifyItemIcon")
        || id
            .get(..10)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("NotifyIcon"))
}

fn collect_tray_elements(automation: &IUIAutomation) -> Vec<(String, IUIAutomationElement)> {
    let mut out = Vec::new();
    // SAFETY: `automation` is a valid COM `IUIAutomation` instance and class literals are NUL-terminated.
    unsafe {
        let Ok(cond) = automation.CreateTrueCondition() else {
            return out;
        };
        // (hwnd, is_xaml_taskbar_bridge): DesktopWindowContentBridge hosts the entire Windows 11
        // taskbar (Start, Search, all pinned app buttons, clock, language indicator, etc.), so we
        // must only accept real notification-area icons from it.
        let mut roots: Vec<(HWND, bool)> = Vec::new();
        if let Ok(tray) = find_window(c"Shell_TrayWnd") {
            let bridge = FindWindowExA(
                Some(tray),
                None,
                windows::core::PCSTR(c"Windows.UI.Composition.DesktopWindowContentBridge".as_ptr() as *const u8),
                windows::core::PCSTR::null(),
            )
            .unwrap_or_default();
            if !bridge.0.is_null() {
                roots.push((bridge, true));
            }
            let notify = FindWindowExA(
                Some(tray),
                None,
                windows::core::PCSTR(c"TrayNotifyWnd".as_ptr() as *const u8),
                windows::core::PCSTR::null(),
            )
            .unwrap_or_default();
            if !notify.0.is_null() {
                roots.push((notify, false));
            }
        }
        if let Some(overflow) = find_overflow_window() {
            if crate::utils::is_window_visible(overflow) {
                roots.push((overflow, false));
            }
        }
        for (root_hwnd, is_bridge) in roots {
            let Ok(root) = automation.ElementFromHandle(root_hwnd) else {
                continue;
            };
            let Ok(arr) = root.FindAll(TreeScope_Descendants, &cond) else {
                continue;
            };
            let count = arr.Length().unwrap_or(0);
            for i in 0..count {
                let Ok(el) = arr.GetElement(i) else {
                    continue;
                };
                if is_bridge {
                    let aid = el.CurrentAutomationId().map(|s| s.to_string()).unwrap_or_default();
                    if !is_bridge_tray_icon(&aid) {
                        continue;
                    }
                }
                let name = el.CurrentName().map(|s| s.to_string()).unwrap_or_default();
                let trimmed = name.trim();
                if !trimmed.is_empty() && !is_system_tray_label(trimmed) {
                    out.push((trimmed.to_string(), el));
                }
            }
        }
    }
    out
}

fn is_system_tray_label(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "show hidden icons"
            | "gizli simgeleri göster"
            | "system tray overflow window."
            | "notification chevron"
    )
}

fn contains_whole_phrase(haystack: &str, needle: &str) -> bool {
    if needle.len() < 3 || needle.len() > haystack.len() {
        return false;
    }
    let mut start = 0;
    while let Some(pos) = haystack[start..].find(needle) {
        let abs = start + pos;
        let end = abs + needle.len();
        let before_ok = haystack[..abs]
            .chars()
            .next_back()
            .is_none_or(|c| !c.is_alphanumeric());
        let after_ok = haystack[end..]
            .chars()
            .next()
            .is_none_or(|c| !c.is_alphanumeric());
        if before_ok && after_ok {
            return true;
        }
        start = abs + needle.chars().next().map_or(1, char::len_utf8);
    }
    false
}

pub(crate) fn matches_tray_name(tray_label: &str, app_name: &str) -> bool {
    let tray = tray_label.trim().to_ascii_lowercase();
    let app = app_name.trim().to_ascii_lowercase();
    if tray.is_empty() || app.is_empty() {
        return false;
    }
    tray == app || contains_whole_phrase(&tray, &app) || contains_whole_phrase(&app, &tray)
}

pub fn list_tray_app_names() -> Vec<String> {
    let Ok(_guard) = AUTOMATION_LOCK.try_lock() else {
        return Vec::new();
    };
    let _com = crate::utils::ComGuard::mta();
    let Ok(auto) = automation() else {
        return Vec::new();
    };
    let mut names: Vec<String> = collect_tray_elements(&auto)
        .into_iter()
        .map(|(n, _)| n)
        .collect();
    names.sort();
    names.dedup();
    names
}

pub fn trigger_tray_app(app_name: &str, context_menu: bool) -> bool {
    let Ok(_guard) = AUTOMATION_LOCK.lock() else {
        return false;
    };
    let _com = crate::utils::ComGuard::mta();
    let Ok(auto) = automation() else {
        return false;
    };
    let elements = collect_tray_elements(&auto);
    let Some((_, el)) = elements.into_iter().find(|(label, _)| matches_tray_name(label, app_name)) else {
        return false;
    };
    if context_menu {
        // SAFETY: `el` is a live COM `IUIAutomationElement` on this COM-initialized thread.
        unsafe {
            if let Ok(el3) = el.cast::<IUIAutomationElement3>() {
                if el3.ShowContextMenu().is_ok() {
                    return true;
                }
            }
        }
        return false;
    }
    invoke_element(&el)
}
