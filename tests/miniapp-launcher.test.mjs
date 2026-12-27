import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultLauncherState,
  filterUserMiniAppPacks,
  isSystemExcludedLauncherPack,
  loadMiniAppLauncherState,
  MAX_HOME_PINNED_APPS,
  mergeIntoFolder,
  moveHomePinnedApp,
  reconcileLauncherItems,
  removeAppFromFolderItem,
  renameFolderItem,
  reorderLauncherItem,
  resolveHomePinnedPacks,
  resolveInstalledMiniAppUpdates,
  saveMiniAppLauncherState,
  toggleHomePinnedApp,
  ungroupFolderItem,
} from '../src/utils/miniAppLauncherStore.ts';

function makePack(id, overrides = {}) {
  return {
    id,
    name: overrides.name || id,
    tagline: '',
    description: '',
    version: '1.0.0',
    kind: overrides.kind || 'custom_html',
    icon: 'sparkles',
    accent: '#38BDF8',
    mounted: overrides.mounted ?? true,
    order: overrides.order ?? 0,
    ronaModuleId: overrides.ronaModuleId,
  };
}

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
  };
}

test('excludes server/device-sync, Hexagon NPU, and builtin chat from launcher & pinned packs', () => {
  const packs = [
    makePack('pack-chat', { kind: 'builtin_chat', name: '대화' }),
    makePack('pack-server-hub', { name: '서버 · 기기 연동', ronaModuleId: 'rona-mod-device-sync' }),
    makePack('pack-hw-accel', { name: '하드웨어 가속' }),
    makePack('pack-voice-studio', { kind: 'builtin_voice_studio', name: '보이스 스튜디오' }),
    makePack('pack-presets', { kind: 'builtin_presets', name: '프리셋' }),
    makePack('pack-workshop', { kind: 'builtin_workshop', name: '공방' }),
    makePack('pack-image', { kind: 'builtin_image', name: '갤러리' }),
    makePack('pack-risu', { kind: 'builtin_risu', name: 'RisuAI' }),
    makePack('pack-media', { name: '미디어' }),
  ];

  assert.equal(isSystemExcludedLauncherPack(packs[0]), true);
  assert.equal(isSystemExcludedLauncherPack(packs[1]), true);
  assert.equal(isSystemExcludedLauncherPack(packs[2]), true);

  const visible = filterUserMiniAppPacks(packs);
  assert.deepEqual(
    visible.map((p) => p.id),
    ['pack-voice-studio', 'pack-presets', 'pack-workshop', 'pack-image', 'pack-risu', 'pack-media']
  );

  // Default auto-pin picks max 6 user packs and never includes system packs
  assert.equal(MAX_HOME_PINNED_APPS, 6);
  const defaultPinned = resolveHomePinnedPacks(
    { pinnedAppIds: [], unpinnedAppIds: [] },
    visible
  );
  assert.equal(defaultPinned.length, 6);
  assert.equal(
    defaultPinned.some((p) => p.id === 'pack-server-hub' || p.id === 'pack-hw-accel'),
    false
  );

  // Explicit pinnedAppIds strips system packs and preserves user's exact subset (e.g. 1 centered app)
  const customPinned = resolveHomePinnedPacks(
    { pinnedAppIds: ['pack-server-hub', 'pack-hw-accel', 'pack-media'], unpinnedAppIds: [] },
    visible
  );
  assert.deepEqual(
    customPinned.map((p) => p.id),
    ['pack-media']
  );
});

test('persists 4-col / 5-col layout and folder structure cleanly', () => {
  const storage = makeMemoryStorage();
  const initial = loadMiniAppLauncherState(storage);
  assert.equal(initial.gridCols, 4);

  const next = {
    ...createDefaultLauncherState(),
    gridCols: 5,
    items: [
      { type: 'folder', id: 'f1', name: '창작 도구', appIds: ['pack-workshop', 'pack-presets'] },
      { type: 'app', id: 'pack-voice-studio' },
    ],
    pinnedAppIds: ['pack-voice-studio', 'pack-presets'],
  };
  saveMiniAppLauncherState(next, storage);

  const reloaded = loadMiniAppLauncherState(storage);
  assert.equal(reloaded.gridCols, 5);
  assert.equal(reloaded.items.length, 2);
  assert.deepEqual(reloaded.items[0], {
    type: 'folder',
    id: 'f1',
    name: '창작 도구',
    appIds: ['pack-workshop', 'pack-presets'],
  });
  assert.deepEqual(reloaded.pinnedAppIds, ['pack-voice-studio', 'pack-presets']);
});

test('folder lifecycle: create by overlap, add 3rd app, rename, remove single app, ungroup', () => {
  const packs = [
    makePack('pack-voice-studio'),
    makePack('pack-presets'),
    makePack('pack-workshop'),
    makePack('pack-image'),
  ];
  let items = reconcileLauncherItems([], packs);
  assert.equal(items.length, 4);

  // 1. Merge presets onto voice-studio -> creates folder
  const created = mergeIntoFolder(items, 'pack-presets', 'pack-voice-studio', () => 'folder-1');
  assert.equal(created.createdOrUpdatedFolderId, 'folder-1');
  items = created.items;
  assert.equal(items.length, 3);
  assert.deepEqual(items[0], {
    type: 'folder',
    id: 'folder-1',
    name: '새 폴더',
    appIds: ['pack-voice-studio', 'pack-presets'],
  });

  // 2. Add workshop onto existing folder
  const added = mergeIntoFolder(items, 'pack-workshop', 'folder-1');
  assert.equal(added.createdOrUpdatedFolderId, 'folder-1');
  items = added.items;
  assert.equal(items.length, 2);
  assert.deepEqual(items[0].appIds, ['pack-voice-studio', 'pack-presets', 'pack-workshop']);

  // 3. Rename folder
  items = renameFolderItem(items, 'folder-1', 'AI 스튜디오');
  assert.equal(items[0].name, 'AI 스튜디오');

  // 4. Remove one app (2 remain -> folder still exists)
  const rem1 = removeAppFromFolderItem(items, 'folder-1', 'pack-presets');
  assert.equal(rem1.folderStillExists, true);
  items = rem1.items;
  assert.equal(items[0].type, 'folder');
  assert.deepEqual(items[0].appIds, ['pack-voice-studio', 'pack-workshop']);
  assert.deepEqual(items[1], { type: 'app', id: 'pack-presets' });

  // 5. Ungroup folder -> restores flat apps
  items = ungroupFolderItem(items, 'folder-1');
  assert.equal(items.every((x) => x.type === 'app'), true);
  assert.deepEqual(
    items.map((x) => x.id),
    ['pack-voice-studio', 'pack-workshop', 'pack-presets', 'pack-image']
  );
});

