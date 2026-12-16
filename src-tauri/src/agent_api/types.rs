use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize};
use std::sync::{mpsc, Mutex};

pub(super) const MAX_HEAD: usize = 8192;
pub(super) const MAX_BODY: usize = 8192;
pub(super) const MAX_CONNECTIONS: usize = 8;
pub(super) const MAX_SSE_SUBSCRIBERS: usize = 8;
pub(super) const SSE_CHANNEL_CAP: usize = 32;
pub(super) const ASK_WAIT: u64 = 120;
pub(super) const ASK_TIMEOUT_MIN: u64 = 5;
pub(super) const ASK_TIMEOUT_MAX: u64 = 300;
pub(super) const DETAIL_MAX: usize = 600;
pub(super) const SESSION_ID_MAX: usize = 64;
pub(super) const MAX_SESSIONS: usize = 8;
pub(super) const DONE_AUTO_CLEAR_MS: u64 = 8_000;
pub(super) const BADGE_MAX: usize = 32;
pub(super) const MAX_ACTIONS: usize = 4;
pub(super) const ACTION_ID_MAX: usize = 48;
pub(super) const ACTION_LABEL_MAX: usize = 48;
pub(super) const ACTION_STYLE_MAX: usize = 24;
pub(super) const ACTION_URL_MAX: usize = 512;
pub(super) const SETTING: &str = "fern-agent-api";

pub(super) static ACTIVE: AtomicUsize = AtomicUsize::new(0);
pub(super) static NEXT_ASK: AtomicU64 = AtomicU64::new(1);
pub(super) static STARTED: AtomicBool = AtomicBool::new(false);
pub(super) static ENABLED: AtomicBool = AtomicBool::new(false);
pub(super) static WATCHDOG_STARTED: AtomicBool = AtomicBool::new(false);
pub(super) type Decision = (bool, Vec<usize>);
pub(super) static PENDING: Mutex<Option<HashMap<u64, mpsc::Sender<Decision>>>> = Mutex::new(None);
pub(super) static SSE_SUBSCRIBERS: Mutex<Vec<mpsc::SyncSender<String>>> = Mutex::new(Vec::new());

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct OwnerTrack {
    pub(super) pid: u32,
    pub(super) start_time: u64,
}

#[derive(Clone)]
pub(super) struct SessionEntry {
    pub(super) session_id: String,
    pub(super) activity: Activity,
    pub(super) owner: Option<OwnerTrack>,
    pub(super) last_ts: u64,
    pub(super) updated_at_ms: u64,
    pub(super) done_expires_at_ms: Option<u64>,
}

#[derive(Default)]
pub(super) struct SessionStore {
    pub(super) entries: HashMap<String, SessionEntry>,
}

pub(super) static SESSIONS: std::sync::OnceLock<Mutex<SessionStore>> = std::sync::OnceLock::new();

pub(super) fn sessions_store() -> &'static Mutex<SessionStore> {
    SESSIONS.get_or_init(|| Mutex::new(SessionStore::default()))
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub(super) struct CardAction {
    pub(super) id: String,
    pub(super) label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) style: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) url: Option<String>,
}

#[derive(Deserialize)]
pub(super) struct Incoming {
    pub(super) state: String,
    pub(super) session_id: Option<String>,
    pub(super) name: Option<String>,
    pub(super) project: Option<String>,
    pub(super) window: Option<u64>,
    pub(super) detail: Option<String>,
    pub(super) ts: Option<u64>,
    pub(super) owner_pid: Option<u32>,
    pub(super) owner_start: Option<u64>,
    pub(super) progress: Option<f32>,
    pub(super) badge: Option<String>,
    pub(super) actions: Option<Vec<CardAction>>,
}

