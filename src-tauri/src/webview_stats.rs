//! Debug builds only: every few minutes, logs each WebView2 renderer process with the windows it
//! hosts, its private memory and CPU time, and each window's JS heap and DOM size. Finds which
//! window grows. Off unless `FERN_WEBVIEW_STATS=1` is set: it attaches DevTools and forces memory
//! dumps, which changes how the windows behave and fills the log.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Manager};
use webview2_com::{
    CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler,
    GetProcessExtendedInfosCompletedHandler,
};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Environment13, ICoreWebView2FrameInfo2, ICoreWebView2_20, COREWEBVIEW2_PROCESS_KIND,
};
use windows::Win32::Foundation::{CloseHandle, FILETIME};
use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX};
use windows::Win32::System::Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
use windows_core::{Interface, HSTRING};

const EVERY: Duration = Duration::from_secs(300);
const FIRST_AFTER: Duration = Duration::from_secs(60);
const PAGE_SCRIPT: &str = "JSON.stringify({heapMB:Math.round(((performance.memory&&performance.memory.usedJSHeapSize)||0)/1048576),heapTotalMB:Math.round(((performance.memory&&performance.memory.totalJSHeapSize)||0)/1048576),dom:document.getElementsByTagName('*').length,img:document.images.length,measures:performance.getEntriesByType('measure').length,top:Object.entries(performance.getEntriesByType('measure').reduce((m,e)=>(m[e.name]=(m[e.name]||0)+1,m),{})).sort((a,b)=>b[1]-a[1]).slice(0,12).map(e=>e[0].replace(/[^ -~]/g,'')+' '+e[1]).join(', '),marks:performance.getEntriesByType('mark').length})";

/// Seconds the Debugger domain stays on: first the scripts already alive are reported, then new ones.
const SCRIPT_SETTLE: Duration = Duration::from_secs(3);
const SCRIPT_WATCH: Duration = Duration::from_secs(10);

static SCRIPT_COUNTS: Mutex<Option<HashMap<String, u32>>> = Mutex::new(None);

thread_local! {
    static RECEIVERS: std::cell::RefCell<Vec<(webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2DevToolsProtocolEventReceiver, i64)>> =
        const { std::cell::RefCell::new(Vec::new()) };
}

static MAIN_FRAMES: Mutex<Option<HashMap<u32, String>>> = Mutex::new(None);

pub fn start(app: AppHandle) {
    if std::env::var("FERN_WEBVIEW_STATS").as_deref() != Ok("1") {
        return;
    }
    let _ = std::thread::Builder::new().name("webview-stats".into()).spawn(move || {
        std::thread::sleep(FIRST_AFTER);
        loop {
            if crate::state::SHUTTING_DOWN.load(std::sync::atomic::Ordering::Relaxed) {
                return;
            }
            log_once(&app);
            count_scripts(&app);
            memory_dump(&app);
            std::thread::sleep(EVERY);
        }
    });
}

fn log_once(app: &AppHandle) {
    if let Ok(mut frames) = MAIN_FRAMES.lock() {
        *frames = Some(HashMap::new());
    }
    let windows = app.webview_windows();
    for (label, window) in &windows {
        let frame_label = label.clone();
        // SAFETY: `with_webview` runs on the WebView2 UI thread where the COM controller and `ICoreWebView2_20` are valid.
        let _ = window.with_webview(move |webview| unsafe {
            let Ok(core) = webview.controller().CoreWebView2() else { return };
            let Ok(core) = core.cast::<ICoreWebView2_20>() else { return };
            let mut id = 0u32;
            if core.FrameId(&mut id).is_ok() {
                if let Ok(mut frames) = MAIN_FRAMES.lock() {
                    frames.get_or_insert_with(HashMap::new).insert(id, frame_label);
                }
            }
        });
        let page_label = label.clone();
        let _ = window.eval_with_callback(PAGE_SCRIPT, move |result| {
            crate::diagnostics::log(&format!("webview-stats: window {page_label} page {}", result.trim_matches('"').replace("\\\"", "\"")));
        });
    }
    let Some((_, window)) = windows.into_iter().next() else { return };
    // SAFETY: `with_webview` runs on the WebView2 UI thread where `ICoreWebView2Environment13` and its callback interfaces are valid.
    let _ = window.with_webview(|webview| unsafe {
        let Ok(env) = webview.environment().cast::<ICoreWebView2Environment13>() else { return };
        let handler = GetProcessExtendedInfosCompletedHandler::create(Box::new(|_, infos| {
            let Some(infos) = infos else { return Ok(()) };
            let mut count = 0u32;
            infos.Count(&mut count)?;
            for i in 0..count {
                let info = infos.GetValueAtIndex(i)?;
                let process = info.ProcessInfo()?;
                let mut pid = 0i32;
                process.ProcessId(&mut pid)?;
                let mut kind = COREWEBVIEW2_PROCESS_KIND::default();
                process.Kind(&mut kind)?;
                let labels = frame_labels(&info);
                let (private_mb, cpu_s) = process_usage(pid as u32);
                crate::diagnostics::log(&format!(
                    "webview-stats: pid {pid} kind {} private {private_mb} MB cpu {cpu_s} s windows [{}]",
                    kind.0,
                    labels.join(", ")
                ));
            }
            Ok(())
        }));
        let _ = env.GetProcessExtendedInfos(&handler);
    });
}

