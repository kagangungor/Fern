import type { SubTabDef } from "./navigation";
import { useT } from "../i18n";

interface SubTabBarProps {
  items: SubTabDef[];
  activeId: string;
  onSelect: (id: string) => void;
}

export function SubTabBar({ items, activeId, onSelect }: SubTabBarProps) {
  const t = useT();
  return (
    <div className="settings-subtabs" role="tablist">
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            className={`settings-subtab${active ? " active" : ""}`}
            onClick={() => onSelect(item.id)}
          >
            {t(item.labelKey)}
          </button>
        );
      })}
    </div>
  );
}
