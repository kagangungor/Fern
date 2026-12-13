import type { SVGProps } from "react";
import type { SidebarTabId } from "./types";

type IconProps = SVGProps<SVGSVGElement> & { size?: number; strokeWidth?: number };

export const CATEGORY_GRADIENTS: Record<SidebarTabId, string> = {
  general: "linear-gradient(135deg, #64748b, #475569)",
  appearance: "linear-gradient(135deg, #a855f7, #ec4899)",
  notch: "linear-gradient(135deg, #3b82f6, #6366f1)",
  dock: "linear-gradient(135deg, #06b6d4, #10b981)",
  launcher: "linear-gradient(135deg, #f97316, #f59e0b)",
  overlays: "linear-gradient(135deg, #f43f5e, #fb7185)",
  integrations: "linear-gradient(135deg, #8b5cf6, #7c3aed)",
  about: "linear-gradient(135deg, #0ea5e9, #0284c7)",
};

function CategoryGlyph({ tab, size }: { tab: SidebarTabId; size: number }) {
  switch (tab) {
    case "general":
      return (
        <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} aria-hidden="true">
          <path
            fillRule="evenodd"
            d="M11.49 3.17c-.38-1.56-2.6-1.56-2.98 0a1.53 1.53 0 0 1-2.29.95c-1.35-.8-2.92.77-2.12 2.12.54.9.07 2.04-.95 2.29-1.56.38-1.56 2.6 0 2.98 1.02.25 1.49 1.39.95 2.29-.8 1.35.77 2.92 2.12 2.12.9-.54 2.04-.07 2.29.95.38 1.56 2.6 1.56 2.98 0 .25-1.02 1.39-1.49 2.29-.95 1.35.8 2.92-.77 2.12-2.12-.54-.9-.07-2.04.95-2.29 1.56-.38 1.56-2.6 0-2.98-1.02-.25-1.49-1.39-.95-2.29.8-1.35-.77-2.92-2.12-2.12-.9.54-2.04.07-2.29-.95ZM10 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"
            clipRule="evenodd"
          />
        </svg>
      );
    case "appearance":
      return (
        <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} aria-hidden="true">
          <path d="M10 2a8 8 0 1 0 0 16c1.1 0 1.8-.7 1.8-1.6 0-.4-.15-.8-.4-1.1-.25-.3-.4-.65-.4-1.05 0-.85.7-1.5 1.55-1.5H14a4 4 0 0 0 4-4c0-3.7-3.6-6.75-8-6.75ZM6.2 10a1.2 1.2 0 1 1 0-2.4 1.2 1.2 0 0 1 0 2.4Zm2.2-3.4a1.2 1.2 0 1 1 0-2.4 1.2 1.2 0 0 1 0 2.4Zm4.2 0a1.2 1.2 0 1 1 0-2.4 1.2 1.2 0 0 1 0 2.4Zm2.2 3.4a1.2 1.2 0 1 1 0-2.4 1.2 1.2 0 0 1 0 2.4Z" />
        </svg>
      );
    case "notch":
      return (
        <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} aria-hidden="true">
          <path
            fillRule="evenodd"
            d="M3.5 3.5A2 2 0 0 0 1.5 5.5v9a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2h-13Zm1.5 2h10a.5.5 0 0 1 .5.5v8a.5.5 0 0 1-.5.5H5a.5.5 0 0 1-.5-.5V6a.5.5 0 0 1 .5-.5Z"
            clipRule="evenodd"
          />
          <rect x="5.8" y="4" width="8.4" height="3.8" rx="1.9" />
        </svg>
      );
    case "dock":
      return (
        <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} aria-hidden="true">
          <path
            fillRule="evenodd"
            d="M3.5 3.5A2 2 0 0 0 1.5 5.5v9a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2h-13Zm0 2h13v9h-13v-9Z"
            clipRule="evenodd"
            opacity="0.55"
          />
          <rect x="3.5" y="11" width="13" height="4" rx="2" />
          <circle cx="7" cy="13" r="0.95" fill="#065f46" />
          <circle cx="10" cy="13" r="0.95" fill="#065f46" />
          <circle cx="13" cy="13" r="0.95" fill="#065f46" />
        </svg>
      );
    case "launcher":
      return (
        <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} aria-hidden="true">
          <path d="M11.3 2.3a.8.8 0 0 0-1.45-.1L4.6 10.6a.8.8 0 0 0 .68 1.22h3.9l-.5 5.88a.8.8 0 0 0 1.46.52l5.26-8.42a.8.8 0 0 0-.68-1.22h-3.9l.48-6.28Z" />
        </svg>
      );
    case "overlays":
      return (
        <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} aria-hidden="true">
          <path d="M9.6 4.2a.8.8 0 0 0-1.3-.62L4.9 6.5H2.8A1.3 1.3 0 0 0 1.5 7.8v4.4a1.3 1.3 0 0 0 1.3 1.3h2.1l3.4 2.92a.8.8 0 0 0 1.3-.62V4.2ZM12.7 6.8a.9.9 0 0 1 1.27.08 4.8 4.8 0 0 1 0 6.24.9.9 0 1 1-1.35-1.18 3 3 0 0 0 0-3.88.9.9 0 0 1 .08-1.26Zm2.5-2.1a.9.9 0 0 1 1.27.07 7.8 7.8 0 0 1 0 10.46.9.9 0 1 1-1.34-1.2 6 6 0 0 0 0-8.06.9.9 0 0 1 .07-1.27Z" />
        </svg>
      );
    case "integrations":
      return (
        <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} aria-hidden="true">
          <path d="M10 1.8c.35 0 .66.22.77.55l1.42 4.2 4.2 1.42a.82.82 0 0 1 0 1.54l-4.2 1.42-1.42 4.2a.82.82 0 0 1-1.54 0l-1.42-4.2-4.2-1.42a.82.82 0 0 1 0-1.54l4.2-1.42 1.42-4.2A.82.82 0 0 1 10 1.8ZM15.8 13.2c.2 0 .38.13.44.32l.48 1.42 1.42.48a.46.46 0 0 1 0 .88l-1.42.48-.48 1.42a.46.46 0 0 1-.88 0l-.48-1.42-1.42-.48a.46.46 0 0 1 0-.88l1.42-.48.48-1.42c.06-.19.24-.32.44-.32Z" />
        </svg>
      );
    case "about":
      return (
        <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} aria-hidden="true">
          <path
            fillRule="evenodd"
            d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm.95-11.2a1 1 0 1 1-2 0 1 1 0 0 1 2 0ZM8.8 9.4a.8.8 0 0 1 .8-.8h.6a.8.8 0 0 1 .8.8v4h.4a.8.8 0 1 1 0 1.6h-2.4a.8.8 0 1 1 0-1.6h.4V10.2h-.6a.8.8 0 0 1-.8-.8Z"
            clipRule="evenodd"
          />
        </svg>
      );
  }
}

