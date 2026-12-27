import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import {
  getEffectiveImageBackend,
  isPcServerImage,
  resolvePcServerBase,
} from '../src/utils/pcServerClient.ts';
import {
  canAccessPcVoiceStudio,
  isExternalCloudApiLlm,
} from '../src/utils/pcServerRouting.ts';
import { applyApiSecretsToSettings } from '../src/utils/secretSyncMerge.ts';
import {
  clampHypaPreset,
  executeHypaLlmCall,
  importHypaPresetJson,
  parseHypaChatMlPrompt,
  reSummarizeHypaMemoriesAsync,
  selectHypaMemoryContextAsync,
  splitTextByHypaChunkSeparator,
  summarizeHypaChunkAsync,
} from '../src/utils/hypaMemoryEngine.ts';
import {
  applyRisuModuleRegexScripts,
  matchModuleLorebookEntries,
  resolveActiveRisuModules,
} from '../src/utils/risuModuleStore.ts';
import { assemblePresetOrderedMessages } from '../src/utils/risuChatPipeline.ts';
import { resolveEffectiveEmbeddingProvider } from '../src/utils/unifiedEmbeddingRouter.ts';
import {
  formatSdDiagBackendHeader,
  resolveServerDisconnectedSubError,
} from '../../rona-mod-lana/src/utils/sdLogDiagnostics.ts';

const originalWindow = globalThis.window;

afterEach(() => {
  if (originalWindow === undefined) {
    delete globalThis.window;
  } else {
    globalThis.window = originalWindow;
  }
});

