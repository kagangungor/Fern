import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useAnimation } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useLyrics } from '../../hooks/useLyrics';
import { artAccent } from '../../music/palette';
import type { FernMode } from '../notchDimensions';
import type { MediaInfo } from '../types';

interface UseNotchMediaOptions {
  fernMode: FernMode;
  setFernMode: React.Dispatch<React.SetStateAction<FernMode>>;
  isHovered: boolean;
  notchMode: string;
  settingsMusicModeEnabled: boolean;
  settingsMusicCompactNotch: boolean;
  settingsArtworkTheme: boolean;
  settingsLyricsEnabled: boolean;
  isLyricsOpen: boolean;
  mediaLayout: 'classic' | 'compact';
  triggerEventPeek: (duration?: number) => void;
}

export function useNotchMedia({
  fernMode,
  setFernMode,
  isHovered,
  notchMode,
  settingsMusicModeEnabled,
  settingsMusicCompactNotch,
  settingsArtworkTheme,
  settingsLyricsEnabled,
  isLyricsOpen,
  mediaLayout,
  triggerEventPeek,
}: UseNotchMediaOptions) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [mediaInfo, setMediaInfo] = useState<MediaInfo>({
    title: '',
    artist: '',
    is_playing: false,
    has_media: false,
  });
  const [albumArtUrl, setAlbumArtUrl] = useState<string | null>(null);
  const [albumArtKey, setAlbumArtKey] = useState(0);
  const [musicAccent, setMusicAccent] = useState('');
  const musicAccentCache = useRef(new Map<string, string>());
  const [compactVolumeExpanded, setCompactVolumeExpanded] = useState(false);
  const lastTrackRef = useRef<string | null>(null);
  const lastPlayingRef = useRef<boolean>(false);
  const manualMusicRef = useRef<boolean>(false);
  const mediaInfoRef = useRef(mediaInfo);
  mediaInfoRef.current = mediaInfo;

  // Lyrics and live playback timing hooks (shared across compact and classic layouts)
  const { lyrics, lyricsLoading } = useLyrics(
    mediaInfo.title,
    mediaInfo.artist,
    mediaInfo.duration_ms,
    isLyricsOpen && mediaInfo.has_media && settingsMusicModeEnabled && fernMode === 'music',
    settingsLyricsEnabled,
  );

  // Auto-switch to music mode only when a *new* track starts while playing,
  // or when playback transitions from paused to playing.
  useEffect(() => {
    const isNewTrackWhilePlaying = mediaInfo.title !== lastTrackRef.current && isPlaying;
    const justStartedPlaying = isPlaying && !lastPlayingRef.current;

    // Peek notch on media events (play start or track change)
    if (notchMode === 'peek' && (isNewTrackWhilePlaying || justStartedPlaying)) {
      triggerEventPeek(3000);
    }

    if (
      settingsMusicModeEnabled &&
      settingsMusicCompactNotch &&
      mediaInfo.has_media &&
      isPlaying &&
      fernMode === 'status' &&
      !isHovered &&
      (isNewTrackWhilePlaying || justStartedPlaying)
    ) {
      manualMusicRef.current = false;
      setFernMode('music');
    }

    lastTrackRef.current = mediaInfo.title;
    lastPlayingRef.current = isPlaying;
  }, [
    mediaInfo.has_media,
    isPlaying,
    mediaInfo.title,
    settingsMusicModeEnabled,
    settingsMusicCompactNotch,
    isHovered,
    fernMode,
    notchMode,
    triggerEventPeek,
    setFernMode,
  ]);

  // Auto-switch back from music if music stops for 5 seconds
  // Skip if user manually scrolled to music mode
  useEffect(() => {
    let timer: any;
    if (!isPlaying && fernMode === 'music' && !manualMusicRef.current) {
      timer = setTimeout(() => {
        setFernMode('status');
      }, 5000);
    }
    return () => clearTimeout(timer);
  }, [isPlaying, fernMode, setFernMode]);

  useEffect(() => {
    if (!settingsMusicModeEnabled && fernMode === 'music') {
      setFernMode('status');
    }
  }, [settingsMusicModeEnabled, fernMode, setFernMode]);

  useEffect(() => {
    if (!settingsMusicCompactNotch && fernMode === 'music' && !isHovered) {
      setFernMode('status');
    }
  }, [settingsMusicCompactNotch, fernMode, isHovered, setFernMode]);

  useEffect(() => {
    if (
      settingsMusicModeEnabled &&
      settingsMusicCompactNotch &&
      mediaInfo.has_media &&
      isPlaying &&
      fernMode === 'status' &&
      !isHovered
    ) {
      setFernMode('music');
    }
  }, [
    settingsMusicModeEnabled,
    settingsMusicCompactNotch,
    mediaInfo.has_media,
    isPlaying,
    fernMode,
    isHovered,
    setFernMode,
  ]);

  useEffect(() => {
    if (!settingsArtworkTheme || !albumArtUrl) {
      setMusicAccent('');
      return;
    }
    const isLight = document.documentElement.classList.contains('light-mode');
    const cacheKey = `${isLight ? 'L' : 'D'}:${albumArtUrl}`;
    const cached = musicAccentCache.current.get(cacheKey);
    if (cached !== undefined) {
      setMusicAccent(cached);
      return;
    }
    let cancelled = false;
    artAccent(albumArtUrl, isLight).then((accent) => {
      if (musicAccentCache.current.size >= 32) {
        const firstKey = musicAccentCache.current.keys().next().value;
        if (firstKey) musicAccentCache.current.delete(firstKey);
      }
      musicAccentCache.current.set(cacheKey, accent);
      if (!cancelled) setMusicAccent(accent);
    });
    return () => {
      cancelled = true;
    };
  }, [albumArtUrl, settingsArtworkTheme]);

  // Native Windows Media Controls - Listen for updates from background worker
  useEffect(() => {
    const applyMedia = (incoming: MediaInfo | null) => {
      if (!incoming) return;

      const prev = mediaInfoRef.current;
      const { artwork_unchanged, ...rest } = incoming;
      const info: MediaInfo = artwork_unchanged ? { ...rest, artwork: prev.artwork } : rest;
      const prevArt = prev.artwork?.[0];
      const nextArt = info.artwork?.[0];
      const artChanged = prevArt !== nextArt;

      if (
        prev.title === info.title &&
        prev.artist === info.artist &&
        prev.is_playing === info.is_playing &&
        prev.has_media === info.has_media &&
        !artChanged &&
        prev.position_ms === info.position_ms &&
        prev.duration_ms === info.duration_ms
      ) {
        return;
      }

      mediaInfoRef.current = info;
      setMediaInfo(info);
      setIsPlaying(info.is_playing);

      if (info.artwork && info.artwork.length > 0) {
        const newArt = info.artwork[0];
        if (prevArt !== newArt) {
          setAlbumArtKey((k) => k + 1);
          setAlbumArtUrl(newArt);
        }
      } else {
        setAlbumArtUrl(null);
      }
    };

    const unlisten = listen<MediaInfo>('media-update', (event) => applyMedia(event.payload));
    invoke<MediaInfo | null>('get_media_info').then(applyMedia).catch(() => {});

    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  // Close compact media player expansions when notch is unhovered or mode changes
  useEffect(() => {
    if (mediaLayout === 'compact') {
      setCompactVolumeExpanded(false);
    }
  }, [isHovered, mediaLayout, fernMode]);

  const togglePlayPause = useCallback(async () => {
    try {
      await invoke('media_play_pause');
      setIsPlaying(!isPlaying);
    } catch (e) {
      console.error('Failed to toggle play/pause:', e);
    }
  }, [isPlaying]);

  const skipNext = useCallback(async () => {
    try {
      await invoke('media_next');
    } catch (e) {
      console.error('Failed to skip next:', e);
    }
  }, []);

  const skipPrevious = useCallback(async () => {
    try {
      await invoke('media_previous');
    } catch (e) {
      console.error('Failed to skip previous:', e);
    }
  }, []);

  // Slide-push animation for prev/next buttons
  const prevFront = useAnimation();
  const prevBack = useAnimation();
  const nextFront = useAnimation();
  const nextBack = useAnimation();

  const animatePrev = useCallback(async () => {
    prevFront.set({ x: 0 });
    prevBack.set({ x: 30 });
    prevFront.start({ x: -30, transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] } });
    await prevBack.start({ x: 0, transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] } });
    skipPrevious();
  }, [skipPrevious, prevFront, prevBack]);

  const animateNext = useCallback(async () => {
    nextFront.set({ x: 0 });
    nextBack.set({ x: -30 });
    nextFront.start({ x: 30, transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] } });
    await nextBack.start({ x: 0, transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] } });
    skipNext();
  }, [skipNext, nextFront, nextBack]);

  // Music mode shows any time we have media info (playing or paused) and music mode setting is enabled
  const isMusicMode = mediaInfo.has_media && fernMode === 'music' && settingsMusicModeEnabled;

  // Keep Fern's smooth dark/glass surface + ambient glow intact; only tint the accent bar/visualizer.
  const musicTint =
    isMusicMode && settingsArtworkTheme && musicAccent
      ? ({ '--music-accent': musicAccent } as CSSProperties)
      : undefined;

  return {
    isPlaying,
    mediaInfo,
    albumArtUrl,
    albumArtKey,
    compactVolumeExpanded,
    setCompactVolumeExpanded,
    manualMusicRef,
    isMusicMode,
    musicTint,
    lyrics,
    lyricsLoading,
    togglePlayPause,
    skipNext,
    skipPrevious,
    prevFront,
    prevBack,
    nextFront,
    nextBack,
    animatePrev,
    animateNext,
  };
}
