import {
  DEFAULT_AUXILIARY_MODEL_ROUTING,
  DEFAULT_EMBEDDING_ROUTING,
  DEFAULT_KOREAN_VOICE_ROUTING,
  DEFAULT_MLKIT_GENAI_SETTINGS,
} from '../data/defaults';
import type {
  AuxiliaryEngineChoice,
  EngineSettings,
  LocalModel,
  SttProviderChoice,
  TtsProviderChoice,
  VoiceRoutingConfig,
} from '../types/studio';
import { hasPcServerConfigured } from './pcServerClient';
import { isExternalCloudApiLlm } from './pcServerRouting';

export interface QuickPresetResult {
  patch: Partial<EngineSettings>;
  needsServerSetup: boolean;
}

export function buildPcAllInOneSettingsPatch(settings: EngineSettings): QuickPresetResult {
  if (!settings.pcServerBaseUrl?.trim()) {
    return { patch: {}, needsServerSetup: true };
  }
  const prevRouting = settings.auxiliaryModelRouting ?? DEFAULT_AUXILIARY_MODEL_ROUTING;
  const prevMlKit = settings.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
  const prevVoice = settings.voiceRouting ?? DEFAULT_KOREAN_VOICE_ROUTING;
  const prevEmbedding = settings.embeddingRouting ?? DEFAULT_EMBEDDING_ROUTING;
  return {
    needsServerSetup: false,
    patch: {
      pcServerEnabled: true,
      pcServerLlmActive: true,
      activeLlmRuntime: 'api',
      desktopLlmTarget: 'pc_cuda',
      desktopAuxTarget: 'same_as_main',
      mlKitGenAi: {
        ...prevMlKit,
        enabled: false,
      },
      // 보조 모델은 끄되 한국어 음성(STT/TTS)과 PC BGE-M3 임베딩은 독립 활성 상태로 유지
      voiceRouting: {
        ...prevVoice,
        enabled: true,
        koreanLanguageLock: true,
      },
      embeddingRouting: {
        ...prevEmbedding,
        enabled: true,
        provider: prevEmbedding.provider === 'lexical_only' ? 'auto_korean_best' : prevEmbedding.provider || 'auto_korean_best',
      },
      auxiliaryModelRouting: {
        ...prevRouting,
        autoRamGuard: false,
        ltm: { engine: 'main' },
        scenePrompt: { engine: 'main' },
        utility: { engine: 'main' },
      },
      autonomousToolsEnabled: true,
      autonomousWebSearchEnabled: true,
    },
  };
}

export function buildPcHybridSettingsPatch(settings: EngineSettings): QuickPresetResult {
  if (!settings.pcServerBaseUrl?.trim()) {
    return { patch: {}, needsServerSetup: true };
  }
  const prevRouting = settings.auxiliaryModelRouting ?? DEFAULT_AUXILIARY_MODEL_ROUTING;
  const prevMlKit = settings.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
  return {
    needsServerSetup: false,
    patch: {
      pcServerEnabled: true,
      pcServerLlmActive: true,
      activeLlmRuntime: 'api',
      desktopLlmTarget: 'pc_cuda',
      desktopAuxTarget: 'mobile_node',
      mlKitGenAi: {
        ...prevMlKit,
        enabled: true,
      },
      auxiliaryModelRouting: {
        ...prevRouting,
        ltm: { engine: 'aicore' },
        utility: { engine: 'aicore' },
      },
    },
  };
}

export function isLiteRtLocalModel(model: Pick<LocalModel, 'format' | 'fileName'>): boolean {
  return (
    (model.format || '').toUpperCase() === 'LITERT' ||
    /\.(litertlm|task)$/i.test(model.fileName || '')
  );
}

