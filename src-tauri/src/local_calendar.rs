use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::calendar_sync::CalEvent;

const FILE: &str = "local_calendar.json";
pub const CALENDAR_NAME: &str = "Fern";
const CALENDAR_COLOR: &str = "#34c759";

static LOCK: Mutex<()> = Mutex::new(());
static COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalEvent {
    #[serde(default)]
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default)]
    pub all_day: bool,
    pub start: i64,
    pub end: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Todo {
    #[serde(default)]
    pub id: String,
    pub text: String,
    #[serde(default)]
    pub done: bool,
    #[serde(default)]
    pub due: Option<i64>,
    #[serde(default)]
    pub created_at: i64,
}

#[derive(Default, Serialize, Deserialize)]
struct Store {
    #[serde(default)]
    events: Vec<LocalEvent>,
    #[serde(default)]
    todos: Vec<Todo>,
}

fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|p| p.join(FILE))
}

fn read_from(p: &Path) -> Result<Store, String> {
    crate::utils::read_json_with_fallback(p)
}

fn write_to(p: &Path, store: &Store) -> Result<(), String> {
    let json = serde_json::to_string(store).map_err(|e| e.to_string())?;
    crate::utils::write_json_atomic_with_backup(p, &json).map_err(|e| e.to_string())
}

fn read(app: &AppHandle) -> Result<Store, String> {
    let p = path(app).ok_or("No config folder")?;
    read_from(&p)
}

fn read_or_empty(app: &AppHandle) -> Store {
    read(app).unwrap_or_else(|e| {
        crate::diagnostics::log(&format!("Local calendar unavailable: {e}"));
        Store::default()
    })
}

fn write(app: &AppHandle, store: &Store) -> Result<(), String> {
    let p = path(app).ok_or("No config folder")?;
    write_to(&p, store)
}

fn new_id() -> String {
    format!("{:x}{:x}", crate::utils::get_now_ms(), COUNTER.fetch_add(1, Ordering::Relaxed))
}

pub fn calendar_info() -> crate::calendar_sync::CalInfo {
    crate::calendar_sync::CalInfo {
        name: CALENDAR_NAME.to_string(),
        color: Some(CALENDAR_COLOR.to_string()),
    }
}

pub fn cal_events(app: &AppHandle) -> Vec<CalEvent> {
    read_or_empty(app)
        .events
        .into_iter()
        .map(|e| CalEvent {
            uid: format!("local:{}", e.id),
            calendar: CALENDAR_NAME.to_string(),
            color: Some(CALENDAR_COLOR.to_string()),
            title: e.title,
            location: e.location,
            all_day: e.all_day,
            start: e.start,
            end: e.end,
        })
        .collect()
}

fn upsert_event(store: &mut Store, event: LocalEvent) -> Result<(), String> {
    let title = event.title.trim().to_string();
    if title.is_empty() {
        return Err("The event needs a title.".to_string());
    }
    if event.end < event.start {
        return Err("The event ends before it starts.".to_string());
    }
    let location = event
        .location
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty());
    let saved = LocalEvent { title, location, ..event };
    match store
        .events
        .iter_mut()
        .find(|e| !saved.id.is_empty() && e.id == saved.id)
    {
        Some(existing) => *existing = saved,
        None => store.events.push(LocalEvent { id: new_id(), ..saved }),
    }
    Ok(())
}

#[tauri::command]
pub fn local_event_save(app: AppHandle, event: LocalEvent) -> Result<(), String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut store = read(&app)?;
    upsert_event(&mut store, event)?;
    write(&app, &store)?;
    crate::calendar_sync::emit_state(&app);
    Ok(())
}

#[tauri::command]
pub fn local_event_delete(app: AppHandle, id: String) -> Result<(), String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut store = read(&app)?;
    store.events.retain(|e| e.id != id);
    write(&app, &store)?;
    crate::calendar_sync::emit_state(&app);
    Ok(())
}

#[tauri::command]
pub fn todo_list(app: AppHandle) -> Vec<Todo> {
    read_or_empty(&app).todos
}

fn save_todos(app: &AppHandle, store: &Store) -> Result<Vec<Todo>, String> {
    write(app, store)?;
    let _ = app.emit("todos-updated", &store.todos);
    Ok(store.todos.clone())
}

fn push_todo(store: &mut Store, text: String, due: Option<i64>) -> Result<(), String> {
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err("The task needs some text.".to_string());
    }
    store.todos.push(Todo {
        id: new_id(),
        text,
        done: false,
        due,
        created_at: crate::utils::get_now_ms(),
    });
    Ok(())
}

