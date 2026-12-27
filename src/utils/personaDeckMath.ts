import type { CharacterCard, EngineSettings } from '../types/studio';

/**
 * 확정된 페르소나 원형 세로 카드 덱(관람차 방식, 회전 0° 수직 유지) 황금 상수.
 */
export const DECK_MAX_CARD_WIDTH = 268;
export const DECK_VIEWPORT_WIDTH_RATIO = 0.68;
export const DECK_CARD_ASPECT_RATIO = 1.44;
export const DECK_BASE_SHIFT_X = -22;
export const DECK_ARC_CURVE = 70;
export const DECK_ARC_X_MULTIPLIER = 5.0;
export const DECK_ANGLE_MULTIPLIER = 0.72;
export const DECK_ANGLE_CLAMP = 1.42;
export const DECK_STEP_Y_RATIO = 0.62;
export const DECK_STEP_Y_MULTIPLIER = 1.48;
export const DECK_VISIBLE_OFFSET_LIMIT = 2.45;

export interface DeckCardDimensions {
  width: number;
  height: number;
  stepY: number;
}

export interface DeckCardTransformStyle {
  effOff: number;
  absOff: number;
  visible: boolean;
  angleRad: number;
  translateX: number;
  translateY: number;
  scale: number;
  blurPx: number;
  brightness: number;
  opacity: number;
  zIndex: number;
  transform: string;
  filter: string;
}

export type PersonaQuickFilter = 'all' | 'favorites' | 'expressions';

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * 활성 카드 크기 계산: width = min(268px, 68vw), 세로 비율 1 : 1.44 유지.
 * 높이가 극도로 낮은 화면에서는 1 : 1.44 비율을 유지한 채 안전하게 축소한다.
 */
export function computeDeckCardDimensions(
  viewportWidth: number,
  stageHeight?: number
): DeckCardDimensions {
  const safeW = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 390;
  let width = Math.min(DECK_MAX_CARD_WIDTH, safeW * DECK_VIEWPORT_WIDTH_RATIO);
  let height = width * DECK_CARD_ASPECT_RATIO;

  if (typeof stageHeight === 'number' && Number.isFinite(stageHeight) && stageHeight > 0) {
    const maxSafeHeight = stageHeight * 0.76;
    if (height > maxSafeHeight && maxSafeHeight >= 220) {
      height = maxSafeHeight;
      width = height / DECK_CARD_ASPECT_RATIO;
    }
  }

  return {
    width,
    height,
    stepY: height * DECK_STEP_Y_RATIO,
  };
}

/**
 * 무한 원형 순환(Circular Loop) 인덱스 정규화.
 */
export function normalizeCircularIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return ((index % count) + count) % count;
}

/**
 * 카드 인덱스와 현재 가상 위치 사이의 최단 원형 오프셋(-count/2 .. +count/2).
 */
export function computeCircularOffset(
  index: number,
  virtualPosition: number,
  count: number
): number {
  if (count <= 1) return 0;
  let diff = (index - virtualPosition) % count;
  if (diff > count / 2) diff -= count;
  if (diff < -count / 2) diff += count;
  return diff;
}

/**
 * 확정된 원형 궤도 수식 계산 (항상 회전 0° 수직 유지 — rotateX/Y/Z 절대 금지).
 *
 * - angleRad = clamp(effOff * 0.72, -1.42, 1.42)
 * - translateY = sin(angleRad) * (stepY * 1.48)
 * - translateX = -22 + (1 - cos(angleRad)) * (70 * 5.0)
 * - 중앙(0): scale 1.0, filter none, opacity 1.0
 * - ±1: scale 0.66, blur(4.5px) brightness(0.90), opacity 0.72
 * - ±2: scale 0.56, blur(8px) brightness(0.84), opacity 0.22
 */
