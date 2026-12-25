//! The shell links inside the lists: what each one shows and opens.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::path::Path;

use windows::core::{Interface, HSTRING, PCWSTR};
use windows::Win32::Foundation::PROPERTYKEY;
use windows::Win32::System::Com::{CoCreateInstance, IPersistStream, CLSCTX_ALL, CLSCTX_INPROC_SERVER};
use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
use windows::Win32::UI::Shell::{IShellLinkW, SHCreateMemStream, ShellLink};

use super::custom::LINK_CLSID;
use super::{Identity, JumpItem};

/// What an item starts. Goes to the page and comes back when the item is clicked.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub struct JumpTarget {
    /// A program, file or folder. Empty for a task of a Store app, which has only an app id.
    file: String,
    args: String,
    dir: String,
    app_id: String,
}

struct Link {
    target: JumpTarget,
    title: String,
    /// File and index.
    icon: (String, i32),
    separator: bool,
}

const TITLE: PROPERTYKEY =
    PROPERTYKEY { fmtid: windows::core::GUID::from_u128(0xF29F85E0_4FF9_1068_AB91_08002B27B3D9), pid: 2 };
const APP_ID: PROPERTYKEY =
    PROPERTYKEY { fmtid: windows::core::GUID::from_u128(0x9F4C2855_9F79_4B39_A8D0_E1D42DE1D5F3), pid: 5 };
const IS_SEPARATOR: PROPERTYKEY = PROPERTYKEY { pid: 6, ..APP_ID };

fn property(store: &IPropertyStore, key: &PROPERTYKEY) -> Option<String> {
    use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;
    // SAFETY: `key` is valid for the call; the returned COM string is read and freed once.
    unsafe {
        let value = store.GetValue(key).ok()?;
        Some(crate::utils::pwstr_to_string_and_free(PropVariantToStringAlloc(&value).ok()?)).filter(|s| !s.is_empty())
    }
}

pub(super) fn app_id_of(link: &IShellLinkW) -> Option<String> {
    property(&link.cast().ok()?, &APP_ID)
}

/// Resolves names written as a reference, such as `@shell32.dll,-1`.
pub(super) fn indirect_string(text: &str) -> String {
    if !text.starts_with('@') {
        return text.to_string();
    }
    let mut buf = [0u16; 512];
    // SAFETY: The source is a live NUL-terminated string and the buffer carries its own length.
    match unsafe { windows::Win32::UI::Shell::SHLoadIndirectString(&HSTRING::from(text), &mut buf, None) } {
        Ok(()) => text_of(&buf),
        Err(_) => text.to_string(),
    }
}

fn text_of(buf: &[u16]) -> String {
    String::from_utf16_lossy(&buf[..buf.iter().position(|&c| c == 0).unwrap_or(buf.len())])
}

fn parse(bytes: &[u8]) -> Option<Link> {
    // The shell would take anything else for an empty link
    if bytes.get(..4)? != [0x4C, 0, 0, 0] || bytes.get(4..20)? != LINK_CLSID {
        return None;
    }
    // SAFETY: COM is ready on this thread (see `super::read`), and every buffer outlives the call it is passed to.
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
        link.cast::<IPersistStream>().ok()?.Load(&SHCreateMemStream(Some(bytes))?).ok()?;
        let store: IPropertyStore = link.cast().ok()?;
        let mut buf = [0u16; 4096];
        let mut index = 0;
        let icon = link.GetIconLocation(&mut buf, &mut index).map(|()| text_of(&buf)).unwrap_or_default();
        let mut read = |get: &dyn Fn(&mut [u16]) -> windows::core::Result<()>| {
            buf.fill(0);
            get(&mut buf).map(|()| text_of(&buf)).unwrap_or_default()
        };
        let title = property(&store, &TITLE).unwrap_or_else(|| read(&|b| link.GetDescription(b)));
        Some(Link {
            target: JumpTarget {
                file: read(&|b| link.GetPath(b, std::ptr::null_mut(), 0)),
                args: read(&|b| link.GetArguments(b)).trim().to_string(),
                dir: crate::utils::expand_env_vars(&read(&|b| link.GetWorkingDirectory(b))),
                app_id: property(&store, &APP_ID).unwrap_or_default(),
            },
            title: indirect_string(title.trim()),
            icon: (crate::utils::expand_env_vars(&icon), index),
            separator: property(&store, &IS_SEPARATOR).is_some_and(|v| v != "0"),
        })
    }
}

/// Network and removable drives can take seconds to answer, so only what is on a fixed drive is looked at.
fn is_on_fixed_drive(path: &str) -> bool {
    use windows::Win32::Storage::FileSystem::GetDriveTypeW;
    const DRIVE_NO_ROOT_DIR: u32 = 1;
    const DRIVE_FIXED: u32 = 3;
    const DRIVE_RAMDISK: u32 = 6;
    let Some(root) = path.get(..3).filter(|root| root.ends_with(":\\")) else { return false };
    // SAFETY: The root is a live NUL-terminated string.
    matches!(unsafe { GetDriveTypeW(&HSTRING::from(root)) }, DRIVE_NO_ROOT_DIR | DRIVE_FIXED | DRIVE_RAMDISK)
}

