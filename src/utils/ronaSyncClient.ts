import { Capacitor } from '@capacitor/core';
import { getNativeWebViewFetch, sanitizeBearerToken } from '@rona/core-ai';
import type {
  CharacterCard,
  ChatMessage,
  ChatSession,
  EngineSettings,
  GeneratedImageItem,
  GroupChatSession,
  GroupWorldview,
  LtmMemoryNode,
  RisuPreset,
  UserPersona,
} from '../types/studio';
import { isDesktopApp } from './desktopBridgeAdapter';
import { loadGalleryImagesFromIdb, saveGalleryImageToIdb } from './imageGalleryIdb';
import { resolvePcServerBase } from './pcServerClient';
import { idbGetValue, idbSetValue } from './studioPersistenceIdb';

export type SyncNamespace = 'characters' | 'chats' | 'ltm' | 'presets' | 'galleryMeta';

export const ALL_SYNC_NAMESPACES: readonly SyncNamespace[] = [
  'characters',
  'chats',
  'ltm',
  'presets',
  'galleryMeta',
];

export interface RonaSyncPrefs {
  enabled: boolean;
  namespaces: SyncNamespace[];
  syncGalleryBlobs: boolean;
}

export interface SyncRecord {
  id: string;
  namespace: SyncNamespace;
  updatedAt: number;
  deletedAt?: number;
  deviceId: string;
  cursor: number;
  payload: unknown;
}

export interface SyncPushChange {
  id: string;
  namespace: SyncNamespace;
  updatedAt: number;
  deletedAt?: number;
  payload?: unknown;
}

export interface RonaSyncRuntimeState {
  connected: boolean;
  syncing: boolean;
  progressText: string | null;
  cursor: number;
  lastSyncedAt: number | null;
  lastError: string | null;
  pendingCount: number;
  counts: Record<SyncNamespace, number> & { blobs: number };
}

export interface RonaLocalSyncSnapshot {
  characters: CharacterCard[];
  personas: UserPersona[];
  activePersonaId: string;
  userPersonaName: string;
  groupWorldviews: GroupWorldview[];
  sessionsByChar: Record<string, ChatSession[]>;
  groupSessions: GroupChatSession[];
  ltmMemories: LtmMemoryNode[];
  presets: RisuPreset[];
}

export interface RonaPulledMergePatch {
  characters?: CharacterCard[];
  personas?: UserPersona[];
  activePersonaId?: string;
  userPersonaName?: string;
  groupWorldviews?: GroupWorldview[];
  sessionsByChar?: Record<string, ChatSession[]>;
  groupSessions?: GroupChatSession[];
  ltmMemories?: LtmMemoryNode[];
  presets?: RisuPreset[];
}

type PcConnSettings = Pick<EngineSettings, 'pcServerBaseUrl' | 'pcServerAccessToken'>;

const PREFS_KEY = 'rona_sync_prefs_v1';
const DEVICE_ID_KEY = 'rona_sync_device_id_v1';
const CURSOR_KEY = 'rona_sync_cursor_v1';
const LAST_SYNCED_KEY = 'rona_sync_last_synced_v1';
const SYNCED_HASHES_KEY = 'rona_sync_pushed_hashes_v1';
const PENDING_QUEUE_IDB_KEY = 'rona_sync_pending_queue_v1';

interface SyncedHashEntry {
  hash: string;
  updatedAt: number;
}

