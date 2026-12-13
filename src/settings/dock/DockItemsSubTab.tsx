import { SettingGroup } from "../SettingGroup";
import { SettingRow } from "../SettingRow";
import { Dropdown } from "../Dropdown";
import { useT } from "../../i18n";

export interface DriveInfo {
  letter: string;
  label: string;
  removable: boolean;
}

export interface DockItemsSubTabProps {
  dockAttentionEnabled: boolean;
  toggleDockAttention: () => void;
  dockSearchEnabled: boolean;
  toggleDockSearch: () => void;
  dockSearchLauncher: string;
  setDockSearchLauncherValue: (val: string) => void;
  dockCalendarEnabled: boolean;
  toggleDockCalendar: () => void;
  dockTray: boolean;
  toggleDockTray: () => void;
  dockTaskView: boolean;
  toggleDockTaskView: () => void;
  dockShowDesktop: boolean;
  toggleDockShowDesktop: () => void;
  dockRecycle: boolean;
  toggleDockRecycle: () => void;
  drives: DriveInfo[];
  dockDrives: string[];
  toggleDockDrive: (letter: string) => void;
}

export function DockItemsSubTab({
  dockAttentionEnabled,
  toggleDockAttention,
  dockSearchEnabled,
  toggleDockSearch,
  dockSearchLauncher,
  setDockSearchLauncherValue,
  dockCalendarEnabled,
  toggleDockCalendar,
  dockTray,
  toggleDockTray,
  dockTaskView,
  toggleDockTaskView,
  dockShowDesktop,
  toggleDockShowDesktop,
  dockRecycle,
  toggleDockRecycle,
  drives,
  dockDrives,
  toggleDockDrive,
}: DockItemsSubTabProps) {
  const t = useT();

  return (
    <>
      <SettingGroup id="dock-shortcuts" title={t("dock.section.shortcuts")}>
        <SettingRow label={t("dock.attentionDots")} desc={t("dock.attentionDots.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockAttentionEnabled} onChange={toggleDockAttention} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dock.search")} desc={t("dock.search.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockSearchEnabled} onChange={toggleDockSearch} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        {dockSearchEnabled && (
          <SettingRow label={t("dock.searchLauncher")} desc={t("dock.searchLauncher.desc")} nested>
            <Dropdown
              value={dockSearchLauncher}
              onChange={setDockSearchLauncherValue}
              options={[
                { value: "fern", label: t("dock.searchLauncher.fern") },
                { value: "windows", label: "Windows (Win + S)" },
                { value: "powertoys", label: `PowerToys Run (${t("dock.searchLauncher.altSpace")})` },
                { value: "raycast", label: `Raycast (${t("dock.searchLauncher.altSpace")})` },
                { value: "flow", label: `Flow Launcher (${t("dock.searchLauncher.altSpace")})` },
                { value: "everything", label: "Everything" },
                { value: "listary", label: "Listary" },
              ]}
            />
          </SettingRow>
        )}

        <SettingRow label={t("dock.calendar")} desc={t("dock.calendar.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockCalendarEnabled} onChange={toggleDockCalendar} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dock.tray")} desc={t("dock.tray.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockTray} onChange={toggleDockTray} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dock.taskView")} desc={t("dock.taskView.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockTaskView} onChange={toggleDockTaskView} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dock.showDesktop")} desc={t("dock.showDesktop.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockShowDesktop} onChange={toggleDockShowDesktop} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dock.recycleBin")} desc={t("dock.recycleBin.desc")} divider={false}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockRecycle} onChange={toggleDockRecycle} />
            <span className="slider"></span>
          </label>
        </SettingRow>
      </SettingGroup>

      {drives.length > 0 && (
        <SettingGroup id="dock-drives" title={t("settings.group.drives")}>
          {drives.map((d, idx) => (
            <SettingRow
              key={d.letter}
              label={t("dock.drive", { letter: d.letter })}
              desc={
                d.label
                  ? `${d.label}${d.removable ? ` (${t("dock.drive.removableSuffix")})` : ""}`
                  : d.removable
                    ? t("dock.drive.removable")
                    : t("dock.drive.local")
              }
              divider={idx < drives.length - 1}
            >
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={dockDrives.includes(d.letter)}
                  onChange={() => toggleDockDrive(d.letter)}
                />
                <span className="slider"></span>
              </label>
            </SettingRow>
          ))}
        </SettingGroup>
      )}
    </>
  );
}
