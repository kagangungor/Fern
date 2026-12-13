import type { SidebarTabId } from "./types";
import type { SubTabDef } from "./navigation";
import { CategoryBadge } from "./icons";
import { SubTabBar } from "./SubTabBar";

interface MasterToggleProps {
  checked: boolean;
  onChange: () => void;
  labelOn: string;
  labelOff: string;
}

interface SettingsPageHeaderProps {
  tab: SidebarTabId;
  title: string;
  desc: string;
  masterToggle?: MasterToggleProps;
  subTabs?: {
    items: SubTabDef[];
    activeId: string;
    onSelect: (id: string) => void;
  };
}

export function SettingsPageHeader({
  tab,
  title,
  desc,
  masterToggle,
  subTabs,
}: SettingsPageHeaderProps) {
  const showSubTabs = Boolean(subTabs && (!masterToggle || masterToggle.checked));
  const showBar = showSubTabs || Boolean(masterToggle);

  return (
    <header className="settings-page-header">
      <div className="settings-page-header-top">
        <div className="settings-page-header-meta">
          <CategoryBadge tab={tab} size="lg" />
          <div className="settings-page-header-text">
            <h1 className="settings-page-title">{title}</h1>
            <p className="settings-page-desc">{desc}</p>
          </div>
        </div>
      </div>
      {showBar && (
        <div className="settings-page-header-bar">
          {showSubTabs && subTabs && (
            <SubTabBar
              items={subTabs.items}
              activeId={subTabs.activeId}
              onSelect={subTabs.onSelect}
            />
          )}
          {masterToggle && (
            <div className="settings-master-toggle">
              <span className={`settings-master-state${masterToggle.checked ? " active" : ""}`}>
                {masterToggle.checked ? masterToggle.labelOn : masterToggle.labelOff}
              </span>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={masterToggle.checked}
                  onChange={masterToggle.onChange}
                />
                <span className="slider"></span>
              </label>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
