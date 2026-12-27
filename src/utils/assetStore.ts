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
  updatedAt: number;
}

interface StoredCharExpressions {
  charId: string;
  expressionImages: Record<string, CharacterExpressionImage>;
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

/**
 * Non-destructively merges two expression maps, preferring the newer `updatedAt` per emotion key
 * (and preferring independent `data:image/*` copies over shared file URLs on tie).
 */
export function mergeExpressionImageMaps(
  base?: Record<string, CharacterExpressionImage> | null,
  incoming?: Record<string, CharacterExpressionImage> | null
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
  return merged;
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
  expressionImages?: Record<string, CharacterExpressionImage>
): Promise<void> {
  if (!charId) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const stores = expressionImages !== undefined
        ? [ASSET_STORE_NAME, EXPRESSION_ASSET_STORE_NAME]
        : [ASSET_STORE_NAME];
      const tx = db!.transaction(stores, 'readwrite');
      const assetStore = tx.objectStore(ASSET_STORE_NAME);
      const getReq = assetStore.get(charId);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredCharMedia | undefined;
        const record: StoredCharMedia = {
          charId,
          avatar,
          assets,
          updatedAt: Date.now(),
        };
        if (expressionImages !== undefined) {
          const exprStore = tx.objectStore(EXPRESSION_ASSET_STORE_NAME);
          const cleanMap = sanitizeExpressionMap(expressionImages);
          if (Object.keys(cleanMap).length > 0) {
            exprStore.put({
              charId,
              expressionImages: cleanMap,
              updatedAt: Date.now(),
            } satisfies StoredCharExpressions);
          } else {
            exprStore.delete(charId);
          }
        } else if (existing?.expressionImages && Object.keys(existing.expressionImages).length > 0) {
          // Preserve legacy field untouched until migrated
          record.expressionImages = existing.expressionImages;
        }
        if (!avatar && assets.length === 0 && !record.expressionImages) {
          assetStore.delete(charId);
        } else {
          assetStore.put(record);
        }
      };
      getReq.onerror = () => reject(getReq.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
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
  expressionImages: Record<string, CharacterExpressionImage>
): Promise<void> {
  if (!charId) return;
  const cleanMap = sanitizeExpressionMap(expressionImages);
  let db: IDBDatabase | null = null;
  try {
    db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction([EXPRESSION_ASSET_STORE_NAME, ASSET_STORE_NAME], 'readwrite');
      const exprStore = tx.objectStore(EXPRESSION_ASSET_STORE_NAME);
      if (Object.keys(cleanMap).length === 0) {
        exprStore.delete(charId);
      } else {
        exprStore.put({
          charId,
          expressionImages: cleanMap,
          updatedAt: Date.now(),
        } satisfies StoredCharExpressions);
      }
      // Remove legacy copy from char_assets so char_expression_assets is the single source of truth
      const assetStore = tx.objectStore(ASSET_STORE_NAME);
      const getReq = assetStore.get(charId);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredCharMedia | undefined;
        if (existing?.expressionImages) {
          const { expressionImages: _legacy, ...rest } = existing;
          if (!rest.avatar && (!rest.assets || rest.assets.length === 0)) {
            assetStore.delete(charId);
          } else {
            assetStore.put({ ...rest, updatedAt: Date.now() });
          }
        }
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
        const base = mergeExpressionImageMaps(legacyRec?.expressionImages, exprRec?.expressionImages);
        finalMap = { ...base, [emotionKey]: cleanEntry };
        exprStore.put({
          charId,
          expressionImages: finalMap,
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
        const existing = mergeExpressionImageMaps(legacyRec?.expressionImages, exprRec?.expressionImages);
        finalMap = mergeExpressionImageMaps(existing, partialMap);
        if (Object.keys(finalMap).length > 0) {
          exprStore.put({
            charId,
            expressionImages: finalMap,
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
  emotionKey: string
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
        finalMap = mergeExpressionImageMaps(legacyRec?.expressionImages, exprRec?.expressionImages);
        delete finalMap[emotionKey];
        if (Object.keys(finalMap).length === 0) {
          exprStore.delete(charId);
        } else {
          exprStore.put({
            charId,
            expressionImages: finalMap,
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
        if (!avatar && existingAssets.length === 0 && !hasExpr) {
          store.delete(charId);
        } else {
          store.put({
            charId,
            avatar,
            assets: existingAssets,
            ...(hasExpr ? { expressionImages: existingExpr } : {}),
            updatedAt: Date.now(),
          } satisfies StoredCharMedia);
        }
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
        const targetKey = asset.name.toLowerCase();
        const nextAssets = [
          ...existingAssets.filter((a) => (a.name || '').toLowerCase() !== targetKey),
          asset,
        ];
        store.put({
          charId,
          avatar: existing?.avatar || '',
          assets: nextAssets,
          ...(existing?.expressionImages && Object.keys(existing.expressionImages).length > 0
            ? { expressionImages: existing.expressionImages }
            : {}),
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
 * Loads all stored character media & expression records from IndexedDB (for backups & PC sync).
 */
export async function loadAllCharAssetsFromIdb(): Promise<
  Record<
    string,
    {
      avatar: string;
      assets: CharxAsset[];
      expressionImages?: Record<string, CharacterExpressionImage>;
    }
  >
> {
  const result: Record<
    string,
    {
      avatar: string;
      assets: CharxAsset[];
      expressionImages?: Record<string, CharacterExpressionImage>;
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
      result[rec.charId] = {
        avatar: rec.avatar || '',
        assets: Array.isArray(rec.assets) ? rec.assets : [],
        ...(Object.keys(legacyExpr).length > 0 ? { expressionImages: legacyExpr } : {}),
      };
    }
    for (const rec of exprRecords) {
      if (!rec?.charId) continue;
      const existing = result[rec.charId] || { avatar: '', assets: [] };
      const mergedExpr = mergeExpressionImageMaps(existing.expressionImages, rec.expressionImages);
      result[rec.charId] = {
        ...existing,
        ...(Object.keys(mergedExpr).length > 0 ? { expressionImages: mergedExpr } : {}),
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
    const mergedExpr = mergeExpressionImageMaps(assetRec?.expressionImages, exprRec?.expressionImages);
    // Lazily migrate legacy expressions into dedicated `char_expression_assets` store
    if (assetRec?.expressionImages && Object.keys(assetRec.expressionImages).length > 0) {
      void saveCharExpressionImagesToIdb(charId, mergedExpr);
    }
    return {
      avatar: assetRec?.avatar || '',
      assets: Array.isArray(assetRec?.assets) ? assetRec.assets : [],
      ...(Object.keys(mergedExpr).length > 0 ? { expressionImages: mergedExpr } : {}),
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
  const baseMap = mergeExpressionImageMaps(storedMedia?.expressionImages, inMemoryExpressions);
  let recoveredCount = 0;

  // 1. Recover legacy 20-cut gallery items generated by Asset Studio for this character
  const sortedGallery = [...legacyGalleryItems].sort((a, b) =>
    String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
  );
  for (const gItem of sortedGallery) {
    const emotionKey = extractEmotionKeyFromAssetStudioGalleryId(gItem.id, charId);
    if (!emotionKey || baseMap[emotionKey]?.dataUrl) continue;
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
    if (!isKnownEmotion || baseMap[rawName]?.dataUrl) continue;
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
    await saveCharExpressionImagesToIdb(charId, finalMap);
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
