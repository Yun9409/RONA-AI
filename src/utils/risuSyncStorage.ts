import { idbGetValue, idbSetValue } from './studioPersistenceIdb';

export type RisuStorageStoreKind = 'main' | 'inlay';

export interface RisuSyncEntryPayload {
  kind: 'risuEntry';
  store: RisuStorageStoreKind;
  storageKey: string;
  valueType: 'binary' | 'json';
  blobSha256: string;
  mimeType: string;
  sizeBytes: number;
  updatedAt: number;
}

export interface RisuSafetyBackupEntry {
  id: string;
  createdAt: number;
  reason: string;
  store: RisuStorageStoreKind;
  storageKey: string;
  sha256: string;
  sizeBytes: number;
  bytes: Uint8Array;
}

export interface RisuStorageReadResult {
  bytes: Uint8Array;
  valueType: 'binary' | 'json';
  mimeType: string;
  lastModified?: number;
}

export interface RisuLocalMtimeEntry {
  sha256: string;
  modifiedAt: number;
  sizeBytes?: number;
  fileLastModified?: number;
}

export interface RisuStorageStatResult {
  sizeBytes: number;
  lastModified?: number;
}

export interface RisuStorageAdapter {
  flushLiveIframe?: () => Promise<void>;
  listKeys: (store: RisuStorageStoreKind) => Promise<string[]>;
  statEntry?: (store: RisuStorageStoreKind, storageKey: string) => Promise<RisuStorageStatResult | null>;
  readEntry: (store: RisuStorageStoreKind, storageKey: string) => Promise<RisuStorageReadResult | null>;
  writeEntry: (
    store: RisuStorageStoreKind,
    storageKey: string,
    bytes: Uint8Array,
    valueType: 'binary' | 'json'
  ) => Promise<void>;
  deleteEntry: (store: RisuStorageStoreKind, storageKey: string) => Promise<void>;
  saveSafetyBackup?: (backup: Omit<RisuSafetyBackupEntry, 'id' | 'sizeBytes'>) => Promise<void>;
  loadLatestSafetyBackup?: () => Promise<RisuSafetyBackupEntry | null>;
}

const RISU_MAIN_DB_NAME = 'risuai';
const RISU_MAIN_STORE_NAME = 'keyvaluepairs';
const RISU_INLAY_DB_NAME = 'inlay';
const RISU_INLAY_STORE_NAME = 'inlay';
const RISU_PRE_SYNC_BACKUPS_IDB_KEY = 'rona_risu_pre_sync_backups_v1';
const MAX_RISU_SAFETY_BACKUPS = 2;
const U8_TAG_KEY = '__ronaRisuU8B64';
export const RISU_LOCAL_MTIME_KEY = 'rona_sync_risu_local_mtime_v1';
const RISU_SYNC_LEDGER_KEY = 'rona_sync_risu_ledger_v1';

let risuRemoteDbPendingReload = false;

export function isRisuRemoteDbPendingReload(): boolean {
  return risuRemoteDbPendingReload;
}

export function setRisuRemoteDbPendingReload(pending: boolean): void {
  risuRemoteDbPendingReload = Boolean(pending);
}

