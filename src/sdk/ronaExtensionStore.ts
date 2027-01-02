import { Capacitor } from '@capacitor/core';
import { strFromU8, unzipSync } from 'fflate';
import {
  clearKoreanTagBaseDictionary,
  importKoreanTagDictionaryCsv,
} from '../data/koreanTagCsv';
import { getDesktopBridge } from '../utils/desktopEnv';
import { isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';
import {
  RONA_BRIDGE_VERSION,
  type RonaExtensionManifest,
  type RonaInstalledModuleRecord,
  type RonaInstalledModuleVersion,
  type RonaModuleMode,
  type RonaModuleSlot,
  type RonaOtaModuleCatalog,
  type RonaOtaModuleCatalogEntry,
  type RonaStorageQueryPrefixItem,
  type RonaStorageQueryPrefixResult,
} from './ronaSdkTypes';

const RONA_EXT_IDB_NAME = 'rona_extensions_v1';
const RONA_EXT_IDB_VERSION = 2;
const STORE_BUNDLES = 'bundles';
const STORE_ASSETS = 'assets';
const STORE_KV = 'kv';
const STORE_BLOBS = 'blobs';
const STORE_MODULE_VERSIONS = 'module_versions';

const MODULES_REGISTRY_STORAGE_KEY = 'rona_installed_modules_registry_v1';
const USER_REMOVED_MODULES_STORAGE_KEY = 'rona_user_removed_modules_v1';
const OTA_CATALOG_CACHE_STORAGE_KEY = 'rona_ota_catalog_cache_v1';
const MAX_RETAINED_MODULE_VERSIONS = 3;

export const DEFAULT_OTA_MODULES_CATALOG_URL =
  'https://raw.githubusercontent.com/Yun9409/RONA-SDK/main/ota-modules.json';

const MAX_INLINE_TEXT_ASSET_BYTES = 8 * 1024 * 1024;

const TRUSTED_MODULE_OTA_HOSTS = new Set<string>([
  'github.com',
  'api.github.com',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

export function isTrustedModuleOtaUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    return TRUSTED_MODULE_OTA_HOSTS.has(host) || host.endsWith('.githubusercontent.com');
  } catch {
    return false;
  }
}

export interface RonaBundledTextFile {
  path: string;
  mime: string;
  content: string;
}

export interface RonaExternalAssetEntry {
  path: string;
  mime: string;
  bytes: Uint8Array;
}

export interface RonaExtensionBundle {
  packId: string;
  slug: string;
  manifest: RonaExtensionManifest;
  entryType: 'html' | 'url';
  entryPath: string;
  entryUrl?: string;
  entryHtml: string;
  files: Record<string, RonaBundledTextFile>;
  bundledPaths?: string[];
  iconDataUrl?: string;
  updatedAt: string;
}

export type ParsedRonaExtensionZip = Omit<RonaExtensionBundle, 'packId' | 'updatedAt'> & {
  externalAssets: RonaExternalAssetEntry[];
};

interface RonaAssetRecord {
  key: string;
  packId: string;
  path: string;
  mime: string;
  bytes: Uint8Array;
  updatedAt: string;
}

interface RonaKvRecord {
  nsKey: string;
  namespace: string;
  key: string;
  value: unknown;
  updatedAt: string;
}

export interface RonaBlobRecord {
  nsKey: string;
  namespace: string;
  key: string;
  mimeType: string;
  /** Native binary storage (ArrayBuffer or Blob) — avoids Base64 bloat on new writes */
  dataBuffer?: ArrayBuffer | Uint8Array | Blob;
  byteLength?: number;
  /** Legacy Base64 payload kept optional for transparent backward-compatible reads */
  dataBase64?: string;
  updatedAt: string;
}

interface RonaModuleVersionBundleRecord {
  verKey: string;
  moduleId: string;
  version: string;
  bundle: RonaExtensionBundle;
  installedAt: string;
}

export function cleanSemver(raw?: string | null): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^[vV]/, '');
  return cleaned || '1.0.0';
}

