import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { playAgentSound } from '../../agentSounds';
import {
  agentSessionKey,
  resolveSelectedAgentSession,
  shouldAgentAutoOpen,
  shouldAutoCloseAgentPanel,
  shouldCollapseAgentPanelFromPeer,
  type AgentActivity,
  type AgentPanelCollapseEvent,
} from '../../components/AgentStatus';
import { TOUR_STEPS } from '../../components/NotchTour';
import type { CcView } from '../components/NotchCommandCenter';
import type { FernMode } from '../notchDimensions';

interface UseNotchTourAndAgentsOptions {
  windowLabel: string;
  windowLabelRef: React.MutableRefObject<string>;
  isNotchWindow: boolean;
  isReady: boolean;
  isExpanded: boolean;
  isHovered: boolean;
  setIsHovered: React.Dispatch<React.SetStateAction<boolean>>;
  fernMode: FernMode;
  setFernMode: React.Dispatch<React.SetStateAction<FernMode>>;
  fernModeRef: React.MutableRefObject<FernMode>;
  compactTargetModeRef: React.MutableRefObject<'music' | 'status'>;
  ccView: CcView;
  setCcView: React.Dispatch<React.SetStateAction<CcView>>;
  settingsLegacyMode: boolean;
  settingsAgentMascot: boolean;
  settingsAgentKeepVisible: boolean;
  isMusicMode: boolean;
  volume: number;
  setVolume: React.Dispatch<React.SetStateAction<number>>;
  currentBrightness: number;
  setCurrentBrightness: React.Dispatch<React.SetStateAction<number>>;
  wifiEnabled: boolean;
  bluetoothEnabled: boolean;
  setBluetoothEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  notchMode: string;
  setNotchMode: React.Dispatch<React.SetStateAction<string>>;
  dockMode: string;
  setDockMode: React.Dispatch<React.SetStateAction<string>>;
  tourActiveRef: React.MutableRefObject<boolean>;
  tourSignalRef: React.MutableRefObject<(kind: string) => void>;
}

