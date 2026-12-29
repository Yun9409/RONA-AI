import type { CharacterExpressionImage, CharxAsset } from '../types/studio';

const ASSET_DB_NAME = 'kora_studio_assets_v1';
const ASSET_DB_VERSION = 2;
const ASSET_STORE_NAME = 'char_assets';
export const EXPRESSION_ASSET_STORE_NAME = 'char_expression_assets';

interface StoredCharMedia {
  charId: string;
  avatar: string;
  assets: CharxAsset[];
  /** Legacy pre-v2 field kept only for seamless automatic migration into char_expression_assets. */
  expressionImages?: Record<string, CharacterExpressionImage>;
  deletedAssetTombstones?: Record<string, number>;
  updatedAt: number;
}

interface StoredCharExpressions {
  charId: string;
  expressionImages: Record<string, CharacterExpressionImage>;
  deletedExpressionTombstones?: Record<string, number>;
  updatedAt: number;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (result.startsWith('data:image/')) {
        resolve(result);
      } else {
        reject(new Error('이미지 데이터 형식을 확인할 수 없습니다.'));
      }
    };
    reader.onerror = () => reject(new Error('이미지 데이터를 읽지 못했습니다.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Ensures an image URL is stored as a self-contained independent `data:image/*` copy
 * so character assets/avatars/expressions never break when gallery items or temp files are deleted.
 */
export async function ensureIndependentImageDataUrl(
  rawUrl: string,
  fetchImpl?: typeof fetch
): Promise<string> {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/')) return trimmed;
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) return trimmed;
  try {
    const res = await doFetch(trimmed);
    if (!res.ok) return trimmed;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return trimmed;
    const dataUrl = await readBlobAsDataUrl(blob);
    return dataUrl.startsWith('data:image/') ? dataUrl : trimmed;
  } catch {
    return trimmed;
  }
}

/**
 * Strips gallery linkage (`galleryItemId`) so character expressions remain 100% independent of Gallery.
 */
export function sanitizeExpressionEntry(
  emotionKey: string,
  entry: CharacterExpressionImage
): CharacterExpressionImage {
  const cleanKey = (entry.emotionKey || emotionKey || '').trim();
  return {
    emotionKey: cleanKey,
    dataUrl: entry.dataUrl,
    ...(entry.label ? { label: entry.label } : {}),
    ...(entry.prompt ? { prompt: entry.prompt } : {}),
    ...(entry.expressionTags ? { expressionTags: entry.expressionTags } : {}),
    ...(typeof entry.seed === 'number' && Number.isFinite(entry.seed) ? { seed: entry.seed } : {}),
    updatedAt: entry.updatedAt || new Date().toISOString(),
  };
}

export function sanitizeExpressionMap(
  raw?: Record<string, CharacterExpressionImage> | null
): Record<string, CharacterExpressionImage> {
  const out: Record<string, CharacterExpressionImage> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const key = (k || v?.emotionKey || '').trim();
    if (!key || !v || typeof v.dataUrl !== 'string' || !v.dataUrl.trim()) continue;
    out[key] = sanitizeExpressionEntry(key, v);
  }
  return out;
}

function parseTimestampMs(iso?: string): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function normalizeSceneAssetKey(asset: Pick<CharxAsset, 'name' | 'alias'>): string {
  const raw = (asset?.name || asset?.alias || '').trim().toLowerCase();
  return raw.replace(/\s+/g, '_');
}

export function sanitizeDeletionTombstones(
  raw?: Record<string, number> | null
): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const cleanKey = k.trim().toLowerCase();
    if (!cleanKey) continue;
    const ts = typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
    if (ts > 0) out[cleanKey] = Math.max(out[cleanKey] || 0, ts);
  }
  return out;
}

export function pruneDeletionTombstonesForPresentKeys(
  tombstones?: Record<string, number> | null,
  presentKeys?: Iterable<string> | null
): Record<string, number> {
  const out = sanitizeDeletionTombstones(tombstones);
  if (!presentKeys) return out;
  for (const rawKey of presentKeys) {
    const cleanKey = (rawKey || '').trim().toLowerCase();
    if (cleanKey && cleanKey in out) {
      delete out[cleanKey];
    }
  }
  return out;
}

export function mergeDeletionTombstones(
  base?: Record<string, number> | null,
  incoming?: Record<string, number> | null
): Record<string, number> {
  const out = sanitizeDeletionTombstones(base);
  const inc = sanitizeDeletionTombstones(incoming);
  for (const [k, ts] of Object.entries(inc)) {
    out[k] = Math.max(out[k] || 0, ts);
  }
  return out;
}

/**
 * Non-destructively merges two expression maps, preferring the newer `updatedAt` per emotion key
 * (and preferring independent `data:image/*` copies over shared file URLs on tie),
 * while suppressing entries deleted at or after their `updatedAt` timestamp via `deletedTombstones`.
 */
export function mergeExpressionImageMaps(
  base?: Record<string, CharacterExpressionImage> | null,
  incoming?: Record<string, CharacterExpressionImage> | null,
  deletedTombstones?: Record<string, number> | null
): Record<string, CharacterExpressionImage> {
  const merged = sanitizeExpressionMap(base);
  const inc = sanitizeExpressionMap(incoming);
  for (const [key, nextEntry] of Object.entries(inc)) {
    const prevEntry = merged[key];
    if (!prevEntry) {
      merged[key] = nextEntry;
      continue;
    }
    const prevTs = parseTimestampMs(prevEntry.updatedAt);
    const nextTs = parseTimestampMs(nextEntry.updatedAt);
    if (nextTs > prevTs) {
      merged[key] = nextEntry;
    } else if (nextTs === prevTs) {
      const prevIsData = prevEntry.dataUrl.startsWith('data:image/');
      const nextIsData = nextEntry.dataUrl.startsWith('data:image/');
      if (nextIsData && !prevIsData) {
        merged[key] = nextEntry;
      }
    }
  }
  const tombs = sanitizeDeletionTombstones(deletedTombstones);
  if (Object.keys(tombs).length > 0) {
    for (const [key, entry] of Object.entries(merged)) {
      const tombTs = tombs[key.trim().toLowerCase()];
      if (tombTs && parseTimestampMs(entry.updatedAt) <= tombTs) {
        delete merged[key];
      }
    }
  }
  return merged;
}

