import type {
  CharacterCard,
  CharacterEmotionVoiceSample,
  CharacterExpressionImage,
  ChatEmotionState,
  EngineSettings,
} from '../types/studio';

export type BaseEmotionKey =
  | 'neutral'
  | 'happy'
  | 'laugh'
  | 'shy'
  | 'love'
  | 'teasing'
  | 'sad'
  | 'angry'
  | 'contempt'
  | 'surprised'
  | 'serious'
  | 'fear'
  | 'sleepy';

export type SensitiveEmotionKey =
  | 'seductive'
  | 'flirty'
  | 'flustered'
  | 'mesmerized'
  | 'pleading'
  | 'intimate'
  | 'afterglow';

export type BuiltinEmotionKey = BaseEmotionKey | SensitiveEmotionKey;

export type EmotionMotionVariant =
  | 'calm'
  | 'bounce'
  | 'blush'
  | 'tremble'
  | 'drift'
  | 'cool'
  | 'velvet';

export interface EmotionDefinition {
  key: BuiltinEmotionKey;
  labelKo: string;
  shortLabelKo: string;
  sensitive: boolean;
  /** Default English image generation expression/mood tags for Lana */
  defaultImageTags: string;
  /** Ordered fallback chain when this emotion's expression image/sample is absent */
  fallbackChain: BaseEmotionKey[];
  /** Safe base fallback used when sensitive content display is OFF */
  safeBaseFallback: BaseEmotionKey;
  /** Subtle aurora tint colors (dark/light translucent rgba) */
  tintPrimary: string;
  tintSecondary: string;
  glowColor: string;
  /** Subtle CSS avatar motion style */
  motion: EmotionMotionVariant;
  /** Whether a strong transition to this emotion triggers light haptic feedback */
  hapticWeight: 'none' | 'light' | 'medium';
}