export function useNotchTourAndAgents({
  windowLabel,
  windowLabelRef,
  isNotchWindow,
  isReady,
  isExpanded,
  isHovered,
  setIsHovered,
  fernMode,
  setFernMode,
  fernModeRef,
  compactTargetModeRef,
  ccView,
  setCcView,
  settingsLegacyMode,
  settingsAgentMascot,
  settingsAgentKeepVisible,
  isMusicMode,
  volume,
  setVolume,
  currentBrightness,
  setCurrentBrightness,
  wifiEnabled,
  bluetoothEnabled,
  setBluetoothEnabled,
  notchMode,
  setNotchMode,
  dockMode,
  setDockMode,
  tourActiveRef,
  tourSignalRef,
}: UseNotchTourAndAgentsOptions) {
  const [agentSessions, setAgentSessions] = useState<AgentActivity[]>([]);
  const [selectedAgentSessionId, setSelectedAgentSessionId] = useState<string | null>(null);
  const [userPickedAgentSession, setUserPickedAgentSession] = useState(false);
  const agentActivity = useMemo(
    () => resolveSelectedAgentSession(agentSessions, selectedAgentSessionId),
    [agentSessions, selectedAgentSessionId],
  );
  const agentActivityRef = useRef<AgentActivity | null>(null);
  agentActivityRef.current = agentActivity;
  const lastAgentSoundKeysRef = useRef<Map<string, string>>(new Map());
  const [agentPicks, setAgentPicks] = useState<{ id: number; choices: number[] }>({
    id: 0,
    choices: [],
  });
  const [agentPanelHeight, setAgentPanelHeight] = useState<number | null>(null);

  const [tourActive, setTourActive] = useState(false);
  const [tourStep, setTourStep] = useState(0);
  const [tourDone, setTourDone] = useState<Set<string>>(() => new Set());
  const tourAutoStartedRef = useRef(false);
  const tourLiveRef = useRef({
    volume: 0.5,
    brightness: 50,
    wifi: false,
    bluetooth: true,
    notchMode: 'smart',
    dockMode: 'smart',
  });
  tourLiveRef.current = {
    volume,
    brightness: currentBrightness,
    wifi: wifiEnabled,
    bluetooth: bluetoothEnabled,
    notchMode,
    dockMode,
  };
  const tourSnapshotRef = useRef<{
    mode: 'music' | 'calendar' | 'command-center' | 'status';
    volume: number;
    brightness: number;
    wifi: boolean;
    bluetooth: boolean;
    notchMode: string;
    dockMode: string;
  } | null>(null);
  const tourCountsRef = useRef<Record<string, number>>({});
  const tourStepRef = useRef(0);
  tourStepRef.current = tourStep;
  tourActiveRef.current = tourActive;

  const notifyAgentPanelCollapsed = useCallback(() => {
    if (!isNotchWindow || !windowLabelRef.current) return;
    emit<AgentPanelCollapseEvent>('agent-panel-collapsed', {
      source: windowLabelRef.current,
      askId: agentActivityRef.current?.ask?.id,
    }).catch(() => {});
  }, [isNotchWindow, windowLabelRef]);

  const tourSignal = useCallback(
    (kind: string) => {
      if (!tourActiveRef.current) return;
      const def = TOUR_STEPS[tourStepRef.current];
      if (!def || def.signal !== kind) return;
      tourCountsRef.current[kind] = (tourCountsRef.current[kind] ?? 0) + 1;
      if (tourCountsRef.current[kind] >= (def.need ?? 1)) {
        setTourDone((prev) => (prev.has(def.key) ? prev : new Set(prev).add(def.key)));
      }
    },
    [tourActiveRef],
  );
  tourSignalRef.current = tourSignal;

  const startTour = useCallback(() => {
    const current = fernModeRef.current;
    const live = tourLiveRef.current;
    tourSnapshotRef.current = {
      mode:
        current === 'music' || current === 'calendar' || current === 'command-center'
          ? current
          : 'status',
      ...live,
    };
    tourCountsRef.current = {};
    setTourDone(new Set());
    setTourStep(0);
    setIsHovered(true);
    setFernMode('status');
    setTourActive(true);
  }, [fernModeRef, setIsHovered, setFernMode]);

  const closeTour = useCallback(() => {
    const snap = tourSnapshotRef.current;
    tourSnapshotRef.current = null;
    if (snap) {
      const live = tourLiveRef.current;
      if (Math.abs(live.volume - snap.volume) > 0.001) {
        setVolume(snap.volume);
        invoke('set_volume', { volume: snap.volume }).catch(() => {});
      }
      if (Math.abs(live.brightness - snap.brightness) > 0.5) {
        setCurrentBrightness(snap.brightness);
        invoke('set_brightness', { brightness: snap.brightness }).catch(() => {});
      }
      if (live.wifi !== snap.wifi) invoke('set_wifi_state', { enabled: snap.wifi }).catch(() => {});
      if (live.bluetooth !== snap.bluetooth) {
        setBluetoothEnabled(snap.bluetooth);
        invoke('set_bluetooth_state', { enabled: snap.bluetooth }).catch(() => {});
      }
      if (live.notchMode !== snap.notchMode) {
        setNotchMode(snap.notchMode);
        invoke('set_notch_mode_for_window', { mode: snap.notchMode })
          .then(() => invoke('change_notch_mode', { mode: snap.notchMode }))
          .catch(() => {});
      }
      if (live.dockMode !== snap.dockMode) {
        setDockMode(snap.dockMode);
        localStorage.setItem('fern-dock-mode', snap.dockMode);
        invoke('save_setting', { key: 'fern-dock-mode', value: snap.dockMode }).catch(() => {});
        invoke('change_dock_mode', { mode: snap.dockMode }).catch(() => {});
      }
    }
    setFernMode(snap?.mode ?? 'status');
    setCcView('main');
    setTourActive(false);
    localStorage.setItem('fern-tour-seen', '1');
    invoke('save_setting', { key: 'fern-tour-seen', value: '1' }).catch(console.error);
  }, [
    setVolume,
    setCurrentBrightness,
    setBluetoothEnabled,
    setNotchMode,
    setDockMode,
    setFernMode,
    setCcView,
  ]);

  useEffect(() => {
    if (ccView !== 'main' || fernMode === 'command-center') tourSignalRef.current('cc');
    if (fernMode === 'shelf') tourSignalRef.current('shelf');
  }, [ccView, fernMode, tourSignalRef]);

  useEffect(() => {
    if (windowLabel !== 'main') return;
    const unlisten = listen('shelf-item-added', () => tourSignalRef.current('shelf'));
    const unlistenDock = listen('tour-dock-action', () => tourSignalRef.current('dock'));
    return () => {
      unlisten.then((f) => f());
      unlistenDock.then((f) => f());
    };
  }, [windowLabel, tourSignalRef]);

  useEffect(() => {
    if (
      windowLabel !== 'main' ||
      settingsLegacyMode ||
      !isReady ||
      !isExpanded ||
      tourAutoStartedRef.current
    ) {
      return;
    }
    tourAutoStartedRef.current = true;
    if (localStorage.getItem('fern-tour-seen') === '1') return;
    const timer = setTimeout(startTour, 1500);
    return () => clearTimeout(timer);
  }, [windowLabel, settingsLegacyMode, isReady, isExpanded, startTour]);

  useEffect(() => {
    if (windowLabel !== 'main') return;
    const unlisten = listen('start-tour', startTour);
    return () => {
      unlisten.then((f) => f());
    };
  }, [windowLabel, startTour]);

  useEffect(() => {
    const applySessions = (incoming: AgentActivity[], playSounds: boolean) => {
      const list = Array.isArray(incoming) ? incoming : [];
      const seen = lastAgentSoundKeysRef.current;
      const activeIds = new Set<string>();
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const sid = agentSessionKey(s, i);
        activeIds.add(sid);
        const stateKey = `${s.state}:${s.ask?.id ?? ''}`;
        if (
          playSounds &&
          windowLabelRef.current === 'main' &&
          !s.quiet &&
          seen.get(sid) !== stateKey &&
          (s.state === 'needs_input' || s.state === 'done' || s.state === 'error')
        ) {
          playAgentSound(s.state);
        }
        seen.set(sid, stateKey);
      }
      for (const sid of Array.from(seen.keys())) {
        if (!activeIds.has(sid)) seen.delete(sid);
      }
      setAgentSessions(list);
      setSelectedAgentSessionId((prev) => {
        if (list.length === 0) return null;
        const urgent = list.find((s) => Boolean(s.ask));
        if (urgent?.session_id && urgent.session_id !== prev) {
          return urgent.session_id;
        }
        if (prev && list.some((s, i) => agentSessionKey(s, i) === prev)) {
          return prev;
        }
        return agentSessionKey(list[0], 0);
      });
    };

    invoke<AgentActivity[]>('get_agent_sessions')
      .then((list) => applySessions(list, false))
      .catch(() => {});

    const unlisten = listen<AgentActivity[]>('agent-sessions', (event) => {
      applySessions(event.payload, true);
    });
    const unlistenCollapse = listen<AgentPanelCollapseEvent>('agent-panel-collapsed', (event) => {
      if (
        !shouldCollapseAgentPanelFromPeer(
          event.payload,
          windowLabelRef.current,
          fernModeRef.current,
          agentActivityRef.current?.ask?.id,
        )
      ) {
        return;
      }
      setIsHovered(false);
      setFernMode(compactTargetModeRef.current);
    });
    return () => {
      unlisten.then((fn) => fn());
      unlistenCollapse.then((fn) => fn());
    };
  }, [windowLabelRef, fernModeRef, compactTargetModeRef, setIsHovered, setFernMode]);

  const anyAgentNeedsYou = isNotchWindow && agentSessions.some((s) => shouldAgentAutoOpen(s));
  const agentHoldsNotchVisible =
    isNotchWindow && agentSessions.length > 0 && (settingsAgentKeepVisible || anyAgentNeedsYou);
  const agentWings =
    settingsAgentMascot &&
    !!agentActivity &&
    isNotchWindow &&
    !isHovered &&
    (fernMode === 'status' || isMusicMode);

  useEffect(() => {
    if (anyAgentNeedsYou) {
      setFernMode('agent');
    }
  }, [anyAgentNeedsYou, agentActivity?.ask?.id, agentActivity?.state, setFernMode]);

  useEffect(() => {
    if (
      shouldAutoCloseAgentPanel(
        fernMode,
        agentSessions,
        agentActivity,
        isHovered,
        userPickedAgentSession,
      )
    ) {
      setFernMode('status');
    }
    if (fernMode !== 'agent') {
      setAgentPanelHeight(null);
      if (userPickedAgentSession) setUserPickedAgentSession(false);
    }
  }, [fernMode, agentSessions, agentActivity, isHovered, userPickedAgentSession, setFernMode]);

  return {
    agentSessions,
    setAgentSessions,
    setSelectedAgentSessionId,
    setUserPickedAgentSession,
    agentActivity,
    agentPicks,
    setAgentPicks,
    agentPanelHeight,
    setAgentPanelHeight,
    notifyAgentPanelCollapsed,
    anyAgentNeedsYou,
    agentHoldsNotchVisible,
    agentWings,
    tourActive,
    tourStep,
    setTourStep,
    tourDone,
    tourSignal,
    closeTour,
  };
}
