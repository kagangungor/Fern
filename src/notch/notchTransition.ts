export const NOTCH_RECT_RESIZE_THROTTLE_MS = 60;

const DEFAULT_WIDTH_SPRING = { type: "spring" as const, stiffness: 400, damping: 38 };
const DEFAULT_HEIGHT_SPRING = { type: "spring" as const, stiffness: 450, damping: 29 };
const MUSIC_RESIZE_SPRING = { type: "spring" as const, stiffness: 450, damping: 42 };
const AI_SIZE_TWEEN = {
  type: "tween" as const,
  duration: 0.16,
  ease: [0.22, 1, 0.36, 1] as const,
};

export const AI_PANEL_ENTER_TRANSITION = {
  duration: 0.14,
  ease: "easeOut" as const,
  delay: 0.165,
};

export function shouldUseSmoothMusicSpring(prevHovered: boolean, isExpandedMusic: boolean): boolean {
  return prevHovered && isExpandedMusic;
}

export function shouldUseSmoothAiSpring(_prevHovered: boolean, isExpandedAi: boolean): boolean {
  return isExpandedAi;
}

export function resolveCompactLyricsSlotHeight(
  isLyricsOpen: boolean,
  hasProgressBar: boolean,
  hasToggledLyrics: boolean
): number | null {
  if (hasToggledLyrics) return null;
  if (isLyricsOpen) return hasProgressBar ? 124 : 123;
  return hasProgressBar ? 2 : 1;
}

export function resolveNotchSizeTransition(
  useSmoothMusicSpring: boolean,
  useSmoothAiSpring = false
) {
  if (useSmoothAiSpring) {
    return {
      width: AI_SIZE_TWEEN,
      height: AI_SIZE_TWEEN,
    };
  }
  if (useSmoothMusicSpring) {
    return {
      width: MUSIC_RESIZE_SPRING,
      height: MUSIC_RESIZE_SPRING,
    };
  }
  return {
    width: DEFAULT_WIDTH_SPRING,
    height: DEFAULT_HEIGHT_SPRING,
  };
}
