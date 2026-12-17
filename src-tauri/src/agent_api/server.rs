use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::Ordering;
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::AppHandle;

use super::integrations::set_hooks;
use super::sessions::{
    derive_session_id, dismiss, emit_sessions, is_user_quiet, now_epoch_ms,
    resolved_ask_activity, start_owner_watchdog, wait_for_answer,
};
use super::types::{
    capabilities_json, clamp_ask_timeout, clamp_progress, clean, config_path, sanitize_actions,
    sessions_store, state_of, Activity, Ask, AskQuestion, Incoming, IncomingAsk, OwnerTrack,
    ACTIVE, ASK_WAIT, BADGE_MAX, DETAIL_MAX, ENABLED, MAX_BODY, MAX_CONNECTIONS, MAX_HEAD,
    MAX_SSE_SUBSCRIBERS, NEXT_ASK, PENDING, SETTING, SSE_CHANNEL_CAP, SSE_SUBSCRIBERS, STARTED,
};

pub(super) fn register_sse_subscriber_in(
    list: &Mutex<Vec<mpsc::SyncSender<String>>>,
) -> Option<mpsc::Receiver<String>> {
    let mut subs = list.lock().ok()?;
    if subs.len() >= MAX_SSE_SUBSCRIBERS {
        subs.retain(|tx| {
            !matches!(
                tx.try_send(": keepalive\n\n".to_string()),
                Err(mpsc::TrySendError::Disconnected(_))
            )
        });
    }
    if subs.len() >= MAX_SSE_SUBSCRIBERS {
        return None;
    }
    let (tx, rx) = mpsc::sync_channel(SSE_CHANNEL_CAP);
    subs.push(tx);
    Some(rx)
}

pub(super) fn broadcast_sse_in(list: &Mutex<Vec<mpsc::SyncSender<String>>>, event: &str, data_json: &str) {
    let payload = format!("event: {event}\ndata: {data_json}\n\n");
    if let Ok(mut subs) = list.lock() {
        subs.retain(|tx| match tx.try_send(payload.clone()) {
            Ok(()) | Err(mpsc::TrySendError::Full(_)) => true,
            Err(mpsc::TrySendError::Disconnected(_)) => false,
        });
    }
}

pub(super) fn broadcast_sse(event: &str, data_json: &str) {
    broadcast_sse_in(&SSE_SUBSCRIBERS, event, data_json);
}

fn close_all_sse_subscribers() {
    if let Ok(mut subs) = SSE_SUBSCRIBERS.lock() {
        subs.clear();
    }
}