export function loadRisuLocalMtimeMap(): Record<string, RisuLocalMtimeEntry> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(RISU_LOCAL_MTIME_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, RisuLocalMtimeEntry> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object') {
        const sha =
          typeof (v as { sha256?: unknown }).sha256 === 'string'
            ? (v as { sha256: string }).sha256.trim().toLowerCase()
            : '';
        const mod = Number((v as { modifiedAt?: unknown }).modifiedAt) || 0;
        const sizeBytes = Number((v as { sizeBytes?: unknown }).sizeBytes);
        const fileLastModified = Number((v as { fileLastModified?: unknown }).fileLastModified);
        if (sha && Number.isFinite(mod) && mod > 0) {
          out[k] = {
            sha256: sha,
            modifiedAt: Math.round(mod),
            ...(Number.isFinite(sizeBytes) && sizeBytes >= 0 ? { sizeBytes: Math.round(sizeBytes) } : {}),
            ...(Number.isFinite(fileLastModified) && fileLastModified > 0
              ? { fileLastModified: Math.round(fileLastModified) }
              : {}),
          };
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveRisuLocalMtimeMap(map: Record<string, RisuLocalMtimeEntry>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(RISU_LOCAL_MTIME_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function recordRisuLocalMtime(
  recordId: string,
  sha256: string,
  modifiedAt = Date.now()
): void {
  if (!recordId || !sha256) return;
  const cleanSha = sha256.trim().toLowerCase();
  const cleanTs = Number.isFinite(modifiedAt) && modifiedAt > 0 ? Math.round(modifiedAt) : Date.now();
  const map = loadRisuLocalMtimeMap();
  const prev = map[recordId];
  if (prev && prev.sha256 === cleanSha && prev.modifiedAt === cleanTs) return;
  map[recordId] = { sha256: cleanSha, modifiedAt: cleanTs };
  saveRisuLocalMtimeMap(map);
}

async function computeBytesSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const isStandaloneArrayBuffer =
      bytes.byteOffset === 0 &&
      bytes.byteLength === bytes.buffer.byteLength &&
      !(typeof SharedArrayBuffer !== 'undefined' && bytes.buffer instanceof SharedArrayBuffer);
    const input = isStandaloneArrayBuffer
      ? (bytes as Uint8Array<ArrayBuffer>)
      : new Uint8Array(bytes);
    const digest = await crypto.subtle.digest('SHA-256', input);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  const mod = await import('node:crypto');
  return mod.createHash('sha256').update(bytes).digest('hex');
}

export async function detectAndRecordRisuLocalChanges(opts?: {
  adapter?: RisuStorageAdapter;
  now?: number;
  untrackedBaselineTs?: number;
}): Promise<{ changed: boolean; changedIds: string[] }> {
  if (risuRemoteDbPendingReload) {
    return { changed: false, changedIds: [] };
  }
  const adapter = opts?.adapter ?? createDefaultRisuStorageAdapter();
  const now = opts?.now ?? Date.now();
  const mtimeMap = loadRisuLocalMtimeMap();
  let syncedLedger: Record<string, { sha256?: string; updatedAt?: number }> = {};
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(RISU_SYNC_LEDGER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          syncedLedger = parsed as Record<string, { sha256?: string; updatedAt?: number }>;
        }
      }
    }
  } catch {
    syncedLedger = {};
  }

  let dirty = false;
  const changedIds: string[] = [];
  for (const store of ['main', 'inlay'] as const) {
    const keys = await adapter.listKeys(store).catch(() => []);
    for (const storageKey of keys) {
      if (!isSyncableRisuKey(store, storageKey)) continue;
      const recordId = buildRisuSyncRecordId(store, storageKey);
      const prevMtime = mtimeMap[recordId];
      if (adapter.statEntry && prevMtime?.sha256) {
        const stat = await adapter.statEntry(store, storageKey).catch(() => null);
        if (
          stat &&
          stat.sizeBytes > 0 &&
          typeof stat.lastModified === 'number' &&
          stat.lastModified > 0 &&
          prevMtime.sizeBytes === stat.sizeBytes &&
          prevMtime.fileLastModified === stat.lastModified
        ) {
          continue;
        }
      }
      const entry = await adapter.readEntry(store, storageKey).catch(() => null);
      if (!entry || entry.bytes.byteLength === 0) continue;
      const sha = await computeBytesSha256Hex(entry.bytes);
      const entrySize = entry.bytes.byteLength;
      const entryLastMod =
        typeof entry.lastModified === 'number' && Number.isFinite(entry.lastModified) && entry.lastModified > 0
          ? Math.round(entry.lastModified)
          : undefined;
      if (prevMtime && prevMtime.sha256 === sha) {
        if (
          (entrySize > 0 && prevMtime.sizeBytes !== entrySize) ||
          (entryLastMod !== undefined && prevMtime.fileLastModified !== entryLastMod)
        ) {
          mtimeMap[recordId] = {
            ...prevMtime,
            sizeBytes: entrySize,
            ...(entryLastMod !== undefined ? { fileLastModified: entryLastMod } : {}),
          };
          dirty = true;
        }
        continue;
      }
      const led = syncedLedger[recordId];
      if (led && led.sha256 === sha && typeof led.updatedAt === 'number' && led.updatedAt > 0) {
        mtimeMap[recordId] = {
          sha256: sha,
          modifiedAt: Math.round(led.updatedAt),
          sizeBytes: entrySize,
          ...(entryLastMod !== undefined ? { fileLastModified: entryLastMod } : {}),
        };
        dirty = true;
        continue;
      }
      // 원격 RisuAI 레코드가 수신된 Pull 사전 스캔 시 IndexedDB(entryLastMod 없음)에서 최초 발견된 미추적 기존 파일에
      // 현재 시각(now)을 찍으면 최신 원격 DB를 구형 로컬 DB로 덮어쓸 수 있으므로 untrackedBaselineTs(1000)로 기록하고,
      // 이미 추적되던 항목의 해시가 실제로 변경된 경우에만 현재 시각(now)을 기록합니다.
      const isUntrackedLegacyIdb =
        entryLastMod === undefined &&
        !prevMtime &&
        !led &&
        typeof opts?.untrackedBaselineTs === 'number' &&
        opts.untrackedBaselineTs > 0;
      const effectiveTs = entryLastMod ?? (isUntrackedLegacyIdb ? opts!.untrackedBaselineTs! : now);
      mtimeMap[recordId] = {
        sha256: sha,
        modifiedAt: effectiveTs,
        sizeBytes: entrySize,
        ...(entryLastMod !== undefined ? { fileLastModified: entryLastMod } : {}),
      };
      dirty = true;
      changedIds.push(recordId);
    }
  }
  if (dirty) {
    saveRisuLocalMtimeMap(mtimeMap);
  }
  return { changed: changedIds.length > 0, changedIds };
}

