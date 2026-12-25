mod custom;
mod process;
mod pwa;
mod resolve;
#[cfg(test)]
mod tests;

pub use custom::*;
pub use pwa::is_aumid_path;
pub use resolve::*;

pub(crate) use pwa::{
    icon_from_aumid, icon_from_resource, is_browser_host_process, is_browser_pwa_aumid,
    package_family_from_windows_apps_path, shell_parsing_name_for_aumid,
};
pub(super) use pwa::{
    browser_window_profile, extract_arg, find_aumid_by_family,
};
