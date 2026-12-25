import type { AppInfo } from './types';
import { fileOf, isIdentifier } from './identity';

const INTERNAL_DOCK_PATHS = new Set(['start', 'fern-calendar', 'fern-settings']);

/**
 * Known single-instance desktop applications (normalized executable stems / tokens).
 * Windows provides no OS-level API to query whether an executable supports multiple windows,
 * so we hide "Open New Window" for well-known single-instance apps unless they already have
 * more than one window open.
 */
const SINGLE_INSTANCE_STEMS = new Set([
  // Media & music
  'spotify',
  'applemusic',
  'tidal',
  'deezer',
  'itunes',
  'foobar2000',
  'musicbee',
  // Chat & communication
  'discord',
  'discordptb',
  'discordcanary',
  'vesktop',
  'telegram',
  'whatsapp',
  'whatsapp.root',
  'slack',
  'ms-teams',
  'teams',
  'signal',
  'viber',
  'skype',
  'element',
  'guilded',
  'zoom',
  // Gaming & launchers
  'steam',
  'epicgameslauncher',
  'battle.net',
  'upc',
  'eadesktop',
  'galaxyclient',
  'gog galaxy',
  'riotclientservices',
  'riotclientux',
  'playnite.desktopapp',
  'xboxpcapp',
  'curseforge',
  'itch',
  // Productivity, streaming & utilities
  'obs64',
  'obs32',
  'obs',
  'claude',
  'chatgpt',
  '1password',
  'bitwarden',
  'keepass',
  'keepassxc',
  'qbittorrent',
  'utorrent',
  'deluge',
  'transmission-qt',
  'sharex',
  'greenshot',
  'lightshot',
  'powertoys',
  'powertoys.settings',
  'lghub',
  'icue',
  'overwolf',
  'voicemeeter',
  'steelseriesgg',
  'docker desktop',
  'postman',
  'insomnia',
  'fern',
]);

const SINGLE_INSTANCE_AUMID_TOKENS = [
  'spotify',
  'whatsapp',
  'telegram',
  'discord',
  'applemusic',
  'microsoft.teams',
  'msteams',
  'xbox',
  'tidal',
  'deezer',
];

function stripExeSuffix(name: string): string {
  return name.trim().toLowerCase().replace(/\.(exe|lnk)$/i, '');
}

export function isInternalDockApp(app: Pick<AppInfo, 'path'>): boolean {
  const p = app.path.trim().toLowerCase();
  return !p || INTERNAL_DOCK_PATHS.has(p);
}

export function isSingleInstanceApp(app: Pick<AppInfo, 'name' | 'path' | 'executable' | 'all_hwnds'>): boolean {
  if ((app.all_hwnds?.length ?? 0) > 1) {
    return false;
  }

  const exeStem = app.executable ? stripExeSuffix(app.executable) : '';
  if (exeStem && SINGLE_INSTANCE_STEMS.has(exeStem)) {
    return true;
  }

  const pathStem = stripExeSuffix(fileOf(app.path));
  if (pathStem && SINGLE_INSTANCE_STEMS.has(pathStem)) {
    return true;
  }

  const pathLower = app.path.trim().toLowerCase();
  if (pathLower.startsWith('shell:') || isIdentifier(pathLower)) {
    if (SINGLE_INSTANCE_AUMID_TOKENS.some((tok) => pathLower.includes(tok))) {
      return true;
    }
  }

  const nameLower = app.name.trim().toLowerCase();
  if (nameLower && SINGLE_INSTANCE_STEMS.has(nameLower)) {
    return true;
  }

  return false;
}

export function canOpenNewInstance(app: Pick<AppInfo, 'name' | 'path' | 'executable' | 'is_running' | 'all_hwnds'>): boolean {
  if (!app.is_running || isInternalDockApp(app)) {
    return false;
  }
  return !isSingleInstanceApp(app);
}

export function canRunAsAdmin(app: Pick<AppInfo, 'path'>): boolean {
  if (isInternalDockApp(app)) {
    return false;
  }
  const p = app.path.trim().toLowerCase();
  if (p.startsWith('shell:') || isIdentifier(p)) {
    return false;
  }
  if (p.endsWith('applicationframehost.exe')) {
    return false;
  }
  return true;
}

export function canOpenFileLocation(app: Pick<AppInfo, 'path'>): boolean {
  if (isInternalDockApp(app)) {
    return false;
  }
  const p = app.path.trim().toLowerCase();
  if (p.startsWith('shell:') || isIdentifier(p)) {
    return false;
  }
  if (p.endsWith('applicationframehost.exe')) {
    return false;
  }
  return p.includes('\\') || p.includes('/');
}

export function computeMenuPosition({
  anchorX,
  anchorY,
  menuWidth,
  menuHeight,
  viewportWidth,
  margin = 8,
  gap = 10,
}: {
  anchorX: number;
  anchorY: number;
  menuWidth: number;
  menuHeight: number;
  viewportWidth: number;
  margin?: number;
  gap?: number;
}): { left: number; top: number } {
  const maxLeft = Math.max(margin, viewportWidth - menuWidth - margin);
  const left = Math.min(Math.max(margin, anchorX - menuWidth / 2), maxLeft);
  const top = Math.max(margin, anchorY - gap - menuHeight);
  return { left, top };
}

/** How much of a menu of this height doesn't fit between the window's top and the dock (see computeMenuPosition). */
export function overflowAboveDock(menuHeight: number, anchorY: number, margin = 8, gap = 10): number {
  return Math.max(0, menuHeight - (anchorY - gap - margin));
}

export function shouldFlipSubmenuLeft({
  menuRight,
  submenuWidth,
  viewportWidth,
  margin = 8,
  gap = 6,
}: {
  menuRight: number;
  submenuWidth: number;
  viewportWidth: number;
  margin?: number;
  gap?: number;
}): boolean {
  return menuRight + gap + submenuWidth + margin > viewportWidth;
}
