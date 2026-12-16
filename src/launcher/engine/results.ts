import { localizeAppName } from "../../i18n";
import type { IdleSectionId, SearchSectionId } from "../config";
import type {
  FileSearchResult,
  LauncherItem,
  QuickCommand,
  SearchApp,
  WebEngine,
} from "../types";
import { getBuiltinAppAliases } from "./aliases";
import { appKey, scoreAppMatch } from "./apps";
import { evaluateExpression } from "./calculator";
import { matchQuickCommands } from "./commands";
import { normalizeTurkish } from "./fuzzy";
import { buildWebSearchUrl, detectDirectUrl } from "./web";

export function normalizePath(p: string): string {
  return p.trim().toLowerCase().replace(/\//g, "\\");
}

export function webEngineLabel(engine: WebEngine): string {
  return engine === "duckduckgo" ? "DuckDuckGo" : "Google";
}

export async function copyToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fallback to execCommand below
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand("copy");
  } finally {
    document.body.removeChild(textarea);
  }
}

export function mergeInstalledAndRunningApps(
  installedApps: SearchApp[],
  runningApps: SearchApp[]
): SearchApp[] {
  const runningByKey = new Map<string, SearchApp>();
  const runningByPath = new Map<string, SearchApp>();
  for (const r of runningApps) {
    runningByKey.set(appKey(r), r);
    const norm = normalizePath(r.path);
    if (norm && !runningByPath.has(norm)) {
      runningByPath.set(norm, r);
    }
  }

  const seenKeys = new Set<string>();
  const merged: SearchApp[] = [];

  for (const app of installedApps) {
    const key = appKey(app);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    const runningMatch =
      runningByKey.get(key) ?? runningByPath.get(normalizePath(app.path));
    if (runningMatch) {
      seenKeys.add(appKey(runningMatch));
      merged.push({
        ...app,
        is_running: true,
        hwnd: runningMatch.hwnd,
        icon: app.icon ?? runningMatch.icon,
        executable: app.executable ?? runningMatch.executable,
        aliases: app.aliases,
      });
    } else {
      merged.push(app);
    }
  }

  for (const r of runningApps) {
    const key = appKey(r);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    merged.push(r);
  }

  return merged;
}

export interface BuildLauncherResultsParams {
  query: string;
  mergedApps: SearchApp[];
  availableSystemToolApps: SearchApp[];
  systemToolAliasesByAppKey: Map<string, string[]>;
  runningApps: SearchApp[];
  recents: string[];
  commands: QuickCommand[];
  fileResults: FileSearchResult[];
  webEngine: WebEngine;
  idleOrder: IdleSectionId[];
  idleDisabled: IdleSectionId[];
  searchOrder: SearchSectionId[];
  searchDisabled: SearchSectionId[];
  t: (key: string, params?: Record<string, string | number>) => string;
}

function isTaskManagerApp(app: SearchApp, localized: string): boolean {
  if (app.executable?.trim().toLowerCase() === "taskmgr.exe") {
    return true;
  }
  const normName = normalizeTurkish(app.name).trim();
  if (normName === "task manager" || normName === "gorev yoneticisi") {
    return true;
  }
  if (localized && localized !== app.name) {
    const normLocalized = normalizeTurkish(localized).trim();
    if (normLocalized === "task manager" || normLocalized === "gorev yoneticisi") {
      return true;
    }
  }
  return false;
}