export function compareSemver(a?: string | null, b?: string | null): number {
  const pa = cleanSemver(a).split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const pb = cleanSemver(b).split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(3, pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}

export function isBridgeVersionCompatible(minBridgeVersion?: string | null): boolean {
  if (!minBridgeVersion || !minBridgeVersion.trim()) return true;
  return compareSemver(RONA_BRIDGE_VERSION, minBridgeVersion) >= 0;
}

export function guessRonaAssetMime(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'application/javascript';
  if (lower.endsWith('.css')) return 'text/css';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.woff2')) return 'font/woff2';
  if (lower.endsWith('.woff')) return 'font/woff';
  if (lower.endsWith('.ttf')) return 'font/ttf';
  if (lower.endsWith('.txt') || lower.endsWith('.csv') || lower.endsWith('.md')) return 'text/plain';
  return 'application/octet-stream';
}

export function normalizeExtensionRelativePath(raw: string): string {
  const cleaned = (raw || '')
    .split(/[?#]/)[0]
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  const parts = cleaned.split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = String(b64 || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function slugifyModuleId(raw: string): string {
  const ascii = (raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 62);
  return ascii || 'rona-app';
}

function stripNestedRootPrefix(files: Record<string, Uint8Array>): Record<string, Uint8Array> {
  const keys = Object.keys(files).filter((k) => !k.endsWith('/') && !k.startsWith('__MACOSX/'));
  if (keys.length === 0) return {};
  const hasRootManifestOrIndex = keys.some((k) => /^(manifest\.json|rona\.json|index\.html?)$/i.test(k));
  if (!hasRootManifestOrIndex) {
    const firstSegs = new Set(
      keys.map((k) => {
        const idx = k.indexOf('/');
        return idx > 0 ? k.slice(0, idx) : '';
      })
    );
    if (firstSegs.size === 1) {
      const onlySeg = Array.from(firstSegs)[0];
      if (onlySeg) {
        const stripped: Record<string, Uint8Array> = {};
        for (const k of keys) {
          stripped[k.slice(onlySeg.length + 1)] = files[k];
        }
        return stripped;
      }
    }
  }
  const clean: Record<string, Uint8Array> = {};
  for (const k of keys) {
    clean[k] = files[k];
  }
  return clean;
}

function isInlineTextMime(mime: string): boolean {
  return (
    mime === 'text/css' ||
    mime === 'application/javascript' ||
    mime === 'application/json' ||
    mime === 'image/svg+xml' ||
    mime === 'text/plain'
  );
}

const VALID_MODULE_SLOTS = new Set<RonaModuleSlot>([
  'encoding-fix',
  'game-player',
  'lana',
  'media-player',
  'aicore-lab',
  'agent-hub',
  'webui-studio',
  'memory-docs',
  'memory_docs',
  'tag_dict',
  'gallery',
  'model-hub',
  'model_hub',
  'workshop',
  'group_chat',
  'presets',
  'asset_studio',
  'device_sync',
]);

function normalizeManifestMode(manifest: RonaExtensionManifest): RonaModuleMode {
  if (
    manifest.mode === 'slot-override' ||
    manifest.mode === 'workspace-tile' ||
    manifest.mode === 'background'
  ) {
    return manifest.mode;
  }
  if (manifest.slot && VALID_MODULE_SLOTS.has(manifest.slot)) {
    return 'slot-override';
  }
  return 'workspace-tile';
}

function normalizeManifestSlot(manifest: RonaExtensionManifest): RonaModuleSlot | undefined {
  if (manifest.slot && VALID_MODULE_SLOTS.has(manifest.slot)) {
    return manifest.slot;
  }
  return undefined;
}

export async function computeBytesSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  throw new Error('SHA-256 검증을 위한 WebCrypto API를 사용할 수 없습니다.');
}

export async function verifyBytesSha256(
  bytes: Uint8Array,
  expectedSha256?: string
): Promise<{ ok: boolean; expected?: string; actual?: string }> {
  const normalizedExpected = String(expectedSha256 || '').trim().toLowerCase();
  if (!normalizedExpected) return { ok: true };
  if (!/^[0-9a-f]{64}$/.test(normalizedExpected)) {
    return { ok: false, expected: normalizedExpected, actual: '' };
  }
  const actual = await computeBytesSha256Hex(bytes);
  return {
    ok: actual === normalizedExpected,
    expected: normalizedExpected,
    actual,
  };
}

export function resolveModulePackId(moduleId: string): string {
  const clean = slugifyModuleId(moduleId);
  return clean.startsWith('pack-rona-') ? clean : `pack-rona-${clean}`;
}

/**
 * Parses a RONA SDK `.zip` extension (`manifest.json` / `rona.json`, or `index.html` using `window.rona`).
 */
export function detectAndParseRonaExtensionZip(
  rawEntries: Record<string, Uint8Array>,
  fallbackName: string
): ParsedRonaExtensionZip | null {
  const normalized = stripNestedRootPrefix(rawEntries);
  const fileKeys = Object.keys(normalized);
  if (fileKeys.length === 0) return null;

  const manifestKey =
    fileKeys.find((k) => /^manifest\.json$/i.test(k)) ||
    fileKeys.find((k) => /^rona\.json$/i.test(k));

  let manifest: RonaExtensionManifest = { name: fallbackName };
  if (manifestKey) {
    try {
      const parsed = JSON.parse(strFromU8(normalized[manifestKey])) as Partial<RonaExtensionManifest>;
      if (parsed && typeof parsed === 'object') {
        manifest = {
          ...parsed,
          name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : fallbackName,
        };
      }
    } catch {
      // Fall back to default manifest
    }
  }

  const iconKey =
    (manifest.icon &&
      fileKeys.find(
        (k) => k.toLowerCase() === manifest.icon!.replace(/^\.\//, '').toLowerCase()
      )) ||
    fileKeys.find((k) => /^icon\.(png|jpe?g|webp|svg)$/i.test(k));
  const iconDataUrl = iconKey
    ? `data:${guessRonaAssetMime(iconKey)};base64,${bytesToBase64(normalized[iconKey])}`
    : undefined;

  if (typeof manifest.entryUrl === 'string' && /^https?:\/\//i.test(manifest.entryUrl.trim())) {
    const url = manifest.entryUrl.trim();
    return {
      slug: slugifyModuleId(manifest.id || manifest.name || fallbackName),
      manifest,
      entryType: 'url',
      entryPath: manifestKey || 'manifest.json',
      entryUrl: url,
      entryHtml: '',
      files: {},
      iconDataUrl,
      externalAssets: [],
    };
  }

  const preferredEntry = manifest.entry?.replace(/^\.\//, '').toLowerCase();
  const htmlKey =
    (preferredEntry && fileKeys.find((k) => k.toLowerCase() === preferredEntry)) ||
    fileKeys.find((k) => /^index\.html?$/i.test(k)) ||
    fileKeys.find((k) => /\.html?$/i.test(k));

  if (!htmlKey) {
    if (normalizeManifestMode(manifest) === 'background') {
      const jsEntry =
        (preferredEntry && fileKeys.find((k) => k.toLowerCase() === preferredEntry)) ||
        fileKeys.find((k) => /^(index|background|worker|main)\.m?js$/i.test(k));
      if (jsEntry) {
        const inlineFiles: Record<string, RonaBundledTextFile> = {};
        for (const key of fileKeys) {
          const bytes = normalized[key];
          const mime = guessRonaAssetMime(key);
          if (isInlineTextMime(mime) && bytes.byteLength <= MAX_INLINE_TEXT_ASSET_BYTES) {
            inlineFiles[key] = { path: key, mime, content: strFromU8(bytes) };
          }
        }
        return {
          slug: slugifyModuleId(manifest.id || manifest.name || fallbackName),
          manifest,
          entryType: 'html',
          entryPath: 'index.html',
          entryHtml: `<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module" src="./${jsEntry}"></script></body></html>`,
          files: inlineFiles,
          bundledPaths: fileKeys,
          iconDataUrl,
          externalAssets: [],
        };
      }
    }
    return null;
  }
  const entryHtml = strFromU8(normalized[htmlKey]);

  const inlineFiles: Record<string, RonaBundledTextFile> = {};
  const externalAssets: RonaExternalAssetEntry[] = [];

  for (const key of fileKeys) {
    if (key === htmlKey) continue;
    const bytes = normalized[key];
    const mime = guessRonaAssetMime(key);
    if (isInlineTextMime(mime) && bytes.byteLength <= MAX_INLINE_TEXT_ASSET_BYTES) {
      inlineFiles[key] = {
        path: key,
        mime,
        content: strFromU8(bytes),
      };
    } else {
      externalAssets.push({ path: key, mime, bytes });
    }
  }

  return {
    slug: slugifyModuleId(manifest.id || manifest.name || fallbackName),
    manifest,
    entryType: 'html',
    entryPath: htmlKey,
    entryHtml,
    files: inlineFiles,
    bundledPaths: fileKeys,
    iconDataUrl,
    externalAssets,
  };
}

function resolveRelativePath(baseDir: string, rel: string): string {
  const cleaned = rel.split(/[?#]/)[0].replace(/^\.\//, '');
  return normalizeExtensionRelativePath(baseDir ? `${baseDir}/${cleaned}` : cleaned);
}

/**
 * Injects the RONA SDK bootstrap script into `<head>` (or top of HTML) and inlines
 * local stylesheets and scripts for offline sandboxed `srcDoc` execution.
 */
export function buildRonaSandboxedSrcDoc(
  bundle: Pick<RonaExtensionBundle, 'entryPath' | 'entryHtml' | 'files'>,
  bootstrapScript: string
): string {
  const baseDir = bundle.entryPath.includes('/')
    ? bundle.entryPath.slice(0, bundle.entryPath.lastIndexOf('/'))
    : '';
  const files = bundle.files || {};
  const lookup = (ref: string): RonaBundledTextFile | null => {
    if (!ref || /^(https?:|data:|blob:|mailto:|#)/i.test(ref.trim())) return null;
    const resolved = resolveRelativePath(baseDir, ref.trim());
    return files[resolved] || files[normalizeExtensionRelativePath(ref)] || null;
  };

  let out = bundle.entryHtml;

  out = out.replace(/<link\b([^>]*)>/gi, (match, attrs: string) => {
    if (!/\brel=["']stylesheet["']/i.test(attrs)) return match;
    const hrefMatch = /\bhref=["']([^"']+)["']/i.exec(attrs);
    if (!hrefMatch?.[1]) return match;
    const file = lookup(hrefMatch[1]);
    if (!file) return match;
    return `<style>\n${file.content}\n</style>`;
  });

  out = out.replace(
    /<script\b([^>]*)src=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (match, pre: string, src: string, post: string) => {
      const file = lookup(src);
      if (!file) return match;
      const attrs = `${pre} ${post}`
        .replace(/\bcrossorigin(?:=["'][^"']*["'])?/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      const safeCode = file.content.replace(/<\/script>/gi, '<\\/script>');
      return `<script${attrs ? ` ${attrs}` : ''}>\n${safeCode}\n</script>`;
    }
  );

  const safeBootstrap = bootstrapScript.replace(/<\/script>/gi, '<\\/script>');
  const bootstrapTag = `<script data-rona-sdk-bootstrap="1">\n${safeBootstrap}\n</script>`;

  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (m) => `${m}\n${bootstrapTag}`);
  } else if (/<html\b[^>]*>/i.test(out)) {
    out = out.replace(/<html\b[^>]*>/i, (m) => `${m}\n<head>${bootstrapTag}</head>`);
  } else {
    out = `${bootstrapTag}\n${out}`;
  }

  return out;
}

let sharedRonaExtensionsDbPromise: Promise<IDBDatabase> | null = null;

function openRonaExtensionsDb(): Promise<IDBDatabase> {
  if (sharedRonaExtensionsDbPromise) return sharedRonaExtensionsDbPromise;
  const openPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(RONA_EXT_IDB_NAME, RONA_EXT_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BUNDLES)) {
        db.createObjectStore(STORE_BUNDLES, { keyPath: 'packId' });
      }
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        const s = db.createObjectStore(STORE_ASSETS, { keyPath: 'key' });
        s.createIndex('by_pack', 'packId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_KV)) {
        const s = db.createObjectStore(STORE_KV, { keyPath: 'nsKey' });
        s.createIndex('by_ns', 'namespace', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        const s = db.createObjectStore(STORE_BLOBS, { keyPath: 'nsKey' });
        s.createIndex('by_ns', 'namespace', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_MODULE_VERSIONS)) {
        const s = db.createObjectStore(STORE_MODULE_VERSIONS, { keyPath: 'verKey' });
        s.createIndex('by_module', 'moduleId', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        if (sharedRonaExtensionsDbPromise === openPromise) {
          sharedRonaExtensionsDbPromise = null;
        }
        try {
          db.close();
        } catch {
          // Ignore close error
        }
      };
      db.onclose = () => {
        if (sharedRonaExtensionsDbPromise === openPromise) {
          sharedRonaExtensionsDbPromise = null;
        }
      };
      resolve(db);
    };
    req.onerror = () => {
      if (sharedRonaExtensionsDbPromise === openPromise) {
        sharedRonaExtensionsDbPromise = null;
      }
      reject(req.error || new Error('RONA 확장 저장소를 열 수 없습니다.'));
    };
    req.onblocked = () => {
      if (sharedRonaExtensionsDbPromise === openPromise) {
        sharedRonaExtensionsDbPromise = null;
      }
      reject(new Error('RONA 확장 저장소가 다른 탭에서 잠겨 있습니다.'));
    };
  });
  sharedRonaExtensionsDbPromise = openPromise;
  return openPromise;
}

export async function saveRonaExtensionToIdb(bundle: RonaExtensionBundle): Promise<void> {
  const db = await openRonaExtensionsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_BUNDLES, 'readwrite');
    tx.objectStore(STORE_BUNDLES).put(bundle);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('RONA 확장 저장 실패'));
    tx.onabort = () => reject(tx.error || new Error('RONA 확장 저장이 중단되었습니다.'));
  });
}

export async function saveRonaExtensionAssetsToIdb(
  packId: string,
  assets: RonaExternalAssetEntry[]
): Promise<void> {
  const db = await openRonaExtensionsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_ASSETS, 'readwrite');
    const store = tx.objectStore(STORE_ASSETS);
    const idx = store.index('by_pack');
    const cursorReq = idx.openCursor(IDBKeyRange.only(packId));
    cursorReq.onsuccess = () => {
      const cur = cursorReq.result;
      if (cur) {
        cur.delete();
        cur.continue();
        return;
      }
      const now = new Date().toISOString();
      for (const asset of assets) {
        const normPath = normalizeExtensionRelativePath(asset.path);
        store.put({
          key: `${packId}::${normPath}`,
          packId,
          path: normPath,
          mime: asset.mime,
          bytes: asset.bytes,
          updatedAt: now,
        } satisfies RonaAssetRecord);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('RONA 확장 에셋 저장 실패'));
  });
}

export async function loadRonaExtensionFromIdb(
  packId: string
): Promise<RonaExtensionBundle | null> {
  const db = await openRonaExtensionsDb();
  const found = await new Promise<RonaExtensionBundle | null>((resolve, reject) => {
    const tx = db.transaction(STORE_BUNDLES, 'readonly');
    const req = tx.objectStore(STORE_BUNDLES).get(packId);
    req.onsuccess = () => resolve((req.result as RonaExtensionBundle) || null);
    req.onerror = () => reject(req.error || new Error('RONA 확장 읽기 실패'));
  });
  if (found) return found;

  // Fallback on Android: hydrate directly from `rona_vault/modules/{moduleId}/{activeVersion}/`
  const rec = getInstalledRonaModules().find((m) => m.packId === packId);
  if (rec && isNativeAndroidApp()) {
    try {
      const nativeBundle = await KoraOnDevice.readRonaVaultModuleBundle({
        moduleId: rec.moduleId,
        version: rec.activeVersion,
      });
      if (nativeBundle?.ok && nativeBundle.entryHtml) {
        const manifest = JSON.parse(nativeBundle.manifestJson || '{}') as RonaExtensionManifest;
        const hydrated: RonaExtensionBundle = {
          packId,
          slug: rec.moduleId,
          manifest,
          entryType: 'html',
          entryPath: nativeBundle.entryPath || 'index.html',
          entryHtml: nativeBundle.entryHtml,
          files: nativeBundle.files || {},
          bundledPaths: nativeBundle.bundledPaths || Object.keys(nativeBundle.files || {}),
          iconDataUrl: nativeBundle.iconDataUrl,
          updatedAt: new Date().toISOString(),
        };
        await saveRonaExtensionToIdb(hydrated).catch(() => undefined);
        return hydrated;
      }
    } catch {
      // Return null so slot-override immediately falls back to built-in view
    }
  }
  return null;
}

export async function loadRonaExtensionAssetFromIdb(
  packId: string,
  relPath: string
): Promise<{ mime: string; bytes: Uint8Array } | null> {
  const norm = normalizeExtensionRelativePath(relPath);
  if (!norm) return null;
  const db = await openRonaExtensionsDb();
  return new Promise<{ mime: string; bytes: Uint8Array } | null>((resolve, reject) => {
    const tx = db.transaction(STORE_ASSETS, 'readonly');
    const req = tx.objectStore(STORE_ASSETS).get(`${packId}::${norm}`);
    req.onsuccess = () => {
      const rec = req.result as RonaAssetRecord | undefined;
      resolve(rec ? { mime: rec.mime, bytes: rec.bytes } : null);
    };
    req.onerror = () => reject(req.error || new Error('RONA 확장 에셋 읽기 실패'));
  });
}

export async function deleteRonaExtensionData(packId: string): Promise<void> {
  const db = await openRonaExtensionsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_BUNDLES, STORE_ASSETS, STORE_KV, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_BUNDLES).delete(packId);

    const assetCursor = tx.objectStore(STORE_ASSETS).index('by_pack').openCursor(IDBKeyRange.only(packId));
    assetCursor.onsuccess = () => {
      const cur = assetCursor.result;
      if (cur) {
        cur.delete();
        cur.continue();
      }
    };

    const appNs = `app:${packId}`;
    for (const storeName of [STORE_KV, STORE_BLOBS] as const) {
      const nsCursor = tx.objectStore(storeName).index('by_ns').openCursor(IDBKeyRange.only(appNs));
      nsCursor.onsuccess = () => {
        const cur = nsCursor.result;
        if (cur) {
          cur.delete();
          cur.continue();
        }
      };
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('RONA 확장 삭제 실패'));
  });
}