// SAFETY: Caller must invoke on the WebView2 UI thread with a live `ICoreWebView2ProcessExtendedInfo` COM pointer.
unsafe fn frame_labels(info: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2ProcessExtendedInfo) -> Vec<String> {
    let mut labels = Vec::new();
    let Ok(frames) = info.AssociatedFrameInfos() else { return labels };
    let Ok(iter) = frames.GetIterator() else { return labels };
    let known = MAIN_FRAMES.lock().ok().and_then(|f| f.clone()).unwrap_or_default();
    loop {
        let mut has = windows_core::BOOL::default();
        if iter.HasCurrent(&mut has).is_err() || !has.as_bool() {
            break;
        }
        if let Ok(frame) = iter.GetCurrent() {
            if let Ok(frame) = frame.cast::<ICoreWebView2FrameInfo2>() {
                let mut id = 0u32;
                if frame.FrameId(&mut id).is_ok() {
                    labels.push(known.get(&id).cloned().unwrap_or_else(|| format!("frame#{id}")));
                }
            }
        }
        let mut moved = windows_core::BOOL::default();
        if iter.MoveNext(&mut moved).is_err() || !moved.as_bool() {
            break;
        }
    }
    labels
}

fn process_usage(pid: u32) -> (u64, u64) {
    // SAFETY: `PROCESS_MEMORY_COUNTERS_EX` extends `PROCESS_MEMORY_COUNTERS` with matching byte size, all out-params are stack-owned, and `handle` is closed.
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return (0, 0) };
        let mut counters = PROCESS_MEMORY_COUNTERS_EX::default();
        let private_mb = if GetProcessMemoryInfo(
            handle,
            &mut counters as *mut _ as *mut PROCESS_MEMORY_COUNTERS,
            std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32,
        )
        .is_ok()
        {
            counters.PrivateUsage as u64 / (1024 * 1024)
        } else {
            0
        };
        let (mut created, mut exited, mut kernel, mut user) =
            (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
        let cpu_s = if GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user).is_ok() {
            let ticks = |t: FILETIME| ((t.dwHighDateTime as u64) << 32) | t.dwLowDateTime as u64;
            (ticks(kernel) + ticks(user)) / 10_000_000
        } else {
            0
        };
        let _ = CloseHandle(handle);
        (private_mb, cpu_s)
    }
}

const METRICS: &[&str] = &[
    "JSHeapUsedSize", "Nodes", "JSEventListeners", "Documents", "Frames", "LayoutCount",
    "RecalcStyleCount", "ScriptDuration", "TaskDuration", "LayoutDuration",
];

fn call_cdp(window: &tauri::WebviewWindow, method: &'static str, params: &'static str, on_result: Option<Box<dyn FnOnce(String) + Send>>) {
    // SAFETY: `with_webview` runs on the WebView2 UI thread where `ICoreWebView2` and `CallDevToolsProtocolMethod` are valid.
    let _ = window.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let mut on_result = on_result;
        let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |_, result| {
            if let Some(f) = on_result.take() {
                f(result);
            }
            Ok(())
        }));
        let _ = core.CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params), &handler);
    });
}

fn metrics_summary(label: &str, json: &str) -> String {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(json) else { return format!("{label}: {json}") };
    let mut parts = Vec::new();
    if let Some(list) = value.get("metrics").and_then(|m| m.as_array()) {
        for m in list {
            let (Some(name), Some(v)) = (m.get("name").and_then(|n| n.as_str()), m.get("value").and_then(|v| v.as_f64())) else { continue };
            if !METRICS.contains(&name) {
                continue;
            }
            if name == "JSHeapUsedSize" {
                parts.push(format!("heapMB={}", (v / 1_048_576.0).round()));
            } else if name.ends_with("Duration") {
                parts.push(format!("{name}={v:.1}s"));
            } else {
                parts.push(format!("{name}={v}"));
            }
        }
    }
    format!("window {label} metrics {}", parts.join(" "))
}

