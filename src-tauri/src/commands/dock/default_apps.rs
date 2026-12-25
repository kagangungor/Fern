//! The file manager and terminal picked in Settings, for people who don't use the ones Windows comes with.

use std::path::Path;

#[derive(serde::Serialize, Clone, Debug, PartialEq, Eq)]
pub struct AppChoice {
    name: &'static str,
    path: String,
}

#[derive(serde::Serialize)]
pub struct DefaultAppChoices {
    file_managers: Vec<AppChoice>,
    terminals: Vec<AppChoice>,
}

/// Where each program installs itself; the first place that has it counts.
const FILE_MANAGERS: &[(&str, &[&str])] = &[
    ("Files", &[r"%LOCALAPPDATA%\Microsoft\WindowsApps\files-stable.exe"]),
    ("OneCommander", &[r"%ProgramFiles%\OneCommander\OneCommander.exe", r"%ProgramFiles(x86)%\OneCommander\OneCommander.exe"]),
    ("Directory Opus", &[r"%ProgramFiles%\GPSoftware\Directory Opus\dopus.exe"]),
    ("Total Commander", &[r"%ProgramFiles%\totalcmd\TOTALCMD64.EXE", r"C:\totalcmd\TOTALCMD64.EXE"]),
    ("Double Commander", &[r"%ProgramFiles%\Double Commander\doublecmd.exe"]),
    ("XYplorer", &[r"%ProgramFiles%\XYplorer\XYplorer.exe", r"%ProgramFiles(x86)%\XYplorer\XYplorer.exe"]),
    ("FreeCommander", &[r"%ProgramFiles%\FreeCommander XE\FreeCommander.exe", r"%ProgramFiles(x86)%\FreeCommander XE\FreeCommander.exe"]),
    ("RustyFiles", &[r"%LOCALAPPDATA%\rustyfiles\current\rustyfiles.exe"]),
];

const TERMINALS: &[(&str, &[&str])] = &[
    ("Windows PowerShell", &[r"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"]),
    ("PowerShell 7", &[r"%ProgramFiles%\PowerShell\7\pwsh.exe", r"%LOCALAPPDATA%\Microsoft\WindowsApps\pwsh.exe"]),
    ("Command Prompt", &[r"%SystemRoot%\System32\cmd.exe"]),
    ("Git Bash", &[r"%ProgramFiles%\Git\git-bash.exe", r"%LOCALAPPDATA%\Programs\Git\git-bash.exe"]),
    ("Alacritty", &[r"%ProgramFiles%\Alacritty\alacritty.exe"]),
    ("WezTerm", &[r"%ProgramFiles%\WezTerm\wezterm-gui.exe"]),
    ("Tabby", &[r"%LOCALAPPDATA%\Programs\Tabby\Tabby.exe", r"%ProgramFiles%\Tabby\Tabby.exe"]),
    ("Warp", &[r"%LOCALAPPDATA%\Programs\Warp\warp.exe", r"%ProgramFiles%\Warp\warp.exe"]),
];

/// Store apps are started through a link that can't be followed like a file, so only the link is checked.
fn present(path: &str) -> bool {
    Path::new(path).symlink_metadata().is_ok()
}

fn expand(path: &str, var: impl Fn(&str) -> Option<String>) -> Option<String> {
    let Some(rest) = path.strip_prefix('%') else { return Some(path.to_string()) };
    let (name, rest) = rest.split_once('%')?;
    Some(format!("{}{rest}", var(name)?))
}

