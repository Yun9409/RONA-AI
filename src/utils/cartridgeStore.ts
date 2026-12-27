import { strFromU8 } from 'fflate';
import type {
  CartridgeIconKey,
  KoraCartridge,
  KoraPackManifest,
} from '../types/cartridge';
import { boundedUnzipBytes } from './fileParsers';
import {
  deleteRonaExtensionData,
  detectAndParseRonaExtensionZip,
  installRonaModuleFromZipBytes,
  isRonaModuleUserRemoved,
} from '../sdk/ronaExtensionStore';
import type { RonaInstalledModuleRecord } from '../sdk/ronaSdkTypes';
import { isSafeHttpUrl, normalizeUrl } from './localBackends';

function isAllowedExternalEndpoint(url: string): boolean {
  if (!url || !isSafeHttpUrl(url)) return false;
  try {
    const parsed = new URL(url);
    if (typeof window !== 'undefined' && window.location?.origin) {
      if (parsed.origin === window.location.origin) return false;
    }
    return true;
  } catch {
    return false;
  }
}
import { downloadBlobCrossPlatform } from './nativeFileDownload';
import {
  idbGetValue,
  PERSIST_KEYS,
  schedulePersistedWrite,
} from './studioPersistenceIdb';

const CARTRIDGES_STORAGE_KEY = 'kora_cartridges_registry_v1';
const PACK_IDB_NAME = 'kora_cartridge_blobs_v1';
const PACK_IDB_STORE = 'bundles';
const PACK_IDB_VERSION = 1;

export interface StoredWebAppBundle {
  packId: string;
  entryHtml: string;
  updatedAt: string;
}

export const RISU_ICON_PATH = '/icons/risuai-logo.png';
export const LANA_ICON_PATH = '/icons/lana-ribbon-plana.png';

export function getBuiltinCartridgeIconPath(
  pack: Pick<KoraCartridge, 'id' | 'kind'>
): string | null {
  if (pack.kind === 'builtin_risu' || pack.id === 'pack-risu') {
    return RISU_ICON_PATH;
  }
  if (pack.kind === 'builtin_sd_studio' || pack.id === 'pack-sd-studio') {
    return LANA_ICON_PATH;
  }
  return null;
}

