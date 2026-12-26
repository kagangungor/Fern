import type { ComponentType } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import {
  Activity,
  ArrowUpDown,
  Cpu,
  EthernetPort,
  HardDrive,
  Keyboard,
  MemoryStick,
  MicOff,
  Wifi,
  WifiOff,
  type LucideProps,
} from 'lucide-react';
import { AgentLeft, type AgentActivity } from '../../components/AgentStatus';
import { StopwatchReadout } from '../../components/NotchClock';
import { dayShiftLabel } from '../../dualClock';
import { MusicNoteIcon, PauseIcon, PlayIcon } from '../../icons';
import type { NotchDatePosition } from '../../notchDate';
import type { WidgetConfig } from '../../widgetConfig';
import { BatteryIcon, GreenDownArrowIcon } from '../icons';
import { TimeDisplay } from '../TimeDisplay';
import type { BatteryDetails } from '../types';
import { UpdateActivity } from '../UpdateActivity';
import { batteryTooltip } from '../utils';
import { Visualizer } from '../Visualizer';

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}K`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}M`;
}

export type WidgetTipAttrs =
  | { 'data-tooltip': string | undefined }
  | { onMouseEnter: () => void; onMouseLeave: () => void };

interface NotchMainRowProps {
  t: (key: string) => string;
  hiddenForDeviceAlert: boolean;
  showPowerPulse: boolean;
  showLowBatteryPulse: boolean;
  showUpdatePulse: boolean;
  isHovered: boolean;
  updateAvailable: boolean;
  showUpdateIndicator: boolean;
  isCharging: boolean;
  batteryLevel: number;
  batterySecondsLeft: number | null;
  batteryDetails: BatteryDetails | null;
  lowBatteryThreshold: number;
  hasBattery: boolean;
  batteryLow: boolean;
  agentWings: boolean;
  agentActivity: AgentActivity | null;
  agentSessionsCount: number;
  isMusicMode: boolean;
  settingsVisualizerEnabled: boolean;
  settingsAlbumArtEnabled: boolean;
  settingsCompactGlowEnabled: boolean;
  isPlaying: boolean;
  albumArtUrl: string | null;
  albumArtKey: number;
  statusWidgets: WidgetConfig;
  settingsWeatherEnabled: boolean;
  temperature: number | null;
  weatherCondition: string;
  WeatherIcon: ComponentType<LucideProps>;
  cityName: string;
  tempUnit: string;
  cpuUsage: number;
  ramUsage: number;
  diskSpace: number;
  pingMs: number | null;
  keyboardLayout: { code: string; name: string } | null;
  netWidgetMode: 'speed' | 'status';
  netUpSpeed: number;
  netDownSpeed: number;
  wifiConnected: boolean;
  lanConnected: boolean;
  showLan: boolean;
  showDate: boolean;
  datePosition: NotchDatePosition;
  dateText: string;
  showDualClock: boolean;
  dualClock: { main: string; dual: string; shift: number };
  dualClockLabel: string;
  dualClockTooltip: string;
  dualClockMainMinWidth: number | undefined;
  isCompactTimerVisible: boolean;
  isTimerFinished: boolean;
  isTimerRunning: boolean;
  timerSeconds: number;
  formatTimerTime: (s: number) => string;
  stopwatchBase: number;
  stopwatchStartedAt: number | null;
  timeFormat24h: boolean;
  privacyAuraEnabled: boolean;
  micActive: boolean;
  camActive: boolean;
  isMicMuted: boolean;
  tip: (text: string | undefined) => WidgetTipAttrs;
  isWeatherMode?: boolean;
  onToggleWeatherMode?: (e: React.MouseEvent) => void;
  onToggleCalendarMode: (e: React.MouseEvent) => void;
  onTogglePlayPause: () => void;
  onSkipNext: () => void;
  onSkipPrevious: () => void;
}

