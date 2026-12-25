use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Manager};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const MAX_LOG_BYTES: u64 = 1_000_000;
const LOG_FILE: &str = "fern.log";
const REPORT_FILE: &str = "diagnostics.txt";
const HITBOX_INTERVAL_MS: i64 = 250;

static LOG_DIR: OnceLock<PathBuf> = OnceLock::new();
static LOG_LOCK: Mutex<()> = Mutex::new(());
static HITBOX_LOGGING: AtomicBool = AtomicBool::new(false);
static LAST_HITBOX_MS: [AtomicI64; 2] = [AtomicI64::new(0), AtomicI64::new(0)];

pub static HOOK_EVENTS: AtomicI64 = AtomicI64::new(0);
pub static HOOK_LAST_EVENT_MS: AtomicI64 = AtomicI64::new(0);

pub fn init() {
    let Ok(appdata) = std::env::var("APPDATA") else { return };
    let dir = PathBuf::from(appdata).join("com.kagangungor.fern").join("logs");
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let _ = LOG_DIR.set(dir.clone());
    remove_stale_report(&dir, env!("CARGO_PKG_VERSION"));
    install_panic_hook();
    log(&format!(
        "---- Fern {} starting (pid {}) ----",
        env!("CARGO_PKG_VERSION"),
        std::process::id()
    ));
}

fn report_matches_version(content: &str, version: &str) -> bool {
    content
        .lines()
        .take(8)
        .any(|line| line.trim().strip_prefix("Fern:").map(str::trim) == Some(version))
}

fn remove_stale_report(dir: &std::path::Path, current_version: &str) {
    let path = dir.join(REPORT_FILE);
    let Ok(content) = fs::read_to_string(&path) else { return };
    if !report_matches_version(&content, current_version) {
        let _ = fs::remove_file(&path);
    }
}

pub fn log_dir() -> Option<PathBuf> {
    LOG_DIR.get().cloned()
}

pub fn log(msg: &str) {
    let Some(dir) = LOG_DIR.get() else { return };
    let _guard = LOG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = dir.join(LOG_FILE);
    if fs::metadata(&path).map(|m| m.len() > MAX_LOG_BYTES).unwrap_or(false) {
        let _ = fs::rename(&path, dir.join("fern.old.log"));
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
        let stamp = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
        let _ = writeln!(f, "[{stamp}] {msg}");
    }
}

fn install_panic_hook() {
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let thread = std::thread::current();
        let name = thread.name().unwrap_or("<unnamed>");
        let backtrace = std::backtrace::Backtrace::force_capture();
        log(&format!("PANIC on thread '{name}': {info}\n{backtrace}"));
        default_hook(info);
    }));
}

