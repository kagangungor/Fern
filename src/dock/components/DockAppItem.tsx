import { Volume1, Volume2, VolumeX } from 'lucide-react';
import { AnimatePresence, motion, Reorder } from 'framer-motion';
import { appAttention, appUnreadCount } from '../../attention';
import { DockPreviewTooltip } from '../DockPreviewTooltip';
import { AttentionBadge, WindowDots } from '../icons';
import { itemKey } from '../identity';
import type { VolumeHudState } from '../hooks/useAppVolumeScroll';
import type { PreviewData } from '../hooks/useDockPreviewAndMedia';
import type { AppInfo } from '../types';

export const DOCK_SPRING = { type: 'spring' as const, stiffness: 350, damping: 30 };
const ITEM_ENTRY_TRANSITION = {
  opacity: { duration: 0.15 },
  scale: DOCK_SPRING,
};
const ITEM_INITIAL = { opacity: 0, scale: 0.8 };
const ITEM_ANIMATE = { opacity: 1, scale: 1 };
const ITEM_EXIT = { opacity: 0, scale: 0.8, transition: { duration: 0.15 } };

export const DOCK_ICON_VARIANTS = {
  idle: { y: 0, scale: 1 },
  hover: { y: -5, scale: 1.1 },
  drag: { y: -10, scale: 1.1, opacity: 0.8 },
  tap: { scale: 0.95 },
};

interface DockAppItemProps {
  app: AppInfo;
  isDragging: boolean;
  hoveredApp: string | null;
  pressedApp: string | null;
  dragHoveringApp: string | null;
  hasContextMenu: boolean;
  dockPreviewEnabled: boolean;
  dockAttentionEnabled: boolean;
  attentionHwnds: number[];
  windowIndicator: string;
  scale: number;
  activeVolumeKey: string | null;
  volumeHud?: VolumeHudState;
  previewData: PreviewData | null;
  isPreviewHoveredRef: React.MutableRefObject<boolean>;
  isTrayOnly: boolean;
  displayName: string;
  renderAppIcon: (app: AppInfo) => React.ReactNode;
  renderPreviewMedia: (app: AppInfo) => React.ReactNode;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: (e: React.DragEvent, app: AppInfo) => void;
  onDragLeave: (e: React.DragEvent, app: AppInfo) => void;
  onDrop: (e: React.DragEvent) => void;
  onSecondaryDown: (app: AppInfo) => void;
  onContextMenu: (e: React.MouseEvent, app: AppInfo) => void;
  onAuxClick: (e: React.MouseEvent, app: AppInfo) => void;
  onWheel: (e: React.WheelEvent, app: AppInfo) => void;
  onClick: (app: AppInfo) => void;
  onHoverChange: (key: string | null) => void;
  onPressChange: (key: string | null) => void;
  onClosePreview: (e: React.MouseEvent, hwnd: number) => void;
  onSelectPreview: (hwnd: number) => void;
}

