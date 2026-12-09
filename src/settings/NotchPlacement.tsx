import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { MousePointerClick, MoveHorizontal } from "lucide-react";
import { SettingRow } from "./SettingRow";
import { Dropdown } from "./Dropdown";
import { useT } from "../i18n";

const OFFSETS = ["-400", "-250", "-120", "0", "120", "250", "400"] as const;

function offsetLabel(value: string, centerLabel: string): string {
  const n = Number(value);
  if (n === 0) return centerLabel;
  return `${n > 0 ? "+" : ""}${n} px`;
}

export function NotchPlacement() {
  const t = useT();
  const [openMode, setOpenMode] = useState(() =>
    localStorage.getItem("fern-notch-open") === "click" ? "click" : "hover"
  );
  const [offset, setOffset] = useState(() => {
    const saved = localStorage.getItem("fern-notch-offset") || "0";
    return (OFFSETS as readonly string[]).includes(saved) ? saved : "0";
  });

  const save = (key: string, next: string) => {
    localStorage.setItem(key, next);
    invoke("save_setting", { key, value: next }).catch(() => {});
  };

  return (
    <>
      <SettingRow icon={MousePointerClick} label={t("notch.openWith")} desc={t("notch.openWith.desc")}>
        <Dropdown
          value={openMode}
          onChange={(next) => {
            setOpenMode(next);
            save("fern-notch-open", next);
          }}
          options={[
            { value: "hover", label: t("notch.openWith.hover") },
            { value: "click", label: t("notch.openWith.click") },
          ]}
        />
      </SettingRow>
      <SettingRow icon={MoveHorizontal} label={t("notch.position")} desc={t("notch.position.desc")}>
        <Dropdown
          value={offset}
          onChange={(next) => {
            setOffset(next);
            save("fern-notch-offset", next);
          }}
          options={OFFSETS.map((v) => ({
            value: v,
            label: offsetLabel(v, t("notch.position.center")),
          }))}
        />
      </SettingRow>
    </>
  );
}