export function CategoryBadge({ tab, size = "sm" }: { tab: SidebarTabId; size?: "sm" | "lg" }) {
  const glyphSize = size === "lg" ? 18 : 14;
  return (
    <span
      className={`category-badge category-badge--${size}`}
      style={{ background: CATEGORY_GRADIENTS[tab] }}
    >
      <CategoryGlyph tab={tab} size={glyphSize} />
    </span>
  );
}

export function SolidRestartIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} {...rest}>
      <path fillRule="evenodd" d="M15.3 4.7a7.5 7.5 0 1 0 1.9 7.1.85.85 0 1 0-1.65-.4 5.8 5.8 0 1 1-1.45-5.5L12.5 7.5H17V3l-1.7 1.7Z" clipRule="evenodd" />
    </svg>
  );
}

export function SolidQuitIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} {...rest}>
      <path fillRule="evenodd" d="M10 2.5a.9.9 0 0 1 .9.9v6.2a.9.9 0 1 1-1.8 0V3.4a.9.9 0 0 1 .9-.9ZM5.9 5.2a.9.9 0 0 1 .1 1.27 5.4 5.4 0 1 0 8 0 .9.9 0 1 1 1.37-1.17 7.2 7.2 0 1 1-10.74 0 .9.9 0 0 1 1.27-.1Z" clipRule="evenodd" />
    </svg>
  );
}