export const BASE_EMOTION_DEFINITIONS: ReadonlyArray<EmotionDefinition> = [
  {
    key: 'neutral',
    labelKo: '기본 · 평온',
    shortLabelKo: '평온',
    sensitive: false,
    defaultImageTags: 'neutral expression, calm eyes, relaxed face, gentle lighting',
    fallbackChain: [],
    safeBaseFallback: 'neutral',
    tintPrimary: 'rgba(56, 189, 248, 0.0)',
    tintSecondary: 'rgba(99, 102, 241, 0.0)',
    glowColor: 'rgba(56, 189, 248, 0.16)',
    motion: 'calm',
    hapticWeight: 'none',
  },
  {
    key: 'happy',
    labelKo: '기쁨 · 미소',
    shortLabelKo: '기쁨',
    sensitive: false,
    defaultImageTags: 'warm gentle smile, bright eyes, happy expression, soft sunlit glow',
    fallbackChain: ['neutral'],
    safeBaseFallback: 'happy',
    tintPrimary: 'rgba(251, 191, 36, 0.14)',
    tintSecondary: 'rgba(56, 189, 248, 0.12)',
    glowColor: 'rgba(251, 191, 36, 0.34)',
    motion: 'bounce',
    hapticWeight: 'light',
  },
  {
    key: 'laugh',
    labelKo: '신남 · 환한 웃음',
    shortLabelKo: '웃음',
    sensitive: false,
    defaultImageTags: 'bright laughing expression, open smile, joyful sparkling eyes, cheerful atmosphere',
    fallbackChain: ['happy', 'teasing', 'neutral'],
    safeBaseFallback: 'laugh',
    tintPrimary: 'rgba(250, 204, 21, 0.18)',
    tintSecondary: 'rgba(244, 114, 182, 0.12)',
    glowColor: 'rgba(250, 204, 21, 0.38)',
    motion: 'bounce',
    hapticWeight: 'medium',
  },
  {
    key: 'shy',
    labelKo: '수줍음 · 홍조',
    shortLabelKo: '수줍음',
    sensitive: false,
    defaultImageTags: 'shy expression, light blush on cheeks, looking slightly away, bashful soft smile',
    fallbackChain: ['happy', 'neutral'],
    safeBaseFallback: 'shy',
    tintPrimary: 'rgba(244, 114, 182, 0.16)',
    tintSecondary: 'rgba(251, 146, 60, 0.10)',
    glowColor: 'rgba(244, 114, 182, 0.36)',
    motion: 'blush',
    hapticWeight: 'light',
  },
  {
    key: 'love',
    labelKo: '애정 · 설렘',
    shortLabelKo: '설렘',
    sensitive: false,
    defaultImageTags: 'affectionate gaze, loving warm smile, tender sparkling eyes, soft rosy blush, romantic lighting',
    fallbackChain: ['happy', 'shy', 'neutral'],
    safeBaseFallback: 'love',
    tintPrimary: 'rgba(236, 72, 153, 0.18)',
    tintSecondary: 'rgba(251, 113, 133, 0.14)',
    glowColor: 'rgba(236, 72, 153, 0.40)',
    motion: 'blush',
    hapticWeight: 'medium',
  },
  {
    key: 'teasing',
    labelKo: '장난 · 윙크',
    shortLabelKo: '장난',
    sensitive: false,
    defaultImageTags: 'playful teasing smile, cheeky wink, mischievous glint in eyes, smug cute expression',
    fallbackChain: ['happy', 'shy', 'neutral'],
    safeBaseFallback: 'teasing',
    tintPrimary: 'rgba(168, 85, 247, 0.15)',
    tintSecondary: 'rgba(56, 189, 248, 0.12)',
    glowColor: 'rgba(168, 85, 247, 0.34)',
    motion: 'bounce',
    hapticWeight: 'light',
  },
  {
    key: 'sad',
    labelKo: '슬픔 · 울먹',
    shortLabelKo: '슬픔',
    sensitive: false,
    defaultImageTags: 'sad expression, glistening teary eyes, downcast gaze, melancholic cool blue mood',
    fallbackChain: ['neutral'],
    safeBaseFallback: 'sad',
    tintPrimary: 'rgba(59, 130, 246, 0.17)',
    tintSecondary: 'rgba(99, 102, 241, 0.14)',
    glowColor: 'rgba(96, 165, 250, 0.32)',
    motion: 'drift',
    hapticWeight: 'light',
  },
  {
    key: 'angry',
    labelKo: '화남 · 삐짐',
    shortLabelKo: '화남',
    sensitive: false,
    defaultImageTags: 'angry pouting expression, furrowed brows, sharp glare, flushed irritation',
    fallbackChain: ['serious', 'neutral'],
    safeBaseFallback: 'angry',
    tintPrimary: 'rgba(244, 63, 94, 0.18)',
    tintSecondary: 'rgba(249, 115, 22, 0.12)',
    glowColor: 'rgba(244, 63, 94, 0.42)',
    motion: 'tremble',
    hapticWeight: 'medium',
  },
  {
    key: 'contempt',
    labelKo: '경멸 · 차가움',
    shortLabelKo: '차가움',
    sensitive: false,
    defaultImageTags: 'cold contemptuous gaze, half-lidded disdainful eyes, icy smirk, cool dramatic shadow',
    fallbackChain: ['serious', 'angry', 'neutral'],
    safeBaseFallback: 'contempt',
    tintPrimary: 'rgba(148, 163, 184, 0.17)',
    tintSecondary: 'rgba(99, 102, 241, 0.14)',
    glowColor: 'rgba(148, 163, 184, 0.36)',
    motion: 'cool',
    hapticWeight: 'medium',
  },
  {
    key: 'surprised',
    labelKo: '놀람 · 당황',
    shortLabelKo: '놀람',
    sensitive: false,
    defaultImageTags: 'surprised expression, wide eyes, slightly parted lips, flustered startled look',
    fallbackChain: ['happy', 'neutral'],
    safeBaseFallback: 'surprised',
    tintPrimary: 'rgba(34, 211, 238, 0.18)',
    tintSecondary: 'rgba(250, 204, 21, 0.12)',
    glowColor: 'rgba(34, 211, 238, 0.38)',
    motion: 'tremble',
    hapticWeight: 'medium',
  },
  {
    key: 'serious',
    labelKo: '진지 · 결의',
    shortLabelKo: '진지',
    sensitive: false,
    defaultImageTags: 'serious determined expression, focused sharp eyes, composed posture, crisp rim lighting',
    fallbackChain: ['neutral'],
    safeBaseFallback: 'serious',
    tintPrimary: 'rgba(71, 85, 105, 0.16)',
    tintSecondary: 'rgba(14, 165, 233, 0.14)',
    glowColor: 'rgba(56, 189, 248, 0.32)',
    motion: 'cool',
    hapticWeight: 'light',
  },
  {
    key: 'fear',
    labelKo: '불안 · 긴장',
    shortLabelKo: '불안',
    sensitive: false,
    defaultImageTags: 'anxious nervous expression, trembling gaze, tense worried eyebrows, dim cool shadow',
    fallbackChain: ['surprised', 'sad', 'neutral'],
    safeBaseFallback: 'fear',
    tintPrimary: 'rgba(99, 102, 241, 0.17)',
    tintSecondary: 'rgba(15, 23, 42, 0.16)',
    glowColor: 'rgba(129, 140, 248, 0.35)',
    motion: 'tremble',
    hapticWeight: 'medium',
  },
  {
    key: 'sleepy',
    labelKo: '졸림 · 나른함',
    shortLabelKo: '나른함',
    sensitive: false,
    defaultImageTags: 'sleepy drowsy expression, heavy half-closed eyelids, soft dreamy look, warm twilight glow',
    fallbackChain: ['neutral'],
    safeBaseFallback: 'sleepy',
    tintPrimary: 'rgba(139, 92, 246, 0.15)',
    tintSecondary: 'rgba(251, 191, 36, 0.10)',
    glowColor: 'rgba(167, 139, 250, 0.32)',
    motion: 'drift',
    hapticWeight: 'none',
  },
];

