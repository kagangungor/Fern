// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { CC_BUTTONS, DEFAULT_PANEL_ORDER, parseCcLayout, parsePanelOrder, resolveCcLayout, resolveInitialHoverPanel } from "./panelOrder";

describe("panelOrder", () => {
  test("includes ai in DEFAULT_PANEL_ORDER", () => {
    expect(DEFAULT_PANEL_ORDER).toEqual([
      "command-center",
      "status",
      "music",
      "calendar",
      "shelf",
      "ai",
    ]);
  });

  test("preserves saved order and appends missing panels including ai", () => {
    expect(parsePanelOrder('["music","status"]')).toEqual([
      "music",
      "status",
      "command-center",
      "calendar",
      "shelf",
      "ai",
    ]);
  });

  test("strips unknown panel ids and deduplicates entries", () => {
    expect(parsePanelOrder('["ai","unknown","music","ai"]')).toEqual([
      "ai",
      "music",
      "command-center",
      "status",
      "calendar",
      "shelf",
    ]);
  });

  test("returns null for null, undefined, empty, or invalid inputs", () => {
    expect(parsePanelOrder(null)).toBeNull();
    expect(parsePanelOrder(undefined)).toBeNull();
    expect(parsePanelOrder("")).toBeNull();
    expect(parsePanelOrder("not-json")).toBeNull();
    expect(parsePanelOrder('{"not":"array"}')).toBeNull();
  });

  test("resolveInitialHoverPanel picks the first available panel in order when nothing is remembered", () => {
    expect(resolveInitialHoverPanel(["command-center", "status", "calendar"], null)).toBe("command-center");
    expect(resolveInitialHoverPanel(["calendar", "command-center", "status"], null)).toBe("calendar");
    expect(resolveInitialHoverPanel(["status", "command-center"], null)).toBe("status");
    expect(resolveInitialHoverPanel([], null)).toBe("status");
  });

  test("resolveInitialHoverPanel prefers remembered panel only when available", () => {
    expect(resolveInitialHoverPanel(["command-center", "status", "calendar"], "calendar")).toBe("calendar");
    expect(resolveInitialHoverPanel(["command-center", "status"], "calendar")).toBe("command-center");
  });

  test("Control Center layout includes night-light, keep-awake and power by default and preserves custom layouts", () => {
    expect(CC_BUTTONS).toContain("night-light");
    expect(CC_BUTTONS).toContain("keep-awake");
    expect(CC_BUTTONS).toContain("power");
    expect(resolveCcLayout({}).buttons).toContain("night-light");
    expect(resolveCcLayout({}).buttons).toContain("keep-awake");
    expect(resolveCcLayout({}).buttons).toContain("power");
    expect(parseCcLayout('{"buttons":["dnd","night-light","keep-awake","power","invalid"]}').buttons).toEqual(["dnd", "night-light", "keep-awake", "power"]);
  });
});
