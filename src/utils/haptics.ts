/**
 * Restrained micro-haptic feedback helpers (8–15ms) and reduced-motion detection
 * for RONA UI interactions. Safely no-ops on unsupported platforms.
 */

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (document.documentElement?.dataset?.smoothMotion === 'off') {
      return true;
    }
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

function isAndroidHapticCapable(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return false;
  }
  try {
    if (typeof document !== 'undefined' && document.documentElement?.dataset?.haptics === 'off') {
      return false;
    }
    const win = typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : null;
    const cap = win?.Capacitor as { isNativePlatform?: () => boolean } | undefined;
    if (cap?.isNativePlatform?.()) return true;
    if (typeof document !== 'undefined' && document.documentElement?.dataset?.nativeAndroid === 'true') {
      return true;
    }
    return /Android/i.test(navigator.userAgent || '');
  } catch {
    return false;
  }
}

function clampHapticMs(ms: number): number {
  if (!Number.isFinite(ms)) return 10;
  return Math.max(8, Math.min(15, Math.round(ms)));
}

/**
 * Light tactile tick (default 10ms, clamped 8–15ms) for tab/toggle switches and destructive confirmations.
 */
export function triggerLightHaptic(durationMs = 10): boolean {
  if (!isAndroidHapticCapable()) return false;
  try {
    return Boolean(navigator.vibrate(clampHapticMs(durationMs)));
  } catch {
    return false;
  }
}

/**
 * Subtle success pulse (default 14ms, clamped 8–15ms) for completed generation, download, or conversion.
 */
export function triggerSuccessHaptic(durationMs = 14): boolean {
  if (!isAndroidHapticCapable()) return false;
  try {
    return Boolean(navigator.vibrate(clampHapticMs(durationMs)));
  } catch {
    return false;
  }
}

/**
 * Crisp selection tick (9ms) for gallery column changes and drag-selection range steps.
 */
export function hapticSelection(): boolean {
  return triggerLightHaptic(9);
}

/**
 * Medium confirmation pulse (15ms) for entering long-press multi-select mode.
 */
export function hapticMedium(): boolean {
  return triggerSuccessHaptic(15);
}
