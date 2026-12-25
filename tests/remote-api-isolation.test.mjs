import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  DEFAULT_ENGINE_SETTINGS,
  INITIAL_CHARACTERS,
  LEGACY_CHAR_ARIA_ALT_GREETING,
  LEGACY_CHAR_ARIA_DESCRIPTION,
  LEGACY_CHAR_ARIA_FIRST_MESSAGE,
  LEGACY_CHAR_ARIA_SUBTITLE,
  migrateLegacyAriaCharacter,
  migrateLegacyAriaGreetingMessages,
} from '../src/data/defaults.ts';
import {
  DEFAULT_CUSTOM_AGENTS,
  loadCustomAgents,
  reconcileActiveAgentsForExternalApiSelection,
  resolveEffectiveSettingsForCustomAgent,
  saveActiveChatAgentId,
  saveCustomAgents,
} from '../src/utils/agentHubStore.ts';
import {
  normalizePcServerSettingsPatch,
  resolveOfflineFallbackLlmSettings,
} from '../src/utils/pcServerClient.ts';
import {
  isExternalCloudApiLlm,
  runWithAuxiliaryRouting,
  sendLocalLlmChat,
} from '../src/utils/pcServerRouting.ts';
import {
  fitMessagesToContextBudget,
  getEffectiveContextSizeForRuntime,
} from '@rona/core-ai';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

const SAMPLE_LOCAL_MODEL = {
  id: 'local-gguf-1',
  name: 'gemma-4-12b',
  category: 'llm',
  format: 'GGUF',
  fileName: 'gemma-4-12b-q4_k_m.gguf',
  filePath: '/vault/gemma-4-12b-q4_k_m.gguf',
  sizeBytes: 4_000_000_000,
  size: '4.0 GB',
  quant: 'Q4_K_M',
  downloaded: true,
};

