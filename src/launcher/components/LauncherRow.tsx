import type { MouseEvent } from "react";
import {
  Activity,
  AlertTriangle,
  AppWindow,
  Calculator,
  Calendar,
  Copy,
  ExternalLink,
  File,
  FileText,
  Folder,
  Globe,
  Lock,
  Mic,
  Monitor,
  Moon,
  RotateCw,
  Settings,
  Shield,
  Sparkles,
  Trash2,
} from "lucide-react";
import { localizeAppName } from "../../i18n";
import { appKey, isElevatableFile } from "../engine/apps";
import { webEngineLabel } from "../engine/results";
import type { FileSearchResult, LauncherItem, QuickCommand } from "../types";

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "json",
  "ts",
  "tsx",
  "js",
  "jsx",
  "rs",
  "py",
  "toml",
  "yaml",
  "yml",
  "css",
  "html",
  "xml",
  "csv",
  "log",
  "ini",
  "cfg",
  "doc",
  "docx",
  "pdf",
]);

function CommandIcon({ icon }: { icon: QuickCommand["icon"] }) {
  const props = { size: 16, strokeWidth: 2, "aria-hidden": true as const };
  switch (icon) {
    case "settings":
      return <Settings {...props} />;
    case "calendar":
      return <Calendar {...props} />;
    case "mic":
      return <Mic {...props} />;
    case "sparkles":
      return <Sparkles {...props} />;
    case "rotate":
      return <RotateCw {...props} />;
    case "activity":
      return <Activity {...props} />;
    case "monitor":
      return <Monitor {...props} />;
    case "lock":
      return <Lock {...props} />;
    case "moon":
      return <Moon {...props} />;
    case "trash":
      return <Trash2 {...props} />;
  }
}

function FileIcon({ file }: { file: FileSearchResult }) {
  if (file.is_dir) {
    return <Folder size={16} strokeWidth={2} aria-hidden="true" />;
  }
  const ext = file.extension?.toLowerCase() ?? "";
  if (TEXT_EXTENSIONS.has(ext)) {
    return <FileText size={16} strokeWidth={2} aria-hidden="true" />;
  }
  return <File size={16} strokeWidth={2} aria-hidden="true" />;
}

export interface ActivateOpts {
  ctrl: boolean;
  shift: boolean;
  admin?: boolean;
}

interface LauncherRowProps {
  item: LauncherItem;
  idx: number;
  isSelected: boolean;
  isConfirming: boolean;
  idleHeaderKey?: string;
  icons: Record<string, string | null>;
  t: (key: string, params?: Record<string, string | number>) => string;
  onRowMouseMove: (idx: number, e: MouseEvent<HTMLDivElement>) => void;
  onActivate: (item: LauncherItem, opts?: ActivateOpts) => Promise<void>;
}

