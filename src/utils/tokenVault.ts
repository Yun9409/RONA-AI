/**
 * On-device credential vault for Android APK / browser use.
 * Uses AES-GCM encrypted IndexedDB when WebCrypto + structured-clone CryptoKey are supported,
 * and falls back transparently to IndexedDB / localStorage on Android WebViews where
 * non-extractable CryptoKey persistence or http://localhost WebCrypto throws.
 * Tokens are ALWAYS excluded from JSON backup exports.
 */

export interface StoredTokens {
  pcServerAccessToken?: string;
  llmAccessToken: string;
  providerApiKeys?: Record<string, string>;
  elevenLabsApiKey?: string;
  embeddingCustomApiKey?: string;
  sdStudioModelApiKeys?: Record<string, string>;
  sdAccessToken?: string;
  imageAccessToken?: string;
  novelAiAccessToken?: string;
  customImageAccessToken?: string;
  forgeAccessToken: string;
  comfyAccessToken: string;
  hfToken: string;
  civitaiToken: string;
}

export function redactSecretsInText(
  text: string,
  tokens?: Partial<StoredTokens> | null
): string {
  if (!text || !tokens) return text;
  const values: string[] = [];
  const pushVal = (v: unknown) => {
    if (typeof v === 'string') {
      const trimmed = v.trim();
      if (trimmed.length >= 8) values.push(trimmed);
    }
  };
  pushVal(tokens.pcServerAccessToken);
  pushVal(tokens.llmAccessToken);
  pushVal(tokens.elevenLabsApiKey);
  pushVal(tokens.embeddingCustomApiKey);
  pushVal(tokens.sdAccessToken);
  pushVal(tokens.imageAccessToken);
  pushVal(tokens.novelAiAccessToken);
  pushVal(tokens.customImageAccessToken);
  pushVal(tokens.forgeAccessToken);
  pushVal(tokens.comfyAccessToken);
  pushVal(tokens.hfToken);
  pushVal(tokens.civitaiToken);
  if (tokens.providerApiKeys) {
    Object.values(tokens.providerApiKeys).forEach(pushVal);
  }
  if (tokens.sdStudioModelApiKeys) {
    Object.values(tokens.sdStudioModelApiKeys).forEach(pushVal);
  }
  let out = text;
  for (const secret of values) {
    if (out.includes(secret)) {
      out = out.split(secret).join('***');
    }
  }
  return out;
}

const DB_NAME = 'kora_device_keystore_v1';
const STORE_KEYS = 'keys';
const STORE_VAULT = 'vault';
const MASTER_KEY_ID = 'device_aes_gcm_key';
const VAULT_RECORD_ID = 'api_tokens';
const FALLBACK_LS_KEY = 'kora_device_tokens_v1';

function openKeystoreDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KEYS)) {
        db.createObjectStore(STORE_KEYS);
      }
      if (!db.objectStoreNames.contains(STORE_VAULT)) {
        db.createObjectStore(STORE_VAULT);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

function idbGet<T>(db: IDBDatabase, store: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
    tx.onerror = () => reject(tx.error || new Error('IndexedDB read transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB read aborted'));
  });
}

function idbPut(db: IDBDatabase, store: string, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted'));
  });
}

function idbDelete(db: IDBDatabase, store: string, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB delete aborted'));
  });
}

function writeFallbackStorage(tokens: StoredTokens): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(tokens));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function readFallbackStorage(): Partial<StoredTokens> | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(FALLBACK_LS_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<StoredTokens>;
  } catch {
    return null;
  }
}

function clearFallbackStorage(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(FALLBACK_LS_KEY);
    }
  } catch {
    // Ignore
  }
}

async function getOrCreateDeviceKey(db: IDBDatabase): Promise<CryptoKey | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  try {
    const existing = await idbGet<CryptoKey>(db, STORE_KEYS, MASTER_KEY_ID);
    if (existing) return existing;

    const generated = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    await idbPut(db, STORE_KEYS, MASTER_KEY_ID, generated);
    return generated;
  } catch {
    return null;
  }
}

export function loadTokensSyncFallback(): Partial<StoredTokens> | null {
  return readFallbackStorage();
}

let vaultOpQueue: Promise<void> = Promise.resolve();

