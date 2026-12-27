import type { GallerySourceType, GeneratedImageItem } from '../types/studio';
import { extractImageMetadataFromDataUrl } from './imageMetadataExtractor';

export type GallerySourceFilter = 'all' | GallerySourceType;
export type GalleryMediaFilter = 'all' | 'image' | 'video';
export type GallerySortOption = 'newest' | 'oldest' | 'model' | 'resolution' | 'favorite';
export type GalleryAspectFilter =
  | 'all'
  | 'portrait'
  | 'square'
  | 'landscape'
  | '2:3'
  | '3:4'
  | '9:16'
  | '1:1'
  | '4:3'
  | '3:2'
  | '16:9';
export type GalleryLoraMatchMode = 'any' | 'all';

export interface GalleryIndexedMetadata {
  checkpoint?: string;
  loras: string[];
  width?: number;
  height?: number;
  indexedAt: number;
}

export interface GalleryFilterState {
  source: GallerySourceFilter;
  media: GalleryMediaFilter;
  checkpoint: string; // '' = all
  loras: string[];
  loraMatchMode: GalleryLoraMatchMode;
  aspect: GalleryAspectFilter;
  query: string;
}

export interface GalleryFacetOption {
  value: string;
  label: string;
  count: number;
}

export const GALLERY_FAVORITES_STORAGE_KEY = 'rona_gallery_favorites_v1';
export const GALLERY_META_INDEX_STORAGE_KEY = 'rona_gallery_meta_index_v1';
const META_INDEX_MAX_ENTRIES = 3000;

export const GALLERY_SORT_OPTIONS: ReadonlyArray<{ id: GallerySortOption; label: string }> = [
  { id: 'newest', label: '최신순' },
  { id: 'oldest', label: '오래된순' },
  { id: 'model', label: '모델명순' },
  { id: 'resolution', label: '해상도 큰 순' },
  { id: 'favorite', label: '즐겨찾기 우선' },
];

export const GALLERY_ORIENTATION_FILTERS: ReadonlyArray<{
  id: 'all' | 'portrait' | 'square' | 'landscape';
  label: string;
}> = [
  { id: 'all', label: '전체' },
  { id: 'portrait', label: '세로' },
  { id: 'square', label: '정사각' },
  { id: 'landscape', label: '가로' },
];

export const GALLERY_RATIO_PRESETS: ReadonlyArray<{
  id: '2:3' | '3:4' | '9:16' | '1:1' | '4:3' | '3:2' | '16:9';
  label: string;
  ratio: number;
}> = [
  { id: '2:3', label: '2:3', ratio: 2 / 3 },
  { id: '3:4', label: '3:4', ratio: 3 / 4 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '3:2', label: '3:2', ratio: 3 / 2 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
];

const PLACEHOLDER_MODELS = new Set([
  '',
  '가져온 이미지',
  '가져온 영상',
  'import',
  'unknown',
  'custom_api',
  'webui',
  'sd',
  'lana sd',
]);

// ============================================================================
// Row-Major Masonry Distribution (Left-to-Right: 1|2 / 3|4 / 5|6)
// ============================================================================

export function resolveGalleryColumnCount(containerWidth: number): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 2;
  if (containerWidth >= 1024) return 5;
  if (containerWidth >= 768) return 4;
  if (containerWidth >= 640) return 3;
  return 2;
}

/**
 * Distributes items across `columnCount` vertical columns in strict row-major order:
 * item 0 -> col 0, item 1 -> col 1, ..., item (c-1) -> col (c-1), item c -> col 0, ...
 * Visual reading order is strictly left-to-right (1|2, 3|4, 5|6) while preserving
 * every image's natural aspect ratio inside its column stack.
 */
export function distributeItemsRowMajor<T>(items: readonly T[], columnCount: number): T[][] {
  const safeCols = Math.max(1, Math.min(12, Math.floor(columnCount) || 1));
  const columns: T[][] = Array.from({ length: safeCols }, () => []);
  for (let i = 0; i < items.length; i += 1) {
    columns[i % safeCols].push(items[i]);
  }
  return columns;
}

// ============================================================================
// Favorites Storage (shared with gallery.toggleFavorite RPC)
// ============================================================================

export function readGalleryFavoriteIds(): Set<string> {
  try {
    if (typeof localStorage === 'undefined') return new Set();
    const raw = localStorage.getItem(GALLERY_FAVORITES_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === 'string' && v.length > 0));
    }
  } catch {
    // Ignore storage read error
  }
  return new Set();
}

