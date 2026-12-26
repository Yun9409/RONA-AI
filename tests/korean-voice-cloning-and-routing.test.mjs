import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import { conditionMono44kSamples } from '../src/utils/elevenLabsAudioConditioner.ts';
import { isExternalCloudApiLlm } from '../src/utils/pcServerRouting.ts';
import {
  buildKoreanOptimalVoicePatch,
  buildPcAllInOneSettingsPatch,
} from '../src/utils/quickModelRouting.ts';
import {
  canUsePcAudioServerForStt,
  canUsePcAudioServerForTts,
  isUnifiedSttAvailable,
  isUnifiedTtsAvailable,
  resolveEffectiveSttRoute,
  resolveEffectiveTtsRoute,
  speakWithUnifiedTts,
} from '../src/utils/unifiedVoiceRouter.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

function makeTone44k(durationSec, freqHz = 440, amp = 0.3) {
  const sr = 44100;
  const len = Math.round(sr * durationSec);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = Math.sin((2 * Math.PI * freqHz * i) / sr) * amp;
  }
  return out;
}

describe('Stage 3: ML Kit 독립형 한국어 통합 음성 라우터 · 클로닝 분기 · 외부 API 격리 · UI 라벨 검증', () => {
  const origWindow = globalThis.window;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.window = {
      dispatchEvent: () => true,
      speechSynthesis: {
        cancel: () => {},
        getVoices: () => [{ lang: 'ko-KR', name: 'Korean' }],
        speak: (utter) => {
          setTimeout(() => utter?.onend?.(), 1);
        },
      },
    };
    globalThis.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
        this.lang = '';
        this.rate = 1;
        this.pitch = 1;
      }
    };
  });

  afterEach(() => {
    globalThis.window = origWindow;
    globalThis.fetch = origFetch;
  });

  it('1) 보조 모델(mlKitGenAi.enabled === false) 완전 OFF 상태에서도 STT/TTS가 독립 활성화되어 PC·온디바이스 한국어 엔진으로 정상 라우팅된다', () => {
    const mlKitOffPcSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: true,
      pcServerLlmActive: true,
      pcServerBaseUrl: 'http://192.168.0.50:48720',
      activeLlmRuntime: 'api',
      desktopLlmTarget: 'pc_cuda',
      mlKitGenAi: {
        ...DEFAULT_ENGINE_SETTINGS.mlKitGenAi,
        enabled: false,
      },
    };

    assert.equal(isUnifiedSttAvailable(mlKitOffPcSettings), true);
    assert.equal(isUnifiedTtsAvailable(mlKitOffPcSettings), true);

    const pcAudioReady = {
      ok: true,
      stt: { provider: 'qwen3_asr_local', available: true, binaryPath: '/bin', modelPath: '/m', fallback: null, message: '' },
      tts: { provider: 'zonos3_clone', available: true, engine: 'zonos3_server', binaryPath: '/bin', voice: '', fallback: null, message: '' },
      engines: {
        stt: { qwen3_asr_local: { available: true, binaryPath: '/bin', modelPath: '/m' } },
        tts: {
          zonos3_clone: { available: true, binaryPath: '/bin', modelPath: '/m' },
          supertonic3_ko: { available: true, binaryPath: '/bin', modelPath: '/m' },
        },
      },
    };

    const sttPc = resolveEffectiveSttRoute(mlKitOffPcSettings, {
      isNativeAndroid: false,
      pcAudioStatus: pcAudioReady,
    });
    assert.equal(sttPc.route, 'pc_qwen3_asr');
    assert.equal(sttPc.usesPcServer, true);

    // 모바일 단독 + ML Kit OFF -> 안드로이드 온디바이스 Sherpa 한국어 엔진 단독 동작
    const mlKitOffMobileSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: false,
      pcServerLlmActive: false,
      pcServerBaseUrl: '',
      activeLlmRuntime: 'llama_native',
      mlKitGenAi: {
        ...DEFAULT_ENGINE_SETTINGS.mlKitGenAi,
        enabled: false,
      },
    };
    const sherpaReady = {
      ok: true,
      modelsRoot: '/vault/voice_models',
      sttRunning: false,
      ttsRunning: false,
      sttReady: true,
      ttsReady: true,
      vadReady: true,
      recommendedSttModel: 'zipformer-ko',
      recommendedTtsModel: 'supertonic-3-ko',
      models: [],
    };
    const sttMobile = resolveEffectiveSttRoute(mlKitOffMobileSettings, {
      isNativeAndroid: true,
      sherpaStatus: sherpaReady,
    });
    assert.equal(sttMobile.route, 'ondevice_sherpa_zipformer_ko');
    assert.equal(sttMobile.usesPcServer, false);

    const ttsMobile = resolveEffectiveTtsRoute(mlKitOffMobileSettings, null, {
      isNativeAndroid: true,
      sherpaStatus: sherpaReady,
    });
    assert.equal(ttsMobile.route, 'ondevice_supertonic3_ko');
    assert.equal(ttsMobile.usesPcServer, false);

    // PC 메인 올인원 프리셋 적용 시에도 mlKitGenAi=false, voiceRouting.enabled=true 유지
    const allInOne = buildPcAllInOneSettingsPatch({
      ...mlKitOffPcSettings,
      mlKitGenAi: { ...DEFAULT_ENGINE_SETTINGS.mlKitGenAi, enabled: true },
    });
    assert.equal(allInOne.patch.mlKitGenAi?.enabled, false);
    assert.equal(allInOne.patch.voiceRouting?.enabled, true);

    // 한국어 음성 최적 세팅 프리셋 분기 확인
    const optPc = buildKoreanOptimalVoicePatch(mlKitOffPcSettings);
    assert.equal(optPc.voiceRouting?.sttProvider, 'pc_qwen3_asr');
    const optMob = buildKoreanOptimalVoicePatch(mlKitOffMobileSettings);
    assert.equal(optMob.voiceRouting?.sttProvider, 'ondevice_sherpa_zipformer_ko');
    assert.equal(optMob.voiceRouting?.ttsProvider, 'ondevice_supertonic3_ko');
  });

  it('2) 외부 클라우드 API(isExternalCloudApiLlm === true) 활성 시 auto_korean_best가 127.0.0.1:48720으로 단 1건의 요청도 보내지 않는다', async () => {
    const cloudSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'api',
      pcServerEnabled: true,
      pcServerLlmActive: false,
      pcServerBaseUrl: 'http://127.0.0.1:48720',
      desktopLlmTarget: 'cloud_api',
      llmBaseUrl: 'https://openrouter.ai/api/v1',
      llmModelName: 'google/gemini-4-neon',
      llmAccessToken: 'sk-or-test',
      voiceRouting: {
        ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
        enabled: true,
        sttProvider: 'auto_korean_best',
        ttsProvider: 'auto_korean_best',
      },
    };

    assert.equal(isExternalCloudApiLlm(cloudSettings), true);
    assert.equal(canUsePcAudioServerForStt(cloudSettings, 'auto_korean_best'), false);
    assert.equal(canUsePcAudioServerForTts(cloudSettings, 'auto_korean_best'), false);

    const fetchedUrls = [];
    globalThis.fetch = async (url) => {
      fetchedUrls.push(String(url));
      throw new Error(`외부 클라우드 API 격리 위반 fetch 호출: ${url}`);
    };

    const sttDecision = resolveEffectiveSttRoute(cloudSettings, { isNativeAndroid: false });
    assert.equal(sttDecision.usesPcServer, false);
    const ttsDecision = resolveEffectiveTtsRoute(
      cloudSettings,
      { id: 'c1', name: '아리아', voiceProfile: { mode: 'cloned_voice', voiceBankId: 'v_aria' } },
      { isNativeAndroid: false }
    );
    assert.equal(ttsDecision.usesPcServer, false);

    await speakWithUnifiedTts({
      itemId: 'cloud-isolation-check',
      text: '안녕하세요, 테스트 발화입니다.',
      settings: cloudSettings,
      character: { id: 'c1', name: '아리아', voiceProfile: { mode: 'cloned_voice', voiceBankId: 'v_aria' } },
    });

    assert.equal(fetchedUrls.length, 0, `로컬 PC 서버로 요청이 누출됨: ${JSON.stringify(fetchedUrls)}`);
  });

  it('3) 캐릭터에 ElevenLabs 클론 보이스(voiceBankId)가 있으면 pc_zonos3_clone, 없으면 pc_supertonic3_ko / ondevice_supertonic3_ko로 정확히 분기된다', () => {
    const pcActiveSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: true,
      pcServerLlmActive: true,
      pcServerBaseUrl: 'http://192.168.0.20:48720',
      activeLlmRuntime: 'api',
      desktopLlmTarget: 'pc_cuda',
    };
    const pcStatus = {
      ok: true,
      stt: { provider: 'qwen3_asr_local', available: true, binaryPath: '', modelPath: '', fallback: null, message: '' },
      tts: { provider: 'zonos3_clone', available: true, engine: 'zonos3_server', binaryPath: '', voice: '', fallback: null, message: '' },
      engines: {
        stt: { qwen3_asr_local: { available: true, binaryPath: '', modelPath: '' } },
        tts: {
          zonos3_clone: { available: true, binaryPath: '', modelPath: '' },
          supertonic3_ko: { available: true, binaryPath: '', modelPath: '' },
        },
      },
    };

    const charWithClone = {
      id: 'char-cloned',
      name: '세리나',
      voiceProfile: { mode: 'cloned_voice', voiceBankId: 'v_serina_ko' },
    };
    const charWithoutClone = {
      id: 'char-preset',
      name: '아리아',
      voiceProfile: { mode: 'preset_voice', supertonicSpeakerId: 3 },
    };

    const clonedRoute = resolveEffectiveTtsRoute(pcActiveSettings, charWithClone, {
      isNativeAndroid: false,
      pcAudioStatus: pcStatus,
    });
    assert.equal(clonedRoute.route, 'pc_zonos3_clone');
    assert.equal(clonedRoute.pcProvider, 'zonos3_clone');
    assert.equal(clonedRoute.voiceBankId, 'v_serina_ko');

    const presetPcRoute = resolveEffectiveTtsRoute(pcActiveSettings, charWithoutClone, {
      isNativeAndroid: false,
      pcAudioStatus: pcStatus,
    });
    assert.equal(presetPcRoute.route, 'pc_supertonic3_ko');
    assert.equal(presetPcRoute.pcProvider, 'supertonic3_ko');
    assert.equal(presetPcRoute.supertonicSpeakerId, 3);

    // 모바일 단독 환경에서 보이스 파일 미지정 시 ondevice_supertonic3_ko 분기
    const mobileOnlySettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: false,
      pcServerLlmActive: false,
      pcServerBaseUrl: '',
      activeLlmRuntime: 'llama_native',
    };
    const mobilePresetRoute = resolveEffectiveTtsRoute(mobileOnlySettings, charWithoutClone, {
      isNativeAndroid: true,
      sherpaStatus: {
        ok: true,
        modelsRoot: '',
        sttRunning: false,
        ttsRunning: false,
        sttReady: true,
        ttsReady: true,
        vadReady: true,
        recommendedSttModel: 'zipformer-ko',
        recommendedTtsModel: 'supertonic-3-ko',
        models: [],
      },
    });
    assert.equal(mobilePresetRoute.route, 'ondevice_supertonic3_ko');
    assert.equal(mobilePresetRoute.supertonicSpeakerId, 3);

    // 클라이언트 무설치 오디오 컨디셔너 정규화(-3 dBFS 이하 피크, 44.1kHz, 파형 피크) 검증
    const cond = conditionMono44kSamples(makeTone44k(2.0, 440, 0.95), 2.0);
    assert.equal(cond.sampleRate, 44100);
    assert.ok(cond.peakLinear <= 0.7085);
    assert.ok(cond.waveformPeaks.length > 0);
  });

  it('4) 신규·수정 UI 컴포넌트에 불필요한 괄호 개발자 라벨이 노출되지 않는다', () => {
    const files = [
      'src/components/CharacterVoiceBankPanel.tsx',
      'src/components/QuickModelRoutingSheet.tsx',
      'src/components/MlKitAssistWidgets.tsx',
      'src/components/MobileNodeSettingsCard.tsx',
      'src/components/VoiceModelInstallCard.tsx',
    ];
    const forbiddenLabels = [
      '(ML Kit)',
      '(HTP0)',
      '(베타)',
      '(선택)',
      '(STT)',
      '(TTS)',
      '(SAPI)',
      '(Web Speech API)',
      'ML Kit 온디바이스 음성으로 듣기',
    ];
    for (const rel of files) {
      const text = readFileSync(path.join(repoRoot, rel), 'utf8');
      for (const bad of forbiddenLabels) {
        assert.equal(
          text.includes(bad),
          false,
          `${rel}에 금지된 개발자 라벨(${bad})이 포함되어 있습니다.`
        );
      }
    }
  });
});
