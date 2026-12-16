import { isElevatableFile } from "../engine/apps";
import type { LauncherItem } from "../types";

interface LauncherFooterProps {
  hasItems: boolean;
  selectedItem: LauncherItem | null;
  confirmId: string | null;
  t: (key: string, params?: Record<string, string | number>) => string;
}

export function LauncherFooter({
  hasItems,
  selectedItem,
  confirmId,
  t,
}: LauncherFooterProps) {
  return (
    <div className="launcher-footer">
      <div className="launcher-footer-group">
        {hasItems && (
          <span className="launcher-hint">
            <span className="launcher-kbd-group">
              <kbd>↑</kbd>
              <kbd>↓</kbd>
            </span>
            <span>{t("launcher.hint.navigate")}</span>
          </span>
        )}
      </div>

      <div className="launcher-footer-group">
        {selectedItem && confirmId === selectedItem.id ? (
          <span className="launcher-hint is-primary">
            <kbd>↵</kbd>
            <span>{t("launcher.hint.confirm")}</span>
          </span>
        ) : selectedItem?.kind === "calculator" ? (
          <span className="launcher-hint is-primary">
            <kbd>↵</kbd>
            <span>{t("launcher.hint.copy")}</span>
          </span>
        ) : selectedItem?.kind === "file" ? (
          <>
            <span className="launcher-hint is-primary">
              <kbd>↵</kbd>
              <span>{t("launcher.hint.open")}</span>
            </span>
            <span className="launcher-hint">
              <span className="launcher-kbd-group">
                <kbd>Ctrl</kbd>
                <kbd>↵</kbd>
              </span>
              <span>{t("launcher.hint.showInFolder")}</span>
            </span>
            {isElevatableFile(selectedItem.file) && (
              <span className="launcher-hint">
                <span className="launcher-kbd-group">
                  <kbd>Ctrl</kbd>
                  <kbd>Shift</kbd>
                  <kbd>↵</kbd>
                </span>
                <span>{t("launcher.hint.runAsAdmin")}</span>
              </span>
            )}
          </>
        ) : selectedItem?.kind === "app" ? (
          <>
            <span className="launcher-hint is-primary">
              <kbd>↵</kbd>
              <span>
                {selectedItem.app.is_running
                  ? t("launcher.hint.focus")
                  : t("launcher.hint.open")}
              </span>
            </span>
            <span className="launcher-hint">
              <span className="launcher-kbd-group">
                <kbd>Ctrl</kbd>
                <kbd>↵</kbd>
              </span>
              <span>{t("launcher.hint.newWindow")}</span>
            </span>
            <span className="launcher-hint">
              <span className="launcher-kbd-group">
                <kbd>Ctrl</kbd>
                <kbd>Shift</kbd>
                <kbd>↵</kbd>
              </span>
              <span>{t("launcher.hint.runAsAdmin")}</span>
            </span>
          </>
        ) : selectedItem?.kind === "command" ? (
          <span className="launcher-hint is-primary">
            <kbd>↵</kbd>
            <span>{t("launcher.hint.run")}</span>
          </span>
        ) : selectedItem?.kind === "url" || selectedItem?.kind === "web" ? (
          <span className="launcher-hint is-primary">
            <kbd>↵</kbd>
            <span>{t("launcher.hint.openBrowser")}</span>
          </span>
        ) : null}
      </div>
    </div>
  );
}
