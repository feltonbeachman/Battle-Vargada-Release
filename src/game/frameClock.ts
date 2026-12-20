/**
 * Monotonic single-loop frame clock utilities.
 * Prevents duplicate requestAnimationFrame loops (e.g. iframe focus/throttle watchdog
 * restarts on itch.io) and high-refresh / duplicate timestamps from hyperthrottling
 * game simulation speed.
 */

export const MAX_FRAME_DT_SEC = 0.05;
export const MIN_FRAME_ELAPSED_MS = 0.5;

export interface FrameDeltaResult {
  dt: number;
  shouldStep: boolean;
  nextLastTimeMs: number;
}

/**
 * Computes a safe simulation delta in seconds from monotonic `performance.now()` timestamps.
 * - Rejects duplicate or backward timestamps (`elapsedMs < 0.5ms`) instead of injecting a
 *   synthetic positive dt, preventing same-frame multi-ticks.
 * - Caps large frame hitches / tab-resume jumps to `MAX_FRAME_DT_SEC` (50ms).
 */
export function computeSafeFrameDeltaSec(
  nowMs: number,
  lastTimeMs: number,
): FrameDeltaResult {
  if (!Number.isFinite(nowMs) || !Number.isFinite(lastTimeMs) || lastTimeMs <= 0) {
    return {
      dt: 0,
      shouldStep: false,
      nextLastTimeMs: Number.isFinite(nowMs) ? nowMs : 0,
    };
  }
  const elapsedMs = nowMs - lastTimeMs;
  if (elapsedMs < MIN_FRAME_ELAPSED_MS) {
    return {
      dt: 0,
      shouldStep: false,
      nextLastTimeMs: Math.max(lastTimeMs, nowMs),
    };
  }
  const dt = Math.min(MAX_FRAME_DT_SEC, elapsedMs / 1000);
  return {
    dt,
    shouldStep: true,
    nextLastTimeMs: nowMs,
  };
}

/**
 * Generation-guarded scheduler ensuring at most ONE active animation frame callback
 * can ever execute or re-schedule itself at a time.
 */
export class SingleLoopScheduler {
  private activeToken = 0;
  private rafHandle: number | null = null;
  private timerHandle: number | null = null;
  private disposed = false;

  public schedule(
    callback: (token: number) => void,
    requestFn: (cb: FrameRequestCallback) => number,
    cancelFn: (id: number) => void,
  ): number {
    if (this.disposed) return 0;
    this.cancelPending(cancelFn);
    const token = ++this.activeToken;
    this.rafHandle = requestFn(() => {
      this.rafHandle = null;
      if (this.disposed || token !== this.activeToken) return;
      callback(token);
    });
    return token;
  }

  public scheduleDelayed(
    delayMs: number,
    callback: (token: number) => void,
    requestFn: (cb: FrameRequestCallback) => number,
    cancelFn: (id: number) => void,
    setTimeoutFn: (fn: () => void, ms: number) => number,
    clearTimeoutFn: (id: number) => void,
  ): number {
    if (this.disposed) return 0;
    this.cancelPending(cancelFn, clearTimeoutFn);
    const token = ++this.activeToken;
    this.timerHandle = setTimeoutFn(() => {
      this.timerHandle = null;
      if (this.disposed || token !== this.activeToken) return;
      this.rafHandle = requestFn(() => {
        this.rafHandle = null;
        if (this.disposed || token !== this.activeToken) return;
        callback(token);
      });
    }, delayMs);
    return token;
  }

  public isCurrent(token: number): boolean {
    return !this.disposed && token === this.activeToken;
  }

  public hasPending(): boolean {
    return this.rafHandle !== null || this.timerHandle !== null;
  }

  public cancelPending(
    cancelFn?: (id: number) => void,
    clearTimeoutFn?: (id: number) => void,
  ): void {
    if (this.rafHandle !== null) {
      try {
        cancelFn?.(this.rafHandle);
      } catch {
        // ignore
      }
      this.rafHandle = null;
    }
    if (this.timerHandle !== null) {
      try {
        clearTimeoutFn?.(this.timerHandle);
      } catch {
        // ignore
      }
      this.timerHandle = null;
    }
  }

  public dispose(
    cancelFn?: (id: number) => void,
    clearTimeoutFn?: (id: number) => void,
  ): void {
    this.disposed = true;
    this.activeToken += 1;
    this.cancelPending(cancelFn, clearTimeoutFn);
  }
}
