import type { AgentActivity } from '../components/AgentStatus';
import type { AiSizeMode } from '../ai/useAiChat';
import type { CcKind } from '../panelOrder';
import { computeWidgetsRowWidth, type WidgetConfig } from '../widgetConfig';
import type { DeviceAlert, MediaInfo } from './types';

export type FernMode =
  | 'music'
  | 'calendar'
  | 'command-center'
  | 'status'
  | 'weather'
  | 'shelf'
  | 'ai'
  | 'device'
  | 'devices'
  | 'agent'
  | 'menu';

export interface NotchWidthInput {
  fernMode: FernMode;
  deviceAlert: DeviceAlert | null;
  statusWidgets: WidgetConfig;
  isMicMuted: boolean;
  privacyAuraEnabled: boolean;
  micActive: boolean;
  camActive: boolean;
  isHovered: boolean;
  dualClockExtra: number;
  shelfItemsCount: number;
  isCalendarMode: boolean;
  settingsCalendarEnabled: boolean;
  showClockColumn: boolean;
  isMusicMode: boolean;
  mediaLayout: 'classic' | 'compact';
  isLyricsOpen: boolean;
  settingsLyricsEnabled: boolean;
  showPowerPulse: boolean;
  showLowBatteryPulse: boolean;
  showUpdatePulse: boolean;
  agentWings: boolean;
  settingsVisualizerEnabled: boolean;
  isPlaying: boolean;
  settingsAlbumArtEnabled: boolean;
}

export interface NotchHeightInput {
  isExpanded: boolean;
  isHidden: boolean;
  isImpacted: boolean;
  fernMode: FernMode;
  agentActivity: AgentActivity | null;
  agentPicks: { id: number; choices: number[] };
  agentPanelHeight: number | null;
  dynamicWidth: number;
  deviceAlert: DeviceAlert | null;
  aiSizeMode: AiSizeMode;
  shelfItemsCount: number;
  settingsCalendarEnabled: boolean;
  caldavConnected: boolean;
  showClockColumn: boolean;
  calendarHeight: number;
  isHovered: boolean;
  ccView?: string;
  showConnections: boolean;
  connectionsHeight: number;
  ccResolved: Record<CcKind, string[]>;
  isMusicMode: boolean;
  mediaInfo: MediaInfo;
  mediaLayout: 'classic' | 'compact';
  compactVolumeExpanded: boolean;
  isLyricsOpen: boolean;
  settingsLyricsEnabled: boolean;
}

