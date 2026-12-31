import {
  isDesktopApp,
  isNativeAndroidApp,
  KoraOnDevice,
  type ComponentUpdateProgress,
  type InstalledAppVersionInfo,
} from './nativeBridge';
import {
  loadActiveKoreanTagDictionaryAsync,
  resetKoreanTagDictionary,
  saveCustomKoreanTagCsv,
} from '../data/koreanTagCsv';
import { cleanSemver, compareSemver } from '../sdk/ronaExtensionStore';
import type { RonaOtaModuleCatalogEntry } from '../sdk/ronaSdkTypes';
import { createVisibilityAwareInterval } from './visibilityPolling';

export const DEFAULT_TAGS_KR_REPO = 'Yun9409/rona-data-tags-kr';
const TAGS_KR_META_STORAGE_KEY = 'rona_data_tags_kr_installed_v1';

export interface RonaTagDataPackageMeta {
  id: 'rona-data-tags-kr';
  name: string;
  installed: boolean;
  version: string;
  count: number;
  fileName: string;
  updatedAt: string;
}

export interface RonaTagDataRemoteRelease {
  version: string;
  downloadUrl: string;
  fileName: string;
  publishedAt?: string;
}

// ==================== Host-Global Unmount-Safe OTA / APK Download Manager ====================

export type GlobalOtaDownloadKind = 'apk' | 'tag_data' | 'module_ota';
export type GlobalOtaDownloadStatus = 'idle' | 'downloading' | 'installing' | 'completed' | 'error';

export interface GlobalOtaDownloadSnapshot {
  key: string;
  kind: GlobalOtaDownloadKind;
  label: string;
  status: GlobalOtaDownloadStatus;
  active: boolean;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  message: string;
  error: string | null;
  notice: string | null;
  needsInstallPermission?: boolean;
  updatedAt: number;
  tagDataMeta?: RonaTagDataPackageMeta | null;
}

export const GLOBAL_GAMENATIVE_APK_KEY = 'apk:gamenative';
export const GLOBAL_APP_APK_KEY = 'apk:app';
export const GLOBAL_TAG_DATA_KEY = 'tag_data';

const globalOtaSnapshots = new Map<string, GlobalOtaDownloadSnapshot>();
const globalOtaInFlight = new Map<string, Promise<unknown>>();
const globalOtaListeners = new Set<
  (snapshots: Record<string, GlobalOtaDownloadSnapshot>) => void
>();
let stopNativeApkPoll: (() => void) | null = null;
let activeNativeApkKey: string | null = null;

function buildGlobalOtaRecord(): Record<string, GlobalOtaDownloadSnapshot> {
  const out: Record<string, GlobalOtaDownloadSnapshot> = {};
  for (const [k, v] of globalOtaSnapshots.entries()) {
    out[k] = { ...v };
  }
  return out;
}

function emitGlobalOtaSnapshots(): void {
  const record = buildGlobalOtaRecord();
  for (const listener of globalOtaListeners) {
    try {
      listener(record);
    } catch {
      // Ignore individual subscriber errors
    }
  }
}

function upsertGlobalOtaSnapshot(
  key: string,
  snapshot: GlobalOtaDownloadSnapshot
): GlobalOtaDownloadSnapshot {
  globalOtaSnapshots.set(key, snapshot);
  emitGlobalOtaSnapshots();
  return snapshot;
}

export function getGlobalOtaDownloadSnapshot(key: string): GlobalOtaDownloadSnapshot | null {
  const found = globalOtaSnapshots.get(key);
  return found ? { ...found } : null;
}

export function getAllGlobalOtaDownloadSnapshots(): Record<string, GlobalOtaDownloadSnapshot> {
  return buildGlobalOtaRecord();
}

export function subscribeGlobalOtaDownloads(
  listener: (snapshots: Record<string, GlobalOtaDownloadSnapshot>) => void
): () => void {
  globalOtaListeners.add(listener);
  return () => {
    globalOtaListeners.delete(listener);
  };
}

export function clearGlobalOtaDownloadTerminalState(key: string): void {
  const cur = globalOtaSnapshots.get(key);
  if (!cur || cur.active) return;
  globalOtaSnapshots.delete(key);
  emitGlobalOtaSnapshots();
}

function stopNativeApkPollIfNeeded(key?: string): void {
  if (key && activeNativeApkKey && activeNativeApkKey !== key) return;
  if (stopNativeApkPoll !== null) {
    stopNativeApkPoll();
    stopNativeApkPoll = null;
  }
  activeNativeApkKey = null;
}