function loadSyncedHashes(): Record<string, SyncedHashEntry> {
  try {
    const raw = localStorage.getItem(SYNCED_HASHES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, SyncedHashEntry> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object' && typeof (v as SyncedHashEntry).hash === 'string') {
        out[k] = {
          hash: (v as SyncedHashEntry).hash,
          updatedAt:
            typeof (v as SyncedHashEntry).updatedAt === 'number' && Number.isFinite((v as SyncedHashEntry).updatedAt)
              ? (v as SyncedHashEntry).updatedAt
              : 0,
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveSyncedHashes(map: Record<string, SyncedHashEntry>): void {
  try {
    localStorage.setItem(SYNCED_HASHES_KEY, JSON.stringify(map));
  } catch {
    /* 저장 공간 제한 시 무시 */
  }
}

function hashSyncPayload(payload: unknown): string {
  const str = JSON.stringify(payload ?? null) || 'null';
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${str.length.toString(36)}-${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

const DEFAULT_COUNTS: RonaSyncRuntimeState['counts'] = {
  characters: 0,
  chats: 0,
  ltm: 0,
  presets: 0,
  galleryMeta: 0,
  blobs: 0,
};

let runtimeState: RonaSyncRuntimeState = {
  connected: false,
  syncing: false,
  progressText: null,
  cursor: loadSavedCursor(),
  lastSyncedAt: loadSavedLastSyncedAt(),
  lastError: null,
  pendingCount: 0,
  counts: { ...DEFAULT_COUNTS },
};

const stateListeners = new Set<(st: RonaSyncRuntimeState) => void>();
const prefsListeners = new Set<(p: RonaSyncPrefs) => void>();

let activeSettingsProvider: (() => PcConnSettings) | null = null;
let activeSnapshotProvider: (() => RonaLocalSyncSnapshot) | null = null;
let activeApplyCallback: ((patch: RonaPulledMergePatch) => void) | null = null;
let autoPushTimer: number | null = null;
let sseAbortController: AbortController | null = null;
let sseReconnectTimer: number | null = null;
let syncInFlight: Promise<boolean> | null = null;
let applyingRemoteDelta = false;
let onlineHandlerBound = false;

function emitState(patch?: Partial<RonaSyncRuntimeState>): void {
  if (patch) {
    runtimeState = { ...runtimeState, ...patch };
  }
  for (const fn of stateListeners) {
    try {
      fn(runtimeState);
    } catch {
      /* 리스너 오류 무시 */
    }
  }
}

export function getRonaSyncState(): RonaSyncRuntimeState {
  return runtimeState;
}

export function subscribeRonaSyncState(listener: (st: RonaSyncRuntimeState) => void): () => void {
  stateListeners.add(listener);
  listener(runtimeState);
  return () => {
    stateListeners.delete(listener);
  };
}

export function getRonaSyncDeviceId(): string {
  try {
    const saved = localStorage.getItem(DEVICE_ID_KEY);
    if (saved && saved.trim()) return saved.trim();
    const prefix = isDesktopApp() ? 'pc' : 'mob';
    const created = `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(DEVICE_ID_KEY, created);
    return created;
  } catch {
    return `dev-${Date.now().toString(36)}`;
  }
}

export function loadRonaSyncPrefs(): RonaSyncPrefs {
  const fallback: RonaSyncPrefs = {
    enabled: true,
    namespaces: [...ALL_SYNC_NAMESPACES],
    syncGalleryBlobs: true,
  };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<RonaSyncPrefs>;
    const namespaces = Array.isArray(parsed.namespaces)
      ? parsed.namespaces.filter((n): n is SyncNamespace =>
          (ALL_SYNC_NAMESPACES as readonly string[]).includes(n)
        )
      : fallback.namespaces;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : fallback.enabled,
      namespaces,
      syncGalleryBlobs: typeof parsed.syncGalleryBlobs === 'boolean' ? parsed.syncGalleryBlobs : fallback.syncGalleryBlobs,
    };
  } catch {
    return fallback;
  }
}

export function saveRonaSyncPrefs(patch: Partial<RonaSyncPrefs>): RonaSyncPrefs {
  const cur = loadRonaSyncPrefs();
  const next: RonaSyncPrefs = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled,
    namespaces: Array.isArray(patch.namespaces) ? [...new Set(patch.namespaces)] : cur.namespaces,
    syncGalleryBlobs: typeof patch.syncGalleryBlobs === 'boolean' ? patch.syncGalleryBlobs : cur.syncGalleryBlobs,
  };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    /* 무시 */
  }
  for (const fn of prefsListeners) {
    try {
      fn(next);
    } catch {}
  }
  if (next.enabled) {
    restartSyncEventStream();
  } else {
    stopSyncEventStream();
  }
  return next;
}

export function subscribeRonaSyncPrefs(listener: (prefs: RonaSyncPrefs) => void): () => void {
  prefsListeners.add(listener);
  listener(loadRonaSyncPrefs());
  return () => {
    prefsListeners.delete(listener);
  };
}

function loadSavedCursor(): number {
  try {
    const n = Number(localStorage.getItem(CURSOR_KEY) || '0');
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
  } catch {
    return 0;
  }
}

function saveCursor(cursor: number): void {
  try {
    localStorage.setItem(CURSOR_KEY, String(Math.max(0, Math.trunc(cursor))));
  } catch {}
}

function loadSavedLastSyncedAt(): number | null {
  try {
    const n = Number(localStorage.getItem(LAST_SYNCED_KEY) || '0');
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function saveLastSyncedAt(ts: number): void {
  try {
    localStorage.setItem(LAST_SYNCED_KEY, String(ts));
  } catch {}
}

async function loadPendingQueue(): Promise<SyncPushChange[]> {
  try {
    const raw = await idbGetValue<SyncPushChange[]>(PENDING_QUEUE_IDB_KEY);
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

async function savePendingQueue(queue: SyncPushChange[]): Promise<void> {
  emitState({ pendingCount: queue.length });
  try {
    await idbSetValue(PENDING_QUEUE_IDB_KEY, queue);
  } catch {
    /* 무시 */
  }
}

async function enqueuePendingChanges(changes: SyncPushChange[]): Promise<void> {
  if (changes.length === 0) return;
  const existing = await loadPendingQueue();
  const byKey = new Map<string, SyncPushChange>();
  for (const item of existing) byKey.set(`${item.namespace}:${item.id}`, item);
  for (const item of changes) byKey.set(`${item.namespace}:${item.id}`, item);
  await savePendingQueue(Array.from(byKey.values()));
}

const DEFAULT_SYNC_TIMEOUT_MS = 90_000;
const MAX_PUSH_CHUNK_ITEMS = 5;
const MAX_PUSH_CHUNK_BYTES = 512 * 1024;
const INLINE_BLOB_THRESHOLD_CHARS = 128 * 1024;
const INLINE_BLOB_TOKEN_PREFIX = '__rona_blob__:';

async function syncFetch(
  settings: PcConnSettings,
  path: string,
  init: RequestInit & { timeoutMs?: number; stageLabel?: string } = {}
): Promise<Response> {
  const base = resolvePcServerBase(settings);
  if (!base) throw new Error('PC 서버 주소가 설정되어 있지 않습니다.');
  const doFetch: typeof fetch = getNativeWebViewFetch() || fetch;
  const headers = new Headers(init.headers || {});
  const token = sanitizeBearerToken(settings.pcServerAccessToken);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const ctrl = new AbortController();
  const timeoutMs = init.timeoutMs === 0 ? 0 : (init.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS);
  let timedOut = false;
  const timer =
    timeoutMs === 0
      ? null
      : window.setTimeout(() => {
          timedOut = true;
          ctrl.abort();
        }, timeoutMs);
  const outer = init.signal;
  const onOuterAbort = () => ctrl.abort();
  if (outer) {
    if (outer.aborted) ctrl.abort();
    else outer.addEventListener('abort', onOuterAbort, { once: true });
  }
  const { timeoutMs: _tm, stageLabel, ...fetchInit } = init;
  try {
    return await doFetch(`${base}${path}`, { ...fetchInit, headers, signal: ctrl.signal });
  } catch (err) {
    if (timedOut) {
      throw new Error(`동기화 시간 초과 (${stageLabel || path})`);
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (/aborted without reason|AbortError/i.test(rawMsg)) {
      throw new Error(`동기화 요청 중단 (${stageLabel || path})`);
    }
    throw err;
  } finally {
    if (timer !== null) window.clearTimeout(timer);
    outer?.removeEventListener('abort', onOuterAbort);
  }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback FNV-1a expanded to 64 hex chars when SubtleCrypto unavailable
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i += 1) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i];
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`.repeat(4);
}

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; base64: string; mimeType: string } | null {
  const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  try {
    const cleanBase64 = m[2].replace(/\s+/g, '');
    const bin = atob(cleanBase64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return { bytes, base64: cleanBase64, mimeType: m[1] || 'image/png' };
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  return `data:${mimeType};base64,${bytesToBase64(bytes)}`;
}

async function resolveImageSourceToBytes(
  source: string,
  item?: Partial<GeneratedImageItem>
): Promise<
  | { ok: true; bytes: Uint8Array; base64: string; mimeType: string }
  | { ok: false; reason: string }
> {
  const raw = (source || '').trim();
  if (raw.startsWith('data:')) {
    const parsed = dataUrlToBytes(raw);
    if (parsed) return { ok: true, ...parsed };
    return { ok: false, reason: 'Base64 데이터 URL 디코딩 실패' };
  }

  const candidates: string[] = [];
  const pushCandidate = (u?: string | null) => {
    const clean = (u || '').trim();
    if (clean && !candidates.includes(clean)) candidates.push(clean);
  };

  const tryConvertFileSrc = (p: string): string => {
    try {
      const stripped = p.replace(/^file:\/\//i, '');
      const converted = Capacitor.convertFileSrc(stripped);
      return converted || p;
    } catch {
      return p;
    }
  };

  if (raw) {
    if (/^(file:\/\/|\/)/i.test(raw)) {
      pushCandidate(tryConvertFileSrc(raw));
    }
    pushCandidate(raw);
  }
  if (item?.nativePath && item.nativePath.trim()) {
    pushCandidate(tryConvertFileSrc(item.nativePath.trim()));
  }

  let lastReason = raw ? '이미지 URI를 읽을 수 없음' : '이미지 경로 없음';
  for (const url of candidates) {
    try {
      const isExternalHttp =
        /^https?:\/\//i.test(url) &&
        !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(url) &&
        !url.includes('/_capacitor_file_/');
      const fetcher: typeof fetch = isExternalHttp ? getNativeWebViewFetch() || fetch : fetch;
      const res = await fetcher(url);
      if (!res.ok) {
        lastReason = res.status === 404 ? '파일 미존재(HTTP 404)' : `파일 읽기 실패(HTTP ${res.status})`;
        continue;
      }
      const blob = await res.blob();
      const buf = await blob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (bytes.byteLength === 0) {
        lastReason = '빈 이미지 파일(0B)';
        continue;
      }
      const mimeType =
        (blob.type && blob.type.startsWith('image/') ? blob.type : '') ||
        item?.mimeType ||
        'image/png';
      return {
        ok: true,
        bytes,
        base64: bytesToBase64(bytes),
        mimeType,
      };
    } catch (err) {
      lastReason = err instanceof Error ? err.message : String(err);
    }
  }

  return { ok: false, reason: lastReason };
}

type BlobUploadOutcome =
  | { ok: true; sha256: string; mimeType: string }
  | { ok: false; reason: string };

async function ensureBlobUploadedDetailed(
  settings: PcConnSettings,
  source: string,
  stageLabel = '/api/sync/blobs',
  item?: Partial<GeneratedImageItem>
): Promise<BlobUploadOutcome> {
  const resolved = await resolveImageSourceToBytes(source, item);
  if (!resolved.ok) {
    console.warn(`[RONA Sync] ${stageLabel} 바이트 추출 실패:`, resolved.reason);
    return { ok: false, reason: resolved.reason };
  }
  const sha = await sha256Hex(resolved.bytes);
  const head = await syncFetch(settings, `/api/sync/blobs/${sha}`, {
    method: 'HEAD',
    timeoutMs: 12_000,
    stageLabel: `${stageLabel} 확인`,
  }).catch(() => null);
  if (head && head.ok) {
    return { ok: true, sha256: sha, mimeType: resolved.mimeType };
  }
  try {
    const putRes = await syncFetch(settings, `/api/sync/blobs/${sha}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: resolved.base64, mimeType: resolved.mimeType }),
      timeoutMs: DEFAULT_SYNC_TIMEOUT_MS,
      stageLabel: `${stageLabel} 업로드`,
    });
    if (!putRes.ok) {
      let detail = `HTTP ${putRes.status}`;
      try {
        const errJson = (await putRes.json()) as { error?: { message?: string } };
        if (errJson?.error?.message) detail = `HTTP ${putRes.status}: ${errJson.error.message}`;
      } catch {
        /* 본문 없음 */
      }
      if (putRes.status === 413) {
        const mb = (resolved.bytes.byteLength / (1024 * 1024)).toFixed(1);
        detail = `크기 초과(${mb}MB, HTTP 413)`;
      }
      console.warn(`[RONA Sync] ${stageLabel} 업로드 실패:`, detail);
      return { ok: false, reason: detail };
    }
    return { ok: true, sha256: sha, mimeType: resolved.mimeType };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(`[RONA Sync] ${stageLabel} 업로드 예외:`, reason);
    return { ok: false, reason };
  }
}

async function ensureBlobUploaded(
  settings: PcConnSettings,
  dataUrl: string,
  stageLabel = '/api/sync/blobs',
  item?: Partial<GeneratedImageItem>
): Promise<{ sha256: string; mimeType: string } | null> {
  const res = await ensureBlobUploadedDetailed(settings, dataUrl, stageLabel, item);
  return res.ok ? { sha256: res.sha256, mimeType: res.mimeType } : null;
}

async function offloadInlineBlobsInValue(
  settings: PcConnSettings,
  value: unknown,
  stageLabel: string
): Promise<unknown> {
  if (typeof value === 'string') {
    if (value.length >= INLINE_BLOB_THRESHOLD_CHARS && value.startsWith('data:image/')) {
      const uploaded = await ensureBlobUploaded(settings, value, stageLabel).catch(() => null);
      if (uploaded) {
        return `${INLINE_BLOB_TOKEN_PREFIX}${uploaded.sha256}:${uploaded.mimeType}`;
      }
    }
    return value;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const out = new Array<unknown>(value.length);
    for (let i = 0; i < value.length; i += 1) {
      const nextItem = await offloadInlineBlobsInValue(settings, value[i], stageLabel);
      out[i] = nextItem;
      if (nextItem !== value[i]) changed = true;
    }
    return changed ? out : value;
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const nextVal = await offloadInlineBlobsInValue(settings, v, stageLabel);
      out[k] = nextVal;
      if (nextVal !== v) changed = true;
    }
    return changed ? out : value;
  }
  return value;
}

async function restoreInlineBlobsInValue(
  settings: PcConnSettings,
  value: unknown
): Promise<unknown> {
  if (typeof value === 'string') {
    if (value.startsWith(INLINE_BLOB_TOKEN_PREFIX)) {
      const rest = value.slice(INLINE_BLOB_TOKEN_PREFIX.length);
      const colonIdx = rest.indexOf(':');
      const sha = colonIdx >= 0 ? rest.slice(0, colonIdx) : rest;
      const mime = colonIdx >= 0 ? rest.slice(colonIdx + 1) : 'image/png';
      if (/^[a-fA-F0-9]{64}$/.test(sha)) {
        const restored = await downloadBlobAsDataUrl(settings, sha.toLowerCase(), mime || 'image/png');
        if (restored) return restored;
      }
    }
    return value;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const out = new Array<unknown>(value.length);
    for (let i = 0; i < value.length; i += 1) {
      const nextItem = await restoreInlineBlobsInValue(settings, value[i]);
      out[i] = nextItem;
      if (nextItem !== value[i]) changed = true;
    }
    return changed ? out : value;
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const nextVal = await restoreInlineBlobsInValue(settings, v);
      out[k] = nextVal;
      if (nextVal !== v) changed = true;
    }
    return changed ? out : value;
  }
  return value;
}

function countLocalEntitiesByNamespace(snap: RonaLocalSyncSnapshot): Record<SyncNamespace, number> {
  let chatCount = (snap.groupSessions || []).length;
  for (const list of Object.values(snap.sessionsByChar || {})) {
    chatCount += (list || []).length;
  }
  return {
    characters:
      (snap.characters || []).length +
      (snap.personas || []).length +
      (snap.groupWorldviews || []).length,
    chats: chatCount,
    ltm: (snap.ltmMemories || []).length,
    presets: (snap.presets || []).length,
    galleryMeta: 0,
  };
}

function deduplicateSyncChanges(
  queued: SyncPushChange[],
  snapshotChanges: SyncPushChange[],
  allowedNamespaces: Set<SyncNamespace>
): SyncPushChange[] {
  const byKey = new Map<string, SyncPushChange>();
  const ingest = (list: SyncPushChange[]) => {
    for (const item of list) {
      if (!item || !item.id || !allowedNamespaces.has(item.namespace)) continue;
      const key = `${item.namespace}:${item.id}`;
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, item);
        continue;
      }
      const prevTs = Number(prev.updatedAt) || 0;
      const nextTs = Number(item.updatedAt) || 0;
      if (nextTs >= prevTs) {
        byKey.set(key, item);
      }
    }
  };
  ingest(queued);
  ingest(snapshotChanges);
  return Array.from(byKey.values());
}

function estimateSerializedBytes(item: SyncPushChange): number {
  try {
    return new TextEncoder().encode(JSON.stringify(item)).byteLength;
  } catch {
    return JSON.stringify(item).length * 2;
  }
}

function splitPushChangesIntoChunks(changes: SyncPushChange[]): SyncPushChange[][] {
  const chunks: SyncPushChange[][] = [];
  let current: SyncPushChange[] = [];
  let currentBytes = 0;

  for (const item of changes) {
    const itemBytes = estimateSerializedBytes(item);
    if (itemBytes > MAX_PUSH_CHUNK_BYTES) {
      if (current.length > 0) {
        chunks.push(current);
        current = [];
        currentBytes = 0;
      }
      chunks.push([item]);
      continue;
    }
    if (
      current.length >= MAX_PUSH_CHUNK_ITEMS ||
      (current.length > 0 && currentBytes + itemBytes > MAX_PUSH_CHUNK_BYTES)
    ) {
      chunks.push(current);
      current = [item];
      currentBytes = itemBytes;
    } else {
      current.push(item);
      currentBytes += itemBytes;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

async function downloadBlobAsDataUrl(settings: PcConnSettings, sha256: string, fallbackMime = 'image/png'): Promise<string | null> {
  try {
    const res = await syncFetch(settings, `/api/sync/blobs/${sha256}`, { method: 'GET', timeoutMs: 60_000 });
    if (!res.ok) return null;
    const mime = res.headers.get('content-type') || fallbackMime;
    const bytes = new Uint8Array(await res.arrayBuffer());
    return bytesToDataUrl(bytes, mime);
  } catch {
    return null;
  }
}

// ───────────── 충돌 안전 로컬 병합 유틸 ─────────────

function readEntityTimestampMs(item: unknown, fallback: number): number {
  if (!item || typeof item !== 'object') return fallback;
  const obj = item as Record<string, unknown>;
  for (const k of ['updatedAt', 'timestamp', 'createdAt']) {
    const v = obj[k];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
    if (typeof v === 'string' && v.trim()) {
      const parsed = Date.parse(v);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return fallback;
}

function mergeMessagesUnion(localMsgs: ChatMessage[], remoteMsgs: ChatMessage[]): ChatMessage[] {
  const byId = new Map<string, { msg: ChatMessage; order: number }>();
  let order = 0;
  const ingest = (list: ChatMessage[]) => {
    for (const m of list || []) {
      if (!m || !m.id) continue;
      const prev = byId.get(m.id);
      if (!prev) {
        byId.set(m.id, { msg: m, order: order++ });
        continue;
      }
      const prevTs = readEntityTimestampMs(prev.msg, 0);
      const nextTs = readEntityTimestampMs(m, 0);
      if (nextTs >= prevTs) {
        byId.set(m.id, { msg: { ...prev.msg, ...m }, order: prev.order });
      }
    }
  };
  ingest(localMsgs);
  ingest(remoteMsgs);
  return Array.from(byId.values())
    .sort((a, b) => {
      const ta = readEntityTimestampMs(a.msg, a.order);
      const tb = readEntityTimestampMs(b.msg, b.order);
      return ta !== tb ? ta - tb : a.order - b.order;
    })
    .map((x) => x.msg);
}

interface BuiltLocalChange {
  change: SyncPushChange;
  hash: string;
}

function isUnmodifiedDefaultPersona(p?: UserPersona | null): boolean {
  if (!p) return false;
  const name = (p.name || '').trim();
  const memo = (p.memo || '').trim();
  const desc = (p.description || '').trim();
  return (
    (p.id === 'persona-default' || p.id === 'default') &&
    (name === '' || name === '사용자' || name === 'User') &&
    !memo &&
    !desc
  );
}

function isUnmodifiedDefaultUserName(name?: string | null): boolean {
  const clean = (name || '').trim();
  return clean === '' || clean === '사용자' || clean === 'User';
}

function isUnmodifiedDefaultUserProfile(
  activePersonaId: string,
  userPersonaName: string,
  personas: UserPersona[]
): boolean {
  if (!isUnmodifiedDefaultUserName(userPersonaName)) return false;
  const active = personas.find((p) => p.id === activePersonaId) || personas[0];
  if (active && !isUnmodifiedDefaultPersona(active)) return false;
  return personas.every((p) => isUnmodifiedDefaultPersona(p));
}

function buildLocalChangesFromSnapshot(
  snap: RonaLocalSyncSnapshot,
  prefs: RonaSyncPrefs,
  now: number,
  syncedHashes: Record<string, SyncedHashEntry>
): BuiltLocalChange[] {
  const built: BuiltLocalChange[] = [];
  const nsSet = new Set(prefs.namespaces);

  const pushEntity = (
    namespace: SyncNamespace,
    id: string,
    sourceObj: unknown,
    payload: unknown,
    forceMinTimestamp = false
  ) => {
    const key = `${namespace}:${id}`;
    const hash = hashSyncPayload(payload);
    const prev = syncedHashes[key];
    const explicitTs = readEntityTimestampMs(sourceObj, 0);
    const stableTs = forceMinTimestamp
      ? 1
      : explicitTs > 0
        ? explicitTs
        : prev && prev.hash === hash && prev.updatedAt > 1
          ? prev.updatedAt
          : now;
    built.push({
      hash,
      change: {
        id,
        namespace,
        updatedAt: stableTs,
        payload,
      },
    });
  };

  if (nsSet.has('characters')) {
    for (const c of snap.characters) {
      if (!c?.id) continue;
      pushEntity('characters', `char:${c.id}`, c, { kind: 'character', data: { ...c, assets: [] } });
    }
    for (const p of snap.personas) {
      if (!p?.id) continue;
      pushEntity(
        'characters',
        `persona:${p.id}`,
        p,
        { kind: 'persona', data: p },
        isUnmodifiedDefaultPersona(p)
      );
    }
    const profileIsPlaceholder = isUnmodifiedDefaultUserProfile(
      snap.activePersonaId || '',
      snap.userPersonaName || '',
      snap.personas || []
    );
    pushEntity(
      'characters',
      'user-profile:active',
      null,
      {
        kind: 'userProfile',
        activePersonaId: snap.activePersonaId || '',
        userName: snap.userPersonaName || '',
      },
      profileIsPlaceholder
    );
    for (const w of snap.groupWorldviews) {
      if (!w?.id) continue;
      pushEntity('characters', `worldview:${w.id}`, w, { kind: 'worldview', data: w });
    }
  }

  if (nsSet.has('chats')) {
    for (const [charId, sessions] of Object.entries(snap.sessionsByChar || {})) {
      for (const s of sessions || []) {
        if (!s?.id) continue;
        pushEntity('chats', `solo:${charId}:${s.id}`, s, {
          kind: 'solo',
          charId,
          session: { ...s, messages: undefined },
          messages: s.messages || [],
        });
      }
    }
    for (const gs of snap.groupSessions || []) {
      if (!gs?.id) continue;
      pushEntity('chats', `group:${gs.id}`, gs, {
        kind: 'group',
        session: { ...gs, messages: undefined },
        messages: gs.messages || [],
      });
    }
  }

  if (nsSet.has('ltm')) {
    for (const node of snap.ltmMemories || []) {
      if (!node?.id) continue;
      pushEntity('ltm', node.id, node, node);
    }
  }

  if (nsSet.has('presets')) {
    for (const pr of snap.presets || []) {
      if (!pr?.id) continue;
      pushEntity('presets', pr.id, pr, pr);
    }
  }

  return built;
}

async function applyPulledRecordsToLocal(
  settings: PcConnSettings,
  records: SyncRecord[],
  snap: RonaLocalSyncSnapshot,
  prefs: RonaSyncPrefs
): Promise<RonaPulledMergePatch> {
  const patch: RonaPulledMergePatch = {};
  if (records.length === 0) return patch;

  const charMap = new Map(snap.characters.map((c) => [c.id, c]));
  const personaMap = new Map(snap.personas.map((p) => [p.id, p]));
  const worldMap = new Map(snap.groupWorldviews.map((w) => [w.id, w]));
  const sessionsByChar: Record<string, ChatSession[]> = {};
  for (const [cid, list] of Object.entries(snap.sessionsByChar || {})) {
    sessionsByChar[cid] = [...(list || [])];
  }
  const groupMap = new Map((snap.groupSessions || []).map((g) => [g.id, g]));
  const ltmMap = new Map((snap.ltmMemories || []).map((n) => [n.id, n]));
  const presetMap = new Map((snap.presets || []).map((p) => [p.id, p]));

  let charDirty = false;
  let personaDirty = false;
  let worldDirty = false;
  let soloDirty = false;
  let groupDirty = false;
  let ltmDirty = false;
  let presetDirty = false;
  let pulledActivePersonaId: string | undefined;
  let pulledUserName: string | undefined;

  const localProfileIsPlaceholder = isUnmodifiedDefaultUserProfile(
    snap.activePersonaId || '',
    snap.userPersonaName || '',
    snap.personas || []
  );
  const localOnlyHasDefaultPersona =
    (snap.personas || []).length > 0 &&
    (snap.personas || []).every((p) => isUnmodifiedDefaultPersona(p));

  for (const rawRec of records) {
    const rec: SyncRecord =
      !rawRec.deletedAt &&
      (rawRec.namespace === 'characters' || rawRec.namespace === 'chats') &&
      rawRec.payload
        ? { ...rawRec, payload: await restoreInlineBlobsInValue(settings, rawRec.payload) }
        : rawRec;
    if (rec.namespace === 'characters') {
      if (rec.deletedAt) {
        if (rec.id.startsWith('char:')) {
          const cid = rec.id.slice(5);
          if (charMap.delete(cid)) charDirty = true;
        } else if (rec.id.startsWith('persona:')) {
          if (personaMap.delete(rec.id.slice(8))) personaDirty = true;
        } else if (rec.id.startsWith('worldview:')) {
          if (worldMap.delete(rec.id.slice(10))) worldDirty = true;
        }
        continue;
      }
      const p = rec.payload as {
        kind?: string;
        data?: Record<string, unknown>;
        activePersonaId?: string;
        userName?: string;
      } | null;
      if (p?.kind === 'character' && p.data && typeof p.data.id === 'string') {
        const incoming = p.data as unknown as CharacterCard;
        const existing = charMap.get(incoming.id);
        charMap.set(incoming.id, {
          ...incoming,
          assets: existing?.assets || incoming.assets || [],
        });
        charDirty = true;
      } else if (p?.kind === 'persona' && p.data && typeof p.data.id === 'string') {
        const incomingPersona = p.data as unknown as UserPersona;
        const existingPersona = personaMap.get(incomingPersona.id);
        const incomingIsPlaceholder = isUnmodifiedDefaultPersona(incomingPersona) || rec.updatedAt <= 1;
        const localHasCustomized =
          (existingPersona && !isUnmodifiedDefaultPersona(existingPersona)) || !localOnlyHasDefaultPersona;
        // 새 기기의 미수정 기본 플레이스홀더("사용자")가 커스텀 페르소나를 덮어쓰지 못하도록 보호합니다.
        if (incomingIsPlaceholder && localHasCustomized) {
          continue;
        }
        personaMap.set(incomingPersona.id, incomingPersona);
        personaDirty = true;
      } else if (p?.kind === 'userProfile') {
        const inActiveId = typeof p.activePersonaId === 'string' ? p.activePersonaId.trim() : '';
        const inUserName = typeof p.userName === 'string' ? p.userName.trim() : '';
        const incomingIsPlaceholder =
          rec.updatedAt <= 1 ||
          ((!inActiveId || inActiveId === 'persona-default' || inActiveId === 'default') &&
            isUnmodifiedDefaultUserName(inUserName));
        if (incomingIsPlaceholder && !localProfileIsPlaceholder) {
          continue;
        }
        if (inActiveId) pulledActivePersonaId = inActiveId;
        if (inUserName) pulledUserName = inUserName;
      } else if (p?.kind === 'worldview' && p.data && typeof p.data.id === 'string') {
        worldMap.set(p.data.id, p.data as unknown as GroupWorldview);
        worldDirty = true;
      }
    } else if (rec.namespace === 'chats') {
      const p = rec.payload as {
        kind?: string;
        charId?: string;
        session?: Record<string, unknown>;
        messages?: ChatMessage[];
      } | null;
      if (rec.deletedAt) continue;
      if (p?.kind === 'solo' && p.charId && p.session && typeof p.session.id === 'string') {
        const list = sessionsByChar[p.charId] ? [...sessionsByChar[p.charId]] : [];
        const idx = list.findIndex((s) => s.id === p.session!.id);
        const incomingMsgs = Array.isArray(p.messages) ? p.messages : [];
        if (idx >= 0) {
          const mergedMsgs = mergeMessagesUnion(list[idx].messages || [], incomingMsgs);
          const mergedTs = Math.max(readEntityTimestampMs(list[idx], 0), rec.updatedAt);
          list[idx] = {
            ...list[idx],
            ...(p.session as unknown as Partial<ChatSession>),
            messages: mergedMsgs,
            updatedAt: new Date(mergedTs).toISOString(),
          };
        } else {
          list.push({
            ...(p.session as unknown as ChatSession),
            messages: incomingMsgs,
            updatedAt: new Date(rec.updatedAt).toISOString(),
          });
        }
        sessionsByChar[p.charId] = list;
        soloDirty = true;
      } else if (p?.kind === 'group' && p.session && typeof p.session.id === 'string') {
        const existing = groupMap.get(p.session.id);
        const incomingMsgs = Array.isArray(p.messages) ? p.messages : [];
        if (existing) {
          const mergedTs = Math.max(readEntityTimestampMs(existing, 0), rec.updatedAt);
          groupMap.set(existing.id, {
            ...existing,
            ...(p.session as unknown as Partial<GroupChatSession>),
            messages: mergeMessagesUnion(existing.messages || [], incomingMsgs) as unknown as GroupChatSession['messages'],
            updatedAt: new Date(mergedTs).toISOString(),
          });
        } else {
          groupMap.set(p.session.id, {
            ...(p.session as unknown as GroupChatSession),
            messages: incomingMsgs as unknown as GroupChatSession['messages'],
            updatedAt: new Date(rec.updatedAt).toISOString(),
          });
        }
        groupDirty = true;
      }
    } else if (rec.namespace === 'ltm') {
      if (rec.deletedAt) {
        if (ltmMap.delete(rec.id)) ltmDirty = true;
      } else if (rec.payload && typeof rec.payload === 'object') {
        const node = rec.payload as LtmMemoryNode;
        if (node.id) {
          ltmMap.set(node.id, node);
          ltmDirty = true;
        }
      }
    } else if (rec.namespace === 'presets') {
      if (rec.deletedAt) {
        if (presetMap.delete(rec.id)) presetDirty = true;
      } else if (rec.payload && typeof rec.payload === 'object') {
        const pr = rec.payload as RisuPreset;
        if (pr.id) {
          presetMap.set(pr.id, pr);
          presetDirty = true;
        }
      }
    } else if (rec.namespace === 'galleryMeta' && !rec.deletedAt && rec.payload && typeof rec.payload === 'object') {
      const meta = rec.payload as Partial<GeneratedImageItem> & { blobSha256?: string; blobMimeType?: string };
      if (meta.id && prefs.syncGalleryBlobs && meta.blobSha256) {
        const dataUrl = await downloadBlobAsDataUrl(settings, meta.blobSha256, meta.blobMimeType || 'image/png');
        if (dataUrl) {
          await saveGalleryImageToIdb({
            ...(meta as GeneratedImageItem),
            dataUrl,
            thumbnailDataUrl: meta.thumbnailDataUrl || dataUrl,
          }).catch(() => undefined);
        }
      }
    }
  }

  if (charDirty) patch.characters = Array.from(charMap.values());
  if (personaDirty) {
    const allPersonas = Array.from(personaMap.values());
    const customized = allPersonas.filter((p) => !isUnmodifiedDefaultPersona(p));
    // 새 기기의 미수정 기본 "사용자" 플레이스홀더만 있던 상태에서 커스텀 페르소나를 받으면 플레이스홀더를 정리합니다.
    const nextPersonas =
      localOnlyHasDefaultPersona && customized.length > 0 ? customized : allPersonas;
    patch.personas = nextPersonas;
    if (!pulledActivePersonaId && localProfileIsPlaceholder && customized.length > 0) {
      pulledActivePersonaId = customized[0].id;
    }
    if (!pulledUserName && localProfileIsPlaceholder && customized.length > 0) {
      const activeHit =
        customized.find((p) => p.id === pulledActivePersonaId) || customized[0];
      if (activeHit?.name?.trim()) pulledUserName = activeHit.name.trim();
    }
  }
  if (pulledActivePersonaId) patch.activePersonaId = pulledActivePersonaId;
  if (pulledUserName) patch.userPersonaName = pulledUserName;
  if (worldDirty) patch.groupWorldviews = Array.from(worldMap.values());
  if (soloDirty) patch.sessionsByChar = sessionsByChar;
  if (groupDirty) patch.groupSessions = Array.from(groupMap.values());
  if (ltmDirty) patch.ltmMemories = Array.from(ltmMap.values());
  if (presetDirty) patch.presets = Array.from(presetMap.values());
  return patch;
}

export async function runRonaSyncNow(
  explicitSettings?: PcConnSettings,
  opts?: { forceFullPull?: boolean }
): Promise<boolean> {
  if (syncInFlight) return syncInFlight;
  const settings = explicitSettings ?? activeSettingsProvider?.();
  if (!settings || !resolvePcServerBase(settings)) {
    emitState({ connected: false, syncing: false, progressText: null, lastError: 'PC 서버 주소가 설정되어 있지 않습니다.' });
    return false;
  }
  const prefs = loadRonaSyncPrefs();
  if (!prefs.enabled) return false;

  const task = (async () => {
    emitState({ syncing: true, progressText: '서버 상태 확인 중...', lastError: null });
    const deviceId = getRonaSyncDeviceId();
    const initialSnap = activeSnapshotProvider?.();
    const now = Date.now();
    const nsSet = new Set(prefs.namespaces);
    const entityNsSet = new Set<SyncNamespace>(
      prefs.namespaces.filter((ns) => ns !== 'galleryMeta')
    );
    const syncedHashes = loadSyncedHashes();
    const queued = await loadPendingQueue();
    const pushedKeys = new Set<string>();
    let pulledCursor = runtimeState.cursor;
    let galleryWarning: string | null = null;
    let deltaEntityChanges: SyncPushChange[] = [];
    const hashByKey = new Map<string, { hash: string; updatedAt: number }>();

    try {
      // 0) Pre-check server status counts to detect cursor skew / missing items
      let shouldFullPull = Boolean(opts?.forceFullPull) || runtimeState.cursor <= 0;
      const preStatusRes = await syncFetch(settings, '/api/sync/status', {
        timeoutMs: 12_000,
        stageLabel: '/api/sync/status',
      }).catch(() => null);
      if (preStatusRes && preStatusRes.ok) {
        const preSt = (await preStatusRes.json()) as {
          counts?: Partial<RonaSyncRuntimeState['counts']>;
        };
        if (preSt.counts && initialSnap) {
          const localCounts = countLocalEntitiesByNamespace(initialSnap);
          for (const ns of entityNsSet) {
            const srvCount = Number(preSt.counts[ns] ?? 0);
            if (srvCount > localCounts[ns]) {
              shouldFullPull = true;
              break;
            }
          }
        }
      }

      // 1) Pull remote delta (or full pull when forced / server count exceeds local)
      emitState({ progressText: shouldFullPull ? '전체 데이터 수신 중...' : '변경 사항 조회 중...' });
      const pullRes = await syncFetch(settings, '/api/sync/pull', {
        method: 'POST',
        stageLabel: '/api/sync/pull',
        body: JSON.stringify({
          sinceCursor: shouldFullPull ? 0 : runtimeState.cursor,
          namespaces: prefs.namespaces,
        }),
      });
      if (!pullRes.ok) {
        throw new Error(
          pullRes.status === 401
            ? 'PC 서버 인증 토큰을 확인해 주세요.'
            : `동기화 조회 실패 (HTTP ${pullRes.status})`
        );
      }
      const pullJson = (await pullRes.json()) as { cursor: number; records: SyncRecord[] };
      const snapForMerge = activeSnapshotProvider?.() ?? initialSnap;

      if (snapForMerge && Array.isArray(pullJson.records) && pullJson.records.length > 0) {
        const patch = await applyPulledRecordsToLocal(settings, pullJson.records, snapForMerge, prefs);
        if (Object.keys(patch).length > 0 && activeApplyCallback) {
          applyingRemoteDelta = true;
          try {
            activeApplyCallback(patch);
          } finally {
            window.setTimeout(() => {
              applyingRemoteDelta = false;
            }, 350);
          }
        }
        // Build merged snapshot so hash ledger records newly pulled items and avoids echoing them back
        const mergedSnap: RonaLocalSyncSnapshot = {
          characters: patch.characters ?? snapForMerge.characters,
          personas: patch.personas ?? snapForMerge.personas,
          activePersonaId: patch.activePersonaId ?? snapForMerge.activePersonaId,
          userPersonaName: patch.userPersonaName ?? snapForMerge.userPersonaName,
          groupWorldviews: patch.groupWorldviews ?? snapForMerge.groupWorldviews,
          sessionsByChar: patch.sessionsByChar ?? snapForMerge.sessionsByChar,
          groupSessions: patch.groupSessions ?? snapForMerge.groupSessions,
          ltmMemories: patch.ltmMemories ?? snapForMerge.ltmMemories,
          presets: patch.presets ?? snapForMerge.presets,
        };
        const pulledIdSet = new Set(pullJson.records.map((r) => `${r.namespace}:${r.id}`));
        const postPullBuilt = buildLocalChangesFromSnapshot(mergedSnap, prefs, now, syncedHashes);
        for (const item of postPullBuilt) {
          const key = `${item.change.namespace}:${item.change.id}`;
          if (pulledIdSet.has(key)) {
            syncedHashes[key] = { hash: item.hash, updatedAt: item.change.updatedAt };
          }
        }
        saveSyncedHashes(syncedHashes);
      }

      // ONLY advance savedCursor after /api/sync/pull + local apply succeeded!
      if (typeof pullJson.cursor === 'number' && pullJson.cursor >= 0) {
        pulledCursor = Math.max(pulledCursor, pullJson.cursor);
        saveCursor(pulledCursor);
      }

      // 2) Delta-only push: only send new, modified, or explicitly queued tombstone items
      const snapForPush = activeSnapshotProvider?.() ?? initialSnap;
      const builtLocal = snapForPush
        ? buildLocalChangesFromSnapshot(snapForPush, prefs, now, syncedHashes)
        : [];
      const changedSnapshotItems: SyncPushChange[] = [];
      for (const item of builtLocal) {
        const key = `${item.change.namespace}:${item.change.id}`;
        hashByKey.set(key, { hash: item.hash, updatedAt: item.change.updatedAt });
        // 미수정 기본 플레이스홀더(updatedAt === 1)는 서버에 불필요하게 덮어쓰기 푸시하지 않습니다.
        if (item.change.updatedAt <= 1) {
          syncedHashes[key] = { hash: item.hash, updatedAt: item.change.updatedAt };
          continue;
        }
        if (syncedHashes[key]?.hash !== item.hash) {
          changedSnapshotItems.push(item.change);
        }
      }
      // Keep only still-needed queued items (tombstones or items whose hash still differs)
      const relevantQueued = queued.filter((q) => {
        if (!entityNsSet.has(q.namespace)) return false;
        if (q.deletedAt) return true;
        const key = `${q.namespace}:${q.id}`;
        const qHash = hashSyncPayload(q.payload);
        return syncedHashes[key]?.hash !== qHash;
      });
      const rawDeltaChanges = deduplicateSyncChanges(relevantQueued, changedSnapshotItems, entityNsSet);

      // Offload large inline data:image/... (>= 128KB) into /api/sync/blobs/:sha256 before chunking
      deltaEntityChanges = [];
      for (let i = 0; i < rawDeltaChanges.length; i += 1) {
        const item = rawDeltaChanges[i];
        if (!item.deletedAt && (item.namespace === 'characters' || item.namespace === 'chats') && item.payload) {
          const offloadedPayload = await offloadInlineBlobsInValue(
            settings,
            item.payload,
            `이미지 분리 업로드 (${i + 1}/${rawDeltaChanges.length})`
          );
          deltaEntityChanges.push({ ...item, payload: offloadedPayload });
        } else {
          deltaEntityChanges.push(item);
        }
      }

      const entityChunks = splitPushChangesIntoChunks(deltaEntityChanges);
      const totalChunks = entityChunks.length;
      for (let idx = 0; idx < totalChunks; idx += 1) {
        const chunk = entityChunks[idx];
        const stepNo = idx + 1;
        const bodyText = JSON.stringify({ deviceId, changes: chunk });
        const chunkKb = Math.max(1, Math.round(bodyText.length / 1024));
        emitState({
          progressText: `동기화 중 (${stepNo}/${totalChunks} · ${chunkKb}KB)...`,
        });
        const pushRes = await syncFetch(settings, '/api/sync/push', {
          method: 'POST',
          stageLabel: `/api/sync/push ${stepNo}/${totalChunks} 청크 · ${chunkKb}KB`,
          body: bodyText,
        });
        if (!pushRes.ok) {
          throw new Error(
            `동기화 전송 실패 (/api/sync/push ${stepNo}/${totalChunks} 청크 · ${chunkKb}KB · HTTP ${pushRes.status})`
          );
        }
        await pushRes.json().catch(() => null);
        // NOTE: Do NOT advance pulledCursor from pushJson.cursor so remote items from other devices are never skipped!
        for (const item of chunk) {
          const key = `${item.namespace}:${item.id}`;
          pushedKeys.add(key);
          if (item.deletedAt) {
            delete syncedHashes[key];
          } else {
            const origHash = hashByKey.get(key);
            syncedHashes[key] = origHash ?? {
              hash: hashSyncPayload(item.payload),
              updatedAt: item.updatedAt,
            };
          }
        }
        saveSyncedHashes(syncedHashes);
      }

      // Clear sent entity items from pending queue
      if (queued.length > 0) {
        const remainingQueued = queued.filter(
          (q) => q.namespace === 'galleryMeta' && nsSet.has('galleryMeta') && !pushedKeys.has(`${q.namespace}:${q.id}`)
        );
        await savePendingQueue(remainingQueued);
      }

      // 3) Isolated gallery image sync (failures here NEVER cancel or roll back entity sync)
      if (nsSet.has('galleryMeta') && prefs.syncGalleryBlobs) {
        try {
          const galleryItems = await loadGalleryImagesFromIdb().catch(() => []);
          const targetGallery = galleryItems
            .filter((item) => Boolean(item?.id && (item.dataUrl || item.nativePath)))
            .slice(0, 60);
          const galleryMetaChanges: SyncPushChange[] = [];
          let failedBlobs = 0;
          const failedReasons: string[] = [];

          for (let i = 0; i < targetGallery.length; i += 1) {
            const item = targetGallery[i];
            const gKey = `galleryMeta:${item.id}`;
            if (syncedHashes[gKey]?.hash === hashSyncPayload({ id: item.id, createdAt: item.createdAt, prompt: item.prompt })) {
              continue;
            }
            emitState({
              progressText: `갤러리 동기화 (${i + 1}/${targetGallery.length})...`,
            });
            try {
              const uploaded = await ensureBlobUploadedDetailed(
                settings,
                item.dataUrl || '',
                `갤러리 이미지 ${i + 1}/${targetGallery.length}`,
                item
              );
              if (!uploaded.ok) {
                failedBlobs += 1;
                if (uploaded.reason && !failedReasons.includes(uploaded.reason) && failedReasons.length < 3) {
                  failedReasons.push(uploaded.reason);
                }
                continue;
              }
              galleryMetaChanges.push({
                id: item.id,
                namespace: 'galleryMeta',
                updatedAt: Date.parse(item.createdAt || '') || now,
                payload: {
                  ...item,
                  dataUrl: '',
                  thumbnailDataUrl: '',
                  blobSha256: uploaded.sha256,
                  blobMimeType: uploaded.mimeType,
                },
              });
            } catch (blobErr) {
              failedBlobs += 1;
              const reason = blobErr instanceof Error ? blobErr.message : String(blobErr);
              console.warn(`[RONA Sync] 갤러리 이미지 ${item.id} 처리 실패:`, reason);
              if (reason && !failedReasons.includes(reason) && failedReasons.length < 3) {
                failedReasons.push(reason);
              }
            }
          }

          const queuedGallery = queued.filter((q) => q.namespace === 'galleryMeta');
          const dedupedGallery = deduplicateSyncChanges(
            queuedGallery,
            galleryMetaChanges,
            new Set<SyncNamespace>(['galleryMeta'])
          );
          const galleryChunks = splitPushChangesIntoChunks(dedupedGallery);
          for (let gIdx = 0; gIdx < galleryChunks.length; gIdx += 1) {
            const gStep = gIdx + 1;
            const gBody = JSON.stringify({ deviceId, changes: galleryChunks[gIdx] });
            const gKb = Math.max(1, Math.round(gBody.length / 1024));
            emitState({
              progressText: `갤러리 메타 전송 (${gStep}/${galleryChunks.length} · ${gKb}KB)...`,
            });
            const gRes = await syncFetch(settings, '/api/sync/push', {
              method: 'POST',
              stageLabel: `/api/sync/push 갤러리 ${gStep}/${galleryChunks.length} 청크 · ${gKb}KB`,
              body: gBody,
            });
            if (gRes.ok) {
              for (const gItem of galleryChunks[gIdx]) {
                const p = gItem.payload as Partial<GeneratedImageItem> | undefined;
                syncedHashes[`galleryMeta:${gItem.id}`] = {
                  hash: hashSyncPayload({ id: gItem.id, createdAt: p?.createdAt, prompt: p?.prompt }),
                  updatedAt: gItem.updatedAt,
                };
              }
              saveSyncedHashes(syncedHashes);
            } else {
              failedBlobs += galleryChunks[gIdx].length;
              const r = `메타 저장 HTTP ${gRes.status}`;
              if (!failedReasons.includes(r) && failedReasons.length < 3) failedReasons.push(r);
            }
          }

          if (failedBlobs === 0 && queuedGallery.length > 0) {
            await savePendingQueue([]);
          }
          if (failedBlobs > 0) {
            const reasonSuffix = failedReasons.length > 0 ? ` (${failedReasons.join(', ')})` : '';
            galleryWarning = `텍스트 데이터 동기화 완료 · 갤러리 이미지 ${failedBlobs}건 전송 보류${reasonSuffix}`;
          }
        } catch (galleryErr) {
          const gMsg = galleryErr instanceof Error ? galleryErr.message : String(galleryErr);
          console.warn('[RONA Sync] 갤러리 동기화 오류:', gMsg);
          galleryWarning = `텍스트 데이터 동기화 완료 · 갤러리 동기화 일부 실패 (${gMsg})`;
        }
      }

      // 4) Refresh status counts ONLY (NEVER overwrite pulledCursor from stJson.cursor!)
      const statusRes = await syncFetch(settings, '/api/sync/status', {
        timeoutMs: 12_000,
        stageLabel: '/api/sync/status',
      }).catch(() => null);
      let counts = runtimeState.counts;
      if (statusRes && statusRes.ok) {
        const stJson = (await statusRes.json()) as {
          counts?: RonaSyncRuntimeState['counts'];
        };
        if (stJson.counts) counts = stJson.counts;
      }

      saveLastSyncedAt(now);
      emitState({
        connected: true,
        syncing: false,
        progressText: null,
        cursor: pulledCursor,
        lastSyncedAt: now,
        lastError: galleryWarning,
        counts,
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const unsent = deltaEntityChanges.filter((item) => !pushedKeys.has(`${item.namespace}:${item.id}`));
      if (unsent.length > 0) {
        await savePendingQueue(unsent.slice(0, 200));
      }
      emitState({ connected: false, syncing: false, progressText: null, lastError: msg });
      return false;
    } finally {
      syncInFlight = null;
    }
  })();

  syncInFlight = task;
  return task;
}

export function scheduleAutoSyncPush(): void {
  if (applyingRemoteDelta) return;
  const prefs = loadRonaSyncPrefs();
  if (!prefs.enabled) return;
  if (!activeSettingsProvider || !resolvePcServerBase(activeSettingsProvider())) return;
  if (autoPushTimer !== null) window.clearTimeout(autoPushTimer);
  autoPushTimer = window.setTimeout(() => {
    autoPushTimer = null;
    void runRonaSyncNow();
  }, 1500);
}

function stopSyncEventStream(): void {
  if (sseReconnectTimer !== null) {
    window.clearTimeout(sseReconnectTimer);
    sseReconnectTimer = null;
  }
  if (sseAbortController) {
    sseAbortController.abort();
    sseAbortController = null;
  }
}

function restartSyncEventStream(): void {
  stopSyncEventStream();
  const prefs = loadRonaSyncPrefs();
  if (!prefs.enabled) return;
  const settings = activeSettingsProvider?.();
  if (!settings || !resolvePcServerBase(settings)) return;

  const ctrl = new AbortController();
  sseAbortController = ctrl;
  const myDevice = getRonaSyncDeviceId();

  void (async () => {
    try {
      const res = await syncFetch(settings, '/api/sync/events', {
        method: 'GET',
        signal: ctrl.signal,
        timeoutMs: 0,
      });
      if (!res.ok || !res.body) {
        throw new Error(`SSE 연결 실패 (HTTP ${res.status})`);
      }
      emitState({ connected: true, lastError: null });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done || ctrl.signal.aborted) break;
        buf += decoder.decode(value, { stream: true });
        const frames = buf.split('\n\n');
        buf = frames.pop() ?? '';
        for (const frame of frames) {
          const dataLine = frame
            .split('\n')
            .find((l) => l.startsWith('data:'))
            ?.slice(5)
            .trim();
          if (!dataLine) continue;
          try {
            const ev = JSON.parse(dataLine) as { cursor?: number; deviceId?: string };
            if (ev.deviceId && ev.deviceId !== myDevice && typeof ev.cursor === 'number' && ev.cursor > runtimeState.cursor) {
              void runRonaSyncNow();
            }
          } catch {}
        }
      }
    } catch {
      if (!ctrl.signal.aborted) {
        emitState({ connected: false });
        sseReconnectTimer = window.setTimeout(() => {
          sseReconnectTimer = null;
          restartSyncEventStream();
        }, 8000);
      }
    }
  })();
}

export function attachRonaSyncHost(opts: {
  getSettings: () => PcConnSettings;
  getSnapshot: () => RonaLocalSyncSnapshot;
  onApplyPulled: (patch: RonaPulledMergePatch) => void;
}): () => void {
  activeSettingsProvider = opts.getSettings;
  activeSnapshotProvider = opts.getSnapshot;
  activeApplyCallback = opts.onApplyPulled;

  if (!onlineHandlerBound && typeof window !== 'undefined') {
    onlineHandlerBound = true;
    window.addEventListener('online', () => {
      if (loadRonaSyncPrefs().enabled) {
        void runRonaSyncNow();
        restartSyncEventStream();
      }
    });
  }

  const prefs = loadRonaSyncPrefs();
  if (prefs.enabled && resolvePcServerBase(opts.getSettings())) {
    void runRonaSyncNow();
    restartSyncEventStream();
  }

  return () => {
    stopSyncEventStream();
    if (autoPushTimer !== null) {
      window.clearTimeout(autoPushTimer);
      autoPushTimer = null;
    }
  };
}
