import { useEffect, useRef } from 'react';

export interface VisibilityIntervalOptions {
  /**
   * When true (default), invokes the callback once immediately whenever the document
   * transitions from hidden back to visible so UI state catches up without waiting a full tick.
   */
  runOnResume?: boolean;
}

export function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/**
 * Schedules a UI polling interval that automatically pauses while
 * `document.visibilityState === 'hidden'` and resumes when returning to foreground.
 * Does not affect native Android foreground services or server listeners.
 */
export function createVisibilityAwareInterval(
  callback: () => void,
  intervalMs: number,
  options: VisibilityIntervalOptions = {}
): () => void {
  if (typeof window === 'undefined' || !Number.isFinite(intervalMs) || intervalMs <= 0) {
    return () => {};
  }
  const runOnResume = options.runOnResume !== false;
  let timerId: number | null = null;
  let disposed = false;

  const stopTimer = () => {
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
  };

  const startTimer = () => {
    if (disposed || timerId !== null || isDocumentHidden()) return;
    timerId = window.setInterval(() => {
      if (disposed || isDocumentHidden()) {
        stopTimer();
        return;
      }
      callback();
    }, intervalMs);
  };

  const onVisibilityChange = () => {
    if (disposed) return;
    if (isDocumentHidden()) {
      stopTimer();
    } else {
      startTimer();
      if (runOnResume) {
        callback();
      }
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  if (!isDocumentHidden()) {
    startTimer();
  }

  return () => {
    disposed = true;
    stopTimer();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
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