function ensureNativeApkPollRunning(key: string, fallbackLabel: string, fallbackTotalBytes = 0): void {
  if (!isNativeAndroidApp()) return;
  activeNativeApkKey = key;
  if (stopNativeApkPoll !== null) return;
  stopNativeApkPoll = createVisibilityAwareInterval(
    () => {
      const targetKey = activeNativeApkKey;
      if (!targetKey) {
        stopNativeApkPollIfNeeded();
        return;
      }
      void KoraOnDevice.getComponentUpdateProgress()
        .then((p: ComponentUpdateProgress) => {
          const cur = globalOtaSnapshots.get(targetKey);
          if (!cur || !cur.active) {
            stopNativeApkPollIfNeeded(targetKey);
            return;
          }
          if (p.active) {
            upsertGlobalOtaSnapshot(targetKey, {
              ...cur,
              status: p.stage === 'installing' ? 'installing' : 'downloading',
              label: p.component || cur.label || fallbackLabel,
              percent: typeof p.percent === 'number' && p.percent >= 0 ? p.percent : cur.percent,
              downloadedBytes:
                typeof p.downloadedBytes === 'number' ? p.downloadedBytes : cur.downloadedBytes,
              totalBytes:
                typeof p.totalBytes === 'number' && p.totalBytes > 0
                  ? p.totalBytes
                  : cur.totalBytes || fallbackTotalBytes,
              message: p.message || cur.message,
              updatedAt: Date.now(),
            });
          } else if (!globalOtaInFlight.has(targetKey)) {
            // Reconciled passive poll finished on native side
            upsertGlobalOtaSnapshot(targetKey, {
              ...cur,
              status: 'completed',
              active: false,
              percent: 100,
              message: '다운로드가 완료되었습니다.',
              notice: `${cur.label || fallbackLabel} 다운로드가 완료되었습니다.`,
              updatedAt: Date.now(),
            });
            stopNativeApkPollIfNeeded(targetKey);
          }
        })
        .catch(() => undefined);
    },
    500,
    { runOnResume: true }
  );
}

export async function reconcileGlobalApkDownloadFromNative(
  key: string,
  fallbackLabel: string,
  fallbackTotalBytes = 0
): Promise<GlobalOtaDownloadSnapshot | null> {
  const existing = globalOtaSnapshots.get(key);
  if (!isNativeAndroidApp()) {
    return existing ? { ...existing } : null;
  }
  try {
    const p = await KoraOnDevice.getComponentUpdateProgress();
    if (p.active) {
      const matchesComponent =
        !p.component ||
        p.component.toLowerCase().includes(fallbackLabel.toLowerCase().split(' ')[0]) ||
        Boolean(existing?.active);
      if (matchesComponent) {
        const snap = upsertGlobalOtaSnapshot(key, {
          key,
          kind: 'apk',
          label: p.component || existing?.label || fallbackLabel,
          status: p.stage === 'installing' ? 'installing' : 'downloading',
          active: true,
          percent: typeof p.percent === 'number' && p.percent >= 0 ? p.percent : existing?.percent || 0,
          downloadedBytes:
            typeof p.downloadedBytes === 'number' ? p.downloadedBytes : existing?.downloadedBytes || 0,
          totalBytes:
            typeof p.totalBytes === 'number' && p.totalBytes > 0
              ? p.totalBytes
              : existing?.totalBytes || fallbackTotalBytes,
          message: p.message || existing?.message || `${fallbackLabel} 다운로드 중...`,
          error: null,
          notice: null,
          updatedAt: Date.now(),
        });
        ensureNativeApkPollRunning(key, fallbackLabel, fallbackTotalBytes);
        return { ...snap };
      }
    }
  } catch {
    // Ignore native query failures
  }
  return existing ? { ...existing } : null;
}

export function startGlobalApkDownload(options: {
  key: string;
  apkUrl: string;
  fileName: string;
  componentName: string;
  approxTotalBytes?: number;
  sha256?: string;
  successNotice?: string;
}): Promise<{ ok: boolean; needsInstallPermission?: boolean; apkPath?: string }> {
  const existingPromise = globalOtaInFlight.get(options.key);
  if (existingPromise) {
    return existingPromise as Promise<{
      ok: boolean;
      needsInstallPermission?: boolean;
      apkPath?: string;
    }>;
  }

  const label = options.componentName || 'APK 업데이트';
  const approxBytes = Math.max(0, options.approxTotalBytes || 0);
  upsertGlobalOtaSnapshot(options.key, {
    key: options.key,
    kind: 'apk',
    label,
    status: 'downloading',
    active: true,
    percent: 0,
    downloadedBytes: 0,
    totalBytes: approxBytes,
    message: `${label} APK 다운로드 준비 중...`,
    error: null,
    notice: null,
    updatedAt: Date.now(),
  });
  ensureNativeApkPollRunning(options.key, label, approxBytes);

  const runPromise = (async () => {
    try {
      const res = await KoraOnDevice.downloadAndInstallApkUpdate({
        apkUrl: options.apkUrl,
        fileName: options.fileName,
        componentName: options.componentName,
        ...(options.sha256 ? { sha256: options.sha256 } : {}),
      });
      const prev = globalOtaSnapshots.get(options.key);
      const notice = res.needsInstallPermission
        ? '알 수 없는 앱 설치 권한을 허용한 뒤 다시 눌러 주세요.'
        : options.successNotice || `${label} 설치 화면이 열렸습니다.`;
      upsertGlobalOtaSnapshot(options.key, {
        key: options.key,
        kind: 'apk',
        label,
        status: 'completed',
        active: false,
        percent: 100,
        downloadedBytes: prev?.totalBytes || prev?.downloadedBytes || approxBytes,
        totalBytes: prev?.totalBytes || approxBytes,
        message: notice,
        error: null,
        notice,
        needsInstallPermission: Boolean(res.needsInstallPermission),
        updatedAt: Date.now(),
      });
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : `${label} APK 다운로드에 실패했습니다.`;
      const prev = globalOtaSnapshots.get(options.key);
      upsertGlobalOtaSnapshot(options.key, {
        key: options.key,
        kind: 'apk',
        label,
        status: 'error',
        active: false,
        percent: prev?.percent || 0,
        downloadedBytes: prev?.downloadedBytes || 0,
        totalBytes: prev?.totalBytes || approxBytes,
        message: msg,
        error: msg,
        notice: null,
        updatedAt: Date.now(),
      });
      throw err;
    } finally {
      globalOtaInFlight.delete(options.key);
      stopNativeApkPollIfNeeded(options.key);
    }
  })();

  globalOtaInFlight.set(options.key, runPromise);
  return runPromise;
}

