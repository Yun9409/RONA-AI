import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import {
  clearAllStoredKnowledgeDocuments,
  ingestKnowledgeDocument,
  parseKoreanDocumentClientOrServer,
} from '../src/utils/koreanDocumentStore.ts';
import { isExternalCloudApiLlm } from '../src/utils/pcServerRouting.ts';
import { buildPcAllInOneSettingsPatch } from '../src/utils/quickModelRouting.ts';
import {
  canUsePcEmbeddingServer,
  clearPersistentEmbeddingCache,
  embedTextsUnified,
  formatEmbeddingGemmaKoreanText,
  isUnifiedSemanticEmbeddingUsable,
  resetEmbeddingRouterProbeCache,
  resolveEffectiveEmbeddingProvider,
} from '../src/utils/unifiedEmbeddingRouter.ts';
import {
  clearKnowledgeDocuments,
  clearUnifiedRagEmbeddingCache,
  getUnifiedRagEngine,
  searchKnowledgeDocsForTool,
  syncUnifiedRagIndex,
} from '../src/utils/unifiedRagEngine.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

function makeConceptVector(text) {
  const s = String(text || '').normalize('NFC');
  const remoteWork = /재택|원격|집에서\s*일|홈오피스|출근\s*없이/.test(s) ? 1 : 0;
  const magic = /에테리아|하늘\s*성채|시간\s*역행|마법/.test(s) ? 1 : 0;
  const cooking = /라면|요리|레시피|국물/.test(s) ? 1 : 0;
  const vec = [remoteWork, magic, cooking, 0.05];
  const norm = Math.hypot(...vec) || 1;
  return vec.map((v) => v / norm);
}

function makeChar(id, name, worldviewId) {
  return {
    id,
    spec: 'charx',
    name,
    subtitle: '테스트 캐릭터',
    creator: 'test',
    version: '1.0',
    avatar: '',
    description: `${name} 프로필`,
    personality: '차분함',
    scenario: '일상',
    firstMessage: '안녕하세요.',
    alternateGreetings: [],
    mesExample: '',
    systemPrompt: '',
    postHistoryInstructions: '',
    tags: [],
    lorebook: [],
    regexScripts: [],
    assets: [],
    worldviewId,
    responseLang: '한국어',
  };
}