export const SENSITIVE_EMOTION_DEFINITIONS: ReadonlyArray<EmotionDefinition> = [
  {
    key: 'seductive',
    labelKo: '유혹 · 매혹',
    shortLabelKo: '매혹',
    sensitive: true,
    defaultImageTags: 'alluring seductive gaze, half-lidded sultry eyes, subtle confident smile, moody warm candlelight',
    fallbackChain: ['love', 'shy', 'neutral'],
    safeBaseFallback: 'love',
    tintPrimary: 'rgba(190, 24, 93, 0.20)',
    tintSecondary: 'rgba(126, 34, 206, 0.16)',
    glowColor: 'rgba(219, 39, 119, 0.42)',
    motion: 'velvet',
    hapticWeight: 'medium',
  },
  {
    key: 'flirty',
    labelKo: '도발 · 장난스러운 유혹',
    shortLabelKo: '도발',
    sensitive: true,
    defaultImageTags: 'flirty playful smirk, bold teasing eyes, alluring tilt of head, rosy highlight',
    fallbackChain: ['teasing', 'love', 'shy', 'neutral'],
    safeBaseFallback: 'teasing',
    tintPrimary: 'rgba(217, 70, 239, 0.18)',
    tintSecondary: 'rgba(244, 63, 94, 0.14)',
    glowColor: 'rgba(217, 70, 239, 0.40)',
    motion: 'velvet',
    hapticWeight: 'light',
  },
  {
    key: 'flustered',
    labelKo: '깊은 홍조 · 두근거림',
    shortLabelKo: '두근거림',
    sensitive: true,
    defaultImageTags: 'deeply flustered expression, heavy rosy blush, breathless parted lips, sparkling shy eyes',
    fallbackChain: ['shy', 'surprised', 'love', 'neutral'],
    safeBaseFallback: 'shy',
    tintPrimary: 'rgba(244, 114, 182, 0.21)',
    tintSecondary: 'rgba(251, 113, 133, 0.16)',
    glowColor: 'rgba(244, 114, 182, 0.44)',
    motion: 'blush',
    hapticWeight: 'medium',
  },
  {
    key: 'mesmerized',
    labelKo: '황홀 · 나른한 눈빛',
    shortLabelKo: '황홀',
    sensitive: true,
    defaultImageTags: 'mesmerized dreamy gaze, entranced soft glossy eyes, relaxed parted lips, atmospheric warm bokeh',
    fallbackChain: ['love', 'sleepy', 'happy', 'neutral'],
    safeBaseFallback: 'love',
    tintPrimary: 'rgba(168, 85, 247, 0.19)',
    tintSecondary: 'rgba(236, 72, 153, 0.16)',
    glowColor: 'rgba(192, 132, 252, 0.40)',
    motion: 'velvet',
    hapticWeight: 'light',
  },
  {
    key: 'pleading',
    labelKo: '애원 · 간절함',
    shortLabelKo: '간절함',
    sensitive: true,
    defaultImageTags: 'pleading upward gaze, moist earnest eyes, soft blush, vulnerable longing expression',
    fallbackChain: ['sad', 'shy', 'fear', 'neutral'],
    safeBaseFallback: 'sad',
    tintPrimary: 'rgba(244, 114, 182, 0.17)',
    tintSecondary: 'rgba(99, 102, 241, 0.15)',
    glowColor: 'rgba(244, 114, 182, 0.36)',
    motion: 'blush',
    hapticWeight: 'light',
  },
  {
    key: 'intimate',
    labelKo: '밀착 · 속삭임',
    shortLabelKo: '밀착',
    sensitive: true,
    defaultImageTags: 'close intimate portrait, soft whispering expression, warm gentle breathy look, dim romantic glow',
    fallbackChain: ['love', 'shy', 'neutral'],
    safeBaseFallback: 'love',
    tintPrimary: 'rgba(225, 29, 72, 0.18)',
    tintSecondary: 'rgba(147, 51, 234, 0.15)',
    glowColor: 'rgba(244, 63, 94, 0.40)',
    motion: 'velvet',
    hapticWeight: 'medium',
  },
  {
    key: 'afterglow',
    labelKo: '여운 · 나른한 휴식',
    shortLabelKo: '여운',
    sensitive: true,
    defaultImageTags: 'peaceful languid afterglow, soft serene eyes, faint blush, relaxed warm evening light',
    fallbackChain: ['sleepy', 'love', 'happy', 'neutral'],
    safeBaseFallback: 'sleepy',
    tintPrimary: 'rgba(192, 132, 252, 0.17)',
    tintSecondary: 'rgba(251, 146, 60, 0.13)',
    glowColor: 'rgba(192, 132, 252, 0.36)',
    motion: 'drift',
    hapticWeight: 'none',
  },
];

export const ALL_BUILTIN_EMOTIONS: ReadonlyArray<EmotionDefinition> = [
  ...BASE_EMOTION_DEFINITIONS,
  ...SENSITIVE_EMOTION_DEFINITIONS,
];

export const CORE_6_EMOTION_KEYS: ReadonlyArray<BaseEmotionKey> = [
  'neutral',
  'happy',
  'shy',
  'sad',
  'angry',
  'surprised',
];

