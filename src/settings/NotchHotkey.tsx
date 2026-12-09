import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Keyboard } from "lucide-react";
import { SettingRow } from "./SettingRow";
import { ShortcutRecorder } from "./ShortcutRecorder";
import { useT } from "../i18n";

function HotkeyRow({ settingKey, label, desc }: { settingKey: string; label: string; desc: string }) {
  const [value, setValue] = useState(() => localStorage.getItem(settingKey) || "");

  const commit = (next: string) => {
    setValue(next);
    localStorage.setItem(settingKey, next);
    invoke("save_setting", { key: settingKey, value: next })
      .catch(() => { })
      .finally(() => { invoke("reload_hotkeys").catch(() => { }); });
  };

  return (
    <SettingRow icon={Keyboard} label={label} desc={desc}>
      <ShortcutRecorder value={value} onCommit={commit} />
    </SettingRow>
  );
}

export function NotchHotkey() {
  const t = useT();

  return (
    <>
      <HotkeyRow settingKey="fern-notch-hotkey" label={t("notch.hotkey")} desc={t("notch.hotkey.desc")} />
      <HotkeyRow settingKey="fern-notch-cycle-hotkey" label={t("notch.cycleHotkey")} desc={t("notch.cycleHotkey.desc")} />
    </>
  );
}