export function writeGalleryFavoriteIds(ids: ReadonlySet<string>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(GALLERY_FAVORITES_STORAGE_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore storage write error
  }
}

export function toggleGalleryFavoriteId(
  current: ReadonlySet<string>,
  id: string
): { next: Set<string>; favorite: boolean } {
  const next = new Set(current);
  const favorite = !next.has(id);
  if (favorite) next.add(id);
  else next.delete(id);
  writeGalleryFavoriteIds(next);
  return { next, favorite };
}

// ============================================================================
// Metadata Normalization, Extraction & Persistent Cache
// ============================================================================

export function normalizeModelBaseName(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const base = trimmed.split(/[/\\]/).pop()?.trim() || trimmed;
  const cleaned = base
    .replace(/\.(safetensors|ckpt|gguf|pt|pth|bin|onnx)$/i, '')
    .trim();
  if (!cleaned || PLACEHOLDER_MODELS.has(cleaned.toLowerCase())) {
    return '';
  }
  return cleaned;
}

export function extractLoraNamesFromPrompt(prompt?: string | null): string[] {
  const text = String(prompt || '');
  if (!text || !text.includes('<')) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  const re = /<(?:lora|lyco|locon):([^:>]+)(?::[^>]+)?>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const normalized = normalizeModelBaseName(match[1]);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(normalized);
  }
  return found;
}

export function readGalleryMetaIndex(): Record<string, GalleryIndexedMetadata> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(GALLERY_META_INDEX_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, GalleryIndexedMetadata> = {};
    for (const [id, val] of Object.entries(parsed)) {
      if (!val || typeof val !== 'object') continue;
      const rec = val as Partial<GalleryIndexedMetadata>;
      const checkpoint =
        typeof rec.checkpoint === 'string' ? normalizeModelBaseName(rec.checkpoint) : undefined;
      const loras = Array.isArray(rec.loras)
        ? rec.loras
            .map((l) => (typeof l === 'string' ? normalizeModelBaseName(l) : ''))
            .filter(Boolean)
        : [];
      out[id] = {
        ...(checkpoint ? { checkpoint } : {}),
        loras,
        ...(typeof rec.width === 'number' && rec.width > 0 ? { width: rec.width } : {}),
        ...(typeof rec.height === 'number' && rec.height > 0 ? { height: rec.height } : {}),
        indexedAt: typeof rec.indexedAt === 'number' ? rec.indexedAt : 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function writeGalleryMetaIndex(index: Record<string, GalleryIndexedMetadata>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const entries = Object.entries(index);
    const trimmed =
      entries.length > META_INDEX_MAX_ENTRIES
        ? Object.fromEntries(
            entries
              .sort((a, b) => (b[1].indexedAt || 0) - (a[1].indexedAt || 0))
              .slice(0, META_INDEX_MAX_ENTRIES)
          )
        : index;
    localStorage.setItem(GALLERY_META_INDEX_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage write error
  }
}

export function extractGalleryMetadataForIndex(dataUrl?: string): GalleryIndexedMetadata {
  const now = Date.now();
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return { loras: [], indexedAt: now };
  }
  try {
    const parsed = extractImageMetadataFromDataUrl(dataUrl);
    if (!parsed || !parsed.hasMetadata) {
      return { loras: [], indexedAt: now };
    }
    const primaryModel =
      parsed.model ||
      parsed.models?.find((m) => m.role === 'checkpoint' || m.role === 'unet' || m.role === 'model')
        ?.name;
    const checkpoint = normalizeModelBaseName(primaryModel);
    const loraList: string[] = [];
    const seen = new Set<string>();
    for (const l of parsed.loras || []) {
      if (l.enabled === false) continue;
      const name = normalizeModelBaseName(l.name);
      if (!name) continue;
      const key = name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        loraList.push(name);
      }
    }
    for (const fromPrompt of extractLoraNamesFromPrompt(
      parsed.rawPositivePrompt || parsed.positivePrompt
    )) {
      const key = fromPrompt.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        loraList.push(fromPrompt);
      }
    }
    return {
      ...(checkpoint ? { checkpoint } : {}),
      loras: loraList,
      ...(parsed.width && parsed.width > 0 ? { width: parsed.width } : {}),
      ...(parsed.height && parsed.height > 0 ? { height: parsed.height } : {}),
      indexedAt: now,
    };
  } catch {
    return { loras: [], indexedAt: now };
  }
}

