import {
  DEFAULT_KOREAN_VOICE_ROUTING,
  buildElevenLabsTtsPayload,
  extractKoreanSpeakableText,
  normalizeElevenLabsModelId,
  sanitizeVoiceRoutingConfig,
  splitKoreanSpeakableChunks,
  type CharacterVoiceProfile,
  type ElevenLabsModelChoice,
  type SpeechQuoteFilterChoice,
  type SttProviderChoice,
} from '@rona/core-ai';
import type {
  CharacterCard,
  EngineSettings,
  LocalModel,
  TtsProviderChoice,
  VoiceRoutingConfig,
} from '../types/studio';
import {
  encodeFloat32ToWav16BitMono,
  getLocalVoiceBlob,
} from './elevenLabsAudioConditioner';
import {
  fetchPcAudioStatus,
  synthesizeSpeechViaPcServer,
  transcribeAudioViaPcServer,
  type PcAudioStatusResponse,
} from './mobileNodeClient';
import {
  KoraOnDevice,
  getSherpaVoiceStatus,
  getZonosVoiceStatus,
  isNativeAndroidApp,
  type SherpaVoiceStatusResult,
  type ZonosVoiceStatusResult,
} from './nativeBridge';
import { normalizeKoreanTextForLocalTts } from './koreanSpeechNormalizer';
import { hasPcServerConfigured, isPcServerLlm } from './pcServerClient';
import { isExternalCloudApiLlm } from './pcServerRouting';

export interface UnifiedTtsState {
  activeItemId: string | null;
  speaking: boolean;
  engineLabel: string;
}

export interface VoiceRoutingEnvSnapshot {
  isNativeAndroid?: boolean;
  pcAudioStatus?: PcAudioStatusResponse | null;
  sherpaStatus?: SherpaVoiceStatusResult | null;
  zonosStatus?: ZonosVoiceStatusResult | null;
  localVoiceElevenLabsId?: string;
}

export interface ResolvedSttRoute {
  route: SttProviderChoice;
  usesPcServer: boolean;
  pcProvider?: string;
  sherpaModelId?: string;
  label: string;
}

export interface ResolvedTtsRoute {
  route: TtsProviderChoice;
  usesPcServer: boolean;
  pcProvider?: string;
  hasClonedVoice: boolean;
  voiceBankId?: string;
  localVoiceBlobId?: string;
  promptText?: string;
  supertonicSpeakerId: number;
  supertonicSteps: number;
  elevenLabsVoiceId?: string;
  elevenLabsModelId: ElevenLabsModelChoice;
  readNarration: boolean;
  quoteFilter: SpeechQuoteFilterChoice;
  speed: number;
  pitch: number;
  label: string;
}

const PC_STT_CHOICES = new Set<SttProviderChoice>([
  'pc_qwen3_asr',
  'pc_zipformer_ko',
  'pc_whisper_ko',
  'pc_sensevoice_ko',
]);

const PC_TTS_CHOICES = new Set<TtsProviderChoice>([
  'pc_zonos3_clone',
  'pc_supertonic3_ko',
  'pc_external_clone',
]);

export function getEffectiveVoiceRouting(settings: EngineSettings): VoiceRoutingConfig {
  const raw = settings.voiceRouting;
  const sanitized = sanitizeVoiceRoutingConfig(
    (raw ?? DEFAULT_KOREAN_VOICE_ROUTING) as Parameters<typeof sanitizeVoiceRoutingConfig>[0]
  );
  const rawProvider = raw?.ttsProvider;
  const ttsProvider: TtsProviderChoice =
    rawProvider === 'ondevice_zonos3_clone' ? 'ondevice_zonos3_clone' : sanitized.ttsProvider;
  const minStreamCharsBeforeTts =
    typeof raw?.minStreamCharsBeforeTts === 'number' && Number.isFinite(raw.minStreamCharsBeforeTts)
      ? Math.max(0, Math.min(400, Math.round(raw.minStreamCharsBeforeTts)))
      : 30;
  return {
    ...sanitized,
    ttsProvider,
    minStreamCharsBeforeTts,
  };
}

/**
 * ML Kit(보조 모델) ON/OFF와 완전히 독립된 음성 인식 가용 여부 판별.
 */
export function isUnifiedSttAvailable(settings: EngineSettings): boolean {
  const cfg = getEffectiveVoiceRouting(settings);
  return cfg.enabled !== false;
}

/**
 * ML Kit(보조 모델) ON/OFF와 완전히 독립된 음성 합성 가용 여부 판별.
 */
export function isUnifiedTtsAvailable(settings: EngineSettings): boolean {
  const cfg = getEffectiveVoiceRouting(settings);
  return cfg.enabled !== false;
}

/**
 * 외부 클라우드 API 격리 규칙:
 * isExternalCloudApiLlm(settings) === true일 때 auto_korean_best를 포함한 자동 라우팅은
 * 로컬 PC 서버(127.0.0.1:48720 등)로 절대 요청을 보내지 않는다.
 */
export function canUsePcAudioServerForStt(
  settings: EngineSettings,
  choice: SttProviderChoice
): boolean {
  if (!hasPcServerConfigured(settings)) return false;
  const isExplicitPc = PC_STT_CHOICES.has(choice);
  if (isExternalCloudApiLlm(settings)) {
    return isExplicitPc;
  }
  return isExplicitPc || isPcServerLlm(settings) || settings.pcServerEnabled !== false;
}

export function canUsePcAudioServerForTts(
  settings: EngineSettings,
  choice: TtsProviderChoice
): boolean {
  if (!hasPcServerConfigured(settings)) return false;
  const isExplicitPc = PC_TTS_CHOICES.has(choice);
  if (isExternalCloudApiLlm(settings)) {
    return isExplicitPc;
  }
  return isExplicitPc || isPcServerLlm(settings) || settings.pcServerEnabled !== false;
}

