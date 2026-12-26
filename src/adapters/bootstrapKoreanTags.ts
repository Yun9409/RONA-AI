import { configureKoreanTagStorage } from '../data/koreanTagCsv';

const TAG_DB_NAME = 'rona_korean_tags_idb_v1';
const TAG_DB_VERSION = 1;
const TAG_STORE_NAME = 'kv';

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openKoreanTagIdb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (!cachedDbPromise) {
    cachedDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(TAG_DB_NAME, TAG_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(TAG_STORE_NAME)) {
          db.createObjectStore(TAG_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        cachedDbPromise = null;
        reject(req.error || new Error('Failed to open rona_korean_tags_idb_v1'));
      };
    });
  }
  return cachedDbPromise;
}

async function tagIdbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openKoreanTagIdb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(TAG_STORE_NAME, 'readonly');
      const req = tx.objectStore(TAG_STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function tagIdbSet<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openKoreanTagIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(TAG_STORE_NAME, 'readwrite');
      tx.objectStore(TAG_STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage quota / SSR errors
  }
}

async function tagIdbDelete(key: string): Promise<void> {
  try {
    const db = await openKoreanTagIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(TAG_STORE_NAME, 'readwrite');
      tx.objectStore(TAG_STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore delete errors
  }
}

let koreanTagsInitialized = false;

export function ensureKoreanTagsBootstrapped(): void {
  if (koreanTagsInitialized) return;
  koreanTagsInitialized = true;
  configureKoreanTagStorage({
    getValue: tagIdbGet,
    setValue: tagIdbSet,
    deleteValue: tagIdbDelete,
  });
}

ensureKoreanTagsBootstrapped();
