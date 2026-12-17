mod pwa_icon_tests {
    use super::super::pwa::*;
    use crate::state::INSTALLED_APPS_CACHE;
    use crate::types::AppInfo;
    use crate::commands::dock::{is_pwa_shortcut_for, pwa_launch_target};

    #[test]
    fn aumid_detection() {
        assert!(is_aumid_path("4DF9E0F8.Netflix_mcm4njqhnhss8!Netflix.App"));
        assert!(is_aumid_path("Microsoft.VisualStudioCode"));
        assert!(is_aumid_path("shell:AppsFolder\\4DF9E0F8.Netflix_mcm4njqhnhss8!Netflix.App"));
        assert!(is_aumid_path("{6D809377-6AF0-444B-8957-A3773F02200E}\\Blender Foundation\\Blender 4.5\\blender.exe"));
        assert!(is_aumid_path("{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\compmgmt.msc"));
        assert!(is_aumid_path("::{4234D49B-0245-4DF3-B780-3893943456E1}\\Microsoft.Getstarted_8wekyb3d8bbwe!App"));
        assert!(is_aumid_path("c:.users.user.appdata.local.capcut.apps.9.7.0.4153.capcut.exe"));
        assert!(!is_aumid_path("C:\\Windows\\explorer.exe"));
        assert!(!is_aumid_path("msedge.exe"));
        assert!(!is_aumid_path("msedge"));
        assert!(!is_aumid_path(""));

        assert_eq!(
            shell_parsing_name_for_aumid("::{4234D49B-0245-4DF3-B780-3893943456E1}\\Microsoft.Getstarted_8wekyb3d8bbwe!App"),
            "::{4234D49B-0245-4DF3-B780-3893943456E1}\\Microsoft.Getstarted_8wekyb3d8bbwe!App"
        );
        assert_eq!(
            shell_parsing_name_for_aumid("shell:AppsFolder\\4DF9E0F8.Netflix_mcm4njqhnhss8!Netflix.App"),
            "shell:AppsFolder\\4DF9E0F8.Netflix_mcm4njqhnhss8!Netflix.App"
        );
        assert_eq!(
            shell_parsing_name_for_aumid("{6D809377-6AF0-444B-8957-A3773F02200E}\\Blender Foundation\\Blender 4.5\\blender.exe"),
            "shell:AppsFolder\\{6D809377-6AF0-444B-8957-A3773F02200E}\\Blender Foundation\\Blender 4.5\\blender.exe"
        );
        assert_eq!(
            shell_parsing_name_for_aumid("4DF9E0F8.Netflix_mcm4njqhnhss8!Netflix.App"),
            "shell:AppsFolder\\4DF9E0F8.Netflix_mcm4njqhnhss8!Netflix.App"
        );
        assert_eq!(
            shell_parsing_name_for_aumid("c:.users.user.appdata.local.capcut.apps.9.7.0.4153.capcut.exe"),
            "shell:AppsFolder\\c:.users.user.appdata.local.capcut.apps.9.7.0.4153.capcut.exe"
        );
    }

    #[test]
    fn url_shortcut_icon_parsing_and_legacy_pwa_repair() {
        let ini = "[InternetShortcut]\r\nURL=https://example.com\r\nIconIndex=2\r\nIconFile=C:\\Icons\\app.ico\r\n";
        assert_eq!(
            parse_url_shortcut_icon(ini),
            Some(("C:\\Icons\\app.ico".to_string(), 2))
        );
        assert_eq!(
            repair_legacy_pwa_path("C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe", Some("--app-id=xyz123")).as_deref(),
            Some("shell:AppsFolder\\MSEdge._crx_xyz123")
        );
        assert_eq!(
            repair_legacy_pwa_path("shell:AppsFolder\\Chrome._crx_abc", Some("--app-id=abc")),
            None
        );
    }

    #[test]
    fn command_line_arg_parsing() {
        let args = "--profile-directory=\"Profile 1\" --app-id=abcdef --ip-aumid=Package_Pub!App";
        assert_eq!(extract_arg(args, "--app-id="), Some("abcdef".into()));
        assert_eq!(extract_arg(args, "--profile-directory="), Some("Profile 1".into()));
        assert_eq!(extract_arg(args, "--ip-aumid="), Some("Package_Pub!App".into()));
        assert_eq!(extract_arg(args, "--missing="), None);
        assert_eq!(extract_arg("shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", "shell:AppsFolder\\"), Some("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App".into()));
    }

    #[test]
    fn package_family_from_paths() {
        assert_eq!(
            package_family_from_windows_apps_path("C:\\Program Files\\WindowsApps\\5319275A.WhatsAppDesktop_2.2634.101.0_x64__cv1g1gvanyjgm\\WhatsApp.Root.exe").as_deref(),
            Some("5319275A.WhatsAppDesktop_cv1g1gvanyjgm")
        );
        assert_eq!(package_family_from_windows_apps_path("C:\\Windows\\explorer.exe"), None);
        assert_eq!(package_family_from_windows_apps_path("C:\\Program Files\\App\\app.exe"), None);
    }

    #[test]
    fn browser_web_app_ids_from_aumids() {
        assert_eq!(browser_web_app_id_from_aumid("Chrome.edhbnieanoeijlkpgkminebadpibapgm").as_deref(), Some("edhbnieanoeijlkpgkminebadpibapgm"));
        assert_eq!(browser_web_app_id_from_aumid("Chrome._crx_edhbnieanoeijlkpgkminebadpibapgm").as_deref(), Some("edhbnieanoeijlkpgkminebadpibapgm"));
        assert_eq!(browser_web_app_id_from_aumid("4DF9E0F8.Netflix_mcm4njqhnhss8!Netflix.App"), None);
        assert_eq!(browser_web_app_id_from_aumid("MSEdge"), None);
    }

    #[test]
    fn browser_pwa_aumid_detection() {
        assert!(is_browser_pwa_aumid("Chrome.edhbnieanoeijlkpgkminebadpibapgm"));
        assert!(is_browser_pwa_aumid("Brave._crx_edhbnieanoeijlkpgkminebadpibapgm"));
        assert!(is_browser_pwa_aumid("Brave._crx_agimnkijcamfeangaknmldooml"));
        assert!(is_browser_pwa_aumid("4DF9E0F8.Netflix_mcm4njqhnhss8!Netflix.App"));
        assert!(!is_browser_pwa_aumid("MSEdge"));
        assert!(!is_browser_pwa_aumid("Chrome"));
        assert!(!is_browser_pwa_aumid("Brave"));
    }

    #[test]
    fn image_size_scoring_prefers_larger_dimensions() {
        use std::path::Path;
        assert!(image_size_score(Path::new("C:\\x\\Icons\\256.png")) > image_size_score(Path::new("C:\\x\\Icons\\64.png")));
        assert!(image_size_score(Path::new("C:\\x\\512x512.png")) > image_size_score(Path::new("C:\\x\\192x192.png")));
        assert_eq!(image_size_score(Path::new("C:\\x\\icon.png")), 0);
    }

    #[test]
    fn pwa_shortcut_matching() {
        let app = AppInfo {
            name: "YouTube".into(),
            path: "C:\\Users\\x\\Start Menu\\Programs\\YouTube.lnk".into(),
            icon: None,
            is_running: false,
            hwnd: None,
            executable: Some("brave.exe".into()),
            all_hwnds: None,
            args: None,
            aliases: None,
        };
        assert!(is_pwa_shortcut_for(&app, "youtube", "brave.exe"));
        assert!(is_pwa_shortcut_for(&app, "YouTube", "BRAVE.EXE"));
        assert!(!is_pwa_shortcut_for(&app, "YouTube", "msedge.exe"));
        assert!(!is_pwa_shortcut_for(&app, "YouTube Music", "brave.exe"));
    }

    #[test]
    fn pwa_launch_target_resolution() {
        // Non-browser paths and missing titles don't resolve.
        assert_eq!(pwa_launch_target("C:\\Windows\\notepad.exe", Some("Notepad")), None);
        assert_eq!(pwa_launch_target("C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe", None), None);
        assert_eq!(pwa_launch_target("C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe", Some("   ")), None);

        // With the cache filled, a running PWA resolves to its shortcut, a same-titled app in another browser doesn't.
        let _ = INSTALLED_APPS_CACHE.set(std::sync::Mutex::new(vec![
            AppInfo {
                name: "YouTube".into(),
                path: "C:\\Start Menu\\YouTube.lnk".into(),
                icon: None,
                is_running: false,
                hwnd: None,
                executable: Some("brave.exe".into()),
                all_hwnds: None,
                args: None,
                aliases: None,
            },
            AppInfo {
                name: "Netflix".into(),
                path: "C:\\Start Menu\\Netflix.lnk".into(),
                icon: None,
                is_running: false,
                hwnd: None,
                executable: Some("msedge.exe".into()),
                all_hwnds: None,
                args: None,
                aliases: None,
            },
        ]));
        assert_eq!(
            pwa_launch_target("C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe", Some("YouTube")),
            Some("C:\\Start Menu\\YouTube.lnk".into())
        );
        assert_eq!(
            pwa_launch_target("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", Some("YouTube")),
            None
        );
        assert_eq!(
            pwa_launch_target("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", Some("Netflix")),
            Some("C:\\Start Menu\\Netflix.lnk".into())
        );
    }
}