#[tauri::command]
pub fn todo_add(app: AppHandle, text: String, due: Option<i64>) -> Result<Vec<Todo>, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut store = read(&app)?;
    push_todo(&mut store, text, due)?;
    save_todos(&app, &store)
}

#[tauri::command]
pub fn todo_set_done(app: AppHandle, id: String, done: bool) -> Result<Vec<Todo>, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut store = read(&app)?;
    if let Some(todo) = store.todos.iter_mut().find(|t| t.id == id) {
        todo.done = done;
    }
    save_todos(&app, &store)
}

#[tauri::command]
pub fn todo_delete(app: AppHandle, id: String) -> Result<Vec<Todo>, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut store = read(&app)?;
    store.todos.retain(|t| t.id != id);
    save_todos(&app, &store)
}

#[tauri::command]
pub fn todo_clear_done(app: AppHandle) -> Result<Vec<Todo>, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut store = read(&app)?;
    store.todos.retain(|t| !t.done);
    save_todos(&app, &store)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_store_path(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fern_local_calendar_test_{}_{}", std::process::id(), name));
        let _ = std::fs::remove_dir_all(&dir);
        dir.join(FILE)
    }

    #[test]
    fn event_validation_rejects_empty_title_and_inverted_times() {
        let mut store = Store::default();
        let empty = LocalEvent {
            id: String::new(),
            title: "   ".to_string(),
            location: None,
            all_day: false,
            start: 1000,
            end: 2000,
        };
        assert!(upsert_event(&mut store, empty).is_err());

        let inverted = LocalEvent {
            id: String::new(),
            title: "Standup".to_string(),
            location: None,
            all_day: false,
            start: 2000,
            end: 1000,
        };
        assert!(upsert_event(&mut store, inverted).is_err());
        assert!(store.events.is_empty());
    }

    #[test]
    fn event_create_update_and_trim_fields() {
        let mut store = Store::default();
        upsert_event(
            &mut store,
            LocalEvent {
                id: String::new(),
                title: "  Design review  ".to_string(),
                location: Some("   ".to_string()),
                all_day: false,
                start: 1000,
                end: 2000,
            },
        )
        .unwrap();

        assert_eq!(store.events.len(), 1);
        let id = store.events[0].id.clone();
        assert!(!id.is_empty());
        assert_eq!(store.events[0].title, "Design review");
        assert_eq!(store.events[0].location, None);

        upsert_event(
            &mut store,
            LocalEvent {
                id: id.clone(),
                title: "Design review v2".to_string(),
                location: Some(" Room A ".to_string()),
                all_day: true,
                start: 1000,
                end: 87_400_000,
            },
        )
        .unwrap();

        assert_eq!(store.events.len(), 1);
        assert_eq!(store.events[0].id, id);
        assert_eq!(store.events[0].title, "Design review v2");
        assert_eq!(store.events[0].location.as_deref(), Some("Room A"));
        assert!(store.events[0].all_day);
    }

    #[test]
    fn todo_lifecycle_and_atomic_overwrite() {
        let p = temp_store_path("todo_atomic");
        let mut store = Store::default();
        assert!(push_todo(&mut store, "  ".to_string(), None).is_err());

        push_todo(&mut store, "  Ship feature  ".to_string(), Some(1_700_000_000_000)).unwrap();
        push_todo(&mut store, "Write docs".to_string(), None).unwrap();
        write_to(&p, &store).unwrap();

        let mut loaded = read_from(&p).unwrap();
        assert_eq!(loaded.todos.len(), 2);
        assert_eq!(loaded.todos[0].text, "Ship feature");
        loaded.todos[0].done = true;
        loaded.todos.retain(|t| !t.done);
        write_to(&p, &loaded).unwrap();

        let reloaded = read_from(&p).unwrap();
        assert_eq!(reloaded.todos.len(), 1);
        assert_eq!(reloaded.todos[0].text, "Write docs");

        std::fs::write(&p, "{broken").unwrap();
        assert_eq!(read_from(&p).unwrap().todos.len(), 2);
        std::fs::remove_file(crate::utils::settings_backup_path(&p)).unwrap();
        assert!(read_from(&p).is_err());

        if let Some(parent) = p.parent() {
            let _ = std::fs::remove_dir_all(parent);
        }
    }
}
