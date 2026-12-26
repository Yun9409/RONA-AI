import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runAutonomousLlmChatWithTools } from '@rona/core-ai';
import {
  getUnifiedRagEngine,
  mergeAutonomousToolRagResults,
  syncUnifiedRagIndex,
} from '@rona/core-rag-ltm';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import { isExternalCloudApiLlm } from '../src/utils/pcServerRouting.ts';
import {
  buildMobileOnlySettingsPatch,
  buildPcAllInOneSettingsPatch,
  buildPcHybridSettingsPatch,
  buildUnifiedAuxRoutingPatch,
} from '../src/utils/quickModelRouting.ts';
import {
  isBlockedWebToolUrl,
  readWebpageForAutonomousTool,
  searchWebForAutonomousTool,
  shouldUsePcServerForWebTools,
} from '../src/utils/webSearchClient.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

describe('Stage 4: 자율 웹·RAG 검색 · 보조모델 OFF 폴백 · 원탭 빠른 모델 전환 검증', () => {
  const origWindow = globalThis.window;

  beforeEach(() => {
    globalThis.window = {
      dispatchEvent: () => true,
    };
  });

  afterEach(() => {
    globalThis.window = origWindow;
  });

  it('1) PC 메인 올인원 프리셋 호출 시 모든 대상 설정이 한 번에 일괄 적용된다', () => {
    // PC 서버 주소가 비어 있으면 서버 허브 안내 플래그 반환
    const emptyRes = buildPcAllInOneSettingsPatch({
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerBaseUrl: '',
    });
    assert.equal(emptyRes.needsServerSetup, true);
    assert.deepEqual(emptyRes.patch, {});

    // PC 서버 주소가 있으면 일괄 설정 패치 생성
    const base = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: false,
      pcServerLlmActive: false,
      pcServerBaseUrl: 'http://192.168.0.50:48720',
      activeLlmRuntime: 'llama_native',
      desktopLlmTarget: 'cloud_api',
      desktopAuxTarget: 'mobile_node',
      mlKitGenAi: {
        enabled: true,
        disabledFeatures: [],
        enableAgentToolsInChat: true,
        enableSemanticGallerySearch: true,
        enableSemanticRagRerank: true,
      },
      auxiliaryModelRouting: {
        ltm: { engine: 'aicore' },
        scenePrompt: { engine: 'local_model', localModelId: 'm1' },
        utility: { engine: 'aicore' },
        autoRamGuard: true,
        ramThresholdGB: 3.5,
        auxIdleUnloadSec: 15,
        allowAiCoreCoexistWhenRamHigh: true,
      },
      autonomousToolsEnabled: false,
      autonomousWebSearchEnabled: false,
    };

    const applied = buildPcAllInOneSettingsPatch(base);
    assert.equal(applied.needsServerSetup, false);
    const merged = { ...base, ...applied.patch };

    assert.equal(merged.pcServerEnabled, true);
    assert.equal(merged.pcServerLlmActive, true);
    assert.equal(merged.activeLlmRuntime, 'api');
    assert.equal(merged.desktopLlmTarget, 'pc_cuda');
    assert.equal(merged.desktopAuxTarget, 'same_as_main');
    assert.equal(merged.mlKitGenAi?.enabled, false);
    assert.equal(merged.auxiliaryModelRouting?.autoRamGuard, false);
    assert.equal(merged.auxiliaryModelRouting?.ltm.engine, 'main');
    assert.equal(merged.auxiliaryModelRouting?.scenePrompt.engine, 'main');
    assert.equal(merged.auxiliaryModelRouting?.utility.engine, 'main');
    assert.equal(merged.autonomousToolsEnabled, true);
    assert.equal(merged.autonomousWebSearchEnabled, true);

    // PC 메인 + 모바일 보조 프리셋
    const hybrid = buildPcHybridSettingsPatch(merged);
    assert.equal(hybrid.needsServerSetup, false);
    assert.equal(hybrid.patch.mlKitGenAi?.enabled, true);
    assert.equal(hybrid.patch.auxiliaryModelRouting?.ltm.engine, 'aicore');
    assert.equal(hybrid.patch.auxiliaryModelRouting?.utility.engine, 'aicore');

    // 모바일 단독 프리셋
    const mobileOnly = buildMobileOnlySettingsPatch(merged, [
      {
        id: 'gguf-1',
        name: 'gemma-4',
        category: 'llm',
        format: 'GGUF',
        fileName: 'gemma-4.gguf',
        filePath: '/models/gemma-4.gguf',
        size: '4GB',
        quant: 'Q4_K_M',
        downloaded: true,
      },
    ]);
    assert.equal(mobileOnly.pcServerLlmActive, false);
    assert.equal(mobileOnly.pcServerImageActive, false);
    assert.equal(mobileOnly.activeLlmRuntime, 'llama_native');
    assert.equal(mobileOnly.activeLocalModelId, 'gguf-1');
    assert.equal(mobileOnly.imageBackend, 'sd');

    // 통합 보조 드롭다운 패치
    const auxAllMain = buildUnifiedAuxRoutingPatch(merged, 'main');
    assert.equal(auxAllMain.desktopAuxTarget, 'same_as_main');
    assert.equal(auxAllMain.auxiliaryModelRouting?.ltm.engine, 'main');
    assert.equal(auxAllMain.auxiliaryModelRouting?.scenePrompt.engine, 'main');
    assert.equal(auxAllMain.auxiliaryModelRouting?.utility.engine, 'main');
  });

  it('2) 보조 모델 ALL OFF PC 서버 모드에서 메인 모델이 search_lorebook 및 web_search를 자율 호출하고 RAG 결과를 실시간 병합한다', async () => {
    const card = {
      id: 'char-stage4-1',
      spec: 'charx',
      name: '유나',
      subtitle: '도서관 사서',
      creator: 'test',
      version: '1.0',
      avatar: '',
      description: '도서관을 지키는 사서',
      personality: '차분함',
      scenario: '열람실',
      firstMessage: '어서 오세요.',
      alternateGreetings: [],
      mesExample: '',
      systemPrompt: '',
      postHistoryInstructions: '',
      tags: [],
      lorebook: [
        {
          id: 'lore-vault-code',
          name: '지하 열람실 금고 암호',
          keys: ['금고암호'],
          content: '지하 열람실 금고는 은하수 별자리 순서대로 열립니다.',
          enabled: true,
          alwaysActive: false,
          constant: false,
          insertionOrder: 10,
        },
      ],
      regexScripts: [],
      assets: [],
      responseLang: '한국어',
    };
    syncUnifiedRagIndex([card], [], []);

    const pcAllInOneSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      ...buildPcAllInOneSettingsPatch({
        ...DEFAULT_ENGINE_SETTINGS,
        pcServerBaseUrl: 'http://192.168.0.50:48720',
        pcServerAccessToken: 'tok-pc',
      }).patch,
      pcServerBaseUrl: 'http://192.168.0.50:48720',
      pcServerAccessToken: 'tok-pc',
    };
    assert.equal(pcAllInOneSettings.mlKitGenAi?.enabled, false);

    // 초기 턴에서는 겹치는 단어가 없어 0건으로 시작
    let mergedRag = getUnifiedRagEngine().search({
      caller: 'solo-initial',
      mode: 'solo',
      query: '안녕 오늘 새 소식이랑 숨겨둔 것 확인해 줘',
      activeCharacterId: card.id,
      sessionId: 'sess-s4',
      excludeSelfProfileCharId: card.id,
      includeLore: true,
      includeLtm: false,
      settings: pcAllInOneSettings,
      silentPreview: true,
    });
    assert.equal(mergedRag.hits.length, 0);

    const webCalls = [];
    const mockWebFetch = async (url, init) => {
      webCalls.push({ url: String(url), body: JSON.parse(String(init?.body || '{}')) });
      return new Response(
        JSON.stringify({
          ok: true,
          query: '천문대 관측 일정',
          results: [
            {
              title: '겨울 천문대 특별 관측',
              url: 'https://astro.example.org/winter',
              snippet: '이번 주말 은하수 특별 관측회가 열립니다.',
              source: 'duckduckgo',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    let llmRound = 0;
    const mockSendChat = async () => {
      llmRound += 1;
      if (llmRound === 1) {
        return {
          text: '<tool_call>{"name":"search_lorebook","arguments":{"query":"금고암호"}}</tool_call>',
          model: 'pc-server-moe',
        };
      }
      if (llmRound === 2) {
        return {
          text: '<tool_call>{"name":"web_search","arguments":{"query":"천문대 관측 일정"}}</tool_call>',
          model: 'pc-server-moe',
        };
      }
      return {
        text: '지하 열람실 금고는 은하수 별자리 순서이고, 이번 주말 천문대 특별 관측회 일정도 확인했습니다.',
        model: 'pc-server-moe',
      };
    };

    const result = await runAutonomousLlmChatWithTools({
      settings: pcAllInOneSettings,
      systemInstruction: '사서 유나',
      messages: [{ role: 'user', content: '금고 여는 법이랑 천문대 일정 알려줘' }],
      sendChat: mockSendChat,
      tools: [
        {
          name: 'search_lorebook',
          description: '로어북 검색',
          parameters: { type: 'object', properties: { query: { type: 'string' } } },
          execute: async (args) => {
            const ragRes = getUnifiedRagEngine().search({
              caller: 'autonomous-lore',
              mode: 'solo',
              query: String(args.query || ''),
              activeCharacterId: card.id,
              sessionId: 'sess-s4',
              excludeSelfProfileCharId: card.id,
              includeLore: true,
              includeLtm: false,
              settings: pcAllInOneSettings,
              silentPreview: true,
            });
            mergedRag = mergeAutonomousToolRagResults(mergedRag, [ragRes]) || mergedRag;
            return ragRes.promptBlock || '관련 로어북 항목 없음';
          },
        },
        {
          name: 'web_search',
          description: '웹 검색',
          parameters: { type: 'object', properties: { query: { type: 'string' } } },
          execute: async (args, sig) =>
            await searchWebForAutonomousTool(
              pcAllInOneSettings,
              String(args.query || ''),
              sig,
              5,
              { fetchImpl: mockWebFetch }
            ),
        },
      ],
    });

    assert.equal(llmRound, 3);
    assert.equal(webCalls.length, 1);
    assert.equal(webCalls[0].url, 'http://192.168.0.50:48720/api/tools/web-search');
    assert.equal(mergedRag.retrievalMode, 'autonomous_tool');
    assert.equal(mergedRag.emptyReason, undefined);
    assert.ok(mergedRag.loreHits.length >= 1, '자율 도구로 찾은 로어북이 RAG 결과에 실시간 병합되어야 함');
    assert.ok(result.text.includes('은하수 별자리'));
    assert.ok(result.text.includes('천문대 특별 관측회'));
  });

  it('3) isExternalCloudApiLlm === true(OpenRouter 단독 활성) 상태에서는 webSearchClient가 로컬 PC 서버 주소를 절대 호출하지 않는다', async () => {
    globalThis.window.__RONA_DESKTOP__ = { isDesktop: true, platform: 'win32' };

    const openRouterSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'api',
      pcServerEnabled: true,
      pcServerLlmActive: false,
      pcServerBaseUrl: 'http://127.0.0.1:48720',
      desktopLlmTarget: 'cloud_api',
      llmBaseUrl: 'https://openrouter.ai/api/v1',
      llmModelName: 'google/gemini-4-neon',
      llmAccessToken: 'sk-or-v1-test',
    };

    assert.equal(isExternalCloudApiLlm(openRouterSettings), true);
    assert.equal(shouldUsePcServerForWebTools(openRouterSettings, { isDesktop: true }), false);

    const requestedUrls = [];
    const mockFetch = async (url) => {
      const s = String(url);
      requestedUrls.push(s);
      assert.equal(
        s.includes('127.0.0.1') || s.includes('48720'),
        false,
        `외부 API 격리 위반: 로컬 PC 서버 주소가 호출됨 -> ${s}`
      );
      if (s.includes('wikipedia.org')) {
        return new Response(
          JSON.stringify({
            query: {
              search: [{ title: '인공지능', snippet: '기계 학습 요약' }],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('<html><head><title>공개 문서</title></head><body><p>본문 내용</p></body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    };

    const searchOut = await searchWebForAutonomousTool(
      openRouterSettings,
      '인공지능',
      undefined,
      3,
      { fetchImpl: mockFetch, isNativeAndroid: false, isDesktop: true }
    );
    assert.equal(searchOut.ok, true);
    assert.ok(searchOut.results.length >= 1);

    const readOut = await readWebpageForAutonomousTool(
      openRouterSettings,
      'https://public.example.org/doc',
      undefined,
      2000,
      { fetchImpl: mockFetch, isNativeAndroid: false, isDesktop: true }
    );
    assert.equal(readOut.ok, true);
    assert.equal(readOut.title, '공개 문서');

    // 사설/루프백 주소 SSRF 차단 검증
    assert.equal(isBlockedWebToolUrl('http://127.0.0.1:48720/api/status'), true);
    assert.equal(isBlockedWebToolUrl('http://192.168.0.1/admin'), true);
    assert.equal(isBlockedWebToolUrl('http://169.254.169.254/latest/meta-data'), true);
    assert.equal(isBlockedWebToolUrl('http://[::1]:8080/'), true);
    await assert.rejects(
      () => readWebpageForAutonomousTool(openRouterSettings, 'http://127.0.0.1:48720/api/config', undefined, 2000, { fetchImpl: mockFetch }),
      /보안 정책/
    );
    assert.ok(requestedUrls.every((u) => !u.includes('127.0.0.1') && !u.includes('48720')));
  });

  it('4) 신규 파일(QuickModelRoutingSheet, RagContextBadge, webSearchClient)에 금지 수식어가 0건이고 3종 프리셋 및 뒤로가기 핸들러가 포함된다', () => {
    const forbidden = ['공식', '호환', '호환판', '완전판', '최종', '완전', '완벽', '초고도', '원본 기준'];
    const targetFiles = [
      path.join(repoRoot, 'src', 'components', 'QuickModelRoutingSheet.tsx'),
      path.join(repoRoot, 'src', 'components', 'RagContextBadge.tsx'),
      path.join(repoRoot, 'src', 'utils', 'webSearchClient.ts'),
      path.join(repoRoot, 'src', 'utils', 'quickModelRouting.ts'),
    ];

    for (const filePath of targetFiles) {
      const src = readFileSync(filePath, 'utf8');
      for (const word of forbidden) {
        assert.equal(
          src.includes(word),
          false,
          `금지 수식어 '${word}' 발견: ${path.relative(repoRoot, filePath)}`
        );
      }
    }

    const sheetSrc = readFileSync(targetFiles[0], 'utf8');
    assert.ok(sheetSrc.includes('data-testid="quick-preset-pc-all-in-one"'));
    assert.ok(sheetSrc.includes('data-testid="quick-preset-pc-hybrid"'));
    assert.ok(sheetSrc.includes('data-testid="quick-preset-mobile-only"'));
    assert.ok(sheetSrc.includes('useOverlayBackHandler'));

    const badgeSrc = readFileSync(targetFiles[1], 'utf8');
    assert.ok(badgeSrc.includes('어근 유사도 + 메인 모델 자율 검색'));
    assert.ok(badgeSrc.includes('시맨틱 + 키워드'));
    assert.ok(badgeSrc.includes('현재 캐릭터에 등록된 로어북이나 누적된 장기기억이 아직 없습니다.'));
  });
});
