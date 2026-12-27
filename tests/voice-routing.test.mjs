import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import { normalizeKoreanTextForLocalTts } from '../src/utils/koreanSpeechNormalizer.ts';
import {
  getEffectiveVoiceRouting,
  resolveEffectiveTtsRoute,
  runWithLookaheadPrefetch,
} from '../src/utils/unifiedVoiceRouter.ts';
import { splitTextWithProsodyPauses } from '../src/utils/voiceEmotionProsody.ts';

describe('음성 라우팅 전 경로 및 휴대폰 단독 ZONOS3-Mini 복제 검증', () => {
  it('getEffectiveVoiceRouting이 ondevice_zonos3_clone과 minStreamCharsBeforeTts를 보존한다', () => {
    const cfg = getEffectiveVoiceRouting({
      ...DEFAULT_ENGINE_SETTINGS,
      voiceRouting: {
        ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
        enabled: true,
        ttsProvider: 'ondevice_zonos3_clone',
        minStreamCharsBeforeTts: 42,
      },
    });
    assert.equal(cfg.ttsProvider, 'ondevice_zonos3_clone');
    assert.equal(cfg.minStreamCharsBeforeTts, 42);

    const defCfg = getEffectiveVoiceRouting(DEFAULT_ENGINE_SETTINGS);
    assert.equal(defCfg.minStreamCharsBeforeTts, 30);
  });

  it('PC 미연결 휴대폰 단독 환경에서 복제 보이스 장착 시 ondevice_zonos3_clone으로 즉시 라우팅한다', () => {
    const settings = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'llama_native',
      pcServerEnabled: false,
      pcServerBaseUrl: '',
      voiceRouting: {
        ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
        enabled: true,
        ttsProvider: 'auto_korean_best',
      },
    };
    const char = {
      id: 'char-1',
      name: '아리아',
      voiceProfile: {
        mode: 'cloned_voice',
        localVoiceBlobId: 'local-wav-1',
        sampleLabel: '아리아 샘플',
      },
    };
    const route = resolveEffectiveTtsRoute(settings, char, {
      isNativeAndroid: true,
      pcAudioStatus: null,
      zonosStatus: { available: true, binaryReady: true, installed: true, ready: true },
    });
    assert.equal(route.route, 'ondevice_zonos3_clone');
    assert.equal(route.usesPcServer, false);
    assert.match(route.label, /온디바이스 ZONOS3-Mini/);
  });

  it('PC 서버 연결 및 ZONOS3 가용 시 PC 복제 엔진(pc_zonos3_clone)을 우선 선택한다', () => {
    const settings = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'api',
      pcServerEnabled: true,
      pcServerLlmActive: true,
      pcServerBaseUrl: 'http://192.168.0.10:8787',
      voiceRouting: {
        ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
        enabled: true,
        ttsProvider: 'auto_korean_best',
      },
    };
    const char = {
      id: 'char-1',
      name: '아리아',
      voiceProfile: {
        mode: 'cloned_voice',
        voiceBankId: 'pc-voice-1',
        sampleLabel: '아리아 샘플',
      },
    };
    const route = resolveEffectiveTtsRoute(settings, char, {
      isNativeAndroid: true,
      pcAudioStatus: {
        ok: true,
        engines: { tts: { zonos3_clone: { available: true } } },
      },
      zonosStatus: { available: true, binaryReady: true, installed: true, ready: true },
    });
    assert.equal(route.route, 'pc_zonos3_clone');
    assert.equal(route.usesPcServer, true);
  });

  it('외부 클라우드 API 격리 모드에서는 auto_korean_best 복제 음성이 PC를 깨우지 않고 온디바이스 ZONOS3로 라우팅한다', () => {
    const settings = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'api',
      pcServerEnabled: true,
      pcServerLlmActive: false,
      pcServerBaseUrl: 'http://192.168.0.10:8787',
      llmBaseUrl: 'https://openrouter.ai/api/v1',
      voiceRouting: {
        ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
        enabled: true,
        ttsProvider: 'auto_korean_best',
      },
    };
    const char = {
      id: 'char-1',
      name: '아리아',
      voiceProfile: {
        mode: 'cloned_voice',
        localVoiceBlobId: 'local-wav-1',
        sampleLabel: '아리아 샘플',
      },
    };
    const route = resolveEffectiveTtsRoute(settings, char, {
      isNativeAndroid: true,
      pcAudioStatus: { ok: true, engines: { tts: { zonos3_clone: { available: true } } } },
      zonosStatus: { available: true, binaryReady: true, installed: true, ready: true },
    });
    assert.equal(route.route, 'ondevice_zonos3_clone');
    assert.equal(route.usesPcServer, false);
  });

  it('명시적으로 기기 내장/브라우저 합성을 선택하지 않으면 시스템 기계음(mlkit_system/browser_web_speech)으로 무단 폴백하지 않는다', () => {
    const modes = ['auto_korean_best', 'ondevice_supertonic3_ko', 'ondevice_zonos3_clone', 'elevenlabs_direct'];
    for (const ttsProvider of modes) {
      const route = resolveEffectiveTtsRoute(
        {
          ...DEFAULT_ENGINE_SETTINGS,
          pcServerEnabled: false,
          voiceRouting: {
            ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
            enabled: true,
            ttsProvider,
          },
        },
        null,
        {
          isNativeAndroid: true,
          pcAudioStatus: null,
          sherpaStatus: { ttsReady: false, sttReady: false, models: [] },
          zonosStatus: { available: true, binaryReady: true, installed: false, ready: false },
        }
      );
      assert.notEqual(route.route, 'mlkit_system', `${ttsProvider} must not fall back to mlkit_system`);
      assert.notEqual(route.route, 'browser_web_speech', `${ttsProvider} must not fall back to browser_web_speech`);
    }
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

    const longSentence = '오늘 우리가 아침부터 밤늦게까지 열심히 준비한 모든 발표가 정말 완벽하게 끝났어! 이제 다 같이 저녁 먹으러 갈까?';
    const longSplit = splitTextWithProsodyPauses(longSentence, {
      pauseScale: 1.0,
      splitOnPunctShift: true,
      minPunctShiftChars: 25,
    });
    assert.equal(longSplit.length, 2);
    assert.equal(longSplit[0].boundaryKind, 'punct_shift');
    assert.ok(longSplit[0].pauseAfterMs >= 200);
  });

  it('runWithLookaheadPrefetch가 재생 중 다음 세그먼트를 선행 합성하고 취소 시 즉시 Abort한다', async () => {
    const events = [];
    let releaseFirstPlay;
    const firstPlayGate = new Promise((res) => {
      releaseFirstPlay = res;
    });
    let secondSignal = null;
    let secondAborted = false;
    let cancelled = false;

    const task = runWithLookaheadPrefetch({
      items: ['seg-0', 'seg-1', 'seg-2'],
      isCancelled: () => cancelled,
      prefetch: async (item, idx, signal) => {
        events.push(`prefetch-start:${idx}`);
        if (idx === 1) {
          secondSignal = signal;
          signal.addEventListener('abort', () => {
            secondAborted = true;
            events.push('abort:1');
          });
          await new Promise((res) => setTimeout(res, 200));
        }
        return item;
      },
      play: async (_result, _item, idx) => {
        events.push(`play-start:${idx}`);
        if (idx === 0) {
          await new Promise((res) => setTimeout(res, 15));
          assert.ok(events.includes('prefetch-start:1'), '재생 중 다음 세그먼트 선행 합성이 시작되어야 함');
          cancelled = true;
          releaseFirstPlay();
          await firstPlayGate;
          return false;
        }
        return true;
      },
    });

    const keepGoing = await task;
    assert.equal(keepGoing, false);
    assert.ok(secondSignal && secondSignal.aborted && secondAborted, '취소 시 다음 세그먼트 AbortSignal이 즉시 중단되어야 함');
  });
});
