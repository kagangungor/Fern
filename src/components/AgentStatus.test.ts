// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import {
  mergeAgentActivity,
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