/**
 * Merges two scene asset arrays by normalized key, preferring newer `updatedAt`
 * (or inline `data:image/*` over bundled URLs on tie) and excluding tombstoned items.
 */
export function mergeCharAssetsWithTombstones(
  baseAssets?: CharxAsset[] | null,
  incomingAssets?: CharxAsset[] | null,
  deletedAssetTombstones?: Record<string, number> | null
): CharxAsset[] {
  const byKey = new Map<string, CharxAsset>();
  const addList = (list?: CharxAsset[] | null, preferIncomingOnTie = false) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const key = normalizeSceneAssetKey(item);
      if (!key) continue;
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, item);
        continue;
      }
      const prevTs = parseTimestampMs(prev.updatedAt);
      const nextTs = parseTimestampMs(item.updatedAt);
      if (nextTs > prevTs) {
        byKey.set(key, item);
      } else if (nextTs === prevTs) {
        const prevIsData = (prev.dataUrl || '').startsWith('data:');
        const nextIsData = (item.dataUrl || '').startsWith('data:');
        if ((nextIsData && !prevIsData) || (preferIncomingOnTie && nextIsData === prevIsData)) {
          byKey.set(key, item);
        }
      }
    }
  };
  addList(baseAssets, false);
  addList(incomingAssets, true);
  const tombs = sanitizeDeletionTombstones(deletedAssetTombstones);
  if (Object.keys(tombs).length > 0) {
    for (const [key, item] of Array.from(byKey.entries())) {
      const tombTs = tombs[key];
      if (tombTs && parseTimestampMs(item.updatedAt) <= tombTs) {
        byKey.delete(key);
      }
    }
  }
  return Array.from(byKey.values());
}

export function hasExpressionMapChanged(
  current?: Record<string, CharacterExpressionImage> | null,
  next?: Record<string, CharacterExpressionImage> | null
): boolean {
  const curEntries = Object.entries(current || {});
  const nextEntries = Object.entries(next || {});
  if (curEntries.length !== nextEntries.length) return true;
  for (const [key, nextVal] of nextEntries) {
    const curVal = current?.[key];
    if (!curVal) return true;
    if (curVal.dataUrl !== nextVal.dataUrl || curVal.updatedAt !== nextVal.updatedAt) {
      return true;
    }
  }
  return false;
}

export function hasCharAssetsChanged(
  current?: CharxAsset[] | null,
  next?: CharxAsset[] | null
): boolean {
  const curList = Array.isArray(current) ? current : [];
  const nextList = Array.isArray(next) ? next : [];
  if (curList.length !== nextList.length) return true;
  for (let i = 0; i < nextList.length; i += 1) {
    const a = curList[i];
    const b = nextList[i];
    if (
      !a ||
      a.name !== b.name ||
      (a.alias || '') !== (b.alias || '') ||
      a.type !== b.type ||
      a.dataUrl !== b.dataUrl ||
      (a.updatedAt || '') !== (b.updatedAt || '')
    ) {
      return true;
    }
  }
  return false;
}

export function hasDeletionTombstonesChanged(
  current?: Record<string, number> | null,
  next?: Record<string, number> | null
): boolean {
  const cur = sanitizeDeletionTombstones(current);
  const nxt = sanitizeDeletionTombstones(next);
  const curKeys = Object.keys(cur);
  const nxtKeys = Object.keys(nxt);
  if (curKeys.length !== nxtKeys.length) return true;
  for (const k of nxtKeys) {
    if (cur[k] !== nxt[k]) return true;
  }
  return false;
}

/**
 * Pure hydration resolver used when returning to Chat/Workshop/Asset Studio after a tab switch.
 * Compares per-key expression `dataUrl` & `updatedAt` and full scene asset arrays rather than counts,
 * so replacing 10 bundled cuts with 10 custom realistic cuts always restores cleanly while
 * honoring expression & scene deletion tombstones.
 */
export function resolveCharacterHydratedMedia(
  card: {
    avatar?: string;
    assets?: CharxAsset[];
    expressionImages?: Record<string, CharacterExpressionImage>;
    deletedExpressionTombstones?: Record<string, number>;
    deletedAssetTombstones?: Record<string, number>;
  },
  idbMedia?: {
    avatar?: string;
    assets?: CharxAsset[];
    expressionImages?: Record<string, CharacterExpressionImage>;
    deletedExpressionTombstones?: Record<string, number>;
    deletedAssetTombstones?: Record<string, number>;
  } | null,
  bundled?: {
    avatar?: string;
    assets?: CharxAsset[];
    expressionImages?: Record<string, CharacterExpressionImage>;
  } | null
): {
  changed: boolean;
  avatar: string;
  assets: CharxAsset[];
  expressionImages: Record<string, CharacterExpressionImage> | undefined;
  deletedExpressionTombstones: Record<string, number> | undefined;
  deletedAssetTombstones: Record<string, number> | undefined;
} {
  const mergedExprTombs = mergeDeletionTombstones(
    card.deletedExpressionTombstones,
    idbMedia?.deletedExpressionTombstones
  );
  const mergedAssetTombs = mergeDeletionTombstones(
    card.deletedAssetTombstones,
    idbMedia?.deletedAssetTombstones
  );

  const baseAssets = bundled?.assets
    ? mergeCharAssetsWithTombstones(bundled.assets, card.assets, mergedAssetTombs)
    : mergeCharAssetsWithTombstones(undefined, card.assets, mergedAssetTombs);
  const resolvedAssets =
    idbMedia?.assets && idbMedia.assets.length > 0
      ? mergeCharAssetsWithTombstones(baseAssets, idbMedia.assets, mergedAssetTombs)
      : baseAssets;

  const baseExpressions = bundled?.expressionImages
    ? mergeExpressionImageMaps(bundled.expressionImages, card.expressionImages, mergedExprTombs)
    : mergeExpressionImageMaps(undefined, card.expressionImages, mergedExprTombs);
  const mergedExpressions =
    idbMedia?.expressionImages && Object.keys(idbMedia.expressionImages).length > 0
      ? mergeExpressionImageMaps(baseExpressions, idbMedia.expressionImages, mergedExprTombs)
      : baseExpressions;

  const resolvedAvatar = idbMedia?.avatar || card.avatar || bundled?.avatar || '';
  const finalExpressions =
    Object.keys(mergedExpressions).length > 0 ? mergedExpressions : undefined;
  const finalExprTombs =
    Object.keys(mergedExprTombs).length > 0 ? mergedExprTombs : undefined;
  const finalAssetTombs =
    Object.keys(mergedAssetTombs).length > 0 ? mergedAssetTombs : undefined;

  const avatarChanged = resolvedAvatar !== (card.avatar || '');
  const assetsChanged = hasCharAssetsChanged(card.assets, resolvedAssets);
  const exprChanged = hasExpressionMapChanged(card.expressionImages, finalExpressions);
  const exprTombsChanged = hasDeletionTombstonesChanged(
    card.deletedExpressionTombstones,
    finalExprTombs
  );
  const assetTombsChanged = hasDeletionTombstonesChanged(
    card.deletedAssetTombstones,
    finalAssetTombs
  );

  return {
    changed: avatarChanged || assetsChanged || exprChanged || exprTombsChanged || assetTombsChanged,
    avatar: resolvedAvatar,
    assets: resolvedAssets,
    expressionImages: finalExpressions,
    deletedExpressionTombstones: finalExprTombs,
    deletedAssetTombstones: finalAssetTombs,
  };
}

function openAssetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(ASSET_DB_NAME, ASSET_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ASSET_STORE_NAME)) {
        db.createObjectStore(ASSET_STORE_NAME, { keyPath: 'charId' });
      }
      if (!db.objectStoreNames.contains(EXPRESSION_ASSET_STORE_NAME)) {
        db.createObjectStore(EXPRESSION_ASSET_STORE_NAME, { keyPath: 'charId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB open blocked'));
  });
}

/**
 * Saves full-resolution CharX / PNG / .risum assets & avatar for a character card into IndexedDB.
 * Character expressions are persisted in their own dedicated `char_expression_assets` store
 * completely independent from Gallery storage.
 */
export async function saveCharAssetsToIdb(
  charId: string,
  assets: CharxAsset[],
  avatar: string,
  expressionImages?: Record<string, CharacterExpressionImage>,
  tombstones?: {
    deletedExpressionTombstones?: Record<string, number>;
    deletedAssetTombstones?: Record<string, number>;
  }
): Promise<void> {
  if (!charId) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const writeExprStore =
        expressionImages !== undefined || tombstones?.deletedExpressionTombstones !== undefined;
      const stores = writeExprStore
        ? [ASSET_STORE_NAME, EXPRESSION_ASSET_STORE_NAME]
        : [ASSET_STORE_NAME];
      const tx = db!.transaction(stores, 'readwrite');
      const assetStore = tx.objectStore(ASSET_STORE_NAME);
      const getReq = assetStore.get(charId);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredCharMedia | undefined;
        const mergedAssetTombs = pruneDeletionTombstonesForPresentKeys(
          mergeDeletionTombstones(
            existing?.deletedAssetTombstones,
            tombstones?.deletedAssetTombstones
          ),
          assets
            .filter((a) => Boolean(a && typeof a.dataUrl === 'string' && a.dataUrl.trim()))
            .map((a) => normalizeSceneAssetKey(a))
        );
        const record: StoredCharMedia = {
          charId,
          avatar,
          assets,
          ...(Object.keys(mergedAssetTombs).length > 0
            ? { deletedAssetTombstones: mergedAssetTombs }
            : {}),
          updatedAt: Date.now(),
        };
        if (writeExprStore) {
          const exprStore = tx.objectStore(EXPRESSION_ASSET_STORE_NAME);
          const exprGetReq = exprStore.get(charId);
          exprGetReq.onsuccess = () => {
            const existingExpr = exprGetReq.result as StoredCharExpressions | undefined;
            const cleanMap =
              expressionImages !== undefined
                ? sanitizeExpressionMap(expressionImages)
                : sanitizeExpressionMap(existingExpr?.expressionImages);
            const rawMergedExprTombs = mergeDeletionTombstones(
              existingExpr?.deletedExpressionTombstones,
              tombstones?.deletedExpressionTombstones
            );
            const mergedExprTombs =
              expressionImages !== undefined
                ? pruneDeletionTombstonesForPresentKeys(rawMergedExprTombs, Object.keys(cleanMap))
                : rawMergedExprTombs;
            if (Object.keys(cleanMap).length > 0 || Object.keys(mergedExprTombs).length > 0) {
              exprStore.put({
                charId,
                expressionImages: cleanMap,
                ...(Object.keys(mergedExprTombs).length > 0
                  ? { deletedExpressionTombstones: mergedExprTombs }
                  : {}),
                updatedAt: Date.now(),
              } satisfies StoredCharExpressions);
            } else {
              exprStore.delete(charId);
            }
          };
        } else if (existing?.expressionImages && Object.keys(existing.expressionImages).length > 0) {
          // Preserve legacy field untouched until migrated
          record.expressionImages = existing.expressionImages;
        }
        if (
          !avatar &&
          assets.length === 0 &&
          !record.expressionImages &&
          !record.deletedAssetTombstones
        ) {
          assetStore.delete(charId);
        } else {
          assetStore.put(record);
        }
      };
      getReq.onerror = () => reject(getReq.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    });
  } catch {
    // Ignore storage errors gracefully if private browsing restricts IDB
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore
    }
  }
}

/**
 * Replaces the canonical character expression map inside the dedicated `char_expression_assets` store.
 */