export function DockAppItem({
  app,
  isDragging,
  hoveredApp,
  pressedApp,
  dragHoveringApp,
  hasContextMenu,
  dockPreviewEnabled,
  dockAttentionEnabled,
  attentionHwnds,
  windowIndicator,
  scale,
  activeVolumeKey,
  volumeHud,
  previewData,
  isPreviewHoveredRef,
  isTrayOnly,
  displayName,
  renderAppIcon,
  renderPreviewMedia,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
  onSecondaryDown,
  onContextMenu,
  onAuxClick,
  onWheel,
  onClick,
  onHoverChange,
  onPressChange,
  onClosePreview,
  onSelectPreview,
}: DockAppItemProps) {
  const key = itemKey(app);

  // Where the readout sits in the window, for the wallpaper copy behind it (see surfaces.css). Its opening
  // animation only moves it up and scales it around its centre, so neither is measured.
  const placeVolumeHud = (el: HTMLDivElement | null) => {
    const item = el?.offsetParent;
    if (!el || !item) return;
    const rect = el.getBoundingClientRect();
    const x = (rect.left + rect.width / 2) / scale - el.offsetWidth / 2;
    const y = item.getBoundingClientRect().top / scale + el.offsetTop;
    el.style.setProperty('--menu-x', `${x}px`);
    el.style.setProperty('--menu-y', `${y}px`);
  };

  return (
    <Reorder.Item
      as="div"
      value={key}
      layout="position"
      transition={isDragging ? { duration: 0 } : DOCK_SPRING}
      style={{ position: 'relative', flexShrink: 0 }}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={(e) => onDragOver(e, app)}
      onDragLeave={(e) => onDragLeave(e, app)}
      onDrop={onDrop}
      onContextMenu={(e) => onContextMenu(e, app)}
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault();
        if (e.button === 2) onSecondaryDown(app);
      }}
      onAuxClick={(e) => onAuxClick(e, app)}
      onWheel={(e) => onWheel(e, app)}
      onClick={(e) => {
        e.stopPropagation();
        if (!isDragging) onClick(app);
      }}
    >
      <motion.div
        className={`dock-icon-wrapper ${dragHoveringApp === key ? 'dock-icon-drag-hover' : ''}`}
        initial={ITEM_INITIAL}
        animate={ITEM_ANIMATE}
        exit={ITEM_EXIT}
        transition={ITEM_ENTRY_TRANSITION}
        onMouseEnter={() => {
          if (!hasContextMenu) onHoverChange(key);
        }}
        onMouseLeave={() => {
          if (!isPreviewHoveredRef.current) {
            onHoverChange(null);
            onPressChange(null);
          }
        }}
      >
        <AnimatePresence>
          {volumeHud?.visible && (
            <motion.div
              ref={placeVolumeHud}
              className="dock-app-volume-hud"
              initial={{ opacity: 0, y: 6, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 3, scale: 0.97, transition: { duration: 0.1, ease: 'easeIn' } }}
              transition={{ duration: 0.14, ease: [0.23, 1, 0.32, 1] }}
            >
              <div className="dock-app-volume-hud-header">
                {volumeHud.muted || volumeHud.currentVol === 0 ? (
                  <VolumeX
                    size={13}
                    strokeWidth={2.1}
                    aria-hidden="true"
                    className="dock-app-volume-hud-icon muted"
                  />
                ) : volumeHud.currentVol < 0.5 ? (
                  <Volume1
                    size={13}
                    strokeWidth={2.1}
                    aria-hidden="true"
                    className="dock-app-volume-hud-icon"
                  />
                ) : (
                  <Volume2
                    size={13}
                    strokeWidth={2.1}
                    aria-hidden="true"
                    className="dock-app-volume-hud-icon"
                  />
                )}
                <span className="dock-app-volume-hud-pct">
                  {Math.round(volumeHud.currentVol * 100)}%
                </span>
              </div>
              <div className="dock-app-volume-hud-track">
                <div
                  className={`dock-app-volume-hud-fill ${volumeHud.muted ? 'muted' : ''}`}
                  style={{ width: `${Math.round(volumeHud.currentVol * 100)}%` }}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {!activeVolumeKey &&
            dockPreviewEnabled &&
            !hasContextMenu &&
            previewData &&
            previewData.id === key &&
            hoveredApp === key && (
              <DockPreviewTooltip
                app={app}
                previews={previewData.previews}
                capturePending={previewData.capturePending}
                zoom={scale}
                onClosePreview={onClosePreview}
                onSelectPreview={onSelectPreview}
                renderMedia={renderAppIcon}
                renderPreviewMedia={renderPreviewMedia}
                onMouseEnter={() => {
                  isPreviewHoveredRef.current = true;
                }}
                onMouseLeave={() => {
                  isPreviewHoveredRef.current = false;
                  onHoverChange(null);
                  onPressChange(null);
                }}
              />
            )}
        </AnimatePresence>

        {/* Fallback to text tooltip if previews are disabled, app isn't running, or preview failed to load */}
        {!hasContextMenu &&
          (!dockPreviewEnabled || (dockPreviewEnabled && hoveredApp === key && !previewData)) &&
          !volumeHud?.visible && <div className="tooltip">{displayName}</div>}

        <motion.div
          className="dock-icon"
          variants={DOCK_ICON_VARIANTS}
          animate={
            pressedApp === key ? 'tap' : hoveredApp === key && !isDragging ? 'hover' : 'idle'
          }
          whileDrag="drag"
          onPointerDown={() => onPressChange(key)}
          onPointerUp={() => onPressChange(null)}
          onPointerCancel={() => onPressChange(null)}
        >
          {renderAppIcon(app)}
          {dockAttentionEnabled && (
            <AttentionBadge
              count={appUnreadCount(app)}
              isFlashing={appAttention(app, attentionHwnds)}
            />
          )}
        </motion.div>

        {app.is_running ? (
          <WindowDots count={app.all_hwnds?.length ?? 1} mode={windowIndicator} />
        ) : isTrayOnly ? (
          <div className="window-dots">
            <span className="window-dot tray-only" />
          </div>
        ) : null}
      </motion.div>
    </Reorder.Item>
  );
}
