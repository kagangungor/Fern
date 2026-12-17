use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::PathBuf;
use std::time::Duration;

use super::integrations::set_hooks;
use super::sessions::{now_epoch_ms, process_start_time};
use super::types::{config_path, ASK_WAIT, DETAIL_MAX};

fn project_name() -> Option<String> {
    let dir = std::env::var_os("CLAUDE_PROJECT_DIR").map(PathBuf::from).or_else(|| std::env::current_dir().ok())?;
    dir.file_name().map(|n| n.to_string_lossy().into_owned())
}

fn ancestor_owner() -> (Option<u64>, Option<u32>, Option<u64>) {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindow, GetWindowThreadProcessId, IsWindowVisible, GW_OWNER};

    let mut parents: HashMap<u32, (u32, String)> = HashMap::new();
    // SAFETY: Initializes `PROCESSENTRY32W::dwSize` before iterating the toolhelp snapshot and closes `snapshot` via `CloseHandle`.
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return (None, None, None);
        };
        let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(snapshot, &mut entry).is_ok();
        while more {
            let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
            parents.insert(entry.th32ProcessID, (entry.th32ParentProcessID, String::from_utf16_lossy(&entry.szExeFile[..len]).to_ascii_lowercase()));
            more = Process32NextW(snapshot, &mut entry).is_ok();
        }
        let _ = windows::Win32::Foundation::CloseHandle(snapshot);
    }

    let mut chain = Vec::new();
    let mut pid = std::process::id();
    while let Some((parent, _)) = parents.get(&pid) {
        match parents.get(parent) {
            Some((_, name)) if name != "explorer.exe" && !chain.contains(parent) => chain.push(*parent),
            _ => break,
        }
        pid = *parent;
    }

    struct Search {
        chain: Vec<u32>,
        found: Vec<(usize, u64)>,
    }
    // SAFETY: `EnumWindows` callback; `lparam` points to the stack-owned `Search` struct for the synchronous enumeration.
    unsafe extern "system" fn visit(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let search = &mut *(lparam.0 as *mut Search);
        if IsWindowVisible(hwnd).as_bool() && GetWindow(hwnd, GW_OWNER).map(|o| o.0.is_null()).unwrap_or(true) {
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if let Some(rank) = search.chain.iter().position(|&p| p == pid) {
                search.found.push((rank, hwnd.0 as usize as u64));
            }
        }
        BOOL(1)
    }
    let mut search = Search { chain, found: Vec::new() };
    // SAFETY: `search` lives on the stack for the synchronous duration of `EnumWindows`.
    unsafe {
        let _ = EnumWindows(Some(visit), LPARAM(&mut search as *mut Search as isize));
    }
    let hwnd = search.found.into_iter().min_by_key(|(rank, _)| *rank).map(|(_, hwnd)| hwnd);
    let owner_pid = search.chain.first().copied();
    let owner_start = owner_pid.and_then(process_start_time);
    (hwnd, owner_pid, owner_start)
}

fn ancestor_window() -> Option<u64> {
    ancestor_owner().0
}

fn flags(args: &[String]) -> (Option<String>, Option<String>, Option<String>) {
    let (mut name, mut project, mut detail) = (None, None, None);
    let mut rest = args.iter();
    while let Some(flag) = rest.next() {
        match flag.as_str() {
            "--name" | "-n" => name = rest.next().cloned(),
            "--project" | "-p" => project = rest.next().cloned(),
            "--detail" | "-d" => detail = rest.next().cloned(),
            _ => {}
        }
    }
    (name, project.or_else(project_name), detail)
}

fn post(path: &str, body: String, wait: u64) -> Option<String> {
    let config: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(config_path()?).ok()?).ok()?;
    let port = config.get("port")?.as_u64()? as u16;
    let token = config.get("token")?.as_str()?;

    let mut stream = TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, port)), Duration::from_secs(1)).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(wait))).ok()?;
    write!(
        stream,
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
    .ok()?;
    let mut response = String::new();
    stream.read_to_string(&mut response).ok()?;
    Some(response)
}

fn send(args: &[String]) -> Option<()> {
    send_with(args, None)
}

fn send_with(args: &[String], detail: Option<String>) -> Option<()> {
    let state = args.first()?.clone();
    let (name, project, flag_detail) = flags(&args[1..]);
    let (window, owner_pid, owner_start) = ancestor_owner();
    let body = serde_json::json!({
        "state": state,
        "name": name,
        "project": project,
        "window": window,
        "owner_pid": owner_pid,
        "owner_start": owner_start,
        "ts": now_epoch_ms(),
        "detail": detail.or(flag_detail),
    })
    .to_string();
    post("/activity", body, 2)?.starts_with("HTTP/1.1 204").then_some(())
}

pub(super) fn parse_ask_user_questions(raw: &serde_json::Value) -> Option<Vec<(String, Vec<String>)>> {
    let list = raw.as_array()?;
    if list.is_empty() || list.len() > 4 {
        return None;
    }
    let parsed: Vec<(String, Vec<String>)> = list
        .iter()
        .filter(|q| q["multiSelect"].as_bool() != Some(true))
        .filter_map(|q| {
            let labels: Vec<String> = q["options"]
                .as_array()?
                .iter()
                .filter_map(|o| o["label"].as_str().map(str::to_string))
                .collect();
            let question = q["question"].as_str()?.to_string();
            (2..=4).contains(&labels.len()).then_some((question, labels))
        })
        .collect();
    (parsed.len() == list.len()).then_some(parsed)
}

