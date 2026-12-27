import type { KoraCartridge } from '../types/cartridge';

export type LauncherGridCols = 4 | 5;

export type LauncherGridItem =
  | { type: 'app'; id: string }
  | { type: 'folder'; id: string; name: string; appIds: string[] };

export interface MiniAppLauncherState {
  gridCols: LauncherGridCols;
  items: LauncherGridItem[];
  pinnedAppIds: string[];
  unpinnedAppIds: string[];
}

export const MINIAPP_LAUNCHER_STORAGE_KEY = 'rona_miniapp_launcher_v1';
export const MAX_HOME_PINNED_APPS = 6;

const DEFAULT_PIN_PRIORITY: ReadonlyArray<string> = [
  'pack-voice-studio',
  'pack-presets',
  'pack-workshop',
  'pack-image',
  'pack-risu',
  'pack-sd-studio',
  'pack-group',
  'pack-ltm',
  'pack-model-hub',
  'pack-tag-dict',
  'pack-media',
  'pack-rpgmaker',
  'pack-agents',
  'pack-webui',
  'pack-aicore',
  'pack-locale',
  'pack-asset-studio',
];

const SYSTEM_EXCLUDED_PACK_IDS = new Set<string>([
  'pack-chat',
  'pack-server-hub',
  'pack-hw-accel',
]);

const SYSTEM_EXCLUDED_MODULE_IDS = new Set<string>([
  'rona-mod-device-sync',
  'rona-mod-hw-accel',
]);

/**
 * Excludes system/built-in settings destinations (Chat, Server/Device Sync, Hexagon NPU)
 * from the Home pinned bar, Mini-Apps grid launcher, and Store.
 */
export function isSystemExcludedLauncherPack(
  pack: Pick<KoraCartridge, 'id' | 'kind' | 'ronaModuleId'> | null | undefined
): boolean {
  if (!pack) return true;
  if (pack.kind === 'builtin_chat') return true;
  if (SYSTEM_EXCLUDED_PACK_IDS.has(pack.id)) return true;
  if (pack.ronaModuleId && SYSTEM_EXCLUDED_MODULE_IDS.has(pack.ronaModuleId)) return true;
  return false;
}

export function filterUserMiniAppPacks(cartridges: KoraCartridge[]): KoraCartridge[] {
  return cartridges.filter((c) => c.mounted && !isSystemExcludedLauncherPack(c));
}

export function getShortLauncherAppName(
  pack: Pick<KoraCartridge, 'id' | 'name' | 'kind'>
): string {
  if (pack.id === 'pack-voice-studio' || pack.kind === 'builtin_voice_studio') return '보이스';
  if (pack.id === 'pack-presets' || pack.kind === 'builtin_presets') return '프리셋';
  if (pack.id === 'pack-workshop' || pack.kind === 'builtin_workshop') return '공방';
  if (pack.id === 'pack-image' || pack.kind === 'builtin_image') return '갤러리';
  if (pack.id === 'pack-risu' || pack.kind === 'builtin_risu') return 'RisuAI';
  if (pack.id === 'pack-group' || pack.kind === 'builtin_group') return '그룹 대화';
  if (pack.id === 'pack-ltm' || pack.kind === 'builtin_ltm') return '장기 기억';
  if (pack.id === 'pack-tag-dict' || pack.kind === 'builtin_tag_dict') return '태그 사전';
  if (pack.id === 'pack-aicore' || pack.kind === 'builtin_aicore') return 'AI Core';
  if (pack.id === 'pack-asset-studio' || pack.kind === 'builtin_asset_studio') return '에셋 스튜디오';
  return pack.name;
}

export function createDefaultLauncherState(): MiniAppLauncherState {
  return {
    gridCols: 4,
    items: [],
    pinnedAppIds: [],
    unpinnedAppIds: [],
  };
}