fn installed(
    known: &[(&'static str, &[&str])],
    var: impl Fn(&str) -> Option<String>,
    present: impl Fn(&str) -> bool,
) -> Vec<AppChoice> {
    known
        .iter()
        .filter_map(|(name, places)| {
            let path = places.iter().filter_map(|p| expand(p, &var)).find(|p| present(p))?;
            Some(AppChoice { name, path })
        })
        .collect()
}

#[tauri::command]
pub async fn get_default_app_choices() -> DefaultAppChoices {
    let find = |known| installed(known, |name| std::env::var(name).ok(), present);
    DefaultAppChoices { file_managers: find(FILE_MANAGERS), terminals: find(TERMINALS) }
}

/// The program saved in a setting, or `None` for the default and for one that has been uninstalled.
fn picked(saved: Option<String>, present: impl Fn(&str) -> bool) -> Option<String> {
    saved.filter(|path| Path::new(path).is_absolute() && present(path))
}

pub(super) fn file_manager(app: &tauri::AppHandle) -> Option<String> {
    picked(crate::utils::get_setting_str(app, "fern-file-manager"), present)
}

/// Whether the chosen file manager accepts `shell:RecycleBinFolder` as a command-line argument.
pub(super) fn supports_recycle_bin_uri(program: &str) -> bool {
    let name = Path::new(program)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    matches!(name.as_str(), "explorer" | "files" | "files-stable" | "files-preview" | "files-dev")
}

/// The arguments that show `target` selected in its folder, or only the folder where the program has no known way to
/// select a file.
pub(super) fn show_in_folder_args(program: &str, target: &str) -> String {
    let target = target.replace('"', "");
    let name = Path::new(program).file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_ascii_lowercase();
    match name.as_str() {
        "files" | "files-stable" | "files-preview" | "files-dev" => format!("-select \"{target}\""),
        "rustyfiles" => format!("/select,\"{target}\""),
        "totalcmd" | "totalcmd64" | "doublecmd" => format!("\"{target}\""),
        _ => match Path::new(&target).parent().and_then(|p| p.to_str()) {
            // A drive's own backslash would escape the closing quote
            Some(folder) if folder.ends_with('\\') => folder.to_string(),
            Some(folder) => format!("\"{folder}\""),
            None => target,
        },
    }
}

/// Without a pick this is Windows Terminal, or `None` where it isn't installed.
pub(super) fn terminal(app: &tauri::AppHandle) -> Option<String> {
    picked(crate::utils::get_setting_str(app, "fern-terminal"), present).or_else(|| {
        expand(r"%LOCALAPPDATA%\Microsoft\WindowsApps\wt.exe", |name| std::env::var(name).ok()).filter(|p| present(p))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_what_is_installed_from_the_first_place_that_has_it() {
        let var = |name: &str| (name != "missing").then(|| format!(r"X:\{name}"));
        let known: &[(&'static str, &[&str])] = &[
            ("A", &[r"%one%\a.exe", r"%two%\a.exe"]),
            ("B", &[r"%one%\b.exe"]),
            ("C", &[r"%missing%\c.exe", r"C:\c\c.exe"]),
        ];
        let found = installed(known, var, |p| p != r"X:\one\a.exe" && p != r"X:\one\b.exe");
        assert_eq!(
            found,
            vec![
                AppChoice { name: "A", path: r"X:\two\a.exe".into() },
                AppChoice { name: "C", path: r"C:\c\c.exe".into() },
            ]
        );
    }

    #[test]
    fn a_saved_program_counts_only_while_it_is_there() {
        let saved = |s: &str| Some(s.to_string());
        assert_eq!(picked(saved(r"C:\x\a.exe"), |_| true), saved(r"C:\x\a.exe"));
        assert_eq!(picked(saved(r"C:\x\a.exe"), |_| false), None);
        assert_eq!(picked(saved("default"), |_| true), None);
        assert_eq!(picked(saved("cmd.exe"), |_| true), None);
        assert_eq!(picked(None, |_| true), None);
    }

    #[test]
    fn selects_the_file_where_the_program_can_and_opens_its_folder_elsewhere() {
        let target = r"C:\a b\x.exe";
        assert_eq!(show_in_folder_args(r"C:\w\files-stable.exe", target), r#"-select "C:\a b\x.exe""#);
        assert_eq!(show_in_folder_args(r"C:\w\RustyFiles.exe", target), r#"/select,"C:\a b\x.exe""#);
        assert_eq!(show_in_folder_args(r"C:\w\TOTALCMD64.EXE", target), r#""C:\a b\x.exe""#);
        assert_eq!(show_in_folder_args(r"C:\w\other.exe", target), r#""C:\a b""#);
        assert_eq!(show_in_folder_args(r"C:\w\other.exe", r"D:\x.exe"), r"D:\");
    }

    #[test]
    fn only_file_managers_that_understand_shell_uris_open_the_recycle_bin() {
        assert!(supports_recycle_bin_uri(r"C:\w\files-stable.exe"));
        assert!(supports_recycle_bin_uri(r"C:\Windows\explorer.exe"));
        assert!(!supports_recycle_bin_uri(r"C:\Program Files\totalcmd\TOTALCMD64.EXE"));
        assert!(!supports_recycle_bin_uri(r"C:\Program Files\OneCommander\OneCommander.exe"));
    }

    #[test]
    fn windows_own_terminals_are_always_offered() {
        let names: Vec<_> = tauri::async_runtime::block_on(get_default_app_choices()).terminals.iter().map(|t| t.name).collect();
        assert!(names.contains(&"Windows PowerShell") && names.contains(&"Command Prompt"), "{names:?}");
    }
}