pub(super) fn build_ask_answer_output(
    asked: &[(String, Vec<String>)],
    raw_questions: &serde_json::Value,
    decision: &serde_json::Value,
) -> Option<serde_json::Value> {
    let choices = decision["choices"].as_array()?;
    if choices.len() != asked.len() {
        return None;
    }
    let mut answers = serde_json::Map::new();
    for ((question, labels), choice) in asked.iter().zip(choices) {
        let label = choice.as_u64().and_then(|i| labels.get(i as usize))?;
        answers.insert(question.clone(), serde_json::Value::String(label.clone()));
    }
    let updated = serde_json::json!({ "questions": raw_questions, "answers": answers });
    Some(serde_json::json!({
        "hookSpecificOutput": {
            "hookEventName": "PermissionRequest",
            "decision": { "behavior": "allow", "updatedInput": updated }
        }
    }))
}

fn ask(args: &[String]) {
    let (name, project, _) = flags(args);
    let mut input = String::new();
    let _ = std::io::stdin().read_to_string(&mut input);
    let event: serde_json::Value = serde_json::from_str(&input).unwrap_or_default();
    let tool_input = &event["tool_input"];
    let detail: Option<String>;
    let mut asked: Option<Vec<(String, Vec<String>)>> = None;
    if event["tool_name"].as_str() == Some("AskUserQuestion") {
        let Some(parsed) = parse_ask_user_questions(&tool_input["questions"]) else {
            let question = tool_input["questions"][0]["question"].as_str().map(str::to_string);
            let mut forwarded = vec!["needs-input".to_string()];
            forwarded.extend(args.iter().cloned());
            let _ = send_with(&forwarded, question);
            return;
        };
        detail = None;
        asked = Some(parsed);
    } else {
        detail = ["command", "file_path", "url", "pattern", "description"]
            .iter()
            .find_map(|key| tool_input.get(*key).and_then(|v| v.as_str()))
            .map(str::to_string)
            .or_else(|| (!tool_input.is_null()).then(|| tool_input.to_string()));
    }
    let detail = detail.map(|d| d.chars().take(DETAIL_MAX).collect::<String>());
    let questions = asked
        .as_ref()
        .map(|list| list.iter().map(|(q, o)| serde_json::json!({ "question": q, "options": o })).collect::<Vec<_>>());
    let body = serde_json::json!({
        "name": name,
        "project": project,
        "window": ancestor_window(),
        "tool": event["tool_name"].as_str(),
        "detail": detail,
        "questions": questions,
    })
    .to_string();

    let Some(response) = post("/ask", body, ASK_WAIT + 5) else { return };
    let decision = response.split("\r\n\r\n").nth(1).and_then(|b| serde_json::from_str::<serde_json::Value>(b).ok());
    if let Some(asked) = asked {
        if let Some(decision) = decision.as_ref() {
            if let Some(out) = build_ask_answer_output(&asked, &tool_input["questions"], decision) {
                println!("{}", out);
            }
        }
        return;
    }
    let behavior = match decision.as_ref().and_then(|d| d["decision"].as_str()) {
        Some("allow") => serde_json::json!({ "behavior": "allow" }),
        Some("deny") => serde_json::json!({ "behavior": "deny", "message": "Denied from Fern" }),
        _ => return,
    };
    println!("{}", serde_json::json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": behavior } }));
}

pub(super) fn parse_codex_notify(raw: &str) -> Option<(String, Option<String>, Option<String>)> {
    let val: serde_json::Value = serde_json::from_str(raw).ok()?;
    let event_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
    let state = match event_type {
        "agent-turn-complete" | "turn.completed" => "done",
        "turn.failed" | "error" => "error",
        "approval-requested" => "needs-input",
        _ => "done",
    }
    .to_string();
    let project = val
        .get("cwd")
        .and_then(|v| v.as_str())
        .and_then(|p| std::path::Path::new(p).file_name())
        .map(|n| n.to_string_lossy().into_owned());
    let detail = val
        .get("last-assistant-message")
        .or_else(|| val.get("message"))
        .and_then(|v| v.as_str())
        .map(|s| s.chars().take(DETAIL_MAX).collect());
    Some((state, project, detail))
}

pub fn run_cli(args: &[String]) -> Option<i32> {
    if args.get(1).map(String::as_str) != Some("agent") {
        return None;
    }
    match args.get(2).map(String::as_str) {
        Some("install-hooks") => {
            set_hooks(true);
            return Some(0);
        }
        Some("remove-hooks") => {
            set_hooks(false);
            return Some(0);
        }
        Some("codex-notify") => {
            let raw = args.get(3).map(String::as_str).unwrap_or("");
            if let Some((state, project, detail)) = parse_codex_notify(raw) {
                let mut fwd = vec![state, "--name".into(), "Codex".into()];
                if let Some(p) = project {
                    fwd.push("--project".into());
                    fwd.push(p);
                }
                let _ = send_with(&fwd, detail);
            }
            return Some(0);
        }
        _ => {}
    }
    if args.get(2).map(String::as_str) == Some("ask") {
        ask(&args[3..]);
        return Some(0);
    }
    Some(if send(&args[2..]).is_some() { 0 } else { 1 })
}
