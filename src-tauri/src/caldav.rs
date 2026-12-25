use std::time::Duration;

use chrono::{Duration as Days, Local, TimeZone, Utc};
use reqwest::Url;
use tauri::AppHandle;

use crate::calendar_sync::{
    self, CalEvent, CalInfo, SourceData, ACCOUNT_KEY, LOOKAHEAD_DAYS, LOOKBACK_DAYS,
};

const KEYRING_SERVICE: &str = "Fern CalDAV";
pub const AUTH_ERROR: &str = "Login failed. Check the username and app password.";
const CALDAV_NS: &str = "urn:ietf:params:xml:ns:caldav";
pub(crate) const MAX_RESPONSE_BYTES: usize = 15 * 1024 * 1024;

pub(crate) async fn read_body_limited(
    mut resp: reqwest::Response,
    max_bytes: usize,
    too_large_msg: &str,
) -> Result<Vec<u8>, String> {
    if resp.content_length().map(|n| n > max_bytes as u64).unwrap_or(false) {
        return Err(too_large_msg.to_string());
    }
    let mut buf = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
        if buf.len().saturating_add(chunk.len()) > max_bytes {
            return Err(too_large_msg.to_string());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

pub struct Creds {
    pub url: String,
    pub username: String,
    pub password: String,
}

fn entry(username: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, username).map_err(|e| e.to_string())
}

fn load_password(username: &str) -> Option<String> {
    entry(username).ok()?.get_password().ok()
}

fn configured(app: &AppHandle) -> Option<(String, String)> {
    let enabled = crate::utils::get_setting_str(app, "fern-caldav-enabled").as_deref() == Some("true");
    let url = crate::utils::get_setting_str(app, "fern-caldav-url").filter(|s| !s.is_empty())?;
    let username = crate::utils::get_setting_str(app, "fern-caldav-username").filter(|s| !s.is_empty())?;
    enabled.then_some((url, username))
}

pub fn stored_credentials(app: &AppHandle) -> Option<Creds> {
    let (url, username) = configured(app)?;
    let password = load_password(&username)?;
    Some(Creds { url, username, password })
}

pub fn is_connected(app: &AppHandle) -> bool {
    configured(app).map(|(_, user)| load_password(&user).is_some()).unwrap_or(false)
}

pub fn error_chain(e: &dyn std::error::Error) -> String {
    let mut parts = vec![e.to_string()];
    let mut source = e.source();
    while let Some(s) = source {
        parts.push(s.to_string());
        source = s.source();
    }
    parts.join(": ")
}

fn parse_ip_host(host: &str) -> Option<std::net::IpAddr> {
    let unbracketed = host.strip_prefix('[').and_then(|s| s.strip_suffix(']')).unwrap_or(host);
    unbracketed.parse::<std::net::IpAddr>().ok()
}

fn is_local_host(url: &Url) -> bool {
    let Some(host) = url.host_str() else { return false };
    let low = host.to_ascii_lowercase();
    if low == "localhost" || (low.ends_with(".local") && low.len() > ".local".len()) {
        return true;
    }
    match parse_ip_host(host) {
        Some(std::net::IpAddr::V4(v4)) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
        Some(std::net::IpAddr::V6(v6)) => {
            let first = v6.segments()[0];
            v6.is_loopback() || (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80
        }
        None => false,
    }
}

fn is_allowed_target(base: &Url, target: &Url) -> bool {
    if target.scheme() != "https" && target.scheme() != "http" {
        return false;
    }
    if target.scheme() == "http" && !is_local_host(target) {
        return false;
    }
    if base.scheme() == "https" && target.scheme() != "https" {
        return false;
    }
    let (Some(base_host), Some(target_host)) = (base.host_str(), target.host_str()) else {
        return false;
    };
    if base.scheme() == target.scheme()
        && base_host.eq_ignore_ascii_case(target_host)
        && base.port_or_known_default() == target.port_or_known_default()
    {
        return true;
    }
    if base.scheme() != "https" || target.scheme() != "https" {
        return false;
    }
    let base_low = base_host.to_ascii_lowercase();
    let target_low = target_host.to_ascii_lowercase();
    if base.port_or_known_default() == target.port_or_known_default()
        && parse_ip_host(base_host).is_none()
        && target_low.ends_with(&format!(".{base_low}"))
    {
        return true;
    }
    let base_is_icloud = base_low == "icloud.com" || base_low.ends_with(".icloud.com");
    let target_is_icloud_shard = target_low.ends_with(".icloud.com") && target_low.len() > ".icloud.com".len();
    base.port_or_known_default() == Some(443)
        && target.port_or_known_default() == Some(443)
        && base_is_icloud
        && target_is_icloud_shard
}

fn normalize_base(raw: &str) -> Result<Url, String> {
    let mut s = raw.trim().to_string();
    if !s.contains("://") {
        s = format!("https://{}", s);
    }
    let mut url = Url::parse(&s).map_err(|_| "That server address isn't valid.".to_string())?;
    match url.scheme() {
        "https" => {}
        "http" => {
            if !is_local_host(&url) {
                return Err("Remote CalDAV servers must use HTTPS.".to_string());
            }
        }
        _ => return Err("Only HTTPS CalDAV addresses are supported.".to_string()),
    }
    if url.host_str().is_none() {
        return Err("That server address isn't valid.".to_string());
    }
    if url.path().is_empty() || url.path() == "/" {
        url.set_path("/remote.php/dav/");
    }
    Ok(url)
}

async fn dav(
    client: &reqwest::Client,
    method: &str,
    url: &Url,
    creds: &Creds,
    depth: &str,
    body: String,
) -> Result<String, String> {
    let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    let resp = client
        .request(method, url.clone())
        .basic_auth(&creds.username, Some(&creds.password))
        .header("Depth", depth)
        .header("Content-Type", "application/xml; charset=utf-8")
        .body(body)
        .send()
        .await
        .map_err(|e| {
            let detail = error_chain(&e);
            if e.is_timeout() {
                "The server took too long to respond.".to_string()
            } else if e.is_connect() {
                format!("Couldn't connect to {}: {}", url.host_str().unwrap_or("the server"), detail)
            } else {
                format!("Request failed: {}", detail)
            }
        })?;
    let status = resp.status();
    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Err(AUTH_ERROR.to_string());
    }
    if !status.is_success() {
        return Err(format!("The server answered {} at {}.", status.as_u16(), url));
    }
    let bytes = read_body_limited(resp, MAX_RESPONSE_BYTES, "The server response was too large.").await?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn href_inside(doc: &roxmltree::Document, parent: &str) -> Option<String> {
    doc.descendants()
        .find(|n| n.is_element() && n.tag_name().name() == parent)
        .and_then(|n| n.descendants().find(|c| c.is_element() && c.tag_name().name() == "href"))
        .and_then(|h| h.text())
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
}

const DISCOVERY_BODY: &str = r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:current-user-principal/><c:calendar-home-set/></d:prop></d:propfind>"#;

const LIST_BODY: &str = r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:prop><d:resourcetype/><d:displayname/><a:calendar-color/><c:supported-calendar-component-set/></d:prop></d:propfind>"#;

async fn discover_home(client: &reqwest::Client, creds: &Creds, base: &Url) -> Result<Url, String> {
    let xml = dav(client, "PROPFIND", base, creds, "0", DISCOVERY_BODY.to_string()).await?;
    let (home, principal) = {
        let doc = roxmltree::Document::parse(&xml).map_err(|_| "The server sent an unreadable response.".to_string())?;
        (href_inside(&doc, "calendar-home-set"), href_inside(&doc, "current-user-principal"))
    };
    if let Some(home) = home {
        let candidate = base.join(&home).map_err(|e| e.to_string())?;
        if !is_allowed_target(base, &candidate) {
            return Err("The server pointed to a different or insecure address.".to_string());
        }
        return Ok(candidate);
    }
    if let Some(principal) = principal {
        let principal_url = base.join(&principal).map_err(|e| e.to_string())?;
        if !is_allowed_target(base, &principal_url) {
            return Err("The server pointed to a different or insecure address.".to_string());
        }
        let xml = dav(client, "PROPFIND", &principal_url, creds, "0", DISCOVERY_BODY.to_string()).await?;
        let home = {
            let doc = roxmltree::Document::parse(&xml).map_err(|_| "The server sent an unreadable response.".to_string())?;
            href_inside(&doc, "calendar-home-set")
        };
        if let Some(home) = home {
            let candidate = principal_url.join(&home).map_err(|e| e.to_string())?;
            if !is_allowed_target(base, &candidate) {
                return Err("The server pointed to a different or insecure address.".to_string());
            }
            return Ok(candidate);
        }
    }
    Ok(base.clone())
}

struct RemoteCalendar {
    url: Url,
    name: String,
    color: Option<String>,
}

async fn list_calendars(client: &reqwest::Client, creds: &Creds, home: &Url) -> Result<Vec<RemoteCalendar>, String> {
    let xml = dav(client, "PROPFIND", home, creds, "1", LIST_BODY.to_string()).await?;
    parse_calendar_list(&xml, home)
}

fn parse_calendar_list(xml: &str, home: &Url) -> Result<Vec<RemoteCalendar>, String> {
    let doc = roxmltree::Document::parse(xml).map_err(|_| "The server sent an unreadable response.".to_string())?;
    let mut out = Vec::new();
    for resp in doc.descendants().filter(|n| n.is_element() && n.tag_name().name() == "response") {
        let is_calendar = resp.descendants().any(|n| {
            n.is_element()
                && n.tag_name().name() == "calendar"
                && n.tag_name().namespace() == Some(CALDAV_NS)
                && n.parent().map(|p| p.tag_name().name() == "resourcetype").unwrap_or(false)
        });
        if !is_calendar {
            continue;
        }
        let comps: Vec<&str> = resp
            .descendants()
            .filter(|n| n.is_element() && n.tag_name().name() == "comp")
            .filter_map(|n| n.attribute("name"))
            .collect();
        if !comps.is_empty() && !comps.iter().any(|c| c.eq_ignore_ascii_case("VEVENT")) {
            continue;
        }
        let Some(href) = resp
            .children()
            .find(|n| n.is_element() && n.tag_name().name() == "href")
            .and_then(|n| n.text())
        else {
            continue;
        };
        let Ok(url) = home.join(href.trim()) else { continue };
        if !is_allowed_target(home, &url) {
            continue;
        }
        let text_of = |name: &str| {
            resp.descendants()
                .find(|n| n.is_element() && n.tag_name().name() == name)
                .and_then(|n| n.text())
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
        };
        let color = text_of("calendar-color").map(|c| {
            if c.starts_with('#') && c.chars().count() == 9 {
                c.chars().take(7).collect()
            } else {
                c
            }
        });
        let name = text_of("displayname").unwrap_or_else(|| "Calendar".to_string());
        out.push(RemoteCalendar { url, name, color });
    }
    Ok(out)
}

pub fn unfold(ics: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for raw in ics.split('\n') {
        let line = raw.trim_end_matches('\r');
        if (line.starts_with(' ') || line.starts_with('\t')) && !out.is_empty() {
            if let Some(last) = out.last_mut() {
                last.push_str(&line[1..]);
            }
        } else {
            out.push(line.to_string());
        }
    }
    out
}

pub fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') | Some('N') => out.push('\n'),
                Some(other) => out.push(other),
                None => {}
            }
        } else {
            out.push(c);
        }
    }
    out
}

