use std::path::PathBuf;

use super::types::{IntegrationStatus, ASK_WAIT};

fn hook_entries(exe: &str) -> Vec<(&'static str, Option<&'static str>, serde_json::Value)> {
    let hook = |args: &[&str], timeout: Option<u64>| {
        let mut all = vec!["agent"];
        all.extend_from_slice(args);
        all.extend_from_slice(&["--name", "Claude Code"]);
        let mut entry = serde_json::json!({ "type": "command", "command": exe, "args": all });
        if let Some(timeout) = timeout {
            entry["timeout"] = timeout.into();
        }
        entry
    };
    vec![
        ("UserPromptSubmit", None, hook(&["working"], None)),
        ("PreToolUse", None, hook(&["tool"], None)),
        ("PostToolUse", None, hook(&["working"], None)),
        ("PostToolUseFailure", None, hook(&["error"], None)),
        ("PermissionRequest", None, hook(&["ask"], Some(ASK_WAIT + 10))),
        ("Notification", Some("idle_prompt"), hook(&["needs-input"], None)),
        ("Stop", None, hook(&["done"], None)),
        ("SessionEnd", None, hook(&["clear"], None)),
    ]
}

fn is_ours(group: &serde_json::Value) -> bool {
    group["hooks"].as_array().is_some_and(|hooks| {
        hooks.iter().any(|hook| {
            hook["args"][0].as_str() == Some("agent")
                && hook["command"].as_str().is_some_and(|c| c.to_ascii_lowercase().contains("fern"))
        })
    })
}

/// `None` when the file exists but can't be read as text: it isn't ours, so it must not be rewritten.
fn read_config(path: &std::path::Path) -> Option<String> {
    match std::fs::read_to_string(path) {
        Ok(text) => Some(text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Some(String::new()),
        Err(e) => {
            crate::diagnostics::log(&format!("agent hooks: left {} alone, couldn't read it: {e}", path.display()));
            None
        }
    }
}

fn sync_claude_hooks(enable: bool) {
    let Some(path) = std::env::var_os("USERPROFILE").map(|d| PathBuf::from(d).join(".claude").join("settings.json")) else { return };
    let Some(text) = read_config(&path) else { return };
    let mut root: serde_json::Value = match text.trim() {
        t if !t.is_empty() => match serde_json::from_str(t) {
            Ok(value) => value,
            Err(_) => return,
        },
        _ if enable => serde_json::json!({}),
        _ => return,
    };
    let original = root.clone();
    let Some(exe) = std::env::current_exe().ok().map(|p| p.to_string_lossy().into_owned()) else { return };
    let Some(object) = root.as_object_mut() else { return };

    let hooks = object.entry("hooks").or_insert_with(|| serde_json::json!({}));
    let Some(hooks) = hooks.as_object_mut() else { return };
    for event in hooks.values_mut() {
        if let Some(groups) = event.as_array_mut() {
            groups.retain(|group| !is_ours(group));
        }
    }
    if enable {
        for (event, matcher, hook) in hook_entries(&exe) {
            let mut group = serde_json::json!({ "hooks": [hook] });
            if let Some(matcher) = matcher {
                group["matcher"] = matcher.into();
            }
            match hooks.entry(event).or_insert_with(|| serde_json::json!([])).as_array_mut() {
                Some(groups) => groups.push(group),
                None => return,
            }
        }
    }
    hooks.retain(|_, event| event.as_array().map(|groups| !groups.is_empty()).unwrap_or(true));
    if hooks.is_empty() {
        object.remove("hooks");
    }
    if root == original {
        return;
    }

    let Ok(mut out) = serde_json::to_string_pretty(&root) else { return };
    out.push('\n');
    if !text.is_empty() {
        let backup = path.with_file_name("settings.json.fern-backup");
        if !backup.exists() {
            let _ = std::fs::write(&backup, &text);
        }
    }
    let temp = path.with_file_name("settings.json.fern-tmp");
    if std::fs::write(&temp, &out).is_ok() {
        if std::fs::rename(&temp, &path).is_err() {
            let _ = std::fs::write(&path, &out);
            let _ = std::fs::remove_file(&temp);
        }
    } else {
        let _ = std::fs::write(&path, &out);
    }
}

fn codex_config_path() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").map(|d| PathBuf::from(d).join(".codex").join("config.toml"))
}

fn opencode_plugin_paths() -> Vec<PathBuf> {
    let Some(home) = std::env::var_os("USERPROFILE").map(PathBuf::from) else {
        return Vec::new();
    };
    vec![
        home.join(".config").join("opencode").join("plugin").join("fern.js"),
        home.join(".config").join("opencode").join("plugins").join("fern.js"),
    ]
}

fn opencode_plugin_script(exe: &str) -> String {
    let escaped = exe.replace('\\', "\\\\").replace('"', "\\\"");
    format!(
        r#"// Auto-managed by Fern — do not edit manually
import {{ spawn }} from "node:child_process";

const FERN_EXE = "{escaped}";

function notify(state, detail) {{
  try {{
    const args = ["agent", state, "--name", "OpenCode"];
    if (detail) args.push("--detail", String(detail).slice(0, 200));
    const child = spawn(FERN_EXE, args, {{ detached: true, stdio: "ignore", windowsHide: true }});
    child.unref();
  }} catch {{}}
}}

export const FernPlugin = async () => ({{
  event: async ({{ event }}) => {{
    if (!event?.type) return;
    if (event.type === "session.idle") notify("done");
    else if (event.type === "session.error") notify("error", event?.properties?.error?.message);
    else if (event.type === "permission.asked" || event.type === "permission.updated") notify("needs-input");
    else if (event.type === "session.status" && event?.properties?.status?.type === "busy") notify("working");
  }},
  "tool.execute.before": async (input) => {{
    notify("tool", input?.tool);
  }},
}});
"#
    )
}

