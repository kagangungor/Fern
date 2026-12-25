//! The Windows tools in the Start button's right-click menu (see `startMenu.ts`).

use windows::core::PCWSTR;
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

use super::actions::take_foreground;
use super::default_apps::{file_manager, terminal};
use crate::quick_search::system_tools::{get_system_tools, SystemToolEntry};

#[derive(Debug, PartialEq, Eq)]
pub(super) struct Launch {
    pub file: String,
    pub args: Option<String>,
    pub elevate: bool,
}

/// What an item of the menu opens, or `None` for anything that isn't one.
fn launch_for(
    id: &str,
    tools: &[SystemToolEntry],
    terminal: Option<&str>,
    file_manager: Option<&str>,
) -> Option<Launch> {
    let open = |file: &str| Some(Launch { file: file.to_string(), args: None, elevate: false });
    match id {
        "apps" => open("ms-settings:appsfeatures"),
        "system" => open("ms-settings:about"),
        "powersettings" => open("ms-settings:powersleep"),
        "winsettings" => open("ms-settings:"),
        "explorer" => open(file_manager.unwrap_or("explorer.exe")),
        // The shell's own Run dialog
        "run" => open("shell:::{2559a1f3-21d7-11d4-bdaf-00c04f60b9f0}"),
        "terminal" | "terminaladmin" => Some(Launch {
            file: terminal.unwrap_or("powershell.exe").to_string(),
            args: None,
            elevate: id == "terminaladmin",
        }),
        "devmgmt" | "ncpa" | "diskmgmt" | "compmgmt" | "eventvwr" | "services" | "control" => tools
            .iter()
            .find(|tool| tool.id == id)
            .map(|tool| Launch { file: tool.path.clone(), args: tool.args.clone(), elevate: false }),
        _ => None,
    }
}

pub(super) fn start(launch: &Launch) {
    const SE_ERR_ACCESSDENIED: usize = 5;
    let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let verb = wide(if launch.elevate { "runas" } else { "open" });
    let file = wide(&launch.file);
    let args = launch.args.as_deref().map(wide);
    let home = std::env::var("USERPROFILE").ok().map(|dir| wide(&dir));
    let ptr = |s: &Option<Vec<u16>>| s.as_ref().map_or(PCWSTR::null(), |s| PCWSTR(s.as_ptr()));
    let _com = crate::utils::ComGuard::sta();
    // SAFETY: Every pointer is a NUL-terminated UTF-16 buffer that outlives the call, or null.
    let code = unsafe {
        ShellExecuteW(None, PCWSTR(verb.as_ptr()), PCWSTR(file.as_ptr()), ptr(&args), ptr(&home), SW_SHOWNORMAL)
    }
    .0 as usize;
    // Saying no to the administrator prompt also ends up here
    if code <= 32 && !(launch.elevate && code == SE_ERR_ACCESSDENIED) {
        crate::diagnostics::log(&format!("start menu: could not open '{}' (error {code})", launch.file));
    }
}

#[tauri::command]
pub async fn open_start_tool(app: tauri::AppHandle, window: tauri::Window, id: String) {
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let (terminal, file_manager) = (terminal(&app), file_manager(&app));
        let Some(launch) = launch_for(&id, &get_system_tools(), terminal.as_deref(), file_manager.as_deref()) else {
            return;
        };
        crate::commands::dismiss_start_menu_if_open();
        take_foreground(&window);
        start(&launch);
    })
    .await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_only_the_tools_of_the_menu() {
        let tools = get_system_tools();
        for id in [
            "apps", "system", "powersettings", "devmgmt", "ncpa", "diskmgmt", "compmgmt", "eventvwr", "services",
            "control", "terminal", "terminaladmin", "winsettings", "explorer", "run",
        ] {
            assert!(launch_for(id, &tools, None, None).is_some(), "{id}");
        }
        for id in ["", "regedit", "cmd.exe", r"C:\Windows\System32\cmd.exe", "power", "taskmgr"] {
            assert_eq!(launch_for(id, &tools, None, None), None, "{id}");
        }
    }

    #[test]
    fn only_the_administrator_terminal_is_elevated_and_powershell_stands_in_for_a_missing_terminal() {
        let wt = Some(r"C:\Users\x\wt.exe");
        let launch = |id, wt| launch_for(id, &[], wt, None).unwrap();
        assert_eq!(launch("terminal", wt), Launch { file: r"C:\Users\x\wt.exe".into(), args: None, elevate: false });
        assert!(launch("terminaladmin", wt).elevate);
        assert_eq!(launch("terminal", None).file, "powershell.exe");
        assert!(!launch("explorer", None).elevate);
    }

    #[test]
    fn file_explorer_gives_way_to_the_picked_file_manager() {
        let launch = |picked| launch_for("explorer", &[], None, picked).unwrap().file;
        assert_eq!(launch(None), "explorer.exe");
        assert_eq!(launch(Some(r"C:\x\files.exe")), r"C:\x\files.exe");
    }
}