export function buildLauncherResults({
  query,
  mergedApps,
  availableSystemToolApps,
  systemToolAliasesByAppKey,
  runningApps,
  recents,
  commands,
  fileResults,
  webEngine,
  idleOrder,
  idleDisabled,
  searchOrder,
  searchDisabled,
  t,
}: BuildLauncherResultsParams): {
  items: LauncherItem[];
  idleHeaders: Record<number, string>;
} {
  const trimmed = query.trim();

  if (!trimmed) {
    const byKey = new Map<string, SearchApp>();
    for (const app of mergedApps) {
      byKey.set(appKey(app), app);
    }
    for (const toolApp of availableSystemToolApps) {
      const key = appKey(toolApp);
      if (!byKey.has(key)) {
        byKey.set(key, toolApp);
      }
    }

    const list: LauncherItem[] = [];
    const headers: Record<number, string> = {};
    const seen = new Set<string>();
    const seenPaths = new Set<string>();

    for (const section of idleOrder) {
      if (idleDisabled.includes(section)) continue;
      if (list.length >= 8) break;
      const startIdx = list.length;

      if (section === "recents") {
        let recentCount = 0;
        for (const key of recents) {
          if (recentCount >= 5 || list.length >= 8) break;
          const app = byKey.get(key);
          if (!app || seen.has(key)) continue;
          const norm = normalizePath(app.path);
          const dedupPath = app.args
            ? `${norm}\u0000${app.args.trim().toLowerCase()}`
            : norm;
          if (dedupPath && seenPaths.has(dedupPath)) continue;
          seen.add(key);
          if (dedupPath) seenPaths.add(dedupPath);
          list.push({ kind: "app", id: `app:${key}`, app });
          recentCount++;
        }
        if (list.length > startIdx) {
          headers[startIdx] = "launcher.section.recents";
        }
      } else if (section === "running") {
        for (const r of runningApps) {
          if (list.length >= 8) break;
          const key = appKey(r);
          const norm = normalizePath(r.path);
          if (seen.has(key) || (norm && seenPaths.has(norm))) continue;
          seen.add(key);
          if (norm) seenPaths.add(norm);
          const app = byKey.get(key) ?? r;
          list.push({ kind: "app", id: `app:${key}`, app });
        }
        if (list.length > startIdx) {
          headers[startIdx] = "launcher.section.running";
        }
      }
    }

    return { items: list, idleHeaders: headers };
  }

  const list: LauncherItem[] = [];
  const isExplicitWeb = trimmed.startsWith("? ");
  const explicitWebQuery = isExplicitWeb ? trimmed.slice(2).trim() : "";
  const webEnabled = !searchDisabled.includes("web");

  if (webEnabled && isExplicitWeb && explicitWebQuery.length > 0) {
    list.push({
      kind: "web",
      id: `web:${webEngine}:${explicitWebQuery}`,
      query: explicitWebQuery,
      engine: webEngine,
      url: buildWebSearchUrl(explicitWebQuery, webEngine),
    });
  }

  const recentSet = new Set(recents);

  for (const section of searchOrder) {
    if (searchDisabled.includes(section)) continue;

    switch (section) {
      case "calculator": {
        const calcValue = evaluateExpression(trimmed);
        if (calcValue !== null) {
          list.push({
            kind: "calculator",
            id: "calc",
            expression: trimmed,
            value: calcValue,
          });
        }
        break;
      }
      case "apps": {
        const scoredApps: { app: SearchApp; score: number }[] = [];
        const commandsEnabled = !searchDisabled.includes("commands");

        const scoreCandidate = (
          app: SearchApp,
          includeBuiltinAliases: boolean
        ) => {
          const localized = localizeAppName(app.name);
          if (
            includeBuiltinAliases &&
            commandsEnabled &&
            isTaskManagerApp(app, localized)
          ) {
            return;
          }
          const extra = includeBuiltinAliases
            ? [
                ...getBuiltinAppAliases(app, localized),
                ...(systemToolAliasesByAppKey.get(appKey(app)) ?? []),
              ]
            : undefined;
          const baseScore = scoreAppMatch(app, trimmed, localized, extra);
          if (baseScore <= 0) return;
          const bonus =
            (app.is_running ? 15 : 0) + (recentSet.has(appKey(app)) ? 10 : 0);
          scoredApps.push({ app, score: baseScore + bonus });
        };

        for (const app of mergedApps) {
          scoreCandidate(app, true);
        }
        for (const toolApp of availableSystemToolApps) {
          scoreCandidate(toolApp, false);
        }

        scoredApps.sort(
          (a, b) => b.score - a.score || a.app.name.localeCompare(b.app.name)
        );
        for (const entry of scoredApps.slice(0, 6)) {
          list.push({
            kind: "app",
            id: `app:${appKey(entry.app)}`,
            app: entry.app,
          });
        }
        break;
      }
      case "commands": {
        const matchedCommands = matchQuickCommands(commands, trimmed, t).slice(
          0,
          3
        );
        for (const match of matchedCommands) {
          list.push({
            kind: "command",
            id: `cmd:${match.command.id}`,
            command: match.command,
            label: match.label,
          });
        }
        break;
      }
      case "files": {
        for (const file of fileResults.slice(0, 5)) {
          list.push({
            kind: "file",
            id: `file:${file.path}`,
            file,
          });
        }
        break;
      }
      case "web": {
        const directUrl = detectDirectUrl(trimmed);
        if (directUrl !== null) {
          list.push({
            kind: "url",
            id: `url:${directUrl}`,
            url: directUrl,
            display: trimmed,
          });
        }
        if (!isExplicitWeb && (directUrl === null || list.length < 4)) {
          list.push({
            kind: "web",
            id: `web:${webEngine}:${trimmed}`,
            query: trimmed,
            engine: webEngine,
            url: buildWebSearchUrl(trimmed, webEngine),
          });
        }
        break;
      }
    }
  }

  return { items: list, idleHeaders: {} as Record<number, string> };
}