pub(super) fn sync_codex_hooks_at(path: &PathBuf, exe: &str, enable: bool) {
    let Some(text) = read_config(path) else { return };
    let escaped = exe.replace('\\', "\\\\").replace('"', "\\\"");
    let notify_line = format!(r#"notify = ["{escaped}", "agent", "codex-notify"]"#);

    let mut lines: Vec<String> = text
        .lines()
        .filter(|l| !(l.trim_start().starts_with("notify") && l.contains("fern") && l.contains("agent")))
        .map(String::from)
        .collect();

    if enable {
        let has_other_notify = lines.iter().any(|l| l.trim_start().starts_with("notify ="));
        if !has_other_notify {
            // Insert at top (before any [table] header) so notify stays top-level in TOML
            let insert_at = lines.iter().position(|l| l.trim_start().starts_with('[')).unwrap_or(lines.len());
            lines.insert(insert_at, notify_line);
        }
    }

    let mut out = lines.join("\n");
    if !out.is_empty() && !out.ends_with('\n') {
        out.push('\n');
    }
    if out == text {
        return;
    }
    if !text.is_empty() {
        let backup = path.with_file_name("config.toml.fern-backup");
        if !backup.exists() {
            let _ = std::fs::write(&backup, &text);
        }
    }
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(path, out);
}

pub(super) fn sync_opencode_hooks_at(paths: &[PathBuf], exe: &str, enable: bool) {
    let script = opencode_plugin_script(exe);
    for path in paths {
        if enable {
            if let Some(parent) = path.parent() {
                if parent.is_dir() || path == &paths[0] {
                    let _ = std::fs::create_dir_all(parent);
                    let _ = std::fs::write(path, &script);
                }
            }
        } else if path.exists() {
            let _ = std::fs::remove_file(path);
        }
    }
}

pub fn integrations_status() -> Vec<IntegrationStatus> {
    let home = std::env::var_os("USERPROFILE").map(PathBuf::from);
    let claude_dir = home.as_ref().map(|h| h.join(".claude"));
    let claude_settings = claude_dir.as_ref().map(|d| d.join("settings.json"));
    let claude_installed = claude_settings
        .as_ref()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v.get("hooks")?.as_object().cloned())
        .is_some_and(|hooks| {
            hooks.values().any(|ev| {
                ev.as_array()
                    .is_some_and(|arr| arr.iter().any(is_ours))
            })
        });

    let codex_cfg = codex_config_path();
    let codex_detected = home.as_ref().is_some_and(|h| h.join(".codex").is_dir());
    let codex_installed = codex_cfg
        .as_ref()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .is_some_and(|t| t.lines().any(|l| l.trim_start().starts_with("notify") && l.contains("fern")));

    let opencode_dir = home.as_ref().map(|h| h.join(".config").join("opencode"));
    let opencode_detected = opencode_dir.as_ref().is_some_and(|d| d.is_dir());
    let opencode_paths = opencode_plugin_paths();
    let opencode_installed = opencode_paths.iter().any(|p| p.exists());

    vec![
        IntegrationStatus {
            id: "claude",
            name: "Claude Code",
            detected: claude_dir.as_ref().is_some_and(|d| d.is_dir()),
            hooks_installed: claude_installed,
            config_path: claude_settings.map(|p| p.to_string_lossy().into_owned()),
        },
        IntegrationStatus {
            id: "codex",
            name: "Codex CLI",
            detected: codex_detected,
            hooks_installed: codex_installed,
            config_path: codex_cfg.map(|p| p.to_string_lossy().into_owned()),
        },
        IntegrationStatus {
            id: "opencode",
            name: "OpenCode (v1/v2)",
            detected: opencode_detected,
            hooks_installed: opencode_installed,
            config_path: opencode_paths.first().map(|p| p.to_string_lossy().into_owned()),
        },
    ]
}

pub fn sync_single_integration(id: &str, enable: bool) {
    let Some(exe) = std::env::current_exe().ok().map(|p| p.to_string_lossy().into_owned()) else {
        return;
    };
    match id {
        "claude" => sync_claude_hooks(enable),
        "codex" => {
            if let Some(cfg) = codex_config_path() {
                sync_codex_hooks_at(&cfg, &exe, enable);
            }
        }
        "opencode" => {
            sync_opencode_hooks_at(&opencode_plugin_paths(), &exe, enable);
        }
        _ => {}
    }
}

pub fn set_hooks(enable: bool) {
    let is_build_output = std::env::current_exe().is_ok_and(|p| p.components().any(|c| c.as_os_str() == "target"));
    if cfg!(debug_assertions) || is_build_output {
        return;
    }
    let Some(exe) = std::env::current_exe().ok().map(|p| p.to_string_lossy().into_owned()) else {
        return;
    };
    if !enable || std::env::var_os("USERPROFILE").is_some_and(|d| PathBuf::from(d).join(".claude").is_dir()) {
        sync_claude_hooks(enable);
    }
    if !enable || std::env::var_os("USERPROFILE").is_some_and(|d| PathBuf::from(d).join(".codex").is_dir()) {
        if let Some(cfg) = codex_config_path() {
            sync_codex_hooks_at(&cfg, &exe, enable);
        }
    }
    if !enable || std::env::var_os("USERPROFILE").is_some_and(|d| PathBuf::from(d).join(".config").join("opencode").is_dir()) {
        sync_opencode_hooks_at(&opencode_plugin_paths(), &exe, enable);
    }
}
