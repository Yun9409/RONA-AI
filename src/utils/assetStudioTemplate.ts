import type { CharacterCard } from '../types/studio';
import {
  BASE_13_EMOTION_KEYS,
  BASE_EMOTION_DEFINITIONS,
  isSensitiveEmotionKey,
  normalizeEmotionKey,
  SENSITIVE_7_EMOTION_KEYS,
  SENSITIVE_EMOTION_DEFINITIONS,
  type SensitiveOutfitMoodPreset,
} from './emotionEngine';

export interface AssetStudioExpressionTemplateItem {
  key: string;
  label: string;
  prompt: string;
  nsfw: boolean;
  enabled: boolean;
}

export interface AssetStudioMoodVariationTemplate {
  presetId: SensitiveOutfitMoodPreset['id'];
  customPrompt?: string;
}

export interface AssetStudioTemplateV1 {
  schemaVersion: 1;
  appearance: string;
  outfit: string;
  negativePrompt: string;
  seed: number;
  seedLocked?: boolean;
  moodVariation?: AssetStudioMoodVariationTemplate;
  expressions: AssetStudioExpressionTemplateItem[];
}

export interface AssetStudioTemplateExportInput {
  appearance: string;
  outfit: string;
  negativePrompt: string;
  seed: number;
  seedLocked: boolean;
  showSensitive: boolean;
  moodPresetId: SensitiveOutfitMoodPreset['id'];
  customMoodTags: string;
  selectedKeys: string[];
  tagOverrides: Record<string, string>;
  customEmotions: Array<{ key: string; labelKo: string; tags: string }>;
  savedExpressions?: CharacterCard['expressionImages'];
}

export interface AssetStudioTemplateParseOptions {
  showSensitive: boolean;
  fallbackAppearance?: string;
  fallbackOutfit?: string;
  fallbackNegativePrompt?: string;
  fallbackSeed?: number;
  fallbackSeedLocked?: boolean;
}

export type AssetStudioTemplateParseResult =
  | { ok: true; template: AssetStudioTemplateV1; warnings: string[] }
  | { ok: false; error: string };

const BASE_KEY_SET = new Set<string>(BASE_13_EMOTION_KEYS);
const SENSITIVE_KEY_SET = new Set<string>(SENSITIVE_7_EMOTION_KEYS);
const VALID_MOOD_PRESETS = new Set<SensitiveOutfitMoodPreset['id']>([
  'default',
  'loungewear',
  'night_mood',
  'custom',
]);

export function buildAssetStudioTemplate(
  input: AssetStudioTemplateExportInput
): AssetStudioTemplateV1 {
  const selectedSet = new Set(input.selectedKeys);
  const resolveTags = (key: string, defaultTags: string): string => {
    if (typeof input.tagOverrides[key] === 'string' && input.tagOverrides[key].trim()) {
      return input.tagOverrides[key].trim();
    }
    const saved = input.savedExpressions?.[key]?.expressionTags;
    if (saved && saved.trim()) return saved.trim();
    return defaultTags;
  };

  const expressions: AssetStudioExpressionTemplateItem[] = [
    ...BASE_EMOTION_DEFINITIONS.map((def) => ({
      key: def.key,
      label: def.labelKo,
      prompt: resolveTags(def.key, def.defaultImageTags),
      nsfw: false,
      enabled: selectedSet.has(def.key),
    })),
    ...(input.showSensitive
      ? SENSITIVE_EMOTION_DEFINITIONS.map((def) => ({
          key: def.key,
          label: def.labelKo,
          prompt: resolveTags(def.key, def.defaultImageTags),
          nsfw: true,
          enabled: selectedSet.has(def.key),
        }))
      : []),
    ...input.customEmotions.map((c) => ({
      key: c.key,
      label: c.labelKo,
      prompt: resolveTags(c.key, c.tags),
      nsfw: false,
      enabled: selectedSet.has(c.key),
    })),
  ];

  const tpl: AssetStudioTemplateV1 = {
    schemaVersion: 1,
    appearance: input.appearance.trim(),
    outfit: input.outfit.trim(),
    negativePrompt: input.negativePrompt.trim(),
    seed: Number.isFinite(input.seed) && input.seed >= 0 ? Math.round(input.seed) : 123456,
    seedLocked: Boolean(input.seedLocked),
    ...(input.showSensitive
      ? {
          moodVariation: {
            presetId: input.moodPresetId,
            ...(input.customMoodTags.trim() ? { customPrompt: input.customMoodTags.trim() } : {}),
          },
        }
      : {}),
    expressions,
  };
  return tpl;
}

