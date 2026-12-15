export const ICON_RETRY_DELAYS_MS = [1500, 4000, 10000, 30000] as const;

interface FailureState {
  attempts: number;
  nextRetryAt: number;
}

export interface IconRetryTracker {
  tryBegin: (key: string, now: number) => boolean;
  markSuccess: (key: string) => void;
  markFailure: (key: string, now: number) => number | null;
  resetKey: (key: string) => void;
  clear: () => void;
}

/**
 * Deduplicates concurrent dock icon lookups and enforces exponential-like backoff
 * so missing icons recover reliably without triggering a poll-driven IPC storm.
 */
export function createIconRetryTracker(
  delaysMs: readonly number[] = ICON_RETRY_DELAYS_MS,
): IconRetryTracker {
  const inFlight = new Set<string>();
  const failed = new Map<string, FailureState>();

  return {
    tryBegin(key: string, now: number): boolean {
      if (inFlight.has(key)) return false;
      const prev = failed.get(key);
      if (prev) {
        if (prev.attempts > delaysMs.length) return false;
        if (now < prev.nextRetryAt) return false;
      }
      inFlight.add(key);
      return true;
    },

    markSuccess(key: string): void {
      inFlight.delete(key);
      failed.delete(key);
    },

    markFailure(key: string, now: number): number | null {
      inFlight.delete(key);
      const prevAttempts = failed.get(key)?.attempts ?? 0;
      if (prevAttempts < delaysMs.length) {
        const delay = delaysMs[prevAttempts];
        failed.set(key, { attempts: prevAttempts + 1, nextRetryAt: now + delay });
        return delay;
      }
      failed.set(key, {
        attempts: delaysMs.length + 1,
        nextRetryAt: Number.POSITIVE_INFINITY,
      });
      return null;
    },

    resetKey(key: string): void {
      inFlight.delete(key);
      failed.delete(key);
    },

    clear(): void {
      inFlight.clear();
      failed.clear();
    },
  };
}
