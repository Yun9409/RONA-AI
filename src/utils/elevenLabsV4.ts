/**
 * ElevenLabs v4 / v4 Turbo / v3 / v2.5 / v2 model catalog, capability resolver,
 * dynamic `/v1/models` fetcher, payload builder, and emotion Audio Tag mapper.
 * Kept in RONA-AI (without mutating locked @rona/core-ai v1.0.11).
 */

import type { ChatEmotionState } from '../types/studio';

export type ElevenLabsModelId =
  | 'eleven_v4'
  | 'eleven_v4_turbo'
  | 'eleven_v3'
  | 'eleven_v3_conversational'
  | 'eleven_flash_v2_5'
  | 'eleven_multilingual_v2'
  | 'eleven_turbo_v2_5'
  | (string & {});

export interface ElevenLabsModelInfo {
  id: string;
  name: string;
  label: string;
  description: string;
  supportsAudioTags: boolean;
  voiceSettingsMode: 'v4' | 'v3' | 'v2';
  languagesCount?: number;
  isDynamic?: boolean;
}

export interface ElevenLabsModelCapabilities {
  voiceSettingsMode: 'v4' | 'v3' | 'v2';
  supportsAudioTags: boolean;
  supportsStability: boolean;
  supportsSimilarityBoost: boolean;
  supportsStyle: boolean;
  supportsSpeed: boolean;
  supportsSpeakerBoost: boolean;
  omitLanguageCode: boolean;
}

export const ELEVENLABS_STATIC_MODELS: ReadonlyArray<ElevenLabsModelInfo> = [
  {
    id: 'eleven_v4',
    name: 'Eleven v4',
    label: 'Eleven v4 · 최고 감정 · 90+ 언어',
    description: '가장 풍부한 감정 표현과 90개 이상 언어 지원',
    supportsAudioTags: true,
    voiceSettingsMode: 'v4',
    languagesCount: 90,
  },
  {
    id: 'eleven_v4_turbo',
    name: 'Eleven v4 Turbo',
    label: 'Eleven v4 Turbo · 실시간 ~100ms · 표현력',
    description: '초저지연(~100ms) 실시간 대화와 풍부한 감정 표현',
    supportsAudioTags: true,
    voiceSettingsMode: 'v4',
    languagesCount: 90,
  },
  {
    id: 'eleven_v3',
    name: 'Eleven v3',
    label: 'Eleven v3 · 표현력 · 오디오 태그',
    description: '인라인 감정 오디오 태그 기반 고표현 합성',
    supportsAudioTags: true,
    voiceSettingsMode: 'v3',
  },
  {
    id: 'eleven_v3_conversational',
    name: 'Eleven v3 Conversational',
    label: 'Eleven v3 Conversational · 대화 특화',
    description: '자연스러운 롤플레이·대화 응답에 최적화된 v3 모델',
    supportsAudioTags: true,
    voiceSettingsMode: 'v3',
  },
  {
    id: 'eleven_flash_v2_5',
    name: 'Eleven Flash v2.5',
    label: 'Eleven Flash v2.5 · 초고속 · 32 언어',
    description: '빠른 응답과 32개 언어 지원',
    supportsAudioTags: false,
    voiceSettingsMode: 'v2',
    languagesCount: 32,
  },
  {
    id: 'eleven_multilingual_v2',
    name: 'Eleven Multilingual v2',
    label: 'Eleven Multilingual v2 · 장문 안정',
    description: '긴 문장과 내레이션에 안정적인 다국어 모델',
    supportsAudioTags: false,
    voiceSettingsMode: 'v2',
    languagesCount: 29,
  },
];

const KNOWN_MODEL_ID_SET = new Set<string>([
  ...ELEVENLABS_STATIC_MODELS.map((m) => m.id),
  'eleven_turbo_v2_5',
]);

export function normalizeElevenLabsModelIdV4(raw: unknown): ElevenLabsModelId {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return 'eleven_flash_v2_5';
  if (KNOWN_MODEL_ID_SET.has(s)) return s;
  // Preserve dynamic ElevenLabs model IDs retrieved from GET /v1/models
  if (/^eleven_[a-z0-9_.-]{2,64}$/i.test(s)) return s;
  return 'eleven_flash_v2_5';
}

