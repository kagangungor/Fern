// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from 'bun:test';
import { commProfileForApp, isCommProfileActive } from './commThumbar';
import type { AppInfo } from './types';

function makeApp(overrides: Partial<AppInfo>): AppInfo {
  return {
    name: 'Discord',
    path: 'C:\\Users\\user\\AppData\\Local\\Discord\\app\\Discord.exe',
    icon: null,
    is_running: true,
    ...overrides,
  };
}

describe('commThumbar helpers', () => {
  test('matches Discord and Vesktop profiles and ignores unrelated apps', () => {
    const discord = commProfileForApp(makeApp({}));
    expect(discord).not.toBeNull();
    expect(discord?.actions.map((a) => a.kind)).toEqual([
      'camera',
      'mic',
      'deafen',
      'disconnect',
    ]);
    expect(
      commProfileForApp(makeApp({ name: 'Vesktop', path: 'C:\\Vesktop\\Vesktop.exe' }))
    ).not.toBeNull();
    expect(
      commProfileForApp(makeApp({ name: 'Spotify', path: 'C:\\Spotify\\Spotify.exe' }))
    ).toBeNull();
  });

  test('detects active communication call from privacy payload', () => {
    const profile = commProfileForApp(makeApp({}));
    expect(isCommProfileActive(profile, null)).toBe(false);
    expect(
      isCommProfileActive(profile, {
        mic_active: false,
        cam_active: false,
        active_apps: ['Discord'],
      })
    ).toBe(false);
    expect(
      isCommProfileActive(profile, {
        mic_active: true,
        cam_active: false,
        active_apps: ['Discord'],
      })
    ).toBe(true);
    expect(
      isCommProfileActive(profile, {
        mic_active: false,
        cam_active: true,
        active_apps: ['Vesktop'],
      })
    ).toBe(true);
    expect(
      isCommProfileActive(profile, {
        mic_active: true,
        cam_active: false,
        active_apps: ['obs64'],
      })
    ).toBe(false);
  });
});