async function saveModuleVersionBundleToIdb(
  moduleId: string,
  version: string,
  bundle: RonaExtensionBundle,
  keepVersions: string[]
): Promise<void> {
  const db = await openRonaExtensionsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_MODULE_VERSIONS, 'readwrite');
    const store = tx.objectStore(STORE_MODULE_VERSIONS);
    store.put({
      verKey: `${moduleId}::${version}`,
      moduleId,
      version,
      bundle,
      installedAt: new Date().toISOString(),
    } satisfies RonaModuleVersionBundleRecord);

    if (keepVersions.length > 0) {
      const keepSet = new Set(keepVersions);
      const curReq = store.index('by_module').openCursor(IDBKeyRange.only(moduleId));
      curReq.onsuccess = () => {
        const cur = curReq.result;
        if (cur) {
          const val = cur.value as RonaModuleVersionBundleRecord;
          if (!keepSet.has(val.version)) {
            cur.delete();
          }
          cur.continue();
        }
      };
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('모듈 버전 저장 실패'));
  });
}

async function loadModuleVersionBundleFromIdb(
  moduleId: string,
  version: string
): Promise<RonaExtensionBundle | null> {
  const db = await openRonaExtensionsDb();
  return new Promise<RonaExtensionBundle | null>((resolve, reject) => {
    const tx = db.transaction(STORE_MODULE_VERSIONS, 'readonly');
    const req = tx.objectStore(STORE_MODULE_VERSIONS).get(`${moduleId}::${version}`);
    req.onsuccess = () => {
      const rec = req.result as RonaModuleVersionBundleRecord | undefined;
      resolve(rec ? rec.bundle : null);
    };
    req.onerror = () => reject(req.error || new Error('모듈 버전 읽기 실패'));
  });
}

async function deleteAllModuleVersionBundlesFromIdb(moduleId: string): Promise<void> {
  const db = await openRonaExtensionsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_MODULE_VERSIONS, 'readwrite');
    const curReq = tx
      .objectStore(STORE_MODULE_VERSIONS)
      .index('by_module')
      .openCursor(IDBKeyRange.only(moduleId));
    curReq.onsuccess = () => {
      const cur = curReq.result;
      if (cur) {
        cur.delete();
        cur.continue();
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('모듈 버전 전체 삭제 실패'));
  });
}

// ==================== Universal Module Registry & OTA Lifecycle ====================

type ModulesListener = (modules: RonaInstalledModuleRecord[]) => void;
const modulesListeners = new Set<ModulesListener>();
let cachedModulesRegistry: RonaInstalledModuleRecord[] | null = null;

function readUserRemovedModulesFromStorage(): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(USER_REMOVED_MODULES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const unique = new Set<string>();
    for (const item of parsed) {
      if (typeof item === 'string' && item.trim()) {
        unique.add(slugifyModuleId(item));
      }
    }
    return Array.from(unique);
  } catch {
    return [];
  }
}

function writeUserRemovedModulesToStorage(ids: string[]): string[] {
  const unique = Array.from(
    new Set(
      ids
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .map((id) => slugifyModuleId(id))
    )
  );
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(USER_REMOVED_MODULES_STORAGE_KEY, JSON.stringify(unique));
    }
  } catch {
    // Ignore storage quota limits
  }
  return unique;
}

/**
 * 사용자가 앱 관리 → 모듈에서 직접 [제거]한 모듈 ID 목록(기기별 로컬 영구 제외 목록).
 * 번들 모듈 자동 설치·복구 로직은 이 목록에 포함된 모듈을 자동으로 다시 설치하지 않으며,
 * 기기별 독립 설정이므로 RONA Sync 동기화 대상에서 제외됩니다.
 */
export function getUserRemovedRonaModules(): string[] {
  return readUserRemovedModulesFromStorage();
}

export function isRonaModuleUserRemoved(moduleId: string): boolean {
  const cleanId = slugifyModuleId(moduleId);
  if (!cleanId) return false;
  return readUserRemovedModulesFromStorage().includes(cleanId);
}

export function markRonaModuleUserRemoved(moduleId: string): string[] {
  const cleanId = slugifyModuleId(moduleId);
  const current = readUserRemovedModulesFromStorage();
  if (!cleanId || current.includes(cleanId)) return current;
  return writeUserRemovedModulesToStorage([...current, cleanId]);
}

export function clearRonaModuleUserRemoved(moduleId: string): string[] {
  const cleanId = slugifyModuleId(moduleId);
  const current = readUserRemovedModulesFromStorage();
  if (!cleanId || !current.includes(cleanId)) return current;
  return writeUserRemovedModulesToStorage(current.filter((id) => id !== cleanId));
}

function readRegistryFromLocalStorage(): RonaInstalledModuleRecord[] {
  try {
    const raw = localStorage.getItem(MODULES_REGISTRY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RonaInstalledModuleRecord =>
          Boolean(item && typeof item === 'object' && typeof item.moduleId === 'string')
      )
      .map((item) => {
        if (item.tagline?.trim()) return item;
        const activeVer = item.versions?.find((v) => v.version === item.activeVersion);
        const manifestTagline = activeVer?.manifest?.tagline?.trim();
        return manifestTagline ? { ...item, tagline: manifestTagline } : item;
      });
  } catch {
    return [];
  }
}