const EXCLUDED_MAIN_KEYS = new Set<string>([
  'migrated',
  'denied_opfs',
  'accountst',
  'dosync',
  'fallbackRisuToken',
]);

export function isSyncableRisuKey(store: RisuStorageStoreKind, rawKey: string): boolean {
  const key = (rawKey || '').trim();
  if (!key) return false;
  if (store === 'inlay') {
    return true;
  }
  if (EXCLUDED_MAIN_KEYS.has(key)) return false;
  if (key.startsWith('database/dbbackup-')) return false;
  if (key === 'database/database.bin') return true;
  if (key.startsWith('assets/')) return true;
  if (key.startsWith('coldstorage/') || key.startsWith('coldstorage_')) return true;
  if (key.startsWith('remotes/')) return true;
  return false;
}

function shortFnvHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function buildRisuSyncRecordId(store: RisuStorageStoreKind, storageKey: string): string {
  const cleanKey = (storageKey || '').trim();
  const direct = `risu:${store}:${cleanKey}`;
  if (direct.length <= 240) return direct;
  const prefix = `risu:${store}:${cleanKey.slice(0, 180)}`;
  return `${prefix}#${shortFnvHash(cleanKey)}`;
}

export function parseRisuSyncRecordId(
  recordId: string
): { store: RisuStorageStoreKind; storageKey: string } | null {
  const match = String(recordId || '').match(/^risu:(main|inlay):(.+)$/);
  if (!match) return null;
  const storageKey = match[2].trim();
  if (!storageKey || /#[0-9a-f]{16}$/i.test(storageKey)) {
    return null;
  }
  return { store: match[1] as RisuStorageStoreKind, storageKey };
}

export function inferRisuMimeType(storageKey: string, bytes?: Uint8Array): string {
  if (bytes && bytes.byteLength >= 4) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
    if (
      bytes.byteLength >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
  }
  const lower = (storageKey || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const chunks: string[] = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += step) {
    const sub = bytes.subarray(i, Math.min(i + step, bytes.byteLength));
    chunks.push(String.fromCharCode(...sub));
  }
  return btoa(chunks.join(''));
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function encodeStructuredForJson(value: unknown): unknown {
  if (value instanceof Uint8Array) {
    return { [U8_TAG_KEY]: bytesToBase64(value) };
  }
  if (value instanceof ArrayBuffer) {
    return { [U8_TAG_KEY]: bytesToBase64(new Uint8Array(value)) };
  }
  if (ArrayBuffer.isView(value)) {
    return { [U8_TAG_KEY]: bytesToBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
  }
  if (Array.isArray(value)) {
    return value.map(encodeStructuredForJson);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = encodeStructuredForJson(v);
    }
    return out;
  }
  return value;
}

function decodeStructuredFromJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(decodeStructuredFromJson);
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj);
    if (keys.length === 1 && keys[0] === U8_TAG_KEY && typeof obj[U8_TAG_KEY] === 'string') {
      return base64ToBytes(obj[U8_TAG_KEY]);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = decodeStructuredFromJson(v);
    }
    return out;
  }
  return value;
}