export interface ResolvedItemFilterMeta {
  checkpoint: string;
  loras: string[];
  width: number;
  height: number;
  pixels: number;
  orientation: 'portrait' | 'square' | 'landscape' | 'unknown';
  standardRatio: '2:3' | '3:4' | '9:16' | '1:1' | '4:3' | '3:2' | '16:9' | null;
  createdAtMs: number;
}

export function classifyAspectRatio(width: number, height: number): {
  orientation: 'portrait' | 'square' | 'landscape' | 'unknown';
  standardRatio: '2:3' | '3:4' | '9:16' | '1:1' | '4:3' | '3:2' | '16:9' | null;
} {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { orientation: 'unknown', standardRatio: null };
  }
  const ratio = width / height;
  const orientation: 'portrait' | 'square' | 'landscape' =
    Math.abs(ratio - 1) <= 0.06 ? 'square' : ratio < 1 ? 'portrait' : 'landscape';

  let bestId: '2:3' | '3:4' | '9:16' | '1:1' | '4:3' | '3:2' | '16:9' | null = null;
  let bestRelDiff = 0.055; // 5.5% tolerance (e.g., 832x1216 -> 0.684 vs 2:3 0.667, 896x1152 -> 0.778 vs 3:4 0.75)
  for (const preset of GALLERY_RATIO_PRESETS) {
    const relDiff = Math.abs(ratio - preset.ratio) / preset.ratio;
    if (relDiff <= bestRelDiff) {
      bestRelDiff = relDiff;
      bestId = preset.id;
    }
  }
  return { orientation, standardRatio: bestId };
}

export function resolveGalleryItemMeta(
  item: GeneratedImageItem,
  metaIndex?: Record<string, GalleryIndexedMetadata>
): ResolvedItemFilterMeta {
  const indexed = metaIndex?.[item.id];
  const itemCheckpoint = normalizeModelBaseName(item.model);
  const checkpoint = itemCheckpoint || indexed?.checkpoint || '';

  const loras: string[] = [];
  const seen = new Set<string>();
  const addLora = (raw?: string) => {
    const norm = normalizeModelBaseName(raw);
    if (!norm) return;
    const key = norm.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    loras.push(norm);
  };

  if (Array.isArray(item.loras)) {
    for (const l of item.loras) {
      if (typeof l === 'string') addLora(l);
      else if (l && typeof l === 'object' && typeof (l as { name?: unknown }).name === 'string') {
        addLora((l as { name: string }).name);
      }
    }
  }
  if (indexed?.loras) {
    for (const l of indexed.loras) addLora(l);
  }
  for (const l of extractLoraNamesFromPrompt(item.prompt)) addLora(l);

  const width = item.width > 0 ? item.width : indexed?.width || 0;
  const height = item.height > 0 ? item.height : indexed?.height || 0;
  const pixels = width > 0 && height > 0 ? width * height : 0;
  const { orientation, standardRatio } = classifyAspectRatio(width, height);
  const parsedTime = Date.parse(item.createdAt || '');
  const createdAtMs = Number.isFinite(parsedTime) ? parsedTime : 0;

  return {
    checkpoint,
    loras,
    width,
    height,
    pixels,
    orientation,
    standardRatio,
    createdAtMs,
  };
}