fn is_gone(path: &str) -> bool {
    is_on_fixed_drive(path)
        && std::fs::symlink_metadata(path).is_err_and(|e| e.kind() != std::io::ErrorKind::PermissionDenied)
}

fn is_program(path: &str) -> bool {
    let extension = Path::new(path).extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
    matches!(extension.as_str(), "exe" | "bat" | "cmd" | "com" | "msc" | "cpl" | "scr")
}

/// Asks the shell for icons, once for each file.
#[derive(Default)]
pub(super) struct Shell {
    icons: RefCell<HashMap<(String, i32), Option<String>>>,
}

impl Shell {
    pub fn items(&self, links: Vec<Vec<u8>>, limit: usize) -> Vec<JumpItem> {
        let mut seen = HashSet::new();
        links
            .iter()
            .filter_map(|bytes| parse(bytes))
            .filter(|link| !link.separator && seen.insert(link.target.clone()))
            .filter_map(|link| self.item(link))
            .take(limit)
            .collect()
    }

    fn item(&self, link: Link) -> Option<JumpItem> {
        let Link { target, title, icon, .. } = link;
        if is_gone(&target.file) || (target.file.is_empty() && target.app_id.is_empty()) {
            return None;
        }
        let runs = target.file.is_empty() || is_program(&target.file) || !target.args.is_empty();
        let (name, own_icon) = if runs { (String::new(), None) } else { file_name_and_icon(&target.file) };
        let title = [title, name, stem(&target.file)].into_iter().find(|t| !t.trim().is_empty())?;
        let icon = self.icon(&icon).or(own_icon).or_else(|| {
            runs.then(|| match target.file.as_str() {
                "" => crate::commands::icon_from_aumid(&target.app_id),
                // Links to Store apps have no icon of their own
                file if file.to_ascii_lowercase().contains("\\windowsapps\\") => None,
                file => self.icon(&(file.to_string(), 0)),
            })?
        });
        Some(JumpItem { title, icon, target })
    }

    fn icon(&self, location: &(String, i32)) -> Option<String> {
        let (file, index) = location;
        if file.is_empty() || !is_on_fixed_drive(file) || file.to_ascii_lowercase().contains("\\windowsapps\\") {
            return None;
        }
        self.icons
            .borrow_mut()
            .entry(location.clone())
            .or_insert_with(|| {
                if file.to_ascii_lowercase().ends_with(".ico") {
                    file_name_and_icon(file).1
                } else {
                    crate::commands::icon_from_resource(&format!("{file},{index}"))
                }
            })
            .clone()
    }
}

