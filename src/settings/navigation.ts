import type { NavigateTarget, SettingsTab, SidebarTabId } from "./types";

export interface SubTabDef {
  id: string;
  labelKey: string;
}

export interface SidebarTabDef {
  id: SidebarTabId;
  labelKey: string;
  descKey: string;
}

export interface SidebarGroupDef {
  id: "basics" | "features" | "system";
  labelKey: string;
  tabs: SidebarTabDef[];
}

export const SIDEBAR_GROUPS: SidebarGroupDef[] = [
  {
    id: "basics",
    labelKey: "settings.group.basics",
    tabs: [
      { id: "general", labelKey: "tabs.general", descKey: "settings.desc.general" },
      { id: "appearance", labelKey: "tabs.appearance", descKey: "settings.desc.appearance" },
    ],
  },
  {
    id: "features",
    labelKey: "settings.group.features",
    tabs: [
      { id: "notch", labelKey: "tabs.notch", descKey: "settings.desc.notch" },
      { id: "dock", labelKey: "tabs.dock", descKey: "settings.desc.dock" },
      { id: "launcher", labelKey: "tabs.launcher", descKey: "settings.desc.launcher" },
      { id: "overlays", labelKey: "tabs.overlays", descKey: "settings.desc.overlays" },
      { id: "integrations", labelKey: "tabs.integrations", descKey: "settings.desc.integrations" },
    ],
  },
  {
    id: "system",
    labelKey: "settings.group.system",
    tabs: [
      { id: "about", labelKey: "tabs.about", descKey: "settings.desc.about" },
    ],
  },
];

export const TAB_SUBTABS: Partial<Record<SidebarTabId, SubTabDef[]>> = {
  notch: [
    { id: "layout", labelKey: "settings.subtab.notch.layout" },
    { id: "panels", labelKey: "settings.subtab.notch.panels" },
    { id: "music", labelKey: "settings.subtab.notch.music" },
    { id: "calendar", labelKey: "settings.subtab.notch.calendar" },
    { id: "widgets", labelKey: "settings.subtab.notch.widgets" },
  ],
  dock: [
    { id: "behavior", labelKey: "settings.subtab.dock.behavior" },
    { id: "items", labelKey: "settings.subtab.dock.items" },
    { id: "style", labelKey: "settings.subtab.dock.style" },
    { id: "menu", labelKey: "settings.subtab.dock.menu" },
  ],
  overlays: [
    { id: "hud", labelKey: "settings.subtab.overlays.hud" },
    { id: "toast", labelKey: "settings.subtab.overlays.toast" },
  ],
  integrations: [
    { id: "ai-chat", labelKey: "settings.subtab.integrations.aiChat" },
    { id: "agent", labelKey: "settings.subtab.integrations.agent" },
    { id: "clients", labelKey: "settings.subtab.integrations.clients" },
  ],
  about: [
    { id: "overview", labelKey: "settings.subtab.about.overview" },
    { id: "backup", labelKey: "settings.subtab.about.backup" },
    { id: "diagnostics", labelKey: "settings.subtab.about.diagnostics" },
  ],
};

export const DEFAULT_SUB_TABS: Record<string, string> = {
  notch: "layout",
  dock: "behavior",
  overlays: "hud",
  integrations: "ai-chat",
  about: "overview",
};

export function isValidSubTab(tab: SidebarTabId, subTab: string): boolean {
  const defs = TAB_SUBTABS[tab];
  if (!defs) return false;
  return defs.some((d) => d.id === subTab);
}

export function getSubTabLabelKey(tab: SidebarTabId, subTab?: string): string | undefined {
  if (!subTab) return undefined;
  return TAB_SUBTABS[tab]?.find((d) => d.id === subTab)?.labelKey;
}

export function normalizeNavigationTarget(
  tab: SettingsTab,
  subTab?: string,
  sectionId?: string,
  targetId?: string,
): NavigateTarget {
  if (tab === "diagnostics") {
    const result: NavigateTarget = { tab: "about", subTab: "diagnostics" };
    if (sectionId) result.sectionId = sectionId;
    if (targetId) result.targetId = targetId;
    return result;
  }
  if (tab === "calendar-sync") {
    const result: NavigateTarget = { tab: "calendar-sync", subTab: "calendar" };
    if (sectionId) result.sectionId = sectionId;
    if (targetId) result.targetId = targetId;
    return result;
  }
  const resolvedSubTab = subTab && isValidSubTab(tab, subTab)
    ? subTab
    : DEFAULT_SUB_TABS[tab];
  const result: NavigateTarget = { tab };
  if (resolvedSubTab) result.subTab = resolvedSubTab;
  if (sectionId) result.sectionId = sectionId;
  if (targetId) result.targetId = targetId;
  return result;
}

export function resolveDeepLink(page: string | null): NavigateTarget | null {
  if (!page) return null;
  if (page === "calendar-sync") {
    return { tab: "calendar-sync", subTab: "calendar" };
  }
  if (page === "ai-cli-guide") {
    return {
      tab: "integrations",
      subTab: "ai-chat",
      sectionId: "integrations-ai-chat",
      openAiCliGuide: true,
    };
  }
  if (page === "diagnostics") {
    return { tab: "about", subTab: "diagnostics" };
  }
  return null;
}
