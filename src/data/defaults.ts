import { DEFAULT_KOREAN_VOICE_ROUTING } from '@rona/core-ai';
import type {
  AuxiliaryModelRouting,
  CharacterCard,
  CharacterExpressionImage,
  CharxAsset,
  EmbeddingRoutingConfig,
  EngineSettings,
  GroupWorldview,
  ImagePrefixPreset,
  LocalModel,
  MlKitGenAiSettings,
  RisuPreset,
} from '../types/studio';
import { DEFAULT_SD_STUDIO_SETTINGS } from '../utils/sdStudioHelpers.ts';
import {
  DEFAULT_HAEBIT_WORLDVIEW,
  DEFAULT_SEOYEON_CHARACTER,
  HAEBIT_WORLDVIEW_ID,
  SEOYEON_ASSET_PATHS,
  SEOYEON_CHAR_ID,
  createSeoyeonExpressionImages,
  createSeoyeonSituationAssets,
} from './defaultSeoyeonPack.ts';

export {
  DEFAULT_KOREAN_VOICE_ROUTING,
  DEFAULT_HAEBIT_WORLDVIEW,
  DEFAULT_SEOYEON_CHARACTER,
  HAEBIT_WORLDVIEW_ID,
  SEOYEON_ASSET_PATHS,
  SEOYEON_CHAR_ID,
};

export const DEFAULT_AUXILIARY_MODEL_ROUTING: AuxiliaryModelRouting = {
  ltm: { engine: 'main' },
  scenePrompt: { engine: 'main' },
  utility: { engine: 'main' },
  autoRamGuard: true,
  ramThresholdGB: 3.5,
  auxIdleUnloadSec: 15,
  allowAiCoreCoexistWhenRamHigh: true,
};

export const DEFAULT_MLKIT_GENAI_SETTINGS: MlKitGenAiSettings = {
  enabled: true,
  disabledFeatures: [],
  enableAgentToolsInChat: true,
  enableSemanticGallerySearch: true,
  enableSemanticRagRerank: true,
  preferredSpeechLocale: 'ko-KR',
  preferredTtsVoice: '',
  preferredTtsRate: 1.0,
  preferredTtsPitch: 1.0,
};

export const LEGACY_CHAR_ARIA_AVATAR_PATH =
  '/src/assets/images/char_aria_portrait_1795584847344.jpg';

export const LEGACY_CHAR_ARIA_SUBTITLE =
  'RisuAI 채팅 테스트용 기본 카드 · 상단 버튼으로 .charx / .risup / .risum 불러오기';

export const LEGACY_CHAR_ARIA_DESCRIPTION =
  '심야 도서관 열람실에서 이야기를 나누는 차분하고 재치 있는 대화 파트너. 사용자가 .charx 캐릭터 카드를 불러오기 전, 모델 연결과 응답 속도를 바로 테스트할 수 있도록 제공되는 기본 카드입니다.';

export const LEGACY_CHAR_ARIA_FIRST_MESSAGE =
  '따뜻한 스탠드 불빛 아래 노트 페이지가 조용히 넘어갑니다. 아리아가 부드럽게 미소 지으며 인사합니다.\n\n"안녕하세요! 상단에서 폰에 있는 로컬 모델(.gguf / .litertlm)이나 OpenRouter 모델을 고르시면 바로 대화를 시작할 수 있어요. 원하시는 .charx 캐릭터나 .risup 프리셋도 상단 버튼으로 바로 불러와 보세요."';

export const LEGACY_CHAR_ARIA_ALT_GREETING =
  '도서관 창밖으로 잔잔한 밤비가 내립니다. 아리아가 머그잔을 밀어놓으며 말합니다.\n\n"테스트 준비 완료됐어요. 오늘은 어떤 이야기로 시작해 볼까요?"';

