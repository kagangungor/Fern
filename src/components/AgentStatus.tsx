import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { motion } from "framer-motion";
import { useT } from "../i18n";

export type AgentState = "working" | "tool" | "needs_input" | "done" | "error";

export interface AskQuestion {
  question: string;
  options: string[];
}

export interface AgentActivity {
  state: AgentState;
  name?: string;
  project?: string;
  window?: number;
  detail?: string;
  ask?: { id: number; tool?: string; detail?: string; questions?: AskQuestion[] };
  cancelled?: number;
  quiet?: boolean;
}

export function shouldAgentAutoOpen(activity: AgentActivity | null): boolean {
  return !!activity && (activity.state === "needs_input" || activity.state === "error");
}

export function mergeAgentActivity(
  prev: AgentActivity | null,
  next: AgentActivity | null,
): AgentActivity | null {
  if (
    next &&
    prev?.ask &&
    !next.ask &&
    next.cancelled !== prev.ask.id &&
    (next.state === "working" || next.state === "tool")
  ) {
    return prev;
  }
  return next;
}

export interface AgentPanelCollapseEvent {
  source: string;
  askId?: number;
}

export function shouldCollapseAgentPanelFromPeer(
  payload: AgentPanelCollapseEvent | null | undefined,
  currentWindowLabel: string,
  currentFernMode: string,
  currentAskId?: number,
): boolean {
  if (!payload || !currentWindowLabel || payload.source === currentWindowLabel) return false;
  if (currentFernMode !== "agent") return false;
  if (payload.askId !== undefined && currentAskId !== undefined && payload.askId !== currentAskId) {
    return false;
  }
  return true;
}

export function advanceAskPick(picks: number[], choiceIndex: number, questionCount: number): { done: boolean; next: number[] } {
  const next = [...picks, choiceIndex];
  return { done: next.length >= questionCount, next };
}

const MASCOT: Record<AgentState, string> = {
  working: "working",
  tool: "working",
  needs_input: "needs-input",
  done: "done",
  error: "error",
};

export function useAgentLabel(activity: AgentActivity) {
  const t = useT();
  const { state, name, project } = activity;
  const status = t(`agent.${state}`);
  return `${name ?? t("agent.default")} · ${project ? `${status} · ${project}` : status}`;
}

export function AgentMascot({ activity }: { activity: AgentActivity }) {
  return (
    <motion.img
      className="agent-mascot"
      key={activity.state}
      src={`/mascot/${MASCOT[activity.state]}.svg`}
      title={useAgentLabel(activity)}
      alt=""
      draggable={false}
      initial={{ scale: 0.6, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: "spring", stiffness: 520, damping: 22 }}
    />
  );
}

export function AgentDot({ activity }: { activity: AgentActivity }) {
  return <span className={`agent-dot ${activity.state}`} title={useAgentLabel(activity)} />;
}

export function AgentLeft({ activity, dot }: { activity: AgentActivity; dot: boolean }) {
  return (
    <>
      <AgentMascot activity={activity} />
      {dot && <AgentDot activity={activity} />}
    </>
  );
}

export function AgentPanel({
  activity,
  picks,
  onPick,
  onOpen,
  onDismiss,
  onAnswer,
  onContentHeight,
}: {
  activity: AgentActivity;
  picks: number[];
  onPick: (choices: number[]) => void;
  onOpen: () => void;
  onDismiss: () => void;
  onAnswer: (allow: boolean, choices?: number[]) => void;
  onContentHeight?: (height: number) => void;
}) {
  const t = useT();
  const contentRef = useRef<HTMLDivElement>(null);
  const reportedHeight = useRef(0);
  const { ask } = activity;
  const questions = ask?.questions;
  const step = picks.length;
  const current = questions?.[step];
  const options = current?.options;

  const measureContent = useCallback(() => {
    const el = contentRef.current;
    if (!el || !onContentHeight) return;
    // 36px top bar offset + natural unscaled content height (including padding).
    const height = Math.ceil(36 + el.offsetHeight);
    if (height === reportedHeight.current) return;
    reportedHeight.current = height;
    onContentHeight(height);
  }, [onContentHeight]);

  useLayoutEffect(measureContent);

  useEffect(() => {
    const el = contentRef.current;
    if (!el || !onContentHeight) return;
    const observer = new ResizeObserver(measureContent);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measureContent, onContentHeight]);

  const choose = (i: number) => {
    const { done, next } = advanceAskPick(picks, i, questions?.length ?? 0);
    if (done) onAnswer(true, next);
    else onPick(next);
  };
  return (
    <div className="agent-panel-content" ref={contentRef}>
      <div className="agent-panel-head">
        <img className="agent-panel-mascot" src={`/mascot/${MASCOT[activity.state]}.svg`} alt="" draggable={false} />
        <div className="agent-panel-text">
          <b>{activity.name ?? t("agent.default")}</b>
          <span>{activity.project ? `${t(`agent.${activity.state}`)} · ${activity.project}` : t(`agent.${activity.state}`)}</span>
        </div>
      </div>
      {ask && current && options && (
        <div className="agent-ask">
          <span className="agent-ask-text">
            {questions!.length > 1 && <em className="agent-step">{step + 1}/{questions!.length}</em>}
            {current.question}
          </span>
          <div className="agent-options">
            {options.map((label, i) => (
              <button key={i} className="agent-btn agent-option" onClick={() => choose(i)}>{label}</button>
            ))}
          </div>
        </div>
      )}
      {ask && !questions && (
        <div className="agent-ask">
          {ask.tool && <b>{ask.tool}</b>}
          {ask.detail && <code>{ask.detail}</code>}
        </div>
      )}
      {!ask && activity.detail && (
        <div className="agent-ask">
          <span className="agent-ask-text">{activity.detail}</span>
        </div>
      )}
      {!questions && (
        <div className="agent-panel-actions">
          {ask ? (
            <>
              <button className="agent-btn primary" onClick={() => onAnswer(true)}>
                {t("agent.allow")}
              </button>
              <button className="agent-btn" onClick={() => onAnswer(false)}>
                {t("agent.deny")}
              </button>
            </>
          ) : null}
          <button className={`agent-btn${ask ? "" : " primary"}`} onClick={onOpen} disabled={!activity.window}>
            {t("agent.open")}
          </button>
          {!ask && (
            <button className="agent-btn" onClick={onDismiss}>
              {t("agent.dismiss")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
