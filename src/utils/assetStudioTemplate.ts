import type { CharacterCard, CharxAsset } from '../types/studio';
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

export interface AssetStudioSceneTemplateItem {
  key: string;
  name: string;
  label: string;
  prompt: string;
  enabled: boolean;
  dataUrl?: string;
  thumbnailDataUrl?: string;
}

export type AssetStudioImportScope = 'all' | 'normal' | 'extended' | 'scenes';
export type AssetStudioAiScope = 'normal' | 'extended' | 'scenes';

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
  scenes?: AssetStudioSceneTemplateItem[];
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
  scenes?: AssetStudioSceneTemplateItem[];
  savedAssets?: CharxAsset[];
}

export function normalizeAssetStudioSceneKey(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9가-힣_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || '';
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

  const sceneItems: AssetStudioSceneTemplateItem[] = [];
  const seenSceneKeys = new Set<string>();
  const savedAssetByKey = new Map<string, CharxAsset>();
  for (const asset of input.savedAssets || []) {
    const k = normalizeAssetStudioSceneKey(asset.name || asset.alias || '');
    if (k) savedAssetByKey.set(k, asset);
  }
  for (const sc of input.scenes || []) {
    const key = normalizeAssetStudioSceneKey(sc.key || sc.name || sc.label);
    if (!key || seenSceneKeys.has(key)) continue;
    seenSceneKeys.add(key);
    const saved = savedAssetByKey.get(key);
    const dataUrl = sc.dataUrl || saved?.dataUrl || undefined;
    sceneItems.push({
      key,
      name: (sc.name || key).trim(),
      label: (sc.label || sc.name || key).trim(),
      prompt: (sc.prompt || saved?.prompt || '').trim(),
      enabled: Boolean(sc.enabled),
      ...(dataUrl ? { dataUrl } : {}),
    });
  }
  for (const [k, asset] of savedAssetByKey.entries()) {
    if (seenSceneKeys.has(k)) continue;
    seenSceneKeys.add(k);
    sceneItems.push({
      key: k,
      name: (asset.name || k).trim(),
      label: (asset.alias || asset.name || k).trim(),
      prompt: (asset.prompt || '').trim(),
      enabled: true,
      ...(asset.dataUrl ? { dataUrl: asset.dataUrl } : {}),
    });
  }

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
    ...(input.scenes !== undefined || sceneItems.length > 0 ? { scenes: sceneItems } : {}),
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
  const rawExprSources: Array<{ list: unknown; forceNsfw?: boolean }> = [];
  if (Array.isArray(raw.expressions)) {
    rawExprSources.push({ list: raw.expressions });
  } else if (raw.expressions !== undefined) {
    warnings.push('expressions 필드가 배열이 아니어서 기본 표정 목록을 유지했습니다.');
  }
  if (Array.isArray(raw.normalExpressions)) {
    rawExprSources.push({ list: raw.normalExpressions, forceNsfw: false });
  }
  if (Array.isArray(raw.extendedExpressions)) {
    rawExprSources.push({ list: raw.extendedExpressions, forceNsfw: true });
  }

  for (const src of rawExprSources) {
    for (const item of src.list as unknown[]) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const rawKey = typeof obj.key === 'string' ? obj.key : '';
      const normKey = normalizeEmotionKey(rawKey);
      if (!normKey) continue;
      const isNsfw =
        src.forceNsfw === true ||
        (src.forceNsfw !== false && Boolean(obj.nsfw)) ||
        isSensitiveEmotionKey(normKey);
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
  }

  const parsedScenes: AssetStudioSceneTemplateItem[] = [];
  const seenScenes = new Set<string>();
  const rawSceneList = Array.isArray(raw.scenes)
    ? raw.scenes
    : Array.isArray(raw.sceneAssets)
      ? raw.sceneAssets
      : null;
  if (rawSceneList) {
    for (const item of rawSceneList) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const rawName =
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : typeof obj.key === 'string' && obj.key.trim()
            ? obj.key.trim()
            : typeof obj.label === 'string'
              ? obj.label.trim()
              : '';
      const key = normalizeAssetStudioSceneKey(
        typeof obj.key === 'string' && obj.key.trim() ? obj.key : rawName
      );
      if (!key || seenScenes.has(key)) continue;
      seenScenes.add(key);
      const label =
        typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : rawName || key;
      const prompt = typeof obj.prompt === 'string' ? obj.prompt.trim() : '';
      const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : true;
      const dataUrl =
        typeof obj.dataUrl === 'string' && obj.dataUrl.trim() ? obj.dataUrl.trim() : undefined;
      parsedScenes.push({
        key,
        name: rawName || key,
        label,
        prompt,
        enabled,
        ...(dataUrl ? { dataUrl } : {}),
      });
    }
  } else if (raw.scenes !== undefined) {
    warnings.push('scenes 필드가 배열이 아니어서 기존 장면 에셋을 유지했습니다.');
  }

  const expressions = Array.from(exprByKey.values());
  if (matchedCount === 0 && parsedScenes.length === 0 && !appearance && !outfit && !moodVariation) {
    return {
      ok: false,
      error: '적용할 외형, 의상, 표정 또는 장면 에셋 정보가 없습니다.',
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
      ...(rawSceneList ? { scenes: parsedScenes } : {}),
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
  scenes?: AssetStudioSceneTemplateItem[];
}

export function mergeAssetStudioTemplateIntoState(
  current: MergedAssetStudioState,
  incoming: AssetStudioTemplateV1,
  showSensitive: boolean,
  scope: AssetStudioImportScope = 'all'
): MergedAssetStudioState {
  const applyNormal = scope === 'all' || scope === 'normal';
  const applyExtended = (scope === 'all' || scope === 'extended') && showSensitive;
  const applyScenes = scope === 'all' || scope === 'scenes';

  const nextTagOverrides: Record<string, string> = { ...current.tagOverrides };
  const customMap = new Map<string, { key: string; labelKo: string; tags: string }>(
    current.customEmotions.map((c) => [c.key, c])
  );

  const curNormalSelected = current.selectedKeys.filter((k) => !SENSITIVE_KEY_SET.has(k));
  const curExtendedSelected = current.selectedKeys.filter((k) => SENSITIVE_KEY_SET.has(k));
  const nextNormalSelectedSet = new Set<string>();
  const nextExtendedSelectedSet = new Set<string>();
  let sawNormalEnabled = false;
  let sawExtendedEnabled = false;

  for (const expr of incoming.expressions || []) {
    const key = normalizeEmotionKey(expr.key);
    if (!key) continue;
    const isExtended = Boolean(expr.nsfw) || SENSITIVE_KEY_SET.has(key);
    if (isExtended) {
      if (!applyExtended) continue;
      if (expr.prompt.trim()) {
        nextTagOverrides[key] = expr.prompt.trim();
      }
      if (expr.enabled) {
        sawExtendedEnabled = true;
        nextExtendedSelectedSet.add(key);
      }
      continue;
    }

    if (!applyNormal) continue;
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
      sawNormalEnabled = true;
      nextNormalSelectedSet.add(key);
    }
  }

  const finalNormalSelected =
    applyNormal && sawNormalEnabled ? Array.from(nextNormalSelectedSet) : curNormalSelected;
  const finalExtendedSelected =
    applyExtended && sawExtendedEnabled ? Array.from(nextExtendedSelectedSet) : curExtendedSelected;
  const nextSelectedKeys = Array.from(new Set([...finalNormalSelected, ...finalExtendedSelected]));

  let nextScenes = current.scenes;
  if (applyScenes && Array.isArray(incoming.scenes)) {
    const sceneMap = new Map<string, AssetStudioSceneTemplateItem>();
    for (const existing of current.scenes || []) {
      const k = normalizeAssetStudioSceneKey(existing.key || existing.name);
      if (k) sceneMap.set(k, { ...existing, key: k });
    }
    for (const incScene of incoming.scenes) {
      const k = normalizeAssetStudioSceneKey(incScene.key || incScene.name || incScene.label);
      if (!k) continue;
      const prev = sceneMap.get(k);
      sceneMap.set(k, {
        key: k,
        name: incScene.name.trim() || prev?.name || k,
        label: incScene.label.trim() || prev?.label || incScene.name.trim() || k,
        prompt: incScene.prompt.trim() || prev?.prompt || '',
        enabled: typeof incScene.enabled === 'boolean' ? incScene.enabled : prev?.enabled ?? true,
        ...(incScene.dataUrl || prev?.dataUrl ? { dataUrl: incScene.dataUrl || prev?.dataUrl } : {}),
      });
    }
    nextScenes = Array.from(sceneMap.values());
  }

  return {
    appearance: applyNormal ? incoming.appearance || current.appearance : current.appearance,
    outfit: applyNormal ? incoming.outfit || current.outfit : current.outfit,
    negativePrompt: applyNormal
      ? incoming.negativePrompt || current.negativePrompt
      : current.negativePrompt,
    seed:
      applyNormal && Number.isFinite(incoming.seed) && incoming.seed >= 0
        ? incoming.seed
        : current.seed,
    seedLocked:
      applyNormal && typeof incoming.seedLocked === 'boolean'
        ? incoming.seedLocked
        : current.seedLocked,
    moodPresetId:
      applyExtended && incoming.moodVariation?.presetId
        ? incoming.moodVariation.presetId
        : current.moodPresetId,
    customMoodTags:
      applyExtended && typeof incoming.moodVariation?.customPrompt === 'string'
        ? incoming.moodVariation.customPrompt
        : current.customMoodTags,
    tagOverrides: nextTagOverrides,
    customEmotions: Array.from(customMap.values()),
    selectedKeys: nextSelectedKeys,
    ...(nextScenes !== undefined ? { scenes: nextScenes } : {}),
  };
}

