import type { ComponentType } from "react";
import { SlidersHorizontal, Activity, Music, CalendarDays, Inbox, Sparkles, Circle } from "lucide-react";
import { DEFAULT_PANEL_ORDER, type CcLayout, type PanelId } from "../../panelOrder";
import { ControlCenterConfig } from "../../components/ControlCenterConfig";
import { OrderList } from "../OrderList";
import { SettingRow } from "../SettingRow";
import { SettingGroup } from "../SettingGroup";
import { Dropdown } from "../Dropdown";
import { useT } from "../../i18n";

const PANEL_ICONS: Record<string, ComponentType<{ size?: number; strokeWidth?: number }>> = {
  "command-center": SlidersHorizontal,
  status: Activity,
  music: Music,
  calendar: CalendarDays,
  shelf: Inbox,
  ai: Sparkles,
};

export interface NotchPanelsSubTabProps {
  panelScrollDirection: string;
  changePanelScrollDirection: (direction: string) => void;
  rememberMode: boolean;
  toggleRememberMode: () => void;
  panelShelf: boolean;
  togglePanelShelf: () => void;
  shelfPersist: boolean;
  toggleShelfPersist: () => void;
  shelfKeepOpen: boolean;
  toggleShelfKeepOpen: () => void;
  panelControlCenter: boolean;
  togglePanelControlCenter: () => void;
  panelStatus: boolean;
  togglePanelStatus: () => void;
  panelAi: boolean;
  togglePanelAi: () => void;
  musicModeEnabled: boolean;
  toggleMusicMode: () => void;
  calendarEnabled: boolean;
  toggleCalendar: () => void;
  panelOrder: PanelId[] | null;
  reorderPanels: (order: PanelId[]) => void;
  resetPanelOrder: () => void;
  ccLayout: CcLayout;
  changeCcLayout: (next: CcLayout) => void;
  resetCcLayout: () => void;
}

export function NotchPanelsSubTab({
  panelScrollDirection,
  changePanelScrollDirection,
  rememberMode,
  toggleRememberMode,
  panelShelf,
  togglePanelShelf,
  shelfPersist,
  toggleShelfPersist,
  shelfKeepOpen,
  toggleShelfKeepOpen,
  panelControlCenter,
  togglePanelControlCenter,
  panelStatus,
  togglePanelStatus,
  panelAi,
  togglePanelAi,
  musicModeEnabled,
  toggleMusicMode,
  calendarEnabled,
  toggleCalendar,
  panelOrder,
  reorderPanels,
  resetPanelOrder,
  ccLayout,
  changeCcLayout,
  resetCcLayout,
}: NotchPanelsSubTabProps) {
  const t = useT();

  return (
    <>
      <SettingGroup id="notch-panels" title={t("notch.section.panels")}>
        <SettingRow label={t("notch.scrollDirection")} desc={t("notch.scrollDirection.desc")}>
          <Dropdown
            value={panelScrollDirection}
            onChange={changePanelScrollDirection}
            options={[
              { value: "natural", label: t("notch.scrollDirection.natural") },
              { value: "inverted", label: t("notch.scrollDirection.inverted") },
            ]}
          />
        </SettingRow>

        <SettingRow label={t("notch.rememberMode")} desc={t("notch.rememberMode.desc")} divider={panelShelf}>
          <label className="toggle-switch">
            <input type="checkbox" checked={rememberMode} onChange={toggleRememberMode} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        {panelShelf && (
          <>
            <SettingRow label={t("notch.shelfPersist")} desc={t("notch.shelfPersist.desc")}>
              <label className="toggle-switch">
                <input type="checkbox" checked={shelfPersist} onChange={toggleShelfPersist} />
                <span className="slider"></span>
              </label>
            </SettingRow>

            <SettingRow label={t("notch.shelfKeepOpen")} desc={t("notch.shelfKeepOpen.desc")} divider={false}>
              <label className="toggle-switch">
                <input type="checkbox" checked={shelfKeepOpen} onChange={toggleShelfKeepOpen} />
                <span className="slider"></span>
              </label>
            </SettingRow>
          </>
        )}
      </SettingGroup>

      <SettingGroup id="notch-panel-order" title={t("settings.group.panelOrder")}>
        <SettingRow label={t("notch.panelOrder")} desc={t("notch.panelOrder.desc")} stacked divider={false}>
          <OrderList
            ids={panelOrder ?? DEFAULT_PANEL_ORDER}
            label={(id) => t(`panel.${id}`)}
            icon={(id) => {
              const Icon = PANEL_ICONS[id] ?? Circle;
              return <Icon size={14} strokeWidth={2} />;
            }}
            onReorder={(order) => reorderPanels(order as PanelId[])}
            enabled={(id) =>
              ({
                "command-center": panelControlCenter,
                status: panelStatus,
                shelf: panelShelf,
                ai: panelAi,
                music: musicModeEnabled,
                calendar: calendarEnabled,
              } as Record<string, boolean>)[id] ?? true
            }
            onToggle={(id) =>
              ({
                "command-center": togglePanelControlCenter,
                status: togglePanelStatus,
                shelf: togglePanelShelf,
                ai: togglePanelAi,
                music: toggleMusicMode,
                calendar: toggleCalendar,
              } as Record<string, () => void>)[id]?.()
            }
            onReset={panelOrder ? resetPanelOrder : undefined}
            resetLabel={t("notch.panelOrder.reset")}
            showPosition={false}
          />
        </SettingRow>
      </SettingGroup>

      {panelControlCenter && (
        <SettingGroup id="notch-cc" title={t("settings.group.controlCenter")}>
          <SettingRow label={t("notch.section.cc")} desc="" stacked divider={false}>
            <ControlCenterConfig
              value={ccLayout}
              onChange={changeCcLayout}
              onReset={resetCcLayout}
              customized={Boolean(ccLayout.tiles || ccLayout.buttons || ccLayout.sliders)}
            />
          </SettingRow>
        </SettingGroup>
      )}
    </>
  );
}