export function migrateLegacyAriaCharacter(card: CharacterCard): CharacterCard {
  if (!card) return card;
  const nextAvatar =
    card.avatar === LEGACY_CHAR_ARIA_AVATAR_PATH ? GENERATED_ASSETS.charAria : card.avatar;
  if (card.id !== 'char-aria-01') {
    return nextAvatar !== card.avatar ? { ...card, avatar: nextAvatar } : card;
  }
  const defaultAria = INITIAL_CHARACTERS[0];
  const nextName = card.name === '아리아 (샘플 캐릭터)' ? defaultAria.name : card.name;
  const nextSubtitle =
    card.subtitle === LEGACY_CHAR_ARIA_SUBTITLE ? defaultAria.subtitle : card.subtitle;
  const nextDescription =
    card.description === LEGACY_CHAR_ARIA_DESCRIPTION
      ? defaultAria.description
      : card.description;
  const nextFirstMessage =
    card.firstMessage === LEGACY_CHAR_ARIA_FIRST_MESSAGE
      ? defaultAria.firstMessage
      : card.firstMessage;
  const nextAlternateGreetings =
    Array.isArray(card.alternateGreetings) &&
    card.alternateGreetings.length === 1 &&
    card.alternateGreetings[0] === LEGACY_CHAR_ARIA_ALT_GREETING
      ? [...defaultAria.alternateGreetings]
      : card.alternateGreetings;

  if (
    nextAvatar === card.avatar &&
    nextName === card.name &&
    nextSubtitle === card.subtitle &&
    nextDescription === card.description &&
    nextFirstMessage === card.firstMessage &&
    nextAlternateGreetings === card.alternateGreetings
  ) {
    return card;
  }
  return {
    ...card,
    avatar: nextAvatar,
    name: nextName,
    subtitle: nextSubtitle,
    description: nextDescription,
    firstMessage: nextFirstMessage,
    alternateGreetings: nextAlternateGreetings,
  };
}

export function migrateLegacyAriaGreetingMessages<
  T extends { id?: string; role?: string; content: string; createdAt?: string; greetingIndex?: number },
>(charId: string, messages: T[]): T[] {
  if (charId !== 'char-aria-01' || !Array.isArray(messages) || messages.length === 0) {
    return messages;
  }
  const defaultFirstMessage = INITIAL_CHARACTERS[0].firstMessage;
  let changed = false;
  const next = messages.map((m) => {
    if (
      m &&
      m.role === 'assistant' &&
      m.content === LEGACY_CHAR_ARIA_FIRST_MESSAGE &&
      (m.id === 'init-char-aria-01' ||
        (m.greetingIndex === 0 && (m.createdAt || '').trim() === '시작'))
    ) {
      changed = true;
      return { ...m, content: defaultFirstMessage };
    }
    return m;
  });
  return changed ? next : messages;
}

export const GENERATED_ASSETS = {
  charAria: '/icons/char-aria-avatar.webp',
  charSeoyeon: SEOYEON_ASSET_PATHS.avatar,
};

export function getBundledDefaultCharMedia(charId: string): {
  avatar: string;
  assets: CharxAsset[];
  expressionImages: Record<string, CharacterExpressionImage>;
} | null {
  if (charId === SEOYEON_CHAR_ID) {
    return {
      avatar: SEOYEON_ASSET_PATHS.avatar,
      assets: createSeoyeonSituationAssets(),
      expressionImages: createSeoyeonExpressionImages(),
    };
  }
  return null;
}

export function ensureDefaultWorldviewsPresent(
  existing: GroupWorldview[],
  isTombstoned?: (worldviewId: string) => boolean
): GroupWorldview[] {
  const list = Array.isArray(existing) ? existing : [];
  if (list.some((w) => w?.id === HAEBIT_WORLDVIEW_ID)) return list;
  if (isTombstoned?.(HAEBIT_WORLDVIEW_ID)) return list;
  return [...list, DEFAULT_HAEBIT_WORLDVIEW];
}

/**
 * Starts strictly empty — ONLY real LLM / Image model files scanned or picked from the user's device appear in "로컬 모델".
 */
export const INITIAL_MODELS: LocalModel[] = [];

export const DEFAULT_IMAGE_PREFIX_PRESETS: ImagePrefixPreset[] = [
  { id: 'none', label: '사용 안 함', prefix: '' },
  {
    id: 'anime2d',
    label: '2D 애니',
    prefix: 'masterpiece, best quality, absurdres, anime illustration, clean lineart, vibrant lighting',
  },
  {
    id: 'photoreal',
    label: '실사',
    prefix: 'photorealistic, ultra-detailed, raw photo, 8k uhd, natural lighting, cinematic depth of field',
  },
  {
    id: 'semireal',
    label: '반실사',
    prefix: 'semi-realistic, digital painting, intricate details, cinematic lighting, high resolution',
  },
];