export function buildAssetStudioAiFillMessages(options: {
  character: Pick<CharacterCard, 'name' | 'description' | 'personality' | 'visualAppearance' | 'visualOutfits'>;
  currentTemplate: AssetStudioTemplateV1;
  userRequest: string;
  showSensitive: boolean;
  scope?: AssetStudioAiScope;
}): { systemInstruction: string; userPrompt: string } {
  const scope: AssetStudioAiScope = options.scope || 'normal';
  const allowedBase = BASE_13_EMOTION_KEYS.join(', ');
  const allowedExtended = SENSITIVE_7_EMOTION_KEYS.join(', ');

  let systemInstruction = '';
  if (scope === 'extended') {
    systemInstruction = [
      '당신은 캐릭터 성인 · 로맨스 확장 표정 에셋 프롬프트를 설계하는 전문 어시스턴트입니다.',
      '반드시 아래 JSON 스키마에 맞는 단일 JSON 객체만 출력하세요. 설명, 마크다운 서문, 주석은 절대 출력하지 마세요.',
      '스키마:',
      '{',
      '  "schemaVersion": 1,',
      '  "moodVariation": { "presetId": "default" | "loungewear" | "night_mood" | "custom", "customPrompt": "영문 의상·조명 변형 태그" },',
      '  "expressions": [',
      '    { "key": "seductive", "label": "매혹", "prompt": "영문 확장 표정·분위기·조명 태그", "nsfw": true, "enabled": true }',
      '  ]',
      '}',
      `- 오직 확장 7종 키(${allowedExtended})와 moodVariation만 작성하세요.`,
      '- 일반 표정 13종이나 scenes 배열은 절대 포함하거나 수정하지 마세요.',
      options.showSensitive
        ? '- 민감 콘텐츠 표시가 켜져 있으므로 확장 7종의 감정·눈빛·호흡·조명 표현을 캐릭터 성격에 맞게 세밀한 영문 태그로 작성하세요.'
        : `- 민감 콘텐츠 표시가 꺼져 있으므로 nsfw: true 항목이나 확장 7종(${allowedExtended})은 절대 포함하지 마세요.`,
    ].join('\n');
  } else if (scope === 'scenes') {
    systemInstruction = [
      '당신은 캐릭터 롤플레이용 장면 에셋 프롬프트를 설계하는 전문 어시스턴트입니다.',
      '반드시 아래 JSON 스키마에 맞는 단일 JSON 객체만 출력하세요. 설명, 마크다운 서문, 주석은 절대 출력하지 마세요.',
      '스키마:',
      '{',
      '  "schemaVersion": 1,',
      '  "scenes": [',
      '    { "key": "scene_cafe_evening", "name": "scene_cafe_evening", "label": "저녁 카페 창가", "prompt": "영문 장면 배경·구도·조명·행동 태그", "enabled": true }',
      '  ]',
      '}',
      '- 오직 scenes 배열만 작성하세요. expressions, appearance, outfit, moodVariation은 절대 출력하지 마세요.',
      '- 기존 scenes 항목의 프롬프트를 고품질 영문 태그로 보완하거나 사용자 요청에 맞는 새 장면 항목을 4~8개 구성하세요.',
      '- 각 장면 prompt에는 배경, 시간대, 조명, 카메라 구도, 캐릭터의 상황 동작을 영문 태그로 명확히 작성하세요.',
    ].join('\n');
  } else {
    const sensitiveGuard = `- 민감 콘텐츠 표시가 꺼져 있거나 일반 표정 전용 생성이므로 nsfw: true 항목이나 확장 7종(${allowedExtended})과 scenes 배열은 절대 포함하지 마세요.`;
    systemInstruction = [
      '당신은 캐릭터 일반 표정 번들 이미지 생성용 프롬프트 템플릿을 설계하는 전문 어시스턴트입니다.',
      '반드시 아래 JSON 스키마에 맞는 단일 JSON 객체만 출력하세요. 설명, 마크다운 서문, 주석은 절대 출력하지 마세요.',
      '스키마:',
      '{',
      '  "schemaVersion": 1,',
      '  "appearance": "영문 고정 외형 태그 (화풍, 얼굴, 헤어, 눈동자, 체형 등)",',
      '  "outfit": "영문 고정 의상 태그",',
      '  "negativePrompt": "영문 네거티브 프롬프트",',
      '  "seed": 123456,',
      '  "seedLocked": true,',
      '  "expressions": [',
      '    { "key": "neutral", "label": "기본 · 평온", "prompt": "영문 표정·눈빛·조명 태그", "nsfw": false, "enabled": true }',
      '  ]',
      '}',
      `- 기본 13종 키(${allowedBase})를 모두 expressions 배열에 포함하고, 캐릭터 성격과 사용자 요청사항에 맞게 각 prompt를 풍부한 영문 태그로 다듬으세요.`,
      '- appearance와 outfit은 모든 컷에서 일관되게 고정되므로 표정 묘사는 expressions[].prompt에만 적으세요.',
      sensitiveGuard,
    ].join('\n');
  }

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

  const scopedCurrentTemplate =
    scope === 'extended'
      ? {
          schemaVersion: 1,
          moodVariation: options.currentTemplate.moodVariation,
          expressions: (options.currentTemplate.expressions || []).filter(
            (e) => e.nsfw || SENSITIVE_KEY_SET.has(e.key)
          ),
        }
      : scope === 'scenes'
        ? {
            schemaVersion: 1,
            scenes: (options.currentTemplate.scenes || []).map(({ dataUrl: _omit, ...rest }) => rest),
          }
        : {
            schemaVersion: 1,
            appearance: options.currentTemplate.appearance,
            outfit: options.currentTemplate.outfit,
            negativePrompt: options.currentTemplate.negativePrompt,
            seed: options.currentTemplate.seed,
            seedLocked: options.currentTemplate.seedLocked,
            expressions: (options.currentTemplate.expressions || []).filter(
              (e) => !e.nsfw && !SENSITIVE_KEY_SET.has(e.key)
            ),
          };

  const defaultRequest =
    scope === 'extended'
      ? '캐릭터 분위기에 어울리는 성인 · 로맨스 확장 표정 7종과 의상·조명 변형 태그를 세밀하게 다듬어 주세요.'
      : scope === 'scenes'
        ? '캐릭터의 일상과 서사가 살아나는 매력적인 장면 에셋 구성을 영문 프롬프트로 작성해 주세요.'
        : '캐릭터 개성과 분위기가 잘 드러나도록 외형·의상·일반 표정 태그를 고품질로 다듬어 주세요.';

  const userPrompt = [
    '[캐릭터 정보]',
    charSummary,
    '',
    '[사용자 요청사항]',
    options.userRequest.trim() || defaultRequest,
    '',
    '[현재 대상 영역 템플릿 JSON]',
    JSON.stringify(scopedCurrentTemplate),
  ].join('\n');

  return { systemInstruction, userPrompt };
}

