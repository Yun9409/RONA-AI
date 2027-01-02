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
  HypaMemoryPreset,
  ImagePrefixPreset,
  KoraCustomAgent,
  KoraCustomSkill,
  LtmMemoryNode,
  RisuModule,
  RisuPreset,
  SdModelWorkState,
  UserPersona,
} from '../types/studio';
import {
  DEFAULT_CUSTOM_AGENTS,
  DEFAULT_CUSTOM_SKILLS,
  LEGACY_SEED_STORY_ASSISTANT_TOOL_IDS,
  loadAgentBindingsUpdatedAt,
  saveAgentBindingsUpdatedAt,
} from './agentHubStore';
import { getDesktopLoopbackServerBinding, isDesktopApp } from './desktopEnv';
import {
  loadAllCharAssetsFromIdb,
  mergeCharAssetsWithTombstones,
  mergeDeletionTombstones,
  mergeExpressionImageMaps,
  sanitizeDeletionTombstones,
  saveCharAssetsToIdb,
} from './assetStore';

export function shouldForceFullPullOnServerCursorReset(
  serverCursor: number | null | undefined,
  localCursor: number
): boolean {
  if (typeof serverCursor !== 'number' || !Number.isFinite(serverCursor)) return false;
  if (typeof localCursor !== 'number' || !Number.isFinite(localCursor) || localCursor <= 0) return false;
  return serverCursor < localCursor;
}
import { registerGallerySyncHooks } from './gallerySyncBridge';
import {
  deleteGalleryItemsCompletely,
  loadGalleryImagesFromIdb,
  resolveFullGalleryItem,
  saveGalleryImageToIdb,
  syncUnifiedGalleryFromNative,
} from './imageGalleryIdb';
import { isPcServerSyncEnabled, resolvePcServerBase } from './pcServerClient';
import {
  createVisibilityAwareInterval,
  isDocumentHidden,
  OFFLINE_BACKOFF_DELAYS_MS,
} from './visibilityPolling';
import { idbGetValue, idbSetValue } from './studioPersistenceIdb';
import {
  applyRonaExtensionStorageSnapshot,
  readRonaExtensionStorageSnapshot,
  resolveCompanionPackId,
  type RonaExtensionStorageApplyPatch,
  type RonaExtensionStorageSnapshot,
} from '../sdk/ronaExtensionStore';
import {
  buildRisuSyncRecordId,
  createDefaultRisuStorageAdapter,
  detectAndRecordRisuLocalChanges,
  isSyncableRisuKey,
  loadRisuLocalMtimeMap,
  parseRisuSyncRecordId,
  saveRisuLocalMtimeMap,
  setRisuRemoteDbPendingReload,
  type RisuStorageAdapter,
  type RisuStorageStoreKind,
  type RisuSyncEntryPayload,
} from './risuSyncStorage';

export type SyncNamespace =
  | 'characters'
  | 'chats'
  | 'ltm'
  | 'presets'
  | 'galleryMeta'
  | 'risuData'
  | 'companion'
  | 'secrets';

export const ALL_SYNC_NAMESPACES: readonly SyncNamespace[] = [
  'characters',
  'chats',
  'ltm',
  'presets',
  'galleryMeta',
  'risuData',
  'companion',
  'secrets',
];

export type RonaSyncMode = 'auto_2m' | 'on_change' | 'manual';

export interface SecretSyncEntry {
  value: string;
  updatedAt: number;
  clearedAt?: number;
}

export interface SecretsSyncPayload {
  kind: 'api_secrets_v1';
  entries: Record<string, SecretSyncEntry>;
}

export interface RonaSyncPrefs {
  enabled: boolean;
  namespaces: SyncNamespace[];
  syncGalleryBlobs: boolean;
  syncApiTokens?: boolean;
  syncMode: RonaSyncMode;
}

export interface SyncRecord {
  id: string;
  namespace: SyncNamespace;
  updatedAt: number;
  deleted?: boolean;
  deletedAt?: number;
  deviceId: string;
  cursor: number;
  payload: unknown;
}

export interface SyncPushChange {
  id: string;
  namespace: SyncNamespace;
  updatedAt: number;
  deleted?: boolean;
  deletedAt?: number;
  payload?: unknown;
}

export interface RonaSyncGallerySummary {
  pushed: number;
  pulled: number;
  failedPush: number;
  failedPull: number;
  failureReason: string | null;
}

export interface RonaSyncRisuSummary {
  pushed: number;
  pulled: number;
  failedPush: number;
  failedPull: number;
  localTotal: number;
  failureReason: string | null;
}

export interface RonaSyncCompanionSummary {
  pushed: number;
  pulled: number;
  failedPush: number;
  failedPull: number;
  localTotal: number;
  failureReason: string | null;
}

export interface RonaSyncRuntimeState {
  connected: boolean;
  syncing: boolean;
  progressText: string | null;
  cursor: number;
  lastSyncedAt: number | null;
  lastError: string | null;
  pendingCount: number;
  lastPreSyncSnapshotAt: number | null;
  preSyncSnapshotCount: number;
  counts: Record<SyncNamespace, number> & { blobs: number };
  lastGallerySummary: RonaSyncGallerySummary | null;
  lastRisuSummary: RonaSyncRisuSummary | null;
  lastCompanionSummary: RonaSyncCompanionSummary | null;
}

export interface RonaPreSyncSnapshot {
  id: string;
  createdAt: number;
  changedDomains: string[];
  characters: CharacterCard[];
  personas: UserPersona[];
  activePersonaId: string;
  userPersonaName: string;
  presets: RisuPreset[];
  customAgents: KoraCustomAgent[];
  customSkills: KoraCustomSkill[];
  activeChatAgentId: string;
  activeWorkshopAgentId: string;
}

export interface RonaLocalSyncSnapshot {
  characters: CharacterCard[];
  personas: UserPersona[];
  activePersonaId: string;
  userPersonaName: string;
  userProfileUpdatedAt?: number;
  groupWorldviews: GroupWorldview[];
  sessionsByChar: Record<string, ChatSession[]>;
  groupSessions: GroupChatSession[];
  ltmMemories: LtmMemoryNode[];
  presets: RisuPreset[];
  risuModules?: RisuModule[];
  hypaPresets?: HypaMemoryPreset[];
  activeHypaPresetId?: string;
  activeHypaPresetUpdatedAt?: number;
  imgPromptPrefixPresets?: ImagePrefixPreset[];
  imgPromptPrefix?: string;
  imgPromptPrefixUpdatedAt?: number;
  showSensitiveContent?: boolean;
  displayPrefsUpdatedAt?: number;
  sdPerModelSettings?: Record<string, SdModelWorkState>;
  customAgents: KoraCustomAgent[];
  customSkills: KoraCustomSkill[];
  activeChatAgentId: string;
  activeWorkshopAgentId: string;
  agentBindingsUpdatedAt?: number;
  apiSecrets?: Record<string, SecretSyncEntry>;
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
  risuModules?: RisuModule[];
  hypaPresets?: HypaMemoryPreset[];
  activeHypaPresetId?: string;
  activeHypaPresetUpdatedAt?: number;
  imgPromptPrefixPresets?: ImagePrefixPreset[];
  imgPromptPrefix?: string;
  showSensitiveContent?: boolean;
  sdPerModelSettings?: Record<string, SdModelWorkState>;
  customAgents?: KoraCustomAgent[];
  customSkills?: KoraCustomSkill[];
  activeChatAgentId?: string;
  activeWorkshopAgentId?: string;
  apiSecrets?: Record<string, SecretSyncEntry>;
}

type PcConnSettings = Pick<
  EngineSettings,
  'pcServerBaseUrl' | 'pcServerAccessToken' | 'pcServerEnabled' | 'pcServerSyncOnly'
>;

export function isSyncAllowedBySettings(settings?: PcConnSettings | null): settings is PcConnSettings {
  return Boolean(settings && isPcServerSyncEnabled(settings) && resolvePcServerBase(settings));
}

const PREFS_KEY = 'rona_sync_prefs_v1';
const DEVICE_ID_KEY = 'rona_sync_device_id_v1';
const CURSOR_KEY = 'rona_sync_cursor_v1';
const LAST_SYNCED_KEY = 'rona_sync_last_synced_v1';
const SYNCED_HASHES_KEY = 'rona_sync_pushed_hashes_v1';
const TOMBSTONES_KEY = 'rona_sync_tombstones_v1';
const USER_PROFILE_UPDATED_AT_KEY = 'rona_sync_user_profile_updated_at_v1';
const IMG_PREFIX_PRESETS_UPDATED_AT_KEY = 'rona_sync_img_prefix_presets_updated_at_v1';
const DISPLAY_PREFS_UPDATED_AT_KEY = 'rona_sync_display_prefs_updated_at_v1';
const HYPA_ACTIVE_UPDATED_AT_KEY = 'rona_sync_hypa_active_updated_at_v1';
const PRE_SYNC_SNAPSHOT_META_KEY = 'rona_sync_pre_pull_snapshot_meta_v1';
const PRE_SYNC_SNAPSHOTS_IDB_KEY = 'rona_sync_pre_pull_snapshots_v1';
const PENDING_QUEUE_IDB_KEY = 'rona_sync_pending_queue_v1';
const RISU_LEDGER_KEY = 'rona_sync_risu_ledger_v1';
const RISU_OPTIN_MIGRATED_KEY = 'rona_sync_risu_optin_migrated_v1';
const COMPANION_LEDGER_KEY = 'rona_sync_companion_ledger_v1';
const COMPANION_OPTIN_MIGRATED_KEY = 'rona_sync_companion_optin_migrated_v1';
const SECRETS_OPTIN_MIGRATED_KEY = 'rona_sync_secrets_optin_migrated_v1';
const SECRET_TIMESTAMPS_KEY = 'rona_secret_ts_v1';
const SECRET_CLEARED_TIMESTAMPS_KEY = 'rona_secret_cleared_ts_v1';

/** Non-Empty LWW secret merge shared between client and server semantics. */
export function mergeSecretsEntriesNonEmptyLww(
  existing: Record<string, SecretSyncEntry>,
  incoming: Record<string, SecretSyncEntry>
): Record<string, SecretSyncEntry> {
  const keys = new Set([...Object.keys(existing || {}), ...Object.keys(incoming || {})]);
  const out: Record<string, SecretSyncEntry> = {};
  for (const k of keys) {
    const a = existing?.[k];
    const b = incoming?.[k];
    if (a && !b) {
      if (a.value || a.clearedAt) out[k] = a;
      continue;
    }
    if (!a && b) {
      if (b.value || b.clearedAt) out[k] = b;
      continue;
    }
    if (!a || !b) continue;
    const aCleared = Boolean(a.clearedAt && !a.value);
    const bCleared = Boolean(b.clearedAt && !b.value);
    if (bCleared && !aCleared) {
      out[k] = (b.clearedAt || 0) >= a.updatedAt ? b : a;
      continue;
    }
    if (aCleared && !bCleared) {
      out[k] = b.value && b.updatedAt > (a.clearedAt || 0) ? b : a;
      continue;
    }
    if (a.value && !b.value) {
      out[k] = a;
      continue;
    }
    if (!a.value && b.value) {
      out[k] = b;
      continue;
    }
    out[k] = b.updatedAt >= a.updatedAt ? b : a;
  }
  return out;
}

export function loadLocalSecretTimestamps(): Record<string, number> {
  try {
    const raw = localStorage.getItem(SECRET_TIMESTAMPS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed || {})) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = Math.round(v);
    }
    return out;
  } catch {
    return {};
  }
}

