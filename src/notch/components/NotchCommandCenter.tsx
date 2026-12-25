import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { ChevronLeft, Lock, Moon, Power, RotateCw } from 'lucide-react';
import { ConnectedDevicesPanel } from '../../components/ConnectedDevicesPanel';
import { ConnectionsView } from '../../components/ConnectionsView';
import type { BudsBattery } from '../../devices/connectedDevices';
import type { ConnectedDevicesState } from '../../hooks/useConnectedDevices';
import { VolumeLevelIcon } from '../../icons';
import type { CcKind } from '../../panelOrder';
import {
  BatterySaverIcon,
  BellIcon,
  BluetoothIcon,
  BrightnessIcon,
  DockIcon,
  EthernetIcon,
  KeepAwakeIcon,
  MoonIcon,
  NightLightIcon,
  NotchIcon,
  PowerIcon,
  ReloadIcon,
  SettingsIcon,
  TrayIcon,
  WifiIcon,
} from '../icons';
import type { WifiStatus } from '../types';
import type { WidgetTipAttrs } from './NotchMainRow';

const PANEL_EXIT = { opacity: 0, transition: { duration: 0.09, ease: 'easeOut' as const } };

export type CcView = 'main' | 'wifi' | 'bluetooth' | 'audio' | 'devices' | 'power';

type PowerActionId = 'lock' | 'sleep' | 'restart' | 'shutdown';

interface NotchCommandCenterProps {
  t: (key: string) => string;
  ccView: CcView;
  setCcView: (view: CcView) => void;
  showConnections: boolean;
  setConnectionsHeight: (height: number) => void;
  connectedDevices: ConnectedDevicesState;
  budsById: Record<string, BudsBattery>;
  settingsLegacyMode: boolean;
  ccResolved: Record<CcKind, string[]>;
  ccStyle: (kind: CcKind, id: string) => { display: 'none' } | { order: number };
  tip: (text: string | undefined) => WidgetTipAttrs;
  showLan: boolean;
  wifiStatus: WifiStatus | null;
  wifiEnabled: boolean;
  wifiConnected: boolean;
  bluetoothEnabled: boolean;
  dockMode: string;
  notchMode: string;
  dndActive: boolean;
  nightLightActive: boolean;
  batterySaverEnabled: boolean;
  keepAwakeActive: boolean;
  displayVolume: number;
  currentBrightness: number;
  onToggleWifi: () => void;
  onWifiRightClick: (e: React.MouseEvent) => void;
  onToggleDockMode: (e: React.MouseEvent) => void;
  onToggleBluetooth: () => void;
  onBluetoothRightClick: (e: React.MouseEvent) => void;
  onToggleNotchMode: (e: React.MouseEvent) => void;
  onToggleDnd: () => void;
  onToggleNightLight: () => void;
  onNightLightRightClick: (e: React.MouseEvent) => void;
  onToggleKeepAwake: () => void;
  onOpenBatterySaverSettings: () => void;
  onOpenSettingsWindow: () => void;
  onVolumeChange: (val: number) => void;
  onVolumeWheel: (e: React.WheelEvent) => void;
  onBrightnessChange: (val: number) => void;
  onBrightnessWheel: (e: React.WheelEvent) => void;
}

