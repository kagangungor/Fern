// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from 'bun:test';
import {
  canOpenFileLocation,
  canOpenNewInstance,
  canRunAsAdmin,
  computeMenuPosition,
  fitsAboveDock,
  isSingleInstanceApp,
  shouldFlipSubmenuLeft,
} from './contextMenuHelpers';

describe('contextMenuHelpers', () => {
  test('detects well-known single-instance apps across exe, lnk, and AUMID shapes', () => {
    expect(
      isSingleInstanceApp({
        name: 'Spotify',
        path: 'C:\\Users\\user\\AppData\\Roaming\\Spotify\\Spotify.exe',
        executable: 'Spotify.exe',
      })
    ).toBe(true);

    expect(
      isSingleInstanceApp({
        name: 'Spotify',
        path: 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify',
      })
    ).toBe(true);

    expect(
      isSingleInstanceApp({
        name: 'Discord',
        path: 'C:\\Users\\user\\AppData\\Local\\Discord\\app-1.0.9165\\Discord.exe',
      })
    ).toBe(true);

    expect(
      isSingleInstanceApp({
        name: 'WhatsApp',
        path: '5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App',
      })
    ).toBe(true);
  });

  test('allows multi-window apps and overrides single-instance list when 2+ windows are open', () => {
    expect(
      canOpenNewInstance({
        name: 'Google Chrome',
        path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        executable: 'chrome.exe',
        is_running: true,
      })
    ).toBe(true);

    expect(
      canOpenNewInstance({
        name: 'Spotify',
        path: 'C:\\Users\\user\\AppData\\Roaming\\Spotify\\Spotify.exe',
        executable: 'Spotify.exe',
        is_running: true,
      })
    ).toBe(false);

    expect(
      canOpenNewInstance({
        name: 'Spotify',
        path: 'C:\\Users\\user\\AppData\\Roaming\\Spotify\\Spotify.exe',
        executable: 'Spotify.exe',
        is_running: true,
        all_hwnds: [
          [101, 'Spotify'],
          [102, 'Spotify Mini'],
        ],
      })
    ).toBe(true);

    expect(
      canOpenNewInstance({
        name: 'Visual Studio Code',
        path: 'C:\\Users\\user\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe',
        is_running: false,
      })
    ).toBe(false);
  });

  test('filters admin and file location actions for internal and store apps', () => {
    expect(canRunAsAdmin({ path: 'start' })).toBe(false);
    expect(canRunAsAdmin({ path: 'fern-calendar' })).toBe(false);
    expect(canRunAsAdmin({ path: 'shell:AppsFolder\\SomeApp!App' })).toBe(false);
    expect(canRunAsAdmin({ path: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' })).toBe(false);
    expect(canRunAsAdmin({ path: 'C:\\Windows\\System32\\ApplicationFrameHost.exe' })).toBe(false);
    expect(canRunAsAdmin({ path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' })).toBe(true);

    expect(canOpenFileLocation({ path: 'start' })).toBe(false);
    expect(canOpenFileLocation({ path: 'shell:AppsFolder\\SomeApp!App' })).toBe(false);
    expect(canOpenFileLocation({ path: 'C:\\Windows\\System32\\ApplicationFrameHost.exe' })).toBe(false);
    expect(canOpenFileLocation({ path: 'C:\\Windows\\explorer.exe' })).toBe(true);
  });

  test('clamps menu position within viewport and flips submenu near right edge', () => {
    expect(
      computeMenuPosition({
        anchorX: 40,
        anchorY: 700,
        menuWidth: 224,
        menuHeight: 300,
        viewportWidth: 1920,
      })
    ).toEqual({ left: 8, top: 390 });

    expect(
      computeMenuPosition({
        anchorX: 1900,
        anchorY: 700,
        menuWidth: 224,
        menuHeight: 300,
        viewportWidth: 1920,
      })
    ).toEqual({ left: 1688, top: 390 });

    expect(
      shouldFlipSubmenuLeft({
        menuRight: 1800,
        submenuWidth: 220,
        viewportWidth: 1920,
      })
    ).toBe(true);

    expect(
      shouldFlipSubmenuLeft({
        menuRight: 1000,
        submenuWidth: 220,
        viewportWidth: 1920,
      })
    ).toBe(false);
  });
});

describe('fitsAboveDock', () => {
  test('is false exactly when the menu would be pushed down onto the dock', () => {
    const top = (menuHeight: number) =>
      computeMenuPosition({ anchorX: 500, anchorY: 520, menuWidth: 224, menuHeight, viewportWidth: 1920 }).top;
    expect(fitsAboveDock(502, 520)).toBe(true);
    expect(top(502) + 502).toBe(510);
    expect(fitsAboveDock(503, 520)).toBe(false);
    expect(top(503) + 503).toBeGreaterThan(510);
  });
});
