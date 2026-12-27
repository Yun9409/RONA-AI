import { useEffect, useRef } from 'react';

export const OFFLINE_BACKOFF_DELAYS_MS = [5_000, 15_000, 60_000] as const;

export interface VisibilityIntervalOptions {
  /**
   * When true (default), invokes the callback once immediately whenever the document
   * transitions from hidden/paused back to visible so UI state catches up without waiting a full tick.
   */
  runOnResume?: boolean;
  /**
   * Optional predicate checked before every tick (e.g. screen is active / expanded).
   */
  shouldRun?: () => boolean;
}

let nativePausedFlag = false;
let nativeLifecycleHookBound = false;

function ensureNativeLifecycleHook(): void {
  if (nativeLifecycleHookBound || typeof window === 'undefined') return;
  nativeLifecycleHookBound = true;
  window.addEventListener('kora:native-pause', () => {
    nativePausedFlag = true;
  });
  window.addEventListener('kora:native-resume', () => {
    nativePausedFlag = false;
  });
  window.addEventListener('pagehide', () => {
    nativePausedFlag = true;
  });
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      nativePausedFlag = document.visibilityState === 'hidden';
    });
  }
}

export function isDocumentHidden(): boolean {
  ensureNativeLifecycleHook();
  return nativePausedFlag || (typeof document !== 'undefined' && document.visibilityState === 'hidden');
}

/**
 * Schedules a UI polling interval that automatically pauses while
 * backgrounded (`visibilitychange` hidden, `pagehide`, or native Android `kora:native-pause`)
 * and resumes when returning to foreground (`visibilitychange` visible or `kora:native-resume`).
 */
export function createVisibilityAwareInterval(
  callback: () => void,
  intervalMs: number,
  options: VisibilityIntervalOptions = {}
): () => void {
  if (typeof window === 'undefined' || !Number.isFinite(intervalMs) || intervalMs <= 0) {
    return () => {};
  }
  ensureNativeLifecycleHook();
  const runOnResume = options.runOnResume !== false;
  const shouldRun = options.shouldRun;
  let timerId: number | null = null;
  let disposed = false;

  const canRunNow = () => !disposed && !isDocumentHidden() && (!shouldRun || shouldRun());

  const stopTimer = () => {
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
  };

  const startTimer = () => {
    if (timerId !== null || !canRunNow()) return;
    timerId = window.setInterval(() => {
      if (!canRunNow()) {
        stopTimer();
        return;
      }
      callback();
    }, intervalMs);
  };

  const onPause = () => {
    if (disposed) return;
    stopTimer();
  };

  const onResume = () => {
    if (disposed || !canRunNow()) return;
    startTimer();
    if (runOnResume) {
      callback();
    }
  };

  const onVisibilityChange = () => {
    if (disposed) return;
    if (isDocumentHidden()) {
      onPause();
    } else {
      onResume();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  window.addEventListener('kora:native-pause', onPause);
  window.addEventListener('pagehide', onPause);
  window.addEventListener('kora:native-resume', onResume);

  if (canRunNow()) {
    startTimer();
  }

  return () => {
    disposed = true;
    stopTimer();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    window.removeEventListener('kora:native-pause', onPause);
    window.removeEventListener('pagehide', onPause);
    window.removeEventListener('kora:native-resume', onResume);
  };
}

/**
 * Exponential backoff poller (5s -> 15s -> 60s -> stop on consecutive failures)
 * that pauses immediately when backgrounded/paused and resets on foreground resume or online event.
 */
export function createBackoffVisibilityPoller(
  task: () => Promise<boolean> | boolean,
  baseIntervalMs: number,
  options: VisibilityIntervalOptions & { backoffDelaysMs?: readonly number[] } = {}
): () => void {
  if (typeof window === 'undefined' || !Number.isFinite(baseIntervalMs) || baseIntervalMs <= 0) {
    return () => {};
  }
  ensureNativeLifecycleHook();
  const runOnResume = options.runOnResume !== false;
  const shouldRun = options.shouldRun;
  const delays = options.backoffDelaysMs || OFFLINE_BACKOFF_DELAYS_MS;
  let timerId: number | null = null;
  let disposed = false;
  let inFlight = false;
  let consecutiveFailures = 0;

  const canRunNow = () => !disposed && !isDocumentHidden() && (!shouldRun || shouldRun());

  const clearTimer = () => {
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
  };

  const schedule = (delayMs: number) => {
    clearTimer();
    if (!canRunNow()) return;
    timerId = window.setTimeout(() => {
      timerId = null;
      void runTick();
    }, delayMs);
  };

  const runTick = async () => {
    if (inFlight || !canRunNow()) return;
    inFlight = true;
    let ok = false;
    try {
      ok = Boolean(await task());
    } catch {
      ok = false;
    } finally {
      inFlight = false;
    }
    if (!canRunNow()) return;
    if (ok) {
      consecutiveFailures = 0;
      schedule(baseIntervalMs);
    } else {
      consecutiveFailures += 1;
      if (consecutiveFailures <= delays.length) {
        schedule(delays[consecutiveFailures - 1]);
      }
      // After exhausting backoff (5s -> 15s -> 60s), stop polling until foreground resume or online.
    }
  };

  const onPause = () => {
    clearTimer();
  };

  const onResume = () => {
    if (!canRunNow()) return;
    consecutiveFailures = 0;
    if (runOnResume) {
      void runTick();
    } else {
      schedule(baseIntervalMs);
    }
  };

  const onVisibilityChange = () => {
    if (isDocumentHidden()) onPause();
    else onResume();
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  window.addEventListener('kora:native-pause', onPause);
  window.addEventListener('pagehide', onPause);
  window.addEventListener('kora:native-resume', onResume);
  window.addEventListener('online', onResume);

  if (canRunNow()) {
    schedule(baseIntervalMs);
  }

  return () => {
    disposed = true;
    clearTimer();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    window.removeEventListener('kora:native-pause', onPause);
    window.removeEventListener('pagehide', onPause);
    window.removeEventListener('kora:native-resume', onResume);
    window.removeEventListener('online', onResume);
  };
}

export function useVisibilityAwareInterval(
  callback: () => void,
  intervalMs: number | null,
  options: VisibilityIntervalOptions & { enabled?: boolean } = {}
): void {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;
  const enabled = options.enabled !== false;
  const runOnResume = options.runOnResume !== false;

  useEffect(() => {
    if (!enabled || intervalMs === null || intervalMs <= 0) return;
    return createVisibilityAwareInterval(() => callbackRef.current(), intervalMs, {
      runOnResume,
    });
  }, [enabled, intervalMs, runOnResume]);
}
