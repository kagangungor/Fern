export function computeTimerEndAt(nowMs: number, seconds: number): number {
  return nowMs + Math.max(0, seconds) * 1000;
}

export function computeRemainingSeconds(endAtMs: number, nowMs: number): number {
  if (endAtMs <= nowMs) return 0;
  return Math.ceil((endAtMs - nowMs) / 1000);
}
