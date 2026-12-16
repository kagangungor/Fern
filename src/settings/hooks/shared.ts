import { invoke } from "@tauri-apps/api/core";
import { FERN_MENU_IDS } from "../../dock/identity";

export type SettingsGetter = (key: string) => string | null;
export type SettingsSyncMap = Record<string, (val: any) => void>;

export function saveSetting(key: string, value: string) {
  localStorage.setItem(key, value);
  return invoke("save_setting", { key, value }).catch(console.error);
}

export function readBool(val: string | null): boolean {
  return val === "true";
}

export function applySetting<T>(
  val: string | null,
  setter: (v: T) => void,
  transform: (v: string) => T
) {
  if (val !== null) setter(transform(val));
}

export function parseDrives(val: string | null): string[] {
  try {
    const parsed = JSON.parse(val ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((d): d is string => typeof d === "string") : [];
  } catch {
    return [];
  }
}

export const DOCK_MENU_IDS = FERN_MENU_IDS;

export function parseMenuItems(val: unknown): string[] {
  try {
    const parsed = typeof val === "string" ? JSON.parse(val) : val;
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => DOCK_MENU_IDS.includes(id))
      : DOCK_MENU_IDS;
  } catch {
    return DOCK_MENU_IDS;
  }
}
