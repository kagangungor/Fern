import { emit } from "@tauri-apps/api/event";
import { AnnouncementsBanner } from "./AnnouncementsBanner";
import { DiagnosticsTab } from "./DiagnosticsTab";
import { SettingRow } from "./SettingRow";
import { SettingGroup } from "./SettingGroup";
import {
  SolidCompassIcon,
  SolidExportIcon,
  SolidImportIcon,
  SolidRestartIcon,
  SolidTrashIcon,
} from "./icons";
import { useT } from "../i18n";

interface AboutTabProps {
  activeSubTab?: string;
  appVersion: string;
  autoUpdate: boolean;
  toggleAutoUpdate: () => void;
  prereleaseChannel: boolean;
  togglePrereleaseChannel: () => void;
  updateStatus: string;
  updateVersion: string;
  checkForUpdates: () => void;
  installUpdate: () => void;
  exportStatus: string;
  importStatus: string;
  handleExportSettings: () => void;
  handleImportSettings: () => void;
  resetStatus: string;
  handleResetSettings: () => void;
  uninstallStatus: string;
  uninstallError?: string;
  handleUninstallFern: () => void;
}

export function AboutTab({
  activeSubTab = "overview",
  appVersion,
  autoUpdate,
  toggleAutoUpdate,
  prereleaseChannel,
  togglePrereleaseChannel,
  updateStatus,
  updateVersion,
  checkForUpdates,
  installUpdate,
  exportStatus,
  importStatus,
  handleExportSettings,
  handleImportSettings,
  resetStatus,
  handleResetSettings,
  uninstallStatus,
  uninstallError,
  handleUninstallFern,
}: AboutTabProps) {
  const t = useT();

  const getUpdateLabel = () => {
    switch (updateStatus) {
      case "checking":
        return t("about.update.checking");
      case "available":
        return t("about.update.available", { version: updateVersion });
      case "uptodate":
        return t("about.update.uptodate");
      case "downloading":
        return t("about.update.downloading");
      case "installing":
        return t("about.update.installing");
      case "error":
        return t("about.update.error");
      default:
        return t("about.update.check");
    }
  };

  const getUpdateDesc = () =>
    updateStatus === "available" ? t("about.update.available.desc") : t("about.update.current", { version: appVersion });

  const getPillLabel = () => {
    switch (updateStatus) {
      case "checking":
        return t("about.update.checking");
      case "available":
        return t("about.pill.update", { version: updateVersion });
      case "uptodate":
        return t("about.pill.uptodate");
      case "downloading":
        return t("about.pill.downloading");
      case "installing":
        return t("about.update.installing");
      case "error":
        return t("about.pill.error");
      default:
        return t("about.pill.check");
    }
  };

  const pillBusy = ["checking", "downloading", "installing"].includes(updateStatus);

  const getExportLabel = () => {
    if (exportStatus === "exporting") return t("about.export.working");
    if (exportStatus === "success") return t("about.export.done");
    return t("about.export");
  };

  const getImportLabel = () => {
    if (importStatus === "importing") return t("about.import.working");
    if (importStatus === "success") return t("about.import.done");
    return t("about.import");
  };

  const getResetLabel = () => {
    if (resetStatus === "resetting") return t("about.reset.working");
    if (resetStatus === "confirm") return t("about.confirmAgain");
    return t("about.reset");
  };

  const getResetDesc = () =>
    resetStatus === "confirm" ? t("about.reset.confirm.desc") : t("about.reset.desc");

  const getUninstallLabel = () => {
    if (uninstallStatus === "uninstalling") return t("about.uninstall.working");
    if (uninstallStatus === "confirm") return t("about.confirmAgain");
    if (uninstallStatus === "error") return t("about.uninstall.error");
    return t("about.uninstall");
  };

  const getUninstallDesc = () => {
    if (uninstallStatus === "confirm") return t("about.uninstall.confirm.desc");
    if (uninstallStatus === "error") return uninstallError || t("about.uninstall.error.desc");
    return t("about.uninstall.desc");
  };

  if (activeSubTab === "diagnostics") {
    return <DiagnosticsTab />;
  }

  if (activeSubTab === "backup") {
    return (
      <>
        <SettingGroup id="about-backup" title={t("settings.group.backup")}>
          <SettingRow
            icon={SolidExportIcon}
            label={getExportLabel()}
            desc={t("about.export.desc")}
            action
            onClick={handleExportSettings}
          />
          <SettingRow
            icon={SolidImportIcon}
            label={getImportLabel()}
            desc={t("about.import.desc")}
            action
            divider={false}
            onClick={handleImportSettings}
          />
        </SettingGroup>

        <SettingGroup id="about-danger" title={t("about.danger.group")} danger>
          <SettingRow
            icon={SolidRestartIcon}
            label={getResetLabel()}
            desc={getResetDesc()}
            action
            danger
            onClick={handleResetSettings}
          />
          <SettingRow
            icon={SolidTrashIcon}
            label={getUninstallLabel()}
            desc={getUninstallDesc()}
            action
            danger
            divider={false}
            onClick={handleUninstallFern}
          />
        </SettingGroup>
      </>
    );
  }

  return (
    <div className="about-tab-container">
      <div className="about-header">
        <img src="/fern.png" className="about-logo" alt="Fern Logo" />
        <h1 className="about-title">Fern</h1>
        <p className="about-version">{t("about.version", { version: appVersion || "—" })}</p>
        <button
          className={`update-pill update-pill--${updateStatus || "idle"}`}
          disabled={pillBusy}
          onClick={() => (updateStatus === "available" ? installUpdate() : checkForUpdates())}
        >
          {getPillLabel()}
        </button>
      </div>

      <AnnouncementsBanner />

      <SettingGroup id="about-updates" title={t("about.updates.group")}>
        <SettingRow label={t("about.autoUpdate")} desc={t("about.autoUpdate.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={autoUpdate} onChange={toggleAutoUpdate} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("about.prerelease")} desc={t("about.prerelease.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={prereleaseChannel} onChange={togglePrereleaseChannel} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow
          icon={SolidRestartIcon}
          label={getUpdateLabel()}
          desc={getUpdateDesc()}
          action
          onClick={() => (updateStatus === "available" ? installUpdate() : checkForUpdates())}
        />

        <SettingRow
          icon={SolidCompassIcon}
          label={t("about.tour")}
          desc={t("about.tour.desc")}
          action
          divider={false}
          onClick={() => emit("start-tour")}
        />
      </SettingGroup>

      <div className="about-footer">
        <p>{t("about.footer")}</p>
        <p>{t("about.license")}</p>
      </div>
    </div>
  );
}
