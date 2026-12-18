use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter};
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetForegroundWindow, GetWindowLongA, SetLayeredWindowAttributes,
    SetWindowLongA, SetWindowPos, ShowWindow, GWL_EXSTYLE, HWND_TOPMOST, LWA_ALPHA,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SW_HIDE, SW_SHOWNA, WS_EX_LAYERED,
};
use super::placement::{
    clear_active_flyout_anchor_for_session, is_current_open_session, place_flyout,
    reanchor_flyout_if_drifted, record_held_dock, record_temp_tray_reveal,
    release_held_dock_for_session, set_active_flyout_anchor, ActiveFlyoutAnchorCleanup,
    DockTrayHoldCleanup, OpeningFlag, TempTrayRevealCleanup, ACTIVE_FLYOUT_ANCHOR,
    ACTIVE_FLYOUT_HWND, AUTOMATION_LOCK, FLYOUT_OPEN, HELD_DOCK_LABEL, OPENING, OPEN_COUNT,
    PREVIOUS_FOREGROUND, TEMP_TRAY_REVEAL,
};
use super::uia::{
    automation, find_show_hidden_icons_button, invoke_element, is_show_hidden_icons_button,
};
use super::win32::{
    all_taskbars, dismiss_taskbar_tooltips, find_overflow_window, find_window, flyout_owns_focus,
    foreground_description, foreground_is_overflow_flyout, give_focus_back, leave_taskbar_focus,
    restore_foreground, send_keys, taskbar_has_focus, visible_win32_menu_exists,
};

