import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(repoRoot, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
    key(i) {
      return Array.from(map.keys())[i] ?? null;
    },
    get length() {
      return map.size;
    },
  };
}

if (!globalThis.localStorage) {
  globalThis.localStorage = createMemoryStorage();
}
if (!globalThis.window) {
  globalThis.window = {
    localStorage: globalThis.localStorage,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
}

const syncMod = await import('../src/utils/ronaSyncClient.ts');

function makeBaseCharacter(overrides = {}) {
  return {
    id: 'char-custom-01',
    name: '테스트 캐릭터',
    subtitle: '소개',
    avatar: '',
    description: '설명',
    personality: '성격',
    scenario: '시나리오',
    firstMessage: '안녕',
    exampleDialogue: '',
    systemPrompt: '',
    creatorNotes: '',
    tags: [],
    lorebook: [],
    assets: [],
    alternateGreetings: [],
    regexScripts: [],
    updatedAt: '2026-12-30T10:00:00.000Z',
    ...overrides,
  };
}

function makeBaseSnapshot(characters = []) {
  return {
    characters,
    personas: [],
    activePersonaId: '',
    userPersonaName: '',
    groupWorldviews: [],
    sessionsByChar: {},
    groupSessions: [],
    ltmMemories: [],
    presets: [],
    risuModules: [],
    hypaPresets: [],
    activeHypaPresetId: '',
    customAgents: [],
    customSkills: [],
  };
}

const FULL_PREFS = {
  enabled: true,
  syncMode: 'on_change',
  namespaces: ['characters', 'chats', 'ltm', 'presets'],
  syncGalleryBlobs: false,
  syncApiTokens: false,
};

const DUMMY_SETTINGS = {
  pcServerBaseUrl: 'http://127.0.0.1:48720',
  pcServerAccessToken: 'test-token',
  pcServerEnabled: true,
  pcServerSyncOnly: false,
};

const SHA_A = 'a'.repeat(64);
const UNHYDRATED_TOKEN = `__rona_blob__:${SHA_A}:image/png`;
const CUSTOM_AVATAR_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const CUSTOM_AVATAR_B = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

describe('Batch 24: Avatar Sync LWW, Mobile Node Removal, Vault Protection, Offline Banner Guard & 4-Theme Colors', () => {
  it('1) Avatar helpers reject unhydrated tokens (__rona_blob__:, __idb__, null, undefined) and allow rona-desktop://', () => {
    assert.equal(syncMod.isUnhydratedOrInvalidAvatarSrc(''), true);
    assert.equal(syncMod.isUnhydratedOrInvalidAvatarSrc(UNHYDRATED_TOKEN), true);
    assert.equal(syncMod.isUnhydratedOrInvalidAvatarSrc('__idb__'), true);
    assert.equal(syncMod.isUnhydratedOrInvalidAvatarSrc('null'), true);
    assert.equal(syncMod.isUnhydratedOrInvalidAvatarSrc('undefined'), true);
    assert.equal(syncMod.isUnhydratedOrInvalidAvatarSrc(null), true);

    assert.equal(syncMod.isValidAvatarSrc(CUSTOM_AVATAR_A), true);
    assert.equal(syncMod.isValidAvatarSrc('rona-desktop://media/char-01.png'), true);
    assert.equal(syncMod.isValidAvatarSrc('/assets/defaults/char-seoyeon/seoyeon_avatar.webp'), true);
    assert.equal(syncMod.isValidCustomAvatarSrc('/assets/defaults/char-seoyeon/seoyeon_avatar.webp'), false);
    assert.equal(syncMod.isValidCustomAvatarSrc(CUSTOM_AVATAR_A), true);

    assert.equal(syncMod.pickPreferredAvatarSrc(UNHYDRATED_TOKEN, CUSTOM_AVATAR_A), CUSTOM_AVATAR_A);
    assert.equal(syncMod.pickPreferredAvatarSrc('/assets/defaults/char-seoyeon/seoyeon_avatar.webp', CUSTOM_AVATAR_A), CUSTOM_AVATAR_A);
    assert.equal(syncMod.pickPreferredAvatarSrc(CUSTOM_AVATAR_B, CUSTOM_AVATAR_A), CUSTOM_AVATAR_B);
    assert.equal(syncMod.pickPreferredAvatarSrc(UNHYDRATED_TOKEN, ''), '');

    const avatarCompSrc = readNorm('src/components/CharacterAvatar.tsx');
    assert.match(avatarCompSrc, /__rona_blob__:/);
    assert.match(avatarCompSrc, /rona-desktop:\\\/\\\//);
  });

  it('2) Pull LWW preserves valid custom avatar when newer remote has unhydrated __rona_blob__: token and does not lock syncedHashes', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(null, { status: 404 });
    try {
      const localChar = makeBaseCharacter({
        id: 'char-lww-1',
        avatar: '',
        updatedAt: '2026-12-30T10:00:00.000Z',
      });
      const remoteNewerTs = Date.parse('2026-12-31T10:00:00.000Z');
      const incomingRec = {
        id: 'char:char-lww-1',
        namespace: 'characters',
        updatedAt: remoteNewerTs,
        payload: {
          kind: 'character',
          data: makeBaseCharacter({
            id: 'char-lww-1',
            description: '원격 최신 설명',
            avatar: UNHYDRATED_TOKEN,
            updatedAt: '2026-12-31T10:00:00.000Z',
          }),
        },
      };
      const syncedHashes = {
        'characters:char:char-lww-1': { hash: 'old-hash', updatedAt: 1000 },
      };
      const res = await syncMod.applyPulledRecordsToLocal(
        DUMMY_SETTINGS,
        [incomingRec],
        makeBaseSnapshot([localChar]),
        FULL_PREFS,
        {},
        syncedHashes,
        {
          // Profile image only in IDB (no expressions, no assets)
          loadCharAssets: async () => ({
            'char-lww-1': {
              avatar: CUSTOM_AVATAR_A,
              assets: [],
              expressionImages: undefined,
            },
          }),
        }
      );

      assert.ok(Array.isArray(res.patch.characters));
      const merged = res.patch.characters.find((c) => c.id === 'char-lww-1');
      assert.ok(merged);
      assert.equal(merged.description, '원격 최신 설명');
      assert.equal(merged.avatar, CUSTOM_AVATAR_A, 'IDB custom avatar must survive unhydrated remote token');
      assert.ok(
        res.unrestoredBlobKeys.includes('characters:char:char-lww-1'),
        'Unrestored blob record must be flagged so syncedHashes will not lock it'
      );
      assert.equal(
        syncedHashes['characters:char:char-lww-1'],
        undefined,
        'syncedHashes entry must be cleared when unrestored __rona_blob__: remains'
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('3) Pull LWW recovers remote custom avatar when local wins timestamp but local avatar is broken/empty', async () => {
    const localNewer = makeBaseCharacter({
      id: 'char-lww-2',
      description: '로컬 최신 설명',
      avatar: UNHYDRATED_TOKEN,
      updatedAt: '2026-12-31T12:00:00.000Z',
    });
    const remoteOlderTs = Date.parse('2026-12-31T10:00:00.000Z');
    const incomingRec = {
      id: 'char:char-lww-2',
      namespace: 'characters',
      updatedAt: remoteOlderTs,
      payload: {
        kind: 'character',
        data: makeBaseCharacter({
          id: 'char-lww-2',
          description: '원격 구버전 설명',
          avatar: CUSTOM_AVATAR_B,
          updatedAt: '2026-12-31T10:00:00.000Z',
        }),
      },
    };
    const res = await syncMod.applyPulledRecordsToLocal(
      DUMMY_SETTINGS,
      [incomingRec],
      makeBaseSnapshot([localNewer]),
      FULL_PREFS,
      {},
      {}
    );

    assert.ok(Array.isArray(res.patch.characters));
    const merged = res.patch.characters.find((c) => c.id === 'char-lww-2');
    assert.ok(merged);
    assert.equal(merged.description, '로컬 최신 설명', 'Local newer fields must still win');
    assert.equal(merged.avatar, CUSTOM_AVATAR_B, 'Broken local avatar must recover from valid remote custom avatar');
  });

  it('4) Push merge prioritizes valid IDB custom avatar and blocks broken __rona_blob__: re-propagation', () => {
    const withBrokenToken = makeBaseCharacter({
      id: 'char-push-1',
      avatar: UNHYDRATED_TOKEN,
    });
    const mergedWithIdb = syncMod.mergeCharacterForPushWithStoredMedia(withBrokenToken, {
      avatar: CUSTOM_AVATAR_A,
      assets: [],
      expressionImages: undefined,
    });
    assert.equal(mergedWithIdb.avatar, CUSTOM_AVATAR_A);

    const withDefaultPath = makeBaseCharacter({
      id: 'char-push-2',
      avatar: '/assets/defaults/char-seoyeon/seoyeon_avatar.webp',
    });
    const mergedDefaultWithIdb = syncMod.mergeCharacterForPushWithStoredMedia(withDefaultPath, {
      avatar: CUSTOM_AVATAR_B,
      assets: [],
      expressionImages: undefined,
    });
    assert.equal(mergedDefaultWithIdb.avatar, CUSTOM_AVATAR_B);

    const mergedWithoutIdb = syncMod.mergeCharacterForPushWithStoredMedia(withBrokenToken, null);
    assert.equal(mergedWithoutIdb.avatar, '', 'Broken __rona_blob__: token must never be pushed');

    const built = syncMod.buildLocalChangesFromSnapshot(
      makeBaseSnapshot([withBrokenToken]),
      FULL_PREFS,
      Date.now(),
      {},
      {}
    );
    const charChange = built.find((item) => item.change.id === 'char:char-push-1');
    assert.ok(charChange);
    assert.equal(charChange.change.payload.data.avatar, '');

    const appSrc = readNorm('src/App.tsx');
    assert.match(appSrc, /const hasCustomAvatar = isValidCustomAvatarSrc\(media\.avatar\);/);
    assert.match(appSrc, /const resolvedAvatar = pickPreferredAvatarSrc\(card\.avatar, stored\?\.avatar\);/);
  });

  it('5) CustomPackRunner SdModelConfigModal onSave/onDelete never calls cleanupUnusedSdVaultFiles', () => {
    const runnerSrc = readNorm('src/components/CustomPackRunner.tsx');
    assert.equal(runnerSrc.includes('cleanupUnusedSdVaultFiles'), false);
    assert.equal(runnerSrc.includes('collectSdModelVaultPaths'), false);

    // Ensure no file in src/ invokes cleanupUnusedSdVaultFiles automatically
    const srcDir = path.join(repoRoot, 'src');
    const stack = [srcDir];
    const callers = [];
    while (stack.length > 0) {
      const dir = stack.pop();
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          const text = readFileSync(full, 'utf8');
          if (/cleanupUnusedSdVaultFiles\s*\(/.test(text)) {
            callers.push(path.relative(repoRoot, full));
          }
        }
      }
    }
    assert.deepEqual(callers, [], `Unexpected automatic cleanupUnusedSdVaultFiles calls: ${callers.join(', ')}`);
  });

  it('6) ModelHubManageTab suppresses offline PC error banners on mobile tab & background refresh, and ronaSyncClient silences background offline errors', async () => {
    const manageTabSrc = readNorm('src/components/ModelHubManageTab.tsx');
    assert.match(manageTabSrc, /export function shouldShowPcModelFetchError/);
    assert.match(manageTabSrc, /if\s*\(\s*!params\.rescan\s*\)\s*return false;/);
    assert.match(manageTabSrc, /if\s*\(\s*!params\.isDesktop\s*&&\s*params\.manageSource\s*===\s*'mobile'\s*\)\s*return false;/);
    assert.equal(manageTabSrc.includes('fetchMobileNodeStatus'), false);
    assert.equal(manageTabSrc.includes('fetchMobileNodeModels'), false);
    assert.equal(manageTabSrc.includes('mobileNodeReachable'), false);

    assert.equal(syncMod.isLikelyPcOfflineError(new TypeError('Failed to fetch')), true);
    assert.equal(syncMod.isLikelyPcOfflineError(new Error('동기화 시간 초과 (동기화 상태 확인)')), true);
    assert.equal(syncMod.isLikelyPcOfflineError(new Error('PC 서버 인증 토큰이 올바르지 않습니다 (401)')), false);

    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    try {
      syncMod.saveRonaSyncPrefs(FULL_PREFS);
      const okBg = await syncMod.runRonaSyncNow(DUMMY_SETTINGS, {
        background: true,
        overrideSnapshot: makeBaseSnapshot([]),
      });
      assert.equal(okBg, false);
      assert.equal(syncMod.getRonaSyncState().lastError, null, 'Background offline failure must not emit error banner');

      const okManual = await syncMod.runRonaSyncNow(DUMMY_SETTINGS, {
        forceFullPull: true,
        overrideSnapshot: makeBaseSnapshot([]),
      });
      assert.equal(okManual, false);
      assert.ok(syncMod.getRonaSyncState().lastError, 'Manual sync failure should report an error message');
    } finally {
      globalThis.fetch = origFetch;
      syncMod.stopRonaSyncRuntime();
    }
  });

  it('7) ServerHubView removes all mobile node UI/copy, unused MobileNode cards are deleted, and 4-theme accent tokens are unified', () => {
    const serverHubSrc = readNorm('src/components/ServerHubView.tsx');
    for (const forbidden of [
      'MobileNodeSettingsCard',
      'MobileNodeShareCard',
      'mobileNode',
      'mobileShare',
      '모바일 노드',
      '노드 공유',
    ]) {
      assert.equal(
        serverHubSrc.includes(forbidden),
        false,
        `ServerHubView.tsx must not contain ${forbidden}`
      );
    }
    assert.equal(existsSync(path.join(repoRoot, 'src/components/MobileNodeSettingsCard.tsx')), false);
    assert.equal(existsSync(path.join(repoRoot, 'src/components/MobileNodeShareCard.tsx')), false);

    const appSrc = readNorm('src/App.tsx');
    assert.equal(appSrc.includes('getMobileNodeStatus'), false);
    assert.equal(appSrc.includes('startMobileNode'), false);
    assert.match(appSrc, /if\s*\(patched\.desktopLlmTarget\s*===\s*'mobile_node'\)/);
    assert.match(appSrc, /if\s*\(patched\.desktopImageTarget\s*===\s*'mobile_node'\)/);

    const cssSrc = readNorm('src/index.css');
    assert.match(cssSrc, /--kora-accent:\s*#29b6f6;/);
    assert.match(cssSrc, /--kora-accent:\s*#ec4899;/);
    assert.match(cssSrc, /--kora-accent:\s*#38bdf8;/);
    assert.match(cssSrc, /--kora-accent:\s*#f472b6;/);

    const aiCoreSrc = readNorm('src/components/AiCoreAndRoutingPanel.tsx');
    assert.equal(aiCoreSrc.includes('accent-indigo-500'), false);
    const comfySrc = readNorm('src/components/CharComfyWorkflowEditor.tsx');
    assert.equal(comfySrc.includes('accent-[#3B9EFF]'), false);
    const charModalSrc = readNorm('src/components/CharacterConfigModal.tsx');
    assert.equal(charModalSrc.includes('accent-[#3B9EFF]'), false);
    const vaultSrc = readNorm('src/components/CartridgeVaultModal.tsx');
    assert.equal(vaultSrc.includes('bg-[#29B6F6]'), false);
    const docsSrc = readNorm('src/components/KnowledgeDocumentPanel.tsx');
    assert.equal(docsSrc.includes('bg-violet-600'), false);
    assert.equal(docsSrc.includes('bg-sky-600'), false);
    assert.equal(docsSrc.includes('bg-violet-500'), false);
  });
});