/// Performance metrics and DOM counters, then the number of scripts alive and compiled per second.
/// Each emit from Rust is evaluated as its own script, so a high count points at event traffic.
fn count_scripts(app: &AppHandle) {
    let windows = app.webview_windows();
    for (label, window) in &windows {
        call_cdp(window, "Performance.enable", "{}", None);
        let l = label.clone();
        call_cdp(window, "Performance.getMetrics", "{}", Some(Box::new(move |r| {
            crate::diagnostics::log(&format!("webview-stats: {}", metrics_summary(&l, &r)));
        })));
        let l = label.clone();
        call_cdp(window, "Memory.getDOMCounters", "{}", Some(Box::new(move |r| {
            crate::diagnostics::log(&format!("webview-stats: window {l} dom-counters {r}"));
        })));
    }

    if let Ok(mut counts) = SCRIPT_COUNTS.lock() {
        *counts = Some(HashMap::new());
    }
    for (label, window) in &windows {
        for event in ["Debugger.scriptParsed", "Network.requestWillBeSent"] {
            let l = label.clone();
            // SAFETY: `with_webview` runs on the WebView2 UI thread where `ICoreWebView2` and its CDP event receiver are valid.
            let _ = window.with_webview(move |webview| unsafe {
                let Ok(core) = webview.controller().CoreWebView2() else { return };
                let Ok(receiver) = core.GetDevToolsProtocolEventReceiver(&HSTRING::from(event)) else { return };
                let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                    let key = if event == "Debugger.scriptParsed" {
                        "script".to_string()
                    } else {
                        args.and_then(|a| {
                            let mut json = windows::core::PWSTR::null();
                            a.ParameterObjectAsJson(&mut json).ok()?;
                            // SAFETY: `ParameterObjectAsJson` returns a COM-allocated NUL-terminated UTF-16 JSON string.
                            let text = crate::utils::pwstr_to_string_and_free(json);
                            let value: serde_json::Value = serde_json::from_str(&text).ok()?;
                            let url = value.get("request")?.get("url")?.as_str()?.to_string();
                            Some(format!("req {}", url.split('?').next().unwrap_or(&url)))
                        })
                        .unwrap_or_else(|| "req ?".to_string())
                    };
                    if let Ok(mut counts) = SCRIPT_COUNTS.lock() {
                        *counts.get_or_insert_with(HashMap::new).entry(format!("{l}\u{1}{key}")).or_insert(0) += 1;
                    }
                    Ok(())
                }));
                let mut token = 0i64;
                if receiver.add_DevToolsProtocolEventReceived(&handler, &mut token).is_ok() {
                    RECEIVERS.with(|r| r.borrow_mut().push((receiver, token)));
                }
            });
        }
        call_cdp(window, "Debugger.enable", "{}", None);
        call_cdp(window, "Network.enable", "{}", None);
    }

    std::thread::sleep(SCRIPT_SETTLE);
    let alive = SCRIPT_COUNTS.lock().ok().and_then(|mut c| c.replace(HashMap::new())).unwrap_or_default();
    std::thread::sleep(SCRIPT_WATCH);
    let new = SCRIPT_COUNTS.lock().ok().and_then(|mut c| c.take()).unwrap_or_default();
    let watch_s = SCRIPT_WATCH.as_secs_f64();

    for (label, window) in &windows {
        call_cdp(window, "Debugger.disable", "{}", None);
        call_cdp(window, "Network.disable", "{}", None);
        let script_key = format!("{label}\u{1}script");
        crate::diagnostics::log(&format!(
            "webview-stats: window {label} scripts alive {} new {:.1}/s",
            alive.get(&script_key).copied().unwrap_or(0),
            new.get(&script_key).copied().unwrap_or(0) as f64 / watch_s
        ));
        let prefix = format!("{label}\u{1}req ");
        let mut requests: Vec<(&str, u32)> = new
            .iter()
            .filter_map(|(k, v)| k.strip_prefix(prefix.as_str()).map(|url| (url, *v)))
            .collect();
        requests.sort_by(|a, b| b.1.cmp(&a.1));
        let total: u32 = requests.iter().map(|r| r.1).sum();
        let top: Vec<String> = requests.iter().take(6).map(|(url, n)| format!("{url} x{n}")).collect();
        crate::diagnostics::log(&format!(
            "webview-stats: window {label} requests {:.1}/s [{}]",
            total as f64 / watch_s,
            top.join(", ")
        ));
    }
    if let Some((_, window)) = windows.into_iter().next() {
        remove_receivers(&window);
    }
}

fn remove_receivers(window: &tauri::WebviewWindow) {
    let _ = window.run_on_main_thread(|| {
        RECEIVERS.with(|r| {
            for (receiver, token) in r.borrow_mut().drain(..) {
                // SAFETY: Runs on the UI thread that owns `RECEIVERS`, removing each registered CDP event token once.
                unsafe {
                    let _ = receiver.remove_DevToolsProtocolEventReceived(token);
                }
            }
        });
    });
}