test('toggleHomePinnedApp respects max 6 limit, unpinning, and moveHomePinnedApp reordering', () => {
  const packs = [
    makePack('pack-voice-studio'),
    makePack('pack-presets'),
    makePack('pack-workshop'),
    makePack('pack-image'),
    makePack('pack-risu'),
    makePack('pack-sd-studio'),
    makePack('pack-media'),
  ];
  let state = createDefaultLauncherState();

  // First 6 are auto-pinned; trying to pin 7th hits limit
  const overLimit = toggleHomePinnedApp(state, 'pack-media', packs);
  assert.equal(overLimit.limitReached, true);

  // Unpin pack-risu, then pin pack-media
  const unpinned = toggleHomePinnedApp(state, 'pack-risu', packs);
  assert.equal(unpinned.pinned, false);
  state = unpinned.state;
  assert.equal(
    resolveHomePinnedPacks(state, packs).some((p) => p.id === 'pack-risu'),
    false
  );

  const pinnedMedia = toggleHomePinnedApp(state, 'pack-media', packs);
  assert.equal(pinnedMedia.pinned, true);
  state = pinnedMedia.state;
  assert.equal(resolveHomePinnedPacks(state, packs).length, 6);
  assert.equal(
    resolveHomePinnedPacks(state, packs).some((p) => p.id === 'pack-media'),
    true
  );

  // Reorder pack-media up one position
  const reordered = moveHomePinnedApp(state, 'pack-media', -1, packs);
  const orderedIds = resolveHomePinnedPacks(reordered, packs).map((p) => p.id);
  assert.equal(orderedIds[4], 'pack-media');
  assert.equal(orderedIds[5], 'pack-sd-studio');
});

test('resolveInstalledMiniAppUpdates maps semver, tag data, and RisuAI updates by packId', () => {
  const installedPacks = [
    makePack('pack-voice-studio', { kind: 'builtin_voice_studio' }),
    makePack('pack-sd-studio', { kind: 'builtin_sd_studio' }),
    makePack('pack-tag-dict', { kind: 'builtin_tag_dict' }),
    makePack('pack-risu', { kind: 'builtin_risu' }),
  ];
  const updates = resolveInstalledMiniAppUpdates({
    installedPacks,
    installedModules: [
      { moduleId: 'rona-mod-voice-studio', slot: 'voice-studio', activeVersion: '1.5.0' },
      { moduleId: 'rona-mod-lana', slot: 'lana', activeVersion: '1.1.35' },
      { moduleId: 'rona-mod-tag-dict', slot: 'tag_dict', activeVersion: '1.0.0' },
    ],
    catalogEntries: [
      { id: 'rona-mod-voice-studio', slot: 'voice-studio', latestVersion: '1.6.0', downloadUrl: 'https://github.com/a/b.zip' },
      { id: 'rona-mod-lana', slot: 'lana', latestVersion: '1.1.35', downloadUrl: 'https://github.com/a/c.zip' },
      { id: 'rona-mod-tag-dict', slot: 'tag_dict', latestVersion: '1.0.0', downloadUrl: 'https://github.com/a/d.zip' },
    ],
    tagDataHasUpdate: true,
    tagDataLatestVersion: '1.1.0',
    risuHasUpdate: true,
    risuCurrentShortSha: 'abc1234',
    risuLatestShortSha: 'def5678',
  });

  assert.equal(Object.keys(updates).length, 3);
  assert.equal(updates['pack-voice-studio']?.kind, 'module');
  assert.equal(updates['pack-voice-studio']?.latestVersion, '1.6.0');
  assert.equal(updates['pack-sd-studio'], undefined);
  assert.equal(updates['pack-tag-dict']?.kind, 'tag_data');
  assert.equal(updates['pack-risu']?.kind, 'risu');
});

test('reorderLauncherItem moves apps and folders cleanly before or after targets', () => {
  const initial = [
    { type: 'app', id: 'a' },
    { type: 'folder', id: 'f1', name: '폴더', appIds: ['x', 'y'] },
    { type: 'app', id: 'b' },
    { type: 'app', id: 'c' },
  ];
  const moveAfter = reorderLauncherItem(initial, 'a', 'b', 'after');
  assert.deepEqual(
    moveAfter.map((item) => item.id),
    ['f1', 'b', 'a', 'c']
  );
  const moveBefore = reorderLauncherItem(moveAfter, 'c', 'f1', 'before');
  assert.deepEqual(
    moveBefore.map((item) => item.id),
    ['c', 'f1', 'b', 'a']
  );
  const moveFolder = reorderLauncherItem(moveBefore, 'f1', 'a', 'after');
  assert.deepEqual(
    moveFolder.map((item) => item.id),
    ['c', 'b', 'a', 'f1']
  );
});
