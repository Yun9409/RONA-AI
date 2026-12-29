/**
 * Unlimited-capacity IndexedDB persistence engine for Kora Studio App Data.
 *
 * Design principles:
 * - Zero artificial size limits or item caps (handles hundreds of MBs / GBs of chats,
 *   character cards, lorebooks, LTM memories, custom CSV dictionaries, and settings).
 * - Requests persistent storage (`navigator.storage.persist()`) so Android WebView / Chrome
 *   never silently evicts user data under disk pressure.
 * - Strictly separated from ephemeral Cache (`window.caches`, `sessionStorage`, Android cacheDir)
 *   so clearing cache in Settings NEVER touches App Data.
 * - Exposes `flushAllPendingPersistedWrites()` hooked into `visibilitychange`, `pagehide`,
 *   `beforeunload`, and Android `MainActivity.onPause()`.
 */

const DB_NAME = 'kora_studio_unlimited_v1';
const DB_VERSION = 1;
const STORE_KV = 'kv';

interface KvRecord {
  key: string;
  value: unknown;
  updatedAt: number;
}

export const PERSIST_KEYS = {
  STUDIO_CORE: 'studio_core',
  GROUP_WORLDVIEWS: 'group_worldviews',
  GROUP_SESSIONS: 'group_sessions',
  LTM_MEMORIES: 'ltm_memories',
  LTM_SETTINGS: 'ltm_settings',
  CARTRIDGES: 'cartridges',
  WEBUI_BOOKMARKS: 'webui_bookmarks',
  WEBUI_PREFS: 'webui_prefs',
  KOREAN_TAG_CSV: 'korean_tag_csv',
  UI_SELECTION: 'ui_selection',
  RPGMAKER_LIBRARY: 'rpgmaker_library',
  RPGMAKER_PREFS: 'rpgmaker_prefs',
  RPGMAKER_TR_CACHE: 'rpgmaker_tr_cache',
  LOCALE_EMULATOR: 'locale_emulator',
  WALLPAPER: 'wallpaper',
  CUSTOM_FONT: 'custom_font',
  WORKSHOP_COPILOT: 'workshop_copilot',
  CUSTOM_AGENTS: 'custom_agents',
  CUSTOM_SKILLS: 'custom_skills',
  RISU_MODULES: 'risu_modules',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;
let cachedDbSync: IDBDatabase | null = null;
let persistenceRequested = false;

const pendingWrites = new Map<string, unknown>();
const pendingTimers = new Map<string, number>();
const keyWriteGen = new Map<string, number>();
const extraFlushCallbacks = new Set<() => void>();

function bumpKeyGen(key: string): number {
  const next = (keyWriteGen.get(key) || 0) + 1;
  keyWriteGen.set(key, next);
  return next;
}

export async function requestPersistentAppStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage) return false;
  try {
    if (typeof navigator.storage.persisted === 'function') {
      const already = await navigator.storage.persisted();
      if (already) return true;
    }
    if (typeof navigator.storage.persist === 'function') {
      return await navigator.storage.persist();
    }
  } catch {
    // Some WebViews restrict navigator.storage.persist; IndexedDB still persists normally
  }
  return false;
}

export async function getStorageDiagnostics(): Promise<{
  persisted: boolean;
  usageBytes: number;
  quotaBytes: number;
}> {
  let persisted = false;
  let usageBytes = 0;
  let quotaBytes = 0;
  if (typeof navigator !== 'undefined' && navigator.storage) {
    try {
      if (typeof navigator.storage.persisted === 'function') {
        persisted = await navigator.storage.persisted();
      }
    } catch {
      // Ignore
    }
    try {
      if (typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        usageBytes = typeof est.usage === 'number' ? est.usage : 0;
        quotaBytes = typeof est.quota === 'number' ? est.quota : 0;
      }
    } catch {
      // Ignore
    }
  }
  return { persisted, usageBytes, quotaBytes };
}

function openStudioDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (!persistenceRequested) {
    persistenceRequested = true;
    void requestPersistentAppStorage();
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      cachedDbSync = db;
      db.onclose = () => {
        if (cachedDbSync === db) cachedDbSync = null;
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        if (cachedDbSync === db) cachedDbSync = null;
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedDbSync = null;
      dbPromise = null;
      reject(req.error || new Error('Failed to open studio persistence DB'));
    };
    req.onblocked = () => {
      cachedDbSync = null;
      dbPromise = null;
      reject(new Error('Studio persistence DB open blocked'));
    };
  });

  return dbPromise;
}

export async function idbGetValue<T>(key: string): Promise<T | null> {
  if (pendingWrites.has(key)) {
    return pendingWrites.get(key) as T;
  }
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openStudioDb();
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () => {
        const rec = req.result as KvRecord | undefined;
        resolve(rec && 'value' in rec ? (rec.value as T) : null);
      };
      req.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function idbGetMany(keys: string[]): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const missingKeys: string[] = [];
  for (const k of keys) {
    if (pendingWrites.has(k)) {
      out[k] = pendingWrites.get(k);
    } else {
      missingKeys.push(k);
    }
  }
  if (typeof indexedDB === 'undefined' || missingKeys.length === 0) return out;
  try {
    const db = await openStudioDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const store = tx.objectStore(STORE_KV);
      let remaining = missingKeys.length;
      const done = () => {
        remaining -= 1;
        if (remaining <= 0) resolve();
      };
      for (const k of missingKeys) {
        const req = store.get(k);
        req.onsuccess = () => {
          const rec = req.result as KvRecord | undefined;
          if (rec && 'value' in rec) {
            out[k] = rec.value;
          }
          done();
        };
        req.onerror = () => done();
      }
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // Return partial/empty map gracefully
  }
  return out;
}

async function writeIdbValueRaw(
  key: string,
  value: unknown,
  expectedGen?: number,
  retryCount = 0
): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  if (expectedGen !== undefined && expectedGen !== (keyWriteGen.get(key) || 0)) {
    return;
  }
  try {
    const db = await openStudioDb();
    if (expectedGen !== undefined && expectedGen !== (keyWriteGen.get(key) || 0)) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put({
        key,
        value,
        updatedAt: Date.now(),
      } satisfies KvRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted'));
    });
  } catch {
    // Reset handle on broken connection and requeue latest value so write is not silently dropped
    cachedDbSync = null;
    dbPromise = null;
    const isStillLatest = expectedGen === undefined || expectedGen === (keyWriteGen.get(key) || 0);
    if (isStillLatest && retryCount < 2 && typeof window !== 'undefined' && !pendingWrites.has(key)) {
      pendingWrites.set(key, value);
      const retryGen = expectedGen ?? (keyWriteGen.get(key) || 0);
      const retryTid = window.setTimeout(() => {
        if (pendingTimers.get(key) === retryTid) pendingTimers.delete(key);
        if (retryGen !== (keyWriteGen.get(key) || 0) || !pendingWrites.has(key)) return;
        const latest = pendingWrites.get(key);
        pendingWrites.delete(key);
        void writeIdbValueRaw(key, latest, retryGen, retryCount + 1);
      }, 400 * (retryCount + 1));
      pendingTimers.set(key, retryTid);
    }
  }
}

export async function idbSetValue(key: string, value: unknown): Promise<void> {
  const gen = bumpKeyGen(key);
  const existing = pendingTimers.get(key);
  if (existing !== undefined && typeof window !== 'undefined') {
    window.clearTimeout(existing);
    pendingTimers.delete(key);
  }
  pendingWrites.delete(key);
  await writeIdbValueRaw(key, value, gen);
}

export async function idbDeleteValue(key: string): Promise<void> {
  bumpKeyGen(key);
  const existing = pendingTimers.get(key);
  if (existing !== undefined && typeof window !== 'undefined') {
    window.clearTimeout(existing);
    pendingTimers.delete(key);
  }
  pendingWrites.delete(key);
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openStudioDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    cachedDbSync = null;
    dbPromise = null;
  }
}