#[derive(Deserialize)]
pub(super) struct IncomingAsk {
    pub(super) session_id: Option<String>,
    pub(super) name: Option<String>,
    pub(super) project: Option<String>,
    pub(super) window: Option<u64>,
    pub(super) tool: Option<String>,
    pub(super) detail: Option<String>,
    pub(super) questions: Option<Vec<AskQuestion>>,
    pub(super) actions: Option<Vec<CardAction>>,
    pub(super) timeout_secs: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct AskQuestion {
    pub(super) question: String,
    pub(super) options: Vec<String>,
}

#[derive(Serialize, Clone)]
pub struct Ask {
    pub(super) id: u64,
    pub(super) tool: Option<String>,
    pub(super) detail: Option<String>,
    pub(super) questions: Option<Vec<AskQuestion>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) actions: Option<Vec<CardAction>>,
}

#[derive(Serialize, Clone)]
pub struct Activity {
    pub(super) state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) session_id: Option<String>,
    pub(super) name: Option<String>,
    pub(super) project: Option<String>,
    pub(super) window: Option<u64>,
    pub(super) detail: Option<String>,
    pub(super) ask: Option<Ask>,
    pub(super) cancelled: Option<u64>,
    pub(super) quiet: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) progress: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) badge: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) actions: Option<Vec<CardAction>>,
}

#[derive(Serialize, Clone)]
pub struct IntegrationStatus {
    pub id: &'static str,
    pub name: &'static str,
    pub detected: bool,
    pub hooks_installed: bool,
    pub config_path: Option<String>,
}

pub fn data_dir() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|dir| PathBuf::from(dir).join("com.kagangungor.fern"))
}

pub(super) fn config_path() -> Option<PathBuf> {
    data_dir().map(|dir| dir.join("agent.json"))
}

pub(super) fn state_of(raw: &str) -> Option<Option<&'static str>> {
    match raw.trim().to_ascii_lowercase().replace('-', "_").as_str() {
        "working" | "thinking" | "running" => Some(Some("working")),
        "tool" | "tool_running" => Some(Some("tool")),
        "needs_input" | "input" | "waiting" => Some(Some("needs_input")),
        "done" | "completed" | "complete" | "finished" => Some(Some("done")),
        "error" | "failed" => Some(Some("error")),
        "clear" | "idle" | "stop" => Some(None),
        _ => None,
    }
}

pub(super) fn clean(text: Option<String>, limit: usize) -> Option<String> {
    let cleaned: String = text?.chars().filter(|c| !c.is_control()).take(limit).collect();
    let cleaned = cleaned.trim().to_string();
    (!cleaned.is_empty()).then_some(cleaned)
}

pub(super) fn clamp_progress(progress: Option<f32>) -> Option<f32> {
    progress.filter(|p| p.is_finite()).map(|p| p.clamp(0.0, 1.0))
}

pub(super) fn clamp_ask_timeout(timeout_secs: Option<u64>) -> u64 {
    timeout_secs
        .map(|t| t.clamp(ASK_TIMEOUT_MIN, ASK_TIMEOUT_MAX))
        .unwrap_or(ASK_WAIT)
}

pub(super) fn sanitize_action_url(url: Option<String>) -> Option<String> {
    let cleaned = clean(url, ACTION_URL_MAX)?;
    let lower = cleaned.to_ascii_lowercase();
    if (lower.starts_with("http://") || lower.starts_with("https://"))
        && !cleaned.chars().any(char::is_whitespace)
    {
        Some(cleaned)
    } else {
        None
    }
}

pub(super) fn sanitize_actions(actions: Option<Vec<CardAction>>) -> Option<Vec<CardAction>> {
    let cleaned: Vec<CardAction> = actions?
        .into_iter()
        .filter_map(|action| {
            let id = clean(Some(action.id), ACTION_ID_MAX)?;
            let label = clean(Some(action.label), ACTION_LABEL_MAX)?;
            Some(CardAction {
                id,
                label,
                style: clean(action.style, ACTION_STYLE_MAX),
                url: sanitize_action_url(action.url),
            })
        })
        .take(MAX_ACTIONS)
        .collect();
    (!cleaned.is_empty()).then_some(cleaned)
}

pub(super) fn capabilities_json() -> serde_json::Value {
    serde_json::json!({
        "apiVersion": 2,
        "endpoints": ["/v2/capabilities", "/v2/activity", "/v2/ask", "/v2/events"],
        "v1Compat": true,
        "features": ["sse", "rich_actions", "progress"],
    })
}