export function computeDeckCardStyle(
  effOff: number,
  cardHeight: number
): DeckCardTransformStyle {
  const absOff = Math.abs(effOff);
  const stepY = cardHeight * DECK_STEP_Y_RATIO;
  const angleRad = clampNumber(effOff * DECK_ANGLE_MULTIPLIER, -DECK_ANGLE_CLAMP, DECK_ANGLE_CLAMP);
  const translateY = Math.sin(angleRad) * (stepY * DECK_STEP_Y_MULTIPLIER);
  const translateX = DECK_BASE_SHIFT_X + (1 - Math.cos(angleRad)) * (DECK_ARC_CURVE * DECK_ARC_X_MULTIPLIER);

  let scale: number;
  let blurPx: number;
  let brightness: number;
  let opacity: number;

  if (absOff <= 1) {
    scale = 1.0 - (1.0 - 0.66) * absOff;
    blurPx = 4.5 * absOff;
    brightness = 1.0 - 0.1 * absOff;
    opacity = 1.0 - (1.0 - 0.72) * absOff;
  } else if (absOff <= 2) {
    const t = absOff - 1;
    scale = 0.66 - (0.66 - 0.56) * t;
    blurPx = 4.5 + (8.0 - 4.5) * t;
    brightness = 0.9 - 0.06 * t;
    opacity = 0.72 - (0.72 - 0.22) * t;
  } else {
    const t = clampNumber((absOff - 2) / (DECK_VISIBLE_OFFSET_LIMIT - 2), 0, 1);
    scale = 0.56 - 0.06 * t;
    blurPx = 8.0 + 2.0 * t;
    brightness = 0.84 - 0.04 * t;
    opacity = 0.22 * (1 - t);
  }

  const visible = absOff <= DECK_VISIBLE_OFFSET_LIMIT && opacity > 0.005;
  const zIndex = Math.max(1, 30 - Math.round(absOff * 10));
  const transform = `translate3d(${translateX.toFixed(2)}px, ${translateY.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
  const filter =
    absOff < 0.02
      ? 'none'
      : `blur(${blurPx.toFixed(2)}px) brightness(${brightness.toFixed(2)})`;

  return {
    effOff,
    absOff,
    visible,
    angleRad,
    translateX,
    translateY,
    scale,
    blurPx,
    brightness,
    opacity,
    zIndex,
    transform,
    filter,
  };
}

/**
 * 캐릭터 표정 에셋 개수 계산 (독립 저장소 카운트와 메모리 맵 중 최댓값 사용).
 */
export function resolveCharacterExpressionCount(
  char: Pick<CharacterCard, 'id' | 'expressionImages'>,
  expressionCountsByChar?: Record<string, number>
): number {
  const fromMap = expressionCountsByChar?.[char.id] ?? 0;
  const fromCard = char.expressionImages ? Object.keys(char.expressionImages).length : 0;
  return Math.max(0, Math.floor(Math.max(fromMap, fromCard)));
}

/**
 * 캐릭터 카드에 표시할 연결된 보이스명(일상 한국어).
 */
export function resolveCharacterVoiceLabel(
  char: Pick<CharacterCard, 'voiceProfile'>,
  settings?: Pick<EngineSettings, 'voiceRouting'>
): string {
  const vp = char.voiceProfile;
  if (vp?.sampleLabel?.trim()) {
    return vp.sampleLabel.trim();
  }
  if (vp?.mode === 'cloned_voice' && (vp.voiceBankId || vp.localVoiceBlobId)) {
    return '맞춤 복제 목소리';
  }
  if (vp?.mode === 'preset_voice' && typeof vp.supertonicSpeakerId === 'number') {
    const spkNum = Math.max(0, Math.min(9, Math.round(vp.supertonicSpeakerId))) + 1;
    return `한국어 화자 ${spkNum}`;
  }
  if (vp?.mode === 'elevenlabs_direct' && vp.elevenLabsVoiceId?.trim()) {
    return '일레븐랩스 보이스';
  }
  const defaultSpeaker = settings?.voiceRouting?.supertonicSpeakerId;
  if (typeof defaultSpeaker === 'number' && Number.isFinite(defaultSpeaker)) {
    const spkNum = Math.max(0, Math.min(9, Math.round(defaultSpeaker))) + 1;
    return `기본 목소리 · 화자 ${spkNum}`;
  }
  return '기본 목소리';
}

/**
 * 캐릭터 한 줄 소개 추출 (subtitle -> description 순).
 */
export function resolveCharacterIntro(
  char: Pick<CharacterCard, 'subtitle' | 'description'>
): string {
  const sub = char.subtitle?.trim();
  if (sub) return sub;
  const desc = char.description?.trim().replace(/\s+/g, ' ');
  if (desc) return desc;
  return '탭하여 대화를 시작하거나 캐릭터를 관리해 보세요.';
}

/**
 * 바텀시트 실시간 검색 및 빠른 필터(`전체`, `즐겨찾기`, `표정 보유`).
 */
export function filterPersonaCharacters(params: {
  characters: CharacterCard[];
  query: string;
  filter: PersonaQuickFilter;
  favoriteIds: ReadonlySet<string>;
  expressionCountsByChar?: Record<string, number>;
  settings?: Pick<EngineSettings, 'voiceRouting'>;
}): CharacterCard[] {
  const { characters, query, filter, favoriteIds, expressionCountsByChar, settings } = params;
  const normalizedQuery = query.trim().toLowerCase().replace(/^#/, '');

  return characters.filter((char) => {
    if (filter === 'favorites' && !favoriteIds.has(char.id)) {
      return false;
    }
    if (
      filter === 'expressions' &&
      resolveCharacterExpressionCount(char, expressionCountsByChar) <= 0
    ) {
      return false;
    }
    if (!normalizedQuery) {
      return true;
    }

    const displayName = (char.nickname?.trim() || char.name || '').toLowerCase();
    const rawName = (char.name || '').toLowerCase();
    const subtitle = (char.subtitle || '').toLowerCase();
    const description = (char.description || '').toLowerCase();
    const voiceLabel = resolveCharacterVoiceLabel(char, settings).toLowerCase();
    const tags = Array.isArray(char.tags)
      ? char.tags.map((t) => String(t).toLowerCase().replace(/^#/, ''))
      : [];

    return (
      displayName.includes(normalizedQuery) ||
      rawName.includes(normalizedQuery) ||
      subtitle.includes(normalizedQuery) ||
      description.includes(normalizedQuery) ||
      voiceLabel.includes(normalizedQuery) ||
      tags.some((t) => t.includes(normalizedQuery))
    );
  });
}

/**
 * 우측 원형 인디케이터 레일 윈도우 인덱스 계산.
 */
export function computeIndicatorRailWindow(
  activeIndex: number,
  total: number,
  maxDots = 11
): number[] {
  if (total <= 0) return [];
  if (total <= maxDots) {
    return Array.from({ length: total }, (_, idx) => idx);
  }
  const half = Math.floor(maxDots / 2);
  let start = activeIndex - half;
  let end = activeIndex + half;
  if (start < 0) {
    end += -start;
    start = 0;
  }
  if (end >= total) {
    start = Math.max(0, start - (end - total + 1));
    end = total - 1;
  }
  const indices: number[] = [];
  for (let i = start; i <= end; i += 1) {
    indices.push(i);
  }
  return indices;
}