export function getElevenLabsModelCapabilities(rawModelId: unknown): ElevenLabsModelCapabilities {
  const modelId = String(normalizeElevenLabsModelIdV4(rawModelId)).toLowerCase();
  if (modelId.startsWith('eleven_v4')) {
    return {
      voiceSettingsMode: 'v4',
      supportsAudioTags: true,
      supportsStability: true,
      supportsSimilarityBoost: true,
      supportsStyle: false,
      supportsSpeed: false,
      supportsSpeakerBoost: false,
      omitLanguageCode: false,
    };
  }
  if (modelId.startsWith('eleven_v3')) {
    return {
      voiceSettingsMode: 'v3',
      supportsAudioTags: true,
      supportsStability: true,
      supportsSimilarityBoost: false,
      supportsStyle: false,
      supportsSpeed: false,
      supportsSpeakerBoost: false,
      omitLanguageCode: false,
    };
  }
  return {
    voiceSettingsMode: 'v2',
    supportsAudioTags: false,
    supportsStability: true,
    supportsSimilarityBoost: true,
    supportsStyle: true,
    supportsSpeed: true,
    supportsSpeakerBoost: true,
    omitLanguageCode: modelId === 'eleven_multilingual_v2',
  };
}

function clamp01(val: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback;
  return Math.max(0, Math.min(1, val));
}

function quantizeV3Stability(val: number): 0 | 0.5 | 1 {
  const c = clamp01(val, 0.5);
  return (Math.round(c * 2) / 2) as 0 | 0.5 | 1;
}

export interface ElevenLabsV4PayloadInput {
  text: string;
  modelId?: string;
  languageCode?: string;
  applyTextNormalization?: 'auto' | 'on' | 'off';
  voiceSettings?: {
    stability?: number;
    similarityBoost?: number;
    style?: number;
    speed?: number;
    useSpeakerBoost?: boolean;
  };
}

export interface ElevenLabsV4Payload {
  text: string;
  model_id: string;
  language_code?: string;
  apply_text_normalization?: 'auto' | 'on' | 'off';
  voice_settings?: {
    stability?: number;
    similarity_boost?: number;
    style?: number;
    speed?: number;
    use_speaker_boost?: boolean;
  };
}

export function buildElevenLabsTtsPayloadV4(input: ElevenLabsV4PayloadInput): ElevenLabsV4Payload {
  const modelId = String(normalizeElevenLabsModelIdV4(input.modelId));
  const caps = getElevenLabsModelCapabilities(modelId);

  const payload: ElevenLabsV4Payload = {
    text: input.text,
    model_id: modelId,
  };

  if (!caps.omitLanguageCode) {
    const lang = (input.languageCode ?? 'ko').trim();
    if (lang) payload.language_code = lang;
  }

  if (caps.voiceSettingsMode === 'v4') {
    // Eleven v4 / v4 Turbo accept ONLY stability and similarity_boost in voice_settings
    const vs: NonNullable<ElevenLabsV4Payload['voice_settings']> = {};
    if (input.voiceSettings?.stability !== undefined && Number.isFinite(input.voiceSettings.stability)) {
      vs.stability = clamp01(input.voiceSettings.stability, 0.5);
    } else {
      vs.stability = 0.5;
    }
    if (input.voiceSettings?.similarityBoost !== undefined && Number.isFinite(input.voiceSettings.similarityBoost)) {
      vs.similarity_boost = clamp01(input.voiceSettings.similarityBoost, 0.75);
    } else {
      vs.similarity_boost = 0.75;
    }
    payload.voice_settings = vs;
    return payload;
  }

  if (caps.voiceSettingsMode === 'v3') {
    if (input.applyTextNormalization) {
      payload.apply_text_normalization = input.applyTextNormalization;
    }
    // Eleven v3 accepts discrete stability ONLY (0.0 | 0.5 | 1.0)
    if (input.voiceSettings?.stability !== undefined && Number.isFinite(input.voiceSettings.stability)) {
      payload.voice_settings = {
        stability: quantizeV3Stability(input.voiceSettings.stability),
      };
    }
    return payload;
  }

  // v2 / flash / turbo v2.5
  if (input.applyTextNormalization) {
    payload.apply_text_normalization = input.applyTextNormalization;
  } else if (modelId === 'eleven_flash_v2_5' || modelId === 'eleven_turbo_v2_5') {
    payload.apply_text_normalization = 'on';
  }
  if (input.voiceSettings) {
    const vs: NonNullable<ElevenLabsV4Payload['voice_settings']> = {};
    if (input.voiceSettings.stability !== undefined && Number.isFinite(input.voiceSettings.stability)) {
      vs.stability = clamp01(input.voiceSettings.stability, 0.5);
    }
    if (input.voiceSettings.similarityBoost !== undefined && Number.isFinite(input.voiceSettings.similarityBoost)) {
      vs.similarity_boost = clamp01(input.voiceSettings.similarityBoost, 0.78);
    }
    if (input.voiceSettings.style !== undefined && Number.isFinite(input.voiceSettings.style)) {
      vs.style = clamp01(input.voiceSettings.style, 0);
    }
    if (input.voiceSettings.speed !== undefined && Number.isFinite(input.voiceSettings.speed)) {
      vs.speed = Math.max(0.7, Math.min(1.2, input.voiceSettings.speed));
    }
    if (typeof input.voiceSettings.useSpeakerBoost === 'boolean') {
      vs.use_speaker_boost = input.voiceSettings.useSpeakerBoost;
    }
    if (Object.keys(vs).length > 0) {
      payload.voice_settings = vs;
    }
  }
  return payload;
}