export async function saveCharExpressionImagesToIdb(
  charId: string,
  expressionImages: Record<string, CharacterExpressionImage>,
  deletedExpressionTombstones?: Record<string, number>
): Promise<void> {
  if (!charId) return;
  const cleanMap = sanitizeExpressionMap(expressionImages);
  let db: IDBDatabase | null = null;
  try {
    db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction([EXPRESSION_ASSET_STORE_NAME, ASSET_STORE_NAME], 'readwrite');
      const exprStore = tx.objectStore(EXPRESSION_ASSET_STORE_NAME);
      const exprGetReq = exprStore.get(charId);
      exprGetReq.onsuccess = () => {
        const existingExpr = exprGetReq.result as StoredCharExpressions | undefined;
        const mergedTombs = pruneDeletionTombstonesForPresentKeys(
          mergeDeletionTombstones(
            existingExpr?.deletedExpressionTombstones,
            deletedExpressionTombstones
          ),
          Object.keys(cleanMap)
        );
        if (Object.keys(cleanMap).length === 0 && Object.keys(mergedTombs).length === 0) {
          exprStore.delete(charId);
        } else {
          exprStore.put({
            charId,
            expressionImages: cleanMap,
            ...(Object.keys(mergedTombs).length > 0
              ? { deletedExpressionTombstones: mergedTombs }
              : {}),
            updatedAt: Date.now(),
          } satisfies StoredCharExpressions);
        }
      };
      // Remove legacy copy from char_assets so char_expression_assets is the single source of truth
      const assetStore = tx.objectStore(ASSET_STORE_NAME);
      const getReq = assetStore.get(charId);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredCharMedia | undefined;
        if (existing?.expressionImages) {
          const { expressionImages: _legacy, ...rest } = existing;
          if (!rest.avatar && (!rest.assets || rest.assets.length === 0) && !rest.deletedAssetTombstones) {
            assetStore.delete(charId);
          } else {
            assetStore.put({ ...rest, updatedAt: Date.now() });
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    });
  } catch {
    // Ignore storage errors gracefully
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore
    }
  }
}

/**
 * Atomically upserts a single character expression cut inside `char_expression_assets`
 * without ever wiping other existing cuts (even before UI hydration finishes).
 */
export async function upsertCharExpressionImageInIdb(
  charId: string,
  emotionKey: string,
  entry: CharacterExpressionImage
): Promise<Record<string, CharacterExpressionImage>> {
  if (!charId || !emotionKey || !entry?.dataUrl) return {};
  const cleanEntry = sanitizeExpressionEntry(emotionKey, entry);
  let db: IDBDatabase | null = null;
  let finalMap: Record<string, CharacterExpressionImage> = { [emotionKey]: cleanEntry };
  try {
    db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction([EXPRESSION_ASSET_STORE_NAME, ASSET_STORE_NAME], 'readwrite');
      const exprStore = tx.objectStore(EXPRESSION_ASSET_STORE_NAME);
      const assetStore = tx.objectStore(ASSET_STORE_NAME);
      const exprReq = exprStore.get(charId);
      const legacyReq = assetStore.get(charId);
      let exprDone = false;
      let legacyDone = false;
      let exprRec: StoredCharExpressions | undefined;
      let legacyRec: StoredCharMedia | undefined;

      const finish = () => {
        if (!exprDone || !legacyDone) return;
        const tombs = sanitizeDeletionTombstones(exprRec?.deletedExpressionTombstones);
        const normKey = emotionKey.trim().toLowerCase();
        if (normKey && normKey in tombs) {
          delete tombs[normKey];
        }
        const base = mergeExpressionImageMaps(legacyRec?.expressionImages, exprRec?.expressionImages, tombs);
        finalMap = { ...base, [emotionKey]: cleanEntry };
        exprStore.put({
          charId,
          expressionImages: finalMap,
          ...(Object.keys(tombs).length > 0 ? { deletedExpressionTombstones: tombs } : {}),
          updatedAt: Date.now(),
        } satisfies StoredCharExpressions);
        if (legacyRec?.expressionImages) {
          const { expressionImages: _drop, ...rest } = legacyRec;
          if (!rest.avatar && (!rest.assets || rest.assets.length === 0)) {
            assetStore.delete(charId);
          } else {
            assetStore.put({ ...rest, updatedAt: Date.now() });
          }
        }
      };

      exprReq.onsuccess = () => {
        exprRec = exprReq.result as StoredCharExpressions | undefined;
        exprDone = true;
        finish();
      };
      legacyReq.onsuccess = () => {
        legacyRec = legacyReq.result as StoredCharMedia | undefined;
        legacyDone = true;
        finish();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors gracefully
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore
    }
  }
  return finalMap;
}

/**
 * Atomically merges a partial expression map into `char_expression_assets` without wiping existing cuts.
 */
export async function mergeCharExpressionImagesInIdb(
  charId: string,
  partialMap: Record<string, CharacterExpressionImage>
): Promise<Record<string, CharacterExpressionImage>> {
  if (!charId) return {};
  let db: IDBDatabase | null = null;
  let finalMap = sanitizeExpressionMap(partialMap);
  try {
    db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction([EXPRESSION_ASSET_STORE_NAME, ASSET_STORE_NAME], 'readwrite');
      const exprStore = tx.objectStore(EXPRESSION_ASSET_STORE_NAME);
      const assetStore = tx.objectStore(ASSET_STORE_NAME);
      const exprReq = exprStore.get(charId);
      const legacyReq = assetStore.get(charId);
      let exprDone = false;
      let legacyDone = false;
      let exprRec: StoredCharExpressions | undefined;
      let legacyRec: StoredCharMedia | undefined;

      const finish = () => {
        if (!exprDone || !legacyDone) return;
        const tombs = sanitizeDeletionTombstones(exprRec?.deletedExpressionTombstones);
        for (const [k, entry] of Object.entries(partialMap || {})) {
          const nk = k.trim().toLowerCase();
          if (nk && entry?.dataUrl?.trim() && nk in tombs) {
            delete tombs[nk];
          }
        }
        const existing = mergeExpressionImageMaps(legacyRec?.expressionImages, exprRec?.expressionImages, tombs);
        finalMap = mergeExpressionImageMaps(existing, partialMap, tombs);
        if (Object.keys(finalMap).length > 0 || Object.keys(tombs).length > 0) {
          exprStore.put({
            charId,
            expressionImages: finalMap,
            ...(Object.keys(tombs).length > 0 ? { deletedExpressionTombstones: tombs } : {}),
            updatedAt: Date.now(),
          } satisfies StoredCharExpressions);
        }
        if (legacyRec?.expressionImages) {
          const { expressionImages: _drop, ...rest } = legacyRec;
          if (!rest.avatar && (!rest.assets || rest.assets.length === 0)) {
            assetStore.delete(charId);
          } else {
            assetStore.put({ ...rest, updatedAt: Date.now() });
          }
        }
      };

      exprReq.onsuccess = () => {
        exprRec = exprReq.result as StoredCharExpressions | undefined;
        exprDone = true;
        finish();
      };
      legacyReq.onsuccess = () => {
        legacyRec = legacyReq.result as StoredCharMedia | undefined;
        legacyDone = true;
        finish();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors gracefully
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore
    }
  }
  return finalMap;
}

