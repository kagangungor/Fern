use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

use crate::ai::providers::{http_client, sanitize_reqwest_error, Provider};
use crate::ai::secrets;

const MODEL_FETCH_TIMEOUT: Duration = Duration::from_secs(6);
const MODEL_CACHE_TTL: Duration = Duration::from_secs(600);
const MAX_RETURNED_MODELS: usize = 12;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct AiModelEntry {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct AiModelListResult {
    pub provider: String,
    pub source: &'static str,
    pub models: Vec<AiModelEntry>,
}

struct CachedEntry {
    fetched_at: Instant,
    models: Vec<AiModelEntry>,
}

static MODEL_CACHE: OnceLock<Mutex<HashMap<Provider, CachedEntry>>> = OnceLock::new();

fn cache() -> &'static Mutex<HashMap<Provider, CachedEntry>> {
    MODEL_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn invalidate(provider: Provider) {
    let mut guard = cache().lock().unwrap_or_else(|e| e.into_inner());
    guard.remove(&provider);
}

fn read_cached(provider: Provider) -> Option<Vec<AiModelEntry>> {
    let guard = cache().lock().unwrap_or_else(|e| e.into_inner());
    let entry = guard.get(&provider)?;
    if entry.fetched_at.elapsed() < MODEL_CACHE_TTL {
        Some(entry.models.clone())
    } else {
        None
    }
}

fn write_cached(provider: Provider, models: Vec<AiModelEntry>) {
    let mut guard = cache().lock().unwrap_or_else(|e| e.into_inner());
    guard.insert(
        provider,
        CachedEntry {
            fetched_at: Instant::now(),
            models,
        },
    );
}

fn presets_fallback(provider: Provider) -> AiModelListResult {
    AiModelListResult {
        provider: provider.id().to_string(),
        source: "presets",
        models: Vec::new(),
    }
}

fn is_safe_model_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 96
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

fn strip_prefix_ci<'a>(text: &'a str, prefix: &str) -> &'a str {
    if text.len() >= prefix.len() && text[..prefix.len()].eq_ignore_ascii_case(prefix) {
        text[prefix.len()..].trim_start()
    } else {
        text
    }
}

/// Returns `Some(base)` when `id` ends with a `-YYYY-MM-DD` snapshot suffix.
fn strip_iso_date_suffix(id: &str) -> Option<&str> {
    if id.len() <= 11 {
        return None;
    }
    let split_idx = id.len() - 11;
    if !id.is_char_boundary(split_idx) {
        return None;
    }
    let suffix = &id[split_idx..];
    let bytes = suffix.as_bytes();
    if bytes.len() == 11
        && bytes[0] == b'-'
        && bytes[1..5].iter().all(u8::is_ascii_digit)
        && bytes[5] == b'-'
        && bytes[6..8].iter().all(u8::is_ascii_digit)
        && bytes[8] == b'-'
        && bytes[9..11].iter().all(u8::is_ascii_digit)
    {
        Some(&id[..split_idx])
    } else {
        None
    }
}

