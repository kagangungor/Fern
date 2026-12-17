mod close_window_tests {
    use super::super::lifecycle::process_outranks_us;

    #[test]
    fn our_own_process_does_not_outrank_us() {
        assert!(!process_outranks_us(std::process::id()));
    }

    #[test]
    fn a_process_that_cannot_be_opened_is_not_treated_as_elevated() {
        assert!(!process_outranks_us(0));
    }
}

mod start_menu_tests {
    use super::super::start_menu::is_start_menu_exe;

    #[test]
    fn recognizes_start_and_search_hosts_by_executable() {
        assert!(is_start_menu_exe(r"C:\Windows\SystemApps\Microsoft.Windows.StartMenuExperienceHost_cw5n1h2txyewy\StartMenuExperienceHost.exe"));
        assert!(is_start_menu_exe(r"C:\Windows\SystemApps\MicrosoftWindows.Client.CBS_cw5n1h2txyewy\SearchHost.exe"));
        assert!(is_start_menu_exe(r"C:\Windows\SystemApps\Microsoft.Windows.Search_cw5n1h2txyewy\SearchApp.exe"));
        assert!(!is_start_menu_exe(r"C:\Windows\explorer.exe"));
        assert!(!is_start_menu_exe(r"C:\Windows\System32\Taskmgr.exe"));
    }

    #[test]
    fn focus_click_minimizes_active_window_including_after_start_dismissal() {
        use super::super::start_menu::should_minimize_on_focus_click;

        // Normal click on currently foreground window -> minimize.
        assert!(should_minimize_on_focus_click(100, 100, 100, false, false, false, Some(100)));
        // Owned popup/dialog in front -> minimize owner.
        assert!(should_minimize_on_focus_click(100, 101, 100, false, false, false, Some(101)));
        // Normal click on background window -> focus (do not minimize).
        assert!(!should_minimize_on_focus_click(200, 100, 100, false, false, false, Some(100)));
        // Dock has foreground -> fall back to last_focused.
        assert!(should_minimize_on_focus_click(100, 50, 50, true, false, false, Some(100)));
        assert!(!should_minimize_on_focus_click(200, 50, 50, true, false, false, Some(100)));
        // Start dismissed and Windows already restored foreground to target -> minimize.
        assert!(should_minimize_on_focus_click(100, 100, 100, false, true, false, Some(100)));
        // Start dismissed, foreground briefly null or shell/start -> use clean last_focused.
        assert!(should_minimize_on_focus_click(100, 0, 0, false, true, false, Some(100)));
        assert!(should_minimize_on_focus_click(100, 999, 999, false, true, true, Some(100)));
        assert!(!should_minimize_on_focus_click(200, 999, 999, false, true, true, Some(100)));
        // Start dismissed, user was on another window before Start -> focus target, do not minimize.
        assert!(!should_minimize_on_focus_click(200, 100, 100, false, true, false, Some(100)));
    }
}
