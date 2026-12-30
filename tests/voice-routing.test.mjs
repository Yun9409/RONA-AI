import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import { normalizeKoreanTextForLocalTts } from '../src/utils/koreanSpeechNormalizer.ts';
import {
  getEffectiveVoiceRouting,
  resolveEffectiveTtsRoute,
} from '../src/utils/unifiedVoiceRouter.ts';
import { splitTextWithProsodyPauses } from '../src/utils/voiceEmotionProsody.ts';

describe('기본 시스템 음성 라우팅 및 한국어 정규화 회귀 검증', () => {
  it('getEffectiveVoiceRouting이 mlkit_system/browser_web_speech와 minStreamCharsBeforeTts를 유지하고 제거된 보이스 스튜디오 제공자는 안전 폴백한다', () => {
    const sysCfg = getEffectiveVoiceRouting({
      ...DEFAULT_ENGINE_SETTINGS,
      voiceRouting: {
        ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
        enabled: true,
        ttsProvider: 'mlkit_system',
        minStreamCharsBeforeTts: 42,
      },
    });
    assert.equal(sysCfg.ttsProvider, 'mlkit_system');
    assert.equal(sysCfg.minStreamCharsBeforeTts, 42);

    const legacyCfg = getEffectiveVoiceRouting({
      ...DEFAULT_ENGINE_SETTINGS,
      voiceRouting: {
        ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
        enabled: true,
        ttsProvider: 'pc_zonos3_clone',
      },
    });
    assert.equal(legacyCfg.ttsProvider, 'auto_korean_best');

    const defCfg = getEffectiveVoiceRouting(DEFAULT_ENGINE_SETTINGS);
    assert.equal(defCfg.minStreamCharsBeforeTts, 30);
  });

  it('resolveEffectiveTtsRoute는 안드로이드에서 mlkit_system, 웹/데스크톱에서 browser_web_speech로 안전 라우팅한다', () => {
    const androidRoute = resolveEffectiveTtsRoute(DEFAULT_ENGINE_SETTINGS, null, {
      isNativeAndroid: true,
    });
    assert.equal(androidRoute.route, 'mlkit_system');
    assert.equal(androidRoute.usesPcServer, false);

    const webRoute = resolveEffectiveTtsRoute(DEFAULT_ENGINE_SETTINGS, null, {
      isNativeAndroid: false,
    });
    assert.equal(webRoute.route, 'browser_web_speech');
    assert.equal(webRoute.usesPcServer, false);
  });

  it('한국어 숫자·단위·전화번호 정규화기가 오발음 없이 자연어로 변환한다', () => {
    const out = normalizeKoreanTextForLocalTts(
      '오늘은 2026년 12월 27일, 오전 2시 35분이에요. 비타민C 500mg을 하루 2번, 3.5% 할인된 1만 2천 원에 샀어요. 구독자 1.2만 명 기념 PDF 파일은 010-1234-5678로 문의 주세요.'
    );
    assert.equal(out.includes('이시'), false);
    assert.equal(out.includes('오백엠쥐을'), false);
    assert.equal(out.includes('하루이번'), false);
    assert.ok(out.includes('두 시'));
    assert.ok(out.includes('밀리그램을'));
    assert.ok(out.includes('두 번'));
  });

  it('splitTextWithProsodyPauses는 기본값에서 !/? 강제 분할을 끄고, opt-in 시 짧은 절을 병합한다', () => {
    const defaultSegs = splitTextWithProsodyPauses('와! 정말 대단해! 계속 가자?', { pauseScale: 1.0 });
    assert.equal(defaultSegs.length, 1);
    assert.equal(defaultSegs[0].pauseAfterMs, 0);

    const shortMerged = splitTextWithProsodyPauses('와! 정말 대단해! 계속 가자?', {
      pauseScale: 1.0,
      splitOnPunctShift: true,
      minPunctShiftChars: 25,
    });
    assert.equal(shortMerged.length, 1);
  });
});