function extractJsonObjectText(rawText: string): string {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return '';
  // Strip optional markdown code fences (```json ... ```)
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }
  return candidate;
}

export function parseAndNormalizeAssetStudioTemplate(
  rawText: string,
  options: AssetStudioTemplateParseOptions
): AssetStudioTemplateParseResult {
  const jsonText = extractJsonObjectText(rawText);
  if (!jsonText) {
    return { ok: false, error: 'JSON 내용이 비어 있습니다. 템플릿 텍스트를 입력해 주세요.' };
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(jsonText);
  } catch (err) {
    const detail = err instanceof Error ? err.message : '구문 오류';
    return {
      ok: false,
      error: `올바른 JSON 형식이 아닙니다. 괄호와 쉼표를 확인해 주세요. (${detail})`,
    };
  }

  if (!parsedUnknown || typeof parsedUnknown !== 'object' || Array.isArray(parsedUnknown)) {
    return {
      ok: false,
      error: '템플릿 최상위 구조는 JSON 객체({ ... }) 형태여야 합니다.',
    };
  }

  const raw = parsedUnknown as Record<string, unknown>;
  const warnings: string[] = [];

  const appearance =
    typeof raw.appearance === 'string'
      ? raw.appearance.trim()
      : options.fallbackAppearance ?? '';
  const outfit =
    typeof raw.outfit === 'string' ? raw.outfit.trim() : options.fallbackOutfit ?? '';
  const negativePrompt =
    typeof raw.negativePrompt === 'string'
      ? raw.negativePrompt.trim()
      : options.fallbackNegativePrompt ??
        'lowres, bad anatomy, extra fingers, text, watermark, blurry';

  let seed = options.fallbackSeed ?? 123456;
  if (typeof raw.seed === 'number' && Number.isFinite(raw.seed) && raw.seed >= 0) {
    seed = Math.round(raw.seed);
  } else if (typeof raw.seed === 'string' && /^\d+$/.test(raw.seed.trim())) {
    seed = Number.parseInt(raw.seed.trim(), 10);
  } else if (raw.seed !== undefined) {
    warnings.push('seed 값이 유효하지 않아 기본 시드를 유지했습니다.');
  }

  const seedLocked =
    typeof raw.seedLocked === 'boolean' ? raw.seedLocked : options.fallbackSeedLocked ?? true;

  let moodVariation: AssetStudioMoodVariationTemplate | undefined;
  if (options.showSensitive && raw.moodVariation && typeof raw.moodVariation === 'object') {
    const mv = raw.moodVariation as Record<string, unknown>;
    const rawPreset = String(mv.presetId || 'default').trim() as SensitiveOutfitMoodPreset['id'];
    const presetId = VALID_MOOD_PRESETS.has(rawPreset) ? rawPreset : 'default';
    const customPrompt = typeof mv.customPrompt === 'string' ? mv.customPrompt.trim() : '';
    moodVariation = {
      presetId,
      ...(customPrompt ? { customPrompt } : {}),
    };
  }

  // Build baseline map for all known emotions
  const exprByKey = new Map<string, AssetStudioExpressionTemplateItem>();
  for (const def of BASE_EMOTION_DEFINITIONS) {
    exprByKey.set(def.key, {
      key: def.key,
      label: def.labelKo,
      prompt: def.defaultImageTags,
      nsfw: false,
      enabled: false,
    });
  }
  if (options.showSensitive) {
    for (const def of SENSITIVE_EMOTION_DEFINITIONS) {
      exprByKey.set(def.key, {
        key: def.key,
        label: def.labelKo,
        prompt: def.defaultImageTags,
        nsfw: true,
        enabled: false,
      });
    }
  }

  let matchedCount = 0;
  if (Array.isArray(raw.expressions)) {
    for (const item of raw.expressions) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const rawKey = typeof obj.key === 'string' ? obj.key : '';
      const normKey = normalizeEmotionKey(rawKey);
      if (!normKey) continue;
      const isNsfw = Boolean(obj.nsfw) || isSensitiveEmotionKey(normKey);
      if (isNsfw && !options.showSensitive) {
        continue;
      }
      const existing = exprByKey.get(normKey);
      const label =
        typeof obj.label === 'string' && obj.label.trim()
          ? obj.label.trim()
          : existing?.label || normKey;
      const prompt =
        typeof obj.prompt === 'string' && obj.prompt.trim()
          ? obj.prompt.trim()
          : existing?.prompt || `${normKey} expression`;
      const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : true;
      exprByKey.set(normKey, {
        key: normKey,
        label,
        prompt,
        nsfw: isNsfw,
        enabled,
      });
      matchedCount += 1;
    }
  } else if (raw.expressions !== undefined) {
    warnings.push('expressions 필드가 배열이 아니어서 기본 표정 목록을 유지했습니다.');
  }

  const expressions = Array.from(exprByKey.values());
  if (matchedCount === 0 && !appearance && !outfit) {
    return {
      ok: false,
      error: '적용할 외형(appearance), 의상(outfit) 또는 표정(expressions) 정보가 없습니다.',
    };
  }

  return {
    ok: true,
    template: {
      schemaVersion: 1,
      appearance,
      outfit,
      negativePrompt,
      seed,
      seedLocked,
      ...(moodVariation ? { moodVariation } : {}),
      expressions,
    },
    warnings,
  };
}

