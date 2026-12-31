import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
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
const tileMod = await import('../src/utils/tileOpacity.ts');
const chatFmt = await import('../src/utils/chatFormatting.ts');
const routingMod = await import('../src/utils/quickModelRouting.ts');
const { DEFAULT_ENGINE_SETTINGS } = await import('../src/data/defaults.ts');

const SHA_1 = '1'.repeat(64);
const SHA_2 = '2'.repeat(64);
const TOKEN_1 = `__rona_blob__:${SHA_1}:image/png`;
const TOKEN_2 = `__rona_blob__:${SHA_2}:image/webp`;
const IMG_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const IMG_B = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

function makeChar(overrides = {}) {
  return {
    id: 'char-b25-1',
    name: '테스터',
    subtitle: '설명',
    avatar: '',
    description: '설명 텍스트',
    personality: '차분함',
    scenario: '도서관',
    firstMessage: '안녕',
    exampleDialogue: '',
    systemPrompt: '',
    creatorNotes: '',
    tags: [],
    lorebook: [],
    assets: [],
    alternateGreetings: [],
    regexScripts: [],
    ...overrides,
  };
}

function makeSnap(characters = []) {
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

const SYNC_PREFS = {
  enabled: true,
  syncMode: 'on_change',
  namespaces: ['characters'],
  syncGalleryBlobs: false,
  syncApiTokens: false,
};

const DUMMY_CONN = {
  pcServerBaseUrl: 'http://127.0.0.1:48720',
  pcServerAccessToken: 'tok-test',
  pcServerEnabled: true,
  pcServerSyncOnly: false,
};

describe('Batch 25 [1]: Avatar Recovery, Back-Propagation Block & Safe Avatar Rendering', () => {
  it('blocks stableTs = now bump when local avatar is unhydrated __rona_blob__: or empty', () => {
    const now = 1_800_000_000_000;
    const prevTs = 1_700_000_000_000;
    const brokenChar = makeChar({ id: 'char-no-ts', avatar: TOKEN_1 });
    const emptyChar = makeChar({ id: 'char-empty-no-ts', avatar: '' });
    const syncedHashes = {
      'characters:char:char-no-ts': { hash: 'old-hash-1', updatedAt: prevTs },
      'characters:char:char-empty-no-ts': { hash: 'old-hash-2', updatedAt: prevTs },
    };

    const built = syncMod.buildLocalChangesFromSnapshot(
      makeSnap([brokenChar, emptyChar]),
      SYNC_PREFS,
      now,
      syncedHashes,
      {}
    );
    const c1 = built.find((b) => b.change.id === 'char:char-no-ts');
    const c2 = built.find((b) => b.change.id === 'char:char-empty-no-ts');
    assert.ok(c1 && c2);
    assert.equal(c1.change.updatedAt, prevTs, 'broken blob token must not get stableTs = now');
    assert.equal(c2.change.updatedAt, prevTs, 'empty avatar must not get stableTs = now');
    assert.notEqual(c1.change.updatedAt, now);
    assert.notEqual(c2.change.updatedAt, now);
  });

  it('heals local __rona_blob__: tokens directly from /api/sync/blobs/:sha256 and persists to IDB', async () => {
    const savedCalls = [];
    const downloadedShas = [];
    const brokenChar = makeChar({
      id: 'char-heal-1',
      avatar: TOKEN_1,
      expressionImages: {
        happy: { emotionKey: 'happy', dataUrl: TOKEN_2, updatedAt: '2026-12-31T00:00:00.000Z' },
      },
    });
    const res = await syncMod.healLocalBrokenCharacterBlobs(DUMMY_CONN, [brokenChar], {
      loadCharAssets: async () => ({
        'char-heal-1': {
          avatar: TOKEN_1,
          assets: [],
          expressionImages: {
            happy: { emotionKey: 'happy', dataUrl: TOKEN_2, updatedAt: '2026-12-31T00:00:00.000Z' },
          },
        },
      }),
      saveCharAssets: async (charId, assets, avatar, exprs) => {
        savedCalls.push({ charId, assets, avatar, exprs });
      },
      downloadBlob: async (_conn, sha) => {
        downloadedShas.push(sha);
        if (sha === SHA_1) return IMG_A;
        if (sha === SHA_2) return IMG_B;
        return null;
      },
    });

    assert.equal(res.updated, true);
    assert.equal(res.healedCount, 1);
    assert.deepEqual(res.healedCharIds, ['char-heal-1']);
    assert.equal(res.characters[0].avatar, IMG_A);
    assert.equal(res.characters[0].expressionImages?.happy?.dataUrl, IMG_B);
    assert.ok(downloadedShas.includes(SHA_1));
    assert.ok(downloadedShas.includes(SHA_2));
    assert.equal(savedCalls.length, 1);
    assert.equal(savedCalls[0].avatar, IMG_A);
  });

  it('recovers empty representative avatar via fallback from expressionImages or char_assets', async () => {
    const emptyWithExpr = makeChar({
      id: 'char-fb-expr',
      avatar: '',
      expressionImages: {
        sad: { emotionKey: 'sad', dataUrl: IMG_B, updatedAt: '2026-12-31T00:00:00.000Z' },
        neutral: { emotionKey: 'neutral', dataUrl: IMG_A, updatedAt: '2026-12-31T00:00:00.000Z' },
      },
    });
    const emptyWithAsset = makeChar({
      id: 'char-fb-asset',
      avatar: '',
    });

    const healed = await syncMod.healLocalBrokenCharacterBlobs(DUMMY_CONN, [emptyWithExpr, emptyWithAsset], {
      loadCharAssets: async () => ({
        'char-fb-asset': {
          avatar: '',
          assets: [{ name: 'portrait_main', type: 'image', dataUrl: IMG_B }],
          expressionImages: undefined,
        },
      }),
      saveCharAssets: async () => {},
      downloadBlob: async () => null,
    });

    assert.equal(healed.updated, true);
    assert.equal(healed.characters[0].avatar, IMG_A, 'must prefer neutral expression as fallback avatar');
    assert.equal(healed.characters[1].avatar, IMG_B, 'must recover avatar from IDB char_assets');
    assert.deepEqual(healed.fallbackRecoveredCharIds, ['char-fb-expr', 'char-fb-asset']);
  });

  it('blocks pushing broken unhydrated character record to PC hub during runRonaSyncNow', async () => {
    const pushedBodies = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const s = String(url);
      if (s.includes('/api/sync/status')) {
        return new Response(JSON.stringify({ ok: true, cursor: 5, counts: { characters: 1 } }), { status: 200 });
      }
      if (s.includes('/api/sync/pull')) {
        return new Response(JSON.stringify({ ok: true, cursor: 5, records: [] }), { status: 200 });
      }
      if (s.includes('/api/sync/blobs/')) {
        return new Response(null, { status: 404 });
      }
      if (s.includes('/api/sync/push')) {
        pushedBodies.push(JSON.parse(String(init?.body || '{}')));
        return new Response(JSON.stringify({ ok: true, cursor: 6, applied: 1 }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    };
    try {
      syncMod.saveRonaSyncPrefs(SYNC_PREFS);
      const brokenChar = makeChar({
        id: 'char-broken-push-guard',
        avatar: TOKEN_1,
        updatedAt: '2026-12-31T15:00:00.000Z',
      });
      const ok = await syncMod.runRonaSyncNow(DUMMY_CONN, {
        overrideSnapshot: makeSnap([brokenChar]),
        galleryTestHooks: { loadCharAssets: async () => ({}) },
      });
      assert.equal(ok, true);
      const pushedCharIds = pushedBodies.flatMap((b) => (b.changes || []).map((c) => c.id));
      assert.equal(
        pushedCharIds.includes('char:char-broken-push-guard'),
        false,
        'unrestored broken blob character must NEVER be pushed with empty avatar'
      );
    } finally {
      globalThis.fetch = origFetch;
      syncMod.stopRonaSyncRuntime();
    }
  });

  it('wires healLocalBrokenCharacterBlobs in App.tsx, replaces 4 raw <img> in PersonasView, and guards ProfileEditView', () => {
    const appSrc = readNorm('src/App.tsx');
    assert.ok(appSrc.includes('healLocalBrokenCharacterBlobs'));

    const personasSrc = readNorm('src/components/PersonasView.tsx');
    assert.equal(/<img\b/.test(personasSrc), false, 'PersonasView.tsx must not contain raw <img> elements');
    const avatarCount = (personasSrc.match(/<CharacterAvatar\b/g) || []).length;
    assert.ok(avatarCount >= 4, `Expected >= 4 <CharacterAvatar> usages in PersonasView.tsx, got ${avatarCount}`);

    const profileSrc = readNorm('src/components/settings/ProfileEditView.tsx');
    assert.ok(profileSrc.includes('onError={() => setAvatarLoadError(true)}'));
    assert.ok(profileSrc.includes('isUnhydratedOrInvalidAvatarSrc'));
  });
});

describe('Batch 25 [2]: Tile Transparency 0~100% Continuous Slider & 4-Theme CSS Binding', () => {
  it('computes linear surface alpha with exact 0% (1.00), 50%, and 100% (0.16 light / 0.18 dark) floors', () => {
    assert.equal(tileMod.computeTileSurfaceAlpha(0, false), 1);
    assert.equal(tileMod.computeTileSurfaceAlpha(0, true), 1);
    assert.equal(tileMod.computeTileSurfaceAlpha(50, false), 0.58);
    assert.equal(tileMod.computeTileSurfaceAlpha(50, true), 0.59);
    assert.equal(tileMod.computeTileSurfaceAlpha(100, false), 0.16);
    assert.equal(tileMod.computeTileSurfaceAlpha(100, true), 0.18);

    // Compatibility mapping with persisted homeTileOpacity (default 80 => 20% transparency)
    assert.equal(tileMod.homeTileOpacityToTransparency(100), 0);
    assert.equal(tileMod.homeTileOpacityToTransparency(80), 20);
    assert.equal(tileMod.homeTileOpacityToTransparency(50), 50);
    assert.equal(tileMod.homeTileOpacityToTransparency(0), 100);
    assert.equal(tileMod.transparencyToHomeTileOpacity(0), 100);
    assert.equal(tileMod.transparencyToHomeTileOpacity(50), 50);
    assert.equal(tileMod.transparencyToHomeTileOpacity(100), 0);
  });

  it('applies real-time CSS vars for 0% opaque and 100% frosted glass floor and wires all card classes', () => {
    const props = new Map();
    const fakeRoot = {
      style: { setProperty: (k, v) => props.set(k, v) },
      dataset: {},
    };
    tileMod.applyHomeTileOpacityCssVars(100, fakeRoot); // 0% transparency
    assert.equal(props.get('--rona-tile-transparency'), '0%');
    assert.equal(props.get('--rona-card-alpha-light'), '1');
    assert.equal(props.get('--rona-card-alpha-dark'), '1');
    assert.equal(props.get('--rona-card-blur-px'), '0px');

    tileMod.applyHomeTileOpacityCssVars(0, fakeRoot); // 100% transparency
    assert.equal(props.get('--rona-tile-transparency'), '100%');
    assert.equal(props.get('--rona-card-alpha-light'), '0.16');
    assert.equal(props.get('--rona-card-alpha-dark'), '0.18');
    assert.equal(props.get('--rona-card-blur-px'), '18px');

    const css = readNorm('src/index.css');
    assert.match(css, /--rona-glass-bg:\s*rgba\(var\(--rona-card-rgb\),\s*var\(--rona-card-alpha-light/);
    assert.match(css, /--rona-glass-bg:\s*rgba\(var\(--rona-card-rgb\),\s*var\(--rona-card-alpha-dark/);
    assert.match(css, /:root\[data-liquid-glass="on"\]\s*\.kora-surface,[\s\S]*?background-color:\s*var\(--rona-glass-bg\);/);

    const subViews = readNorm('src/components/settings/SettingsSubViews.tsx');
    assert.ok(subViews.includes('data-testid="theme-tile-transparency-slider"'));
    assert.equal(subViews.includes("{ id: 'crystal', label: '투명' }"), false);
  });
});

describe('Batch 25 [3]: Chat Markdown Completeness, Performance Memo & 4-Theme Tokens', () => {
  it('parses H1~H6 headings, 3+ backtick / ~~~ fences with .# lang & info strings, escaped table pipes, nested & checklist lists', () => {
    const blocks = chatFmt.parseMarkdownBlocks([
      '##### 다섯째 제목',
      '###### 여섯째 제목',
      '',
      '````c# title="Program.cs"',
      '```nested```',
      'Console.WriteLine("hi");',
      '````',
      '',
      '~~~vb.net {1-2}',
      'Dim x = 1',
      '~~~',
      '',
      '| 식 | 결과 |',
      '| --- | --- |',
      '| a \\| b | `x | y` |',
      '',
      '- [x] 완료 항목',
      '  - [ ] 하위 미완료',
      '    - 3단계 중첩',
    ].join('\n'));

    assert.equal(blocks[0].kind, 'heading');
    assert.equal(blocks[0].level, 5);
    assert.equal(blocks[1].kind, 'heading');
    assert.equal(blocks[1].level, 6);

    assert.equal(blocks[2].kind, 'code');
    assert.equal(blocks[2].lang, 'c#');
    assert.ok(blocks[2].code.includes('```nested```'));

    assert.equal(blocks[3].kind, 'code');
    assert.equal(blocks[3].lang, 'vb.net');
    assert.equal(blocks[3].code, 'Dim x = 1');

    assert.equal(blocks[4].kind, 'table');
    assert.deepEqual(blocks[4].rows[0], ['a | b', '`x | y`']);

    assert.equal(blocks[5].kind, 'ul');
    assert.equal(blocks[5].entries?.length, 3);
    assert.equal(blocks[5].entries[0].indent, 0);
    assert.equal(blocks[5].entries[0].checked, true);
    assert.equal(blocks[5].entries[1].indent, 1);
    assert.equal(blocks[5].entries[1].checked, false);
    assert.equal(blocks[5].entries[2].indent, 2);
    assert.equal(blocks[5].entries[2].checked, undefined);
  });

  it('tokenizes inline HTML, backslash escapes, balanced-paren URLs, bare autolinks, double-backtick code, and safe images', () => {
    const htmlToks = chatFmt.tokenizeChatText(
      'A<br/><b>굵게</b> <i>기울임</i> <u>밑줄</u> <s>취소</s> H<sub>2</sub>O X<sup>2</sup> <mark>형광</mark>'
    );
    const kinds = htmlToks.map((t) => t.kind);
    assert.ok(kinds.includes('lineBreak'));
    assert.ok(kinds.includes('bold'));
    assert.ok(kinds.includes('asterisk'));
    assert.ok(kinds.includes('underline'));
    assert.ok(kinds.includes('strike'));
    assert.ok(kinds.includes('sub'));
    assert.ok(kinds.includes('sup'));
    assert.ok(kinds.includes('mark'));

    const escToks = chatFmt.tokenizeChatText('\\*별\\* \\_밑줄\\_ \\~물결\\~ \\`코드\\`');
    assert.equal(escToks.length, 1);
    assert.equal(escToks[0].kind, 'plain');
    assert.equal(escToks[0].text, '*별* _밑줄_ ~물결~ `코드`');

    const parenLink = chatFmt.tokenizeChatText('[TS](https://en.wikipedia.org/wiki/TypeScript_(language))');
    assert.equal(parenLink.length, 1);
    assert.equal(parenLink[0].kind, 'link');
    assert.equal(parenLink[0].href, 'https://en.wikipedia.org/wiki/TypeScript_(language)');

    const autoLink = chatFmt.tokenizeChatText('참고: https://example.com/a_(b).');
    const linkTok = autoLink.find((t) => t.kind === 'link');
    assert.ok(linkTok);
    assert.equal(linkTok.href, 'https://example.com/a_(b)');

    const dblCode = chatFmt.tokenizeChatText('``code with ` backtick``');
    assert.equal(dblCode.length, 1);
    assert.equal(dblCode[0].kind, 'code');
    assert.equal(dblCode[0].text, 'code with ` backtick');

    const safeImg = chatFmt.tokenizeChatText('![표지](https://example.com/pic_(1).png)');
    assert.equal(safeImg.length, 1);
    assert.equal(safeImg[0].kind, 'image');
    assert.equal(safeImg[0].href, 'https://example.com/pic_(1).png');

    const unsafeImg = chatFmt.tokenizeChatText('![xss](javascript:alert(1))');
    assert.equal(unsafeImg.some((t) => t.kind === 'image' || t.kind === 'link'), false);
  });

  it('unifies ChatFormattedText to 4-theme tokens, cleans up StatusCodeCard timer, and memoizes ChatMessageRow settings', () => {
    const fmtSrc = readNorm('src/components/ChatFormattedText.tsx');
    assert.equal(fmtSrc.includes('#3B9EFF'), false, 'ChatFormattedText.tsx must not hardcode #3B9EFF');
    assert.equal(/\bsky-[0-9]/.test(fmtSrc), false, 'ChatFormattedText.tsx must not hardcode sky-*');
    assert.ok(fmtSrc.includes('copyTimerRef'));
    assert.ok(fmtSrc.includes('clearTimeout(copyTimerRef.current)'));
    assert.ok(fmtSrc.includes('MemoizedMarkdownBlock'));

    const rowSrc = readNorm('src/components/ChatMessageRow.tsx');
    assert.ok(rowSrc.includes('export function areChatMessageRowPropsEqual'));
    assert.equal(rowSrc.includes('#3B9EFF'), false, 'ChatMessageRow.tsx must not hardcode #3B9EFF');
    const wsSrc = readNorm('src/components/ChatWorkspace.tsx');
    assert.ok(wsSrc.includes('settingsRef={latestSettingsRef}'));
  });
});

describe('Batch 25 [4]: PC mobile_node Residual Call Removal & Mobile AICore/ML Kit Preservation', () => {
  it('sets desktopAuxTarget to same_as_main while keeping mobile AICore and ML Kit auxiliary routing intact', () => {
    const base = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerBaseUrl: 'http://192.168.0.10:48720',
    };
    const hybrid = routingMod.buildPcHybridSettingsPatch(base);
    assert.equal(hybrid.needsServerSetup, false);
    assert.equal(hybrid.patch.desktopAuxTarget, 'same_as_main');
    assert.equal(hybrid.patch.mlKitGenAi?.enabled, true);
    assert.equal(hybrid.patch.auxiliaryModelRouting?.ltm.engine, 'aicore');
    assert.equal(hybrid.patch.auxiliaryModelRouting?.utility.engine, 'aicore');

    const unifiedAiCore = routingMod.buildUnifiedAuxRoutingPatch(base, 'aicore');
    assert.equal(unifiedAiCore.desktopAuxTarget, 'same_as_main');
    assert.equal(unifiedAiCore.mlKitGenAi?.enabled, true);
    assert.equal(unifiedAiCore.auxiliaryModelRouting?.ltm.engine, 'aicore');
    assert.equal(unifiedAiCore.auxiliaryModelRouting?.utility.engine, 'aicore');
  });

  it('removes desktop saveMobileNodeConfig mobile_node calls in QuickModelRoutingSheet and ronaDomainRpcV15Handlers', () => {
    const sheetSrc = readNorm('src/components/QuickModelRoutingSheet.tsx');
    assert.equal(sheetSrc.includes("mode: 'mobile_node'"), false);
    assert.equal(sheetSrc.includes('desktopAuxTarget ||'), false);

    const rpcSrc = readNorm('src/sdk/ronaDomainRpcV15Handlers.ts');
    assert.equal(rpcSrc.includes('saveMobileNodeConfig'), false);
    assert.equal(rpcSrc.includes('fetchMobileNodeStatus'), false);
    assert.ok(rpcSrc.includes('KoraOnDevice.startMobileNode'), 'Android path remains intact');
  });
});
