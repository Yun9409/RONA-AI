import {
  DEFAULT_KOREAN_VOICE_ROUTING,
  extractKoreanSpeakableText,
  sanitizeVoiceRoutingConfig,
  splitKoreanSpeakableChunks,
  type ElevenLabsModelChoice,
  type SpeechQuoteFilterChoice,
  type SttProviderChoice,
} from '@rona/core-ai';
import {
  applyElevenLabsEmotionAudioTags,
  buildElevenLabsTtsPayloadV4,
  getElevenLabsModelCapabilities,
  normalizeElevenLabsModelIdV4,
} from './elevenLabsV4';
import type {
  CharacterCard,
  CharacterVoiceProfile,
  ChatEmotionState,
  EngineSettings,
  LocalModel,
  TtsProviderChoice,
  VoiceRoutingConfig,
} from '../types/studio';
import {
  extractExplicitEmotionTag,
  inferEmotionFromTextFallback,
  resolveEmotionVoiceSample,
  stripEmotionTags,
} from './emotionEngine';
import {
  buildOnDeviceDirectTtsSegments,
  planOnDeviceZonosChunks,
  resolveEmotionVoiceModulation,
  splitTextWithProsodyPauses,
  type EmotionVoiceModulation,
} from './voiceEmotionProsody';
import {
  base64ToArrayBuffer,
  encodeFloat32ToWav16BitMono,
  getLocalVoiceBlob,
  isVoiceBankDeleted,
  listLocalVoiceBlobs,
  saveLocalVoiceBlob,
  type LocalVoiceBankRecord,
} from './elevenLabsAudioConditioner';
import {
  fetchPcAudioStatus,
  importPcVoiceBankEntry,
  synthesizeSpeechViaPcServer,
  transcribeAudioViaPcServer,
  type PcAudioStatusResponse,
} from './mobileNodeClient';
import {
  KoraOnDevice,
  KoraQwen3Tts,
  getQwen3TtsStatus,
  getSherpaVoiceStatus,
  getZonosVoiceStatus,
  isNativeAndroidApp,
  type Qwen3TtsStatusResult,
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
  qwen3TtsStatus?: Qwen3TtsStatusResult | null;
  localVoiceElevenLabsId?: string;
  recoveredLocalVoiceBlobId?: string;
  recoveredVoiceBankId?: string;
  recoveredPromptText?: string;
}

export interface ResolvedSttRoute {
  route: SttProviderChoice;
  usesPcServer: boolean;
  pcProvider?: string;
  sherpaModelId?: string;
  label: string;
}

export interface PcVoiceRefRecoveryState {
  voiceId?: string;
  referenceAudioBase64?: string;
  promptText?: string;
  autoRegisterAttempted?: boolean;
}

export function isPcVoiceReferenceMissingError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const status = (err as { status?: unknown }).status;
  if (status === 404) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return /찾을\s*수\s*없|voice\s*not\s*found|레퍼런스/i.test(msg);
}

export async function synthesizePcTtsSegmentWithVoiceFallback<TRes extends { ok: boolean }>(params: {
  state: PcVoiceRefRecoveryState;
  localRefAudioBase64?: string;
  localVoiceName?: string;
  localVoiceMimeType?: string;
  characterId?: string;
  callTts: (voiceId: string | undefined, referenceAudioBase64: string | undefined) => Promise<TRes>;
  registerVoice?: (payload: {
    id?: string;
    name: string;
    audioBase64: string;
    mimeType?: string;
    promptText?: string;
    characterId?: string;
    language?: string;
  }) => Promise<{ ok: boolean; voice?: { id?: string } }>;
}): Promise<TRes> {
  const { state, localRefAudioBase64, callTts, registerVoice } = params;
  const cleanLocalRef = localRefAudioBase64?.trim() || undefined;
  if (!state.voiceId && cleanLocalRef) {
    state.referenceAudioBase64 = cleanLocalRef;
  }

  try {
    return await callTts(state.voiceId, state.referenceAudioBase64);
  } catch (err) {
    // PC 보이스 뱅크에 등록되지 않은 voiceId(404)이고 로컬 레퍼런스 오디오가 있으면
    // 자동 등록을 시도한 뒤(실패 시 wavBase64 인라인 폴백) 동일 세그먼트를 재시도합니다.
    if (
      state.voiceId &&
      cleanLocalRef &&
      !state.referenceAudioBase64 &&
      isPcVoiceReferenceMissingError(err)
    ) {
      // 사용자가 삭제한 보이스는 PC 404 응답 시 몰래 재등록하지 않는다.
      if (isVoiceBankDeleted(state.voiceId) || isVoiceBankDeleted(`pc_${state.voiceId}`)) {
        throw err;
      }
      if (!state.autoRegisterAttempted && registerVoice) {
        state.autoRegisterAttempted = true;
        try {
          const imported = await registerVoice({
            id: state.voiceId,
            name: (params.localVoiceName || '').trim() || '내 목소리',
            audioBase64: cleanLocalRef,
            mimeType: params.localVoiceMimeType || 'audio/wav',
            promptText: state.promptText,
            characterId: params.characterId,
            language: 'ko',
          });
          if (imported?.ok && imported.voice?.id) {
            state.voiceId = imported.voice.id;
            return await callTts(state.voiceId, undefined);
          }
        } catch {
          // 자동 등록이 실패하면 인라인 wavBase64 동봉 폴백으로 전환합니다.
        }
      }
      state.referenceAudioBase64 = cleanLocalRef;
      return await callTts(state.voiceId, state.referenceAudioBase64);
    }
    throw err;
  }
}

