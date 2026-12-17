// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import {
  buildDockItems,
  buildMixedItems,
  containsWholePhrase,
  isAppTrayOnly,
} from "./dockItems";
import { itemKey } from "./identity";
import type { AppInfo } from "./types";

function makeApp(overrides: Partial<AppInfo>): AppInfo {
  return {
    name: "App",
    path: "C:\\Program Files\\App\\app.exe",
    icon: null,
    is_running: false,
    ...overrides,
  };
}

describe("containsWholePhrase & isAppTrayOnly", () => {
  test("matches whole phrases with Unicode boundaries and escapes regex metacharacters", () => {
    expect(containsWholePhrase("discord (v1.0)", "discord")).toBe(true);
    expect(containsWholePhrase("mydiscordapp", "discord")).toBe(false);
    expect(containsWholePhrase("c++ builder", "c++")).toBe(true);
    expect(containsWholePhrase("ab", "ab")).toBe(false);
  });

  test("marks non-running apps present in tray as tray-only", () => {
    const discord = makeApp({ name: "Discord", is_running: false });
    expect(isAppTrayOnly(discord, ["Discord - 2 unread"])).toBe(true);
    expect(isAppTrayOnly({ ...discord, is_running: true }, ["Discord"])).toBe(false);
    expect(isAppTrayOnly(discord, ["Steam"])).toBe(false);
  });
});

describe("buildDockItems", () => {
  test("prepends Start and matches pinned File Explorer shell id to running explorer.exe", () => {
    const explorerPin = makeApp({
      name: "File Explorer",
      path: "Microsoft.Windows.Explorer",
      is_pinned: true,
    });
    const runningExplorer = makeApp({
      name: "File Explorer",
      path: "C:\\Windows\\explorer.exe",
      executable: "explorer.exe",
      is_running: true,
      hwnd: 101,
      all_hwnds: [[101, "Documents"]],
    });

    const items = buildDockItems([explorerPin], [runningExplorer], [itemKey(runningExplorer)], []);
    expect(items).toHaveLength(2);
    expect(items[0].path).toBe("start");
    expect(items[1].is_running).toBe(true);
    expect(items[1].hwnd).toBe(101);
  });

  test("matches Store AUMID pin to running WindowsApps executable by package family", () => {
    const termPin = makeApp({
      name: "Terminal",
      path: "shell:AppsFolder\\Microsoft.WindowsTerminal_8wekyb3d8bbwe!App",
      is_pinned: true,
    });
    const runningTerm = makeApp({
      name: "Windows Terminal",
      path: "C:\\Program Files\\WindowsApps\\Microsoft.WindowsTerminal_1.25.0.0_x64__8wekyb3d8bbwe\\WindowsTerminal.exe",
      executable: "WindowsTerminal.exe",
      is_running: true,
      hwnd: 202,
    });

    const items = buildDockItems([termPin], [runningTerm], [itemKey(runningTerm)], []);
    expect(items).toHaveLength(2);
    expect(items[1].is_running).toBe(true);
    expect(items[1].hwnd).toBe(202);
  });

  test("isolates multi-profile browser pins so Profile 1 does not hijack Default pin", () => {
    const chromeDefaultPin = makeApp({
      name: "Chrome",
      path: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      executable: "chrome.exe",
      args: '--profile-directory="Default"',
      is_pinned: true,
    });
    const chromeWorkRunning = makeApp({
      name: "Chrome - Work",
      path: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      executable: "chrome.exe",
      args: '--profile-directory="Profile 1"',
      is_running: true,
      hwnd: 303,
    });

    const items = buildDockItems(
      [chromeDefaultPin],
      [chromeWorkRunning],
      [itemKey(chromeWorkRunning)],
      [],
    );
    expect(items).toHaveLength(3);
    expect(items[1].is_running).toBe(false);
    expect(items[2].hwnd).toBe(303);
  });

  test("respects activeOrder for unpinned running apps and filters hiddenApps", () => {
    const appA = makeApp({
      name: "Alpha",
      path: "C:\\Apps\\Alpha\\alpha.exe",
      executable: "alpha.exe",
      is_running: true,
      hwnd: 1,
    });
    const appB = makeApp({
      name: "Beta",
      path: "C:\\Apps\\Beta\\beta.exe",
      executable: "beta.exe",
      is_running: true,
      hwnd: 2,
    });
    const appHidden = makeApp({
      name: "Secret",
      path: "C:\\Apps\\Secret\\secret.exe",
      executable: "secret.exe",
      is_running: true,
      hwnd: 3,
    });

    const items = buildDockItems(
      [],
      [appA, appB, appHidden],
      [itemKey(appB), itemKey(appHidden), itemKey(appA)],
      [itemKey(appHidden)],
    );
    expect(items.map((i) => i.name)).toEqual(["Start", "Beta", "Alpha"]);
  });
});

describe("buildMixedItems", () => {
  test("preserves input order when mixed reorder is disabled and sorts known before unknown when enabled", () => {
    const a = makeApp({ name: "A", path: "C:\\a\\a.exe", executable: "a.exe" });
    const b = makeApp({ name: "B", path: "C:\\b\\b.exe", executable: "b.exe" });
    const c = makeApp({ name: "C", path: "C:\\c\\c.exe", executable: "c.exe" });

    expect(buildMixedItems([a, b, c], false, [itemKey(c), itemKey(a)])).toEqual([a, b, c]);
    expect(
      buildMixedItems([a, b, c], true, [itemKey(c), itemKey(a)]).map((i) => i.name),
    ).toEqual(["C", "A", "B"]);
  });
});