export function resolveEffectiveSttRoute(
  settings: EngineSettings,
  env: VoiceRoutingEnvSnapshot = {}
): ResolvedSttRoute {
  const cfg = getEffectiveVoiceRouting(settings);
  const nativeAndroid = env.isNativeAndroid ?? isNativeAndroidApp();
  const choice = cfg.sttProvider;
  const allowPc = canUsePcAudioServerForStt(settings, choice);
  const pcStatus = allowPc ? env.pcAudioStatus : null;
  const sherpa = nativeAndroid ? env.sherpaStatus : null;
  const zonos = nativeAndroid ? env.zonosStatus : null;
  const androidZonosReady = Boolean(nativeAndroid && (zonos?.ready || zonos?.installed));
  const pcZonosAvailable = Boolean(allowPc && (!pcStatus || pcStatus.engines?.tts?.zonos3_clone?.available));

  if (choice === 'pc_qwen3_asr' && allowPc) {
    return { route: 'pc_qwen3_asr', usesPcServer: true, pcProvider: 'qwen3_asr_local', label: 'PC Qwen3-ASR 한국어' };
  }
  if (choice === 'pc_zipformer_ko' && allowPc) {
    return { route: 'pc_zipformer_ko', usesPcServer: true, pcProvider: 'zipformer_ko_local', label: 'PC Zipformer 한국어' };
  }
  if (choice === 'pc_whisper_ko' && allowPc) {
    return { route: 'pc_whisper_ko', usesPcServer: true, pcProvider: 'whisper_local', label: 'PC Whisper 한국어' };
  }
  if (choice === 'pc_sensevoice_ko' && allowPc) {
    return { route: 'pc_sensevoice_ko', usesPcServer: true, pcProvider: 'sensevoice_ko_local', label: 'PC SenseVoice 한국어' };
  }
  if (choice === 'ondevice_sherpa_streaming_ko' && nativeAndroid) {
    return {
      route: 'ondevice_sherpa_streaming_ko',
      usesPcServer: false,
      sherpaModelId: 'streaming-zipformer-ko',
      label: '온디바이스 실시간 한국어 인식',
    };
  }
  if (choice === 'ondevice_sherpa_zipformer_ko' && nativeAndroid) {
    return {
      route: 'ondevice_sherpa_zipformer_ko',
      usesPcServer: false,
      sherpaModelId: 'zipformer-ko',
      label: '온디바이스 Zipformer 한국어',
    };
  }
  if (choice === 'ondevice_sherpa_qwen3_asr' && nativeAndroid) {
    return {
      route: 'ondevice_sherpa_qwen3_asr',
      usesPcServer: false,
      sherpaModelId: 'qwen3-asr-0.6b',
      label: '온디바이스 Qwen3-ASR 한국어',
    };
  }
  if (choice === 'ondevice_sherpa_sensevoice_ko' && nativeAndroid) {
    return {
      route: 'ondevice_sherpa_sensevoice_ko',
      usesPcServer: false,
      sherpaModelId: 'sensevoice-ko-2024-07-17',
      label: '온디바이스 SenseVoice 한국어',
    };
  }
  if (choice === 'mlkit_system' && nativeAndroid) {
    return { route: 'mlkit_system', usesPcServer: false, label: '시스템 음성 인식' };
  }
  if (choice === 'browser_web_speech') {
    return { route: 'browser_web_speech', usesPcServer: false, label: '브라우저 음성 인식' };
  }

  // auto_korean_best: PC 추천 한국어 -> 안드로이드 온디바이스 Sherpa -> 시스템 -> 브라우저
  if (allowPc && pcStatus?.engines?.stt) {
    const engines = pcStatus.engines.stt;
    if (engines.qwen3_asr_local?.available) {
      return { route: 'pc_qwen3_asr', usesPcServer: true, pcProvider: 'qwen3_asr_local', label: 'PC Qwen3-ASR 한국어' };
    }
    if (engines.zipformer_ko_local?.available) {
      return { route: 'pc_zipformer_ko', usesPcServer: true, pcProvider: 'zipformer_ko_local', label: 'PC Zipformer 한국어' };
    }
    if (engines.whisper_local?.available) {
      return { route: 'pc_whisper_ko', usesPcServer: true, pcProvider: 'whisper_local', label: 'PC Whisper 한국어' };
    }
    if (engines.sensevoice_ko_local?.available) {
      return { route: 'pc_sensevoice_ko', usesPcServer: true, pcProvider: 'sensevoice_ko_local', label: 'PC SenseVoice 한국어' };
    }
  }

  if (nativeAndroid && sherpa?.sttReady) {
    const rec = sherpa.recommendedSttModel || 'zipformer-ko';
    const route: SttProviderChoice =
      rec === 'streaming-zipformer-ko'
        ? 'ondevice_sherpa_streaming_ko'
        : rec === 'qwen3-asr-0.6b'
          ? 'ondevice_sherpa_qwen3_asr'
          : rec === 'sensevoice-ko-2024-07-17'
            ? 'ondevice_sherpa_sensevoice_ko'
            : 'ondevice_sherpa_zipformer_ko';
    return { route, usesPcServer: false, sherpaModelId: rec, label: '온디바이스 한국어 음성 인식' };
  }

  if (nativeAndroid) {
    return { route: 'mlkit_system', usesPcServer: false, label: '시스템 음성 인식' };
  }
  return { route: 'browser_web_speech', usesPcServer: false, label: '브라우저 음성 인식' };
}

