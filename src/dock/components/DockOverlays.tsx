import { AnimatePresence, motion } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { AddAppPopup } from '../AddAppPopup';
import { DockContextMenu, type ContextMenuState, type MenuRect } from '../DockContextMenu';
import { isBrowserHost, itemKey } from '../identity';
import type { JumpSection } from '../jumpList';
import { RenamePopup } from '../RenamePopup';
import type { AppInfo, RecycleBinStatus } from '../types';

interface DockOverlaysProps {
  contextMenu: ContextMenuState | null;
  scale: number;
  dockMode: string;
  menuItems: string[];
  startMenuItems: string[];
  jumpList: JumpSection[];
  showEndTask: boolean;
  nativeMenuEnabled: boolean;
  customIcons: Record<string, string>;
  recycleStatus: RecycleBinStatus | null;
  renameApp: AppInfo | null;
  showAddPopup: boolean;
  dockNames: Record<string, string>;
  popupBottom: number;
  popupRef: React.RefObject<HTMLDivElement | null>;
  activeApps: AppInfo[];
  pinnedApps: AppInfo[];
  isPickingProgramRef: React.MutableRefObject<boolean>;
  iconPickerTargetRef: React.MutableRefObject<string | null>;
  toast: string | null;
  isTrayOnly: (app: AppInfo) => boolean;
  displayName: (app: AppInfo) => string;
  renderAppIcon: (app: AppInfo) => React.ReactNode;
  onCloseMenu: () => void;
  onMenuRectChange: (rect: MenuRect | null) => void;
  onOpenApp: (app: AppInfo) => void;
  onNewInstance: (app: AppInfo) => void;
  onRunAsAdmin: (app: AppInfo) => void;
  onOpenFileLocation: (app: AppInfo) => void;
  onTogglePin: (app: AppInfo) => void;
  onHideApp: (app: AppInfo) => void;
  onStartRenameApp: (app: AppInfo) => void;
  onResetIcon: (app: AppInfo) => void;
  onOpenNativeMenu: (app: AppInfo, anchor?: { x: number; y: number }) => void;
  onOpenAddPopup: () => void;
  onChangeDockMode: (mode: 'fixed' | 'smart' | 'peek') => void;
  onClearIconCache: () => void;
  onRefreshRecycleStatus: () => void;
  onRefreshDriveDetails: () => void;
  onIconFileSelect: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onSaveName: (app: AppInfo, name: string) => void;
  onCloseRename: () => void;
  onClosePopup: () => void;
}

