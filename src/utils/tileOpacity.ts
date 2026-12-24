export const DEFAULT_HOME_TILE_OPACITY = 80;
export const MIN_HOME_TILE_OPACITY = 0;
export const MAX_HOME_TILE_OPACITY = 100;
export const HOME_TILE_OPACITY_STORAGE_KEY = 'rona_home_tile_opacity_v1';

export interface HomeTileOpacityCssValues {
  percent: number;
  opacityVar: string;
  alphaVar: string;
  sheenAlphaVar: string;
  blurPxVar: string;
  isTransparent: boolean;
}

export function clampHomeTileOpacity(value: unknown): number {
  if (value === null || value === undefined || value === '') {
    return DEFAULT_HOME_TILE_OPACITY;
  }
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) {
    return DEFAULT_HOME_TILE_OPACITY;
  }
  return Math.min(
    MAX_HOME_TILE_OPACITY,
    Math.max(MIN_HOME_TILE_OPACITY, Math.round(num))
  );
}

export function computeHomeTileOpacityCssValues(
  value: unknown
): HomeTileOpacityCssValues {
  const percent = clampHomeTileOpacity(value);
  const alpha = Number((percent / 100).toFixed(4));
  const sheenAlpha = Number((alpha * 0.85).toFixed(4));
  // Disable glass blur at 0% (clear waves behind tile) and 100% (solid opaque tile saves GPU)
  const blurPx =
    percent <= 2 || percent >= 100 ? 0 : Math.max(2, Math.round(alpha * 16));

  return {
    percent,
    opacityVar: `${percent}%`,
    alphaVar: String(alpha),
    sheenAlphaVar: String(sheenAlpha),
    blurPxVar: `${blurPx}px`,
    isTransparent: percent <= 12,
  };
}

export function loadPersistedHomeTileOpacity(
  storage: Pick<Storage, 'getItem'> | null | undefined =
    typeof localStorage !== 'undefined' ? localStorage : null
): number {
  if (!storage) return DEFAULT_HOME_TILE_OPACITY;
  try {
    const raw = storage.getItem(HOME_TILE_OPACITY_STORAGE_KEY);
    if (raw === null || raw.trim() === '') {
      return DEFAULT_HOME_TILE_OPACITY;
    }
    return clampHomeTileOpacity(Number(raw));
  } catch {
    return DEFAULT_HOME_TILE_OPACITY;
  }
}

export function savePersistedHomeTileOpacity(
  value: unknown,
  storage: Pick<Storage, 'setItem'> | null | undefined =
    typeof localStorage !== 'undefined' ? localStorage : null
): number {
  const clamped = clampHomeTileOpacity(value);
  if (storage) {
    try {
      storage.setItem(HOME_TILE_OPACITY_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage quota or privacy-mode errors
    }
  }
  return clamped;
}

export function applyHomeTileOpacityCssVars(
  value: unknown,
  root: HTMLElement | null | undefined =
    typeof document !== 'undefined' ? document.documentElement : null
): HomeTileOpacityCssValues {
  const computed = computeHomeTileOpacityCssValues(value);
  if (root) {
    root.style.setProperty('--rona-tile-opacity', computed.opacityVar);
    root.style.setProperty('--rona-tile-bg-alpha', computed.alphaVar);
    root.style.setProperty('--rona-tile-sheen-alpha', computed.sheenAlphaVar);
    root.style.setProperty('--rona-tile-blur-px', computed.blurPxVar);
    root.dataset.tileTransparent = computed.isTransparent ? 'true' : 'false';
  }
  return computed;
}
