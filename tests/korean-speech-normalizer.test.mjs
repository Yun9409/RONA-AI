import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeKoreanTextForLocalTts } from '../src/utils/koreanSpeechNormalizer.ts';

describe('한국어 로컬 TTS 발음 정규화기 (koreanSpeechNormalizer)', () => {
  it('숫자·단위·시각·금액·만 단위·약어·전화번호 테스트 문장을 자연스러운 한국어로 변환한다', () => {
    const sample =
      '오늘은 2026년 12월 27일, 오전 2시 35분이에요. 비타민C 500mg을 하루 2번, 3.5% 할인된 1만 2천 원에 샀어요. 구독자 1.2만 명 기념 PDF 파일은 010-1234-5678로 문의 주세요.';
    const out = normalizeKoreanTextForLocalTts(sample);

    assert.equal(out.includes('이시'), false, `잘못된 시각 발음("이시")이 남으면 안 됨: ${out}`);
    assert.equal(out.includes('오백엠쥐을'), false, `잘못된 단위 발음("오백엠쥐을")이 남으면 안 됨: ${out}`);
    assert.equal(out.includes('하루이번'), false, `잘못된 고유어 수량("하루이번")이 남으면 안 됨: ${out}`);
    assert.equal(/\d/.test(out), false, `아라비아 숫자가 남으면 안 됨: ${out}`);

    assert.ok(out.includes('이천이십육년 십이월 이십칠일'), `날짜 변환 확인: ${out}`);
    assert.ok(out.includes('오전 두 시 삼십오분이에요'), `시각 변환 확인: ${out}`);
    assert.ok(out.includes('비타민 씨 오백 밀리그램을'), `비타민C 및 mg+조사 확인: ${out}`);
    assert.ok(out.includes('하루 두 번'), `고유어 번 변환 확인: ${out}`);
    assert.ok(out.includes('삼 점 오 퍼센트'), `소수점 퍼센트 확인: ${out}`);
    assert.ok(out.includes('만 이천 원에'), `만 천 금액 확인: ${out}`);
    assert.ok(out.includes('만 이천 명'), `1.2만 명 확인: ${out}`);
    assert.ok(out.includes('피디에프 파일은'), `PDF 변환 확인: ${out}`);
    assert.ok(out.includes('공일공, 일이삼사, 오육칠팔로'), `전화번호+조사 변환 확인: ${out}`);
  });

  it('고유어 수사(1~4, 20살) 및 영문 약어 뒤 조사 받침 교정을 정확히 처리한다', () => {
    assert.equal(
      normalizeKoreanTextForLocalTts('1번 3개 4명 20살 12시'),
      '한 번 세 개 네 명 스무 살 열두 시'
    );
    assert.equal(
      normalizeKoreanTextForLocalTts('PDF을 AI은 TTS과 500ml를 2kg으로'),
      '피디에프를 에이아이는 티티에스와 오백 밀리리터를 이 킬로그램으로'
    );
  });

  it('고유어 수사 단위 뒤에 한국어 조사·접미가 붙어도 조사를 보존하며 고유어 관형사로 변환한다', () => {
    assert.equal(
      normalizeKoreanTextForLocalTts('오전 2시에 500mg을 먹었다.'),
      '오전 두 시에 오백 밀리그램을 먹었다.'
    );
    assert.equal(
      normalizeKoreanTextForLocalTts('3개를 2명만 2시부터 2시반까지'),
      '세 개를 두 명만 두 시부터 두 시반까지'
    );
    assert.equal(
      normalizeKoreanTextForLocalTts('2시간 동안 2시반에 3개짜리를'),
      '두 시간 동안 두 시반에 세 개짜리를'
    );
  });
});