export function aggregateGalleryFacets(
  items: readonly GeneratedImageItem[],
  metaMap: ReadonlyMap<string, ResolvedItemFilterMeta>
): {
  checkpoints: GalleryFacetOption[];
  loras: GalleryFacetOption[];
  aspectCounts: Record<GalleryAspectFilter, number>;
} {
  const cpMap = new Map<string, { label: string; count: number }>();
  const loraMap = new Map<string, { label: string; count: number }>();
  const aspectCounts: Record<GalleryAspectFilter, number> = {
    all: items.length,
    portrait: 0,
    square: 0,
    landscape: 0,
    '2:3': 0,
    '3:4': 0,
    '9:16': 0,
    '1:1': 0,
    '4:3': 0,
    '3:2': 0,
    '16:9': 0,
  };

  for (const item of items) {
    const meta = metaMap.get(item.id) || resolveGalleryItemMeta(item);
    if (meta.checkpoint) {
      const key = meta.checkpoint.toLowerCase();
      const prev = cpMap.get(key);
      if (prev) prev.count += 1;
      else cpMap.set(key, { label: meta.checkpoint, count: 1 });
    }
    for (const lora of meta.loras) {
      const key = lora.toLowerCase();
      const prev = loraMap.get(key);
      if (prev) prev.count += 1;
      else loraMap.set(key, { label: lora, count: 1 });
    }
    if (meta.orientation === 'portrait') aspectCounts.portrait += 1;
    else if (meta.orientation === 'square') aspectCounts.square += 1;
    else if (meta.orientation === 'landscape') aspectCounts.landscape += 1;
    if (meta.standardRatio) {
      aspectCounts[meta.standardRatio] += 1;
    }
  }

  const checkpoints: GalleryFacetOption[] = Array.from(cpMap.entries())
    .map(([key, v]) => ({ value: key, label: v.label, count: v.count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ko'));

  const loras: GalleryFacetOption[] = Array.from(loraMap.entries())
    .map(([key, v]) => ({ value: key, label: v.label, count: v.count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ko'));

  return { checkpoints, loras, aspectCounts };
}

export function matchesGalleryAspectFilter(
  meta: ResolvedItemFilterMeta,
  aspect: GalleryAspectFilter
): boolean {
  if (aspect === 'all') return true;
  if (aspect === 'portrait' || aspect === 'square' || aspect === 'landscape') {
    return meta.orientation === aspect;
  }
  return meta.standardRatio === aspect;
}

export function matchesGalleryAttributeFilters(
  meta: ResolvedItemFilterMeta,
  filters: Pick<GalleryFilterState, 'checkpoint' | 'loras' | 'loraMatchMode' | 'aspect'>
): boolean {
  if (filters.checkpoint) {
    if (meta.checkpoint.toLowerCase() !== filters.checkpoint.toLowerCase()) {
      return false;
    }
  }
  if (filters.loras.length > 0) {
    if (meta.loras.length === 0) return false;
    const itemLoraKeys = new Set(meta.loras.map((l) => l.toLowerCase()));
    const wanted = filters.loras.map((l) => l.toLowerCase());
    const matched =
      filters.loraMatchMode === 'all'
        ? wanted.every((w) => itemLoraKeys.has(w))
        : wanted.some((w) => itemLoraKeys.has(w));
    if (!matched) return false;
  }
  if (!matchesGalleryAspectFilter(meta, filters.aspect)) {
    return false;
  }
  return true;
}

export function sortGalleryItems(
  items: readonly GeneratedImageItem[],
  sortBy: GallerySortOption,
  metaMap: ReadonlyMap<string, ResolvedItemFilterMeta>,
  favoriteIds: ReadonlySet<string>
): GeneratedImageItem[] {
  const indexed = items.map((item, idx) => ({
    item,
    idx,
    meta: metaMap.get(item.id) || resolveGalleryItemMeta(item),
    fav: favoriteIds.has(item.id) ? 1 : 0,
  }));

  indexed.sort((a, b) => {
    switch (sortBy) {
      case 'oldest': {
        if (a.meta.createdAtMs !== b.meta.createdAtMs) {
          return a.meta.createdAtMs - b.meta.createdAtMs;
        }
        return b.idx - a.idx;
      }
      case 'model': {
        const ma = a.meta.checkpoint;
        const mb = b.meta.checkpoint;
        if (ma && !mb) return -1;
        if (!ma && mb) return 1;
        const cmp = ma.localeCompare(mb, 'ko', { sensitivity: 'base' });
        if (cmp !== 0) return cmp;
        if (a.meta.createdAtMs !== b.meta.createdAtMs) {
          return b.meta.createdAtMs - a.meta.createdAtMs;
        }
        return a.idx - b.idx;
      }
      case 'resolution': {
        if (a.meta.pixels !== b.meta.pixels) {
          return b.meta.pixels - a.meta.pixels;
        }
        if (a.meta.createdAtMs !== b.meta.createdAtMs) {
          return b.meta.createdAtMs - a.meta.createdAtMs;
        }
        return a.idx - b.idx;
      }
      case 'favorite': {
        if (a.fav !== b.fav) {
          return b.fav - a.fav;
        }
        if (a.meta.createdAtMs !== b.meta.createdAtMs) {
          return b.meta.createdAtMs - a.meta.createdAtMs;
        }
        return a.idx - b.idx;
      }
      case 'newest':
      default: {
        if (a.meta.createdAtMs !== b.meta.createdAtMs) {
          return b.meta.createdAtMs - a.meta.createdAtMs;
        }
        return a.idx - b.idx;
      }
    }
  });

  return indexed.map((entry) => entry.item);
}