/**
 * Schedules a fast debounced write to IndexedDB (unlimited capacity).
 * Any pending write is immediately committed on pagehide / visibilitychange / Android onPause.
 */
export function schedulePersistedWrite(
  key: string,
  value: unknown,
  debounceMs = 80
): void {
  const gen = bumpKeyGen(key);
  pendingWrites.set(key, value);
  const existing = pendingTimers.get(key);
  if (existing !== undefined && typeof window !== 'undefined') {
    window.clearTimeout(existing);
  }
  if (typeof window === 'undefined' || debounceMs <= 0) {
    pendingTimers.delete(key);
    pendingWrites.delete(key);
    void writeIdbValueRaw(key, value, gen);
    return;
  }
  const tid = window.setTimeout(() => {
    pendingTimers.delete(key);
    if (!pendingWrites.has(key)) return;
    const latest = pendingWrites.get(key);
    pendingWrites.delete(key);
    void writeIdbValueRaw(key, latest, gen);
  }, debounceMs);
  pendingTimers.set(key, tid);
}

/**
 * Registers an extra flush hook (e.g. embedded RisuAI iframe DB flush).
 */
export function registerGlobalFlushHook(cb: () => void): () => void {
  extraFlushCallbacks.add(cb);
  return () => {
    extraFlushCallbacks.delete(cb);
  };
}

/**
 * Immediately commits all queued IndexedDB writes in a single atomic transaction
 * and triggers all registered flush hooks (including embedded RisuAI).
 */
export function flushAllPendingPersistedWrites(): void {
  for (const tid of pendingTimers.values()) {
    if (typeof window !== 'undefined') {
      window.clearTimeout(tid);
    }
  }
  pendingTimers.clear();

  if (pendingWrites.size > 0 && typeof indexedDB !== 'undefined') {
    const entries: Array<[string, unknown, number]> = Array.from(pendingWrites.entries()).map(
      ([k, v]) => [k, v, keyWriteGen.get(k) || 0]
    );
    pendingWrites.clear();
    const requeueEntries = () => {
      for (const [k, v, gen] of entries) {
        if (gen === (keyWriteGen.get(k) || 0) && !pendingWrites.has(k)) {
          schedulePersistedWrite(k, v, 500);
        }
      }
    };
    const commitEntries = (db: IDBDatabase) => {
      const currentEntries = entries.filter(([k, , gen]) => gen === (keyWriteGen.get(k) || 0));
      if (currentEntries.length === 0) return;
      const tx = db.transaction(STORE_KV, 'readwrite');
      const store = tx.objectStore(STORE_KV);
      const now = Date.now();
      for (const [key, value] of currentEntries) {
        store.put({ key, value, updatedAt: now } satisfies KvRecord);
      }
      tx.onerror = () => requeueEntries();
      tx.onabort = () => requeueEntries();
    };

    if (cachedDbSync) {
      try {
        commitEntries(cachedDbSync);
      } catch {
        cachedDbSync = null;
        dbPromise = null;
        void openStudioDb()
          .then((db) => {
            commitEntries(db);
          })
          .catch(() => {
            requeueEntries();
          });
      }
    } else {
      void openStudioDb()
        .then((db) => {
          commitEntries(db);
        })
        .catch(() => {
          requeueEntries();
        });
    }
  }

  for (const cb of extraFlushCallbacks) {
    try {
      cb();
    } catch {
      // Never allow one hook to block other flushes
    }
  }
}

let lifecycleListenersBound = false;

export function installGlobalPersistenceLifecycle(): void {
  if (lifecycleListenersBound || typeof window === 'undefined') return;
  lifecycleListenersBound = true;

  void requestPersistentAppStorage();

  const onHide = () => {
    flushAllPendingPersistedWrites();
  };

  window.addEventListener('pagehide', onHide);
  window.addEventListener('beforeunload', onHide);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushAllPendingPersistedWrites();
    }
  });

  // Android MainActivity.onPause() / onStop() hook
  (window as Window & { __koraFlushAllState?: () => void }).__koraFlushAllState = () => {
    flushAllPendingPersistedWrites();
  };
}
