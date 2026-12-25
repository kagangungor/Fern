export type MediaToastPosition =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";

export type MediaToastDurationMs = 2000 | 3000 | 4000;

export interface MediaToastPayload {
  generation: number;
  seq: number;
  title: string;
  artist: string;
  source_name: string;
  artwork: string | null;
  position: MediaToastPosition;
  duration_ms: number;
  scale: number;
  fullscreen: boolean;
}

export interface MediaToastArtworkPatch {
  seq: number;
  artwork: string;
}

export function formatMediaToastSubtitle(artist: string, sourceName: string): string {
  const cleanArtist = artist.trim();
  const cleanSource = sourceName.trim();
  if (cleanArtist && cleanSource) {
    return `${cleanArtist} · ${cleanSource}`;
  }
  return cleanArtist || cleanSource;
}

export function getEnterOffset(position: MediaToastPosition): { x: number; y: number } {
  const isRight = position === "top-right" || position === "bottom-right";
  return { x: isRight ? 14 : -14, y: 0 };
}

export function normalizeToastPosition(raw: string | null | undefined): MediaToastPosition {
  const normalized = raw?.trim().toLowerCase();
  if (
    normalized === "top-left" ||
    normalized === "top-right" ||
    normalized === "bottom-left" ||
    normalized === "bottom-right"
  ) {
    return normalized;
  }
  return "top-left";
}

export function normalizeToastDuration(
  raw: string | number | null | undefined
): MediaToastDurationMs {
  const normalized = typeof raw === "number" ? String(raw) : raw?.trim();
  if (normalized === "2000") return 2000;
  if (normalized === "4000") return 4000;
  return 3000;
}