export function resolveEffectiveTtsRoute(
  settings: EngineSettings,
  character?: Pick<CharacterCard, 'id' | 'name' | 'voiceProfile'> | null,
  env: VoiceRoutingEnvSnapshot = {}
): ResolvedTtsRoute {
  const cfg = getEffectiveVoiceRouting(settings);
  const profile: CharacterVoiceProfile | undefined = character?.voiceProfile;
  const nativeAndroid = env.isNativeAndroid ?? isNativeAndroidApp();
  const choice = cfg.ttsProvider;
  const allowPc = canUsePcAudioServerForTts(settings, choice);
  const pcStatus = allowPc ? env.pcAudioStatus : null;
  const sherpa = nativeAndroid ? env.sherpaStatus : null;
  const zonos = nativeAndroid ? env.zonosStatus : null;
  const androidZonosReady = Boolean(nativeAndroid && (zonos?.ready || zonos?.installed));
  const pcZonosAvailable = Boolean(allowPc && (!pcStatus || pcStatus.engines?.tts?.zonos3_clone?.available));

  const voiceBankId = profile?.voiceBankId?.trim() || undefined;
  const localVoiceBlobId = profile?.localVoiceBlobId?.trim() || undefined;
  const hasClonedVoice = Boolean(
    profile?.mode === 'cloned_voice' || voiceBankId || localVoiceBlobId
  );
  const supertonicSpeakerId =
    typeof profile?.supertonicSpeakerId === 'number'
      ? Math.max(0, Math.min(9, Math.round(profile.supertonicSpeakerId)))
      : cfg.supertonicSpeakerId;
  const supertonicSteps = cfg.supertonicSteps;
  const elevenLabsVoiceId =
    profile?.elevenLabsVoiceId?.trim() ||
    env.localVoiceElevenLabsId?.trim() ||
    cfg.elevenLabsVoiceId?.trim() ||
    undefined;
  const elevenLabsModelId: ElevenLabsModelChoice = normalizeElevenLabsModelId(
    profile?.elevenLabsModelId || cfg.elevenLabsModelId
  );
  const readNarration =
    typeof profile?.readNarration === 'boolean' ? profile.readNarration : cfg.readNarrationByDefault;
  const quoteFilter: SpeechQuoteFilterChoice =
    profile?.quoteFilter && profile.quoteFilter !== 'inherit'
      ? profile.quoteFilter
      : cfg.quoteFilter;
  const speed =
    typeof profile?.speed === 'number' && Number.isFinite(profile.speed)
      ? Math.max(0.5, Math.min(2.0, profile.speed))
      : settings.mlKitGenAi?.preferredTtsRate ?? 1.0;
  const pitch =
    typeof profile?.pitch === 'number' && Number.isFinite(profile.pitch)
      ? Math.max(0.5, Math.min(2.0, profile.pitch))
      : settings.mlKitGenAi?.preferredTtsPitch ?? 1.0;

  const baseMeta = {
    hasClonedVoice,
    voiceBankId,
    localVoiceBlobId,
    promptText: profile?.promptText,
    supertonicSpeakerId,
    supertonicSteps,
    elevenLabsVoiceId,
    elevenLabsModelId,
    readNarration,
    quoteFilter,
    speed,
    pitch,
  };

  const voiceLabelName =
    profile?.sampleLabel?.trim() ||
    cfg.elevenLabsVoiceName?.trim() ||
    character?.name?.trim() ||
    '';

  // 캐릭터 또는 전역에서 ElevenLabs 직접 합성이 선택된 경우 최우선 라우팅 (기본 시스템 TTS 추락 차단)
  const explicitElevenLabs =
    profile?.mode === 'elevenlabs_direct' ||
    (profile?.mode !== 'preset_voice' && choice === 'elevenlabs_direct');
  if (explicitElevenLabs) {
    return {
      ...baseMeta,
      route: 'elevenlabs_direct',
      usesPcServer: false,
      label: voiceLabelName ? `일레븐랩스 · ${voiceLabelName}` : '일레븐랩스 실시간 합성',
    };
  }

  // 명시적 모바일 온디바이스 ZONOS3-Mini 복제 선택 시 최우선
  if (choice === 'ondevice_zonos3_clone') {
    return {
      ...baseMeta,
      route: 'ondevice_zonos3_clone',
      usesPcServer: false,
      label: voiceLabelName ? `온디바이스 ZONOS3-Mini 복제 · ${voiceLabelName}` : '온디바이스 ZONOS3-Mini 복제 음성',
    };
  }

  // 명시적 복제 보이스 선택 시: PC ZONOS3 가용 시 PC 우선 -> PC 미연결/꺼짐 + 안드로이드 ZONOS3 준비 시 휴대폰 단독 복제
  if (choice === 'pc_zonos3_clone' || profile?.mode === 'cloned_voice') {
    if (pcZonosAvailable) {
      return {
        ...baseMeta,
        route: 'pc_zonos3_clone',
        usesPcServer: true,
        pcProvider: 'zonos3_clone',
        label: voiceLabelName ? `PC ZONOS3-Mini 복제 · ${voiceLabelName}` : 'PC ZONOS3-Mini 복제 음성',
      };
    }
    if (androidZonosReady) {
      return {
        ...baseMeta,
        route: 'ondevice_zonos3_clone',
        usesPcServer: false,
        label: voiceLabelName ? `온디바이스 ZONOS3-Mini 복제 · ${voiceLabelName}` : '온디바이스 ZONOS3-Mini 복제 음성',
      };
    }
    if (cfg.elevenLabsApiKey && elevenLabsVoiceId) {
      return {
        ...baseMeta,
        route: 'elevenlabs_direct',
        usesPcServer: false,
        label: voiceLabelName ? `일레븐랩스 · ${voiceLabelName}` : '일레븐랩스 실시간 합성',
      };
    }
    if (nativeAndroid) {
      return {
        ...baseMeta,
        route: 'ondevice_zonos3_clone',
        usesPcServer: false,
        label: voiceLabelName ? `온디바이스 ZONOS3-Mini 복제 · ${voiceLabelName}` : '온디바이스 ZONOS3-Mini 복제 음성',
      };
    }
    return {
      ...baseMeta,
      route: 'pc_zonos3_clone',
      usesPcServer: true,
      pcProvider: 'zonos3_clone',
      label: voiceLabelName ? `PC ZONOS3-Mini 복제 · ${voiceLabelName}` : 'PC ZONOS3-Mini 복제 음성',
    };
  }
  if (choice === 'pc_supertonic3_ko') {
    return {
      ...baseMeta,
      route: 'pc_supertonic3_ko',
      usesPcServer: true,
      pcProvider: 'supertonic3_ko',
      label: `PC Supertonic-3 · 한국어 화자 ${supertonicSpeakerId + 1}`,
    };
  }
  if (choice === 'pc_external_clone') {
    return {
      ...baseMeta,
      route: 'pc_external_clone',
      usesPcServer: true,
      pcProvider: 'external_clone_api',
      label: 'PC 외부 복제 서버',
    };
  }
  if (choice === 'ondevice_supertonic3_ko' || (profile?.mode === 'preset_voice' && nativeAndroid && !allowPc)) {
    return {
      ...baseMeta,
      route: 'ondevice_supertonic3_ko',
      usesPcServer: false,
      label: `온디바이스 Supertonic-3 · 한국어 화자 ${supertonicSpeakerId + 1}`,
    };
  }
  if (choice === 'mlkit_system' && nativeAndroid) {
    return {
      ...baseMeta,
      route: 'mlkit_system',
      usesPcServer: false,
      label: '기기 내장 음성 합성',
    };
  }
  if (choice === 'browser_web_speech') {
    return {
      ...baseMeta,
      route: 'browser_web_speech',
      usesPcServer: false,
      label: '브라우저 음성 합성',
    };
  }

  // auto_korean_best 자동 선택
  if (allowPc) {
    const pcEngines = pcStatus?.engines?.tts;
    if (hasClonedVoice) {
      if (!pcStatus || pcEngines?.zonos3_clone?.available) {
        return {
          ...baseMeta,
          route: 'pc_zonos3_clone',
          usesPcServer: true,
          pcProvider: 'zonos3_clone',
          label: voiceLabelName ? `PC ZONOS3-Mini 복제 · ${voiceLabelName}` : 'PC ZONOS3-Mini 복제 음성',
        };
      }
      if (pcEngines?.external_clone_api?.available || cfg.externalCloneApiUrl) {
        return {
          ...baseMeta,
          route: 'pc_external_clone',
          usesPcServer: true,
          pcProvider: 'external_clone_api',
          label: 'PC 외부 복제 서버',
        };
      }
      if (cfg.elevenLabsApiKey && elevenLabsVoiceId) {
        return {
          ...baseMeta,
          route: 'elevenlabs_direct',
          usesPcServer: false,
          label: voiceLabelName ? `일레븐랩스 · ${voiceLabelName}` : '일레븐랩스 실시간 합성',
        };
      }
    }
    if (!pcStatus || pcEngines?.supertonic3_ko?.available) {
      return {
        ...baseMeta,
        route: 'pc_supertonic3_ko',
        usesPcServer: true,
        pcProvider: 'supertonic3_ko',
        label: `PC Supertonic-3 · 한국어 화자 ${supertonicSpeakerId + 1}`,
      };
    }
    if (pcEngines?.zonos3_clone?.available) {
      return {
        ...baseMeta,
        route: 'pc_zonos3_clone',
        usesPcServer: true,
        pcProvider: 'zonos3_clone',
        label: voiceLabelName ? `PC ZONOS3-Mini 복제 · ${voiceLabelName}` : 'PC ZONOS3-Mini 복제 음성',
      };
    }
  }

  if (hasClonedVoice && androidZonosReady) {
    return {
      ...baseMeta,
      route: 'ondevice_zonos3_clone',
      usesPcServer: false,
      label: voiceLabelName ? `온디바이스 ZONOS3-Mini 복제 · ${voiceLabelName}` : '온디바이스 ZONOS3-Mini 복제 음성',
    };
  }
  if (hasClonedVoice && cfg.elevenLabsApiKey && elevenLabsVoiceId) {
    return {
      ...baseMeta,
      route: 'elevenlabs_direct',
      usesPcServer: false,
      label: voiceLabelName ? `일레븐랩스 · ${voiceLabelName}` : '일레븐랩스 실시간 합성',
    };
  }
  if (nativeAndroid && sherpa?.ttsReady) {
    return {
      ...baseMeta,
      route: 'ondevice_supertonic3_ko',
      usesPcServer: false,
      label: `온디바이스 Supertonic-3 · 한국어 화자 ${supertonicSpeakerId + 1}`,
    };
  }
  if (cfg.elevenLabsApiKey && elevenLabsVoiceId) {
    return {
      ...baseMeta,
      route: 'elevenlabs_direct',
      usesPcServer: false,
      label: voiceLabelName ? `일레븐랩스 · ${voiceLabelName}` : '일레븐랩스 실시간 합성',
    };
  }
  return {
    ...baseMeta,
    route: nativeAndroid ? 'ondevice_supertonic3_ko' : 'pc_supertonic3_ko',
    usesPcServer: !nativeAndroid,
    label: nativeAndroid
      ? `온디바이스 Supertonic-3 · 한국어 화자 ${supertonicSpeakerId + 1}`
      : `PC Supertonic-3 · 한국어 화자 ${supertonicSpeakerId + 1}`,
  };
}