/**
 * Deletes a single expression cut from `char_expression_assets`.
 */
export async function deleteCharExpressionImageFromIdb(
  charId: string,
  emotionKey: string,
  deletedAtMs = Date.now()
): Promise<Record<string, CharacterExpressionImage>> {
  if (!charId || !emotionKey) return {};
  let db: IDBDatabase | null = null;
  let finalMap: Record<string, CharacterExpressionImage> = {};
  try {
    db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction([EXPRESSION_ASSET_STORE_NAME, ASSET_STORE_NAME], 'readwrite');
      const exprStore = tx.objectStore(EXPRESSION_ASSET_STORE_NAME);
      const assetStore = tx.objectStore(ASSET_STORE_NAME);
      const exprReq = exprStore.get(charId);
      const legacyReq = assetStore.get(charId);
      let exprDone = false;
      let legacyDone = false;
      let exprRec: StoredCharExpressions | undefined;
      let legacyRec: StoredCharMedia | undefined;

      const finish = () => {
        if (!exprDone || !legacyDone) return;
        const nextTombs = mergeDeletionTombstones(exprRec?.deletedExpressionTombstones, {
          [emotionKey.trim().toLowerCase()]: Math.max(1, Math.round(deletedAtMs)),
        });
        finalMap = mergeExpressionImageMaps(
          legacyRec?.expressionImages,
          exprRec?.expressionImages,
          nextTombs
        );
        delete finalMap[emotionKey];
        exprStore.put({
          charId,
          expressionImages: finalMap,
          deletedExpressionTombstones: nextTombs,
          updatedAt: Date.now(),
        } satisfies StoredCharExpressions);
        if (legacyRec?.expressionImages) {
          const { expressionImages: _drop, ...rest } = legacyRec;
          if (!rest.avatar && (!rest.assets || rest.assets.length === 0) && !rest.deletedAssetTombstones) {
            assetStore.delete(charId);
          } else {
            assetStore.put({ ...rest, updatedAt: Date.now() });
          }
        }
      };

      exprReq.onsuccess = () => {
        exprRec = exprReq.result as StoredCharExpressions | undefined;
        exprDone = true;
        finish();
      };
      legacyReq.onsuccess = () => {
        legacyRec = legacyReq.result as StoredCharMedia | undefined;
        legacyDone = true;
        finish();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors gracefully
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore
    }
  }
  return finalMap;
}

export async function loadCharExpressionImagesFromIdb(
  charId: string
): Promise<Record<string, CharacterExpressionImage>> {
  if (!charId) return {};
  const media = await loadSingleCharAssetsFromIdb(charId);
  return media?.expressionImages || {};
}

/**
 * Updates ONLY a character's avatar in IndexedDB while preserving any existing CharX assets
 * (safe to call even when the character's assets array is unloaded in RAM).
 */
export async function updateCharAvatarInIdb(
  charId: string,
  avatar: string
): Promise<void> {
  if (!charId) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(ASSET_STORE_NAME, 'readwrite');
      const store = tx.objectStore(ASSET_STORE_NAME);
      const getReq = store.get(charId);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredCharMedia | undefined;
        const existingAssets = Array.isArray(existing?.assets) ? existing.assets : [];
        const existingExpr = existing?.expressionImages;
        const hasExpr = Boolean(existingExpr && Object.keys(existingExpr).length > 0);
        const existingAssetTombs = existing?.deletedAssetTombstones;
        const hasAssetTombs = Boolean(
          existingAssetTombs && Object.keys(existingAssetTombs).length > 0
        );
        if (!avatar && existingAssets.length === 0 && !hasExpr && !hasAssetTombs) {
          store.delete(charId);
        } else {
          store.put({
            charId,
            avatar,
            assets: existingAssets,
            ...(hasExpr ? { expressionImages: existingExpr } : {}),
            ...(hasAssetTombs ? { deletedAssetTombstones: existingAssetTombs } : {}),
            updatedAt: Date.now(),
          } satisfies StoredCharMedia);
        }
      };
      getReq.onerror = () => reject(getReq.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    });
  } catch {
    // Ignore storage errors gracefully
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore
    }
  }
}

/**
 * Inserts or replaces a single CharX asset in IndexedDB while preserving all other existing assets and avatar.
 */