pub fn watch_main_thread(app: AppHandle) {
    let _ = std::thread::Builder::new()
        .name("main-thread-watchdog".into())
        .spawn(move || {
            let interval = std::time::Duration::from_secs(10);
            loop {
                std::thread::sleep(interval);
                let (tx, rx) = std::sync::mpsc::sync_channel::<()>(1);
                if app
                    .run_on_main_thread(move || {
                        let _ = tx.send(());
                    })
                    .is_err()
                {
                    return;
                }
                match rx.recv_timeout(interval) {
                    Ok(()) => {}
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                        log("main thread has not responded for 10 s");
                        let started = std::time::Instant::now();
                        if rx.recv().is_ok() {
                            log(&format!(
                                "main thread responded again after {} s",
                                10 + started.elapsed().as_secs()
                            ));
                        } else {
                            return;
                        }
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
        });
}

pub fn set_hitbox_logging(enabled: bool) {
    HITBOX_LOGGING.store(enabled, Ordering::Relaxed);
    log(&format!("hit-test logging {}", if enabled { "enabled" } else { "disabled" }));
}

pub fn hitbox_logging() -> bool {
    HITBOX_LOGGING.load(Ordering::Relaxed)
}

pub fn hitbox_log(slot: usize, now_ms: i64, line: impl FnOnce() -> String) {
    if !hitbox_logging() {
        return;
    }
    if now_ms - LAST_HITBOX_MS[slot].load(Ordering::Relaxed) < HITBOX_INTERVAL_MS {
        return;
    }
    LAST_HITBOX_MS[slot].store(now_ms, Ordering::Relaxed);
    log(&line());
}

fn run_hidden(program: &str, args: &[&str]) -> Option<String> {
    std::process::Command::new(program)
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
}

fn reg_value(key: &str, name: &str) -> Option<String> {
    let out = run_hidden("reg", &["query", key, "/v", name])?;
    out.lines()
        .find(|l| l.trim_start().starts_with(name))
        .and_then(|l| l.split_whitespace().last())
        .map(str::to_string)
}

fn windows_version() -> String {
    const KEY: &str = r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion";
    let name = reg_value(KEY, "ProductName").unwrap_or_default();
    let display = reg_value(KEY, "DisplayVersion").unwrap_or_default();
    let build = reg_value(KEY, "CurrentBuildNumber").unwrap_or_default();
    let ubr = reg_value(KEY, "UBR")
        .and_then(|v| u32::from_str_radix(v.trim_start_matches("0x"), 16).ok())
        .map(|v| v.to_string())
        .unwrap_or_default();
    format!("{name} {display} (build {build}.{ubr})")
}

fn windows_theme() -> String {
    const KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
    let label = |name: &str| match reg_value(KEY, name).as_deref() {
        Some("0x0") | Some("0") => "dark",
        Some("0x1") | Some("1") => "light",
        _ => "unknown",
    };
    format!("apps={}, system={}", label("AppsUseLightTheme"), label("SystemUsesLightTheme"))
}

fn gpu_names() -> String {
    run_hidden("powershell", &["-NoProfile", "-Command", "(Get-CimInstance Win32_VideoController).Name -join ', '"])
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

fn running_conflicts() -> String {
    const WATCH: [&str; 9] = [
        "razer", "rzsynapse", "synapse", "logi", "lghub", "autohotkey", "powertoys", "displayfusion", "actualtools",
    ];
    let Some(out) = run_hidden("tasklist", &["/FO", "CSV", "/NH"]) else { return String::new() };
    let mut found: Vec<String> = out
        .lines()
        .filter_map(|l| l.split(',').next())
        .map(|n| n.trim_matches('"').to_string())
        .filter(|n| {
            let low = n.to_lowercase();
            WATCH.iter().any(|w| low.contains(w))
        })
        .collect();
    found.sort();
    found.dedup();
    found.join(", ")
}

fn sensitive_key(key: &str) -> bool {
    let k = key.to_lowercase();
    [
        "caldav",
        "ics",
        "token",
        "password",
        "email",
        "account",
        "url",
        "location",
        "weather-cached",
        "api_key",
        "apikey",
        "api-key",
        "secret",
        "auth",
        "credential",
        "bearer",
        "cookie",
    ]
    .iter()
    .any(|s| k.contains(s))
}

fn is_token_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-')
}

fn is_auth_token_char(b: u8) -> bool {
    b.is_ascii_graphic() && !matches!(b, b'"' | b'\'' | b',' | b';' | b')' | b']' | b'}' | b'<' | b'>')
}

fn is_query_value_char(b: u8) -> bool {
    is_auth_token_char(b) && !matches!(b, b'&' | b'#')
}

fn starts_with_ignore_ascii_case(bytes: &[u8], prefix: &[u8]) -> bool {
    bytes.len() >= prefix.len() && bytes[..prefix.len()].eq_ignore_ascii_case(prefix)
}

fn try_redact_url_userinfo(text: &str, i: usize) -> Option<(usize, usize)> {
    let rest = &text.as_bytes()[i..];
    let scheme_len = if starts_with_ignore_ascii_case(rest, b"https://") {
        8
    } else if starts_with_ignore_ascii_case(rest, b"http://") {
        7
    } else {
        return None;
    };
    let after_scheme = i + scheme_len;
    let mut saw_colon = false;
    for (rel, ch) in text[after_scheme..].char_indices() {
        match ch {
            '@' => {
                if saw_colon && rel > 0 {
                    return Some((after_scheme, after_scheme + rel));
                }
                return None;
            }
            ':' => saw_colon = true,
            '/' | '?' | '#' | '"' | '\'' | '<' | '>' => return None,
            c if c.is_whitespace() => return None,
            _ => {}
        }
    }
    None
}

fn try_redact_auth_header(bytes: &[u8], i: usize) -> Option<(usize, usize)> {
    if i > 0 && (bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_') {
        return None;
    }
    let rest = &bytes[i..];
    let kw_len = if starts_with_ignore_ascii_case(rest, b"Bearer") {
        6
    } else if starts_with_ignore_ascii_case(rest, b"Basic") {
        5
    } else {
        return None;
    };
    let mut pos = i + kw_len;
    let ws_start = pos;
    while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
        pos += 1;
    }
    if pos == ws_start {
        return None;
    }
    let tok_start = pos;
    while pos < bytes.len() && is_auth_token_char(bytes[pos]) {
        pos += 1;
    }
    if pos - tok_start >= 8 {
        Some((tok_start, pos))
    } else {
        None
    }
}

fn try_redact_assignment(bytes: &[u8], i: usize) -> Option<(usize, usize)> {
    let rest = &bytes[i..];
    if starts_with_ignore_ascii_case(rest, b"?key=") || starts_with_ignore_ascii_case(rest, b"&key=") {
        let val_start = i + 5;
        let mut pos = val_start;
        while pos < bytes.len() && is_query_value_char(bytes[pos]) {
            pos += 1;
        }
        return (pos - val_start >= 8).then_some((val_start, pos));
    }

    let key_len = if starts_with_ignore_ascii_case(rest, b"x-api-key") {
        if i > 0 && (bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_') {
            return None;
        }
        9
    } else {
        if i > 0 && bytes[i - 1].is_ascii_alphanumeric() {
            return None;
        }
        if starts_with_ignore_ascii_case(rest, b"api_key") || starts_with_ignore_ascii_case(rest, b"api-key") {
            7
        } else if starts_with_ignore_ascii_case(rest, b"apikey") {
            6
        } else {
            return None;
        }
    };

    let mut pos = i + key_len;
    if matches!(bytes.get(pos), Some(b'"' | b'\'')) {
        pos += 1;
        while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
            pos += 1;
        }
    }
    match bytes.get(pos).copied() {
        Some(b'=') => {
            pos += 1;
        }
        Some(b':') => {
            pos += 1;
            while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
                pos += 1;
            }
        }
        _ => return None,
    }
    if matches!(bytes.get(pos), Some(b'"' | b'\'')) {
        pos += 1;
    }

    let val_start = pos;
    while pos < bytes.len() && is_token_char(bytes[pos]) {
        pos += 1;
    }
    if pos - val_start >= 8 {
        Some((val_start, pos))
    } else {
        None
    }
}