fn format_openai_label(id: &str) -> String {
    id.split('-')
        .filter(|part| !part.is_empty())
        .enumerate()
        .map(|(idx, part)| {
            if idx == 0 && part.eq_ignore_ascii_case("gpt") {
                "GPT".to_string()
            } else if idx == 0 && part.starts_with('o') && part[1..].chars().all(|c| c.is_ascii_digit()) {
                part.to_string()
            } else if part.chars().next().is_some_and(|c| c.is_ascii_digit()) {
                part.to_string()
            } else {
                let mut chars = part.chars();
                match chars.next() {
                    Some(first) => format!("{}{}", first.to_ascii_uppercase(), chars.as_str()),
                    None => String::new(),
                }
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
        .replace("GPT ", "GPT-")
}

pub(crate) fn parse_claude_models(body: &str) -> Vec<AiModelEntry> {
    let Ok(json) = serde_json::from_str::<Value>(body) else {
        return Vec::new();
    };
    let Some(items) = json.get("data").and_then(Value::as_array) else {
        return Vec::new();
    };

    let mut seen = HashSet::new();
    let mut out = Vec::new();

    for item in items {
        let Some(id_raw) = item.get("id").and_then(Value::as_str) else {
            continue;
        };
        let id = id_raw.trim();
        if !is_safe_model_id(id) || !id.to_ascii_lowercase().starts_with("claude-") {
            continue;
        }
        if item
            .get("lifecycle")
            .and_then(Value::as_str)
            .is_some_and(|s| s.eq_ignore_ascii_case("retired"))
        {
            continue;
        }
        if !seen.insert(id.to_string()) {
            continue;
        }

        let label = item
            .get("display_name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| strip_prefix_ci(s, "Claude ").to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| id.to_string());

        out.push(AiModelEntry {
            id: id.to_string(),
            label,
        });

        if out.len() >= MAX_RETURNED_MODELS {
            break;
        }
    }

    out
}

pub(crate) fn parse_openai_models(body: &str) -> Vec<AiModelEntry> {
    let Ok(json) = serde_json::from_str::<Value>(body) else {
        return Vec::new();
    };
    let Some(items) = json.get("data").and_then(Value::as_array) else {
        return Vec::new();
    };

    const ALLOWED_PREFIXES: &[&str] = &["gpt-6", "gpt-4.1", "gpt-4o"];
    const EXCLUDED_SUBSTRINGS: &[&str] = &[
        "embedding",
        "whisper",
        "tts",
        "dall-e",
        "audio",
        "realtime",
        "transcribe",
        "moderation",
        "search",
        "image",
        "instruct",
        "babbage",
        "davinci",
        "codex-mini",
    ];

    let mut candidates: Vec<(String, u64)> = Vec::new();
    let mut id_set = HashSet::new();

    for item in items {
        let Some(id_raw) = item.get("id").and_then(Value::as_str) else {
            continue;
        };
        let id = id_raw.trim();
        if !is_safe_model_id(id) {
            continue;
        }
        let lower = id.to_ascii_lowercase();
        if !ALLOWED_PREFIXES.iter().any(|p| lower.starts_with(p)) {
            continue;
        }
        if EXCLUDED_SUBSTRINGS.iter().any(|bad| lower.contains(bad)) {
            continue;
        }
        let created = item.get("created").and_then(Value::as_u64).unwrap_or(0);
        if id_set.insert(id.to_string()) {
            candidates.push((id.to_string(), created));
        }
    }

    // Prefer canonical aliases over dated snapshots when the canonical base exists.
    candidates.retain(|(id, _)| match strip_iso_date_suffix(id) {
        Some(base) => !id_set.contains(base),
        None => true,
    });

    candidates.sort_by(|(id_a, created_a), (id_b, created_b)| {
        created_b.cmp(created_a).then_with(|| id_a.cmp(id_b))
    });

    candidates
        .into_iter()
        .take(MAX_RETURNED_MODELS)
        .map(|(id, _)| {
            let label = format_openai_label(&id);
            AiModelEntry { id, label }
        })
        .collect()
}

pub(crate) fn parse_gemini_models(body: &str) -> Vec<AiModelEntry> {
    let Ok(json) = serde_json::from_str::<Value>(body) else {
        return Vec::new();
    };
    let Some(items) = json.get("models").and_then(Value::as_array) else {
        return Vec::new();
    };

    const EXCLUDED_SUBSTRINGS: &[&str] = &[
        "embedding",
        "tts",
        "live",
        "robotics",
        "imagen",
        "veo",
        "aqa",
        "decision",
        "lyria",
        "-exp-",
        "-001",
        "-002",
        "vision",
        "tuning",
    ];

    let mut seen = HashSet::new();
    let mut out = Vec::new();

    // Always keep the rolling Flash alias first for consistency with presets & CLI mode.
    seen.insert("gemini-flash-latest".to_string());
    out.push(AiModelEntry {
        id: "gemini-flash-latest".to_string(),
        label: "Auto (Flash)".to_string(),
    });

    for item in items {
        let supports_generate = item
            .get("supportedGenerationMethods")
            .and_then(Value::as_array)
            .is_some_and(|methods| {
                methods
                    .iter()
                    .filter_map(Value::as_str)
                    .any(|m| m == "generateContent")
            });
        if !supports_generate {
            continue;
        }

        let Some(name_raw) = item.get("name").and_then(Value::as_str) else {
            continue;
        };
        let id = name_raw.trim().strip_prefix("models/").unwrap_or(name_raw.trim());
        if !is_safe_model_id(id) {
            continue;
        }
        let lower = id.to_ascii_lowercase();
        if !lower.starts_with("gemini-") {
            continue;
        }
        if EXCLUDED_SUBSTRINGS.iter().any(|bad| lower.contains(bad)) {
            continue;
        }
        if !seen.insert(id.to_string()) {
            continue;
        }

        let label = item
            .get("displayName")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| strip_prefix_ci(s, "Gemini ").to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| id.to_string());

        out.push(AiModelEntry {
            id: id.to_string(),
            label,
        });

        if out.len() >= MAX_RETURNED_MODELS {
            break;
        }
    }

    if out.len() <= 1 {
        // Nothing real beyond the synthetic rolling alias — treat as empty so caller falls back to presets.
        return Vec::new();
    }

    out
}

async fn fetch_provider_models(provider: Provider, api_key: &str) -> Result<Vec<AiModelEntry>, String> {
    let client = http_client()?;
    let request = match provider {
        Provider::Claude => client
            .get("https://api.anthropic.com/v1/models?limit=100")
            .header("x-api-key", api_key)
            .header("anthropic-version", "2023-06-01"),
        Provider::OpenAI => client
            .get("https://api.openai.com/v1/models")
            .header("authorization", format!("Bearer {}", api_key)),
        Provider::Gemini => client
            .get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100")
            .header("x-goog-api-key", api_key),
    };

    let response = tokio::time::timeout(MODEL_FETCH_TIMEOUT, request.send())
        .await
        .map_err(|_| "Model list request timed out".to_string())?
        .map_err(|e| sanitize_reqwest_error(&e))?;

    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status().as_u16()));
    }

    let body = tokio::time::timeout(MODEL_FETCH_TIMEOUT, response.text())
        .await
        .map_err(|_| "Model list read timed out".to_string())?
        .map_err(|e| sanitize_reqwest_error(&e))?;

    let parsed = match provider {
        Provider::Claude => parse_claude_models(&body),
        Provider::OpenAI => parse_openai_models(&body),
        Provider::Gemini => parse_gemini_models(&body),
    };

    Ok(parsed)
}