export function saveLocalSecretTimestamps(map: Record<string, number>): void {
  try {
    localStorage.setItem(SECRET_TIMESTAMPS_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

export function loadLocalSecretClearedTimestamps(): Record<string, number> {
  try {
    const raw = localStorage.getItem(SECRET_CLEARED_TIMESTAMPS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed || {})) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = Math.round(v);
    }
    return out;
  } catch {
    return {};
  }
}

export function saveLocalSecretClearedTimestamps(map: Record<string, number>): void {
  try {
    localStorage.setItem(SECRET_CLEARED_TIMESTAMPS_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

export const SYNC_LEGACY_BASELINE_TS = 1_000;

const MAX_PRE_SYNC_SNAPSHOTS = 3;
const AUTO_PUSH_DEBOUNCE_MS = 3_000;
const BACKGROUND_SYNC_INTERVAL_MS = 120_000;
const ECHO_SUPPRESSION_COOLDOWN_MS = 2_000;
const FOREGROUND_SYNC_DEDUP_MS = 400;
const GALLERY_META_FLUSH_BATCH = 10;
const LEGACY_ENTITY_BASELINE_TS = 1_000;

export function loadUserProfileUpdatedAt(): number {
  try {
    const n = Number(localStorage.getItem(USER_PROFILE_UPDATED_AT_KEY) || '0');
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  } catch {
    return 0;
  }
}

export function saveUserProfileUpdatedAt(ts: number): void {
  try {
    if (Number.isFinite(ts) && ts > 0) {
      localStorage.setItem(USER_PROFILE_UPDATED_AT_KEY, String(Math.round(ts)));
    }
  } catch {
    /* 무시 */
  }
}

export function touchUserProfileUpdatedAt(ts = Date.now()): number {
  const clean = Math.max(1, Math.round(ts));
  saveUserProfileUpdatedAt(clean);
  return clean;
}

export function loadImgPrefixPresetsUpdatedAt(): number {
  try {
    const n = Number(localStorage.getItem(IMG_PREFIX_PRESETS_UPDATED_AT_KEY) || '0');
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  } catch {
    return 0;
  }
}

export function saveImgPrefixPresetsUpdatedAt(ts: number): void {
  try {
    if (Number.isFinite(ts) && ts > 0) {
      localStorage.setItem(IMG_PREFIX_PRESETS_UPDATED_AT_KEY, String(Math.round(ts)));
    }
  } catch {
    /* ignore */
  }
}

export function touchImgPrefixPresetsUpdatedAt(ts = Date.now()): number {
  const clean = Math.max(1, Math.round(ts));
  saveImgPrefixPresetsUpdatedAt(clean);
  return clean;
}

export function loadDisplayPrefsUpdatedAt(): number {
  try {
    const n = Number(localStorage.getItem(DISPLAY_PREFS_UPDATED_AT_KEY) || '0');
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  } catch {
    return 0;
  }
}

export function saveDisplayPrefsUpdatedAt(ts: number): void {
  try {
    if (Number.isFinite(ts) && ts > 0) {
      localStorage.setItem(DISPLAY_PREFS_UPDATED_AT_KEY, String(Math.round(ts)));
    }
  } catch {
    /* ignore */
  }
}

export function touchDisplayPrefsUpdatedAt(ts = Date.now()): number {
  const clean = Math.max(1, Math.round(ts));
  saveDisplayPrefsUpdatedAt(clean);
  return clean;
}

export function loadActiveHypaPresetUpdatedAt(): number {
  try {
    const n = Number(localStorage.getItem(HYPA_ACTIVE_UPDATED_AT_KEY) || '0');
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  } catch {
    return 0;
  }
}

export function saveActiveHypaPresetUpdatedAt(ts: number): void {
  try {
    if (Number.isFinite(ts) && ts > 0) {
      localStorage.setItem(HYPA_ACTIVE_UPDATED_AT_KEY, String(Math.round(ts)));
    }
  } catch {
    /* ignore */
  }
}

export function touchActiveHypaPresetUpdatedAt(ts = Date.now()): number {
  const clean = Math.max(1, Math.round(ts));
  saveActiveHypaPresetUpdatedAt(clean);
  return clean;
}

interface PreSyncSnapshotMetaItem {
  id: string;
  createdAt: number;
  changedDomains: string[];
}

let inMemoryPreSyncSnapshots: RonaPreSyncSnapshot[] | null = null;

function loadPreSyncSnapshotMeta(): PreSyncSnapshotMetaItem[] {
  try {
    const raw = localStorage.getItem(PRE_SYNC_SNAPSHOT_META_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is PreSyncSnapshotMetaItem =>
          Boolean(x && typeof x === 'object' && typeof x.id === 'string' && typeof x.createdAt === 'number')
      )
      .slice(0, MAX_PRE_SYNC_SNAPSHOTS);
  } catch {
    return [];
  }
}

function savePreSyncSnapshotMeta(snaps: RonaPreSyncSnapshot[]): void {
  const meta: PreSyncSnapshotMetaItem[] = snaps.slice(0, MAX_PRE_SYNC_SNAPSHOTS).map((s) => ({
    id: s.id,
    createdAt: s.createdAt,
    changedDomains: s.changedDomains,
  }));
  try {
    localStorage.setItem(PRE_SYNC_SNAPSHOT_META_KEY, JSON.stringify(meta));
  } catch {
    /* 무시 */
  }
}

export async function loadPreSyncSnapshots(): Promise<RonaPreSyncSnapshot[]> {
  if (inMemoryPreSyncSnapshots !== null) {
    return inMemoryPreSyncSnapshots;
  }
  try {
    const raw = await idbGetValue<RonaPreSyncSnapshot[]>(PRE_SYNC_SNAPSHOTS_IDB_KEY);
    if (Array.isArray(raw)) {
      inMemoryPreSyncSnapshots = raw.slice(0, MAX_PRE_SYNC_SNAPSHOTS);
      return inMemoryPreSyncSnapshots;
    }
  } catch {
    /* IDB 미지원 환경은 메모리 캐시 사용 */
  }
  inMemoryPreSyncSnapshots = [];
  return inMemoryPreSyncSnapshots;
}

async function persistPreSyncSnapshots(snaps: RonaPreSyncSnapshot[]): Promise<RonaPreSyncSnapshot[]> {
  const trimmed = snaps.slice(0, MAX_PRE_SYNC_SNAPSHOTS);
  inMemoryPreSyncSnapshots = trimmed;
  savePreSyncSnapshotMeta(trimmed);
  try {
    await idbSetValue(PRE_SYNC_SNAPSHOTS_IDB_KEY, trimmed);
  } catch {
    /* IDB 실패 시 메모리/메타 유지 */
  }
  emitState({
    lastPreSyncSnapshotAt: trimmed[0]?.createdAt ?? null,
    preSyncSnapshotCount: trimmed.length,
  });
  return trimmed;
}

export async function savePreSyncSnapshot(
  snap: RonaLocalSyncSnapshot,
  changedDomains: string[],
  now = Date.now()
): Promise<RonaPreSyncSnapshot[]> {
  const existing = await loadPreSyncSnapshots();
  const entry: RonaPreSyncSnapshot = {
    id: `presync-${now}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: now,
    changedDomains: [...new Set(changedDomains)],
    characters: (snap.characters || []).map((c) => ({ ...c, assets: [] })),
    personas: (snap.personas || []).map((p) => ({ ...p })),
    activePersonaId: snap.activePersonaId || '',
    userPersonaName: snap.userPersonaName || '',
    presets: (snap.presets || []).map((p) => ({ ...p })),
    customAgents: (snap.customAgents || []).map((a) => ({
      ...a,
      toolIds: [...(a.toolIds || [])],
      skillIds: [...(a.skillIds || [])],
    })),
    customSkills: (snap.customSkills || []).map((s) => ({ ...s })),
    activeChatAgentId: snap.activeChatAgentId || '',
    activeWorkshopAgentId: snap.activeWorkshopAgentId || '',
  };
  return persistPreSyncSnapshots([entry, ...existing]);
}

interface SyncedHashEntry {
  hash: string;
  updatedAt: number;
  permanentlySkipped?: boolean;
}

export interface SyncTombstoneEntry {
  deleted: true;
  deletedAt: number;
}

export function loadSyncTombstones(): Record<string, SyncTombstoneEntry> {
  try {
    const raw = localStorage.getItem(TOMBSTONES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, SyncTombstoneEntry> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object') {
        const dt = Number((v as { deletedAt?: unknown }).deletedAt) || 0;
        if (dt > 0) out[k] = { deleted: true, deletedAt: dt };
      } else if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
        out[k] = { deleted: true, deletedAt: v };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveSyncTombstones(map: Record<string, SyncTombstoneEntry>): void {
  try {
    localStorage.setItem(TOMBSTONES_KEY, JSON.stringify(map));
  } catch {
    /* 저장 공간 제한 시 무시 */
  }
}

export function isSyncTombstoned(namespace: SyncNamespace, id: string): boolean {
  const map = loadSyncTombstones();
  return Boolean(map[`${namespace}:${id}`]?.deleted);
}

export function isSyncTombstonedAt(
  namespace: SyncNamespace,
  id: string,
  entityUpdatedAtMs: number
): boolean {
  const map = loadSyncTombstones();
  const tomb = map[`${namespace}:${id}`];
  if (!tomb?.deleted) return false;
  const ts = Number.isFinite(entityUpdatedAtMs) && entityUpdatedAtMs > 0 ? Math.round(entityUpdatedAtMs) : 0;
  return tomb.deletedAt >= ts;
}

export function clearSyncTombstone(namespace: SyncNamespace, id: string): void {
  const key = `${namespace}:${id}`;
  const map = loadSyncTombstones();
  if (key in map) {
    delete map[key];
    saveSyncTombstones(map);
  }
}

async function pushTombstonesImmediately(changes: SyncPushChange[]): Promise<boolean> {
  if (changes.length === 0) return true;
  const prefs = loadRonaSyncPrefs();
  if (!prefs.enabled || prefs.syncMode === 'manual') return false;
  const settings = activeSettingsProvider?.();
  if (!isSyncAllowedBySettings(settings)) return false;
  const deviceId = getRonaSyncDeviceId();
  try {
    const res = await syncFetch(settings, '/api/sync/push', {
      method: 'POST',
      timeoutMs: 15_000,
      stageLabel: '삭제 내역 우선 전송',
      body: JSON.stringify({ deviceId, changes }),
    });
    if (!res.ok) return false;
    await res.json().catch(() => null);
    const sentKeys = new Set(changes.map((c) => `${c.namespace}:${c.id}`));
    await removeKeysFromPendingQueue(sentKeys);
    return true;
  } catch {
    return false;
  }
}

export function recordSyncDeletions(
  items: Array<{ namespace: SyncNamespace; id: string }>
): void {
  if (!Array.isArray(items) || items.length === 0) return;
  const now = Date.now();
  const tombs = loadSyncTombstones();
  const hashes = loadSyncedHashes();
  const changes: SyncPushChange[] = [];

  for (const item of items) {
    if (!item?.id) continue;
    const key = `${item.namespace}:${item.id}`;
    tombs[key] = { deleted: true, deletedAt: now };
    delete hashes[key];
    changes.push({
      id: item.id,
      namespace: item.namespace,
      updatedAt: now,
      deletedAt: now,
      deleted: true,
    });
  }

  saveSyncTombstones(tombs);
  saveSyncedHashes(hashes);
  if (changes.length > 0) {
    // 디바운스 없이 즉시 최우선으로 허브에 삭제 툼스톤을 전송합니다(오프라인 시 대기열에 보존).
    void enqueuePendingChanges(changes).then(async () => {
      await pushTombstonesImmediately(changes);
    });
  }
}

export function recordSyncDeletion(namespace: SyncNamespace, id: string): void {
  recordSyncDeletions([{ namespace, id }]);
}

function formatSyncHttpReason(action: string, status: number): string {
  if (status === 401 || status === 403) return 'PC 서버 인증 토큰을 확인해 주세요.';
  if (status === 404) return `${action} 대상을 찾을 수 없습니다`;
  if (status === 413) return `${action} 데이터 크기가 서버 제한을 초과했습니다`;
  if (status === 408 || status === 504) return `${action} 응답 시간이 초과되었습니다`;
  if (status >= 500) return `${action} 중 서버 오류가 발생했습니다`;
  return `${action}에 실패했습니다`;
}

function isPermanentMissingBlobReason(reason?: string | null): boolean {
  if (!reason) return false;
  return /HTTP\s*404|파일\s*미존재|원격\s*미디어\s*파일을\s*찾을\s*수\s*없|파일을\s*찾을\s*수\s*없|ENOENT|not\s*found|빈\s*이미지\s*파일\(0B\)|이미지\s*경로\s*없음/i.test(
    reason
  );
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
        const entry = v as SyncedHashEntry;
        out[k] = {
          hash: entry.hash,
          updatedAt:
            typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt)
              ? entry.updatedAt
              : 0,
          ...(entry.permanentlySkipped ? { permanentlySkipped: true } : {}),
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
  risuData: 0,
  companion: 0,
  secrets: 0,
  blobs: 0,
};

const initialSnapshotMeta = loadPreSyncSnapshotMeta();

let runtimeState: RonaSyncRuntimeState = {
  connected: false,
  syncing: false,
  progressText: null,
  cursor: loadSavedCursor(),
  lastSyncedAt: loadSavedLastSyncedAt(),
  lastError: null,
  pendingCount: 0,
  lastPreSyncSnapshotAt: initialSnapshotMeta[0]?.createdAt ?? null,
  preSyncSnapshotCount: initialSnapshotMeta.length,
  counts: { ...DEFAULT_COUNTS },
  lastGallerySummary: null,
  lastRisuSummary: null,
  lastCompanionSummary: null,
};

const stateListeners = new Set<(st: RonaSyncRuntimeState) => void>();
const prefsListeners = new Set<(p: RonaSyncPrefs) => void>();

let activeSettingsProvider: (() => PcConnSettings) | null = null;
let activeSnapshotProvider: (() => RonaLocalSyncSnapshot) | null = null;
let activeApplyCallback: ((patch: RonaPulledMergePatch) => void) | null = null;
let autoPushTimer: number | null = null;
let stopBackgroundSyncPoll: (() => void) | null = null;
let sseAbortController: AbortController | null = null;
let sseReconnectTimer: number | null = null;
let syncInFlight: Promise<boolean> | null = null;
let syncInFlightIsPullOnly = false;
let pendingFullSyncAfterPullOnly = false;
let applyingRemoteDelta = false;
let echoSuppressUntil = 0;
let lastForegroundSyncAt = 0;
let onlineHandlerBound = false;
let visibilityHandlerRef: (() => void) | null = null;
let focusHandlerRef: (() => void) | null = null;
let unsubDesktopWindowRestored: (() => void) | null = null;

export function isEchoSuppressed(): boolean {
  return applyingRemoteDelta || Date.now() < echoSuppressUntil;
}

export function beginEchoSuppression(cooldownMs = ECHO_SUPPRESSION_COOLDOWN_MS): void {
  if (autoPushTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(autoPushTimer);
    autoPushTimer = null;
  }
  applyingRemoteDelta = true;
  echoSuppressUntil = Math.max(echoSuppressUntil, Date.now() + cooldownMs);
}

export function endEchoSuppression(cooldownMs = ECHO_SUPPRESSION_COOLDOWN_MS): void {
  echoSuppressUntil = Math.max(echoSuppressUntil, Date.now() + cooldownMs);
  if (typeof window !== 'undefined') {
    window.setTimeout(() => {
      applyingRemoteDelta = false;
    }, 400);
  } else {
    applyingRemoteDelta = false;
  }
}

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
    syncApiTokens: true,
    syncMode: 'auto_2m',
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
    let mutatedPrefs = false;
    if (
      Array.isArray(parsed.namespaces) &&
      namespaces.length > 0 &&
      !namespaces.includes('risuData') &&
      localStorage.getItem(RISU_OPTIN_MIGRATED_KEY) !== '1'
    ) {
      namespaces.push('risuData');
      mutatedPrefs = true;
      try {
        localStorage.setItem(RISU_OPTIN_MIGRATED_KEY, '1');
      } catch {
        /* 무시 */
      }
    }
    if (
      Array.isArray(parsed.namespaces) &&
      namespaces.length > 0 &&
      !namespaces.includes('companion') &&
      localStorage.getItem(COMPANION_OPTIN_MIGRATED_KEY) !== '1'
    ) {
      namespaces.push('companion');
      mutatedPrefs = true;
      try {
        localStorage.setItem(COMPANION_OPTIN_MIGRATED_KEY, '1');
      } catch {
        /* 무시 */
      }
    }
    const syncApiTokens =
      typeof parsed.syncApiTokens === 'boolean' ? parsed.syncApiTokens : true;
    if (
      syncApiTokens &&
      Array.isArray(parsed.namespaces) &&
      namespaces.length > 0 &&
      !namespaces.includes('secrets') &&
      localStorage.getItem(SECRETS_OPTIN_MIGRATED_KEY) !== '1'
    ) {
      namespaces.push('secrets');
      mutatedPrefs = true;
      try {
        localStorage.setItem(SECRETS_OPTIN_MIGRATED_KEY, '1');
      } catch {
        /* 무시 */
      }
    }
    if (mutatedPrefs) {
      try {
        localStorage.setItem(
          PREFS_KEY,
          JSON.stringify({
            ...parsed,
            syncApiTokens,
            namespaces: [...new Set(namespaces)],
          })
        );
      } catch {
        /* 무시 */
      }
    }
    const syncMode: RonaSyncMode =
      parsed.syncMode === 'auto_2m' || parsed.syncMode === 'on_change' || parsed.syncMode === 'manual'
        ? parsed.syncMode
        : fallback.syncMode;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : fallback.enabled,
      namespaces: [...new Set(namespaces)],
      syncGalleryBlobs: typeof parsed.syncGalleryBlobs === 'boolean' ? parsed.syncGalleryBlobs : fallback.syncGalleryBlobs,
      syncApiTokens,
      syncMode,
    };
  } catch {
    return fallback;
  }
}

export function saveRonaSyncPrefs(patch: Partial<RonaSyncPrefs>): RonaSyncPrefs {
  const cur = loadRonaSyncPrefs();
  const nextMode: RonaSyncMode =
    patch.syncMode === 'auto_2m' || patch.syncMode === 'on_change' || patch.syncMode === 'manual'
      ? patch.syncMode
      : cur.syncMode;
  const nextSyncApiTokens =
    typeof patch.syncApiTokens === 'boolean'
      ? patch.syncApiTokens
      : cur.syncApiTokens !== false;
  let nextNamespaces = Array.isArray(patch.namespaces)
    ? [...new Set(patch.namespaces)]
    : [...cur.namespaces];
  if (typeof patch.syncApiTokens === 'boolean') {
    nextNamespaces = nextSyncApiTokens
      ? [...new Set([...nextNamespaces, 'secrets' as SyncNamespace])]
      : nextNamespaces.filter((x) => x !== 'secrets');
  }
  const next: RonaSyncPrefs = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled,
    namespaces: nextNamespaces,
    syncGalleryBlobs: typeof patch.syncGalleryBlobs === 'boolean' ? patch.syncGalleryBlobs : cur.syncGalleryBlobs,
    syncApiTokens: nextSyncApiTokens,
    syncMode: nextMode,
  };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    if (Array.isArray(patch.namespaces)) {
      localStorage.setItem(RISU_OPTIN_MIGRATED_KEY, '1');
      localStorage.setItem(COMPANION_OPTIN_MIGRATED_KEY, '1');
    }
    if (typeof patch.syncApiTokens === 'boolean' || Array.isArray(patch.namespaces)) {
      localStorage.setItem(SECRETS_OPTIN_MIGRATED_KEY, '1');
    }
  } catch {
    /* 무시 */
  }
  for (const fn of prefsListeners) {
    try {
      fn(next);
    } catch {}
  }
  refreshBackgroundSyncSchedule();
  if (next.enabled && next.syncMode !== 'manual' && isSyncAllowedBySettings(activeSettingsProvider?.())) {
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

let pendingQueueChain: Promise<void> = Promise.resolve();

function runPendingQueueExclusive<T>(fn: () => Promise<T>): Promise<T> {
  const next = pendingQueueChain.then(fn, fn);
  pendingQueueChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function readPendingQueueRaw(): Promise<SyncPushChange[]> {
  if (typeof indexedDB === 'undefined') {
    try {
      const raw = localStorage.getItem(PENDING_QUEUE_IDB_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as SyncPushChange[]) : [];
    } catch {
      return [];
    }
  }
  try {
    const raw = await idbGetValue<SyncPushChange[]>(PENDING_QUEUE_IDB_KEY);
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

async function writePendingQueueRaw(queue: SyncPushChange[]): Promise<void> {
  emitState({ pendingCount: queue.length });
  if (typeof indexedDB === 'undefined') {
    try {
      localStorage.setItem(PENDING_QUEUE_IDB_KEY, JSON.stringify(queue));
    } catch {
      /* 무시 */
    }
    return;
  }
  try {
    await idbSetValue(PENDING_QUEUE_IDB_KEY, queue);
  } catch {
    /* 무시 */
  }
}

async function loadPendingQueue(): Promise<SyncPushChange[]> {
  await pendingQueueChain;
  return readPendingQueueRaw();
}

async function savePendingQueue(queue: SyncPushChange[]): Promise<void> {
  await runPendingQueueExclusive(async () => {
    await writePendingQueueRaw(queue);
  });
}

async function removeKeysFromPendingQueue(keys: ReadonlySet<string>): Promise<void> {
  if (keys.size === 0) return;
  await runPendingQueueExclusive(async () => {
    const existing = await readPendingQueueRaw();
    const remaining = existing.filter((q) => !keys.has(`${q.namespace}:${q.id}`));
    if (remaining.length !== existing.length) {
      await writePendingQueueRaw(remaining);
    }
  });
}

async function enqueuePendingChanges(changes: SyncPushChange[]): Promise<void> {
  if (changes.length === 0) return;
  await runPendingQueueExclusive(async () => {
    const existing = await readPendingQueueRaw();
    const byKey = new Map<string, SyncPushChange>();
    for (const item of existing) byKey.set(`${item.namespace}:${item.id}`, item);
    for (const item of changes) byKey.set(`${item.namespace}:${item.id}`, item);
    await writePendingQueueRaw(Array.from(byKey.values()));
  });
}

const DEFAULT_SYNC_TIMEOUT_MS = 90_000;
const MAX_PUSH_CHUNK_ITEMS = 5;
const MAX_PUSH_CHUNK_BYTES = 512 * 1024;
const INLINE_BLOB_THRESHOLD_CHARS = 128 * 1024;
const INLINE_BLOB_TOKEN_PREFIX = '__rona_blob__:';

const UNHYDRATED_AVATAR_MARKER_RE =
  /^(?:__rona_blob__:|__?idb(?:_avatar|_media|_asset)?__?|idb:\/\/|idb:|unhydrated|pending|null|undefined|\[object\s+object\]|about:blank)/i;
const VALID_AVATAR_SRC_PREFIX_RE =
  /^(?:data:image\/|blob:|https?:\/\/|\/|\.\.?\/|capacitor:\/\/|file:\/\/|asset:\/\/|app:\/\/|rona-desktop:\/\/)/i;

export function isUnhydratedOrInvalidAvatarSrc(src?: string | null): boolean {
  if (typeof src !== 'string') return true;
  const trimmed = src.trim();
  if (!trimmed) return true;
  if (UNHYDRATED_AVATAR_MARKER_RE.test(trimmed)) return true;
  return !VALID_AVATAR_SRC_PREFIX_RE.test(trimmed);
}

export function isValidAvatarSrc(src?: string | null): boolean {
  return !isUnhydratedOrInvalidAvatarSrc(src);
}

export function isValidCustomAvatarSrc(src?: string | null): boolean {
  if (!isValidAvatarSrc(src)) return false;
  return !(src || '').trim().startsWith('/assets/defaults/');
}

export function pickPreferredAvatarSrc(
  primary?: string | null,
  fallback?: string | null
): string {
  if (isValidCustomAvatarSrc(primary)) return (primary || '').trim();
  if (isValidCustomAvatarSrc(fallback)) return (fallback || '').trim();
  if (isValidAvatarSrc(primary)) return (primary || '').trim();
  if (isValidAvatarSrc(fallback)) return (fallback || '').trim();
  return '';
}

export function hasUnrestoredInlineBlobToken(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.trim().startsWith(INLINE_BLOB_TOKEN_PREFIX);
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasUnrestoredInlineBlobToken(item));
  }
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some((v) =>
      hasUnrestoredInlineBlobToken(v)
    );
  }
  return false;
}

function isValidMediaDataUrl(url?: string | null): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith(INLINE_BLOB_TOKEN_PREFIX)) return false;
  return !UNHYDRATED_AVATAR_MARKER_RE.test(trimmed);
}

function isValidCustomMediaUrl(url?: string | null): boolean {
  if (!isValidMediaDataUrl(url)) return false;
  const trimmed = (url || '').trim();
  return trimmed.startsWith('data:') || !trimmed.startsWith('/assets/defaults/');
}

const PREFERRED_FALLBACK_EXPRESSION_KEYS = [
  'neutral',
  'default',
  'normal',
  'calm',
  'idle',
  'happy',
  'smile',
] as const;

const PORTRAIT_ASSET_NAME_RE = /(?:avatar|portrait|profile|main|cover|icon|thumb|front)/i;

/**
 * Picks a safe representative avatar image from character `expressionImages` or `assets`
 * when the primary `avatar` field is missing/empty or was overwritten by a broken token.
 */
export function pickFallbackAvatarFromCharacterMedia(
  assets?: CharacterCard['assets'] | null,
  expressionImages?: CharacterCard['expressionImages'] | null
): string {
  const exprEntries = expressionImages ? Object.entries(expressionImages) : [];
  if (exprEntries.length > 0) {
    const byLowerKey = new Map<string, string>();
    for (const [k, entry] of exprEntries) {
      const url = typeof entry?.dataUrl === 'string' ? entry.dataUrl.trim() : '';
      if (url) byLowerKey.set(k.trim().toLowerCase(), url);
    }
    for (const pref of PREFERRED_FALLBACK_EXPRESSION_KEYS) {
      const cand = byLowerKey.get(pref);
      if (cand && isValidCustomMediaUrl(cand)) return cand;
    }
    for (const [, entry] of exprEntries) {
      if (isValidCustomMediaUrl(entry?.dataUrl)) return entry.dataUrl.trim();
    }
    for (const pref of PREFERRED_FALLBACK_EXPRESSION_KEYS) {
      const cand = byLowerKey.get(pref);
      if (cand && isValidMediaDataUrl(cand)) return cand;
    }
    for (const [, entry] of exprEntries) {
      if (isValidMediaDataUrl(entry?.dataUrl)) return entry.dataUrl.trim();
    }
  }

  const assetList = Array.isArray(assets) ? assets : [];
  if (assetList.length > 0) {
    for (const a of assetList) {
      const label = `${a?.name || ''} ${a?.alias || ''}`;
      if (PORTRAIT_ASSET_NAME_RE.test(label) && isValidCustomMediaUrl(a?.dataUrl)) {
        return a.dataUrl.trim();
      }
    }
    for (const a of assetList) {
      if (isValidCustomMediaUrl(a?.dataUrl)) return a.dataUrl.trim();
    }
    for (const a of assetList) {
      if (isValidMediaDataUrl(a?.dataUrl)) return a.dataUrl.trim();
    }
  }

  return '';
}

export function mergeCharacterForPushWithStoredMedia(
  c: CharacterCard,
  stored?: Awaited<ReturnType<typeof loadAllCharAssetsFromIdb>>[string] | null
): CharacterCard {
  const sanitizedCardAssets = Array.isArray(c.assets)
    ? c.assets.filter((a) => isValidMediaDataUrl(a?.dataUrl))
    : [];
  const sanitizedCardExprs = c.expressionImages
    ? Object.fromEntries(
        Object.entries(c.expressionImages).filter(([, e]) => isValidMediaDataUrl(e?.dataUrl))
      )
    : undefined;

  if (!stored) {
    const directAvatar = pickPreferredAvatarSrc(c.avatar, '');
    const resolvedAvatar =
      directAvatar || pickFallbackAvatarFromCharacterMedia(sanitizedCardAssets, sanitizedCardExprs);
    return {
      ...c,
      avatar: resolvedAvatar,
      assets: sanitizedCardAssets,
      expressionImages:
        sanitizedCardExprs && Object.keys(sanitizedCardExprs).length > 0
          ? sanitizedCardExprs
          : undefined,
    };
  }

  const sanitizedStoredAssets = Array.isArray(stored.assets)
    ? stored.assets.filter((a) => isValidMediaDataUrl(a?.dataUrl))
    : [];
  const sanitizedStoredExprs = stored.expressionImages
    ? Object.fromEntries(
        Object.entries(stored.expressionImages).filter(([, e]) => isValidMediaDataUrl(e?.dataUrl))
      )
    : undefined;

  const mergedExprTombs = mergeDeletionTombstones(
    stored.deletedExpressionTombstones,
    c.deletedExpressionTombstones
  );
  const mergedAssetTombs = mergeDeletionTombstones(
    stored.deletedAssetTombstones,
    c.deletedAssetTombstones
  );
  const storedHasCustom =
    isValidCustomAvatarSrc(stored.avatar) ||
    sanitizedStoredAssets.some((a) => isValidCustomMediaUrl(a?.dataUrl)) ||
    Object.values(sanitizedStoredExprs || {}).some((e) => isValidCustomMediaUrl(e?.dataUrl)) ||
    Object.keys(stored.deletedExpressionTombstones || {}).length > 0 ||
    Object.keys(stored.deletedAssetTombstones || {}).length > 0;
  const cardExprsForPush = storedHasCustom
    ? Object.fromEntries(
        Object.entries(sanitizedCardExprs || {}).filter(([, e]) => isValidCustomMediaUrl(e?.dataUrl))
      )
    : sanitizedCardExprs;
  const cardAssetsForPush = storedHasCustom
    ? sanitizedCardAssets.filter((a) => isValidCustomMediaUrl(a?.dataUrl))
    : sanitizedCardAssets;
  const mergedExpr = mergeExpressionImageMaps(
    sanitizedStoredExprs,
    cardExprsForPush,
    mergedExprTombs
  );
  const mergedAssets = mergeCharAssetsWithTombstones(
    sanitizedStoredAssets,
    cardAssetsForPush,
    mergedAssetTombs
  );
  const directAvatar = pickPreferredAvatarSrc(c.avatar, stored.avatar);
  const resolvedAvatar =
    directAvatar || pickFallbackAvatarFromCharacterMedia(mergedAssets, mergedExpr);
  return {
    ...c,
    avatar: resolvedAvatar,
    assets: mergedAssets,
    expressionImages: Object.keys(mergedExpr).length > 0 ? mergedExpr : undefined,
    ...(Object.keys(mergedExprTombs).length > 0
      ? { deletedExpressionTombstones: mergedExprTombs }
      : {}),
    ...(Object.keys(mergedAssetTombs).length > 0
      ? { deletedAssetTombstones: mergedAssetTombs }
      : {}),
  };
}

export interface HealBrokenCharacterBlobsResult {
  healedCount: number;
  healedCharIds: string[];
  fallbackRecoveredCharIds: string[];
  characters: CharacterCard[];
  updated: boolean;
}

function parseInlineBlobToken(raw: unknown): { sha256: string; mimeType: string } | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith(INLINE_BLOB_TOKEN_PREFIX)) return null;
  const rest = trimmed.slice(INLINE_BLOB_TOKEN_PREFIX.length);
  const colonIdx = rest.indexOf(':');
  const sha = (colonIdx >= 0 ? rest.slice(0, colonIdx) : rest).trim().toLowerCase();
  const mime = (colonIdx >= 0 ? rest.slice(colonIdx + 1) : 'image/png').trim() || 'image/png';
  if (!/^[a-f0-9]{64}$/.test(sha)) return null;
  return { sha256: sha, mimeType: mime };
}

/**
 * Scans local `characters` and IndexedDB `char_assets` on sync startup,
 * directly downloads any leftover `__rona_blob__:<sha256>:<mime>` tokens from
 * `/api/sync/blobs/:sha256`, and safely recovers empty representative avatars from
 * remaining valid `char_assets` or `expressionImages`.
 */
export async function healLocalBrokenCharacterBlobs(
  settings: PcConnSettings | null | undefined,
  characters: CharacterCard[],
  opts?: {
    loadCharAssets?: () => Promise<Awaited<ReturnType<typeof loadAllCharAssetsFromIdb>> | null>;
    saveCharAssets?: typeof saveCharAssetsToIdb;
    downloadBlob?: (
      conn: PcConnSettings,
      sha256: string,
      fallbackMime?: string
    ) => Promise<string | null>;
    onHealedCharacters?: (nextChars: CharacterCard[]) => void;
  }
): Promise<HealBrokenCharacterBlobsResult> {
  const safeChars = Array.isArray(characters) ? characters : [];
  const loadFn =
    opts?.loadCharAssets ??
    (typeof indexedDB !== 'undefined' ? loadAllCharAssetsFromIdb : null);
  const saveFn =
    opts?.saveCharAssets ??
    (typeof indexedDB !== 'undefined' ? saveCharAssetsToIdb : null);
  const downloadFn = opts?.downloadBlob ?? downloadBlobAsDataUrl;
  const canDownload = Boolean(settings && resolvePcServerBase(settings));

  const storedMap = loadFn
    ? await loadFn().catch(
        () => ({} as Awaited<ReturnType<typeof loadAllCharAssetsFromIdb>>)
      )
    : ({} as Awaited<ReturnType<typeof loadAllCharAssetsFromIdb>>);

  const blobCache = new Map<string, string | null>();
  const tryRestoreToken = async (raw?: string | null): Promise<string | null> => {
    const parsed = parseInlineBlobToken(raw);
    if (!parsed || !canDownload || !settings) return null;
    if (blobCache.has(parsed.sha256)) {
      return blobCache.get(parsed.sha256) ?? null;
    }
    let restored = await downloadFn(settings, parsed.sha256, parsed.mimeType).catch(() => null);
    if (!restored) {
      await new Promise<void>((resolve) => setTimeout(resolve, 180));
      restored = await downloadFn(settings, parsed.sha256, parsed.mimeType).catch(() => null);
    }
    blobCache.set(parsed.sha256, restored && isValidMediaDataUrl(restored) ? restored : null);
    return blobCache.get(parsed.sha256) ?? null;
  };

  const restoreAssetsList = async (
    list?: CharacterCard['assets'] | null
  ): Promise<{ list: CharacterCard['assets']; healed: boolean }> => {
    if (!Array.isArray(list) || list.length === 0) return { list: [], healed: false };
    let healed = false;
    const out: CharacterCard['assets'] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      if (parseInlineBlobToken(item.dataUrl)) {
        const restored = await tryRestoreToken(item.dataUrl);
        if (restored) {
          out.push({ ...item, dataUrl: restored });
          healed = true;
          continue;
        }
      }
      if (isValidMediaDataUrl(item.dataUrl)) {
        out.push(item);
      }
    }
    return { list: out, healed };
  };

  const restoreExprMap = async (
    map?: CharacterCard['expressionImages'] | null
  ): Promise<{ map: Record<string, NonNullable<CharacterCard['expressionImages']>[string]>; healed: boolean }> => {
    const out: Record<string, NonNullable<CharacterCard['expressionImages']>[string]> = {};
    if (!map || typeof map !== 'object') return { map: out, healed: false };
    let healed = false;
    for (const [key, entry] of Object.entries(map)) {
      if (!entry || typeof entry !== 'object') continue;
      if (parseInlineBlobToken(entry.dataUrl)) {
        const restored = await tryRestoreToken(entry.dataUrl);
        if (restored) {
          out[key] = { ...entry, dataUrl: restored };
          healed = true;
          continue;
        }
      }
      if (isValidMediaDataUrl(entry.dataUrl)) {
        out[key] = entry;
      }
    }
    return { map: out, healed };
  };

  const nextCharacters: CharacterCard[] = [...safeChars];
  const healedCharIds: string[] = [];
  const fallbackRecoveredCharIds: string[] = [];
  let anyStateUpdated = false;

  for (let idx = 0; idx < safeChars.length; idx += 1) {
    const c = safeChars[idx];
    if (!c?.id) continue;
    const stored = storedMap?.[c.id];

    const rawCardHasToken = hasUnrestoredInlineBlobToken(c);
    const rawStoredHasToken = stored ? hasUnrestoredInlineBlobToken(stored) : false;
    const rawCardAvatarBroken = isUnhydratedOrInvalidAvatarSrc(c.avatar);
    const rawStoredAvatarBroken = stored ? isUnhydratedOrInvalidAvatarSrc(stored.avatar) : true;

    const needsScan =
      rawCardHasToken ||
      rawStoredHasToken ||
      rawCardAvatarBroken ||
      (Boolean(stored) && rawStoredAvatarBroken);
    if (!needsScan) continue;

    const restoredCardAvatar = (await tryRestoreToken(c.avatar)) || c.avatar;
    const restoredStoredAvatar = stored
      ? (await tryRestoreToken(stored.avatar)) || stored.avatar
      : '';

    const cardAssetsRes = await restoreAssetsList(c.assets);
    const storedAssetsRes = await restoreAssetsList(stored?.assets);
    const cardExprRes = await restoreExprMap(c.expressionImages);
    const storedExprRes = await restoreExprMap(stored?.expressionImages);

    const mergedExprTombs = mergeDeletionTombstones(
      stored?.deletedExpressionTombstones,
      c.deletedExpressionTombstones
    );
    const mergedAssetTombs = mergeDeletionTombstones(
      stored?.deletedAssetTombstones,
      c.deletedAssetTombstones
    );
    const mergedAssets = mergeCharAssetsWithTombstones(
      storedAssetsRes.list,
      cardAssetsRes.list,
      mergedAssetTombs
    );
    const mergedExpr = mergeExpressionImageMaps(
      storedExprRes.map,
      cardExprRes.map,
      mergedExprTombs
    );

    const directAvatar = pickPreferredAvatarSrc(restoredCardAvatar, restoredStoredAvatar);
    let finalAvatar = directAvatar;
    let recoveredViaFallback = false;
    if (!finalAvatar) {
      const fb = pickFallbackAvatarFromCharacterMedia(mergedAssets, mergedExpr);
      if (fb) {
        finalAvatar = fb;
        recoveredViaFallback = true;
      }
    }

    const avatarHealed = Boolean(finalAvatar) && finalAvatar !== (c.avatar || '').trim();
    const idbAvatarHealed =
      Boolean(finalAvatar) && finalAvatar !== ((stored?.avatar || '').trim());
    const mediaHealed =
      cardAssetsRes.healed ||
      storedAssetsRes.healed ||
      cardExprRes.healed ||
      storedExprRes.healed;

    if (avatarHealed || mediaHealed || recoveredViaFallback) {
      nextCharacters[idx] = {
        ...c,
        ...(finalAvatar ? { avatar: finalAvatar } : {}),
        ...(mergedAssets.length > 0 || cardAssetsRes.healed ? { assets: mergedAssets } : {}),
        ...(Object.keys(mergedExpr).length > 0
          ? { expressionImages: mergedExpr }
          : {}),
      };
      anyStateUpdated = true;
      healedCharIds.push(c.id);
      if (recoveredViaFallback) {
        fallbackRecoveredCharIds.push(c.id);
      }
    }

    if (
      saveFn &&
      (avatarHealed || idbAvatarHealed || mediaHealed || recoveredViaFallback) &&
      (isValidAvatarSrc(finalAvatar) ||
        mergedAssets.length > 0 ||
        Object.keys(mergedExpr).length > 0)
    ) {
      await saveFn(
        c.id,
        mergedAssets,
        isValidAvatarSrc(finalAvatar) ? finalAvatar : '',
        Object.keys(mergedExpr).length > 0 ? mergedExpr : undefined,
        {
          deletedExpressionTombstones: mergedExprTombs,
          deletedAssetTombstones: mergedAssetTombs,
        }
      ).catch(() => undefined);
    }
  }

  if (anyStateUpdated) {
    opts?.onHealedCharacters?.(nextCharacters);
  }

  return {
    healedCount: healedCharIds.length,
    healedCharIds,
    fallbackRecoveredCharIds,
    characters: nextCharacters,
    updated: anyStateUpdated,
  };
}

async function syncFetch(
  settings: PcConnSettings,
  path: string,
  init: RequestInit & { timeoutMs?: number; stageLabel?: string } = {}
): Promise<Response> {
  const base = resolvePcServerBase(settings);
  if (!base) throw new Error('PC 서버 주소가 설정되어 있지 않습니다.');
  const doFetch: typeof fetch = getNativeWebViewFetch() || fetch;
  const headers = new Headers(init.headers || {});
  const desktopBinding = isDesktopApp() ? getDesktopLoopbackServerBinding() : null;
  const token = sanitizeBearerToken(desktopBinding?.authToken || settings.pcServerAccessToken);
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
  const displayStage = stageLabel || '동기화 요청';
  try {
    return await doFetch(`${base}${path}`, { ...fetchInit, headers, signal: ctrl.signal });
  } catch (err) {
    if (timedOut) {
      throw new Error(`동기화 시간 초과 (${displayStage})`);
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (/aborted without reason|AbortError/i.test(rawMsg)) {
      throw new Error(`동기화 요청 중단 (${displayStage})`);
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

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mimeType: string } | null {
  const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  try {
    const cleanBase64 = m[2].replace(/\s+/g, '');
    const bin = atob(cleanBase64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return { bytes, mimeType: m[1] || 'image/png' };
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
  | { ok: true; bytes: Uint8Array; mimeType: string }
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
        lastReason = res.status === 404 ? '파일 미존재' : '로컬 미디어 파일을 읽을 수 없습니다';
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
        (blob.type && (blob.type.startsWith('image/') || blob.type.startsWith('video/'))
          ? blob.type
          : '') ||
        item?.mimeType ||
        'application/octet-stream';
      return {
        ok: true,
        bytes,
        mimeType,
      };
    } catch (err) {
      lastReason = err instanceof Error ? err.message : String(err);
    }
  }

  return { ok: false, reason: lastReason };
}

export function buildRawBlobUploadInit(
  bytes: Uint8Array,
  mimeType: string,
  stageLabel = '미디어 파일'
): RequestInit & { timeoutMs: number; stageLabel: string } {
  const cleanMime = (mimeType || '').trim() || 'application/octet-stream';
  return {
    method: 'PUT',
    headers: { 'Content-Type': cleanMime },
    body: bytes as unknown as BodyInit,
    timeoutMs: Math.max(DEFAULT_SYNC_TIMEOUT_MS, 180_000),
    stageLabel: `${stageLabel} 업로드`,
  };
}

export function selectUnsyncedGalleryItemsNewestFirst<
  T extends Pick<GeneratedImageItem, 'id' | 'createdAt' | 'prompt' | 'dataUrl' | 'nativePath'> &
    Partial<Pick<GeneratedImageItem, 'hasFullDataUrl' | 'thumbnailDataUrl'>>
>(
  galleryItems: readonly T[],
  syncedHashes: Record<string, SyncedHashEntry>,
  opts?: {
    hubPresentGalleryIds?: ReadonlySet<string> | null;
    hubDeletedGalleryIds?: ReadonlySet<string> | null;
    tombstones?: Record<string, SyncTombstoneEntry>;
    ignorePermanentlySkipped?: boolean;
  }
): T[] {
  const withTime = galleryItems
    .filter((item) =>
      Boolean(
        item?.id &&
          (item.dataUrl || item.nativePath || item.hasFullDataUrl || item.thumbnailDataUrl)
      )
    )
    .map((item, idx) => ({
      item,
      idx,
      ts: Date.parse(item.createdAt || '') || 0,
    }));
  withTime.sort((a, b) => (b.ts !== a.ts ? b.ts - a.ts : a.idx - b.idx));
  const out: T[] = [];
  const hubPresent = opts?.hubPresentGalleryIds ?? null;
  const hubDeleted = opts?.hubDeletedGalleryIds ?? null;
  const tombs = opts?.tombstones;
  for (const { item } of withTime) {
    const gKey = `galleryMeta:${item.id}`;
    if (tombs?.[gKey]?.deleted || hubDeleted?.has(item.id)) {
      continue;
    }
    const prevEntry = syncedHashes[gKey];
    if (hubPresent !== null && !hubPresent.has(item.id)) {
      if (prevEntry?.permanentlySkipped && !opts?.ignorePermanentlySkipped) {
        continue;
      }
      out.push(item);
      continue;
    }
    const gItemHash = hashSyncPayload({ id: item.id, createdAt: item.createdAt, prompt: item.prompt });
    if (prevEntry?.permanentlySkipped || prevEntry?.hash === gItemHash) {
      continue;
    }
    out.push(item);
  }
  return out;
}

type BlobUploadOutcome =
  | { ok: true; sha256: string; mimeType: string }
  | { ok: false; reason: string };

async function ensureBlobUploadedDetailed(
  settings: PcConnSettings,
  source: string,
  stageLabel = '미디어 파일',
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
    const putRes = await syncFetch(
      settings,
      `/api/sync/blobs/${sha}`,
      buildRawBlobUploadInit(resolved.bytes, resolved.mimeType, stageLabel)
    );
    if (!putRes.ok) {
      let detail = formatSyncHttpReason('미디어 파일 업로드', putRes.status);
      try {
        const errJson = (await putRes.json()) as { error?: { message?: string } };
        if (errJson?.error?.message) detail = errJson.error.message;
      } catch {
        /* 본문 없음 */
      }
      if (putRes.status === 413) {
        const mb = (resolved.bytes.byteLength / (1024 * 1024)).toFixed(1);
        detail = `파일 크기 제한 초과 (${mb}MB)`;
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
  stageLabel = '미디어 파일',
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
    const out = Array.from<unknown>({ length: value.length });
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
        const normalizedSha = sha.toLowerCase();
        const normalizedMime = mime || 'image/png';
        let restored = await downloadBlobAsDataUrl(settings, normalizedSha, normalizedMime);
        if (!restored) {
          await new Promise<void>((resolve) => setTimeout(resolve, 250));
          restored = await downloadBlobAsDataUrl(settings, normalizedSha, normalizedMime);
        }
        if (restored) return restored;
      }
    }
    return value;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const out = Array.from<unknown>({ length: value.length });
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
  const charCount =
    (snap.characters || []).filter((c) => c?.id && !isUnmodifiedDefaultCharacter(c)).length +
    (snap.personas || []).filter((p) => p?.id && !isUnmodifiedDefaultPersona(p)).length +
    (snap.groupWorldviews || []).filter((w) => Boolean(w?.id)).length +
    (isUnmodifiedDefaultUserProfile(
      snap.activePersonaId || '',
      snap.userPersonaName || '',
      snap.personas || []
    )
      ? 0
      : 1);

  let chatCount = (snap.groupSessions || []).filter((g) => Boolean(g?.id)).length;
  for (const list of Object.values(snap.sessionsByChar || {})) {
    for (const s of list || []) {
      if (s?.id && !isUnmodifiedInitialSoloSession(s)) {
        chatCount += 1;
      }
    }
  }

  const explicitBindingsTs =
    typeof snap.agentBindingsUpdatedAt === 'number' && snap.agentBindingsUpdatedAt > 0
      ? snap.agentBindingsUpdatedAt
      : loadAgentBindingsUpdatedAt();
  const hasAgentBindingsRecord =
    Boolean(snap.activeChatAgentId || snap.activeWorkshopAgentId) ||
    explicitBindingsTs > LEGACY_ENTITY_BASELINE_TS;
  const explicitPrefixTs =
    typeof snap.imgPromptPrefixUpdatedAt === 'number' && snap.imgPromptPrefixUpdatedAt > 0
      ? snap.imgPromptPrefixUpdatedAt
      : loadImgPrefixPresetsUpdatedAt();
  const hasImgPrefixRecord =
    explicitPrefixTs > LEGACY_ENTITY_BASELINE_TS ||
    Boolean((snap.imgPromptPrefix || '').trim()) ||
    (Array.isArray(snap.imgPromptPrefixPresets) &&
      snap.imgPromptPrefixPresets.some((p) => Boolean(p && !String(p.id || '').startsWith('preset-default'))));
  const explicitDisplayTs =
    typeof snap.displayPrefsUpdatedAt === 'number' && snap.displayPrefsUpdatedAt > 0
      ? snap.displayPrefsUpdatedAt
      : loadDisplayPrefsUpdatedAt();
  const hasDisplayPrefsRecord =
    snap.showSensitiveContent === true || explicitDisplayTs > LEGACY_ENTITY_BASELINE_TS;

  const presetCount =
    (snap.presets || []).filter((p) => Boolean(p?.id)).length +
    (snap.risuModules || []).filter((m) => Boolean(m?.id)).length +
    Object.keys(snap.sdPerModelSettings || {}).length +
    (snap.customAgents || []).filter((a) => a?.id && !isUnmodifiedDefaultAgent(a)).length +
    (snap.customSkills || []).filter((s) => s?.id && !isUnmodifiedDefaultSkill(s)).length +
    (hasAgentBindingsRecord ? 1 : 0) +
    (hasImgPrefixRecord ? 1 : 0) +
    (hasDisplayPrefsRecord ? 1 : 0);

  const secretEntryCount = Object.values(snap.apiSecrets || {}).some(
    (e) => Boolean(e?.value?.trim()) || Boolean(e?.clearedAt && e.clearedAt > 0)
  )
    ? 1
    : 0;

  const explicitHypaActiveTs =
    typeof snap.activeHypaPresetUpdatedAt === 'number' && snap.activeHypaPresetUpdatedAt > 0
      ? snap.activeHypaPresetUpdatedAt
      : loadActiveHypaPresetUpdatedAt();
  const hasHypaActiveRecord = Boolean(
    snap.activeHypaPresetId &&
      (snap.activeHypaPresetId !== 'hypa-balanced' || explicitHypaActiveTs > LEGACY_ENTITY_BASELINE_TS)
  );

  return {
    characters: charCount,
    chats: chatCount,
    ltm:
      (snap.ltmMemories || []).filter((m) => Boolean(m?.id)).length +
      (snap.hypaPresets || []).filter((hp) => Boolean(hp?.id)).length +
      (hasHypaActiveRecord ? 1 : 0),
    presets: presetCount,
    galleryMeta: 0,
    risuData: 0,
    companion: 0,
    secrets: secretEntryCount,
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

export async function downloadBlobAsDataUrlDetailed(
  settings: PcConnSettings,
  sha256: string,
  fallbackMime = 'image/png'
): Promise<{ ok: true; dataUrl: string; sizeBytes: number; mimeType: string } | { ok: false; reason: string }> {
  try {
    const res = await syncFetch(settings, `/api/sync/blobs/${sha256}`, {
      method: 'GET',
      timeoutMs: 180_000,
      stageLabel: '원격 미디어 파일 다운로드',
    });
    if (!res.ok) {
      return {
        ok: false,
        reason:
          res.status === 404
            ? '원격 미디어 파일을 찾을 수 없습니다'
            : formatSyncHttpReason('원격 미디어 파일 다운로드', res.status),
      };
    }
    const rawCt = (res.headers.get('content-type') || '').split(';')[0]?.trim() || '';
    const mime = rawCt && rawCt !== 'application/octet-stream' ? rawCt : fallbackMime || 'image/png';
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength === 0) {
      return { ok: false, reason: '빈 이미지 바이너리 응답(0B)' };
    }
    return {
      ok: true,
      dataUrl: bytesToDataUrl(bytes, mime),
      sizeBytes: bytes.byteLength,
      mimeType: mime,
    };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

async function downloadBlobAsDataUrl(settings: PcConnSettings, sha256: string, fallbackMime = 'image/png'): Promise<string | null> {
  const res = await downloadBlobAsDataUrlDetailed(settings, sha256, fallbackMime);
  return res.ok ? res.dataUrl : null;
}

async function ensureRawBytesUploadedDetailed(
  settings: PcConnSettings,
  bytes: Uint8Array,
  mimeType = 'application/octet-stream',
  stageLabel = 'RisuAI 파일'
): Promise<BlobUploadOutcome> {
  if (!bytes || bytes.byteLength === 0) {
    return { ok: false, reason: '빈 바이너리 데이터(0B)' };
  }
  const sha = await sha256Hex(bytes);
  const head = await syncFetch(settings, `/api/sync/blobs/${sha}`, {
    method: 'HEAD',
    timeoutMs: 12_000,
    stageLabel: `${stageLabel} 확인`,
  }).catch(() => null);
  if (head && head.ok) {
    return { ok: true, sha256: sha, mimeType };
  }
  try {
    const putRes = await syncFetch(
      settings,
      `/api/sync/blobs/${sha}`,
      buildRawBlobUploadInit(bytes, mimeType, stageLabel)
    );
    if (!putRes.ok) {
      let detail = formatSyncHttpReason('RisuAI 파일 업로드', putRes.status);
      try {
        const errJson = (await putRes.json()) as { error?: { message?: string } };
        if (errJson?.error?.message) detail = errJson.error.message;
      } catch {
        /* 본문 없음 */
      }
      return { ok: false, reason: detail };
    }
    return { ok: true, sha256: sha, mimeType };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

export async function downloadBlobAsBytesDetailed(
  settings: PcConnSettings,
  sha256: string
): Promise<{ ok: true; bytes: Uint8Array; mimeType: string } | { ok: false; reason: string }> {
  const expected = (sha256 || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expected)) {
    return { ok: false, reason: '올바르지 않은 블롭 SHA-256 해시' };
  }
  try {
    const res = await syncFetch(settings, `/api/sync/blobs/${expected}`, {
      method: 'GET',
      timeoutMs: 180_000,
      stageLabel: '원격 동기화 파일 다운로드',
    });
    if (!res.ok) {
      return {
        ok: false,
        reason:
          res.status === 404
            ? '원격 동기화 파일을 찾을 수 없습니다'
            : formatSyncHttpReason('원격 동기화 파일 다운로드', res.status),
      };
    }
    const mimeType = (res.headers.get('content-type') || '').split(';')[0]?.trim() || 'application/octet-stream';
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength === 0) {
      return { ok: false, reason: '빈 바이너리 응답(0B)' };
    }
    const actual = await sha256Hex(bytes);
    if (actual !== expected) {
      return {
        ok: false,
        reason: `블롭 무결성 불일치 (${actual.slice(0, 8)} != ${expected.slice(0, 8)})`,
      };
    }
    return { ok: true, bytes, mimeType };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

interface RisuLedgerEntry {
  store: RisuStorageStoreKind;
  storageKey: string;
  sha256: string;
  updatedAt: number;
  sizeBytes: number;
  deletedAt?: number;
}

function loadRisuLedger(): Record<string, RisuLedgerEntry> {
  try {
    const raw = localStorage.getItem(RISU_LEDGER_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, RisuLedgerEntry>) : {};
  } catch {
    return {};
  }
}

function saveRisuLedger(ledger: Record<string, RisuLedgerEntry>): void {
  try {
    localStorage.setItem(RISU_LEDGER_KEY, JSON.stringify(ledger));
  } catch {
    /* 무시 */
  }
}

function isValidRisuEntryPayload(v: unknown): v is RisuSyncEntryPayload {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    o.kind === 'risuEntry' &&
    (o.store === 'main' || o.store === 'inlay') &&
    typeof o.storageKey === 'string' &&
    o.storageKey.trim().length > 0 &&
    typeof o.blobSha256 === 'string' &&
    /^[a-fA-F0-9]{64}$/.test(o.blobSha256)
  );
}

export async function syncRisuDataWithHub(
  settings: PcConnSettings,
  deviceId: string,
  pulledRisuRecords: SyncRecord[],
  tombstones: Record<string, SyncTombstoneEntry>,
  syncedHashes: Record<string, SyncedHashEntry>,
  opts?: {
    pullOnly?: boolean;
    pushOnly?: boolean;
    forceFullPull?: boolean;
    retryFailed?: boolean;
    preStatusRisuCount?: number;
    now?: number;
    adapter?: RisuStorageAdapter;
    onProgress?: (text: string) => void;
  }
): Promise<RonaSyncRisuSummary & { dbUpdated: boolean; tombstonesMutated: boolean }> {
  const adapter = opts?.adapter ?? createDefaultRisuStorageAdapter();
  const now = opts?.now ?? Date.now();
  const ledger = loadRisuLedger();
  let ledgerDirty = false;
  let localMtimeDirty = false;
  let tombstonesMutated = false;

  await adapter.flushLiveIframe?.().catch(() => undefined);
  await detectAndRecordRisuLocalChanges({
    adapter,
    now,
    untrackedBaselineTs:
      pulledRisuRecords.length > 0 && !opts?.pushOnly ? LEGACY_ENTITY_BASELINE_TS : undefined,
  }).catch(() => undefined);
  const localMtimeMap = loadRisuLocalMtimeMap();
  const reassertRisuTombstones: SyncPushChange[] = [];

  const resolveLocalRisuMtime = (
    recordId: string,
    localSha: string,
    opfsLastModified?: number
  ): number => {
    const opfsTs =
      typeof opfsLastModified === 'number' && Number.isFinite(opfsLastModified) && opfsLastModified > 0
        ? Math.round(opfsLastModified)
        : 0;
    if (opfsTs > 0) return opfsTs;
    const tracked = localMtimeMap[recordId];
    if (
      tracked &&
      tracked.sha256 === localSha &&
      Number.isFinite(tracked.modifiedAt) &&
      tracked.modifiedAt > 0
    ) {
      return Math.round(tracked.modifiedAt);
    }
    return 0;
  };
  let pushed = 0;
  let pulled = 0;
  let failedPush = 0;
  let failedPull = 0;
  let dbUpdated = false;
  const failureReasons: string[] = [];
  const pushReason = (r: string) => {
    if (r && !failureReasons.includes(r) && failureReasons.length < 3) {
      failureReasons.push(r);
    }
  };

  const listAllLocalKeys = async (): Promise<Array<{ store: RisuStorageStoreKind; storageKey: string; recordId: string }>> => {
    const out: Array<{ store: RisuStorageStoreKind; storageKey: string; recordId: string }> = [];
    for (const store of ['main', 'inlay'] as const) {
      const keys = await adapter.listKeys(store).catch(() => []);
      for (const storageKey of keys) {
        if (!isSyncableRisuKey(store, storageKey)) continue;
        out.push({ store, storageKey, recordId: buildRisuSyncRecordId(store, storageKey) });
      }
    }
    // Put database/database.bin first so main DB is always prioritized cleanly
    out.sort((a, b) => {
      const aMain = a.store === 'main' && a.storageKey === 'database/database.bin' ? 0 : 1;
      const bMain = b.store === 'main' && b.storageKey === 'database/database.bin' ? 0 : 1;
      if (aMain !== bMain) return aMain - bMain;
      return a.recordId.localeCompare(b.recordId);
    });
    return out;
  };

  const initialLocalList = await listAllLocalKeys();
  const hubById = new Map<string, SyncRecord>();
  const ingestHubRecords = (list: SyncRecord[]) => {
    for (const r of list) {
      if (!r || r.namespace !== 'risuData' || !r.id) continue;
      const prev = hubById.get(r.id);
      if (!prev || (r.cursor || 0) >= (prev.cursor || 0)) {
        hubById.set(r.id, r);
      }
    }
  };
  ingestHubRecords(pulledRisuRecords);

  // Full Reconcile pull when hub RisuAI record count differs from local (added or deleted), or on forced/retry sync
  const preHubCount = opts?.preStatusRisuCount ?? -1;
  const needReconcilePull =
    !opts?.pushOnly &&
    (Boolean(opts?.forceFullPull) ||
      Boolean(opts?.retryFailed) ||
      (preHubCount >= 0 && preHubCount !== initialLocalList.length) ||
      (preHubCount > 0 && pulledRisuRecords.length === 0));

  if (needReconcilePull) {
    const recRes = await syncFetch(settings, '/api/sync/pull', {
      method: 'POST',
      stageLabel: 'RisuAI 데이터 보정',
      body: JSON.stringify({ sinceCursor: 0, namespaces: ['risuData'] }),
    }).catch(() => null);
    if (recRes && recRes.ok) {
      const recJson = (await recRes.json()) as { records?: SyncRecord[] };
      if (Array.isArray(recJson.records)) {
        ingestHubRecords(recJson.records);
      }
    }
  }

  // 1) Pull & Reconcile remote -> local (with LWW timestamp check + safety backup for database.bin)
  if (!opts?.pushOnly && hubById.size > 0) {
    const remoteRecords = Array.from(hubById.values());
    for (let i = 0; i < remoteRecords.length; i += 1) {
      const rec = remoteRecords[i];
      const recKey = `risuData:${rec.id}`;
      const isDeleted = rec.deleted === true || (typeof rec.deletedAt === 'number' && rec.deletedAt > 0);
      const remoteTs =
        typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) && rec.updatedAt > 0
          ? Math.round(rec.updatedAt)
          : 0;

      if (isDeleted) {
        const delTs =
          typeof rec.deletedAt === 'number' && Number.isFinite(rec.deletedAt) && rec.deletedAt > 0
            ? Math.round(rec.deletedAt)
            : remoteTs || now;
        const led = ledger[rec.id];
        const matchedLocal = initialLocalList.find((e) => e.recordId === rec.id);
        const parsedId = parseRisuSyncRecordId(rec.id);
        const target = led?.storageKey
          ? { store: led.store, storageKey: led.storageKey }
          : matchedLocal
            ? { store: matchedLocal.store, storageKey: matchedLocal.storageKey }
            : parsedId;
        let localSurvivesDelete = false;
        if (target && target.storageKey && target.storageKey !== 'database/database.bin') {
          const localEntry = await adapter.readEntry(target.store, target.storageKey).catch(() => null);
          if (localEntry && localEntry.bytes.byteLength > 0) {
            const curSha = await sha256Hex(localEntry.bytes);
            const localTs =
              led && led.sha256 === curSha
                ? led.updatedAt
                : resolveLocalRisuMtime(rec.id, curSha, localEntry.lastModified) || led?.updatedAt || 0;
            if (localTs > delTs) {
              localSurvivesDelete = true;
            }
          }
        }
        if (localSurvivesDelete) {
          if (tombstones[recKey] && tombstones[recKey].deletedAt <= delTs) {
            delete tombstones[recKey];
            tombstonesMutated = true;
          }
          delete syncedHashes[recKey];
          continue;
        }
        const prevTomb = tombstones[recKey];
        if (!prevTomb || delTs > prevTomb.deletedAt) {
          tombstones[recKey] = { deleted: true, deletedAt: delTs };
          tombstonesMutated = true;
        }
        if (target && target.storageKey !== 'database/database.bin' && (!led || !led.deletedAt) && (!led || delTs >= led.updatedAt)) {
          await adapter.deleteEntry(target.store, target.storageKey).catch(() => undefined);
          ledger[rec.id] = {
            store: target.store,
            storageKey: target.storageKey,
            sha256: led?.sha256 || '',
            sizeBytes: led?.sizeBytes || 0,
            deletedAt: delTs,
            updatedAt: delTs,
          };
          ledgerDirty = true;
        } else if (led && !led.deletedAt && delTs >= led.updatedAt) {
          ledger[rec.id] = { ...led, deletedAt: delTs, updatedAt: delTs };
          ledgerDirty = true;
        }
        if (rec.id in localMtimeMap) {
          delete localMtimeMap[rec.id];
          localMtimeDirty = true;
        }
        delete syncedHashes[recKey];
        continue;
      }

      if (!isValidRisuEntryPayload(rec.payload)) continue;
      const payload = rec.payload;
      const remoteSha = payload.blobSha256.toLowerCase();

      const localTomb = tombstones[recKey];
      if (localTomb?.deleted && remoteTs <= localTomb.deletedAt) {
        if (!opts?.pullOnly) {
          reassertRisuTombstones.push({
            id: rec.id,
            namespace: 'risuData',
            updatedAt: localTomb.deletedAt,
            deleted: true,
            deletedAt: localTomb.deletedAt,
          });
        }
        continue;
      }

      const existingLocal = await adapter.readEntry(payload.store, payload.storageKey).catch(() => null);
      let localSha = '';
      let localUpdatedAt = 0;
      if (existingLocal && existingLocal.bytes.byteLength > 0) {
        localSha = await sha256Hex(existingLocal.bytes);
        const led = ledger[rec.id];
        const recordedModifiedAt = resolveLocalRisuMtime(
          rec.id,
          localSha,
          existingLocal.lastModified
        );
        if (led && !led.deletedAt && led.sha256 === localSha) {
          localUpdatedAt = led.updatedAt;
        } else if (recordedModifiedAt > 0) {
          // 실제 파일 수정 시각(OPFS lastModified 또는 mtime 원장)만 신뢰합니다.
          localUpdatedAt = recordedModifiedAt;
        } else if (led && led.updatedAt > 0 && remoteTs > led.updatedAt) {
          // 미추적 로컬 변경본은 Pull 시각(now)으로 부풀리지 않고 마지막 동기화 시각으로 비교합니다.
          localUpdatedAt = led.updatedAt;
        } else {
          localUpdatedAt = led?.updatedAt || 0;
        }
      }

      if (localSha && localSha === remoteSha) {
        // Already byte-identical
        const nextTs = Math.max(localUpdatedAt, remoteTs);
        if (!ledger[rec.id] || ledger[rec.id].sha256 !== remoteSha || ledger[rec.id].updatedAt < nextTs) {
          ledger[rec.id] = {
            store: payload.store,
            storageKey: payload.storageKey,
            sha256: remoteSha,
            updatedAt: nextTs,
            sizeBytes: payload.sizeBytes,
          };
          ledgerDirty = true;
        }
        if (!localMtimeMap[rec.id] || localMtimeMap[rec.id].sha256 !== remoteSha || localMtimeMap[rec.id].modifiedAt < nextTs) {
          localMtimeMap[rec.id] = { sha256: remoteSha, modifiedAt: nextTs };
          localMtimeDirty = true;
        }
        syncedHashes[recKey] = { hash: remoteSha, updatedAt: nextTs };
        continue;
      }

      // LWW conflict check: only when local has a genuinely newer real modification timestamp
      if (localSha && localUpdatedAt > remoteTs) {
        ledger[rec.id] = {
          store: payload.store,
          storageKey: payload.storageKey,
          sha256: localSha,
          updatedAt: localUpdatedAt,
          sizeBytes: existingLocal!.bytes.byteLength,
        };
        ledgerDirty = true;
        localMtimeMap[rec.id] = { sha256: localSha, modifiedAt: localUpdatedAt };
        localMtimeDirty = true;
        continue;
      }

      opts?.onProgress?.(`RisuAI 데이터 수신 중 (${i + 1}/${remoteRecords.length})...`);
      // Safety backup before overwriting an existing local database.bin
      if (
        existingLocal &&
        existingLocal.bytes.byteLength > 0 &&
        payload.store === 'main' &&
        payload.storageKey === 'database/database.bin'
      ) {
        await adapter
          .saveSafetyBackup?.({
            createdAt: now,
            reason: 'sync-pull-conflict',
            store: payload.store,
            storageKey: payload.storageKey,
            sha256: localSha,
            bytes: existingLocal.bytes,
          })
          .catch(() => undefined);
      }

      const dl = await downloadBlobAsBytesDetailed(settings, remoteSha);
      if (!dl.ok) {
        failedPull += 1;
        pushReason(dl.reason);
        continue;
      }
      try {
        await adapter.writeEntry(payload.store, payload.storageKey, dl.bytes, payload.valueType || 'binary');
        const appliedTs = remoteTs || now;
        ledger[rec.id] = {
          store: payload.store,
          storageKey: payload.storageKey,
          sha256: remoteSha,
          updatedAt: appliedTs,
          sizeBytes: dl.bytes.byteLength,
        };
        ledgerDirty = true;
        localMtimeMap[rec.id] = { sha256: remoteSha, modifiedAt: appliedTs };
        localMtimeDirty = true;
        syncedHashes[recKey] = { hash: remoteSha, updatedAt: appliedTs };
        if (localTomb) {
          delete tombstones[recKey];
          tombstonesMutated = true;
        }
        pulled += 1;
        if (payload.store === 'main' && payload.storageKey === 'database/database.bin') {
          dbUpdated = true;
        }
      } catch (writeErr) {
        failedPull += 1;
        pushReason(writeErr instanceof Error ? writeErr.message : String(writeErr));
      }
    }
  }

  // 2) Push local RisuAI entries & deletions -> hub (raw binary blob streaming)
  const currentLocalList = await listAllLocalKeys();
  const currentLocalIdSet = new Set(currentLocalList.map((e) => e.recordId));
  const hasLocalMainDb = currentLocalList.some(
    (e) => e.store === 'main' && e.storageKey === 'database/database.bin'
  );

  if (!opts?.pullOnly) {
    const pendingRisuChanges: SyncPushChange[] = [...reassertRisuTombstones];
    const flushRisuChanges = async (batch: SyncPushChange[]) => {
      if (batch.length === 0) return;
      const chunks = splitPushChangesIntoChunks(batch);
      for (let cIdx = 0; cIdx < chunks.length; cIdx += 1) {
        const body = JSON.stringify({ deviceId, changes: chunks[cIdx] });
        const pushRes = await syncFetch(settings, '/api/sync/push', {
          method: 'POST',
          stageLabel: `RisuAI 데이터 전송 (${cIdx + 1}/${chunks.length} 구간)`,
          body,
        });
        if (pushRes.ok) {
          pushed += chunks[cIdx].length;
          for (const ch of chunks[cIdx]) {
            const key = `risuData:${ch.id}`;
            if (ch.deleted || ch.deletedAt) {
              const delTs = ch.deletedAt || ch.updatedAt || now;
              delete syncedHashes[key];
              const prevLed = ledger[ch.id];
              if (prevLed) {
                ledger[ch.id] = { ...prevLed, deletedAt: delTs, updatedAt: delTs };
                ledgerDirty = true;
              }
            } else if (isValidRisuEntryPayload(ch.payload)) {
              const sha = ch.payload.blobSha256.toLowerCase();
              syncedHashes[key] = { hash: sha, updatedAt: ch.updatedAt };
              ledger[ch.id] = {
                store: ch.payload.store,
                storageKey: ch.payload.storageKey,
                sha256: sha,
                updatedAt: ch.updatedAt,
                sizeBytes: ch.payload.sizeBytes,
              };
              ledgerDirty = true;
              localMtimeMap[ch.id] = { sha256: sha, modifiedAt: ch.updatedAt };
              localMtimeDirty = true;
            }
          }
        } else {
          failedPush += chunks[cIdx].length;
          pushReason(formatSyncHttpReason('RisuAI 메타데이터 전송', pushRes.status));
        }
      }
    };

    // Propagate deletions of previously-synced non-DB assets/inlays when main DB still exists locally
    if (hasLocalMainDb) {
      for (const [recordId, led] of Object.entries(ledger)) {
        if (led.deletedAt || led.storageKey === 'database/database.bin') continue;
        if (currentLocalIdSet.has(recordId)) continue;
        const hubRec = hubById.get(recordId);
        if (hubRec?.deleted || (hubRec?.deletedAt && hubRec.deletedAt > 0)) {
          ledger[recordId] = { ...led, deletedAt: hubRec.deletedAt || now, updatedAt: hubRec.deletedAt || now };
          ledgerDirty = true;
          continue;
        }
        const existingTomb = tombstones[`risuData:${recordId}`];
        const delTs = existingTomb?.deleted && existingTomb.deletedAt > 0 ? existingTomb.deletedAt : now;
        if (!existingTomb?.deleted || existingTomb.deletedAt !== delTs) {
          tombstones[`risuData:${recordId}`] = { deleted: true, deletedAt: delTs };
          tombstonesMutated = true;
        }
        // Only mark ledger[recordId].deletedAt after flushRisuChanges succeeds (pushRes.ok)
        pendingRisuChanges.push({
          id: recordId,
          namespace: 'risuData',
          updatedAt: delTs,
          deleted: true,
          deletedAt: delTs,
        });
      }
    }

    for (let i = 0; i < currentLocalList.length; i += 1) {
      const { store, storageKey, recordId } = currentLocalList[i];
      const recKey = `risuData:${recordId}`;
      const hubRec = hubById.get(recordId);
      const hubDeleted = Boolean(hubRec?.deleted || (hubRec?.deletedAt && hubRec.deletedAt > 0));
      const entry = await adapter.readEntry(store, storageKey).catch(() => null);
      if (!entry || entry.bytes.byteLength === 0) continue;
      const sha = await sha256Hex(entry.bytes);
      const led = ledger[recordId];
      const recordedModifiedAt = resolveLocalRisuMtime(recordId, sha, entry.lastModified);

      const hubSha =
        hubRec && isValidRisuEntryPayload(hubRec.payload)
          ? hubRec.payload.blobSha256.toLowerCase()
          : '';
      const hubTs =
        hubRec && typeof hubRec.updatedAt === 'number' && Number.isFinite(hubRec.updatedAt)
          ? hubRec.updatedAt
          : 0;
      const hubDelTs =
        hubRec && typeof hubRec.deletedAt === 'number' && hubRec.deletedAt > 0
          ? hubRec.deletedAt
          : hubDeleted
            ? hubTs
            : 0;

      let entryUpdatedAt: number;
      if (led && !led.deletedAt && led.sha256 === sha) {
        entryUpdatedAt = led.updatedAt;
      } else if (recordedModifiedAt > 0) {
        entryUpdatedAt = recordedModifiedAt;
      } else if (hubRec && hubTs > 0) {
        entryUpdatedAt = led?.updatedAt || 0;
      } else {
        entryUpdatedAt = now;
      }

      const localTomb = tombstones[recKey];
      const effectiveDelTs = Math.max(localTomb?.deleted ? localTomb.deletedAt : 0, hubDelTs);
      if (effectiveDelTs > 0) {
        if (entryUpdatedAt <= effectiveDelTs) {
          continue;
        }
        if (localTomb?.deleted) {
          delete tombstones[recKey];
          tombstonesMutated = true;
        }
      }

      // Skip if hub already has exact same SHA-256 and ledger/hashes are already up-to-date
      if (hubSha === sha) {
        if (!led || led.sha256 !== sha || led.updatedAt < hubTs) {
          ledger[recordId] = {
            store,
            storageKey,
            sha256: sha,
            updatedAt: Math.max(entryUpdatedAt, hubTs),
            sizeBytes: entry.bytes.byteLength,
          };
          ledgerDirty = true;
        }
        syncedHashes[recKey] = { hash: sha, updatedAt: Math.max(entryUpdatedAt, hubTs) };
        continue;
      }

      // If no hub record was fetched during delta sync, check syncedHashes fast path
      if (!hubRec && !opts?.forceFullPull && !opts?.retryFailed && syncedHashes[recKey]?.hash === sha) {
        continue;
      }

      // Never overwrite a strictly newer remote record with an older local copy
      if (hubRec && hubTs > entryUpdatedAt) {
        continue;
      }

      opts?.onProgress?.(`RisuAI 데이터 전송 중 (${i + 1}/${currentLocalList.length})...`);
      const uploaded = await ensureRawBytesUploadedDetailed(
        settings,
        entry.bytes,
        entry.mimeType,
        `RisuAI ${storageKey}`
      );
      if (!uploaded.ok) {
        failedPush += 1;
        pushReason(uploaded.reason);
        continue;
      }

      const payload: RisuSyncEntryPayload = {
        kind: 'risuEntry',
        store,
        storageKey,
        valueType: entry.valueType,
        blobSha256: uploaded.sha256,
        mimeType: uploaded.mimeType,
        sizeBytes: entry.bytes.byteLength,
        updatedAt: entryUpdatedAt,
      };
      pendingRisuChanges.push({
        id: recordId,
        namespace: 'risuData',
        updatedAt: entryUpdatedAt,
        payload,
      });
      if (pendingRisuChanges.length >= GALLERY_META_FLUSH_BATCH) {
        const batch = pendingRisuChanges.splice(0, pendingRisuChanges.length);
        await flushRisuChanges(batch);
      }
    }

    if (pendingRisuChanges.length > 0) {
      await flushRisuChanges(pendingRisuChanges);
    }
  }

  if (ledgerDirty) {
    saveRisuLedger(ledger);
  }
  if (localMtimeDirty) {
    saveRisuLocalMtimeMap(localMtimeMap);
  }
  saveSyncedHashes(syncedHashes);

  return {
    pushed,
    pulled,
    failedPush,
    failedPull,
    localTotal: currentLocalList.length,
    failureReason: failureReasons.length > 0 ? failureReasons.join(', ') : null,
    dbUpdated,
    tombstonesMutated,
  };
}

// ───────────── 동반자(Companion) 모델 · 런타임 · 설정 양방향 Blob 동기화 ─────────────

export interface CompanionStorageSyncAdapter {
  readSnapshot: () => Promise<RonaExtensionStorageSnapshot>;
  applyPatch: (patch: RonaExtensionStorageApplyPatch) => Promise<void>;
}

export interface CompanionLedgerEntry {
  hash: string;
  updatedAt: number;
  deletedAt?: number;
}

interface CompanionBlobRefEntry {
  ref: string;
  mimeType: string;
  byteLength: number;
}

interface CompanionAvatarPackPayload {
  kind: 'companionAvatarPack';
  pack: Record<string, unknown>;
  blobs: Record<string, CompanionBlobRefEntry>;
  updatedAt: number;
}

interface CompanionLocalCharPayload {
  kind: 'companionLocalChar';
  character: Record<string, unknown>;
  blobs: Record<string, CompanionBlobRefEntry>;
  updatedAt: number;
}

interface CompanionRuntimePayload {
  kind: 'companionRuntime';
  metaKey: 'companion:meta:cubism-core' | 'companion:meta:spine-runtime';
  blobKey: 'companion:blob:cubism-core' | 'companion:blob:spine-runtime';
  meta: Record<string, unknown>;
  blobRef: string;
  mimeType: string;
  byteLength: number;
  updatedAt: number;
}

interface CompanionKvPayload {
  kind: 'companionKv';
  kvKey: string;
  value: unknown;
  updatedAt: number;
}

type CompanionSyncPayload =
  | CompanionAvatarPackPayload
  | CompanionLocalCharPayload
  | CompanionRuntimePayload
  | CompanionKvPayload;

const COMPANION_KEY_AVATARS_INDEX = 'companion:avatars:index';
const COMPANION_KEY_LOCAL_CHARACTERS = 'companion:characters:local';
const COMPANION_KEY_SETTINGS = 'companion:settings';
const COMPANION_KEY_ACTIVE_STATE = 'companion:active:state';
const COMPANION_KEY_BLOB_MANIFEST = 'companion:blob:manifest';
const COMPANION_KEY_BLOB_SEQ = 'companion:blob:seq';
const COMPANION_KEY_BLOB_FREELIST = 'companion:blob:freelist';
const COMPANION_KEY_CUBISM_META = 'companion:meta:cubism-core';
const COMPANION_KEY_CUBISM_BLOB = 'companion:blob:cubism-core';
const COMPANION_KEY_SPINE_META = 'companion:meta:spine-runtime';
const COMPANION_KEY_SPINE_BLOB = 'companion:blob:spine-runtime';
const COMPANION_KEY_AVATAR_META_PREFIX = 'companion:avatar:meta:';
const COMPANION_KEY_CHAT_PREFIX = 'companion:chat:history:';
const COMPANION_BLOB_ITEM_PREFIX = 'companion:blob:item:';

function loadCompanionLedger(): Record<string, CompanionLedgerEntry> {
  try {
    const raw = localStorage.getItem(COMPANION_LEDGER_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, CompanionLedgerEntry>) : {};
  } catch {
    return {};
  }
}

function saveCompanionLedger(ledger: Record<string, CompanionLedgerEntry>): void {
  try {
    localStorage.setItem(COMPANION_LEDGER_KEY, JSON.stringify(ledger));
  } catch {
    /* 무시 */
  }
}

export function createDefaultCompanionStorageAdapter(): CompanionStorageSyncAdapter {
  return {
    readSnapshot: () =>
      readRonaExtensionStorageSnapshot(resolveCompanionPackId(), {
        keyPrefix: 'companion:',
      }),
    applyPatch: (patch) => applyRonaExtensionStorageSnapshot(patch, resolveCompanionPackId()),
  };
}

function makeCompanionBlobToken(sha256: string, mimeType: string): string {
  const cleanMime = (mimeType || 'application/octet-stream').split(';')[0]?.trim() || 'application/octet-stream';
  return `${INLINE_BLOB_TOKEN_PREFIX}${sha256.toLowerCase()}:${cleanMime}`;
}

function parseCompanionBlobToken(raw: unknown): { sha256: string; mimeType: string } | null {
  if (typeof raw !== 'string') return null;
  const m = /^__rona_blob__:([a-f0-9]{64})(?::(.+))?$/i.exec(raw.trim());
  if (!m) return null;
  return {
    sha256: m[1].toLowerCase(),
    mimeType: (m[2] || 'application/octet-stream').trim() || 'application/octet-stream',
  };
}

function parseCompanionTimestampMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed);
  }
  return 0;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function collectPackBlobKeys(pack: Record<string, unknown>): Array<{ key: string; ownerType: string }> {
  const out: Array<{ key: string; ownerType: string }> = [];
  if (typeof pack.archiveBlobKey === 'string' && pack.archiveBlobKey.trim()) {
    out.push({ key: pack.archiveBlobKey.trim(), ownerType: 'avatar-archive' });
  }
  if (typeof pack.thumbnailBlobKey === 'string' && pack.thumbnailBlobKey.trim()) {
    out.push({ key: pack.thumbnailBlobKey.trim(), ownerType: 'avatar-thumb' });
  }
  if (isPlainRecord(pack.expressions)) {
    for (const expr of Object.values(pack.expressions)) {
      if (isPlainRecord(expr) && typeof expr.blobKey === 'string' && expr.blobKey.trim()) {
        out.push({ key: expr.blobKey.trim(), ownerType: 'avatar-expression' });
      }
    }
  }
  return out;
}

function rewritePackBlobKeys(
  pack: Record<string, unknown>,
  remap: Map<string, string>
): Record<string, unknown> {
  if (remap.size === 0) return { ...pack };
  const next: Record<string, unknown> = { ...pack };
  if (typeof next.archiveBlobKey === 'string' && remap.has(next.archiveBlobKey)) {
    next.archiveBlobKey = remap.get(next.archiveBlobKey);
  }
  if (typeof next.thumbnailBlobKey === 'string' && remap.has(next.thumbnailBlobKey)) {
    next.thumbnailBlobKey = remap.get(next.thumbnailBlobKey);
  }
  if (isPlainRecord(next.expressions)) {
    const nextExprs: Record<string, unknown> = {};
    for (const [mood, expr] of Object.entries(next.expressions)) {
      if (isPlainRecord(expr) && typeof expr.blobKey === 'string' && remap.has(expr.blobKey)) {
        nextExprs[mood] = { ...expr, blobKey: remap.get(expr.blobKey) };
      } else {
        nextExprs[mood] = expr;
      }
    }
    next.expressions = nextExprs;
  }
  return next;
}

function isSyncableDirectCompanionKvKey(key: string): boolean {
  return (
    key === COMPANION_KEY_SETTINGS ||
    key === COMPANION_KEY_ACTIVE_STATE ||
    key.startsWith(COMPANION_KEY_AVATAR_META_PREFIX) ||
    key.startsWith(COMPANION_KEY_CHAT_PREFIX)
  );
}

function isValidCompanionPayload(v: unknown): v is CompanionSyncPayload {
  if (!isPlainRecord(v)) return false;
  if (v.kind === 'companionAvatarPack') {
    return isPlainRecord(v.pack) && typeof v.pack.id === 'string' && isPlainRecord(v.blobs);
  }
  if (v.kind === 'companionLocalChar') {
    return isPlainRecord(v.character) && typeof v.character.id === 'string' && isPlainRecord(v.blobs);
  }
  if (v.kind === 'companionRuntime') {
    return (
      (v.metaKey === COMPANION_KEY_CUBISM_META || v.metaKey === COMPANION_KEY_SPINE_META) &&
      (v.blobKey === COMPANION_KEY_CUBISM_BLOB || v.blobKey === COMPANION_KEY_SPINE_BLOB) &&
      isPlainRecord(v.meta) &&
      typeof v.blobRef === 'string'
    );
  }
  if (v.kind === 'companionKv') {
    return typeof v.kvKey === 'string' && isSyncableDirectCompanionKvKey(v.kvKey);
  }
  return false;
}

function computeMaxBlobItemSeq(keys: Iterable<string>, currentSeq: number): number {
  let maxSeq = Number.isFinite(currentSeq) && currentSeq > 0 ? Math.floor(currentSeq) : 0;
  for (const key of keys) {
    if (!key.startsWith(COMPANION_BLOB_ITEM_PREFIX)) continue;
    const n = Number(key.slice(COMPANION_BLOB_ITEM_PREFIX.length));
    if (Number.isInteger(n) && n > maxSeq) maxSeq = n;
  }
  return maxSeq;
}

export async function syncCompanionDataWithHub(
  settings: PcConnSettings,
  deviceId: string,
  pulledCompanionRecords: SyncRecord[],
  tombstones: Record<string, SyncTombstoneEntry>,
  syncedHashes: Record<string, SyncedHashEntry>,
  opts?: {
    pullOnly?: boolean;
    pushOnly?: boolean;
    forceFullPull?: boolean;
    retryFailed?: boolean;
    preStatusCompanionCount?: number;
    now?: number;
    adapter?: CompanionStorageSyncAdapter;
    ledgerStorage?: {
      load: () => Record<string, CompanionLedgerEntry>;
      save: (l: Record<string, CompanionLedgerEntry>) => void;
    };
    onProgress?: (text: string) => void;
  }
): Promise<RonaSyncCompanionSummary & { tombstonesMutated: boolean }> {
  const adapter = opts?.adapter ?? createDefaultCompanionStorageAdapter();
  const now = opts?.now ?? Date.now();
  const ledger = opts?.ledgerStorage ? opts.ledgerStorage.load() : loadCompanionLedger();
  let ledgerDirty = false;
  let tombstonesMutated = false;
  let pushed = 0;
  let pulled = 0;
  let failedPush = 0;
  let failedPull = 0;
  const failureReasons: string[] = [];
  const pushReason = (r: string) => {
    if (r && !failureReasons.includes(r) && failureReasons.length < 3) {
      failureReasons.push(r);
    }
  };

  let snap = await adapter.readSnapshot().catch(
    (): RonaExtensionStorageSnapshot => ({
      packId: resolveCompanionPackId(),
      kv: {},
      blobs: {},
    })
  );

  // Compute local blob SHA-256 index for deduplication & collision detection
  const localBlobShaByKey = new Map<string, string>();
  const localBlobKeyBySha = new Map<string, string>();
  const recomputeLocalBlobHashes = async (curSnap: RonaExtensionStorageSnapshot) => {
    localBlobShaByKey.clear();
    localBlobKeyBySha.clear();
    for (const [bKey, entry] of Object.entries(curSnap.blobs)) {
      if (!entry || entry.bytes.byteLength === 0) continue;
      const sha = await sha256Hex(entry.bytes);
      localBlobShaByKey.set(bKey, sha);
      if (!localBlobKeyBySha.has(sha)) localBlobKeyBySha.set(sha, bKey);
    }
  };
  await recomputeLocalBlobHashes(snap);

  const countCurrentLocalRecords = (curSnap: RonaExtensionStorageSnapshot): number => {
    let count = 0;
    const packs = Array.isArray(curSnap.kv[COMPANION_KEY_AVATARS_INDEX]?.value)
      ? (curSnap.kv[COMPANION_KEY_AVATARS_INDEX].value as unknown[]).filter(
          (p) => isPlainRecord(p) && typeof p.id === 'string'
        )
      : [];
    count += packs.length;
    const chars = Array.isArray(curSnap.kv[COMPANION_KEY_LOCAL_CHARACTERS]?.value)
      ? (curSnap.kv[COMPANION_KEY_LOCAL_CHARACTERS].value as unknown[]).filter(
          (c) => isPlainRecord(c) && typeof c.id === 'string'
        )
      : [];
    count += chars.length;
    if (isPlainRecord(curSnap.kv[COMPANION_KEY_CUBISM_META]?.value) && curSnap.blobs[COMPANION_KEY_CUBISM_BLOB]) {
      count += 1;
    }
    if (isPlainRecord(curSnap.kv[COMPANION_KEY_SPINE_META]?.value) && curSnap.blobs[COMPANION_KEY_SPINE_BLOB]) {
      count += 1;
    }
    for (const k of Object.keys(curSnap.kv)) {
      if (isSyncableDirectCompanionKvKey(k)) count += 1;
    }
    return count;
  };

  const initialLocalCount = countCurrentLocalRecords(snap);
  const hubById = new Map<string, SyncRecord>();
  const ingestHub = (list: SyncRecord[]) => {
    for (const r of list) {
      if (!r || r.namespace !== 'companion' || !r.id) continue;
      const prev = hubById.get(r.id);
      if (!prev || (r.cursor || 0) >= (prev.cursor || 0)) {
        hubById.set(r.id, r);
      }
    }
  };
  ingestHub(pulledCompanionRecords);

  const preHubCount = opts?.preStatusCompanionCount ?? -1;
  const needReconcilePull =
    !opts?.pushOnly &&
    (Boolean(opts?.forceFullPull) ||
      Boolean(opts?.retryFailed) ||
      (preHubCount >= 0 && preHubCount !== initialLocalCount) ||
      (preHubCount > 0 && pulledCompanionRecords.length === 0));

  if (needReconcilePull) {
    const recRes = await syncFetch(settings, '/api/sync/pull', {
      method: 'POST',
      stageLabel: '동반자 모델 보정',
      body: JSON.stringify({ sinceCursor: 0, namespaces: ['companion'] }),
    }).catch(() => null);
    if (recRes && recRes.ok) {
      const recJson = (await recRes.json()) as { records?: SyncRecord[] };
      if (Array.isArray(recJson.records)) {
        ingestHub(recJson.records);
      }
    }
  }

  const reassertTombstones: SyncPushChange[] = [];

  // 1) Pull remote -> local (LWW + content-addressed blob restoration + tombstone cleanup)
  if (!opts?.pushOnly && hubById.size > 0) {
    const localPacks: Record<string, unknown>[] = Array.isArray(snap.kv[COMPANION_KEY_AVATARS_INDEX]?.value)
      ? (snap.kv[COMPANION_KEY_AVATARS_INDEX].value as unknown[]).filter(
          (p): p is Record<string, unknown> => isPlainRecord(p) && typeof p.id === 'string'
        ).map((p) => ({ ...p }))
      : [];
    const localChars: Record<string, unknown>[] = Array.isArray(snap.kv[COMPANION_KEY_LOCAL_CHARACTERS]?.value)
      ? (snap.kv[COMPANION_KEY_LOCAL_CHARACTERS].value as unknown[]).filter(
          (c): c is Record<string, unknown> => isPlainRecord(c) && typeof c.id === 'string'
        ).map((c) => ({ ...c }))
      : [];
    const manifest: Record<string, Record<string, unknown>> = isPlainRecord(
      snap.kv[COMPANION_KEY_BLOB_MANIFEST]?.value
    )
      ? { ...(snap.kv[COMPANION_KEY_BLOB_MANIFEST].value as Record<string, Record<string, unknown>>) }
      : {};
    let blobSeq = computeMaxBlobItemSeq(
      [...Object.keys(snap.blobs), ...Object.keys(manifest)],
      Number(snap.kv[COMPANION_KEY_BLOB_SEQ]?.value ?? 0)
    );
    const freelistSet = new Set<string>(
      Array.isArray(snap.kv[COMPANION_KEY_BLOB_FREELIST]?.value)
        ? (snap.kv[COMPANION_KEY_BLOB_FREELIST].value as unknown[]).filter(
            (k): k is string => typeof k === 'string' && k.startsWith(COMPANION_BLOB_ITEM_PREFIX)
          )
        : []
    );

    const setKv: Record<string, unknown> = {};
    const removeKvSet = new Set<string>();
    const setBlobs: Record<string, { bytes: Uint8Array; mimeType: string }> = {};
    const clearBlobsSet = new Set<string>();
    let packsMutated = false;
    let charsMutated = false;
    let manifestMutated = false;
    let activeStateRemovedAvatarIds: Set<string> | null = null;

    // Track blob keys claimed by OTHER packs/chars to detect cross-device `item:N` collisions
    const buildClaimedOwnerMap = (): Map<string, string> => {
      const owners = new Map<string, string>();
      for (const p of localPacks) {
        const pid = String(p.id);
        for (const { key } of collectPackBlobKeys(p)) owners.set(key, `avatar:${pid}`);
      }
      for (const c of localChars) {
        const cid = String(c.id);
        if (typeof c.portraitBlobKey === 'string' && c.portraitBlobKey.trim()) {
          owners.set(c.portraitBlobKey.trim(), `localChar:${cid}`);
        }
      }
      return owners;
    };

    const allocateFreshItemKey = (): string => {
      blobSeq += 1;
      const k = `${COMPANION_BLOB_ITEM_PREFIX}${blobSeq}`;
      freelistSet.delete(k);
      return k;
    };

    const resolveOrDownloadBlob = async (
      preferredKey: string,
      ownerRecordId: string,
      sha256: string,
      mimeType: string,
      ownerMeta: { ownerType: string; ownerId: string }
    ): Promise<{ ok: true; finalKey: string; bytes: Uint8Array; mimeType: string } | { ok: false; reason: string }> => {
      const claimedOwners = buildClaimedOwnerMap();
      const existingOwner = claimedOwners.get(preferredKey);
      const localShaAtPreferred = localBlobShaByKey.get(preferredKey);
      let targetKey = preferredKey;

      if (
        preferredKey.startsWith(COMPANION_BLOB_ITEM_PREFIX) &&
        existingOwner &&
        existingOwner !== ownerRecordId &&
        localShaAtPreferred &&
        localShaAtPreferred !== sha256
      ) {
        targetKey = allocateFreshItemKey();
      }

      // 1) Already byte-identical at targetKey? Zero download!
      if (localBlobShaByKey.get(targetKey) === sha256 && snap.blobs[targetKey]) {
        const existingBytes = snap.blobs[targetKey].bytes;
        const resolvedMime = snap.blobs[targetKey].mimeType || mimeType;
        manifest[targetKey] = {
          blobKey: targetKey,
          byteLength: existingBytes.byteLength,
          mimeType: resolvedMime,
          ownerType: ownerMeta.ownerType,
          ownerId: ownerMeta.ownerId,
          updatedAt: new Date(now).toISOString(),
        };
        freelistSet.delete(targetKey);
        manifestMutated = true;
        return { ok: true, finalKey: targetKey, bytes: existingBytes, mimeType: resolvedMime };
      }

      // 2) Byte-identical blob already exists locally under another key? Copy locally without network!
      const localReuseKey = localBlobKeyBySha.get(sha256);
      if (localReuseKey && snap.blobs[localReuseKey]) {
        const reuseBytes = snap.blobs[localReuseKey].bytes.slice();
        const resolvedMime = mimeType || snap.blobs[localReuseKey].mimeType;
        setBlobs[targetKey] = { bytes: reuseBytes, mimeType: resolvedMime };
        clearBlobsSet.delete(targetKey);
        localBlobShaByKey.set(targetKey, sha256);
        snap.blobs[targetKey] = {
          key: targetKey,
          bytes: reuseBytes,
          mimeType: resolvedMime,
          byteLength: reuseBytes.byteLength,
          updatedAt: new Date(now).toISOString(),
        };
        manifest[targetKey] = {
          blobKey: targetKey,
          byteLength: reuseBytes.byteLength,
          mimeType: resolvedMime,
          ownerType: ownerMeta.ownerType,
          ownerId: ownerMeta.ownerId,
          updatedAt: new Date(now).toISOString(),
        };
        blobSeq = computeMaxBlobItemSeq([targetKey], blobSeq);
        freelistSet.delete(targetKey);
        manifestMutated = true;
        return { ok: true, finalKey: targetKey, bytes: reuseBytes, mimeType: resolvedMime };
      }

      // 3) Download missing blob from hub
      const dl = await downloadBlobAsBytesDetailed(settings, sha256);
      if (!dl.ok) return dl;
      const resolvedMime = mimeType || dl.mimeType;
      setBlobs[targetKey] = { bytes: dl.bytes, mimeType: resolvedMime };
      clearBlobsSet.delete(targetKey);
      localBlobShaByKey.set(targetKey, sha256);
      if (!localBlobKeyBySha.has(sha256)) localBlobKeyBySha.set(sha256, targetKey);
      snap.blobs[targetKey] = {
        key: targetKey,
        bytes: dl.bytes,
        mimeType: resolvedMime,
        byteLength: dl.bytes.byteLength,
        updatedAt: new Date(now).toISOString(),
      };
      manifest[targetKey] = {
        blobKey: targetKey,
        byteLength: dl.bytes.byteLength,
        mimeType: resolvedMime,
        ownerType: ownerMeta.ownerType,
        ownerId: ownerMeta.ownerId,
        updatedAt: new Date(now).toISOString(),
      };
      blobSeq = computeMaxBlobItemSeq([targetKey], blobSeq);
      freelistSet.delete(targetKey);
      manifestMutated = true;
      return { ok: true, finalKey: targetKey, bytes: dl.bytes, mimeType: resolvedMime };
    };

    const remoteRecords = Array.from(hubById.values());
    for (let i = 0; i < remoteRecords.length; i += 1) {
      const rec = remoteRecords[i];
      const recKey = `companion:${rec.id}`;
      const isDeleted = rec.deleted === true || (typeof rec.deletedAt === 'number' && rec.deletedAt > 0);
      const remoteTs =
        typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) && rec.updatedAt > 0
          ? Math.round(rec.updatedAt)
          : 0;

      if (isDeleted) {
        const delTs =
          typeof rec.deletedAt === 'number' && Number.isFinite(rec.deletedAt) && rec.deletedAt > 0
            ? Math.round(rec.deletedAt)
            : remoteTs || now;

        if (rec.id.startsWith('avatar:')) {
          const packId = rec.id.slice('avatar:'.length);
          const idx = localPacks.findIndex((p) => String(p.id) === packId);
          if (idx >= 0) {
            const localTs = Math.max(
              parseCompanionTimestampMs(localPacks[idx].updatedAt),
              parseCompanionTimestampMs(localPacks[idx].createdAt),
              ledger[rec.id]?.updatedAt || 0
            );
            if (localTs > delTs) {
              continue;
            }
            const removed = localPacks.splice(idx, 1)[0];
            packsMutated = true;
            for (const { key } of collectPackBlobKeys(removed)) {
              clearBlobsSet.add(key);
              delete manifest[key];
              if (key.startsWith(COMPANION_BLOB_ITEM_PREFIX)) freelistSet.add(key);
              manifestMutated = true;
            }
            for (const kvKey of Object.keys(snap.kv)) {
              if (kvKey === `${COMPANION_KEY_AVATAR_META_PREFIX}${packId}` || kvKey.startsWith(`${COMPANION_KEY_AVATAR_META_PREFIX}${packId}:`)) {
                removeKvSet.add(kvKey);
              }
            }
            if (!activeStateRemovedAvatarIds) activeStateRemovedAvatarIds = new Set<string>();
            activeStateRemovedAvatarIds.add(packId);
            pulled += 1;
          }
        } else if (rec.id.startsWith('localChar:')) {
          const charId = rec.id.slice('localChar:'.length);
          const idx = localChars.findIndex((c) => String(c.id) === charId);
          if (idx >= 0) {
            const localTs = Math.max(
              parseCompanionTimestampMs(localChars[idx].updatedAt),
              parseCompanionTimestampMs(localChars[idx].createdAt),
              ledger[rec.id]?.updatedAt || 0
            );
            if (localTs > delTs) {
              continue;
            }
            const removed = localChars.splice(idx, 1)[0];
            charsMutated = true;
            if (typeof removed.portraitBlobKey === 'string' && removed.portraitBlobKey.trim()) {
              const pKey = removed.portraitBlobKey.trim();
              clearBlobsSet.add(pKey);
              delete manifest[pKey];
              if (pKey.startsWith(COMPANION_BLOB_ITEM_PREFIX)) freelistSet.add(pKey);
              manifestMutated = true;
            }
            removeKvSet.add(`${COMPANION_KEY_CHAT_PREFIX}${charId}`);
            pulled += 1;
          }
        } else if (rec.id === 'runtime:cubism-core' || rec.id === 'runtime:spine-runtime') {
          const metaKey = rec.id === 'runtime:cubism-core' ? COMPANION_KEY_CUBISM_META : COMPANION_KEY_SPINE_META;
          const blobKey = rec.id === 'runtime:cubism-core' ? COMPANION_KEY_CUBISM_BLOB : COMPANION_KEY_SPINE_BLOB;
          const existingMeta = snap.kv[metaKey]?.value;
          const localTs = isPlainRecord(existingMeta)
            ? Math.max(parseCompanionTimestampMs(existingMeta.installedAt), ledger[rec.id]?.updatedAt || 0)
            : ledger[rec.id]?.updatedAt || 0;
          if (existingMeta && localTs > delTs) continue;
          if (existingMeta || snap.blobs[blobKey]) {
            removeKvSet.add(metaKey);
            clearBlobsSet.add(blobKey);
            delete manifest[blobKey];
            manifestMutated = true;
            pulled += 1;
          }
        } else if (rec.id.startsWith('kv:')) {
          const kvKey = rec.id.slice('kv:'.length);
          if (isSyncableDirectCompanionKvKey(kvKey) && snap.kv[kvKey]) {
            const localTs = Math.max(
              parseCompanionTimestampMs(snap.kv[kvKey].updatedAt),
              ledger[rec.id]?.updatedAt || 0
            );
            if (localTs > delTs) continue;
            removeKvSet.add(kvKey);
            pulled += 1;
          }
        }

        const prevTomb = tombstones[recKey];
        if (!prevTomb || delTs > prevTomb.deletedAt) {
          tombstones[recKey] = { deleted: true, deletedAt: delTs };
          tombstonesMutated = true;
        }
        ledger[rec.id] = { hash: '', updatedAt: delTs, deletedAt: delTs };
        ledgerDirty = true;
        delete syncedHashes[recKey];
        continue;
      }

      if (!isValidCompanionPayload(rec.payload)) continue;
      const payload = rec.payload;

      const localTomb = tombstones[recKey];
      if (localTomb?.deleted && remoteTs <= localTomb.deletedAt) {
        if (!opts?.pullOnly) {
          reassertTombstones.push({
            id: rec.id,
            namespace: 'companion',
            updatedAt: localTomb.deletedAt,
            deleted: true,
            deletedAt: localTomb.deletedAt,
          });
        }
        continue;
      }

      opts?.onProgress?.(`동반자 모델 · 설정 수신 중 (${i + 1}/${remoteRecords.length})...`);

      if (payload.kind === 'companionAvatarPack') {
        const remotePack = payload.pack;
        const packId = String(remotePack.id);
        const existingIdx = localPacks.findIndex((p) => String(p.id) === packId);
        const existingPack = existingIdx >= 0 ? localPacks[existingIdx] : null;
        const existingTs = existingPack
          ? Math.max(
              parseCompanionTimestampMs(existingPack.updatedAt),
              parseCompanionTimestampMs(existingPack.createdAt),
              ledger[rec.id]?.updatedAt || 0
            )
          : 0;

        if (existingPack && existingTs > remoteTs) {
          continue;
        }

        const remap = new Map<string, string>();
        let allBlobsOk = true;
        const packBlobList = collectPackBlobKeys(remotePack);
        const ownerTypeByKey = new Map(packBlobList.map((b) => [b.key, b.ownerType]));

        for (const [remoteBlobKey, blobInfo] of Object.entries(payload.blobs)) {
          const parsedToken = parseCompanionBlobToken(blobInfo?.ref);
          if (!parsedToken) continue;
          const res = await resolveOrDownloadBlob(
            remoteBlobKey,
            rec.id,
            parsedToken.sha256,
            blobInfo.mimeType || parsedToken.mimeType,
            {
              ownerType: ownerTypeByKey.get(remoteBlobKey) || 'avatar-archive',
              ownerId: packId,
            }
          );
          if (!res.ok) {
            failedPull += 1;
            pushReason(res.reason);
            allBlobsOk = false;
            break;
          }
          if (res.finalKey !== remoteBlobKey) {
            remap.set(remoteBlobKey, res.finalKey);
          }
        }
        if (!allBlobsOk) continue;

        const restoredPack = rewritePackBlobKeys(remotePack, remap);
        const nextHash = hashSyncPayload(JSON.stringify(payload));
        const alreadyIdentical =
          existingPack &&
          ledger[rec.id]?.hash === nextHash &&
          !ledger[rec.id]?.deletedAt;

        if (!alreadyIdentical) {
          if (existingIdx >= 0) {
            localPacks[existingIdx] = restoredPack;
          } else {
            localPacks.unshift(restoredPack);
          }
          packsMutated = true;
          pulled += 1;
        }
        ledger[rec.id] = { hash: nextHash, updatedAt: Math.max(remoteTs, existingTs) || now };
        ledgerDirty = true;
        syncedHashes[recKey] = { hash: nextHash, updatedAt: ledger[rec.id].updatedAt };
        if (localTomb) {
          delete tombstones[recKey];
          tombstonesMutated = true;
        }
        continue;
      }

      if (payload.kind === 'companionLocalChar') {
        const remoteChar = payload.character;
        const charId = String(remoteChar.id);
        const existingIdx = localChars.findIndex((c) => String(c.id) === charId);
        const existingChar = existingIdx >= 0 ? localChars[existingIdx] : null;
        const existingTs = existingChar
          ? Math.max(
              parseCompanionTimestampMs(existingChar.updatedAt),
              parseCompanionTimestampMs(existingChar.createdAt),
              ledger[rec.id]?.updatedAt || 0
            )
          : 0;
        if (existingChar && existingTs > remoteTs) continue;

        const nextChar: Record<string, unknown> = { ...remoteChar };
        let allBlobsOk = true;
        for (const [remoteBlobKey, blobInfo] of Object.entries(payload.blobs)) {
          const parsedToken = parseCompanionBlobToken(blobInfo?.ref);
          if (!parsedToken) continue;
          const res = await resolveOrDownloadBlob(
            remoteBlobKey,
            rec.id,
            parsedToken.sha256,
            blobInfo.mimeType || parsedToken.mimeType,
            { ownerType: 'character-portrait', ownerId: charId }
          );
          if (!res.ok) {
            failedPull += 1;
            pushReason(res.reason);
            allBlobsOk = false;
            break;
          }
          if (nextChar.portraitBlobKey === remoteBlobKey && res.finalKey !== remoteBlobKey) {
            nextChar.portraitBlobKey = res.finalKey;
          }
        }
        if (!allBlobsOk) continue;

        const nextHash = hashSyncPayload(JSON.stringify(payload));
        if (!(existingChar && ledger[rec.id]?.hash === nextHash && !ledger[rec.id]?.deletedAt)) {
          if (existingIdx >= 0) {
            localChars[existingIdx] = nextChar;
          } else {
            localChars.unshift(nextChar);
          }
          charsMutated = true;
          pulled += 1;
        }
        ledger[rec.id] = { hash: nextHash, updatedAt: Math.max(remoteTs, existingTs) || now };
        ledgerDirty = true;
        syncedHashes[recKey] = { hash: nextHash, updatedAt: ledger[rec.id].updatedAt };
        if (localTomb) {
          delete tombstones[recKey];
          tombstonesMutated = true;
        }
        continue;
      }

      if (payload.kind === 'companionRuntime') {
        const parsedToken = parseCompanionBlobToken(payload.blobRef);
        if (!parsedToken) continue;
        const existingMeta = snap.kv[payload.metaKey]?.value;
        const existingTs = isPlainRecord(existingMeta)
          ? Math.max(parseCompanionTimestampMs(existingMeta.installedAt), ledger[rec.id]?.updatedAt || 0)
          : 0;
        if (existingMeta && existingTs > remoteTs) continue;

        const ownerType = payload.blobKey === COMPANION_KEY_CUBISM_BLOB ? 'cubism-core' : 'spine-runtime';
        const res = await resolveOrDownloadBlob(
          payload.blobKey,
          rec.id,
          parsedToken.sha256,
          payload.mimeType || parsedToken.mimeType,
          { ownerType, ownerId: ownerType }
        );
        if (!res.ok) {
          failedPull += 1;
          pushReason(res.reason);
          continue;
        }

        const nextHash = hashSyncPayload(JSON.stringify(payload));
        if (!(existingMeta && ledger[rec.id]?.hash === nextHash && !ledger[rec.id]?.deletedAt)) {
          setKv[payload.metaKey] = payload.meta;
          removeKvSet.delete(payload.metaKey);
          pulled += 1;
        }
        ledger[rec.id] = { hash: nextHash, updatedAt: Math.max(remoteTs, existingTs) || now };
        ledgerDirty = true;
        syncedHashes[recKey] = { hash: nextHash, updatedAt: ledger[rec.id].updatedAt };
        if (localTomb) {
          delete tombstones[recKey];
          tombstonesMutated = true;
        }
        continue;
      }

      if (payload.kind === 'companionKv') {
        const kvKey = payload.kvKey;
        const existingKv = snap.kv[kvKey];
        const existingValHash = existingKv ? hashSyncPayload(JSON.stringify(existingKv.value)) : '';
        const led = ledger[rec.id];
        const existingTs = existingKv
          ? led && !led.deletedAt && led.hash === existingValHash
            ? led.updatedAt
            : Math.max(parseCompanionTimestampMs(existingKv.updatedAt), led?.updatedAt || 0)
          : 0;
        if (existingKv && existingTs > remoteTs) continue;

        const nextValHash = hashSyncPayload(JSON.stringify(payload.value));
        if (!existingKv || existingValHash !== nextValHash) {
          setKv[kvKey] = payload.value;
          removeKvSet.delete(kvKey);
          pulled += 1;
        }
        ledger[rec.id] = { hash: nextValHash, updatedAt: Math.max(remoteTs, existingTs) || now };
        ledgerDirty = true;
        syncedHashes[recKey] = { hash: nextValHash, updatedAt: ledger[rec.id].updatedAt };
        if (localTomb) {
          delete tombstones[recKey];
          tombstonesMutated = true;
        }
      }
    }

    if (packsMutated) {
      setKv[COMPANION_KEY_AVATARS_INDEX] = localPacks;
    }
    if (charsMutated) {
      setKv[COMPANION_KEY_LOCAL_CHARACTERS] = localChars;
    }
    if (activeStateRemovedAvatarIds && activeStateRemovedAvatarIds.size > 0) {
      const baseActive = isPlainRecord(setKv[COMPANION_KEY_ACTIVE_STATE])
        ? { ...(setKv[COMPANION_KEY_ACTIVE_STATE] as Record<string, unknown>) }
        : isPlainRecord(snap.kv[COMPANION_KEY_ACTIVE_STATE]?.value)
          ? { ...(snap.kv[COMPANION_KEY_ACTIVE_STATE].value as Record<string, unknown>) }
          : null;
      if (baseActive && isPlainRecord(baseActive.avatarByCharacterId)) {
        const nextMap = { ...(baseActive.avatarByCharacterId as Record<string, string>) };
        let changed = false;
        for (const [charId, boundAvatarId] of Object.entries(nextMap)) {
          if (activeStateRemovedAvatarIds.has(boundAvatarId)) {
            delete nextMap[charId];
            changed = true;
          }
        }
        if (changed) {
          setKv[COMPANION_KEY_ACTIVE_STATE] = { ...baseActive, avatarByCharacterId: nextMap };
        }
      }
    }
    if (manifestMutated) {
      setKv[COMPANION_KEY_BLOB_MANIFEST] = manifest;
      setKv[COMPANION_KEY_BLOB_SEQ] = blobSeq;
      setKv[COMPANION_KEY_BLOB_FREELIST] = Array.from(freelistSet);
    }

    const patch: RonaExtensionStorageApplyPatch = {
      ...(Object.keys(setKv).length > 0 ? { setKv } : {}),
      ...(removeKvSet.size > 0 ? { removeKv: Array.from(removeKvSet) } : {}),
      ...(Object.keys(setBlobs).length > 0 ? { setBlobs } : {}),
      ...(clearBlobsSet.size > 0 ? { clearBlobs: Array.from(clearBlobsSet) } : {}),
    };
    if (patch.setKv || patch.removeKv || patch.setBlobs || patch.clearBlobs) {
      await adapter.applyPatch(patch);
      snap = await adapter.readSnapshot().catch(() => snap);
      await recomputeLocalBlobHashes(snap);
    }
  }

  // 2) Push local Companion records & deletions -> hub
  const currentLocalRecords = new Map<
    string,
    {
      buildPayload: () => Promise<{ ok: true; payload: CompanionSyncPayload; hash: string } | { ok: false; reason: string }>;
      updatedAt: number;
    }
  >();

  const curPacks: Record<string, unknown>[] = Array.isArray(snap.kv[COMPANION_KEY_AVATARS_INDEX]?.value)
    ? (snap.kv[COMPANION_KEY_AVATARS_INDEX].value as unknown[]).filter(
        (p): p is Record<string, unknown> => isPlainRecord(p) && typeof p.id === 'string' && p.id.trim().length > 0
      )
    : [];
  for (const pack of curPacks) {
    const packId = String(pack.id);
    const recId = `avatar:${packId}`;
    const updatedAt =
      Math.max(
        parseCompanionTimestampMs(pack.updatedAt),
        parseCompanionTimestampMs(pack.createdAt)
      ) ||
      ledger[recId]?.updatedAt ||
      now;
    currentLocalRecords.set(recId, {
      updatedAt,
      buildPayload: async () => {
        const blobs: Record<string, CompanionBlobRefEntry> = {};
        for (const { key } of collectPackBlobKeys(pack)) {
          const bEntry = snap.blobs[key];
          if (!bEntry || bEntry.bytes.byteLength === 0) continue;
          const uploaded = await ensureRawBytesUploadedDetailed(
            settings,
            bEntry.bytes,
            bEntry.mimeType,
            `동반자 아바타(${String(pack.name || packId)})`
          );
          if (!uploaded.ok) return uploaded;
          blobs[key] = {
            ref: makeCompanionBlobToken(uploaded.sha256, uploaded.mimeType),
            mimeType: uploaded.mimeType,
            byteLength: bEntry.bytes.byteLength,
          };
        }
        const payload: CompanionAvatarPackPayload = {
          kind: 'companionAvatarPack',
          pack,
          blobs,
          updatedAt,
        };
        return { ok: true, payload, hash: hashSyncPayload(JSON.stringify(payload)) };
      },
    });
  }

  const curChars: Record<string, unknown>[] = Array.isArray(snap.kv[COMPANION_KEY_LOCAL_CHARACTERS]?.value)
    ? (snap.kv[COMPANION_KEY_LOCAL_CHARACTERS].value as unknown[]).filter(
        (c): c is Record<string, unknown> => isPlainRecord(c) && typeof c.id === 'string' && c.id.trim().length > 0
      )
    : [];
  for (const ch of curChars) {
    const charId = String(ch.id);
    const recId = `localChar:${charId}`;
    const updatedAt =
      Math.max(
        parseCompanionTimestampMs(ch.updatedAt),
        parseCompanionTimestampMs(ch.createdAt)
      ) ||
      ledger[recId]?.updatedAt ||
      now;
    currentLocalRecords.set(recId, {
      updatedAt,
      buildPayload: async () => {
        const blobs: Record<string, CompanionBlobRefEntry> = {};
        if (typeof ch.portraitBlobKey === 'string' && ch.portraitBlobKey.trim()) {
          const pKey = ch.portraitBlobKey.trim();
          const bEntry = snap.blobs[pKey];
          if (bEntry && bEntry.bytes.byteLength > 0) {
            const uploaded = await ensureRawBytesUploadedDetailed(
              settings,
              bEntry.bytes,
              bEntry.mimeType,
              `동반자 초상화(${String(ch.name || charId)})`
            );
            if (!uploaded.ok) return uploaded;
            blobs[pKey] = {
              ref: makeCompanionBlobToken(uploaded.sha256, uploaded.mimeType),
              mimeType: uploaded.mimeType,
              byteLength: bEntry.bytes.byteLength,
            };
          }
        }
        const payload: CompanionLocalCharPayload = {
          kind: 'companionLocalChar',
          character: ch,
          blobs,
          updatedAt,
        };
        return { ok: true, payload, hash: hashSyncPayload(JSON.stringify(payload)) };
      },
    });
  }

  const runtimeSpecs: Array<{
    recId: string;
    metaKey: 'companion:meta:cubism-core' | 'companion:meta:spine-runtime';
    blobKey: 'companion:blob:cubism-core' | 'companion:blob:spine-runtime';
    label: string;
  }> = [
    {
      recId: 'runtime:cubism-core',
      metaKey: COMPANION_KEY_CUBISM_META,
      blobKey: COMPANION_KEY_CUBISM_BLOB,
      label: 'Cubism Core 런타임',
    },
    {
      recId: 'runtime:spine-runtime',
      metaKey: COMPANION_KEY_SPINE_META,
      blobKey: COMPANION_KEY_SPINE_BLOB,
      label: 'Spine 런타임',
    },
  ];
  for (const spec of runtimeSpecs) {
    const metaVal = snap.kv[spec.metaKey]?.value;
    const blobEntry = snap.blobs[spec.blobKey];
    if (!isPlainRecord(metaVal) || !blobEntry || blobEntry.bytes.byteLength === 0) continue;
    const updatedAt =
      parseCompanionTimestampMs(metaVal.installedAt) ||
      parseCompanionTimestampMs(snap.kv[spec.metaKey]?.updatedAt) ||
      ledger[spec.recId]?.updatedAt ||
      now;
    currentLocalRecords.set(spec.recId, {
      updatedAt,
      buildPayload: async () => {
        const uploaded = await ensureRawBytesUploadedDetailed(
          settings,
          blobEntry.bytes,
          blobEntry.mimeType || 'text/javascript',
          spec.label
        );
        if (!uploaded.ok) return uploaded;
        const payload: CompanionRuntimePayload = {
          kind: 'companionRuntime',
          metaKey: spec.metaKey,
          blobKey: spec.blobKey,
          meta: metaVal,
          blobRef: makeCompanionBlobToken(uploaded.sha256, uploaded.mimeType),
          mimeType: uploaded.mimeType,
          byteLength: blobEntry.bytes.byteLength,
          updatedAt,
        };
        return { ok: true, payload, hash: hashSyncPayload(JSON.stringify(payload)) };
      },
    });
  }

  for (const [kvKey, kvEntry] of Object.entries(snap.kv)) {
    if (!isSyncableDirectCompanionKvKey(kvKey)) continue;
    const recId = `kv:${kvKey}`;
    const valHash = hashSyncPayload(JSON.stringify(kvEntry.value));
    const led = ledger[recId];
    const updatedAt =
      led && !led.deletedAt && led.hash === valHash
        ? led.updatedAt
        : parseCompanionTimestampMs(kvEntry.updatedAt) || now;
    currentLocalRecords.set(recId, {
      updatedAt,
      buildPayload: async () => {
        const payload: CompanionKvPayload = {
          kind: 'companionKv',
          kvKey,
          value: kvEntry.value,
          updatedAt,
        };
        return { ok: true, payload, hash: valHash };
      },
    });
  }

  if (!opts?.pullOnly) {
    const pendingChanges: SyncPushChange[] = [...reassertTombstones];
    const pendingHashById = new Map<string, string>();

    const flushCompanionChanges = async (batch: SyncPushChange[]) => {
      if (batch.length === 0) return;
      const chunks = splitPushChangesIntoChunks(batch);
      for (let cIdx = 0; cIdx < chunks.length; cIdx += 1) {
        const pushRes = await syncFetch(settings, '/api/sync/push', {
          method: 'POST',
          stageLabel: `동반자 모델 · 설정 전송 (${cIdx + 1}/${chunks.length} 구간)`,
          body: JSON.stringify({ deviceId, changes: chunks[cIdx] }),
        });
        if (pushRes.ok) {
          pushed += chunks[cIdx].length;
          for (const ch of chunks[cIdx]) {
            const key = `companion:${ch.id}`;
            if (ch.deleted || ch.deletedAt) {
              const delTs = ch.deletedAt || ch.updatedAt || now;
              delete syncedHashes[key];
              ledger[ch.id] = { hash: '', updatedAt: delTs, deletedAt: delTs };
              ledgerDirty = true;
            } else {
              const h = pendingHashById.get(ch.id) || hashSyncPayload(JSON.stringify(ch.payload));
              syncedHashes[key] = { hash: h, updatedAt: ch.updatedAt };
              ledger[ch.id] = { hash: h, updatedAt: ch.updatedAt };
              ledgerDirty = true;
            }
          }
        } else {
          failedPush += chunks[cIdx].length;
          pushReason(formatSyncHttpReason('동반자 동기화 전송', pushRes.status));
        }
      }
    };

    // Emit deletion tombstones for previously synced companion records removed locally
    for (const [recId, led] of Object.entries(ledger)) {
      if (led.deletedAt) continue;
      if (currentLocalRecords.has(recId)) continue;
      const hubRec = hubById.get(recId);
      if (hubRec?.deleted || (hubRec?.deletedAt && hubRec.deletedAt > 0)) {
        const delTs = hubRec.deletedAt || now;
        ledger[recId] = { hash: '', updatedAt: delTs, deletedAt: delTs };
        ledgerDirty = true;
        continue;
      }
      const existingTomb = tombstones[`companion:${recId}`];
      const delTs = existingTomb?.deleted && existingTomb.deletedAt > 0 ? existingTomb.deletedAt : now;
      if (!existingTomb?.deleted || existingTomb.deletedAt !== delTs) {
        tombstones[`companion:${recId}`] = { deleted: true, deletedAt: delTs };
        tombstonesMutated = true;
      }
      pendingChanges.push({
        id: recId,
        namespace: 'companion',
        updatedAt: delTs,
        deleted: true,
        deletedAt: delTs,
      });
    }

    const entries = Array.from(currentLocalRecords.entries());
    for (let i = 0; i < entries.length; i += 1) {
      const [recId, item] = entries[i];
      const recKey = `companion:${recId}`;
      const hubRec = hubById.get(recId);
      const hubDeleted = Boolean(hubRec?.deleted || (hubRec?.deletedAt && hubRec.deletedAt > 0));
      const hubTs =
        hubRec && typeof hubRec.updatedAt === 'number' && Number.isFinite(hubRec.updatedAt)
          ? hubRec.updatedAt
          : 0;
      const hubDelTs =
        hubRec && typeof hubRec.deletedAt === 'number' && hubRec.deletedAt > 0
          ? hubRec.deletedAt
          : hubDeleted
            ? hubTs
            : 0;

      const localTomb = tombstones[recKey];
      const effectiveDelTs = Math.max(localTomb?.deleted ? localTomb.deletedAt : 0, hubDelTs);
      if (effectiveDelTs > 0) {
        if (item.updatedAt <= effectiveDelTs) continue;
        if (localTomb?.deleted) {
          delete tombstones[recKey];
          tombstonesMutated = true;
        }
      }
      if (hubRec && !hubDeleted && hubTs > item.updatedAt) {
        continue;
      }

      opts?.onProgress?.(`동반자 모델 · 설정 전송 중 (${i + 1}/${entries.length})...`);
      const built = await item.buildPayload();
      if (!built.ok) {
        failedPush += 1;
        pushReason(built.reason);
        continue;
      }

      const hubHash =
        hubRec && !hubDeleted && isValidCompanionPayload(hubRec.payload)
          ? hubRec.payload.kind === 'companionKv'
            ? hashSyncPayload(JSON.stringify(hubRec.payload.value))
            : hashSyncPayload(JSON.stringify(hubRec.payload))
          : '';
      if (hubHash && hubHash === built.hash) {
        const syncedTs = Math.max(item.updatedAt, hubTs);
        ledger[recId] = { hash: built.hash, updatedAt: syncedTs };
        ledgerDirty = true;
        syncedHashes[recKey] = { hash: built.hash, updatedAt: syncedTs };
        continue;
      }
      if (!hubRec && !opts?.forceFullPull && !opts?.retryFailed && syncedHashes[recKey]?.hash === built.hash) {
        continue;
      }

      pendingHashById.set(recId, built.hash);
      pendingChanges.push({
        id: recId,
        namespace: 'companion',
        updatedAt: item.updatedAt,
        payload: built.payload,
      });

      if (pendingChanges.length >= GALLERY_META_FLUSH_BATCH) {
        const batch = pendingChanges.splice(0, pendingChanges.length);
        await flushCompanionChanges(batch);
      }
    }

    if (pendingChanges.length > 0) {
      await flushCompanionChanges(pendingChanges);
    }
  }

  if (ledgerDirty) {
    if (opts?.ledgerStorage) opts.ledgerStorage.save(ledger);
    else saveCompanionLedger(ledger);
  }
  saveSyncedHashes(syncedHashes);

  return {
    pushed,
    pulled,
    failedPush,
    failedPull,
    localTotal: currentLocalRecords.size,
    failureReason: failureReasons.length > 0 ? failureReasons.join(', ') : null,
    tombstonesMutated,
  };
}

// ───────────── 충돌 안전 로컬 병합 유틸 ─────────────

const LEGACY_UTC_MINUTE_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/;
const LEGACY_MSG_ID_TS_RE = /^msg-(\d{13})(?:[^0-9]|$)/;
const MAX_DELETED_MESSAGES_PER_SESSION = 500;

export function inferLegacyMessageIdTimestampMs(id: unknown): number {
  if (typeof id !== 'string') return 0;
  const match = id.trim().match(LEGACY_MSG_ID_TS_RE);
  if (!match) return 0;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed >= 1_000_000_000_000 && parsed <= 9_999_999_999_999
    ? Math.round(parsed)
    : 0;
}

export function parseEntityTimestampMs(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return Math.round(v);
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (!trimmed) return 0;
    const normalized = LEGACY_UTC_MINUTE_RE.test(trimmed)
      ? `${trimmed.replace(' ', 'T')}Z`
      : trimmed;
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed);
  }
  return 0;
}

export function readEntityTimestampMs(item: unknown, fallback: number): number {
  if (!item || typeof item !== 'object') return fallback;
  const obj = item as Record<string, unknown>;
  for (const k of ['updatedAt', 'timestamp', 'createdAt']) {
    const parsed = parseEntityTimestampMs(obj[k]);
    if (parsed > 0) return parsed;
  }
  return fallback;
}

export function readMessageEffectiveTs(m: unknown): number {
  if (!m || typeof m !== 'object') return 0;
  const obj = m as Record<string, unknown>;
  for (const k of ['updatedAt', 'deletedAt', 'timestamp', 'createdAt']) {
    const parsed = parseEntityTimestampMs(obj[k]);
    if (parsed > 0) return parsed;
  }
  return inferLegacyMessageIdTimestampMs(obj.id);
}

function readMessageSortTs(m: unknown, fallbackOrder: number): number {
  if (!m || typeof m !== 'object') return fallbackOrder;
  const obj = m as Record<string, unknown>;
  for (const k of ['timestamp', 'createdAt', 'updatedAt']) {
    const parsed = parseEntityTimestampMs(obj[k]);
    if (parsed > 0) return parsed;
  }
  const inferred = inferLegacyMessageIdTimestampMs(obj.id);
  return inferred > 0 ? inferred : fallbackOrder;
}

function readDeletedMessagesMap(obj: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!obj || typeof obj !== 'object') return out;
  const src = obj as Record<string, unknown>;
  const candidates: unknown[] = [src.deletedMessages];
  if (src.session && typeof src.session === 'object' && !Array.isArray(src.session)) {
    candidates.push((src.session as Record<string, unknown>).deletedMessages);
  }
  for (const cand of candidates) {
    if (!cand || typeof cand !== 'object' || Array.isArray(cand)) continue;
    for (const [rawId, rawTs] of Object.entries(cand as Record<string, unknown>)) {
      const id = rawId.trim();
      const ts = typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs > 0 ? Math.round(rawTs) : 0;
      if (id && ts > 0) {
        out[id] = Math.max(out[id] || 0, ts);
      }
    }
  }
  return out;
}

function readClearedBeforeTs(obj: unknown): number {
  if (!obj || typeof obj !== 'object') return 0;
  const src = obj as Record<string, unknown>;
  const top =
    typeof src.clearedBeforeTs === 'number' && Number.isFinite(src.clearedBeforeTs) && src.clearedBeforeTs > 0
      ? Math.round(src.clearedBeforeTs)
      : 0;
  const nestedObj =
    src.session && typeof src.session === 'object' && !Array.isArray(src.session)
      ? (src.session as Record<string, unknown>)
      : null;
  const nested =
    nestedObj &&
    typeof nestedObj.clearedBeforeTs === 'number' &&
    Number.isFinite(nestedObj.clearedBeforeTs) &&
    nestedObj.clearedBeforeTs > 0
      ? Math.round(nestedObj.clearedBeforeTs)
      : 0;
  return Math.max(top, nested);
}

function trimDeletedMessagesMap(
  map: Record<string, number>,
  maxEntries = MAX_DELETED_MESSAGES_PER_SESSION
): Record<string, number> {
  const entries = Object.entries(map).filter(
    ([id, ts]) => Boolean(id) && typeof ts === 'number' && Number.isFinite(ts) && ts > 0
  );
  if (entries.length <= maxEntries) return Object.fromEntries(entries);
  entries.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(entries.slice(0, maxEntries));
}

function isGreetingLikeMessage(m: ChatMessage | Record<string, unknown>): boolean {
  if (!m || typeof m !== 'object') return false;
  const obj = m as Record<string, unknown>;
  if (obj.role !== 'assistant') return false;
  const id = typeof obj.id === 'string' ? obj.id : '';
  const createdAt = typeof obj.createdAt === 'string' ? obj.createdAt.trim() : '';
  return (
    id.startsWith('init-') ||
    createdAt === '시작' ||
    (typeof obj.greetingIndex === 'number' && Number.isFinite(obj.greetingIndex))
  );
}

/**
 * 시작(첫인사) 말풍선의 동일 내용 중복 증식을 차단하고 이미 중복된 시작 메시지도 정리합니다.
 */
export function dedupeGreetingMessages<T extends ChatMessage>(messages: T[]): T[] {
  if (!Array.isArray(messages) || messages.length <= 1) return messages || [];
  const out: T[] = [];
  const seenGreetingContents = new Set<string>();
  for (const m of messages) {
    if (!m) continue;
    const normContent = typeof m.content === 'string' ? m.content.trim() : '';
    const greetingLike = isGreetingLikeMessage(m);
    if (greetingLike && normContent) {
      if (seenGreetingContents.has(normContent)) continue;
      seenGreetingContents.add(normContent);
    }
    const prev = out[out.length - 1];
    if (
      prev &&
      m.role === 'assistant' &&
      prev.role === 'assistant' &&
      normContent &&
      typeof prev.content === 'string' &&
      prev.content.trim() === normContent &&
      (greetingLike || isGreetingLikeMessage(prev))
    ) {
      continue;
    }
    out.push(m);
  }
  return out;
}

export function mergeMessagesWithTombstones<T extends ChatMessage>(
  localMsgs: T[],
  remoteMsgs: T[],
  localDeleted?: Record<string, number>,
  remoteDeleted?: Record<string, number>,
  localClearedBeforeTs = 0,
  remoteClearedBeforeTs = 0
): {
  messages: T[];
  deletedMessages?: Record<string, number>;
  clearedBeforeTs?: number;
} {
  const mergedDeleted: Record<string, number> = { ...localDeleted };
  for (const [id, ts] of Object.entries(remoteDeleted || {})) {
    if (id && typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
      mergedDeleted[id] = Math.max(mergedDeleted[id] || 0, Math.round(ts));
    }
  }
  const mergedClearedBeforeTs = Math.max(
    Number.isFinite(localClearedBeforeTs) && localClearedBeforeTs > 0 ? Math.round(localClearedBeforeTs) : 0,
    Number.isFinite(remoteClearedBeforeTs) && remoteClearedBeforeTs > 0 ? Math.round(remoteClearedBeforeTs) : 0
  );

  const byId = new Map<string, { msg: T; order: number }>();
  let order = 0;
  const ingest = (list: T[]) => {
    for (const m of list || []) {
      if (!m || !m.id) continue;
      const prev = byId.get(m.id);
      if (!prev) {
        byId.set(m.id, { msg: m, order: order++ });
        continue;
      }
      const prevTs = readMessageEffectiveTs(prev.msg);
      const nextTs = readMessageEffectiveTs(m);
      if (nextTs >= prevTs) {
        byId.set(m.id, { msg: { ...prev.msg, ...m }, order: prev.order });
      }
    }
  };
  ingest(localMsgs);
  ingest(remoteMsgs);

  const surviving: Array<{ msg: T; order: number }> = [];
  for (const [id, entry] of byId.entries()) {
    const msgTs = readMessageEffectiveTs(entry.msg);
    const delTs = mergedDeleted[id] || 0;
    if (delTs > 0) {
      if (delTs >= msgTs) {
        continue;
      }
      delete mergedDeleted[id];
    }
    if (
      mergedClearedBeforeTs > 0 &&
      !isGreetingLikeMessage(entry.msg) &&
      msgTs > 0 &&
      msgTs <= mergedClearedBeforeTs
    ) {
      continue;
    }
    surviving.push(entry);
  }

  const messages = dedupeGreetingMessages(
    surviving
      .sort((a, b) => {
        const ta = readMessageSortTs(a.msg, a.order);
        const tb = readMessageSortTs(b.msg, b.order);
        return ta !== tb ? ta - tb : a.order - b.order;
      })
      .map((x) => x.msg)
  );
  const trimmedDeleted = trimDeletedMessagesMap(mergedDeleted);
  return {
    messages,
    ...(Object.keys(trimmedDeleted).length > 0 ? { deletedMessages: trimmedDeleted } : {}),
    ...(mergedClearedBeforeTs > 0 ? { clearedBeforeTs: mergedClearedBeforeTs } : {}),
  };
}

export function isUnmodifiedInitialSoloSession(s?: ChatSession | null): boolean {
  if (!s) return true;
  const msgs = Array.isArray(s.messages) ? s.messages : [];
  const onlyGreetingOrEmpty = msgs.every(
    (m) => m && m.role === 'assistant' && isGreetingLikeMessage(m)
  );
  if (!onlyGreetingOrEmpty) return false;
  if (s.deletedMessages && Object.keys(s.deletedMessages).length > 0) return false;
  if (typeof s.clearedBeforeTs === 'number' && s.clearedBeforeTs > 0) return false;
  if ((s.memorySummary || '').trim().length > 0) return false;
  if ((s.authorNote || '').trim().length > 0) return false;
  if (s.firstMessageDisabled) return false;
  if (s.bindedPersonaId || s.bindedPresetId) return false;
  return true;
}

export interface BuiltLocalChange {
  change: SyncPushChange;
  hash: string;
}

export function isSampleOrDefaultCharacter(charId: string, name?: string | null): boolean {
  if (charId === 'char-aria-01' || charId === 'char-seoyeon-01') return true;
  const cleanName = (name || '').trim();
  return (
    cleanName === '아리아' ||
    cleanName === '아리아 (샘플 캐릭터)' ||
    cleanName === '윤서연' ||
    cleanName === '새 캐릭터'
  );
}

export function isUnmodifiedDefaultCharacter(c?: CharacterCard | null): boolean {
  if (!c) return false;
  const cleanName = (c.name || '').trim();
  if (c.id === 'char-aria-01' || cleanName === '아리아' || cleanName === '아리아 (샘플 캐릭터)') {
    const desc = (c.description || '').trim();
    const creator = (c.creator || '').trim();
    const subtitle = (c.subtitle || '').trim();
    const looksDefaultName =
      cleanName === '' || cleanName === '아리아' || cleanName === '아리아 (샘플 캐릭터)';
    const looksDefaultDesc =
      !desc || desc.startsWith('심야 도서관 열람실에서 이야기를 나누는 차분하고 재치 있는 대화 파트너');
    const looksDefaultMeta =
      (!creator || creator === 'RONA') &&
      (!subtitle ||
        subtitle === '심야 도서관 열람실의 대화 파트너' ||
        subtitle.includes('RisuAI 채팅 테스트용 기본 카드'));
    return looksDefaultName && looksDefaultDesc && looksDefaultMeta;
  }
  if (c.id === 'char-seoyeon-01') {
    const creator = (c.creator || '').trim();
    const subtitle = (c.subtitle || '').trim();
    const ts = readEntityTimestampMs(c, 0);
    const hasCustomAvatar = Boolean(
      isValidAvatarSrc(c.avatar) &&
        (c.avatar!.trim().startsWith('data:') ||
          !c.avatar!.trim().startsWith('/assets/defaults/char-seoyeon/'))
    );
    const hasCustomExpressions = Object.values(c.expressionImages || {}).some((entry) => {
      if (!entry?.dataUrl) return false;
      if (entry.dataUrl.startsWith('data:')) return true;
      if (!entry.dataUrl.startsWith('/assets/defaults/char-seoyeon/')) return true;
      const entryTs = entry.updatedAt ? Date.parse(entry.updatedAt) : 0;
      return Number.isFinite(entryTs) && entryTs > 1;
    });
    const hasCustomAssets = (Array.isArray(c.assets) ? c.assets : []).some((asset) => {
      if (!asset?.dataUrl) return false;
      if (asset.dataUrl.startsWith('data:')) return true;
      if (!asset.dataUrl.startsWith('/assets/defaults/char-seoyeon/')) return true;
      const assetTs = asset.updatedAt ? Date.parse(asset.updatedAt) : 0;
      return Number.isFinite(assetTs) && assetTs > 1;
    });
    const hasTombstones =
      Object.keys(sanitizeDeletionTombstones(c.deletedExpressionTombstones)).length > 0 ||
      Object.keys(sanitizeDeletionTombstones(c.deletedAssetTombstones)).length > 0;
    if (hasCustomAvatar || hasCustomExpressions || hasCustomAssets || hasTombstones) {
      return false;
    }
    return (
      ts <= 1 &&
      (cleanName === '' || cleanName === '윤서연') &&
      (!creator || creator === 'RONA') &&
      (!subtitle || subtitle === '해빛동 옆집 소꿉친구 · 12년째 같은 골목')
    );
  }
  if (cleanName === '새 캐릭터') {
    return (
      !(c.description || '').trim() &&
      !(c.personality || '').trim() &&
      !(c.scenario || '').trim() &&
      !(c.firstMessage || '').trim()
    );
  }
  return false;
}

export function isUnmodifiedDefaultPersona(p?: UserPersona | null): boolean {
  if (!p) return false;
  const name = (p.name || '').trim();
  const memo = (p.memo || '').trim();
  const desc = (p.description || '').trim();
  const isDefaultName = name === '' || name === '사용자' || name === 'User';
  const isDefaultMemo = memo === '' || memo === '기본 프로필' || memo === 'Default Profile';
  return isDefaultName && isDefaultMemo && !desc;
}

export function isUnmodifiedDefaultUserName(name?: string | null): boolean {
  const clean = (name || '').trim();
  return clean === '' || clean === '사용자' || clean === 'User';
}

export function isUnmodifiedDefaultUserProfile(
  activePersonaId: string,
  userPersonaName: string,
  personas: UserPersona[]
): boolean {
  if (!isUnmodifiedDefaultUserName(userPersonaName)) return false;
  const active = personas.find((p) => p.id === activePersonaId) || personas[0];
  if (active && !isUnmodifiedDefaultPersona(active)) return false;
  return personas.every((p) => isUnmodifiedDefaultPersona(p));
}

export function isUnmodifiedDefaultAgent(a?: KoraCustomAgent | null): boolean {
  if (!a) return false;
  const def = DEFAULT_CUSTOM_AGENTS.find((d) => d.id === a.id);
  if (!def) return false;
  const modeMatchesDefault =
    a.engineMode === def.engineMode ||
    (def.id === 'agent-story-assistant' && a.engineMode === 'aicore');
  return (
    a.name === def.name &&
    (a.description === def.description ||
      (def.id === 'agent-story-assistant' &&
        a.description ===
          '로어북과 장기기억 도구를 연결해 캐릭터 설정과 문맥을 정밀하게 유지하는 기본 에이전트')) &&
    (a.systemPrompt === def.systemPrompt ||
      (def.id === 'agent-story-assistant' &&
        (a.systemPrompt ===
          '당신은 KORA의 지능형 스토리·롤플레이 보조 에이전트입니다. 필요한 경우 연결된 도구(로어북 검색, 장기기억 검색, 장면 태그 준비)를 활용해 정확한 맥락을 바탕으로 자연스러운 한국어 응답을 작성하세요.' ||
          a.systemPrompt ===
            '당신은 KORA의 스토리·롤플레이 보조 에이전트입니다. 필요한 경우 연결된 도구(로어북 검색, 장기기억 검색, 장면 태그 준비)를 활용해 정확한 맥락을 바탕으로 자연스러운 한국어 응답을 작성하세요.'))) &&
    modeMatchesDefault &&
    (JSON.stringify(a.toolIds || []) === JSON.stringify(def.toolIds || []) ||
      (def.id === 'agent-story-assistant' &&
        JSON.stringify(a.toolIds || []) ===
          JSON.stringify(LEGACY_SEED_STORY_ASSISTANT_TOOL_IDS))) &&
    JSON.stringify(a.skillIds || []) === JSON.stringify(def.skillIds || [])
  );
}

export function isUnmodifiedDefaultSkill(s?: KoraCustomSkill | null): boolean {
  if (!s) return false;
  const def = DEFAULT_CUSTOM_SKILLS.find((d) => d.id === s.id);
  if (!def) return false;
  return (
    s.name === def.name &&
    s.description === def.description &&
    s.trigger === def.trigger &&
    s.instructions === def.instructions &&
    s.enabled === def.enabled
  );
}

export function buildLocalChangesFromSnapshot(
  snap: RonaLocalSyncSnapshot,
  prefs: RonaSyncPrefs,
  now: number,
  syncedHashes: Record<string, SyncedHashEntry>,
  tombstones: Record<string, SyncTombstoneEntry>
): BuiltLocalChange[] {
  const built: BuiltLocalChange[] = [];
  const nsSet = new Set(prefs.namespaces);

  const pushEntity = (
    namespace: SyncNamespace,
    id: string,
    sourceObj: unknown,
    payload: unknown,
    explicitOverrideTs = 0,
    allowNowBumpOnHashChange = true
  ) => {
    const key = `${namespace}:${id}`;
    const hash = hashSyncPayload(payload);
    const prev = syncedHashes[key];
    const explicitTs = explicitOverrideTs > 0 ? explicitOverrideTs : readEntityTimestampMs(sourceObj, 0);
    // 삭제 툼스톤이 기록된 항목은 삭제 시각보다 더 최근에 실제로 수정·재생성된 경우에만 툼스톤을 해제하고 동기화합니다.
    const tomb = tombstones[key];
    if (tomb?.deleted) {
      if (explicitTs <= 0 || explicitTs <= tomb.deletedAt) {
        return;
      }
      delete tombstones[key];
      clearSyncTombstone(namespace, id);
    }
    // 실제 사용자 수정 시각(explicitTs)이 있으면 그대로 유지하고,
    // 기동/초기 로드 시 및 아바타 미복원/빈 값 상태에서는 절대 Date.now()로 덮어쓰지 않습니다.
    const stableTs =
      explicitTs > 0
        ? explicitTs
        : prev
          ? prev.hash === hash && prev.updatedAt > 0
            ? prev.updatedAt
            : allowNowBumpOnHashChange
              ? now
              : prev.updatedAt > 0
                ? prev.updatedAt
                : LEGACY_ENTITY_BASELINE_TS
          : LEGACY_ENTITY_BASELINE_TS;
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
      // 미수정 기본 샘플 캐릭터("아리아 (샘플 캐릭터)", "새 캐릭터")는 PUSH에서 완전 제외합니다.
      if (isUnmodifiedDefaultCharacter(c)) continue;
      const rawHadUnrestoredBlob = hasUnrestoredInlineBlobToken(c);
      const sanitizedChar = mergeCharacterForPushWithStoredMedia(c, null);
      const hasValidAvatar = isValidAvatarSrc(sanitizedChar.avatar);
      // 로컬 아바타가 미복원 토큰이거나 빈 문자열인 경우 해시 변화로 stableTs = now가 부여되어
      // PC 동기화 허브의 정상 아바타를 덮어쓰는 역전파를 차단합니다.
      const allowNowBump = hasValidAvatar && !rawHadUnrestoredBlob;
      pushEntity(
        'characters',
        `char:${sanitizedChar.id}`,
        sanitizedChar,
        {
          kind: 'character',
          data: {
            ...sanitizedChar,
            assets: Array.isArray(sanitizedChar.assets) ? sanitizedChar.assets : [],
          },
        },
        0,
        allowNowBump
      );
    }
    for (const p of snap.personas) {
      if (!p?.id) continue;
      // 미수정 기본 페르소나("사용자", 기본 프로필)는 PUSH에서 완전 제외합니다.
      if (isUnmodifiedDefaultPersona(p)) continue;
      pushEntity('characters', `persona:${p.id}`, p, { kind: 'persona', data: p });
    }
    const profileIsPlaceholder = isUnmodifiedDefaultUserProfile(
      snap.activePersonaId || '',
      snap.userPersonaName || '',
      snap.personas || []
    );
    // 미수정 기본 프로필은 PUSH에서 완전 제외합니다.
    if (!profileIsPlaceholder) {
      const profileTs =
        typeof snap.userProfileUpdatedAt === 'number' && snap.userProfileUpdatedAt > 0
          ? snap.userProfileUpdatedAt
          : loadUserProfileUpdatedAt();
      pushEntity(
        'characters',
        'user-profile:active',
        null,
        {
          kind: 'userProfile',
          activePersonaId: snap.activePersonaId || '',
          userName: snap.userPersonaName || '',
        },
        profileTs
      );
    }
    for (const w of snap.groupWorldviews) {
      if (!w?.id) continue;
      pushEntity('characters', `worldview:${w.id}`, w, { kind: 'worldview', data: w });
    }
  }

  if (nsSet.has('chats')) {
    for (const [charId, sessions] of Object.entries(snap.sessionsByChar || {})) {
      const charTomb = tombstones[`characters:char:${charId}`];
      const charObj = (snap.characters || []).find((c) => c.id === charId);
      if (charTomb?.deleted) {
        const charTs = charObj && !isUnmodifiedDefaultCharacter(charObj) ? readEntityTimestampMs(charObj, 0) : 0;
        if (charTs <= charTomb.deletedAt) continue;
      }
      for (const s of sessions || []) {
        if (!s?.id) continue;
        // 사용자 메시지·삭제 툼스톤·노트 수정이 전혀 없는 순수 자동 생성 초기 빈 세션은 허브로 PUSH하지 않습니다.
        if (isUnmodifiedInitialSoloSession(s)) {
          continue;
        }
        const trimmedDel = s.deletedMessages ? trimDeletedMessagesMap(s.deletedMessages) : {};
        const hasDel = Object.keys(trimmedDel).length > 0;
        const clearedTs =
          typeof s.clearedBeforeTs === 'number' && Number.isFinite(s.clearedBeforeTs) && s.clearedBeforeTs > 0
            ? Math.round(s.clearedBeforeTs)
            : 0;
        const sessionMeta: Record<string, unknown> = { ...s, messages: undefined };
        if (hasDel) sessionMeta.deletedMessages = trimmedDel;
        else delete sessionMeta.deletedMessages;
        if (clearedTs > 0) sessionMeta.clearedBeforeTs = clearedTs;
        else delete sessionMeta.clearedBeforeTs;
        pushEntity('chats', `solo:${charId}:${s.id}`, s, {
          kind: 'solo',
          charId,
          session: sessionMeta,
          messages: dedupeGreetingMessages(s.messages || []),
          ...(hasDel ? { deletedMessages: trimmedDel } : {}),
          ...(clearedTs > 0 ? { clearedBeforeTs: clearedTs } : {}),
        });
      }
    }
    for (const gs of snap.groupSessions || []) {
      if (!gs?.id) continue;
      const trimmedDel = gs.deletedMessages ? trimDeletedMessagesMap(gs.deletedMessages) : {};
      const hasDel = Object.keys(trimmedDel).length > 0;
      const clearedTs =
        typeof gs.clearedBeforeTs === 'number' && Number.isFinite(gs.clearedBeforeTs) && gs.clearedBeforeTs > 0
          ? Math.round(gs.clearedBeforeTs)
          : 0;
      const sessionMeta: Record<string, unknown> = { ...gs, messages: undefined };
      if (hasDel) sessionMeta.deletedMessages = trimmedDel;
      else delete sessionMeta.deletedMessages;
      if (clearedTs > 0) sessionMeta.clearedBeforeTs = clearedTs;
      else delete sessionMeta.clearedBeforeTs;
      pushEntity('chats', `group:${gs.id}`, gs, {
        kind: 'group',
        session: sessionMeta,
        messages: dedupeGreetingMessages((gs.messages || []) as unknown as ChatMessage[]),
        ...(hasDel ? { deletedMessages: trimmedDel } : {}),
        ...(clearedTs > 0 ? { clearedBeforeTs: clearedTs } : {}),
      });
    }
  }

  if (nsSet.has('ltm')) {
    for (const node of snap.ltmMemories || []) {
      if (!node?.id) continue;
      pushEntity('ltm', node.id, node, node);
    }
    for (const hp of snap.hypaPresets || []) {
      if (!hp?.id) continue;
      pushEntity('ltm', `hypa-preset:${hp.id}`, hp, { kind: 'hypaPreset', data: hp });
    }
    if (snap.activeHypaPresetId) {
      const explicitHypaActiveTs =
        typeof snap.activeHypaPresetUpdatedAt === 'number' && snap.activeHypaPresetUpdatedAt > 0
          ? snap.activeHypaPresetUpdatedAt
          : loadActiveHypaPresetUpdatedAt();
      const hasUserHypaChange = explicitHypaActiveTs > LEGACY_ENTITY_BASELINE_TS;
      const isDefaultHypa = snap.activeHypaPresetId === 'hypa-balanced';
      if (!isDefaultHypa || hasUserHypaChange) {
        const hypaActiveTs = hasUserHypaChange
          ? explicitHypaActiveTs
          : LEGACY_ENTITY_BASELINE_TS;
        pushEntity(
          'ltm',
          'hypa-settings:active',
          null,
          {
            kind: 'hypaActive',
            activeHypaPresetId: snap.activeHypaPresetId,
            ...(hasUserHypaChange ? { explicit: true } : {}),
          },
          hypaActiveTs
        );
      }
    }
  }

  if (nsSet.has('presets')) {
    for (const pr of snap.presets || []) {
      if (!pr?.id) continue;
      pushEntity('presets', pr.id, pr, pr);
    }
    for (const agent of snap.customAgents || []) {
      if (!agent?.id) continue;
      // 미수정 기본 에이전트는 PUSH에서 완전 제외합니다.
      if (isUnmodifiedDefaultAgent(agent)) continue;
      pushEntity('presets', `agent:${agent.id}`, agent, { kind: 'customAgent', data: agent });
    }
    for (const skill of snap.customSkills || []) {
      if (!skill?.id) continue;
      // 미수정 기본 스킬은 PUSH에서 완전 제외합니다.
      if (isUnmodifiedDefaultSkill(skill)) continue;
      pushEntity('presets', `skill:${skill.id}`, skill, { kind: 'customSkill', data: skill });
    }
    const hasAgentBindings = Boolean(snap.activeChatAgentId || snap.activeWorkshopAgentId);
    const bindingsTs =
      typeof snap.agentBindingsUpdatedAt === 'number' && snap.agentBindingsUpdatedAt > 0
        ? snap.agentBindingsUpdatedAt
        : loadAgentBindingsUpdatedAt();
    const hasExplicitBindingsChange = bindingsTs > LEGACY_ENTITY_BASELINE_TS;
    if (hasAgentBindings || hasExplicitBindingsChange) {
      pushEntity(
        'presets',
        'agent-bindings:active',
        null,
        {
          kind: 'agentBindings',
          activeChatAgentId: snap.activeChatAgentId || '',
          activeWorkshopAgentId: snap.activeWorkshopAgentId || '',
          ...(hasExplicitBindingsChange ? { explicit: true } : {}),
        },
        hasExplicitBindingsChange ? bindingsTs : Math.max(bindingsTs, LEGACY_ENTITY_BASELINE_TS)
      );
    }
    for (const mod of snap.risuModules || []) {
      if (!mod?.id) continue;
      pushEntity('presets', `risumod:${mod.id}`, mod, { kind: 'risuModule', data: mod });
    }
    for (const [modelKey, workState] of Object.entries(snap.sdPerModelSettings || {})) {
      const cleanKey = (modelKey || '').trim();
      if (!cleanKey || !workState || typeof workState !== 'object') continue;
      pushEntity('presets', `sd-per-model:${cleanKey}`, workState, {
        kind: 'sdPerModelSetting',
        modelKey: cleanKey,
        data: workState,
      });
    }
    if (Array.isArray(snap.imgPromptPrefixPresets) || typeof snap.imgPromptPrefix === 'string') {
      const explicitPrefixTs =
        typeof snap.imgPromptPrefixUpdatedAt === 'number' && snap.imgPromptPrefixUpdatedAt > 0
          ? snap.imgPromptPrefixUpdatedAt
          : loadImgPrefixPresetsUpdatedAt();
      const hasUserPrefixTouch = explicitPrefixTs > LEGACY_ENTITY_BASELINE_TS;
      const hasNonEmptyPrefix = typeof snap.imgPromptPrefix === 'string' && snap.imgPromptPrefix.trim().length > 0;
      const hasCustomPrefixPresets =
        Array.isArray(snap.imgPromptPrefixPresets) &&
        snap.imgPromptPrefixPresets.some((p) => Boolean(p && !String(p.id || '').startsWith('preset-default')));
      if (hasUserPrefixTouch || hasNonEmptyPrefix || hasCustomPrefixPresets) {
        const prefixTs = hasUserPrefixTouch ? explicitPrefixTs : LEGACY_ENTITY_BASELINE_TS + 1;
        pushEntity(
          'presets',
          'img-prefix-presets:active',
          null,
          {
            kind: 'imgPrefixPresets',
            presets: Array.isArray(snap.imgPromptPrefixPresets) ? snap.imgPromptPrefixPresets : [],
            imgPromptPrefix: typeof snap.imgPromptPrefix === 'string' ? snap.imgPromptPrefix : '',
          },
          prefixTs
        );
      }
    }
    if (typeof snap.showSensitiveContent === 'boolean') {
      const explicitDisplayPrefsTs =
        typeof snap.displayPrefsUpdatedAt === 'number' && snap.displayPrefsUpdatedAt > 0
          ? snap.displayPrefsUpdatedAt
          : loadDisplayPrefsUpdatedAt();
      const hasUserToggle = explicitDisplayPrefsTs > LEGACY_ENTITY_BASELINE_TS;
      // 사용자가 실제로 토글한 적이 없는 미수정 기본값(showSensitiveContent: false)은 허브에 푸시하지 않습니다.
      if (snap.showSensitiveContent === true || hasUserToggle) {
        const displayPrefsTs = hasUserToggle
          ? explicitDisplayPrefsTs
          : LEGACY_ENTITY_BASELINE_TS + 1;
        pushEntity(
          'presets',
          'display-prefs:active',
          null,
          {
            kind: 'displayPrefs',
            showSensitiveContent: snap.showSensitiveContent,
          },
          displayPrefsTs
        );
      }
    }
  }

  if (nsSet.has('secrets') && prefs.syncApiTokens !== false && snap.apiSecrets) {
    const entries: Record<string, SecretSyncEntry> = {};
    let maxTs = 0;
    for (const [k, entry] of Object.entries(snap.apiSecrets)) {
      const val = typeof entry?.value === 'string' ? entry.value.trim() : '';
      const clearedAt =
        typeof entry?.clearedAt === 'number' && Number.isFinite(entry.clearedAt) && entry.clearedAt > 0
          ? Math.round(entry.clearedAt)
          : undefined;
      if (!val && !clearedAt) continue;
      const ts =
        typeof entry?.updatedAt === 'number' && Number.isFinite(entry.updatedAt) && entry.updatedAt > 0
          ? Math.round(entry.updatedAt)
          : now;
      if (ts > maxTs) maxTs = ts;
      entries[k] = clearedAt ? { value: val, updatedAt: ts, clearedAt } : { value: val, updatedAt: ts };
    }
    if (Object.keys(entries).length > 0) {
      const payload: SecretsSyncPayload = { kind: 'api_secrets_v1', entries };
      pushEntity('secrets', 'api-keys', null, payload, maxTs || now);
    }
  }

  return built;
}

export interface GallerySyncTestHooks {
  loadGallery?: () => Promise<GeneratedImageItem[]>;
  saveGallery?: (
    item: GeneratedImageItem,
    opts?: { force?: boolean; skipSyncTrigger?: boolean }
  ) => Promise<GeneratedImageItem>;
  deleteGallery?: (
    targets: GeneratedImageItem[],
    opts?: { skipSyncDeletion?: boolean }
  ) => Promise<{ deletedCount: number; nativeDeleted: number }>;
  loadCharAssets?: () => Promise<Awaited<ReturnType<typeof loadAllCharAssetsFromIdb>> | null>;
}

export async function applyPulledRecordsToLocal(
  settings: PcConnSettings,
  records: SyncRecord[],
  snap: RonaLocalSyncSnapshot,
  prefs: RonaSyncPrefs,
  tombstones: Record<string, SyncTombstoneEntry>,
  syncedHashes: Record<string, SyncedHashEntry>,
  galleryTestHooks?: GallerySyncTestHooks
): Promise<{
  patch: RonaPulledMergePatch;
  reassertTombstones: SyncPushChange[];
  localWonKeys: string[];
  unrestoredBlobKeys: string[];
  tombstonesMutated: boolean;
  pulledGalleryCount: number;
  deletedGalleryCount: number;
  deletedGalleryIds: string[];
  pulledGalleryFailedCount: number;
  pulledGalleryFailedReasons: string[];
}> {
  const patch: RonaPulledMergePatch = {};
  const reassertTombstones: SyncPushChange[] = [];
  const localWonKeySet = new Set<string>();
  const unrestoredBlobKeySet = new Set<string>();
  let tombstonesMutated = false;
  if (records.length === 0) {
    return {
      patch,
      reassertTombstones,
      localWonKeys: [],
      unrestoredBlobKeys: [],
      tombstonesMutated,
      pulledGalleryCount: 0,
      deletedGalleryCount: 0,
      deletedGalleryIds: [],
      pulledGalleryFailedCount: 0,
      pulledGalleryFailedReasons: [],
    };
  }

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
  const risuModuleMap = new Map((snap.risuModules || []).map((m) => [m.id, m]));
  const hypaPresetMap = new Map((snap.hypaPresets || []).map((hp) => [hp.id, hp]));
  const sdPerModelMap: Record<string, SdModelWorkState> = { ...snap.sdPerModelSettings };
  const agentMap = new Map((snap.customAgents || []).map((a) => [a.id, a]));
  const skillMap = new Map((snap.customSkills || []).map((s) => [s.id, s]));
  let mergedSecrets: Record<string, SecretSyncEntry> = { ...snap.apiSecrets };

  let charDirty = false;
  let personaDirty = false;
  let worldDirty = false;
  let soloDirty = false;
  let groupDirty = false;
  let ltmDirty = false;
  let presetDirty = false;
  let risuModuleDirty = false;
  let hypaPresetDirty = false;
  let sdPerModelDirty = false;
  let pulledActiveHypaPresetId: string | undefined;
  let pulledHypaActiveTs =
    typeof snap.activeHypaPresetUpdatedAt === 'number' && snap.activeHypaPresetUpdatedAt > 0
      ? snap.activeHypaPresetUpdatedAt
      : loadActiveHypaPresetUpdatedAt();
  let pulledImgPrefixPresets: ImagePrefixPreset[] | undefined;
  let pulledImgPromptPrefix: string | undefined;
  let pulledImgPrefixTs =
    typeof snap.imgPromptPrefixUpdatedAt === 'number' && snap.imgPromptPrefixUpdatedAt > 0
      ? snap.imgPromptPrefixUpdatedAt
      : loadImgPrefixPresetsUpdatedAt();
  let pulledShowSensitiveContent: boolean | undefined;
  let pulledDisplayPrefsTs =
    typeof snap.displayPrefsUpdatedAt === 'number' && snap.displayPrefsUpdatedAt > 0
      ? snap.displayPrefsUpdatedAt
      : loadDisplayPrefsUpdatedAt();
  let agentDirty = false;
  let skillDirty = false;
  let secretsDirty = false;
  let pulledActivePersonaId: string | undefined;
  let pulledUserName: string | undefined;
  let pulledProfileTs = 0;
  let pulledActiveChatAgentId: string | undefined;
  let pulledActiveWorkshopAgentId: string | undefined;
  let pulledBindingsTs = 0;

  const localProfileIsPlaceholder = isUnmodifiedDefaultUserProfile(
    snap.activePersonaId || '',
    snap.userPersonaName || '',
    snap.personas || []
  );
  const localProfileTs =
    typeof snap.userProfileUpdatedAt === 'number' && snap.userProfileUpdatedAt > 0
      ? snap.userProfileUpdatedAt
      : loadUserProfileUpdatedAt();
  const localBindingsTs =
    typeof snap.agentBindingsUpdatedAt === 'number' && snap.agentBindingsUpdatedAt > 0
      ? snap.agentBindingsUpdatedAt
      : loadAgentBindingsUpdatedAt();
  const localOnlyHasDefaultPersona =
    (snap.personas || []).length > 0 &&
    (snap.personas || []).every((p) => isUnmodifiedDefaultPersona(p));
  const localOnlyHasDefaultAgents =
    (snap.customAgents || []).every((a) => isUnmodifiedDefaultAgent(a));
  const localOnlyHasDefaultSkills =
    (snap.customSkills || []).every((s) => isUnmodifiedDefaultSkill(s));

  const recordRemoteTombstone = (ns: SyncNamespace, id: string, deletedAt: number) => {
    const key = `${ns}:${id}`;
    const prev = tombstones[key];
    if (!prev || deletedAt > prev.deletedAt) {
      tombstones[key] = { deleted: true, deletedAt };
      tombstonesMutated = true;
    }
    delete syncedHashes[key];
  };

  let pulledGalleryCount = 0;
  let deletedGalleryCount = 0;
  const deletedGalleryIds: string[] = [];
  let pulledGalleryFailedCount = 0;
  const pulledGalleryFailedReasons: string[] = [];
  const loadGalleryFn = galleryTestHooks?.loadGallery ?? loadGalleryImagesFromIdb;
  const saveGalleryFn = galleryTestHooks?.saveGallery ?? saveGalleryImageToIdb;
  const deleteGalleryFn = galleryTestHooks?.deleteGallery ?? deleteGalleryItemsCompletely;
  const hasIncomingGalleryMeta = records.some(
    (r) => r.namespace === 'galleryMeta' && !r.deleted && !(typeof r.deletedAt === 'number' && r.deletedAt > 0)
  );
  const hasIncomingGalleryDeletion = records.some(
    (r) => r.namespace === 'galleryMeta' && (r.deleted === true || (typeof r.deletedAt === 'number' && r.deletedAt > 0))
  );
  const existingLocalGalleryIds = new Set<string>();
  const existingLocalGalleryById = new Map<string, GeneratedImageItem>();
  if ((hasIncomingGalleryMeta && prefs.syncGalleryBlobs) || hasIncomingGalleryDeletion) {
    const localGallery = await loadGalleryFn().catch(() => []);
    for (const g of localGallery) {
      if (g?.id) {
        existingLocalGalleryIds.add(g.id);
        existingLocalGalleryById.set(g.id, g);
      }
    }
  }

  const hasIncomingCharacterRecs = records.some(
    (r) => r.namespace === 'characters' && !r.deleted && !(typeof r.deletedAt === 'number' && r.deletedAt > 0)
  );
  if (
    hasIncomingCharacterRecs &&
    charMap.size > 0 &&
    (galleryTestHooks?.loadCharAssets || typeof indexedDB !== 'undefined')
  ) {
    let storedForPull: Awaited<ReturnType<typeof loadAllCharAssetsFromIdb>> | null = null;
    if (galleryTestHooks?.loadCharAssets) {
      storedForPull = await galleryTestHooks.loadCharAssets().catch(() => null);
    } else {
      storedForPull = await loadAllCharAssetsFromIdb().catch(() => null);
    }
    if (storedForPull && Object.keys(storedForPull).length > 0) {
      for (const [cid, localCard] of Array.from(charMap.entries())) {
        const stored = storedForPull[cid];
        if (!stored) continue;
        const storedHasCustom =
          isValidCustomAvatarSrc(stored.avatar) ||
          (stored.assets || []).some((a) => isValidCustomMediaUrl(a?.dataUrl)) ||
          Object.values(stored.expressionImages || {}).some((e) =>
            isValidCustomMediaUrl(e?.dataUrl)
          ) ||
          Object.keys(stored.deletedExpressionTombstones || {}).length > 0 ||
          Object.keys(stored.deletedAssetTombstones || {}).length > 0;
        if (!storedHasCustom) continue;
        const localHasCustom =
          (localCard.assets || []).some((a) => Boolean(a?.dataUrl?.startsWith('data:'))) ||
          Object.values(localCard.expressionImages || {}).some((e) => Boolean(e?.dataUrl?.startsWith('data:')));
        const mergedExprTombs = mergeDeletionTombstones(
          stored.deletedExpressionTombstones,
          localCard.deletedExpressionTombstones
        );
        const mergedAssetTombs = mergeDeletionTombstones(
          stored.deletedAssetTombstones,
          localCard.deletedAssetTombstones
        );
        const mergedExpr = mergeExpressionImageMaps(
          stored.expressionImages,
          localHasCustom ? localCard.expressionImages : undefined,
          mergedExprTombs
        );
        const mergedAssets = mergeCharAssetsWithTombstones(
          stored.assets,
          localHasCustom ? localCard.assets : undefined,
          mergedAssetTombs
        );
        charMap.set(cid, {
          ...localCard,
          avatar: pickPreferredAvatarSrc(localCard.avatar, stored.avatar),
          assets: mergedAssets,
          expressionImages: Object.keys(mergedExpr).length > 0 ? mergedExpr : undefined,
          ...(Object.keys(mergedExprTombs).length > 0
            ? { deletedExpressionTombstones: mergedExprTombs }
            : {}),
          ...(Object.keys(mergedAssetTombs).length > 0
            ? { deletedAssetTombstones: mergedAssetTombs }
            : {}),
        });
      }
    }
  }

  for (const rawRec of records) {
    const isDeleted = rawRec.deleted === true || (typeof rawRec.deletedAt === 'number' && rawRec.deletedAt > 0);
    const deletedTs =
      typeof rawRec.deletedAt === 'number' && rawRec.deletedAt > 0
        ? rawRec.deletedAt
        : rawRec.updatedAt || Date.now();
    const recKey = `${rawRec.namespace}:${rawRec.id}`;
    const recUpdatedAt =
      typeof rawRec.updatedAt === 'number' && Number.isFinite(rawRec.updatedAt) && rawRec.updatedAt > 0
        ? rawRec.updatedAt
        : 0;
    const recUpdatedIso = recUpdatedAt > 0 ? new Date(recUpdatedAt).toISOString() : undefined;

    if (isDeleted) {
      const shouldLocalSurvive = (localEntity: unknown, isPlaceholder: boolean): boolean => {
        if (!localEntity || isPlaceholder) return false;
        const localTs = readEntityTimestampMs(localEntity, 0);
        return localTs > deletedTs;
      };
      const markLocalSurvivor = () => {
        localWonKeySet.add(recKey);
        delete syncedHashes[recKey];
        const prevTomb = tombstones[recKey];
        if (prevTomb?.deleted && prevTomb.deletedAt <= deletedTs) {
          delete tombstones[recKey];
          tombstonesMutated = true;
        }
      };

      if (rawRec.namespace === 'characters') {
        if (rawRec.id.startsWith('char:')) {
          const cid = rawRec.id.slice(5);
          const existing = charMap.get(cid);
          if (shouldLocalSurvive(existing, isUnmodifiedDefaultCharacter(existing))) {
            markLocalSurvivor();
            continue;
          }
          recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
          if (charMap.delete(cid)) charDirty = true;
          if (cid in sessionsByChar) {
            delete sessionsByChar[cid];
            soloDirty = true;
          }
        } else if (rawRec.id.startsWith('persona:')) {
          const pid = rawRec.id.slice(8);
          const existing = personaMap.get(pid);
          if (shouldLocalSurvive(existing, isUnmodifiedDefaultPersona(existing))) {
            markLocalSurvivor();
            continue;
          }
          recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
          if (personaMap.delete(pid)) personaDirty = true;
        } else if (rawRec.id.startsWith('worldview:')) {
          const wid = rawRec.id.slice(10);
          const existing = worldMap.get(wid);
          if (shouldLocalSurvive(existing, false)) {
            markLocalSurvivor();
            continue;
          }
          recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
          if (worldMap.delete(wid)) worldDirty = true;
        } else {
          recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
        }
      } else if (rawRec.namespace === 'chats') {
        if (rawRec.id.startsWith('solo:')) {
          const rest = rawRec.id.slice(5);
          const sepIdx = rest.indexOf(':');
          if (sepIdx > 0) {
            const cid = rest.slice(0, sepIdx);
            const sid = rest.slice(sepIdx + 1);
            const list = sessionsByChar[cid];
            const existing = list?.find((s) => s.id === sid);
            if (shouldLocalSurvive(existing, isUnmodifiedInitialSoloSession(existing))) {
              markLocalSurvivor();
              continue;
            }
            recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
            if (list) {
              const filtered = list.filter((s) => s.id !== sid);
              if (filtered.length !== list.length) {
                sessionsByChar[cid] = filtered;
                soloDirty = true;
              }
            }
          } else {
            recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
          }
        } else if (rawRec.id.startsWith('group:')) {
          const gid = rawRec.id.slice(6);
          const existing = groupMap.get(gid);
          if (shouldLocalSurvive(existing, false)) {
            markLocalSurvivor();
            continue;
          }
          recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
          if (groupMap.delete(gid)) groupDirty = true;
        } else {
          recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
        }
      } else if (rawRec.namespace === 'ltm') {
        if (rawRec.id.startsWith('hypa-preset:')) {
          const hid = rawRec.id.slice(12);
          const existing = hypaPresetMap.get(hid);
          if (shouldLocalSurvive(existing, false)) {
            markLocalSurvivor();
            continue;
          }
          recordRemoteTombstone('ltm', rawRec.id, deletedTs);
          recordRemoteTombstone('presets', rawRec.id, deletedTs);
          if (hypaPresetMap.delete(hid)) hypaPresetDirty = true;
        } else {
          const existing = ltmMap.get(rawRec.id);
          if (shouldLocalSurvive(existing, false)) {
            markLocalSurvivor();
            continue;
          }
          recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
          if (ltmMap.delete(rawRec.id)) ltmDirty = true;
        }
      } else if (rawRec.namespace === 'presets') {
        if (rawRec.id.startsWith('agent:')) {
          const aid = rawRec.id.slice(6);
          const existing = agentMap.get(aid);
          if (shouldLocalSurvive(existing, isUnmodifiedDefaultAgent(existing))) {
            markLocalSurvivor();
            continue;
          }
          recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
          if (agentMap.delete(aid)) agentDirty = true;
          if (snap.activeChatAgentId === aid) pulledActiveChatAgentId = '';
          if (snap.activeWorkshopAgentId === aid) pulledActiveWorkshopAgentId = '';
        } else if (rawRec.id.startsWith('skill:')) {
          const sid = rawRec.id.slice(6);
          const existing = skillMap.get(sid);
          if (shouldLocalSurvive(existing, isUnmodifiedDefaultSkill(existing))) {
            markLocalSurvivor();
            continue;
          }
          recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
          if (skillMap.delete(sid)) skillDirty = true;
        } else if (rawRec.id.startsWith('risumod:')) {
          const mid = rawRec.id.slice(8);
          const existing = risuModuleMap.get(mid);
          if (shouldLocalSurvive(existing, false)) {
            markLocalSurvivor();
            continue;
          }
          recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
          if (risuModuleMap.delete(mid)) risuModuleDirty = true;
        } else if (rawRec.id.startsWith('hypa-preset:')) {
          const hid = rawRec.id.slice(12);
          const existing = hypaPresetMap.get(hid);
          if (shouldLocalSurvive(existing, false)) {
            markLocalSurvivor();
            continue;
          }
          recordRemoteTombstone('ltm', rawRec.id, deletedTs);
          recordRemoteTombstone('presets', rawRec.id, deletedTs);
          if (hypaPresetMap.delete(hid)) hypaPresetDirty = true;
        } else if (rawRec.id.startsWith('sd-per-model:')) {
          const mk = rawRec.id.slice('sd-per-model:'.length);
          const existing = mk ? sdPerModelMap[mk] : undefined;
          if (shouldLocalSurvive(existing, false)) {
            markLocalSurvivor();
            continue;
          }
          recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
          if (mk && mk in sdPerModelMap) {
            delete sdPerModelMap[mk];
            sdPerModelDirty = true;
          }
        } else {
          const existing = presetMap.get(rawRec.id);
          if (shouldLocalSurvive(existing, false)) {
            markLocalSurvivor();
            continue;
          }
          recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
          if (presetMap.delete(rawRec.id)) {
            presetDirty = true;
          }
        }
      } else if (rawRec.namespace === 'galleryMeta') {
        const target = existingLocalGalleryById.get(rawRec.id);
        if (shouldLocalSurvive(target, false)) {
          markLocalSurvivor();
          continue;
        }
        recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
        existingLocalGalleryIds.delete(rawRec.id);
        existingLocalGalleryById.delete(rawRec.id);
        delete syncedHashes[recKey];
        if (target) {
          beginEchoSuppression();
          try {
            await deleteGalleryFn([target], { skipSyncDeletion: true });
            deletedGalleryCount += 1;
            deletedGalleryIds.push(rawRec.id);
          } catch (delErr) {
            console.warn(`[RONA Sync] 원격 갤러리 삭제 반영 실패 (${rawRec.id}):`, delErr);
          } finally {
            endEchoSuppression();
          }
        }
      } else {
        recordRemoteTombstone(rawRec.namespace, rawRec.id, deletedTs);
      }
      continue;
    }

    // 로컬에 삭제 툼스톤이 기록된 항목: deletedAt >= recUpdatedAt(또는 기본 플레이스홀더)이면 부활 차단,
    // recUpdatedAt > deletedAt인 정식 최신 수정본이면 구형 툼스톤을 자동 해제하고 반영합니다.
    const isHypaPresetRec =
      (rawRec.namespace === 'ltm' || rawRec.namespace === 'presets') &&
      rawRec.id.startsWith('hypa-preset:');
    const localTomb = isHypaPresetRec
      ? (() => {
          const tLtm = tombstones[`ltm:${rawRec.id}`];
          const tPre = tombstones[`presets:${rawRec.id}`];
          if (tLtm?.deleted && tPre?.deleted) {
            return tLtm.deletedAt >= tPre.deletedAt ? tLtm : tPre;
          }
          return tLtm?.deleted ? tLtm : tPre?.deleted ? tPre : undefined;
        })()
      : tombstones[recKey];
    if (localTomb?.deleted) {
      const payloadObj = (rawRec.payload && typeof rawRec.payload === 'object' ? rawRec.payload : null) as
        | { kind?: string; data?: Record<string, unknown>; session?: Record<string, unknown>; messages?: ChatMessage[] }
        | null;
      const payloadData = payloadObj?.data;
      const isSampleChar =
        rawRec.namespace === 'characters' &&
        rawRec.id.startsWith('char:') &&
        isSampleOrDefaultCharacter(rawRec.id.slice(5), typeof payloadData?.name === 'string' ? payloadData.name : undefined);
      const incomingIsDefaultPlaceholder =
        isSampleChar ||
        recUpdatedAt <= 1 ||
        (rawRec.namespace === 'characters' &&
          payloadObj?.kind === 'persona' &&
          isUnmodifiedDefaultPersona(payloadData as unknown as UserPersona)) ||
        (rawRec.namespace === 'presets' &&
          payloadObj?.kind === 'customAgent' &&
          isUnmodifiedDefaultAgent(payloadData as unknown as KoraCustomAgent)) ||
        (rawRec.namespace === 'presets' &&
          payloadObj?.kind === 'customSkill' &&
          isUnmodifiedDefaultSkill(payloadData as unknown as KoraCustomSkill)) ||
        (rawRec.namespace === 'chats' &&
          payloadObj?.kind === 'solo' &&
          isUnmodifiedInitialSoloSession({
            ...((payloadObj.session || {}) as unknown as ChatSession),
            messages: Array.isArray(payloadObj.messages) ? payloadObj.messages : [],
          }));
      if (incomingIsDefaultPlaceholder || localTomb.deletedAt >= recUpdatedAt) {
        const reassertTs = incomingIsDefaultPlaceholder
          ? Math.max(localTomb.deletedAt, recUpdatedAt + 1)
          : localTomb.deletedAt;
        reassertTombstones.push({
          id: rawRec.id,
          namespace: rawRec.namespace,
          updatedAt: reassertTs,
          deletedAt: reassertTs,
          deleted: true,
        });
        continue;
      }
      // 더 최근에 수정·재생성된 정식 원격 레코드 승리 -> 구형 툼스톤 해제
      delete tombstones[recKey];
      if (isHypaPresetRec) {
        delete tombstones[`ltm:${rawRec.id}`];
        delete tombstones[`presets:${rawRec.id}`];
      }
      tombstonesMutated = true;
    }

    const rec: SyncRecord =
      (rawRec.namespace === 'characters' || rawRec.namespace === 'chats') && rawRec.payload
        ? { ...rawRec, payload: await restoreInlineBlobsInValue(settings, rawRec.payload) }
        : rawRec;
    if (
      (rec.namespace === 'characters' || rec.namespace === 'chats') &&
      hasUnrestoredInlineBlobToken(rec.payload)
    ) {
      unrestoredBlobKeySet.add(recKey);
      delete syncedHashes[recKey];
    }

    if (rec.namespace === 'characters') {
      const p = rec.payload as {
        kind?: string;
        data?: Record<string, unknown>;
        activePersonaId?: string;
        userName?: string;
      } | null;
      if (p?.kind === 'character' && p.data && typeof p.data.id === 'string') {
        const incoming = p.data as unknown as CharacterCard;
        const existing = charMap.get(incoming.id);
        const incomingIsPlaceholder = isUnmodifiedDefaultCharacter(incoming) || recUpdatedAt <= 1;
        if (incomingIsPlaceholder && existing && !isUnmodifiedDefaultCharacter(existing)) {
          continue;
        }
        const localTs = existing ? readEntityTimestampMs(existing, 0) : 0;
        const mergedExprTombs = mergeDeletionTombstones(
          existing?.deletedExpressionTombstones,
          incoming.deletedExpressionTombstones
        );
        const mergedAssetTombs = mergeDeletionTombstones(
          existing?.deletedAssetTombstones,
          incoming.deletedAssetTombstones
        );
        if (existing && !isUnmodifiedDefaultCharacter(existing) && localTs > recUpdatedAt) {
          const prunedExprs = mergeExpressionImageMaps(
            existing.expressionImages,
            undefined,
            mergedExprTombs
          );
          const prunedAssets = mergeCharAssetsWithTombstones(
            existing.assets,
            undefined,
            mergedAssetTombs
          );
          const hasNewTombs =
            Object.keys(mergedExprTombs).length >
              Object.keys(sanitizeDeletionTombstones(existing.deletedExpressionTombstones)).length ||
            Object.keys(mergedAssetTombs).length >
              Object.keys(sanitizeDeletionTombstones(existing.deletedAssetTombstones)).length;
          const localAvatarBroken = isUnhydratedOrInvalidAvatarSrc(existing.avatar);
          const recoveredLocalAvatar =
            localAvatarBroken && isValidCustomAvatarSrc(incoming.avatar)
              ? incoming.avatar!.trim()
              : localAvatarBroken && isValidAvatarSrc(incoming.avatar)
                ? incoming.avatar!.trim()
                : existing.avatar;
          const avatarRecovered = recoveredLocalAvatar !== existing.avatar;
          if (hasNewTombs || avatarRecovered) {
            charMap.set(incoming.id, {
              ...existing,
              avatar: recoveredLocalAvatar || '',
              assets: prunedAssets,
              expressionImages: Object.keys(prunedExprs).length > 0 ? prunedExprs : undefined,
              ...(Object.keys(mergedExprTombs).length > 0
                ? { deletedExpressionTombstones: mergedExprTombs }
                : {}),
              ...(Object.keys(mergedAssetTombs).length > 0
                ? { deletedAssetTombstones: mergedAssetTombs }
                : {}),
            });
            charDirty = true;
          }
          localWonKeySet.add(recKey);
          delete syncedHashes[recKey];
          continue;
        }
        const existingHasCustomMedia = Boolean(
          existing &&
            ((existing.assets || []).some((a) => isValidCustomMediaUrl(a?.dataUrl)) ||
              Object.values(existing.expressionImages || {}).some((e) =>
                isValidCustomMediaUrl(e?.dataUrl)
              ))
        );
        const sanitizedIncomingAssets = Array.isArray(incoming.assets)
          ? incoming.assets.filter((a) => isValidMediaDataUrl(a?.dataUrl))
          : incoming.assets;
        const sanitizedIncomingExprs = incoming.expressionImages
          ? Object.fromEntries(
              Object.entries(incoming.expressionImages).filter(([, e]) =>
                isValidMediaDataUrl(e?.dataUrl)
              )
            )
          : incoming.expressionImages;
        const incomingAssetsForMerge = existingHasCustomMedia
          ? (Array.isArray(sanitizedIncomingAssets) ? sanitizedIncomingAssets : []).filter((a) =>
              isValidCustomMediaUrl(a?.dataUrl)
            )
          : sanitizedIncomingAssets;
        const incomingExprsForMerge = existingHasCustomMedia
          ? Object.fromEntries(
              Object.entries(sanitizedIncomingExprs || {}).filter(([, e]) =>
                isValidCustomMediaUrl(e?.dataUrl)
              )
            )
          : sanitizedIncomingExprs;
        const mergedAssets = mergeCharAssetsWithTombstones(
          existing?.assets,
          incomingAssetsForMerge,
          mergedAssetTombs
        );
        const mergedExpressions = mergeExpressionImageMaps(
          existing?.expressionImages,
          incomingExprsForMerge,
          mergedExprTombs
        );
        const mergedAvatar = pickPreferredAvatarSrc(incoming.avatar, existing?.avatar);
        charMap.set(incoming.id, {
          ...incoming,
          avatar: mergedAvatar,
          assets: mergedAssets,
          expressionImages:
            Object.keys(mergedExpressions).length > 0 ? mergedExpressions : undefined,
          ...(Object.keys(mergedExprTombs).length > 0
            ? { deletedExpressionTombstones: mergedExprTombs }
            : {}),
          ...(Object.keys(mergedAssetTombs).length > 0
            ? { deletedAssetTombstones: mergedAssetTombs }
            : {}),
          ...(recUpdatedIso ? { updatedAt: recUpdatedIso } : {}),
        });
        charDirty = true;
      } else if (p?.kind === 'persona' && p.data && typeof p.data.id === 'string') {
        const incomingPersona = p.data as unknown as UserPersona;
        const existingPersona = personaMap.get(incomingPersona.id);
        const incomingIsPlaceholder = isUnmodifiedDefaultPersona(incomingPersona) || recUpdatedAt <= 1;
        const localHasCustomized =
          (existingPersona && !isUnmodifiedDefaultPersona(existingPersona)) || !localOnlyHasDefaultPersona;
        // 커스텀된 실제 페르소나가 미수정 기본 플레이스홀더("사용자")를 타임스탬프와 무관하게 항상 이기도록 보호합니다.
        if (incomingIsPlaceholder && localHasCustomized) {
          continue;
        }
        const localTs = existingPersona ? readEntityTimestampMs(existingPersona, 0) : 0;
        if (existingPersona && !isUnmodifiedDefaultPersona(existingPersona) && localTs > recUpdatedAt) {
          localWonKeySet.add(recKey);
          delete syncedHashes[recKey];
          continue;
        }
        personaMap.set(incomingPersona.id, {
          ...incomingPersona,
          ...(recUpdatedIso ? { updatedAt: recUpdatedIso } : {}),
        });
        personaDirty = true;
      } else if (p?.kind === 'userProfile') {
        const inActiveId = typeof p.activePersonaId === 'string' ? p.activePersonaId.trim() : '';
        const inUserName = typeof p.userName === 'string' ? p.userName.trim() : '';
        const incomingIsPlaceholder =
          recUpdatedAt <= 1 ||
          ((!inActiveId || inActiveId === 'persona-default' || inActiveId === 'default') &&
            isUnmodifiedDefaultUserName(inUserName));
        if (incomingIsPlaceholder && !localProfileIsPlaceholder) {
          continue;
        }
        if (!localProfileIsPlaceholder && localProfileTs > recUpdatedAt) {
          localWonKeySet.add(recKey);
          delete syncedHashes[recKey];
          continue;
        }
        if (recUpdatedAt >= pulledProfileTs) {
          pulledProfileTs = recUpdatedAt;
          if (inActiveId) pulledActivePersonaId = inActiveId;
          if (inUserName && !isUnmodifiedDefaultUserName(inUserName)) {
            pulledUserName = inUserName;
          } else if (inUserName && localProfileIsPlaceholder) {
            pulledUserName = inUserName;
          }
        }
      } else if (p?.kind === 'worldview' && p.data && typeof p.data.id === 'string') {
        const incomingW = p.data as unknown as GroupWorldview;
        const existingW = worldMap.get(incomingW.id);
        const localTs = existingW ? readEntityTimestampMs(existingW, 0) : 0;
        if (existingW && localTs > recUpdatedAt) {
          localWonKeySet.add(recKey);
          delete syncedHashes[recKey];
          continue;
        }
        worldMap.set(incomingW.id, {
          ...incomingW,
          ...(recUpdatedIso ? { updatedAt: recUpdatedIso } : {}),
        });
        worldDirty = true;
      }
    } else if (rec.namespace === 'chats') {
      const p = rec.payload as {
        kind?: string;
        charId?: string;
        session?: Record<string, unknown>;
        messages?: ChatMessage[];
        deletedMessages?: Record<string, number>;
        clearedBeforeTs?: number;
      } | null;
      const remoteDeletedMsgs = readDeletedMessagesMap(p);
      const remoteClearedTs = readClearedBeforeTs(p);
      if (p?.kind === 'solo' && p.charId && p.session && typeof p.session.id === 'string') {
        const charTomb = tombstones[`characters:char:${p.charId}`];
        if (charTomb?.deleted && charTomb.deletedAt >= recUpdatedAt) continue;
        const list = sessionsByChar[p.charId] ? [...sessionsByChar[p.charId]] : [];
        const idx = list.findIndex((s) => s.id === p.session!.id);
        const incomingMsgs = Array.isArray(p.messages) ? p.messages : [];
        if (idx >= 0) {
          const localSess = list[idx];
          const localTs = readEntityTimestampMs(localSess, 0);
          const merged = mergeMessagesWithTombstones(
            localSess.messages || [],
            incomingMsgs,
            readDeletedMessagesMap(localSess),
            remoteDeletedMsgs,
            readClearedBeforeTs(localSess),
            remoteClearedTs
          );
          const mergedTs = Math.max(localTs, recUpdatedAt);
          const winnerMeta =
            recUpdatedAt >= localTs
              ? { ...localSess, ...(p.session as unknown as Partial<ChatSession>) }
              : { ...(p.session as unknown as Partial<ChatSession>), ...localSess };
          const nextSess: ChatSession = {
            ...(winnerMeta as ChatSession),
            messages: merged.messages,
            updatedAt: mergedTs > 0 ? new Date(mergedTs).toISOString() : localSess.updatedAt,
          };
          if (merged.deletedMessages) nextSess.deletedMessages = merged.deletedMessages;
          else delete nextSess.deletedMessages;
          if (merged.clearedBeforeTs) nextSess.clearedBeforeTs = merged.clearedBeforeTs;
          else delete nextSess.clearedBeforeTs;
          list[idx] = nextSess;
          if (
            localTs > recUpdatedAt ||
            JSON.stringify(merged.messages) !== JSON.stringify(dedupeGreetingMessages(incomingMsgs)) ||
            JSON.stringify(merged.deletedMessages || {}) !== JSON.stringify(remoteDeletedMsgs) ||
            (merged.clearedBeforeTs || 0) > remoteClearedTs
          ) {
            localWonKeySet.add(recKey);
            delete syncedHashes[recKey];
          }
        } else {
          const merged = mergeMessagesWithTombstones(
            [],
            incomingMsgs,
            undefined,
            remoteDeletedMsgs,
            0,
            remoteClearedTs
          );
          const nextSess: ChatSession = {
            ...(p.session as unknown as ChatSession),
            messages: merged.messages,
            updatedAt:
              recUpdatedIso ||
              (p.session.updatedAt as string) ||
              new Date(LEGACY_ENTITY_BASELINE_TS).toISOString(),
          };
          if (merged.deletedMessages) nextSess.deletedMessages = merged.deletedMessages;
          else delete nextSess.deletedMessages;
          if (merged.clearedBeforeTs) nextSess.clearedBeforeTs = merged.clearedBeforeTs;
          else delete nextSess.clearedBeforeTs;
          list.push(nextSess);
        }
        sessionsByChar[p.charId] = list;
        soloDirty = true;
      } else if (p?.kind === 'group' && p.session && typeof p.session.id === 'string') {
        const existing = groupMap.get(p.session.id);
        const incomingMsgs = Array.isArray(p.messages) ? p.messages : [];
        if (existing) {
          const localTs = readEntityTimestampMs(existing, 0);
          const mergedTs = Math.max(localTs, recUpdatedAt);
          const merged = mergeMessagesWithTombstones(
            (existing.messages || []) as unknown as ChatMessage[],
            incomingMsgs,
            readDeletedMessagesMap(existing),
            remoteDeletedMsgs,
            readClearedBeforeTs(existing),
            remoteClearedTs
          );
          const winnerMeta =
            recUpdatedAt >= localTs
              ? { ...existing, ...(p.session as unknown as Partial<GroupChatSession>) }
              : { ...(p.session as unknown as Partial<GroupChatSession>), ...existing };
          const nextGroup: GroupChatSession = {
            ...(winnerMeta as GroupChatSession),
            messages: merged.messages as unknown as GroupChatSession['messages'],
            updatedAt: mergedTs > 0 ? new Date(mergedTs).toISOString() : existing.updatedAt,
          };
          if (merged.deletedMessages) nextGroup.deletedMessages = merged.deletedMessages;
          else delete nextGroup.deletedMessages;
          if (merged.clearedBeforeTs) nextGroup.clearedBeforeTs = merged.clearedBeforeTs;
          else delete nextGroup.clearedBeforeTs;
          groupMap.set(existing.id, nextGroup);
          if (
            localTs > recUpdatedAt ||
            JSON.stringify(merged.messages) !== JSON.stringify(dedupeGreetingMessages(incomingMsgs)) ||
            JSON.stringify(merged.deletedMessages || {}) !== JSON.stringify(remoteDeletedMsgs) ||
            (merged.clearedBeforeTs || 0) > remoteClearedTs
          ) {
            localWonKeySet.add(recKey);
            delete syncedHashes[recKey];
          }
        } else {
          const merged = mergeMessagesWithTombstones(
            [],
            incomingMsgs,
            undefined,
            remoteDeletedMsgs,
            0,
            remoteClearedTs
          );
          const nextGroup: GroupChatSession = {
            ...(p.session as unknown as GroupChatSession),
            messages: merged.messages as unknown as GroupChatSession['messages'],
            updatedAt:
              recUpdatedIso ||
              (p.session.updatedAt as string) ||
              new Date(LEGACY_ENTITY_BASELINE_TS).toISOString(),
          };
          if (merged.deletedMessages) nextGroup.deletedMessages = merged.deletedMessages;
          else delete nextGroup.deletedMessages;
          if (merged.clearedBeforeTs) nextGroup.clearedBeforeTs = merged.clearedBeforeTs;
          else delete nextGroup.clearedBeforeTs;
          groupMap.set(p.session.id, nextGroup);
        }
        groupDirty = true;
      }
    } else if (rec.namespace === 'ltm') {
      if (rec.payload && typeof rec.payload === 'object') {
        const obj = rec.payload as {
          kind?: string;
          data?: Record<string, unknown>;
          activeHypaPresetId?: string;
        };
        if (obj.kind === 'hypaPreset' && obj.data && typeof obj.data.id === 'string') {
          const incomingHp = obj.data as unknown as HypaMemoryPreset;
          const existingHp = hypaPresetMap.get(incomingHp.id);
          const localTs = existingHp ? readEntityTimestampMs(existingHp, 0) : 0;
          if (existingHp && localTs > recUpdatedAt) {
            localWonKeySet.add(recKey);
            delete syncedHashes[recKey];
            continue;
          }
          hypaPresetMap.set(incomingHp.id, {
            ...incomingHp,
            ...(recUpdatedIso ? { updatedAt: recUpdatedIso } : {}),
          });
          hypaPresetDirty = true;
        } else if (obj.kind === 'hypaActive') {
          const inActive = obj.activeHypaPresetId;
          const isExplicit = (rec.payload as { explicit?: unknown }).explicit === true;
          if (typeof inActive === 'string' && inActive.trim()) {
            const cleanActive = inActive.trim();
            const isIncomingUnmodifiedDefault =
              cleanActive === 'hypa-balanced' && !isExplicit && recUpdatedAt <= LEGACY_ENTITY_BASELINE_TS;
            const localEffectiveActive = pulledActiveHypaPresetId ?? snap.activeHypaPresetId ?? 'hypa-balanced';
            if (isIncomingUnmodifiedDefault && localEffectiveActive !== 'hypa-balanced') {
              localWonKeySet.add(recKey);
              delete syncedHashes[recKey];
              continue;
            }
            if (pulledHypaActiveTs > recUpdatedAt && pulledHypaActiveTs > LEGACY_ENTITY_BASELINE_TS) {
              localWonKeySet.add(recKey);
              delete syncedHashes[recKey];
              continue;
            }
            pulledActiveHypaPresetId = cleanActive;
            if (recUpdatedAt > pulledHypaActiveTs) {
              pulledHypaActiveTs = recUpdatedAt;
            }
          }
        } else {
          const node = rec.payload as LtmMemoryNode;
          if (node.id) {
            const existingNode = ltmMap.get(node.id);
            const localTs = existingNode ? readEntityTimestampMs(existingNode, 0) : 0;
            if (existingNode && localTs > recUpdatedAt) {
              localWonKeySet.add(recKey);
              delete syncedHashes[recKey];
              continue;
            }
            ltmMap.set(node.id, {
              ...node,
              ...(recUpdatedIso ? { updatedAt: recUpdatedIso } : {}),
            });
            ltmDirty = true;
          }
        }
      }
    } else if (rec.namespace === 'presets') {
      if (rec.payload && typeof rec.payload === 'object') {
        const obj = rec.payload as {
          kind?: string;
          data?: Record<string, unknown>;
          activeChatAgentId?: string;
          activeWorkshopAgentId?: string;
        };
        if (obj.kind === 'customAgent' && obj.data && typeof obj.data.id === 'string') {
          const incomingAgent = obj.data as unknown as KoraCustomAgent;
          const existingAgent = agentMap.get(incomingAgent.id);
          const incomingIsDef = isUnmodifiedDefaultAgent(incomingAgent) || recUpdatedAt <= 1;
          if (incomingIsDef && existingAgent && !isUnmodifiedDefaultAgent(existingAgent)) {
            continue;
          }
          if (incomingIsDef && !localOnlyHasDefaultAgents && !existingAgent) {
            continue;
          }
          const localTs = existingAgent ? readEntityTimestampMs(existingAgent, 0) : 0;
          if (existingAgent && !isUnmodifiedDefaultAgent(existingAgent) && localTs > recUpdatedAt) {
            localWonKeySet.add(recKey);
            delete syncedHashes[recKey];
            continue;
          }
          agentMap.set(incomingAgent.id, {
            ...incomingAgent,
            ...(recUpdatedIso ? { updatedAt: recUpdatedIso } : {}),
          });
          agentDirty = true;
        } else if (obj.kind === 'customSkill' && obj.data && typeof obj.data.id === 'string') {
          const incomingSkill = obj.data as unknown as KoraCustomSkill;
          const existingSkill = skillMap.get(incomingSkill.id);
          const incomingIsDef = isUnmodifiedDefaultSkill(incomingSkill) || recUpdatedAt <= 1;
          if (incomingIsDef && existingSkill && !isUnmodifiedDefaultSkill(existingSkill)) {
            continue;
          }
          if (incomingIsDef && !localOnlyHasDefaultSkills && !existingSkill) {
            continue;
          }
          const localTs = existingSkill ? readEntityTimestampMs(existingSkill, 0) : 0;
          if (existingSkill && !isUnmodifiedDefaultSkill(existingSkill) && localTs > recUpdatedAt) {
            localWonKeySet.add(recKey);
            delete syncedHashes[recKey];
            continue;
          }
          skillMap.set(incomingSkill.id, {
            ...incomingSkill,
            ...(recUpdatedIso ? { updatedAt: recUpdatedIso } : {}),
          });
          skillDirty = true;
        } else if (obj.kind === 'risuModule' && obj.data && typeof obj.data.id === 'string') {
          const incomingMod = obj.data as unknown as RisuModule;
          const existingMod = risuModuleMap.get(incomingMod.id);
          const localTs = existingMod ? readEntityTimestampMs(existingMod, 0) : 0;
          if (existingMod && localTs > recUpdatedAt) {
            localWonKeySet.add(recKey);
            delete syncedHashes[recKey];
            continue;
          }
          risuModuleMap.set(incomingMod.id, {
            ...incomingMod,
            ...(recUpdatedIso ? { updatedAt: recUpdatedIso } : {}),
          });
          risuModuleDirty = true;
        } else if (obj.kind === 'hypaPreset' && obj.data && typeof obj.data.id === 'string') {
          const incomingHp = obj.data as unknown as HypaMemoryPreset;
          const existingHp = hypaPresetMap.get(incomingHp.id);
          const localTs = existingHp ? readEntityTimestampMs(existingHp, 0) : 0;
          if (existingHp && localTs > recUpdatedAt) {
            localWonKeySet.add(recKey);
            delete syncedHashes[recKey];
            continue;
          }
          hypaPresetMap.set(incomingHp.id, {
            ...incomingHp,
            ...(recUpdatedIso ? { updatedAt: recUpdatedIso } : {}),
          });
          hypaPresetDirty = true;
        } else if (obj.kind === 'hypaActive') {
          const rawHypa = rec.payload as { activeHypaPresetId?: string; explicit?: unknown };
          const inActive = rawHypa.activeHypaPresetId;
          const isExplicit = rawHypa.explicit === true;
          if (typeof inActive === 'string' && inActive.trim()) {
            const cleanActive = inActive.trim();
            const isIncomingUnmodifiedDefault =
              cleanActive === 'hypa-balanced' && !isExplicit && recUpdatedAt <= LEGACY_ENTITY_BASELINE_TS;
            const localEffectiveActive = pulledActiveHypaPresetId ?? snap.activeHypaPresetId ?? 'hypa-balanced';
            if (isIncomingUnmodifiedDefault && localEffectiveActive !== 'hypa-balanced') {
              localWonKeySet.add(recKey);
              delete syncedHashes[recKey];
              continue;
            }
            if (pulledHypaActiveTs > recUpdatedAt && pulledHypaActiveTs > LEGACY_ENTITY_BASELINE_TS) {
              localWonKeySet.add(recKey);
              delete syncedHashes[recKey];
              continue;
            }
            pulledActiveHypaPresetId = cleanActive;
            if (recUpdatedAt > pulledHypaActiveTs) {
              pulledHypaActiveTs = recUpdatedAt;
            }
          }
        } else if (
          obj.kind === 'sdPerModelSetting' &&
          typeof (rec.payload as { modelKey?: unknown }).modelKey === 'string' &&
          obj.data &&
          typeof obj.data === 'object'
        ) {
          const mk = String((rec.payload as { modelKey: string }).modelKey).trim();
          if (mk) {
            const incomingWork = obj.data as unknown as SdModelWorkState;
            const existingWork = sdPerModelMap[mk];
            const localTs = existingWork ? readEntityTimestampMs(existingWork, 0) : 0;
            if (existingWork && localTs > recUpdatedAt) {
              localWonKeySet.add(recKey);
              delete syncedHashes[recKey];
              continue;
            }
            sdPerModelMap[mk] = {
              ...incomingWork,
              ...(recUpdatedIso ? { updatedAt: recUpdatedIso } : {}),
            };
            sdPerModelDirty = true;
          }
        } else if (obj.kind === 'imgPrefixPresets') {
          const rawObj = rec.payload as {
            presets?: ImagePrefixPreset[];
            imgPromptPrefix?: string;
          };
          const localTs = pulledImgPrefixTs || 0;
          if (localTs > recUpdatedAt && localTs > LEGACY_ENTITY_BASELINE_TS) {
            localWonKeySet.add(recKey);
            delete syncedHashes[recKey];
            continue;
          }
          if (Array.isArray(rawObj.presets)) {
            pulledImgPrefixPresets = rawObj.presets.filter(
              (item): item is ImagePrefixPreset =>
                Boolean(item && typeof item.id === 'string' && typeof item.prefix === 'string')
            );
          }
          if (typeof rawObj.imgPromptPrefix === 'string') {
            pulledImgPromptPrefix = rawObj.imgPromptPrefix;
          }
          if (recUpdatedAt > pulledImgPrefixTs) {
            pulledImgPrefixTs = recUpdatedAt;
          }
        } else if (obj.kind === 'displayPrefs') {
          const rawObj = rec.payload as { showSensitiveContent?: unknown };
          const localTs = pulledDisplayPrefsTs || 0;
          if (localTs > recUpdatedAt && localTs > LEGACY_ENTITY_BASELINE_TS) {
            localWonKeySet.add(recKey);
            delete syncedHashes[recKey];
            continue;
          }
          if (typeof rawObj.showSensitiveContent === 'boolean') {
            const localEffectiveShowSensitive =
              pulledShowSensitiveContent !== undefined
                ? pulledShowSensitiveContent
                : Boolean(snap.showSensitiveContent);
            const isIncomingUnmodifiedDefaultFalse =
              rawObj.showSensitiveContent === false && recUpdatedAt <= LEGACY_ENTITY_BASELINE_TS;
            if (isIncomingUnmodifiedDefaultFalse) {
              if (localEffectiveShowSensitive) {
                localWonKeySet.add(recKey);
                delete syncedHashes[recKey];
              }
              continue;
            }
            pulledShowSensitiveContent = rawObj.showSensitiveContent;
          }
          if (recUpdatedAt > pulledDisplayPrefsTs) {
            pulledDisplayPrefsTs = recUpdatedAt;
          }
        } else if (obj.kind === 'agentBindings') {
          const inChat = typeof obj.activeChatAgentId === 'string' ? obj.activeChatAgentId.trim() : '';
          const inWorkshop =
            typeof obj.activeWorkshopAgentId === 'string' ? obj.activeWorkshopAgentId.trim() : '';
          const isExplicit = (rec.payload as { explicit?: unknown }).explicit === true;
          const localHasBindings = Boolean(snap.activeChatAgentId || snap.activeWorkshopAgentId);
          const localHasExplicitBindings = localHasBindings || localBindingsTs > LEGACY_ENTITY_BASELINE_TS;
          if (localHasExplicitBindings && localBindingsTs > recUpdatedAt) {
            localWonKeySet.add(recKey);
            delete syncedHashes[recKey];
            continue;
          }
          const incomingIsEmptyUnmodified = !inChat && !inWorkshop && !isExplicit && recUpdatedAt <= LEGACY_ENTITY_BASELINE_TS;
          if (incomingIsEmptyUnmodified && localHasBindings) {
            localWonKeySet.add(recKey);
            delete syncedHashes[recKey];
            continue;
          }
          if (recUpdatedAt >= pulledBindingsTs && (recUpdatedAt > 1 || !localHasBindings)) {
            pulledBindingsTs = recUpdatedAt;
            pulledActiveChatAgentId = inChat;
            pulledActiveWorkshopAgentId = inWorkshop;
          }
        } else {
          const pr = rec.payload as RisuPreset;
          if (pr.id) {
            const existingPr = presetMap.get(pr.id);
            const localTs = existingPr ? readEntityTimestampMs(existingPr, 0) : 0;
            if (existingPr && localTs > recUpdatedAt) {
              localWonKeySet.add(recKey);
              delete syncedHashes[recKey];
              continue;
            }
            presetMap.set(pr.id, {
              ...pr,
              ...(recUpdatedIso ? { updatedAt: recUpdatedIso } : {}),
            });
            presetDirty = true;
          }
        }
      }
    } else if (rec.namespace === 'secrets' && prefs.syncApiTokens !== false) {
      if (rec.payload && typeof rec.payload === 'object') {
        const raw = rec.payload as { entries?: Record<string, SecretSyncEntry> };
        const entries = raw.entries && typeof raw.entries === 'object' ? raw.entries : {};
        const nextMerged = mergeSecretsEntriesNonEmptyLww(mergedSecrets, entries);
        if (JSON.stringify(nextMerged) !== JSON.stringify(mergedSecrets)) {
          mergedSecrets = nextMerged;
          secretsDirty = true;
        }
      }
    } else if (rec.namespace === 'galleryMeta' && rec.payload && typeof rec.payload === 'object') {
      const meta = rec.payload as Partial<GeneratedImageItem> & { blobSha256?: string; blobMimeType?: string };
      if (meta.id && prefs.syncGalleryBlobs) {
        const gKey = `galleryMeta:${meta.id}`;
        const gHash = hashSyncPayload({ id: meta.id, createdAt: meta.createdAt, prompt: meta.prompt });
        if (existingLocalGalleryIds.has(meta.id)) {
          syncedHashes[gKey] = { hash: gHash, updatedAt: recUpdatedAt || Date.now() };
          continue;
        }
        if (!meta.blobSha256) {
          pulledGalleryFailedCount += 1;
          const reason = 'blobSha256 누락';
          if (!pulledGalleryFailedReasons.includes(reason) && pulledGalleryFailedReasons.length < 3) {
            pulledGalleryFailedReasons.push(reason);
          }
          continue;
        }
        const dl = await downloadBlobAsDataUrlDetailed(
          settings,
          meta.blobSha256,
          meta.blobMimeType || 'image/png'
        );
        if (!dl.ok) {
          pulledGalleryFailedCount += 1;
          console.warn(`[RONA Sync] 갤러리 Pull 블롭 다운로드 실패 (${meta.id}):`, dl.reason);
          if (dl.reason && !pulledGalleryFailedReasons.includes(dl.reason) && pulledGalleryFailedReasons.length < 3) {
            pulledGalleryFailedReasons.push(dl.reason);
          }
          continue;
        }
        const isNativeHost = Capacitor.isNativePlatform();
        const itemToSave: GeneratedImageItem = {
          ...(meta as GeneratedImageItem),
          ...(!isNativeHost ? { nativePath: undefined, mediaUri: undefined } : {}),
          dataUrl: dl.dataUrl,
          thumbnailDataUrl: meta.thumbnailDataUrl || '',
          mimeType: meta.blobMimeType || dl.mimeType || meta.mimeType,
          fileSize: dl.sizeBytes || meta.fileSize,
        };
        try {
          const saved = await saveGalleryFn(itemToSave, { skipSyncTrigger: true, force: true });
          if (!saved?.id) {
            throw new Error('IDB 저장 결과 없음');
          }
          existingLocalGalleryIds.add(saved.id);
          existingLocalGalleryById.set(saved.id, saved);
          syncedHashes[gKey] = { hash: gHash, updatedAt: recUpdatedAt || Date.now() };
          pulledGalleryCount += 1;
        } catch (saveErr) {
          pulledGalleryFailedCount += 1;
          const reason = `IDB 저장 실패: ${saveErr instanceof Error ? saveErr.message : String(saveErr)}`;
          console.warn(`[RONA Sync] 갤러리 Pull IDB 저장 실패 (${meta.id}):`, reason);
          if (!pulledGalleryFailedReasons.includes(reason) && pulledGalleryFailedReasons.length < 3) {
            pulledGalleryFailedReasons.push(reason);
          }
        }
      }
    }
  }

  if (charDirty) patch.characters = Array.from(charMap.values());
  if (personaDirty) {
    const allPersonas = Array.from(personaMap.values());
    const customized = allPersonas.filter((p) => !isUnmodifiedDefaultPersona(p));
    // 커스텀 페르소나가 하나라도 있으면 미수정 기본 "사용자" 플레이스홀더를 정리합니다.
    const nextPersonas = customized.length > 0 ? customized : allPersonas;
    patch.personas = nextPersonas;
    if (customized.length > 0) {
      const resolvedActive =
        (pulledActivePersonaId && customized.find((p) => p.id === pulledActivePersonaId)) ||
        customized.find((p) => p.id === snap.activePersonaId) ||
        customized[0];
      if (!pulledActivePersonaId || !customized.some((p) => p.id === pulledActivePersonaId)) {
        pulledActivePersonaId = resolvedActive.id;
      }
      if (!pulledUserName || isUnmodifiedDefaultUserName(pulledUserName)) {
        if (resolvedActive?.name?.trim()) pulledUserName = resolvedActive.name.trim();
      }
    }
  }
  if (pulledActivePersonaId) patch.activePersonaId = pulledActivePersonaId;
  if (pulledUserName) patch.userPersonaName = pulledUserName;
  if (pulledProfileTs > 0 && (pulledActivePersonaId || pulledUserName)) {
    saveUserProfileUpdatedAt(pulledProfileTs);
  }
  if (worldDirty) patch.groupWorldviews = Array.from(worldMap.values());
  if (soloDirty) patch.sessionsByChar = sessionsByChar;
  if (groupDirty) patch.groupSessions = Array.from(groupMap.values());
  if (ltmDirty) patch.ltmMemories = Array.from(ltmMap.values());
  if (presetDirty) patch.presets = Array.from(presetMap.values());
  if (risuModuleDirty) patch.risuModules = Array.from(risuModuleMap.values());
  if (hypaPresetDirty) patch.hypaPresets = Array.from(hypaPresetMap.values());
  if (sdPerModelDirty) patch.sdPerModelSettings = sdPerModelMap;
  if (pulledActiveHypaPresetId) {
    patch.activeHypaPresetId = pulledActiveHypaPresetId;
    if (pulledHypaActiveTs > 0) {
      saveActiveHypaPresetUpdatedAt(pulledHypaActiveTs);
    }
  }
  if (pulledImgPrefixPresets !== undefined) patch.imgPromptPrefixPresets = pulledImgPrefixPresets;
  if (pulledImgPromptPrefix !== undefined) patch.imgPromptPrefix = pulledImgPromptPrefix;
  if (
    pulledImgPrefixTs > 0 &&
    (pulledImgPrefixPresets !== undefined || pulledImgPromptPrefix !== undefined)
  ) {
    saveImgPrefixPresetsUpdatedAt(pulledImgPrefixTs);
  }
  if (pulledShowSensitiveContent !== undefined) {
    patch.showSensitiveContent = pulledShowSensitiveContent;
    if (pulledDisplayPrefsTs > 0) {
      saveDisplayPrefsUpdatedAt(pulledDisplayPrefsTs);
    }
  }
  if (secretsDirty) patch.apiSecrets = mergedSecrets;
  if (agentDirty) patch.customAgents = Array.from(agentMap.values());
  if (skillDirty) patch.customSkills = Array.from(skillMap.values());
  if (pulledActiveChatAgentId !== undefined) patch.activeChatAgentId = pulledActiveChatAgentId;
  if (pulledActiveWorkshopAgentId !== undefined) {
    patch.activeWorkshopAgentId = pulledActiveWorkshopAgentId;
  }
  if (pulledBindingsTs > 0 && (pulledActiveChatAgentId !== undefined || pulledActiveWorkshopAgentId !== undefined)) {
    saveAgentBindingsUpdatedAt(pulledBindingsTs);
  }
  if (deletedGalleryCount > 0 && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    beginEchoSuppression();
    try {
      window.dispatchEvent(
        new CustomEvent('kora:gallery-updated', {
          detail: {
            deletedCount: deletedGalleryCount,
            deletedIds: deletedGalleryIds,
            source: 'sync-pull',
          },
        })
      );
    } finally {
      endEchoSuppression();
    }
  }
  return {
    patch,
    reassertTombstones,
    localWonKeys: Array.from(localWonKeySet),
    unrestoredBlobKeys: Array.from(unrestoredBlobKeySet),
    tombstonesMutated,
    pulledGalleryCount,
    deletedGalleryCount,
    deletedGalleryIds,
    pulledGalleryFailedCount,
    pulledGalleryFailedReasons,
  };
}

function detectProtectedDomainsInPatch(patch: RonaPulledMergePatch): string[] {
  const domains: string[] = [];
  if (patch.personas || patch.activePersonaId !== undefined || patch.userPersonaName !== undefined) {
    domains.push('personas');
  }
  if (patch.characters) domains.push('characters');
  if (patch.presets) domains.push('presets');
  if (
    patch.customAgents ||
    patch.activeChatAgentId !== undefined ||
    patch.activeWorkshopAgentId !== undefined
  ) {
    domains.push('customAgents');
  }
  if (patch.customSkills) domains.push('customSkills');
  return domains;
}

export async function rollbackLastPreSyncSnapshot(
  explicitSettings?: PcConnSettings
): Promise<{ ok: boolean; restoredAt?: number; error?: string }> {
  const snapshots = await loadPreSyncSnapshots();
  if (snapshots.length === 0) {
    return { ok: false, error: '복원할 직전 동기화 스냅샷이 없습니다.' };
  }
  const [latest, ...rest] = snapshots;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  // 복원된 모든 항목에 새 updatedAt을 부여해 LWW 기준으로 허브에 즉시 승리 반영합니다.
  const restoredCharacters = (latest.characters || []).map((c) => ({ ...c, updatedAt: nowIso }));
  const restoredPersonas = (latest.personas || []).map((p) => ({ ...p, updatedAt: nowIso }));
  const restoredPresets = (latest.presets || []).map((p) => ({ ...p, updatedAt: nowIso }));
  const restoredAgents = (latest.customAgents || []).map((a) => ({ ...a, updatedAt: nowIso }));
  const restoredSkills = (latest.customSkills || []).map((s) => ({ ...s, updatedAt: nowIso }));

  const tombs = loadSyncTombstones();
  const hashes = loadSyncedHashes();
  let tombsChanged = false;
  const clearKey = (ns: SyncNamespace, id: string) => {
    const key = `${ns}:${id}`;
    if (key in tombs) {
      delete tombs[key];
      tombsChanged = true;
    }
    delete hashes[key];
  };
  for (const c of restoredCharacters) clearKey('characters', `char:${c.id}`);
  for (const p of restoredPersonas) clearKey('characters', `persona:${p.id}`);
  clearKey('characters', 'user-profile:active');
  for (const pr of restoredPresets) clearKey('presets', pr.id);
  for (const a of restoredAgents) clearKey('presets', `agent:${a.id}`);
  for (const s of restoredSkills) clearKey('presets', `skill:${s.id}`);
  clearKey('presets', 'agent-bindings:active');

  if (tombsChanged) saveSyncTombstones(tombs);
  saveSyncedHashes(hashes);
  saveUserProfileUpdatedAt(now);
  saveAgentBindingsUpdatedAt(now);

  const restoredPatch: RonaPulledMergePatch = {
    characters: restoredCharacters,
    personas: restoredPersonas,
    activePersonaId: latest.activePersonaId,
    userPersonaName: latest.userPersonaName,
    presets: restoredPresets,
    customAgents: restoredAgents,
    customSkills: restoredSkills,
    activeChatAgentId: latest.activeChatAgentId,
    activeWorkshopAgentId: latest.activeWorkshopAgentId,
  };

  const currentSnapBase = activeSnapshotProvider?.();
  const restoredFullSnapshot: RonaLocalSyncSnapshot = {
    characters: restoredCharacters,
    personas: restoredPersonas,
    activePersonaId: latest.activePersonaId,
    userPersonaName: latest.userPersonaName,
    userProfileUpdatedAt: now,
    groupWorldviews: currentSnapBase?.groupWorldviews || [],
    sessionsByChar: currentSnapBase?.sessionsByChar || {},
    groupSessions: currentSnapBase?.groupSessions || [],
    ltmMemories: currentSnapBase?.ltmMemories || [],
    presets: restoredPresets,
    customAgents: restoredAgents,
    customSkills: restoredSkills,
    activeChatAgentId: latest.activeChatAgentId,
    activeWorkshopAgentId: latest.activeWorkshopAgentId,
    agentBindingsUpdatedAt: now,
  };

  if (activeApplyCallback) {
    beginEchoSuppression();
    try {
      activeApplyCallback(restoredPatch);
    } finally {
      endEchoSuppression();
    }
  }

  await persistPreSyncSnapshots(rest);

  const settings = explicitSettings ?? activeSettingsProvider?.();
  if (isSyncAllowedBySettings(settings) && loadRonaSyncPrefs().enabled) {
    if (syncInFlight) {
      await syncInFlight.catch(() => false);
    }
    // React setState 커밋 이전이라도 복원된 최신 스냅샷을 새 updatedAt으로 즉시 허브에 반영합니다.
    const pushed = await runRonaSyncNow(settings, {
      pushOnly: true,
      overrideSnapshot: restoredFullSnapshot,
    });
    if (!pushed) {
      return {
        ok: true,
        restoredAt: latest.createdAt,
        error: '로컬 복원 완료 (허브 반영은 다음 연결 시 자동 재시도됩니다)',
      };
    }
  }
  return { ok: true, restoredAt: latest.createdAt };
}

export function isLikelyPcOfflineError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).trim();
  if (!msg) return false;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  return /failed to fetch|networkerror|load failed|fetch failed|network request failed|econnrefused|econnreset|enotfound|etimedout|ehostunreach|enetunreach|err_connection|err_network|err_internet|err_name_not_resolved|err_timed_out|aborterror|timeout|timed out|시간 초과|요청 중단|연결할 수 없|응답이 없|네트워크|오프라인|서버에 연결|접속할 수 없/i.test(
    msg
  );
}

export async function runRonaSyncNow(
  explicitSettings?: PcConnSettings,
  opts?: {
    forceFullPull?: boolean;
    forcePersonaSync?: boolean;
    retryFailed?: boolean;
    pullOnly?: boolean;
    pushOnly?: boolean;
    background?: boolean;
    overrideSnapshot?: RonaLocalSyncSnapshot;
    risuAdapter?: RisuStorageAdapter;
    companionAdapter?: CompanionStorageSyncAdapter;
    galleryTestHooks?: GallerySyncTestHooks;
  }
): Promise<boolean> {
  if (syncInFlight) {
    if (syncInFlightIsPullOnly && !opts?.pullOnly) {
      pendingFullSyncAfterPullOnly = true;
    }
    return syncInFlight;
  }
  const isBackground = Boolean(opts?.background);
  if (!isBackground) {
    resetSyncOfflineBackoff();
  }
  const settings = explicitSettings ?? activeSettingsProvider?.();
  if (!settings) {
    emitState({
      connected: false,
      syncing: false,
      progressText: null,
      lastError: isBackground ? null : 'PC 서버 주소가 설정되어 있지 않습니다.',
    });
    return false;
  }
  if (!isPcServerSyncEnabled(settings)) {
    stopRonaSyncRuntime();
    return false;
  }
  if (!resolvePcServerBase(settings)) {
    emitState({
      connected: false,
      syncing: false,
      progressText: null,
      lastError: isBackground ? null : 'PC 서버 주소가 설정되어 있지 않습니다.',
    });
    return false;
  }
  const prefs = loadRonaSyncPrefs();
  if (!prefs.enabled) return false;

  const currentRunIsPullOnly = Boolean(opts?.pullOnly);
  syncInFlightIsPullOnly = currentRunIsPullOnly;
  const task = (async () => {
    emitState({ syncing: true, progressText: '서버 상태 확인 중...', lastError: null });
    const deviceId = getRonaSyncDeviceId();
    const initialSnap = opts?.overrideSnapshot ?? activeSnapshotProvider?.();
    const now = Date.now();
    const nsSet = new Set(prefs.namespaces);
    const entityNsSet = new Set<SyncNamespace>(
      prefs.namespaces.filter((ns) => ns !== 'galleryMeta' && ns !== 'risuData' && ns !== 'companion')
    );
    const syncedHashes = loadSyncedHashes();
    if (opts?.retryFailed || opts?.forceFullPull) {
      let clearedSkipped = false;
      for (const [k, entry] of Object.entries(syncedHashes)) {
        if (k.startsWith('galleryMeta:') && entry?.permanentlySkipped) {
          delete syncedHashes[k];
          clearedSkipped = true;
        }
      }
      if (clearedSkipped) {
        saveSyncedHashes(syncedHashes);
      }
    }
    const tombstones = loadSyncTombstones();
    const loadGalleryFn = opts?.galleryTestHooks?.loadGallery ?? loadGalleryImagesFromIdb;

    const queued = await loadPendingQueue();
    const pushedKeys = new Set<string>();
    let pulledCursor = runtimeState.cursor;
    let galleryWarning: string | null = null;
    let totalGalleryPulled = 0;
    let totalGalleryPushed = 0;
    let totalGalleryPullFailed = 0;
    const galleryPullFailedReasons: string[] = [];
    let totalGalleryPushFailed = 0;
    const galleryPushFailedReasons: string[] = [];
    let hubActiveGalleryIds: Set<string> | null = null;
    let hubDeletedGalleryIds: Set<string> | null = null;
    let preStatusGalleryCount = -1;
    let preStatusRisuCount = -1;
    let preStatusCompanionCount = -1;
    let pulledRisuRecords: SyncRecord[] = [];
    let pulledCompanionRecords: SyncRecord[] = [];
    let deltaEntityChanges: SyncPushChange[] = [];
    const hashByKey = new Map<string, { hash: string; updatedAt: number }>();
    let reassertedTombstones: SyncPushChange[] = [];

    const recordHubGalleryInventory = (records: SyncRecord[]) => {
      if (hubActiveGalleryIds === null) hubActiveGalleryIds = new Set<string>();
      if (hubDeletedGalleryIds === null) hubDeletedGalleryIds = new Set<string>();
      for (const r of records) {
        if (r.namespace !== 'galleryMeta' || !r.id) continue;
        const isDel = r.deleted === true || (typeof r.deletedAt === 'number' && r.deletedAt > 0);
        if (isDel) {
          hubDeletedGalleryIds.add(r.id);
          hubActiveGalleryIds.delete(r.id);
        } else {
          hubActiveGalleryIds.add(r.id);
          hubDeletedGalleryIds.delete(r.id);
        }
      }
    };

    try {
      // -1) Self-heal leftover local `__rona_blob__:` tokens or empty representative avatars
      //     before Pull/Push so stale unhydrated tokens never propagate or stay broken.
      let workingInitialSnap = initialSnap;
      if (
        workingInitialSnap &&
        entityNsSet.has('characters') &&
        workingInitialSnap.characters.length > 0
      ) {
        const healRes = await healLocalBrokenCharacterBlobs(
          settings,
          workingInitialSnap.characters,
          {
            loadCharAssets: opts?.galleryTestHooks?.loadCharAssets,
          }
        ).catch(() => null);
        if (healRes?.updated) {
          workingInitialSnap = {
            ...workingInitialSnap,
            characters: healRes.characters,
          };
          if (activeApplyCallback) {
            beginEchoSuppression();
            try {
              activeApplyCallback({ characters: healRes.characters });
            } finally {
              endEchoSuppression();
            }
          }
        }
      }

      // 0) Priority tombstone push: flush queued deletions (including galleryMeta in manual/offline mode)
      // BEFORE /api/sync/status, /api/sync/pull, and Gallery Reconcile so deleted items never resurrect.
      const pendingDeletionTombstones = !opts?.pullOnly
        ? queued.filter(
            (q) =>
              nsSet.has(q.namespace) &&
              (q.deleted === true || (typeof q.deletedAt === 'number' && q.deletedAt > 0))
          )
        : [];
      if (pendingDeletionTombstones.length > 0) {
        const tombChunks: SyncPushChange[][] = [];
        for (let i = 0; i < pendingDeletionTombstones.length; i += 100) {
          tombChunks.push(pendingDeletionTombstones.slice(i, i + 100));
        }
        for (let tIdx = 0; tIdx < tombChunks.length; tIdx += 1) {
          const chunk = tombChunks[tIdx];
          emitState({
            progressText: `삭제 내역 우선 반영 중 (${tIdx + 1}/${tombChunks.length})...`,
          });
          const tRes = await syncFetch(settings, '/api/sync/push', {
            method: 'POST',
            timeoutMs: 30_000,
            stageLabel: `삭제 내역 반영 (${tIdx + 1}/${tombChunks.length} 구간)`,
            body: JSON.stringify({ deviceId, changes: chunk }),
          });
          if (!tRes.ok) {
            throw new Error(formatSyncHttpReason('삭제 동기화 전송', tRes.status));
          }
          await tRes.json().catch(() => null);
          const chunkSentKeys = new Set<string>();
          for (const item of chunk) {
            const key = `${item.namespace}:${item.id}`;
            pushedKeys.add(key);
            chunkSentKeys.add(key);
            delete syncedHashes[key];
          }
          saveSyncedHashes(syncedHashes);
          await removeKeysFromPendingQueue(chunkSentKeys);
        }
      }

      // 0) & 1) Pull remote delta (skipped only when pushOnly is explicitly set)
      let postPullMergedSnap: RonaLocalSyncSnapshot | null = null;
      if (!opts?.pushOnly) {
        let shouldFullPull = Boolean(opts?.forceFullPull) || runtimeState.cursor <= 0;
        const preStatusRes = await syncFetch(settings, '/api/sync/status', {
          timeoutMs: 12_000,
          stageLabel: '동기화 상태 확인',
        }).catch(() => null);
        if (preStatusRes && preStatusRes.ok) {
          const preSt = (await preStatusRes.json()) as {
            cursor?: number;
            counts?: Partial<RonaSyncRuntimeState['counts']>;
          };
          if (shouldForceFullPullOnServerCursorReset(preSt.cursor, runtimeState.cursor)) {
            // 서버 커서가 로컬 커서보다 작으면 엔티티 개수가 같더라도 서버 커서 리셋으로 판정해 전체 풀을 강제합니다.
            shouldFullPull = true;
          }
          if (preSt.counts) {
            preStatusGalleryCount = Number(preSt.counts.galleryMeta ?? 0);
            preStatusRisuCount = Number(preSt.counts.risuData ?? 0);
            preStatusCompanionCount = Number(preSt.counts.companion ?? 0);
          }
          if (!shouldFullPull && preSt.counts && initialSnap) {
            const localCounts = countLocalEntitiesByNamespace(initialSnap);
            for (const ns of entityNsSet) {
              const srvCount = Number(preSt.counts[ns] ?? 0);
              if (srvCount !== localCounts[ns]) {
                shouldFullPull = true;
                break;
              }
            }
            if (!shouldFullPull && nsSet.has('galleryMeta') && prefs.syncGalleryBlobs) {
              const srvGalleryCount = Number(preSt.counts.galleryMeta ?? 0);
              const localGallery = await loadGalleryFn().catch(() => []);
              if (srvGalleryCount !== localGallery.length) {
                shouldFullPull = true;
              }
            }
          }
        }

        emitState({ progressText: shouldFullPull ? '전체 데이터 수신 중...' : '변경 사항 조회 중...' });
        const requestPull = async (fullPull: boolean) => {
          const res = await syncFetch(settings, '/api/sync/pull', {
            method: 'POST',
            stageLabel: '변경 사항 조회',
            body: JSON.stringify({
              sinceCursor: fullPull ? 0 : runtimeState.cursor,
              namespaces: prefs.namespaces,
            }),
          });
          if (!res.ok) {
            throw new Error(
              res.status === 401
                ? 'PC 서버 인증 토큰을 확인해 주세요.'
                : formatSyncHttpReason('동기화 데이터 조회', res.status)
            );
          }
          return (await res.json()) as { cursor: number; records: SyncRecord[] };
        };

        let pullJson = await requestPull(shouldFullPull);
        if (!shouldFullPull && shouldForceFullPullOnServerCursorReset(pullJson.cursor, runtimeState.cursor)) {
          shouldFullPull = true;
          emitState({ progressText: '서버 커서 초기화 감지 · 전체 데이터 수신 중...' });
          pullJson = await requestPull(true);
        }
        const snapForMerge = activeSnapshotProvider?.() ?? initialSnap;
        if (Array.isArray(pullJson.records)) {
          if (shouldFullPull && nsSet.has('galleryMeta')) {
            recordHubGalleryInventory(pullJson.records);
          }
          if (nsSet.has('risuData')) {
            pulledRisuRecords = pullJson.records.filter((r) => r.namespace === 'risuData');
          }
          if (nsSet.has('companion')) {
            pulledCompanionRecords = pullJson.records.filter((r) => r.namespace === 'companion');
          }
        }

        if (snapForMerge && Array.isArray(pullJson.records) && pullJson.records.length > 0) {
          const appliedResult = await applyPulledRecordsToLocal(
            settings,
            pullJson.records,
            snapForMerge,
            prefs,
            tombstones,
            syncedHashes,
            opts?.galleryTestHooks
          );
          const patch = appliedResult.patch;
          reassertedTombstones = appliedResult.reassertTombstones;
          totalGalleryPulled += appliedResult.pulledGalleryCount;
          totalGalleryPullFailed += appliedResult.pulledGalleryFailedCount;
          for (const r of appliedResult.pulledGalleryFailedReasons) {
            if (!galleryPullFailedReasons.includes(r) && galleryPullFailedReasons.length < 3) {
              galleryPullFailedReasons.push(r);
            }
          }
          if (appliedResult.tombstonesMutated) {
            saveSyncTombstones(tombstones);
          }

          // Pull 수신으로 주요 영역(personas/characters/presets/customAgents/customSkills)에 변경이 적용되기 직전
          // 로컬 상태를 자동 스냅샷(최대 3개)으로 보관합니다.
          const changedProtectedDomains = detectProtectedDomainsInPatch(patch);
          if (changedProtectedDomains.length > 0) {
            await savePreSyncSnapshot(snapForMerge, changedProtectedDomains, now);
          }

          // Build merged snapshot so hash ledger records newly pulled items BEFORE applying to React state,
          // preventing any Pull -> Push echo ping-pong.
          const mergedSnap: RonaLocalSyncSnapshot = {
            characters: patch.characters ?? snapForMerge.characters,
            personas: patch.personas ?? snapForMerge.personas,
            activePersonaId: patch.activePersonaId ?? snapForMerge.activePersonaId,
            userPersonaName: patch.userPersonaName ?? snapForMerge.userPersonaName,
            userProfileUpdatedAt: loadUserProfileUpdatedAt(),
            groupWorldviews: patch.groupWorldviews ?? snapForMerge.groupWorldviews,
            sessionsByChar: patch.sessionsByChar ?? snapForMerge.sessionsByChar,
            groupSessions: patch.groupSessions ?? snapForMerge.groupSessions,
            ltmMemories: patch.ltmMemories ?? snapForMerge.ltmMemories,
            presets: patch.presets ?? snapForMerge.presets,
            risuModules: patch.risuModules ?? snapForMerge.risuModules,
            hypaPresets: patch.hypaPresets ?? snapForMerge.hypaPresets,
            activeHypaPresetId: patch.activeHypaPresetId ?? snapForMerge.activeHypaPresetId,
            activeHypaPresetUpdatedAt: loadActiveHypaPresetUpdatedAt(),
            sdPerModelSettings: patch.sdPerModelSettings ?? snapForMerge.sdPerModelSettings,
            apiSecrets: patch.apiSecrets ?? snapForMerge.apiSecrets,
            imgPromptPrefixPresets: patch.imgPromptPrefixPresets ?? snapForMerge.imgPromptPrefixPresets,
            imgPromptPrefix: patch.imgPromptPrefix ?? snapForMerge.imgPromptPrefix,
            imgPromptPrefixUpdatedAt: loadImgPrefixPresetsUpdatedAt(),
            showSensitiveContent: patch.showSensitiveContent ?? snapForMerge.showSensitiveContent,
            displayPrefsUpdatedAt: loadDisplayPrefsUpdatedAt(),
            customAgents: patch.customAgents ?? snapForMerge.customAgents,
            customSkills: patch.customSkills ?? snapForMerge.customSkills,
            activeChatAgentId: patch.activeChatAgentId ?? snapForMerge.activeChatAgentId,
            activeWorkshopAgentId: patch.activeWorkshopAgentId ?? snapForMerge.activeWorkshopAgentId,
            agentBindingsUpdatedAt: loadAgentBindingsUpdatedAt(),
          };
          postPullMergedSnap = mergedSnap;
          const pulledIdSet = new Set(pullJson.records.map((r) => `${r.namespace}:${r.id}`));
          const localWonKeySet = new Set(appliedResult.localWonKeys || []);
          const unrestoredBlobKeySet = new Set(appliedResult.unrestoredBlobKeys || []);
          const postPullBuilt = buildLocalChangesFromSnapshot(mergedSnap, prefs, now, syncedHashes, tombstones);
          for (const item of postPullBuilt) {
            const key = `${item.change.namespace}:${item.change.id}`;
            if (unrestoredBlobKeySet.has(key)) {
              delete syncedHashes[key];
            } else if (pulledIdSet.has(key) && !localWonKeySet.has(key)) {
              syncedHashes[key] = { hash: item.hash, updatedAt: item.change.updatedAt };
            }
          }
          for (const key of unrestoredBlobKeySet) {
            delete syncedHashes[key];
          }
          saveSyncedHashes(syncedHashes);

          if (Object.keys(patch).length > 0 && activeApplyCallback) {
            beginEchoSuppression();
            try {
              activeApplyCallback(patch);
            } finally {
              endEchoSuppression();
            }
          }
          if (appliedResult.pulledGalleryCount > 0 && typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('kora:gallery-updated', {
                detail: { addedCount: appliedResult.pulledGalleryCount, source: 'sync-pull' },
              })
            );
          }
        }

        // ONLY advance savedCursor after /api/sync/pull + local apply succeeded!
        if (typeof pullJson.cursor === 'number' && pullJson.cursor >= 0) {
          pulledCursor = Math.max(pulledCursor, pullJson.cursor);
          saveCursor(pulledCursor);
        }

        // Gallery Reconcile: even when pulledCursor already passed older hub galleryMeta records,
        // fetch full hub galleryMeta inventory and download any active records missing from local IDB.
        if (
          !shouldFullPull &&
          nsSet.has('galleryMeta') &&
          prefs.syncGalleryBlobs &&
          (preStatusGalleryCount > 0 || opts?.forceFullPull || opts?.retryFailed)
        ) {
          const reconcileRes = await syncFetch(settings, '/api/sync/pull', {
            method: 'POST',
            stageLabel: '갤러리 누락 보정',
            body: JSON.stringify({
              sinceCursor: 0,
              namespaces: ['galleryMeta'],
            }),
          }).catch(() => null);
          if (reconcileRes && reconcileRes.ok) {
            const reconcileJson = (await reconcileRes.json()) as { cursor?: number; records?: SyncRecord[] };
            const allHubGallery = Array.isArray(reconcileJson.records) ? reconcileJson.records : [];
            recordHubGalleryInventory(allHubGallery);
            const localGalleryNow = await loadGalleryFn().catch(() => []);
            const localIdSet = new Set(localGalleryNow.map((g) => g?.id).filter(Boolean) as string[]);
            const reconcileTargets: SyncRecord[] = [];
            for (const r of allHubGallery) {
              if (r.namespace !== 'galleryMeta' || !r.id) continue;
              const isDel = r.deleted === true || (typeof r.deletedAt === 'number' && r.deletedAt > 0);
              if (isDel) {
                if (localIdSet.has(r.id)) {
                  reconcileTargets.push(r);
                }
                continue;
              }
              const localTomb = tombstones[`galleryMeta:${r.id}`];
              if (localTomb?.deleted) {
                const recUpdatedAt =
                  typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) && r.updatedAt > 0
                    ? r.updatedAt
                    : 0;
                if (localTomb.deletedAt >= recUpdatedAt) {
                  reassertedTombstones.push({
                    id: r.id,
                    namespace: 'galleryMeta',
                    updatedAt: Math.max(localTomb.deletedAt, recUpdatedAt + 1),
                    deletedAt: Math.max(localTomb.deletedAt, recUpdatedAt + 1),
                    deleted: true,
                  });
                }
                continue;
              }
              if (!localIdSet.has(r.id)) {
                reconcileTargets.push(r);
              }
            }
            if (reconcileTargets.length > 0 && snapForMerge) {
              emitState({ progressText: `갤러리 누락 항목 수신 중 (${reconcileTargets.length}건)...` });
              const recApplied = await applyPulledRecordsToLocal(
                settings,
                reconcileTargets,
                snapForMerge,
                prefs,
                tombstones,
                syncedHashes,
                opts?.galleryTestHooks
              );
              totalGalleryPulled += recApplied.pulledGalleryCount;
              totalGalleryPullFailed += recApplied.pulledGalleryFailedCount;
              for (const r of recApplied.pulledGalleryFailedReasons) {
                if (!galleryPullFailedReasons.includes(r) && galleryPullFailedReasons.length < 3) {
                  galleryPullFailedReasons.push(r);
                }
              }
              if (recApplied.tombstonesMutated) {
                saveSyncTombstones(tombstones);
              }
              saveSyncedHashes(syncedHashes);
              if (recApplied.pulledGalleryCount > 0 && typeof window !== 'undefined') {
                window.dispatchEvent(
                  new CustomEvent('kora:gallery-updated', {
                    detail: { addedCount: recApplied.pulledGalleryCount, source: 'sync-reconcile' },
                  })
                );
              }
            }
          }
        }
      }

      // 2) Delta-only push: skipped during pullOnly (except reasserting local delete tombstones)
      const rawSnapForPush =
        postPullMergedSnap ??
        opts?.overrideSnapshot ??
        activeSnapshotProvider?.() ??
        workingInitialSnap;
      let snapForPush = rawSnapForPush;
      const blockedBrokenCharPushKeys = new Set<string>();
      const emptyAvatarCharPushKeys = new Set<string>();
      if (!opts?.pullOnly && rawSnapForPush && entityNsSet.has('characters') && rawSnapForPush.characters.length > 0) {
        const loadCharAssetsForPush =
          opts?.galleryTestHooks?.loadCharAssets ??
          (typeof indexedDB !== 'undefined' ? loadAllCharAssetsFromIdb : null);
        const storedCharMedia = loadCharAssetsForPush
          ? await loadCharAssetsForPush().catch(() => null)
          : null;
        snapForPush = {
          ...rawSnapForPush,
          characters: rawSnapForPush.characters.map((c) => {
            const stored = storedCharMedia?.[c.id] ?? null;
            const hadUnrestoredToken =
              hasUnrestoredInlineBlobToken(c) ||
              (stored ? hasUnrestoredInlineBlobToken(stored) : false);
            const merged = mergeCharacterForPushWithStoredMedia(c, stored);
            if (!isValidAvatarSrc(merged.avatar)) {
              const charKey = `characters:char:${c.id}`;
              if (hadUnrestoredToken) {
                // 미복원 토큰 상태에서 아바타 복구에 실패한 캐릭터는 원격 정상 아바타를 덮어쓰지 않도록 Push 차단
                blockedBrokenCharPushKeys.add(charKey);
              } else {
                emptyAvatarCharPushKeys.add(charKey);
              }
            }
            return merged;
          }),
        };
      }
      const changedSnapshotItems: SyncPushChange[] = [];
      if (!opts?.pullOnly) {
        const builtLocal = snapForPush
          ? buildLocalChangesFromSnapshot(snapForPush, prefs, now, syncedHashes, tombstones)
          : [];
        for (const item of builtLocal) {
          const key = `${item.change.namespace}:${item.change.id}`;
          if (blockedBrokenCharPushKeys.has(key)) {
            continue;
          }
          const prevEntry = syncedHashes[key];
          if (
            emptyAvatarCharPushKeys.has(key) &&
            prevEntry &&
            prevEntry.updatedAt > 0 &&
            item.change.updatedAt <= prevEntry.updatedAt
          ) {
            // 로컬에 유효한 아바타가 없고 명시적 최신 수정도 없는 기존 캐릭터는 빈 아바타로 원격을 덮어쓰지 않음
            continue;
          }
          hashByKey.set(key, { hash: item.hash, updatedAt: item.change.updatedAt });
          if (syncedHashes[key]?.hash !== item.hash) {
            changedSnapshotItems.push(item.change);
          }
        }
      }
      // Keep only still-needed queued items (tombstones or items whose hash still differs)
      const relevantQueued = [
        ...reassertedTombstones,
        ...(opts?.pullOnly
          ? []
          : queued.filter((q) => {
              if (!entityNsSet.has(q.namespace)) return false;
              const key = `${q.namespace}:${q.id}`;
              if (pushedKeys.has(key)) return false;
              if (q.deletedAt || q.deleted) return true;
              if (blockedBrokenCharPushKeys.has(key)) return false;
              if (tombstones[key]?.deleted) return false;
              if (q.namespace === 'characters' && q.id.startsWith('char:')) {
                const payloadData = (q.payload as { data?: { avatar?: string } } | null)?.data;
                if (
                  hasUnrestoredInlineBlobToken(q.payload) ||
                  (emptyAvatarCharPushKeys.has(key) && isUnhydratedOrInvalidAvatarSrc(payloadData?.avatar))
                ) {
                  return false;
                }
              }
              const qHash = hashSyncPayload(q.payload);
              return syncedHashes[key]?.hash !== qHash;
            })),
      ];
      const rawDeltaChanges = deduplicateSyncChanges(relevantQueued, changedSnapshotItems, nsSet);

      // Offload large inline data:image/... (>= 128KB) into /api/sync/blobs/:sha256 before chunking
      deltaEntityChanges = [];
      for (let i = 0; i < rawDeltaChanges.length; i += 1) {
        const item = rawDeltaChanges[i];
        if (!item.deletedAt && !item.deleted && (item.namespace === 'characters' || item.namespace === 'chats') && item.payload) {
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
          stageLabel: `동기화 데이터 전송 (${stepNo}/${totalChunks} 구간)`,
          body: bodyText,
        });
        if (!pushRes.ok) {
          throw new Error(
            `동기화 데이터 전송에 실패했습니다 (${stepNo}/${totalChunks} 구간)`
          );
        }
        await pushRes.json().catch(() => null);
        // NOTE: Do NOT advance pulledCursor from pushJson.cursor so remote items from other devices are never skipped!
        for (const item of chunk) {
          const key = `${item.namespace}:${item.id}`;
          pushedKeys.add(key);
          if (item.deletedAt || item.deleted) {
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

      // Clear sent entity items from pending queue without dropping newly enqueued deletions
      if (queued.length > 0) {
        const pruneKeys = new Set<string>(pushedKeys);
        for (const q of queued) {
          if (q.namespace !== 'galleryMeta' || !nsSet.has('galleryMeta')) {
            pruneKeys.add(`${q.namespace}:${q.id}`);
          }
        }
        await removeKeysFromPendingQueue(pruneKeys);
      }

      // 3) Isolated gallery image sync (failures here NEVER cancel or roll back entity sync)
      if (!opts?.pullOnly && nsSet.has('galleryMeta') && prefs.syncGalleryBlobs) {
        try {
          if (Capacitor.isNativePlatform()) {
            emitState({ progressText: '네이티브 갤러리 스캔 중...' });
            await syncUnifiedGalleryFromNative(undefined, { drainAll: true }).catch(() => undefined);
          }
          if ((opts?.forceFullPull || opts?.retryFailed) && hubActiveGalleryIds === null) {
            const invRes = await syncFetch(settings, '/api/sync/pull', {
              method: 'POST',
              stageLabel: '갤러리 목록 대조',
              body: JSON.stringify({ sinceCursor: 0, namespaces: ['galleryMeta'] }),
            }).catch(() => null);
            if (invRes && invRes.ok) {
              const invJson = (await invRes.json()) as { records?: SyncRecord[] };
              if (Array.isArray(invJson.records)) {
                recordHubGalleryInventory(invJson.records);
              }
            }
          }
          const galleryItems = await loadGalleryFn().catch(() => []);
          const targetGallery = selectUnsyncedGalleryItemsNewestFirst(galleryItems, syncedHashes, {
            hubPresentGalleryIds: hubActiveGalleryIds,
            hubDeletedGalleryIds,
            tombstones,
            ignorePermanentlySkipped: Boolean(opts?.forceFullPull || opts?.retryFailed),
          });
          const pendingMetaBatch: SyncPushChange[] = [];
          const permanentlySkippedGalleryKeys = new Set<string>();
          let failedBlobs = 0;
          const failedReasons: string[] = [];

          const flushGalleryMetaChanges = async (changesToSend: SyncPushChange[], labelPrefix = '') => {
            if (changesToSend.length === 0) return;
            const galleryChunks = splitPushChangesIntoChunks(changesToSend);
            for (let gIdx = 0; gIdx < galleryChunks.length; gIdx += 1) {
              const gStep = gIdx + 1;
              const gBody = JSON.stringify({ deviceId, changes: galleryChunks[gIdx] });
              const gKb = Math.max(1, Math.round(gBody.length / 1024));
              emitState({
                progressText: `갤러리 메타 전송${labelPrefix} (${gStep}/${galleryChunks.length} · ${gKb}KB)...`,
              });
              const gRes = await syncFetch(settings, '/api/sync/push', {
                method: 'POST',
                stageLabel: `갤러리 메타데이터 전송 (${gStep}/${galleryChunks.length} 구간)`,
                body: gBody,
              });
              if (gRes.ok) {
                for (const gItem of galleryChunks[gIdx]) {
                  const gKey = `galleryMeta:${gItem.id}`;
                  pushedKeys.add(gKey);
                  if (gItem.deleted || gItem.deletedAt) {
                    delete syncedHashes[gKey];
                  } else {
                    totalGalleryPushed += 1;
                    const p = gItem.payload as Partial<GeneratedImageItem> | undefined;
                    syncedHashes[gKey] = {
                      hash: hashSyncPayload({ id: gItem.id, createdAt: p?.createdAt, prompt: p?.prompt }),
                      updatedAt: gItem.updatedAt,
                    };
                  }
                }
                saveSyncedHashes(syncedHashes);
              } else {
                failedBlobs += galleryChunks[gIdx].length;
                const r =
                  gRes.status >= 500
                    ? '갤러리 메타데이터 저장 중 서버 오류가 발생했습니다'
                    : formatSyncHttpReason('갤러리 메타데이터 저장', gRes.status);
                if (!failedReasons.includes(r) && failedReasons.length < 3) failedReasons.push(r);
              }
            }
          };

          for (let i = 0; i < targetGallery.length; i += 1) {
            const item = targetGallery[i];
            const gKey = `galleryMeta:${item.id}`;
            const gItemHash = hashSyncPayload({ id: item.id, createdAt: item.createdAt, prompt: item.prompt });
            emitState({
              progressText: `갤러리 동기화 (${i + 1}/${targetGallery.length})...`,
            });
            try {
              // STORE_META strips dataUrl to '' when hasFullDataUrl=true; resolve full record from STORE_IMAGES before upload
              const resolvedItem =
                !item.dataUrl && (item.hasFullDataUrl || !item.nativePath)
                  ? await resolveFullGalleryItem(item).catch(() => item)
                  : item;
              const uploadSource =
                resolvedItem.dataUrl || item.dataUrl || resolvedItem.thumbnailDataUrl || item.thumbnailDataUrl || '';
              const uploaded = await ensureBlobUploadedDetailed(
                settings,
                uploadSource,
                `갤러리 이미지 ${i + 1}/${targetGallery.length}`,
                resolvedItem
              );
              if (!uploaded.ok) {
                if (isPermanentMissingBlobReason(uploaded.reason)) {
                  // 기기에서 이미 파일이 삭제된 고아 갤러리 항목(HTTP 404 / ENOENT / 파일 미존재)은 영구 스킵 기록 후 재시도 중단
                  syncedHashes[gKey] = {
                    hash: gItemHash,
                    updatedAt: now,
                    permanentlySkipped: true,
                  };
                  permanentlySkippedGalleryKeys.add(gKey);
                  saveSyncedHashes(syncedHashes);
                  continue;
                }
                failedBlobs += 1;
                if (uploaded.reason && !failedReasons.includes(uploaded.reason) && failedReasons.length < 3) {
                  failedReasons.push(uploaded.reason);
                }
                continue;
              }
              pendingMetaBatch.push({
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
              if (pendingMetaBatch.length >= GALLERY_META_FLUSH_BATCH) {
                const batch = pendingMetaBatch.splice(0, pendingMetaBatch.length);
                await flushGalleryMetaChanges(batch, ` ${i + 1}/${targetGallery.length}`);
              }
            } catch (blobErr) {
              const reason = blobErr instanceof Error ? blobErr.message : String(blobErr);
              if (isPermanentMissingBlobReason(reason)) {
                syncedHashes[gKey] = {
                  hash: gItemHash,
                  updatedAt: now,
                  permanentlySkipped: true,
                };
                permanentlySkippedGalleryKeys.add(gKey);
                saveSyncedHashes(syncedHashes);
                continue;
              }
              failedBlobs += 1;
              console.warn(`[RONA Sync] 갤러리 이미지 ${item.id} 처리 실패:`, reason);
              if (reason && !failedReasons.includes(reason) && failedReasons.length < 3) {
                failedReasons.push(reason);
              }
            }
          }

          // 영구 미존재 고아 갤러리 항목은 pendingQueue에서도 즉시 제거합니다.
          if (permanentlySkippedGalleryKeys.size > 0) {
            const currentQueue = await loadPendingQueue();
            const cleanedQueue = currentQueue.filter(
              (q) => !permanentlySkippedGalleryKeys.has(`${q.namespace}:${q.id}`)
            );
            if (cleanedQueue.length !== currentQueue.length) {
              await savePendingQueue(cleanedQueue);
            }
          }

          const queuedGallery = queued.filter((q) => {
            if (q.namespace !== 'galleryMeta') return false;
            const gKey = `galleryMeta:${q.id}`;
            if (pushedKeys.has(gKey)) return false;
            if (permanentlySkippedGalleryKeys.has(gKey) || syncedHashes[gKey]?.permanentlySkipped) {
              return false;
            }
            return true;
          });
          const dedupedGallery = deduplicateSyncChanges(
            queuedGallery,
            pendingMetaBatch,
            new Set<SyncNamespace>(['galleryMeta'])
          );
          await flushGalleryMetaChanges(dedupedGallery);

          if (failedBlobs === 0 && (queuedGallery.length > 0 || permanentlySkippedGalleryKeys.size > 0)) {
            const latestQueue = await loadPendingQueue();
            const nextQueue = latestQueue.filter((q) => q.namespace !== 'galleryMeta');
            if (nextQueue.length !== latestQueue.length) {
              await savePendingQueue(nextQueue);
            }
          }
          totalGalleryPushFailed += failedBlobs;
          for (const r of failedReasons) {
            if (!galleryPushFailedReasons.includes(r) && galleryPushFailedReasons.length < 3) {
              galleryPushFailedReasons.push(r);
            }
          }
        } catch (galleryErr) {
          const gMsg = galleryErr instanceof Error ? galleryErr.message : String(galleryErr);
          console.warn('[RONA Sync] 갤러리 동기화 오류:', gMsg);
          totalGalleryPushFailed += 1;
          if (!galleryPushFailedReasons.includes(gMsg) && galleryPushFailedReasons.length < 3) {
            galleryPushFailedReasons.push(gMsg);
          }
        }
      }

      const allGalleryReasons = Array.from(
        new Set([...galleryPullFailedReasons, ...galleryPushFailedReasons])
      ).slice(0, 3);
      const lastGallerySummary: RonaSyncGallerySummary | null =
        nsSet.has('galleryMeta') && prefs.syncGalleryBlobs
          ? {
              pushed: totalGalleryPushed,
              pulled: totalGalleryPulled,
              failedPush: totalGalleryPushFailed,
              failedPull: totalGalleryPullFailed,
              failureReason: allGalleryReasons.length > 0 ? allGalleryReasons.join(', ') : null,
            }
          : null;
      if (totalGalleryPullFailed > 0 || totalGalleryPushFailed > 0) {
        const failParts: string[] = [];
        if (totalGalleryPushFailed > 0) failParts.push(`송신 실패 ${totalGalleryPushFailed}건`);
        if (totalGalleryPullFailed > 0) failParts.push(`수신 실패 ${totalGalleryPullFailed}건`);
        const reasonSuffix = allGalleryReasons.length > 0 ? ` (${allGalleryReasons.join(', ')})` : '';
        galleryWarning = `갤러리: 송신 ${totalGalleryPushed}건 · 수신 ${totalGalleryPulled}건 · ${failParts.join(', ')}${reasonSuffix}`;
      }

      // 3b) Isolated RisuAI data sync (IndexedDB/OPFS DB + assets + coldstorage + inlays; never breaks gallery sync)
      let lastRisuSummary: RonaSyncRisuSummary | null = null;
      let risuWarning: string | null = null;
      if (nsSet.has('risuData')) {
        try {
          const risuRes = await syncRisuDataWithHub(
            settings,
            deviceId,
            pulledRisuRecords,
            tombstones,
            syncedHashes,
            {
              pullOnly: opts?.pullOnly,
              pushOnly: opts?.pushOnly,
              forceFullPull: opts?.forceFullPull,
              retryFailed: opts?.retryFailed,
              preStatusRisuCount,
              now,
              adapter: opts?.risuAdapter,
              onProgress: (text) => emitState({ progressText: text }),
            }
          );
          if (risuRes.tombstonesMutated) {
            saveSyncTombstones(tombstones);
          }
          lastRisuSummary = {
            pushed: risuRes.pushed,
            pulled: risuRes.pulled,
            failedPush: risuRes.failedPush,
            failedPull: risuRes.failedPull,
            localTotal: risuRes.localTotal,
            failureReason: risuRes.failureReason,
          };
          if (risuRes.dbUpdated) {
            setRisuRemoteDbPendingReload(true);
          }
          if (risuRes.pulled > 0 && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(
              new CustomEvent('kora:risu-sync-updated', {
                detail: { pulledCount: risuRes.pulled, dbUpdated: risuRes.dbUpdated },
              })
            );
          }
          if (risuRes.failedPush > 0 || risuRes.failedPull > 0) {
            const rFails: string[] = [];
            if (risuRes.failedPush > 0) rFails.push(`송신 실패 ${risuRes.failedPush}건`);
            if (risuRes.failedPull > 0) rFails.push(`수신 실패 ${risuRes.failedPull}건`);
            const suffix = risuRes.failureReason ? ` (${risuRes.failureReason})` : '';
            risuWarning = `RisuAI: 송신 ${risuRes.pushed}건 · 수신 ${risuRes.pulled}건 · ${rFails.join(', ')}${suffix}`;
          }
        } catch (risuErr) {
          const rMsg = risuErr instanceof Error ? risuErr.message : String(risuErr);
          console.warn('[RONA Sync] RisuAI 데이터 동기화 오류:', rMsg);
          lastRisuSummary = {
            pushed: 0,
            pulled: 0,
            failedPush: 1,
            failedPull: 0,
            localTotal: 0,
            failureReason: rMsg,
          };
          risuWarning = `RisuAI 동기화 오류: ${rMsg}`;
        }
      }

      // 3c) Isolated Companion model & settings sync (Live2D/Spine/VRM ZIP blobs, runtimes, settings, bindings)
      let lastCompanionSummary: RonaSyncCompanionSummary | null = null;
      let companionWarning: string | null = null;
      if (nsSet.has('companion')) {
        try {
          const compRes = await syncCompanionDataWithHub(
            settings,
            deviceId,
            pulledCompanionRecords,
            tombstones,
            syncedHashes,
            {
              pullOnly: opts?.pullOnly,
              pushOnly: opts?.pushOnly,
              forceFullPull: opts?.forceFullPull,
              retryFailed: opts?.retryFailed,
              preStatusCompanionCount,
              now,
              adapter: opts?.companionAdapter,
              onProgress: (text) => emitState({ progressText: text }),
            }
          );
          if (compRes.tombstonesMutated) {
            saveSyncTombstones(tombstones);
          }
          lastCompanionSummary = {
            pushed: compRes.pushed,
            pulled: compRes.pulled,
            failedPush: compRes.failedPush,
            failedPull: compRes.failedPull,
            localTotal: compRes.localTotal,
            failureReason: compRes.failureReason,
          };
          if (compRes.pulled > 0 && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(
              new CustomEvent('kora:companion-sync-updated', {
                detail: { pulledCount: compRes.pulled },
              })
            );
          }
          if (compRes.failedPush > 0 || compRes.failedPull > 0) {
            const cFails: string[] = [];
            if (compRes.failedPush > 0) cFails.push(`송신 실패 ${compRes.failedPush}건`);
            if (compRes.failedPull > 0) cFails.push(`수신 실패 ${compRes.failedPull}건`);
            const suffix = compRes.failureReason ? ` (${compRes.failureReason})` : '';
            companionWarning = `동반자: 송신 ${compRes.pushed}건 · 수신 ${compRes.pulled}건 · ${cFails.join(', ')}${suffix}`;
          }
        } catch (compErr) {
          const cMsg = compErr instanceof Error ? compErr.message : String(compErr);
          console.warn('[RONA Sync] 동반자 데이터 동기화 오류:', cMsg);
          lastCompanionSummary = {
            pushed: 0,
            pulled: 0,
            failedPush: 1,
            failedPull: 0,
            localTotal: 0,
            failureReason: cMsg,
          };
          companionWarning = `동반자 동기화 오류: ${cMsg}`;
        }
      }

      // 4) Refresh status counts ONLY (NEVER overwrite pulledCursor from stJson.cursor!)
      const statusRes = await syncFetch(settings, '/api/sync/status', {
        timeoutMs: 12_000,
        stageLabel: '동기화 상태 확인',
      }).catch(() => null);
      let counts = runtimeState.counts;
      if (statusRes && statusRes.ok) {
        const stJson = (await statusRes.json()) as {
          counts?: Partial<RonaSyncRuntimeState['counts']>;
        };
        if (stJson.counts) {
          counts = {
            ...DEFAULT_COUNTS,
            ...stJson.counts,
          };
        }
      }

      const combinedWarning = [galleryWarning, risuWarning, companionWarning].filter(Boolean).join(' / ') || null;
      const effectiveWarning =
        isBackground && combinedWarning && isLikelyPcOfflineError(combinedWarning)
          ? null
          : combinedWarning;

      saveLastSyncedAt(now);
      emitState({
        connected: true,
        syncing: false,
        progressText: null,
        cursor: pulledCursor,
        lastSyncedAt: now,
        lastError: effectiveWarning,
        counts,
        lastGallerySummary,
        lastRisuSummary,
        lastCompanionSummary,
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const unsent = deltaEntityChanges.filter((item) => !pushedKeys.has(`${item.namespace}:${item.id}`));
      if (unsent.length > 0) {
        await enqueuePendingChanges(unsent.slice(0, 200));
      }
      const suppressOfflineBanner = isBackground && isLikelyPcOfflineError(err);
      emitState({
        connected: false,
        syncing: false,
        progressText: null,
        lastError: suppressOfflineBanner ? null : msg,
      });
      return false;
    } finally {
      syncInFlight = null;
      syncInFlightIsPullOnly = false;
      if (pendingFullSyncAfterPullOnly) {
        pendingFullSyncAfterPullOnly = false;
        if (isDocumentHidden() || syncPausedInBackground) {
          pendingPushWhilePaused = true;
        } else {
          void runRonaSyncNow(undefined, { background: true }).then((ok) => {
            if (ok) {
              syncOfflineFailures = 0;
            } else {
              syncOfflineFailures += 1;
            }
          });
        }
      }
    }
  })();

  syncInFlight = task;
  return task;
}

function stopBackgroundSyncSchedule(): void {
  if (stopBackgroundSyncPoll !== null) {
    stopBackgroundSyncPoll();
    stopBackgroundSyncPoll = null;
  }
}

let syncOfflineFailures = 0;
let sseOfflineFailures = 0;
let syncPausedInBackground = false;
let pendingPushWhilePaused = false;
let nativePauseHandlerRef: (() => void) | null = null;
let nativeResumeHandlerRef: (() => void) | null = null;

export function resetSyncOfflineBackoff(): void {
  syncOfflineFailures = 0;
  sseOfflineFailures = 0;
}

export function stopRonaSyncRuntime(): void {
  stopSyncEventStream();
  stopBackgroundSyncSchedule();
  if (autoPushTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(autoPushTimer);
    autoPushTimer = null;
  }
  pendingFullSyncAfterPullOnly = false;
  emitState({
    connected: false,
    syncing: false,
    progressText: null,
    lastError: null,
  });
}

function refreshBackgroundSyncSchedule(): void {
  stopBackgroundSyncSchedule();
  if (typeof window === 'undefined') return;
  const prefs = loadRonaSyncPrefs();
  if (!prefs.enabled || prefs.syncMode !== 'auto_2m') return;
  if (!activeSettingsProvider || !isSyncAllowedBySettings(activeSettingsProvider())) return;
  stopBackgroundSyncPoll = createVisibilityAwareInterval(
    () => {
      if (isEchoSuppressed() || syncInFlight || isDocumentHidden() || syncPausedInBackground) return;
      if (syncOfflineFailures > OFFLINE_BACKOFF_DELAYS_MS.length) return;
      if (!activeSettingsProvider || !isSyncAllowedBySettings(activeSettingsProvider())) {
        stopRonaSyncRuntime();
        return;
      }
      void runRonaSyncNow(undefined, { background: true }).then((ok) => {
        if (ok) {
          syncOfflineFailures = 0;
        } else {
          syncOfflineFailures += 1;
        }
      });
    },
    BACKGROUND_SYNC_INTERVAL_MS,
    { runOnResume: false }
  );
}

export function scheduleAutoSyncPush(immediate = false): void {
  // Pull 수신으로 로컬 상태를 갱신하는 동안에는 자동 Push 트리거를 완전히 억제합니다.
  if (isEchoSuppressed()) return;
  const prefs = loadRonaSyncPrefs();
  if (!prefs.enabled || prefs.syncMode === 'manual') return;
  if (!activeSettingsProvider || !isSyncAllowedBySettings(activeSettingsProvider())) return;
  if (typeof window === 'undefined') return;
  // 백그라운드/화면 꺼짐 상태이거나 PC가 오프라인 백오프 정지 상태면 포그라운드 복귀 시 1회 처리합니다.
  if (isDocumentHidden() || syncPausedInBackground) {
    pendingPushWhilePaused = true;
    return;
  }
  if (syncOfflineFailures > OFFLINE_BACKOFF_DELAYS_MS.length) {
    pendingPushWhilePaused = true;
    return;
  }
  if (autoPushTimer !== null) window.clearTimeout(autoPushTimer);
  autoPushTimer = window.setTimeout(() => {
    autoPushTimer = null;
    if (isEchoSuppressed() || isDocumentHidden() || syncPausedInBackground) {
      pendingPushWhilePaused = true;
      return;
    }
    if (!activeSettingsProvider || !isSyncAllowedBySettings(activeSettingsProvider())) return;
    void runRonaSyncNow(undefined, { background: true }).then((ok) => {
      if (ok) {
        syncOfflineFailures = 0;
      } else {
        syncOfflineFailures += 1;
      }
    });
  }, immediate ? 250 : AUTO_PUSH_DEBOUNCE_MS);
}

let sseGeneration = 0;
let sseActiveReader: ReadableStreamDefaultReader<Uint8Array> | null = null;

function stopSyncEventStream(): void {
  sseGeneration += 1;
  if (sseReconnectTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(sseReconnectTimer);
    sseReconnectTimer = null;
  }
  if (sseActiveReader) {
    const reader = sseActiveReader;
    sseActiveReader = null;
    void reader.cancel().catch(() => undefined);
  }
  if (sseAbortController) {
    sseAbortController.abort();
    sseAbortController = null;
  }
}

function restartSyncEventStream(): void {
  stopSyncEventStream();
  if (isDocumentHidden() || syncPausedInBackground) return;
  const prefs = loadRonaSyncPrefs();
  if (!prefs.enabled || prefs.syncMode === 'manual') return;
  const settings = activeSettingsProvider?.();
  if (!isSyncAllowedBySettings(settings) || !settings) return;
  if (sseOfflineFailures > OFFLINE_BACKOFF_DELAYS_MS.length) return;

  const gen = sseGeneration;
  const ctrl = new AbortController();
  sseAbortController = ctrl;
  const myDevice = getRonaSyncDeviceId();

  void (async () => {
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    try {
      const res = await syncFetch(settings, '/api/sync/events', {
        method: 'GET',
        signal: ctrl.signal,
        timeoutMs: 0,
        stageLabel: '실시간 동기화 연결',
      });
      if (gen !== sseGeneration || ctrl.signal.aborted) {
        void res.body?.cancel().catch(() => undefined);
        return;
      }
      if (!res.ok || !res.body) {
        throw new Error(formatSyncHttpReason('실시간 동기화 연결', res.status));
      }
      sseOfflineFailures = 0;
      syncOfflineFailures = 0;
      emitState({ connected: true, lastError: null });
      reader = res.body.getReader();
      sseActiveReader = reader;
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done || gen !== sseGeneration || ctrl.signal.aborted) break;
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
            const ev = JSON.parse(dataLine) as {
              cursor?: number;
              deviceId?: string;
              deletions?: Array<{ namespace: SyncNamespace; id: string; deletedAt: number }>;
            };
            const hasDeletions = Array.isArray(ev.deletions) && ev.deletions.length > 0;
            if (
              ev.deviceId &&
              ev.deviceId !== myDevice &&
              (hasDeletions || (typeof ev.cursor === 'number' && ev.cursor > runtimeState.cursor))
            ) {
              // SSE 원격 변경/삭제 알림 수신 시 Pull 전용으로 반영해 Pull->Push 에코 핑퐁을 차단합니다.
              void runRonaSyncNow(undefined, { pullOnly: true, background: true });
            }
          } catch {}
        }
      }
      // Clean EOF while still visible: schedule gentle backoff reconnect
      if (gen === sseGeneration && !ctrl.signal.aborted && !isDocumentHidden() && !syncPausedInBackground) {
        sseOfflineFailures += 1;
        if (sseOfflineFailures <= OFFLINE_BACKOFF_DELAYS_MS.length && typeof window !== 'undefined') {
          const delayMs = OFFLINE_BACKOFF_DELAYS_MS[sseOfflineFailures - 1];
          sseReconnectTimer = window.setTimeout(() => {
            sseReconnectTimer = null;
            if (gen === sseGeneration) restartSyncEventStream();
          }, delayMs);
        }
      }
    } catch {
      if (gen === sseGeneration && !ctrl.signal.aborted) {
        emitState({ connected: false });
        if (isDocumentHidden() || syncPausedInBackground) return;
        sseOfflineFailures += 1;
        if (sseOfflineFailures <= OFFLINE_BACKOFF_DELAYS_MS.length && typeof window !== 'undefined') {
          // 지수 백오프: 5초 → 15초 → 60초 → 정지 (포그라운드 복귀/온라인 전환/수동 동기화 시 재개)
          const delayMs = OFFLINE_BACKOFF_DELAYS_MS[sseOfflineFailures - 1];
          sseReconnectTimer = window.setTimeout(() => {
            sseReconnectTimer = null;
            if (gen === sseGeneration) restartSyncEventStream();
          }, delayMs);
        }
      }
    } finally {
      if (reader && sseActiveReader === reader) {
        sseActiveReader = null;
      }
      if (reader) {
        void reader.cancel().catch(() => undefined);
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

  void loadPreSyncSnapshots().then((snaps) => {
    emitState({
      lastPreSyncSnapshotAt: snaps[0]?.createdAt ?? null,
      preSyncSnapshotCount: snaps.length,
    });
  });

  if (!onlineHandlerBound && typeof window !== 'undefined') {
    onlineHandlerBound = true;
    window.addEventListener('online', () => {
      resetSyncOfflineBackoff();
      if (isDocumentHidden() || syncPausedInBackground) return;
      const p = loadRonaSyncPrefs();
      if (p.enabled && p.syncMode !== 'manual' && isSyncAllowedBySettings(activeSettingsProvider?.())) {
        void runRonaSyncNow(undefined, { background: true }).then((ok) => {
          if (ok) restartSyncEventStream();
        });
      }
    });
  }

  const pauseSyncForBackground = () => {
    syncPausedInBackground = true;
    stopSyncEventStream();
    if (autoPushTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(autoPushTimer);
      autoPushTimer = null;
      pendingPushWhilePaused = true;
    }
  };

  const triggerImmediateForegroundSync = () => {
    syncPausedInBackground = false;
    resetSyncOfflineBackoff();
    const p = loadRonaSyncPrefs();
    if (!p.enabled || p.syncMode === 'manual') return;
    if (!isSyncAllowedBySettings(activeSettingsProvider?.())) return;
    const nowMs = Date.now();
    const forceDueToPending = pendingPushWhilePaused;
    if (!forceDueToPending && nowMs - lastForegroundSyncAt < FOREGROUND_SYNC_DEDUP_MS) return;
    lastForegroundSyncAt = nowMs;
    pendingPushWhilePaused = false;
    void runRonaSyncNow(undefined, { background: true }).then((ok) => {
      if (ok && !isDocumentHidden() && !syncPausedInBackground) {
        restartSyncEventStream();
      } else if (!ok) {
        syncOfflineFailures = 1;
        if (forceDueToPending) {
          pendingPushWhilePaused = true;
        }
      }
    });
  };

  if (typeof document !== 'undefined') {
    if (visibilityHandlerRef) {
      document.removeEventListener('visibilitychange', visibilityHandlerRef);
    }
    visibilityHandlerRef = () => {
      if (document.visibilityState === 'hidden') {
        pauseSyncForBackground();
      } else {
        triggerImmediateForegroundSync();
      }
    };
    document.addEventListener('visibilitychange', visibilityHandlerRef);
  }

  if (typeof window !== 'undefined') {
    if (nativePauseHandlerRef) {
      window.removeEventListener('kora:native-pause', nativePauseHandlerRef);
      window.removeEventListener('pagehide', nativePauseHandlerRef);
    }
    if (nativeResumeHandlerRef) {
      window.removeEventListener('kora:native-resume', nativeResumeHandlerRef);
    }
    nativePauseHandlerRef = pauseSyncForBackground;
    nativeResumeHandlerRef = triggerImmediateForegroundSync;
    window.addEventListener('kora:native-pause', nativePauseHandlerRef);
    window.addEventListener('pagehide', nativePauseHandlerRef);
    window.addEventListener('kora:native-resume', nativeResumeHandlerRef);

    if (focusHandlerRef) {
      window.removeEventListener('focus', focusHandlerRef);
    }
    focusHandlerRef = () => {
      if (isDocumentHidden() || syncPausedInBackground) return;
      triggerImmediateForegroundSync();
    };
    window.addEventListener('focus', focusHandlerRef);

    if (unsubDesktopWindowRestored) {
      unsubDesktopWindowRestored();
      unsubDesktopWindowRestored = null;
    }
    const desktopBridge = window.ronaDesktop;
    if (desktopBridge?.onWindowRestored) {
      unsubDesktopWindowRestored = desktopBridge.onWindowRestored(() => {
        triggerImmediateForegroundSync();
      });
    }
  }

  const prefs = loadRonaSyncPrefs();
  const currentSettings = opts.getSettings();
  if (!isPcServerSyncEnabled(currentSettings)) {
    stopRonaSyncRuntime();
  } else if (prefs.enabled && isSyncAllowedBySettings(currentSettings)) {
    if (prefs.syncMode !== 'manual' && !isDocumentHidden()) {
      lastForegroundSyncAt = Date.now();
      void runRonaSyncNow(undefined, { background: true }).then((ok) => {
        if (ok && !isDocumentHidden() && !syncPausedInBackground) {
          restartSyncEventStream();
        } else if (!ok) {
          syncOfflineFailures = 1;
        }
      });
    }
    refreshBackgroundSyncSchedule();
  }

  return () => {
    stopSyncEventStream();
    stopBackgroundSyncSchedule();
    if (visibilityHandlerRef && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', visibilityHandlerRef);
      visibilityHandlerRef = null;
    }
    if (nativePauseHandlerRef && typeof window !== 'undefined') {
      window.removeEventListener('kora:native-pause', nativePauseHandlerRef);
      window.removeEventListener('pagehide', nativePauseHandlerRef);
      nativePauseHandlerRef = null;
    }
    if (nativeResumeHandlerRef && typeof window !== 'undefined') {
      window.removeEventListener('kora:native-resume', nativeResumeHandlerRef);
      nativeResumeHandlerRef = null;
    }
    if (focusHandlerRef && typeof window !== 'undefined') {
      window.removeEventListener('focus', focusHandlerRef);
      focusHandlerRef = null;
    }
    if (unsubDesktopWindowRestored) {
      unsubDesktopWindowRestored();
      unsubDesktopWindowRestored = null;
    }
    if (autoPushTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(autoPushTimer);
      autoPushTimer = null;
    }
  };
}

registerGallerySyncHooks({
  onGalleryMutated: () => {
    if (!isEchoSuppressed()) {
      scheduleAutoSyncPush(true);
    }
  },
  onGalleryDeleted: (ids) => {
    recordSyncDeletions(ids.map((id) => ({ namespace: 'galleryMeta' as const, id })));
  },
});
