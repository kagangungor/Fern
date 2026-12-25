import { SettingGroup } from "../SettingGroup";
import { SettingRow } from "../SettingRow";
import { START_MENU_ITEMS } from "../../dock/startMenu";
import { useT } from "../../i18n";
import { DefaultAppRow } from "./DefaultAppRow";
import type { AppChoice } from "./defaultApps";

export interface DockMenuSubTabProps {
  dockMenuTasks: boolean;
  toggleDockMenuTasks: () => void;
  dockMenuRecent: boolean;
  toggleDockMenuRecent: () => void;
  dockShowEndTask: boolean;
  toggleDockShowEndTask: () => void;
  dockNativeMenu: boolean;
  toggleDockNativeMenu: () => void;
  resetDockMenuDefaults: () => void;
  dockMenuItems: string[];
  toggleDockMenuItem: (id: string) => void;
  dockStartMenuItems: string[];
  toggleDockStartMenuItem: (id: string) => void;
  fileManager: string;
  changeFileManager: (value: string) => void;
  terminalApp: string;
  changeTerminalApp: (value: string) => void;
  defaultAppChoices: { file_managers: AppChoice[]; terminals: AppChoice[] };
  hiddenApps: string[];
  handleUnhideApp: (id: string) => void;
}

export function DockMenuSubTab({
  dockMenuTasks,
  toggleDockMenuTasks,
  dockMenuRecent,
  toggleDockMenuRecent,
  dockShowEndTask,
  toggleDockShowEndTask,
  dockNativeMenu,
  toggleDockNativeMenu,
  resetDockMenuDefaults,
  dockMenuItems,
  toggleDockMenuItem,
  dockStartMenuItems,
  toggleDockStartMenuItem,
  fileManager,
  changeFileManager,
  terminalApp,
  changeTerminalApp,
  defaultAppChoices,
  hiddenApps,
  handleUnhideApp,
}: DockMenuSubTabProps) {
  const t = useT();

  return (
    <>
      <SettingGroup id="dock-menu-items" title={t("dock.section.menuItems")}>
        <SettingRow label={t("dock.menuTasks")} desc={t("dock.menuTasks.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockMenuTasks} onChange={toggleDockMenuTasks} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dock.menuRecent")} desc={t("dock.menuRecent.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockMenuRecent} onChange={toggleDockMenuRecent} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dock.showEndTask")} desc={t("dock.showEndTask.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockShowEndTask} onChange={toggleDockShowEndTask} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dock.nativeMenu")} desc={t("dock.nativeMenu.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockNativeMenu} onChange={toggleDockNativeMenu} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("cc.dockMode")} desc={t("dock.menuItems.dockmode.desc")}>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={dockMenuItems.includes("dockmode")}
              onChange={() => toggleDockMenuItem("dockmode")}
            />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dockmenu.openCalendar")} desc={t("dock.menuItems.calendar.desc")}>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={dockMenuItems.includes("calendar")}
              onChange={() => toggleDockMenuItem("calendar")}
            />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dockmenu.openSettings")} desc={t("dock.menuItems.settings.desc")}>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={dockMenuItems.includes("settings")}
              onChange={() => toggleDockMenuItem("settings")}
            />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dockmenu.taskManager")} desc={t("dock.menuItems.taskmgr.desc")}>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={dockMenuItems.includes("taskmgr")}
              onChange={() => toggleDockMenuItem("taskmgr")}
            />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("general.restart")} desc={t("dock.menuItems.restart.desc")}>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={dockMenuItems.includes("restart")}
              onChange={() => toggleDockMenuItem("restart")}
            />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dockmenu.clearIconCache")} desc={t("dock.menuItems.clearicons.desc")}>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={dockMenuItems.includes("clearicons")}
              onChange={() => toggleDockMenuItem("clearicons")}
            />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("general.quit")} desc={t("dock.menuItems.quit.desc")}>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={dockMenuItems.includes("quit")}
              onChange={() => toggleDockMenuItem("quit")}
            />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dock.menuItems.reset")} desc={t("dock.menuItems.reset.desc")} divider={false}>
          <button type="button" className="settings-btn" onClick={resetDockMenuDefaults}>
            {t("dock.menuItems.resetBtn")}
          </button>
        </SettingRow>
      </SettingGroup>

      <SettingGroup id="dock-start-menu-items" title={t("dock.section.startMenuItems")}>
        {START_MENU_ITEMS.map(({ id, labelKey, group }, i) => (
          <SettingRow
            key={id}
            label={t(labelKey)}
            desc={
              group === "tools" ? t("dock.startMenu.inTools") : group === "power" ? t("dock.startMenu.power.desc") : undefined
            }
            divider={i < START_MENU_ITEMS.length - 1}
          >
            <label className="toggle-switch">
              <input
                type="checkbox"
                checked={dockStartMenuItems.includes(id)}
                onChange={() => toggleDockStartMenuItem(id)}
              />
              <span className="slider"></span>
            </label>
          </SettingRow>
        ))}
      </SettingGroup>

      <SettingGroup id="dock-default-apps" title={t("dock.section.defaultApps")}>
        <DefaultAppRow
          label={t("dock.fileManager")}
          desc={t("dock.fileManager.desc")}
          defaultLabel={t("dock.fileManager.default")}
          value={fileManager}
          choices={defaultAppChoices.file_managers}
          onChange={changeFileManager}
        />
        <DefaultAppRow
          label={t("dock.terminal")}
          desc={t("dock.terminal.desc")}
          defaultLabel={t("dock.terminal.default")}
          value={terminalApp}
          choices={defaultAppChoices.terminals}
          onChange={changeTerminalApp}
          divider={false}
        />
      </SettingGroup>

      <SettingGroup id="dock-hidden-apps" title={t("dock.hiddenApps")}>
        <div
          className="setting-item no-icon"
          style={{
            flexDirection: "column",
            alignItems: "flex-start",
            gap: "12px",
            width: "100%",
            boxSizing: "border-box",
          }}
        >
          <div className="setting-info" style={{ marginRight: 0 }}>
            <span className="setting-label">{t("dock.hiddenApps")}</span>
            <span className="setting-desc">{t("dock.hiddenApps.desc")}</span>
          </div>
          {hiddenApps.length === 0 ? (
            <div
              style={{
                color: "var(--fern-text-muted, rgba(255,255,255,0.4))",
                fontSize: "13px",
                boxSizing: "border-box",
              }}
            >
              {t("dock.hiddenApps.none")}
            </div>
          ) : (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "8px",
                width: "100%",
                boxSizing: "border-box",
              }}
            >
              {hiddenApps.map((appId) => (
                <div
                  key={appId}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    background: "var(--fern-group-bg, rgba(255,255,255,0.05))",
                    border: "1px solid var(--fern-border, rgba(255,255,255,0.06))",
                    padding: "8px 12px",
                    borderRadius: "8px",
                    boxSizing: "border-box",
                  }}
                >
                  <span style={{ fontSize: "13px", color: "var(--fern-text, #fff)" }}>
                    {appId.split(/[\/\\]/).pop()}
                  </span>
                  <button
                    type="button"
                    className="settings-btn"
                    onClick={() => handleUnhideApp(appId)}
                  >
                    {t("dock.hiddenApps.unhide")}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </SettingGroup>
    </>
  );
}