export const INITIAL_CHARACTERS: CharacterCard[] = [
  {
    id: 'char-aria-01',
    spec: 'charx',
    name: '아리아',
    subtitle: '심야 도서관 열람실의 대화 파트너',
    creator: 'RONA',
    version: '1.0',
    avatar: GENERATED_ASSETS.charAria,
    description:
      '심야 도서관 열람실에서 이야기를 나누는 차분하고 재치 있는 대화 파트너. 책과 일상 이야기, 창작 세계관 대화를 즐기며 상대의 말에 깊이 귀를 기울입니다.',
    personality: '차분함, 친절함, 자연스러운 한국어 대화',
    scenario: '늦은 밤 조용한 도서관 열람실, 따뜻한 스탠드 불빛 아래에서 대화를 시작합니다.',
    firstMessage:
      '따뜻한 스탠드 불빛 아래 노트 페이지가 조용히 넘어갑니다. 아리아가 책갈피를 꽂고 부드럽게 미소 지으며 인사합니다.\n\n"어서 오세요. 늦은 시간인데 도서관까지 발걸음해 주셨네요. 오늘은 어떤 이야기를 나누어 볼까요?"',
    alternateGreetings: [
      '도서관 창밖으로 잔잔한 밤비가 내립니다. 아리아가 머그잔을 밀어놓으며 말합니다.\n\n"비 오는 밤에는 조용히 이야기 나누기 좋죠. 오늘은 어떤 이야기로 시작해 볼까요?"',
    ],
    mesExample: '',
    systemPrompt:
      '항상 자연스럽고 매끄러운 한국어로 응답하며 캐릭터 시점을 유지하세요.',
    postHistoryInstructions: '',
    tags: ['기본 테스트', '한국어'],
    lorebook: [],
    loreSettings: {
      scanDepth: 6,
      tokenBudget: 1500,
      recursiveScanning: true,
      fullWordMatching: false,
    },
    regexScripts: [
      {
        id: 'rx-thought-strip',
        name: '내부 생각 태그 숨김',
        phase: 'editdisplay',
        pattern: '<think>[\\s\\S]*?<\\/think>\\s*',
        flags: 'gi',
        replacement: '',
        enabled: true,
      },
    ],
    assets: [],
    maxHistoryMessages: -1,
    responseLang: '한국어',
    auxStatusMode: 'off',
  },
  DEFAULT_SEOYEON_CHARACTER,
];

export const INITIAL_PRESETS: RisuPreset[] = [
  {
    id: 'preset-kora-core',
    name: '기본 롤플레이 프리셋',
    sourceFormat: 'risup',
    description: '한국어 대화 및 RisuAI .charx/.risum 카드 호환 기본 프리셋',
    systemTemplate:
      '당신은 몰입감 있는 한국어 인터랙티브 스토리텔링 파트너입니다. 캐릭터의 고유한 말투, 감정선, 공간의 디테일을 자연스럽게 묘사하며 사용자의 선택을 존중해 이야기를 이어가세요.',
    postHistory:
      '답변은 자연스러운 한국어 문단과 대사로 작성하고, 캐릭터 설정과 로어북 내용을 일관되게 유지하세요.',
    toggles: [
      {
        id: 'tgl-korean-prose',
        key: 'toggle_kr_literary',
        label: '자연스러운 한국어 문체 유지',
        group: '문체',
        enabled: true,
        promptSnippet: '번역투를 피하고 자연스러운 한국어 어순과 생동감 있는 대화체를 사용하세요.',
      },
      {
        id: 'tgl-pacing',
        key: 'toggle_no_godmod',
        label: '사용자 대사·행동 대리 작성 금지',
        group: '전개 제어',
        enabled: true,
        promptSnippet: '사용자의 대사나 행동을 대신 결정하지 말고 캐릭터의 반응만 작성하세요.',
      },
    ],
    regexScripts: [
      {
        id: 'prx-2',
        name: '중복 공백 줄 정리',
        phase: 'editoutput',
        pattern: '\\n{3,}',
        flags: 'g',
        replacement: '\n\n',
        enabled: true,
      },
    ],
  },
];

export const DEFAULT_EMBEDDING_ROUTING: EmbeddingRoutingConfig = {
  enabled: true,
  provider: 'auto_korean_best',
  pcModelId: '',
  customEndpointUrl: '',
  customModelName: '',
  customApiKey: '',
};