export function buildMobileOnlySettingsPatch(
  settings: EngineSettings,
  models: ReadonlyArray<LocalModel>
): Partial<EngineSettings> {
  const localLlms = (models || []).filter(
    (m) =>
      m &&
      m.category === 'llm' &&
      Boolean(m.filePath?.trim()) &&
      !/mmproj/i.test(m.fileName || '')
  );
  const picked =
    localLlms.find((m) => m.id === settings.activeLocalModelId) ||
    localLlms[0] ||
    null;

  const prevVoice = settings.voiceRouting ?? DEFAULT_KOREAN_VOICE_ROUTING;
  const mobileTtsProvider: TtsProviderChoice =
    prevVoice.ttsProvider === 'elevenlabs_direct'
      ? 'elevenlabs_direct'
      : prevVoice.ttsProvider === 'pc_voxcpm2_tts' ||
          prevVoice.ttsProvider === 'ondevice_voxcpm2_tts'
        ? 'ondevice_voxcpm2_tts'
        : 'ondevice_qwen3_tts_clone';
  const mobileSttProvider: SttProviderChoice =
    !prevVoice.sttProvider ||
    prevVoice.sttProvider === 'auto_korean_best' ||
    prevVoice.sttProvider.startsWith('pc_')
      ? 'ondevice_sherpa_zipformer_ko'
      : prevVoice.sttProvider;
  const mobileVoiceRouting: VoiceRoutingConfig = {
    ...prevVoice,
    ttsProvider: mobileTtsProvider,
    sttProvider: mobileSttProvider,
  };

  if (picked) {
    return {
      pcServerLlmActive: false,
      pcServerImageActive: false,
      activeLlmRuntime: isLiteRtLocalModel(picked) ? 'litert_native' : 'llama_native',
      activeLocalModelId: picked.id,
      imageBackend: 'sd',
      voiceRouting: mobileVoiceRouting,
    };
  }

  return {
    pcServerLlmActive: false,
    pcServerImageActive: false,
    activeLlmRuntime: 'aicore',
    imageBackend: 'sd',
    voiceRouting: mobileVoiceRouting,
  };
}

export function buildUnifiedAuxRoutingPatch(
  settings: EngineSettings,
  engine: AuxiliaryEngineChoice,
  localModelId?: string
): Partial<EngineSettings> {
  const prevRouting = settings.auxiliaryModelRouting ?? DEFAULT_AUXILIARY_MODEL_ROUTING;
  const prevMlKit = settings.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
  const slot =
    engine === 'local_model' ? { engine, localModelId: localModelId || '' } : { engine };
  const desktopAuxTarget: EngineSettings['desktopAuxTarget'] =
    engine === 'main'
      ? 'same_as_main'
      : engine === 'aicore'
        ? 'mobile_node'
        : 'local_cuda';
  return {
    desktopAuxTarget,
    ...(engine === 'aicore' ? { mlKitGenAi: { ...prevMlKit, enabled: true } } : {}),
    auxiliaryModelRouting: {
      ...prevRouting,
      ltm: { ...slot },
      scenePrompt: { ...slot },
      utility: { ...slot },
    },
  };
}

export function buildKoreanOptimalVoicePatch(
  settings: EngineSettings,
  opts?: { preferVoxCpm2?: boolean }
): Partial<EngineSettings> {
  const prevVoice = settings.voiceRouting ?? DEFAULT_KOREAN_VOICE_ROUTING;
  const usePc = hasPcServerConfigured(settings) && !isExternalCloudApiLlm(settings);
  const preferVox =
    opts?.preferVoxCpm2 === true ||
    prevVoice.ttsProvider === 'pc_voxcpm2_tts' ||
    prevVoice.ttsProvider === 'ondevice_voxcpm2_tts';
  return {
    voiceRouting: {
      ...prevVoice,
      enabled: true,
      koreanLanguageLock: true,
      sttProvider: usePc ? 'pc_qwen3_asr' : 'ondevice_sherpa_zipformer_ko',
      ttsProvider: usePc
        ? preferVox
          ? 'pc_voxcpm2_tts'
          : 'pc_qwen3_tts_clone'
        : preferVox
          ? 'ondevice_voxcpm2_tts'
          : 'ondevice_qwen3_tts_clone',
      supertonicSteps: Math.max(4, Math.min(12, prevVoice.supertonicSteps || 6)),
    },
  };
}