async fn fetch_events(
    client: &reqwest::Client,
    creds: &Creds,
    cal: &RemoteCalendar,
    from: i64,
    to: i64,
) -> Result<Vec<CalEvent>, String> {
    let utc = |ms: i64| Utc.timestamp_millis_opt(ms).single().map(|t| t.format("%Y%m%dT%H%M%SZ").to_string()).unwrap_or_default();
    let (start, end) = (utc(from), utc(to));
    let body = format!(
        r#"<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data><c:expand start="{start}" end="{end}"/></c:calendar-data></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="{start}" end="{end}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>"#
    );
    let xml = dav(client, "REPORT", &cal.url, creds, "1", body).await?;
    let (name, color) = (cal.name.clone(), cal.color.clone());
    tauri::async_runtime::spawn_blocking(move || parse_report(&xml, &name, &color, from, to))
        .await
        .map_err(|e| e.to_string())?
}

/// Servers may ignore `expand`, so time zones and repeats are resolved here as for .ics links.
fn parse_report(xml: &str, calendar: &str, color: &Option<String>, from: i64, to: i64) -> Result<Vec<CalEvent>, String> {
    let doc = roxmltree::Document::parse(xml).map_err(|_| "The server sent an unreadable response.".to_string())?;
    let mut events = Vec::new();
    for node in doc.descendants().filter(|n| n.is_element() && n.tag_name().name() == "calendar-data") {
        if let Some(ics) = node.text() {
            events.extend(crate::ics::events_from_ics(ics, calendar, color, from, to));
        }
    }
    Ok(events)
}