function hexEncodeUtf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexDecodeUtf8(hex: string): string | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null;
  try {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function isUsingOpfsMainStorage(): boolean {
  try {
    return (
      typeof localStorage !== 'undefined' &&
      localStorage.getItem('opfs_flag!') === 'able' &&
      typeof navigator !== 'undefined' &&
      typeof navigator.storage?.getDirectory === 'function' &&
      typeof FileSystemFileHandle !== 'undefined' &&
      typeof FileSystemFileHandle.prototype?.createWritable === 'function'
    );
  } catch {
    return false;
  }
}

function openExistingIdb(dbName: string): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      let abortedForCreate = false;
      const req = indexedDB.open(dbName);
      req.onupgradeneeded = () => {
        abortedForCreate = true;
        try {
          req.transaction?.abort();
        } catch {
          // ignore
        }
      };
      req.onsuccess = () => {
        if (abortedForCreate) {
          try { req.result.close(); } catch {}
          resolve(null);
          return;
        }
        resolve(req.result);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function openOrCreateIdb(dbName: string, storeName: string): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(dbName);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (db.objectStoreNames.contains(storeName)) {
          resolve(db);
          return;
        }
        const nextVersion = db.version + 1;
        db.close();
        const upgradeReq = indexedDB.open(dbName, nextVersion);
        upgradeReq.onupgradeneeded = () => {
          const udb = upgradeReq.result;
          if (!udb.objectStoreNames.contains(storeName)) {
            udb.createObjectStore(storeName);
          }
        };
        upgradeReq.onsuccess = () => resolve(upgradeReq.result);
        upgradeReq.onerror = () => resolve(null);
        upgradeReq.onblocked = () => resolve(null);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbListStoreKeys(dbName: string, storeName: string): Promise<string[]> {
  const db = await openExistingIdb(dbName);
  if (!db) return [];
  try {
    if (!db.objectStoreNames.contains(storeName)) return [];
    return await new Promise<string[]>((resolve) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAllKeys();
      req.onsuccess = () => {
        const keys = Array.isArray(req.result)
          ? req.result.filter((k): k is string => typeof k === 'string')
          : [];
        resolve(keys);
      };
      req.onerror = () => resolve([]);
    });
  } finally {
    try { db.close(); } catch {}
  }
}

async function idbGetStoreItem(dbName: string, storeName: string, key: string): Promise<unknown> {
  const db = await openExistingIdb(dbName);
  if (!db) return null;
  try {
    if (!db.objectStoreNames.contains(storeName)) return null;
    return await new Promise<unknown>((resolve) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
  } finally {
    try { db.close(); } catch {}
  }
}

async function idbPutStoreItem(
  dbName: string,
  storeName: string,
  key: string,
  value: unknown
): Promise<void> {
  const db = await openOrCreateIdb(dbName, storeName);
  if (!db) throw new Error(`IndexedDB(${dbName})에 접근할 수 없습니다.`);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted'));
    });
  } finally {
    try { db.close(); } catch {}
  }
}

async function idbDeleteStoreItem(dbName: string, storeName: string, key: string): Promise<void> {
  const db = await openExistingIdb(dbName);
  if (!db) return;
  try {
    if (!db.objectStoreNames.contains(storeName)) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } finally {
    try { db.close(); } catch {}
  }
}