export async function upsertCharAssetInIdb(
  charId: string,
  asset: CharxAsset
): Promise<void> {
  if (!charId || !asset?.name) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(ASSET_STORE_NAME, 'readwrite');
      const store = tx.objectStore(ASSET_STORE_NAME);
      const getReq = store.get(charId);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredCharMedia | undefined;
        const existingAssets = Array.isArray(existing?.assets) ? existing.assets : [];
        const stampedAsset: CharxAsset = {
          ...asset,
          updatedAt: asset.updatedAt || new Date().toISOString(),
        };
        const targetKey = normalizeSceneAssetKey(stampedAsset);
        const tombs = sanitizeDeletionTombstones(existing?.deletedAssetTombstones);
        if (targetKey && stampedAsset.dataUrl?.trim() && targetKey in tombs) {
          delete tombs[targetKey];
        }
        const nextAssets = [
          ...existingAssets.filter((a) => normalizeSceneAssetKey(a) !== targetKey),
          stampedAsset,
        ];
        store.put({
          charId,
          avatar: existing?.avatar || '',
          assets: nextAssets,
          ...(existing?.expressionImages && Object.keys(existing.expressionImages).length > 0
            ? { expressionImages: existing.expressionImages }
            : {}),
          ...(Object.keys(tombs).length > 0 ? { deletedAssetTombstones: tombs } : {}),
          updatedAt: Date.now(),
        } satisfies StoredCharMedia);
      };
      getReq.onerror = () => reject(getReq.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors gracefully
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore
    }
  }
}

/**
 * Deletes a single scene asset from IndexedDB and records a deletion tombstone timestamp
 * so cross-device sync or bundled defaults never resurrect the deleted scene.
 */
export async function deleteCharAssetFromIdb(
  charId: string,
  assetNameOrKey: string,
  deletedAtMs = Date.now()
): Promise<{ assets: CharxAsset[]; deletedAssetTombstones: Record<string, number> }> {
  const normKey = normalizeSceneAssetKey({ name: assetNameOrKey });
  if (!charId || !normKey) return { assets: [], deletedAssetTombstones: {} };
  let db: IDBDatabase | null = null;
  let finalAssets: CharxAsset[] = [];
  let finalTombs: Record<string, number> = { [normKey]: Math.max(1, Math.round(deletedAtMs)) };
  try {
    db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(ASSET_STORE_NAME, 'readwrite');
      const store = tx.objectStore(ASSET_STORE_NAME);
      const getReq = store.get(charId);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredCharMedia | undefined;
        finalTombs = mergeDeletionTombstones(existing?.deletedAssetTombstones, {
          [normKey]: Math.max(1, Math.round(deletedAtMs)),
        });
        finalAssets = (Array.isArray(existing?.assets) ? existing.assets : []).filter(
          (a) => normalizeSceneAssetKey(a) !== normKey
        );
        store.put({
          charId,
          avatar: existing?.avatar || '',
          assets: finalAssets,
          ...(existing?.expressionImages && Object.keys(existing.expressionImages).length > 0
            ? { expressionImages: existing.expressionImages }
            : {}),
          deletedAssetTombstones: finalTombs,
          updatedAt: Date.now(),
        } satisfies StoredCharMedia);
      };
      getReq.onerror = () => reject(getReq.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors gracefully
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore
    }
  }
  return { assets: finalAssets, deletedAssetTombstones: finalTombs };
}

/**
 * Loads all stored character media & expression records from IndexedDB (for backups & PC sync).
 */
export async function loadAllCharAssetsFromIdb(): Promise<
  Record<
    string,
    {
      avatar: string;
      assets: CharxAsset[];
      expressionImages?: Record<string, CharacterExpressionImage>;
      deletedExpressionTombstones?: Record<string, number>;
      deletedAssetTombstones?: Record<string, number>;
    }
  >
> {
  const result: Record<
    string,
    {
      avatar: string;
      assets: CharxAsset[];
      expressionImages?: Record<string, CharacterExpressionImage>;
      deletedExpressionTombstones?: Record<string, number>;
      deletedAssetTombstones?: Record<string, number>;
    }
  > = {};
  let db: IDBDatabase | null = null;
  try {
    db = await openAssetDb();
    const { assetRecords, exprRecords } = await new Promise<{
      assetRecords: StoredCharMedia[];
      exprRecords: StoredCharExpressions[];
    }>((resolve, reject) => {
      const tx = db!.transaction([ASSET_STORE_NAME, EXPRESSION_ASSET_STORE_NAME], 'readonly');
      const assetReq = tx.objectStore(ASSET_STORE_NAME).getAll();
      const exprReq = tx.objectStore(EXPRESSION_ASSET_STORE_NAME).getAll();
      let assetRecords: StoredCharMedia[] = [];
      let exprRecords: StoredCharExpressions[] = [];
      assetReq.onsuccess = () => {
        assetRecords = (assetReq.result as StoredCharMedia[]) || [];
      };
      exprReq.onsuccess = () => {
        exprRecords = (exprReq.result as StoredCharExpressions[]) || [];
      };
      tx.oncomplete = () => resolve({ assetRecords, exprRecords });
      tx.onerror = () => reject(tx.error);
    });

    for (const rec of assetRecords) {
      const legacyExpr = sanitizeExpressionMap(rec.expressionImages);
      const assetTombs = sanitizeDeletionTombstones(rec.deletedAssetTombstones);
      result[rec.charId] = {
        avatar: rec.avatar || '',
        assets: Array.isArray(rec.assets) ? rec.assets : [],
        ...(Object.keys(legacyExpr).length > 0 ? { expressionImages: legacyExpr } : {}),
        ...(Object.keys(assetTombs).length > 0 ? { deletedAssetTombstones: assetTombs } : {}),
      };
    }
    for (const rec of exprRecords) {
      if (!rec?.charId) continue;
      const existing = result[rec.charId] || { avatar: '', assets: [] };
      const exprTombs = sanitizeDeletionTombstones(rec.deletedExpressionTombstones);
      const mergedExpr = mergeExpressionImageMaps(existing.expressionImages, rec.expressionImages, exprTombs);
      result[rec.charId] = {
        ...existing,
        ...(Object.keys(mergedExpr).length > 0 ? { expressionImages: mergedExpr } : {}),
        ...(Object.keys(exprTombs).length > 0 ? { deletedExpressionTombstones: exprTombs } : {}),
      };
    }
  } catch {
    // Return empty map if IDB unavailable
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore
    }
  }
  return result;
}

/**
 * Lightweight startup loader: keeps ONLY avatars + counts (dropping heavy base64 arrays for inactive cards)
 * so boot RAM stays tiny while Asset Studio & Workshop still know exact expression cut counts.
 */
