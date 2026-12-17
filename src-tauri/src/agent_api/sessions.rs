use std::net::TcpStream;
use std::sync::atomic::Ordering;
use std::sync::mpsc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use super::server::broadcast_sse;
use super::types::{
    clean, sessions_store, Activity, Decision, OwnerTrack, SessionEntry, SessionStore,
    DONE_AUTO_CLEAR_MS, MAX_SESSIONS, PENDING, SESSION_ID_MAX, WATCHDOG_STARTED,
};

pub(super) fn derive_session_id(
    explicit: Option<&str>,
    window: Option<u64>,
    owner_pid: Option<u32>,
    name: Option<&str>,
    project: Option<&str>,
) -> String {
    if let Some(id) = explicit.and_then(|s| clean(Some(s.to_string()), SESSION_ID_MAX)) {
        return id;
    }
    if let Some(w) = window.filter(|&w| w > 0) {
        return format!("win:{w}");
    }
    if let Some(pid) = owner_pid.filter(|&p| p > 0) {
        return format!("pid:{pid}");
    }
    let n = name.unwrap_or("").trim().to_ascii_lowercase();
    let p = project.unwrap_or("").trim().to_ascii_lowercase();
    if !n.is_empty() || !p.is_empty() {
        return format!("np:{n}:{p}");
    }
    "default".to_string()
}

fn activity_priority(a: &Activity) -> u8 {
    if a.ask.is_some() {
        return 5;
    }
    match a.state {
        "needs_input" => 4,
        "error" => 3,
        "working" | "tool" => 2,
        "done" => 1,
        _ => 0,
    }
}

impl SessionStore {
    pub(super) fn sorted_activities(&self) -> Vec<Activity> {
        let mut items: Vec<&SessionEntry> = self.entries.values().collect();
        items.sort_by(|a, b| {
            activity_priority(&b.activity)
                .cmp(&activity_priority(&a.activity))
                .then_with(|| b.updated_at_ms.cmp(&a.updated_at_ms))
                .then_with(|| a.session_id.cmp(&b.session_id))
        });
        items.into_iter().map(|e| e.activity.clone()).collect()
    }

    fn evict_if_full(&mut self) {
        while self.entries.len() > MAX_SESSIONS {
            let victim = self
                .entries
                .values()
                .min_by(|a, b| {
                    activity_priority(&a.activity)
                        .cmp(&activity_priority(&b.activity))
                        .then_with(|| a.updated_at_ms.cmp(&b.updated_at_ms))
                })
                .map(|e| e.session_id.clone());
            if let Some(key) = victim {
                self.entries.remove(&key);
            } else {
                break;
            }
        }
    }

    pub(super) fn upsert_activity(
        &mut self,
        sid: String,
        state: Option<&'static str>,
        mut activity: Option<Activity>,
        req_ts: Option<u64>,
        owner: Option<OwnerTrack>,
        now_ms: u64,
    ) -> bool {
        if let Some(existing) = self.entries.get(&sid) {
            if is_stale_timestamp(req_ts, existing.last_ts) {
                return false;
            }
        }
        let Some(state_str) = state else {
            return self.entries.remove(&sid).is_some();
        };
        let Some(mut act) = activity.take() else {
            return false;
        };
        act.session_id = Some(sid.clone());

        // Preserve a pending interactive ask on the same session against incoming working/tool pings.
        if let Some(existing) = self.entries.get(&sid) {
            if let Some(ref pending_ask) = existing.activity.ask {
                if act.ask.is_none()
                    && act.cancelled != Some(pending_ask.id)
                    && matches!(state_str, "working" | "tool")
                {
                    return false;
                }
            }
        }

        let ts = req_ts.unwrap_or(now_ms);
        let done_expires_at_ms = (state_str == "done").then_some(now_ms.saturating_add(DONE_AUTO_CLEAR_MS));
        let next_owner = if state_str == "done" {
            None
        } else {
            owner.or_else(|| self.entries.get(&sid).and_then(|e| e.owner.clone()))
        };

        self.entries.insert(
            sid.clone(),
            SessionEntry {
                session_id: sid,
                activity: act,
                owner: next_owner,
                last_ts: ts,
                updated_at_ms: now_ms,
                done_expires_at_ms,
            },
        );
        self.evict_if_full();
        true
    }

    pub(super) fn upsert_ask(&mut self, sid: String, mut activity: Activity, now_ms: u64) {
        activity.session_id = Some(sid.clone());
        let prev_owner = self.entries.get(&sid).and_then(|e| e.owner.clone());
        let prev_ts = self.entries.get(&sid).map(|e| e.last_ts).unwrap_or(0);
        self.entries.insert(
            sid.clone(),
            SessionEntry {
                session_id: sid,
                activity,
                owner: prev_owner,
                last_ts: prev_ts.max(now_ms),
                updated_at_ms: now_ms,
                done_expires_at_ms: None,
            },
        );
        self.evict_if_full();
    }

    pub(super) fn resolve_ask(&mut self, sid: &str, ask_id: u64, mut resolved: Activity, now_ms: u64) {
        resolved.session_id = Some(sid.to_string());
        if let Some(entry) = self.entries.get_mut(sid) {
            if entry.activity.ask.as_ref().is_some_and(|a| a.id == ask_id) {
                entry.activity = resolved;
                entry.updated_at_ms = now_ms;
                entry.done_expires_at_ms = None;
            }
        }
    }