export const DEFAULT_ENGINE_SETTINGS: EngineSettings = {
  theme: 'dark',
  themePalette: 'arona',
  language: 'ko',
  activeLlmRuntime: 'api',
  activeLocalModelId: '',
  liteRtBackend: 'gpu',
  liteRtContextSize: 4096,
  liteRtSpeculativeDecoding: false,
  unloadLocalOnApiSwitch: true,
  autonomousToolsEnabled: true,
  autonomousWebSearchEnabled: true,

  llmBaseUrl: '',
  llmModelName: '',
  llmAccessToken: '',
  llmFetchedModels: [],
  llmExtraHeadersJson: '',
  customLlmApiPresets: [],
  providerApiKeys: {},
  rememberTokens: true,
  elevenLabsAudioTagsEnabled: true,

  pcServerEnabled: true,
  pcServerSyncOnly: false,
  pcServerLlmActive: false,
  pcServerImageActive: false,
  pcServerBaseUrl: '',
  pcServerAccessToken: '',
  pcServerLlmModelId: '',
  pcServerLlmModelLabel: '',
  pcServerSdModelId: '',
  pcServerSdModelLabel: '',
  pcServerSdVaeId: '',
  pcServerSdClipLId: '',
  pcServerSdClipGId: '',
  pcServerSdT5xxlId: '',
  pcServerSdLlmEncoderId: '',

  // Image Generation Studio (SD Studio, ComfyUI, Forge Neo, OpenRouter, NovelAI, Custom API)
  imageBackend: 'sd',
  activeLoras: [],

  sdBaseUrl: 'http://127.0.0.1:8081',
  sdModelName: '',
  sdStudio: DEFAULT_SD_STUDIO_SETTINGS,
  openRouterImageBaseUrl: 'https://openrouter.ai/api/v1',
  openRouterImageModel: 'google/gemini-nano-banana-2.1',
  novelAiBaseUrl: 'https://image.novelai.net',
  novelAiModel: 'nai-diffusion-5-full',
  forgeBaseUrl: 'http://127.0.0.1:7860',
  forgeModelName: '',
  comfyBaseUrl: 'http://127.0.0.1:8188',
  comfyModelName: '',
  comfyModelLoader: 'checkpoint',
  comfyClipName: '',
  comfyVaeName: '',
  comfyClipType: 'flux2',
  comfyCustomWorkflowJson: '',
  comfySavedWorkflows: [],
  comfySelectedWorkflowId: '',
  comfyPositiveNodeId: '',
  comfyPreserveWorkflowNegative: true,

  customImageApiUrl: '',
  customImageApiModel: '',
  customImageApiProtocol: 'openai_images',
  customImageExtraHeadersJson: '',
  sdAccessToken: '',
  imageAccessToken: '',
  novelAiAccessToken: '',
  forgeAccessToken: '',
  comfyAccessToken: '',
  customImageAccessToken: '',
  hfToken: '',
  civitaiToken: '',

  imgWidth: 1024,
  imgHeight: 1024,
  imgSteps: 28,
  imgCfgScale: 6.5,
  imgDistilledCfg: 3.5,
  imgSampler: 'euler_a',
  imgScheduler: 'karras',
  imgSeed: -1,
  imgPromptPrefix: '',
  imgPromptPrefixPresets: DEFAULT_IMAGE_PREFIX_PRESETS,
  imgPositivePrompt: '',
  imgNegativePrompt:
    'lowres, worst quality, low quality, bad anatomy, deformed hands, extra digits, blurry, watermark',
  imgDenoisingStrength: 0.65,

  userPersonaName: '사용자',
  renderRisuCustomUi: true,
  chatTextColors: {
    enabled: true,
    presetId: 'risu_classic',
    plainColor: '',
    asteriskColor: '#94A3B8',
    asteriskItalic: true,
    doubleQuoteColor: '#7DD3FC',
    singleQuoteColor: '#FCD34D',
    boldColor: '#F9A8D4',
    lightColors: {
      plainColor: '',
      asteriskColor: '#475569',
      asteriskItalic: true,
      doubleQuoteColor: '#0369A1',
      singleQuoteColor: '#B45309',
      boldColor: '#BE185D',
    },
    darkColors: {
      plainColor: '',
      asteriskColor: '#94A3B8',
      asteriskItalic: true,
      doubleQuoteColor: '#7DD3FC',
      singleQuoteColor: '#FCD34D',
      boldColor: '#F9A8D4',
    },
    applyToUserMessages: true,
  },
  preventUserImpersonation: true,
  risuAutoUpdate: true,
  risuOtaManifestUrl:
    'https://github.com/Yun9409/rona-mod-risu-bridge/releases/download/risu-latest/risu-version.json',
  componentManifestUrl:
    'https://github.com/Yun9409/RONA-AI/releases/download/kora-latest/kora-components.json',

  // On-Device llama.cpp / LiteRT-LM Loader & Memory Architecture
  contextSize: 8192,
  maxTokens: -1,
  nThreads: 4,
  nThreadsBatch: 6,
  batchSize: 512,
  ubatchSize: 256,
  nGpuLayers: -1,
  llamaAccelerator: 'auto',
  llamaMoeMode: 'auto',
  llamaNCpuMoe: 0,
  kvCacheTypeK: 'f16',
  kvCacheTypeV: 'f16',
  flashAttn: 'off',
  useMmap: true,
  useMlock: false,
  contextShift: true,
  cachePrompt: true,
  ropeFreqBase: 0,
  ropeFreqScale: 0,
  llmIdleUnloadSec: 60,
  llamaMmprojModelId: '',
  llamaMaxMemoryMode: true,
  llamaSpecNgramEnabled: false,
  llamaSpecMtpEnabled: false,
  llamaSpecMtpModelPath: '',
  llamaSpecMtpDraftMax: 2,
  llamaDraftModelPath: '',
  llamaThreads: 0,
  llamaThreadsBatch: 0,
  llamaExtraArgs: '',

  // Chat Template & Reasoning
  useJinja: true,
  chatTemplateMode: 'auto',
  customChatTemplate: '',
  systemRoleMode: 'system',
  enableThinking: true,
  reasoningEffort: 'auto',
  keepThinking: false,

  // Full Sampling Suite
  temperature: 0.8,
  dynatempRange: 0,
  dynatempExponent: 1.0,
  topP: 0.95,
  topK: 40,
  minP: 0.05,
  typicalP: 1.0,
  topNSigma: -1,
  repeatPenalty: 1.08,
  repeatPenaltyRange: 128,
  frequencyPenalty: 0,
  presencePenalty: 0,
  dryMultiplier: 0,
  dryBase: 1.75,
  dryAllowedLength: 2,
  dryPenaltyLastN: -1,
  xtcProbability: 0,
  xtcThreshold: 0.1,
  mirostat: 0,
  mirostatTau: 5.0,
  mirostatEta: 0.1,
  seed: -1,
  samplersOrder: 'penalties;dry;top_n_sigma;top_k;typ_p;top_p;min_p;xtc;temperature',
  autoStopRoleTurns: true,
  stopStrings: '',

  // Granular Chat Display & Input Preferences
  chatFontSize: 15,
  chatLineHeight: 1.65,
  chatBubbleWidth: 'normal',
  chatViewMode: 'bubble',
  showMessageTimestamps: true,
  showModelBadge: true,
  enterToSend: true,
  autoScrollOnStream: true,
  autoExpandThinking: false,
  confirmBeforeDelete: false,
  uiGlassOpacity: 'crystal',
  homeTileOpacity: 80,
  liquidGlassEnabled: true,
  smoothMotionEnabled: true,
  emotionEngineEnabled: true,
  emotionTypingBreathEnabled: true,
  showEmotionStatusBadge: true,

  // Granular Streaming, Connection & llama.cpp Diagnostics
  streamEnabled: true,
  requestTimeoutSec: 180,
  streamIdleTimeoutSec: 90,
  llamaReasoningFormat: 'deepseek',
  llamaParallelSlots: 1,
  llamaVulkanSafeMode: true,

  // Context Overflow Protection & Response Token Reservation
  contextMaxHistoryMessages: 20,
  contextReserveTokens: 1024,
  contextOverflowStrategy: 'smart_trim',
  contextKeepFirstMessage: false,

  auxiliaryModelRouting: DEFAULT_AUXILIARY_MODEL_ROUTING,
  mlKitGenAi: DEFAULT_MLKIT_GENAI_SETTINGS,
  voiceRouting: DEFAULT_KOREAN_VOICE_ROUTING,
  embeddingRouting: DEFAULT_EMBEDDING_ROUTING,
};