// ============================================================================
// Shared Persistent Prompt Storage & Resilient Batch Queue Helpers (Batch 13)
// ============================================================================

export const ASSET_STUDIO_SHARED_PROMPTS_STORAGE_KEY = 'rona_asset_studio_shared_prompts_v1';
export const ASSET_STUDIO_CHAR_BASE_PROMPTS_STORAGE_KEY = 'rona_asset_studio_char_base_prompts_v1';
export const ASSET_STUDIO_DEFAULT_NEGATIVE_PROMPT =
  'lowres, bad anatomy, extra fingers, text, watermark, blurry';

export type AssetStudioBundlePresetMode = 'core6' | 'base13' | 'custom';

export interface AssetStudioSharedCustomEmotion {
  key: string;
  labelKo: string;
  tags: string;
}

export interface AssetStudioSharedSceneTemplate {
  key: string;
  name: string;
  label: string;
  prompt: string;
  enabled: boolean;
}

export interface AssetStudioSharedPromptsState {
  version: 1;
  tagOverrides: Record<string, string>;
  negativePrompt: string;
  presetMode: AssetStudioBundlePresetMode;
  selectedKeys: string[];
  customEmotions: AssetStudioSharedCustomEmotion[];
  moodPresetId: SensitiveOutfitMoodPreset['id'];
  customMoodTags: string;
  sceneItems: AssetStudioSharedSceneTemplate[];
  normalAiRequest: string;
  extendedAiRequest: string;
  sceneAiRequest: string;
  seedLocked: boolean;
  denoisingStrength: number;
}