    pub(super) fn dismiss(&mut self, session_id: Option<&str>) -> bool {
        match session_id {
            Some(sid) => self.entries.remove(sid).is_some(),
            None => {
                let had = !self.entries.is_empty();
                self.entries.clear();
                had
            }
        }
    }

    pub(super) fn prune_expired_and_dead<F>(&mut self, now_ms: u64, is_alive: F) -> bool
    where
        F: Fn(&OwnerTrack) -> bool,
    {
        let before = self.entries.len();
        self.entries.retain(|_, entry| {
            if entry.done_expires_at_ms.is_some_and(|exp| now_ms >= exp) {
                return false;
            }
            if let Some(ref owner) = entry.owner {
                if !is_alive(owner) {
                    return false;
                }
            }
            true
        });
        self.entries.len() != before
    }
}

pub(super) fn emit_sessions(app: &AppHandle, sessions: &[Activity]) {
    let primary = sessions.first().cloned();
    if let Ok(json) = serde_json::to_string(&primary) {
        broadcast_sse("activity", &json);
    }
    let _ = app.emit("agent-sessions", sessions);
    let _ = app.emit("agent-activity", primary);
}

pub fn current_sessions() -> Vec<Activity> {
    sessions_store()
        .lock()
        .map(|s| s.sorted_activities())
        .unwrap_or_default()
}

pub(super) fn is_stale_timestamp(incoming: Option<u64>, last: u64) -> bool {
    matches!(incoming, Some(ts) if ts > 0 && ts < last)
}

pub(super) fn now_epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub(super) fn process_start_time(pid: u32) -> Option<u64> {
    use windows::Win32::Foundation::{CloseHandle, FILETIME};
    use windows::Win32::System::Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    if pid == 0 {
        return None;
    }
    // SAFETY: Opens `pid` with read-only limited-query access, fills stack-owned `FILETIME` out-params, and closes `handle` via `CloseHandle`.
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let (mut created, mut exited, mut kernel, mut user) = (
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
        );
        let ok = GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user).is_ok();
        let _ = CloseHandle(handle);
        if !ok {
            return None;
        }
        Some(((created.dwHighDateTime as u64) << 32) | (created.dwLowDateTime as u64))
    }
}

fn is_owner_alive(track: &OwnerTrack) -> bool {
    process_start_time(track.pid).is_some_and(|st| st == track.start_time)
}

pub(super) fn is_user_quiet() -> bool {
    use windows::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
    };
    // SAFETY: `SHQueryUserNotificationState` writes to an internal out-param with no caller-provided pointers.
    unsafe {
        match SHQueryUserNotificationState() {
            Ok(state) => state == QUNS_BUSY || state == QUNS_RUNNING_D3D_FULL_SCREEN || state == QUNS_PRESENTATION_MODE,
            Err(_) => false,
        }
    }
}

pub(super) fn start_owner_watchdog(app: AppHandle) {
    if WATCHDOG_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(1));
        let now = now_epoch_ms();
        let next_sessions = sessions_store()
            .lock()
            .ok()
            .and_then(|mut store| {
                if store.entries.is_empty() {
                    return None;
                }
                if store.prune_expired_and_dead(now, is_owner_alive) {
                    Some(store.sorted_activities())
                } else {
                    None
                }
            });
        if let Some(sessions) = next_sessions {
            emit_sessions(&app, &sessions);
        }
    });
}

pub fn answer(id: u64, allow: bool, choices: Vec<usize>) {
    let sender = PENDING.lock().ok().and_then(|mut map| map.as_mut().and_then(|m| m.remove(&id)));
    if let Some(sender) = sender {
        let _ = sender.send((allow, choices));
    }
}

pub fn dismiss(app: &AppHandle, session_id: Option<String>) {
    let next = sessions_store()
        .lock()
        .ok()
        .map(|mut store| {
            store.dismiss(session_id.as_deref());
            store.sorted_activities()
        })
        .unwrap_or_default();
    emit_sessions(app, &next);
}

pub(super) fn resolved_ask_activity(
    id: u64,
    name: Option<String>,
    project: Option<String>,
    window: Option<u64>,
) -> Activity {
    Activity {
        state: "working",
        session_id: None,
        name,
        project,
        window,
        detail: None,
        ask: None,
        cancelled: Some(id),
        quiet: None,
        progress: None,
        badge: None,
        actions: None,
    }
}

pub(super) fn wait_for_answer(
    stream: &mut TcpStream,
    id: u64,
    rx: &mpsc::Receiver<Decision>,
    timeout_secs: u64,
) -> Option<Decision> {
    let _ = stream.set_nonblocking(true);
    let mut waited = 0;
    while waited < timeout_secs {
        if let Ok(decision) = rx.recv_timeout(Duration::from_secs(1)) {
            let _ = stream.set_nonblocking(false);
            return Some(decision);
        }
        waited += 1;
        let mut probe = [0u8; 1];
        if matches!(stream.peek(&mut probe), Ok(0)) {
            break;
        }
    }
    if let Ok(mut map) = PENDING.lock() {
        if let Some(map) = map.as_mut() {
            map.remove(&id);
        }
    }
    let _ = stream.set_nonblocking(false);
    None
}