export function NotchMainRow({
  t,
  hiddenForDeviceAlert,
  showPowerPulse,
  showLowBatteryPulse,
  showUpdatePulse,
  isHovered,
  updateAvailable,
  showUpdateIndicator,
  isCharging,
  batteryLevel,
  batterySecondsLeft,
  batteryDetails,
  lowBatteryThreshold,
  hasBattery,
  batteryLow,
  agentWings,
  agentActivity,
  agentSessionsCount,
  isMusicMode,
  settingsVisualizerEnabled,
  settingsAlbumArtEnabled,
  settingsCompactGlowEnabled,
  isPlaying,
  albumArtUrl,
  albumArtKey,
  statusWidgets,
  settingsWeatherEnabled,
  temperature,
  weatherCondition,
  WeatherIcon,
  cityName,
  tempUnit,
  cpuUsage,
  ramUsage,
  diskSpace,
  pingMs,
  keyboardLayout,
  netWidgetMode,
  netUpSpeed,
  netDownSpeed,
  wifiConnected,
  lanConnected,
  showLan,
  showDate,
  datePosition,
  dateText,
  showDualClock,
  dualClock,
  dualClockLabel,
  dualClockTooltip,
  dualClockMainMinWidth,
  isCompactTimerVisible,
  isTimerFinished,
  isTimerRunning,
  timerSeconds,
  formatTimerTime,
  stopwatchBase,
  stopwatchStartedAt,
  timeFormat24h,
  privacyAuraEnabled,
  micActive,
  camActive,
  isMicMuted,
  tip,
  isWeatherMode,
  onToggleWeatherMode,
  onToggleCalendarMode,
  onTogglePlayPause,
  onSkipNext,
  onSkipPrevious,
}: NotchMainRowProps) {
  const conditionLabel = (condition: string) => {
    const key = `weather.condition.${condition.toLowerCase().replace(/ /g, '')}`;
    const label = t(key);
    return label === key ? condition : label;
  };

  const renderStatusWidget = (id: string) => {
    switch (id) {
      case 'weather':
        if (!settingsWeatherEnabled || temperature === null) return null;
        return (
          <button
            type="button"
            className={`passive-feature passive-feature--clickable${isWeatherMode ? ' passive-feature--active' : ''}`}
            key="weather"
            aria-expanded={!!isWeatherMode}
            onClick={(e) => onToggleWeatherMode?.(e)}
            {...tip(
              cityName
                ? `${conditionLabel(weatherCondition)} — ${cityName}`
                : conditionLabel(weatherCondition),
            )}
          >
            <WeatherIcon size={12} strokeWidth={2.2} />
            <span className="label">
              {temperature}°{tempUnit === 'fahrenheit' ? 'F' : 'C'}
            </span>
          </button>
        );
      case 'battery':
        if (!hasBattery) return null;
        return (
          <div
            className="passive-feature"
            key="battery"
            {...tip(batteryTooltip(isCharging, batteryLevel, batterySecondsLeft, batteryDetails))}
          >
            <BatteryIcon
              charging={isCharging}
              level={batteryLevel}
              threshold={lowBatteryThreshold}
            />
            <span className="label">{batteryLevel}%</span>
          </div>
        );
      case 'cpu':
        return (
          <div className="passive-feature" key="cpu" {...tip(t('widgets.cpu.tip'))}>
            <Cpu size={12} strokeWidth={2} />
            <span className="label">{cpuUsage}%</span>
          </div>
        );
      case 'ram':
        return (
          <div className="passive-feature" key="ram" {...tip(t('widgets.ram.tip'))}>
            <MemoryStick size={12} strokeWidth={2} />
            <span className="label">{Math.round(ramUsage)}%</span>
          </div>
        );
      case 'disk':
        return (
          <div className="passive-feature" key="disk" {...tip(t('widgets.disk.tip'))}>
            <HardDrive size={12} strokeWidth={2} />
            <span className="label">{diskSpace}GB</span>
          </div>
        );
      case 'ping':
        return (
          <div className="passive-feature" key="ping" {...tip(t('widgets.ping.tip'))}>
            <Activity size={12} strokeWidth={2} />
            <span className="label">{pingMs === null ? '—' : `${pingMs}ms`}</span>
          </div>
        );
      case 'keyboard':
        return (
          <div
            className="passive-feature"
            key="keyboard"
            {...tip(
              keyboardLayout?.name
                ? `${t('widgets.keyboard.tip')}: ${keyboardLayout.name}`
                : t('widgets.keyboard.tip'),
            )}
          >
            <Keyboard size={12} strokeWidth={2} />
            <span className="label">{keyboardLayout ? keyboardLayout.code : '—'}</span>
          </div>
        );
      case 'net': {
        if (netWidgetMode === 'status') {
          const online = wifiConnected || lanConnected;
          const Icon = showLan ? EthernetPort : online ? Wifi : WifiOff;
          const tipKey = showLan
            ? 'widgets.net.ethernet'
            : online
              ? 'widgets.net.wifi'
              : 'widgets.net.offline';
          return (
            <div className="passive-feature" key="net" {...tip(t(tipKey))}>
              <Icon size={12} strokeWidth={2} />
            </div>
          );
        }
        return (
          <div className="passive-feature" key="net" {...tip(t('widgets.net.tip'))}>
            <ArrowUpDown size={12} strokeWidth={2} />
            <span className="label">
              ↑{formatBytes(netUpSpeed)} ↓{formatBytes(netDownSpeed)}
            </span>
          </div>
        );
      }
      default:
        return null;
    }
  };

  return (
    <motion.div
      key="standard-view-group"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.1 } }}
      transition={{ duration: 0.14, ease: 'easeOut' }}
      style={{ width: '100%', flexShrink: 0 }}
    >
      <div
        className="main-row"
        style={hiddenForDeviceAlert ? { visibility: 'hidden' } : undefined}
      >
        <AnimatePresence mode="wait">
          {(showPowerPulse || showLowBatteryPulse || showUpdatePulse) && !isHovered ? (
            showUpdatePulse ? (
              <motion.div
                key="update-pulse-view"
                initial={{ opacity: 0, scale: 0.95, filter: 'blur(4px)' }}
                animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                exit={{ opacity: 0, scale: 1.05, filter: 'blur(4px)' }}
                className="power-pulse-content"
              >
                <GreenDownArrowIcon />
                <span className="label" style={{ color: '#32D74B' }}>
                  {t('battery.updateAvailable')}
                </span>
              </motion.div>
            ) : (
              <motion.div
                key="pulse-view"
                initial={{ opacity: 0, scale: 0.95, filter: 'blur(4px)' }}
                animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                exit={{ opacity: 0, scale: 1.05, filter: 'blur(4px)' }}
                className="power-pulse-content"
              >
                {updateAvailable && <GreenDownArrowIcon />}
                <BatteryIcon
                  charging={isCharging}
                  level={batteryLevel}
                  threshold={lowBatteryThreshold}
                />
                <span
                  className="label"
                  style={{ color: showLowBatteryPulse ? '#FF453A' : 'inherit' }}
                >
                  {showLowBatteryPulse
                    ? t('battery.low')
                    : isCharging
                      ? t('battery.charging')
                      : t('battery.onBatteryTitle')}{' '}
                  • {batteryLevel}%
                </span>
              </motion.div>
            )
          ) : (
            <motion.div
              key="standard-view"
              className="main-row-inner"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              {/* Left: update activity (takes priority), visualizer (music), or weather (command-center, calendar) */}
              <div className="side-content left">
                {agentWings && agentActivity ? (
                  <AgentLeft activity={agentActivity} dot={false} count={agentSessionsCount} />
                ) : updateAvailable && showUpdateIndicator ? (
                  <AnimatePresence>
                    <motion.div
                      key="update-activity"
                      initial={{ scale: 0.8, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={{ scale: 0.8, opacity: 0 }}
                    >
                      <UpdateActivity />
                    </motion.div>
                  </AnimatePresence>
                ) : isMusicMode && settingsVisualizerEnabled ? (
                  <AnimatePresence>
                    {settingsVisualizerEnabled && (
                      <motion.div
                        key="visualizer"
                        initial={{ scale: 0.8, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0.8, opacity: 0 }}
                      >
                        <Visualizer isPlaying={isPlaying} />
                      </motion.div>
                    )}
                  </AnimatePresence>
                ) : !isMusicMode && isHovered && statusWidgets.left.length > 0 ? (
                  <motion.div
                    key="left-widgets"
                    className="passive-features-group"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18, delay: 0.08 }}
                  >
                    {statusWidgets.left.map(renderStatusWidget)}
                  </motion.div>
                ) : null}
              </div>

              {/* Center - Time (always visible) */}
              <div className="time-center">
                {showDate && datePosition === 'left' && (
                  <span className="time-date left" onClick={onToggleCalendarMode}>
                    {dateText}
                  </span>
                )}
                <div
                  className={`time-flip-container${showDate && !batteryLow ? ' tight' : ''}`}
                  onClick={onToggleCalendarMode}
                  style={
                    batteryLow
                      ? {
                          minWidth: Math.max(
                            96,
                            Math.ceil(t('battery.low').length * 10),
                            dualClockMainMinWidth ?? 0,
                          ),
                        }
                      : !showDate && dualClockMainMinWidth !== undefined
                        ? { minWidth: dualClockMainMinWidth }
                        : undefined
                  }
                >
                  {showDate && !batteryLow && (
                    <span className="time-sizer" aria-hidden="true">
                      {isCompactTimerVisible || isTimerFinished ? (
                        isTimerRunning || isTimerFinished ? (
                          formatTimerTime(timerSeconds)
                        ) : (
                          <StopwatchReadout
                            base={stopwatchBase}
                            startedAt={stopwatchStartedAt}
                            precise={false}
                          />
                        )
                      ) : (
                        <TimeDisplay hour12={!timeFormat24h} />
                      )}
                    </span>
                  )}
                  <AnimatePresence initial={false}>
                    {isCompactTimerVisible || isTimerFinished ? (
                      <motion.span
                        key="timer"
                        className={`time compact-timer ${isTimerFinished ? 'timer-finished' : ''}`}
                        initial={{ rotateX: -90, opacity: 0 }}
                        animate={{ rotateX: 0, opacity: 1 }}
                        exit={{ rotateX: 90, opacity: 0 }}
                        transition={{ type: 'spring', stiffness: 600, damping: 30 }}
                      >
                        {isTimerRunning || isTimerFinished ? (
                          formatTimerTime(timerSeconds)
                        ) : (
                          <StopwatchReadout
                            base={stopwatchBase}
                            startedAt={stopwatchStartedAt}
                            precise={false}
                          />
                        )}
                      </motion.span>
                    ) : batteryLow ? (
                      <motion.span
                        key="low-battery"
                        className="time low-battery-text"
                        initial={{ rotateX: -90, opacity: 0 }}
                        animate={{ rotateX: 0, opacity: 1 }}
                        exit={{ rotateX: 90, opacity: 0 }}
                        transition={{ type: 'spring', stiffness: 600, damping: 30 }}
                      >
                        {t('battery.low')}
                      </motion.span>
                    ) : (
                      <motion.span
                        key="clock"
                        className="time"
                        initial={{ rotateX: -90, opacity: 0 }}
                        animate={{ rotateX: 0, opacity: 1 }}
                        exit={{ rotateX: 90, opacity: 0 }}
                        transition={{ type: 'spring', stiffness: 600, damping: 30 }}
                      >
                        <TimeDisplay hour12={!timeFormat24h} />
                      </motion.span>
                    )}
                  </AnimatePresence>
                </div>
                {showDualClock && (
                  <div
                    className="time-secondary"
                    onClick={onToggleCalendarMode}
                    data-tooltip={dualClockTooltip}
                  >
                    <span className="time-secondary-label">{dualClockLabel}</span>
                    <span className="time-secondary-value">{dualClock.dual}</span>
                    {dualClock.shift !== 0 && (
                      <span className="time-secondary-shift">{dayShiftLabel(dualClock.shift)}</span>
                    )}
                  </div>
                )}
                {showDate && datePosition === 'right' && (
                  <span className="time-date right" onClick={onToggleCalendarMode}>
                    {dateText}
                  </span>
                )}
              </div>

              {/* Right: album art (music) or battery (command-center, calendar) */}
              <div className="side-content right">
                {isMusicMode && settingsAlbumArtEnabled ? (
                  <AnimatePresence mode="wait">
                    <motion.div
                      key="album-art"
                      className="album-art-glow-wrapper"
                      initial={{ opacity: 0, scale: 0.8 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, y: -20, scale: 0.8, filter: 'blur(8px)' }}
                      transition={{ duration: 0.12 }}
                    >
                      {albumArtUrl && settingsCompactGlowEnabled && (
                        <img
                          src={albumArtUrl}
                          alt=""
                          className="album-art-glow-bg"
                          draggable={false}
                        />
                      )}
                      <button
                        className={`album-art${isHovered ? ' album-art-large' : ''}${!isPlaying ? ' paused' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePlayPause();
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          onSkipNext();
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onSkipPrevious();
                        }}
                      >
                        <div className="album-art-inner">
                          <AnimatePresence mode="wait" initial={false}>
                            {albumArtUrl ? (
                              <motion.img
                                key={`compact-art-${albumArtKey}`}
                                src={albumArtUrl}
                                alt={t('media.art')}
                                draggable={false}
                                initial={{ rotateY: 90, opacity: 0 }}
                                animate={{ rotateY: 0, opacity: 1 }}
                                exit={{ rotateY: -90, opacity: 0 }}
                                transition={{ duration: 0.25, ease: 'easeInOut' }}
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                              />
                            ) : (
                              <motion.div
                                key="compact-placeholder"
                                className="album-art-placeholder"
                                initial={{ rotateY: 90, opacity: 0 }}
                                animate={{ rotateY: 0, opacity: 1 }}
                                exit={{ rotateY: -90, opacity: 0 }}
                                transition={{ duration: 0.25, ease: 'easeInOut' }}
                              >
                                <MusicNoteIcon className="music-placeholder-svg-small" />
                              </motion.div>
                            )}
                          </AnimatePresence>
                          <div className="album-art-overlay">
                            <div className="control-icon-small">
                              {isPlaying ? <PauseIcon /> : <PlayIcon />}
                            </div>
                          </div>
                        </div>
                      </button>
                    </motion.div>
                  </AnimatePresence>
                ) : !isMusicMode && isHovered && statusWidgets.right.length > 0 ? (
                  <motion.div
                    key="right-widgets"
                    className="passive-features-group"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18, delay: 0.08 }}
                  >
                    {statusWidgets.right.map(renderStatusWidget)}
                  </motion.div>
                ) : null}

                {/* Meeting & Privacy Indicators (Privacy Dots & Mute Badge) */}
                {((privacyAuraEnabled && (micActive || camActive)) || isMicMuted) && (
                  <div className="privacy-indicators-inline">
                    {isMicMuted && (
                      <button
                        className="privacy-mute-badge"
                        title={t('meeting.micHotkey') + ' (Muted - Click to unmute)'}
                        onClick={(e) => {
                          e.stopPropagation();
                          invoke('toggle_microphone_mute').catch(() => {});
                        }}
                      >
                        <MicOff size={11} strokeWidth={2.5} color="#ef4444" />
                      </button>
                    )}
                    {privacyAuraEnabled && camActive && (
                      <div className="privacy-dot cam" title="Camera active" />
                    )}
                    {privacyAuraEnabled && micActive && (
                      <div className="privacy-dot mic" title="Microphone active" />
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
