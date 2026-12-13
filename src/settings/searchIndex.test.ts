// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import en from "../locales/en.json";
import tr from "../locales/tr.json";
import { SETTINGS_SEARCH_INDEX } from "./searchIndex";
import { SIDEBAR_GROUPS, TAB_SUBTABS, isValidSubTab } from "./navigation";
import type { SidebarTabId } from "./types";

const validTabs = new Set(SIDEBAR_GROUPS.flatMap((g) => g.tabs.map((t) => t.id)));

describe("SETTINGS_SEARCH_INDEX integrity", () => {
  test("every entry targets a valid sidebar tab and valid subTab when required", () => {
    for (const entry of SETTINGS_SEARCH_INDEX) {
      expect(validTabs.has(entry.tab as SidebarTabId)).toBe(true);
      const tab = entry.tab as SidebarTabId;
      if (TAB_SUBTABS[tab]) {
        expect(entry.subTab).toBeDefined();
        expect(isValidSubTab(tab, entry.subTab!)).toBe(true);
      }
    }
  });

  test("every entry titleKey and descKey exists in both en.json and tr.json", () => {
    const enMap = en as Record<string, string>;
    const trMap = tr as Record<string, string>;
    for (const entry of SETTINGS_SEARCH_INDEX) {
      expect(enMap[entry.titleKey]).toBeDefined();
      expect(trMap[entry.titleKey]).toBeDefined();
      if (entry.descKey) {
        expect(enMap[entry.descKey]).toBeDefined();
        expect(trMap[entry.descKey]).toBeDefined();
      }
    }
  });

  test("contains no duplicate ids", () => {
    const ids = SETTINGS_SEARCH_INDEX.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