function enqueueVaultOp<T>(fn: () => Promise<T>): Promise<T> {
  const next = vaultOpQueue.then(fn, fn);
  vaultOpQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export async function saveTokensToDevice(tokens: StoredTokens): Promise<void> {
  return enqueueVaultOp(async () => {
    if (typeof indexedDB === 'undefined') {
      writeFallbackStorage(tokens);
      return;
    }
    let storedInIdb = false;
    try {
      const db = await openKeystoreDb();
      try {
        const json = JSON.stringify(tokens);
        let storedEncrypted = false;

        try {
          const key = await getOrCreateDeviceKey(db);
          if (key && crypto.subtle) {
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const encoded = new TextEncoder().encode(json);
            const cipherBuf = await crypto.subtle.encrypt(
              { name: 'AES-GCM', iv },
              key,
              encoded
            );
            await idbPut(db, STORE_VAULT, VAULT_RECORD_ID, {
              enc: true,
              iv: Array.from(iv),
              ct: Array.from(new Uint8Array(cipherBuf)),
            });
            storedEncrypted = true;
            storedInIdb = true;
          }
        } catch {
          storedEncrypted = false;
        }

        if (!storedEncrypted) {
          await idbPut(db, STORE_VAULT, VAULT_RECORD_ID, {
            enc: false,
            raw: json,
          });
          storedInIdb = true;
        }
      } finally {
        db.close();
      }
    } catch {
      storedInIdb = false;
    }
    if (storedInIdb) {
      clearFallbackStorage();
    } else {
      writeFallbackStorage(tokens);
    }
  });
}

function sanitizeLoadedTokenRecord(
  record: Partial<StoredTokens> | null
): Partial<StoredTokens> {
  const keys: Array<Exclude<keyof StoredTokens, 'providerApiKeys' | 'sdStudioModelApiKeys'>> = [
    'pcServerAccessToken',
    'llmAccessToken',
    'elevenLabsApiKey',
    'embeddingCustomApiKey',
    'sdAccessToken',
    'imageAccessToken',
    'novelAiAccessToken',
    'customImageAccessToken',
    'forgeAccessToken',
    'comfyAccessToken',
    'hfToken',
    'civitaiToken',
  ];
  const out: Partial<StoredTokens> = {};
  for (const k of keys) {
    const v = typeof record?.[k] === 'string' ? record[k]!.trim() : '';
    if (v) out[k] = v;
  }
  if (record?.providerApiKeys && typeof record.providerApiKeys === 'object') {
    const pMap: Record<string, string> = {};
    for (const [pk, pv] of Object.entries(record.providerApiKeys)) {
      const clean = typeof pv === 'string' ? pv.trim() : '';
      if (pk.trim() && clean) pMap[pk.trim()] = clean;
    }
    if (Object.keys(pMap).length > 0) out.providerApiKeys = pMap;
  }
  if (record?.sdStudioModelApiKeys && typeof record.sdStudioModelApiKeys === 'object') {
    const sMap: Record<string, string> = {};
    for (const [sk, sv] of Object.entries(record.sdStudioModelApiKeys)) {
      const clean = typeof sv === 'string' ? sv.trim() : '';
      if (sk.trim() && clean) sMap[sk.trim()] = clean;
    }
    if (Object.keys(sMap).length > 0) out.sdStudioModelApiKeys = sMap;
  }
  return out;
}

export async function loadTokensFromDevice(): Promise<Partial<StoredTokens> | null> {
  return enqueueVaultOp(async () => {
    const fallback = readFallbackStorage();
    if (typeof indexedDB === 'undefined') return fallback;
    try {
      const db = await openKeystoreDb();
      try {
        const record = await idbGet<{
          enc?: boolean;
          iv?: number[];
          ct?: number[];
          raw?: string;
        }>(db, STORE_VAULT, VAULT_RECORD_ID);

        if (!record) {
          return fallback;
        }

        if (record.enc && record.iv && record.ct && crypto?.subtle) {
          try {
            const key = await idbGet<CryptoKey>(db, STORE_KEYS, MASTER_KEY_ID);
            if (key) {
              const plainBuf = await crypto.subtle.decrypt(
                { name: 'AES-GCM', iv: new Uint8Array(record.iv) },
                key,
                new Uint8Array(record.ct)
              );
              const text = new TextDecoder().decode(plainBuf);
              const parsed = JSON.parse(text) as Partial<StoredTokens>;
              clearFallbackStorage();
              return sanitizeLoadedTokenRecord(parsed);
            }
          } catch {
            // Fall through to fallback
          }
        }

        if (!record.enc && typeof record.raw === 'string') {
          const parsed = JSON.parse(record.raw) as Partial<StoredTokens>;
          clearFallbackStorage();
          return sanitizeLoadedTokenRecord(parsed);
        }

        return fallback;
      } finally {
        db.close();
      }
    } catch {
      return fallback;
    }
  });
}

export async function clearTokensFromDevice(): Promise<void> {
  return enqueueVaultOp(async () => {
    clearFallbackStorage();
    if (typeof indexedDB === 'undefined') return;
    try {
      const db = await openKeystoreDb();
      try {
        await idbDelete(db, STORE_VAULT, VAULT_RECORD_ID);
      } finally {
        db.close();
      }
    } catch {
      // Ignore
    }
  });
}
