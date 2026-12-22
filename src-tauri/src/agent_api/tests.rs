use super::cli::{build_ask_answer_output, parse_ask_user_questions, parse_codex_notify};
use super::integrations::{sync_codex_hooks_at, sync_opencode_hooks_at};
use super::server::{broadcast_sse_in, register_sse_subscriber_in};
use super::sessions::{derive_session_id, is_stale_timestamp, resolved_ask_activity};
use super::types::{
    capabilities_json, clamp_ask_timeout, clamp_progress, sanitize_actions, Activity, Ask,
    CardAction, Incoming, IncomingAsk, OwnerTrack, SessionStore, ACTION_LABEL_MAX,
    ASK_TIMEOUT_MAX, ASK_TIMEOUT_MIN, ASK_WAIT, DONE_AUTO_CLEAR_MS, MAX_SSE_SUBSCRIBERS,
};


#[test]
fn parse_ask_user_questions_validates_bounds_and_multiselect() {
    let valid = serde_json::json!([
        { "question": "Color?", "options": [{ "label": "Red" }, { "label": "Blue" }] },
        { "question": "Size?", "options": [{ "label": "S" }, { "label": "M" }, { "label": "L" }] }
    ]);
    assert_eq!(
        parse_ask_user_questions(&valid),
        Some(vec![
            ("Color?".into(), vec!["Red".into(), "Blue".into()]),
            ("Size?".into(), vec!["S".into(), "M".into(), "L".into()]),
        ])
    );

    let multi = serde_json::json!([
        { "question": "Pick", "multiSelect": true, "options": [{ "label": "A" }, { "label": "B" }] }
    ]);
    assert_eq!(parse_ask_user_questions(&multi), None);

    let too_few_options = serde_json::json!([
        { "question": "Only one", "options": [{ "label": "A" }] }
    ]);
    assert_eq!(parse_ask_user_questions(&too_few_options), None);

    let too_many_questions = serde_json::json!([
        { "question": "Q1", "options": [{ "label": "A" }, { "label": "B" }] },
        { "question": "Q2", "options": [{ "label": "A" }, { "label": "B" }] },
        { "question": "Q3", "options": [{ "label": "A" }, { "label": "B" }] },
        { "question": "Q4", "options": [{ "label": "A" }, { "label": "B" }] },
        { "question": "Q5", "options": [{ "label": "A" }, { "label": "B" }] }
    ]);
    assert_eq!(parse_ask_user_questions(&too_many_questions), None);
}

#[test]
fn build_ask_answer_output_maps_choices_to_answers() {
    let asked = vec![
        ("Color?".into(), vec!["Red".into(), "Blue".into()]),
        ("Size?".into(), vec!["S".into(), "M".into()]),
    ];
    let raw_questions = serde_json::json!([
        { "question": "Color?", "options": [{ "label": "Red" }, { "label": "Blue" }] },
        { "question": "Size?", "options": [{ "label": "S" }, { "label": "M" }] }
    ]);
    let decision = serde_json::json!({ "decision": "allow", "choices": [1, 0] });
    let out = build_ask_answer_output(&asked, &raw_questions, &decision).expect("valid answer map");
    assert_eq!(out["hookSpecificOutput"]["decision"]["behavior"], "allow");
    assert_eq!(out["hookSpecificOutput"]["decision"]["updatedInput"]["answers"]["Color?"], "Blue");
    assert_eq!(out["hookSpecificOutput"]["decision"]["updatedInput"]["answers"]["Size?"], "S");

    let out_of_range = serde_json::json!({ "decision": "allow", "choices": [1, 9] });
    assert_eq!(build_ask_answer_output(&asked, &raw_questions, &out_of_range), None);
}

#[test]
fn codex_notify_parses_turn_complete_and_cwd() {
    let raw = r#"{"type":"agent-turn-complete","cwd":"D:\\CODING\\Nectar-main","last-assistant-message":"All tests passed."}"#;
    let (state, project, detail) = parse_codex_notify(raw).expect("valid codex notify");
    assert_eq!(state, "done");
    assert_eq!(project.as_deref(), Some("Nectar-main"));
    assert_eq!(detail.as_deref(), Some("All tests passed."));
}

