export const DEFAULT_HOME_TILE_OPACITY = 80;
export const MIN_HOME_TILE_OPACITY = 0;
export const MAX_HOME_TILE_OPACITY = 100;
export const HOME_TILE_OPACITY_STORAGE_KEY = 'rona_home_tile_opacity_v1';

export const DEFAULT_TILE_TRANSPARENCY = 100 - DEFAULT_HOME_TILE_OPACITY;
export const MIN_TILE_TRANSPARENCY = 0;
export const MAX_TILE_TRANSPARENCY = 100;
export const TILE_SURFACE_MIN_ALPHA_LIGHT = 0.16;
export const TILE_SURFACE_MIN_ALPHA_DARK = 0.18;

export interface HomeTileOpacityCssValues {
  percent: number;
  opacityVar: string;
  alphaVar: string;
  sheenAlphaVar: string;
  blurPxVar: string;
  isTransparent: boolean;
  transparencyPercent: number;
  cardAlphaLight: number;
  cardAlphaDark: number;
  cardHoverAlphaLight: number;
  cardHoverAlphaDark: number;
  cardBlurPxVar: string;
  cardSheenScaleVar: string;
}

export function clampTileTransparency(value: unknown): number {
  if (value === null || value === undefined || value === '') {
    return DEFAULT_TILE_TRANSPARENCY;
  }
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) {
    return DEFAULT_TILE_TRANSPARENCY;
  }
  return Math.min(
    MAX_TILE_TRANSPARENCY,
    Math.max(MIN_TILE_TRANSPARENCY, Math.round(num))
  );
}

export function homeTileOpacityToTransparency(
  homeTileOpacity: unknown,
  legacyGlassMode?: 'crystal' | 'balanced' | 'solid'
): number {
  if (
    homeTileOpacity !== null &&
    homeTileOpacity !== undefined &&
    homeTileOpacity !== '' &&
    Number.isFinite(Number(homeTileOpacity))
  ) {
    return 100 - clampHomeTileOpacity(homeTileOpacity);
  }
  if (legacyGlassMode === 'solid') return 0;
  if (legacyGlassMode === 'balanced') return 40;
  if (legacyGlassMode === 'crystal') return 70;
  return DEFAULT_TILE_TRANSPARENCY;
}

export function transparencyToHomeTileOpacity(transparency: unknown): number {
  return 100 - clampTileTransparency(transparency);
}

export function transparencyToLegacyGlassMode(
  transparency: unknown
): 'solid' | 'balanced' | 'crystal' {
  const t = clampTileTransparency(transparency);
  if (t <= 15) return 'solid';
  if (t <= 55) return 'balanced';
  return 'crystal';
}

/**
 * Linear interpolation keeping readable frosted-glass floor at 100% transparency:
 * alpha = minAlpha + (1 - minAlpha) * (1 - transparency / 100)
 * - 0% transparency -> 1.00 (opaque, zero background bleed)
 * - 100% transparency -> 0.16 (light) / 0.18 (dark)
 */
export function computeTileSurfaceAlpha(
  transparency: unknown,
  isDark: boolean
): number {
  const t = clampTileTransparency(transparency);
  const minAlpha = isDark ? TILE_SURFACE_MIN_ALPHA_DARK : TILE_SURFACE_MIN_ALPHA_LIGHT;
  return Number((minAlpha + (1 - minAlpha) * (1 - t / 100)).toFixed(4));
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

  const transparencyPercent = 100 - percent;
  const cardAlphaLight = computeTileSurfaceAlpha(transparencyPercent, false);
  const cardAlphaDark = computeTileSurfaceAlpha(transparencyPercent, true);
  const cardHoverAlphaLight = Math.min(1, Number((cardAlphaLight + 0.08).toFixed(4)));
  const cardHoverAlphaDark = Math.min(1, Number((cardAlphaDark + 0.08).toFixed(4)));
  const cardBlurPx =
    transparencyPercent <= 0 ? 0 : Math.round(4 + (transparencyPercent / 100) * 14);
  const cardSheenScale = Number((transparencyPercent / 100).toFixed(4));

  return {
    percent,
    opacityVar: `${percent}%`,
    alphaVar: String(alpha),
    sheenAlphaVar: String(sheenAlpha),
    blurPxVar: `${blurPx}px`,
    isTransparent: percent <= 12,
    transparencyPercent,
    cardAlphaLight,
    cardAlphaDark,
    cardHoverAlphaLight,
    cardHoverAlphaDark,
    cardBlurPxVar: `${cardBlurPx}px`,
    cardSheenScaleVar: String(cardSheenScale),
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
    root.style.setProperty('--rona-tile-transparency', `${computed.transparencyPercent}%`);
    root.style.setProperty('--rona-card-alpha-light', String(computed.cardAlphaLight));
    root.style.setProperty('--rona-card-alpha-dark', String(computed.cardAlphaDark));
    root.style.setProperty('--rona-card-hover-alpha-light', String(computed.cardHoverAlphaLight));
    root.style.setProperty('--rona-card-hover-alpha-dark', String(computed.cardHoverAlphaDark));
    root.style.setProperty('--rona-card-blur-px', computed.cardBlurPxVar);
    root.style.setProperty('--rona-card-sheen-scale', computed.cardSheenScaleVar);
    root.dataset.tileTransparent = computed.isTransparent ? 'true' : 'false';
  }
  return computed;
}