pub async fn list_models(provider: Provider, force_refresh: bool) -> AiModelListResult {
    let Some(secret) = secrets::get_key(provider.id()) else {
        return presets_fallback(provider);
    };

    if !force_refresh {
        if let Some(cached) = read_cached(provider) {
            return AiModelListResult {
                provider: provider.id().to_string(),
                source: "live",
                models: cached,
            };
        }
    }

    match fetch_provider_models(provider, secret.as_str()).await {
        Ok(models) if !models.is_empty() => {
            write_cached(provider, models.clone());
            AiModelListResult {
                provider: provider.id().to_string(),
                source: "live",
                models,
            }
        }
        Ok(_) | Err(_) => presets_fallback(provider),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_parser_skips_retired_and_strips_prefix() {
        let body = r#"{
            "data": [
                {"id": "claude-opus-5-6", "display_name": "Claude Opus 5.6", "lifecycle": "active"},
                {"id": "claude-sonnet-5-6", "display_name": "Claude Sonnet 5.6", "lifecycle": "active"},
                {"id": "claude-3-legacy", "display_name": "Claude 3 Legacy", "lifecycle": "retired"},
                {"id": "claude-opus-5-6", "display_name": "Duplicate", "lifecycle": "active"},
                {"id": "other-model", "display_name": "Other"}
            ]
        }"#;
        let models = parse_claude_models(body);
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].id, "claude-opus-5-6");
        assert_eq!(models[0].label, "Opus 5.6");
        assert_eq!(models[1].id, "claude-sonnet-5-6");
        assert_eq!(models[1].label, "Sonnet 5.6");
    }

    #[test]
    fn openai_parser_filters_non_chat_and_dated_duplicates() {
        let body = r#"{
            "data": [
                {"id": "gpt-6.3-astra", "created": 1791000000},
                {"id": "gpt-6.2-sol", "created": 1789000000},
                {"id": "gpt-6.2-sol-2026-08-01", "created": 1789000001},
                {"id": "gpt-6.1-terra", "created": 1788500000},
                {"id": "gpt-6-luna", "created": 1788000000},
                {"id": "gpt-4o-realtime-preview", "created": 1785000000},
                {"id": "text-embedding-3-large", "created": 1780000000},
                {"id": "whisper-1", "created": 1770000000},
                {"id": "gpt-4o-audio-preview", "created": 1786000000},
                {"id": "gpt-5", "created": 1784000000},
                {"id": "o4-mini", "created": 1787000000}
            ]
        }"#;
        let models = parse_openai_models(body);
        let ids: Vec<&str> = models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, vec!["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"]);
        assert_eq!(models[0].label, "GPT-6.3 Astra");
        assert_eq!(models[2].label, "GPT-6.1 Terra");
    }

    #[test]
    fn gemini_parser_keeps_generate_content_and_prepends_rolling_alias() {
        let body = r#"{
            "models": [
                {
                    "name": "models/gemini-4-neon",
                    "displayName": "Gemini 4 Neon",
                    "supportedGenerationMethods": ["generateContent", "countTokens"]
                },
                {
                    "name": "models/gemini-helium",
                    "displayName": "Gemini Helium",
                    "supportedGenerationMethods": ["generateContent"]
                },
                {
                    "name": "models/gemini-3.8-flash",
                    "displayName": "Gemini 3.8 Flash",
                    "supportedGenerationMethods": ["generateContent"]
                },
                {
                    "name": "models/gemini-embedding-2",
                    "displayName": "Gemini Embedding 2",
                    "supportedGenerationMethods": ["embedContent"]
                },
                {
                    "name": "models/gemini-3.8-flash-tts",
                    "displayName": "Gemini 3.8 Flash TTS",
                    "supportedGenerationMethods": ["generateContent"]
                },
                {
                    "name": "models/gemini-3.8-live",
                    "displayName": "Gemini 3.8 Live",
                    "supportedGenerationMethods": ["generateContent"]
                }
            ]
        }"#;
        let models = parse_gemini_models(body);
        let ids: Vec<&str> = models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, vec!["gemini-flash-latest", "gemini-4-neon", "gemini-helium", "gemini-3.8-flash"]);
        assert_eq!(models[0].label, "Auto (Flash)");
        assert_eq!(models[1].label, "4 Neon");
        assert_eq!(models[2].label, "Helium");
        assert_eq!(models[3].label, "3.8 Flash");
    }

    #[test]
    fn parsers_handle_malformed_or_empty_json_safely() {
        assert!(parse_claude_models("not json").is_empty());
        assert!(parse_openai_models("{}").is_empty());
        assert!(parse_gemini_models(r#"{"models":[]}"#).is_empty());
    }
}
