// The Windows part of the Start button's right-click menu. The ids are also what start_tools.rs opens.

export interface StartMenuItem {
  id: string;
  labelKey: string;
  /** Items of one group stand together; `tools` and `power` open as submenus. */
  group: 'windows' | 'tools' | 'daily' | 'files' | 'power';
}

export const START_MENU_ITEMS: StartMenuItem[] = [
  { id: 'apps', labelKey: 'startmenu.apps', group: 'windows' },
  { id: 'system', labelKey: 'startmenu.system', group: 'windows' },
  { id: 'powersettings', labelKey: 'launcher.tool.powercfg', group: 'windows' },
  { id: 'devmgmt', labelKey: 'launcher.tool.devmgmt', group: 'tools' },
  { id: 'ncpa', labelKey: 'launcher.tool.ncpa', group: 'tools' },
  { id: 'diskmgmt', labelKey: 'launcher.tool.diskmgmt', group: 'tools' },
  { id: 'compmgmt', labelKey: 'launcher.tool.compmgmt', group: 'tools' },
  { id: 'eventvwr', labelKey: 'launcher.tool.eventvwr', group: 'tools' },
  { id: 'services', labelKey: 'launcher.tool.services', group: 'tools' },
  { id: 'control', labelKey: 'launcher.tool.control', group: 'tools' },
  { id: 'terminal', labelKey: 'startmenu.terminal', group: 'daily' },
  { id: 'terminaladmin', labelKey: 'startmenu.terminalAdmin', group: 'daily' },
  { id: 'taskmgr', labelKey: 'dockmenu.taskManager', group: 'daily' },
  { id: 'winsettings', labelKey: 'startmenu.windowsSettings', group: 'daily' },
  { id: 'explorer', labelKey: 'startmenu.explorer', group: 'files' },
  { id: 'run', labelKey: 'startmenu.run', group: 'files' },
  { id: 'power', labelKey: 'cc.power', group: 'power' },
];

// Computer Management already holds the other two, and few people open any of them.
const OFF_BY_DEFAULT = ['compmgmt', 'eventvwr', 'services'];

export const START_MENU_IDS = START_MENU_ITEMS.map((item) => item.id);
export const DEFAULT_START_MENU_IDS = START_MENU_IDS.filter((id) => !OFF_BY_DEFAULT.includes(id));

export function parseStartMenuItems(val: unknown): string[] {
  try {
    const parsed = typeof val === 'string' ? JSON.parse(val) : val;
    return Array.isArray(parsed) ? START_MENU_IDS.filter((id) => parsed.includes(id)) : DEFAULT_START_MENU_IDS;
  } catch {
    return DEFAULT_START_MENU_IDS;
  }
}