export const BASE_13_EMOTION_KEYS: ReadonlyArray<BaseEmotionKey> =
  BASE_EMOTION_DEFINITIONS.map((e) => e.key as BaseEmotionKey);

export const SENSITIVE_7_EMOTION_KEYS: ReadonlyArray<SensitiveEmotionKey> =
  SENSITIVE_EMOTION_DEFINITIONS.map((e) => e.key as SensitiveEmotionKey);

export interface SensitiveOutfitMoodPreset {
  id: 'default' | 'loungewear' | 'night_mood' | 'custom';
  labelKo: string;
  descriptionKo: string;
  tags: string;
}

export const SENSITIVE_OUTFIT_MOOD_PRESETS: ReadonlyArray<SensitiveOutfitMoodPreset> = [
  {
    id: 'default',
    labelKo: '기본 의상 유지',
    descriptionKo: '캐릭터 기본 의상 그대로 분위기만 확장',
    tags: '',
  },
  {
    id: 'loungewear',
    labelKo: '실내복 변형',
    descriptionKo: '편안한 룸웨어 · 부드러운 실내 조명',
    tags: 'cozy soft loungewear, relaxed oversized cardigan, warm indoor lamp lighting',
  },
  {
    id: 'night_mood',
    labelKo: '야간 무드',
    descriptionKo: '깊은 밤 은은한 조명 · 차분한 시네마틱 톤',
    tags: 'late night dim ambient lighting, warm bedside glow, soft deep shadows, intimate cinematic mood',
  },
  {
    id: 'custom',
    labelKo: '사용자 커스텀 변형',
    descriptionKo: '원하는 의상·조명 태그를 직접 입력',
    tags: '',
  },
];

const EMOTION_BY_KEY = new Map<string, EmotionDefinition>(
  ALL_BUILTIN_EMOTIONS.map((item) => [item.key, item])
);

const SENSITIVE_KEY_SET = new Set<string>(SENSITIVE_7_EMOTION_KEYS);
const BASE_KEY_SET = new Set<string>(BASE_13_EMOTION_KEYS);

export function normalizeEmotionKey(raw?: string | null): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9가-힣_-]+/g, '');
  return cleaned || 'neutral';
}

export function isSensitiveEmotionKey(key: string): boolean {
  return SENSITIVE_KEY_SET.has(normalizeEmotionKey(key));
}

export function isBaseEmotionKey(key: string): boolean {
  return BASE_KEY_SET.has(normalizeEmotionKey(key));
}

export function getAvailableEmotionDefinitions(options: {
  showSensitiveContent?: boolean;
  customEmotionKeys?: ReadonlyArray<{ key: string; labelKo?: string; defaultImageTags?: string }>;
}): EmotionDefinition[] {
  const list: EmotionDefinition[] = [
    ...BASE_EMOTION_DEFINITIONS,
    ...(options.showSensitiveContent ? SENSITIVE_EMOTION_DEFINITIONS : []),
  ];
  const seen = new Set<string>(list.map((d) => d.key));
  for (const custom of options.customEmotionKeys || []) {
    const k = normalizeEmotionKey(custom.key);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    list.push({
      key: k as BuiltinEmotionKey,
      labelKo: custom.labelKo?.trim() || k,
      shortLabelKo: custom.labelKo?.trim() || k,
      sensitive: false,
      defaultImageTags: custom.defaultImageTags?.trim() || `${k} expression`,
      fallbackChain: ['neutral'],
      safeBaseFallback: 'neutral',
      tintPrimary: 'rgba(56, 189, 248, 0.14)',
      tintSecondary: 'rgba(168, 85, 247, 0.10)',
      glowColor: 'rgba(56, 189, 248, 0.30)',
      motion: 'calm',
      hapticWeight: 'light',
    });
  }
  return list;
}

export function getEmotionDefinition(key?: string | null): EmotionDefinition {
  const norm = normalizeEmotionKey(key);
  const found = EMOTION_BY_KEY.get(norm);
  if (found) return found;
  return {
    key: norm as BuiltinEmotionKey,
    labelKo: norm,
    shortLabelKo: norm,
    sensitive: false,
    defaultImageTags: `${norm} expression`,
    fallbackChain: ['neutral'],
    safeBaseFallback: 'neutral',
    tintPrimary: 'rgba(56, 189, 248, 0.14)',
    tintSecondary: 'rgba(168, 85, 247, 0.10)',
    glowColor: 'rgba(56, 189, 248, 0.28)',
    motion: 'calm',
    hapticWeight: 'light',
  };
}

/**
 * Enforces the `showSensitiveContent` visibility gate on any emotion key.
 * When OFF, sensitive emotions are cleanly mapped to their safe base emotion.
 */
export function coerceEmotionForSensitivity(
  rawKey: string,
  showSensitiveContent: boolean
): string {
  const norm = normalizeEmotionKey(rawKey);
  if (!showSensitiveContent && SENSITIVE_KEY_SET.has(norm)) {
    return EMOTION_BY_KEY.get(norm)?.safeBaseFallback || 'neutral';
  }
  return norm;
}