describe('Stage 3: v1.0.340 UI 핫픽스 · 통합 한국어 임베딩 라우터 · 지식 문서 RAG 및 외부 API 격리', () => {
  const origWindow = globalThis.window;
  const origFetch = globalThis.fetch;

  beforeEach(async () => {
    globalThis.window = {
      dispatchEvent: () => true,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };
    resetEmbeddingRouterProbeCache();
    clearUnifiedRagEmbeddingCache();
    await clearPersistentEmbeddingCache();
    await clearAllStoredKnowledgeDocuments();
    clearKnowledgeDocuments();
  });

  afterEach(async () => {
    globalThis.window = origWindow;
    globalThis.fetch = origFetch;
    clearUnifiedRagEmbeddingCache();
    await clearPersistentEmbeddingCache();
    await clearAllStoredKnowledgeDocuments();
    clearKnowledgeDocuments();
  });

  it('1) QuickModelRoutingSheet 중복 음성 카드가 제거되어 quick-korean-voice-optimal이 정확히 1개이고, 외부 API 미설정 시 isMobileOnlyActive가 false이며 RAM 보호 괄호가 정리되었다', () => {
    const sheetSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'QuickModelRoutingSheet.tsx'),
      'utf8'
    );
    const voiceBtnMatches = sheetSrc.match(/data-testid="quick-korean-voice-optimal"/g) || [];
    assert.equal(
      voiceBtnMatches.length,
      1,
      `quick-korean-voice-optimal 버튼은 정확히 1개만 존재해야 함 (현재 ${voiceBtnMatches.length}개)`
    );

    // isMobileOnlyActive가 온디바이스 런타임 조건을 포함해 activeLlmRuntime === 'api'일 때 false가 되는지 검증
    assert.ok(
      sheetSrc.includes("settings.activeLlmRuntime === 'llama_native'") &&
        sheetSrc.includes("settings.activeLlmRuntime === 'litert_native'") &&
        sheetSrc.includes("settings.activeLlmRuntime === 'aicore'") &&
        sheetSrc.includes('const isMobileOnlyActive = isOnDeviceLlmRuntime && !serverLlmActive && !serverImageActive;'),
      'isMobileOnlyActive 판정이 온디바이스 런타임 조건을 강제해야 함'
    );

    // 실제 조건 시뮬레이션: 외부 API 미설정(activeLlmRuntime === 'api', llmBaseUrl === '')
    const unconfiguredApi = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'api',
      pcServerLlmActive: false,
      pcServerImageActive: false,
      llmBaseUrl: '',
      llmModelName: '',
    };
    const isOnDeviceLlmRuntime =
      unconfiguredApi.activeLlmRuntime === 'llama_native' ||
      unconfiguredApi.activeLlmRuntime === 'litert_native' ||
      unconfiguredApi.activeLlmRuntime === 'aicore';
    const isMobileOnlyActive =
      isOnDeviceLlmRuntime && !unconfiguredApi.pcServerLlmActive && !unconfiguredApi.pcServerImageActive;
    assert.equal(isMobileOnlyActive, false);

    // EngineSettingsView 및 AdvancedCompactSettingsView의 잔존 괄호 표기(RAM 보호 ON (3.5 GB)) 제거 확인
    const settingsSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'EngineSettingsView.tsx'),
      'utf8'
    );
    const advancedSettingsSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'settings', 'AdvancedCompactSettingsView.tsx'),
      'utf8'
    );
    assert.ok(
      !settingsSrc.includes('RAM 보호 ON ('),
      'EngineSettingsView.tsx에 RAM 보호 ON (...) 괄호 표기가 남아 있으면 안 됨'
    );
    assert.ok(
      !advancedSettingsSrc.includes('RAM 보호 ON ('),
      'AdvancedCompactSettingsView.tsx에 RAM 보호 ON (...) 괄호 표기가 남아 있으면 안 됨'
    );
    assert.ok(
      advancedSettingsSrc.includes('RAM 보호'),
      'AdvancedCompactSettingsView.tsx에 RAM 보호 섹션이 유지되어야 함'
    );

    // PC 메인 올인원 프리셋: 보조모델 OFF + PC BGE-M3 임베딩 & 한국어 음성 유지
    const allInOne = buildPcAllInOneSettingsPatch({
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerBaseUrl: 'http://127.0.0.1:48720',
    });
    assert.equal(allInOne.needsServerSetup, false);
    assert.equal(allInOne.patch.mlKitGenAi?.enabled, false);
    assert.equal(allInOne.patch.voiceRouting?.enabled, true);
    assert.equal(allInOne.patch.embeddingRouting?.enabled, true);
  });

  it('2) mlKitGenAi.enabled === false 상태에서 PC /v1/embeddings 모킹 시 hybrid_rrf로 한국어 패러프레이즈 knowledge_doc을 검색하고 영구 캐싱한다', async () => {
    const embeddingFetchUrls = [];
    globalThis.fetch = async (url, init) => {
      const urlStr = String(url);
      if (urlStr.endsWith('/v1/embeddings')) {
        embeddingFetchUrls.push(urlStr);
        const body = JSON.parse(String(init?.body || '{}'));
        const inputs = Array.isArray(body.input) ? body.input : [String(body.input ?? '')];
        return new Response(
          JSON.stringify({
            object: 'list',
            model: 'bge-m3-q8_0',
            data: inputs.map((text, index) => ({
              object: 'embedding',
              index,
              embedding: makeConceptVector(text),
            })),
            usage: { prompt_tokens: inputs.length * 4, total_tokens: inputs.length * 4 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.endsWith('/api/rag/parse-document')) {
        return new Response(JSON.stringify({ error: { message: 'fallback to client' } }), { status: 503 });
      }
      throw new Error(`Unexpected fetch: ${urlStr}`);
    };

    const pcSettingsMlKitOff = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'api',
      pcServerEnabled: true,
      pcServerLlmActive: true,
      pcServerBaseUrl: 'http://127.0.0.1:48720',
      desktopLlmTarget: 'pc_cuda',
      mlKitGenAi: {
        ...DEFAULT_ENGINE_SETTINGS.mlKitGenAi,
        enabled: false,
        enableSemanticRagRerank: false,
      },
      embeddingRouting: {
        enabled: true,
        provider: 'auto_korean_best',
      },
    };

    assert.equal(isUnifiedSemanticEmbeddingUsable(pcSettingsMlKitOff), true);

    const charA = makeChar('char-stage3-1', '유나', 'world-s3');
    syncUnifiedRagIndex([charA], [], []);

    const ingested = await ingestKnowledgeDocument({
      fileName: 'work_policy.md',
      mimeType: 'text/markdown',
      text: [
        '# 유연근무 제도',
        '원격 근무 신청은 전날 오후 5시까지 팀장 승인을 받아야 합니다.',
        '',
        '# 구내식당 안내',
        '점심 라면 레시피는 특제 육수 국물을 사용합니다.',
      ].join('\n'),
      scope: 'global',
      settings: pcSettingsMlKitOff,
    });
    assert.equal(ingested.ok, true);

    const ragRes = await getUnifiedRagEngine().searchAsync({
      caller: 'test:stage3-hybrid-rrf',
      mode: 'solo',
      query: '집에서 일하려면 어떻게 신청해?',
      activeCharacterId: charA.id,
      worldviewId: 'world-s3',
      excludeSelfProfileCharId: charA.id,
      settings: pcSettingsMlKitOff,
      silentPreview: true,
    });

    assert.equal(ragRes.retrievalMode, 'hybrid_rrf');
    assert.ok(ragRes.hits.length >= 1);
    assert.equal(ragRes.hits[0].chunk.sourceType, 'knowledge_doc');
    assert.ok(ragRes.hits[0].chunk.content.includes('원격 근무 신청'));
    assert.ok(embeddingFetchUrls.length >= 2, '첫 검색 시 문서 배치 + 쿼리 임베딩 호출 발생');

    // 캐시 재사용 검증: 동일 텍스트 재요청 시 네트워크 호출 0건 (0ms 캐시 히트)
    const beforeCached = embeddingFetchUrls.length;
    const cachedCall = await embedTextsUnified(['집에서 일하려면 어떻게 신청해?'], {
      role: 'query',
      settings: pcSettingsMlKitOff,
    });
    assert.equal(embeddingFetchUrls.length, beforeCached, '캐싱된 텍스트는 재요청 없이 즉시 반환되어야 함');
    assert.equal(cachedCall.cacheHits, 1);
    assert.equal(cachedCall.computedCount, 0);
  });

  it('3) isExternalCloudApiLlm(settings) === true일 때 임베딩 라우터와 문서 파서가 127.0.0.1:48720으로 단 1건의 요청도 보내지 않는다', async () => {
    const requestedUrls = [];
    globalThis.fetch = async (url) => {
      requestedUrls.push(String(url));
      return new Response(JSON.stringify({ ok: false }), { status: 500 });
    };

    const externalCloudSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'api',
      pcServerEnabled: true,
      pcServerLlmActive: false,
      pcServerBaseUrl: 'http://127.0.0.1:48720',
      desktopLlmTarget: 'cloud_api',
      llmBaseUrl: 'https://openrouter.ai/api/v1',
      llmModelName: 'google/gemini-4-neon',
      llmAccessToken: 'sk-or-v1-isolation',
      mlKitGenAi: {
        ...DEFAULT_ENGINE_SETTINGS.mlKitGenAi,
        enabled: false,
      },
      embeddingRouting: {
        enabled: true,
        provider: 'auto_korean_best',
      },
    };

    assert.equal(isExternalCloudApiLlm(externalCloudSettings), true);
    assert.equal(canUsePcEmbeddingServer(externalCloudSettings), false);
    assert.equal(
      resolveEffectiveEmbeddingProvider(externalCloudSettings, { isNativeAndroid: false }),
      'lexical_only'
    );
    assert.equal(
      resolveEffectiveEmbeddingProvider(externalCloudSettings, {
        isNativeAndroid: true,
        embeddingGemmaAvailable: true,
      }),
      'ondevice_embedding_gemma'
    );

    const embRes = await embedTextsUnified(['외부 API 격리 검증 문장'], {
      role: 'query',
      settings: externalCloudSettings,
      env: { isNativeAndroid: false },
    });
    assert.equal(embRes.provider, 'lexical_only');

    const docRes = await parseKoreanDocumentClientOrServer({
      fileName: 'cloud_doc.txt',
      text: '외부 클라우드 API 활성 중 로컬 문서 파싱 테스트입니다.',
      settings: externalCloudSettings,
    });
    assert.equal(docRes.ok, true);
    assert.equal(docRes.parsedBy, 'client_local');

    assert.ok(
      !requestedUrls.some((u) => u.includes('127.0.0.1:48720')),
      `외부 클라우드 API 상태에서 PC 서버로 요청이 나가면 안 됨: ${JSON.stringify(requestedUrls)}`
    );

    // 모바일 EmbeddingGemma 한국어 접두사 검증
    assert.equal(
      formatEmbeddingGemmaKoreanText('한국어'.normalize('NFD'), 'query'),
      'task: search result | query: 한국어'
    );
    assert.equal(
      formatEmbeddingGemmaKoreanText('한국어'.normalize('NFD'), 'document'),
      'title: none | text: 한국어'
    );
  });

  it('4) NFD 분리 자모(한국어) 문서 업로드 시 NFC(한국어)로 정규화되어 검색되며 신규 UI 파일에 불필요한 괄호 개발자 라벨이 없다', async () => {
    const nfdWord = '한국어'.normalize('NFD');
    const nfdText = `# ${nfdWord} 지식 문서\n\n${nfdWord} 자모 정규화가 완료된 고대 기록입니다.`.normalize('NFD');
    const bytes = new TextEncoder().encode(nfdText);

    const res = await ingestKnowledgeDocument({
      fileName: `${nfdWord}_memo.md`,
      mimeType: 'text/markdown',
      bytes,
      scope: 'global',
      settings: {
        ...DEFAULT_ENGINE_SETTINGS,
        pcServerEnabled: false,
        pcServerBaseUrl: '',
      },
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.document.docTitle, '한국어_memo');
      assert.ok(res.document.chunks[0].content.includes('한국어'));
      assert.ok(!res.document.chunks[0].content.includes('\u1112'));
    }

    const searchRes = await searchKnowledgeDocsForTool('한국어 고대 기록', {
      mode: 'solo',
      silentPreview: true,
    });
    assert.ok(searchRes.hits.length >= 1, 'NFC 정규화된 한국어 문서가 정상 검색되어야 함');
    assert.ok(searchRes.hits[0].chunk.content.includes('한국어'));

    // 신규 UI 파일(KnowledgeDocumentPanel.tsx) 및 RagContextBadge의 한국어 라벨에 괄호 개발자 표기가 없는지 검증
    const panelSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'KnowledgeDocumentPanel.tsx'),
      'utf8'
    );
    const jsxVisibleText = panelSrc
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('import ') && !line.includes('className='))
      .join('\n');
    assert.ok(
      !/>\s*[^<]*\((?:NFC|RRF|VRAM|PDF|GGUF|API|CPU|GPU|RAG|HTTP|URL)[^)]*\)[^<]*</i.test(jsxVisibleText),
      'KnowledgeDocumentPanel.tsx 노출 텍스트에 불필요한 괄호 개발자 용어가 없어야 함'
    );

    const badgeSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'RagContextBadge.tsx'),
      'utf8'
    );
    assert.ok(badgeSrc.includes("label: '문서'"));
    assert.ok(badgeSrc.includes("'하이브리드 벡터 · 어간 검색'"));
  });
});
