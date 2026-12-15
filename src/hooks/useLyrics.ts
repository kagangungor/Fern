import { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { LyricsPayload } from '../components/SyncedLyricsView';

export interface LyricsLoadingInput {
  isOpen: boolean;
  enabled: boolean;
  trackKey: string;
  loadedTrackKey: string;
  settledNullCycle: number;
  openCycle: number;
  fetching: boolean;
}

export function resolveLyricsLoading({
  isOpen,
  enabled,
  trackKey,
  loadedTrackKey,
  settledNullCycle,
  openCycle,
  fetching,
}: LyricsLoadingInput): boolean {
  if (!isOpen || !enabled || !trackKey) return false;
  if (loadedTrackKey === trackKey) return false;
  if (fetching) return true;
  return settledNullCycle !== openCycle;
}

export function useLyrics(
  title: string,
  artist: string,
  durationMs: number | undefined,
  isOpen: boolean,
  enabled: boolean
) {
  const [lyrics, setLyrics] = useState<LyricsPayload | null>(null);
  const [fetching, setFetching] = useState(false);
  const [settledNullCycle, setSettledNullCycle] = useState(0);

  const trackKey = title.trim() ? `${artist.trim()}|${title.trim()}` : '';
  const requestIdRef = useRef(0);
  const loadedTrackKeyRef = useRef('');
  const durationRef = useRef(durationMs);
  durationRef.current = durationMs;

  const prevOpenRef = useRef(isOpen);
  const openCycleRef = useRef(isOpen ? 1 : 0);
  if (isOpen && !prevOpenRef.current) {
    openCycleRef.current += 1;
  }
  prevOpenRef.current = isOpen;
  const openCycle = openCycleRef.current;

  // Immediately clear stale lyrics and invalidate any in-flight request when the track changes
  useEffect(() => {
    requestIdRef.current += 1;
    loadedTrackKeyRef.current = '';
    setLyrics(null);
    setFetching(false);
    setSettledNullCycle(0);
  }, [trackKey]);

  // Fetch lyrics when the drawer is open and enabled
  useEffect(() => {
    if (!isOpen || !enabled || !trackKey) {
      setFetching(false);
      return;
    }

    // If a previous fetch for this track returned null and user re-opened the drawer, allow retry;
    // otherwise skip duplicate fetches for the already-loaded track.
    if (loadedTrackKeyRef.current === trackKey) {
      return;
    }

    const reqId = ++requestIdRef.current;
    const cycle = openCycle;
    setFetching(true);

    const dur = durationRef.current;
    invoke<LyricsPayload | null>('get_lyrics', {
      title: title.trim(),
      artist: artist.trim() || null,
      durationMs: dur ? Math.round(dur) : null,
    })
      .then((res) => {
        if (requestIdRef.current !== reqId) return;
        if (res) {
          loadedTrackKeyRef.current = trackKey;
        } else {
          setSettledNullCycle(cycle);
        }
        setLyrics(res);
      })
      .catch((err) => {
        if (requestIdRef.current !== reqId) return;
        console.warn('[lyrics] fetch failed:', err);
        setSettledNullCycle(cycle);
        setLyrics(null);
      })
      .finally(() => {
        if (requestIdRef.current === reqId) {
          setFetching(false);
        }
      });
  }, [isOpen, enabled, trackKey, title, artist, openCycle]);

  const lyricsLoading = resolveLyricsLoading({
    isOpen,
    enabled,
    trackKey,
    loadedTrackKey: loadedTrackKeyRef.current,
    settledNullCycle,
    openCycle,
    fetching,
  });

  return { lyrics, lyricsLoading };
}