static DUMP_EVENTS: Mutex<Vec<serde_json::Value>> = Mutex::new(Vec::new());
static TRACE_DONE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

const TRACE_START: &str = r#"{"traceConfig":{"includedCategories":["disabled-by-default-memory-infra"],"excludedCategories":["*"],"memoryDumpConfig":{"triggers":[]}},"transferMode":"ReportEvents"}"#;

/// Chromium's own memory dump (memory-infra): splits each process's memory by allocator
/// (partition_alloc buffer/layout/fast_malloc, malloc, v8, blink_gc, cc, skia, ...), so the part that grows shows up.
fn memory_dump(app: &AppHandle) {
    let Some((_, window)) = app.webview_windows().into_iter().next() else { return };
    if let Ok(mut events) = DUMP_EVENTS.lock() {
        events.clear();
    }
    TRACE_DONE.store(false, std::sync::atomic::Ordering::Relaxed);
    for event in ["Tracing.dataCollected", "Tracing.tracingComplete"] {
        // SAFETY: `with_webview` runs on the WebView2 UI thread where `ICoreWebView2` and its tracing CDP receiver are valid.
        let _ = window.with_webview(move |webview| unsafe {
            let Ok(core) = webview.controller().CoreWebView2() else { return };
            let Ok(receiver) = core.GetDevToolsProtocolEventReceiver(&HSTRING::from(event)) else { return };
            let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                if event == "Tracing.tracingComplete" {
                    TRACE_DONE.store(true, std::sync::atomic::Ordering::Relaxed);
                    return Ok(());
                }
                let Some(args) = args else { return Ok(()) };
                let mut json = windows::core::PWSTR::null();
                if args.ParameterObjectAsJson(&mut json).is_err() {
                    return Ok(());
                }
                // SAFETY: `ParameterObjectAsJson` returns a COM-allocated NUL-terminated UTF-16 JSON string.
                let text = crate::utils::pwstr_to_string_and_free(json);
                let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else { return Ok(()) };
                if let Some(list) = value.get("value").and_then(|v| v.as_array()) {
                    if let Ok(mut events) = DUMP_EVENTS.lock() {
                        events.extend(list.iter().filter(|e| e.get("ph").and_then(|p| p.as_str()) == Some("v")).cloned());
                    }
                }
                Ok(())
            }));
            let mut token = 0i64;
            if receiver.add_DevToolsProtocolEventReceived(&handler, &mut token).is_ok() {
                RECEIVERS.with(|r| r.borrow_mut().push((receiver, token)));
            }
        });
    }
    call_cdp(&window, "Tracing.start", TRACE_START, Some(Box::new(|r| {
        if r != "{}" {
            crate::diagnostics::log(&format!("webview-stats: tracing start {r}"));
        }
    })));
    std::thread::sleep(Duration::from_secs(1));
    call_cdp(&window, "Tracing.requestMemoryDump", r#"{"deterministic":true,"levelOfDetail":"detailed"}"#, Some(Box::new(|r| {
        if !r.contains("\"success\":true") {
            crate::diagnostics::log(&format!("webview-stats: memory dump {r}"));
        }
    })));
    std::thread::sleep(Duration::from_secs(4));
    call_cdp(&window, "Tracing.end", "{}", None);
    for _ in 0..40 {
        if TRACE_DONE.load(std::sync::atomic::Ordering::Relaxed) {
            break;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    remove_receivers(&window);

    let events = DUMP_EVENTS.lock().map(|mut e| std::mem::take(&mut *e)).unwrap_or_default();
    if events.is_empty() {
        crate::diagnostics::log("webview-stats: memory dump returned no data");
    }
    for event in events {
        let pid = event.get("pid").and_then(|p| p.as_u64()).unwrap_or(0);
        let Some(allocators) = event.pointer("/args/dumps/allocators").and_then(|a| a.as_object()) else { continue };
        let mut parts: Vec<(String, u64)> = allocators
            .iter()
            .filter(|(name, _)| name.matches('/').count() <= 2 && !name.contains("0x"))
            .filter_map(|(name, dump)| {
                let hex = dump.pointer("/attrs/size/value")?.as_str()?;
                let mb = u64::from_str_radix(hex, 16).ok()? / (1024 * 1024);
                (mb >= 2).then(|| (name.clone(), mb))
            })
            .collect();
        if parts.is_empty() {
            continue;
        }
        parts.sort();
        let text: Vec<String> = parts.iter().map(|(n, mb)| format!("{n}={mb}")).collect();
        crate::diagnostics::log(&format!("webview-stats: pid {pid} allocators MB {}", text.join(" ")));
    }
}