// Ordered so every horizontal, vertical, and diagonal neighbor in both 2-col mobile & 3-col desktop grids
// maintains strong hue separation (>= 52°) while pairing semantically with its module icon.
export const BUILTIN_CARTRIDGES: KoraCartridge[] = [
  {
    id: 'pack-risu',
    name: 'RisuAI',
    subtitle: '캐릭터 롤플레이 채팅',
    version: 'builtin',
    author: 'RisuAI',
    kind: 'builtin_risu',
    icon: 'layers',
    iconDataUrl: RISU_ICON_PATH,
    accent: '#6366F1',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-aicore',
    name: 'AI Core 실험실',
    subtitle: 'Gemini Nano · 온디바이스 보조 도구',
    version: 'builtin',
    author: 'RONA',
    kind: 'builtin_aicore',
    icon: 'cpu',
    accent: '#0284C7',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-model-hub',
    name: '모델 허브',
    subtitle: '온디바이스 모델 탐색 · 다운로드',
    version: 'builtin',
    author: 'RONA',
    kind: 'builtin_model_hub',
    icon: 'hub',
    accent: '#EC4899',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-presets',
    name: '프리셋',
    subtitle: '프롬프트 · 샘플링 규칙',
    version: 'builtin',
    author: 'RONA',
    kind: 'builtin_presets',
    icon: 'sliders',
    accent: '#0D9488',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-agents',
    name: '에이전트',
    subtitle: '맞춤 에이전트 · 스킬 스튜디오',
    version: 'builtin',
    author: 'RONA',
    kind: 'builtin_agents',
    icon: 'bot',
    accent: '#7C3AED',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-group',
    name: '그룹',
    subtitle: '다중 캐릭터 그룹 대화',
    version: 'builtin',
    author: 'RONA',
    kind: 'builtin_group',
    icon: 'users',
    accent: '#10B981',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-workshop',
    name: '공방',
    subtitle: '캐릭터 카드 · 로어북 · 코파일럿',
    version: 'builtin',
    author: 'RONA',
    kind: 'builtin_workshop',
    icon: 'book',
    accent: '#F59E0B',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-image',
    name: '갤러리',
    subtitle: '생성 이미지 · 영상 통합 보관함',
    version: 'builtin',
    author: 'RONA',
    kind: 'builtin_image',
    icon: 'image',
    accent: '#38BDF8',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-asset-studio',
    name: '에셋 스튜디오',
    subtitle: '캐릭터 표정 · 에셋 번들 일괄 생성',
    version: 'builtin',
    author: 'RONA',
    kind: 'builtin_asset_studio',
    icon: 'palette',
    accent: '#D946EF',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-tag-dict',
    name: '한국어 태그 사전',
    subtitle: '한글·영문 태그 검색 · 커스텀 태그',
    version: 'builtin',
    author: 'RONA',
    kind: 'builtin_tag_dict',
    icon: 'wand',
    accent: '#14B8A6',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-sd-studio',
    name: 'Lana',
    subtitle: '로컬 · PC 이미지 스튜디오',
    version: 'builtin',
    author: 'Rona',
    kind: 'builtin_sd_studio',
    icon: 'sparkles',
    accent: '#29B6F6',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-ltm',
    name: '기억',
    subtitle: '대화 핵심 기억 · 별자리',
    version: 'builtin',
    author: 'RONA',
    kind: 'builtin_ltm',
    icon: 'constellation',
    accent: '#8B5CF6',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-rpgmaker',
    name: '게임',
    subtitle: '게임 실행 · 실시간 번역',
    version: 'builtin',
    author: 'Rona',
    kind: 'builtin_rpgmaker',
    icon: 'gamepad',
    accent: '#22C55E',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-webui',
    name: '웹 스튜디오',
    subtitle: 'ComfyUI · Forge 원격 연결',
    version: 'builtin',
    author: 'RONA',
    kind: 'builtin_webui',
    icon: 'globe',
    accent: '#3B9EFF',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-voice-studio',
    name: '보이스 스튜디오',
    subtitle: '한국어 음성 복제 · 음성 모델 관리',
    version: 'builtin',
    author: 'RONA',
    kind: 'builtin_voice_studio',
    icon: 'mic',
    accent: '#0EA5E9',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-locale',
    name: '언어 복구',
    subtitle: '깨진 글자 · 파일명 복구',
    version: 'builtin',
    author: 'Rona',
    kind: 'builtin_locale',
    icon: 'languages',
    accent: '#F97316',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-media',
    name: '미디어',
    subtitle: '오프라인 재생 · 실시간 자막',
    version: 'builtin',
    author: 'Rona',
    kind: 'builtin_media',
    icon: 'film',
    accent: '#F43F5E',
    mounted: false,
    builtin: true,
    createdAt: 'builtin',
  },
  {
    id: 'pack-chat',
    name: '채팅',
    subtitle: '가벼운 1:1 대화',
    version: 'builtin',
    author: 'RONA',
    kind: 'builtin_chat',
    icon: 'message',
    accent: '#3B82F6',
    mounted: true,
    builtin: true,
    createdAt: 'builtin',
  },
];

const LEGACY_BUILTIN_ORDER = [
  'pack-risu',
  'pack-webui',
  'pack-image',
  'pack-workshop',
  'pack-group',
  'pack-ltm',
  'pack-rpgmaker',
  'pack-locale',
  'pack-chat',
];

const REMOVED_BUILTIN_MINIAPP_IDS = new Set<string>([
  'pack-nightmare',
]);