describe('원격 클라우드 API 격리 · 에이전트 inherit · 데스크톱 라우팅 · 기본 카드 아리아 회귀 검증', () => {
  const origLocalStorage = globalThis.localStorage;
  const origWindow = globalThis.window;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.localStorage = createMemoryStorage();
    globalThis.window = {
      localStorage: globalThis.localStorage,
      dispatchEvent: () => true,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };
  });

  afterEach(() => {
    globalThis.localStorage = origLocalStorage;
    globalThis.window = origWindow;
    globalThis.fetch = origFetch;
  });

  it('기본 시드 에이전트는 inherit이며 구버전 저장된 aicore 시드와 충돌 에이전트가 원격 API를 덮어쓰지 않는다', () => {
    assert.equal(DEFAULT_CUSTOM_AGENTS[0].id, 'agent-story-assistant');
    assert.equal(DEFAULT_CUSTOM_AGENTS[0].engineMode, 'inherit');

    // 구버전 localStorage에 aicore로 저장된 기본 시드 에이전트가 로드 시 inherit로 자동 마이그레이션됨
    const legacySeed = {
      ...DEFAULT_CUSTOM_AGENTS[0],
      engineMode: 'aicore',
      description: '로어북과 장기기억 도구를 연결해 캐릭터 설정과 문맥을 정밀하게 유지하는 기본 에이전트',
      systemPrompt:
        '당신은 KORA의 지능형 스토리·롤플레이 보조 에이전트입니다. 필요한 경우 연결된 도구(로어북 검색, 장기기억 검색, 장면 태그 준비)를 활용해 정확한 맥락을 바탕으로 자연스러운 한국어 응답을 작성하세요.',
    };
    globalThis.localStorage.setItem('kora_custom_agents_v1', JSON.stringify([legacySeed]));
    const loaded = loadCustomAgents();
    assert.equal(loaded[0].engineMode, 'inherit');

    const openRouterSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'api',
      pcServerLlmActive: false,
      desktopLlmTarget: 'cloud_api',
      llmBaseUrl: 'https://openrouter.ai/api/v1',
      llmModelName: 'google/gemini-4-neon',
      llmAccessToken: 'sk-or-v1-test',
    };

    // inherit 모드 -> 원격 API 유지
    const effInherit = resolveEffectiveSettingsForCustomAgent(
      openRouterSettings,
      loaded[0],
      [SAMPLE_LOCAL_MODEL],
      { isNativeAndroid: true, aiCoreAvailable: true }
    );
    assert.equal(effInherit.activeLlmRuntime, 'api');

    // local 모드에 미등록 모델 ID 지정 -> 원격 API 유지
    const effMissingLocal = resolveEffectiveSettingsForCustomAgent(
      openRouterSettings,
      { ...loaded[0], engineMode: 'local', localModelId: 'non-existent-model' },
      [SAMPLE_LOCAL_MODEL],
      { isNativeAndroid: true }
    );
    assert.equal(effMissingLocal.activeLlmRuntime, 'api');

    // non-Android(데스크톱/웹) 환경에서 local / aicore 지정 에이전트 -> 원격 API 유지
    const effDesktopLocal = resolveEffectiveSettingsForCustomAgent(
      openRouterSettings,
      { ...loaded[0], engineMode: 'local', localModelId: SAMPLE_LOCAL_MODEL.id },
      [SAMPLE_LOCAL_MODEL],
      { isNativeAndroid: false }
    );
    assert.equal(effDesktopLocal.activeLlmRuntime, 'api');

    const effUnavailableAiCore = resolveEffectiveSettingsForCustomAgent(
      openRouterSettings,
      { ...loaded[0], engineMode: 'aicore' },
      [SAMPLE_LOCAL_MODEL],
      { isNativeAndroid: true, aiCoreAvailable: false }
    );
    assert.equal(effUnavailableAiCore.activeLlmRuntime, 'api');

    // 사용자가 외부 API로 직접 전환 시 활성 에이전트의 local/aicore 강제 모드를 inherit로 정리
    const forcedAgent = {
      ...loaded[0],
      id: 'agent-custom-local',
      name: '로컬 강제 테스트',
      engineMode: 'local',
      localModelId: SAMPLE_LOCAL_MODEL.id,
    };
    saveCustomAgents([forcedAgent], { silent: true });
    saveActiveChatAgentId(forcedAgent.id, { silent: true });
    assert.equal(reconcileActiveAgentsForExternalApiSelection(), true);
    const reconciled = loadCustomAgents().find((a) => a.id === forcedAgent.id);
    assert.equal(reconciled?.engineMode, 'inherit');
  });

  it('normalizePcServerSettingsPatch와 resolveOfflineFallbackLlmSettings가 외부 API를 로컬로 강제 전환하지 않는다', () => {
    assert.deepEqual(normalizePcServerSettingsPatch({ pcServerLlmActive: true }), {
      pcServerLlmActive: true,
      activeLlmRuntime: 'api',
      desktopLlmTarget: 'pc_cuda',
    });

    assert.deepEqual(normalizePcServerSettingsPatch({ activeLlmRuntime: 'api' }), {
      activeLlmRuntime: 'api',
      pcServerLlmActive: false,
      desktopLlmTarget: 'cloud_api',
    });

    assert.deepEqual(
      normalizePcServerSettingsPatch({
        activeLlmRuntime: 'api',
        pcServerLlmActive: false,
        desktopLlmTarget: 'mobile_node',
      }),
      {
        activeLlmRuntime: 'api',
        pcServerLlmActive: false,
        desktopLlmTarget: 'mobile_node',
      }
    );

    // pcServerLlmActive !== true이면 llmBaseUrl이 비어 있거나 pcServerBaseUrl과 같아도 절대 로컬 폴백 금지
    const emptyApiUrl = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: false,
      pcServerLlmActive: false,
      pcServerBaseUrl: 'http://192.168.0.10:48720',
      llmBaseUrl: '',
      activeLlmRuntime: 'api',
    };
    assert.deepEqual(resolveOfflineFallbackLlmSettings(emptyApiUrl, [SAMPLE_LOCAL_MODEL]), {});

    const sameUrlWithoutFlag = {
      ...emptyApiUrl,
      llmBaseUrl: 'http://192.168.0.10:48720/v1',
    };
    assert.deepEqual(resolveOfflineFallbackLlmSettings(sameUrlWithoutFlag, [SAMPLE_LOCAL_MODEL]), {});

    // pcServerLlmActive === true일 때만 오프라인 폴백 수행
    const activePcServer = {
      ...emptyApiUrl,
      pcServerLlmActive: true,
    };
    assert.deepEqual(resolveOfflineFallbackLlmSettings(activePcServer, [SAMPLE_LOCAL_MODEL]), {
      pcServerLlmActive: false,
      activeLlmRuntime: 'llama_native',
      activeLocalModelId: SAMPLE_LOCAL_MODEL.id,
    });
  });

  it('데스크톱 환경에서 OpenRouter 활성 시 sendLocalLlmChat과 runWithAuxiliaryRouting이 PC CUDA 서버를 깨우지 않고 긴 프롬프트를 8K 절단 없이 전송한다', async () => {
    // RONA Desktop 환경 시뮬레이션
    globalThis.window.__RONA_DESKTOP__ = {
      platform: 'win32',
      isDesktop: true,
    };

    const requests = [];
    globalThis.fetch = async (url, init) => {
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : null;
      requests.push({ url: String(url), body: parsedBody });
      return new Response(
        JSON.stringify({
          text: '도서관 열람실 응답입니다.',
          model: 'google/gemini-4-neon',
          choices: [{ message: { content: '도서관 열람실 응답입니다.' }, finish_reason: 'stop' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const openRouterDesktopSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'api',
      pcServerEnabled: true,
      pcServerLlmActive: false,
      pcServerBaseUrl: 'http://127.0.0.1:48720',
      desktopLlmTarget: 'cloud_api',
      llmBaseUrl: 'https://openrouter.ai/api/v1',
      llmModelName: 'google/gemini-4-neon',
      llmAccessToken: 'sk-or-v1-unit-test',
      contextSize: 8192,
      streamEnabled: false,
    };

    assert.equal(isExternalCloudApiLlm(openRouterDesktopSettings), true);
    assert.equal(getEffectiveContextSizeForRuntime(openRouterDesktopSettings), 131072);

    const markerMid = 'LONG_PROMPT_MIDDLE_PRESERVED_MARKER';
    const longSystemPrompt =
      '시작 지침\n\n' +
      '도서관 세계관과 캐릭터 상세 설정입니다. '.repeat(500) +
      `\n\n${markerMid}\n\n` +
      '후반 규칙과 문체 지침입니다. '.repeat(500);
    assert.ok(longSystemPrompt.length >= 20000);

    const budgetCheck = fitMessagesToContextBudget(
      longSystemPrompt,
      [{ role: 'user', content: '안녕하세요' }],
      openRouterDesktopSettings
    );
    assert.equal(budgetCheck.effectiveContextSize, 131072);
    assert.ok(budgetCheck.inputBudget > 120000);
    assert.equal(budgetCheck.systemCompacted, false);

    // 1) 일반 채팅 전송: OpenRouter로 직행하며 시스템 프롬프트 중간 생략 없음
    const chatRes = await sendLocalLlmChat(
      openRouterDesktopSettings,
      longSystemPrompt,
      [{ role: 'user', content: '오늘 무슨 책 읽고 있어요?' }]
    );
    assert.equal(chatRes.text, '도서관 열람실 응답입니다.');
    assert.equal(requests.length, 1);
    const isProxyReq0 = requests[0].url.endsWith('/api/llm/chat');
    const req0CompletionsUrl = isProxyReq0 ? requests[0].body.completionsUrl : requests[0].url;
    const req0Payload = isProxyReq0 ? requests[0].body.payload : requests[0].body;
    assert.equal(req0CompletionsUrl, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(req0Payload.model, 'google/gemini-4-neon');
    const sentSystem = req0Payload.messages[0].content;
    assert.ok(sentSystem.includes(markerMid));
    assert.ok(!sentSystem.includes('[...컨텍스트 한도 초과로 중간 요약 생략...]'));

    // 2) 데스크톱 보조 라우팅: PC CUDA /api/auxiliary/generate로 가로채지 않고 현재 활성 원격 API(main)로 실행
    let capturedAuxSettings = null;
    let capturedMeta = null;
    await runWithAuxiliaryRouting({
      baseSettings: openRouterDesktopSettings,
      models: [SAMPLE_LOCAL_MODEL],
      taskKind: 'ltm',
      task: async (effSettings, _signal, meta) => {
        capturedAuxSettings = effSettings;
        capturedMeta = meta;
        return sendLocalLlmChat(effSettings, '요약 지침', [{ role: 'user', content: '대화 요약해 줘' }]);
      },
    });
    assert.equal(capturedAuxSettings?.activeLlmRuntime, 'api');
    assert.equal(capturedAuxSettings?.desktopAuxiliaryRoute, false);
    assert.equal(capturedMeta?.usedAuxModel, false);
    assert.equal(requests.length, 2);
    const isProxyReq1 = requests[1].url.endsWith('/api/llm/chat');
    const req1CompletionsUrl = isProxyReq1 ? requests[1].body.completionsUrl : requests[1].url;
    assert.equal(req1CompletionsUrl, 'https://openrouter.ai/api/v1/chat/completions');
    assert.ok(!requests.some((r) => r.url.includes('127.0.0.1:48720')));
    assert.ok(!requests.some((r) => r.url.includes('/api/auxiliary/generate')));
  });

  it('기본 카드 아리아의 메타 문구가 정리되고 구버전 저장 카드·초기 메시지만 선택 마이그레이션된다', () => {
    const aria = INITIAL_CHARACTERS[0];
    assert.equal(aria.id, 'char-aria-01');
    assert.ok(!aria.description.includes('.charx'));
    assert.ok(!aria.firstMessage.includes('.gguf'));
    assert.ok(!aria.firstMessage.includes('OpenRouter'));

    const legacyCard = {
      ...aria,
      name: '아리아 (샘플 캐릭터)',
      subtitle: LEGACY_CHAR_ARIA_SUBTITLE,
      description: LEGACY_CHAR_ARIA_DESCRIPTION,
      firstMessage: LEGACY_CHAR_ARIA_FIRST_MESSAGE,
      alternateGreetings: [LEGACY_CHAR_ARIA_ALT_GREETING],
    };
    const migrated = migrateLegacyAriaCharacter(legacyCard);
    assert.equal(migrated.name, '아리아');
    assert.equal(migrated.description, aria.description);
    assert.equal(migrated.firstMessage, aria.firstMessage);
    assert.deepEqual(migrated.alternateGreetings, aria.alternateGreetings);

    // 사용자가 직접 수정한 설명/인사말은 덮어쓰지 않음
    const customizedCard = {
      ...aria,
      description: '사용자가 직접 작성한 아리아 설정',
      firstMessage: '사용자가 직접 수정한 첫 인사',
    };
    assert.equal(migrateLegacyAriaCharacter(customizedCard), customizedCard);

    const legacyMsgs = [
      {
        id: 'init-char-aria-01',
        role: 'assistant',
        content: LEGACY_CHAR_ARIA_FIRST_MESSAGE,
        createdAt: '시작',
        greetingIndex: 0,
      },
      {
        id: 'msg-1735000000001',
        role: 'user',
        content: '안녕 아리아',
        createdAt: '00:01',
      },
    ];
    const migratedMsgs = migrateLegacyAriaGreetingMessages('char-aria-01', legacyMsgs);
    assert.equal(migratedMsgs[0].content, aria.firstMessage);
    assert.equal(migratedMsgs[1].content, '안녕 아리아');

    const editedMsgs = [
      {
        id: 'init-char-aria-01',
        role: 'assistant',
        content: '사용자가 수정한 인사말',
        createdAt: '시작',
        greetingIndex: 0,
      },
    ];
    assert.equal(migrateLegacyAriaGreetingMessages('char-aria-01', editedMsgs), editedMsgs);
  });
});