export function clampEmotionIntensity(raw?: number | string | null, fallback = 0.7): number {
  const num = typeof raw === 'number' ? raw : Number.parseFloat(String(raw ?? ''));
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0.1, Math.min(1.0, Number(num.toFixed(2))));
}

// ───────────────────── 숨은 감정 태그 프로토콜 & 스트리핑 ─────────────────────

const EMO_TAG_GLOBAL_RE = /\[\[\s*EMO\s*:\s*([a-zA-Z0-9가-힣_-]{1,36})(?:\s*:\s*([0-9]*\.?[0-9]+))?\s*\]\]/gi;
const EMO_PARTIAL_TRAILING_RE = /\[\[(?:E(?:M(?:O(?::[^\]]*)?)?)?)?$/i;

export function stripEmotionTags(rawText: string): string {
  if (!rawText) return '';
  return rawText
    .replace(EMO_TAG_GLOBAL_RE, '')
    .replace(/^[ \t]+\n/gm, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Streaming-safe stripper that removes completed `[[EMO:...]]` tags AND suppresses
 * an incomplete trailing `[[EMO:...` fragment before the closing `]]` arrives.
 */
export function stripEmotionTagsForStreaming(rawText: string): string {
  if (!rawText) return '';
  const withoutComplete = rawText.replace(EMO_TAG_GLOBAL_RE, '');
  const withoutTrailingPartial = withoutComplete.replace(EMO_PARTIAL_TRAILING_RE, '');
  return withoutTrailingPartial.replace(/^\s+/, '');
}

export function extractExplicitEmotionTag(
  rawText: string,
  showSensitiveContent = false
): ChatEmotionState | null {
  if (!rawText) return null;
  let lastMatch: { key: string; intensity: number } | null = null;
  EMO_TAG_GLOBAL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = EMO_TAG_GLOBAL_RE.exec(rawText)) !== null) {
    const rawKey = normalizeEmotionKey(m[1]);
    const key = coerceEmotionForSensitivity(rawKey, showSensitiveContent);
    const intensity = clampEmotionIntensity(m[2], 0.72);
    lastMatch = { key, intensity };
  }
  if (!lastMatch) return null;
  return {
    key: lastMatch.key,
    intensity: lastMatch.intensity,
    source: 'tag',
    updatedAt: Date.now(),
  };
}

interface KeywordRule {
  key: BuiltinEmotionKey;
  sensitive: boolean;
  weight: number;
  pattern: RegExp;
}

const FALLBACK_KEYWORD_RULES: ReadonlyArray<KeywordRule> = [
  // Sensitive rules (evaluated ONLY when showSensitiveContent === true)
  {
    key: 'afterglow',
    sensitive: true,
    weight: 3.1,
    pattern: /(여운|나른한\s*숨결|숨을\s*고르며\s*기대|나른하게\s*눈을\s*감|afterglow)/i,
  },
  {
    key: 'intimate',
    sensitive: true,
    weight: 3.0,
    pattern: /(귓가에\s*속삭|숨결이\s*닿|밀착|바짝\s*다가|목덜미|속삭이듯|whisper(?:ed|s|ing)?\s+close|intimate)/i,
  },
  {
    key: 'seductive',
    sensitive: true,
    weight: 3.0,
    pattern: /(유혹|매혹|뇌쇄|요염|천천히\s*시선을\s*훑|입술을\s*핥|seductive|sultry|alluring)/i,
  },
  {
    key: 'flirty',
    sensitive: true,
    weight: 2.8,
    pattern: /(도발|유혹하듯\s*웃|장난스레\s*다가|밀당|flirt(?:y|ing)?|teasingly\s+close)/i,
  },
  {
    key: 'flustered',
    sensitive: true,
    weight: 2.9,
    pattern: /(얼굴이\s*새빨개|귀끝까지\s*붉|심장이\s*터질|가슴이\s*세차게\s*뛰|숨이\s*가빠|flustered)/i,
  },
  {
    key: 'mesmerized',
    sensitive: true,
    weight: 2.8,
    pattern: /(황홀|넋을\s*잃|풀린\s*눈빛|몽롱한\s*시선|빠져들|mesmerized|entranced)/i,
  },
  {
    key: 'pleading',
    sensitive: true,
    weight: 2.8,
    pattern: /(애원|간절히\s*바라|제발\s*가지\s*마|부탁이야|매달리듯|pleading|begging)/i,
  },
  // Base 13 rules
  {
    key: 'contempt',
    sensitive: false,
    weight: 3.0,
    pattern: /(한심하|경멸|차가운\s*시선|비웃|코웃음|어이없다는\s*듯|싸늘하게|냉소|contempt|scoff|disdain|pathetic)/i,
  },
  {
    key: 'laugh',
    sensitive: false,
    weight: 2.8,
    pattern: /(하하+|푸흡|깔깔|웃음이\s*터|빵\s*터|소리\s*내어\s*웃|ㅋㅋ+|hahaha|laugh(?:ed|s|ing)?|giggle)/i,
  },
  {
    key: 'teasing',
    sensitive: false,
    weight: 2.6,
    pattern: /(윙크|장난스럽|놀리듯|능글|히죽|에이~|설마\s*진짜|wink|teas(?:e|ing)|smirk|playful)/i,
  },
  {
    key: 'love',
    sensitive: false,
    weight: 2.7,
    pattern: /(사랑해|좋아해|소중해|설레|두근거|다정하게\s*안|애정|사랑스럽|love\s+you|affection|heart\s+flutter)/i,
  },
  {
    key: 'shy',
    sensitive: false,
    weight: 2.6,
    pattern: /(수줍|부끄러|홍조|볼이\s*붉|얼굴을\s*붉|시선을\s*피하|우물쭈물|blush|shy|bashful|embarrassed)/i,
  },
  {
    key: 'angry',
    sensitive: false,
    weight: 2.8,
    pattern: /(화나|짜증|삐졌|흥!|미간을\s*찌푸|노려보|소리치|분노|열받|angry|furious|glare|pout(?:ed|ing)?)/i,
  },
  {
    key: 'sad',
    sensitive: false,
    weight: 2.7,
    pattern: /(눈물|울먹|훌쩍|슬프|서러|외로|마음이\s*아프|고개를\s*떨구|한숨을\s*쉬며\s*눈|cry|tears|sob|sad|melancholy)/i,
  },
  {
    key: 'fear',
    sensitive: false,
    weight: 2.7,
    pattern: /(무서워|불안해|두려|덜덜|떨리|긴장|숨을\s*죽이|겁이\s*나|scared|afraid|anxious|trembl(?:e|ing)|nervous)/i,
  },
  {
    key: 'surprised',
    sensitive: false,
    weight: 2.6,
    pattern: /(깜짝|놀라|헉|어머|세상에|눈이\s*휘둥그레|당황|말문이\s*막|what\?!|surprised|shocked|gasp)/i,
  },
  {
    key: 'sleepy',
    sensitive: false,
    weight: 2.6,
    pattern: /(졸려|하품|졸음|나른|눈꺼풀|잠이\s*와|비몽사몽|쿨쿨|yawn|sleepy|drowsy)/i,
  },
  {
    key: 'serious',
    sensitive: false,
    weight: 2.3,
    pattern: /(진지하게|단호하게|결심|분명히\s*말하|중요한\s*이야기|침착하게\s*눈을\s*마주|serious|determined|firmly)/i,
  },
  {
    key: 'happy',
    sensitive: false,
    weight: 2.2,
    pattern: /(기쁘|행복|반가워|다행이|미소\s*짓|환하게\s*웃|신나|고마워|좋아!|smile|happy|glad|cheerful)/i,
  },
];

/**
 * Fallback emotion inference using punctuation & Korean/English narration/dialogue cues
 * when the LLM omits `[[EMO:...]]`.
 */
export function inferEmotionFromTextFallback(
  rawText: string,
  showSensitiveContent = false
): ChatEmotionState {
  const text = stripEmotionTags(rawText);
  if (!text) {
    return { key: 'neutral', intensity: 0.5, source: 'fallback', updatedAt: Date.now() };
  }

  const scores = new Map<string, number>();
  for (const rule of FALLBACK_KEYWORD_RULES) {
    if (rule.sensitive && !showSensitiveContent) continue;
    const matches = text.match(new RegExp(rule.pattern.source, 'gi'));
    if (matches && matches.length > 0) {
      const bonus = rule.weight + Math.min(1.5, (matches.length - 1) * 0.6);
      scores.set(rule.key, (scores.get(rule.key) || 0) + bonus);
    }
  }

  // Punctuation cues
  const hasInterrobang = /[?!]{2,}/.test(text);
  const exclamations = (text.match(/!/g) || []).length;
  const ellipses = (text.match(/(?:\.{3,}|…)/g) || []).length;
  const hasTilde = /[~～]/.test(text);

  if (hasInterrobang) {
    scores.set('surprised', (scores.get('surprised') || 0) + 1.3);
  }
  if (exclamations >= 2) {
    scores.set('happy', (scores.get('happy') || 0) + 0.9);
  }
  if (hasTilde && !scores.has('angry') && !scores.has('contempt')) {
    scores.set('teasing', (scores.get('teasing') || 0) + 0.65);
  }
  if (ellipses >= 2 && scores.size === 0) {
    scores.set('shy', 0.85);
  }

  let bestKey = 'neutral';
  let bestScore = 0;
  for (const [k, s] of scores.entries()) {
    if (s > bestScore) {
      bestScore = s;
      bestKey = k;
    }
  }

  const resolvedKey = coerceEmotionForSensitivity(bestKey, showSensitiveContent);
  const rawIntensity =
    bestScore <= 0
      ? 0.5
      : Math.min(0.95, 0.52 + bestScore * 0.1 + (exclamations > 0 ? 0.06 : 0));

  return {
    key: resolvedKey,
    intensity: clampEmotionIntensity(rawIntensity, 0.65),
    source: 'fallback',
    updatedAt: Date.now(),
  };
}

export function parseEmotionAndCleanText(
  rawText: string,
  options: {
    showSensitiveContent?: boolean;
    emotionEngineEnabled?: boolean;
  } = {}
): {
  cleanText: string;
  emotion: ChatEmotionState;
  hadExplicitTag: boolean;
} {
  const showSensitive = Boolean(options.showSensitiveContent);
  const explicit = extractExplicitEmotionTag(rawText, showSensitive);
  const cleanText = stripEmotionTags(rawText);

  if (explicit) {
    return { cleanText, emotion: explicit, hadExplicitTag: true };
  }
  if (options.emotionEngineEnabled === false) {
    return {
      cleanText,
      emotion: { key: 'neutral', intensity: 0.5, source: 'fallback', updatedAt: Date.now() },
      hadExplicitTag: false,
    };
  }
  return {
    cleanText,
    emotion: inferEmotionFromTextFallback(cleanText, showSensitive),
    hadExplicitTag: false,
  };
}

// ───────────────────── 시스템 프롬프트 주입 & 감정 관성 ─────────────────────

export function collectCustomEmotionKeysForCharacter(
  character?: Pick<CharacterCard, 'expressionImages'> | null
): string[] {
  if (!character?.expressionImages) return [];
  const out: string[] = [];
  for (const rawKey of Object.keys(character.expressionImages)) {
    const k = normalizeEmotionKey(rawKey);
    if (!k || BASE_KEY_SET.has(k) || SENSITIVE_KEY_SET.has(k)) continue;
    out.push(k);
  }
  return out;
}

export function buildEmotionSystemInstruction(options: {
  settings: Pick<EngineSettings, 'emotionEngineEnabled' | 'showSensitiveContent'>;
  character?: Pick<CharacterCard, 'expressionImages'> | null;
  compact?: boolean;
}): string {
  if (options.settings.emotionEngineEnabled === false) return '';
  const showSensitive = Boolean(options.settings.showSensitiveContent);
  const customKeys = collectCustomEmotionKeysForCharacter(options.character);
  const baseKeys = BASE_13_EMOTION_KEYS.join(', ');
  const sensitiveLine = showSensitive
    ? `\n- 확장 감정 키: ${SENSITIVE_7_EMOTION_KEYS.join(', ')}`
    : '';
  const customLine =
    customKeys.length > 0 ? `\n- 캐릭터 추가 감정 키: ${customKeys.join(', ')}` : '';

  if (options.compact) {
    const allAllowed = [
      ...BASE_13_EMOTION_KEYS,
      ...(showSensitive ? SENSITIVE_7_EMOTION_KEYS : []),
      ...customKeys,
    ].join(',');
    return `[감정 신호 프로토콜] 답변 맨 앞에 현재 주된 감정을 숨은 태그 1개([[EMO:감정키:0.1~1.0]])로 출력하고 본문을 자연스럽게 이어서 작성하세요. 허용 키: ${allAllowed}. 예: [[EMO:happy:0.8]]`;
  }

  return [
    '[감정 표현 신호 프로토콜]',
    '- 매 답변의 맨 앞에 캐릭터의 현재 주된 감정과 강도(0.1~1.0)를 숨은 태그 형식으로 1개 출력하세요: [[EMO:감정키:강도]] (예: [[EMO:contempt:0.8]], [[EMO:happy:0.7]])',
    '- 이 태그는 시스템이 자동으로 파싱해 표정·음성·분위기에 반영한 뒤 화면에서 숨기므로, 태그에 대해 언급하거나 본문에 다시 적지 마세요.',
    `- 기본 감정 키(13종): ${baseKeys}${sensitiveLine}${customLine}`,
  ].join('\n');
}

export function buildEmotionContinuityLine(
  lastEmotion?: ChatEmotionState | null,
  showSensitiveContent = false
): string {
  if (!lastEmotion?.key) return '';
  const safeKey = coerceEmotionForSensitivity(lastEmotion.key, showSensitiveContent);
  const def = getEmotionDefinition(safeKey);
  const intensity = clampEmotionIntensity(lastEmotion.intensity, 0.7);
  return `[감정 관성] 직전 턴 감정: ${def.labelKo}(${safeKey}, 강도 ${intensity.toFixed(1)}) — 갑작스러운 단절 없이 대화 맥락에 따라 감정을 자연스럽게 이어 가거나 점진적으로 전환하세요.`;
}

// ───────────────────── 표정 이미지 & 감정 음성 샘플 폴백 해석 ─────────────────────

export function getEmotionFallbackOrder(
  rawKey: string,
  showSensitiveContent = false,
  customParent?: string
): string[] {
  const safeKey = coerceEmotionForSensitivity(rawKey, showSensitiveContent);
  const def = EMOTION_BY_KEY.get(safeKey);
  const order: string[] = [safeKey];
  if (customParent) {
    const normParent = coerceEmotionForSensitivity(customParent, showSensitiveContent);
    if (!order.includes(normParent)) order.push(normParent);
  }
  if (def) {
    for (const fb of def.fallbackChain) {
      if (!order.includes(fb)) order.push(fb);
    }
  }
  if (!order.includes('neutral')) {
    order.push('neutral');
  }
  return order;
}

export function resolveExpressionImageForEmotion(
  character: Pick<CharacterCard, 'avatar' | 'expressionImages'> | null | undefined,
  emotionKey: string | null | undefined,
  options: { showSensitiveContent?: boolean } = {}
): {
  src: string;
  matchedKey: string | null;
  isExpressionAsset: boolean;
} {
  const fallbackAvatar = character?.avatar || '';
  const map = character?.expressionImages;
  if (!map || Object.keys(map).length === 0) {
    return { src: fallbackAvatar, matchedKey: null, isExpressionAsset: false };
  }

  const showSensitive = Boolean(options.showSensitiveContent);
  const safeKey = coerceEmotionForSensitivity(emotionKey || 'neutral', showSensitive);

  // Case-insensitive lookup map
  const normalizedMap = new Map<string, CharacterExpressionImage>();
  for (const [k, val] of Object.entries(map)) {
    if (!val?.dataUrl) continue;
    const nk = normalizeEmotionKey(k);
    if (!showSensitive && SENSITIVE_KEY_SET.has(nk)) continue;
    normalizedMap.set(nk, val);
  }

  const order = getEmotionFallbackOrder(safeKey, showSensitive);
  for (const candidate of order) {
    const hit = normalizedMap.get(candidate);
    if (hit?.dataUrl) {
      return {
        src: hit.dataUrl,
        matchedKey: candidate,
        isExpressionAsset: true,
      };
    }
  }

  return { src: fallbackAvatar, matchedKey: null, isExpressionAsset: false };
}

export function resolveEmotionVoiceSample(
  character: Pick<CharacterCard, 'emotionVoiceSamples'> | null | undefined,
  emotionKey: string | null | undefined,
  options: { showSensitiveContent?: boolean } = {}
): CharacterEmotionVoiceSample | null {
  const samples = character?.emotionVoiceSamples;
  if (!samples || Object.keys(samples).length === 0) return null;
  const showSensitive = Boolean(options.showSensitiveContent);
  const safeKey = coerceEmotionForSensitivity(emotionKey || 'neutral', showSensitive);

  const normalizedMap = new Map<string, CharacterEmotionVoiceSample>();
  for (const [k, sample] of Object.entries(samples)) {
    if (!sample || (!sample.localVoiceBlobId && !sample.voiceBankId)) continue;
    const nk = normalizeEmotionKey(k);
    if (!showSensitive && SENSITIVE_KEY_SET.has(nk)) continue;
    normalizedMap.set(nk, sample);
  }

  const order = getEmotionFallbackOrder(safeKey, showSensitive);
  for (const candidate of order) {
    // Only match 'neutral' if the requested emotion itself was neutral or explicitly registered
    if (candidate === 'neutral' && safeKey !== 'neutral') {
      continue;
    }
    const hit = normalizedMap.get(candidate);
    if (hit) return hit;
  }
  return null;
}

/**
 * Extracts a clean appearance & outfit base prompt draft from a CharacterCard
 * for Asset Studio batch generation.
 */
export function buildCharacterBasePromptDraft(
  character: Pick<
    CharacterCard,
    'name' | 'visualAppearance' | 'visualOutfits' | 'activeOutfitId' | 'description'
  > | null | undefined
): {
  appearancePrompt: string;
  outfitPrompt: string;
  outfitName: string;
} {
  if (!character) {
    return { appearancePrompt: '', outfitPrompt: '', outfitName: '' };
  }
  const explicitAppearance = (character.visualAppearance || '').trim();
  const outfits = Array.isArray(character.visualOutfits) ? character.visualOutfits : [];
  const activeOutfit =
    character.activeOutfitId && character.activeOutfitId !== '__none__'
      ? outfits.find((o) => o.id === character.activeOutfitId) || outfits[0]
      : outfits[0];

  if (explicitAppearance) {
    return {
      appearancePrompt: explicitAppearance,
      outfitPrompt: (activeOutfit?.prompt || '').trim(),
      outfitName: (activeOutfit?.name || '').trim(),
    };
  }

  // Fallback lightweight draft from description when visualAppearance is empty
  const desc = (character.description || '').replace(/\s+/g, ' ').trim();
  const shortDraft = desc ? desc.slice(0, 180) : `${character.name}, detailed portrait`;
  return {
    appearancePrompt: shortDraft,
    outfitPrompt: (activeOutfit?.prompt || '').trim(),
    outfitName: (activeOutfit?.name || '').trim(),
  };
}

export function shouldTriggerEmotionHaptic(
  prev: ChatEmotionState | null | undefined,
  next: ChatEmotionState | null | undefined,
  hapticsEnabled: boolean
): number | number[] | null {
  if (!hapticsEnabled || !next?.key) return null;
  const def = getEmotionDefinition(next.key);
  if (def.hapticWeight === 'none') return null;
  const intensity = clampEmotionIntensity(next.intensity, 0.7);
  const changed = !prev || prev.key !== next.key;
  if (!changed && intensity < 0.85) return null;
  if (def.hapticWeight === 'medium' && intensity >= 0.72) {
    return [12, 26, 14];
  }
  if (changed && intensity >= 0.65) {
    return 14;
  }
  return null;
}