export interface MergedAssetStudioState {
  appearance: string;
  outfit: string;
  negativePrompt: string;
  seed: number;
  seedLocked: boolean;
  moodPresetId: SensitiveOutfitMoodPreset['id'];
  customMoodTags: string;
  tagOverrides: Record<string, string>;
  customEmotions: Array<{ key: string; labelKo: string; tags: string }>;
  selectedKeys: string[];
}

export function mergeAssetStudioTemplateIntoState(
  current: MergedAssetStudioState,
  incoming: AssetStudioTemplateV1,
  showSensitive: boolean
): MergedAssetStudioState {
  const nextTagOverrides: Record<string, string> = { ...current.tagOverrides };
  const customMap = new Map<string, { key: string; labelKo: string; tags: string }>(
    current.customEmotions.map((c) => [c.key, c])
  );
  const nextSelectedSet = new Set<string>();
  let sawAnyEnabledFlag = false;

  for (const expr of incoming.expressions) {
    const key = normalizeEmotionKey(expr.key);
    if (!key) continue;
    if ((expr.nsfw || SENSITIVE_KEY_SET.has(key)) && !showSensitive) continue;
    if (expr.prompt.trim()) {
      nextTagOverrides[key] = expr.prompt.trim();
    }
    if (!BASE_KEY_SET.has(key) && !SENSITIVE_KEY_SET.has(key)) {
      customMap.set(key, {
        key,
        labelKo: expr.label.trim() || key,
        tags: expr.prompt.trim() || `${key} expression`,
      });
    }
    if (expr.enabled) {
      sawAnyEnabledFlag = true;
      nextSelectedSet.add(key);
    }
  }

  const nextSelectedKeys = sawAnyEnabledFlag
    ? Array.from(nextSelectedSet)
    : current.selectedKeys;

  return {
    appearance: incoming.appearance || current.appearance,
    outfit: incoming.outfit || current.outfit,
    negativePrompt: incoming.negativePrompt || current.negativePrompt,
    seed: Number.isFinite(incoming.seed) && incoming.seed >= 0 ? incoming.seed : current.seed,
    seedLocked:
      typeof incoming.seedLocked === 'boolean' ? incoming.seedLocked : current.seedLocked,
    moodPresetId:
      showSensitive && incoming.moodVariation?.presetId
        ? incoming.moodVariation.presetId
        : current.moodPresetId,
    customMoodTags:
      showSensitive && typeof incoming.moodVariation?.customPrompt === 'string'
        ? incoming.moodVariation.customPrompt
        : current.customMoodTags,
    tagOverrides: nextTagOverrides,
    customEmotions: Array.from(customMap.values()),
    selectedKeys: nextSelectedKeys,
  };
}

