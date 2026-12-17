// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import {
  appIdentity,
  FERN_MENU_IDS,
  isBrowserHost,
  isFernWindow,
  isIdentifier,
  isSameApp,
  packageFamilyFromAumid,
  packageFamilyFromWindowsAppsPath,
  parseDrives,
  parseMenuItems,
  profileDirectory,
  resolveStartIcon,
  sessionForApp,
} from "./identity";
import type { AppInfo, AppMediaSession } from "./types";

function makeApp(overrides: Partial<AppInfo>): AppInfo {
  return {
    name: "App",
    path: "C:\\Program Files\\App\\app.exe",
    icon: null,
    is_running: false,
    ...overrides,
  };
}

describe("dock identity primitives", () => {
  test("detects browser hosts and includes display name in browser host identity", () => {
    expect(isBrowserHost("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe")).toBe(true);
    expect(isBrowserHost("C:\\Windows\\System32\\ApplicationFrameHost.exe")).toBe(true);
    expect(isBrowserHost("C:\\Program Files\\Spotify\\Spotify.exe")).toBe(false);

    expect(
      appIdentity("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "chrome.exe", "YouTube"),
    ).toBe("c:/program files/google/chrome/application/chrome.exe:youtube");
    expect(
      appIdentity("C:\\Program Files\\Spotify\\Spotify.exe", "Spotify.exe", "Spotify"),
    ).toBe("c:/program files/spotify/spotify.exe:spotify.exe");
    expect(appIdentity("Microsoft.WindowsTerminal_8wekyb3d8bbwe!App", "wt.exe", "Terminal")).toBe(
      "microsoft.windowsterminal_8wekyb3d8bbwe!app",
    );
  });

  test("extracts quoted and unquoted browser profile directories from launch args", () => {
    expect(profileDirectory('--profile-directory="Profile 2" --app-id=xyz')).toBe("Profile 2");
    expect(profileDirectory("--profile-directory=Default")).toBe("Default");
    expect(profileDirectory("--incognito")).toBeUndefined();
    expect(profileDirectory(undefined)).toBeUndefined();
  });

  test("extracts package family from AUMIDs and WindowsApps paths", () => {
    expect(
      packageFamilyFromAumid("shell:AppsFolder\\Microsoft.WindowsTerminal_8wekyb3d8bbwe!App"),
    ).toBe("microsoft.windowsterminal_8wekyb3d8bbwe");
    expect(
      packageFamilyFromAumid("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"),
    ).toBe("microsoft.windowscalculator_8wekyb3d8bbwe");
    expect(packageFamilyFromAumid("C:\\Windows\\notepad.exe")).toBeUndefined();

    expect(
      packageFamilyFromWindowsAppsPath(
        "C:\\Program Files\\WindowsApps\\Microsoft.WindowsTerminal_1.25.3131.0_x64__8wekyb3d8bbwe\\WindowsTerminal.exe",
      ),
    ).toBe("microsoft.windowsterminal_8wekyb3d8bbwe");
    expect(packageFamilyFromWindowsAppsPath("C:\\Program Files\\App\\app.exe")).toBeUndefined();
  });

  test("identifies shell identifiers and fern.exe windows", () => {
    expect(isIdentifier("Microsoft.Windows.Explorer")).toBe(true);
    expect(isIdentifier("C:\\Windows\\explorer.exe")).toBe(false);
    expect(isFernWindow({ path: "C:\\Program Files\\Fern\\fern.exe" })).toBe(true);
    expect(isFernWindow({ path: "C:\\Program Files\\Fern\\other.exe" })).toBe(false);
  });
});

describe("isSameApp", () => {
  test("never merges distinct PWAs or windows sharing a browser host exe", () => {
    const pwaA = makeApp({
      name: "YouTube",
      path: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      executable: "chrome.exe",
    });
    const pwaB = makeApp({
      name: "Gmail",
      path: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      executable: "chrome.exe",
    });
    expect(isSameApp(pwaA, pwaB)).toBe(false);
    expect(isSameApp(pwaA, { ...pwaA })).toBe(true);
  });

  test("matches AUMID and file path when display name overlaps and exe stem appears in AUMID", () => {
    const aumid = makeApp({
      name: "Spotify",
      path: "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify",
    });
    const exe = makeApp({
      name: "Spotify",
      path: "C:\\Users\\user\\AppData\\Roaming\\Spotify\\Spotify.exe",
      executable: "Spotify.exe",
    });
    const unrelated = makeApp({
      name: "Calculator",
      path: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App",
    });
    expect(isSameApp(aumid, exe)).toBe(true);
    expect(isSameApp(aumid, unrelated)).toBe(false);
  });

  test("guards against .lnk matching an unrelated .exe that shares a generic launcher name", () => {
    const lnk = makeApp({
      name: "My Tool",
      path: "C:\\Users\\user\\Desktop\\My Tool.lnk",
      executable: "launcher.exe",
    });
    const sameNameExe = makeApp({
      name: "My Tool",
      path: "C:\\Program Files\\MyTool\\launcher.exe",
      executable: "launcher.exe",
    });
    const otherNameExe = makeApp({
      name: "Other Suite",
      path: "C:\\Program Files\\Other\\launcher.exe",
      executable: "launcher.exe",
    });
    expect(isSameApp(lnk, sameNameExe)).toBe(true);
    expect(isSameApp(lnk, otherNameExe)).toBe(false);
  });
});

describe("sessionForApp & config parsers", () => {
  test("matches SMTC media sessions by primary token or executable fallback", () => {
    const sessions: AppMediaSession[] = [
      { app_id: "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify", title: "Track", artist: "Artist", is_playing: true },
      { app_id: "vlc.exe", title: "Movie", artist: "", is_playing: false },
    ];
    expect(
      sessionForApp(
        makeApp({ name: "Spotify", path: "C:\\Apps\\Spotify\\Spotify.exe", executable: "Spotify.exe" }),
        sessions,
      )?.title,
    ).toBe("Track");
    expect(
      sessionForApp(
        makeApp({ name: "Media Player", path: "C:\\Program Files\\VideoLAN\\vlc.exe", executable: "vlc.exe" }),
        sessions,
      )?.title,
    ).toBe("Movie");
    expect(sessionForApp(makeApp({ name: "Notepad", path: "C:\\Windows\\notepad.exe" }), sessions)).toBeUndefined();
  });

  test("parses drives, start icons, and menu items with safe fallbacks", () => {
    expect(parseDrives('["C:\\\\","D:\\\\"]')).toEqual(["C:\\", "D:\\"]);
    expect(parseDrives("not-json")).toEqual([]);
    expect(parseDrives(null)).toEqual([]);

    expect(resolveStartIcon("windows")).toBe("/windows.png");
    expect(resolveStartIcon("custom:data:image/png;base64,abc")).toBe("data:image/png;base64,abc");
    expect(resolveStartIcon("fern")).toBe("/fern.png");

    expect(parseMenuItems('["settings","bogus","quit"]')).toEqual(["settings", "quit"]);
    expect(parseMenuItems("bad-json")).toEqual(FERN_MENU_IDS);
  });
});
