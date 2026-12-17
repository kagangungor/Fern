import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatZoneTime,
  measureDualClock,
  measureMainClock,
  measureNotchDate,
  zoneDayShift,
  zoneDifferenceLabel,
  zoneOffsetLabel,
} from '../../dualClock';
import { useStopwatch } from '../../hooks/useStopwatch';
import { dateLocale } from '../../i18n';
import { formatNotchDate, type NotchDateFormat } from '../../notchDate';
import type { FernMode } from '../notchDimensions';
import { formatLocalClock, getTimerChimeCtx, msUntilNextMinute, playTimerChime } from '../utils';

interface UseNotchTimerAndClockOptions {
  fernMode: FernMode;
  notchMode: string;
  timeFormat24h: boolean;
  settingsLegacyMode: boolean;
  settingsTimerEnabled: boolean;
  settingsTimerSoundEnabled: boolean;
  settingsTimerProgressEnabled: boolean;
  settingsStopwatchEnabled: boolean;
  settingsDualClockEnabled: boolean;
  dualClockZone: string;
  dualClockLabel: string;
  settingsDateEnabled: boolean;
  dateFormat: NotchDateFormat;
  triggerEventPeek: (duration?: number) => void;
}

export function useNotchTimerAndClock({
  fernMode,
  notchMode,
  timeFormat24h,
  settingsLegacyMode,
  settingsTimerEnabled,
  settingsTimerSoundEnabled,
  settingsTimerProgressEnabled,
  settingsStopwatchEnabled,
  settingsDualClockEnabled,
  dualClockZone,
  dualClockLabel,
  settingsDateEnabled,
  dateFormat,
  triggerEventPeek,
}: UseNotchTimerAndClockOptions) {
  const [dualClock, setDualClock] = useState<{ main: string; dual: string; shift: number }>({
    main: '',
    dual: '',
    shift: 0,
  });
  const [dateText, setDateText] = useState('');

  // Timer state
  const [timerSeconds, setTimerSeconds] = useState(0);
  const [timerTotalSeconds, setTimerTotalSeconds] = useState(0);
  const [isTimerRunning, setIsTimerRunning] = useState(false);
  const [isCompactTimerVisible, setIsCompactTimerVisible] = useState(false);
  const [isTimerFinished, setIsTimerFinished] = useState(false);
  const timerIntervalRef = useRef<any>(null);

  const formatTimerTime = (totalSeconds: number) => {
    const mins = Math.floor(Math.abs(totalSeconds) / 60);
    const secs = Math.abs(totalSeconds) % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const startTimerSeconds = (seconds: number) => {
    // Unlock audio on this click so the chime can play later.
    getTimerChimeCtx();
    setTimerTotalSeconds(seconds);
    setTimerSeconds(seconds);
    setIsTimerRunning(true);
    setIsTimerFinished(false);
  };

  const toggleTimer = () => {
    if (!isTimerRunning) {
      getTimerChimeCtx();
      if (timerTotalSeconds === 0 && timerSeconds > 0) {
        setTimerTotalSeconds(timerSeconds);
      }
    }
    setIsTimerRunning(!isTimerRunning);
  };

  const resetTimer = () => {
    setIsTimerRunning(false);
    setTimerSeconds(0);
    setTimerTotalSeconds(0);
    setIsTimerFinished(false);
  };

  const timerProgressRatio =
    timerTotalSeconds > 0
      ? Math.min(1, Math.max(0, (timerTotalSeconds - timerSeconds) / timerTotalSeconds))
      : isTimerFinished
        ? 1
        : 0;
  const timerProgressPercent = Math.round(timerProgressRatio * 1000) / 10;
  const showTimerProgressBar =
    settingsTimerProgressEnabled &&
    settingsTimerEnabled &&
    ((timerTotalSeconds > 0 && (isTimerRunning || timerSeconds > 0)) || isTimerFinished);

  const stopwatch = useStopwatch();

  useEffect(() => {
    if (!settingsTimerEnabled) resetTimer();
  }, [settingsTimerEnabled]);

  useEffect(() => {
    if (!settingsStopwatchEnabled) stopwatch.reset();
  }, [settingsStopwatchEnabled]);

  useEffect(() => {
    if (isTimerRunning && timerSeconds > 0) {
      timerIntervalRef.current = setInterval(() => {
        setTimerSeconds((s) => s - 1);
      }, 1000);
    } else if (isTimerRunning && timerSeconds === 0) {
      setIsTimerRunning(false);
      setIsTimerFinished(true);
    }
    return () => {
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    };
  }, [isTimerRunning, timerSeconds === 0]);

  // On finish: chime, and peek the notch.
  const prevTimerFinishedRef = useRef(false);
  useEffect(() => {
    if (isTimerFinished && !prevTimerFinishedRef.current) {
      if (settingsTimerSoundEnabled) playTimerChime();
      if (notchMode === 'peek') triggerEventPeek(6000);
    }
    prevTimerFinishedRef.current = isTimerFinished;
  }, [isTimerFinished, settingsTimerSoundEnabled, notchMode, triggerEventPeek]);

  useEffect(() => {
    if (!isTimerFinished) return;
    const dismiss = setTimeout(resetTimer, 6000);
    return () => clearTimeout(dismiss);
  }, [isTimerFinished]);

  // Dual clock updates at minute boundaries only when enabled
  const clockLocale = dateLocale();
  useEffect(() => {
    if (!settingsDualClockEnabled || settingsLegacyMode) {
      setDualClock((prev) => (prev.dual === '' ? prev : { main: '', dual: '', shift: 0 }));
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const sync = () => {
      const now = new Date();
      setDualClock({
        main: formatLocalClock(now, !timeFormat24h, clockLocale),
        dual: formatZoneTime(now, dualClockZone, !timeFormat24h, clockLocale),
        shift: zoneDayShift(now, dualClockZone),
      });
      timer = setTimeout(sync, msUntilNextMinute(now));
    };

    sync();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [timeFormat24h, settingsDualClockEnabled, settingsLegacyMode, dualClockZone, clockLocale]);

  // Date beside the time. Re-read every 30s so it rolls over at midnight.
  useEffect(() => {
    if (!settingsDateEnabled) {
      setDateText('');
      return;
    }
    const update = () => {
      if (document.hidden) return;
      setDateText(formatNotchDate(new Date(), dateFormat));
    };
    update();
    const interval = setInterval(update, 30000);
    const onVis = () => {
      if (!document.hidden) update();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [settingsDateEnabled, dateFormat]);

  // Toggle compact timer view every 5 seconds if running
  useEffect(() => {
    if ((isTimerRunning || stopwatch.running) && fernMode !== 'calendar') {
      const timerToggleInterval = setInterval(() => {
        setIsCompactTimerVisible((prev) => !prev);
      }, 5000);
      return () => clearInterval(timerToggleInterval);
    }
    setIsCompactTimerVisible(false);
  }, [isTimerRunning, stopwatch.running, fernMode]);

  // Second clock beside the time
  const showDualClock = settingsDualClockEnabled && !settingsLegacyMode && dualClock.dual !== '';
  const dualClockSize = useMemo(
    () =>
      showDualClock
        ? measureDualClock(dualClock.main, dualClockLabel, dualClock.dual, dualClock.shift)
        : null,
    [showDualClock, dualClock, dualClockLabel],
  );
  const showDate = settingsDateEnabled && !settingsLegacyMode && dateText !== '';
  const dateWidth = useMemo(() => (showDate ? measureNotchDate(dateText) : 0), [showDate, dateText]);
  const mainClockSampleWidth = useMemo(
    () =>
      showDate && !showDualClock
        ? measureMainClock(
            formatLocalClock(new Date(2026, 0, 1, 22, 58), !timeFormat24h, clockLocale),
          )
        : 0,
    [showDate, showDualClock, timeFormat24h, clockLocale],
  );
  // Room the dual clock and the date take beside the time.
  const dualClockExtra = showDualClock
    ? (dualClockSize?.extra ?? 0) + dateWidth
    : showDate
      ? Math.max(0, mainClockSampleWidth + dateWidth - 60)
      : 0;
  const dualClockTooltip = useMemo(
    () =>
      showDualClock
        ? [dualClockLabel, zoneOffsetLabel(dualClockZone), zoneDifferenceLabel(dualClockZone)]
            .filter(Boolean)
            .join(' · ')
        : '',
    // dualClock.dual changes every minute, which picks up DST changes in either zone.
    [showDualClock, dualClockLabel, dualClockZone, dualClock.dual],
  );

  return {
    dualClock,
    dateText,
    timerSeconds,
    isTimerRunning,
    isCompactTimerVisible,
    isTimerFinished,
    formatTimerTime,
    startTimerSeconds,
    toggleTimer,
    resetTimer,
    timerProgressRatio,
    timerProgressPercent,
    showTimerProgressBar,
    stopwatch,
    showDualClock,
    dualClockSize,
    showDate,
    dualClockExtra,
    dualClockTooltip,
  };
}