fn random_token() -> Option<String> {
    use windows::Win32::Security::Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG};
    let mut bytes = [0u8; 24];
    // SAFETY: `bytes` is a valid writable stack buffer and `BCRYPT_USE_SYSTEM_PREFERRED_RNG` requires no algorithm handle.
    unsafe { BCryptGenRandom(None, &mut bytes, BCRYPT_USE_SYSTEM_PREFERRED_RNG) }.ok().ok()?;
    Some(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn reply(stream: &mut TcpStream, status: &str) {
    let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
}

fn reply_json(stream: &mut TcpStream, body: &str) {
    let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

struct ActiveGuard(bool);

impl ActiveGuard {
    fn release(&mut self) {
        if self.0 {
            self.0 = false;
            ACTIVE.fetch_sub(1, Ordering::SeqCst);
        }
    }
}

impl Drop for ActiveGuard {
    fn drop(&mut self) {
        self.release();
    }
}

fn handle_activity(stream: &mut TcpStream, app: &AppHandle, body: &[u8], v2: bool) {
    let Ok(req) = serde_json::from_slice::<Incoming>(body) else {
        return reply(stream, "400 Bad Request");
    };
    let Some(state) = state_of(&req.state) else {
        return reply(stream, "400 Bad Request");
    };
    let now_ms = now_epoch_ms();
    let ts = req.ts.unwrap_or(now_ms);
    let name = clean(req.name, 48);
    let project = clean(req.project, 48);
    let sid = derive_session_id(
        req.session_id.as_deref(),
        req.window,
        req.owner_pid,
        name.as_deref(),
        project.as_deref(),
    );
    let owner = match (req.owner_pid, req.owner_start) {
        (Some(pid), Some(start_time)) if pid > 0 => Some(OwnerTrack { pid, start_time }),
        _ => None,
    };

    let quiet = is_user_quiet();
    let progress = if v2 { clamp_progress(req.progress) } else { None };
    let badge = if v2 { clean(req.badge, BADGE_MAX) } else { None };
    let actions = if v2 { sanitize_actions(req.actions) } else { None };
    let activity = state.map(|s| Activity {
        state: s,
        session_id: Some(sid.clone()),
        name,
        project,
        window: req.window,
        detail: clean(req.detail, DETAIL_MAX),
        ask: None,
        cancelled: None,
        quiet: quiet.then_some(true),
        progress,
        badge,
        actions,
    });

    let emitted_sessions = sessions_store()
        .lock()
        .ok()
        .and_then(|mut store| {
            store
                .upsert_activity(sid.clone(), state, activity, req.ts, owner, now_ms)
                .then(|| store.sorted_activities())
        });
    if let Some(sessions) = emitted_sessions {
        emit_sessions(app, &sessions);
    }

    if v2 {
        let resp = serde_json::json!({
            "ok": true,
            "apiVersion": 2,
            "state": state,
            "session_id": sid,
            "ts": ts,
        })
        .to_string();
        reply_json(stream, &resp);
    } else {
        reply(stream, "204 No Content");
    }
}

fn handle_ask(stream: &mut TcpStream, app: &AppHandle, body: &[u8], v2: bool) {
    let Ok(req) = serde_json::from_slice::<IncomingAsk>(body) else {
        return reply(stream, "400 Bad Request");
    };
    let id = NEXT_ASK.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = mpsc::channel();
    if let Ok(mut map) = PENDING.lock() {
        map.get_or_insert_with(HashMap::new).insert(id, tx);
    }
    let (name, project, window) = (clean(req.name, 48), clean(req.project, 48), req.window);
    let sid = derive_session_id(
        req.session_id.as_deref(),
        window,
        None,
        name.as_deref(),
        project.as_deref(),
    );
    let quiet = is_user_quiet();
    let actions = if v2 { sanitize_actions(req.actions) } else { None };
    let wait_secs = if v2 { clamp_ask_timeout(req.timeout_secs) } else { ASK_WAIT };
    let now_ms = now_epoch_ms();
    let activity = Activity {
        state: "needs_input",
        session_id: Some(sid.clone()),
        name: name.clone(),
        project: project.clone(),
        window,
        detail: None,
        ask: Some(Ask {
            id,
            tool: clean(req.tool, 48),
            detail: clean(req.detail, DETAIL_MAX),
            questions: req.questions.map(|list| {
                list.into_iter()
                    .take(4)
                    .filter_map(|q| {
                        let question = clean(Some(q.question), DETAIL_MAX)?;
                        Some(AskQuestion {
                            question,
                            options: q.options.into_iter().filter_map(|o| clean(Some(o), 80)).take(4).collect(),
                        })
                    })
                    .collect()
            }),
            actions,
        }),
        cancelled: None,
        quiet: quiet.then_some(true),
        progress: None,
        badge: None,
        actions: None,
    };
    if let Ok(mut store) = sessions_store().lock() {
        store.upsert_ask(sid.clone(), activity, now_ms);
        let sessions = store.sorted_activities();
        drop(store);
        emit_sessions(app, &sessions);
    }

    match wait_for_answer(stream, id, &rx, wait_secs) {
        Some((allow, choices)) => {
            let resolved = resolved_ask_activity(id, name, project, window);
            if let Ok(mut store) = sessions_store().lock() {
                store.resolve_ask(&sid, id, resolved, now_epoch_ms());
                let sessions = store.sorted_activities();
                drop(store);
                emit_sessions(app, &sessions);
            }
            if v2 {
                let body = serde_json::json!({
                    "allow": allow,
                    "choices": choices,
                    "apiVersion": 2,
                })
                .to_string();
                reply_json(stream, &body);
            } else if allow && !choices.is_empty() {
                let body = serde_json::json!({ "decision": "allow", "choices": choices }).to_string();
                reply_json(stream, &body);
            } else if allow {
                reply_json(stream, r#"{"decision":"allow"}"#);
            } else {
                reply_json(stream, r#"{"decision":"deny"}"#);
            }
        }
        None => {
            let resolved = resolved_ask_activity(id, name, project, window);
            if let Ok(mut store) = sessions_store().lock() {
                store.resolve_ask(&sid, id, resolved, now_epoch_ms());
                let sessions = store.sorted_activities();
                drop(store);
                emit_sessions(app, &sessions);
            }
            reply(stream, "204 No Content");
        }
    }
}

fn handle_sse(mut stream: TcpStream, rx: mpsc::Receiver<String>) {
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
    let headers = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: keep-alive\r\n\r\n";
    if stream.write_all(headers.as_bytes()).is_err() {
        return;
    }
    if stream.write_all(b"event: ready\ndata: {\"apiVersion\":2}\n\n").is_err() || stream.flush().is_err() {
        return;
    }
    while ENABLED.load(Ordering::Relaxed) {
        match rx.recv_timeout(Duration::from_secs(15)) {
            Ok(payload) => {
                if stream.write_all(payload.as_bytes()).is_err() || stream.flush().is_err() {
                    break;
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if !ENABLED.load(Ordering::Relaxed) {
                    break;
                }
                if stream.write_all(b": keepalive\n\n").is_err() || stream.flush().is_err() {
                    break;
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
}

fn handle(mut stream: TcpStream, app: &AppHandle, token: &str, active_guard: &mut ActiveGuard) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let mut buf = Vec::new();
    let mut chunk = [0u8; 1024];
    let head_end = loop {
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => return,
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
        }
        if let Some(pos) = find(&buf, b"\r\n\r\n") {
            break pos + 4;
        }
        if buf.len() > MAX_HEAD {
            return reply(&mut stream, "431 Request Header Fields Too Large");
        }
    };

    let head = String::from_utf8_lossy(&buf[..head_end]).into_owned();
    let mut lines = head.split("\r\n");
    let request_line = lines.next().unwrap_or_default();
    let mut parts = request_line.split_whitespace();
    let (Some(method), Some(raw_path)) = (parts.next(), parts.next()) else {
        return reply(&mut stream, "400 Bad Request");
    };
    let path = raw_path.split('?').next().unwrap_or(raw_path);

    let mut auth = "";
    let mut length: usize = 0;
    for line in lines {
        if let Some((name, val)) = line.split_once(':') {
            let (name, val) = (name.trim(), val.trim());
            if name.eq_ignore_ascii_case("authorization") {
                auth = val;
            } else if name.eq_ignore_ascii_case("content-length") {
                length = val.parse().unwrap_or(0);
            }
        }
    }

    if !same(auth.strip_prefix("Bearer ").unwrap_or_default(), token) {
        return reply(&mut stream, "401 Unauthorized");
    }
    if length > MAX_BODY {
        return reply(&mut stream, "413 Payload Too Large");
    }

    let mut body = buf[head_end..].to_vec();
    while body.len() < length {
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => return,
            Ok(n) => body.extend_from_slice(&chunk[..n]),
        }
    }
    body.truncate(length);

    match (method, path) {
        ("POST", "/activity") => handle_activity(&mut stream, app, &body, false),
        ("POST", "/v2/activity") => handle_activity(&mut stream, app, &body, true),
        ("POST", "/ask") => handle_ask(&mut stream, app, &body, false),
        ("POST", "/v2/ask") => handle_ask(&mut stream, app, &body, true),
        ("GET", "/v2/capabilities") => {
            let body = capabilities_json().to_string();
            reply_json(&mut stream, &body);
        }
        ("GET", "/v2/events") => {
            let Some(rx) = register_sse_subscriber_in(&SSE_SUBSCRIBERS) else {
                return reply(&mut stream, "503 Service Unavailable");
            };
            active_guard.release();
            handle_sse(stream, rx);
        }
        _ => reply(&mut stream, "404 Not Found"),
    }
}

pub fn set_enabled(app: &AppHandle, enable: bool) {
    ENABLED.store(enable, Ordering::SeqCst);
    if !enable {
        close_all_sse_subscribers();
        dismiss(app, None);
    }
    std::thread::spawn(move || set_hooks(enable));
    if enable {
        start(app.clone());
    }
}

pub fn start(app: AppHandle) {
    let enabled = crate::utils::get_setting_str(&app, SETTING).as_deref() == Some("true");
    ENABLED.store(enabled, Ordering::SeqCst);
    if !enabled {
        return;
    }
    start_owner_watchdog(app.clone());
    std::thread::spawn(|| set_hooks(true));
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let Some(token) = random_token() else {
        STARTED.store(false, Ordering::SeqCst);
        return;
    };
    let Ok(listener) = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0))) else {
        STARTED.store(false, Ordering::SeqCst);
        return;
    };
    let Ok(addr) = listener.local_addr() else {
        STARTED.store(false, Ordering::SeqCst);
        return;
    };
    let Some(path) = config_path() else {
        STARTED.store(false, Ordering::SeqCst);
        return;
    };
    let config = serde_json::json!({ "port": addr.port(), "token": token }).to_string();
    if std::fs::write(&path, config).is_err() {
        STARTED.store(false, Ordering::SeqCst);
        return;
    }

    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { continue };
            if !ENABLED.load(Ordering::Relaxed) {
                continue;
            }
            if !stream.peer_addr().map(|a| a.ip().is_loopback()).unwrap_or(false) {
                continue;
            }
            if ACTIVE.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
                ACTIVE.fetch_sub(1, Ordering::SeqCst);
                continue;
            }
            let app = app.clone();
            let token = token.clone();
            std::thread::spawn(move || {
                let mut guard = ActiveGuard(true);
                handle(stream, &app, &token, &mut guard);
            });
        }
    });
}