describe('RONA 차기 통합 패치 회귀 테스트', () => {
  it('1. PC 데스크톱 라나 끊김 상태에서 127.0.0.1:8081 폴백을 차단하고 중복 배너·CUDA CUDA를 제거한다', () => {
    globalThis.window = { ronaDesktop: { isDesktop: true } };

    const desktopSdSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: true,
      pcServerImageActive: false,
      imageBackend: 'sd',
      pcServerBaseUrl: 'http://127.0.0.1:8081',
    };

    assert.equal(isPcServerImage(desktopSdSettings), true);
    assert.equal(getEffectiveImageBackend(desktopSdSettings), 'server');
    assert.equal(resolvePcServerBase(desktopSdSettings), 'http://127.0.0.1:8787');
    assert.equal(
      resolvePcServerBase({ pcServerBaseUrl: 'http://localhost:8081/v1' }),
      'http://127.0.0.1:8787'
    );

    assert.equal(formatSdDiagBackendHeader('CUDA', 'cuda'), 'CUDA');
    assert.equal(formatSdDiagBackendHeader('CUDA', 'CUDA'), 'CUDA');
    assert.equal(formatSdDiagBackendHeader('CUDA', 'DirectML'), 'CUDA DirectML');

    const title = '로컬 엔진 연결 확인 중입니다. 잠시 후 다시 시도하거나 로컬 엔진 재시작을 눌러 주세요.';
    assert.equal(resolveServerDisconnectedSubError(title, title), null);
    assert.equal(
      resolveServerDisconnectedSubError(title, '로컬 엔진 연결 확인 중입니다.'),
      null
    );
    assert.equal(
      resolveServerDisconnectedSubError(title, 'ECONNREFUSED 127.0.0.1:8787'),
      'ECONNREFUSED 127.0.0.1:8787'
    );
  });

  it('2. voiceRouting·embeddingRouting이 undefined인 초기 PC 설정에 시크릿 동기화 키가 유실 없이 병합된다', () => {
    const emptySettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      voiceRouting: undefined,
      embeddingRouting: undefined,
    };

    const next = applyApiSecretsToSettings(emptySettings, {
      elevenLabsApiKey: { value: 'el_test_key_abc', updatedAt: 1000 },
      embeddingCustomApiKey: { value: 'emb_test_key_xyz', updatedAt: 1000 },
    });

    assert.equal(next.voiceRouting?.elevenLabsApiKey, 'el_test_key_abc');
    assert.equal(next.embeddingRouting?.customApiKey, 'emb_test_key_xyz');

    const cleared = applyApiSecretsToSettings(next, {
      elevenLabsApiKey: { value: '', updatedAt: 2000, clearedAt: 2000 },
    });
    assert.equal(cleared.voiceRouting?.elevenLabsApiKey, '');
  });

  it('3. 외부 클라우드 LLM 활성 상태에서도 PC 보이스 스튜디오 관리가 열리고 모델 UI·12px 이상 규격을 지킨다', () => {
    const cloudSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'api',
      llmBaseUrl: 'https://openrouter.ai/api/v1',
      pcServerEnabled: true,
      pcServerLlmActive: false,
      pcServerBaseUrl: 'http://127.0.0.1:8787',
      desktopLlmTarget: 'cloud_api',
    };

    assert.equal(isExternalCloudApiLlm(cloudSettings), true);
    assert.equal(canAccessPcVoiceStudio(cloudSettings), true);
    assert.equal(
      canAccessPcVoiceStudio({ ...cloudSettings, pcServerEnabled: false }),
      false
    );

    const voiceAppPath = path.resolve(
      import.meta.dirname,
      '../../rona-mod-voice-studio/src/App.tsx'
    );
    const voiceAppSrc = fs.readFileSync(voiceAppPath, 'utf8');
    assert.ok(voiceAppSrc.includes('voice-studio-engine-models-accordion'));
    assert.ok(voiceAppSrc.includes('목록 다시 불러오기'));
    assert.equal(
      /text-\[(?:8|9|10|11)(?:\.\d+)?px\]/.test(voiceAppSrc),
      false,
      '보이스 스튜디오에 12px 미만 폰트 클래스가 남아 있으면 안 됩니다.'
    );
  });

  it('5. 하이파 ChatML 파싱·청크 구분자·2단계 요약·메인 모델 폴백·임베딩 순서·모듈 5단계 정규식과 로어북이 동작한다', async () => {
    // (a) ChatML parser & {{slot}} substitution
    const parsed = parseHypaChatMlPrompt(
      '<|im_start|>system\n{{char}}와 {{user}}의 대화를 요약하세요.<|im_end|>\n<|im_start|>user\n{{slot}}<|im_end|>\n<|im_start|>assistant\n요약:<|im_end|>',
      { charName: '아리아', userName: '민수', slot: '오늘 도서관에서 만났다.' }
    );
    assert.equal(parsed.isChatMl, true);
    assert.equal(parsed.systemPrompt, '아리아와 민수의 대화를 요약하세요.');
    assert.equal(parsed.messages.length, 2);
    assert.equal(parsed.messages[0].content, '오늘 도서관에서 만났다.');
    assert.equal(parsed.messages[1].role, 'assistant');

    // (b) /(?!)/ keeps text intact as a single chunk
    const intact = splitTextByHypaChunkSeparator('첫 줄\n---\n둘째 줄', '/(?!)/');
    assert.deepEqual(intact, ['첫 줄\n---\n둘째 줄']);
    const splitParts = splitTextByHypaChunkSeparator('첫 조각\n---\n둘째 조각', '/\\n---\\n/');
    assert.deepEqual(splitParts, ['첫 조각', '둘째 조각']);

    // (c) RisuAI 사람인가? style preset import preserves ratios & options
    const imported = importHypaPresetJson(
      JSON.stringify({
        name: '사람인가?',
        summarizationPrompt: '<|im_start|>system\n요약<|im_end|>\n<|im_start|>user\n{{slot}}<|im_end|>',
        reSummarizationPrompt: '<|im_start|>system\n재요약<|im_end|>\n<|im_start|>user\n{{slot}}<|im_end|>',
        memoryTokensRatio: 0.25,
        extraSummarizationRatio: 0.1,
        maxChatsPerSummary: 6,
        queryChatCount: 4,
        chunkSeparatorRegex: '/(?!)/',
        recentMemoryRatio: 0.4,
        similarMemoryRatio: 0.4,
        randomMemoryRatio: 0.2,
        preserveOrphanedMemory: true,
        applyRegexOnRegenerate: true,
        doNotSummarizeUserMessage: true,
      })
    );
    assert.equal(imported.name, '사람인가?');
    assert.equal(imported.doNotSummarizeUserMessage, true);
    assert.equal(imported.preserveOrphanedMemory, true);
    assert.equal(imported.applyRegexOnRegenerate, true);
    assert.equal(imported.chunkSeparatorRegex, '/(?!)/');
    assert.equal(
      Math.round((imported.recentRatio + imported.similarityRatio + (imported.randomRatio || 0)) * 100),
      100
    );

    // (d) Aux failure (AI Core / MLKit OFF) falls back seamlessly to active main model
    const calls = [];
    const fallbackRes = await executeHypaLlmCall({
      engineSettings: DEFAULT_ENGINE_SETTINGS,
      ltmSettings: { enabled: true, summarizerEngine: 'aux' },
      preset: clampHypaPreset({ ...imported, summaryModelRole: 'aux' }),
      parsedPrompt: parsed,
      auxChatFn: async () => {
        calls.push('aux');
        throw new Error('AI Core disabled');
      },
      mainChatFn: async () => {
        calls.push('main');
        return { text: '메인 모델 요약 결과', model: 'llama-main' };
      },
    });
    assert.deepEqual(calls, ['aux', 'main']);
    assert.equal(fallbackRes.usedRole, 'main');
    assert.equal(fallbackRes.fallbackUsed, true);
    assert.equal(fallbackRes.text, '메인 모델 요약 결과');

    // (e) 2-stage summary & re-summary (also verifies doNotSummarizeUserMessage)
    const stage1 = await summarizeHypaChunkAsync({
      scope: 'solo',
      sessionId: 'sess-1',
      sessionName: '도서관 대화',
      primaryCharId: 'char-1',
      turns: [
        { speakerId: 'user', speakerName: '민수', speakerKind: 'user', content: '유저 비밀 메모' },
        { speakerId: 'char-1', speakerName: '아리아', speakerKind: 'char', content: '반가워요' },
      ],
      turnRange: [1, 2],
      preset: imported,
      engineSettings: DEFAULT_ENGINE_SETTINGS,
      ltmSettings: { enabled: true, summarizerEngine: 'main' },
      charName: '아리아',
      userName: '민수',
      mainChatFn: async (_s, _sys, msgs) => {
        const body = msgs[0]?.content || '';
        assert.equal(body.includes('유저 비밀 메모'), false, 'doNotSummarizeUserMessage must strip user turns');
        return { text: `1차요약:${body}` };
      },
    });
    assert.ok(stage1 && stage1.summary.startsWith('1차요약:아리아: 반가워요'));
    const stage2 = await reSummarizeHypaMemoriesAsync({
      memories: [
        stage1,
        {
          ...stage1,
          id: 'hypa-prev-1',
          summary: '이전 요약',
          detail: '이전 요약',
          turnRange: [3, 4],
        },
      ],
      preset: imported,
      engineSettings: DEFAULT_ENGINE_SETTINGS,
      ltmSettings: { enabled: true, summarizerEngine: 'main' },
      sessionId: 'sess-1',
      sessionName: '도서관 대화',
      mainChatFn: async () => ({ text: '2차통합요약' }),
    });
    assert.equal(stage2?.summary, '2차통합요약');

    // (f) Embedding order when AI Core & MLKit are OFF
    const envNative = {
      isNativeAndroid: true,
      embeddingGemmaAvailable: true,
    };
    const embedSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: true,
      pcServerBaseUrl: 'http://192.168.0.10:8787',
      pcServerLlmActive: true,
      embeddingRouting: {
        enabled: true,
        provider: 'auto_korean_best',
        pcModelId: 'bge-m3',
        customEndpointUrl: 'http://192.168.0.10:8787/v1',
        customModelName: 'text-embedding-3-small',
        customApiKey: 'key',
      },
    };
    assert.equal(resolveEffectiveEmbeddingProvider(embedSettings, envNative), 'pc_bge_m3');
    assert.equal(
      resolveEffectiveEmbeddingProvider({ ...embedSettings, pcServerEnabled: false }, envNative),
      'ondevice_embedding_gemma'
    );
    assert.equal(
      resolveEffectiveEmbeddingProvider(
        { ...embedSettings, pcServerEnabled: false },
        { isNativeAndroid: true, embeddingGemmaAvailable: false }
      ),
      'openai_compatible_embedding'
    );
    assert.equal(
      resolveEffectiveEmbeddingProvider(
        {
          ...embedSettings,
          pcServerEnabled: false,
          embeddingRouting: { ...embedSettings.embeddingRouting, customEndpointUrl: '' },
        },
        { isNativeAndroid: true, embeddingGemmaAvailable: false }
      ),
      'lexical_only'
    );

    // (g) Orphaned memory preserved during selection (and dropped when preserveOrphanedMemory=false)
    const now = new Date().toISOString();
    const orphanNode = {
      id: 'orphan-1',
      primaryCharId: 'char-1',
      sessionId: 'deleted-session-999',
      sessionName: '삭제된 세션',
      turnRange: [1, 2],
      category: 'event',
      title: '고아 기억',
      summary: '예전 약속은 금요일 오후였다.',
      detail: '예전 약속은 금요일 오후였다.',
      keywords: ['약속', '금요일'],
      emotion: '중립',
      importance: 4,
      scope: 'solo',
      participants: [{ id: 'char-1', name: '아리아', kind: 'char' }],
      interactions: [],
      createdAt: now,
      updatedAt: now,
    };
    const sel = await selectHypaMemoryContextAsync({
      memories: [orphanNode],
      queryText: '금요일 약속',
      validSessionIds: ['live-session-1'],
      scope: 'solo',
      characterId: 'char-1',
      sessionId: 'live-session-1',
      ltmSettings: {
        enabled: true,
        activeHypaPresetId: imported.id,
        hypaPresets: [{ ...imported, embeddingMode: 'lexical', preserveOrphanedMemory: true }],
      },
      engineSettings: DEFAULT_ENGINE_SETTINGS,
    });
    assert.equal(sel.selectedNodes.length, 1);
    assert.equal(sel.selectedNodes[0].id, 'orphan-1');
    const selDropped = await selectHypaMemoryContextAsync({
      memories: [orphanNode],
      queryText: '금요일 약속',
      validSessionIds: ['live-session-1'],
      scope: 'solo',
      characterId: 'char-1',
      sessionId: 'live-session-1',
      ltmSettings: {
        enabled: true,
        activeHypaPresetId: imported.id,
        hypaPresets: [{ ...imported, embeddingMode: 'lexical', preserveOrphanedMemory: false }],
      },
      engineSettings: DEFAULT_ENGINE_SETTINGS,
    });
    assert.equal(selDropped.selectedNodes.length, 0);

    // (h) Risu module priority, 5-phase regex, lorebook selective & tokenBudget, preset ordering
    const activeMods = resolveActiveRisuModules([
      { id: 'm-low', name: 'Low', enabledGlobally: true, priority: 20, regexScripts: [], lorebook: [] },
      { id: 'm-high', name: 'High', enabledGlobally: true, priority: 5, regexScripts: [], lorebook: [] },
      { id: 'm-off', name: 'Off', enabledGlobally: false, priority: 1, regexScripts: [], lorebook: [] },
    ]);
    assert.deepEqual(activeMods.map((m) => m.id), ['m-high', 'm-low']);

    const regexScripts = [
      { id: 'r1', name: 'in', phase: 'editinput', pattern: 'hi', flags: 'gi', replacement: '안녕', enabled: true },
      { id: 'r2', name: 'out', phase: 'editoutput', pattern: 'foo', flags: 'g', replacement: 'bar', enabled: true },
      { id: 'r3', name: 'regen', phase: 'regenerate', pattern: 'bar', flags: 'g', replacement: 'BAZ', enabled: true },
    ];
    assert.equal(applyRisuModuleRegexScripts('hi!', regexScripts, 'editinput'), '안녕!');
    assert.equal(
      applyRisuModuleRegexScripts('foo', regexScripts, 'editoutput', { isRegenerate: true }),
      'BAZ'
    );

    const loreHits = matchModuleLorebookEntries(
      [
        {
          id: 'l-sel',
          keys: ['마법'],
          selective: true,
          secondaryKeys: ['지팡이'],
          content: '선택적 로어북 본문',
          insertionOrder: 10,
          enabled: true,
        },
        {
          id: 'l-miss',
          keys: ['마법'],
          selective: true,
          secondaryKeys: ['검'],
          content: '매칭되면 안 됨',
          insertionOrder: 5,
          enabled: true,
        },
        {
          id: 'l-always',
          keys: [],
          alwaysActive: true,
          content: '항상 활성 로어북',
          insertionOrder: 1,
          enabled: true,
        },
      ],
      ['그녀가 마법 지팡이를 들었다.'],
      { scanDepth: 4, tokenBudget: 500 }
    );
    assert.deepEqual(loreHits.map((e) => e.id), ['l-always', 'l-sel']);

    const ordered = assemblePresetOrderedMessages({
      preset: {
        id: 'p1',
        name: '순서 프리셋',
        systemPrompt: 'sys',
        globalNote: 'gn',
        promptBlocks: [
          { id: 'b1', type: 'plain', role: 'system', content: 'BEFORE', enabled: true },
          { id: 'b2', type: 'chat', role: 'system', content: '', enabled: true },
          { id: 'b3', type: 'jailbreak', role: 'system', content: 'JB', enabled: true },
          { id: 'b4', type: 'prefill', role: 'assistant', content: 'PREFILL', enabled: true },
        ],
      },
      historyMessages: [{ role: 'user', content: '안녕' }],
      evalCbs: (s) => s,
      baseStaticSystemPrompt: 'BASE',
    });
    assert.equal(ordered.hasExplicitChatOrder, true);
    assert.equal(ordered.prefillApplied, true);
    assert.equal(ordered.messages[ordered.messages.length - 1].content, 'PREFILL');
  });
});