export function LauncherRow({
  item,
  idx,
  isSelected,
  isConfirming,
  idleHeaderKey,
  icons,
  t,
  onRowMouseMove,
  onActivate,
}: LauncherRowProps) {
  return (
    <div className="launcher-row-group">
      {idleHeaderKey && (
        <div className="launcher-section-label">{t(idleHeaderKey)}</div>
      )}

      {item.kind === "calculator" ? (
        <div
          id={`launcher-option-${idx}`}
          role="option"
          aria-selected={isSelected}
          data-selected={isSelected ? "true" : undefined}
          className={`launcher-row launcher-calc-row${
            isSelected ? " is-selected" : ""
          }`}
          onMouseMove={(e) => onRowMouseMove(idx, e)}
          onClick={() => void onActivate(item)}
        >
          <div className="launcher-icon-box launcher-icon-calc">
            <Calculator size={16} strokeWidth={2} aria-hidden="true" />
          </div>
          <div className="launcher-row-text launcher-calc-text">
            <span className="launcher-calc-value">= {item.value}</span>
            <span className="launcher-row-sub">{item.expression}</span>
          </div>
          <span className="launcher-badge launcher-badge-accent">
            <Copy size={11} strokeWidth={2.2} aria-hidden="true" />
            {t("launcher.badge.copy")}
          </span>
        </div>
      ) : item.kind === "app" ? (
        (() => {
          const key = appKey(item.app);
          const iconSrc = item.app.icon ?? icons[key] ?? null;
          const displayName = localizeAppName(item.app.name);
          return (
            <div
              id={`launcher-option-${idx}`}
              role="option"
              aria-selected={isSelected}
              data-selected={isSelected ? "true" : undefined}
              className={`launcher-row${isSelected ? " is-selected" : ""}`}
              onMouseMove={(e) => onRowMouseMove(idx, e)}
              onClick={(e) =>
                void onActivate(item, {
                  ctrl: e.ctrlKey || e.metaKey,
                  shift: e.shiftKey,
                })
              }
            >
              <div
                className={`launcher-icon-box${
                  iconSrc ? " launcher-icon-app" : ""
                }`}
              >
                {iconSrc ? (
                  <img
                    className="launcher-app-icon"
                    src={iconSrc}
                    alt=""
                    draggable={false}
                  />
                ) : (
                  <AppWindow size={16} strokeWidth={2} aria-hidden="true" />
                )}
              </div>
              <div className="launcher-row-text">
                <span className="launcher-row-title">{displayName}</span>
              </div>
              <button
                type="button"
                tabIndex={-1}
                className="launcher-admin-btn"
                title={t("launcher.action.runAsAdmin")}
                aria-label={t("launcher.action.runAsAdmin")}
                onClick={(e) => {
                  e.stopPropagation();
                  void onActivate(item, {
                    ctrl: true,
                    shift: true,
                    admin: true,
                  });
                }}
              >
                <Shield size={13} strokeWidth={2.1} aria-hidden="true" />
              </button>
              <span
                className={`launcher-badge${
                  item.app.is_running ? " is-running" : ""
                }`}
              >
                {item.app.is_running && (
                  <span className="launcher-running-dot" aria-hidden="true" />
                )}
                {item.app.is_running
                  ? t("launcher.badge.running")
                  : t("launcher.badge.app")}
              </span>
            </div>
          );
        })()
      ) : item.kind === "command" ? (
        <div
          id={`launcher-option-${idx}`}
          role="option"
          aria-selected={isSelected}
          data-selected={isSelected ? "true" : undefined}
          className={`launcher-row${isSelected ? " is-selected" : ""}${
            isConfirming ? " is-confirm" : ""
          }`}
          onMouseMove={(e) => onRowMouseMove(idx, e)}
          onClick={() => void onActivate(item)}
        >
          <div
            className={`launcher-icon-box${
              isConfirming ? " launcher-icon-confirm" : ""
            }`}
          >
            {isConfirming ? (
              <AlertTriangle size={16} strokeWidth={2} aria-hidden="true" />
            ) : (
              <CommandIcon icon={item.command.icon} />
            )}
          </div>
          <div className="launcher-row-text">
            <span className="launcher-row-title">{item.label}</span>
            {isConfirming && (
              <span className="launcher-row-sub launcher-confirm-sub">
                {t("launcher.confirm.prompt")}
              </span>
            )}
          </div>
          <span
            className={`launcher-badge${isConfirming ? " is-confirm" : ""}`}
          >
            {isConfirming
              ? t("launcher.hint.confirm")
              : t("launcher.badge.command")}
          </span>
        </div>
      ) : item.kind === "file" ? (
        <div
          id={`launcher-option-${idx}`}
          role="option"
          aria-selected={isSelected}
          data-selected={isSelected ? "true" : undefined}
          className={`launcher-row${isSelected ? " is-selected" : ""}`}
          onMouseMove={(e) => onRowMouseMove(idx, e)}
          onClick={(e) =>
            void onActivate(item, {
              ctrl: e.ctrlKey || e.metaKey,
              shift: e.shiftKey,
            })
          }
        >
          <div className="launcher-icon-box">
            <FileIcon file={item.file} />
          </div>
          <div className="launcher-row-text">
            <span className="launcher-row-title">{item.file.name}</span>
            <span className="launcher-row-sub">{item.file.parent_dir}</span>
          </div>
          {isElevatableFile(item.file) && (
            <button
              type="button"
              tabIndex={-1}
              className="launcher-admin-btn"
              title={t("launcher.action.runAsAdmin")}
              aria-label={t("launcher.action.runAsAdmin")}
              onClick={(e) => {
                e.stopPropagation();
                void onActivate(item, {
                  ctrl: true,
                  shift: true,
                  admin: true,
                });
              }}
            >
              <Shield size={13} strokeWidth={2.1} aria-hidden="true" />
            </button>
          )}
          <span className="launcher-badge">
            {item.file.is_dir
              ? t("launcher.badge.folder")
              : t("launcher.badge.file")}
          </span>
        </div>
      ) : item.kind === "url" ? (
        <div
          id={`launcher-option-${idx}`}
          role="option"
          aria-selected={isSelected}
          data-selected={isSelected ? "true" : undefined}
          className={`launcher-row${isSelected ? " is-selected" : ""}`}
          onMouseMove={(e) => onRowMouseMove(idx, e)}
          onClick={() => void onActivate(item)}
        >
          <div className="launcher-icon-box">
            <ExternalLink size={16} strokeWidth={2} aria-hidden="true" />
          </div>
          <div className="launcher-row-text">
            <span className="launcher-row-title">{item.display}</span>
            <span className="launcher-row-sub">{t("launcher.url.open")}</span>
          </div>
          <span className="launcher-badge">{t("launcher.badge.url")}</span>
        </div>
      ) : (
        <div
          id={`launcher-option-${idx}`}
          role="option"
          aria-selected={isSelected}
          data-selected={isSelected ? "true" : undefined}
          className={`launcher-row${isSelected ? " is-selected" : ""}`}
          onMouseMove={(e) => onRowMouseMove(idx, e)}
          onClick={() => void onActivate(item)}
        >
          <div className="launcher-icon-box">
            <Globe size={16} strokeWidth={2} aria-hidden="true" />
          </div>
          <div className="launcher-row-text">
            <span className="launcher-row-title">
              {t("launcher.web.searchWith", {
                engine: webEngineLabel(item.engine),
                query: item.query,
              })}
            </span>
          </div>
          <span className="launcher-badge">{t("launcher.badge.web")}</span>
        </div>
      )}
    </div>
  );
}