function writeRegistryToLocalStorage(list: RonaInstalledModuleRecord[]): void {
  cachedModulesRegistry = list;
  try {
    localStorage.setItem(MODULES_REGISTRY_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore quota limits
  }
  for (const fn of modulesListeners) {
    try {
      fn(list);
    } catch {
      // Ignore listener errors
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('rona:modules-changed', { detail: list }));
  }
}

export function getInstalledRonaModules(): RonaInstalledModuleRecord[] {
  if (!cachedModulesRegistry) {
    cachedModulesRegistry = readRegistryFromLocalStorage();
  }
  return cachedModulesRegistry;
}

export function subscribeRonaModules(listener: ModulesListener): () => void {
  modulesListeners.add(listener);
  return () => {
    modulesListeners.delete(listener);
  };
}

export function getActiveSlotOverrideModule(
  slot: RonaModuleSlot
): RonaInstalledModuleRecord | null {
  const all = getInstalledRonaModules();
  const matches = all.filter(
    (m) =>
      m.mode === 'slot-override' &&
      (m.slot === slot ||
        (slot === 'model_hub' && m.slot === 'model-hub') ||
        (slot === 'model-hub' && m.slot === 'model_hub')) &&
      m.enabled &&
      Boolean(m.activeVersion) &&
      isBridgeVersionCompatible(m.minBridgeVersion)
  );
  if (matches.length === 0) return null;
  matches.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  return matches[0];
}

export function isSlotModuleInstalledAndEnabled(slot: RonaModuleSlot): boolean {
  return Boolean(getActiveSlotOverrideModule(slot));
}

export function assertSlotModuleInstalled(slot: RonaModuleSlot, label: string): void {
  if (!isSlotModuleInstalledAndEnabled(slot)) {
    throw new Error(`${label} 모듈이 설치되어 있지 않습니다. 앱 관리에서 먼저 설치해 주세요.`);
  }
}

export function getEnabledBackgroundModules(): RonaInstalledModuleRecord[] {
  return getInstalledRonaModules().filter(
    (m) =>
      m.mode === 'background' &&
      m.enabled &&
      Boolean(m.activeVersion) &&
      isBridgeVersionCompatible(m.minBridgeVersion)
  );
}

export function setRonaModuleEnabled(
  moduleId: string,
  enabled: boolean
): RonaInstalledModuleRecord | null {
  const cleanId = slugifyModuleId(moduleId);
  const current = getInstalledRonaModules();
  let updated: RonaInstalledModuleRecord | null = null;
  const next = current.map((item) => {
    if (item.moduleId !== cleanId) return item;
    updated = {
      ...item,
      enabled,
      updatedAt: new Date().toISOString(),
    };
    return updated;
  });
  if (updated) {
    writeRegistryToLocalStorage(next);
  }
  return updated;
}

function upsertModuleRecord(
  manifest: RonaExtensionManifest,
  moduleId: string,
  version: string,
  opts: {
    iconDataUrl?: string;
    vaultPath?: string;
    repo?: string;
    keepVersionNames?: string[];
  }
): RonaInstalledModuleRecord {
  const current = getInstalledRonaModules();
  const existing = current.find((m) => m.moduleId === moduleId);
  const now = new Date().toISOString();
  const packId = existing?.packId || resolveModulePackId(moduleId);
  const mode = normalizeManifestMode(manifest);
  const slot = normalizeManifestSlot(manifest);

  const newVerEntry: RonaInstalledModuleVersion = {
    version,
    installedAt: now,
    vaultPath: opts.vaultPath,
    manifest,
  };

  const prevVers = (existing?.versions || []).filter((v) => v.version !== version);
  let mergedVers = [newVerEntry, ...prevVers];
  if (opts.keepVersionNames && opts.keepVersionNames.length >= 2) {
    const allowed = new Set(opts.keepVersionNames);
    allowed.add(version);
    mergedVers = mergedVers.filter((v) => allowed.has(v.version));
  }
  mergedVers = mergedVers.slice(0, MAX_RETAINED_MODULE_VERSIONS);

  const record: RonaInstalledModuleRecord = {
    moduleId,
    packId,
    name: manifest.name || existing?.name || moduleId,
    tagline: manifest.tagline?.trim() || existing?.tagline,
    description: manifest.description || manifest.tagline || existing?.description,
    icon: manifest.icon || existing?.icon,
    accent: manifest.accent || existing?.accent,
    iconDataUrl: opts.iconDataUrl ?? existing?.iconDataUrl,
    mode,
    slot,
    repo: manifest.repo || opts.repo || existing?.repo,
    minBridgeVersion: manifest.minBridgeVersion || existing?.minBridgeVersion,
    activeVersion: version,
    enabled: true,
    versions: mergedVers,
    updatedAt: now,
  };

  // If this is a slot-override module, disable any other module overriding the same slot
  const next = current
    .filter((m) => m.moduleId !== moduleId)
    .map((m) =>
      mode === 'slot-override' && slot && m.mode === 'slot-override' && m.slot === slot
        ? { ...m, enabled: false }
        : m
    );
  next.unshift(record);
  writeRegistryToLocalStorage(next);
  return record;
}

/**
 * Installs a RONA module `.zip` from raw bytes (manual `.zip` import or web OTA fetch),
 * extracting into `rona_vault/modules/{moduleId}/{version}/` on Android and keeping >= 2 versions.
 */
export async function installRonaModuleFromZipBytes(
  zipBytes: Uint8Array,
  fallbackName: string,
  opts?: { repo?: string; preserveUserRemoved?: boolean }
): Promise<RonaInstalledModuleRecord> {
  const rawEntries = unzipSync(zipBytes);
  const parsed = detectAndParseRonaExtensionZip(rawEntries, fallbackName);
  if (!parsed) {
    throw new Error('유효한 RONA 모듈 ZIP(manifest.json + index.html)이 아닙니다.');
  }

  const moduleId = slugifyModuleId(parsed.manifest.id || parsed.slug || fallbackName);
  const version = cleanSemver(parsed.manifest.version || '1.0.0');
  const manifest: RonaExtensionManifest = {
    ...parsed.manifest,
    id: moduleId,
    version,
  };

  if (!isBridgeVersionCompatible(manifest.minBridgeVersion)) {
    throw new Error(
      `이 모듈은 RONA 브릿지 v${manifest.minBridgeVersion} 이상이 필요합니다 (현재 v${RONA_BRIDGE_VERSION}).`
    );
  }

  let vaultPath: string | undefined;
  let keepVersionNames: string[] | undefined;

  if (isNativeAndroidApp()) {
    const CHUNK_THRESHOLD_BYTES = 256 * 1024;
    const CHUNK_SLICE_BYTES = 512 * 1024;
    let nativeRes: Awaited<ReturnType<typeof KoraOnDevice.installRonaModuleZip>> | null = null;

    if (
      zipBytes.byteLength > CHUNK_THRESHOLD_BYTES &&
      typeof KoraOnDevice.beginRonaModuleZipUpload === 'function' &&
      typeof KoraOnDevice.appendRonaModuleZipChunk === 'function'
    ) {
      let uploadId = '';
      try {
        const started = await KoraOnDevice.beginRonaModuleZipUpload();
        if (started?.ok && started.uploadId) {
          uploadId = started.uploadId;
          for (let offset = 0; offset < zipBytes.byteLength; offset += CHUNK_SLICE_BYTES) {
            const slice = zipBytes.subarray(
              offset,
              Math.min(offset + CHUNK_SLICE_BYTES, zipBytes.byteLength)
            );
            await KoraOnDevice.appendRonaModuleZipChunk({
              uploadId,
              chunkBase64: bytesToBase64(slice),
            });
          }
          nativeRes = await KoraOnDevice.installRonaModuleZip({
            uploadId,
            moduleId,
            expectedVersion: version,
            keepVersions: MAX_RETAINED_MODULE_VERSIONS,
          });
          uploadId = '';
        }
      } catch {
        if (uploadId && typeof KoraOnDevice.abortRonaModuleZipUpload === 'function') {
          await KoraOnDevice.abortRonaModuleZipUpload({ uploadId }).catch(() => undefined);
        }
        nativeRes = null;
      }
    }

    if (!nativeRes) {
      nativeRes = await KoraOnDevice.installRonaModuleZip({
        zipBase64: bytesToBase64(zipBytes),
        moduleId,
        expectedVersion: version,
        keepVersions: MAX_RETAINED_MODULE_VERSIONS,
      });
    }
    vaultPath = nativeRes.vaultPath;
    keepVersionNames = nativeRes.installedVersions;
  }

  const packId = resolveModulePackId(moduleId);
  const { externalAssets, ...bundleWithoutExternal } = parsed;
  const bundle: RonaExtensionBundle = {
    ...bundleWithoutExternal,
    slug: moduleId,
    manifest,
    packId,
    updatedAt: new Date().toISOString(),
  };

  await saveRonaExtensionToIdb(bundle);
  await saveRonaExtensionAssetsToIdb(packId, externalAssets);

  const record = upsertModuleRecord(manifest, moduleId, version, {
    iconDataUrl: parsed.iconDataUrl,
    vaultPath,
    repo: opts?.repo,
    keepVersionNames,
  });

  await saveModuleVersionBundleToIdb(
    moduleId,
    version,
    bundle,
    record.versions.map((v) => v.version)
  );

  if (!opts?.preserveUserRemoved) {
    clearRonaModuleUserRemoved(moduleId);
  }

  // Auto-detect korean-tags.csv inside tag-dict ZIP and hydrate host IndexedDB immediately
  const tagCsvKey = Object.keys(rawEntries).find((k) => /(^|\/)korean-tags\.csv$/i.test(k));
  if (tagCsvKey && rawEntries[tagCsvKey]?.byteLength) {
    try {
      const csvText = strFromU8(rawEntries[tagCsvKey]);
      if (csvText.trim().length > 0) {
        await importKoreanTagDictionaryCsv(csvText, {
          sourceVersion: version,
          fileName: 'korean-tags.csv',
        });
      }
    } catch {
      // Non-fatal: mini-app can retry on first launch
    }
  }

  return record;
}

/**
 * Downloads and installs a RONA module `.zip` directly from an OTA catalog entry or GitHub Release URL.
 */
export async function installRonaModuleFromOta(
  entry: RonaOtaModuleCatalogEntry,
  onStep?: (msg: string) => void
): Promise<RonaInstalledModuleRecord> {
  const report = onStep || (() => undefined);
  let resolvedDownloadUrl = (entry.downloadUrl || '').trim();
  if (!isTrustedModuleOtaUrl(resolvedDownloadUrl)) {
    const repoSlug = normalizeRepoSlug(entry.repo);
    const targetVer = cleanSemver(entry.latestVersion || '');
    if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repoSlug)) {
      const candidateEndpoints = targetVer
        ? [
            `https://api.github.com/repos/${repoSlug}/releases/tags/v${targetVer}`,
            `https://api.github.com/repos/${repoSlug}/releases/latest`,
          ]
        : [`https://api.github.com/repos/${repoSlug}/releases/latest`];
      for (const apiUrl of candidateEndpoints) {
        const rel = await fetchJsonWithTimeout<{
          tag_name?: string;
          assets?: Array<{ name?: string; browser_download_url?: string }>;
        }>(apiUrl, 6000);
        const matched = pickMatchingReleaseZipAsset(
          rel?.assets,
          rel?.tag_name || targetVer,
          entry.id
        );
        if (matched?.browser_download_url) {
          resolvedDownloadUrl = matched.browser_download_url;
          break;
        }
      }
    }
  }
  if (!isTrustedModuleOtaUrl(resolvedDownloadUrl)) {
    throw new Error('신뢰된 GitHub HTTPS 모듈 다운로드 URL이 아닙니다.');
  }
  if (!isBridgeVersionCompatible(entry.minBridgeVersion)) {
    throw new Error(
      `${entry.name} 모듈은 RONA 브릿지 v${entry.minBridgeVersion} 이상이 필요합니다 (현재 v${RONA_BRIDGE_VERSION}).`
    );
  }

  report(`${entry.name} (v${cleanSemver(entry.latestVersion)}) 다운로드 및 설치 중...`);

  if (isNativeAndroidApp()) {
    const expectedSha = String(entry.sha256 || '').trim().toLowerCase();
    const res = await KoraOnDevice.installRonaModuleZip({
      zipUrl: resolvedDownloadUrl,
      moduleId: entry.id,
      expectedVersion: cleanSemver(entry.latestVersion),
      ...(expectedSha ? { expectedSha256: expectedSha } : {}),
      keepVersions: MAX_RETAINED_MODULE_VERSIONS,
    } as Parameters<typeof KoraOnDevice.installRonaModuleZip>[0]);
    const parsedManifest = JSON.parse(res.manifestJson || '{}') as Partial<RonaExtensionManifest>;
    const moduleId = slugifyModuleId(res.moduleId || entry.id);
    const version = cleanSemver(res.version || entry.latestVersion);
    const manifest: RonaExtensionManifest = {
      ...parsedManifest,
      id: moduleId,
      name: parsedManifest.name || entry.name,
      version,
      tagline: parsedManifest.tagline?.trim() || entry.tagline?.trim() || undefined,
      description: parsedManifest.description || entry.description,
      mode: parsedManifest.mode || entry.mode,
      slot: (parsedManifest.slot || entry.slot || undefined) as RonaModuleSlot | undefined,
      category: parsedManifest.category || entry.category,
      sizeBytes: parsedManifest.sizeBytes ?? entry.sizeBytes,
      sha256: parsedManifest.sha256 || entry.sha256,
      repo: parsedManifest.repo || entry.repo,
      minBridgeVersion: parsedManifest.minBridgeVersion || entry.minBridgeVersion,
    };

    const packId = resolveModulePackId(moduleId);
    const bundle: RonaExtensionBundle = {
      packId,
      slug: moduleId,
      manifest,
      entryType: 'html',
      entryPath: res.entryPath || 'index.html',
      entryHtml: res.entryHtml,
      files: res.files || {},
      bundledPaths: res.bundledPaths || Object.keys(res.files || {}),
      iconDataUrl: res.iconDataUrl,
      updatedAt: new Date().toISOString(),
    };

    await saveRonaExtensionToIdb(bundle);
    const record = upsertModuleRecord(manifest, moduleId, version, {
      iconDataUrl: res.iconDataUrl,
      vaultPath: res.vaultPath,
      repo: entry.repo,
      keepVersionNames: res.installedVersions,
    });
    await saveModuleVersionBundleToIdb(
      moduleId,
      version,
      bundle,
      record.versions.map((v) => v.version)
    );
    clearRonaModuleUserRemoved(moduleId);

    // Auto-detect korean-tags.csv extracted into Android vault and hydrate host IndexedDB
    const tagRelPath = (bundle.bundledPaths || []).find((p) => /(^|\/)korean-tags\.csv$/i.test(p));
    if (tagRelPath) {
      try {
        let csvText = bundle.files?.[tagRelPath]?.content || '';
        if (!csvText && res.vaultPath) {
          const fileUrl = Capacitor.convertFileSrc(`${res.vaultPath}/${tagRelPath}`);
          const resp = await fetch(fileUrl);
          if (resp.ok) {
            csvText = await resp.text();
          }
        }
        if (csvText.trim().length > 0) {
          const saved = await importKoreanTagDictionaryCsv(csvText, {
            sourceVersion: version,
            fileName: 'korean-tags.csv',
          });
          try {
            localStorage.setItem(
              'rona_data_tags_kr_installed_v1',
              JSON.stringify({
                id: 'rona-data-tags-kr',
                name: '한국어 태그 사전',
                installed: true,
                version,
                count: saved?.count || 0,
                fileName: 'korean-tags.csv',
                updatedAt: new Date().toISOString(),
              })
            );
          } catch {
            // ignore storage quota
          }
        }
      } catch {
        // Non-fatal: fallback companion download below
      }
    }

    await installCompanionOtaPackages(entry, manifest, Boolean(tagRelPath), report);
    return record;
  }

  // Web / Desktop runtime: Electron Desktop에서는 desktop:http-fetch IPC를 최우선 사용해 CORS를 우회하고,
  // 실패 시 직접 fetch → 개발 프록시 → 내장 번들 zip 순으로 폴백합니다.
  let zipBytes: Uint8Array | null = null;
  const desktopBridge = getDesktopBridge();
  if (desktopBridge?.httpFetch) {
    try {
      const ipcRes = await desktopBridge.httpFetch({
        url: resolvedDownloadUrl,
        method: 'GET',
        expectBinary: true,
        timeoutMs: 60000,
      });
      if (ipcRes.ok && ipcRes.base64) {
        zipBytes = base64ToBytes(ipcRes.base64);
      }
    } catch {
      // 다음 경로로 폴백
    }
  }
  if (!zipBytes) {
    try {
      const resp = await fetch(resolvedDownloadUrl);
      if (resp.ok) {
        zipBytes = new Uint8Array(await resp.arrayBuffer());
      }
    } catch {
      // GitHub release 302 redirect may block browser CORS in web preview
    }
  }
  if (!zipBytes) {
    try {
      const proxyResp = await fetch(
        `/api/ota-module-zip?url=${encodeURIComponent(resolvedDownloadUrl)}`
      );
      if (proxyResp.ok) {
        zipBytes = new Uint8Array(await proxyResp.arrayBuffer());
      }
    } catch {
      // 로컬 번들 폴백 시도
    }
  }
  if (!zipBytes && desktopBridge) {
    const localZipResp = await fetch(`/desktop-modules/${slugifyModuleId(entry.id)}.zip`, {
      cache: 'no-store',
    });
    if (localZipResp.ok) {
      zipBytes = new Uint8Array(await localZipResp.arrayBuffer());
    }
  }
  if (!zipBytes) {
    throw new Error(`미니앱 다운로드 실패 (${entry.name})`);
  }
  if (entry.sha256 && String(entry.sha256).trim()) {
    const check = await verifyBytesSha256(zipBytes, entry.sha256);
    if (!check.ok) {
      throw new Error(
        `미니앱 무결성(SHA-256) 검증에 실패했습니다 (${entry.name}). 기대값: ${(check.expected || '').slice(0, 12)}, 실제값: ${(check.actual || '').slice(0, 12)}`
      );
    }
  }
  const installed = await installRonaModuleFromZipBytes(zipBytes, entry.name, { repo: entry.repo });
  clearRonaModuleUserRemoved(entry.id);
  clearRonaModuleUserRemoved(installed.moduleId);
  const activeManifest =
    installed.versions.find((v) => v.version === installed.activeVersion)?.manifest || undefined;
  const tagAlreadyBundled = Boolean(
    activeManifest?.slot === 'tag_dict' && localStorage.getItem('rona_data_tags_kr_installed_v1')
  );
  await installCompanionOtaPackages(entry, activeManifest, tagAlreadyBundled, report);
  return installed;
}