const EMOTION_TO_AUDIO_TAG: Record<string, string> = {
  shy: '[whispers]',
  intimate: '[whispers]',
  seductive: '[whispers]',
  laugh: '[laughs]',
  happy: '[warmly]',
  sad: '[sighs]',
  angry: '[angrily]',
  fear: '[nervously]',
  flustered: '[nervously]',
  surprised: '[gasps]',
  teasing: '[playfully]',
  flirty: '[playfully]',
  love: '[softly]',
  pleading: '[softly]',
  afterglow: '[softly]',
  sleepy: '[sighs softly]',
  contempt: '[scoffs]',
};

const KNOWN_AUDIO_TAG_PATTERN =
  '\\[(?:whispers?|whispering|laughs?|laughing|sighs?(?:\\s+softly)?|warmly|angrily|nervously|gasps?|playfully|softly|scoffs?|excited|sadly|curious|calmly|quietly|crying|chuckling|giggles?|giggling|shouting|hesitantly)\\]';
const KNOWN_AUDIO_TAG_ANY_RE = new RegExp(KNOWN_AUDIO_TAG_PATTERN, 'i');
const KNOWN_AUDIO_TAG_GLOBAL_RE = new RegExp(KNOWN_AUDIO_TAG_PATTERN, 'gi');

export function mapEmotionToElevenLabsAudioTag(
  emotionKey?: string | null,
  intensity = 0.7
): string | null {
  if (!emotionKey) return null;
  if (Number.isFinite(intensity) && intensity < 0.25) return null;
  const key = emotionKey.trim().toLowerCase();
  if (!key || key === 'neutral' || key === 'serious') return null;
  return EMOTION_TO_AUDIO_TAG[key] || null;
}

export function stripLeadingElevenLabsAudioTags(text: string): string {
  const raw = text || '';
  if (!KNOWN_AUDIO_TAG_ANY_RE.test(raw)) {
    return raw.trimStart();
  }
  return raw
    .replace(KNOWN_AUDIO_TAG_GLOBAL_RE, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([,.!?…])/g, '$1')
    .replace(/^[ \t]+|[ \t]+$/gm, '')
    .trim();
}

export function applyElevenLabsEmotionAudioTags(
  text: string,
  emotion: Pick<ChatEmotionState, 'key' | 'intensity'> | null | undefined,
  opts: { enabled?: boolean; modelId?: string }
): string {
  const clean = (text || '').trim();
  if (!clean) return '';
  const caps = getElevenLabsModelCapabilities(opts.modelId);
  if (!caps.supportsAudioTags) {
    return stripLeadingElevenLabsAudioTags(clean);
  }
  if (opts.enabled === false) {
    return clean;
  }
  // Keep user/LLM-supplied inline audio tag if already present at start
  if (/^\s*\[[a-zA-Z\s_-]{2,28}\]\s*/.test(clean)) {
    return clean;
  }
  const tag = mapEmotionToElevenLabsAudioTag(emotion?.key, emotion?.intensity ?? 0.7);
  if (!tag) return clean;
  return `${tag} ${clean}`;
}