export function SolidTrashIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} {...rest}>
      <path fillRule="evenodd" d="M8.2 3a1.5 1.5 0 0 0-1.4 1H4a.8.8 0 0 0 0 1.6h.6l.8 10A1.8 1.8 0 0 0 7.2 17h5.6a1.8 1.8 0 0 0 1.8-1.4l.8-10h.6a.8.8 0 0 0 0-1.6h-2.8a1.5 1.5 0 0 0-1.4-1H8.2Z" clipRule="evenodd" />
    </svg>
  );
}

export function SolidFolderIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} {...rest}>
      <path d="M2.5 5.5A1.8 1.8 0 0 1 4.3 3.7h3.2c.5 0 .96.22 1.3.6l.85.95h6.05a1.8 1.8 0 0 1 1.8 1.8v7.65a1.8 1.8 0 0 1-1.8 1.8H4.3a1.8 1.8 0 0 1-1.8-1.8V5.5Z" />
    </svg>
  );
}

export function SolidCopyIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} {...rest}>
      <path d="M7 3.5A1.5 1.5 0 0 1 8.5 2h6A1.5 1.5 0 0 1 16 3.5v8a1.5 1.5 0 0 1-1.5 1.5h-6A1.5 1.5 0 0 1 7 11.5v-8Z" />
      <path d="M4 6.5A1.5 1.5 0 0 1 5.5 5v7.5A2.5 2.5 0 0 0 8 15h4.5a1.5 1.5 0 0 1-1.5 1.5h-5.5A1.5 1.5 0 0 1 4 15V6.5Z" opacity="0.65" />
    </svg>
  );
}

export function SolidExportIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} {...rest}>
      <path d="M10 2.5a.85.85 0 0 1 .85.85v7.2l2.1-2.1a.85.85 0 1 1 1.2 1.2l-3.55 3.55a.85.85 0 0 1-1.2 0L5.85 9.65a.85.85 0 0 1 1.2-1.2l2.1 2.1v-7.2A.85.85 0 0 1 10 2.5ZM3.5 14a.85.85 0 0 1 .85.85v.8h11.3v-.8a.85.85 0 1 1 1.7 0v1.5a1 1 0 0 1-1 1H3.65a1 1 0 0 1-1-1v-1.5A.85.85 0 0 1 3.5 14Z" />
    </svg>
  );
}

export function SolidImportIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} {...rest}>
      <path d="M10 13.5a.85.85 0 0 1-.85-.85v-7.2l-2.1 2.1a.85.85 0 1 1-1.2-1.2l3.55-3.55a.85.85 0 0 1 1.2 0l3.55 3.55a.85.85 0 0 1-1.2 1.2l-2.1-2.1v7.2a.85.85 0 0 1-.85.85ZM3.5 14a.85.85 0 0 1 .85.85v.8h11.3v-.8a.85.85 0 1 1 1.7 0v1.5a1 1 0 0 1-1 1H3.65a1 1 0 0 1-1-1v-1.5A.85.85 0 0 1 3.5 14Z" />
    </svg>
  );
}

export function SolidCompassIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} {...rest}>
      <path fillRule="evenodd" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.6-11.6-2.1 5.1-5.1 2.1 2.1-5.1 5.1-2.1ZM10 11a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clipRule="evenodd" />
    </svg>
  );
}

export function SolidCalendarSyncIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} {...rest}>
      <path fillRule="evenodd" d="M6 2.5a.85.85 0 0 1 .85.85V4.5h6.3V3.35a.85.85 0 1 1 1.7 0V4.5h.65A2 2 0 0 1 17.5 6.5v9a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h.65V3.35A.85.85 0 0 1 6 2.5ZM4.5 8.5v7h11v-7h-11Z" clipRule="evenodd" />
    </svg>
  );
}
