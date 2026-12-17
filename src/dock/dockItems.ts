import { areDistinctExeInstalls, isAppHiddenInDock } from '../dockHelpers';
import {
  appIdentity,
  isBrowserHost,
  isIdentifier,
  itemKey,
  packageFamilyFromAumid,
  packageFamilyFromWindowsAppsPath,
  profileDirectory,
} from './identity';
import type { AppInfo } from './types';

export const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function containsWholePhrase(haystack: string, needle: string): boolean {
  if (needle.length < 3 || needle.length > haystack.length) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(haystack);
}

export function isAppTrayOnly(app: AppInfo, trayAppNames: string[]): boolean {
  if (app.is_running || !app.name) return false;
  const needle = app.name.trim().toLowerCase();
  return trayAppNames.some((label) => {
    const l = label.trim().toLowerCase();
    return l === needle || containsWholePhrase(l, needle) || containsWholePhrase(needle, l);
  });
}

export function buildDockItems(
  pinnedApps: AppInfo[],
  activeApps: AppInfo[],
  activeOrder: string[],
  hiddenApps: string[],
): AppInfo[] {
  const runningMap = new Map<string, AppInfo>();
  activeApps.forEach((a) => {
    const id = appIdentity(a.path, a.executable, a.name);
    if (!runningMap.has(id)) runningMap.set(id, a);
  });

  const matchedRunningKeys = new Set<string>();

  const findRunningApp = (p: AppInfo) => {
    const pinProfile = profileDirectory(p.args) ?? 'Default';
    const sameProfile = (a: AppInfo) =>
      !isBrowserHost(a.path) || (profileDirectory(a.args) ?? pinProfile) === pinProfile;

    // 1. Try exact match by identity
    const id = appIdentity(p.path, p.executable, p.name);
    let running = runningMap.get(id);
    if (running && sameProfile(running)) {
      matchedRunningKeys.add(appIdentity(running.path, running.executable, running.name));
      return running;
    }

    // 2. Try match by path (without executable)
    const pathId = appIdentity(p.path);
    running = runningMap.get(pathId);
    if (running && sameProfile(running)) {
      matchedRunningKeys.add(appIdentity(running.path, running.executable, running.name));
      return running;
    }

    // 3. Try fallback match by executable name if defined. File Explorer pinned from Start is stored by
    // its shell id, while its windows run as explorer.exe.
    const pinExe =
      p.executable ??
      (/^(shell:appsfolder\\)?microsoft\.windows\.explorer$/i.test(p.path)
        ? 'explorer.exe'
        : undefined);
    if (pinExe) {
      const targetExe = pinExe.toLowerCase();
      const found = activeApps.find(
        (a) =>
          !matchedRunningKeys.has(itemKey(a)) &&
          !isIdentifier(a.path) &&
          !areDistinctExeInstalls(p.path, a.path) &&
          sameProfile(a) &&
          a.executable?.toLowerCase() === targetExe,
      );
      if (found) {
        matchedRunningKeys.add(appIdentity(found.path, found.executable, found.name));
        return found;
      }
    }

    // 4. Try fallback match by path's file name (e.g., if path is "msedge" and running app's executable is "msedge.exe")
    const pinFilename = p.path.split('/').pop()?.split('\\').pop()?.toLowerCase() || '';
    if (pinFilename) {
      const found = activeApps.find((a) => {
        if (matchedRunningKeys.has(itemKey(a))) return false;
        if (isIdentifier(a.path)) return false;
        if (areDistinctExeInstalls(p.path, a.path)) return false;
        if (!sameProfile(a)) return false;
        const runExe =
          a.executable?.toLowerCase() ||
          a.path.split('/').pop()?.split('\\').pop()?.toLowerCase() ||
          '';
        return (
          runExe === pinFilename ||
          runExe === `${pinFilename}.exe` ||
          `${runExe}.exe` === pinFilename
        );
      });
      if (found) {
        matchedRunningKeys.add(appIdentity(found.path, found.executable, found.name));
        return found;
      }
    }

    // 5. Store app pins are stored by AUMID, but apps that set no AUMID on their windows (Windows Terminal)
    // report their exe under WindowsApps. Match on the package family instead.
    const pinFamily = packageFamilyFromAumid(p.path);
    if (pinFamily) {
      const found = activeApps.find(
        (a) =>
          (packageFamilyFromAumid(a.path) ?? packageFamilyFromWindowsAppsPath(a.path)) ===
          pinFamily,
      );
      if (found) {
        matchedRunningKeys.add(appIdentity(found.path, found.executable, found.name));
        return found;
      }
    }

    return undefined;
  };

  const isAppHidden = (a: AppInfo) => isAppHiddenInDock(a, itemKey(a), hiddenApps);

  const pinned: AppInfo[] = [
    {
      name: 'Start',
      path: 'start',
      icon: null,
      is_running: false,
      is_pinned: true,
      hwnd: undefined,
      all_hwnds: undefined,
      executable: undefined,
    },
    ...pinnedApps
      .map((p) => {
        const running = findRunningApp(p);
        return {
          ...p,
          is_running: !!running,
          hwnd: running?.hwnd,
          all_hwnds: running?.all_hwnds,
        };
      })
      .filter((p) => !isAppHidden(p)),
  ];

  const unpinned = activeOrder
    .map((id) => activeApps.find((a) => appIdentity(a.path, a.executable, a.name) === id))
    .filter(
      (a): a is AppInfo =>
        !!a &&
        !matchedRunningKeys.has(appIdentity(a.path, a.executable, a.name)) &&
        !isAppHidden(a),
    );

  return [...pinned, ...unpinned];
}

export function buildMixedItems(
  combinableItems: AppInfo[],
  dockMixedReorder: boolean,
  mixedOrder: string[],
): AppInfo[] {
  if (!dockMixedReorder) return combinableItems;
  const known = combinableItems.filter((i) => mixedOrder.includes(itemKey(i)));
  const unknown = combinableItems.filter((i) => !mixedOrder.includes(itemKey(i)));
  known.sort((a, b) => mixedOrder.indexOf(itemKey(a)) - mixedOrder.indexOf(itemKey(b)));
  return [...known, ...unknown];
}