export function computeNotchWidth(input: NotchWidthInput): number {
  const {
    fernMode,
    deviceAlert,
    statusWidgets,
    isMicMuted,
    privacyAuraEnabled,
    micActive,
    camActive,
    isHovered,
    dualClockExtra,
    shelfItemsCount,
    isCalendarMode,
    settingsCalendarEnabled,
    showClockColumn,
    isMusicMode,
    mediaLayout,
    isLyricsOpen,
    settingsLyricsEnabled,
    showPowerPulse,
    showLowBatteryPulse,
    showUpdatePulse,
    agentWings,
    settingsVisualizerEnabled,
    isPlaying,
    settingsAlbumArtEnabled,
  } = input;

  if (fernMode === 'device' && deviceAlert) return 330;
  if (fernMode === 'devices') return 350;
  if (fernMode === 'menu') return 244;
  const hasNet = statusWidgets.left.includes('net') || statusWidgets.right.includes('net');
  const netExtra = hasNet ? 45 : 0;
  const totalWidgets = statusWidgets.left.length + statusWidgets.right.length;
  const privacyExtra = (isMicMuted ? 26 : 0) + (privacyAuraEnabled && (micActive || camActive) ? 22 : 0);
  const widgetsRowWidth = isHovered
    ? computeWidgetsRowWidth(
        statusWidgets.left.length,
        statusWidgets.right.length,
        netExtra,
        dualClockExtra,
        privacyExtra,
      )
    : 0;
  const minStatusWidth =
    totalWidgets > 0
      ? Math.max(360 + dualClockExtra + privacyExtra, widgetsRowWidth)
      : 320 + dualClockExtra + privacyExtra;

  if (fernMode === 'agent') {
    return Math.max(360, widgetsRowWidth, 340 + dualClockExtra + privacyExtra);
  }

  if (fernMode === 'ai') {
    return Math.max(460, minStatusWidth);
  }
  if (fernMode === 'shelf') {
    const itemsWidth = 160 + Math.max(shelfItemsCount, 1) * 68;
    return Math.min(500, Math.max(minStatusWidth, itemsWidth));
  }
  if (isCalendarMode) {
    return Math.max(
      settingsCalendarEnabled && showClockColumn ? 480 : settingsCalendarEnabled ? 310 : 270,
      140 + dualClockExtra,
      widgetsRowWidth,
    );
  }
  if (fernMode === 'command-center' && isHovered) {
    return Math.max(390 + dualClockExtra + privacyExtra, widgetsRowWidth);
  }
  if (fernMode === 'weather' && isHovered) {
    return Math.max(380, widgetsRowWidth);
  }
  if (fernMode === 'status' && isHovered) {
    return widgetsRowWidth || 200 + dualClockExtra + privacyExtra;
  }
  if (isMusicMode && isHovered) {
    const baseW =
      mediaLayout === 'compact'
        ? isLyricsOpen && settingsLyricsEnabled
          ? 380
          : 300
        : isLyricsOpen && settingsLyricsEnabled
          ? 380
          : 340;
    return baseW + privacyExtra;
  }
  if ((showPowerPulse || showLowBatteryPulse || showUpdatePulse) && !isHovered) return 200;

  let w = 140 + dualClockExtra + (agentWings ? (isMusicMode ? 24 : 56) : 0);
  if (isMusicMode) {
    if (settingsVisualizerEnabled && isPlaying) w += 30;
    if (settingsAlbumArtEnabled) w += 30;

    if (isHovered) {
      w += 60;
    }
  }

  w += privacyExtra;

  return w;
}