// ───────────────────── 전역 TTS 상태 및 순차 큐 관리 ─────────────────────

let currentTtsState: UnifiedTtsState = {
  activeItemId: null,
  speaking: false,
  engineLabel: '',
};
const ttsListeners = new Set<(st: UnifiedTtsState) => void>();
let activeAudioEl: HTMLAudioElement | null = null;
let activeAudioObjectUrl: string | null = null;
let activePlaybackGeneration = 0;

interface QueuedTtsJob {
  generation: number;
  itemId: string;
  text: string;
  settings: EngineSettings;
  character?: Pick<CharacterCard, 'id' | 'name' | 'voiceProfile'> | null;
  models?: LocalModel[];
}

const streamingQueue: QueuedTtsJob[] = [];
let queueRunning = false;

function emitTtsState(next: UnifiedTtsState): void {
  currentTtsState = next;
  for (const fn of ttsListeners) {
    try {
      fn(next);
    } catch {
      /* 리스너 오류 격리 */
    }
  }
}

export function getUnifiedTtsState(): UnifiedTtsState {
  return currentTtsState;
}

export function subscribeUnifiedTtsState(listener: (st: UnifiedTtsState) => void): () => void {
  ttsListeners.add(listener);
  listener(currentTtsState);
  return () => {
    ttsListeners.delete(listener);
  };
}

function cleanupActiveAudioElement(): void {
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.src = '';
    } catch {}
    activeAudioEl = null;
  }
  if (activeAudioObjectUrl) {
    try {
      URL.revokeObjectURL(activeAudioObjectUrl);
    } catch {}
    activeAudioObjectUrl = null;
  }
}

export async function stopUnifiedTts(): Promise<void> {
  activePlaybackGeneration += 1;
  streamingQueue.length = 0;
  cleanupActiveAudioElement();

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
  if (isNativeAndroidApp()) {
    try {
      await KoraOnDevice.stopZonosClone?.();
    } catch {}
    try {
      await KoraOnDevice.stopSherpaTts?.();
    } catch {}
    try {
      await KoraOnDevice.stopMlKitTts?.();
    } catch {}
  }
  emitTtsState({ activeItemId: null, speaking: false, engineLabel: '' });
}

function playAudioBlobOrBase64(
  input: { base64?: string; mimeType?: string; blob?: Blob },
  generation: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (generation !== activePlaybackGeneration) {
      resolve();
      return;
    }
    cleanupActiveAudioElement();
    let src = '';
    if (input.blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      activeAudioObjectUrl = URL.createObjectURL(input.blob);
      src = activeAudioObjectUrl;
    } else if (input.base64) {
      src = `data:${input.mimeType || 'audio/wav'};base64,${input.base64}`;
    } else {
      resolve();
      return;
    }

    const audio = new Audio(src);
    activeAudioEl = audio;
    const finish = () => {
      if (activeAudioEl === audio) {
        cleanupActiveAudioElement();
      }
      resolve();
    };
    audio.onended = finish;
    audio.onerror = () => {
      if (activeAudioEl === audio) cleanupActiveAudioElement();
      reject(new Error('오디오 재생에 실패했습니다.'));
    };
    audio.play().catch((err) => {
      if (activeAudioEl === audio) cleanupActiveAudioElement();
      reject(err);
    });
  });
}

function playBrowserSpeechSynthesis(text: string, rate: number, pitch: number, generation: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (generation !== activePlaybackGeneration) {
      resolve();
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      reject(new Error('브라우저 음성 합성을 지원하지 않는 환경입니다.'));
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'ko-KR';
      utter.rate = Math.max(0.5, Math.min(2.0, rate));
      utter.pitch = Math.max(0.5, Math.min(2.0, pitch));
      const voices = window.speechSynthesis.getVoices?.() || [];
      const koVoice = voices.find((v) => v.lang.toLowerCase().startsWith('ko'));
      if (koVoice) utter.voice = koVoice;
      utter.onend = () => resolve();
      utter.onerror = () => resolve();
      window.speechSynthesis.speak(utter);
    } catch (err) {
      reject(err);
    }
  });
}

function formatElevenLabsTtsError(status: number, rawBody: string): string {
  let detail = '';
  try {
    const parsed = JSON.parse(rawBody) as {
      detail?: string | { message?: string; status?: string };
      message?: string;
    };
    if (typeof parsed.detail === 'string') {
      detail = parsed.detail;
    } else if (parsed.detail && typeof parsed.detail === 'object') {
      detail = parsed.detail.message || parsed.detail.status || '';
    } else if (typeof parsed.message === 'string') {
      detail = parsed.message;
    }
  } catch {
    detail = rawBody.trim().slice(0, 140);
  }
  if (status === 401) {
    return `ElevenLabs 인증에 실패했습니다 (HTTP 401). API 키를 확인해 주세요.`;
  }
  if (status === 402 || status === 429) {
    return detail
      ? `ElevenLabs 크레딧 또는 요청 한도를 확인해 주세요 (HTTP ${status}): ${detail}`
      : `ElevenLabs 크레딧 부족 또는 요청 한도를 초과했습니다 (HTTP ${status}).`;
  }
  if (status === 404) {
    return `선택된 ElevenLabs 보이스를 찾을 수 없습니다 (HTTP 404). 보이스 목록을 새로고침해 주세요.`;
  }
  return detail
    ? `ElevenLabs 음성 합성에 실패했습니다 (HTTP ${status}): ${detail}`
    : `ElevenLabs 음성 합성에 실패했습니다 (HTTP ${status}).`;
}