export async function loadCharAvatarsOnlyFromIdb(): Promise<
  Record<string, { avatar: string; assetCount: number; expressionCount: number }>
> {
  const result: Record<string, { avatar: string; assetCount: number; expressionCount: number }> = {};
  let db: IDBDatabase | null = null;
  try {
    db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction([ASSET_STORE_NAME, EXPRESSION_ASSET_STORE_NAME], 'readonly');
      const assetReq = tx.objectStore(ASSET_STORE_NAME).openCursor();
      assetReq.onsuccess = () => {
        const cursor = assetReq.result;
        if (!cursor) return;
        const rec = cursor.value as StoredCharMedia;
        if (rec && rec.charId) {
          const legacyCount = rec.expressionImages ? Object.keys(rec.expressionImages).length : 0;
          result[rec.charId] = {
            avatar: rec.avatar || '',
            assetCount: Array.isArray(rec.assets) ? rec.assets.length : 0,
            expressionCount: Math.max(result[rec.charId]?.expressionCount || 0, legacyCount),
          };
        }
        cursor.continue();
      };
      const exprReq = tx.objectStore(EXPRESSION_ASSET_STORE_NAME).openCursor();
      exprReq.onsuccess = () => {
        const cursor = exprReq.result;
        if (!cursor) return;
        const rec = cursor.value as StoredCharExpressions;
        if (rec && rec.charId) {
          const exprCount = rec.expressionImages ? Object.keys(rec.expressionImages).length : 0;
          const prev = result[rec.charId] || { avatar: '', assetCount: 0, expressionCount: 0 };
          result[rec.charId] = {
            ...prev,
            expressionCount: Math.max(prev.expressionCount, exprCount),
          };
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Return empty map if IDB unavailable
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore
    }
  }
  return result;
}

/**
 * Loads full CharX / PNG / .risum assets and independent expression images on-demand for a single character.
 * Automatically migrates any legacy `char_assets.expressionImages` into `char_expression_assets`.
 */
export async function loadSingleCharAssetsFromIdb(
  charId: string
): Promise<{
  avatar: string;
  assets: CharxAsset[];
  expressionImages?: Record<string, CharacterExpressionImage>;
  deletedExpressionTombstones?: Record<string, number>;
  deletedAssetTombstones?: Record<string, number>;
} | null> {
  if (!charId) return null;
  let db: IDBDatabase | null = null;
  try {
    db = await openAssetDb();
    const { assetRec, exprRec } = await new Promise<{
      assetRec: StoredCharMedia | undefined;
      exprRec: StoredCharExpressions | undefined;
    }>((resolve, reject) => {
      const tx = db!.transaction([ASSET_STORE_NAME, EXPRESSION_ASSET_STORE_NAME], 'readonly');
      const assetReq = tx.objectStore(ASSET_STORE_NAME).get(charId);
      const exprReq = tx.objectStore(EXPRESSION_ASSET_STORE_NAME).get(charId);
      let assetRec: StoredCharMedia | undefined;
      let exprRec: StoredCharExpressions | undefined;
      assetReq.onsuccess = () => {
        assetRec = assetReq.result as StoredCharMedia | undefined;
      };
      exprReq.onsuccess = () => {
        exprRec = exprReq.result as StoredCharExpressions | undefined;
      };
      tx.oncomplete = () => resolve({ assetRec, exprRec });
      tx.onerror = () => reject(tx.error);
    });
    if (!assetRec && !exprRec) return null;
    const exprTombs = sanitizeDeletionTombstones(exprRec?.deletedExpressionTombstones);
    const assetTombs = sanitizeDeletionTombstones(assetRec?.deletedAssetTombstones);
    const mergedExpr = mergeExpressionImageMaps(
      assetRec?.expressionImages,
      exprRec?.expressionImages,
      exprTombs
    );
    // Lazily migrate legacy expressions into dedicated `char_expression_assets` store
    if (assetRec?.expressionImages && Object.keys(assetRec.expressionImages).length > 0) {
      void saveCharExpressionImagesToIdb(charId, mergedExpr, exprTombs);
    }
    return {
      avatar: assetRec?.avatar || '',
      assets: Array.isArray(assetRec?.assets) ? assetRec.assets : [],
      ...(Object.keys(mergedExpr).length > 0 ? { expressionImages: mergedExpr } : {}),
      ...(Object.keys(exprTombs).length > 0 ? { deletedExpressionTombstones: exprTombs } : {}),
      ...(Object.keys(assetTombs).length > 0 ? { deletedAssetTombstones: assetTombs } : {}),
    };
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore
    }
  }
}

export interface LegacyGalleryCutCandidate {
  id: string;
  dataUrl?: string;
  thumbnailDataUrl?: string;
  prompt?: string;
  seed?: number;
  createdAt?: string;
}

/**
 * Extracts emotion key from a legacy Asset Studio gallery item ID (`asset-studio-${charId}-${emotionKey}-${ts}-${rand}`).
 */
export function extractEmotionKeyFromAssetStudioGalleryId(
  galleryId: string,
  charId: string
): string | null {
  if (!galleryId || !charId) return null;
  const prefix = `asset-studio-${charId}-`;
  if (!galleryId.startsWith(prefix)) return null;
  const rest = galleryId.slice(prefix.length);
  // Format: <emotionKey>-<13-digit-ts>-<4-char-rand>
  const match = rest.match(/^([a-z0-9_]+)-\d{10,}-[a-z0-9]{2,8}$/i);
  return match?.[1]?.toLowerCase() || null;
}

/**
 * Pure migration & synchronization helper that unifies:
 * 1) Existing dedicated store & in-memory `expressionImages`
 * 2) Legacy `asset-studio-${charId}-${emotionKey}-*` gallery items (without keeping any gallery link!)
 * 3) Emotion-key-named image assets in `char.assets`
 * and materializes independent `data:image/*` copies so deleting from Gallery can NEVER break them.
 */