interface ModelsCacheEntry {
  models: ElevenLabsModelInfo[];
  fetchedAt: number;
}

const MODELS_CACHE_TTL_MS = 5 * 60 * 1000;
const MODELS_CACHE_MAX_ENTRIES = 8;
const modelsCache = new Map<string, ModelsCacheEntry>();

function hashElevenLabsCacheKey(rawKey: string): string {
  // Non-reversible 64-bit FNV-1a/mix digest so raw plaintext API keys are never stored in memory as Map keys
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < rawKey.length; i += 1) {
    const code = rawKey.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + (i + 1) * 31;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  h1 ^= h2 >>> 16;
  h2 ^= h1 >>> 13;
  return `el_${(h1 >>> 0).toString(16).padStart(8, '0')}_${(h2 >>> 0).toString(16).padStart(8, '0')}_${rawKey.length}`;
}

function setModelsCacheEntry(cacheKey: string, entry: ModelsCacheEntry): void {
  modelsCache.delete(cacheKey);
  modelsCache.set(cacheKey, entry);
  while (modelsCache.size > MODELS_CACHE_MAX_ENTRIES) {
    const oldest = modelsCache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    modelsCache.delete(oldest);
  }
}

export function clearElevenLabsModelsCache(): void {
  modelsCache.clear();
}

export interface FetchElevenLabsModelsResult {
  ok: boolean;
  models: ElevenLabsModelInfo[];
  source: 'api' | 'cache' | 'static';
  error?: string;
}

export async function fetchElevenLabsModels(
  apiKey: string,
  options: { forceRefresh?: boolean; timeoutMs?: number } = {}
): Promise<FetchElevenLabsModelsResult> {
  const key = (apiKey || '').trim();
  if (!key) {
    return {
      ok: true,
      models: [...ELEVENLABS_STATIC_MODELS],
      source: 'static',
    };
  }
  const cacheKey = hashElevenLabsCacheKey(key);
  const cached = modelsCache.get(cacheKey);
  if (!options.forceRefresh && cached) {
    if (Date.now() - cached.fetchedAt < MODELS_CACHE_TTL_MS) {
      setModelsCacheEntry(cacheKey, cached);
      return {
        ok: true,
        models: cached.models,
        source: 'cache',
      };
    }
    modelsCache.delete(cacheKey);
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutMs = options.timeoutMs ?? 12000;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetch('https://api.elevenlabs.io/v1/models', {
      method: 'GET',
      headers: {
        'xi-api-key': key,
        Accept: 'application/json',
      },
      signal: controller?.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        models: [...ELEVENLABS_STATIC_MODELS],
        source: 'static',
        error: res.status === 401 || res.status === 403
          ? '일레븐랩스 API 키 인증에 실패했습니다.'
          : `일레븐랩스 모델 조회 실패 (${res.status})`,
      };
    }
    const rawList = (await res.json()) as unknown;
    const items = Array.isArray(rawList) ? rawList : [];
    const mergedMap = new Map<string, ElevenLabsModelInfo>();
    for (const staticItem of ELEVENLABS_STATIC_MODELS) {
      mergedMap.set(staticItem.id, staticItem);
    }
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const rec = raw as Record<string, unknown>;
      const id = typeof rec.model_id === 'string' ? rec.model_id.trim() : '';
      if (!id || rec.can_do_text_to_speech === false) continue;
      if (mergedMap.has(id)) continue;
      const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : id;
      const desc = typeof rec.description === 'string' ? rec.description.trim() : '';
      const caps = getElevenLabsModelCapabilities(id);
      mergedMap.set(id, {
        id,
        name,
        label: name,
        description: desc,
        supportsAudioTags: caps.supportsAudioTags,
        voiceSettingsMode: caps.voiceSettingsMode,
        isDynamic: true,
      });
    }
    const merged = Array.from(mergedMap.values());
    setModelsCacheEntry(cacheKey, { models: merged, fetchedAt: Date.now() });
    return {
      ok: true,
      models: merged,
      source: 'api',
    };
  } catch (err) {
    const msg = err instanceof Error && err.name === 'AbortError'
      ? '일레븐랩스 모델 조회 시간이 초과되었습니다.'
      : '일레븐랩스 모델 목록을 불러오지 못했습니다.';
    return {
      ok: false,
      models: [...ELEVENLABS_STATIC_MODELS],
      source: 'static',
      error: msg,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