/**
 * Installs any companion backend/engine/data OTA packages alongside a separated module's frontend UI
 * in a single unified `[설치]`/`[업데이트]` transaction.
 */
async function installCompanionOtaPackages(
  entry: RonaOtaModuleCatalogEntry,
  manifest: RonaExtensionManifest | undefined,
  tagCsvAlreadyHydrated: boolean,
  report: (msg: string) => void
): Promise<void> {
  const slot = manifest?.slot || entry.slot;
  const cleanId = slugifyModuleId(entry.id);
  const companions = [
    ...(Array.isArray(entry.companionPackages) ? entry.companionPackages : []),
    ...(Array.isArray(manifest?.companionPackages) ? manifest.companionPackages : []),
  ];

  // Unified frontend + data OTA for Korean Tag Dictionary (`rona-mod-tag-dict` + `rona-data-tags-kr`)
  const needsTagDataCompanion =
    (cleanId === 'rona-mod-tag-dict' ||
      slot === 'tag_dict' ||
      companions.some((c) => c.kind === 'tag_data')) &&
    !tagCsvAlreadyHydrated;

  if (needsTagDataCompanion) {
    try {
      report('한국어 태그 사전 데이터 패키지 통합 설치 중...');
      const { installOrUpdateTagDataPackage } = await import('../utils/componentUpdater');
      await installOrUpdateTagDataPackage();
    } catch {
      // Keep UI installed even if external CSV mirror is temporarily unreachable
    }
  }

  // Generic companion ZIP packages declared in catalog/manifest (e.g. backend/engine/data bundle)
  for (const comp of companions) {
    if (!comp || comp.kind === 'tag_data') continue;
    const url = (comp.downloadUrl || '').trim();
    if (!url || !isTrustedModuleOtaUrl(url)) continue;
    try {
      report(`${comp.label || comp.id || '동반 패키지'} 통합 설치 중...`);
      if (isNativeAndroidApp() && comp.id) {
        await KoraOnDevice.installRonaModuleZip({
          zipUrl: url,
          moduleId: slugifyModuleId(comp.id),
          expectedVersion: cleanSemver(comp.version || entry.latestVersion),
          keepVersions: MAX_RETAINED_MODULE_VERSIONS,
        });
      }
    } catch {
      // Non-fatal: primary module stays usable
    }
  }
}