function mergeCartridgesList(savedList: KoraCartridge[]): KoraCartridge[] {
  const cleanedSaved = savedList.filter(
    (item) =>
      item?.id &&
      !REMOVED_BUILTIN_MINIAPP_IDS.has(item.id) &&
      (item.kind as string) !== 'builtin_nightmare'
  );
  const savedBuiltins = cleanedSaved.filter((item) =>
    BUILTIN_CARTRIDGES.some((b) => b.id === item?.id)
  );
  const matchesLegacyOrder =
    savedBuiltins.length > 0 &&
    savedBuiltins.every((item, idx) => item.id === LEGACY_BUILTIN_ORDER[idx]);

  if (matchesLegacyOrder) {
    const mountedById = new Map<string, boolean>();
    for (const item of savedBuiltins) {
      mountedById.set(item.id, Boolean(item.mounted));
    }
    const upgraded: KoraCartridge[] = BUILTIN_CARTRIDGES.map((b) => ({
      ...b,
      mounted: mountedById.has(b.id) ? Boolean(mountedById.get(b.id)) : b.mounted,
    }));
    const seenCustom = new Set<string>(upgraded.map((u) => u.id));
    for (const item of cleanedSaved) {
      if (!item?.id || seenCustom.has(item.id)) continue;
      seenCustom.add(item.id);
      upgraded.push({ ...item, builtin: false });
    }
    return upgraded;
  }

  const merged: KoraCartridge[] = [];
  const seen = new Set<string>();
  for (const item of cleanedSaved) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    const builtinDef = BUILTIN_CARTRIDGES.find((b) => b.id === item.id);
    if (builtinDef) {
      merged.push({
        ...builtinDef,
        mounted: Boolean(item.mounted),
      });
    } else {
      const modKey = (item.ronaModuleId || '').trim().toLowerCase();
      const conciseModSub = modKey ? CONCISE_MODULE_ID_SUBTITLES[modKey] : undefined;
      merged.push({
        ...item,
        subtitle: conciseModSub || item.subtitle,
        builtin: false,
      });
    }
  }
  for (const b of BUILTIN_CARTRIDGES) {
    if (!seen.has(b.id)) {
      if (b.id === 'pack-aicore') {
        const risuIdx = merged.findIndex((m) => m.id === 'pack-risu');
        if (risuIdx >= 0) {
          merged.splice(risuIdx + 1, 0, { ...b });
          continue;
        }
      }
      if (b.id === 'pack-model-hub') {
        const aiCoreIdx = merged.findIndex((m) => m.id === 'pack-aicore');
        const risuIdx = merged.findIndex((m) => m.id === 'pack-risu');
        const anchorIdx = aiCoreIdx >= 0 ? aiCoreIdx : risuIdx;
        if (anchorIdx >= 0) {
          merged.splice(anchorIdx + 1, 0, { ...b });
          continue;
        }
      }
      if (b.id === 'pack-presets') {
        const aiCoreIdx = merged.findIndex((m) => m.id === 'pack-aicore');
        if (aiCoreIdx >= 0) {
          merged.splice(aiCoreIdx + 1, 0, { ...b });
          continue;
        }
      }
      if (b.id === 'pack-agents') {
        const presetsIdx = merged.findIndex((m) => m.id === 'pack-presets');
        const aiCoreIdx = merged.findIndex((m) => m.id === 'pack-aicore');
        const anchorIdx = presetsIdx >= 0 ? presetsIdx : aiCoreIdx;
        if (anchorIdx >= 0) {
          merged.splice(anchorIdx + 1, 0, { ...b });
          continue;
        }
      }
      if (b.id === 'pack-sd-studio') {
        const imgIdx = merged.findIndex((m) => m.id === 'pack-image');
        if (imgIdx >= 0) {
          merged.splice(imgIdx + 1, 0, { ...b });
          continue;
        }
      }
      merged.push({ ...b });
    }
  }
  // One-time migration: when 채팅 moves from featured cards down into 다른 워크스페이스,
  // ensure existing profiles mount pack-chat once so it stays immediately accessible.
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem('rona_home_chat_demoted_v1') !== '1') {
      const chatEntry = merged.find((m) => m.id === 'pack-chat');
      if (chatEntry && !chatEntry.mounted) {
        chatEntry.mounted = true;
      }
      localStorage.setItem('rona_home_chat_demoted_v1', '1');
    }
  } catch {
    // ignore storage errors
  }
  // Enforce user-removed state for built-in core mini-apps so uninstalled features stay disabled
  for (const entry of merged) {
    if (BUILTIN_CORE_MINIAPP_IDS.has(entry.id) && isRonaModuleUserRemoved(entry.id)) {
      entry.mounted = false;
    }
  }
  return merged;
}

export function loadCartridges(): KoraCartridge[] {
  try {
    const raw = localStorage.getItem(CARTRIDGES_STORAGE_KEY);
    if (!raw) {
      return BUILTIN_CARTRIDGES.map((c) => ({ ...c }));
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return BUILTIN_CARTRIDGES.map((c) => ({ ...c }));
    }
    return mergeCartridgesList(parsed as KoraCartridge[]);
  } catch {
    return BUILTIN_CARTRIDGES.map((c) => ({ ...c }));
  }
}

export async function loadCartridgesAsync(): Promise<KoraCartridge[] | null> {
  const fromIdb = await idbGetValue<KoraCartridge[]>(PERSIST_KEYS.CARTRIDGES);
  if (Array.isArray(fromIdb) && fromIdb.length > 0) {
    return mergeCartridgesList(fromIdb);
  }
  return null;
}

export function saveCartridges(list: KoraCartridge[]): void {
  schedulePersistedWrite(PERSIST_KEYS.CARTRIDGES, list, 60);
  try {
    localStorage.setItem(CARTRIDGES_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // IndexedDB holds the unlimited primary copy
  }
}

function openPackDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(PACK_IDB_NAME, PACK_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PACK_IDB_STORE)) {
        db.createObjectStore(PACK_IDB_STORE, { keyPath: 'packId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('팩 저장소를 열 수 없습니다.'));
  });
}

export async function saveWebAppBundleToIdb(packId: string, entryHtml: string): Promise<void> {
  const db = await openPackDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PACK_IDB_STORE, 'readwrite');
      tx.objectStore(PACK_IDB_STORE).put({
        packId,
        entryHtml,
        updatedAt: new Date().toISOString(),
      } satisfies StoredWebAppBundle);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('팩 저장 실패'));
    });
  } finally {
    db.close();
  }
}