fn open_with_shortcut(anchor: Option<(i32, i32)>) -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{VK_B, VK_LWIN, VK_RETURN};
    send_keys(&[(VK_LWIN, false), (VK_B, false), (VK_B, true), (VK_LWIN, true)]);

    let mut focused = false;
    for _ in 0..60 {
        std::thread::sleep(std::time::Duration::from_millis(10));
        if taskbar_has_focus() {
            focused = true;
            break;
        }
    }
    if !focused {
        crate::diagnostics::log("tray: taskbar never took focus, not sending Return");
        return false;
    }

    // Right after Explorer starts, Win+B can leave keyboard focus on the Start button
    // instead of the hidden icons button, and Return would then open Start.
    let Ok(auto) = automation() else {
        crate::diagnostics::log("tray: UI Automation unavailable, not sending Return");
        give_focus_back();
        return false;
    };
    let mut focused_desc = String::from("nothing");
    let mut on_button = false;
    for _ in 0..30 {
        // SAFETY: `auto` is a valid COM `IUIAutomation` instance on this MTA thread.
        if let Ok(el) = unsafe { auto.GetFocusedElement() } {
            if is_show_hidden_icons_button(&el) {
                on_button = true;
                break;
            }
            // SAFETY: `el` is a live COM `IUIAutomationElement` returned by `GetFocusedElement` on this MTA thread.
            let id = unsafe { el.CurrentAutomationId() }.map(|s| s.to_string()).unwrap_or_default();
            // SAFETY: `el` is a live COM `IUIAutomationElement` returned by `GetFocusedElement` on this MTA thread.
            let name = unsafe { el.CurrentName() }.map(|s| s.to_string()).unwrap_or_default();
            focused_desc = format!("{id}|{name}");
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }

    let spawn_placer = || {
        let (stop_tx, stop_rx) = std::sync::mpsc::channel();
        let placer = std::thread::spawn(move || {
            for _ in 0..200 {
                if stop_rx.try_recv().is_ok() {
                    break;
                }
                if let Some(flyout) = find_overflow_window() {
                    if crate::utils::is_window_visible(flyout) {
                        place_flyout(flyout, anchor);
                        break;
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
        });
        (stop_tx, placer)
    };
    let wait_flyout = || {
        for _ in 0..100 {
            if let Some(flyout) = find_overflow_window() {
                if crate::utils::is_window_visible(flyout) {
                    place_flyout(flyout, anchor);
                    return true;
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        false
    };

    if on_button {
        let (stop_tx, placer) = spawn_placer();
        send_keys(&[(VK_RETURN, false), (VK_RETURN, true)]);
        let opened = wait_flyout();
        let _ = stop_tx.send(());
        let _ = placer.join();
        if !opened {
            give_focus_back();
        }
        return opened;
    }

    crate::diagnostics::log(&format!(
        "tray: Win+B focused {focused_desc}, not the hidden icons button; invoking it instead of sending Return"
    ));
    let button = find_window(c"Shell_TrayWnd")
        .ok()
        .and_then(|tray| find_show_hidden_icons_button(&auto, tray));
    if let Some(button) = button {
        let (stop_tx, placer) = spawn_placer();
        let opened = invoke_element(&button) && wait_flyout();
        let _ = stop_tx.send(());
        let _ = placer.join();
        if opened {
            return true;
        }
    }
    give_focus_back();
    false
}

fn wait_flyout_hidden(flyout: HWND, max_steps: usize) -> bool {
    for _ in 0..max_steps {
        if !crate::utils::is_window_visible(flyout) {
            return true;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    !crate::utils::is_window_visible(flyout)
}

/// Reliably dismisses a visible system tray overflow flyout regardless of whether it currently
/// owns foreground focus, without ever sending blind VK_ESCAPE to an unrelated app window.
fn close_overflow_flyout(flyout: HWND) {
    use windows::Win32::UI::Input::KeyboardAndMouse::VK_ESCAPE;

    // 1. Fast path: flyout or taskbar already owns focus (never send Escape to a NULL foreground).
    // SAFETY: `GetForegroundWindow` is a stateless Win32 query.
    if !unsafe { GetForegroundWindow() }.0.is_null() && flyout_owns_focus() {
        send_keys(&[(VK_ESCAPE, false), (VK_ESCAPE, true)]);
        if wait_flyout_hidden(flyout, 12) {
            return;
        }
    }

    if !crate::utils::is_window_visible(flyout) {
        return;
    }

    // 2. Focus is elsewhere (e.g. Start menu or a desktop app): bring focus to flyout first,
    //    then send Escape only once the overflow flyout actually owns focus.
    if restore_foreground(flyout) {
        for _ in 0..5 {
            if foreground_is_overflow_flyout(flyout) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        if foreground_is_overflow_flyout(flyout) {
            send_keys(&[(VK_ESCAPE, false), (VK_ESCAPE, true)]);
            if wait_flyout_hidden(flyout, 15) {
                return;
            }
        }
    }

    if !crate::utils::is_window_visible(flyout) {
        return;
    }

    // 3. Fallback: toggle the native hidden-icons chevron via UI Automation.
    let wait_start = std::time::Instant::now();
    let guard = loop {
        if let Ok(g) = AUTOMATION_LOCK.try_lock() {
            break Some(g);
        }
        if wait_start.elapsed().as_millis() > 400 {
            break None;
        }
        std::thread::sleep(std::time::Duration::from_millis(15));
    };
    if let Some(_guard) = guard {
        if let (Ok(tray), Ok(auto)) = (find_window(c"Shell_TrayWnd"), automation()) {
            if let Some(button) = find_show_hidden_icons_button(&auto, tray) {
                if !crate::utils::is_window_visible(flyout) {
                    return;
                }
                if invoke_element(&button) && wait_flyout_hidden(flyout, 15) {
                    return;
                }
            }
        }
    }

    // 4. Hard guarantee: never leave the overflow window stuck visible on screen.
    if crate::utils::is_window_visible(flyout) {
        // SAFETY: `flyout` is a currently visible overflow window handle.
        unsafe {
            let _ = ShowWindow(flyout, SW_HIDE);
        }
        crate::diagnostics::log("tray: forced SW_HIDE on unfocused overflow flyout");
    }
}

pub fn open_native_tray(
    app: Option<AppHandle>,
    anchor: Option<(i32, i32)>,
    source_dock_label: Option<String>,
) {
    let _com = crate::utils::ComGuard::mta();

    crate::diagnostics::log(&format!("tray: open requested, anchor={anchor:?}, flyout_open={}", FLYOUT_OPEN.load(Ordering::SeqCst)));
    if let Some(flyout) = find_overflow_window().filter(|&w| crate::utils::is_window_visible(w)) {
        let close_open_count = OPEN_COUNT.load(Ordering::SeqCst);
        close_overflow_flyout(flyout);
        dismiss_taskbar_tooltips();
        leave_taskbar_focus(flyout, close_open_count);
        if is_current_open_session(close_open_count, OPEN_COUNT.load(Ordering::SeqCst)) {
            FLYOUT_OPEN.store(false, Ordering::SeqCst);
            let mut guard = ACTIVE_FLYOUT_ANCHOR.lock().unwrap_or_else(|e| e.into_inner());
            if clear_active_flyout_anchor_for_session(
                &mut guard,
                close_open_count,
                OPEN_COUNT.load(Ordering::SeqCst),
            ) {
                ACTIVE_FLYOUT_HWND.store(0, Ordering::SeqCst);
            }
            if let Some(ref a) = app {
                let _ = a.emit("tray-flyout-state", false);
            }
            release_held_dock_for_session(app.as_ref(), close_open_count);
        }
        return;
    }
    if OPENING.swap(true, Ordering::SeqCst) {
        crate::diagnostics::log("tray: another open is still running");
        return;
    }
    let mut opening = Some(OpeningFlag);
    let my_open_count = OPEN_COUNT.fetch_add(1, Ordering::SeqCst) + 1;
    let _reveal_cleanup = TempTrayRevealCleanup(my_open_count);
    let _anchor_cleanup = ActiveFlyoutAnchorCleanup(my_open_count);
    let _dock_hold_cleanup = DockTrayHoldCleanup {
        open_count: my_open_count,
        app: app.clone(),
    };
    let displaced = {
        let mut guard = HELD_DOCK_LABEL.lock().unwrap_or_else(|e| e.into_inner());
        record_held_dock(&mut guard, my_open_count, source_dock_label.clone())
    };
    if let Some(ref a) = app {
        if let Some(old_label) = displaced {
            let _ = a.emit_to(old_label.as_str(), "dock-tray-hold", false);
        }
        if let Some(ref lbl) = source_dock_label {
            let _ = a.emit_to(lbl.as_str(), "dock-tray-hold", true);
        }
    }
    let resolved_anchor = anchor.unwrap_or_else(|| {
        let mut c = POINT::default();
        // SAFETY: `&mut c` is a valid writable `POINT` out-parameter.
        unsafe {
            let _ = GetCursorPos(&mut c);
        }
        (c.x, c.y - 4)
    });
    let _ = crate::commands::dismiss_start_menu_if_open();
    // SAFETY: `GetForegroundWindow` is a stateless Win32 query.
    let previous = unsafe { GetForegroundWindow() };
    let usable = !previous.0.is_null()
        && !taskbar_has_focus()
        && find_overflow_window() != Some(previous)
        && !crate::commands::is_start_menu_window(previous);
    PREVIOUS_FOREGROUND.store(if usable { previous.0 as isize } else { 0 }, Ordering::SeqCst);

    let waiting = std::time::Instant::now();
    let _guard = loop {
        if let Ok(guard) = AUTOMATION_LOCK.try_lock() {
            break guard;
        }
        if waiting.elapsed().as_millis() > 2000 {
            crate::diagnostics::log("tray: another tray action is still running");
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    };
    if waiting.elapsed().as_millis() >= 20 {
        crate::diagnostics::log(&format!("tray: waited {}ms for another tray action to finish", waiting.elapsed().as_millis()));
    }

    let Ok(tray) = find_window(c"Shell_TrayWnd") else {
        crate::diagnostics::log("tray: Shell_TrayWnd not found");
        return;
    };

    let revealed_now = {
        let mut reveal = TEMP_TRAY_REVEAL.lock().unwrap_or_else(|e| e.into_inner());
        let tray_is_visible = crate::utils::is_window_visible(tray);
        // SAFETY: `tray` is the `Shell_TrayWnd` handle found above; `TempTrayRevealCleanup` restores `original_ex` on drop.
        let original_ex = unsafe { GetWindowLongA(tray, GWL_EXSTYLE) };
        if record_temp_tray_reveal(&mut reveal, tray.0 as isize, tray_is_visible, original_ex) {
            unsafe {
                SetWindowLongA(tray, GWL_EXSTYLE, original_ex | WS_EX_LAYERED.0 as i32);
                let _ = SetLayeredWindowAttributes(tray, windows::Win32::Foundation::COLORREF(0), 0, LWA_ALPHA);
                let _ = ShowWindow(tray, SW_SHOWNA);
            }
            true
        } else {
            false
        }
    };
    if revealed_now {
        std::thread::sleep(std::time::Duration::from_millis(50));
    }

    let mut opened = false;
    if let Ok(auto) = automation() {
        let button = find_show_hidden_icons_button(&auto, tray);
        if button.is_none() {
            crate::diagnostics::log("tray: hidden icons button not found in tray or children");
        }
        if let Some(button) = button {
            crate::diagnostics::log("tray: invoking hidden icons button via UIA");
            let (stop_tx, stop_rx) = std::sync::mpsc::channel();
            let placer = std::thread::spawn(move || {
                for _ in 0..200 {
                    if stop_rx.try_recv().is_ok() {
                        break;
                    }
                    if let Some(flyout) = find_overflow_window() {
                        if crate::utils::is_window_visible(flyout) {
                            place_flyout(flyout, Some(resolved_anchor));
                            break;
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_millis(1));
                }
            });

            if invoke_element(&button) {
                for _ in 0..60 {
                    if let Some(flyout) = find_overflow_window() {
                        if crate::utils::is_window_visible(flyout) {
                            place_flyout(flyout, Some(resolved_anchor));
                            opened = true;
                            break;
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_millis(2));
                }
            }
            let _ = stop_tx.send(());
            let _ = placer.join();
        }
    }

    if !opened {
        opened = open_with_shortcut(Some(resolved_anchor));
        crate::diagnostics::log(&format!("tray: open_with_shortcut opened={opened}"));
    }

    // Release UIA/automation lock before waiting for the user to close the flyout
    drop(_guard);

    if opened {
        if let Some(flyout) = find_overflow_window() {
            set_active_flyout_anchor(flyout, my_open_count, resolved_anchor);
        }
        FLYOUT_OPEN.store(true, Ordering::SeqCst);
        if let Some(ref a) = app {
            let _ = a.emit("tray-flyout-state", true);
        }
        crate::diagnostics::log("tray: flyout opened and placed");
        opening.take();
        std::thread::sleep(std::time::Duration::from_millis(150));
        let mut last_fg = String::new();
        for _ in 0..2400 {
            if !is_current_open_session(my_open_count, OPEN_COUNT.load(Ordering::SeqCst)) {
                break;
            }
            let fg = foreground_description();
            if fg != last_fg {
                crate::diagnostics::log(&format!("tray: flyout open, foreground is now {fg}"));
                last_fg = fg;
            }
            match find_overflow_window().filter(|&w| crate::utils::is_window_visible(w)) {
                Some(flyout) => {
                    if ACTIVE_FLYOUT_HWND.load(Ordering::Relaxed) != flyout.0 as isize {
                        set_active_flyout_anchor(flyout, my_open_count, resolved_anchor);
                    }
                    reanchor_flyout_if_drifted(flyout);
                    if foreground_is_overflow_flyout(flyout) && !visible_win32_menu_exists() {
                        // SAFETY: `flyout` is the visible Explorer overflow window; keeps it above Fern's topmost dock.
                        unsafe {
                            let _ = SetWindowPos(
                                flyout,
                                Some(HWND_TOPMOST),
                                0,
                                0,
                                0,
                                0,
                                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                            );
                        }
                    }
                }
                None => {
                    // Confirm closure across a brief 2x30ms window so a 1-frame Explorer XAML
                    // rebuild on NIM_DELETE does not prematurely tear down the session.
                    let mut reappeared = false;
                    for _ in 0..2 {
                        std::thread::sleep(std::time::Duration::from_millis(30));
                        if !is_current_open_session(my_open_count, OPEN_COUNT.load(Ordering::SeqCst)) {
                            break;
                        }
                        if let Some(flyout) = find_overflow_window().filter(|&w| crate::utils::is_window_visible(w)) {
                            if ACTIVE_FLYOUT_HWND.load(Ordering::Relaxed) != flyout.0 as isize {
                                set_active_flyout_anchor(flyout, my_open_count, resolved_anchor);
                            }
                            reanchor_flyout_if_drifted(flyout);
                            reappeared = true;
                            break;
                        }
                    }
                    if !reappeared {
                        crate::diagnostics::log("tray: flyout closed");
                        break;
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        if is_current_open_session(my_open_count, OPEN_COUNT.load(Ordering::SeqCst)) {
            FLYOUT_OPEN.store(false, Ordering::SeqCst);
            if let Some(ref a) = app {
                let _ = a.emit("tray-flyout-state", false);
            }
            release_held_dock_for_session(app.as_ref(), my_open_count);
            dismiss_taskbar_tooltips();
            if let Some(flyout) = find_overflow_window() {
                leave_taskbar_focus(flyout, my_open_count);
            }
        }
    }
}

pub fn schedule_taskbar_layout_refresh() {
    static SCHEDULED: AtomicBool = AtomicBool::new(false);
    struct ScheduledReset;
    impl Drop for ScheduledReset {
        fn drop(&mut self) {
            SCHEDULED.store(false, Ordering::SeqCst);
        }
    }
    if SCHEDULED.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(|| {
        let _reset = ScheduledReset;
        std::thread::sleep(std::time::Duration::from_millis(2500));
        if FLYOUT_OPEN.load(Ordering::SeqCst) || crate::state::SHUTTING_DOWN.load(Ordering::SeqCst) {
            return;
        }
        let Ok(_guard) = AUTOMATION_LOCK.try_lock() else { return };
        if !crate::state::NATIVE_TASKBAR_HIDDEN.swap(false, Ordering::SeqCst) {
            return;
        }

        let taskbars = all_taskbars();
        // SAFETY: Briefly reveals each Explorer taskbar invisibly (alpha 0) to trigger layout refresh, then restores `ex`.
        let originals: Vec<(HWND, i32)> = taskbars
            .iter()
            .map(|&hwnd| (hwnd, unsafe { GetWindowLongA(hwnd, GWL_EXSTYLE) }))
            .collect();
        for &(hwnd, ex) in &originals {
            // SAFETY: `hwnd` is an Explorer taskbar handle from `all_taskbars`; makes it layered alpha-0 and shows it without activation.
            unsafe {
                SetWindowLongA(hwnd, GWL_EXSTYLE, ex | WS_EX_LAYERED.0 as i32);
                let _ = SetLayeredWindowAttributes(hwnd, windows::Win32::Foundation::COLORREF(0), 0, LWA_ALPHA);
                let _ = ShowWindow(hwnd, SW_SHOWNA);
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
        let shutting_down = crate::state::SHUTTING_DOWN.load(Ordering::SeqCst);
        for &(hwnd, ex) in &originals {
            // SAFETY: `hwnd` is an Explorer taskbar handle whose original extended style `ex` is restored after hiding.
            unsafe {
                if !shutting_down {
                    let _ = ShowWindow(hwnd, SW_HIDE);
                }
                SetWindowLongA(hwnd, GWL_EXSTYLE, ex);
                if shutting_down {
                    let _ = SetLayeredWindowAttributes(hwnd, windows::Win32::Foundation::COLORREF(0), 255, LWA_ALPHA);
                }
            }
        }
        if shutting_down {
            return;
        }
        crate::utils::set_taskbar_visibility(false, false);
        crate::state::NATIVE_TASKBAR_HIDDEN.store(true, Ordering::SeqCst);
    });
}
