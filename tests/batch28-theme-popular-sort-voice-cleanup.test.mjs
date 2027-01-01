import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(repoRoot, '..');

function readNorm(absPath) {
  return readFileSync(absPath, 'utf8').replace(/\r\n/g, '\n');
}

if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      store.set(k, String(v));
    },
    removeItem: (k) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (i) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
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

const promptsChat = await import('../src/utils/promptsChatClient.ts');

describe('Batch 28 [1]: rona-mod-agent-hub 4-theme standard accent colors', () => {
  it('matches official Arona/Plana Light & Dark accent tokens and removes legacy #0284c7', () => {
    const css = readNorm(path.join(workspaceRoot, 'rona-mod-agent-hub', 'src', 'styles.css'));

    assert.equal(/#0284c7/i.test(css), false, 'styles.css must not contain legacy dark-blue #0284c7');

    // Arona Light
    assert.ok(css.includes('accent-color: #29b6f6;'));
    assert.ok(css.includes('--kora-accent: #29b6f6;'));
    assert.ok(css.includes('--kora-accent-hover: #0ea5e9;'));
    assert.ok(css.includes('--kora-accent-soft: rgba(41, 182, 246, 0.14);'));
    assert.ok(css.includes('--kora-accent-border: rgba(41, 182, 246, 0.42);'));
    assert.ok(css.includes('--kora-border-hover: rgba(41, 182, 246, 0.48);'));

    // Plana Light
    assert.ok(css.includes(':root:not(.dark)[data-palette="plana"]'));
    assert.ok(css.includes('accent-color: #ec4899;'));
    assert.ok(css.includes('--kora-accent: #ec4899;'));
    assert.ok(css.includes('--kora-accent-hover: #db2777;'));
    assert.ok(css.includes('--kora-accent-soft: rgba(236, 72, 153, 0.14);'));
    assert.ok(css.includes('--kora-accent-border: rgba(236, 72, 153, 0.40);'));
    assert.ok(css.includes('--kora-border-hover: rgba(236, 72, 153, 0.45);'));

    // Arona Dark & Plana Dark
    assert.ok(css.includes('--kora-accent: #38bdf8;'));
    assert.ok(css.includes('--kora-accent: #f472b6;'));
  });
});

describe('Batch 28 [2]: prompts.chat default popular sort, newest toggle & agent-hub UI', () => {
  it('defaults to popular sort (votes desc, createdAt desc tie-break) and expands candidate pool on empty query', async () => {
    const sentRequests = [];
    const mockFetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      sentRequests.push(body);
      const toolName = body.params?.name;
      const listKey = toolName === 'search_skills' ? 'skills' : toolName === 'search_bots' ? 'bots' : 'prompts';
      const records = [
        { id: 'newest-junk', title: 'test(1)', votes: 0, createdAt: '2027-01-01T12:00:00Z' },
        { id: 'tied-older', title: 'Older Hit', votes: 12, createdAt: '2026-06-01T00:00:00Z' },
        { id: 'top-hit', title: 'Top Popular', votes: 42, createdAt: '2026-01-10T00:00:00Z' },
        { id: 'tied-newer', title: 'Newer Hit', votes: 12, createdAt: '2026-11-15T00:00:00Z' },
      ];
      return {
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () =>
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ count: records.length, [listKey]: records }) }],
            },
          }),
      };
    };

    const deps = { fetchImpl: mockFetch, isNativeAndroid: false };

    // 1. Default sort on prompt (empty query) -> popular, expanded limit >= 36, votes desc then createdAt desc
    const promptPop = await promptsChat.searchPromptsChat({ kind: 'prompt', query: '', limit: 18 }, deps);
    assert.equal(promptPop.ok, true);
    assert.equal(promptPop.sort, 'popular');
    assert.deepEqual(
      promptPop.items.map((i) => i.id),
      ['top-hit', 'tied-newer', 'tied-older', 'newest-junk']
    );
    assert.equal(sentRequests[0].params.arguments.sort, 'upvotes');
    assert.ok(sentRequests[0].params.arguments.limit >= 36, 'empty query popular search must fetch expanded candidate pool');

    // 2. Switch to newest -> createdAt desc
    const promptNewest = await promptsChat.searchPromptsChat(
      { kind: 'prompt', query: '', limit: 18, sort: 'newest' },
      deps
    );
    assert.equal(promptNewest.ok, true);
    assert.equal(promptNewest.sort, 'newest');
    assert.deepEqual(
      promptNewest.items.map((i) => i.id),
      ['newest-junk', 'tied-newer', 'tied-older', 'top-hit']
    );
    assert.equal(sentRequests[1].params.arguments.sort, 'newest');

    // 3. Skill default popular vs newest
    const skillPop = await promptsChat.searchPromptsChat({ kind: 'skill', query: '' }, deps);
    assert.deepEqual(
      skillPop.items.map((i) => i.id),
      ['top-hit', 'tied-newer', 'tied-older', 'newest-junk']
    );
    assert.equal(sentRequests[2].params.arguments.sort, 'upvotes');

    // 4. Bot passes sort: 'upvotes' for popular and 'newest' for newest
    const botPop = await promptsChat.searchPromptsChat({ kind: 'bot', query: '' }, deps);
    assert.equal(sentRequests[3].params.arguments.sort, 'upvotes');
    assert.deepEqual(
      botPop.items.map((i) => i.id),
      ['top-hit', 'tied-newer', 'tied-older', 'newest-junk']
    );

    const botNewest = await promptsChat.searchPromptsChat({ kind: 'bot', query: '', sort: 'newest' }, deps);
    assert.equal(sentRequests[4].params.arguments.sort, 'newest');
    assert.deepEqual(
      botNewest.items.map((i) => i.id),
      ['newest-junk', 'tied-newer', 'tied-older', 'top-hit']
    );
  });

  it('supports prompts.chat REST popular endpoint mapping and forwards sort in RPC and agent-hub UI', async () => {
    const restUrls = [];
    const mockRestFetch = async (url) => {
      restUrls.push(String(url));
      return {
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () =>
          JSON.stringify({
            total: 100,
            page: 1,
            perPage: 18,
            totalPages: 6,
            prompts: [
              {
                id: 'r1',
                slug: 'popular-framework',
                title: 'Popular Framework',
                description: 'High votes',
                type: 'TEXT',
                voteCount: 23,
                tags: [{ tag: { name: 'Automation' } }],
                createdAt: '2025-12-14T15:00:00Z',
              },
              {
                id: 'r2',
                slug: 'second-framework',
                title: 'Second Framework',
                description: 'More votes',
                type: 'TEXT',
                _count: { votes: 31 },
                tags: [{ tag: { name: 'Workflow' } }],
                createdAt: '2025-12-10T10:00:00Z',
              },
            ],
          }),
      };
    };

    const res = await promptsChat.searchPromptsChat(
      { kind: 'prompt', query: '' },
      {
        fetchImpl: mockRestFetch,
        isNativeAndroid: false,
        promptsApiUrl: 'https://prompts.chat/api/prompts',
      }
    );
    assert.equal(res.ok, true);
    assert.equal(restUrls[0].includes('sort=upvotes'), true);
    assert.deepEqual(
      res.items.map((i) => ({ id: i.id, votes: i.votes })),
      [
        { id: 'r2', votes: 31 },
        { id: 'r1', votes: 23 },
      ]
    );
    assert.equal(res.nextCursor, 'page:2');

    const rpcSrc = readNorm(path.join(repoRoot, 'src', 'sdk', 'ronaDomainRpcHandlers.ts'));
    assert.ok(
      /if \(params\.action === 'promptsChatSearch'\)[\s\S]*?sort:/.test(rpcSrc),
      'promptsChatSearch RPC branch must forward sort'
    );

    const hubApp = readNorm(path.join(workspaceRoot, 'rona-mod-agent-hub', 'src', 'App.tsx'));
    const hubDts = readNorm(path.join(workspaceRoot, 'rona-mod-agent-hub', 'src', 'rona-sdk.d.ts'));
    assert.ok(hubDts.includes("export type PromptsChatSort = 'popular' | 'newest'"));
    assert.ok(hubApp.includes("useState<PromptsChatSort>('popular')"));
    assert.ok(hubApp.includes('인기순'));
    assert.ok(hubApp.includes('최신순'));
    assert.ok(hubApp.includes('data-testid="explore-card-votes"'));
    assert.ok(hubApp.includes('tabular-nums'));
  });
});

