//! The list Windows' taskbar adds to an app's right-click menu: its tasks, the categories it wrote itself, and the
//! files pinned to it or opened with it lately. Read-only, Windows' own files are never written.
//!
//! The file formats and the naming of the files are adapted from rustyfiles (https://github.com/gelenmedya/rustyfiles),
//! MIT, see LICENSE-rustyfiles in this folder.

mod app_id;
mod automatic;
mod custom;
mod link;

use std::path::{Path, PathBuf};

use automatic::AutomaticList;
use custom::Kind;

pub use link::{open, shortcut_app_id, JumpTarget};

pub const EXPLORER_ID: &str = "Microsoft.Windows.Explorer";
const MAX_ITEMS: usize = 10;
const MAX_FILE_SIZE: u64 = 16 * 1024 * 1024;

#[derive(serde::Serialize, Clone, Debug)]
pub struct JumpItem {
    title: String,
    icon: Option<String>,
    target: JumpTarget,
}

#[derive(serde::Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SectionKind {
    Pinned,
    /// A category of the app's own, the only kind with a title.
    Category,
    Recent,
    Frequent,
    Tasks,
}

#[derive(serde::Serialize, Clone, Debug)]
pub struct JumpSection {
    kind: SectionKind,
    title: Option<String>,
    items: Vec<JumpItem>,
}

#[derive(Clone, Copy, Debug)]
pub struct Parts {
    pub tasks: bool,
    /// Everything that isn't a task.
    pub recent: bool,
}

/// How Windows may know an app, the surest first: ids it states itself, then its program.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Identity {
    pub ids: Vec<String>,
    pub exe: Option<PathBuf>,
}

impl Identity {
    fn candidates(&self) -> Vec<String> {
        let mut all = self.ids.clone();
        all.extend(self.exe.iter().flat_map(|exe| app_id::for_program(exe)));
        all
    }

    /// Whether a program is this app's. One of a Store app counts by its package.
    fn is_program(&self, exe: &str) -> bool {
        let package = crate::commands::package_family_from_windows_apps_path(exe);
        self.exe.as_ref().is_some_and(|own| own.to_string_lossy().eq_ignore_ascii_case(exe))
            || package.is_some_and(|p| self.ids.iter().any(|id| id.split('!').next() == Some(p.as_str())))
    }
}

fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

fn utf16(b: &[u8]) -> String {
    let units: Vec<u16> = b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    String::from_utf16_lossy(&units)
}