export function loadMiniAppLauncherState(
  storage: Pick<Storage, 'getItem'> | null | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : null
): MiniAppLauncherState {
  try {
    const raw = storage?.getItem(MINIAPP_LAUNCHER_STORAGE_KEY);
    if (!raw) return createDefaultLauncherState();
    const parsed = JSON.parse(raw) as Partial<MiniAppLauncherState>;
    const gridCols: LauncherGridCols = parsed.gridCols === 5 ? 5 : 4;
    const items: LauncherGridItem[] = Array.isArray(parsed.items)
      ? parsed.items
          .map((item): LauncherGridItem | null => {
            if (!item || typeof item !== 'object') return null;
            if (item.type === 'app' && typeof item.id === 'string' && item.id.trim()) {
              return { type: 'app', id: item.id.trim() };
            }
            if (
              item.type === 'folder' &&
              typeof item.id === 'string' &&
              item.id.trim() &&
              Array.isArray(item.appIds)
            ) {
              const cleanedIds = Array.from(
                new Set(
                  item.appIds
                    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
                    .map((x) => x.trim())
                )
              );
              if (cleanedIds.length === 0) return null;
              return {
                type: 'folder',
                id: item.id.trim(),
                name:
                  typeof item.name === 'string' && item.name.trim()
                    ? item.name.trim()
                    : '새 폴더',
                appIds: cleanedIds,
              };
            }
            return null;
          })
          .filter((x): x is LauncherGridItem => x !== null)
      : [];
    const pinnedAppIds = Array.isArray(parsed.pinnedAppIds)
      ? Array.from(
          new Set(
            parsed.pinnedAppIds.filter(
              (x): x is string =>
                typeof x === 'string' &&
                x.trim().length > 0 &&
                !SYSTEM_EXCLUDED_PACK_IDS.has(x.trim())
            )
          )
        ).slice(0, MAX_HOME_PINNED_APPS)
      : [];
    const unpinnedAppIds = Array.isArray(parsed.unpinnedAppIds)
      ? Array.from(
          new Set(
            parsed.unpinnedAppIds.filter(
              (x): x is string => typeof x === 'string' && x.trim().length > 0
            )
          )
        )
      : [];
    return { gridCols, items, pinnedAppIds, unpinnedAppIds };
  } catch {
    return createDefaultLauncherState();
  }
}