export function DockOverlays({
  contextMenu,
  scale,
  dockMode,
  menuItems,
  startMenuItems,
  jumpList,
  showEndTask,
  nativeMenuEnabled,
  customIcons,
  recycleStatus,
  renameApp,
  showAddPopup,
  dockNames,
  popupBottom,
  popupRef,
  activeApps,
  pinnedApps,
  isPickingProgramRef,
  iconPickerTargetRef,
  toast,
  isTrayOnly,
  displayName,
  renderAppIcon,
  onCloseMenu,
  onMenuRectChange,
  onOpenApp,
  onNewInstance,
  onRunAsAdmin,
  onOpenFileLocation,
  onTogglePin,
  onHideApp,
  onStartRenameApp,
  onResetIcon,
  onOpenNativeMenu,
  onOpenAddPopup,
  onChangeDockMode,
  onClearIconCache,
  onRefreshRecycleStatus,
  onRefreshDriveDetails,
  onIconFileSelect,
  onSaveName,
  onCloseRename,
  onClosePopup,
}: DockOverlaysProps) {
  return (
    <>
      <AnimatePresence>
        {contextMenu && (
          <DockContextMenu
            key={`${contextMenu.extraKind ?? contextMenu.app?.path ?? 'empty'}-${contextMenu.driveLetter ?? ''}`}
            contextMenu={contextMenu}
            scale={scale}
            dockMode={dockMode}
            menuItems={menuItems}
            startMenuItems={startMenuItems}
            jumpList={jumpList}
            showEndTask={showEndTask}
            nativeMenuEnabled={nativeMenuEnabled}
            hasCustomIcon={Boolean(
              contextMenu.app &&
                customIcons[
                  isBrowserHost(contextMenu.app.path)
                    ? `${contextMenu.app.path}:${contextMenu.app.name.toLowerCase()}`
                    : contextMenu.app.path
                ],
            )}
            isTrayOnlyApp={Boolean(contextMenu.app && isTrayOnly(contextMenu.app))}
            appDisplayName={contextMenu.app ? displayName(contextMenu.app) : ''}
            appIcon={
              contextMenu.app && contextMenu.app.path !== 'start'
                ? renderAppIcon(contextMenu.app)
                : undefined
            }
            recycleIsEmpty={Boolean(recycleStatus?.is_empty)}
            onClose={onCloseMenu}
            onMenuRectChange={onMenuRectChange}
            onOpenApp={onOpenApp}
            onNewInstance={onNewInstance}
            onRunAsAdmin={onRunAsAdmin}
            onOpenFileLocation={onOpenFileLocation}
            onTogglePin={onTogglePin}
            onHideApp={onHideApp}
            onRenameApp={onStartRenameApp}
            onChangeIcon={(app) => {
              const isHost = isBrowserHost(app.path);
              const ck = isHost ? `${app.path}:${app.name.toLowerCase()}` : app.path;
              iconPickerTargetRef.current = ck;
              onCloseMenu();
              setTimeout(() => {
                document.getElementById('icon-file-input')?.click();
              }, 50);
            }}
            onResetIcon={onResetIcon}
            onOpenNativeMenu={onOpenNativeMenu}
            onOpenTrayMenu={async (app) => {
              const name = app.name;
              onCloseMenu();
              await invoke('trigger_tray_app', { name, contextMenu: true });
            }}
            onCloseWindow={async (app) => {
              if (app.hwnd) {
                await invoke('close_app', {
                  hwnd: app.hwnd,
                  allHwnds: app.all_hwnds?.map(([h]) => h) ?? null,
                });
                onCloseMenu();
              }
            }}
            onEndTask={async (app) => {
              if (app.hwnd) {
                await invoke('end_task', {
                  hwnd: app.hwnd,
                  allHwnds: app.all_hwnds?.map(([h]) => h) ?? null,
                });
                onCloseMenu();
              }
            }}
            onOpenAddPopup={onOpenAddPopup}
            onChangeDockMode={onChangeDockMode}
            onOpenCalendar={() => {
              invoke('open_calendar_window').catch(() => {});
            }}
            onOpenSettings={() => {
              invoke('open_settings_window').catch(() => {});
            }}
            onOpenTaskManager={() => {
              invoke('open_app', { appName: 'taskmgr' }).catch(() => {});
            }}
            onOpenStartTool={(id) => {
              invoke('open_start_tool', { id }).catch(() => {});
            }}
            onOpenJumpItem={(app, item) => {
              invoke('open_jump_item', {
                target: item.target,
                path: app.path,
                args: app.args ?? null,
                hwnd: app.hwnd ?? null,
              }).catch(() => {});
            }}
            onPowerAction={(action) => {
              invoke('system_power_action', { action }).catch(() => {});
            }}
            onRestartFern={() => {
              invoke('restart_fern').catch(() => {});
            }}
            onClearIconCache={onClearIconCache}
            onQuitFern={() => {
              invoke('quit_fern').catch(() => {});
            }}
            onOpenRecycle={() => {
              invoke('open_dock_extra', { target: 'recycle' }).catch(() => {});
            }}
            onEmptyRecycle={() => {
              invoke('empty_recycle_bin', { confirm: true })
                .then(() => onRefreshRecycleStatus())
                .catch(() => {});
            }}
            onOpenDrive={(letter) => {
              invoke('open_dock_extra', { target: letter }).catch(() => {});
            }}
            onEjectDrive={(letter) => {
              invoke('eject_drive', { letter })
                .then(() => onRefreshDriveDetails())
                .catch((err) => console.error('Failed to eject drive:', err));
            }}
          />
        )}
      </AnimatePresence>

      <input
        id="icon-file-input"
        type="file"
        accept=".png,.ico,.jpg,.jpeg,.svg,.bmp"
        style={{ display: 'none' }}
        onChange={onIconFileSelect}
      />

      <AnimatePresence>
        {renameApp && (
          <RenamePopup
            key={itemKey(renameApp)}
            containerRef={popupRef}
            app={renameApp}
            current={dockNames[itemKey(renameApp)] ?? ''}
            scale={scale}
            bottom={popupBottom}
            onSave={(name) => onSaveName(renameApp, name)}
            onClose={onCloseRename}
          />
        )}
        {showAddPopup && (
          <AddAppPopup
            containerRef={popupRef}
            onClose={onClosePopup}
            onAdd={(app: AppInfo) => {
              onTogglePin(app);
              onClosePopup();
            }}
            scale={scale}
            runningApps={activeApps}
            pinned={pinnedApps}
            bottom={popupBottom}
            isPickingProgramRef={isPickingProgramRef}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.div
            className="dock-toast"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.2 }}
            style={{ zoom: scale }}
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