export interface AssetStudioCharBasePromptDraft {
  appearancePrompt: string;
  outfitPrompt: string;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function resolveStorage(override?: StorageLike | null): StorageLike | null {
  if (override) return override;
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // Ignore storage access restrictions
  }
  return null;
}

export function sanitizeSharedSceneItemsForStorage(
  items: ReadonlyArray<AssetStudioSceneTemplateItem | AssetStudioSharedSceneTemplate>
): AssetStudioSharedSceneTemplate[] {
  const out: AssetStudioSharedSceneTemplate[] = [];
  const seen = new Set<string>();
  for (const item of items || []) {
    if (!item || typeof item !== 'object') continue;
    const key = normalizeAssetStudioSceneKey(item.key || item.name || item.label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      name: String(item.name || key).trim() || key,
      label: String(item.label || item.name || key).trim() || key,
      prompt: String(item.prompt || ''),
      enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
    });
  }
  return out;
}

export function loadSharedAssetStudioPrompts(
  storageOverride?: StorageLike | null
): AssetStudioSharedPromptsState | null {
  const store = resolveStorage(storageOverride);
  if (!store) return null;
  try {
    const raw = store.getItem(ASSET_STUDIO_SHARED_PROMPTS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

    const tagOverrides: Record<string, string> = {};
    if (parsed.tagOverrides && typeof parsed.tagOverrides === 'object' && !Array.isArray(parsed.tagOverrides)) {
      for (const [k, v] of Object.entries(parsed.tagOverrides as Record<string, unknown>)) {
        const norm = normalizeEmotionKey(k);
        if (norm && typeof v === 'string') {
          tagOverrides[norm] = v;
        }
      }
    }

    const rawPreset = String(parsed.presetMode || 'core6');
    const presetMode: AssetStudioBundlePresetMode =
      rawPreset === 'core6' || rawPreset === 'base13' || rawPreset === 'custom'
        ? rawPreset
        : 'core6';

    const selectedKeys: string[] = Array.isArray(parsed.selectedKeys)
      ? Array.from(
          new Set(
            parsed.selectedKeys
              .map((k) => normalizeEmotionKey(String(k || '')))
              .filter(Boolean)
          )
        )
      : [];

    const customEmotions: AssetStudioSharedCustomEmotion[] = [];
    const seenCustom = new Set<string>();
    if (Array.isArray(parsed.customEmotions)) {
      for (const entry of parsed.customEmotions) {
        if (!entry || typeof entry !== 'object') continue;
        const obj = entry as Record<string, unknown>;
        const key = normalizeEmotionKey(String(obj.key || ''));
        if (!key || seenCustom.has(key) || BASE_KEY_SET.has(key) || SENSITIVE_KEY_SET.has(key)) {
          continue;
        }
        seenCustom.add(key);
        customEmotions.push({
          key,
          labelKo: typeof obj.labelKo === 'string' && obj.labelKo.trim() ? obj.labelKo.trim() : key,
          tags: typeof obj.tags === 'string' ? obj.tags : `${key} expression`,
        });
      }
    }

    const rawMood = String(parsed.moodPresetId || 'default') as SensitiveOutfitMoodPreset['id'];
    const moodPresetId: SensitiveOutfitMoodPreset['id'] = VALID_MOOD_PRESETS.has(rawMood)
      ? rawMood
      : 'default';

    const sceneItems = Array.isArray(parsed.sceneItems)
      ? sanitizeSharedSceneItemsForStorage(parsed.sceneItems as AssetStudioSceneTemplateItem[])
      : [];

    const denoisingRaw =
      typeof parsed.denoisingStrength === 'number' && Number.isFinite(parsed.denoisingStrength)
        ? parsed.denoisingStrength
        : 0.55;

    return {
      version: 1,
      tagOverrides,
      negativePrompt:
        typeof parsed.negativePrompt === 'string'
          ? parsed.negativePrompt
          : ASSET_STUDIO_DEFAULT_NEGATIVE_PROMPT,
      presetMode,
      selectedKeys,
      customEmotions,
      moodPresetId,
      customMoodTags: typeof parsed.customMoodTags === 'string' ? parsed.customMoodTags : '',
      sceneItems,
      normalAiRequest: typeof parsed.normalAiRequest === 'string' ? parsed.normalAiRequest : '',
      extendedAiRequest: typeof parsed.extendedAiRequest === 'string' ? parsed.extendedAiRequest : '',
      sceneAiRequest: typeof parsed.sceneAiRequest === 'string' ? parsed.sceneAiRequest : '',
      seedLocked: typeof parsed.seedLocked === 'boolean' ? parsed.seedLocked : true,
      denoisingStrength: Math.max(0.1, Math.min(1.0, denoisingRaw)),
    };
  } catch {
    return null;
  }
}

export function saveSharedAssetStudioPrompts(
  data: Omit<AssetStudioSharedPromptsState, 'version' | 'sceneItems'> & {
    sceneItems: ReadonlyArray<AssetStudioSceneTemplateItem | AssetStudioSharedSceneTemplate>;
  },
  storageOverride?: StorageLike | null
): void {
  const store = resolveStorage(storageOverride);
  if (!store) return;
  try {
    const cleanPayload: AssetStudioSharedPromptsState = {
      version: 1,
      tagOverrides: { ...(data.tagOverrides || {}) },
      negativePrompt: String(data.negativePrompt ?? ''),
      presetMode: data.presetMode,
      selectedKeys: Array.from(new Set(data.selectedKeys || [])),
      customEmotions: (data.customEmotions || []).map((c) => ({
        key: normalizeEmotionKey(c.key),
        labelKo: String(c.labelKo || c.key),
        tags: String(c.tags || ''),
      })).filter((c) => Boolean(c.key)),
      moodPresetId: VALID_MOOD_PRESETS.has(data.moodPresetId) ? data.moodPresetId : 'default',
      customMoodTags: String(data.customMoodTags || ''),
      sceneItems: sanitizeSharedSceneItemsForStorage(data.sceneItems || []),
      normalAiRequest: String(data.normalAiRequest || ''),
      extendedAiRequest: String(data.extendedAiRequest || ''),
      sceneAiRequest: String(data.sceneAiRequest || ''),
      seedLocked: Boolean(data.seedLocked),
      denoisingStrength:
        typeof data.denoisingStrength === 'number' && Number.isFinite(data.denoisingStrength)
          ? Math.max(0.1, Math.min(1.0, data.denoisingStrength))
          : 0.55,
    };
    store.setItem(ASSET_STUDIO_SHARED_PROMPTS_STORAGE_KEY, JSON.stringify(cleanPayload));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearSharedAssetStudioPrompts(storageOverride?: StorageLike | null): void {
  const store = resolveStorage(storageOverride);
  if (!store) return;
  try {
    store.removeItem(ASSET_STUDIO_SHARED_PROMPTS_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadCharBasePromptDraft(
  charId: string,
  storageOverride?: StorageLike | null
): AssetStudioCharBasePromptDraft | null {
  const cleanId = String(charId || '').trim();
  if (!cleanId) return null;
  const store = resolveStorage(storageOverride);
  if (!store) return null;
  try {
    const raw = store.getItem(ASSET_STUDIO_CHAR_BASE_PROMPTS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const entry = parsed[cleanId];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.appearancePrompt !== 'string' && typeof obj.outfitPrompt !== 'string') {
      return null;
    }
    return {
      appearancePrompt: typeof obj.appearancePrompt === 'string' ? obj.appearancePrompt : '',
      outfitPrompt: typeof obj.outfitPrompt === 'string' ? obj.outfitPrompt : '',
    };
  } catch {
    return null;
  }
}

export function saveCharBasePromptDraft(
  charId: string,
  draft: AssetStudioCharBasePromptDraft,
  storageOverride?: StorageLike | null
): void {
  const cleanId = String(charId || '').trim();
  if (!cleanId) return;
  const store = resolveStorage(storageOverride);
  if (!store) return;
  try {
    let map: Record<string, AssetStudioCharBasePromptDraft> = {};
    const raw = store.getItem(ASSET_STUDIO_CHAR_BASE_PROMPTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        map = { ...(parsed as Record<string, AssetStudioCharBasePromptDraft>) };
      }
    }
    map[cleanId] = {
      appearancePrompt: String(draft.appearancePrompt ?? ''),
      outfitPrompt: String(draft.outfitPrompt ?? ''),
    };
    store.setItem(ASSET_STUDIO_CHAR_BASE_PROMPTS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Merges shared scene prompt templates with a character's saved scene assets.
 * Shared prompt texts (key, name, label, prompt, enabled) are NEVER overwritten by character data;
 * only matching dataUrl images from the selected character are attached.
 */
export function mergeSharedScenesWithCharacterAssets(
  sharedScenes: ReadonlyArray<AssetStudioSceneTemplateItem | AssetStudioSharedSceneTemplate>,
  charAssets?: ReadonlyArray<CharxAsset> | null
): AssetStudioSceneTemplateItem[] {
  const assetByKey = new Map<string, CharxAsset>();
  for (const asset of charAssets || []) {
    const k = normalizeAssetStudioSceneKey(asset.name || asset.alias || '');
    if (k && !assetByKey.has(k)) {
      assetByKey.set(k, asset);
    }
  }

  const out: AssetStudioSceneTemplateItem[] = [];
  const seen = new Set<string>();
  for (const sc of sanitizeSharedSceneItemsForStorage(sharedScenes)) {
    seen.add(sc.key);
    const matched = assetByKey.get(sc.key);
    out.push({
      key: sc.key,
      name: sc.name,
      label: sc.label,
      prompt: sc.prompt,
      enabled: sc.enabled,
      ...(matched?.dataUrl ? { dataUrl: matched.dataUrl } : {}),
    });
  }

  for (const [k, asset] of assetByKey.entries()) {
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      key: k,
      name: asset.name || k,
      label: asset.alias || asset.name || k,
      prompt: asset.prompt || '',
      enabled: true,
      ...(asset.dataUrl ? { dataUrl: asset.dataUrl } : {}),
    });
  }

  return out;
}

/**
 * Merges shared custom emotions with character-saved custom expression keys without overwriting shared prompts.
 */
export function mergeSharedCustomEmotionsWithCharacter(
  sharedCustom: ReadonlyArray<AssetStudioSharedCustomEmotion>,
  savedExpressions?: CharacterCard['expressionImages'] | null
): AssetStudioSharedCustomEmotion[] {
  const out: AssetStudioSharedCustomEmotion[] = [];
  const seen = new Set<string>();
  for (const item of sharedCustom || []) {
    const norm = normalizeEmotionKey(item.key);
    if (!norm || seen.has(norm) || BASE_KEY_SET.has(norm) || SENSITIVE_KEY_SET.has(norm)) continue;
    seen.add(norm);
    out.push({
      key: norm,
      labelKo: item.labelKo || norm,
      tags: item.tags || `${norm} expression`,
    });
  }
  for (const [k, expr] of Object.entries(savedExpressions || {})) {
    const norm = normalizeEmotionKey(k);
    if (!norm || seen.has(norm) || BASE_KEY_SET.has(norm) || SENSITIVE_KEY_SET.has(norm)) continue;
    seen.add(norm);
    out.push({
      key: norm,
      labelKo: expr?.label || norm,
      tags: expr?.expressionTags || `${norm} expression`,
    });
  }
  return out;
}

export interface AssetBatchFailureItem {
  key: string;
  label: string;
  reason: string;
}

export function isRetryableAssetBatchError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof Error && err.name === 'AbortError') return false;
  const msg = err instanceof Error ? err.message : String(err);
  if (/인증에 실패|API 키|토큰|401|402|403|잔액이 부족|크레딧|모델이 설치|Lana를 먼저/i.test(msg)) {
    return false;
  }
  return /시간[이\s]*초과|timeout|timed out|네트워크|network|failed to fetch|fetch failed|연결|econn|etimedout|socket|502|503|504|지연|temporar/i.test(
    msg
  );
}

function waitInterruptibleMs(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal?.aborted);
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(ok);
    };
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(true), ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function runAssetBatchQueueWithRetry<TItem extends { key: string; label: string }>(options: {
  items: ReadonlyArray<TItem>;
  signal: AbortSignal;
  isUserAborted?: () => boolean;
  retryDelayMs?: number;
  maxRetries?: number;
  runItem: (item: TItem, index: number, attempt: number) => Promise<void>;
  onRetry?: (item: TItem, index: number, attempt: number, reason: string) => void;
  onItemSuccess?: (item: TItem, index: number) => void;
  onItemFailure?: (item: TItem, index: number, reason: string) => void;
}): Promise<{
  completedCount: number;
  failedItems: AssetBatchFailureItem[];
  aborted: boolean;
}> {
  const retryDelayMs = options.retryDelayMs ?? 1500;
  const maxRetries = options.maxRetries ?? 1;
  const failedItems: AssetBatchFailureItem[] = [];
  let completedCount = 0;
  let aborted = false;

  const checkUserAbort = () => Boolean(options.signal.aborted || options.isUserAborted?.());

  for (let i = 0; i < options.items.length; i += 1) {
    if (checkUserAbort()) {
      aborted = true;
      break;
    }
    const item = options.items[i];
    let attempt = 0;
    let succeeded = false;
    let lastReason = '생성에 실패했습니다.';

    while (attempt <= maxRetries) {
      if (checkUserAbort()) {
        aborted = true;
        break;
      }
      try {
        await options.runItem(item, i, attempt);
        succeeded = true;
        break;
      } catch (err) {
        if (checkUserAbort() || (err instanceof Error && err.name === 'AbortError')) {
          aborted = true;
          break;
        }
        lastReason = err instanceof Error && err.message ? err.message : String(err || '생성에 실패했습니다.');
        if (attempt < maxRetries && isRetryableAssetBatchError(err)) {
          attempt += 1;
          options.onRetry?.(item, i, attempt, lastReason);
          const waited = await waitInterruptibleMs(retryDelayMs, options.signal);
          if (!waited || checkUserAbort()) {
            aborted = true;
            break;
          }
          continue;
        }
        break;
      }
    }

    if (aborted) break;

    if (succeeded) {
      completedCount += 1;
      options.onItemSuccess?.(item, i);
    } else {
      failedItems.push({ key: item.key, label: item.label, reason: lastReason });
      options.onItemFailure?.(item, i, lastReason);
    }
  }

  return { completedCount, failedItems, aborted };
}
