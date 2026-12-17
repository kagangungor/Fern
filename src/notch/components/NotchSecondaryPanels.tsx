import { AnimatePresence, motion } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import type { AiSizeMode } from '../../ai/useAiChat';
import { AgentPanel, agentSessionKey, type AgentActivity } from '../../components/AgentStatus';
import { NotchAiChat } from '../../components/NotchAiChat';
import { NotchCalendar } from '../../components/NotchCalendar';
import { NotchClock } from '../../components/NotchClock';
import { NotchShelf, type useShelf } from '../../components/NotchShelf';
import { NotchTour, TOUR_STEPS } from '../../components/NotchTour';
import type { useCaldav } from '../../hooks/useCaldav';
import type { useStopwatch } from '../../hooks/useStopwatch';
import type { FernMode } from '../notchDimensions';
import { AI_PANEL_ENTER_TRANSITION } from '../notchTransition';

const PANEL_EXIT = { opacity: 0, transition: { duration: 0.09, ease: 'easeOut' as const } };
const PANEL_ENTER_TRANSITION = { duration: 0.16, ease: 'easeOut' as const, delay: 0.11 };

interface NotchSecondaryPanelsProps {
  fernMode: FernMode;
  setFernMode: React.Dispatch<React.SetStateAction<FernMode>>;
  setIsHovered: React.Dispatch<React.SetStateAction<boolean>>;
  pillHeight: number;
  shelf: ReturnType<typeof useShelf>;
  shelfDrag: React.MutableRefObject<{ active: boolean; until: number }>;
  shelfCollapseTimer: React.MutableRefObject<ReturnType<typeof setTimeout> | undefined>;
  deferShelfCollapse: () => void;
  aiFocusToken: number;
  aiInputFocusedRef: React.MutableRefObject<boolean>;
  aiBusyRef: React.MutableRefObject<boolean>;
  setAiSizeMode: React.Dispatch<React.SetStateAction<AiSizeMode>>;
  setWidgetTip: React.Dispatch<React.SetStateAction<string | null>>;
  hasMedia: boolean;
  isPlaying: boolean;
  settingsMusicCompactNotch: boolean;
  tourActive: boolean;
  tourStep: number;
  tourDone: Set<string>;
  dockEnabled: boolean;
  setTourStep: React.Dispatch<React.SetStateAction<number>>;
  closeTour: () => void;
  openSettingsWindow: () => void;
  agentActivity: AgentActivity | null;
  agentSessions: AgentActivity[];
  setAgentSessions: React.Dispatch<React.SetStateAction<AgentActivity[]>>;
  setSelectedAgentSessionId: React.Dispatch<React.SetStateAction<string | null>>;
  setUserPickedAgentSession: React.Dispatch<React.SetStateAction<boolean>>;
  agentPicks: { id: number; choices: number[] };
  setAgentPicks: React.Dispatch<React.SetStateAction<{ id: number; choices: number[] }>>;
  setAgentPanelHeight: React.Dispatch<React.SetStateAction<number | null>>;
  productivityEnabled: boolean;
  isCalendarMode: boolean;
  settingsCalendarEnabled: boolean;
  showClockColumn: boolean;
  caldav: ReturnType<typeof useCaldav>;
  timeFormat24h: boolean;
  settingsLegacyMode: boolean;
  setCalendarHeight: React.Dispatch<React.SetStateAction<number>>;
  settingsTimerEnabled: boolean;
  settingsStopwatchEnabled: boolean;
  timerSeconds: number;
  isTimerRunning: boolean;
  formatTimerTime: (s: number) => string;
  startTimerSeconds: (s: number) => void;
  toggleTimer: () => void;
  resetTimer: () => void;
  stopwatch: ReturnType<typeof useStopwatch>;
}