/// Explorer rewrites these files in place, so one that doesn't parse gets a second look.
fn read_file(path: &Path, whole: impl Fn(&[u8]) -> bool) -> Option<Vec<u8>> {
    if std::fs::metadata(path).ok()?.len() > MAX_FILE_SIZE {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    if whole(&bytes) {
        return Some(bytes);
    }
    std::thread::sleep(std::time::Duration::from_millis(15));
    std::fs::read(path).ok()
}

/// Settings › Personalization › Start › "Show recently opened items in Start, Jump Lists and File Explorer".
fn recent_items_tracked() -> bool {
    crate::utils::hkcu_dword(
        windows::core::w!("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced"),
        windows::core::w!("Start_TrackDocs"),
    ) != Some(0)
}

/// The app's list in the order of Windows' taskbar. Reads files and asks the shell for icons: not for the main thread,
/// and COM has to be ready.
pub fn read(app: &Identity, parts: Parts) -> Vec<JumpSection> {
    let Some(dir) = std::env::var_os("APPDATA").map(|dir| Path::new(&dir).join(r"Microsoft\Windows\Recent")) else {
        return Vec::new();
    };
    read_from(&dir, app, parts, recent_items_tracked())
}

fn read_from(dir: &Path, app: &Identity, parts: Parts, tracked: bool) -> Vec<JumpSection> {
    let found = app.candidates().into_iter().find_map(|id| {
        let stem = app_id::file_stem(&id);
        let automatic = read_file(
            &dir.join("AutomaticDestinations").join(format!("{stem}.automaticDestinations-ms")),
            |b| AutomaticList::parse(b).is_some(),
        );
        let custom = read_file(
            &dir.join("CustomDestinations").join(format!("{stem}.customDestinations-ms")),
            |b| custom::parse(b).complete,
        );
        (automatic.is_some() || custom.is_some()).then_some((id, automatic, custom))
    });
    let Some((id, automatic, custom)) = found else { return Vec::new() };

    let custom = custom.map(|b| custom::parse(&b)).unwrap_or_default();
    let mut automatic = automatic.as_deref().and_then(AutomaticList::parse);
    let shell = link::Shell::default();
    let mut sections = Vec::new();
    let mut add = |kind: SectionKind, title: Option<String>, links: Vec<Vec<u8>>| {
        let items = shell.items(links, MAX_ITEMS);
        if !items.is_empty() {
            sections.push(JumpSection { kind, title, items });
        }
    };

    if parts.recent {
        if let Some(list) = automatic.as_mut() {
            let pinned = list.pinned();
            add(SectionKind::Pinned, None, pinned.iter().filter_map(|e| list.link(e)).collect());
        }
    }
    if parts.recent && tracked {
        for category in &custom.categories {
            if let Kind::Named(name) = &category.kind {
                add(SectionKind::Category, Some(link::indirect_string(name)), category.links.clone());
            }
        }
        // An app with a list of its own says whether Windows' part belongs in it
        let asks_for = |kind| custom.categories.iter().any(|c| c.kind == kind);
        let kind = if asks_for(Kind::Frequent) || id.eq_ignore_ascii_case(EXPLORER_ID) {
            Some(SectionKind::Frequent)
        } else if asks_for(Kind::Recent) || custom.categories.is_empty() {
            Some(SectionKind::Recent)
        } else {
            None
        };
        if let (Some(kind), Some(list)) = (kind, automatic.as_mut()) {
            let entries = if kind == SectionKind::Frequent { list.frequent() } else { list.recent() };
            // Twice as many as are shown, some of the files are gone by now
            add(kind, None, entries.iter().take(MAX_ITEMS * 2).filter_map(|e| list.link(e)).collect());
        }
    }
    if parts.tasks {
        for category in &custom.categories {
            if category.kind == Kind::Tasks {
                add(SectionKind::Tasks, None, category.links.clone());
            }
        }
    }
    sections
}

#[cfg(test)]
mod tests {
    use super::*;
    use custom::Category;
    use std::io::Write;

    /// A list with every part, and the folder it is in.
    fn sample(name: &str, categories: &[Category]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fern-jump-list-{name}-{}", std::process::id()));
        for sub in ["AutomaticDestinations", "CustomDestinations"] {
            std::fs::create_dir_all(dir.join(sub)).unwrap();
        }
        let stem = app_id::file_stem("Test.App");
        let mut file = cfb::CompoundFile::create(std::io::Cursor::new(Vec::new())).unwrap();
        let entries = [(1, Some(0), 1), (2, None, 5), (3, None, 9)]
            .map(|(number, pin, last_used)| automatic::Entry { number, pin, last_used, uses: 10 - last_used as u32 });
        file.create_stream("/DestList").unwrap().write_all(&automatic::tests::build(6, &entries, 0)).unwrap();
        for (number, name) in [(1, "pinned.txt"), (2, "old.txt"), (3, "new.txt")] {
            let path = dir.join(name);
            std::fs::write(&path, "x").unwrap();
            file.create_stream(format!("/{number}")).unwrap().write_all(&link::tests::build(&path, "", "")).unwrap();
        }
        file.flush().unwrap();
        std::fs::write(
            dir.join(format!("AutomaticDestinations/{stem}.automaticDestinations-ms")),
            file.into_inner().into_inner(),
        )
        .unwrap();
        if !categories.is_empty() {
            let path = dir.join(format!("CustomDestinations/{stem}.customDestinations-ms"));
            std::fs::write(path, custom::tests::build(categories)).unwrap();
        }
        dir
    }

    fn category(kind: Kind) -> Category {
        let exe = std::env::current_exe().unwrap();
        let gone = link::tests::build(Path::new(r"C:\fern-no-such-program.exe"), "", "Gone");
        let task = link::tests::build(&exe, "--new", "New window");
        Category { kind, links: vec![gone, task.clone(), task] }
    }

    fn shown(dir: &Path, tasks: bool, recent: bool, tracked: bool) -> Vec<(SectionKind, Vec<String>)> {
        let app = Identity { ids: vec!["test.app".into()], exe: None };
        read_from(dir, &app, Parts { tasks, recent }, tracked)
            .into_iter()
            .map(|s| (s.kind, s.items.into_iter().map(|i| i.title.trim_end_matches(".txt").to_string()).collect()))
            .collect()
    }

    #[test]
    fn shows_the_parts_that_are_on_and_windows_tracks() {
        use SectionKind::{Pinned, Recent, Tasks};
        let _com = crate::utils::ComGuard::sta();
        let own = category(Kind::Named("Own".into()));
        let known = Category { kind: Kind::Recent, links: vec![] };
        let dir = sample("all", &[category(Kind::Tasks), known, own]);
        let list = |titles: &[&str]| titles.iter().map(|t| t.to_string()).collect::<Vec<_>>();
        let (pinned, tasks) = ((Pinned, list(&["pinned"])), (Tasks, list(&["New window"])));
        assert_eq!(
            shown(&dir, true, true, true),
            [pinned.clone(), (SectionKind::Category, list(&["New window"])), (Recent, list(&["new", "old"])), tasks.clone()]
        );
        assert_eq!(shown(&dir, true, true, false), [pinned, tasks.clone()]);
        assert_eq!(shown(&dir, true, false, true), [tasks]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_app_that_wrote_a_list_without_windows_part_shows_no_recent_files() {
        let _com = crate::utils::ComGuard::sta();
        let kinds = |dir: &Path| shown(dir, false, true, true).into_iter().map(|(kind, _)| kind).collect::<Vec<_>>();
        let dir = sample("own", &[category(Kind::Tasks)]);
        assert_eq!(kinds(&dir), [SectionKind::Pinned]);
        std::fs::remove_dir_all(dir).unwrap();
        let dir = sample("none", &[]);
        assert_eq!(kinds(&dir), [SectionKind::Pinned, SectionKind::Recent]);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