async function normalizeValueToReadResult(
  storageKey: string,
  raw: unknown
): Promise<RisuStorageReadResult | null> {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Uint8Array) {
    return { bytes: raw, valueType: 'binary', mimeType: inferRisuMimeType(storageKey, raw) };
  }
  if (raw instanceof ArrayBuffer) {
    const bytes = new Uint8Array(raw);
    return { bytes, valueType: 'binary', mimeType: inferRisuMimeType(storageKey, bytes) };
  }
  if (ArrayBuffer.isView(raw)) {
    const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    return { bytes, valueType: 'binary', mimeType: inferRisuMimeType(storageKey, bytes) };
  }
  if (typeof Blob !== 'undefined' && raw instanceof Blob) {
    const bytes = new Uint8Array(await raw.arrayBuffer());
    return {
      bytes,
      valueType: 'binary',
      mimeType: raw.type || inferRisuMimeType(storageKey, bytes),
    };
  }
  const encoded = encodeStructuredForJson(raw);
  const bytes = new TextEncoder().encode(JSON.stringify(encoded));
  return { bytes, valueType: 'json', mimeType: 'application/json' };
}

export async function flushMountedRisuIframe(): Promise<void> {
  if (risuRemoteDbPendingReload) return;
  if (typeof document === 'undefined') return;
  try {
    const iframe = document.querySelector('iframe[title="RisuAI"]') as HTMLIFrameElement | null;
    const win = iframe?.contentWindow as
      | (Window & { __koraFlushRisuDb?: () => Promise<unknown> | void })
      | null
      | undefined;
    if (!win || typeof win.__koraFlushRisuDb !== 'function') return;
    await Promise.race([
      Promise.resolve(win.__koraFlushRisuDb()).catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 2500)),
    ]);
  } catch {
    // Ignore cross-frame timing errors
  }
}

export async function saveRisuSafetyBackupToIdb(
  backup: Omit<RisuSafetyBackupEntry, 'id' | 'sizeBytes'>
): Promise<void> {
  try {
    const existing = await idbGetValue<RisuSafetyBackupEntry[]>(RISU_PRE_SYNC_BACKUPS_IDB_KEY).catch(() => []);
    const list = Array.isArray(existing) ? existing : [];
    const nextEntry: RisuSafetyBackupEntry = {
      ...backup,
      id: `risu-bak-${backup.createdAt}-${Math.random().toString(36).slice(2, 6)}`,
      sizeBytes: backup.bytes.byteLength,
    };
    await idbSetValue(
      RISU_PRE_SYNC_BACKUPS_IDB_KEY,
      [nextEntry, ...list].slice(0, MAX_RISU_SAFETY_BACKUPS)
    );
  } catch {
    // Ignore IDB errors in non-browser contexts
  }
}

export async function loadLatestRisuSafetyBackupFromIdb(): Promise<RisuSafetyBackupEntry | null> {
  try {
    const existing = await idbGetValue<RisuSafetyBackupEntry[]>(RISU_PRE_SYNC_BACKUPS_IDB_KEY).catch(() => []);
    if (Array.isArray(existing) && existing.length > 0 && existing[0]?.bytes) {
      return existing[0];
    }
  } catch {
    // ignore
  }
  return null;
}

