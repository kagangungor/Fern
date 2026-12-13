import type { ComponentType, ReactNode, SVGProps } from "react";

export interface WidgetConfig {
  left: string[];
  right: string[];
}

export interface MonitorInfo {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  is_primary: boolean;
}

export type MonitorMode = "primary" | "all" | "specific";

export type SidebarTabId =
  | "general"
  | "appearance"
  | "notch"
  | "dock"
  | "launcher"
  | "overlays"
  | "integrations"
  | "about";

export type SettingsTab = SidebarTabId | "diagnostics" | "calendar-sync";

export interface NavigateTarget {
  tab: SidebarTabId | "calendar-sync";
  subTab?: string;
  sectionId?: string;
  targetId?: string;
  openAiCliGuide?: boolean;
}

export interface SettingRowProps {
  id?: string;
  icon?: ComponentType<SVGProps<SVGSVGElement> & { size?: number; strokeWidth?: number }>;
  showIcon?: boolean;
  label: string;
  desc?: string;
  action?: boolean;
  danger?: boolean;
  divider?: boolean;
  stacked?: boolean;
  nested?: boolean;
  onClick?: () => void;
  children?: ReactNode;
}