pub async fn fetch_all(creds: &Creds) -> Result<(Vec<CalInfo>, Vec<CalEvent>), String> {
    let base = normalize_base(&creds.url)?;
    let redirect_base = base.clone();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .user_agent("Fern")
        .redirect(reqwest::redirect::Policy::custom(move |attempt| {
            if attempt.previous().len() >= 5 {
                attempt.error("Too many redirects.")
            } else if !is_allowed_target(&redirect_base, attempt.url()) {
                attempt.error("Blocked redirect to a different server or insecure address.")
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|e| e.to_string())?;
    let home = discover_home(&client, creds, &base).await?;
    let calendars = list_calendars(&client, creds, &home).await?;
    if calendars.is_empty() {
        return Err("No calendars were found at this address.".to_string());
    }

    let now = Local::now();
    let from = (now - Days::days(LOOKBACK_DAYS)).timestamp_millis();
    let to = (now + Days::days(LOOKAHEAD_DAYS)).timestamp_millis();

    let mut events = Vec::new();
    let mut succeeded = 0;
    let mut last_error = None;
    for cal in &calendars {
        match fetch_events(&client, creds, cal, from, to).await {
            Ok(mut list) => {
                succeeded += 1;
                events.append(&mut list);
            }
            Err(e) if e == AUTH_ERROR => return Err(e),
            Err(e) => last_error = Some(e),
        }
    }
    if succeeded == 0 {
        return Err(last_error.unwrap_or_else(|| "Couldn't read any calendar.".to_string()));
    }
    events.sort_by_key(|e| e.start);
    let infos = calendars.into_iter().map(|c| CalInfo { name: c.name, color: c.color }).collect();
    Ok((infos, events))
}

#[tauri::command]
pub async fn caldav_connect(
    app: AppHandle,
    url: String,
    username: String,
    password: String,
) -> Result<calendar_sync::CalendarState, String> {
    let url = url.trim().to_string();
    let username = username.trim().to_string();
    if url.is_empty() || username.is_empty() || password.is_empty() {
        return Err("Enter the server address, username and app password.".to_string());
    }

    let (calendars, events) = fetch_all(&Creds {
        url: url.clone(),
        username: username.clone(),
        password: password.clone(),
    })
    .await?;

    if let Some(previous) = crate::utils::get_setting_str(&app, "fern-caldav-username") {
        if previous != username {
            if let Ok(old) = entry(&previous) {
                let _ = old.delete_credential();
            }
        }
    }
    entry(&username)?
        .set_password(&password)
        .map_err(|e| format!("Couldn't save the password to Windows Credential Manager: {}", e))?;

    for (key, value) in [
        ("fern-caldav-url", url),
        ("fern-caldav-username", username),
        ("fern-caldav-enabled", "true".to_string()),
    ] {
        crate::commands::save_setting(app.clone(), key.to_string(), serde_json::Value::String(value)).await?;
    }

    calendar_sync::put_source(
        &app,
        ACCOUNT_KEY,
        SourceData {
            synced_at: Some(calendar_sync::now_ms()),
            error: None,
            calendars,
            events,
        },
    );
    Ok(calendar_sync::emit_state(&app))
}

#[tauri::command]
pub async fn caldav_disconnect(app: AppHandle) -> Result<calendar_sync::CalendarState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(username) = crate::utils::get_setting_str(&app, "fern-caldav-username") {
            if let Ok(e) = entry(&username) {
                let _ = e.delete_credential();
            }
        }
        calendar_sync::drop_source(&app, ACCOUNT_KEY);
        crate::commands::save_setting_blocking(
            &app,
            "fern-caldav-enabled".to_string(),
            serde_json::Value::String("false".to_string()),
        )?;
        Ok(calendar_sync::emit_state(&app))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const ICS: &str = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a1\r\nSUMMARY:Team sync\\, weekly\r\nLOCATION:Room\r\n 4\r\nDTSTART:20260925T140000Z\r\nDTEND:20260925T150000Z\r\nBEGIN:VALARM\r\nSUMMARY:alarm text\r\nEND:VALARM\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:a2\r\nSUMMARY:Holiday\r\nDTSTART;VALUE=DATE:20260926\r\nDTEND;VALUE=DATE:20260928\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:a3\r\nSUMMARY:Cancelled\r\nSTATUS:CANCELLED\r\nDTSTART:20260925T160000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

    #[test]
    fn parses_timed_allday_and_skips_cancelled() {
        let events = crate::ics::events_from_ics(ICS, "Work", &Some("#0082c9".to_string()), ms(2026, 9, 1), ms(2026, 10, 15));
        assert_eq!(events.len(), 2);

        let timed = &events[0];
        assert_eq!(timed.title, "Team sync, weekly");
        assert_eq!(timed.location.as_deref(), Some("Room4"));
        assert!(!timed.all_day);
        assert_eq!(timed.end - timed.start, 3_600_000);
        assert_eq!(timed.calendar, "Work");

        let allday = &events[1];
        assert!(allday.all_day);
        assert!(allday.end - allday.start >= 2 * 82_800_000);
    }

    fn ms(y: i32, m: u32, d: u32) -> i64 {
        Utc.with_ymd_and_hms(y, m, d, 0, 0, 0).unwrap().timestamp_millis()
    }

    #[test]
    fn resolves_time_zones_and_repeats_the_server_left_unexpanded() {
        let xml = r##"<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav"><cal:calendar-data>BEGIN:VCALENDAR
BEGIN:VEVENT
UID:w1
SUMMARY:Standup
DTSTART;TZID=America/New_York:20260907T090000
DTEND;TZID=America/New_York:20260907T093000
RRULE:FREQ=WEEKLY;COUNT=3
END:VEVENT
END:VCALENDAR
</cal:calendar-data></d:multistatus>"##;
        let events = parse_report(xml, "Work", &None, ms(2026, 9, 1), ms(2026, 10, 15)).unwrap();
        let starts: Vec<i64> = events.iter().map(|e| e.start).collect();
        let nine_in_new_york = 13 * 3_600_000;
        assert_eq!(starts, [7, 14, 21].map(|day| ms(2026, 9, day) + nine_in_new_york));
    }

    #[test]
    fn normalizes_server_addresses() {
        assert_eq!(normalize_base("cloud.example.com").unwrap().as_str(), "https://cloud.example.com/remote.php/dav/");
        assert_eq!(
            normalize_base(" https://cloud.example.com/remote.php/dav ").unwrap().as_str(),
            "https://cloud.example.com/remote.php/dav"
        );
    }

    const LIST_XML: &str = r##"<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:s="http://sabredav.org/ns" xmlns:cal="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:oc="http://owncloud.org/ns" xmlns:nc="http://nextcloud.org/ns">
 <d:response>
  <d:href>/remote.php/dav/calendars/alice/</d:href>
  <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
 <d:response>
  <d:href>/remote.php/dav/calendars/alice/personal/</d:href>
  <d:propstat><d:prop>
   <d:resourcetype><d:collection/><cal:calendar/></d:resourcetype>
   <d:displayname>Personal</d:displayname>
   <x1:calendar-color xmlns:x1="http://apple.com/ns/ical/">#0082c9FF</x1:calendar-color>
   <cal:supported-calendar-component-set><cal:comp name="VEVENT"/><cal:comp name="VTODO"/></cal:supported-calendar-component-set>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
 <d:response>
  <d:href>/remote.php/dav/calendars/alice/tasks/</d:href>
  <d:propstat><d:prop>
   <d:resourcetype><d:collection/><cal:calendar/></d:resourcetype>
   <d:displayname>Tasks</d:displayname>
   <cal:supported-calendar-component-set><cal:comp name="VTODO"/></cal:supported-calendar-component-set>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
 <d:response>
  <d:href>/remote.php/dav/calendars/alice/inbox/</d:href>
  <d:propstat><d:prop><d:resourcetype><d:collection/><cal:schedule-inbox/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
 <d:response>
  <d:href>/remote.php/dav/calendars/alice/contact_birthdays/</d:href>
  <d:propstat><d:prop>
   <d:resourcetype><d:collection/><cal:calendar/></d:resourcetype>
   <d:displayname>Contact birthdays</d:displayname>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
</d:multistatus>"##;

    #[test]
    fn lists_only_event_calendars() {
        let home = Url::parse("https://cloud.example.com/remote.php/dav/calendars/alice/").unwrap();
        let cals = parse_calendar_list(LIST_XML, &home).unwrap();
        let names: Vec<&str> = cals.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, ["Personal", "Contact birthdays"]);
        assert_eq!(cals[0].color.as_deref(), Some("#0082c9"));
        assert_eq!(cals[0].url.as_str(), "https://cloud.example.com/remote.php/dav/calendars/alice/personal/");
        assert_eq!(cals[1].color, None);
    }

    #[test]
    fn reads_events_from_a_report_with_escaped_carriage_returns() {
        let xml = r##"<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">
 <d:response>
  <d:href>/remote.php/dav/calendars/alice/personal/a.ics</d:href>
  <d:propstat><d:prop>
   <d:getetag>"abc"</d:getetag>
   <cal:calendar-data>BEGIN:VCALENDAR&#13;
VERSION:2.0&#13;
BEGIN:VEVENT&#13;
UID:weekly-1&#13;
SUMMARY:Standup&#13;
DTSTART:20260928T083000Z&#13;
DTEND:20260928T084500Z&#13;
RECURRENCE-ID:20260928T083000Z&#13;
END:VEVENT&#13;
END:VCALENDAR&#13;
</cal:calendar-data>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
</d:multistatus>"##;
        let events = parse_report(xml, "Personal", &None, ms(2026, 9, 1), ms(2026, 10, 15)).unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].title, "Standup");
        assert_eq!(events[0].end - events[0].start, 900_000);
    }

    #[test]
    fn truncates_alpha_hex_color_without_panicking_on_utf8() {
        let xml = LIST_XML.replace("#0082c9FF", "#şğı12");
        let home = Url::parse("https://cloud.example.com/remote.php/dav/calendars/alice/").unwrap();
        let cals = parse_calendar_list(&xml, &home).unwrap();
        assert_eq!(cals[0].color.as_deref(), Some("#şğı12"));
    }

    #[test]
    fn normalize_base_enforces_https_and_allows_local_http() {
        assert_eq!(
            normalize_base("https://cloud.example.com").unwrap().as_str(),
            "https://cloud.example.com/remote.php/dav/"
        );
        assert_eq!(
            normalize_base("cloud.example.com").unwrap().as_str(),
            "https://cloud.example.com/remote.php/dav/"
        );
        assert_eq!(
            normalize_base("http://localhost:5232").unwrap().as_str(),
            "http://localhost:5232/remote.php/dav/"
        );
        assert_eq!(
            normalize_base("http://127.0.0.1:5232").unwrap().as_str(),
            "http://127.0.0.1:5232/remote.php/dav/"
        );
        assert_eq!(
            normalize_base("http://[::1]:5232/dav/").unwrap().as_str(),
            "http://[::1]:5232/dav/"
        );
        assert_eq!(
            normalize_base("http://192.168.1.50:5232/dav/").unwrap().as_str(),
            "http://192.168.1.50:5232/dav/"
        );
        assert_eq!(
            normalize_base("http://10.0.0.5:5232").unwrap().as_str(),
            "http://10.0.0.5:5232/remote.php/dav/"
        );
        assert_eq!(
            normalize_base("http://172.16.0.10:5232").unwrap().as_str(),
            "http://172.16.0.10:5232/remote.php/dav/"
        );
        assert_eq!(
            normalize_base("http://[fd00::1]:5232/dav/").unwrap().as_str(),
            "http://[fd00::1]:5232/dav/"
        );
        assert_eq!(
            normalize_base("http://nas.local:5232/dav/").unwrap().as_str(),
            "http://nas.local:5232/dav/"
        );
        assert_eq!(
            normalize_base("http://cloud.example.com").unwrap_err(),
            "Remote CalDAV servers must use HTTPS."
        );
        assert_eq!(
            normalize_base("http://8.8.8.8:5232").unwrap_err(),
            "Remote CalDAV servers must use HTTPS."
        );
        assert_eq!(
            normalize_base("ftp://cloud.example.com").unwrap_err(),
            "Only HTTPS CalDAV addresses are supported."
        );
    }

    #[test]
    fn is_allowed_target_checks_origin_downgrade_subdomains_and_icloud_shards() {
        let base = Url::parse("https://cloud.example.com/remote.php/dav/").unwrap();
        assert!(is_allowed_target(&base, &Url::parse("https://cloud.example.com/calendars/alice/").unwrap()));
        assert!(is_allowed_target(&base, &Url::parse("https://CLOUD.EXAMPLE.COM:443/calendars/").unwrap()));
        assert!(!is_allowed_target(&base, &Url::parse("http://cloud.example.com/calendars/").unwrap()));
        assert!(!is_allowed_target(&base, &Url::parse("https://evil.example/calendars/").unwrap()));
        assert!(!is_allowed_target(&base, &Url::parse("https://other.example.com/calendars/").unwrap()));
        assert!(!is_allowed_target(&base, &Url::parse("http://192.168.1.50:5232/dav/").unwrap()));
        assert!(!is_allowed_target(&base, &Url::parse("https://192.168.1.50/dav/").unwrap()));
        assert!(!is_allowed_target(&base, &Url::parse("https://cloud.example.com:8443/calendars/").unwrap()));

        let root = Url::parse("https://example.com/").unwrap();
        assert!(is_allowed_target(&root, &Url::parse("https://caldav.example.com/dav/").unwrap()));
        assert!(!is_allowed_target(&root, &Url::parse("https://caldav.example.com:8443/dav/").unwrap()));
        assert!(!is_allowed_target(&root, &Url::parse("http://caldav.example.com/dav/").unwrap()));
        assert!(!is_allowed_target(&root, &Url::parse("https://evilexample.com/dav/").unwrap()));

        let lan = Url::parse("http://192.168.1.50:5232/dav/").unwrap();
        assert!(is_allowed_target(&lan, &Url::parse("http://192.168.1.50:5232/dav/alice/").unwrap()));
        assert!(!is_allowed_target(&lan, &Url::parse("http://192.168.1.51:5232/dav/").unwrap()));

        let icloud = Url::parse("https://caldav.icloud.com/").unwrap();
        assert!(is_allowed_target(
            &icloud,
            &Url::parse("https://p123-caldav.icloud.com/123/calendars/").unwrap()
        ));
        assert!(!is_allowed_target(
            &icloud,
            &Url::parse("https://evilicloud.com/123/calendars/").unwrap()
        ));
        assert!(!is_allowed_target(
            &icloud,
            &Url::parse("http://p123-caldav.icloud.com/123/calendars/").unwrap()
        ));
        assert!(!is_allowed_target(
            &icloud,
            &Url::parse("https://p123-caldav.icloud.com:8443/123/calendars/").unwrap()
        ));
    }

    #[test]
    fn parse_calendar_list_drops_cross_origin_and_insecure_hrefs() {
        let xml = r##"<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">
 <d:response>
  <d:href>/remote.php/dav/calendars/alice/valid/</d:href>
  <d:propstat><d:prop>
   <d:resourcetype><d:collection/><cal:calendar/></d:resourcetype>
   <d:displayname>Valid</d:displayname>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
 <d:response>
  <d:href>https://evil.example/cal/</d:href>
  <d:propstat><d:prop>
   <d:resourcetype><d:collection/><cal:calendar/></d:resourcetype>
   <d:displayname>Evil</d:displayname>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
 <d:response>
  <d:href>http://cloud.example.com/cal/</d:href>
  <d:propstat><d:prop>
   <d:resourcetype><d:collection/><cal:calendar/></d:resourcetype>
   <d:displayname>Insecure</d:displayname>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
</d:multistatus>"##;
        let home = Url::parse("https://cloud.example.com/remote.php/dav/calendars/alice/").unwrap();
        let cals = parse_calendar_list(xml, &home).unwrap();
        let names: Vec<&str> = cals.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, ["Valid"]);
        assert_eq!(cals[0].url.as_str(), "https://cloud.example.com/remote.php/dav/calendars/alice/valid/");
    }
}