async function synthesizeAndPlayElevenLabsDirect(
  speakable: string,
  cfg: VoiceRoutingConfig,
  resolved: ResolvedTtsRoute,
  generation: number,
  throwOnFailure: boolean
): Promise<boolean> {
  if (!cfg.elevenLabsApiKey) {
    if (throwOnFailure) {
      throw new Error('ElevenLabs API 키가 설정되지 않았습니다. 보이스 스튜디오에서 API 키를 입력해 주세요.');
    }
    return false;
  }
  if (!resolved.elevenLabsVoiceId) {
    if (throwOnFailure) {
      throw new Error('장착된 ElevenLabs 보이스가 없습니다. 보이스 목록에서 보이스를 선택해 주세요.');
    }
    return false;
  }
  const payload = buildElevenLabsTtsPayload({
    text: speakable,
    modelId: resolved.elevenLabsModelId,
    languageCode: 'ko',
    koreanLanguageLock: cfg.koreanLanguageLock,
    voiceSettings: resolved.elevenLabsModelId === 'eleven_v3' ? undefined : { speed: resolved.speed },
  });
  const endpoint = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(resolved.elevenLabsVoiceId)}`;
  const sendReq = async (bodyObj: Record<string, unknown>) =>
    fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'xi-api-key': cfg.elevenLabsApiKey,
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify(bodyObj),
    });

  let res: Response;
  try {
    res = await sendReq(payload as unknown as Record<string, unknown>);
    if (!res.ok && resolved.elevenLabsModelId === 'eleven_v3' && (res.status === 400 || res.status === 422)) {
      const stripped: Record<string, unknown> = { ...(payload as unknown as Record<string, unknown>) };
      delete stripped.voice_settings;
      res = await sendReq(stripped);
    }
  } catch (err) {
    if (throwOnFailure) {
      const reason = err instanceof Error ? err.message : '네트워크 오류';
      throw new Error(`일레븐랩스 서버에 연결하지 못했습니다: ${reason}`);
    }
    return false;
  }
  if (res.ok) {
    const blob = await res.blob();
    await playAudioBlobOrBase64({ blob }, generation);
    return true;
  }
  const rawBody = await res.text().catch(() => '');
  if (throwOnFailure) {
    throw new Error(formatElevenLabsTtsError(res.status, rawBody));
  }
  return false;
}

async function synthesizeAndPlaySingleText(
  text: string,
  settings: EngineSettings,
  character: Pick<CharacterCard, 'id' | 'name' | 'voiceProfile'> | null | undefined,
  generation: number,
  opts: { isPreviewSample?: boolean; alreadyExtracted?: boolean } = {}
): Promise<void> {
  if (generation !== activePlaybackGeneration) return;
  const cfg = getEffectiveVoiceRouting(settings);
  const nativeAndroid = isNativeAndroidApp();
  const localBlobId = character?.voiceProfile?.localVoiceBlobId?.trim() || '';

  // 격리 규칙 준수: PC 오디오 상태는 PC 허용 시에만 조회, 로컬 보이스 블롭·안드로이드 ZONOS3 상태도 함께 조회
  const [pcStatus, sherpaStatus, zonosStatus, localBlob] = await Promise.all([
    canUsePcAudioServerForTts(settings, cfg.ttsProvider)
      ? fetchPcAudioStatus(settings).catch(() => null)
      : Promise.resolve(null),
    nativeAndroid ? getSherpaVoiceStatus().catch(() => null) : Promise.resolve(null),
    nativeAndroid ? getZonosVoiceStatus().catch(() => null) : Promise.resolve(null),
    localBlobId ? getLocalVoiceBlob(localBlobId).catch(() => null) : Promise.resolve(null),
  ]);

  if (generation !== activePlaybackGeneration) return;
  const resolved = resolveEffectiveTtsRoute(settings, character, {
    isNativeAndroid: nativeAndroid,
    pcAudioStatus: pcStatus,
    sherpaStatus,
    zonosStatus,
    localVoiceElevenLabsId: localBlob?.elevenLabsVoiceId?.trim() || undefined,
  });

  const preserveExpressiveTags =
    resolved.route === 'pc_supertonic3_ko' || resolved.route === 'ondevice_supertonic3_ko';

  let speakable = '';
  if (opts.alreadyExtracted) {
    speakable = extractKoreanSpeakableText(text, {
      readNarration: true,
      quoteFilter: 'none',
      preserveExpressiveTags,
    });
  } else {
    speakable = extractKoreanSpeakableText(text, {
      readNarration: resolved.readNarration,
      quoteFilter: resolved.quoteFilter,
      preserveExpressiveTags,
    });
    if (!speakable && opts.isPreviewSample && resolved.quoteFilter !== 'none') {
      speakable = extractKoreanSpeakableText(text, {
        readNarration: resolved.readNarration,
        quoteFilter: 'none',
        preserveExpressiveTags,
      });
    }
  }
  if (!speakable) return;

  emitTtsState({
    activeItemId: currentTtsState.activeItemId,
    speaking: true,
    engineLabel: resolved.label,
  });

  const allowPcNow = canUsePcAudioServerForTts(settings, cfg.ttsProvider);
  const explicitCloned =
    character?.voiceProfile?.mode === 'cloned_voice' ||
    cfg.ttsProvider === 'pc_zonos3_clone' ||
    cfg.ttsProvider === 'ondevice_zonos3_clone' ||
    cfg.ttsProvider === 'pc_external_clone';

  const runOndeviceZonosClone = async (): Promise<boolean> => {
    if (!nativeAndroid || typeof KoraOnDevice.synthesizeZonosClone !== 'function') {
      return false;
    }
    if (!zonosStatus?.ready && !zonosStatus?.installed) {
      throw new Error(
        '모바일 온디바이스 ZONOS3-Mini 무료 복제 모델이 아직 설치되지 않았습니다. 보이스 스튜디오 구역 1에서 모델을 설치해 주세요.'
      );
    }
    const voiceKey = resolved.localVoiceBlobId || resolved.voiceBankId || character?.id || 'default_voice';
    const refBase64 = localBlob?.wavBase64 || '';
    const refPath = localBlob?.savedFilePath || '';
    if (!refBase64 && !refPath) {
      throw new Error(
        '휴대폰에 저장된 복제용 WAV 음성 샘플이 없습니다. 보이스 스튜디오 구역 1에서 음성 파일을 등록해 주세요.'
      );
    }
    emitTtsState({
      activeItemId: currentTtsState.activeItemId,
      speaking: true,
      engineLabel: resolved.label.includes('ZONOS3')
        ? resolved.label
        : '온디바이스 ZONOS3-Mini 복제 음성',
    });
    const chunks = splitKoreanSpeakableChunks(speakable, 160);
    for (const chunk of chunks) {
      if (generation !== activePlaybackGeneration) return true;
      const normalizedChunk = normalizeKoreanTextForLocalTts(chunk);
      if (!normalizedChunk) continue;
      await KoraOnDevice.synthesizeZonosClone({
        text: normalizedChunk,
        voiceId: voiceKey,
        referenceWavBase64: refBase64,
        referenceWavPath: refPath,
        speed: resolved.speed,
        requestId: `zonos-tts-${generation}`,
      });
    }
    return true;
  };

  // 1) 일레븐랩스 직접 합성 (실패 시 시스템 기본 기계음으로 절대 폴백하지 않음)
  if (resolved.route === 'elevenlabs_direct') {
    await synthesizeAndPlayElevenLabsDirect(speakable, cfg, resolved, generation, true);
    return;
  }

  // 1.5) Android 온디바이스 ZONOS3-Mini 무료 음성 복제 (휴대폰 단독 0크레딧)
  if (resolved.route === 'ondevice_zonos3_clone') {
    const ok = await runOndeviceZonosClone();
    if (ok) return;
    throw new Error(
      '모바일 온디바이스 ZONOS3-Mini 복제는 Android 앱에서 지원됩니다. PC 서버를 연결하거나 일레븐랩스 보이스를 사용해 주세요.'
    );
  }

  // 2) PC 서버 TTS (ZONOS3-Mini 복제 / Supertonic-3 한국어 / 외부 복제)
  if (resolved.usesPcServer) {
    if (!allowPcNow) {
      if (explicitCloned) {
        if (cfg.elevenLabsApiKey && resolved.elevenLabsVoiceId) {
          emitTtsState({
            activeItemId: currentTtsState.activeItemId,
            speaking: true,
            engineLabel: '일레븐랩스 실시간 합성',
          });
          await synthesizeAndPlayElevenLabsDirect(speakable, cfg, resolved, generation, true);
          return;
        }
        throw new Error(
          '무료 복제 보이스 발화를 위해 PC 데스크톱 서버와 ZONOS3-Mini 모델을 연결해 주세요. 기기 단독 발화는 구역 2 실시간 장착 또는 구역 3 오프라인 기본 화자를 사용해 주세요.'
        );
      }
    } else {
      let referenceAudioBase64: string | undefined;
      let voiceId = resolved.voiceBankId;
      let promptText = resolved.promptText;
      if (!voiceId && localBlob) {
        if (localBlob.pcVoiceBankId) {
          voiceId = localBlob.pcVoiceBankId;
        } else {
          referenceAudioBase64 = localBlob.wavBase64;
        }
        if (!promptText) promptText = localBlob.promptText;
      }
      const pcText =
        resolved.route === 'pc_supertonic3_ko'
          ? normalizeKoreanTextForLocalTts(speakable)
          : speakable;
      try {
        const pcRes = await synthesizeSpeechViaPcServer(settings, {
          text: pcText,
          provider: resolved.pcProvider,
          voiceId,
          referenceAudioBase64,
          promptText,
          rate: resolved.speed,
          speakerId: resolved.supertonicSpeakerId,
          steps: resolved.supertonicSteps,
          readNarration: resolved.readNarration,
          language: 'ko',
        });
        if (pcRes.ok && pcRes.audioBase64 && pcRes.fallback !== 'browser') {
          await playAudioBlobOrBase64(
            { base64: pcRes.audioBase64, mimeType: pcRes.mimeType || 'audio/wav' },
            generation
          );
          return;
        }
      } catch (err) {
        if (explicitCloned && !(cfg.elevenLabsApiKey && resolved.elevenLabsVoiceId)) {
          const detail = err instanceof Error ? err.message : 'PC 복제 엔진 응답 실패';
          throw new Error(
            `PC ZONOS3-Mini 복제 음성 합성에 실패했습니다. PC 서버 실행 및 ZONOS3-Mini 설치 상태를 확인해 주세요. (${detail})`
          );
        }
      }
    }

    if (generation !== activePlaybackGeneration) return;
    if (explicitCloned && nativeAndroid && (zonosStatus?.ready || zonosStatus?.installed)) {
      const ok = await runOndeviceZonosClone();
      if (ok) return;
    }
    if (cfg.elevenLabsApiKey && resolved.elevenLabsVoiceId) {
      emitTtsState({
        activeItemId: currentTtsState.activeItemId,
        speaking: true,
        engineLabel: '일레븐랩스 실시간 합성',
      });
      const ok = await synthesizeAndPlayElevenLabsDirect(speakable, cfg, resolved, generation, explicitCloned);
      if (ok) return;
    }
    if (explicitCloned) {
      throw new Error(
        '복제 보이스를 재생할 PC ZONOS3-Mini 엔진이 연결되어 있지 않습니다. PC 서버 연결 후 다시 시도하거나 구역 2에서 일레븐랩스 실시간 장착을 선택해 주세요.'
      );
    }
  }

  if (generation !== activePlaybackGeneration) return;

  // 3) Android 온디바이스 Supertonic-3 한국어 (한국어 발음 정규화기 필수 통과)
  if (
    resolved.route === 'ondevice_supertonic3_ko' ||
    (cfg.ttsProvider !== 'mlkit_system' && cfg.ttsProvider !== 'browser_web_speech')
  ) {
    if (nativeAndroid && sherpaStatus?.ttsReady && typeof KoraOnDevice.synthesizeSherpaTts === 'function') {
      emitTtsState({
        activeItemId: currentTtsState.activeItemId,
        speaking: true,
        engineLabel: `온디바이스 Supertonic-3 · 한국어 화자 ${resolved.supertonicSpeakerId + 1}`,
      });
      const chunks = splitKoreanSpeakableChunks(speakable, 200);
      for (const chunk of chunks) {
        if (generation !== activePlaybackGeneration) return;
        const normalizedChunk = normalizeKoreanTextForLocalTts(chunk);
        if (!normalizedChunk) continue;
        await KoraOnDevice.synthesizeSherpaTts({
          text: normalizedChunk,
          speakerId: resolved.supertonicSpeakerId,
          steps: resolved.supertonicSteps,
          speed: resolved.speed,
          lang: 'ko',
          requestId: `sherpa-tts-${generation}`,
        });
      }
      return;
    }

    // 무단 시스템 TTS 폴백 전면 차단: 명시적으로 mlkit_system / browser_web_speech를 고르지 않았다면 명확한 사유 에러 반환
    if (nativeAndroid) {
      throw new Error(
        '온디바이스 Supertonic-3 한국어 음성 모델이 아직 설치되지 않았습니다. 보이스 스튜디오 구역 3에서 Supertonic-3 모델을 설치하거나, 구역 2에서 일레븐랩스 보이스를 장착해 주세요.'
      );
    }
    throw new Error(
      '사용 가능한 한국어 음성 엔진이 준비되지 않았습니다. PC 서버 연결 후 Supertonic-3·ZONOS3-Mini 모델을 설치하거나 일레븐랩스 보이스를 장착해 주세요.'
    );
  }

  // 4) 사용자가 직접 '기기 내장 음성 합성'을 선택한 경우에만 Android 시스템 TTS 실행
  if (resolved.route === 'mlkit_system' && nativeAndroid && typeof KoraOnDevice.synthesizeMlKitTts === 'function') {
    const normalizedLocal = normalizeKoreanTextForLocalTts(speakable);
    emitTtsState({
      activeItemId: currentTtsState.activeItemId,
      speaking: true,
      engineLabel: '기기 내장 음성 합성',
    });
    await new Promise<void>((resolve, reject) => {
      const reqId = `sys-tts-${generation}-${Date.now()}`;
      let removeHandle: { remove: () => Promise<void> } | null = null;
      const cleanup = () => {
        void removeHandle?.remove?.();
        removeHandle = null;
      };
      const start = async () => {
        if (typeof KoraOnDevice.addListener === 'function') {
          removeHandle = await KoraOnDevice.addListener('mlKitTtsEvent', (ev) => {
            if (ev.requestId && ev.requestId !== reqId) return;
            if (ev.type === 'status' && (ev.status === 'done' || ev.status === 'stop')) {
              cleanup();
              resolve();
            } else if (ev.type === 'error') {
              cleanup();
              reject(new Error(ev.message || '기기 내장 음성 출력 오류'));
            }
          });
        }
        await KoraOnDevice.synthesizeMlKitTts({
          text: normalizedLocal || speakable,
          locale: 'ko-KR',
          speechRate: resolved.speed,
          pitch: resolved.pitch,
          requestId: reqId,
        });
      };
      start().catch((err) => {
        cleanup();
        reject(err);
      });
    });
    return;
  }

  // 5) 사용자가 직접 '브라우저 음성 합성'을 선택한 경우에만 Web Speech 실행
  if (resolved.route === 'browser_web_speech') {
    const normalizedLocal = normalizeKoreanTextForLocalTts(speakable);
    emitTtsState({
      activeItemId: currentTtsState.activeItemId,
      speaking: true,
      engineLabel: '브라우저 음성 합성',
    });
    await playBrowserSpeechSynthesis(normalizedLocal || speakable, resolved.speed, resolved.pitch, generation);
    return;
  }

  throw new Error('선택된 음성 합성 엔진을 실행할 수 없습니다. 보이스 스튜디오에서 음성 엔진 설정을 확인해 주세요.');
}

export async function speakWithUnifiedTts(params: {
  itemId: string;
  text: string;
  settings: EngineSettings;
  character?: Pick<CharacterCard, 'id' | 'name' | 'voiceProfile'> | null;
  models?: LocalModel[];
  isPreviewSample?: boolean;
}): Promise<void> {
  await stopUnifiedTts();
  const generation = activePlaybackGeneration;
  emitTtsState({ activeItemId: params.itemId, speaking: true, engineLabel: '' });
  try {
    await synthesizeAndPlaySingleText(params.text, params.settings, params.character, generation, {
      isPreviewSample: params.isPreviewSample === true,
    });
  } finally {
    if (generation === activePlaybackGeneration) {
      emitTtsState({ activeItemId: null, speaking: false, engineLabel: '' });
    }
  }
}

async function drainStreamingTtsQueue(): Promise<void> {
  if (queueRunning) return;
  queueRunning = true;
  try {
    while (streamingQueue.length > 0) {
      const job = streamingQueue.shift()!;
      if (job.generation !== activePlaybackGeneration) continue;
      emitTtsState({
        activeItemId: job.itemId,
        speaking: true,
        engineLabel: currentTtsState.engineLabel,
      });
      try {
        await synthesizeAndPlaySingleText(job.text, job.settings, job.character, job.generation, {
          alreadyExtracted: true,
        });
      } catch {
        /* 스트리밍 자동 낭독 중 단일 청크 오류는 다음 문장으로 계속 진행 */
      }
    }
  } finally {
    queueRunning = false;
    if (streamingQueue.length === 0) {
      emitTtsState({ activeItemId: null, speaking: false, engineLabel: '' });
    }
  }
}

export function resetStreamingTtsQueue(): void {
  void stopUnifiedTts();
}

export function enqueueStreamingTtsSentence(params: {
  itemId: string;
  sentence: string;
  settings: EngineSettings;
  character?: Pick<CharacterCard, 'id' | 'name' | 'voiceProfile'> | null;
}): void {
  const clean = params.sentence.trim();
  if (!clean) return;
  if (!isUnifiedTtsAvailable(params.settings)) return;
  streamingQueue.push({
    generation: activePlaybackGeneration,
    itemId: params.itemId,
    text: clean,
    settings: params.settings,
    character: params.character,
  });
  void drainStreamingTtsQueue();
}

// ───────────────────── 통합 한국어 STT 세션 (PC / Android Sherpa / 브라우저) ─────────────────────

interface ActiveSttController {
  stop: () => Promise<void>;
}

let activeSttSession: ActiveSttController | null = null;

export async function stopUnifiedStt(): Promise<void> {
  const cur = activeSttSession;
  activeSttSession = null;
  if (cur) {
    await cur.stop().catch(() => undefined);
  }
}

async function startPcMicSttSession(params: {
  settings: EngineSettings;
  pcProvider?: string;
  onFinal: (text: string) => void;
  onCompleted: () => void;
  onError: (msg: string) => void;
}): Promise<ActiveSttController> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('마이크 녹음을 지원하지 않는 환경입니다.');
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const win = window as unknown as Record<string, unknown>;
  const AudioCtxCtor = (win.AudioContext || win.webkitAudioContext) as new () => AudioContext;
  const ctx = new AudioCtxCtor();
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const recordedChunks: Float32Array[] = [];
  processor.onaudioprocess = (ev) => {
    const ch = ev.inputBuffer.getChannelData(0);
    recordedChunks.push(new Float32Array(ch));
  };
  source.connect(processor);
  processor.connect(ctx.destination);

  let stopped = false;
  return {
    stop: async () => {
      if (stopped) return;
      stopped = true;
      try {
        processor.disconnect();
        source.disconnect();
        stream.getTracks().forEach((t) => t.stop());
      } catch {}
      const sr = ctx.sampleRate || 44100;
      await ctx.close().catch(() => undefined);

      const totalLen = recordedChunks.reduce((acc, a) => acc + a.length, 0);
      if (totalLen < Math.round(sr * 0.2)) {
        params.onCompleted();
        return;
      }
      const merged = new Float32Array(totalLen);
      let off = 0;
      for (const c of recordedChunks) {
        merged.set(c, off);
        off += c.length;
      }
      // 16 kHz 모노 WAV 변환
      const ratio = sr / 16000;
      const outLen = Math.max(1, Math.round(merged.length / ratio));
      const resampled = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) {
        resampled[i] = merged[Math.min(merged.length - 1, Math.floor(i * ratio))];
      }
      const wavBuf = encodeFloat32ToWav16BitMono(resampled, 16000);
      const bytes = new Uint8Array(wavBuf);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const audioBase64 = btoa(bin);
      try {
        const res = await transcribeAudioViaPcServer(params.settings, {
          audioBase64,
          mimeType: 'audio/wav',
          language: 'ko',
          provider: params.pcProvider,
        });
        if (res.ok && res.text) {
          params.onFinal(res.text);
        } else if (!res.ok && res.message) {
          params.onError(res.message);
        }
      } catch (err) {
        params.onError(err instanceof Error ? err.message : 'PC 음성 인식 요청에 실패했습니다.');
      } finally {
        params.onCompleted();
      }
    },
  };
}

export async function startUnifiedStt(params: {
  settings: EngineSettings;
  onPartial?: (text: string) => void;
  onFinal: (text: string) => void;
  onCompleted?: () => void;
  onError?: (msg: string) => void;
}): Promise<{ route: ResolvedSttRoute }> {
  await stopUnifiedStt();
  const cfg = getEffectiveVoiceRouting(params.settings);
  const nativeAndroid = isNativeAndroidApp();

  const [pcStatus, sherpaStatus] = await Promise.all([
    canUsePcAudioServerForStt(params.settings, cfg.sttProvider)
      ? fetchPcAudioStatus(params.settings).catch(() => null)
      : Promise.resolve(null),
    nativeAndroid ? getSherpaVoiceStatus().catch(() => null) : Promise.resolve(null),
  ]);

  const route = resolveEffectiveSttRoute(params.settings, {
    isNativeAndroid: nativeAndroid,
    pcAudioStatus: pcStatus,
    sherpaStatus,
  });

  // 1) PC 서버 한국어 STT
  if (route.usesPcServer) {
    const ctrl = await startPcMicSttSession({
      settings: params.settings,
      pcProvider: route.pcProvider,
      onFinal: params.onFinal,
      onCompleted: () => {
        activeSttSession = null;
        params.onCompleted?.();
      },
      onError: (m) => params.onError?.(m),
    });
    activeSttSession = ctrl;
    return { route };
  }

  // 2) Android 온디바이스 Sherpa STT (ML Kit OFF에서도 단독 동작)
  if (
    nativeAndroid &&
    route.sherpaModelId &&
    sherpaStatus?.sttReady &&
    typeof KoraOnDevice.startSherpaSpeechRecognition === 'function'
  ) {
    const reqId = `sherpa-stt-${Date.now()}`;
    let handle: { remove: () => Promise<void> } | null = null;
    if (typeof KoraOnDevice.addListener === 'function') {
      handle = await KoraOnDevice.addListener('sherpaSpeechEvent', (ev) => {
        if (ev.requestId && ev.requestId !== reqId) return;
        if (ev.type === 'partial' && ev.text) params.onPartial?.(ev.text);
        else if (ev.type === 'final' && ev.text) params.onFinal(ev.text);
        else if (ev.type === 'error') {
          void handle?.remove?.();
          activeSttSession = null;
          params.onError?.(ev.message || '온디바이스 음성 인식 오류');
        } else if (ev.type === 'completed') {
          void handle?.remove?.();
          activeSttSession = null;
          params.onCompleted?.();
        }
      });
    }
    await KoraOnDevice.startSherpaSpeechRecognition({
      modelId: route.sherpaModelId,
      requestId: reqId,
    });
    activeSttSession = {
      stop: async () => {
        await KoraOnDevice.stopSherpaSpeechRecognition?.();
        await handle?.remove?.();
      },
    };
    return { route };
  }

  // 3) Android 시스템 STT
  if (nativeAndroid && typeof KoraOnDevice.startMlKitSpeechRecognition === 'function') {
    const reqId = `sys-stt-${Date.now()}`;
    let handle: { remove: () => Promise<void> } | null = null;
    if (typeof KoraOnDevice.addListener === 'function') {
      handle = await KoraOnDevice.addListener('mlKitSpeechEvent', (ev) => {
        if (ev.requestId && ev.requestId !== reqId) return;
        if (ev.type === 'partial' && ev.text) params.onPartial?.(ev.text);
        else if (ev.type === 'final' && ev.text) params.onFinal(ev.text);
        else if (ev.type === 'error') {
          void handle?.remove?.();
          activeSttSession = null;
          params.onError?.(ev.message || '시스템 음성 인식 오류');
        } else if (ev.type === 'completed') {
          void handle?.remove?.();
          activeSttSession = null;
          params.onCompleted?.();
        }
      });
    }
    await KoraOnDevice.startMlKitSpeechRecognition({
      locale: 'ko-KR',
      preferAdvanced: false,
      requestId: reqId,
    });
    activeSttSession = {
      stop: async () => {
        await KoraOnDevice.stopMlKitSpeechRecognition?.();
        await handle?.remove?.();
      },
    };
    return { route };
  }

  // 4) 브라우저 Web Speech API 폴백
  type BrowserSpeechRec = {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
    onerror: ((ev: { error?: string }) => void) | null;
    onend: (() => void) | null;
    start: () => void;
    stop: () => void;
  };
  const win = typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : null;
  const SpeechRecCtor = (win?.SpeechRecognition || win?.webkitSpeechRecognition) as
    | (new () => BrowserSpeechRec)
    | undefined;
  if (!SpeechRecCtor) {
    throw new Error('현재 브라우저에서 음성 인식을 지원하지 않습니다. PC 서버나 온디바이스 한국어 모델을 설치해 주세요.');
  }
  const rec = new SpeechRecCtor();
  rec.lang = 'ko-KR';
  rec.continuous = true;
  rec.interimResults = true;
  rec.onresult = (ev) => {
    let interim = '';
    for (let i = 0; i < ev.results.length; i++) {
      const item = ev.results[i];
      const text = item?.[0]?.transcript || '';
      if (item?.isFinal) {
        if (text.trim()) params.onFinal(text.trim());
      } else {
        interim += text;
      }
    }
    if (interim.trim()) params.onPartial?.(interim.trim());
  };
  rec.onerror = (ev) => {
    activeSttSession = null;
    params.onError?.(ev.error === 'not-allowed' ? '마이크 권한을 허용해 주세요.' : '음성 인식을 중단했습니다.');
  };
  rec.onend = () => {
    activeSttSession = null;
    params.onCompleted?.();
  };
  rec.start();
  activeSttSession = {
    stop: async () => {
      try {
        rec.stop();
      } catch {}
    },
  };
  return { route };
}