export interface ResolvedTtsRoute {
  route: TtsProviderChoice;
  usesPcServer: boolean;
  pcProvider?: string;
  hasClonedVoice: boolean;
  voiceBankId?: string;
  localVoiceBlobId?: string;
  promptText?: string;
  customVoiceSpeaker?: string;
  customVoiceInstruction?: string;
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

const PC_KOREAN_NORMALIZED_ROUTES = new Set<string>([
  'pc_voxcpm2_tts',
  'pc_qwen3_tts_clone',
  'pc_supertonic3_ko',
  'pc_zonos3_clone',
  'pc_external_clone',
]);

export function shouldNormalizeKoreanTextForPcRoute(route: string): boolean {
  return PC_KOREAN_NORMALIZED_ROUTES.has(route);
}

const PC_TTS_CHOICES = new Set<TtsProviderChoice>([
  'pc_voxcpm2_tts',
  'pc_qwen3_tts_clone',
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
    rawProvider === 'pc_voxcpm2_tts'
      ? 'pc_voxcpm2_tts'
      : rawProvider === 'ondevice_voxcpm2_tts'
        ? 'ondevice_voxcpm2_tts'
        : rawProvider === 'pc_qwen3_tts_clone'
          ? 'pc_qwen3_tts_clone'
          : rawProvider === 'ondevice_qwen3_tts_clone'
            ? 'ondevice_qwen3_tts_clone'
            : rawProvider === 'ondevice_zonos3_clone'
              ? 'ondevice_zonos3_clone'
              : sanitized.ttsProvider;
  const minStreamCharsBeforeTts =
    typeof raw?.minStreamCharsBeforeTts === 'number' && Number.isFinite(raw.minStreamCharsBeforeTts)
      ? Math.max(0, Math.min(400, Math.round(raw.minStreamCharsBeforeTts)))
      : 30;
  const defaultClonedVoiceBankId =
    typeof raw?.defaultClonedVoiceBankId === 'string' ? raw.defaultClonedVoiceBankId.trim() : '';
  const defaultClonedLocalVoiceBlobId =
    typeof raw?.defaultClonedLocalVoiceBlobId === 'string'
      ? raw.defaultClonedLocalVoiceBlobId.trim()
      : '';
  const defaultClonedVoiceName =
    typeof raw?.defaultClonedVoiceName === 'string' ? raw.defaultClonedVoiceName.trim() : '';
  const defaultClonedPromptText =
    typeof raw?.defaultClonedPromptText === 'string' ? raw.defaultClonedPromptText.trim() : '';
  return {
    ...sanitized,
    ttsProvider,
    elevenLabsModelId: normalizeElevenLabsModelIdV4(raw?.elevenLabsModelId || sanitized.elevenLabsModelId) as ElevenLabsModelChoice,
    minStreamCharsBeforeTts,
    defaultClonedVoiceBankId,
    defaultClonedLocalVoiceBlobId,
    defaultClonedVoiceName,
    defaultClonedPromptText,
  };
}

export interface ResolvedClonedVoiceReference {
  voiceBankId?: string;
  localVoiceBlobId?: string;
  promptText?: string;
  sampleLabel?: string;
  hasClonedVoice: boolean;
  usedGlobalDefault: boolean;
}

/**
 * Shared cloned-voice reference resolution priority used identically by both
 * Voice Studio preview speech and chat speech:
 * 1) Character's explicit `voiceBankId` / `localVoiceBlobId`
 * 2) Global default cloned voice (`VoiceRoutingConfig.defaultCloned*`) when character has no
 *    per-character IDs and is NOT locked to `preset_voice`, `elevenlabs_direct`, or `custom_voice`
 * 3) Recovered local voice blob IDs when supplied by local voice bank recovery
 */
export function resolveClonedVoiceReference(
  cfg: VoiceRoutingConfig,
  profile?: CharacterVoiceProfile,
  env?: Pick<
    VoiceRoutingEnvSnapshot,
    'recoveredLocalVoiceBlobId' | 'recoveredVoiceBankId' | 'recoveredPromptText'
  >
): ResolvedClonedVoiceReference {
  const mode = profile?.mode;
  const isNonCloneLocked =
    mode === 'preset_voice' ||
    mode === 'elevenlabs_direct' ||
    mode === 'custom_voice' ||
    Boolean(profile?.customVoiceSpeaker?.trim() && mode !== 'cloned_voice');

  const charVoiceBankId = profile?.voiceBankId?.trim() || undefined;
  const charLocalVoiceBlobId = profile?.localVoiceBlobId?.trim() || undefined;

  let voiceBankId = charVoiceBankId;
  let localVoiceBlobId = charLocalVoiceBlobId;
  let promptText = profile?.promptText?.trim() || undefined;
  let sampleLabel = profile?.sampleLabel?.trim() || undefined;
  let usedGlobalDefault = false;

  if (!isNonCloneLocked && !voiceBankId && !localVoiceBlobId) {
    const rawGlobalPc = cfg.defaultClonedVoiceBankId?.trim() || '';
    const rawGlobalLocal = cfg.defaultClonedLocalVoiceBlobId?.trim() || '';
    const validGlobalPc =
      rawGlobalPc && !isVoiceBankDeleted(rawGlobalPc) && !isVoiceBankDeleted(`pc_${rawGlobalPc}`)
        ? rawGlobalPc
        : undefined;
    const validGlobalLocal =
      rawGlobalLocal && !isVoiceBankDeleted(rawGlobalLocal) ? rawGlobalLocal : undefined;
    if (validGlobalPc || validGlobalLocal) {
      voiceBankId = validGlobalPc;
      localVoiceBlobId = validGlobalLocal;
      if (!promptText) promptText = cfg.defaultClonedPromptText?.trim() || undefined;
      if (!sampleLabel) sampleLabel = cfg.defaultClonedVoiceName?.trim() || undefined;
      usedGlobalDefault = true;
    }
  }

  if (!isNonCloneLocked) {
    const recoveredLocalId = env?.recoveredLocalVoiceBlobId?.trim() || '';
    if (!localVoiceBlobId && recoveredLocalId) {
      localVoiceBlobId = recoveredLocalId;
    }
    const recoveredPcId = env?.recoveredVoiceBankId?.trim() || '';
    if (!voiceBankId && recoveredPcId) {
      voiceBankId = recoveredPcId;
    }
    const recoveredPrompt = env?.recoveredPromptText?.trim() || '';
    if (!promptText && recoveredPrompt) {
      promptText = recoveredPrompt;
    }
  }

  const hasClonedVoice = Boolean(
    !isNonCloneLocked && (mode === 'cloned_voice' || voiceBankId || localVoiceBlobId)
  );

  return {
    voiceBankId,
    localVoiceBlobId,
    promptText,
    sampleLabel,
    hasClonedVoice,
    usedGlobalDefault,
  };
}

function hasUsableLocalVoiceAudio(rec: LocalVoiceBankRecord | null | undefined): boolean {
  if (!rec) return false;
  if (typeof rec.wavBase64 === 'string' && rec.wavBase64.trim().length > 0) return true;
  if (typeof rec.vaultPath === 'string' && rec.vaultPath.trim().startsWith('/')) return true;
  if (typeof rec.savedFilePath === 'string' && rec.savedFilePath.trim().startsWith('/')) return true;
  return false;
}

export async function resolveRecoveredLocalVoiceBlob(params: {
  localVoiceBlobId?: string;
  voiceBankId?: string;
  allowLatestFallback?: boolean;
  getBlob?: (id: string) => Promise<LocalVoiceBankRecord | null>;
  listBlobs?: () => Promise<LocalVoiceBankRecord[]>;
}): Promise<LocalVoiceBankRecord | null> {
  const cleanLocalId = (params.localVoiceBlobId || '').trim();
  const cleanVoiceBankId = (params.voiceBankId || '').trim();
  const getBlobFn = params.getBlob ?? getLocalVoiceBlob;
  const listBlobsFn = params.listBlobs ?? listLocalVoiceBlobs;

  let directFallback: LocalVoiceBankRecord | null = null;
  if (cleanLocalId) {
    const direct = await getBlobFn(cleanLocalId).catch(() => null);
    if (direct && hasUsableLocalVoiceAudio(direct)) {
      return direct;
    }
    if (direct && !isVoiceBankDeleted(direct.id)) {
      directFallback = direct;
    }
  }

  const allBlobs = await listBlobsFn().catch(() => [] as LocalVoiceBankRecord[]);
  if (!Array.isArray(allBlobs) || allBlobs.length === 0) return directFallback;

  const usable = allBlobs.filter(
    (rec) =>
      hasUsableLocalVoiceAudio(rec) &&
      !isVoiceBankDeleted(rec.id) &&
      !(rec.pcVoiceBankId && isVoiceBankDeleted(rec.pcVoiceBankId))
  );
  if (usable.length === 0) return directFallback;

  if (cleanLocalId) {
    const strippedLocal = cleanLocalId.startsWith('pc_') ? cleanLocalId.slice(3) : cleanLocalId;
    const exactLocal = usable.find(
      (rec) =>
        rec.id === cleanLocalId ||
        rec.id === strippedLocal ||
        rec.id === `pc_${strippedLocal}` ||
        rec.pcVoiceBankId === cleanLocalId ||
        rec.pcVoiceBankId === strippedLocal
    );
    if (exactLocal) return exactLocal;
  }

  if (cleanVoiceBankId) {
    const strippedPc = cleanVoiceBankId.startsWith('pc_')
      ? cleanVoiceBankId.slice(3)
      : cleanVoiceBankId;
    const byPcId = usable.find(
      (rec) =>
        rec.pcVoiceBankId === cleanVoiceBankId ||
        rec.pcVoiceBankId === strippedPc ||
        rec.id === cleanVoiceBankId ||
        rec.id === strippedPc ||
        rec.id === `pc_${strippedPc}`
    );
    if (byPcId) return byPcId;
  }

  if (params.allowLatestFallback === false) {
    return null;
  }

  const sorted = [...usable].sort(
    (a, b) =>
      Math.max(b.updatedAt || 0, b.createdAt || 0) - Math.max(a.updatedAt || 0, a.createdAt || 0)
  );
  return sorted[0] ?? null;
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

const ONDEVICE_ONLY_TTS_CHOICES = new Set<TtsProviderChoice>([
  'ondevice_voxcpm2_tts',
  'ondevice_qwen3_tts_clone',
  'ondevice_zonos3_clone',
]);

export function canUsePcAudioServerForTts(
  settings: EngineSettings,
  choice: TtsProviderChoice
): boolean {
  if (!hasPcServerConfigured(settings)) return false;
  if (ONDEVICE_ONLY_TTS_CHOICES.has(choice)) return false;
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
  const pcZonosAvailable = Boolean(
    allowPc &&
      (!pcStatus ||
        pcStatus.engines?.tts?.zonos3_clone?.available ||
        (pcStatus.tts?.provider === 'zonos3_clone' && pcStatus.tts?.available))
  );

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

export function assertOnDeviceCloneReferenceAvailable(params: {
  isVoxCpm2: boolean;
  refBase64?: string | null;
  cachedRefPath?: string | null;
}): void {
  const hasBase64 = Boolean((params.refBase64 || '').trim());
  const hasPath = Boolean((params.cachedRefPath || '').trim());
  if (!hasBase64 && !hasPath) {
    throw new Error(
      params.isVoxCpm2
        ? 'VoxCPM2 목소리 복제에 필요한 참조 음성이 없습니다. 보이스 스튜디오에서 내 목소리를 먼저 추가하고 선택해 주세요.'
        : '저장된 내 목소리 파일이 없습니다. 보이스 스튜디오에서 목소리를 먼저 추가해 주세요.'
    );
  }
}

export function resolveOnDeviceCloneEngineSelection(params: {
  initialIsVoxCpm2: boolean;
  qwen3TtsStatus?: Qwen3TtsStatusResult | null;
}): { isVoxCpm2: boolean; modelId?: 'voxcpm2-q8' } {
  let isVoxCpm2 = params.initialIsVoxCpm2;
  const status = params.qwen3TtsStatus;
  if (isVoxCpm2) {
    if (!status?.voxcpm2Installed) {
      throw new Error(
        '온디바이스 VoxCPM2 한국어 자연 음성 모델이 아직 설치되지 않았습니다. 보이스 스튜디오에서 모델을 먼저 설치해 주세요.'
      );
    }
  } else if (
    !status?.baseInstalled &&
    !status?.base06bInstalled &&
    !status?.base17bInstalled
  ) {
    if (status?.voxcpm2Installed === true) {
      isVoxCpm2 = true;
    } else {
      throw new Error(
        '온디바이스 Qwen3-TTS 보이스 클로닝 모델이 아직 설치되지 않았습니다. 보이스 스튜디오에서 모델을 먼저 설치해 주세요.'
      );
    }
  }
  return isVoxCpm2 ? { isVoxCpm2: true, modelId: 'voxcpm2-q8' } : { isVoxCpm2: false };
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
  const allowPcFallback = canUsePcAudioServerForTts(settings, 'auto_korean_best');
  const pcStatus = allowPc ? env.pcAudioStatus : null;
  const pcStatusForFallback = allowPcFallback ? env.pcAudioStatus : null;
  const sherpa = nativeAndroid ? env.sherpaStatus : null;
  const zonos = nativeAndroid ? env.zonosStatus : null;
  const qwen3 = nativeAndroid ? env.qwen3TtsStatus : null;
  const androidVoxCpm2Ready = Boolean(nativeAndroid && qwen3?.voxcpm2Installed);
  const androidQwen3BaseReady = Boolean(
    nativeAndroid &&
      (qwen3?.baseInstalled || qwen3?.base06bInstalled || qwen3?.base17bInstalled)
  );
  const androidQwen3CustomReady = Boolean(nativeAndroid && qwen3?.customVoiceInstalled);
  const androidZonosReady = Boolean(
    nativeAndroid &&
      (zonos?.ready ||
        zonos?.installed ||
        Boolean((zonos as { modelReady?: boolean } | null)?.modelReady))
  );
  const pcVoxCpm2Available = Boolean(
    allowPc &&
      (pcStatus?.engines?.tts?.voxcpm2_tts?.available ||
        (pcStatus?.tts?.provider === 'voxcpm2_tts' && pcStatus?.tts?.available))
  );
  const pcVoxCpm2FallbackAvailable = Boolean(
    allowPcFallback &&
      (pcStatusForFallback?.engines?.tts?.voxcpm2_tts?.available ||
        (pcStatusForFallback?.tts?.provider === 'voxcpm2_tts' && pcStatusForFallback?.tts?.available))
  );
  const pcQwen3Available = Boolean(
    allowPc &&
      (!pcStatus ||
        pcStatus.engines?.tts?.qwen3_tts_clone?.available ||
        (pcStatus.tts?.provider === 'qwen3_tts_clone' && pcStatus.tts?.available))
  );
  const pcQwen3Meta = (
    pcStatus as { qwen3Tts?: { customVoiceInstalled?: boolean; runtimeInstalled?: boolean } } | null
  )?.qwen3Tts;
  const pcQwen3CustomAvailable = Boolean(
    allowPc &&
      pcStatus?.ok &&
      (pcQwen3Meta
        ? pcQwen3Meta.customVoiceInstalled === true && pcQwen3Meta.runtimeInstalled !== false
        : Boolean(
            (pcStatus.engines?.tts as Record<string, { available?: boolean }> | undefined)
              ?.qwen3_tts_custom?.available
          ))
  );
  const pcZonosAvailable = Boolean(
    allowPc &&
      (!pcStatus ||
        pcStatus.engines?.tts?.zonos3_clone?.available ||
        (pcStatus.tts?.provider === 'zonos3_clone' && pcStatus.tts?.available))
  );
  const pcQwen3FallbackAvailable = Boolean(
    allowPcFallback &&
      (!pcStatusForFallback ||
        pcStatusForFallback.engines?.tts?.qwen3_tts_clone?.available ||
        (pcStatusForFallback.tts?.provider === 'qwen3_tts_clone' && pcStatusForFallback.tts?.available))
  );
  const pcZonosFallbackAvailable = Boolean(
    allowPcFallback &&
      (!pcStatusForFallback ||
        pcStatusForFallback.engines?.tts?.zonos3_clone?.available ||
        (pcStatusForFallback.tts?.provider === 'zonos3_clone' && pcStatusForFallback.tts?.available))
  );

  const customVoiceSpeaker = profile?.customVoiceSpeaker?.trim() || undefined;
  const customVoiceInstruction = profile?.customVoiceInstruction?.trim() || undefined;
  const hasCustomVoice = Boolean(
    customVoiceSpeaker &&
      (profile?.mode === 'custom_voice' ||
        (profile?.mode !== 'cloned_voice' &&
          profile?.mode !== 'elevenlabs_direct' &&
          profile?.mode !== 'preset_voice'))
  );

  const clonedRef = resolveClonedVoiceReference(cfg, profile, env);
  const voiceBankId = clonedRef.voiceBankId;
  const localVoiceBlobId = clonedRef.localVoiceBlobId;
  const hasClonedVoice = clonedRef.hasClonedVoice;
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
  const elevenLabsModelId: ElevenLabsModelChoice = normalizeElevenLabsModelIdV4(
    profile?.elevenLabsModelId || cfg.elevenLabsModelId
  ) as ElevenLabsModelChoice;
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
    promptText: clonedRef.promptText,
    customVoiceSpeaker: hasCustomVoice ? customVoiceSpeaker : undefined,
    customVoiceInstruction: hasCustomVoice ? customVoiceInstruction : undefined,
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
    clonedRef.sampleLabel ||
    cfg.elevenLabsVoiceName?.trim() ||
    character?.name?.trim() ||
    '';

  // 캐릭터에 Qwen3-TTS 커스텀 보이스 화자·지시문이 지정된 경우: 폰 생성 선택 시 온디바이스 고정, 그 외 PC 커스텀 준비 시 PC 가속 우선
  if (hasCustomVoice && customVoiceSpeaker) {
    if (choice === 'ondevice_qwen3_tts_clone') {
      return {
        ...baseMeta,
        route: 'ondevice_qwen3_tts_clone',
        usesPcServer: false,
        customVoiceSpeaker,
        customVoiceInstruction,
        label: `온디바이스 Qwen3-TTS 커스텀 보이스 · ${customVoiceSpeaker}`,
      };
    }
    if (pcQwen3CustomAvailable) {
      return {
        ...baseMeta,
        route: 'pc_qwen3_tts_clone',
        usesPcServer: true,
        pcProvider: 'qwen3_tts_clone',
        customVoiceSpeaker,
        customVoiceInstruction,
        label: `PC Qwen3-TTS 커스텀 보이스 · ${customVoiceSpeaker}`,
      };
    }
    if (nativeAndroid) {
      return {
        ...baseMeta,
        route: 'ondevice_qwen3_tts_clone',
        usesPcServer: false,
        customVoiceSpeaker,
        customVoiceInstruction,
        label: `온디바이스 Qwen3-TTS 커스텀 보이스 · ${customVoiceSpeaker}`,
      };
    }
    return {
      ...baseMeta,
      route: 'pc_qwen3_tts_clone',
      usesPcServer: true,
      pcProvider: 'qwen3_tts_clone',
      customVoiceSpeaker,
      customVoiceInstruction,
      label: `PC Qwen3-TTS 커스텀 보이스 · ${customVoiceSpeaker}`,
    };
  }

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

  // 캐릭터가 명시적으로 기본 한국어 화자(preset_voice)를 지정한 경우 전역 복제 모드에 납치되지 않도록 우선 존중
  if (profile?.mode === 'preset_voice') {
    if (choice === 'ondevice_supertonic3_ko' || (nativeAndroid && !allowPcFallback)) {
      return {
        ...baseMeta,
        route: 'ondevice_supertonic3_ko',
        usesPcServer: false,
        label: `온디바이스 Supertonic-3 · 한국어 화자 ${supertonicSpeakerId + 1}`,
      };
    }
    if (allowPcFallback) {
      return {
        ...baseMeta,
        route: 'pc_supertonic3_ko',
        usesPcServer: true,
        pcProvider: 'supertonic3_ko',
        label: `PC Supertonic-3 · 한국어 화자 ${supertonicSpeakerId + 1}`,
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
  }

  // 명시적 모바일 온디바이스 VoxCPM2 한국어 자연 음성 선택 시 최우선 (로컬 사본 없이 PC 전용 voiceBankId만 있는 경우 PC 폴백)
  if (choice === 'ondevice_voxcpm2_tts') {
    if (voiceBankId && !localVoiceBlobId && pcVoxCpm2FallbackAvailable) {
      return {
        ...baseMeta,
        route: 'pc_voxcpm2_tts',
        usesPcServer: true,
        pcProvider: 'voxcpm2_tts',
        label: voiceLabelName ? `PC VoxCPM2 자연 음성 · ${voiceLabelName}` : 'PC VoxCPM2 한국어 자연 음성',
      };
    }
    return {
      ...baseMeta,
      route: 'ondevice_voxcpm2_tts',
      usesPcServer: false,
      label: voiceLabelName ? `온디바이스 VoxCPM2 자연 음성 · ${voiceLabelName}` : '온디바이스 VoxCPM2 한국어 자연 음성',
    };
  }

  // 명시적 PC VoxCPM2 한국어 자연 음성 선택 시 최우선 라우팅
  if (choice === 'pc_voxcpm2_tts' && allowPc) {
    return {
      ...baseMeta,
      route: 'pc_voxcpm2_tts',
      usesPcServer: true,
      pcProvider: 'voxcpm2_tts',
      label: voiceLabelName ? `PC VoxCPM2 자연 음성 · ${voiceLabelName}` : 'PC VoxCPM2 한국어 자연 음성',
    };
  }

  // PC 미연결 상태에서 pc_voxcpm2_tts 선택 시 온디바이스 VoxCPM2 -> Qwen3 폴백
  if (choice === 'pc_voxcpm2_tts') {
    if (androidVoxCpm2Ready) {
      return {
        ...baseMeta,
        route: 'ondevice_voxcpm2_tts',
        usesPcServer: false,
        label: voiceLabelName ? `온디바이스 VoxCPM2 자연 음성 · ${voiceLabelName}` : '온디바이스 VoxCPM2 한국어 자연 음성',
      };
    }
    if (androidQwen3BaseReady) {
      return {
        ...baseMeta,
        route: 'ondevice_qwen3_tts_clone',
        usesPcServer: false,
        label: voiceLabelName ? `온디바이스 Qwen3-TTS 복제 · ${voiceLabelName}` : '온디바이스 Qwen3-TTS 복제 음성',
      };
    }
    return {
      ...baseMeta,
      route: 'pc_voxcpm2_tts',
      usesPcServer: true,
      pcProvider: 'voxcpm2_tts',
      label: voiceLabelName ? `PC VoxCPM2 자연 음성 · ${voiceLabelName}` : 'PC VoxCPM2 한국어 자연 음성',
    };
  }

  // 명시적 모바일 온디바이스 Qwen3-TTS 복제 선택 시 최우선 (로컬 사본 없이 PC 전용 voiceBankId만 있는 경우 PC 폴백)
  if (choice === 'ondevice_qwen3_tts_clone') {
    if (voiceBankId && !localVoiceBlobId && pcQwen3FallbackAvailable) {
      return {
        ...baseMeta,
        route: 'pc_qwen3_tts_clone',
        usesPcServer: true,
        pcProvider: 'qwen3_tts_clone',
        label: voiceLabelName ? `PC Qwen3-TTS 1.7B 복제 · ${voiceLabelName}` : 'PC Qwen3-TTS 1.7B 복제 음성',
      };
    }
    return {
      ...baseMeta,
      route: 'ondevice_qwen3_tts_clone',
      usesPcServer: false,
      label: voiceLabelName ? `온디바이스 Qwen3-TTS 복제 · ${voiceLabelName}` : '온디바이스 Qwen3-TTS 복제 음성',
    };
  }

  // 명시적 모바일 온디바이스 ZONOS3-Mini 복제 선택 시 최우선 (캐릭터에 로컬 음성이 없고 PC 보이스만 연결된 경우 PC 폴백)
  if (choice === 'ondevice_zonos3_clone') {
    if (voiceBankId && !localVoiceBlobId && (pcQwen3FallbackAvailable || pcZonosFallbackAvailable)) {
      if (pcQwen3FallbackAvailable) {
        return {
          ...baseMeta,
          route: 'pc_qwen3_tts_clone',
          usesPcServer: true,
          pcProvider: 'qwen3_tts_clone',
          label: voiceLabelName ? `PC Qwen3-TTS 1.7B 복제 · ${voiceLabelName}` : 'PC Qwen3-TTS 1.7B 복제 음성',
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
    return {
      ...baseMeta,
      route: 'ondevice_zonos3_clone',
      usesPcServer: false,
      label: voiceLabelName ? `온디바이스 ZONOS3-Mini 복제 · ${voiceLabelName}` : '온디바이스 ZONOS3-Mini 복제 음성',
    };
  }

  // PC 서버가 연결되어 있고 사용자가 명시적으로 PC Qwen3-TTS 1.7B 보이스 클로닝을 선택한 경우 최우선 라우팅
  if (choice === 'pc_qwen3_tts_clone' && allowPc) {
    return {
      ...baseMeta,
      route: 'pc_qwen3_tts_clone',
      usesPcServer: true,
      pcProvider: 'qwen3_tts_clone',
      label: voiceLabelName ? `PC Qwen3-TTS 1.7B 복제 · ${voiceLabelName}` : 'PC Qwen3-TTS 1.7B 복제 음성',
    };
  }

  // PC 서버가 연결되어 있고 사용자가 명시적으로 구 PC ZONOS3 복제를 선택한 경우 PC 합성을 최우선으로 라우팅
  if (choice === 'pc_zonos3_clone' && allowPc) {
    if (pcStatus?.engines?.tts?.qwen3_tts_clone?.available && !pcStatus?.engines?.tts?.zonos3_clone?.available) {
      return {
        ...baseMeta,
        route: 'pc_qwen3_tts_clone',
        usesPcServer: true,
        pcProvider: 'qwen3_tts_clone',
        label: voiceLabelName ? `PC Qwen3-TTS 1.7B 복제 · ${voiceLabelName}` : 'PC Qwen3-TTS 1.7B 복제 음성',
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

  // 명시적 복제 보이스 선택 시: PC VoxCPM2(캐릭터 복제 자동) -> PC Qwen3-TTS 1.7B 우선 가속 -> 구 PC ZONOS3 -> 안드로이드 온디바이스 VoxCPM2 -> Qwen3-TTS -> 레거시 ZONOS3
  if (choice === 'pc_qwen3_tts_clone' || choice === 'pc_zonos3_clone' || profile?.mode === 'cloned_voice') {
    if (choice !== 'pc_qwen3_tts_clone' && choice !== 'pc_zonos3_clone' && pcVoxCpm2Available) {
      return {
        ...baseMeta,
        route: 'pc_voxcpm2_tts',
        usesPcServer: true,
        pcProvider: 'voxcpm2_tts',
        label: voiceLabelName ? `PC VoxCPM2 자연 음성 · ${voiceLabelName}` : 'PC VoxCPM2 한국어 자연 음성',
      };
    }
    if (pcQwen3Available) {
      return {
        ...baseMeta,
        route: 'pc_qwen3_tts_clone',
        usesPcServer: true,
        pcProvider: 'qwen3_tts_clone',
        label: voiceLabelName ? `PC Qwen3-TTS 1.7B 복제 · ${voiceLabelName}` : 'PC Qwen3-TTS 1.7B 복제 음성',
      };
    }
    if (pcZonosAvailable) {
      return {
        ...baseMeta,
        route: 'pc_zonos3_clone',
        usesPcServer: true,
        pcProvider: 'zonos3_clone',
        label: voiceLabelName ? `PC ZONOS3-Mini 복제 · ${voiceLabelName}` : 'PC ZONOS3-Mini 복제 음성',
      };
    }
    if (choice !== 'pc_qwen3_tts_clone' && choice !== 'pc_zonos3_clone' && androidVoxCpm2Ready) {
      return {
        ...baseMeta,
        route: 'ondevice_voxcpm2_tts',
        usesPcServer: false,
        label: voiceLabelName ? `온디바이스 VoxCPM2 자연 음성 · ${voiceLabelName}` : '온디바이스 VoxCPM2 한국어 자연 음성',
      };
    }
    if (androidQwen3BaseReady) {
      return {
        ...baseMeta,
        route: 'ondevice_qwen3_tts_clone',
        usesPcServer: false,
        label: voiceLabelName ? `온디바이스 Qwen3-TTS 복제 · ${voiceLabelName}` : '온디바이스 Qwen3-TTS 복제 음성',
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
        route: 'ondevice_qwen3_tts_clone',
        usesPcServer: false,
        label: voiceLabelName ? `온디바이스 Qwen3-TTS 복제 · ${voiceLabelName}` : '온디바이스 Qwen3-TTS 복제 음성',
      };
    }
    return {
      ...baseMeta,
      route: choice === 'pc_zonos3_clone' ? 'pc_zonos3_clone' : 'pc_qwen3_tts_clone',
      usesPcServer: true,
      pcProvider: choice === 'pc_zonos3_clone' ? 'zonos3_clone' : 'qwen3_tts_clone',
      label:
        choice === 'pc_zonos3_clone'
          ? voiceLabelName
            ? `PC ZONOS3-Mini 복제 · ${voiceLabelName}`
            : 'PC ZONOS3-Mini 복제 음성'
          : voiceLabelName
            ? `PC Qwen3-TTS 1.7B 복제 · ${voiceLabelName}`
            : 'PC Qwen3-TTS 1.7B 복제 음성',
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
      if (pcEngines?.voxcpm2_tts?.available) {
        return {
          ...baseMeta,
          route: 'pc_voxcpm2_tts',
          usesPcServer: true,
          pcProvider: 'voxcpm2_tts',
          label: voiceLabelName ? `PC VoxCPM2 자연 음성 · ${voiceLabelName}` : 'PC VoxCPM2 한국어 자연 음성',
        };
      }
      if (!pcStatus || pcEngines?.qwen3_tts_clone?.available) {
        return {
          ...baseMeta,
          route: 'pc_qwen3_tts_clone',
          usesPcServer: true,
          pcProvider: 'qwen3_tts_clone',
          label: voiceLabelName ? `PC Qwen3-TTS 1.7B 복제 · ${voiceLabelName}` : 'PC Qwen3-TTS 1.7B 복제 음성',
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
    if (pcEngines?.voxcpm2_tts?.available) {
      return {
        ...baseMeta,
        route: 'pc_voxcpm2_tts',
        usesPcServer: true,
        pcProvider: 'voxcpm2_tts',
        label: voiceLabelName ? `PC VoxCPM2 자연 음성 · ${voiceLabelName}` : 'PC VoxCPM2 한국어 자연 음성',
      };
    }
    if (pcEngines?.qwen3_tts_clone?.available) {
      return {
        ...baseMeta,
        route: 'pc_qwen3_tts_clone',
        usesPcServer: true,
        pcProvider: 'qwen3_tts_clone',
        label: voiceLabelName ? `PC Qwen3-TTS 1.7B 복제 · ${voiceLabelName}` : 'PC Qwen3-TTS 1.7B 복제 음성',
      };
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

  if (hasClonedVoice && androidVoxCpm2Ready) {
    return {
      ...baseMeta,
      route: 'ondevice_voxcpm2_tts',
      usesPcServer: false,
      label: voiceLabelName ? `온디바이스 VoxCPM2 자연 음성 · ${voiceLabelName}` : '온디바이스 VoxCPM2 한국어 자연 음성',
    };
  }
  if (hasClonedVoice && androidQwen3BaseReady) {
    return {
      ...baseMeta,
      route: 'ondevice_qwen3_tts_clone',
      usesPcServer: false,
      label: voiceLabelName ? `온디바이스 Qwen3-TTS 복제 · ${voiceLabelName}` : '온디바이스 Qwen3-TTS 복제 음성',
    };
  }
  if (hasClonedVoice && androidZonosReady) {
    return {
      ...baseMeta,
      route: 'ondevice_zonos3_clone',
      usesPcServer: false,
      label: voiceLabelName ? `온디바이스 ZONOS3-Mini 복제 · ${voiceLabelName}` : '온디바이스 ZONOS3-Mini 복제 음성',
    };
  }
  if (hasClonedVoice && nativeAndroid && !(cfg.elevenLabsApiKey && elevenLabsVoiceId)) {
    return {
      ...baseMeta,
      route: 'ondevice_qwen3_tts_clone',
      usesPcServer: false,
      label: voiceLabelName ? `온디바이스 Qwen3-TTS 복제 · ${voiceLabelName}` : '온디바이스 Qwen3-TTS 복제 음성',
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
  if (nativeAndroid && androidVoxCpm2Ready && !sherpa?.ttsReady) {
    return {
      ...baseMeta,
      route: 'ondevice_voxcpm2_tts',
      usesPcServer: false,
      label: voiceLabelName ? `온디바이스 VoxCPM2 자연 음성 · ${voiceLabelName}` : '온디바이스 VoxCPM2 한국어 자연 음성',
    };
  }
  if (nativeAndroid && (androidQwen3BaseReady || androidQwen3CustomReady) && !sherpa?.ttsReady) {
    return {
      ...baseMeta,
      route: 'ondevice_qwen3_tts_clone',
      usesPcServer: false,
      label: voiceLabelName ? `온디바이스 Qwen3-TTS 복제 · ${voiceLabelName}` : '온디바이스 Qwen3-TTS 복제 음성',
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
const activeTtsAbortControllers = new Set<AbortController>();

function trackTtsAbortController(): AbortController {
  const ctrl = new AbortController();
  activeTtsAbortControllers.add(ctrl);
  return ctrl;
}

function releaseTtsAbortController(ctrl: AbortController): void {
  activeTtsAbortControllers.delete(ctrl);
}

/**
 * 1-segment lookahead prefetch pipeline:
 * Begins synthesizing item[0], and while item[i] is playing, prefetches item[i + 1]
 * in the background so synthesis latency does not appear as silence between clauses.
 * Aborts any in-flight lookahead controller immediately on cancellation or error.
 */
export async function runWithLookaheadPrefetch<TItem, TResult>(opts: {
  items: ReadonlyArray<TItem>;
  isCancelled: () => boolean;
  prefetch: (item: TItem, index: number, signal: AbortSignal) => Promise<TResult>;
  play: (result: TResult, item: TItem, index: number) => Promise<boolean>;
  onPause?: (item: TItem, index: number) => Promise<void>;
}): Promise<boolean> {
  const { items, isCancelled, prefetch, play, onPause } = opts;
  if (items.length === 0) return true;

  let nextEntry: { ctrl: AbortController; promise: Promise<TResult> } | null = null;
  const startPrefetch = (idx: number): { ctrl: AbortController; promise: Promise<TResult> } => {
    const ctrl = trackTtsAbortController();
    const promise = prefetch(items[idx], idx, ctrl.signal).finally(() => {
      releaseTtsAbortController(ctrl);
    });
    // Prevent unhandled rejection if caller cancels before awaiting this lookahead promise
    promise.catch(() => undefined);
    return { ctrl, promise };
  };

  try {
    nextEntry = startPrefetch(0);
    for (let i = 0; i < items.length; i += 1) {
      if (isCancelled()) {
        nextEntry?.ctrl.abort();
        nextEntry = null;
        return true;
      }
      const currentEntry = nextEntry;
      if (!currentEntry) break;
      nextEntry = null;
      const result = await currentEntry.promise;
      if (isCancelled()) return true;

      if (i + 1 < items.length) {
        nextEntry = startPrefetch(i + 1);
      }

      const keepGoing = await play(result, items[i], i);
      if (!keepGoing || isCancelled()) {
        nextEntry?.ctrl.abort();
        nextEntry = null;
        return keepGoing;
      }
      if (i + 1 < items.length && onPause) {
        await onPause(items[i], i);
      }
    }
    return true;
  } finally {
    if (nextEntry) {
      nextEntry.ctrl.abort();
      releaseTtsAbortController(nextEntry.ctrl);
      nextEntry = null;
    }
  }
}

interface QueuedTtsJob {
  generation: number;
  itemId: string;
  text: string;
  settings: EngineSettings;
  character?: Pick<CharacterCard, 'id' | 'name' | 'voiceProfile' | 'emotionVoiceSamples'> | null;
  models?: LocalModel[];
  emotion?: ChatEmotionState | null;
  onError?: (err: Error, itemId: string) => void;
}

const activeSleepCancelCallbacks = new Set<() => void>();

function cancelActiveInterruptibleSleeps(): void {
  for (const cancel of Array.from(activeSleepCancelCallbacks)) {
    try {
      cancel();
    } catch {}
  }
  activeSleepCancelCallbacks.clear();
}

function sleepInterruptible(ms: number, generation: number): Promise<void> {
  if (!Number.isFinite(ms) || ms <= 0 || generation !== activePlaybackGeneration) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const clamped = Math.max(0, Math.min(800, Math.round(ms)));
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const done = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      activeSleepCancelCallbacks.delete(done);
      resolve();
    };
    activeSleepCancelCallbacks.add(done);
    if (generation !== activePlaybackGeneration) {
      done();
      return;
    }
    timer = setTimeout(done, clamped);
  });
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

let activeAudioCancelResolver: (() => void) | null = null;
let activeAudioRevokeCallback: (() => void) | null = null;
let activeMlKitCancelResolver: (() => void) | null = null;
let activeWebSpeechCancelResolver: (() => void) | null = null;

function cancelActiveWebSpeech(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
  const resolveWebSpeech = activeWebSpeechCancelResolver;
  activeWebSpeechCancelResolver = null;
  if (resolveWebSpeech) {
    try {
      resolveWebSpeech();
    } catch {}
  }
}

function cleanupActiveAudioElement(): void {
  const resolveAudio = activeAudioCancelResolver;
  activeAudioCancelResolver = null;
  const revokeAudioUrl = activeAudioRevokeCallback;
  activeAudioRevokeCallback = null;
  if (activeAudioEl) {
    try {
      activeAudioEl.onended = null;
      activeAudioEl.onerror = null;
      activeAudioEl.pause();
      activeAudioEl.src = '';
    } catch {}
    activeAudioEl = null;
  }
  if (revokeAudioUrl) {
    try {
      revokeAudioUrl();
    } catch {}
  } else if (activeAudioObjectUrl) {
    try {
      URL.revokeObjectURL(activeAudioObjectUrl);
    } catch {}
    activeAudioObjectUrl = null;
  }
  if (resolveAudio) {
    try {
      resolveAudio();
    } catch {}
  }
}

async function stopAllNativeTtsEngines(): Promise<void> {
  if (!isNativeAndroidApp()) return;
  const nativeStops: Promise<unknown>[] = [];
  try {
    const p = KoraQwen3Tts.stopAudio?.();
    if (p) nativeStops.push(p.catch(() => undefined));
  } catch {}
  try {
    const p = KoraQwen3Tts.stop?.();
    if (p) nativeStops.push(p.catch(() => undefined));
  } catch {}
  try {
    const p = KoraOnDevice.stopZonosClone?.();
    if (p) nativeStops.push(p.catch(() => undefined));
  } catch {}
  try {
    const p = KoraOnDevice.stopSherpaTts?.();
    if (p) nativeStops.push(p.catch(() => undefined));
  } catch {}
  try {
    const p = KoraOnDevice.stopMlKitTts?.();
    if (p) nativeStops.push(p.catch(() => undefined));
  } catch {}
  if (nativeStops.length > 0) {
    await Promise.allSettled(nativeStops);
  }
}

export async function stopUnifiedTts(): Promise<void> {
  activePlaybackGeneration += 1;
  streamingQueue.length = 0;
  cancelActiveInterruptibleSleeps();
  for (const ctrl of Array.from(activeTtsAbortControllers)) {
    try {
      ctrl.abort();
    } catch {}
  }
  activeTtsAbortControllers.clear();
  cleanupActiveAudioElement();
  const resolveMlKit = activeMlKitCancelResolver;
  activeMlKitCancelResolver = null;
  if (resolveMlKit) {
    try {
      resolveMlKit();
    } catch {}
  }
  cancelActiveWebSpeech();
  await stopAllNativeTtsEngines();
  emitTtsState({ activeItemId: null, speaking: false, engineLabel: '' });
}

function base64AudioToBlob(base64: string, mimeType: string): Blob | null {
  if (typeof Blob === 'undefined') return null;
  try {
    const arrayBuf = base64ToArrayBuffer(base64);
    return new Blob([arrayBuf], { type: mimeType || 'audio/wav' });
  } catch {
    return null;
  }
}

const MIN_WAV_AUDIBLE_PEAK = 0.012;
const MIN_WAV_AUDIBLE_RMS = 0.0015;
const MIN_WAV_AUDIBLE_DURATION_SEC = 0.08;
export const ONDEVICE_QWEN3_CHUNK_TIMEOUT_MS = 450_000;

/**
 * WAV base64의 RMS 및 Peak 진폭을 검사해 무음 출력 여부를 검증하고 예상 재생 시간(ms)을 반환합니다.
 * WAV가 아닌 포맷(MP3 등)은 검증을 통과하고 expectedDurationMs=0을 반환합니다.
 */
export function inspectAndValidateWavBase64Audibility(
  base64: string,
  mimeType?: string
): { isWav: boolean; durationMs: number; rms: number; peak: number } {
  const mt = (mimeType || '').toLowerCase();
  if (mt && !mt.includes('wav') && !mt.includes('wave') && !mt.includes('pcm')) {
    return { isWav: false, durationMs: 0, rms: 1, peak: 1 };
  }
  const buf = base64ToArrayBuffer(base64);
  const bytes = new Uint8Array(buf);
  if (bytes.length < 44) {
    throw new Error('생성된 음성 데이터가 너무 짧아 재생할 수 없습니다.');
  }
  const isRiff =
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45;
  if (!isRiff) {
    return { isWav: false, durationMs: 0, rms: 1, peak: 1 };
  }
  const dv = new DataView(buf);
  let offset = 12;
  let audioFormat = 1;
  let channels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= bytes.length) {
    const id = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
    const sz = dv.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ' && sz >= 16 && body + 16 <= bytes.length) {
      audioFormat = dv.getUint16(body, true);
      channels = Math.max(1, dv.getUint16(body + 2, true));
      sampleRate = Math.max(8000, dv.getUint32(body + 4, true));
      bitsPerSample = Math.max(8, dv.getUint16(body + 14, true));
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = Math.min(sz, bytes.length - body);
      break;
    }
    offset = body + sz + (sz & 1);
  }
  if (dataOffset < 0 || dataSize <= 0) {
    throw new Error('생성된 WAV 파일에 오디오 데이터가 없습니다.');
  }
  const bytesPerSample = Math.floor(bitsPerSample / 8);
  const frameSize = bytesPerSample * channels;
  const frameCount = frameSize > 0 ? Math.floor(dataSize / frameSize) : 0;
  const durationSec = frameCount / sampleRate;
  if (!Number.isFinite(durationSec) || durationSec < MIN_WAV_AUDIBLE_DURATION_SEC) {
    throw new Error('생성된 음성 파일 길이가 너무 짧아 무음 오류로 중단했습니다.');
  }
  if (audioFormat === 1 && bitsPerSample === 16) {
    let peak = 0;
    let sumSq = 0;
    let count = 0;
    const step = Math.max(1, Math.floor(frameCount / 48000));
    for (let i = 0; i < frameCount; i += step) {
      const s = dv.getInt16(dataOffset + i * frameSize, true) / 32768;
      const a = Math.abs(s);
      if (a > peak) peak = a;
      sumSq += s * s;
      count += 1;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    if (peak < MIN_WAV_AUDIBLE_PEAK || rms < MIN_WAV_AUDIBLE_RMS) {
      throw new Error(
        '음성 합성 결과에 유효한 소리가 감지되지 않았습니다. 무음 출력으로 오류 처리했습니다.'
      );
    }
    return { isWav: true, durationMs: Math.round(durationSec * 1000), rms, peak };
  }
  return { isWav: true, durationMs: Math.round(durationSec * 1000), rms: 1, peak: 1 };
}

export function normalizeMixedScriptForOnDeviceQwen3(raw: string): string {
  if (!raw) return '';
  let s = raw.normalize ? raw.normalize('NFC') : raw;
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '');
  s = s.replace(/\p{Extended_Pictographic}/gu, '');
  s = s
    .replace(/？/g, '?')
    .replace(/！/g, '!')
    .replace(/，/g, ',')
    .replace(/。/g, '.')
    .replace(/…/g, '.')
    .replace(/([!?.])\1{2,}/g, '$1');
  s = s.replace(/([가-힣])([A-Za-z0-9])/g, '$1 $2').replace(/([A-Za-z0-9])([가-힣])/g, '$1 $2');
  return s.replace(/\s+/g, ' ').trim();
}

async function withOnDeviceQwen3Timeout<T>(
  work: Promise<T>,
  timeoutMs = ONDEVICE_QWEN3_CHUNK_TIMEOUT_MS
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      try {
        void KoraQwen3Tts.stop?.().catch(() => undefined);
      } catch {}
      reject(
        new Error(
          '온디바이스 음성 생성 시간이 초과되어 안전하게 중단했습니다. 대사를 짧게 나누거나 기기 부하가 줄어든 뒤 다시 시도해 주세요.'
        )
      );
    }, timeoutMs);
  });
  try {
    return await Promise.race([work, timeoutPromise]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function playViaAndroidNativeFallback(
  base64: string,
  mimeType: string,
  generation: number
): Promise<boolean> {
  if (
    !isNativeAndroidApp() ||
    !base64 ||
    typeof KoraQwen3Tts.playAudioBase64 !== 'function'
  ) {
    return false;
  }
  if (generation !== activePlaybackGeneration) return true;
  const res = await KoraQwen3Tts.playAudioBase64({
    audioBase64: base64,
    mimeType: mimeType || 'audio/wav',
  });
  if (generation !== activePlaybackGeneration) return true;
  if (!res?.ok && !res?.cancelled) {
    throw new Error(res?.error || '안드로이드 네이티브 오디오 재생에 실패했습니다.');
  }
  return true;
}

function playAudioBlobOrBase64(
  input: { base64?: string; mimeType?: string; blob?: Blob },
  generation: number,
  opts?: { preferNativeAndroid?: boolean }
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (generation !== activePlaybackGeneration) {
      resolve();
      return;
    }
    let expectedDurationMs = 0;
    if (input.base64) {
      try {
        const wavCheck = inspectAndValidateWavBase64Audibility(
          input.base64,
          input.mimeType || 'audio/wav'
        );
        expectedDurationMs = wavCheck.durationMs;
      } catch (wavErr) {
        reject(wavErr instanceof Error ? wavErr : new Error(String(wavErr)));
        return;
      }
    }

    cleanupActiveAudioElement();

    if (
      opts?.preferNativeAndroid &&
      input.base64 &&
      isNativeAndroidApp() &&
      typeof KoraQwen3Tts.playAudioBase64 === 'function'
    ) {
      void playViaAndroidNativeFallback(
        input.base64,
        input.mimeType || 'audio/wav',
        generation
      )
        .then(() => resolve())
        .catch((err) => reject(err instanceof Error ? err : new Error(String(err))));
      return;
    }

    const canUseBlobUrl =
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function' &&
      typeof Blob !== 'undefined';
    let src = '';
    let localObjectUrl: string | null = null;
    if (input.blob && canUseBlobUrl) {
      localObjectUrl = URL.createObjectURL(input.blob);
      activeAudioObjectUrl = localObjectUrl;
      src = localObjectUrl;
    } else if (input.base64) {
      const convertedBlob = canUseBlobUrl
        ? base64AudioToBlob(input.base64, input.mimeType || 'audio/wav')
        : null;
      if (convertedBlob && canUseBlobUrl) {
        localObjectUrl = URL.createObjectURL(convertedBlob);
        activeAudioObjectUrl = localObjectUrl;
        src = localObjectUrl;
      } else {
        src = `data:${input.mimeType || 'audio/wav'};base64,${input.base64}`;
      }
    } else {
      resolve();
      return;
    }

    const revokeLocalUrl = () => {
      if (!localObjectUrl) return;
      const toRevoke = localObjectUrl;
      localObjectUrl = null;
      if (activeAudioObjectUrl === toRevoke) {
        activeAudioObjectUrl = null;
      }
      if (activeAudioRevokeCallback === revokeLocalUrl) {
        activeAudioRevokeCallback = null;
      }
      try {
        URL.revokeObjectURL(toRevoke);
      } catch {}
    };

    let settled = false;
    const settleResolve = () => {
      if (settled) return;
      settled = true;
      if (activeAudioCancelResolver === settleResolve) {
        activeAudioCancelResolver = null;
      }
      revokeLocalUrl();
      resolve();
    };
    const settleReject = (err: Error) => {
      if (settled) return;
      settled = true;
      if (activeAudioCancelResolver === settleResolve) {
        activeAudioCancelResolver = null;
      }
      revokeLocalUrl();
      reject(err);
    };

    const tryNativeAndroidFallback = (origErr?: Error) => {
      if (
        !input.base64 ||
        !isNativeAndroidApp() ||
        typeof KoraQwen3Tts.playAudioBase64 !== 'function'
      ) {
        if (origErr) settleReject(origErr);
        else settleResolve();
        return;
      }
      void playViaAndroidNativeFallback(
        input.base64,
        input.mimeType || 'audio/wav',
        generation
      )
        .then(() => settleResolve())
        .catch((nativeErr) =>
          settleReject(
            nativeErr instanceof Error ? nativeErr : origErr || new Error(String(nativeErr))
          )
        );
    };

    const audio = new Audio(src);
    activeAudioEl = audio;
    activeAudioCancelResolver = settleResolve;
    activeAudioRevokeCallback = revokeLocalUrl;
    let playStartedAt = Date.now();
    const finish = () => {
      const elapsedMs = Date.now() - playStartedAt;
      const prematureSilentEnd =
        generation === activePlaybackGeneration &&
        Boolean(input.base64) &&
        isNativeAndroidApp() &&
        expectedDurationMs >= 300 &&
        elapsedMs < 80 &&
        audio.currentTime < 0.05;
      if (activeAudioEl === audio) {
        cleanupActiveAudioElement();
      } else {
        revokeLocalUrl();
      }
      if (prematureSilentEnd) {
        tryNativeAndroidFallback();
        return;
      }
      settleResolve();
    };
    audio.onended = finish;
    audio.onerror = () => {
      const wasCancelled = generation !== activePlaybackGeneration;
      if (activeAudioEl === audio) cleanupActiveAudioElement();
      else revokeLocalUrl();
      if (wasCancelled) {
        settleResolve();
      } else {
        tryNativeAndroidFallback(new Error('오디오 재생에 실패했습니다.'));
      }
    };
    playStartedAt = Date.now();
    audio.play().catch((err) => {
      const wasCancelled = generation !== activePlaybackGeneration;
      if (activeAudioEl === audio) cleanupActiveAudioElement();
      else revokeLocalUrl();
      if (wasCancelled) {
        settleResolve();
      } else {
        tryNativeAndroidFallback(err instanceof Error ? err : new Error(String(err)));
      }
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
    let settled = false;
    const settleResolve = () => {
      if (settled) return;
      settled = true;
      if (activeWebSpeechCancelResolver === settleResolve) {
        activeWebSpeechCancelResolver = null;
      }
      resolve();
    };
    try {
      cancelActiveWebSpeech();
      activeWebSpeechCancelResolver = settleResolve;
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'ko-KR';
      utter.rate = Math.max(0.5, Math.min(2.0, rate));
      utter.pitch = Math.max(0.5, Math.min(2.0, pitch));
      const voices = window.speechSynthesis.getVoices?.() || [];
      const koVoice = voices.find((v) => v.lang.toLowerCase().startsWith('ko'));
      if (koVoice) utter.voice = koVoice;
      utter.onend = settleResolve;
      utter.onerror = settleResolve;
      window.speechSynthesis.speak(utter);
    } catch (err) {
      if (!settled) {
        settled = true;
        if (activeWebSpeechCancelResolver === settleResolve) {
          activeWebSpeechCancelResolver = null;
        }
        reject(err);
      }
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
  throwOnFailure: boolean,
  modulation?: EmotionVoiceModulation,
  activeEmotion?: ChatEmotionState | null,
  settings?: EngineSettings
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
  const caps = getElevenLabsModelCapabilities(resolved.elevenLabsModelId);
  const userStability =
    typeof settings?.elevenLabsStability === 'number' && Number.isFinite(settings.elevenLabsStability)
      ? settings.elevenLabsStability
      : undefined;
  const userSimilarity =
    typeof settings?.elevenLabsSimilarityBoost === 'number' && Number.isFinite(settings.elevenLabsSimilarityBoost)
      ? settings.elevenLabsSimilarityBoost
      : undefined;
  const userStyle =
    typeof settings?.elevenLabsStyle === 'number' && Number.isFinite(settings.elevenLabsStyle)
      ? settings.elevenLabsStyle
      : undefined;

  const effectiveVoiceSettings = {
    stability: userStability ?? modulation?.elevenLabs.stability ?? 0.5,
    ...(caps.supportsSimilarityBoost
      ? { similarityBoost: userSimilarity ?? modulation?.elevenLabs.similarityBoost ?? 0.78 }
      : {}),
    ...(caps.supportsStyle
      ? { style: userStyle ?? modulation?.elevenLabs.style ?? 0 }
      : {}),
    ...(caps.supportsSpeed
      ? { speed: modulation?.elevenLabs.speed ?? resolved.speed }
      : {}),
    ...(caps.supportsSpeakerBoost ? { useSpeakerBoost: true } : {}),
  };
  const endpoint = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(resolved.elevenLabsVoiceId)}`;
  const sendReq = async (bodyObj: Record<string, unknown>, signal?: AbortSignal) =>
    fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'xi-api-key': cfg.elevenLabsApiKey,
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify(bodyObj),
      ...(signal ? { signal } : {}),
    });

  // Only split into multiple ElevenLabs requests on explicit dash breaks when text exceeds single-chunk budget
  const rawSegments = splitTextWithProsodyPauses(speakable, {
    pauseScale: modulation?.pauseScale ?? 1.0,
    splitOnPunctShift: false,
    splitOnEllipsis: false,
    skipSplitWithinChars: 200,
  });
  const segments =
    rawSegments.length > 1 &&
    rawSegments.some((s) => s.boundaryKind === 'ellipsis' || s.boundaryKind === 'dash')
      ? rawSegments
      : [{ text: speakable, pauseAfterMs: 0, boundaryKind: 'none' as const }];

  const result = await runWithLookaheadPrefetch({
    items: segments,
    isCancelled: () => generation !== activePlaybackGeneration,
    prefetch: async (seg, segIdx, signal): Promise<{ ok: boolean; blob?: Blob }> => {
      const taggedText =
        segIdx === 0
          ? applyElevenLabsEmotionAudioTags(seg.text, activeEmotion, {
              enabled: settings?.elevenLabsAudioTagsEnabled !== false,
              modelId: resolved.elevenLabsModelId,
            })
          : applyElevenLabsEmotionAudioTags(seg.text, null, {
              enabled: false,
              modelId: resolved.elevenLabsModelId,
            });
      const payload = buildElevenLabsTtsPayloadV4({
        text: taggedText,
        modelId: resolved.elevenLabsModelId,
        languageCode: cfg.koreanLanguageLock ? 'ko' : undefined,
        voiceSettings: effectiveVoiceSettings,
      });
      const bodyObj: Record<string, unknown> = { ...(payload as unknown as Record<string, unknown>) };

      let res: Response;
      try {
        res = await sendReq(bodyObj, signal);
        if (!res.ok && (res.status === 400 || res.status === 422)) {
          const stripped: Record<string, unknown> = { ...bodyObj };
          delete stripped.voice_settings;
          res = await sendReq(stripped, signal);
        }
      } catch (err) {
        if (signal.aborted || generation !== activePlaybackGeneration) {
          return { ok: true };
        }
        if (throwOnFailure) {
          const reason = err instanceof Error ? err.message : '네트워크 오류';
          throw new Error(`일레븐랩스 서버에 연결하지 못했습니다: ${reason}`);
        }
        return { ok: false };
      }
      if (!res.ok) {
        const rawBody = await res.text().catch(() => '');
        if (throwOnFailure) {
          throw new Error(formatElevenLabsTtsError(res.status, rawBody));
        }
        return { ok: false };
      }
      const blob = await res.blob();
      return { ok: true, blob };
    },
    play: async (fetched) => {
      if (!fetched.ok) return false;
      if (!fetched.blob) return true;
      await playAudioBlobOrBase64({ blob: fetched.blob }, generation);
      return true;
    },
    onPause: async (seg) => {
      if (seg.pauseAfterMs > 0) {
        await sleepInterruptible(seg.pauseAfterMs, generation);
      }
    },
  });
  return result;
}

const NATIVE_VOICE_STATUS_CACHE_TTL_MS = 8000;
let cachedSherpaVoiceStatus: { value: SherpaVoiceStatusResult | null; ts: number } | null = null;
let cachedZonosVoiceStatus: { value: ZonosVoiceStatusResult | null; ts: number } | null = null;
let cachedQwen3TtsStatus: { value: Qwen3TtsStatusResult | null; ts: number } | null = null;

async function getCachedQwen3TtsStatus(): Promise<Qwen3TtsStatusResult | null> {
  const now = Date.now();
  if (
    cachedQwen3TtsStatus &&
    (cachedQwen3TtsStatus.value?.voxcpm2Installed ||
      cachedQwen3TtsStatus.value?.baseInstalled ||
      cachedQwen3TtsStatus.value?.customVoiceInstalled ||
      cachedQwen3TtsStatus.value?.voiceDesignInstalled) &&
    now - cachedQwen3TtsStatus.ts < NATIVE_VOICE_STATUS_CACHE_TTL_MS
  ) {
    return cachedQwen3TtsStatus.value;
  }
  const value = await getQwen3TtsStatus().catch(() => null);
  cachedQwen3TtsStatus = { value, ts: Date.now() };
  return value;
}

async function getCachedSherpaVoiceStatus(): Promise<SherpaVoiceStatusResult | null> {
  const now = Date.now();
  if (
    cachedSherpaVoiceStatus &&
    cachedSherpaVoiceStatus.value?.ttsReady &&
    now - cachedSherpaVoiceStatus.ts < NATIVE_VOICE_STATUS_CACHE_TTL_MS
  ) {
    return cachedSherpaVoiceStatus.value;
  }
  const value = await getSherpaVoiceStatus().catch(() => null);
  cachedSherpaVoiceStatus = { value, ts: Date.now() };
  return value;
}

async function getCachedZonosVoiceStatus(): Promise<ZonosVoiceStatusResult | null> {
  const now = Date.now();
  if (
    cachedZonosVoiceStatus &&
    (cachedZonosVoiceStatus.value?.ready || cachedZonosVoiceStatus.value?.installed) &&
    now - cachedZonosVoiceStatus.ts < NATIVE_VOICE_STATUS_CACHE_TTL_MS
  ) {
    return cachedZonosVoiceStatus.value;
  }
  const value = await getZonosVoiceStatus().catch(() => null);
  cachedZonosVoiceStatus = { value, ts: Date.now() };
  return value;
}

export interface OnDeviceZonosCloneBridge {
  synthesizeZonosClone?: (options: {
    text: string;
    voiceId?: string;
    referenceWavBase64?: string;
    referenceWavPath?: string;
    speed?: number;
    requestId?: string;
  }) => Promise<{ ok?: boolean; cancelled?: boolean }>;
}

/**
 * Android 기기 내 ZONOS3-Mini 직접 합성 경로.
 * Capacitor 프록시 특성상 미구현 메서드(synthesizeZonosCloneBuffer 등)도 typeof === 'function'으로 판정되므로,
 * 실제 구현된 synthesizeZonosClone만 안전하게 순차 호출해 160자 초과 문장에서도 크래시를 방지합니다.
 */
export async function runOnDeviceZonosCloneSegments(params: {
  speakable: string;
  pauseScale: number;
  voiceId: string;
  referenceWavBase64?: string;
  referenceWavPath?: string;
  speed: number;
  generation: number;
  isCancelled: () => boolean;
  bridge: OnDeviceZonosCloneBridge;
}): Promise<boolean> {
  if (typeof params.bridge.synthesizeZonosClone !== 'function') {
    return false;
  }
  const plannedChunks = planOnDeviceZonosChunks(params.speakable, {
    softMaxChars: 135,
    hardMaxChars: 160,
    minTailChars: 30,
    normalizeText: normalizeKoreanTextForLocalTts,
  });
  for (let idx = 0; idx < plannedChunks.length; idx += 1) {
    if (params.isCancelled()) return true;
    const normalizedChunk = plannedChunks[idx];
    if (!normalizedChunk) continue;
    const omitRedundantBase64 = idx > 0 && Boolean(params.referenceWavPath?.trim());
    const res = await params.bridge.synthesizeZonosClone({
      text: normalizedChunk,
      voiceId: params.voiceId,
      referenceWavBase64: omitRedundantBase64 ? '' : params.referenceWavBase64 || '',
      referenceWavPath: params.referenceWavPath || '',
      speed: params.speed,
      requestId: `zonos-tts-${params.generation}-${idx}`,
    });
    if (res?.cancelled || params.isCancelled()) {
      return true;
    }
  }
  return true;
}

const QWEN3_EMOTION_VOICE_DIRECTIVES: Record<string, string> = {
  happy: '밝고 기쁜 어조로 따뜻하게',
  laugh: '신나고 환하게 웃음이 묻어나는 어조로',
  shy: '수줍고 조심스럽고 부드러운 어조로',
  love: '다정하고 애정이 담긴 포근한 어조로',
  teasing: '장난스럽고 경쾌하게 놀리는 어조로',
  sad: '슬프고 차분하게 가라앉은 어조로',
  angry: '화나고 단호하며 힘이 실린 어조로',
  contempt: '차갑고 도도하며 냉소적인 어조로',
  surprised: '놀라고 생동감 있는 어조로',
  serious: '진지하고 차분하며 무게감 있는 어조로',
  fear: '긴장하고 떨리며 조심스러운 어조로',
  sleepy: '졸리고 나른하며 느긋한 어조로',
  seductive: '매혹적이고 나지막한 어조로',
  flirty: '설레고 다정하게 이끄는 어조로',
  flustered: '당황하고 수줍은 어조로',
  mesmerized: '황홀하고 몽환적인 어조로',
  pleading: '애절하고 간절하게 부탁하는 어조로',
  intimate: '가까이에서 속삭이듯 친밀하고 나지막한 어조로',
  afterglow: '여운이 남는 나른하고 부드러운 어조로',
};

const MAX_NATIVE_QWEN3_REF_CACHE_ENTRIES = 32;
const nativeQwen3CachedRefPaths = new Map<
  string,
  { path: string; updatedAt: number; wavLen: number }
>();

function isVerifiedAbsoluteNativePath(p: unknown): p is string {
  return typeof p === 'string' && p.length > 1 && p.startsWith('/') && !p.startsWith('//');
}

function getCachedNativeQwen3RefPath(voiceKey: string, updatedAt: number, wavLen: number): string {
  if (!voiceKey || voiceKey === 'default_voice') return '';
  const hit = nativeQwen3CachedRefPaths.get(voiceKey);
  if (!hit) return '';
  if ((updatedAt > 0 && hit.updatedAt !== updatedAt) || (wavLen > 0 && hit.wavLen > 0 && hit.wavLen !== wavLen)) {
    nativeQwen3CachedRefPaths.delete(voiceKey);
    return '';
  }
  nativeQwen3CachedRefPaths.delete(voiceKey);
  nativeQwen3CachedRefPaths.set(voiceKey, hit);
  return hit.path;
}

function setCachedNativeQwen3RefPath(
  voiceKey: string,
  path: string,
  updatedAt: number,
  wavLen: number
): void {
  if (!voiceKey || voiceKey === 'default_voice' || !isVerifiedAbsoluteNativePath(path)) return;
  nativeQwen3CachedRefPaths.delete(voiceKey);
  nativeQwen3CachedRefPaths.set(voiceKey, { path, updatedAt, wavLen });
  while (nativeQwen3CachedRefPaths.size > MAX_NATIVE_QWEN3_REF_CACHE_ENTRIES) {
    const oldest = nativeQwen3CachedRefPaths.keys().next().value as string | undefined;
    if (!oldest) break;
    nativeQwen3CachedRefPaths.delete(oldest);
  }
}

function isMissingNativeRefWavError(errOrMsg: unknown): boolean {
  const msg =
    typeof errOrMsg === 'string'
      ? errOrMsg
      : errOrMsg instanceof Error
        ? errOrMsg.message
        : errOrMsg && typeof errOrMsg === 'object' && 'message' in errOrMsg
          ? String((errOrMsg as { message?: unknown }).message || '')
          : String(errOrMsg || '');
  if (!msg) return false;
  if (/중지되었|cancel|abort/i.test(msg)) return false;
  return /참조\s*목소리\s*WAV\s*파일을\s*찾을\s*수\s*없|참조.*찾을\s*수\s*없|reference.*wav.*not\s*found|voice[-_ ]?ref.*not\s*found|ENOENT|No such file/i.test(
    msg
  );
}

function buildOnDeviceQwen3EmotionInstruction(
  baseInstruction: string | undefined,
  emotion: ChatEmotionState | null | undefined,
  enabled: boolean
): string | undefined {
  const cleanBase = baseInstruction?.trim() || '';
  if (!enabled || !emotion) return cleanBase || undefined;
  const key = emotion.key.trim().toLowerCase();
  const intensity = Number.isFinite(emotion.intensity) ? emotion.intensity : 0.7;
  if (!key || key === 'neutral' || intensity < 0.25) return cleanBase || undefined;
  const directive = QWEN3_EMOTION_VOICE_DIRECTIVES[key];
  if (!directive) return cleanBase || undefined;
  const prefix = intensity >= 0.8 ? '강한 감정으로 ' : intensity < 0.45 ? '은은하게 ' : '';
  const emotionClause = `${prefix}${directive}`;
  if (!cleanBase) return `${emotionClause} 말해 주세요`;
  if (cleanBase.includes(directive)) return cleanBase;
  return `${cleanBase}, ${emotionClause}`;
}

async function synthesizeAndPlaySingleText(
  text: string,
  settings: EngineSettings,
  character: Pick<CharacterCard, 'id' | 'name' | 'voiceProfile' | 'emotionVoiceSamples'> | null | undefined,
  generation: number,
  opts: { isPreviewSample?: boolean; alreadyExtracted?: boolean; emotion?: ChatEmotionState | null } = {}
): Promise<void> {
  if (generation !== activePlaybackGeneration) return;
  const cfg = getEffectiveVoiceRouting(settings);
  const nativeAndroid = isNativeAndroidApp();
  const showSensitive = Boolean(settings.showSensitiveContent);
  const emotionEnabled = settings.emotionEngineEnabled !== false;

  // Strip hidden [[EMO:...]] tags BEFORE any speech extraction or synthesis
  const explicitTagEmo = extractExplicitEmotionTag(text, showSensitive);
  const tagStrippedText = stripEmotionTags(text);
  const activeEmotion: ChatEmotionState | null = emotionEnabled
    ? opts.emotion ??
      explicitTagEmo ??
      (tagStrippedText ? inferEmotionFromTextFallback(tagStrippedText, showSensitive) : null)
    : null;

  // Optional per-character emotion voice sample override (do NOT hijack explicit elevenlabs_direct or custom_voice mode)
  const emotionSample =
    activeEmotion &&
    character?.voiceProfile?.mode !== 'elevenlabs_direct' &&
    character?.voiceProfile?.mode !== 'custom_voice' &&
    !character?.voiceProfile?.customVoiceSpeaker
      ? resolveEmotionVoiceSample(character, activeEmotion.key, { showSensitiveContent: showSensitive })
      : null;
  const effectiveCharacter = emotionSample
    ? {
        id: character?.id || 'char',
        name: character?.name || '',
        voiceProfile: {
          ...(character?.voiceProfile || { mode: 'cloned_voice' as const }),
          mode: 'cloned_voice' as const,
          localVoiceBlobId: emotionSample.localVoiceBlobId || character?.voiceProfile?.localVoiceBlobId,
          voiceBankId: emotionSample.voiceBankId || character?.voiceProfile?.voiceBankId,
          promptText: emotionSample.promptText || character?.voiceProfile?.promptText,
          sampleLabel: emotionSample.sampleLabel || character?.voiceProfile?.sampleLabel,
        },
        emotionVoiceSamples: character?.emotionVoiceSamples,
      }
    : character;

  const preClonedRef = resolveClonedVoiceReference(cfg, effectiveCharacter?.voiceProfile);
  const localBlobId = preClonedRef.localVoiceBlobId || '';
  const effectiveVoiceBankId = preClonedRef.voiceBankId || '';
  const isNonCloneLockedMode =
    effectiveCharacter?.voiceProfile?.mode === 'preset_voice' ||
    effectiveCharacter?.voiceProfile?.mode === 'elevenlabs_direct' ||
    effectiveCharacter?.voiceProfile?.mode === 'custom_voice' ||
    Boolean(effectiveCharacter?.voiceProfile?.customVoiceSpeaker?.trim());
  const isExplicitCloneProvider =
    cfg.ttsProvider === 'ondevice_voxcpm2_tts' ||
    cfg.ttsProvider === 'ondevice_qwen3_tts_clone' ||
    cfg.ttsProvider === 'ondevice_zonos3_clone' ||
    cfg.ttsProvider === 'pc_voxcpm2_tts' ||
    cfg.ttsProvider === 'pc_qwen3_tts_clone' ||
    cfg.ttsProvider === 'pc_zonos3_clone';
  const shouldLookupLocalBlob =
    !isNonCloneLockedMode &&
    (Boolean(localBlobId) ||
      Boolean(effectiveVoiceBankId) ||
      preClonedRef.hasClonedVoice ||
      isExplicitCloneProvider ||
      cfg.ttsProvider === 'auto_korean_best');

  // 합성 시작 전 불필요한 상태 조회 대기를 줄이기 위해 현재 경로에 필요한 상태만 병렬 조회합니다.
  const explicitElevenLabs =
    effectiveCharacter?.voiceProfile?.mode === 'elevenlabs_direct' ||
    cfg.ttsProvider === 'elevenlabs_direct';
  const needPcStatus =
    !explicitElevenLabs &&
    (canUsePcAudioServerForTts(settings, cfg.ttsProvider) ||
      Boolean(
        effectiveVoiceBankId &&
          !localBlobId &&
          canUsePcAudioServerForTts(settings, 'auto_korean_best')
      ));
  const needSherpaStatus =
    nativeAndroid &&
    !explicitElevenLabs &&
    cfg.ttsProvider !== 'ondevice_voxcpm2_tts' &&
    cfg.ttsProvider !== 'ondevice_qwen3_tts_clone' &&
    cfg.ttsProvider !== 'ondevice_zonos3_clone' &&
    cfg.ttsProvider !== 'mlkit_system' &&
    cfg.ttsProvider !== 'browser_web_speech';
  const needZonosStatus =
    nativeAndroid &&
    !explicitElevenLabs &&
    cfg.ttsProvider !== 'ondevice_supertonic3_ko' &&
    cfg.ttsProvider !== 'mlkit_system' &&
    cfg.ttsProvider !== 'browser_web_speech';
  const needQwen3Status =
    nativeAndroid &&
    !explicitElevenLabs &&
    cfg.ttsProvider !== 'ondevice_supertonic3_ko' &&
    cfg.ttsProvider !== 'mlkit_system' &&
    cfg.ttsProvider !== 'browser_web_speech';

  const [pcStatus, sherpaStatus, zonosStatus, qwen3TtsStatus, localBlob] = await Promise.all([
    needPcStatus ? fetchPcAudioStatus(settings).catch(() => null) : Promise.resolve(null),
    needSherpaStatus ? getCachedSherpaVoiceStatus() : Promise.resolve(null),
    needZonosStatus ? getCachedZonosVoiceStatus() : Promise.resolve(null),
    needQwen3Status ? getCachedQwen3TtsStatus() : Promise.resolve(null),
    shouldLookupLocalBlob
      ? resolveRecoveredLocalVoiceBlob({
          localVoiceBlobId: localBlobId || undefined,
          voiceBankId: effectiveVoiceBankId || undefined,
          allowLatestFallback: !isNonCloneLockedMode,
        }).catch(() => null)
      : Promise.resolve(null),
  ]);

  if (generation !== activePlaybackGeneration) return;
  const shouldExposeRecoveredBlobToRoute = Boolean(
    localBlob && (preClonedRef.hasClonedVoice || isExplicitCloneProvider)
  );
  const baseResolved = resolveEffectiveTtsRoute(settings, effectiveCharacter, {
    isNativeAndroid: nativeAndroid,
    pcAudioStatus: pcStatus,
    sherpaStatus,
    zonosStatus,
    qwen3TtsStatus,
    localVoiceElevenLabsId: localBlob?.elevenLabsVoiceId?.trim() || undefined,
    ...(shouldExposeRecoveredBlobToRoute
      ? {
          recoveredLocalVoiceBlobId: localBlob?.id,
          recoveredVoiceBankId: localBlob?.pcVoiceBankId,
          recoveredPromptText: localBlob?.promptText,
        }
      : {}),
  });

  const modulation = resolveEmotionVoiceModulation({
    emotionKey: activeEmotion?.key || 'neutral',
    intensity: activeEmotion?.intensity ?? 0.7,
    baseSpeed: baseResolved.speed,
    basePitch: baseResolved.pitch,
    elevenLabsModelId: baseResolved.elevenLabsModelId,
    similarityBoost: settings.elevenLabsSimilarityBoost,
  });
  const resolved: ResolvedTtsRoute = emotionEnabled
    ? {
        ...baseResolved,
        speed: modulation.speed,
        pitch: modulation.pitch,
      }
    : baseResolved;

  const preserveExpressiveTags =
    resolved.route === 'pc_supertonic3_ko' || resolved.route === 'ondevice_supertonic3_ko';

  let speakable = '';
  if (opts.alreadyExtracted) {
    speakable = extractKoreanSpeakableText(tagStrippedText, {
      readNarration: true,
      quoteFilter: 'none',
      preserveExpressiveTags,
    });
  } else {
    speakable = extractKoreanSpeakableText(tagStrippedText, {
      readNarration: resolved.readNarration,
      quoteFilter: resolved.quoteFilter,
      preserveExpressiveTags,
    });
    if (!speakable && opts.isPreviewSample && resolved.quoteFilter !== 'none') {
      speakable = extractKoreanSpeakableText(tagStrippedText, {
        readNarration: resolved.readNarration,
        quoteFilter: 'none',
        preserveExpressiveTags,
      });
    }
  }
  speakable = stripEmotionTags(speakable);
  if (!speakable) return;

  const maxSingleChunkChars =
    resolved.route === 'ondevice_voxcpm2_tts' ||
    resolved.route === 'ondevice_qwen3_tts_clone' ||
    resolved.route === 'ondevice_zonos3_clone' ||
    resolved.route === 'pc_voxcpm2_tts' ||
    resolved.route === 'pc_qwen3_tts_clone' ||
    resolved.route === 'pc_zonos3_clone'
      ? 160
      : 200;
  const prosodySegments = splitTextWithProsodyPauses(speakable, {
    pauseScale: modulation.pauseScale,
    splitOnPunctShift: false,
    splitOnEllipsis: false,
    skipSplitWithinChars: maxSingleChunkChars,
    minPunctShiftChars: 25,
  });
  const effectiveSegments =
    prosodySegments.length > 0
      ? prosodySegments
      : [{ text: speakable, pauseAfterMs: 0, boundaryKind: 'none' as const }];

  emitTtsState({
    activeItemId: currentTtsState.activeItemId,
    speaking: true,
    engineLabel: resolved.label,
  });

  const allowPcNow =
    canUsePcAudioServerForTts(settings, cfg.ttsProvider) ||
    (resolved.usesPcServer && canUsePcAudioServerForTts(settings, 'auto_korean_best'));
  const explicitCloned =
    resolved.hasClonedVoice ||
    effectiveCharacter?.voiceProfile?.mode === 'cloned_voice' ||
    effectiveCharacter?.voiceProfile?.mode === 'custom_voice' ||
    Boolean(resolved.customVoiceSpeaker) ||
    cfg.ttsProvider === 'pc_voxcpm2_tts' ||
    cfg.ttsProvider === 'ondevice_voxcpm2_tts' ||
    cfg.ttsProvider === 'pc_qwen3_tts_clone' ||
    cfg.ttsProvider === 'ondevice_qwen3_tts_clone' ||
    cfg.ttsProvider === 'pc_zonos3_clone' ||
    cfg.ttsProvider === 'ondevice_zonos3_clone' ||
    cfg.ttsProvider === 'pc_external_clone';

  const runOnDeviceQwen3Tts = async (preferredModelId?: string): Promise<boolean> => {
    if (!nativeAndroid) return false;
    let isVoxCpm2 =
      preferredModelId === 'voxcpm2-q8' || resolved.route === 'ondevice_voxcpm2_tts';

    const clampRatePitch = (val: number) => Math.max(0.5, Math.min(2.0, Math.round(val * 1000) / 1000));
    const effectiveSpeed = emotionEnabled
      ? clampRatePitch(baseResolved.speed * modulation.speedScale)
      : clampRatePitch(baseResolved.speed);
    const effectivePitch = emotionEnabled
      ? clampRatePitch(baseResolved.pitch * modulation.pitchScale)
      : clampRatePitch(baseResolved.pitch);
    const hasActiveNonNeutralEmotion = Boolean(
      emotionEnabled && activeEmotion && activeEmotion.key && activeEmotion.key !== 'neutral'
    );
    const interChunkPauseMs = hasActiveNonNeutralEmotion
      ? Math.round(Math.max(120, Math.min(450, 220 * modulation.pauseScale)))
      : 0;

    let completed = false;
    try {
      if (resolved.customVoiceSpeaker) {
        if (typeof KoraQwen3Tts.synthesizeCustomVoice !== 'function') return false;
        if (!qwen3TtsStatus?.customVoiceInstalled) {
          throw new Error(
            '온디바이스 Qwen3-TTS 커스텀 보이스 모델이 아직 설치되지 않았습니다. 보이스 스튜디오에서 모델을 먼저 설치해 주세요.'
          );
        }
        emitTtsState({
          activeItemId: currentTtsState.activeItemId,
          speaking: true,
          engineLabel: `온디바이스 Qwen3-TTS 커스텀 보이스 · ${resolved.customVoiceSpeaker}`,
        });
        const effectiveInstruction = buildOnDeviceQwen3EmotionInstruction(
          resolved.customVoiceInstruction,
          activeEmotion,
          emotionEnabled
        );
        const plannedChunks = planOnDeviceZonosChunks(
          normalizeMixedScriptForOnDeviceQwen3(speakable),
          {
            softMaxChars: 42,
            hardMaxChars: 55,
            minTailChars: 14,
            normalizeText: normalizeKoreanTextForLocalTts,
          }
        );
        for (let idx = 0; idx < plannedChunks.length; idx += 1) {
          if (generation !== activePlaybackGeneration) {
            completed = true;
            return true;
          }
          const normalizedChunk = normalizeMixedScriptForOnDeviceQwen3(plannedChunks[idx] || '');
          if (!normalizedChunk) continue;
          const maxTokens = Math.max(120, Math.min(360, Math.ceil(normalizedChunk.length * 5) + 72));
          const res = await withOnDeviceQwen3Timeout(
            KoraQwen3Tts.synthesizeCustomVoice({
              speaker: resolved.customVoiceSpeaker,
              instruction: effectiveInstruction,
              text: normalizedChunk,
              speed: effectiveSpeed,
              pitch: effectivePitch,
              language: 'ko',
              maxTokens,
            })
          );
          if (generation !== activePlaybackGeneration) {
            completed = true;
            return true;
          }
          if (!res?.ok || !res.audioBase64) {
            throw new Error(res?.error || '온디바이스 커스텀 보이스 합성에 실패했습니다.');
          }
          await playAudioBlobOrBase64(
            { base64: res.audioBase64, mimeType: res.mimeType || 'audio/wav' },
            generation,
            { preferNativeAndroid: true }
          );
          if (interChunkPauseMs > 0 && idx + 1 < plannedChunks.length) {
            await sleepInterruptible(interChunkPauseMs, generation);
          }
        }
        completed = true;
        return true;
      }

      if (typeof KoraQwen3Tts.synthesizeClone !== 'function') return false;
      isVoxCpm2 = resolveOnDeviceCloneEngineSelection({
        initialIsVoxCpm2: isVoxCpm2,
        qwen3TtsStatus,
      }).isVoxCpm2;
      const voiceKey =
        resolved.localVoiceBlobId ||
        localBlob?.id ||
        resolved.voiceBankId ||
        character?.id ||
        'default_voice';
      const refBase64 = localBlob?.wavBase64?.trim() || '';
      const refUpdatedAt = localBlob?.updatedAt ?? 0;
      const verifiedVaultPath = isVerifiedAbsoluteNativePath(localBlob?.vaultPath)
        ? localBlob!.vaultPath!.trim()
        : '';
      const inMemCachedPath = getCachedNativeQwen3RefPath(voiceKey, refUpdatedAt, refBase64.length);
      const absSavedPath = isVerifiedAbsoluteNativePath(localBlob?.savedFilePath)
        ? localBlob!.savedFilePath!.trim()
        : '';
      let cachedRefPath = verifiedVaultPath || inMemCachedPath || absSavedPath;
      let nativeRefCached = Boolean(cachedRefPath);
      let persistedVaultPath = verifiedVaultPath;
      assertOnDeviceCloneReferenceAvailable({
        isVoxCpm2,
        refBase64,
        cachedRefPath,
      });
      emitTtsState({
        activeItemId: currentTtsState.activeItemId,
        speaking: true,
        engineLabel: isVoxCpm2
          ? resolved.label.includes('VoxCPM2')
            ? resolved.label
            : '기기에서 바로 사용 · VoxCPM2'
          : resolved.label.includes('Qwen3-TTS')
            ? resolved.label
            : '기기에서 바로 사용 · Qwen3-TTS',
      });
      const plannedChunks = planOnDeviceZonosChunks(
        normalizeMixedScriptForOnDeviceQwen3(speakable),
        {
          softMaxChars: isVoxCpm2 ? 32 : 42,
          hardMaxChars: isVoxCpm2 ? 44 : 55,
          minTailChars: isVoxCpm2 ? 10 : 14,
          normalizeText: normalizeKoreanTextForLocalTts,
        }
      );
      const referenceText = resolved.promptText || localBlob?.promptText || '';
      for (let idx = 0; idx < plannedChunks.length; idx += 1) {
        if (generation !== activePlaybackGeneration) {
          completed = true;
          return true;
        }
        const normalizedChunk = normalizeMixedScriptForOnDeviceQwen3(plannedChunks[idx] || '');
        if (!normalizedChunk) continue;
        const maxTokens = Math.max(120, Math.min(360, Math.ceil(normalizedChunk.length * 5) + 72));
        const shouldSendBase64 = !nativeRefCached && Boolean(refBase64);
        const callNativeClone = (opts: { includeBase64: boolean; refPath: string }) =>
          withOnDeviceQwen3Timeout(
            KoraQwen3Tts.synthesizeClone({
              text: normalizedChunk,
              voiceId: voiceKey,
              ...(opts.includeBase64 ? { referenceWavBase64: refBase64 } : {}),
              ...(opts.refPath ? { referenceWavPath: opts.refPath } : {}),
              referenceText,
              speed: effectiveSpeed,
              pitch: effectivePitch,
              language: 'ko',
              ...(isVoxCpm2 ? { modelId: 'voxcpm2-q8' } : {}),
              maxTokens,
            })
          );

        let res: Awaited<ReturnType<typeof KoraQwen3Tts.synthesizeClone>> | null = null;
        try {
          res = await callNativeClone({ includeBase64: shouldSendBase64, refPath: cachedRefPath });
        } catch (err) {
          if (generation !== activePlaybackGeneration) {
            completed = true;
            return true;
          }
          if (!shouldSendBase64 && Boolean(refBase64) && isMissingNativeRefWavError(err)) {
            cachedRefPath = '';
            nativeRefCached = false;
            nativeQwen3CachedRefPaths.delete(voiceKey);
            res = await callNativeClone({ includeBase64: true, refPath: '' });
          } else {
            throw err;
          }
        }
        if (
          !shouldSendBase64 &&
          Boolean(refBase64) &&
          (!res?.ok || !res.audioBase64) &&
          isMissingNativeRefWavError(res?.error)
        ) {
          cachedRefPath = '';
          nativeRefCached = false;
          nativeQwen3CachedRefPaths.delete(voiceKey);
          res = await callNativeClone({ includeBase64: true, refPath: '' });
        }
        if (generation !== activePlaybackGeneration) {
          completed = true;
          return true;
        }
        if (!res?.ok || !res.audioBase64) {
          throw new Error(
            res?.error ||
              (isVoxCpm2
                ? '온디바이스 VoxCPM2 음성 합성에 실패했습니다.'
                : '온디바이스 Qwen3-TTS 목소리 복제에 실패했습니다.')
          );
        }
        const returnedRefPath = (res as { referenceWavPath?: string } | null)?.referenceWavPath;
        if (isVerifiedAbsoluteNativePath(returnedRefPath)) {
          cachedRefPath = returnedRefPath;
          nativeRefCached = true;
          setCachedNativeQwen3RefPath(voiceKey, returnedRefPath, refUpdatedAt, refBase64.length);
          if (localBlob?.id && persistedVaultPath !== returnedRefPath) {
            persistedVaultPath = returnedRefPath;
            const targetBlobId = localBlob.id;
            const fallbackBlob = localBlob;
            void getLocalVoiceBlob(targetBlobId)
              .then((latest) => {
                const record = latest || fallbackBlob;
                if (record.vaultPath === returnedRefPath) return;
                return saveLocalVoiceBlob({ ...record, vaultPath: returnedRefPath });
              })
              .catch(() => undefined);
          }
        } else if (cachedRefPath || voiceKey !== 'default_voice') {
          nativeRefCached = true;
        }
        await playAudioBlobOrBase64(
          { base64: res.audioBase64, mimeType: res.mimeType || 'audio/wav' },
          generation,
          { preferNativeAndroid: true }
        );
        if (interChunkPauseMs > 0 && idx + 1 < plannedChunks.length) {
          await sleepInterruptible(interChunkPauseMs, generation);
        }
      }
      completed = true;
      return true;
    } finally {
      if (!completed && generation === activePlaybackGeneration) {
        emitTtsState({ activeItemId: null, speaking: false, engineLabel: '' });
      }
    }
  };

  const runOndeviceZonosClone = async (): Promise<boolean> => {
    if (!nativeAndroid || typeof KoraOnDevice.synthesizeZonosClone !== 'function') {
      return false;
    }
    if (!zonosStatus?.ready && !zonosStatus?.installed) {
      throw new Error(
        '온디바이스 목소리 모델(ZONOS3-Mini)이 아직 설치되지 않았습니다. 보이스 스튜디오에서 모델을 먼저 내려받아 주세요.'
      );
    }
    const voiceKey = resolved.localVoiceBlobId || resolved.voiceBankId || character?.id || 'default_voice';
    const refBase64 = localBlob?.wavBase64 || '';
    const refPath = localBlob?.savedFilePath || '';
    if (!refBase64 && !refPath) {
      throw new Error(
        '저장된 내 목소리 파일이 없습니다. 보이스 스튜디오에서 목소리를 먼저 추가해 주세요.'
      );
    }
    emitTtsState({
      activeItemId: currentTtsState.activeItemId,
      speaking: true,
      engineLabel: resolved.label.includes('ZONOS3')
        ? resolved.label
        : '기기에서 바로 사용 · ZONOS3-Mini',
    });
    // 모바일 기기 직접 재생 경로: 미구현 버퍼 프리페치 프록시를 호출하지 않고 실제 구현된 synthesizeZonosClone으로 안정 재생
    return runOnDeviceZonosCloneSegments({
      speakable,
      pauseScale: modulation.pauseScale,
      voiceId: voiceKey,
      referenceWavBase64: refBase64,
      referenceWavPath: refPath,
      speed: resolved.speed,
      generation,
      isCancelled: () => generation !== activePlaybackGeneration,
      bridge: KoraOnDevice,
    });
  };

  // 1) 일레븐랩스 직접 합성 (실패 시 시스템 기본 기계음으로 절대 폴백하지 않음)
  if (resolved.route === 'elevenlabs_direct') {
    await synthesizeAndPlayElevenLabsDirect(
      speakable,
      cfg,
      resolved,
      generation,
      true,
      emotionEnabled ? modulation : undefined,
      activeEmotion,
      settings
    );
    return;
  }

  // 1.3) Android 기기 내 VoxCPM2 온디바이스 한국어 자연 음성 / 목소리 복제 합성
  if (resolved.route === 'ondevice_voxcpm2_tts') {
    try {
      const ok = await runOnDeviceQwen3Tts('voxcpm2-q8');
      if (ok) return;
      throw new Error(
        '온디바이스 VoxCPM2 합성은 Android 앱에서 지원됩니다. PC 연결 또는 일레븐랩스 목소리를 사용해 주세요.'
      );
    } catch (err) {
      if (generation === activePlaybackGeneration) {
        emitTtsState({ activeItemId: null, speaking: false, engineLabel: '' });
      }
      throw err;
    }
  }

  // 1.4) Android 기기 내 Qwen3-TTS 온디바이스 목소리 복제 / 커스텀 보이스 합성
  if (resolved.route === 'ondevice_qwen3_tts_clone') {
    try {
      const ok = await runOnDeviceQwen3Tts();
      if (ok) return;
      throw new Error(
        '온디바이스 Qwen3-TTS 합성은 Android 앱에서 지원됩니다. PC 연결 또는 일레븐랩스 목소리를 사용해 주세요.'
      );
    } catch (err) {
      if (generation === activePlaybackGeneration) {
        emitTtsState({ activeItemId: null, speaking: false, engineLabel: '' });
      }
      throw err;
    }
  }

  // 1.5) Android 기기 내 ZONOS3-Mini 온디바이스 목소리 합성
  if (resolved.route === 'ondevice_zonos3_clone') {
    const ok = await runOndeviceZonosClone();
    if (ok) return;
    throw new Error(
      '온디바이스 목소리 합성은 Android 앱에서 지원됩니다. PC 연결 또는 일레븐랩스 목소리를 사용해 주세요.'
    );
  }

  // 2) PC 서버 TTS (ZONOS3-Mini / Supertonic-3 한국어 / 외부 서버)
  let pcFailureReason = '';
  if (resolved.usesPcServer) {
    if (!allowPcNow) {
      if (explicitCloned) {
        if (cfg.elevenLabsApiKey && resolved.elevenLabsVoiceId) {
          emitTtsState({
            activeItemId: currentTtsState.activeItemId,
            speaking: true,
            engineLabel: '일레븐랩스 실시간 합성',
          });
          await synthesizeAndPlayElevenLabsDirect(
            speakable,
            cfg,
            resolved,
            generation,
            true,
            emotionEnabled ? modulation : undefined,
            activeEmotion,
            settings
          );
          return;
        }
        throw new Error(
          '내 목소리를 재생하려면 온디바이스 목소리 모델을 내려받거나 PC 연결을 확인해 주세요.'
        );
      }
    } else {
      let voiceId = resolved.voiceBankId || localBlob?.pcVoiceBankId || undefined;
      let promptText = resolved.promptText || localBlob?.promptText || undefined;
      const localRefAudioBase64 = localBlob?.wavBase64?.trim() || undefined;
      const pcVoiceState: PcVoiceRefRecoveryState = {
        voiceId,
        referenceAudioBase64: !voiceId ? localRefAudioBase64 : undefined,
        promptText,
      };
      try {
        const pcPlayed = await runWithLookaheadPrefetch({
          items: effectiveSegments.length > 1 ? effectiveSegments : [{ text: speakable, pauseAfterMs: 0, boundaryKind: 'none' as const }],
          isCancelled: () => generation !== activePlaybackGeneration,
          prefetch: async (seg, _idx, signal) => {
            const pcText = shouldNormalizeKoreanTextForPcRoute(resolved.route)
              ? normalizeKoreanTextForLocalTts(seg.text)
              : seg.text;
            return synthesizePcTtsSegmentWithVoiceFallback({
              state: pcVoiceState,
              localRefAudioBase64,
              localVoiceName: localBlob?.name || effectiveCharacter?.name || '내 목소리',
              localVoiceMimeType: 'audio/wav',
              characterId: effectiveCharacter?.id,
              callTts: (effVoiceId, effRefBase64) => {
                const pcTtsReq: Parameters<typeof synthesizeSpeechViaPcServer>[1] & { pitch?: number } = {
                  text: pcText,
                  provider: resolved.pcProvider,
                  voiceId: resolved.customVoiceSpeaker ? undefined : effVoiceId,
                  referenceAudioBase64: resolved.customVoiceSpeaker ? undefined : effRefBase64,
                  promptText: resolved.customVoiceSpeaker ? undefined : pcVoiceState.promptText,
                  ...(resolved.customVoiceSpeaker
                    ? {
                        customSpeaker: resolved.customVoiceSpeaker,
                        customInstruction: resolved.customVoiceInstruction,
                      }
                    : {}),
                  rate: resolved.speed,
                  pitch: Number.isFinite(resolved.pitch) ? resolved.pitch : 1.0,
                  speakerId: resolved.supertonicSpeakerId,
                  steps: resolved.supertonicSteps,
                  readNarration: resolved.readNarration,
                  language: 'ko',
                  ...(emotionEnabled && activeEmotion
                    ? {
                        emotion: activeEmotion.key,
                        emotionIntensity: activeEmotion.intensity,
                        prosodyPause: true,
                      }
                    : { prosodyPause: true }),
                };
                return synthesizeSpeechViaPcServer(settings, pcTtsReq, signal);
              },
              registerVoice: (payload) => importPcVoiceBankEntry(settings, payload),
            });
          },
          play: async (pcRes) => {
            if (pcRes.ok && pcRes.audioBase64 && pcRes.fallback !== 'browser') {
              await playAudioBlobOrBase64(
                { base64: pcRes.audioBase64, mimeType: pcRes.mimeType || 'audio/wav' },
                generation
              );
              return true;
            }
            if (explicitCloned && pcRes.fallback === 'browser') {
              throw new Error(
                pcRes.message ||
                  'PC 클론 보이스 엔진이 준비되지 않아 기본 음성으로 대체하지 않고 중단했습니다.'
              );
            }
            return false;
          },
          onPause: async (seg) => {
            if (seg.pauseAfterMs > 0) {
              await sleepInterruptible(seg.pauseAfterMs, generation);
            }
          },
        });
        if (pcPlayed) return;
        pcFailureReason = 'PC 음성 서버가 재생 가능한 오디오를 반환하지 않았습니다.';
      } catch (err) {
        if (generation !== activePlaybackGeneration) return;
        pcFailureReason = err instanceof Error ? err.message : 'PC 음성 서버 응답 실패';
      }
    }

    if (generation !== activePlaybackGeneration) return;
    const hasLocalCloneVoice = Boolean(localBlob?.wavBase64 || localBlob?.vaultPath || localBlob?.savedFilePath);
    const androidVoxCpm2CanHandle = Boolean(
      nativeAndroid && !resolved.customVoiceSpeaker && qwen3TtsStatus?.voxcpm2Installed
    );
    if (explicitCloned && androidVoxCpm2CanHandle && (resolved.route === 'pc_voxcpm2_tts' || hasLocalCloneVoice)) {
      try {
        const ok = await runOnDeviceQwen3Tts('voxcpm2-q8');
        if (ok) return;
      } catch (fallbackErr) {
        if (!pcFailureReason) {
          pcFailureReason =
            fallbackErr instanceof Error ? fallbackErr.message : '온디바이스 VoxCPM2 재생 실패';
        }
      }
    }
    const androidQwen3CanHandle = Boolean(
      nativeAndroid &&
        (resolved.customVoiceSpeaker
          ? qwen3TtsStatus?.customVoiceInstalled
          : (qwen3TtsStatus?.baseInstalled ||
              qwen3TtsStatus?.base06bInstalled ||
              qwen3TtsStatus?.base17bInstalled) &&
            hasLocalCloneVoice)
    );
    if (explicitCloned && androidQwen3CanHandle) {
      try {
        const ok = await runOnDeviceQwen3Tts();
        if (ok) return;
      } catch (fallbackErr) {
        if (!pcFailureReason) {
          pcFailureReason =
            fallbackErr instanceof Error ? fallbackErr.message : '온디바이스 Qwen3-TTS 재생 실패';
        }
      }
    }
    if (
      explicitCloned &&
      nativeAndroid &&
      (zonosStatus?.ready || zonosStatus?.installed) &&
      hasLocalCloneVoice
    ) {
      try {
        const ok = await runOndeviceZonosClone();
        if (ok) return;
      } catch (fallbackErr) {
        if (!pcFailureReason) {
          pcFailureReason =
            fallbackErr instanceof Error ? fallbackErr.message : '온디바이스 목소리 재생 실패';
        }
      }
    }
    if (cfg.elevenLabsApiKey && resolved.elevenLabsVoiceId) {
      emitTtsState({
        activeItemId: currentTtsState.activeItemId,
        speaking: true,
        engineLabel: '일레븐랩스 실시간 합성',
      });
      const ok = await synthesizeAndPlayElevenLabsDirect(
        speakable,
        cfg,
        resolved,
        generation,
        explicitCloned,
        emotionEnabled ? modulation : undefined,
        activeEmotion,
        settings
      );
      if (ok) return;
    }
    if (explicitCloned) {
      if (pcFailureReason) {
        throw new Error(
          `PC 목소리 합성에 실패했습니다. PC 연결과 Qwen3-TTS 모델 설치 상태를 확인해 주세요 · ${pcFailureReason}`
        );
      }
      throw new Error(
        '선택한 목소리를 재생할 수 없습니다. 온디바이스 목소리 모델을 설치하거나 PC 연결·일레븐랩스 설정을 확인해 주세요.'
      );
    }
  }

  if (generation !== activePlaybackGeneration) return;

  if (explicitCloned) {
    throw new Error(
      pcFailureReason
        ? `클론 보이스 합성에 실패해 기본 음성으로 대체하지 않고 중단했습니다 · ${pcFailureReason}`
        : '클론 보이스 모드에서는 기본 시스템·브라우저 음성으로 대체할 수 없습니다. 보이스 스튜디오에서 클론 음성 엔진과 참조 음성을 확인해 주세요.'
    );
  }

  // 3) Android 기기 내 기본 한국어 목소리 (한국어 발음 정규화기 필수 통과)
  if (
    resolved.route === 'ondevice_supertonic3_ko' ||
    (cfg.ttsProvider !== 'mlkit_system' && cfg.ttsProvider !== 'browser_web_speech')
  ) {
    if (nativeAndroid && sherpaStatus?.ttsReady && typeof KoraOnDevice.synthesizeSherpaTts === 'function') {
      emitTtsState({
        activeItemId: currentTtsState.activeItemId,
        speaking: true,
        engineLabel: `기본 한국어 목소리 · 화자 ${resolved.supertonicSpeakerId + 1}`,
      });
      // 모바일 기기 직접 재생 경로: 미구현 버퍼 프리페치 프록시를 호출하지 않고 실제 구현된 synthesizeSherpaTts로 안정 재생
      const directSherpaSegments = buildOnDeviceDirectTtsSegments(speakable, {
        maxChunkChars: 200,
        pauseScale: modulation.pauseScale,
        splitChunks: splitKoreanSpeakableChunks,
      });
      for (let idx = 0; idx < directSherpaSegments.length; idx += 1) {
        if (generation !== activePlaybackGeneration) return;
        const normalizedChunk = normalizeKoreanTextForLocalTts(directSherpaSegments[idx].text);
        if (!normalizedChunk) continue;
        await KoraOnDevice.synthesizeSherpaTts({
          text: normalizedChunk,
          speakerId: resolved.supertonicSpeakerId,
          steps: resolved.supertonicSteps,
          speed: resolved.speed,
          lang: 'ko',
          requestId: `sherpa-tts-${generation}-${idx}`,
        });
      }
      return;
    }

    // 무단 시스템 TTS 폴백 전면 차단: 명시적으로 mlkit_system / browser_web_speech를 고르지 않았다면 명확한 사유 에러 반환
    if (pcFailureReason) {
      throw new Error(
        `PC 목소리 합성에 실패했습니다. PC 연결과 음성 엔진 상태를 확인해 주세요 · ${pcFailureReason}`
      );
    }
    if (nativeAndroid) {
      throw new Error(
        '기본 한국어 목소리 모델이 아직 설치되지 않았습니다. 보이스 스튜디오에서 모델을 내려받거나 일레븐랩스 목소리를 선택해 주세요.'
      );
    }
    throw new Error(
      '사용 가능한 한국어 목소리가 준비되지 않았습니다. PC 연결 후 목소리 모델을 설치하거나 일레븐랩스 목소리를 선택해 주세요.'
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
      if (generation !== activePlaybackGeneration) {
        resolve();
        return;
      }
      const reqId = `sys-tts-${generation}-${Date.now()}`;
      let removeHandle: { remove: () => Promise<void> } | null = null;
      let settled = false;
      const cleanup = () => {
        if (activeMlKitCancelResolver === cancelResolve) {
          activeMlKitCancelResolver = null;
        }
        void removeHandle?.remove?.();
        removeHandle = null;
      };
      const cancelResolve = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      activeMlKitCancelResolver = cancelResolve;
      const start = async () => {
        const addListenerFn = KoraOnDevice.addListener;
        const hasListener = typeof addListenerFn === 'function';
        if (hasListener) {
          removeHandle = await addListenerFn('mlKitTtsEvent', (ev) => {
            if (ev.requestId && ev.requestId !== reqId) return;
            if (ev.type === 'status' && (ev.status === 'done' || ev.status === 'stop')) {
              cancelResolve();
            } else if (ev.type === 'error') {
              if (settled) return;
              settled = true;
              cleanup();
              reject(new Error(ev.message || '기기 내장 음성 출력 오류'));
            }
          });
        }
        if (generation !== activePlaybackGeneration) {
          cancelResolve();
          return;
        }
        await KoraOnDevice.synthesizeMlKitTts?.({
          text: normalizedLocal || speakable,
          locale: 'ko-KR',
          speechRate: resolved.speed,
          pitch: resolved.pitch,
          requestId: reqId,
        });
        if (!hasListener) {
          cancelResolve();
        }
      };
      start().catch((err) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (generation !== activePlaybackGeneration) resolve();
        else reject(err);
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
    for (const seg of effectiveSegments) {
      if (generation !== activePlaybackGeneration) return;
      const normalizedLocal = normalizeKoreanTextForLocalTts(seg.text);
      await playBrowserSpeechSynthesis(
        normalizedLocal || seg.text,
        resolved.speed,
        resolved.pitch,
        generation
      );
      if (seg.pauseAfterMs > 0) {
        await sleepInterruptible(seg.pauseAfterMs, generation);
      }
    }
    return;
  }

  throw new Error('선택된 음성 합성 엔진을 실행할 수 없습니다. 보이스 스튜디오에서 음성 엔진 설정을 확인해 주세요.');
}

export async function speakWithUnifiedTts(params: {
  itemId: string;
  text: string;
  settings: EngineSettings;
  character?: Pick<CharacterCard, 'id' | 'name' | 'voiceProfile' | 'emotionVoiceSamples'> | null;
  models?: LocalModel[];
  isPreviewSample?: boolean;
  emotion?: ChatEmotionState | null;
}): Promise<void> {
  // Synchronously claim the next generation BEFORE awaiting async native stops so rapid double-clicks never share a generation
  const myGeneration = ++activePlaybackGeneration;
  streamingQueue.length = 0;
  cancelActiveInterruptibleSleeps();
  for (const ctrl of Array.from(activeTtsAbortControllers)) {
    try {
      ctrl.abort();
    } catch {}
  }
  activeTtsAbortControllers.clear();
  cleanupActiveAudioElement();
  const resolveMlKit = activeMlKitCancelResolver;
  activeMlKitCancelResolver = null;
  if (resolveMlKit) {
    try {
      resolveMlKit();
    } catch {}
  }
  cancelActiveWebSpeech();
  await stopAllNativeTtsEngines();
  if (myGeneration !== activePlaybackGeneration) return;
  emitTtsState({ activeItemId: params.itemId, speaking: true, engineLabel: '' });
  try {
    await synthesizeAndPlaySingleText(params.text, params.settings, params.character, myGeneration, {
      isPreviewSample: params.isPreviewSample === true,
      emotion: params.emotion ?? null,
    });
  } finally {
    if (myGeneration === activePlaybackGeneration) {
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
          emotion: job.emotion ?? null,
        });
      } catch (err) {
        if (job.generation !== activePlaybackGeneration) continue;
        const normalizedErr =
          err instanceof Error ? err : new Error(String(err || '음성 합성에 실패했습니다.'));
        console.warn(
          '[UnifiedVoiceRouter] 스트리밍 자동 낭독 청크 합성 실패:',
          normalizedErr.message
        );
        try {
          job.onError?.(normalizedErr, job.itemId);
        } catch {
          /* 오류 콜백 예외 격리 */
        }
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
  character?: Pick<CharacterCard, 'id' | 'name' | 'voiceProfile' | 'emotionVoiceSamples'> | null;
  emotion?: ChatEmotionState | null;
  onError?: (err: Error, itemId: string) => void;
}): void {
  const clean = stripEmotionTags(params.sentence).trim();
  if (!clean) return;
  if (!isUnifiedTtsAvailable(params.settings)) return;
  streamingQueue.push({
    generation: activePlaybackGeneration,
    itemId: params.itemId,
    text: clean,
    settings: params.settings,
    character: params.character,
    emotion: params.emotion ?? null,
    onError: params.onError,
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
  let ctx: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  const recordedChunks: Float32Array[] = [];
  let recordedSampleCount = 0;
  const MAX_RECORDING_SEC = 300;
  try {
    const win = window as unknown as Record<string, unknown>;
    const AudioCtxCtor = (win.AudioContext || win.webkitAudioContext) as new () => AudioContext;
    ctx = new AudioCtxCtor();
    source = ctx.createMediaStreamSource(stream);
    processor = ctx.createScriptProcessor(4096, 1, 1);
    const maxSamples = Math.max(16000, Math.round((ctx.sampleRate || 44100) * MAX_RECORDING_SEC));
    processor.onaudioprocess = (ev) => {
      if (recordedSampleCount >= maxSamples) return;
      const ch = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(ch);
      recordedChunks.push(copy);
      recordedSampleCount += copy.length;
    };
    source.connect(processor);
    processor.connect(ctx.destination);
  } catch (initErr) {
    try {
      processor?.disconnect();
    } catch {}
    try {
      source?.disconnect();
    } catch {}
    try {
      stream.getTracks().forEach((t) => t.stop());
    } catch {}
    if (ctx) {
      await ctx.close().catch(() => undefined);
    }
    throw initErr;
  }

  const activeCtx = ctx;
  const activeSource = source;
  const activeProcessor = processor;
  let stopped = false;
  return {
    stop: async () => {
      if (stopped) return;
      stopped = true;
      try {
        activeProcessor.onaudioprocess = null;
        activeProcessor.disconnect();
        activeSource.disconnect();
        stream.getTracks().forEach((t) => t.stop());
      } catch {}
      const sr = activeCtx.sampleRate || 44100;
      await activeCtx.close().catch(() => undefined);

      const totalLen = recordedChunks.reduce((acc, a) => acc + a.length, 0);
      if (totalLen < Math.round(sr * 0.2)) {
        recordedChunks.length = 0;
        params.onCompleted();
        return;
      }
      const merged = new Float32Array(totalLen);
      let off = 0;
      for (const c of recordedChunks) {
        merged.set(c, off);
        off += c.length;
      }
      recordedChunks.length = 0;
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