fn try_redact_prefixed_key(bytes: &[u8], i: usize) -> Option<usize> {
    if i > 0 && (bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_') {
        return None;
    }
    let rest = &bytes[i..];
    let (prefix_len, min_tail) = if rest.starts_with(b"sk-ant-") {
        (7, 16)
    } else if rest.starts_with(b"sk-proj-") {
        (8, 16)
    } else if rest.starts_with(b"sk-") {
        (3, 16)
    } else if rest.starts_with(b"AIza") {
        (4, 20)
    } else {
        return None;
    };
    let tail_start = i + prefix_len;
    let mut pos = tail_start;
    while pos < bytes.len() && is_token_char(bytes[pos]) {
        pos += 1;
    }
    if pos - tail_start >= min_tail {
        Some(pos)
    } else {
        None
    }
}

fn redact_secrets(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < bytes.len() {
        if let Some((keep_end, skip_to)) = try_redact_url_userinfo(text, i)
            .or_else(|| try_redact_auth_header(bytes, i))
            .or_else(|| try_redact_assignment(bytes, i))
        {
            out.push_str(&text[i..keep_end]);
            out.push_str("[REDACTED]");
            i = skip_to;
        } else if let Some(skip_to) = try_redact_prefixed_key(bytes, i) {
            out.push_str("[REDACTED]");
            i = skip_to;
        } else {
            let ch = text[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn settings_snapshot() -> String {
    let Some(cache) = crate::state::SETTINGS_CACHE.get() else { return "(settings not loaded)".into() };
    let Ok(guard) = cache.lock() else { return "(settings locked)".into() };
    let mut keys: Vec<&String> = guard.keys().filter(|k| !sensitive_key(k)).collect();
    keys.sort();
    keys.iter().map(|k| format!("  {k} = {}", guard[*k])).collect::<Vec<_>>().join("\n")
}

fn tail(max_bytes: usize) -> String {
    let Some(dir) = LOG_DIR.get() else { return String::new() };
    let Ok(text) = fs::read_to_string(dir.join(LOG_FILE)) else { return String::new() };
    if text.len() <= max_bytes {
        return text;
    }
    let mut start = text.len() - max_bytes;
    while !text.is_char_boundary(start) {
        start += 1;
    }
    text[start..].to_string()
}

fn window_report(app: &AppHandle) -> String {
    let mut out = String::new();
    for (label, win) in app.webview_windows() {
        if !matches!(label.as_str(), "main" | "dock" | "overlay") && !label.starts_with("main-") && !label.starts_with("dock-") {
            continue;
        }
        let pos = win.outer_position().map(|p| format!("{},{}", p.x, p.y)).unwrap_or_else(|_| "?".into());
        let size = win.outer_size().map(|s| format!("{}x{}", s.width, s.height)).unwrap_or_else(|_| "?".into());
        let scale = win.scale_factor().unwrap_or(0.0);
        let css_scale = crate::state::window_css_scales()
            .lock()
            .ok()
            .and_then(|m| m.get(&label).copied())
            .map(|(sx, sy)| format!("{sx:.3}x{sy:.3}"))
            .unwrap_or_else(|| "unset".into());
        let visible = win.is_visible().unwrap_or(false);
        out.push_str(&format!("  {label}: pos={pos} size={size} scale={scale} css_scale={css_scale} visible={visible}\n"));
    }
    if let Ok(m) = crate::state::dock_rects().lock() {
        for (label, r) in m.iter() {
            out.push_str(&format!("  reported dock rect [{label}]: x={} y={} w={} h={}\n", r.x, r.y, r.width, r.height));
        }
    }
    if let Ok(m) = crate::state::notch_rects().lock() {
        for (label, r) in m.iter() {
            out.push_str(&format!("  reported notch rect [{label}]: x={} y={} w={} h={}\n", r.x, r.y, r.width, r.height));
        }
    }
    if let Ok(m) = crate::state::notch_overlap_rects().lock() {
        for (label, r) in m.iter() {
            out.push_str(&format!("  reported notch overlap rect [{label}]: x={} y={} w={} h={}\n", r.x, r.y, r.width, r.height));
        }
    }
    out
}

fn monitor_report(app: &AppHandle) -> String {
    let Ok(monitors) = app.available_monitors() else { return "  (unavailable)\n".into() };
    monitors
        .iter()
        .map(|m| {
            let p = m.position();
            let s = m.size();
            format!("  {} {}x{} at {},{} scale={}\n", m.name().cloned().unwrap_or_default(), s.width, s.height, p.x, p.y, m.scale_factor())
        })
        .collect()
}

pub fn build_report(app: &AppHandle) -> String {
    let exe = std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_default();
    let now = crate::services::now_ms();
    let last = HOOK_LAST_EVENT_MS.load(Ordering::Relaxed);
    let hook_age = if last == 0 { "never".to_string() } else { format!("{}ms ago", now - last) };
    let webview_gpu = if std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS")
        .map(|v| v.contains("--disable-gpu"))
        .unwrap_or(false)
    {
        "disabled"
    } else {
        "enabled"
    };

    let report = format!(
        "Fern diagnostics\n\
         ==================\n\
         Fern: {version}\n\
         Generated: {generated}\n\
         Windows: {windows}\n\
         Windows theme: {windows_theme}\n\
         WebView2: {webview}\n\
         WebView2 GPU: {webview_gpu}\n\
         GPU: {gpu}\n\
         Executable: {exe}\n\
         Elevated: {elevated}\n\
         Possibly conflicting apps running: {conflicts}\n\n\
         Monitors:\n{monitors}\n\
         Mouse hook: {events} events, last {hook_age}\n\
         {worker}\n\n\
         Windows:\n{windows_info}\n\
         Settings:\n{settings}\n\n\
         Recent log:\n{log}\n",
        version = env!("CARGO_PKG_VERSION"),
        generated = chrono::Local::now().format("%Y-%m-%d %H:%M:%S"),
        windows = windows_version(),
        windows_theme = windows_theme(),
        webview = tauri::webview_version().unwrap_or_else(|_| "unknown".into()),
        webview_gpu = webview_gpu,
        gpu = gpu_names(),
        exe = exe,
        elevated = crate::native_uninstall::is_elevated(),
        conflicts = { let c = running_conflicts(); if c.is_empty() { "none detected".into() } else { c } },
        monitors = monitor_report(app),
        events = HOOK_EVENTS.load(Ordering::Relaxed),
        hook_age = hook_age,
        worker = crate::services::mouse_worker_report(),
        windows_info = window_report(app),
        settings = redact_secrets(&settings_snapshot()),
        log = redact_secrets(&tail(24_000)),
    );

    if let Some(dir) = LOG_DIR.get() {
        let _ = fs::write(dir.join(REPORT_FILE), &report);
    }
    report
}

#[cfg(test)]
mod tests {
    use super::{redact_secrets, remove_stale_report, report_matches_version, sensitive_key, REPORT_FILE};

    #[test]
    fn report_matches_version_checks_header_exact_version() {
        let report = "Fern diagnostics\n==================\nFern: 2.4.0\nGenerated: 2026-12-17 07:30:00\n";
        assert!(report_matches_version(report, "2.4.0"));
        assert!(!report_matches_version(report, "2.4.1"));
        assert!(!report_matches_version(report, "2.1.3"));
        assert!(!report_matches_version("empty", "2.4.0"));
    }

    #[test]
    fn remove_stale_report_deletes_only_mismatched_version() {
        let dir = std::env::temp_dir().join(format!("fern-diag-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join(REPORT_FILE);

        std::fs::write(&path, "Fern diagnostics\n==================\nFern: 2.1.3\n").unwrap();
        remove_stale_report(&dir, "2.4.0");
        assert!(!path.exists());

        std::fs::write(&path, "Fern diagnostics\n==================\nFern: 2.4.0\n").unwrap();
        remove_stale_report(&dir, "2.4.0");
        assert!(path.exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sensitive_key_hides_secrets_and_keeps_harmless_settings() {
        assert!(sensitive_key("fern-ai-api-key"));
        assert!(sensitive_key("my_secret"));
        assert!(sensitive_key("auth-header"));
        assert!(sensitive_key("caldav-url"));
        assert!(sensitive_key("session_cookie"));
        assert!(sensitive_key("bearer_value"));
        assert!(sensitive_key("stored-credential"));
        assert!(sensitive_key("apikey"));
        assert!(sensitive_key("provider_api_key"));

        assert!(!sensitive_key("fern-mic-mute-hotkey"));
        assert!(!sensitive_key("fern-ai-provider"));
        assert!(!sensitive_key("fern-ai-model"));
        assert!(!sensitive_key("fern-dock-mode"));
    }

    #[test]
    fn redact_secrets_redacts_keys_headers_queries_and_url_userinfo() {
        assert_eq!(
            redact_secrets("err sk-ant-api03-1234567890abcdef done"),
            "err [REDACTED] done"
        );
        assert_eq!(
            redact_secrets("key=sk-proj-1234567890abcdef"),
            "key=[REDACTED]"
        );
        assert_eq!(
            redact_secrets("token sk-1234567890abcdef."),
            "token [REDACTED]"
        );
        assert_eq!(
            redact_secrets("google AIzaSyA1234567890abcdefgh end"),
            "google [REDACTED] end"
        );
        assert_eq!(
            redact_secrets("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def"),
            "Authorization: Bearer [REDACTED]"
        );
        assert_eq!(
            redact_secrets("Authorization: Basic dXNlcjpwYXNzMTIz"),
            "Authorization: Basic [REDACTED]"
        );
        assert_eq!(
            redact_secrets("x-api-key: secret_value_12345"),
            "x-api-key: [REDACTED]"
        );
        assert_eq!(
            redact_secrets("x-api-key=secret_value_12345 api_key=abcd123456 api-key=efgh123456 apikey=ijkl123456"),
            "x-api-key=[REDACTED] api_key=[REDACTED] api-key=[REDACTED] apikey=[REDACTED]"
        );
        assert_eq!(
            redact_secrets("https://example.com/v1?key=abcdef123456&alt=json&key=xyz987654321"),
            "https://example.com/v1?key=[REDACTED]&alt=json&key=[REDACTED]"
        );
        assert_eq!(
            redact_secrets("https://example.com/v1?key=ab%2Fcd%2Bef1234&alt=json#done"),
            "https://example.com/v1?key=[REDACTED]&alt=json#done"
        );
        assert_eq!(
            redact_secrets(r#"{"api_key": "secret_value_12345", "api-key":"another_secret_99"}"#),
            r#"{"api_key": "[REDACTED]", "api-key":"[REDACTED]"}"#
        );
        assert_eq!(
            redact_secrets("api_key: secret_value_12345 apikey: abcd123456"),
            "api_key: [REDACTED] apikey: [REDACTED]"
        );
        assert_eq!(
            redact_secrets("https://alice:s3cr3t@dav.example.com/cal"),
            "https://[REDACTED]@dav.example.com/cal"
        );
        assert_eq!(
            redact_secrets("http://kağan:şifre123@localhost:5232/dav"),
            "http://[REDACTED]@localhost:5232/dav"
        );
    }

    #[test]
    fn redact_secrets_preserves_normal_logs_and_turkish_unicode() {
        let normal = r"Loaded C:\Users\Kağan\AppData\Roaming\Fern task-id-1234567890 desk-top şğıöüçİ Basic mode";
        assert_eq!(redact_secrets(normal), normal);
        let no_pass_url = "https://dav.example.com:8443/cal contact@example.com";
        assert_eq!(redact_secrets(no_pass_url), no_pass_url);
    }
}
