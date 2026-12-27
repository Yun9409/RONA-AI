import type { CharacterExpressionImage, CharxAsset } from '../types/studio';

const ASSET_DB_NAME = 'kora_studio_assets_v1';
const ASSET_STORE_NAME = 'char_assets';

interface StoredCharMedia {
  charId: string;
  avatar: string;
  assets: CharxAsset[];
  expressionImages?: Record<string, CharacterExpressionImage>;
  updatedAt: number;
}

function openAssetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(ASSET_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ASSET_STORE_NAME)) {
        db.createObjectStore(ASSET_STORE_NAME, { keyPath: 'charId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

/**
 * Saves full-resolution CharX / PNG / .risum assets & avatar for a character card into IndexedDB
 * so large cards (e.g., 1,000+ images) persist permanently across reloads & Android APK restarts.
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
      const tx = db!.transaction(ASSET_STORE_NAME, 'readwrite');
      const store = tx.objectStore(ASSET_STORE_NAME);
      const getReq = store.get(charId);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredCharMedia | undefined;
        const resolvedExpr =
          expressionImages !== undefined ? expressionImages : existing?.expressionImages;
        const record: StoredCharMedia = {
          charId,
          avatar,
          assets,
          ...(resolvedExpr && Object.keys(resolvedExpr).length > 0
            ? { expressionImages: resolvedExpr }
            : {}),
          updatedAt: Date.now(),
        };
        store.put(record);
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

export async function saveCharExpressionImagesToIdb(
  charId: string,
  expressionImages: Record<string, CharacterExpressionImage>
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
        const existingAvatar = existing?.avatar || '';
        const hasExpr = Object.keys(expressionImages).length > 0;
        if (!existingAvatar && existingAssets.length === 0 && !hasExpr) {
          store.delete(charId);
        } else {
          store.put({
            charId,
            avatar: existingAvatar,
            assets: existingAssets,
            ...(hasExpr ? { expressionImages } : {}),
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
 * Loads all stored character media records from IndexedDB on app startup.
 */
export async function loadAllCharAssetsFromIdb(): Promise<
  Record<string, { avatar: string; assets: CharxAsset[] }>
> {
  const result: Record<string, { avatar: string; assets: CharxAsset[] }> = {};
  let db: IDBDatabase | null = null;
  try {
    db = await openAssetDb();
    const records = await new Promise<StoredCharMedia[]>((resolve, reject) => {
      const tx = db!.transaction(ASSET_STORE_NAME, 'readonly');
      const req = tx.objectStore(ASSET_STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredCharMedia[]) || []);
      req.onerror = () => reject(req.error);
    });
    for (const rec of records) {
      result[rec.charId] = {
        avatar: rec.avatar || '',
        assets: Array.isArray(rec.assets) ? rec.assets : [],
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
 * Lightweight startup loader: iterates IndexedDB with a cursor and keeps ONLY avatars
 * (dropping massive base64 CharX asset arrays for inactive cards) so boot RAM stays tiny.
 */
export async function loadCharAvatarsOnlyFromIdb(): Promise<
  Record<string, { avatar: string; assetCount: number }>
> {
  const result: Record<string, { avatar: string; assetCount: number }> = {};
  let db: IDBDatabase | null = null;
  try {
    db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(ASSET_STORE_NAME, 'readonly');
      const req = tx.objectStore(ASSET_STORE_NAME).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        const rec = cursor.value as StoredCharMedia;
        if (rec && rec.charId) {
          result[rec.charId] = {
            avatar: rec.avatar || '',
            assetCount: Array.isArray(rec.assets) ? rec.assets.length : 0,
          };
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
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
 * Loads full CharX / PNG / .risum assets strictly on-demand for a single active character.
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
    const rec = await new Promise<StoredCharMedia | undefined>((resolve, reject) => {
      const tx = db!.transaction(ASSET_STORE_NAME, 'readonly');
      const req = tx.objectStore(ASSET_STORE_NAME).get(charId);
      req.onsuccess = () => resolve(req.result as StoredCharMedia | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!rec) return null;
    return {
      avatar: rec.avatar || '',
      assets: Array.isArray(rec.assets) ? rec.assets : [],
      ...(rec.expressionImages && Object.keys(rec.expressionImages).length > 0
        ? { expressionImages: rec.expressionImages }
        : {}),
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

/**
 * Frees mobile storage by deleting a character's IndexedDB assets when the card is removed.
 */
export async function deleteCharAssetsFromIdb(charId: string): Promise<void> {
  if (!charId) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(ASSET_STORE_NAME, 'readwrite');
      tx.objectStore(ASSET_STORE_NAME).delete(charId);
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