export function NotchSecondaryPanels({
  fernMode,
  setFernMode,
  setIsHovered,
  pillHeight,
  shelf,
  shelfDrag,
  shelfCollapseTimer,
  deferShelfCollapse,
  aiFocusToken,
  aiInputFocusedRef,
  aiBusyRef,
  setAiSizeMode,
  setWidgetTip,
  hasMedia,
  isPlaying,
  settingsMusicCompactNotch,
  tourActive,
  tourStep,
  tourDone,
  dockEnabled,
  setTourStep,
  closeTour,
  openSettingsWindow,
  agentActivity,
  agentSessions,
  setAgentSessions,
  setSelectedAgentSessionId,
  setUserPickedAgentSession,
  agentPicks,
  setAgentPicks,
  setAgentPanelHeight,
  productivityEnabled,
  isCalendarMode,
  settingsCalendarEnabled,
  showClockColumn,
  caldav,
  timeFormat24h,
  settingsLegacyMode,
  setCalendarHeight,
  settingsTimerEnabled,
  settingsStopwatchEnabled,
  timerSeconds,
  isTimerRunning,
  formatTimerTime,
  startTimerSeconds,
  toggleTimer,
  resetTimer,
  stopwatch,
}: NotchSecondaryPanelsProps) {
  return (
    <>
      <AnimatePresence>
        {fernMode === 'shelf' && (
          <motion.div
            key="shelf"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={PANEL_EXIT}
            transition={PANEL_ENTER_TRANSITION}
          >
            <NotchShelf
              items={shelf.items}
              onReorder={shelf.reorder}
              onRemove={shelf.remove}
              onClear={shelf.clear}
              onDragOutStart={() => {
                clearTimeout(shelfCollapseTimer.current);
                shelfDrag.current.active = true;
              }}
              onDragOutEnd={() => {
                shelfDrag.current = { active: false, until: Date.now() + 2500 };
                deferShelfCollapse();
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {fernMode === 'ai' && (
          <motion.div
            key="ai-chat"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={PANEL_EXIT}
            transition={AI_PANEL_ENTER_TRANSITION}
            style={{
              position: 'absolute',
              top: 36,
              left: 0,
              width: '100%',
              height: Math.max(0, pillHeight - 36),
              zIndex: 2,
              willChange: 'opacity',
            }}
          >
            <NotchAiChat
              autoFocusToken={aiFocusToken}
              onFocusChange={(focused) => {
                aiInputFocusedRef.current = focused;
              }}
              onBusyChange={(busy) => {
                aiBusyRef.current = busy;
              }}
              onSizeModeChange={setAiSizeMode}
              onTooltip={setWidgetTip}
              onEscape={() => {
                aiInputFocusedRef.current = false;
                setWidgetTip(null);
                setIsHovered(false);
                const targetMode =
                  hasMedia && isPlaying && settingsMusicCompactNotch ? 'music' : 'status';
                setFernMode(targetMode);
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {tourActive && (
          <motion.div
            key="tour"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
          >
            <NotchTour
              step={tourStep}
              done={tourDone.has(TOUR_STEPS[tourStep]?.key ?? '')}
              dockEnabled={dockEnabled}
              onStep={setTourStep}
              onClose={closeTour}
              onAction={(id) => {
                if (id === 'control-center') setFernMode('command-center');
                else openSettingsWindow();
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {fernMode === 'agent' && agentActivity && (
          <motion.div
            key="agent-panel"
            className="agent-panel"
            onClick={(e) => e.stopPropagation()}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={{ duration: 0.18, delay: 0.22 }}
          >
            <AgentPanel
              activity={agentActivity}
              sessions={agentSessions}
              onSelectSession={(sid) => {
                setUserPickedAgentSession(true);
                setSelectedAgentSessionId(sid);
              }}
              picks={agentPicks.id === agentActivity.ask?.id ? agentPicks.choices : []}
              onPick={(choices) => setAgentPicks({ id: agentActivity.ask?.id ?? 0, choices })}
              onOpen={() => {
                if (agentActivity.window) {
                  invoke('focus_agent_window', { window: agentActivity.window }).catch(() => {});
                }
              }}
              onDismiss={() => {
                const targetSid = agentActivity.session_id ?? null;
                invoke('agent_dismiss', { sessionId: targetSid }).catch(() => {});
                const remaining = targetSid
                  ? agentSessions.filter((s, i) => agentSessionKey(s, i) !== targetSid)
                  : [];
                setAgentSessions(remaining);
                if (remaining.length === 0) {
                  setSelectedAgentSessionId(null);
                  setFernMode('status');
                } else {
                  setSelectedAgentSessionId(agentSessionKey(remaining[0], 0));
                }
              }}
              onAnswer={(allow, choices) => {
                if (agentActivity.ask) {
                  invoke('agent_answer', {
                    id: agentActivity.ask.id,
                    allow,
                    choices,
                  }).catch(() => {});
                }
                const targetSid = agentActivity.session_id;
                const updated = agentSessions.map((s) =>
                  s.session_id === targetSid
                    ? { ...s, state: 'working' as const, ask: undefined }
                    : s,
                );
                setAgentSessions(updated);
                const nextAsk = updated.find((s) => Boolean(s.ask));
                if (nextAsk?.session_id) {
                  setSelectedAgentSessionId(nextAsk.session_id);
                } else {
                  setFernMode('status');
                }
              }}
              onContentHeight={setAgentPanelHeight}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Calendar & Timer Split View */}
      <AnimatePresence>
        {productivityEnabled && isCalendarMode && (
          <motion.div
            key="calendar-timer"
            className="calendar-timer-content split-view"
            onClick={(e) => e.stopPropagation()} /* Block mode switches when clicking inside */
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={PANEL_EXIT}
            transition={PANEL_ENTER_TRANSITION}
          >
            {settingsCalendarEnabled && (
              <div className="calendar-column">
                <NotchCalendar
                  caldav={caldav}
                  hour12={!timeFormat24h}
                  onContentHeight={setCalendarHeight}
                  onTooltip={settingsLegacyMode ? undefined : setWidgetTip}
                />
              </div>
            )}

            {showClockColumn && (
              <NotchClock
                timerEnabled={settingsTimerEnabled}
                stopwatchEnabled={settingsStopwatchEnabled}
                solo={!settingsCalendarEnabled}
                timerSeconds={timerSeconds}
                isTimerRunning={isTimerRunning}
                formatTimerTime={formatTimerTime}
                onStartTimer={startTimerSeconds}
                onToggleTimer={toggleTimer}
                onResetTimer={resetTimer}
                stopwatch={stopwatch}
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