/**
 * 1-tap rollback to the previous retained version (`rona_vault/modules/{moduleId}/{prevVersion}/` or IDB).
 */
export async function rollbackRonaModuleVersion(
  moduleId: string,
  targetVersion?: string
): Promise<RonaInstalledModuleRecord> {
  const cleanId = slugifyModuleId(moduleId);
  const current = getInstalledRonaModules();
  const existing = current.find((m) => m.moduleId === cleanId);
  if (!existing) {
    throw new Error('설치된 모듈을 찾을 수 없습니다.');
  }

  const candidateVer =
    targetVersion ||
    existing.versions.find((v) => v.version !== existing.activeVersion)?.version;
  if (!candidateVer) {
    throw new Error('되돌릴 이전 버전이 보관되어 있지 않습니다.');
  }

  let restoredBundle: RonaExtensionBundle | null = null;

  if (isNativeAndroidApp()) {
    try {
      const res = await KoraOnDevice.readRonaVaultModuleBundle({
        moduleId: cleanId,
        version: candidateVer,
      });
      if (res?.ok && res.entryHtml) {
        const manifest = JSON.parse(res.manifestJson || '{}') as RonaExtensionManifest;
        restoredBundle = {
          packId: existing.packId,
          slug: cleanId,
          manifest: {
            ...manifest,
            id: cleanId,
            version: candidateVer,
          },
          entryType: 'html',
          entryPath: res.entryPath || 'index.html',
          entryHtml: res.entryHtml,
          files: res.files || {},
          bundledPaths: res.bundledPaths || Object.keys(res.files || {}),
          iconDataUrl: res.iconDataUrl ?? existing.iconDataUrl,
          updatedAt: new Date().toISOString(),
        };
      }
    } catch {
      // Fall back to IDB version mirror
    }
  }

  if (!restoredBundle) {
    restoredBundle = await loadModuleVersionBundleFromIdb(cleanId, candidateVer);
  }
  if (!restoredBundle) {
    throw new Error(`보관된 v${candidateVer} 번들을 찾을 수 없습니다.`);
  }

  await saveRonaExtensionToIdb({
    ...restoredBundle,
    packId: existing.packId,
    updatedAt: new Date().toISOString(),
  });

  const targetMeta = existing.versions.find((v) => v.version === candidateVer);
  const updatedRecord: RonaInstalledModuleRecord = {
    ...existing,
    activeVersion: candidateVer,
    enabled: true,
    name: restoredBundle.manifest.name || existing.name,
    tagline:
      restoredBundle.manifest.tagline?.trim() ||
      targetMeta?.manifest?.tagline?.trim() ||
      existing.tagline,
    description:
      restoredBundle.manifest.description ||
      restoredBundle.manifest.tagline ||
      existing.description,
    minBridgeVersion:
      restoredBundle.manifest.minBridgeVersion ||
      targetMeta?.manifest?.minBridgeVersion ||
      existing.minBridgeVersion,
    updatedAt: new Date().toISOString(),
  };

  const next = current.map((m) => (m.moduleId === cleanId ? updatedRecord : m));
  writeRegistryToLocalStorage(next);
  return updatedRecord;
}

export async function uninstallRonaModule(moduleId: string): Promise<void> {
  const cleanId = slugifyModuleId(moduleId);
  const current = getInstalledRonaModules();
  const existing = current.find((m) => m.moduleId === cleanId);
  const packId = existing?.packId || resolveModulePackId(cleanId);

  if (isNativeAndroidApp()) {
    await KoraOnDevice.deleteRonaVaultModule({ moduleId: cleanId }).catch(() => undefined);
  }
  await deleteRonaExtensionData(packId).catch(() => undefined);
  await deleteAllModuleVersionBundlesFromIdb(cleanId).catch(() => undefined);

  // Reclaim ~27.5MB base Korean tag dictionary cache & metadata when tag-dict mini-app is removed
  if (cleanId === 'rona-mod-tag-dict' || existing?.slot === 'tag_dict') {
    await clearKoreanTagBaseDictionary().catch(() => undefined);
    try {
      localStorage.removeItem('rona_data_tags_kr_installed_v1');
    } catch {
      // ignore
    }
  }

  const next = current.filter((m) => m.moduleId !== cleanId);
  markRonaModuleUserRemoved(cleanId);
  writeRegistryToLocalStorage(next);
}

/**
 * Reconciles `rona_vault/modules/{moduleId}/{version}/` on Android startup so modules persisted
 * in the private vault remain available even across WebView storage clears.
 */
export async function syncRonaModulesFromNativeVault(): Promise<RonaInstalledModuleRecord[]> {
  if (!isNativeAndroidApp()) return getInstalledRonaModules();
  try {
    const res = await KoraOnDevice.listRonaVaultModules();
    if (!res?.ok || !Array.isArray(res.modules) || res.modules.length === 0) {
      return getInstalledRonaModules();
    }
    const current = [...getInstalledRonaModules()];
    let changed = false;

    for (const nativeMod of res.modules) {
      const moduleId = slugifyModuleId(nativeMod.moduleId);
      if (!moduleId || !Array.isArray(nativeMod.versions) || nativeMod.versions.length === 0) {
        continue;
      }
      if (isRonaModuleUserRemoved(moduleId)) {
        continue;
      }
      const parsedVersions: RonaInstalledModuleVersion[] = nativeMod.versions.map((v) => {
        let manifest: RonaExtensionManifest = { name: moduleId, version: v.version };
        try {
          const m = JSON.parse(v.manifestJson || '{}') as Partial<RonaExtensionManifest>;
          if (m && typeof m === 'object') {
            manifest = {
              ...m,
              id: moduleId,
              name: m.name || moduleId,
              version: cleanSemver(m.version || v.version),
            };
          }
        } catch {
          // Use fallback
        }
        return {
          version: cleanSemver(v.version),
          installedAt: new Date(v.installedAtMs || Date.now()).toISOString(),
          vaultPath: v.vaultPath,
          manifest,
        };
      });

      const idx = current.findIndex((m) => m.moduleId === moduleId);
      if (idx < 0) {
        const latest = parsedVersions[0];
        const mf = latest.manifest;
        current.push({
          moduleId,
          packId: resolveModulePackId(moduleId),
          name: mf.name || moduleId,
          tagline: mf.tagline?.trim() || undefined,
          description: mf.description || mf.tagline,
          icon: mf.icon,
          accent: mf.accent,
          mode: normalizeManifestMode(mf),
          slot: normalizeManifestSlot(mf),
          repo: mf.repo,
          minBridgeVersion: mf.minBridgeVersion,
          activeVersion: latest.version,
          enabled: true,
          versions: parsedVersions.slice(0, MAX_RETAINED_MODULE_VERSIONS),
          updatedAt: latest.installedAt,
        });
        changed = true;
      } else {
        const curRec = current[idx];
        const validActive = parsedVersions.some((v) => v.version === curRec.activeVersion)
          ? curRec.activeVersion
          : parsedVersions[0].version;
        const activeManifest = parsedVersions.find((v) => v.version === validActive)?.manifest;
        const nextTagline = activeManifest?.tagline?.trim() || curRec.tagline;
        if (
          curRec.versions.length !== parsedVersions.length ||
          curRec.activeVersion !== validActive ||
          curRec.tagline !== nextTagline
        ) {
          current[idx] = {
            ...curRec,
            tagline: nextTagline,
            activeVersion: validActive,
            versions: parsedVersions.slice(0, MAX_RETAINED_MODULE_VERSIONS),
          };
          changed = true;
        }
      }
    }

    if (changed) {
      writeRegistryToLocalStorage(current);
    }
    return current;
  } catch {
    return getInstalledRonaModules();
  }
}

