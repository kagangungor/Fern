import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Users } from "lucide-react";
import { SettingRow } from "./SettingRow";
import { useT } from "../i18n";
import { useSettingsSync } from "../hooks/useSettingsSync";

const KEY = "fern-dock-split-profiles";

export function DockSplitProfiles() {
  const t = useT();
  const [enabled, setEnabled] = useState(() => localStorage.getItem(KEY) === "true");

  useEffect(() => {
    invoke<Record<string, unknown>>("load_settings")
      .then((settings) => {
        const val = settings[KEY];
        if (val !== undefined && val !== null) {
          const next = val === true || String(val) === "true";
          setEnabled(next);
          localStorage.setItem(KEY, String(next));
        }
      })
      .catch(() => {});
  }, []);

  useSettingsSync({
    [KEY]: (v) => setEnabled(v === true || v === "true"),
  });

  const toggle = () => {
    const next = !enabled;
    setEnabled(next);
    localStorage.setItem(KEY, String(next));
    invoke("save_setting", { key: KEY, value: String(next) }).catch(() => {});
  };

  return (
    <SettingRow icon={Users} label={t("dock.splitProfiles")} desc={t("dock.splitProfiles.desc")}>
      <label className="toggle-switch">
        <input type="checkbox" checked={enabled} onChange={toggle} />
        <span className="slider"></span>
      </label>
    </SettingRow>
  );
}
