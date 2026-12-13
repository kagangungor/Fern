use std::path::Path;
use std::sync::OnceLock;

#[derive(serde::Serialize, Clone, Debug, PartialEq, Eq)]
pub struct SystemToolEntry {
    pub id: String,
    pub label_key: String,
    pub path: String,
    pub args: Option<String>,
    pub executable: String,
    pub aliases: Vec<String>,
    pub match_names: Vec<String>,
}

#[derive(Clone, Copy)]
enum ToolKind {
    Exe(&'static str),
    Msc(&'static str),
    Cpl(&'static str),
}

struct SystemToolSpec {
    id: &'static str,
    label_key: &'static str,
    kind: ToolKind,
    aliases: &'static [&'static str],
    match_names: &'static [&'static str],
}

const SYSTEM_TOOL_SPECS: &[SystemToolSpec] = &[
    SystemToolSpec {
        id: "cmd",
        label_key: "launcher.tool.cmd",
        kind: ToolKind::Exe("cmd.exe"),
        aliases: &["cmd", "cmd.exe", "command prompt", "komut istemi", "dos"],
        match_names: &["cmd.exe", "command prompt", "komut istemi"],
    },
    SystemToolSpec {
        id: "powershell",
        label_key: "launcher.tool.powershell",
        kind: ToolKind::Exe(r"WindowsPowerShell\v1.0\powershell.exe"),
        aliases: &["powershell", "powershell.exe", "ps", "windows powershell"],
        match_names: &["powershell.exe", "windows powershell", "powershell"],
    },
    SystemToolSpec {
        id: "regedit",
        label_key: "launcher.tool.regedit",
        kind: ToolKind::Exe("regedit.exe"),
        aliases: &["regedit", "regedit.exe", "registry", "registry editor", "kayıt defteri"],
        match_names: &["regedit.exe", "registry editor", "kayıt defteri düzenleyicisi"],
    },
    SystemToolSpec {
        id: "control",
        label_key: "launcher.tool.control",
        kind: ToolKind::Exe("control.exe"),
        aliases: &["control", "control.exe", "control panel", "denetim masası"],
        match_names: &["control.exe", "control panel", "denetim masası"],
    },
    SystemToolSpec {
        id: "mstsc",
        label_key: "launcher.tool.mstsc",
        kind: ToolKind::Exe("mstsc.exe"),
        aliases: &["mstsc", "mstsc.exe", "rdp", "remote desktop", "uzak masaüstü"],
        match_names: &["mstsc.exe", "remote desktop connection", "uzak masaüstü bağlantısı"],
    },
    SystemToolSpec {
        id: "calc",
        label_key: "launcher.tool.calc",
        kind: ToolKind::Exe("calc.exe"),
        aliases: &["calc", "calc.exe", "calculator", "hesap makinesi"],
        match_names: &["calc.exe", "calculator", "hesap makinesi"],
    },
    SystemToolSpec {
        id: "notepad",
        label_key: "launcher.tool.notepad",
        kind: ToolKind::Exe("notepad.exe"),
        aliases: &["notepad", "notepad.exe", "not defteri", "np"],
        match_names: &["notepad.exe", "notepad", "not defteri"],
    },
    SystemToolSpec {
        id: "mspaint",
        label_key: "launcher.tool.mspaint",
        kind: ToolKind::Exe("mspaint.exe"),
        aliases: &["mspaint", "mspaint.exe", "paint", "pbrush"],
        match_names: &["mspaint.exe", "paint"],
    },
    SystemToolSpec {
        id: "magnify",
        label_key: "launcher.tool.magnify",
        kind: ToolKind::Exe("magnify.exe"),
        aliases: &["magnify", "magnify.exe", "magnifier", "büyüteç"],
        match_names: &["magnify.exe", "magnifier", "büyüteç"],
    },
    SystemToolSpec {
        id: "msconfig",
        label_key: "launcher.tool.msconfig",
        kind: ToolKind::Exe("msconfig.exe"),
        aliases: &["msconfig", "msconfig.exe", "system configuration", "sistem yapılandırması"],
        match_names: &["msconfig.exe", "system configuration", "sistem yapılandırması"],
    },
    SystemToolSpec {
        id: "dxdiag",
        label_key: "launcher.tool.dxdiag",
        kind: ToolKind::Exe("dxdiag.exe"),
        aliases: &["dxdiag", "dxdiag.exe", "directx", "directx diagnostic", "directx tanılama"],
        match_names: &["dxdiag.exe"],
    },
    SystemToolSpec {
        id: "winver",
        label_key: "launcher.tool.winver",
        kind: ToolKind::Exe("winver.exe"),
        aliases: &["winver", "winver.exe", "about windows", "windows sürümü", "windows hakkında"],
        match_names: &["winver.exe"],
    },
    SystemToolSpec {
        id: "resmon",
        label_key: "launcher.tool.resmon",
        kind: ToolKind::Exe("resmon.exe"),
        aliases: &["resmon", "resmon.exe", "resource monitor", "kaynak izleyicisi"],
        match_names: &["resmon.exe", "resource monitor", "kaynak izleyicisi"],
    },
    SystemToolSpec {
        id: "perfmon",
        label_key: "launcher.tool.perfmon",
        kind: ToolKind::Exe("perfmon.exe"),
        aliases: &["perfmon", "perfmon.exe", "performance monitor", "performans izleyicisi"],
        match_names: &["perfmon.exe", "performance monitor", "performans izleyicisi"],
    },
    SystemToolSpec {
        id: "msinfo32",
        label_key: "launcher.tool.msinfo32",
        kind: ToolKind::Exe("msinfo32.exe"),
        aliases: &["msinfo32", "msinfo32.exe", "system information", "sistem bilgisi"],
        match_names: &["msinfo32.exe", "system information", "sistem bilgisi"],
    },
    SystemToolSpec {
        id: "cleanmgr",
        label_key: "launcher.tool.cleanmgr",
        kind: ToolKind::Exe("cleanmgr.exe"),
        aliases: &["cleanmgr", "cleanmgr.exe", "disk cleanup", "disk temizleme"],
        match_names: &["cleanmgr.exe", "disk cleanup", "disk temizleme"],
    },
    SystemToolSpec {
        id: "charmap",
        label_key: "launcher.tool.charmap",
        kind: ToolKind::Exe("charmap.exe"),
        aliases: &["charmap", "charmap.exe", "character map", "karakter eşlem"],
        match_names: &["charmap.exe", "character map", "karakter eşlem"],
    },
    SystemToolSpec {
        id: "osk",
        label_key: "launcher.tool.osk",
        kind: ToolKind::Exe("osk.exe"),
        aliases: &["osk", "osk.exe", "on-screen keyboard", "ekran klavyesi"],
        match_names: &["osk.exe", "on-screen keyboard", "ekran klavyesi"],
    },
    SystemToolSpec {
        id: "services",
        label_key: "launcher.tool.services",
        kind: ToolKind::Msc("services.msc"),
        aliases: &["services.msc", "services", "hizmetler"],
        match_names: &["services.msc", "services", "hizmetler"],
    },
    SystemToolSpec {
        id: "devmgmt",
        label_key: "launcher.tool.devmgmt",
        kind: ToolKind::Msc("devmgmt.msc"),
        aliases: &["devmgmt.msc", "devmgmt", "device manager", "aygıt yöneticisi"],
        match_names: &["devmgmt.msc", "device manager", "aygıt yöneticisi"],
    },
    SystemToolSpec {
        id: "diskmgmt",
        label_key: "launcher.tool.diskmgmt",
        kind: ToolKind::Msc("diskmgmt.msc"),
        aliases: &["diskmgmt.msc", "diskmgmt", "disk management", "disk yönetimi"],
        match_names: &["diskmgmt.msc", "disk management", "disk yönetimi"],
    },
    SystemToolSpec {
        id: "eventvwr",
        label_key: "launcher.tool.eventvwr",
        kind: ToolKind::Msc("eventvwr.msc"),
        aliases: &["eventvwr.msc", "eventvwr", "event viewer", "olay görüntüleyicisi"],
        match_names: &["eventvwr.msc", "event viewer", "olay görüntüleyicisi"],
    },
    SystemToolSpec {
        id: "compmgmt",
        label_key: "launcher.tool.compmgmt",
        kind: ToolKind::Msc("compmgmt.msc"),
        aliases: &["compmgmt.msc", "compmgmt", "computer management", "bilgisayar yönetimi"],
        match_names: &["compmgmt.msc", "computer management", "bilgisayar yönetimi"],
    },
    SystemToolSpec {
        id: "gpedit",
        label_key: "launcher.tool.gpedit",
        kind: ToolKind::Msc("gpedit.msc"),
        aliases: &["gpedit.msc", "gpedit", "group policy", "grup ilkesi"],
        match_names: &["gpedit.msc", "local group policy editor", "yerel grup ilkesi düzenleyicisi"],
    },
    SystemToolSpec {
        id: "wf",
        label_key: "launcher.tool.wf",
        kind: ToolKind::Msc("wf.msc"),
        aliases: &[
            "wf",
            "wf.msc",
            "firewall",
            "firewall.cpl",
            "windows firewall",
            "güvenlik duvarı",
        ],
        match_names: &["wf.msc", "windows defender firewall", "windows güvenlik duvarı"],
    },
    SystemToolSpec {
        id: "appwiz",
        label_key: "launcher.tool.appwiz",
        kind: ToolKind::Cpl("appwiz.cpl"),
        aliases: &[
            "appwiz.cpl",
            "appwiz",
            "programs and features",
            "program ekle kaldır",
            "programlar ve özellikler",
        ],
        match_names: &["appwiz.cpl"],
    },
    SystemToolSpec {
        id: "ncpa",
        label_key: "launcher.tool.ncpa",
        kind: ToolKind::Cpl("ncpa.cpl"),
        aliases: &[
            "ncpa.cpl",
            "ncpa",
            "network connections",
            "ağ bağlantıları",
            "adaptör",
        ],
        match_names: &["ncpa.cpl"],
    },
    SystemToolSpec {
        id: "mmsys",
        label_key: "launcher.tool.mmsys",
        kind: ToolKind::Cpl("mmsys.cpl"),
        aliases: &["mmsys.cpl", "mmsys", "sound", "ses aygıtları", "ses ayarları"],
        match_names: &["mmsys.cpl"],
    },
    SystemToolSpec {
        id: "sysdm",
        label_key: "launcher.tool.sysdm",
        kind: ToolKind::Cpl("sysdm.cpl"),
        aliases: &[
            "sysdm.cpl",
            "sysdm",
            "system properties",
            "sistem özellikleri",
            "ortam değişkenleri",
            "environment variables",
        ],
        match_names: &["sysdm.cpl"],
    },
    SystemToolSpec {
        id: "powercfg",
        label_key: "launcher.tool.powercfg",
        kind: ToolKind::Cpl("powercfg.cpl"),
        aliases: &["powercfg.cpl", "powercfg", "power options", "güç seçenekleri"],
        match_names: &["powercfg.cpl"],
    },
];

fn build_tool_entry(
    spec: &SystemToolSpec,
    sys32: &str,
    exists: impl Fn(&str) -> bool,
) -> Option<SystemToolEntry> {
    let (path, args, executable) = match spec.kind {
        ToolKind::Exe(rel) => {
            let full = format!(r"{sys32}\{rel}");
            if !exists(&full) {
                return None;
            }
            let exe = Path::new(rel)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(rel)
                .to_string();
            (full, None, exe)
        }
        ToolKind::Msc(file) => {
            let msc_full = format!(r"{sys32}\{file}");
            let mmc = format!(r"{sys32}\mmc.exe");
            if !exists(&msc_full) || !exists(&mmc) {
                return None;
            }
            (mmc, Some(msc_full), file.to_string())
        }
        ToolKind::Cpl(file) => {
            let cpl_full = format!(r"{sys32}\{file}");
            let control = format!(r"{sys32}\control.exe");
            if !exists(&cpl_full) || !exists(&control) {
                return None;
            }
            (control, Some(file.to_string()), file.to_string())
        }
    };

    Some(SystemToolEntry {
        id: spec.id.to_string(),
        label_key: spec.label_key.to_string(),
        path,
        args,
        executable,
        aliases: spec.aliases.iter().map(|s| (*s).to_string()).collect(),
        match_names: spec.match_names.iter().map(|s| (*s).to_string()).collect(),
    })
}

fn collect_system_tools(sys32: &str, exists: impl Fn(&str) -> bool) -> Vec<SystemToolEntry> {
    SYSTEM_TOOL_SPECS
        .iter()
        .filter_map(|spec| build_tool_entry(spec, sys32, &exists))
        .collect()
}

static CACHED_SYSTEM_TOOLS: OnceLock<Vec<SystemToolEntry>> = OnceLock::new();

#[tauri::command]
pub fn get_system_tools() -> Vec<SystemToolEntry> {
    CACHED_SYSTEM_TOOLS
        .get_or_init(|| {
            let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
            let sys32 = format!(r"{root}\System32");
            collect_system_tools(&sys32, |p| Path::new(p).exists())
        })
        .clone()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn catalog_ids_and_label_keys_are_unique_and_exclude_taskmgr() {
        let mut ids = HashSet::new();
        let mut keys = HashSet::new();
        for spec in SYSTEM_TOOL_SPECS {
            assert_ne!(spec.id, "taskmgr", "taskmgr lives in commands.ts");
            assert!(ids.insert(spec.id), "duplicate id {}", spec.id);
            assert!(keys.insert(spec.label_key), "duplicate key {}", spec.label_key);
        }
    }

    #[test]
    fn resolves_exe_msc_and_cpl_launch_targets_and_skips_missing_files() {
        let existing: HashSet<&str> = [
            r"C:\Windows\System32\dxdiag.exe",
            r"C:\Windows\System32\mmc.exe",
            r"C:\Windows\System32\services.msc",
            r"C:\Windows\System32\control.exe",
            r"C:\Windows\System32\ncpa.cpl",
        ]
        .into_iter()
        .collect();

        let tools = collect_system_tools(r"C:\Windows\System32", |p| existing.contains(p));
        let ids: Vec<&str> = tools.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(ids, vec!["control", "dxdiag", "services", "ncpa"]);

        assert_eq!(tools[0].path, r"C:\Windows\System32\control.exe");
        assert_eq!(tools[0].args, None);
        assert_eq!(tools[0].executable, "control.exe");

        assert_eq!(tools[1].path, r"C:\Windows\System32\dxdiag.exe");
        assert_eq!(tools[1].args, None);
        assert_eq!(tools[1].executable, "dxdiag.exe");

        assert_eq!(tools[2].path, r"C:\Windows\System32\mmc.exe");
        assert_eq!(
            tools[2].args.as_deref(),
            Some(r"C:\Windows\System32\services.msc")
        );
        assert_eq!(tools[2].executable, "services.msc");

        assert_eq!(tools[3].path, r"C:\Windows\System32\control.exe");
        assert_eq!(tools[3].args.as_deref(), Some("ncpa.cpl"));
        assert_eq!(tools[3].executable, "ncpa.cpl");
    }
}
