import { invoke } from "@tauri-apps/api/core";
import { Dropdown } from "../Dropdown";
import { SettingRow } from "../SettingRow";
import { useT } from "../../i18n";
import { defaultAppOptions, resolveDefaultAppValue, type AppChoice } from "./defaultApps";

const BROWSE = "browse";

interface DefaultAppRowProps {
  label: string;
  desc: string;
  defaultLabel: string;
  value: string;
  choices: AppChoice[];
  onChange: (value: string) => void;
  divider?: boolean;
}

export function DefaultAppRow({ label, desc, defaultLabel, value, choices, onChange, divider }: DefaultAppRowProps) {
  const t = useT();

  const handleChange = async (next: string) => {
    if (next !== BROWSE) {
      onChange(next);
      return;
    }
    const picked = await invoke<[string, string] | null>("pick_program").catch(() => null);
    if (picked) onChange(picked[1]);
  };

  const currentValue = resolveDefaultAppValue(choices, value);

  return (
    <SettingRow label={label} desc={desc} divider={divider}>
      <Dropdown
        value={currentValue}
        onChange={handleChange}
        options={[
          { value: "default", label: defaultLabel },
          ...defaultAppOptions(choices, currentValue, t),
          { value: BROWSE, label: t("dockmenu.browseProgram") },
        ]}
      />
    </SettingRow>
  );
}