mod tests {
    use super::super::process::{
        clear_failed_icon_logs, get_cache_key, is_application_frame_host, record_failed_icon_once,
        should_try_hwnd_exe_fallback,
    };
    use super::super::pwa::is_browser_host_process;

    #[test]
    fn browser_proxy_hosts_use_name_scoped_cache_keys() {
        let chrome_proxy = r"C:\Program Files\Google\Chrome\Application\chrome_proxy.exe";
        let edge_proxy = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge_proxy.exe";
        assert!(is_browser_host_process(chrome_proxy));
        assert!(is_browser_host_process(edge_proxy));
        assert_eq!(
            get_cache_key(chrome_proxy, Some("YouTube")),
            format!("{chrome_proxy}:youtube")
        );
        assert_eq!(
            get_cache_key(edge_proxy, Some("Outlook")),
            format!("{edge_proxy}:outlook")
        );
    }

    #[test]
    fn detects_application_frame_host_and_hwnd_fallback_candidates() {
        assert!(is_application_frame_host(r"C:\Windows\System32\ApplicationFrameHost.exe"));
        assert!(is_application_frame_host("applicationframehost.exe"));
        assert!(!is_application_frame_host(r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe"));

        assert!(should_try_hwnd_exe_fallback(r"C:\Windows\System32\ApplicationFrameHost.exe"));
        assert!(should_try_hwnd_exe_fallback(r"shell:AppsFolder\Brave.1234"));
        assert!(should_try_hwnd_exe_fallback("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"));
        assert!(should_try_hwnd_exe_fallback(r"C:\nonexistent-path-for-icon-test\missing.exe"));
    }

    #[test]
    fn failed_icon_log_deduplicates_per_key_until_cleared() {
        let key = "test:failed-icon-dedup-key";
        clear_failed_icon_logs();
        assert!(record_failed_icon_once(key));
        assert!(!record_failed_icon_once(key));
        clear_failed_icon_logs();
        assert!(record_failed_icon_once(key));
        clear_failed_icon_logs();
    }
}