fn stem(path: &str) -> String {
    Path::new(path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

/// How Explorer shows a file: the localized name of a folder like Downloads, the icon of its type.
fn file_name_and_icon(path: &str) -> (String, Option<String>) {
    use windows::Win32::Storage::FileSystem::{FILE_ATTRIBUTE_NORMAL, FILE_FLAGS_AND_ATTRIBUTES};
    use windows::Win32::UI::Shell::{
        SHGetFileInfoW, SHFILEINFOW, SHGFI_DISPLAYNAME, SHGFI_ICON, SHGFI_LARGEICON, SHGFI_USEFILEATTRIBUTES,
    };
    use windows::Win32::UI::WindowsAndMessaging::DestroyIcon;
    let (attributes, by_name) = if is_on_fixed_drive(path) {
        (FILE_FLAGS_AND_ATTRIBUTES::default(), Default::default())
    } else {
        (FILE_ATTRIBUTE_NORMAL, SHGFI_USEFILEATTRIBUTES)
    };
    let mut info = SHFILEINFOW::default();
    // SAFETY: `path` is NUL-terminated and `info` matches the size passed; the icon is ours and destroyed once.
    unsafe {
        let found = SHGetFileInfoW(
            &HSTRING::from(path),
            attributes,
            Some(&mut info),
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_DISPLAYNAME | SHGFI_ICON | SHGFI_LARGEICON | by_name,
        );
        if found == 0 {
            return (Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), None);
        }
        let icon = crate::utils::icon_to_base64(info.hIcon);
        let _ = DestroyIcon(info.hIcon);
        (text_of(&{ info.szDisplayName }), icon)
    }
}

impl JumpTarget {
    pub fn is_folder(&self) -> bool {
        self.args.is_empty() && is_on_fixed_drive(&self.file) && Path::new(&self.file).is_dir()
    }

    pub fn file(&self) -> &str {
        &self.file
    }
}

/// Starts an item. A file opens in `app`, whose list it was in, even when another app is its default.
pub fn open(target: &JumpTarget, app: &Identity) -> Result<(), String> {
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let JumpTarget { file, args, dir, app_id } = target;
    if file.is_empty() {
        return start_store_app(app_id, args).map_err(|e| e.to_string());
    }
    if args.is_empty() && !is_program(file) && open_with(file, app).is_some() {
        return Ok(());
    }
    let own_dir = Path::new(file).parent().and_then(|p| p.to_str()).unwrap_or_default();
    let dir = if dir.is_empty() { own_dir } else { dir };
    // SAFETY: Every string is NUL-terminated and outlives the call.
    let code = unsafe {
        ShellExecuteW(
            None,
            windows::core::w!("open"),
            &HSTRING::from(file),
            &HSTRING::from(args),
            &HSTRING::from(dir),
            SW_SHOWNORMAL,
        )
    }
    .0 as usize;
    if code > 32 { Ok(()) } else { Err(format!("error {code}")) }
}

fn start_store_app(app_id: &str, args: &str) -> windows::core::Result<()> {
    use windows::Win32::UI::Shell::{ApplicationActivationManager, IApplicationActivationManager, AO_NONE};
    // SAFETY: COM is ready on this thread and both strings outlive the call.
    unsafe {
        let manager: IApplicationActivationManager = CoCreateInstance(&ApplicationActivationManager, None, CLSCTX_ALL)?;
        let _ = windows::Win32::System::Com::CoAllowSetForegroundWindow(&manager, None);
        manager.ActivateApplication(&HSTRING::from(app_id), &HSTRING::from(args), AO_NONE)?;
    }
    Ok(())
}

/// Opens a file the way "Open with" does, `None` when the app isn't registered for its type.
fn open_with(file: &str, app: &Identity) -> Option<()> {
    use windows::Win32::System::Com::IDataObject;
    use windows::Win32::UI::Shell::{
        BHID_DataObject, IAssocHandler, IShellItem, SHAssocEnumHandlers, SHCreateItemFromParsingName, ASSOC_FILTER_NONE,
    };
    let extension = format!(".{}", Path::new(file).extension()?.to_str()?);
    // SAFETY: COM is ready on this thread, strings outlive their calls and each handler name is freed once.
    unsafe {
        let handlers = SHAssocEnumHandlers(&HSTRING::from(extension), ASSOC_FILTER_NONE).ok()?;
        loop {
            let mut next: [Option<IAssocHandler>; 1] = [None];
            let _ = handlers.Next(&mut next, None);
            let handler = next[0].take()?;
            let name = crate::utils::pwstr_to_string_and_free(handler.GetName().ok()?);
            if app.is_program(&name) {
                let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(file), None).ok()?;
                let data: IDataObject = item.BindToHandler(None, &BHID_DataObject).ok()?;
                return handler.Invoke(&data).ok();
            }
        }
    }
}

/// The app id a shortcut states, which is how Windows knows a program started from it.
pub fn shortcut_app_id(lnk: &Path) -> Option<String> {
    use windows::Win32::System::Com::{IPersistFile, STGM_READ};
    // SAFETY: COM is ready on this thread and the path outlives the call.
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
        link.cast::<IPersistFile>().ok()?.Load(PCWSTR(HSTRING::from(lnk).as_ptr()), STGM_READ).ok()?;
        app_id_of(&link)
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    pub fn build(target: &Path, args: &str, title: &str) -> Vec<u8> {
        use windows::Win32::System::Com::{IStream, STREAM_SEEK_SET};
        // SAFETY: Test code on a thread with COM ready; the strings outlive the calls.
        unsafe {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
            link.SetPath(&HSTRING::from(target)).unwrap();
            link.SetArguments(&HSTRING::from(args)).unwrap();
            link.SetDescription(&HSTRING::from(title)).unwrap();
            let stream: IStream = SHCreateMemStream(None).unwrap();
            link.cast::<IPersistStream>().unwrap().Save(&stream, true).unwrap();
            stream.Seek(0, STREAM_SEEK_SET, None).unwrap();
            let mut bytes = vec![0u8; 64 * 1024];
            let mut read = 0u32;
            stream.Read(bytes.as_mut_ptr().cast(), bytes.len() as u32, Some(&mut read)).unwrap();
            bytes.truncate(read as usize);
            bytes
        }
    }

    #[test]
    fn only_a_missing_file_on_a_fixed_drive_is_gone() {
        assert!(is_gone(r"C:\fern-no-such-file.txt"));
        assert!(!is_gone(&std::env::current_exe().unwrap().to_string_lossy()));
        assert!(!is_gone(r"\\no-such-server\share\a.txt"));
        assert!(!is_gone("::{645FF040-5081-101B-9F08-00AA002F954E}"));
    }

    #[test]
    fn a_link_without_a_title_is_named_by_its_program() {
        let _com = crate::utils::ComGuard::sta();
        let cmd = Path::new(r"C:\Windows\System32\cmd.exe");
        let items = Shell::default().items(vec![build(cmd, "/k", ""), b"not a link".to_vec()], 5);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "cmd");
        assert_eq!(items[0].target.args, "/k");
        assert!(items[0].icon.is_some());
    }
}
