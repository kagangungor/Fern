import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Calendar as CalendarIcon, Check, Plus, X } from "lucide-react";
import { useTodos, type Todo } from "./hooks/useTodos";
import { dateLocale, useT } from "./i18n";

const dayStart = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

function dueMs(value: string): number | null {
  if (!value) return null;
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}

export function TasksPanel() {
  const t = useT();
  const todos = useTodos();
  const [text, setText] = useState("");
  const [due, setDue] = useState("");
  const [showDue, setShowDue] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = dayStart(Date.now());

  const run = (command: string, args: Record<string, unknown>) =>
    invoke(command, args).catch((e) => setError(String(e)));

  const add = async () => {
    if (!text.trim()) return;
    setError(null);
    try {
      await invoke("todo_add", { text, due: dueMs(due) });
      setText("");
      setDue("");
      setShowDue(false);
    } catch (e) {
      setError(String(e));
    }
  };

  const open = todos
    .filter((x) => !x.done)
    .sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || a.createdAt - b.createdAt);
  const done = todos.filter((x) => x.done);

  const row = (todo: Todo) => {
    const overdue = !todo.done && todo.due !== null && todo.due < today;
    return (
      <li key={todo.id} className={todo.done ? "done" : ""}>
        <button
          type="button"
          className="cw-task-check"
          aria-label={t(todo.done ? "tasks.markOpen" : "tasks.markDone")}
          onClick={() => run("todo_set_done", { id: todo.id, done: !todo.done })}
        >
          {todo.done && <Check size={10} strokeWidth={3} />}
        </button>
        <span className="cw-task-text">
          <span>{todo.text}</span>
          {todo.due !== null && (
            <em className={overdue ? "overdue" : ""}>
              {new Date(todo.due).toLocaleDateString(dateLocale(), { month: "short", day: "numeric" })}
            </em>
          )}
        </span>
        <button
          type="button"
          className="cw-task-del"
          aria-label={t("tasks.delete")}
          onClick={() => run("todo_delete", { id: todo.id })}
        >
          <X size={11} />
        </button>
      </li>
    );
  };

  return (
    <div className="cw-tasks">
      <div className="cw-sidebar-label-row">
        <span className="cw-sidebar-label">{t("tasks.title")}</span>
        {open.length > 0 && <span className="cw-count-pill">{open.length}</span>}
      </div>

      <div className="cw-task-composer">
        <div className="cw-task-input-wrap">
          <input
            value={text}
            aria-label={t("tasks.placeholder")}
            placeholder={t("tasks.placeholder")}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
          />
          <button
            type="button"
            className={`cw-task-input-btn${due || showDue ? " active" : ""}`}
            aria-label={t("tasks.toggleDue")}
            title={t("tasks.toggleDue")}
            onClick={() => setShowDue((v) => !v)}
          >
            <CalendarIcon size={12} />
          </button>
          {text.trim() && (
            <button
              type="button"
              className="cw-task-input-btn cw-task-submit-btn"
              aria-label={t("tasks.add")}
              title={t("tasks.add")}
              onClick={add}
            >
              <Plus size={12} strokeWidth={2.5} />
            </button>
          )}
        </div>

        {showDue && (
          <div className="cw-task-due-row">
            <input
              type="date"
              value={due}
              aria-label={t("tasks.due")}
              onChange={(e) => setDue(e.target.value)}
            />
            {due && (
              <button
                type="button"
                className="cw-task-input-btn"
                aria-label={t("tasks.clearDue")}
                title={t("tasks.clearDue")}
                onClick={() => setDue("")}
              >
                <X size={11} />
              </button>
            )}
          </div>
        )}
      </div>

      {error && <div className="cw-error">{error}</div>}

      {todos.length > 0 ? (
        <ul className="cw-task-list">
          {open.map(row)}
          {done.map(row)}
        </ul>
      ) : (
        <div className="cw-tasks-empty">{t("tasks.empty")}</div>
      )}

      {done.length > 0 && (
        <button
          type="button"
          className="cw-task-clear"
          onClick={() => run("todo_clear_done", {})}
        >
          {t("tasks.clearDone")}
        </button>
      )}
    </div>
  );
}
