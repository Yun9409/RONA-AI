import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DECK_ARC_CURVE,
  DECK_BASE_SHIFT_X,
  DECK_CARD_ASPECT_RATIO,
  DECK_MAX_CARD_WIDTH,
  computeCircularOffset,
  computeDeckCardDimensions,
  computeDeckCardStyle,
  computeIndicatorRailWindow,
  filterPersonaCharacters,
  normalizeCircularIndex,
  resolveCharacterExpressionCount,
  resolveCharacterVoiceLabel,
} from '../src/utils/personaDeckMath.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function makeChar(overrides = {}) {
  return {
    id: 'c1',
    spec: 'chara_card_v2',
    name: '아리아',
    subtitle: '별빛 아카이브의 안내자',
    creator: 'RONA',
    version: '1.0',
    avatar: '',
    description: '차분하고 따뜻한 안내자',
    personality: '',
    scenario: '',
    firstMessage: '',
    alternateGreetings: [],
    mesExample: '',
    systemPrompt: '',
    postHistoryInstructions: '',
    tags: ['판타지', '힐링'],
    lorebook: [],
    regexScripts: [],
    assets: [],
    responseLang: '한국어',
    auxStatusMode: 'off',
    ...overrides,
  };
}

describe('페르소나 원형 세로 카드 덱 · 모아보기 · 하단 검색 검증', () => {
  it('1) 활성 카드 크기(min(268px, 68vw), 1:1.44)와 원형 궤도 황금 수식이 정확하다', () => {
    const mobileDims = computeDeckCardDimensions(390, 720);
    assert.ok(Math.abs(mobileDims.width - 390 * 0.68) < 0.01);
    assert.ok(Math.abs(mobileDims.height - mobileDims.width * DECK_CARD_ASPECT_RATIO) < 0.01);

    const pcDims = computeDeckCardDimensions(1280, 820);
    assert.equal(pcDims.width, DECK_MAX_CARD_WIDTH);
    assert.ok(Math.abs(pcDims.height - 268 * 1.44) < 0.01);
    assert.ok(Math.abs(pcDims.stepY - pcDims.height * 0.62) < 0.01);

    // 중앙 활성 카드(0)
    const center = computeDeckCardStyle(0, pcDims.height);
    assert.equal(center.translateX, DECK_BASE_SHIFT_X);
    assert.equal(center.translateY, 0);
    assert.equal(center.scale, 1.0);
    assert.equal(center.opacity, 1.0);
    assert.equal(center.filter, 'none');
    assert.ok(center.transform.startsWith('translate3d('));
    assert.equal(/rotate/i.test(center.transform), false, '카드 회전(rotate)은 절대 금지입니다.');

    // ±1 인접 카드
    const next1 = computeDeckCardStyle(1, pcDims.height);
    const prev1 = computeDeckCardStyle(-1, pcDims.height);
    const expectedAngle1 = 0.72;
    const expectedY1 = Math.sin(expectedAngle1) * (pcDims.stepY * 1.48);
    const expectedX1 = -22 + (1 - Math.cos(expectedAngle1)) * (DECK_ARC_CURVE * 5.0);
    assert.ok(Math.abs(next1.translateY - expectedY1) < 0.01);
    assert.ok(Math.abs(prev1.translateY + expectedY1) < 0.01);
    assert.ok(Math.abs(next1.translateX - expectedX1) < 0.01);
    assert.ok(Math.abs(prev1.translateX - expectedX1) < 0.01);
    assert.ok(Math.abs(next1.scale - 0.66) < 0.001);
    assert.ok(Math.abs(next1.blurPx - 4.5) < 0.001);
    assert.ok(Math.abs(next1.brightness - 0.9) < 0.001);
    assert.ok(Math.abs(next1.opacity - 0.72) < 0.001);
    assert.equal(/rotate/i.test(next1.transform), false);

    // ±2 원거리 카드 (clamp 1.42)
    const far2 = computeDeckCardStyle(2, pcDims.height);
    const expectedAngle2 = 1.42;
    const expectedY2 = Math.sin(expectedAngle2) * (pcDims.stepY * 1.48);
    const expectedX2 = -22 + (1 - Math.cos(expectedAngle2)) * (DECK_ARC_CURVE * 5.0);
    assert.ok(Math.abs(far2.angleRad - 1.42) < 0.0001);
    assert.ok(Math.abs(far2.translateY - expectedY2) < 0.01);
    assert.ok(Math.abs(far2.translateX - expectedX2) < 0.01);
    assert.ok(Math.abs(far2.scale - 0.56) < 0.001);
    assert.ok(Math.abs(far2.blurPx - 8.0) < 0.001);
    assert.ok(Math.abs(far2.opacity - 0.22) < 0.001);
    assert.equal(/rotate/i.test(far2.transform), false);
  });

  it('2) 무한 원형 순환(마지막 -> 첫 번째) 오프셋과 인디케이터 레일 윈도우가 정확하다', () => {
    assert.equal(normalizeCircularIndex(5, 5), 0);
    assert.equal(normalizeCircularIndex(-1, 5), 4);
    assert.equal(computeCircularOffset(0, 4, 5), 1);
    assert.equal(computeCircularOffset(4, 0, 5), -1);
    assert.equal(computeCircularOffset(1, 0, 2), 1);
    assert.equal(computeCircularOffset(0, 0, 1), 0);

    assert.deepEqual(computeIndicatorRailWindow(2, 5, 11), [0, 1, 2, 3, 4]);
    const bigWindow = computeIndicatorRailWindow(10, 25, 11);
    assert.equal(bigWindow.length, 11);
    assert.equal(bigWindow[5], 10);
  });

  it('3) 표정 수, 보이스명, 하단 검색 및 빠른 필터(전체·즐겨찾기·표정 보유)가 정확히 동작한다', () => {
    const c1 = makeChar({
      id: 'aria',
      name: '아리아',
      subtitle: '밤하늘의 도서관 사서',
      tags: ['판타지', '도서관'],
      voiceProfile: { mode: 'cloned_voice', sampleLabel: '아리아 맑은 목소리' },
    });
    const c2 = makeChar({
      id: 'noah',
      name: '노아',
      subtitle: '냉철한 전략가',
      tags: ['SF', '아카데미'],
      voiceProfile: { mode: 'preset_voice', supertonicSpeakerId: 2 },
    });
    const c3 = makeChar({
      id: 'serah',
      name: '세라',
      subtitle: '따뜻한 카페 바리스타',
      tags: ['일상'],
    });
    const chars = [c1, c2, c3];
    const exprCounts = { aria: 20, noah: 0, serah: 6 };
    const favorites = new Set(['noah']);

    assert.equal(resolveCharacterExpressionCount(c1, exprCounts), 20);
    assert.equal(resolveCharacterExpressionCount(c2, exprCounts), 0);
    assert.equal(resolveCharacterVoiceLabel(c1), '아리아 맑은 목소리');
    assert.equal(resolveCharacterVoiceLabel(c2), '한국어 화자 3');
    assert.equal(resolveCharacterVoiceLabel(c3), '기본 목소리');

    assert.equal(
      filterPersonaCharacters({
        characters: chars,
        query: '',
        filter: 'all',
        favoriteIds: favorites,
        expressionCountsByChar: exprCounts,
      }).length,
      3
    );

    const favOnly = filterPersonaCharacters({
      characters: chars,
      query: '',
      filter: 'favorites',
      favoriteIds: favorites,
      expressionCountsByChar: exprCounts,
    });
    assert.deepEqual(
      favOnly.map((c) => c.id),
      ['noah']
    );

    const exprOnly = filterPersonaCharacters({
      characters: chars,
      query: '',
      filter: 'expressions',
      favoriteIds: favorites,
      expressionCountsByChar: exprCounts,
    });
    assert.deepEqual(
      exprOnly.map((c) => c.id),
      ['aria', 'serah']
    );

    const tagHit = filterPersonaCharacters({
      characters: chars,
      query: '#도서관',
      filter: 'all',
      favoriteIds: favorites,
      expressionCountsByChar: exprCounts,
    });
    assert.deepEqual(
      tagHit.map((c) => c.id),
      ['aria']
    );

    const introHit = filterPersonaCharacters({
      characters: chars,
      query: '바리스타',
      filter: 'all',
      favoriteIds: favorites,
      expressionCountsByChar: exprCounts,
    });
    assert.deepEqual(
      introHit.map((c) => c.id),
      ['serah']
    );
  });

  it('4) PersonasView UI 구조·무회전·반응형 모아보기·하단 검색 규격·금지어 배제를 충족한다', () => {
    const src = readFileSync(
      path.join(repoRoot, 'src', 'components', 'PersonasView.tsx'),
      'utf8'
    );

    // 회전 및 60fps 무한 루프 금지
    assert.equal(/rotate[XYZ]?\(/i.test(src), false, 'PersonasView에 카드 회전이 없어야 합니다.');
    assert.equal(src.includes('requestAnimationFrame'), false, '불필요한 60fps RAF 루프가 없어야 합니다.');

    // 뷰 전환 명확화: 카드 보기 ↔ 모아보기 (혼동되는 2열 토글 표기 금지)
    assert.ok(src.includes('카드 보기'));
    assert.ok(src.includes('모아보기'));
    assert.equal(src.includes('>2열<'), false);
    assert.ok(src.includes('grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'));
    assert.ok(src.includes('aspect-[2/3]'));

    // 카드 요소 및 빠른 액션 + 기존 CRUD 100% 유지
    for (const token of [
      '표정 {exprCount}컷',
      '기본 프로필',
      '대화 시작',
      '홈 대표 캐릭터로 설정',
      '공방에서 편집',
      '에셋 스튜디오 바로가기',
      '캐릭터 복제',
      '캐릭터 삭제',
      '새 캐릭터 직접 만들기',
      '캐릭터 카드 파일 가져오기',
      '내 프로필',
      '내 페르소나',
      'ProfileEditView',
      'min-h-[44px]',
      '즐겨찾기',
      '표정 보유',
      'personas-indicator-rail',
      'personas-search-fab',
    ]) {
      assert.ok(src.includes(token), `PersonasView.tsx에 '${token}' 요소가 포함되어야 합니다.`);
    }

    // 내부·개발 용어 및 금지 단어 절대 비노출
    const forbiddenRe = /무료|0크레딧|본체|내장|분리 모듈|백엔드|프론트엔드|백·프론트|\bOTA\b|카트리지|슬롯|훅/;
    for (const [idx, line] of src.split(/\r?\n/).entries()) {
      const trimmed = line.trim();
      if (
        trimmed.startsWith('//') ||
        trimmed.startsWith('*') ||
        trimmed.startsWith('{/*') ||
        trimmed.startsWith('import ')
      ) {
        continue;
      }
      assert.equal(
        forbiddenRe.test(trimmed),
        false,
        `PersonasView.tsx:${idx + 1} 에 금지 용어가 포함되어 있습니다: ${trimmed}`
      );
    }
  });
});
