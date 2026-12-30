import {
  DEFAULT_KOREAN_VOICE_ROUTING,
  extractKoreanSpeakableText,
  sanitizeVoiceRoutingConfig,
  type ElevenLabsModelChoice,
  type SpeechQuoteFilterChoice,
  type SttProviderChoice,
} from '@rona/core-ai';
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
  stripEmotionTags,
} from './emotionEngine';
import {
  resolveEmotionVoiceModulation,
  splitTextWithProsodyPauses,
} from './voiceEmotionProsody';
import { encodeFloat32ToWav16BitMono } from './elevenLabsAudioConditioner';
import {
  fetchPcAudioStatus,
  transcribeAudioViaPcServer,
  type PcAudioStatusResponse,
} from './mobileNodeClient';
import {
  KoraOnDevice,
  getSherpaVoiceStatus,
  isNativeAndroidApp,
  type SherpaVoiceStatusResult,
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
  hasClonedVoice: boolean;
  supertonicSpeakerId: number;
  supertonicSteps: number;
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

export function shouldNormalizeKoreanTextForPcRoute(_route: string): boolean {
  return false;
}

export function getEffectiveVoiceRouting(settings: EngineSettings): VoiceRoutingConfig {
  const raw = settings.voiceRouting;
  const sanitized = sanitizeVoiceRoutingConfig(
    (raw ?? DEFAULT_KOREAN_VOICE_ROUTING) as Parameters<typeof sanitizeVoiceRoutingConfig>[0]
  );
  const rawProvider = raw?.ttsProvider;
  const ttsProvider: TtsProviderChoice =
    rawProvider === 'mlkit_system'
      ? 'mlkit_system'
      : rawProvider === 'browser_web_speech'
        ? 'browser_web_speech'
        : 'auto_korean_best';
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
 * 기본 시스템 음성 합성 가용 여부 판별.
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
  _settings: EngineSettings,
  _choice: TtsProviderChoice
): boolean {
  return false;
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
    hasClonedVoice: false,
    supertonicSpeakerId: cfg.supertonicSpeakerId,
    supertonicSteps: cfg.supertonicSteps,
    elevenLabsModelId: cfg.elevenLabsModelId,
    readNarration,
    quoteFilter,
    speed,
    pitch,
  };

  if (choice === 'browser_web_speech') {
    return {
      ...baseMeta,
      route: 'browser_web_speech',
      usesPcServer: false,
      label: '브라우저 음성 합성',
    };
  }
  if (nativeAndroid) {
    return {
      ...baseMeta,
      route: 'mlkit_system',
      usesPcServer: false,
      label: '시스템 음성 합성',
    };
  }
  return {
    ...baseMeta,
    route: 'browser_web_speech',
    usesPcServer: false,
    label: '브라우저 음성 합성',
  };
}

// ───────────────────── 전역 TTS 상태 및 순차 큐 관리 ─────────────────────

let currentTtsState: UnifiedTtsState = {
  activeItemId: null,
  speaking: false,
  engineLabel: '',
};
const ttsListeners = new Set<(st: UnifiedTtsState) => void>();
let activePlaybackGeneration = 0;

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

async function stopAllNativeTtsEngines(): Promise<void> {
  if (!isNativeAndroidApp()) return;
  try {
    await KoraOnDevice.stopMlKitTts?.();
  } catch {}
}

export async function stopUnifiedTts(): Promise<void> {
  activePlaybackGeneration += 1;
  streamingQueue.length = 0;
  cancelActiveInterruptibleSleeps();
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

function playBrowserSpeechSynthesis(
  text: string,
  rate: number,
  pitch: number,
  generation: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (generation !== activePlaybackGeneration) {
      resolve();
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      reject(new Error('브라우저 기본 음성 합성을 지원하지 않는 환경입니다.'));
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

async function synthesizeAndPlaySingleText(
  text: string,
  settings: EngineSettings,
  character: Pick<CharacterCard, 'id' | 'name' | 'voiceProfile' | 'emotionVoiceSamples'> | null | undefined,
  generation: number,
  opts: { isPreviewSample?: boolean; alreadyExtracted?: boolean; emotion?: ChatEmotionState | null } = {}
): Promise<void> {
  if (generation !== activePlaybackGeneration) return;
  const nativeAndroid = isNativeAndroidApp();
  const showSensitive = Boolean(settings.showSensitiveContent);
  const emotionEnabled = settings.emotionEngineEnabled !== false;

  const explicitTagEmo = extractExplicitEmotionTag(text, showSensitive);
  const tagStrippedText = stripEmotionTags(text);
  const activeEmotion: ChatEmotionState | null = emotionEnabled
    ? opts.emotion ??
      explicitTagEmo ??
      (tagStrippedText ? inferEmotionFromTextFallback(tagStrippedText, showSensitive) : null)
    : null;

  const baseResolved = resolveEffectiveTtsRoute(settings, character, {
    isNativeAndroid: nativeAndroid,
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

  let speakable = '';
  if (opts.alreadyExtracted) {
    speakable = extractKoreanSpeakableText(tagStrippedText, {
      readNarration: true,
      quoteFilter: 'none',
      preserveExpressiveTags: false,
    });
  } else {
    speakable = extractKoreanSpeakableText(tagStrippedText, {
      readNarration: resolved.readNarration,
      quoteFilter: resolved.quoteFilter,
      preserveExpressiveTags: false,
    });
    if (!speakable && opts.isPreviewSample && resolved.quoteFilter !== 'none') {
      speakable = extractKoreanSpeakableText(tagStrippedText, {
        readNarration: resolved.readNarration,
        quoteFilter: 'none',
        preserveExpressiveTags: false,
      });
    }
  }
  speakable = stripEmotionTags(speakable);
  if (!speakable) return;

  const prosodySegments = splitTextWithProsodyPauses(speakable, {
    pauseScale: modulation.pauseScale,
    splitOnPunctShift: false,
    splitOnEllipsis: false,
    skipSplitWithinChars: 200,
    minPunctShiftChars: 25,
  });
  const effectiveSegments =
    prosodySegments.length > 0
      ? prosodySegments
      : [{ text: speakable, pauseAfterMs: 0, boundaryKind: 'none' as const }];

  // 1) Android 기본 시스템 음성 합성 (ML Kit / 시스템 TTS)
  if (resolved.route === 'mlkit_system' && nativeAndroid && typeof KoraOnDevice.synthesizeMlKitTts === 'function') {
    const normalizedLocal = normalizeKoreanTextForLocalTts(speakable);
    emitTtsState({
      activeItemId: currentTtsState.activeItemId,
      speaking: true,
      engineLabel: '시스템 음성 합성',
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
              reject(new Error(ev.message || '시스템 음성 출력 오류'));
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

  // 2) 브라우저 기본 음성 합성 (안전 폴백)
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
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

  throw new Error('현재 환경에서는 기본 시스템 음성 합성을 지원하지 않습니다.');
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
  const myGeneration = ++activePlaybackGeneration;
  streamingQueue.length = 0;
  cancelActiveInterruptibleSleeps();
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

// ───────────────────── 통합 한국어 STT 세션 (PC / Android Sherpa / ML Kit / 브라우저) ─────────────────────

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
    throw new Error('현재 브라우저에서 음성 인식을 지원하지 않습니다.');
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