export function startGlobalModuleOtaInstall<T>(
  moduleId: string,
  label: string,
  runner: () => Promise<T>,
  onSuccessNotice: (result: T) => string
): Promise<T> {
  const key = `module:${moduleId}`;
  const existing = globalOtaInFlight.get(key);
  if (existing) {
    return existing as Promise<T>;
  }
  upsertGlobalOtaSnapshot(key, {
    key,
    kind: 'module_ota',
    label,
    status: 'downloading',
    active: true,
    percent: -1,
    downloadedBytes: 0,
    totalBytes: 0,
    message: `${label} 설치 중...`,
    error: null,
    notice: null,
    updatedAt: Date.now(),
  });
  const runPromise = (async () => {
    try {
      const result = await runner();
      const notice = onSuccessNotice(result);
      upsertGlobalOtaSnapshot(key, {
        key,
        kind: 'module_ota',
        label,
        status: 'completed',
        active: false,
        percent: 100,
        downloadedBytes: 0,
        totalBytes: 0,
        message: notice,
        error: null,
        notice,
        updatedAt: Date.now(),
      });
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : `${label} 설치에 실패했습니다.`;
      upsertGlobalOtaSnapshot(key, {
        key,
        kind: 'module_ota',
        label,
        status: 'error',
        active: false,
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        message: msg,
        error: msg,
        notice: null,
        updatedAt: Date.now(),
      });
      throw err;
    } finally {
      globalOtaInFlight.delete(key);
    }
  })();
  globalOtaInFlight.set(key, runPromise);
  return runPromise;
}