export function saveMiniAppLauncherState(
  state: MiniAppLauncherState,
  storage: Pick<Storage, 'setItem'> | null | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : null
): void {
  try {
    storage?.setItem(MINIAPP_LAUNCHER_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore storage quota errors */
  }
}

/**
 * Reconciles persisted launcher grid items & folders against currently installed user mini-apps.
 * - Drops removed/system packs
 * - Unwraps single-item folders or drops empty folders if constituent apps were removed
 * - Appends any newly installed apps at the end in priority order
 */
export function reconcileLauncherItems(
  savedItems: LauncherGridItem[],
  installedPacks: KoraCartridge[]
): LauncherGridItem[] {
  const validIds = new Set(installedPacks.map((p) => p.id));
  const placed = new Set<string>();
  const out: LauncherGridItem[] = [];

  for (const item of savedItems) {
    if (item.type === 'app') {
      if (!validIds.has(item.id) || placed.has(item.id)) continue;
      placed.add(item.id);
      out.push({ type: 'app', id: item.id });
    } else if (item.type === 'folder') {
      const keptIds: string[] = [];
      for (const appId of item.appIds) {
        if (!validIds.has(appId) || placed.has(appId)) continue;
        placed.add(appId);
        keptIds.push(appId);
      }
      if (keptIds.length >= 2) {
        out.push({
          type: 'folder',
          id: item.id,
          name: item.name.trim() || '새 폴더',
          appIds: keptIds,
        });
      } else if (keptIds.length === 1) {
        out.push({ type: 'app', id: keptIds[0] });
      }
    }
  }

  const remaining = installedPacks
    .filter((p) => !placed.has(p.id))
    .sort((a, b) => {
      const ia = DEFAULT_PIN_PRIORITY.indexOf(a.id);
      const ib = DEFAULT_PIN_PRIORITY.indexOf(b.id);
      const ra = ia === -1 ? 999 : ia;
      const rb = ib === -1 ? 999 : ib;
      return ra - rb;
    });

  for (const pack of remaining) {
    placed.add(pack.id);
    out.push({ type: 'app', id: pack.id });
  }

  return out;
}

/**
 * Resolves the Home 1-row pinned apps (max 6), preserving user pin/unpin choices
 * and never forcibly pinning server/hardware acceleration items.
 */
export function resolveHomePinnedPacks(
  state: Pick<MiniAppLauncherState, 'pinnedAppIds' | 'unpinnedAppIds'>,
  installedPacks: KoraCartridge[],
  maxPins = MAX_HOME_PINNED_APPS
): KoraCartridge[] {
  const packMap = new Map(installedPacks.map((p) => [p.id, p]));
  const pinnedIds = state.pinnedAppIds || [];
  const unpinnedIds = state.unpinnedAppIds || [];
  const unpinnedSet = new Set(unpinnedIds);
  const hasExplicitCustomization = pinnedIds.length > 0 || unpinnedIds.length > 0;
  const result: KoraCartridge[] = [];
  const seen = new Set<string>();

  for (const id of pinnedIds) {
    if (result.length >= maxPins) break;
    const pack = packMap.get(id);
    if (!pack || isSystemExcludedLauncherPack(pack) || seen.has(id)) continue;
    seen.add(id);
    result.push(pack);
  }

  if (!hasExplicitCustomization && result.length < maxPins) {
    const candidates = [...installedPacks].sort((a, b) => {
      const ia = DEFAULT_PIN_PRIORITY.indexOf(a.id);
      const ib = DEFAULT_PIN_PRIORITY.indexOf(b.id);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    });
    for (const pack of candidates) {
      if (result.length >= maxPins) break;
      if (seen.has(pack.id) || unpinnedSet.has(pack.id) || isSystemExcludedLauncherPack(pack)) {
        continue;
      }
      seen.add(pack.id);
      result.push(pack);
    }
  }

  return result;
}

/**
 * Merges a source app onto a target app (creating a new folder) or onto an existing folder.
 */
export function mergeIntoFolder(
  items: LauncherGridItem[],
  sourceAppId: string,
  targetId: string,
  folderIdFactory: () => string = () => `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
): { items: LauncherGridItem[]; createdOrUpdatedFolderId: string | null } {
  if (!sourceAppId || !targetId || sourceAppId === targetId) {
    return { items, createdOrUpdatedFolderId: null };
  }

  const srcIdx = items.findIndex((x) => x.type === 'app' && x.id === sourceAppId);
  const tgtIdx = items.findIndex((x) => x.id === targetId);
  if (srcIdx < 0 || tgtIdx < 0 || srcIdx === tgtIdx) {
    return { items, createdOrUpdatedFolderId: null };
  }

  const next = items.map((x) =>
    x.type === 'folder' ? { ...x, appIds: [...x.appIds] } : { ...x }
  );
  const tgtItem = next[tgtIdx];

  if (tgtItem.type === 'folder') {
    if (!tgtItem.appIds.includes(sourceAppId)) {
      tgtItem.appIds.push(sourceAppId);
    }
    next.splice(srcIdx, 1);
    return { items: next, createdOrUpdatedFolderId: tgtItem.id };
  }

  const folderId = folderIdFactory();
  const folder: LauncherGridItem = {
    type: 'folder',
    id: folderId,
    name: '새 폴더',
    appIds: [tgtItem.id, sourceAppId],
  };
  next[tgtIdx] = folder;
  next.splice(srcIdx, 1);
  return { items: next, createdOrUpdatedFolderId: folderId };
}

export function reorderLauncherItem(
  items: LauncherGridItem[],
  sourceId: string,
  targetId: string,
  position: 'before' | 'after'
): LauncherGridItem[] {
  if (!sourceId || !targetId || sourceId === targetId) return items;
  const srcIdx = items.findIndex((x) => x.id === sourceId);
  const tgtIdx = items.findIndex((x) => x.id === targetId);
  if (srcIdx < 0 || tgtIdx < 0 || srcIdx === tgtIdx) return items;

  const next = items.map((x) =>
    x.type === 'folder' ? { ...x, appIds: [...x.appIds] } : { ...x }
  );
  const [moved] = next.splice(srcIdx, 1);
  const newTgtIdx = next.findIndex((x) => x.id === targetId);
  const insertAt = position === 'after' ? newTgtIdx + 1 : newTgtIdx;
  next.splice(insertAt, 0, moved);
  return next;
}

export function renameFolderItem(
  items: LauncherGridItem[],
  folderId: string,
  name: string
): LauncherGridItem[] {
  return items.map((item) =>
    item.type === 'folder' && item.id === folderId
      ? { ...item, name }
      : item
  );
}

export function ungroupFolderItem(
  items: LauncherGridItem[],
  folderId: string
): LauncherGridItem[] {
  const idx = items.findIndex((x) => x.type === 'folder' && x.id === folderId);
  if (idx < 0) return items;
  const folder = items[idx];
  if (folder.type !== 'folder') return items;
  const unwrapped: LauncherGridItem[] = folder.appIds.map((id) => ({ type: 'app', id }));
  const next = [...items];
  next.splice(idx, 1, ...unwrapped);
  return next;
}

export function removeAppFromFolderItem(
  items: LauncherGridItem[],
  folderId: string,
  appId: string
): { items: LauncherGridItem[]; folderStillExists: boolean } {
  const idx = items.findIndex((x) => x.type === 'folder' && x.id === folderId);
  if (idx < 0) return { items, folderStillExists: false };
  const folder = items[idx];
  if (folder.type !== 'folder' || !folder.appIds.includes(appId)) {
    return { items, folderStillExists: true };
  }
  const remaining = folder.appIds.filter((id) => id !== appId);
  const next = [...items];
  if (remaining.length <= 1) {
    const replacement: LauncherGridItem[] = [
      ...remaining.map((id) => ({ type: 'app' as const, id })),
      { type: 'app', id: appId },
    ];
    next.splice(idx, 1, ...replacement);
    return { items: next, folderStillExists: false };
  }
  next[idx] = { ...folder, appIds: remaining };
  next.splice(idx + 1, 0, { type: 'app', id: appId });
  return { items: next, folderStillExists: true };
}

export function toggleHomePinnedApp(
  state: MiniAppLauncherState,
  appId: string,
  installedPacks: KoraCartridge[]
): { state: MiniAppLauncherState; pinned: boolean; limitReached?: boolean } {
  const currentPinned = resolveHomePinnedPacks(state, installedPacks).map((p) => p.id);
  const isCurrentlyPinned = currentPinned.includes(appId);

  if (isCurrentlyPinned) {
    return {
      pinned: false,
      state: {
        ...state,
        pinnedAppIds: currentPinned.filter((id) => id !== appId),
        unpinnedAppIds: Array.from(new Set([...state.unpinnedAppIds, appId])),
      },
    };
  }

  if (currentPinned.length >= MAX_HOME_PINNED_APPS) {
    return { state, pinned: false, limitReached: true };
  }

  return {
    pinned: true,
    state: {
      ...state,
      pinnedAppIds: [...currentPinned, appId],
      unpinnedAppIds: state.unpinnedAppIds.filter((id) => id !== appId),
    },
  };
}

export function moveHomePinnedApp(
  state: MiniAppLauncherState,
  appId: string,
  direction: -1 | 1,
  installedPacks: KoraCartridge[]
): MiniAppLauncherState {
  const currentPinned = resolveHomePinnedPacks(state, installedPacks).map((p) => p.id);
  const idx = currentPinned.indexOf(appId);
  if (idx < 0) return state;
  const targetIdx = idx + direction;
  if (targetIdx < 0 || targetIdx >= currentPinned.length) return state;
  const nextPinned = [...currentPinned];
  const [moved] = nextPinned.splice(idx, 1);
  nextPinned.splice(targetIdx, 0, moved);
  return {
    ...state,
    pinnedAppIds: nextPinned,
    unpinnedAppIds: state.unpinnedAppIds.filter((id) => id !== appId),
  };
}

export interface MiniAppUpdateDescriptor {
  packId: string;
  kind: 'module' | 'tag_data' | 'risu';
  moduleId?: string;
  currentVersion: string;
  latestVersion: string;
  catalogIndex?: number;
}

function cleanSemverLite(v?: string): string {
  return String(v || '').trim().replace(/^v/i, '');
}

function compareSemverLite(a: string, b: string): number {
  const pa = cleanSemverLite(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = cleanSemverLite(b).split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
}

const DEFAULT_SLOT_BY_PACK_ID: Record<string, string> = {
  'pack-sd-studio': 'lana',
  'pack-rpgmaker': 'game-player',
  'pack-locale': 'encoding-fix',
  'pack-media': 'media-player',
  'pack-voice-studio': 'voice-studio',
  'pack-aicore': 'aicore-lab',
  'pack-agents': 'agent-hub',
  'pack-webui': 'webui-studio',
  'pack-tag-dict': 'tag_dict',
  'pack-workshop': 'workshop',
  'pack-presets': 'presets',
  'pack-model-hub': 'model_hub',
  'pack-image': 'gallery',
  'pack-group': 'group_chat',
  'pack-ltm': 'memory_docs',
};

/**
 * Resolves available updates for each installed user mini-app directly by pack ID
 * so MiniAppsLauncherView can show badges, a header update-all button, and single-app updates
 * without forcing the user into the Store.
 */
export function resolveInstalledMiniAppUpdates(input: {
  installedPacks: KoraCartridge[];
  installedModules: ReadonlyArray<{
    moduleId: string;
    packId?: string;
    slot?: string | null;
    activeVersion: string;
  }>;
  catalogEntries: ReadonlyArray<{
    id: string;
    slot?: string | null;
    latestVersion: string;
    downloadUrl?: string;
    repo?: string;
  }>;
  tagDataHasUpdate?: boolean;
  tagDataLatestVersion?: string;
  risuHasUpdate?: boolean;
  risuCurrentShortSha?: string;
  risuLatestShortSha?: string;
}): Record<string, MiniAppUpdateDescriptor> {
  const out: Record<string, MiniAppUpdateDescriptor> = {};
  const moduleById = new Map(input.installedModules.map((m) => [m.moduleId, m]));
  const moduleByPackId = new Map(
    input.installedModules.filter((m) => m.packId).map((m) => [m.packId!, m])
  );
  const moduleBySlot = new Map(
    input.installedModules.filter((m) => m.slot).map((m) => [String(m.slot), m])
  );

  for (const pack of input.installedPacks) {
    if (pack.id === 'pack-risu' || pack.kind === 'builtin_risu') {
      if (input.risuHasUpdate) {
        out[pack.id] = {
          packId: pack.id,
          kind: 'risu',
          currentVersion: input.risuCurrentShortSha || '현재',
          latestVersion: input.risuLatestShortSha || '최신',
        };
      }
      continue;
    }

    const slot = DEFAULT_SLOT_BY_PACK_ID[pack.id];
    const installedMod =
      (pack.ronaModuleId ? moduleById.get(pack.ronaModuleId) : undefined) ||
      moduleByPackId.get(pack.id) ||
      (slot ? moduleBySlot.get(slot) : undefined);

    if (!installedMod) continue;

    const catalogIndex = input.catalogEntries.findIndex(
      (c) =>
        c.id === installedMod.moduleId ||
        (Boolean(installedMod.slot) && c.slot === installedMod.slot)
    );
    const catalogEntry = catalogIndex >= 0 ? input.catalogEntries[catalogIndex] : undefined;
    const latestVer = catalogEntry ? cleanSemverLite(catalogEntry.latestVersion) : '';
    const activeVer = cleanSemverLite(installedMod.activeVersion);

    if (
      catalogEntry &&
      (catalogEntry.downloadUrl || catalogEntry.repo) &&
      latestVer &&
      compareSemverLite(latestVer, activeVer) > 0
    ) {
      out[pack.id] = {
        packId: pack.id,
        kind: 'module',
        moduleId: installedMod.moduleId,
        currentVersion: activeVer || installedMod.activeVersion,
        latestVersion: latestVer,
        catalogIndex,
      };
      continue;
    }

    if (
      (installedMod.moduleId === 'rona-mod-tag-dict' || installedMod.slot === 'tag_dict') &&
      input.tagDataHasUpdate
    ) {
      out[pack.id] = {
        packId: pack.id,
        kind: 'tag_data',
        moduleId: installedMod.moduleId,
        currentVersion: activeVer || installedMod.activeVersion,
        latestVersion: input.tagDataLatestVersion || '최신 데이터',
        catalogIndex: catalogIndex >= 0 ? catalogIndex : undefined,
      };
    }
  }

  return out;
}