export function NotchCommandCenter({
  t,
  ccView,
  setCcView,
  showConnections,
  setConnectionsHeight,
  connectedDevices,
  budsById,
  settingsLegacyMode,
  ccResolved,
  ccStyle,
  tip,
  showLan,
  wifiStatus,
  wifiEnabled,
  wifiConnected,
  bluetoothEnabled,
  dockMode,
  notchMode,
  dndActive,
  nightLightActive,
  batterySaverEnabled,
  keepAwakeActive,
  displayVolume,
  currentBrightness,
  onToggleWifi,
  onWifiRightClick,
  onToggleDockMode,
  onToggleBluetooth,
  onBluetoothRightClick,
  onToggleNotchMode,
  onToggleDnd,
  onToggleNightLight,
  onNightLightRightClick,
  onToggleKeepAwake,
  onOpenBatterySaverSettings,
  onOpenSettingsWindow,
  onVolumeChange,
  onVolumeWheel,
  onBrightnessChange,
  onBrightnessWheel,
}: NotchCommandCenterProps) {
  const [confirmPower, setConfirmPower] = useState<PowerActionId | null>(null);

  useEffect(() => {
    if (ccView !== 'power') setConfirmPower(null);
  }, [ccView]);

  const runPowerAction = (action: PowerActionId) => {
    setConfirmPower(null);
    setCcView('main');
    invoke('system_power_action', { action }).catch(() => {});
  };

  const powerItems: { id: PowerActionId; labelKey: string; confirm: boolean; danger?: boolean; Icon: typeof Lock }[] = [
    { id: 'lock', labelKey: 'cc.power.lock', confirm: false, Icon: Lock },
    { id: 'sleep', labelKey: 'cc.power.sleep', confirm: true, Icon: Moon },
    { id: 'restart', labelKey: 'cc.power.restart', confirm: true, Icon: RotateCw },
    { id: 'shutdown', labelKey: 'cc.power.shutdown', confirm: true, danger: true, Icon: Power },
  ];

  return (
    <motion.div
      key="command-center"
      className="command-center-content-minimal"
      onClick={(e) => e.stopPropagation()}
      onWheel={(e) => {
        if (showConnections || ccView !== 'main') e.stopPropagation();
      }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={PANEL_EXIT}
      transition={{ type: 'spring', stiffness: 400, damping: 30, delay: 0.12 }}
    >
      {ccView === 'devices' && (
        <div className="cv-root" onClick={(e) => e.stopPropagation()}>
          <div className="cv-header">
            <button
              className="cv-back"
              onClick={() => setCcView('main')}
              aria-label={t('common.back')}
            >
              <ChevronLeft size={16} />
            </button>
            <span className="cv-title">{t('devices.title')}</span>
          </div>
          <ConnectedDevicesPanel
            data={connectedDevices}
            height={280}
            buds={budsById}
            lowThreshold={20}
          />
        </div>
      )}

      {showConnections && (
        <ConnectionsView
          kind={ccView as 'wifi' | 'bluetooth' | 'audio'}
          onBack={() => setCcView('main')}
          onContentHeight={setConnectionsHeight}
          tip={tip}
          onOpenWindowsSettings={() => {
            invoke(
              ccView === 'wifi'
                ? 'open_wifi_settings'
                : ccView === 'audio'
                  ? 'open_sound_settings'
                  : 'open_bluetooth_settings',
            );
          }}
        />
      )}

      {ccView === 'power' && (
        <div className="cv-root cc-power-view" onClick={(e) => e.stopPropagation()}>
          <div className="cv-header">
            <button
              className="cv-back"
              onClick={() => setCcView('main')}
              aria-label={t('common.back')}
            >
              <ChevronLeft size={16} />
            </button>
            <span className="cv-title">{t('cc.power')}</span>
          </div>
          <div className="cc-power-grid">
            {powerItems.map(({ id, labelKey, confirm, danger, Icon }) => {
              const awaiting = confirmPower === id;
              return (
                <div
                  key={id}
                  className={`cc-power-card ${danger ? 'cc-power-card--danger' : ''} ${awaiting ? 'cc-power-card--confirm' : ''}`}
                >
                  {awaiting ? (
                    <div className="cc-power-confirm-row">
                      <span className="cc-power-confirm-label">{t(labelKey)}?</span>
                      <div className="cc-power-confirm-actions">
                        <button
                          className="cc-power-confirm-btn cc-power-confirm-btn--cancel"
                          onClick={() => setConfirmPower(null)}
                        >
                          {t('cc.power.cancel')}
                        </button>
                        <button
                          className={`cc-power-confirm-btn ${danger ? 'cc-power-confirm-btn--danger' : 'cc-power-confirm-btn--ok'}`}
                          onClick={() => runPowerAction(id)}
                        >
                          {t('cc.power.confirm')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      className="cc-power-tile-btn"
                      onClick={() => {
                        if (confirm) setConfirmPower(id);
                        else runPowerAction(id);
                      }}
                    >
                      <span className="cc-power-icon">
                        <Icon size={15} strokeWidth={2} />
                      </span>
                      <span className="cc-power-label">{t(labelKey)}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div style={{ display: showConnections || ccView === 'devices' || ccView === 'power' ? 'none' : 'contents' }}>
        {/* Pills Grid */}
        <div
          className="cc-pills-grid"
          style={ccResolved.tiles.length ? undefined : { display: 'none' }}
        >
          {/* Wi-Fi Pill */}
          <div
            className={`cc-pill-tile ${showLan || wifiEnabled ? 'active' : ''}`}
            style={ccStyle('tiles', 'network')}
            {...tip(t(showLan ? 'cc.tip.ethernet' : 'cc.tip.wifi'))}
            onClick={(e) => {
              e.stopPropagation();
              if (showLan) invoke('open_ethernet_settings');
              else onToggleWifi();
            }}
            onContextMenu={onWifiRightClick}
          >
            <div className="cc-pill-icon-wrapper">
              {showLan ? (
                <EthernetIcon />
              ) : (
                <WifiIcon enabled={wifiEnabled} connected={wifiConnected} />
              )}
            </div>
            <div className="cc-pill-info">
              <span className="cc-pill-title">{showLan ? t('cc.ethernet') : t('cc.wifi')}</span>
              <span className="cc-pill-status">
                {showLan
                  ? t('connections.connected')
                  : wifiStatus === null
                    ? '…'
                    : !wifiEnabled
                      ? t('common.off')
                      : wifiConnected
                        ? t('connections.connected')
                        : t('cc.notConnected')}
              </span>
            </div>
            {!settingsLegacyMode && !showLan && (
              <span
                className="cc-pill-more"
                {...tip(t('cc.networks'))}
                onClick={(e) => {
                  e.stopPropagation();
                  setCcView('wifi');
                }}
              >
                ›
              </span>
            )}
          </div>

          {/* Dock Mode Pill */}
          <div
            className={`cc-pill-tile ${dockMode === 'fixed' ? 'active' : ''}`}
            style={ccStyle('tiles', 'dock-mode')}
            {...tip(t('cc.tip.dockMode'))}
            onClick={onToggleDockMode}
          >
            <div className="cc-pill-icon-wrapper">
              <DockIcon />
            </div>
            <div className="cc-pill-info">
              <span className="cc-pill-title">{t('cc.dockMode')}</span>
              <span className="cc-pill-status">
                {dockMode === 'fixed'
                  ? t('common.fixed')
                  : dockMode === 'smart'
                    ? t('common.smart')
                    : t('common.peek')}
              </span>
            </div>
          </div>

          {/* Bluetooth Pill */}
          <div
            className={`cc-pill-tile ${bluetoothEnabled ? 'active' : ''}`}
            style={ccStyle('tiles', 'bluetooth')}
            {...tip(t('cc.tip.bluetooth'))}
            onClick={(e) => {
              e.stopPropagation();
              onToggleBluetooth();
            }}
            onContextMenu={onBluetoothRightClick}
          >
            <div className="cc-pill-icon-wrapper">
              <BluetoothIcon />
            </div>
            <div className="cc-pill-info">
              <span className="cc-pill-title">{t('cc.bluetooth')}</span>
              <span className="cc-pill-status">
                {bluetoothEnabled ? t('common.on') : t('common.off')}
              </span>
            </div>
            {!settingsLegacyMode && (
              <span
                className="cc-pill-more"
                {...tip(t('cc.devices'))}
                onClick={(e) => {
                  e.stopPropagation();
                  setCcView('bluetooth');
                }}
              >
                ›
              </span>
            )}
          </div>

          {/* Notch Mode Pill */}
          <div
            className={`cc-pill-tile ${notchMode === 'fixed' ? 'active' : ''}`}
            style={ccStyle('tiles', 'notch-mode')}
            {...tip(t('cc.tip.notchMode'))}
            onClick={onToggleNotchMode}
          >
            <div className="cc-pill-icon-wrapper">
              <NotchIcon />
            </div>
            <div className="cc-pill-info">
              <span className="cc-pill-title">{t('cc.notchMode')}</span>
              <span className="cc-pill-status">
                {notchMode === 'fixed'
                  ? t('common.fixed')
                  : notchMode === 'smart'
                    ? t('common.smart')
                    : t('common.peek')}
              </span>
            </div>
          </div>
        </div>

        {/* Circular Actions Row */}
        <div
          className="cc-circular-actions-row"
          style={ccResolved.buttons.length ? undefined : { display: 'none' }}
        >
          <button
            className={`cc-circular-btn ${dndActive ? 'active' : ''}`}
            style={ccStyle('buttons', 'dnd')}
            {...tip(t('cc.dnd'))}
            onClick={(e) => {
              e.stopPropagation();
              onToggleDnd();
            }}
          >
            <MoonIcon />
          </button>
          <button
            className={`cc-circular-btn ${nightLightActive ? 'active' : ''}`}
            style={ccStyle('buttons', 'night-light')}
            aria-label={t(nightLightActive ? 'cc.nightLightOn' : 'cc.nightLight')}
            aria-pressed={nightLightActive}
            {...tip(t(nightLightActive ? 'cc.nightLightOn' : 'cc.nightLight'))}
            onClick={(e) => {
              e.stopPropagation();
              onToggleNightLight();
            }}
            onContextMenu={onNightLightRightClick}
          >
            <NightLightIcon />
          </button>
          <button
            className={`cc-circular-btn ${batterySaverEnabled ? 'active' : ''}`}
            style={ccStyle('buttons', 'battery-saver')}
            {...tip(t('cc.batterySaver'))}
            onClick={(e) => {
              e.stopPropagation();
              onOpenBatterySaverSettings();
            }}
          >
            <BatterySaverIcon />
          </button>
          <button
            className={`cc-circular-btn ${keepAwakeActive ? 'active' : ''}`}
            style={ccStyle('buttons', 'keep-awake')}
            aria-label={t(keepAwakeActive ? 'cc.keepAwakeOn' : 'cc.keepAwake')}
            aria-pressed={keepAwakeActive}
            {...tip(t(keepAwakeActive ? 'cc.keepAwakeOn' : 'cc.keepAwake'))}
            onClick={(e) => {
              e.stopPropagation();
              onToggleKeepAwake();
            }}
          >
            <KeepAwakeIcon />
          </button>
          <button
            className="cc-circular-btn"
            style={ccStyle('buttons', 'tray')}
            {...tip(t('cc.tray'))}
            onClick={(e) => {
              e.stopPropagation();
              invoke('open_tray_window');
            }}
          >
            <TrayIcon />
          </button>
          <button
            className="cc-circular-btn"
            style={ccStyle('buttons', 'notifications')}
            {...tip(t('cc.notifications'))}
            onClick={(e) => {
              e.stopPropagation();
              invoke('open_notification_center');
            }}
          >
            <BellIcon />
          </button>
          <button
            className="cc-circular-btn"
            style={ccStyle('buttons', 'settings')}
            {...tip(t('cc.settings'))}
            onClick={(e) => {
              e.stopPropagation();
              onOpenSettingsWindow();
            }}
          >
            <SettingsIcon />
          </button>
          <button
            className="cc-circular-btn"
            style={ccStyle('buttons', 'restart')}
            {...tip(t('general.restart'))}
            onClick={(e) => {
              e.stopPropagation();
              invoke('restart_fern');
            }}
          >
            <ReloadIcon />
          </button>
          <button
            className={`cc-circular-btn ${ccView === 'power' ? 'active' : ''}`}
            style={ccStyle('buttons', 'power')}
            aria-label={t('cc.power')}
            {...tip(t('cc.power'))}
            onClick={(e) => {
              e.stopPropagation();
              setCcView('power');
            }}
          >
            <PowerIcon />
          </button>
        </div>

        {/* Classic Sliders Area */}
        <div
          className="cc-classic-sliders-area"
          style={ccResolved.sliders.length ? undefined : { display: 'none' }}
        >
          {/* Volume Slider */}
          <div
            className="cc-classic-slider-row"
            style={ccStyle('sliders', 'volume')}
            onWheel={onVolumeWheel}
          >
            <div
              className={`cc-classic-slider-label${settingsLegacyMode ? '' : ' clickable'}`}
              {...(settingsLegacyMode ? {} : tip(t('cc.outputDevice')))}
              onClick={
                settingsLegacyMode
                  ? undefined
                  : (e) => {
                      e.stopPropagation();
                      setCcView('audio');
                    }
              }
            >
              <VolumeLevelIcon level={displayVolume} size={14} style={{ opacity: 0.5 }} />
              <span>{t('cc.volume')}</span>
              {!settingsLegacyMode && <span className="cc-label-more">›</span>}
            </div>
            <div className="cc-classic-slider-track">
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={displayVolume}
                onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                className="cc-classic-input"
              />
              <div className="cc-classic-fill" style={{ width: `${displayVolume * 100}%` }} />
            </div>
            <span
              className="cc-classic-percentage"
              style={{ cursor: 'pointer' }}
              onClick={(e) => {
                e.stopPropagation();
                onVolumeChange(displayVolume === 0 ? 1 : 0);
              }}
              {...tip(displayVolume === 0 ? '100%' : '0%')}
            >
              {Math.round(displayVolume * 100)}%
            </span>
          </div>

          {/* Brightness Slider */}
          <div
            className="cc-classic-slider-row"
            style={ccStyle('sliders', 'brightness')}
            onWheel={onBrightnessWheel}
          >
            <div className="cc-classic-slider-label" {...tip(t('cc.tip.brightness'))}>
              <BrightnessIcon level={currentBrightness} />
              <span>{t('cc.brightness')}</span>
            </div>
            <div className="cc-classic-slider-track">
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                value={currentBrightness}
                onChange={(e) => onBrightnessChange(parseInt(e.target.value))}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                className="cc-classic-input"
              />
              <div className="cc-classic-fill" style={{ width: `${currentBrightness}%` }} />
            </div>
            <span className="cc-classic-percentage">{currentBrightness}%</span>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