export function loadCachedOtaModuleCatalog(): RonaOtaModuleCatalog | null {
  try {
    const raw = localStorage.getItem(OTA_CATALOG_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RonaOtaModuleCatalog;
    if (!parsed || !Array.isArray(parsed.modules)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T | null> {
  const desktopBridge = getDesktopBridge();
  if (desktopBridge?.httpFetch && /^https:\/\//i.test(url)) {
    try {
      const ipcRes = await desktopBridge.httpFetch({
        url,
        method: 'GET',
        headers: { Accept: 'application/json, text/plain, */*' },
        timeoutMs,
      });
      if (ipcRes.ok && typeof ipcRes.text === 'string') {
        const text = ipcRes.text.replace(/^\uFEFF/, '').trim();
        if (text && (text[0] === '{' || text[0] === '[')) {
          return JSON.parse(text) as T;
        }
      }
    } catch {
      // 일반 fetch 폴백
    }
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json, text/plain, */*' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const text = (await res.text()).replace(/^\uFEFF/, '').trim();
    if (!text || (text[0] !== '{' && text[0] !== '[')) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeRepoSlug(rawRepo: string): string {
  return (rawRepo || '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractSemverFromAssetName(name: string): string | null {
  const m = name.match(/(?:^|[^0-9])v?(\d+\.\d+\.\d+(?:[-+][0-9a-zA-Z.-]+)?)(?=\.zip$)/i);
  return m?.[1] ? cleanSemver(m[1]) : null;
}

export function pickMatchingReleaseZipAsset(
  assets: Array<{ name?: string; browser_download_url?: string }> | undefined,
  targetTagOrVersion?: string | null,
  moduleId?: string | null
): { name: string; browser_download_url: string } | null {
  const validZips = (assets || []).filter(
    (a): a is { name: string; browser_download_url: string } =>
      typeof a?.name === 'string' &&
      a.name.toLowerCase().endsWith('.zip') &&
      typeof a.browser_download_url === 'string' &&
      isTrustedModuleOtaUrl(a.browser_download_url)
  );
  if (validZips.length === 0) return null;
  if (validZips.length === 1) return validZips[0];

  const cleanVer = targetTagOrVersion ? cleanSemver(targetTagOrVersion) : '';
  const cleanTag = (targetTagOrVersion || '').trim().toLowerCase();
  const cleanId = moduleId ? slugifyModuleId(moduleId).toLowerCase() : '';

  if (cleanVer) {
    const exactIdCandidates = cleanId
      ? [`${cleanId}-v${cleanVer}.zip`, `${cleanId}-${cleanVer}.zip`]
      : [];
    const exactIdMatch = validZips.find((a) =>
      exactIdCandidates.includes(a.name.toLowerCase())
    );
    if (exactIdMatch) return exactIdMatch;

    const verRegex = new RegExp(`(?:^|[-_v])${escapeRegExp(cleanVer)}(?=\\.zip$)`, 'i');
    const verMatch = validZips.find(
      (a) => verRegex.test(a.name) || (cleanTag && a.name.toLowerCase().includes(cleanTag))
    );
    if (verMatch) return verMatch;
  }

  const sortedBySemver = [...validZips].sort((a, b) => {
    const va = extractSemverFromAssetName(a.name);
    const vb = extractSemverFromAssetName(b.name);
    if (va && vb) return compareSemver(vb, va);
    if (va) return -1;
    if (vb) return 1;
    return b.name.localeCompare(a.name);
  });
  return sortedBySemver[0];
}

/**
 * Fetches `ota-modules.json` from `Yun9409/RONA-SDK` and uses its `downloadUrl` as primary.
 * Falls back to each module's GitHub Releases API when `downloadUrl` is missing or when a
 * strictly newer release tag is published, always preferring the zip matching the target tag/version.
 */
export async function refreshOtaModuleCatalog(
  catalogUrl = DEFAULT_OTA_MODULES_CATALOG_URL
): Promise<RonaOtaModuleCatalog> {
  const targetUrl = isTrustedModuleOtaUrl(catalogUrl)
    ? catalogUrl
    : DEFAULT_OTA_MODULES_CATALOG_URL;
  const bustUrl = `${targetUrl}${targetUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;

  const remote = await fetchJsonWithTimeout<RonaOtaModuleCatalog | RonaOtaModuleCatalogEntry[]>(
    bustUrl,
    10000
  );

  let entries: RonaOtaModuleCatalogEntry[] = [];
  let catalogUpdatedAt = new Date().toISOString();

  if (Array.isArray(remote)) {
    entries = remote;
  } else if (remote && Array.isArray(remote.modules)) {
    entries = remote.modules;
    catalogUpdatedAt = remote.updatedAt || catalogUpdatedAt;
  } else {
    const cached = loadCachedOtaModuleCatalog();
    if (cached) return cached;
    throw new Error('미니앱 스토어 목록을 불러오지 못했습니다.');
  }

  const enriched = await Promise.all(
    entries
      .filter((e) => Boolean(e && typeof e.id === 'string' && e.id.trim()))
      .map(async (entry): Promise<RonaOtaModuleCatalogEntry> => {
        const repoSlug = normalizeRepoSlug(entry.repo);
        let latestVersion = cleanSemver(entry.latestVersion || '1.0.0');
        let downloadUrl = (entry.downloadUrl || '').trim();
        const hasCatalogDownloadUrl = isTrustedModuleOtaUrl(downloadUrl);
        let updatedAt = entry.updatedAt || catalogUpdatedAt;

        if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repoSlug)) {
          const rel = await fetchJsonWithTimeout<{
            tag_name?: string;
            published_at?: string;
            assets?: Array<{ name?: string; browser_download_url?: string }>;
          }>(`https://api.github.com/repos/${repoSlug}/releases/latest`, 5000);

          if (rel?.tag_name) {
            const relVer = cleanSemver(rel.tag_name);
            const cmp = compareSemver(relVer, latestVersion);
            const shouldUseReleaseAsset = cmp > 0 || !hasCatalogDownloadUrl;
            if (shouldUseReleaseAsset) {
              const zipAsset = pickMatchingReleaseZipAsset(rel.assets, rel.tag_name, entry.id);
              if (zipAsset?.browser_download_url) {
                if (cmp >= 0) {
                  latestVersion = relVer;
                  if (rel.published_at) updatedAt = rel.published_at;
                }
                downloadUrl = zipAsset.browser_download_url;
              }
            }
          }
        }

        return {
          ...entry,
          id: slugifyModuleId(entry.id),
          repo: repoSlug || entry.repo,
          latestVersion,
          downloadUrl,
          updatedAt,
        };
      })
  );

  const finalCatalog: RonaOtaModuleCatalog = {
    schemaVersion: '1.0',
    updatedAt: catalogUpdatedAt,
    modules: enriched,
  };

  try {
    localStorage.setItem(OTA_CATALOG_CACHE_STORAGE_KEY, JSON.stringify(finalCatalog));
  } catch {
    // Ignore
  }
  return finalCatalog;
}

// ==================== Scoped KV & Blob Storage ====================

function resolveStorageNamespace(packId: string, scope?: 'app' | 'shared'): string {
  return scope === 'shared' ? 'shared' : `app:${packId}`;
}

export async function ronaStorageGet(
  packId: string,
  key: string,
  scope?: 'app' | 'shared'
): Promise<unknown> {
  const ns = resolveStorageNamespace(packId, scope);
  const db = await openRonaExtensionsDb();
  return new Promise<unknown>((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readonly');
    const req = tx.objectStore(STORE_KV).get(`${ns}::${key}`);
    req.onsuccess = () => {
      const rec = req.result as RonaKvRecord | undefined;
      resolve(rec ? rec.value : null);
    };
    req.onerror = () => reject(req.error || new Error('Storage get failed'));
  });
}

export async function ronaStorageSet(
  packId: string,
  key: string,
  value: unknown,
  scope?: 'app' | 'shared'
): Promise<void> {
  const ns = resolveStorageNamespace(packId, scope);
  const db = await openRonaExtensionsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readwrite');
    tx.objectStore(STORE_KV).put({
      nsKey: `${ns}::${key}`,
      namespace: ns,
      key,
      value,
      updatedAt: new Date().toISOString(),
    } satisfies RonaKvRecord);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Storage set failed'));
  });
}

export async function ronaStorageRemove(
  packId: string,
  key: string,
  scope?: 'app' | 'shared'
): Promise<void> {
  const ns = resolveStorageNamespace(packId, scope);
  const db = await openRonaExtensionsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readwrite');
    tx.objectStore(STORE_KV).delete(`${ns}::${key}`);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Storage remove failed'));
  });
}

export async function ronaStorageKeys(
  packId: string,
  scope?: 'app' | 'shared'
): Promise<string[]> {
  const ns = resolveStorageNamespace(packId, scope);
  const db = await openRonaExtensionsDb();
  return new Promise<string[]>((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readonly');
    const req = tx.objectStore(STORE_KV).index('by_ns').getAll(IDBKeyRange.only(ns));
    req.onsuccess = () => {
      const list = (req.result as RonaKvRecord[]) || [];
      resolve(list.map((r) => r.key));
    };
    req.onerror = () => reject(req.error || new Error('Storage keys failed'));
  });
}

export async function ronaStorageQueryPrefix<T = unknown>(
  packId: string,
  prefix: string,
  opts?: { limit?: number; offset?: number; scope?: 'app' | 'shared' }
): Promise<RonaStorageQueryPrefixResult<T>> {
  const ns = resolveStorageNamespace(packId, opts?.scope);
  const cleanPrefix = String(prefix ?? '');
  const offset = Math.max(0, Math.floor(Number(opts?.offset) || 0));
  const rawLimit = Number(opts?.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, Math.floor(rawLimit)) : 100;
  const db = await openRonaExtensionsDb();
  const lower = `${ns}::${cleanPrefix}`;
  const upper = `${ns}::${cleanPrefix}\uffff`;
  return new Promise<RonaStorageQueryPrefixResult<T>>((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readonly');
    const store = tx.objectStore(STORE_KV);
    const range = IDBKeyRange.bound(lower, upper);
    const items: RonaStorageQueryPrefixItem<T>[] = [];
    let total = 0;
    const req = store.openCursor(range);
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) {
        resolve({
          items,
          total,
          hasMore: offset + items.length < total,
          offset,
          limit,
        });
        return;
      }
      const rec = cur.value as RonaKvRecord | undefined;
      if (rec && rec.namespace === ns && rec.key.startsWith(cleanPrefix)) {
        if (total >= offset && items.length < limit) {
          items.push({
            key: rec.key,
            value: rec.value as T,
            updatedAt: rec.updatedAt,
          });
        }
        total += 1;
      }
      cur.continue();
    };
    req.onerror = () => reject(req.error || new Error('Storage queryPrefix failed'));
  });
}

export function normalizeBlobWriteData(
  data: ArrayBuffer | Uint8Array | Blob | string
): { dataBuffer: ArrayBuffer | Blob; byteLength: number } {
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    return { dataBuffer: data, byteLength: data.size };
  }
  if (data instanceof ArrayBuffer) {
    return { dataBuffer: data, byteLength: data.byteLength };
  }
  if (ArrayBuffer.isView(data)) {
    const copy = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
    return { dataBuffer: copy.buffer, byteLength: copy.byteLength };
  }
  const decoded = base64ToBytes(typeof data === 'string' ? data : '');
  const ab =
    decoded.byteOffset === 0 && decoded.byteLength === decoded.buffer.byteLength
      ? (decoded.buffer as ArrayBuffer)
      : decoded.slice().buffer;
  return { dataBuffer: ab, byteLength: ab.byteLength };
}

