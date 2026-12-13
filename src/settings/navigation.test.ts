// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import {
  SIDEBAR_GROUPS,
  DEFAULT_SUB_TABS,
  isValidSubTab,
  normalizeNavigationTarget,
  resolveDeepLink,
} from "./navigation";

describe("settings navigation contract", () => {
  test("defines exactly 8 sidebar tabs across 3 groups", () => {
    expect(SIDEBAR_GROUPS.length).toBe(3);
    const allIds = SIDEBAR_GROUPS.flatMap((g) => g.tabs.map((t) => t.id));
    expect(allIds).toEqual([
      "general",
      "appearance",
      "notch",
      "dock",
      "launcher",
      "overlays",
      "integrations",
      "about",
    ]);
  });

  test("resolves external deep links accurately", () => {
    expect(resolveDeepLink("calendar-sync")).toEqual({
      tab: "calendar-sync",
      subTab: "calendar",
    });

    expect(resolveDeepLink("ai-cli-guide")).toEqual({
      tab: "integrations",
      subTab: "ai-chat",
      sectionId: "integrations-ai-chat",
      openAiCliGuide: true,
    });

    expect(resolveDeepLink("diagnostics")).toEqual({
      tab: "about",
      subTab: "diagnostics",
    });

    expect(resolveDeepLink(null)).toBeNull();
    expect(resolveDeepLink("unknown-page")).toBeNull();
  });

  test("normalizes legacy diagnostics tab into about › diagnostics", () => {
    expect(normalizeNavigationTarget("diagnostics")).toEqual({
      tab: "about",
      subTab: "diagnostics",
    });
  });

  test("validates sub-tabs and falls back to default when omitted", () => {
    expect(isValidSubTab("notch", "music")).toBe(true);
    expect(isValidSubTab("notch", "nonexistent")).toBe(false);
    expect(normalizeNavigationTarget("notch").subTab).toBe(DEFAULT_SUB_TABS.notch);
    expect(normalizeNavigationTarget("general").subTab).toBeUndefined();
  });
});