export async function syncAndMigrateCharacterExpressions(params: {
  charId: string;
  inMemoryExpressions?: Record<string, CharacterExpressionImage>;
  charAssets?: CharxAsset[];
  knownEmotionKeys?: Iterable<string>;
  legacyGalleryItems?: LegacyGalleryCutCandidate[];
  resolveGalleryFullDataUrl?: (item: LegacyGalleryCutCandidate) => Promise<string>;
  labelForKey?: (emotionKey: string) => string;
  persistToIdb?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{
  expressionImages: Record<string, CharacterExpressionImage>;
  totalCount: number;
  recoveredCount: number;
  copiedCount: number;
}> {
  const {
    charId,
    inMemoryExpressions,
    charAssets = [],
    knownEmotionKeys,
    legacyGalleryItems = [],
    resolveGalleryFullDataUrl,
    labelForKey,
    persistToIdb = true,
    fetchImpl,
  } = params;

  const storedMedia = persistToIdb
    ? await loadSingleCharAssetsFromIdb(charId).catch(() => null)
    : null;
  const activeExprTombs = mergeDeletionTombstones(
    storedMedia?.deletedExpressionTombstones,
    (params as { deletedExpressionTombstones?: Record<string, number> }).deletedExpressionTombstones
  );
  const isExpressionTombstoned = (emotionKey: string, candidateIso?: string): boolean => {
    const delTs = activeExprTombs[emotionKey.trim().toLowerCase()] || activeExprTombs[emotionKey] || 0;
    if (!delTs) return false;
    const candTs = candidateIso ? Date.parse(candidateIso) : 0;
    return !Number.isFinite(candTs) || candTs <= 0 || delTs >= candTs;
  };
  const baseMap = mergeExpressionImageMaps(
    storedMedia?.expressionImages,
    inMemoryExpressions,
    activeExprTombs
  );
  let recoveredCount = 0;

  // 1. Recover legacy 20-cut gallery items generated by Asset Studio for this character
  const sortedGallery = [...legacyGalleryItems].sort((a, b) =>
    String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
  );
  for (const gItem of sortedGallery) {
    const emotionKey = extractEmotionKeyFromAssetStudioGalleryId(gItem.id, charId);
    if (!emotionKey || baseMap[emotionKey]?.dataUrl || isExpressionTombstoned(emotionKey, gItem.createdAt)) continue;
    let rawDataUrl = (gItem.dataUrl || '').trim();
    if (!rawDataUrl && resolveGalleryFullDataUrl) {
      rawDataUrl = (await resolveGalleryFullDataUrl(gItem).catch(() => '')) || '';
    }
    if (!rawDataUrl) rawDataUrl = (gItem.thumbnailDataUrl || '').trim();
    if (!rawDataUrl) continue;
    baseMap[emotionKey] = sanitizeExpressionEntry(emotionKey, {
      emotionKey,
      label: labelForKey ? labelForKey(emotionKey) : emotionKey,
      dataUrl: rawDataUrl,
      prompt: gItem.prompt,
      seed: gItem.seed,
      updatedAt: gItem.createdAt || new Date().toISOString(),
    });
    recoveredCount += 1;
  }

  // 2. Recover emotion-named images from char.assets (e.g., imported cards or legacy workshop emotion assets)
  const knownSet = knownEmotionKeys
    ? new Set(Array.from(knownEmotionKeys).map((k) => k.toLowerCase()))
    : null;
  const candidateAssets =
    charAssets.length > 0 ? charAssets : storedMedia?.assets || [];
  for (const asset of candidateAssets) {
    if (!asset?.dataUrl) continue;
    const isImg =
      asset.dataUrl.startsWith('data:image/') ||
      (asset.type || '').toLowerCase().startsWith('image/') ||
      (asset.type || '').toLowerCase() === 'emotion';
    if (!isImg) continue;
    const rawName = (asset.alias || asset.name || '')
      .trim()
      .toLowerCase()
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/^emotion[_-]/i, '')
      .replace(/[\s-]+/g, '_');
    if (!rawName) continue;
    const isKnownEmotion = knownSet ? knownSet.has(rawName) : (asset.type || '').toLowerCase() === 'emotion';
    if (!isKnownEmotion || baseMap[rawName]?.dataUrl || isExpressionTombstoned(rawName)) continue;
    baseMap[rawName] = sanitizeExpressionEntry(rawName, {
      emotionKey: rawName,
      label: labelForKey ? labelForKey(rawName) : rawName,
      dataUrl: asset.dataUrl,
      updatedAt: new Date().toISOString(),
    });
    recoveredCount += 1;
  }

  // 3. Materialize every expression entry as a self-contained independent copy (zero gallery/file dependency)
  let copiedCount = 0;
  const finalMap: Record<string, CharacterExpressionImage> = {};
  for (const [key, entry] of Object.entries(baseMap)) {
    const clean = sanitizeExpressionEntry(key, entry);
    const hadExternalUrl = !clean.dataUrl.startsWith('data:image/');
    const independentUrl = hadExternalUrl
      ? await ensureIndependentImageDataUrl(clean.dataUrl, fetchImpl)
      : clean.dataUrl;
    if (hadExternalUrl && independentUrl.startsWith('data:image/')) {
      copiedCount += 1;
    }
    finalMap[key] = {
      ...clean,
      dataUrl: independentUrl,
    };
  }

  if (persistToIdb && charId) {
    await saveCharExpressionImagesToIdb(charId, finalMap, activeExprTombs);
  }

  return {
    expressionImages: finalMap,
    totalCount: Object.keys(finalMap).length,
    recoveredCount,
    copiedCount,
  };
}

/**
 * Frees mobile storage by deleting a character's IndexedDB assets & expressions when the card is removed.
 */
export async function deleteCharAssetsFromIdb(charId: string): Promise<void> {
  if (!charId) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction([ASSET_STORE_NAME, EXPRESSION_ASSET_STORE_NAME], 'readwrite');
      tx.objectStore(ASSET_STORE_NAME).delete(charId);
      tx.objectStore(EXPRESSION_ASSET_STORE_NAME).delete(charId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore
    }
  }
}