export async function loadWebAppBundleFromIdb(packId: string): Promise<StoredWebAppBundle | null> {
  const db = await openPackDb();
  try {
    return await new Promise<StoredWebAppBundle | null>((resolve, reject) => {
      const tx = db.transaction(PACK_IDB_STORE, 'readonly');
      const req = tx.objectStore(PACK_IDB_STORE).get(packId);
      req.onsuccess = () => resolve((req.result as StoredWebAppBundle) || null);
      req.onerror = () => reject(req.error || new Error('팩 읽기 실패'));
    });
  } finally {
    db.close();
  }
}

export async function deleteWebAppBundleFromIdb(packId: string): Promise<void> {
  const db = await openPackDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PACK_IDB_STORE, 'readwrite');
      tx.objectStore(PACK_IDB_STORE).delete(packId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('팩 삭제 실패'));
    });
  } finally {
    db.close();
  }
  await deleteRonaExtensionData(packId).catch(() => undefined);
}

function guessMime(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'application/javascript';
  if (lower.endsWith('.css')) return 'text/css';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function resolveRelativePath(baseDir: string, rel: string): string {
  const cleaned = rel.split(/[?#]/)[0].replace(/^\.\//, '');
  if (!baseDir) return cleaned;
  const parts = `${baseDir}/${cleaned}`.split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

/**
 * Inlines local relative `<script src>`, `<link rel="stylesheet" href>`, and `<img src>`
 * inside a `.zip` mini-app so it runs cleanly offline inside a sandboxed iframe (`srcDoc`).
 */
function inlineZipAssetsIntoHtml(
  html: string,
  entryPath: string,
  files: Record<string, Uint8Array>
): string {
  const baseDir = entryPath.includes('/') ? entryPath.slice(0, entryPath.lastIndexOf('/')) : '';
  const lookup = (ref: string): Uint8Array | null => {
    if (!ref || /^(https?:|data:|blob:|mailto:|#)/i.test(ref.trim())) return null;
    const resolved = resolveRelativePath(baseDir, ref.trim());
    return files[resolved] || files[ref.trim().replace(/^\//, '')] || null;
  };

  let out = html;

  // Inline local stylesheets regardless of rel/href attribute order
  out = out.replace(/<link\b([^>]*)>/gi, (match, attrs: string) => {
    if (!/\brel=["']stylesheet["']/i.test(attrs)) return match;
    const hrefMatch = /\bhref=["']([^"']+)["']/i.exec(attrs);
    if (!hrefMatch?.[1]) return match;
    const data = lookup(hrefMatch[1]);
    if (!data) return match;
    return `<style>\n${strFromU8(data)}\n</style>`;
  });

  // Inline local scripts
  out = out.replace(
    /<script\b([^>]*)src=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (match, pre: string, src: string, post: string) => {
      const data = lookup(src);
      if (!data) return match;
      const attrs = `${pre} ${post}`.replace(/\s+/g, ' ').trim();
      const safeCode = strFromU8(data).replace(/<\/script>/gi, '<\\/script>');
      return `<script${attrs ? ` ${attrs}` : ''}>\n${safeCode}\n</script>`;
    }
  );

  // Inline local images
  out = out.replace(
    /(<img\b[^>]*\bsrc=["'])([^"']+)(["'])/gi,
    (match, prefix: string, src: string, suffix: string) => {
      const data = lookup(src);
      if (!data) return match;
      const mime = guessMime(src);
      return `${prefix}data:${mime};base64,${bytesToBase64(data)}${suffix}`;
    }
  );

  return out;
}

const VALID_ICONS: CartridgeIconKey[] = [
  'layers',
  'cpu',
  'hub',
  'sliders',
  'bot',
  'sparkles',
  'image',
  'message',
  'users',
  'constellation',
  'globe',
  'book',
  'box',
  'terminal',
  'wand',
  'gamepad',
  'languages',
  'film',
  'mic',
  'palette',
];

function resolveSafeCustomPackId(rawId: unknown, prefix = 'pack-custom'): string {
  const candidate = typeof rawId === 'string' ? rawId.trim() : '';
  if (!candidate) return `${prefix}-${Date.now()}`;
  if (BUILTIN_CARTRIDGES.some((b) => b.id === candidate)) {
    throw new Error(`기본 미니앱 ID("${candidate}")는 덮어쓸 수 없습니다.`);
  }
  return candidate;
}

function sanitizeIcon(icon?: string): CartridgeIconKey {
  if (icon && VALID_ICONS.includes(icon as CartridgeIconKey)) {
    return icon as CartridgeIconKey;
  }
  return 'box';
}

function sanitizeAccent(accent?: string): string {
  if (accent && /^#[0-9a-fA-F]{6}$/.test(accent.trim())) {
    return accent.trim();
  }
  return '#3B9EFF';
}

export interface ImportedPackResult {
  cartridge?: KoraCartridge;
  moduleRecord?: RonaInstalledModuleRecord;
  notice: string;
}

export const BUILTIN_CORE_MINIAPP_IDS = new Set<string>([
  'pack-workshop',
  'pack-presets',
  'pack-model-hub',
  'pack-ltm',
  'pack-image',
  'pack-group',
  'pack-asset-studio',
]);

export const BUILTIN_CORE_MINIAPP_MODULE_IDS = new Set<string>([
  'rona-mod-workshop',
  'rona-mod-presets',
  'rona-mod-model-hub',
  'rona-mod-memory-docs',
  'rona-mod-gallery',
  'rona-mod-group-chat',
  'rona-mod-asset-studio',
]);

export function isBuiltinCoreMiniAppId(id: string): boolean {
  return BUILTIN_CORE_MINIAPP_IDS.has(id);
}

export function isBuiltinMiniAppInstalled(
  cartridges: KoraCartridge[],
  packId: string
): boolean {
  const found = cartridges.find((c) => c.id === packId);
  if (!found || !found.mounted) return false;
  if (isRonaModuleUserRemoved(packId)) return false;
  return true;
}

export const OTA_SLOT_BY_BUILTIN_PACK_ID: Record<string, import('../sdk/ronaSdkTypes').RonaModuleSlot> = {
  'pack-sd-studio': 'lana',
  'pack-rpgmaker': 'game-player',
  'pack-locale': 'encoding-fix',
  'pack-media': 'media-player',
  'pack-voice-studio': 'voice-studio',
  'pack-aicore': 'aicore-lab',
  'pack-agents': 'agent-hub',
  'pack-webui': 'webui-studio',
  'pack-tag-dict': 'tag_dict',
};

export function filterVisibleOtaSlotCartridges(
  cartridges: KoraCartridge[],
  activeSlotModules: Partial<Record<import('../sdk/ronaSdkTypes').RonaModuleSlot, RonaInstalledModuleRecord | null>>,
  opts?: { risuInstalled?: boolean }
): KoraCartridge[] {
  const out: KoraCartridge[] = [];
  for (const c of cartridges) {
    if (c.id === 'pack-risu' || c.kind === 'builtin_risu') {
      if (!opts?.risuInstalled) continue;
      out.push({ ...c, mounted: true });
      continue;
    }
    if (BUILTIN_CORE_MINIAPP_IDS.has(c.id)) {
      if (!c.mounted || isRonaModuleUserRemoved(c.id)) continue;
      out.push(c);
      continue;
    }
    const slot = OTA_SLOT_BY_BUILTIN_PACK_ID[c.id];
    if (slot) {
      const mod =
        activeSlotModules[slot] ||
        (slot === 'model_hub' ? activeSlotModules['model-hub'] : null) ||
        (slot === 'memory_docs' ? activeSlotModules['memory-docs'] : null);
      if (!mod) continue;
      out.push({
        ...c,
        mounted: true,
        name: mod.name || c.name,
        version: mod.activeVersion,
        subtitle: resolveRonaModuleTileSubtitle(mod, c.subtitle),
        description: mod.description ?? c.description,
      });
    } else {
      out.push(c);
    }
  }
  return out;
}

const CONCISE_SLOT_SUBTITLES: Record<string, string> = {
  lana: '로컬 · PC 이미지 스튜디오',
  'media-player': '오프라인 재생 · 실시간 자막',
  'game-player': '게임 실행 · 실시간 번역',
  'encoding-fix': '깨진 글자 · 파일명 복구',
  'voice-studio': '한국어 음성 복제 · 음성 모델 관리',
  'aicore-lab': 'Gemini Nano · 온디바이스 보조 도구',
  'agent-hub': '맞춤 에이전트 · 스킬 스튜디오',
  'webui-studio': 'ComfyUI · Forge 원격 연결',
  tag_dict: '한글·영문 태그 검색 · 커스텀 태그',
  workshop: '캐릭터 카드 · 로어북 · 코파일럿',
  model_hub: '온디바이스 모델 탐색 · 다운로드',
  'model-hub': '온디바이스 모델 탐색 · 다운로드',
  gallery: '생성 이미지 · 영상 통합 보관함',
  group_chat: '다중 캐릭터 그룹 대화 · 세계관',
  memory_docs: '기억 별자리 · 한국어 참조 문서',
  'memory-docs': '기억 별자리 · 한국어 참조 문서',
  presets: '프롬프트 블록 · 샘플링 · 정규식',
  asset_studio: '캐릭터 표정 · 에셋 번들 일괄 생성',
  device_sync: 'PC 서버 · 모바일 노드 · 동기화',
};

const CONCISE_MODULE_ID_SUBTITLES: Record<string, string> = {
  'rona-mod-lana': '로컬 · PC 이미지 스튜디오',
  'rona-mod-media': '오프라인 재생 · 실시간 자막',
  'rona-mod-game': '게임 실행 · 실시간 번역',
  'rona-mod-encoding': '깨진 글자 · 파일명 복구',
  'rona-mod-voice-studio': '내 목소리 · 일레븐랩스 · 오프라인 화자',
  'rona-mod-aicore-lab': 'Gemini Nano · 온디바이스 보조 도구',
  'rona-mod-agent-hub': '맞춤 에이전트 · 스킬 스튜디오',
  'rona-mod-webui-studio': 'ComfyUI · Forge 원격 연결',
  'rona-mod-tag-dict': '한글·영문 태그 검색 · 커스텀 태그',
  'rona-mod-workshop': '캐릭터 카드 · 로어북 · 코파일럿',
  'rona-mod-model-hub': '온디바이스 모델 탐색 · 다운로드',
  'rona-mod-group-chat': '다중 캐릭터 그룹 대화 · 세계관',
  'rona-mod-memory-docs': '기억 별자리 · 한국어 참조 문서',
  'rona-mod-presets': '프롬프트 블록 · 샘플링 · 정규식',
  'rona-mod-device-sync': 'PC 서버 · 모바일 노드 · 동기화',
  'rona-mod-gallery': '생성 이미지 · 영상 통합 보관함',
  'rona-mod-asset-studio': '캐릭터 표정 · 에셋 번들 일괄 생성',
};

export function resolveRonaModuleTileSubtitle(
  record: RonaInstalledModuleRecord,
  fallbackSubtitle?: string
): string {
  const activeVerTagline = record.versions
    ?.find((v) => v.version === record.activeVersion)
    ?.manifest?.tagline?.trim();
  const tagline = record.tagline?.trim() || activeVerTagline;
  if (tagline) return tagline;
  if (record.slot && CONCISE_SLOT_SUBTITLES[record.slot]) {
    return CONCISE_SLOT_SUBTITLES[record.slot];
  }
  const modKey = (record.moduleId || '').trim().toLowerCase();
  if (modKey && CONCISE_MODULE_ID_SUBTITLES[modKey]) {
    return CONCISE_MODULE_ID_SUBTITLES[modKey];
  }
  const fallback = fallbackSubtitle?.trim();
  if (fallback) return fallback;
  return record.description?.trim() || `RONA 모듈 · v${record.activeVersion}`;
}

export function buildCartridgeFromRonaModule(record: RonaInstalledModuleRecord): KoraCartridge {
  return {
    id: record.packId,
    name: record.name,
    subtitle: resolveRonaModuleTileSubtitle(record),
    description: record.description,
    version: record.activeVersion,
    author: record.repo || 'RONA 모듈',
    kind: 'custom_webapp',
    miniAppFormat: 'rona',
    ronaModuleId: record.moduleId,
    icon: sanitizeIcon(record.icon || 'sparkles'),
    accent: sanitizeAccent(record.accent || '#29B6F6'),
    iconDataUrl: record.iconDataUrl,
    mounted: record.enabled,
    builtin: false,
    entryPath: 'index.html',
    createdAt: (record.updatedAt || new Date().toISOString()).slice(0, 10),
  };
}

/**
 * Imports a local `.zip` or `.kpack.json` / `.json` cartridge file completely offline.
 */
export async function importCartridgeFile(file: File): Promise<ImportedPackResult> {
  const lowerName = file.name.toLowerCase();
  const baseName = file.name.replace(/\.(zip|kpack\.json|json)$/i, '').trim() || '커스텀 팩';

  if (lowerName.endsWith('.json')) {
    const text = await file.text();
    const manifest = JSON.parse(text) as Partial<KoraPackManifest>;
    if (!manifest || typeof manifest !== 'object') {
      throw new Error('올바른 팩 JSON 형식이 아닙니다.');
    }

    const packId = resolveSafeCustomPackId(manifest.id, 'pack-custom');

    if (manifest.kind === 'custom_webapp' || typeof manifest.inlineHtml === 'string') {
      const html = (manifest.inlineHtml || '').trim();
      if (!html) {
        throw new Error('웹앱 팩에 실행할 HTML(inlineHtml)이 없습니다.');
      }
      await saveWebAppBundleToIdb(packId, html);
      const cartridge: KoraCartridge = {
        id: packId,
        name: (manifest.name || baseName).trim(),
        subtitle: (manifest.subtitle || '로컬 미니앱 팩').trim(),
        version: (manifest.version || '1.0').trim(),
        author: manifest.author?.trim() || '로컬',
        kind: 'custom_webapp',
        icon: sanitizeIcon(manifest.icon),
        accent: sanitizeAccent(manifest.accent),
        mounted: true,
        builtin: false,
        entryPath: 'index.html',
        createdAt: new Date().toISOString().slice(0, 10),
      };
      return { cartridge, notice: `"${cartridge.name}" 팩을 장착했습니다.` };
    }

    const normalizedEndpoint = normalizeUrl(manifest.endpointUrl || '');
    if (!isAllowedExternalEndpoint(normalizedEndpoint)) {
      throw new Error('엔드포인트 팩에는 안전한 http:// 또는 https:// 외부 주소가 필요합니다.');
    }

    const cartridge: KoraCartridge = {
      id: packId,
      name: (manifest.name || baseName).trim(),
      subtitle: (manifest.subtitle || normalizedEndpoint.replace(/^https?:\/\//, '')).trim(),
      version: (manifest.version || '1.0').trim(),
      author: manifest.author?.trim() || '로컬',
      kind: 'custom_endpoint',
      icon: sanitizeIcon(manifest.icon || 'globe'),
      accent: sanitizeAccent(manifest.accent || '#10B981'),
      mounted: true,
      builtin: false,
      endpointUrl: normalizedEndpoint,
      openInNativeBrowser: manifest.openInNativeBrowser ?? true,
      desktopMode: manifest.desktopMode ?? true,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    return { cartridge, notice: `"${cartridge.name}" WebUI 팩을 장착했습니다.` };
  }

  if (lowerName.endsWith('.zip')) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const MAX_CART_ENTRIES = 15000;
    const MAX_CART_BYTES = 1024 * 1024 * 1024;
    const entries = boundedUnzipBytes(bytes, MAX_CART_ENTRIES, MAX_CART_BYTES, {
      entries: '미니앱 ZIP 항목 수가 허용 한도(15,000개)를 초과했습니다.',
      bytes: '미니앱 ZIP 압축 해제 크기가 허용 한도(1GB)를 초과했습니다.',
    });
    const fileKeys = Object.keys(entries).filter((k) => !k.endsWith('/') && !k.startsWith('__MACOSX/'));
    if (fileKeys.length === 0) {
      throw new Error('압축 파일 안에 유효한 파일이 없습니다.');
    }

    const manifestKey = fileKeys.find((k) => /(^|\/)kora-pack\.json$/i.test(k));
    if (!manifestKey) {
      const ronaParsed = detectAndParseRonaExtensionZip(entries, baseName);
      if (ronaParsed) {
        const ronaPackId = resolveSafeCustomPackId(
          `pack-rona-${ronaParsed.slug}`,
          'pack-rona'
        );
        if (ronaParsed.entryType === 'url' && ronaParsed.entryUrl) {
          const normalized = normalizeUrl(ronaParsed.entryUrl);
          if (!isAllowedExternalEndpoint(normalized)) {
            throw new Error('확장 팩 엔드포인트에는 안전한 http:// 또는 https:// 외부 주소가 필요합니다.');
          }
          const cartridge: KoraCartridge = {
            id: ronaPackId,
            name: ronaParsed.manifest.name || baseName,
            subtitle:
              ronaParsed.manifest.tagline ||
              normalized.replace(/^https?:\/\//, ''),
            description: ronaParsed.manifest.description,
            version: ronaParsed.manifest.version || '1.0',
            author: ronaParsed.manifest.author || 'RONA 확장 팩',
            kind: 'custom_endpoint',
            miniAppFormat: 'rona',
            icon: sanitizeIcon(ronaParsed.manifest.icon || 'sparkles'),
            accent: sanitizeAccent(ronaParsed.manifest.accent || '#29B6F6'),
            iconDataUrl: ronaParsed.iconDataUrl,
            mounted: true,
            builtin: false,
            endpointUrl: normalized,
            openInNativeBrowser: false,
            desktopMode: false,
            createdAt: new Date().toISOString().slice(0, 10),
          };
          return {
            cartridge,
            notice: `"${cartridge.name}" URL 확장 팩을 장착했습니다.`,
          };
        }

        const record = await installRonaModuleFromZipBytes(bytes, baseName);
        if (record.mode === 'slot-override') {
          return {
            moduleRecord: record,
            notice: `"${record.name}" (v${record.activeVersion}) 미니앱을 설치했습니다.`,
          };
        }
        if (record.mode === 'background') {
          return {
            moduleRecord: record,
            notice: `"${record.name}" (v${record.activeVersion}) 백그라운드 서비스 모듈을 설치·실행했습니다.`,
          };
        }
        const cartridge = buildCartridgeFromRonaModule(record);
        return {
          cartridge,
          moduleRecord: record,
          notice: `"${cartridge.name}" (v${record.activeVersion}) RONA 모듈을 홈 데크에 장착했습니다.`,
        };
      }
    }

    let manifest: Partial<KoraPackManifest> = {};
    if (manifestKey) {
      try {
        manifest = JSON.parse(strFromU8(entries[manifestKey])) as Partial<KoraPackManifest>;
      } catch {
        throw new Error('kora-pack.json 구문이 올바르지 않습니다.');
      }
    }

    const packId = resolveSafeCustomPackId(manifest.id, 'pack-zip');

    // If the zip manifest explicitly declares a custom endpoint pack without HTML
    if (manifest.kind === 'custom_endpoint' && manifest.endpointUrl) {
      const normalized = normalizeUrl(manifest.endpointUrl);
      if (!isAllowedExternalEndpoint(normalized)) {
        throw new Error('엔드포인트 팩에는 안전한 http:// 또는 https:// 외부 주소가 필요합니다.');
      }
      const cartridge: KoraCartridge = {
        id: packId,
        name: (manifest.name || baseName).trim(),
        subtitle: (manifest.subtitle || normalized.replace(/^https?:\/\//, '')).trim(),
        version: (manifest.version || '1.0').trim(),
        author: manifest.author?.trim() || '로컬',
        kind: 'custom_endpoint',
        icon: sanitizeIcon(manifest.icon || 'globe'),
        accent: sanitizeAccent(manifest.accent || '#10B981'),
        mounted: true,
        builtin: false,
        endpointUrl: normalized,
        openInNativeBrowser: manifest.openInNativeBrowser ?? true,
        desktopMode: manifest.desktopMode ?? true,
        createdAt: new Date().toISOString().slice(0, 10),
      };
      return { cartridge, notice: `"${cartridge.name}" 팩을 장착했습니다.` };
    }

    const preferredEntry = manifest.entry?.replace(/^\.\//, '');
    const htmlKey =
      (preferredEntry && fileKeys.find((k) => k === preferredEntry || k.endsWith(`/${preferredEntry}`))) ||
      fileKeys.find((k) => /(^|\/)index\.html?$/i.test(k)) ||
      fileKeys.find((k) => /\.html?$/i.test(k));

    if (!htmlKey) {
      throw new Error('ZIP 팩 안에 index.html 또는 HTML 진입 파일이 없습니다.');
    }

    const rawHtml = strFromU8(entries[htmlKey]);
    const inlinedHtml = inlineZipAssetsIntoHtml(rawHtml, htmlKey, entries);
    await saveWebAppBundleToIdb(packId, inlinedHtml);

    const cartridge: KoraCartridge = {
      id: packId,
      name: (manifest.name || baseName).trim(),
      subtitle: (manifest.subtitle || '로컬 ZIP 미니앱').trim(),
      version: (manifest.version || '1.0').trim(),
      author: manifest.author?.trim() || '로컬',
      kind: 'custom_webapp',
      icon: sanitizeIcon(manifest.icon || 'box'),
      accent: sanitizeAccent(manifest.accent || '#3B9EFF'),
      mounted: true,
      builtin: false,
      entryPath: htmlKey,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    return { cartridge, notice: `"${cartridge.name}" ZIP 팩을 장착했습니다.` };
  }

  throw new Error('.zip 또는 .kpack.json / .json 팩 파일만 불러올 수 있습니다.');
}

/**
 * Exports a custom cartridge as a portable `.kpack.json` file for offline sharing.
 */
export async function exportCartridgeToFile(pack: KoraCartridge): Promise<void> {
  const manifest: KoraPackManifest = {
    schema: 'kora-pack-v1',
    id: pack.id,
    name: pack.name,
    subtitle: pack.subtitle,
    version: pack.version,
    author: pack.author,
    kind: pack.kind === 'custom_webapp' ? 'custom_webapp' : 'custom_endpoint',
    icon: pack.icon,
    accent: pack.accent,
    ...(pack.endpointUrl ? { endpointUrl: pack.endpointUrl } : {}),
    ...(typeof pack.openInNativeBrowser === 'boolean'
      ? { openInNativeBrowser: pack.openInNativeBrowser }
      : {}),
    ...(typeof pack.desktopMode === 'boolean' ? { desktopMode: pack.desktopMode } : {}),
  };

  if (pack.kind === 'custom_webapp') {
    const bundle = await loadWebAppBundleFromIdb(pack.id);
    if (bundle?.entryHtml) {
      manifest.inlineHtml = bundle.entryHtml;
    }
  }

  const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
  const safeName = pack.name.replace(/[^\w가-힣-]+/g, '_').slice(0, 40) || 'kora-pack';
  await downloadBlobCrossPlatform(blob, `${safeName}.kpack.json`, 'RonaAI');
}
