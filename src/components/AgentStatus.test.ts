// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import {
  agentSessionKey,
  mergeAgentActivity,
  resolveSelectedAgentSession,
  shouldAutoCloseAgentPanel,
  shouldCollapseAgentPanelFromPeer,
  type AgentActivity,
} from "./AgentStatus";

const pendingAsk: AgentActivity = {
  state: "needs_input",
  name: "Claude Code",
  project: "Nectar-main",
  ask: { id: 42, tool: "Bash", detail: "npm test" },
};

describe("mergeAgentActivity", () => {
  test("ignores stale working/tool events while an ask is still pending", () => {
    expect(mergeAgentActivity(pendingAsk, { state: "working", name: "Claude Code" })).toBe(pendingAsk);
    expect(mergeAgentActivity(pendingAsk, { state: "tool", name: "Claude Code" })).toBe(pendingAsk);
  });

  test("clears pending ask when backend broadcasts a matching cancelled id", () => {
    const resolved: AgentActivity = {
      state: "working",
      name: "Claude Code",
      project: "Nectar-main",
      cancelled: 42,
    };
    expect(mergeAgentActivity(pendingAsk, resolved)).toEqual(resolved);
  });

  test("keeps pending ask if cancelled id belongs to a different ask", () => {
    const otherCancelled: AgentActivity = {
      state: "working",
      name: "Claude Code",
      cancelled: 41,
    };
    expect(mergeAgentActivity(pendingAsk, otherCancelled)).toBe(pendingAsk);
  });

  test("clears activity on null dismiss payload", () => {
    expect(mergeAgentActivity(pendingAsk, null)).toBeNull();
  });
});

describe("shouldCollapseAgentPanelFromPeer", () => {
  test("collapses a peer notch currently showing the same ask", () => {
    expect(
      shouldCollapseAgentPanelFromPeer({ source: "main", askId: 42 }, "main-DISPLAY2", "agent", 42),
    ).toBe(true);
  });

  test("ignores events originating from the same window", () => {
    expect(
      shouldCollapseAgentPanelFromPeer({ source: "main", askId: 42 }, "main", "agent", 42),
    ).toBe(false);
  });

  test("ignores events when peer is not in agent mode", () => {
    expect(
      shouldCollapseAgentPanelFromPeer({ source: "main", askId: 42 }, "main-DISPLAY2", "status", 42),
    ).toBe(false);
  });

  test("ignores stale collapse events targeting an older ask id", () => {
    expect(
      shouldCollapseAgentPanelFromPeer({ source: "main", askId: 41 }, "main-DISPLAY2", "agent", 42),
    ).toBe(false);
  });

  test("collapses non-ask agent notifications when askId is undefined", () => {
    expect(
      shouldCollapseAgentPanelFromPeer({ source: "main" }, "main-DISPLAY2", "agent", undefined),
    ).toBe(true);
  });
});

describe("resolveSelectedAgentSession", () => {
  const sWork: AgentActivity = {
    session_id: "s-work",
    state: "working",
    name: "Claude Code",
    project: "Fern",
  };
  const sDone: AgentActivity = {
    session_id: "s-done",
    state: "done",
    name: "Codex",
    project: "Studio",
  };
  const sAsk: AgentActivity = {
    session_id: "s-ask",
    state: "needs_input",
    name: "Claude Code",
    project: "API",
    ask: { id: 9, tool: "Bash", detail: "bun test" },
  };

  test("returns null for an empty session list", () => {
    expect(resolveSelectedAgentSession([], null)).toBeNull();
    expect(resolveSelectedAgentSession([], "s-work")).toBeNull();
  });

  test("preserves user selection while it remains active and falls back to first on removal", () => {
    expect(resolveSelectedAgentSession([sWork, sDone], "s-done")).toBe(sDone);
    expect(resolveSelectedAgentSession([sWork], "s-done")).toBe(sWork);
    expect(agentSessionKey(sWork, 0)).toBe("s-work");
  });

  test("auto-focuses an urgent interactive ask session when viewing a non-ask session", () => {
    expect(resolveSelectedAgentSession([sAsk, sWork, sDone], "s-done")).toBe(sAsk);
  });

  test("keeps agent panel open when switching to a working/tool session while another needs input or user is interacting", () => {
    const sNeed: AgentActivity = {
      session_id: "s-need",
      state: "needs_input",
      name: "Claude Code",
      project: "Fern",
    };
    const sTool: AgentActivity = {
      session_id: "s-tool",
      state: "tool",
      name: "Codex",
      project: "fern-studio",
    };
    // Switching to sTool while sNeed still requires attention must NOT close the panel.
    expect(shouldAutoCloseAgentPanel("agent", [sNeed, sTool], sTool, false, false)).toBe(false);
    // Viewing sTool while hovered or manually selected must NOT close the panel.
    expect(shouldAutoCloseAgentPanel("agent", [sTool], sTool, true, false)).toBe(false);
    expect(shouldAutoCloseAgentPanel("agent", [sTool], sTool, false, true)).toBe(false);
    // Once no session needs attention and user is not hovering/inspecting, auto-close works.
    expect(shouldAutoCloseAgentPanel("agent", [sTool], sTool, false, false)).toBe(true);
    // Empty sessions always close.
    expect(shouldAutoCloseAgentPanel("agent", [], null, true, true)).toBe(true);
  });
});