export function getInstalledTagDataPackage(): RonaTagDataPackageMeta | null {
  try {
    const raw = window.localStorage.getItem(TAGS_KR_META_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RonaTagDataPackageMeta>;
    if (!parsed || !parsed.installed) return null;
    return {
      id: 'rona-data-tags-kr',
      name: '한국어 태그 사전',
      installed: true,
      version: cleanSemver(parsed.version || '1.0.0'),
      count: typeof parsed.count === 'number' ? parsed.count : 0,
      fileName: parsed.fileName || 'danbooru-tags-kr.csv',
      updatedAt: parsed.updatedAt || '',
    };
  } catch {
    return null;
  }
}

export async function fetchLatestTagDataRelease(): Promise<RonaTagDataRemoteRelease> {
  const fallback: RonaTagDataRemoteRelease = {
    version: '1.0.0',
    downloadUrl:
      'https://github.com/Yun9409/rona-data-tags-kr/releases/download/v1.0.0/danbooru-tags-kr-2026-11-10.csv',
    fileName: 'danbooru-tags-kr-2026-11-10.csv',
  };
  const rel = await fetchJsonSafe<{
    tag_name?: string;
    published_at?: string;
    assets?: Array<{ name?: string; browser_download_url?: string }>;
  }>(`https://api.github.com/repos/${DEFAULT_TAGS_KR_REPO}/releases/latest`, 10000);
  if (!rel?.tag_name) return fallback;
  const assets = Array.isArray(rel.assets) ? rel.assets : [];
  const csvAsset =
    assets.find((a) => /^danbooru-tags-kr.*\.csv$/i.test(a.name || '')) ||
    assets.find((a) => /\.csv$/i.test(a.name || ''));
  const url = csvAsset?.browser_download_url || fallback.downloadUrl;
  if (!isAllowedOtaHttpsUrl(url)) return fallback;
  return {
    version: cleanSemver(rel.tag_name),
    downloadUrl: url,
    fileName: csvAsset?.name || fallback.fileName,
    publishedAt: rel.published_at,
  };
}

export async function installOrUpdateTagDataPackage(
  release?: RonaTagDataRemoteRelease
): Promise<RonaTagDataPackageMeta> {
  const existing = globalOtaInFlight.get(GLOBAL_TAG_DATA_KEY);
  if (existing) {
    return existing as Promise<RonaTagDataPackageMeta>;
  }

  const runPromise = (async () => {
    upsertGlobalOtaSnapshot(GLOBAL_TAG_DATA_KEY, {
      key: GLOBAL_TAG_DATA_KEY,
      kind: 'tag_data',
      label: '한국어 태그 사전',
      status: 'downloading',
      active: true,
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      message: '한국어 태그 사전 정보 확인 중...',
      error: null,
      notice: null,
      updatedAt: Date.now(),
    });

    const ctrl = new AbortController();
    let stallTimer: number | null = null;
    const resetStallTimer = () => {
      if (stallTimer !== null) window.clearTimeout(stallTimer);
      // Reset inactivity timer on each chunk so large CSVs on slow networks never abort mid-stream
      stallTimer = window.setTimeout(() => ctrl.abort(), 90000);
    };
    resetStallTimer();
    try {
      const target = release || (await fetchLatestTagDataRelease());
      if (!isAllowedOtaHttpsUrl(target.downloadUrl)) {
        throw new Error('허용되지 않은 태그 사전 주소입니다.');
      }
      const res = await fetch(target.downloadUrl, { signal: ctrl.signal });
      if (!res.ok) {
        throw new Error(`태그 사전 다운로드 실패 (${res.status})`);
      }
      const totalBytes = Number(res.headers.get('content-length') || '0') || 0;
      let text = '';
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        const parts: string[] = [];
        let downloadedBytes = 0;
        let lastEmitAt = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          resetStallTimer();
          if (value) {
            downloadedBytes += value.byteLength;
            parts.push(decoder.decode(value, { stream: true }));
            const now = Date.now();
            if (now - lastEmitAt >= 200) {
              lastEmitAt = now;
              const pct =
                totalBytes > 0
                  ? Math.min(99, Math.round((downloadedBytes * 100) / totalBytes))
                  : -1;
              upsertGlobalOtaSnapshot(GLOBAL_TAG_DATA_KEY, {
                key: GLOBAL_TAG_DATA_KEY,
                kind: 'tag_data',
                label: '한국어 태그 사전',
                status: 'downloading',
                active: true,
                percent: pct,
                downloadedBytes,
                totalBytes,
                message:
                  pct >= 0
                    ? `한국어 태그 사전 다운로드 중... (${pct}%)`
                    : '한국어 태그 사전 다운로드 중...',
                error: null,
                notice: null,
                updatedAt: now,
              });
            }
          }
        }
        parts.push(decoder.decode());
        text = parts.join('');
      } else {
        text = await res.text();
      }
      if (!text || text.trim().length < 200) {
        throw new Error('태그 사전 파일이 비어 있습니다.');
      }
      const saved = saveCustomKoreanTagCsv(text, `danbooru_ko_v${target.version}.csv`);
      const meta: RonaTagDataPackageMeta = {
        id: 'rona-data-tags-kr',
        name: '한국어 태그 사전',
        installed: true,
        version: cleanSemver(target.version),
        count: saved.entries.length,
        fileName: target.fileName,
        updatedAt: new Date().toISOString(),
      };
      window.localStorage.setItem(TAGS_KR_META_STORAGE_KEY, JSON.stringify(meta));
      const doneNotice = `한국어 태그 사전(v${meta.version} · ${meta.count.toLocaleString()}개)을 적용했습니다.`;
      upsertGlobalOtaSnapshot(GLOBAL_TAG_DATA_KEY, {
        key: GLOBAL_TAG_DATA_KEY,
        kind: 'tag_data',
        label: '한국어 태그 사전',
        status: 'completed',
        active: false,
        percent: 100,
        downloadedBytes: totalBytes || text.length,
        totalBytes: totalBytes || text.length,
        message: doneNotice,
        error: null,
        notice: doneNotice,
        tagDataMeta: meta,
        updatedAt: Date.now(),
      });
      return meta;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '한국어 태그 사전 설치에 실패했습니다.';
      upsertGlobalOtaSnapshot(GLOBAL_TAG_DATA_KEY, {
        key: GLOBAL_TAG_DATA_KEY,
        kind: 'tag_data',
        label: '한국어 태그 사전',
        status: 'error',
        active: false,
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        message: msg,
        error: msg,
        notice: null,
        updatedAt: Date.now(),
      });
      throw err;
    } finally {
      if (stallTimer !== null) window.clearTimeout(stallTimer);
      globalOtaInFlight.delete(GLOBAL_TAG_DATA_KEY);
    }
  })();

  globalOtaInFlight.set(GLOBAL_TAG_DATA_KEY, runPromise);
  return runPromise;
}