describe('Batch 28 [3]: ModelHubManageTab voice model filter & cards removed', () => {
  it('removes voice category tab, voice model lists, and voice install/delete handlers', () => {
    const src = readNorm(path.join(repoRoot, 'src', 'components', 'ModelHubManageTab.tsx'));
    assert.equal(/id:\s*'voice'/.test(src), false, 'CATEGORY_TABS must not contain voice tab');
    assert.equal(/\|\s*'voice'/.test(src), false, 'ModelManageCategory must not include voice');
    assert.equal(src.includes('음성 모델'), false, 'ModelHubManageTab must not display 음성 모델');
    assert.equal(src.includes('ZONOS3-Mini'), false, 'ModelHubManageTab must not list ZONOS3-Mini');
    assert.equal(src.includes('Zipformer'), false, 'ModelHubManageTab must not list Zipformer');
    assert.equal(src.includes('androidZonosStatus'), false);
    assert.equal(src.includes('androidSherpaStatus'), false);
    assert.equal(src.includes('pcVoiceArtifacts'), false);
    assert.equal(src.includes('handleInstallVoiceModelItem'), false);
  });
});

describe('Batch 28 [4]: RONA-AI residual hardcoded accent colors cleaned up', () => {
  it('replaces legacy #0284C7/#3B9EFF/#1A7FE8/#7CC4FF with 4-theme CSS variables', () => {
    const settingsSrc = readNorm(
      path.join(repoRoot, 'src', 'components', 'settings', 'SettingsSubViews.tsx')
    );
    assert.equal(/bg-\[#0284C7\]|border-\[#0284C7\]/i.test(settingsSrc), false);

    const componentFiles = [
      'src/components/CharacterWorkshopView.tsx',
      'src/components/ChatWorkspace.tsx',
      'src/components/ChatImageAnalysisCard.tsx',
      'src/components/CartridgeVaultModal.tsx',
    ];
    for (const rel of componentFiles) {
      const src = readNorm(path.join(repoRoot, rel));
      assert.equal(
        /#3B9EFF|#1A7FE8|#7CC4FF/i.test(src),
        false,
        `${rel} must not contain legacy hardcoded blue accent colors`
      );
    }
  });
});

describe('Batch 28 [5]: Legacy 8 unused mini-app module references cleaned up', () => {
  it('removes legacy 7 modules from RONA-SDK/ota-modules.json and legacy targets from sync scripts', () => {
    const ota = JSON.parse(readNorm(path.join(workspaceRoot, 'RONA-SDK', 'ota-modules.json')));
    const ids = new Set((ota.modules || []).map((m) => m.id));
    const removed7 = [
      'rona-mod-workshop',
      'rona-mod-model-hub',
      'rona-mod-gallery',
      'rona-mod-group-chat',
      'rona-mod-memory-docs',
      'rona-mod-presets',
      'rona-mod-device-sync',
    ];
    for (const id of removed7) {
      assert.equal(ids.has(id), false, `RONA-SDK/ota-modules.json must not include ${id}`);
    }
    for (const keepId of [
      'rona-mod-encoding',
      'rona-mod-game',
      'rona-mod-lana',
      'rona-mod-media',
      'rona-mod-aicore-lab',
      'rona-mod-agent-hub',
      'rona-mod-webui-studio',
      'rona-mod-tag-dict',
    ]) {
      assert.equal(ids.has(keepId), true, `RONA-SDK/ota-modules.json must keep active module ${keepId}`);
    }

    const syncTypesSrc = readNorm(
      path.join(workspaceRoot, 'RONA-SDK', 'scripts', 'sync-sdk-types.mjs')
    );
    assert.equal(syncTypesSrc.includes('rona-mod-voice-studio'), false);
    assert.equal(syncTypesSrc.includes('rona-mod-model-hub'), false);

    const syncDesktopSrc = readNorm(
      path.join(workspaceRoot, 'rona-pc-server', 'scripts', 'sync-desktop-ui.mjs')
    );
    for (const legacyFallback of [
      'rona-mod-voice-studio',
      'rona-mod-group-chat',
      'rona-mod-memory-docs',
      'rona-mod-presets',
      'rona-mod-device-sync',
    ]) {
      assert.equal(
        syncDesktopSrc.includes(legacyFallback),
        false,
        `sync-desktop-ui.mjs must not reference ${legacyFallback}`
      );
    }

    const integratedTestSrc = readNorm(path.join(repoRoot, 'tests', 'integrated-7parts.test.mjs'));
    assert.equal(integratedTestSrc.includes('rona-mod-voice-studio'), false);

    const cartridgeStoreSrc = readNorm(path.join(repoRoot, 'src', 'utils', 'cartridgeStore.ts'));
    assert.ok(
      cartridgeStoreSrc.includes('BUILTIN_CORE_MINIAPP_MODULE_IDS'),
      'cartridgeStore.ts must keep BUILTIN_CORE_MINIAPP_MODULE_IDS compatibility guard'
    );
  });
});
