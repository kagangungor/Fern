import { invoke } from "@tauri-apps/api/core";
import type { SearchApp } from "../types";
import { appKey, isSharedHostWithArgs } from "./apps";
import { normalizeTurkish } from "./fuzzy";

export interface SystemToolEntry {
  id: string;
  label_key: string;
  path: string;
  args: string | null;
  executable: string;
  aliases: string[];
  match_names: string[];
}

let cachedTools: SystemToolEntry[] | null = null;
let inFlight: Promise<SystemToolEntry[]> | null = null;

export function loadSystemTools(): Promise<SystemToolEntry[]> {
  if (cachedTools !== null) {
    return Promise.resolve(cachedTools);
  }
  if (!inFlight) {
    inFlight = invoke<SystemToolEntry[]>("get_system_tools")
      .then((list) => {
        cachedTools = Array.isArray(list) ? list : [];
        return cachedTools;
      })
      .catch(() => [])
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
}

export function systemToolToSearchApp(
  tool: SystemToolEntry,
  t: (key: string) => string
): SearchApp {
  return {
    name: t(tool.label_key),
    path: tool.path,
    icon: null,
    is_running: false,
    ...(tool.args ? { args: tool.args } : {}),
    executable: tool.executable,
    aliases: tool.aliases,
  };
}

export interface PartitionedSystemTools {
  remaining: SystemToolEntry[];
  aliasesByAppKey: Map<string, string[]>;
}

export function partitionSystemTools(
  tools: readonly SystemToolEntry[],
  installedApps: readonly SearchApp[],
  localizeName?: (name: string) => string
): PartitionedSystemTools {
  const appsByExe = new Map<string, SearchApp[]>();
  const appsByName = new Map<string, SearchApp[]>();

  const pushToMap = (map: Map<string, SearchApp[]>, key: string, app: SearchApp) => {
    if (!key) return;
    let bucket = map.get(key);
    if (!bucket) {
      bucket = [];
      map.set(key, bucket);
    }
    bucket.push(app);
  };

  for (const app of installedApps) {
    if (app.executable && !isSharedHostWithArgs(app)) {
      pushToMap(appsByExe, app.executable.trim().toLowerCase(), app);
    }
    const normName = normalizeTurkish(app.name).trim();
    pushToMap(appsByName, normName, app);
    if (localizeName) {
      const localized = localizeName(app.name);
      if (localized && localized !== app.name) {
        const normLocalized = normalizeTurkish(localized).trim();
        if (normLocalized && normLocalized !== normName) {
          pushToMap(appsByName, normLocalized, app);
        }
      }
    }
  }

  const remaining: SystemToolEntry[] = [];
  const aliasesByAppKey = new Map<string, string[]>();

  for (const tool of tools) {
    const matched = new Set<SearchApp>();
    for (const matcher of tool.match_names) {
      const lower = matcher.trim().toLowerCase();
      if (lower.endsWith(".exe") || lower.endsWith(".msc") || lower.endsWith(".cpl")) {
        const byExe = appsByExe.get(lower);
        if (byExe) {
          for (const app of byExe) matched.add(app);
        }
      }
      const byName = appsByName.get(normalizeTurkish(matcher).trim());
      if (byName) {
        for (const app of byName) matched.add(app);
      }
    }

    if (matched.size === 0) {
      remaining.push(tool);
      continue;
    }

    for (const app of matched) {
      const key = appKey(app);
      let list = aliasesByAppKey.get(key);
      if (!list) {
        list = [];
        aliasesByAppKey.set(key, list);
      }
      const seen = new Set(list.map((a) => a.toLowerCase()));
      for (const alias of tool.aliases) {
        const lowerAlias = alias.toLowerCase();
        if (!seen.has(lowerAlias)) {
          seen.add(lowerAlias);
          list.push(alias);
        }
      }
    }
  }

  return { remaining, aliasesByAppKey };
}

export function filterRedundantSystemTools(
  tools: readonly SystemToolEntry[],
  installedApps: readonly SearchApp[]
): SystemToolEntry[] {
  return partitionSystemTools(tools, installedApps).remaining;
}