export async function extractBlobRecordBuffer(rec: RonaBlobRecord): Promise<ArrayBuffer | null> {
  if (rec.dataBuffer instanceof ArrayBuffer) {
    return rec.dataBuffer;
  }
  if (rec.dataBuffer && ArrayBuffer.isView(rec.dataBuffer)) {
    return new Uint8Array(
      rec.dataBuffer.buffer,
      rec.dataBuffer.byteOffset,
      rec.dataBuffer.byteLength
    ).slice().buffer;
  }
  if (typeof Blob !== 'undefined' && rec.dataBuffer instanceof Blob) {
    return await rec.dataBuffer.arrayBuffer();
  }
  if (typeof rec.dataBase64 === 'string') {
    const decoded = base64ToBytes(rec.dataBase64);
    return decoded.byteOffset === 0 && decoded.byteLength === decoded.buffer.byteLength
      ? (decoded.buffer as ArrayBuffer)
      : decoded.slice().buffer;
  }
  return null;
}

export async function ronaStorageGetBlobBinary(
  packId: string,
  key: string,
  scope?: 'app' | 'shared'
): Promise<{ buffer: ArrayBuffer; mimeType: string } | null> {
  const ns = resolveStorageNamespace(packId, scope);
  const db = await openRonaExtensionsDb();
  const rec = await new Promise<RonaBlobRecord | null>((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, 'readonly');
    const req = tx.objectStore(STORE_BLOBS).get(`${ns}::${key}`);
    req.onsuccess = () => resolve((req.result as RonaBlobRecord | undefined) || null);
    req.onerror = () => reject(req.error || new Error('Storage getBlob failed'));
  });
  if (!rec) return null;
  const buffer = await extractBlobRecordBuffer(rec);
  if (!buffer) return null;
  const mimeType =
    rec.mimeType ||
    (typeof Blob !== 'undefined' && rec.dataBuffer instanceof Blob && rec.dataBuffer.type) ||
    'application/octet-stream';
  return { buffer, mimeType };
}

export async function ronaStorageGetBlob(
  packId: string,
  key: string,
  scope?: 'app' | 'shared'
): Promise<{ dataBase64: string; mimeType: string; dataBuffer?: ArrayBuffer } | null> {
  const bin = await ronaStorageGetBlobBinary(packId, key, scope);
  if (!bin) return null;
  return {
    dataBase64: bytesToBase64(new Uint8Array(bin.buffer)),
    dataBuffer: bin.buffer,
    mimeType: bin.mimeType,
  };
}

export async function ronaStorageSetBlob(
  packId: string,
  key: string,
  data: ArrayBuffer | Uint8Array | Blob | string,
  mimeType = 'application/octet-stream',
  scope?: 'app' | 'shared'
): Promise<void> {
  const ns = resolveStorageNamespace(packId, scope);
  const normalized = normalizeBlobWriteData(data);
  const db = await openRonaExtensionsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, 'readwrite');
    tx.objectStore(STORE_BLOBS).put({
      nsKey: `${ns}::${key}`,
      namespace: ns,
      key,
      mimeType,
      dataBuffer: normalized.dataBuffer,
      byteLength: normalized.byteLength,
      updatedAt: new Date().toISOString(),
    } satisfies RonaBlobRecord);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Storage setBlob failed'));
  });
}

// ==================== Companion / Module Storage Snapshot Helpers ====================

export const COMPANION_MODULE_ID = 'rona-mod-companion';

export function resolveCompanionPackId(): string {
  try {
    const installed = getInstalledRonaModules();
    const fallbackPackId = resolveModulePackId(COMPANION_MODULE_ID);
    const matched = installed.find(
      (m) => m.moduleId === COMPANION_MODULE_ID || m.packId === fallbackPackId
    );
    return matched?.packId || fallbackPackId;
  } catch {
    return resolveModulePackId(COMPANION_MODULE_ID);
  }
}

export interface RonaExtensionKvSnapshotEntry {
  key: string;
  value: unknown;
  updatedAt: string;
}

export interface RonaExtensionBlobSnapshotEntry {
  key: string;
  bytes: Uint8Array;
  mimeType: string;
  byteLength: number;
  updatedAt: string;
}

export interface RonaExtensionStorageSnapshot {
  packId: string;
  kv: Record<string, RonaExtensionKvSnapshotEntry>;
  blobs: Record<string, RonaExtensionBlobSnapshotEntry>;
}

export interface RonaExtensionStorageApplyPatch {
  setKv?: Record<string, unknown>;
  removeKv?: string[];
  setBlobs?: Record<string, { bytes: Uint8Array; mimeType: string }>;
  clearBlobs?: string[];
}

/**
 * Reads all KV and Binary Blob records for a given extension pack (defaults to `rona-mod-companion`).
 * Used by PC↔Mobile bidirectional sync without coupling to or modifying the mini-app codebase.
 */
export async function readRonaExtensionStorageSnapshot(
  packId?: string,
  opts?: {
    scope?: 'app' | 'shared';
    keyPrefix?: string;
    includeEmptyBlobs?: boolean;
  }
): Promise<RonaExtensionStorageSnapshot> {
  const targetPackId = (packId && packId.trim()) || resolveCompanionPackId();
  const ns = resolveStorageNamespace(targetPackId, opts?.scope);
  const keyPrefix = opts?.keyPrefix || '';
  const includeEmpty = Boolean(opts?.includeEmptyBlobs);
  const db = await openRonaExtensionsDb();

  const [rawKvList, rawBlobList] = await Promise.all([
    new Promise<RonaKvRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).index('by_ns').getAll(IDBKeyRange.only(ns));
      req.onsuccess = () => resolve((req.result as RonaKvRecord[]) || []);
      req.onerror = () => reject(req.error || new Error('Snapshot KV read failed'));
    }),
    new Promise<RonaBlobRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_BLOBS).index('by_ns').getAll(IDBKeyRange.only(ns));
      req.onsuccess = () => resolve((req.result as RonaBlobRecord[]) || []);
      req.onerror = () => reject(req.error || new Error('Snapshot Blobs read failed'));
    }),
  ]);

  const kv: Record<string, RonaExtensionKvSnapshotEntry> = {};
  for (const rec of rawKvList) {
    if (!rec || typeof rec.key !== 'string') continue;
    if (keyPrefix && !rec.key.startsWith(keyPrefix)) continue;
    kv[rec.key] = {
      key: rec.key,
      value: rec.value,
      updatedAt: rec.updatedAt || '',
    };
  }

  const blobs: Record<string, RonaExtensionBlobSnapshotEntry> = {};
  for (const rec of rawBlobList) {
    if (!rec || typeof rec.key !== 'string') continue;
    if (keyPrefix && !rec.key.startsWith(keyPrefix)) continue;
    const ab = await extractBlobRecordBuffer(rec);
    const bytes = ab ? new Uint8Array(ab) : new Uint8Array(0);
    if (!includeEmpty && bytes.byteLength === 0) continue;
    const mimeType =
      rec.mimeType ||
      (typeof Blob !== 'undefined' && rec.dataBuffer instanceof Blob && rec.dataBuffer.type) ||
      'application/octet-stream';
    blobs[rec.key] = {
      key: rec.key,
      bytes,
      mimeType,
      byteLength: bytes.byteLength,
      updatedAt: rec.updatedAt || '',
    };
  }

  return {
    packId: targetPackId,
    kv,
    blobs,
  };
}

/**
 * Applies KV updates/deletions and Binary Blob writes/0-byte reclamations into IndexedDB
 * for a given extension pack (defaults to `rona-mod-companion`).
 */
export async function applyRonaExtensionStorageSnapshot(
  patch: RonaExtensionStorageApplyPatch,
  packId?: string,
  opts?: { scope?: 'app' | 'shared' }
): Promise<void> {
  const hasKvSet = Boolean(patch.setKv && Object.keys(patch.setKv).length > 0);
  const hasKvRemove = Boolean(patch.removeKv && patch.removeKv.length > 0);
  const hasBlobSet = Boolean(patch.setBlobs && Object.keys(patch.setBlobs).length > 0);
  const hasBlobClear = Boolean(patch.clearBlobs && patch.clearBlobs.length > 0);
  if (!hasKvSet && !hasKvRemove && !hasBlobSet && !hasBlobClear) return;

  const targetPackId = (packId && packId.trim()) || resolveCompanionPackId();
  const ns = resolveStorageNamespace(targetPackId, opts?.scope);
  const nowIso = new Date().toISOString();
  const db = await openRonaExtensionsDb();

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_KV, STORE_BLOBS], 'readwrite');
    const kvStore = tx.objectStore(STORE_KV);
    const blobStore = tx.objectStore(STORE_BLOBS);

    if (patch.setKv) {
      for (const [key, value] of Object.entries(patch.setKv)) {
        kvStore.put({
          nsKey: `${ns}::${key}`,
          namespace: ns,
          key,
          value,
          updatedAt: nowIso,
        } satisfies RonaKvRecord);
      }
    }
    if (patch.removeKv) {
      for (const key of patch.removeKv) {
        kvStore.delete(`${ns}::${key}`);
      }
    }
    if (patch.setBlobs) {
      for (const [key, item] of Object.entries(patch.setBlobs)) {
        const normalized = normalizeBlobWriteData(item.bytes);
        blobStore.put({
          nsKey: `${ns}::${key}`,
          namespace: ns,
          key,
          mimeType: item.mimeType || 'application/octet-stream',
          dataBuffer: normalized.dataBuffer,
          byteLength: normalized.byteLength,
          updatedAt: nowIso,
        } satisfies RonaBlobRecord);
      }
    }
    if (patch.clearBlobs) {
      const empty = normalizeBlobWriteData(new Uint8Array(0));
      for (const key of patch.clearBlobs) {
        blobStore.put({
          nsKey: `${ns}::${key}`,
          namespace: ns,
          key,
          mimeType: 'application/octet-stream',
          dataBuffer: empty.dataBuffer,
          byteLength: 0,
          updatedAt: nowIso,
        } satisfies RonaBlobRecord);
      }
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Snapshot apply failed'));
  });
}