#[test]
fn stale_timestamp_is_rejected_and_newer_accepted() {
    assert!(is_stale_timestamp(Some(100), 200));
    assert!(!is_stale_timestamp(Some(200), 200));
    assert!(!is_stale_timestamp(Some(250), 200));
    assert!(!is_stale_timestamp(None, 200));
}

#[test]
fn codex_and_opencode_hooks_roundtrip_in_temp_dir() {
    let dir = std::env::temp_dir().join(format!("fern-agent-hooks-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&dir);
    let codex_cfg = dir.join("config.toml");
    std::fs::write(&codex_cfg, "model = \"o3\"\n[tui]\ntheme = \"dark\"\n").unwrap();

    sync_codex_hooks_at(&codex_cfg, "C:\\Program Files\\Fern\\fern.exe", true);
    let enabled = std::fs::read_to_string(&codex_cfg).unwrap();
    assert!(enabled.contains("notify = ["));
    assert!(enabled.contains("codex-notify"));

    sync_codex_hooks_at(&codex_cfg, "C:\\Program Files\\Fern\\fern.exe", false);
    let disabled = std::fs::read_to_string(&codex_cfg).unwrap();
    assert!(!disabled.contains("codex-notify"));
    assert!(disabled.contains("model = \"o3\""));

    let not_utf8 = b"model = \"\xff\xfe\"\n";
    std::fs::write(&codex_cfg, not_utf8).unwrap();
    sync_codex_hooks_at(&codex_cfg, "C:\\Program Files\\Fern\\fern.exe", true);
    assert_eq!(std::fs::read(&codex_cfg).unwrap(), not_utf8);

    let opencode_p = dir.join("plugin").join("fern.js");
    sync_opencode_hooks_at(&[opencode_p.clone()], "C:\\Fern\\fern.exe", true);
    assert!(opencode_p.exists());
    sync_opencode_hooks_at(&[opencode_p.clone()], "C:\\Fern\\fern.exe", false);
    assert!(!opencode_p.exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn card_action_sanitization_drops_unsafe_urls_clamps_count_and_trims_labels() {
    let long_label = format!("   {}\x07   ", "A".repeat(80));
    let raw = vec![
        CardAction {
            id: "  open-js  ".into(),
            label: long_label,
            style: Some("  primary\n".into()),
            url: Some("javascript:alert(1)".into()),
        },
        CardAction {
            id: "open-file".into(),
            label: "Local File".into(),
            style: None,
            url: Some("file:///C:/Windows/System32/cmd.exe".into()),
        },
        CardAction {
            id: "open-https".into(),
            label: "Docs".into(),
            style: Some("secondary".into()),
            url: Some("https://example.com/docs".into()),
        },
        CardAction {
            id: "   ".into(),
            label: "Dropped empty id".into(),
            style: None,
            url: Some("https://example.com".into()),
        },
        CardAction {
            id: "open-http".into(),
            label: "Localhost".into(),
            style: None,
            url: Some("HTTP://127.0.0.1:8080/status".into()),
        },
        CardAction {
            id: "fifth-action".into(),
            label: "Should be clamped".into(),
            style: None,
            url: Some("https://example.com/5".into()),
        },
    ];

    let sanitized = sanitize_actions(Some(raw)).expect("valid sanitized actions");
    assert_eq!(sanitized.len(), 4);

    assert_eq!(sanitized[0].id, "open-js");
    assert_eq!(sanitized[0].label.len(), ACTION_LABEL_MAX - 3); // 3 leading spaces trimmed after take(48)
    assert!(!sanitized[0].label.chars().any(|c| c.is_control()));
    assert_eq!(sanitized[0].style.as_deref(), Some("primary"));
    assert_eq!(sanitized[0].url, None);

    assert_eq!(sanitized[1].id, "open-file");
    assert_eq!(sanitized[1].url, None);

    assert_eq!(sanitized[2].id, "open-https");
    assert_eq!(sanitized[2].url.as_deref(), Some("https://example.com/docs"));

    assert_eq!(sanitized[3].id, "open-http");
    assert_eq!(sanitized[3].url.as_deref(), Some("HTTP://127.0.0.1:8080/status"));
}

#[test]
fn progress_clamping_handles_out_of_range_and_non_finite() {
    assert_eq!(clamp_progress(Some(-0.5)), Some(0.0));
    assert_eq!(clamp_progress(Some(1.5)), Some(1.0));
    assert_eq!(clamp_progress(Some(0.42)), Some(0.42));
    assert_eq!(clamp_progress(Some(f32::NAN)), None);
    assert_eq!(clamp_progress(Some(f32::INFINITY)), None);
    assert_eq!(clamp_progress(None), None);
}

#[test]
fn v2_capabilities_payload_has_expected_structure() {
    let caps = capabilities_json();
    assert_eq!(caps["apiVersion"], 2);
    assert_eq!(caps["v1Compat"], true);
    assert_eq!(
        caps["endpoints"],
        serde_json::json!(["/v2/capabilities", "/v2/activity", "/v2/ask", "/v2/events"])
    );
    assert_eq!(
        caps["features"],
        serde_json::json!(["sse", "rich_actions", "progress"])
    );
}

#[test]
fn sse_broadcast_fans_out_and_prunes_disconnected_subscribers() {
    let list = std::sync::Mutex::new(Vec::new());
    let rx1 = register_sse_subscriber_in(&list).expect("sub 1");
    let rx2 = register_sse_subscriber_in(&list).expect("sub 2");

    broadcast_sse_in(&list, "activity", r#"{"state":"working"}"#);
    let expected = "event: activity\ndata: {\"state\":\"working\"}\n\n";
    assert_eq!(rx1.try_recv().ok().as_deref(), Some(expected));
    assert_eq!(rx2.try_recv().ok().as_deref(), Some(expected));

    drop(rx2);
    broadcast_sse_in(&list, "activity", r#"{"state":"done"}"#);
    let expected2 = "event: activity\ndata: {\"state\":\"done\"}\n\n";
    assert_eq!(rx1.try_recv().ok().as_deref(), Some(expected2));
    assert_eq!(list.lock().unwrap().len(), 1);

    // Fill up to MAX_SSE_SUBSCRIBERS and verify cap + pruning on register
    let mut receivers = vec![rx1];
    for _ in 1..MAX_SSE_SUBSCRIBERS {
        receivers.push(register_sse_subscriber_in(&list).expect("within cap"));
    }
    assert!(register_sse_subscriber_in(&list).is_none());

    receivers.pop();
    assert!(register_sse_subscriber_in(&list).is_some());
}

#[test]
fn v1_activity_and_ask_payloads_parse_backwards_compatibly() {
    let v1_activity = r#"{
        "state": "working",
        "name": "Claude Code",
        "project": "Nectar-main",
        "window": 12345,
        "detail": "Running tests",
        "ts": 1700000000000,
        "owner_pid": 4242,
        "owner_start": 99999
    }"#;
    let parsed: Incoming = serde_json::from_str(v1_activity).expect("v1 activity parses");
    assert_eq!(parsed.state, "working");
    assert_eq!(parsed.name.as_deref(), Some("Claude Code"));
    assert_eq!(parsed.progress, None);
    assert_eq!(parsed.badge, None);
    assert_eq!(parsed.actions, None);

    let v1_ask = r#"{
        "name": "Claude Code",
        "project": "Nectar-main",
        "window": 12345,
        "tool": "Bash",
        "detail": "cargo test",
        "questions": [{ "question": "Proceed?", "options": ["Yes", "No"] }]
    }"#;
    let parsed_ask: IncomingAsk = serde_json::from_str(v1_ask).expect("v1 ask parses");
    assert_eq!(parsed_ask.tool.as_deref(), Some("Bash"));
    assert_eq!(parsed_ask.actions, None);
    assert_eq!(parsed_ask.timeout_secs, None);
    assert_eq!(clamp_ask_timeout(parsed_ask.timeout_secs), ASK_WAIT);
    assert_eq!(clamp_ask_timeout(Some(1)), ASK_TIMEOUT_MIN);
    assert_eq!(clamp_ask_timeout(Some(999)), ASK_TIMEOUT_MAX);
    assert_eq!(clamp_ask_timeout(Some(45)), 45);
}

#[test]
fn resolved_ask_activity_clears_ask_with_matching_cancelled_id() {
    let activity = resolved_ask_activity(
        42,
        Some("Claude Code".into()),
        Some("Nectar-main".into()),
        Some(99),
    );
    assert_eq!(activity.state, "working");
    assert!(activity.ask.is_none());
    assert_eq!(activity.cancelled, Some(42));
    assert_eq!(activity.name.as_deref(), Some("Claude Code"));
    assert_eq!(activity.project.as_deref(), Some("Nectar-main"));
    assert_eq!(activity.window, Some(99));
}

#[test]
fn multi_session_store_prioritizes_expires_done_and_dismisses_individually() {

    let mk = |state: &'static str, name: &str, project: &str, ask_id: Option<u64>| Activity {
        state,
        session_id: None,
        name: Some(name.into()),
        project: Some(project.into()),
        window: None,
        detail: None,
        ask: ask_id.map(|id| Ask {
            id,
            tool: Some("Bash".into()),
            detail: None,
            questions: None,
            actions: None,
        }),
        cancelled: None,
        quiet: None,
        progress: None,
        badge: None,
        actions: None,
    };

    assert_eq!(derive_session_id(Some("s1"), Some(10), Some(20), Some("A"), Some("P")), "s1");
    assert_eq!(derive_session_id(None, Some(10), Some(20), Some("A"), Some("P")), "win:10");
    assert_eq!(derive_session_id(None, None, Some(20), Some("A"), Some("P")), "pid:20");
    assert_eq!(derive_session_id(None, None, None, Some("Claude"), Some("Fern")), "np:claude:fern");

    let mut store = SessionStore::default();
    assert!(store.upsert_activity(
        "s-work".into(),
        Some("working"),
        Some(mk("working", "Claude", "Fern", None)),
        Some(1000),
        Some(OwnerTrack { pid: 101, start_time: 1 }),
        1000,
    ));
    assert!(store.upsert_activity(
        "s-done".into(),
        Some("done"),
        Some(mk("done", "Codex", "Studio", None)),
        Some(2000),
        None,
        2000,
    ));
    store.upsert_ask("s-ask".into(), mk("needs_input", "Claude", "API", Some(7)), 1500);

    // Priority order: ask (needs_input) -> working -> done
    let ordered = store.sorted_activities();
    assert_eq!(ordered.len(), 3);
    assert_eq!(ordered[0].session_id.as_deref(), Some("s-ask"));
    assert_eq!(ordered[1].session_id.as_deref(), Some("s-work"));
    assert_eq!(ordered[2].session_id.as_deref(), Some("s-done"));

    // Working ping on s-ask does not clobber pending ask
    assert!(!store.upsert_activity(
        "s-ask".into(),
        Some("working"),
        Some(mk("working", "Claude", "API", None)),
        Some(2500),
        None,
        2500,
    ));

    // Done session auto-clears after DONE_AUTO_CLEAR_MS while live sessions survive
    assert!(!store.prune_expired_and_dead(2000 + DONE_AUTO_CLEAR_MS - 1, |_| true));
    assert!(store.prune_expired_and_dead(2000 + DONE_AUTO_CLEAR_MS, |_| true));
    let remaining = store.sorted_activities();
    assert_eq!(remaining.len(), 2);
    assert!(remaining.iter().all(|a| a.session_id.as_deref() != Some("s-done")));

    // Dead owner PID prunes only its own session
    assert!(store.prune_expired_and_dead(20_000, |o| o.pid != 101));
    assert_eq!(store.sorted_activities().len(), 1);
    assert_eq!(store.sorted_activities()[0].session_id.as_deref(), Some("s-ask"));

    // Individual dismiss removes only the target session
    assert!(!store.dismiss(Some("missing")));
    assert!(store.dismiss(Some("s-ask")));
    assert!(store.sorted_activities().is_empty());
}
