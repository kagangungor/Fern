import { SettingRow } from "../SettingRow";
import { SettingGroup } from "../SettingGroup";
import { useT } from "../../i18n";

export interface NotchMusicSubTabProps {
  musicModeEnabled: boolean;
  toggleMusicMode: () => void;
  musicCompactNotch: boolean;
  toggleMusicCompactNotch: () => void;
  mediaLayout: "classic" | "compact";
  toggleMediaLayout: (layout: "classic" | "compact") => void;
  artworkThemeEnabled: boolean;
  toggleArtworkTheme: () => void;
  mediaAmbienceEnabled: boolean;
  toggleAmbience: () => void;
  mediaCompactGlowEnabled: boolean;
  toggleCompactGlow: () => void;
  lyricsEnabled?: boolean;
  toggleLyrics?: () => void;
  lyricsSeekEnabled?: boolean;
  toggleLyricsSeek?: () => void;
  notchScrollVolume: boolean;
  toggleNotchScrollVolume: () => void;
}

export function NotchMusicSubTab({
  musicModeEnabled,
  toggleMusicMode,
  musicCompactNotch,
  toggleMusicCompactNotch,
  mediaLayout,
  toggleMediaLayout,
  artworkThemeEnabled,
  toggleArtworkTheme,
  mediaAmbienceEnabled,
  toggleAmbience,
  mediaCompactGlowEnabled,
  toggleCompactGlow,
  lyricsEnabled = true,
  toggleLyrics,
  lyricsSeekEnabled = true,
  toggleLyricsSeek,
  notchScrollVolume,
  toggleNotchScrollVolume,
}: NotchMusicSubTabProps) {
  const t = useT();

  return (
    <SettingGroup id="notch-music" title={t("notch.section.music")}>
      <SettingRow label={t("notch.musicMode")} desc={t("notch.musicMode.desc")} divider={musicModeEnabled}>
        <label className="toggle-switch">
          <input type="checkbox" checked={musicModeEnabled} onChange={toggleMusicMode} />
          <span className="slider"></span>
        </label>
      </SettingRow>

      {musicModeEnabled && (
        <>
          <SettingRow label={t("notch.compactMode")} desc={t("notch.compactMode.desc")} nested>
            <label className="toggle-switch">
              <input type="checkbox" checked={musicCompactNotch} onChange={toggleMusicCompactNotch} />
              <span className="slider"></span>
            </label>
          </SettingRow>

          <SettingRow label={t("notch.mediaLayout")} desc={t("notch.mediaLayout.desc")} nested>
            <div className="unit-toggle-minimal wide">
              <span className={mediaLayout === "classic" ? "active" : ""} onClick={() => toggleMediaLayout("classic")}>
                {t("notch.mediaLayout.classic")}
              </span>
              <span className={mediaLayout === "compact" ? "active" : ""} onClick={() => toggleMediaLayout("compact")}>
                {t("notch.mediaLayout.compact")}
              </span>
            </div>
          </SettingRow>

          <SettingRow label={t("notch.artworkTheme")} desc={t("notch.artworkTheme.desc")} nested>
            <label className="toggle-switch">
              <input type="checkbox" checked={artworkThemeEnabled} onChange={toggleArtworkTheme} />
              <span className="slider"></span>
            </label>
          </SettingRow>

          <SettingRow label={t("notch.ambientGlow")} desc={t("notch.ambientGlow.desc")} nested>
            <label className="toggle-switch">
              <input type="checkbox" checked={mediaAmbienceEnabled} onChange={toggleAmbience} />
              <span className="slider"></span>
            </label>
          </SettingRow>

          <SettingRow label={t("notch.compactGlow")} desc={t("notch.compactGlow.desc")} nested>
            <label className="toggle-switch">
              <input type="checkbox" checked={mediaCompactGlowEnabled} onChange={toggleCompactGlow} />
              <span className="slider"></span>
            </label>
          </SettingRow>

          {toggleLyrics && (
            <SettingRow label={t("notch.lyrics")} desc={t("notch.lyrics.desc")} nested>
              <label className="toggle-switch">
                <input type="checkbox" checked={lyricsEnabled} onChange={toggleLyrics} />
                <span className="slider"></span>
              </label>
            </SettingRow>
          )}

          {lyricsEnabled && toggleLyricsSeek && (
            <SettingRow label={t("notch.lyricsSeek")} desc={t("notch.lyricsSeek.desc")} nested>
              <label className="toggle-switch">
                <input type="checkbox" checked={lyricsSeekEnabled} onChange={toggleLyricsSeek} />
                <span className="slider"></span>
              </label>
            </SettingRow>
          )}

          <SettingRow label={t("notch.scrollVolume")} desc={t("notch.scrollVolume.desc")} nested divider={false}>
            <label className="toggle-switch">
              <input type="checkbox" checked={notchScrollVolume} onChange={toggleNotchScrollVolume} />
              <span className="slider"></span>
            </label>
          </SettingRow>
        </>
      )}
    </SettingGroup>
  );
}