export function computeNotchHeight(input: NotchHeightInput): number {
  const {
    isExpanded,
    isHidden,
    isImpacted,
    fernMode,
    agentActivity,
    agentPicks,
    agentPanelHeight,
    dynamicWidth,
    deviceAlert,
    aiSizeMode,
    shelfItemsCount,
    settingsCalendarEnabled,
    caldavConnected,
    showClockColumn,
    calendarHeight,
    isHovered,
    ccView,
    showConnections,
    connectionsHeight,
    ccResolved,
    isMusicMode,
    mediaInfo,
    mediaLayout,
    compactVolumeExpanded,
    isLyricsOpen,
    settingsLyricsEnabled,
  } = input;

  if (!isExpanded || isHidden) {
    return isImpacted ? 28.9 : 44.2;
  }
  if (fernMode === 'agent') {
    const ask = agentActivity?.ask;
    const qs = ask?.questions;
    const step = agentPicks.id === ask?.id ? agentPicks.choices.length : 0;
    const activeQ = qs?.[step] ?? qs?.[0];
    const maxH = activeQ ? 400 : 320;
    if (agentPanelHeight !== null) {
      return Math.min(maxH, Math.max(120, agentPanelHeight));
    }
    const panelW = Math.max(328, dynamicWidth - 32);
    const text = activeQ ? activeQ.question : ask?.detail ?? agentActivity?.detail ?? '';
    const charsPerLine = Math.max(32, Math.floor(panelW / 7));
    const lines = Math.min(8, Math.max(1, Math.ceil(text.length / charsPerLine)));
    const chipRows = activeQ
      ? (() => {
          let rows = 1;
          let rowW = 0;
          for (const o of activeQ.options) {
            const chipW = Math.min(panelW, Math.max(48, o.length * 7.2 + 28));
            const extraRows = Math.ceil(chipW / panelW);
            if (extraRows > 1) {
              if (rowW > 0) rows += 1;
              rows += extraRows - 1;
              rowW = panelW;
            } else if (rowW > 0 && rowW + 6 + chipW > panelW) {
              rows += 1;
              rowW = chipW;
            } else {
              rowW = rowW > 0 ? rowW + 6 + chipW : chipW;
            }
          }
          return Math.max(1, rows);
        })()
      : 0;
    if (activeQ) return Math.min(400, 114 + lines * 17 + chipRows * 32);
    const base = ask ? 194 : text ? 168 : 138;
    return Math.min(320, base + Math.max(0, lines - 1) * 16);
  }
  if (fernMode === 'device' && deviceAlert) return 76;
  if (fernMode === 'devices') return 320;
  if (fernMode === 'menu') return 176;
  if (fernMode === 'ai') return aiSizeMode === 'chat' ? 360 : aiSizeMode === 'tall' ? 236 : 214;
  if (fernMode === 'shelf') return shelfItemsCount === 0 ? 96 : 176;
  if (fernMode === 'calendar') {
    if (!settingsCalendarEnabled) return 262;
    if (!caldavConnected) return 284;
    const minH = showClockColumn ? 262 : 228;
    return Math.min(356, Math.max(minH, calendarHeight));
  }
  if (fernMode === 'command-center') {
    if (!isHovered) return 36;
    if (ccView === 'power') return 208;
    if (showConnections) return Math.min(340, Math.max(132, connectionsHeight));
    const tileRows = Math.ceil(ccResolved.tiles.length / 2);
    const tilesH = tileRows ? tileRows * 42 + (tileRows - 1) * 10 + 14 : 0;
    const buttonsH = ccResolved.buttons.length ? 44 : 0;
    const slidersH = ccResolved.sliders.length
      ? ccResolved.sliders.length * 22 + (ccResolved.sliders.length - 1) * 12 + 14
      : 0;
    return 46 + tilesH + buttonsH + slidersH;
  }
  if (fernMode === 'weather') return isHovered ? 162 : 36;
  if (fernMode === 'status') return 36;
  if (isMusicMode && isHovered) {
    const hasProgressBar = (mediaInfo.duration_ms ?? 0) > 0;
    let h = mediaLayout === 'compact' ? (hasProgressBar ? 146 : 126) : 120;
    if (mediaLayout === 'compact' && compactVolumeExpanded) {
      h += 36;
    }
    if (isLyricsOpen && settingsLyricsEnabled) {
      h += 122;
    }
    return h;
  }
  return 36;
}

export const RESTING_NOTCH_HEIGHT = 36;

export function computeRestingNotchWidth(input: NotchWidthInput): number {
  return computeNotchWidth({
    ...input,
    fernMode: input.isMusicMode ? 'music' : 'status',
    deviceAlert: null,
    isHovered: false,
    isCalendarMode: false,
    showPowerPulse: false,
    showLowBatteryPulse: false,
    showUpdatePulse: false,
  });
}

export interface NotchOverlapRectInput {
  viewportWidth: number;
  restingWidth: number;
  scale: number;
  notchOffset: number;
  notchFloatGap: number;
  notchEnabled: boolean;
}

export function computeNotchOverlapRect(input: NotchOverlapRectInput): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const { viewportWidth, restingWidth, scale, notchOffset, notchFloatGap, notchEnabled } = input;
  if (!notchEnabled || viewportWidth <= 0 || restingWidth <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const maxHalfShift = Math.max(0, (viewportWidth / safeScale - restingWidth) / 2 - 8);
  const desiredOffset = (Number.isFinite(notchOffset) ? notchOffset : 0) / safeScale;
  const clampedOffset = Math.max(-maxHalfShift, Math.min(maxHalfShift, desiredOffset));
  const width = Math.round(restingWidth * safeScale);
  const height = Math.round(RESTING_NOTCH_HEIGHT * safeScale);
  const x = Math.round((viewportWidth - width) / 2 + clampedOffset * safeScale);
  const y = Math.round(Math.max(0, Number.isFinite(notchFloatGap) ? notchFloatGap : 0) * safeScale);
  return { x, y, width, height };
}