export function buildAssetStudioAiFillMessages(options: {
  character: Pick<CharacterCard, 'name' | 'description' | 'personality' | 'visualAppearance' | 'visualOutfits'>;
  currentTemplate: AssetStudioTemplateV1;
  userRequest: string;
  showSensitive: boolean;
}): { systemInstruction: string; userPrompt: string } {
  const allowedBase = BASE_13_EMOTION_KEYS.join(', ');
  const sensitiveLine = options.showSensitive
    ? `- 민감 콘텐츠 표시가 켜져 있으므로 확장 7종(${SENSITIVE_7_EMOTION_KEYS.join(', ')})과 moodVariation({ presetId, customPrompt })도 함께 자연스럽게 작성할 수 있습니다.`
    : `- 민감 콘텐츠 표시가 꺼져 있으므로 nsfw: true 항목이나 확장 7종(${SENSITIVE_7_EMOTION_KEYS.join(', ')})은 절대 포함하지 마세요.`;

  const systemInstruction = [
    '당신은 캐릭터 표정·에셋 번들 이미지 생성용 프롬프트 템플릿을 설계하는 전문 어시스턴트입니다.',
    '반드시 아래 JSON 스키마에 맞는 단일 JSON 객체만 출력하세요. 설명, 마크다운 서문, 주석은 절대 출력하지 마세요.',
    '스키마:',
    '{',
    '  "schemaVersion": 1,',
    '  "appearance": "영문 고정 외형 태그 (화풍, 얼굴, 헤어, 눈동자, 체형 등)",',
    '  "outfit": "영문 고정 의상 태그",',
    '  "negativePrompt": "영문 네거티브 프롬프트",',
    '  "seed": 123456,',
    '  "seedLocked": true,',
    '  "moodVariation": { "presetId": "default" | "loungewear" | "night_mood" | "custom", "customPrompt": "" },',
    '  "expressions": [',
    '    { "key": "neutral", "label": "기본 · 평온", "prompt": "영문 표정·눈빛·조명 태그", "nsfw": false, "enabled": true }',
    '  ]',
    '}',
    `- 기본 13종 키(${allowedBase})는 모두 expressions 배열에 포함하고, 캐릭터 성격과 사용자 요청사항에 맞게 각 prompt를 풍부한 영문 태그로 다듬으세요.`,
    '- appearance와 outfit은 모든 컷에서 일관되게 고정되므로 표정 묘사는 expressions[].prompt에만 적으세요.',
    sensitiveLine,
  ].join('\n');

  const charSummary = [
    `캐릭터 이름: ${options.character.name}`,
    options.character.personality ? `성격: ${options.character.personality.slice(0, 300)}` : '',
    options.character.description ? `설명: ${options.character.description.slice(0, 500)}` : '',
    options.character.visualAppearance ? `기존 외형: ${options.character.visualAppearance}` : '',
    options.character.visualOutfits?.length
      ? `기존 의상 목록: ${options.character.visualOutfits.map((o) => `${o.name}: ${o.prompt}`).join(' / ').slice(0, 400)}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const userPrompt = [
    '[캐릭터 정보]',
    charSummary,
    '',
    '[사용자 요청사항]',
    options.userRequest.trim() || '캐릭터 개성과 분위기가 잘 드러나도록 외형·의상·표정 태그를 고품질로 다듬어 주세요.',
    '',
    '[현재 템플릿 JSON (기존 값 참고 및 보완)]',
    JSON.stringify(options.currentTemplate),
  ].join('\n');

  return { systemInstruction, userPrompt };
}