export function createDefaultRisuStorageAdapter(): RisuStorageAdapter {
  const listOpfsKeys = async (): Promise<string[]> => {
    const root = await navigator.storage.getDirectory();
    const out: string[] = [];
    const iter = (root as unknown as { values?: () => AsyncIterable<{ name: string }> }).values;
    if (typeof iter !== 'function') return out;
    for await (const entry of iter.call(root)) {
      const decoded = hexDecodeUtf8(entry.name);
      if (decoded && isSyncableRisuKey('main', decoded)) {
        out.push(decoded);
      }
    }
    return out;
  };

  return {
    flushLiveIframe: flushMountedRisuIframe,
    async listKeys(store) {
      if (store === 'main' && isUsingOpfsMainStorage()) {
        try {
          return await listOpfsKeys();
        } catch {
          return [];
        }
      }
      const dbName = store === 'inlay' ? RISU_INLAY_DB_NAME : RISU_MAIN_DB_NAME;
      const storeName = store === 'inlay' ? RISU_INLAY_STORE_NAME : RISU_MAIN_STORE_NAME;
      const rawKeys = await idbListStoreKeys(dbName, storeName);
      return rawKeys.filter((k) => isSyncableRisuKey(store, k));
    },
    async statEntry(store, storageKey) {
      if (store === 'main' && isUsingOpfsMainStorage()) {
        try {
          const root = await navigator.storage.getDirectory();
          const handle = await root.getFileHandle(hexEncodeUtf8(storageKey), { create: false });
          const file = await handle.getFile();
          const lastModified =
            typeof file.lastModified === 'number' && Number.isFinite(file.lastModified) && file.lastModified > 0
              ? Math.round(file.lastModified)
              : undefined;
          return {
            sizeBytes: file.size,
            ...(lastModified !== undefined ? { lastModified } : {}),
          };
        } catch {
          return null;
        }
      }
      return null;
    },
    async readEntry(store, storageKey) {
      if (store === 'main' && isUsingOpfsMainStorage()) {
        try {
          const root = await navigator.storage.getDirectory();
          const handle = await root.getFileHandle(hexEncodeUtf8(storageKey), { create: false });
          const file = await handle.getFile();
          const bytes = new Uint8Array(await file.arrayBuffer());
          const lastModified =
            typeof file.lastModified === 'number' && Number.isFinite(file.lastModified) && file.lastModified > 0
              ? Math.round(file.lastModified)
              : undefined;
          return {
            bytes,
            valueType: 'binary',
            mimeType: inferRisuMimeType(storageKey, bytes),
            ...(lastModified !== undefined ? { lastModified } : {}),
          };
        } catch {
          return null;
        }
      }
      const dbName = store === 'inlay' ? RISU_INLAY_DB_NAME : RISU_MAIN_DB_NAME;
      const storeName = store === 'inlay' ? RISU_INLAY_STORE_NAME : RISU_MAIN_STORE_NAME;
      const raw = await idbGetStoreItem(dbName, storeName, storageKey);
      return normalizeValueToReadResult(storageKey, raw);
    },
    async writeEntry(store, storageKey, bytes, valueType) {
      if (store === 'main' && isUsingOpfsMainStorage()) {
        const root = await navigator.storage.getDirectory();
        const handle = await root.getFileHandle(hexEncodeUtf8(storageKey), { create: true });
        const writable = await handle.createWritable();
        const isStandaloneArrayBuffer =
          bytes.byteOffset === 0 &&
          bytes.byteLength === bytes.buffer.byteLength &&
          !(typeof SharedArrayBuffer !== 'undefined' && bytes.buffer instanceof SharedArrayBuffer);
        const payload = isStandaloneArrayBuffer
          ? (bytes as Uint8Array<ArrayBuffer>)
          : new Uint8Array(bytes);
        await writable.write(payload);
        await writable.close();
        return;
      }
      const dbName = store === 'inlay' ? RISU_INLAY_DB_NAME : RISU_MAIN_DB_NAME;
      const storeName = store === 'inlay' ? RISU_INLAY_STORE_NAME : RISU_MAIN_STORE_NAME;
      if (valueType === 'json') {
        const decoded = decodeStructuredFromJson(JSON.parse(new TextDecoder('utf-8').decode(bytes)));
        await idbPutStoreItem(dbName, storeName, storageKey, decoded);
        return;
      }
      await idbPutStoreItem(dbName, storeName, storageKey, bytes);
    },
    async deleteEntry(store, storageKey) {
      if (store === 'main' && isUsingOpfsMainStorage()) {
        try {
          const root = await navigator.storage.getDirectory();
          await root.removeEntry(hexEncodeUtf8(storageKey));
        } catch {
          // ignore NotFoundError
        }
        return;
      }
      const dbName = store === 'inlay' ? RISU_INLAY_DB_NAME : RISU_MAIN_DB_NAME;
      const storeName = store === 'inlay' ? RISU_INLAY_STORE_NAME : RISU_MAIN_STORE_NAME;
      await idbDeleteStoreItem(dbName, storeName, storageKey);
    },
    saveSafetyBackup: saveRisuSafetyBackupToIdb,
    loadLatestSafetyBackup: loadLatestRisuSafetyBackupFromIdb,
  };
}