export function uninstallTagDataPackage(): void {
  resetKoreanTagDictionary();
  try {
    window.localStorage.removeItem(TAGS_KR_META_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function hasTagDataPackageUpdate(
  installed: RonaTagDataPackageMeta | null,
  remote: RonaTagDataRemoteRelease | null
): boolean {
  if (!installed || !remote) return false;
  return compareSemver(remote.version, installed.version) > 0;
}

export const DEFAULT_COMPONENT_MANIFEST_URL =
  'https://github.com/Yun9409/RONA-AI/releases/download/kora-latest/kora-components.json';
export const DEFAULT_RISU_OTA_MANIFEST_URL =
  'https://github.com/Yun9409/rona-mod-risu-bridge/releases/download/risu-latest/risu-version.json';

const LEGACY_YUN9409_RISU_MANIFEST_RE =
  /^https?:\/\/(?:www\.)?(?:github\.com\/Yun9409\/(?!rona-mod-risu-bridge\/)[^/?#]+\/releases\/(?:[^?#]*\/)?|raw\.githubusercontent\.com\/Yun9409\/(?!rona-mod-risu-bridge\/)[^/?#]+\/(?:[^?#]*\/)?)risu-version\.json(?:[?#].*)?$/i;

/**
 * 구버전 설정(localStorage)에 남아 있는 구 Yun9409 리포지토리의 risu-version.json 주소를
 * 현재 공식 rona-mod-risu-bridge 릴리스 매니페스트로 자동 정규화해 RisuAI OTA 무한 다운그레이드 루프를 방지합니다.
 */
export function normalizeRisuOtaManifestUrl(rawUrl?: string | null): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return DEFAULT_RISU_OTA_MANIFEST_URL;
  if (LEGACY_YUN9409_RISU_MANIFEST_RE.test(trimmed)) {
    return DEFAULT_RISU_OTA_MANIFEST_URL;
  }
  return trimmed;
}

/**
 * localStorage에 저장된 설정 객체(kora_studio_settings_fast_v1, kora_studio_state_v1)의
 * 구형 risuOtaManifestUrl을 로드 시점에 영구 교정합니다.
 */
export function migrateStoredRisuOtaManifestUrlInStorage(
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
): boolean {
  const store =
    storage ??
    (typeof window !== 'undefined' && window.localStorage ? window.localStorage : null);
  if (!store) return false;

  let mutated = false;
  const keys = ['kora_studio_settings_fast_v1', 'kora_studio_state_v1'] as const;
  for (const key of keys) {
    try {
      const raw = store.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { settings?: { risuOtaManifestUrl?: unknown } };
      if (!parsed || !parsed.settings || typeof parsed.settings !== 'object') continue;
      const currentUrl = parsed.settings.risuOtaManifestUrl;
      if (typeof currentUrl !== 'string') continue;
      const normalized = normalizeRisuOtaManifestUrl(currentUrl);
      if (normalized !== currentUrl) {
        parsed.settings.risuOtaManifestUrl = normalized;
        store.setItem(key, JSON.stringify(parsed));
        mutated = true;
      }
    } catch {
      // Ignore malformed JSON or storage errors
    }
  }
  return mutated;
}

const TRUSTED_OTA_HOSTS = new Set<string>([
  'github.com',
  'api.github.com',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

export function isAllowedOtaHttpsUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (TRUSTED_OTA_HOSTS.has(host) || host.endsWith('.githubusercontent.com')) {
      return true;
    }
    try {
      const defHost = new URL(DEFAULT_COMPONENT_MANIFEST_URL).hostname.toLowerCase();
      if (host === defHost) return true;
    } catch {
      // ignore
    }
    return false;
  } catch {
    return false;
  }
}

export interface RemoteComponentManifest {
  appVersion?: string;
  versionCode?: number;
  builtAt?: string;
  apkUrl?: string;
  webBundle?: {
    sha: string;
    shortSha: string;
    builtAt: string;
    bundleUrl: string;
  };
  rpgMakerBridge?: {
    version?: string;
  };
  risu?: {
    branch?: string;
    channel?: string;
    sha: string;
    shortSha: string;
    commitDate: string;
    commitMessage: string;
    manifestUrl?: string;
    bundleUrl?: string;
    bundleSha256?: string;
    sha256?: string;
    bundleHash?: string;
  };
  llamaCpp?: {
    sha: string;
    shortSha: string;
    commitDate?: string;
    commitMessage?: string;
  };
  liteRtLm?: {
    version: string;
  };
  koreanTagCsv?: {
    version?: string;
    url?: string;
  };
}

export type ComponentUpdateState =
  | 'up_to_date'
  | 'updated_ota'
  | 'ota_available'
  | 'apk_ready'
  | 'upstream_newer'
  | 'error'
  | 'unknown';

export interface ComponentStatusRow {
  id: string;
  name: string;
  category: 'ota' | 'native' | 'data' | 'module';
  currentVersion: string;
  latestVersion: string;
  diagnosticVersion?: string;
  state: ComponentUpdateState;
  detail: string;
  moduleId?: string;
  moduleInstalled?: boolean;
  moduleEnabled?: boolean;
  canOneTapModuleOta?: boolean;
  otaModuleEntry?: RonaOtaModuleCatalogEntry;
}

export interface ComponentUpdateSummary {
  checkedAt: string;
  rows: ComponentStatusRow[];
  hasWebOtaApplied: boolean;
  hasRisuOtaApplied: boolean;
  hasTagsUpdated: boolean;
  apkUpdateAvailable: boolean;
  apkUrl?: string;
  apkVersion?: string;
  installedInfo: InstalledAppVersionInfo | null;
  remoteManifest: RemoteComponentManifest | null;
  notice: string;
  needsReload: boolean;
  needsInstallPermission?: boolean;
}

const inFlightMetaRequests = new Map<string, Promise<unknown>>();

async function fetchJsonSafe<T>(url: string, timeoutMs = 10000): Promise<T | null> {
  const existing = inFlightMetaRequests.get(url);
  if (existing) {
    return existing as Promise<T | null>;
  }
  const promise = (async (): Promise<T | null> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json, text/plain, */*' },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const raw = (await res.text()).replace(/^\uFEFF/, '').trim();
      if (!raw || (raw[0] !== '{' && raw[0] !== '[')) {
        return null;
      }
      return JSON.parse(raw) as T;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
      inFlightMetaRequests.delete(url);
    }
  })();
  inFlightMetaRequests.set(url, promise);
  return promise;
}

async function fetchUpstreamHead(
  repo: string,
  branch: string
): Promise<{ sha: string; shortSha: string; date: string; message: string } | null> {
  const data = await fetchJsonSafe<{
    sha?: string;
    commit?: { message?: string; committer?: { date?: string } };
  }>(`https://api.github.com/repos/${repo}/commits/${branch}`, 8000);
  if (!data?.sha) return null;
  return {
    sha: data.sha,
    shortSha: data.sha.slice(0, 7),
    date: data.commit?.committer?.date || '',
    message: (data.commit?.message || '').split('\n')[0],
  };
}

async function inspectInstalledRpgBridgeVersion(): Promise<string> {
  const key = '__rpg_bridge_version__';
  const existing = inFlightMetaRequests.get(key);
  if (existing) {
    return existing as Promise<string>;
  }
  const promise = (async (): Promise<string> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(`/kora-rpgmaker-bridge.js?t=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) return '';
      const text = await res.text();
      const match = text.match(/BRIDGE_BUILD_TAG\s*=\s*['"]([^'"]+)['"]/);
      return match?.[1] || '';
    } catch {
      return '';
    } finally {
      window.clearTimeout(timer);
      inFlightMetaRequests.delete(key);
    }
  })();
  inFlightMetaRequests.set(key, promise);
  return promise;
}

export async function inspectInstalledComponents(): Promise<{
  localManifest: RemoteComponentManifest | null;
  installedInfo: InstalledAppVersionInfo | null;
  risuMeta: { sha?: string; shortSha?: string; commitDate?: string; builtAt?: string } | null;
  rpgBridgeVersion: string;
  tagCount: number;
  hasCustomTags: boolean;
  tagFileName: string;
}> {
  const isNative = isNativeAndroidApp();
  const [localManifest, risuMeta, installedInfo, tagDict, rpgBridgeVersion] =
    await Promise.all([
      fetchJsonSafe<RemoteComponentManifest>(`/kora-components.json?t=${Date.now()}`, 5000),
      fetchJsonSafe<{ sha?: string; shortSha?: string; commitDate?: string; builtAt?: string }>(
        `/risu/kora-risu-meta.json?t=${Date.now()}`,
        4000
      ),
      isNative ? KoraOnDevice.getInstalledAppVersion().catch(() => null) : Promise.resolve(null),
      loadActiveKoreanTagDictionaryAsync(),
      inspectInstalledRpgBridgeVersion(),
    ]);

  return {
    localManifest,
    installedInfo,
    risuMeta,
    rpgBridgeVersion:
      rpgBridgeVersion || localManifest?.rpgMakerBridge?.version || '기본',
    tagCount: tagDict.meta.count,
    hasCustomTags: Boolean(tagDict.meta.isCustom),
    tagFileName: tagDict.meta.fileName || '',
  };
}

/**
 * Single-button component auto-updater:
 * 1) Inspects installed versions & fetches latest release manifest + upstream GitHub versions.
 * 2) Auto-applies RisuAI same-origin OTA (Android) without touching RisuAI DB.
 * 3) Auto-applies Kora Studio Web UI & RPG Maker Bridge OTA (Android) without touching App Data.
 * 4) Auto-updates Korean Danbooru tag CSV if a newer version is published in the manifest.
 * 5) Checks if a newer native APK (llama.cpp / LiteRT-LM) exists
 *    so the user can optionally install it when native engines change.
 */
export async function runOneClickComponentUpdate(options: {
  manifestUrl?: string;
  risuManifestUrl?: string;
  autoApplyOta?: boolean;
  autoInstallApk?: boolean;
  onStep?: (msg: string) => void;
}): Promise<ComponentUpdateSummary> {
  const isNative = isNativeAndroidApp();
  const rawManifestUrl = (
    options.manifestUrl || DEFAULT_COMPONENT_MANIFEST_URL
  ).trim();
  const manifestUrl = isAllowedOtaHttpsUrl(rawManifestUrl)
    ? rawManifestUrl
    : DEFAULT_COMPONENT_MANIFEST_URL;
  const autoInstallApk = options.autoInstallApk ?? false;
  const report = options.onStep || (() => undefined);

  report('현재 앱 버전 확인 중...');
  const installed = await inspectInstalledComponents();

  report('최신 APK 버전 확인 중...');
  const remoteManifest = manifestUrl
    ? await fetchJsonSafe<RemoteComponentManifest>(
        `${manifestUrl}${manifestUrl.includes('?') ? '&' : '?'}t=${Date.now()}`,
        12000
      )
    : null;

  let needsInstallPermission = false;
  const installedVersionCode =
    installed.installedInfo?.versionCode || installed.localManifest?.versionCode || 0;
  const installedVersionName =
    installed.installedInfo?.versionName || installed.localManifest?.appVersion || '1.0';
  const remoteVersionCode = remoteManifest?.versionCode || 0;
  const remoteVersionName = remoteManifest?.appVersion || '';
  const rawApkUrl = remoteManifest?.apkUrl || '';
  const apkUrl = isAllowedOtaHttpsUrl(rawApkUrl) ? rawApkUrl : '';
  const apkUpdateAvailable =
    Boolean(apkUrl) &&
    remoteVersionCode > 0 &&
    (installedVersionCode === 0 || remoteVersionCode > installedVersionCode);

  if (isNative && autoInstallApk && apkUpdateAvailable && apkUrl) {
    report(`새 APK (v${remoteVersionName}) 설치 준비 중...`);
    try {
      const apkRes = await startGlobalApkDownload({
        key: GLOBAL_APP_APK_KEY,
        apkUrl,
        fileName: `RonaAI-${remoteVersionName || 'latest'}.apk`,
        componentName: 'Rona AI 앱',
      });
      if (apkRes.needsInstallPermission) {
        needsInstallPermission = true;
      }
    } catch {
      // Leave apkUpdateAvailable true so user can retry
    }
  }

  const cleanInstalledSemver = `v${installedVersionName.replace(/^v/i, '')}`;
  const cleanRemoteSemver = remoteVersionName
    ? `v${remoteVersionName.replace(/^v/i, '')}`
    : cleanInstalledSemver;

  const rows: ComponentStatusRow[] = [
    {
      id: 'apk',
      name: 'RONA 앱 업데이트',
      category: 'native',
      currentVersion: cleanInstalledSemver,
      latestVersion: remoteManifest ? cleanRemoteSemver : '확인 불가',
      state: !remoteManifest
        ? 'unknown'
        : apkUpdateAvailable
          ? 'apk_ready'
          : 'up_to_date',
      detail: !remoteManifest
        ? '네트워크 연결을 확인한 뒤 다시 시도해 주세요.'
        : apkUpdateAvailable
          ? '새 버전의 앱 설치 파일이 준비되어 있습니다.'
          : '현재 최신 앱 버전을 사용 중입니다.',
    },
  ];

  const notice = !remoteManifest
    ? '최신 APK 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'
    : apkUpdateAvailable
      ? `새 버전 ${cleanRemoteSemver}을 설치할 수 있습니다.`
      : `현재 최신 버전 ${cleanInstalledSemver}입니다.`;

  return {
    checkedAt: new Date().toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
    }),
    rows,
    hasWebOtaApplied: false,
    hasRisuOtaApplied: false,
    hasTagsUpdated: false,
    apkUpdateAvailable,
    apkUrl: apkUrl || undefined,
    apkVersion: remoteVersionName || undefined,
    installedInfo: installed.installedInfo,
    remoteManifest,
    notice,
    needsReload: false,
    needsInstallPermission,
  };
}

export interface UnifiedPlatformOtaState {
  webBundle: {
    available: boolean;
    currentSha: string;
    currentShortSha: string;
    latestSha: string;
    latestShortSha: string;
    manifestUrl: string;
    builtAt: string;
  };
  risu: {
    installed: boolean;
    available: boolean;
    currentSha: string;
    currentShortSha: string;
    latestSha: string;
    latestShortSha: string;
    currentBuiltAt?: string;
    latestBuiltAt?: string;
    manifestUrl: string;
  };
}

function isSameRisuSha(currentSha: string, latestSha: string): boolean {
  const a = currentSha.trim().toLowerCase();
  const b = latestSha.trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a))) {
    return true;
  }
  return false;
}

export interface RisuOtaUpdateDecisionInput {
  supportsRisuOta: boolean;
  risuInstalled: boolean;
  currentRisuSha: string;
  latestRisuSha: string;
  currentRisuBuiltAt?: string;
  latestRisuBuiltAt?: string;
  currentBundleHash?: string;
  latestBundleHash?: string;
}

/**
 * Determines whether a RisuAI bundle update is truly available.
 * When current and remote commit SHAs match, a newer CI `builtAt` timestamp alone
 * MUST NOT trigger a ghost update — only an actual differing bundle hash triggers an update.
 */
export function shouldMarkRisuOtaUpdateAvailable(input: RisuOtaUpdateDecisionInput): boolean {
  const {
    supportsRisuOta,
    risuInstalled,
    currentRisuSha,
    latestRisuSha,
    currentRisuBuiltAt = '',
    latestRisuBuiltAt = '',
    currentBundleHash = '',
    latestBundleHash = '',
  } = input;

  if (!supportsRisuOta || !risuInstalled) return false;
  const curSha = currentRisuSha.trim();
  const latSha = latestRisuSha.trim();
  if (!curSha || !latSha) return false;

  const curBuilt = currentRisuBuiltAt.trim();
  const latBuilt = latestRisuBuiltAt.trim();
  const currentBuiltMs = curBuilt ? Date.parse(curBuilt) : Number.NaN;
  const latestBuiltMs = latBuilt ? Date.parse(latBuilt) : Number.NaN;
  const isRemoteRisuOlder =
    Boolean(curBuilt && latBuilt) &&
    (Number.isFinite(currentBuiltMs) && Number.isFinite(latestBuiltMs)
      ? latestBuiltMs < currentBuiltMs
      : latBuilt < curBuilt);

  if (isRemoteRisuOlder) return false;

  const sameRisuSha = isSameRisuSha(curSha, latSha);
  if (sameRisuSha) {
    const curHash = currentBundleHash.trim().toLowerCase();
    const latHash = latestBundleHash.trim().toLowerCase();
    if (curHash && latHash) {
      return curHash !== latHash;
    }
    return false;
  }

  return true;
}

/**
 * Checks both RONA Web Core Bundle OTA and RisuAI On-Demand Bundle OTA against
 * remote manifests so all updates share the same unified mini-app update model.
 */
export async function checkUnifiedPlatformOtaUpdates(options?: {
  manifestUrl?: string;
  risuManifestUrl?: string;
}): Promise<UnifiedPlatformOtaState> {
  const isNative = isNativeAndroidApp();
  const supportsRisuOta = isNative || isDesktopApp();
  const rawManifestUrl = (options?.manifestUrl || DEFAULT_COMPONENT_MANIFEST_URL).trim();
  const manifestUrl = isAllowedOtaHttpsUrl(rawManifestUrl)
    ? rawManifestUrl
    : DEFAULT_COMPONENT_MANIFEST_URL;
  const risuManifestUrl = normalizeRisuOtaManifestUrl(options?.risuManifestUrl);

  const bust = `t=${Date.now()}`;
  const [installed, remoteManifest, remoteRisuMeta, nativeRisuStatus] = await Promise.all([
    inspectInstalledComponents().catch(() => null),
    fetchJsonSafe<RemoteComponentManifest>(
      `${manifestUrl}${manifestUrl.includes('?') ? '&' : '?'}${bust}`,
      10000
    ),
    fetchJsonSafe<{
      sha?: string;
      shortSha?: string;
      builtAt?: string;
      bundleSha256?: string;
      sha256?: string;
      bundleHash?: string;
    }>(
      `${risuManifestUrl}${risuManifestUrl.includes('?') ? '&' : '?'}${bust}`,
      8000
    ),
    supportsRisuOta ? KoraOnDevice.getRisuOtaStatus().catch(() => null) : Promise.resolve(null),
  ]);

  const currentWebSha = (
    installed?.installedInfo?.webOtaSha ||
    installed?.localManifest?.webBundle?.sha ||
    ''
  ).trim();
  const currentWebShort = (
    installed?.installedInfo?.webOtaShortSha ||
    installed?.localManifest?.webBundle?.shortSha ||
    (currentWebSha ? currentWebSha.slice(0, 7) : '')
  ).trim();
  const latestWebSha = (remoteManifest?.webBundle?.sha || '').trim();
  const latestWebShort = (
    remoteManifest?.webBundle?.shortSha ||
    (latestWebSha ? latestWebSha.slice(0, 7) : '')
  ).trim();
  const hasWebBundleUrl = Boolean(
    remoteManifest?.webBundle?.bundleUrl &&
      isAllowedOtaHttpsUrl(remoteManifest.webBundle.bundleUrl)
  );
  const webAvailable =
    isNative &&
    hasWebBundleUrl &&
    Boolean(latestWebSha) &&
    Boolean(currentWebSha) &&
    latestWebSha !== currentWebSha;

  const risuInstalled = Boolean(nativeRisuStatus?.hasOtaOverride);
  const currentRisuSha = (nativeRisuStatus?.sha || '').trim();
  const currentRisuShort = (
    nativeRisuStatus?.shortSha ||
    (currentRisuSha ? currentRisuSha.slice(0, 7) : '')
  ).trim();
  const currentRisuBuiltAt = (nativeRisuStatus?.builtAt || '').trim();
  const latestRisuSha = (remoteRisuMeta?.sha || remoteManifest?.risu?.sha || '').trim();
  const latestRisuShort = (
    remoteRisuMeta?.shortSha ||
    remoteManifest?.risu?.shortSha ||
    (latestRisuSha ? latestRisuSha.slice(0, 7) : '')
  ).trim();
  const latestRisuBuiltAt = (remoteRisuMeta?.builtAt || '').trim();
  const currentRisuBundleHash = (
    nativeRisuStatus?.bundleSha256 ||
    nativeRisuStatus?.sha256 ||
    nativeRisuStatus?.bundleHash ||
    ''
  ).trim();
  const latestRisuBundleHash = (
    remoteRisuMeta?.bundleSha256 ||
    remoteRisuMeta?.sha256 ||
    remoteRisuMeta?.bundleHash ||
    remoteManifest?.risu?.bundleSha256 ||
    remoteManifest?.risu?.sha256 ||
    remoteManifest?.risu?.bundleHash ||
    ''
  ).trim();
  const risuAvailable = shouldMarkRisuOtaUpdateAvailable({
    supportsRisuOta,
    risuInstalled,
    currentRisuSha,
    latestRisuSha,
    currentRisuBuiltAt,
    latestRisuBuiltAt,
    currentBundleHash: currentRisuBundleHash,
    latestBundleHash: latestRisuBundleHash,
  });

  return {
    webBundle: {
      available: webAvailable,
      currentSha: currentWebSha,
      currentShortSha: currentWebShort,
      latestSha: latestWebSha,
      latestShortSha: latestWebShort,
      manifestUrl,
      builtAt: remoteManifest?.webBundle?.builtAt || '',
    },
    risu: {
      installed: risuInstalled,
      available: risuAvailable,
      currentSha: currentRisuSha,
      currentShortSha: currentRisuShort,
      latestSha: latestRisuSha,
      latestShortSha: latestRisuShort,
      currentBuiltAt: currentRisuBuiltAt,
      latestBuiltAt: latestRisuBuiltAt,
      manifestUrl: risuManifestUrl,
    },
  };
}

export async function applyWebBundleOtaUpdate(options?: {
  manifestUrl?: string;
  currentSha?: string;
}): Promise<{ ok: boolean; updated: boolean; shortSha?: string; message?: string }> {
  if (!isNativeAndroidApp()) {
    return { ok: false, updated: false, message: '안드로이드 앱에서 앱 화면 업데이트를 지원합니다.' };
  }
  const rawUrl = (options?.manifestUrl || DEFAULT_COMPONENT_MANIFEST_URL).trim();
  const manifestUrl = isAllowedOtaHttpsUrl(rawUrl) ? rawUrl : DEFAULT_COMPONENT_MANIFEST_URL;
  const res = await KoraOnDevice.installWebOtaFromUrl({
    manifestUrl,
    currentSha: options?.currentSha,
    force: true,
  });
  return {
    ok: Boolean(res?.ok),
    updated: Boolean(res?.updated),
    shortSha: res?.shortSha,
    message: res?.message,
  };
}
