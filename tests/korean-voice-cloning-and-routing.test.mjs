import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import {
  DEFAULT_KOREAN_VOICE_TEST_SAMPLE,
  KoreanStreamingSentenceSplitter,
} from '@rona/core-ai';
import {
  conditionMono44kSamples,
  deleteLocalVoiceBlob,
  saveLocalVoiceBlob,
} from '../src/utils/elevenLabsAudioConditioner.ts';
import {
  clearElevenLabsVoicesCache,
  fetchElevenLabsAccountVoices,
} from '../src/utils/elevenLabsVoicesClient.ts';
import { isExternalCloudApiLlm } from '../src/utils/pcServerRouting.ts';
import {
  buildKoreanOptimalVoicePatch,
  buildPcAllInOneSettingsPatch,
} from '../src/utils/quickModelRouting.ts';
import {
  canUsePcAudioServerForStt,
  canUsePcAudioServerForTts,
  enqueueStreamingTtsSentence,
  isUnifiedSttAvailable,
  isUnifiedTtsAvailable,
  resetStreamingTtsQueue,
  resolveEffectiveSttRoute,
  resolveEffectiveTtsRoute,
  speakWithUnifiedTts,
} from '../src/utils/unifiedVoiceRouter.ts';
import { handleDomainExtensionRpc } from '../src/sdk/ronaDomainRpcHandlers.ts';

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
    assert.equal(optMob.voiceRouting?.ttsProvider, 'ondevice_qwen3_tts_clone');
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
    const presetTtsDecision = resolveEffectiveTtsRoute(
      cloudSettings,
      { id: 'c0', name: '아리아', voiceProfile: { mode: 'preset_voice' } },
      { isNativeAndroid: false }
    );
    // 비-Android 환경에서는 label/route가 pc_supertonic3_ko를 가리키더라도
    // allowPcNow(canUsePcAudioServerForTts)가 false이므로 실제 PC fetch가 0건으로 차단됨
    assert.equal(presetTtsDecision.route, 'pc_supertonic3_ko');

    // 명시적 cloned_voice 캐릭터(비-Android + PC 격리 + ElevenLabs 미설정):
    // 무단 기본 기계음 폴백을 막기 위해 route는 pc_qwen3_tts_clone을 유지하되 실행 시 오류를 던지고 PC fetch는 0건이어야 함
    const clonedTtsDecision = resolveEffectiveTtsRoute(
      cloudSettings,
      { id: 'c1', name: '아리아', voiceProfile: { mode: 'cloned_voice', voiceBankId: 'v_aria' } },
      { isNativeAndroid: false }
    );
    assert.equal(clonedTtsDecision.route, 'pc_qwen3_tts_clone');

    await assert.rejects(
      () =>
        speakWithUnifiedTts({
          itemId: 'cloud-isolation-preset-check',
          text: '안녕하세요, 테스트 발화입니다.',
          settings: cloudSettings,
          character: { id: 'c0', name: '아리아', voiceProfile: { mode: 'preset_voice' } },
        }),
      /사용 가능한 한국어 목소리가 준비되지 않았습니다/
    );

    await assert.rejects(() =>
      speakWithUnifiedTts({
        itemId: 'cloud-isolation-check',
        text: '안녕하세요, 테스트 발화입니다.',
        settings: cloudSettings,
        character: { id: 'c1', name: '아리아', voiceProfile: { mode: 'cloned_voice', voiceBankId: 'v_aria' } },
      })
    );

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
      'src/components/OtaSlotInstallCard.tsx',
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

  it('5) fetchElevenLabsAccountVoices가 /v2/voices 페이지네이션, 60초 캐시, /v1/voices 폴백 및 401/403 한국어 오류를 정확히 처리한다', async () => {
    clearElevenLabsVoicesCache();
    let callCount = 0;
    globalThis.fetch = async (url) => {
      callCount += 1;
      const u = String(url);
      if (u.includes('/v2/voices') && !u.includes('next_page_token')) {
        return new Response(
          JSON.stringify({
            voices: [
              { voice_id: 'pre_a', name: 'Adam', category: 'premade' },
              { voice_id: 'cust_b', name: '보라 클론', category: 'cloned', samples: [{ sample_id: 's1' }] },
            ],
            has_more: true,
            next_page_token: 'tok_page_2',
            total_count: 3,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.includes('next_page_token=tok_page_2')) {
        return new Response(
          JSON.stringify({
            voices: [{ voice_id: 'cust_a', name: '가람 생성', category: 'generated' }],
            has_more: false,
            total_count: 3,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    };

    const first = await fetchElevenLabsAccountVoices('sk_test_1');
    assert.equal(first.ok, true);
    assert.equal(first.cached, false);
    assert.equal(first.voices.length, 3);
    assert.equal(first.voices[0].voiceId, 'cust_a');
    assert.equal(first.voices[1].voiceId, 'cust_b');
    assert.equal(first.voices[1].sampleId, 's1');
    assert.equal(first.voices[2].isCustom, false);
    assert.equal(callCount, 2);

    // 60초 캐시 히트 검증
    const cached = await fetchElevenLabsAccountVoices('sk_test_1');
    assert.equal(cached.ok, true);
    assert.equal(cached.cached, true);
    assert.equal(callCount, 2);

    // /v2/voices 실패 시 /v1/voices?show_legacy=true 자동 폴백 검증
    clearElevenLabsVoicesCache();
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/v2/voices')) return new Response('unavailable', { status: 500 });
      if (u.includes('/v1/voices?show_legacy=true')) {
        return new Response(
          JSON.stringify({ voices: [{ voice_id: 'legacy_1', name: '레거시 보이스', category: 'cloned' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('err', { status: 404 });
    };
    const v1Fallback = await fetchElevenLabsAccountVoices('sk_test_v1');
    assert.equal(v1Fallback.ok, true);
    assert.equal(v1Fallback.voices[0].voiceId, 'legacy_1');

    // 401 인증 오류 시 명확한 한국어 오류 반환 (v1 폴백 금지)
    clearElevenLabsVoicesCache();
    let v1CalledOn401 = false;
    globalThis.fetch = async (url) => {
      if (String(url).includes('/v1/voices')) v1CalledOn401 = true;
      return new Response(JSON.stringify({ detail: { message: 'Invalid API key' } }), { status: 401 });
    };
    const authErr = await fetchElevenLabsAccountVoices('sk_bad');
    assert.equal(authErr.ok, false);
    assert.equal(v1CalledOn401, false);
    assert.ok((authErr.error || '').includes('인증'));
  });

  it('6) 기본 TTS 추락 방지: ElevenLabs 직접 합성 오류 throw, PC 미연결/로컬 블롭·전역 ID ElevenLabs 라우팅 및 미리듣기/따옴표 필터 분기 검증', async () => {
    const localId = 'lv_test_el_fallback';
    await saveLocalVoiceBlob({
      id: localId,
      name: '로컬 ElevenLabs 복제',
      fileName: 'ref.wav',
      promptText: '테스트',
      language: 'ko',
      durationSec: 4,
      sampleRate: 44100,
      wavBase64: '',
      waveformPeaks: [0.5],
      elevenLabsVoiceId: 'el_from_local_blob',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    try {
      // 6-1) PC 미연결·외부 격리 상태에서 cloned_voice + 로컬 블롭 elevenLabsVoiceId -> 기본 시스템 TTS가 아닌 elevenlabs_direct로 라우팅
      const cloudSettingsWithEl = {
        ...DEFAULT_ENGINE_SETTINGS,
        activeLlmRuntime: 'api',
        desktopLlmTarget: 'cloud_api',
        llmBaseUrl: 'https://openrouter.ai/api/v1',
        llmAccessToken: 'sk-or-test',
        pcServerBaseUrl: 'http://127.0.0.1:48720',
        voiceRouting: {
          ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
          enabled: true,
          ttsProvider: 'auto_korean_best',
          elevenLabsApiKey: 'el_key_ok',
          elevenLabsModelId: 'eleven_v4_turbo',
          quoteFilter: 'double',
        },
      };

      const elRequests = [];
      let browserSpeakCalls = 0;
      const origAudio = globalThis.Audio;
      const origCreateObjectUrl = URL.createObjectURL;
      const origRevokeObjectUrl = URL.revokeObjectURL;
      URL.createObjectURL = () => 'blob:mock-audio';
      URL.revokeObjectURL = () => {};
      globalThis.Audio = class {
        constructor() {
          this.onended = null;
          this.onerror = null;
        }
        pause() {}
        play() {
          setTimeout(() => this.onended?.(), 1);
          return Promise.resolve();
        }
      };
      globalThis.window.speechSynthesis.speak = (utter) => {
        browserSpeakCalls += 1;
        setTimeout(() => utter?.onend?.(), 1);
      };

      try {
        globalThis.fetch = async (url, init) => {
          const u = String(url);
          if (u.includes('127.0.0.1:48720')) {
            throw new Error('외부 클라우드 격리 위반!');
          }
          elRequests.push({ url: u, body: JSON.parse(String(init?.body || '{}')) });
          return new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { 'Content-Type': 'audio/mpeg' },
          });
        };

        // 실제 채팅 메시지: 큰따옴표 대사만 발화, 평문 서술문 침묵, eleven_v4_turbo 모델 유지 및 v4 규격 voice_settings 검증
        await speakWithUnifiedTts({
          itemId: 'msg-quote-1',
          text: '조용히 미소 지었다. "선생님, 반가워요!" \'속마음\'',
          settings: cloudSettingsWithEl,
          character: {
            id: 'c_blob',
            name: '하늘',
            voiceProfile: { mode: 'cloned_voice', localVoiceBlobId: localId },
          },
        });
        assert.equal(elRequests.length, 1);
        assert.ok(elRequests[0].url.includes('/v1/text-to-speech/el_from_local_blob'));
        assert.equal(elRequests[0].body.text, '[warmly] 선생님, 반가워요!');
        assert.equal(elRequests[0].body.model_id, 'eleven_v4_turbo');
        assert.equal(elRequests[0].body.voice_settings?.speed, undefined);
        assert.equal(elRequests[0].body.voice_settings?.style, undefined);
        assert.equal(browserSpeakCalls, 0);

        // audio tags 비활성 시 순수 대사만 전달됨을 함께 확인
        await speakWithUnifiedTts({
          itemId: 'msg-quote-no-tag',
          text: '조용히 미소 지었다. "선생님, 반가워요!" \'속마음\'',
          settings: { ...cloudSettingsWithEl, elevenLabsAudioTagsEnabled: false },
          character: {
            id: 'c_blob',
            name: '하늘',
            voiceProfile: { mode: 'cloned_voice', localVoiceBlobId: localId },
          },
        });
        assert.equal(elRequests.length, 2);
        assert.equal(elRequests[1].body.text, '선생님, 반가워요!');
        elRequests.pop();

        // 실제 채팅 메시지: 따옴표 없는 순수 서술문 -> 무음(호출 0회)
        await speakWithUnifiedTts({
          itemId: 'msg-plain-silent',
          text: '따옴표가 전혀 없는 서술문입니다.',
          settings: cloudSettingsWithEl,
          character: {
            id: 'c_blob',
            name: '하늘',
            voiceProfile: { mode: 'cloned_voice', localVoiceBlobId: localId },
          },
        });
        assert.equal(elRequests.length, 1);

        // 미리듣기(isPreviewSample: true): 따옴표 없는 숫자·단위 기본 문장도 무음되지 않고 정상 발화!
        await speakWithUnifiedTts({
          itemId: 'preview-numbers',
          text: DEFAULT_KOREAN_VOICE_TEST_SAMPLE,
          settings: cloudSettingsWithEl,
          character: {
            id: 'c_blob',
            name: '하늘',
            voiceProfile: { mode: 'cloned_voice', localVoiceBlobId: localId },
          },
          isPreviewSample: true,
        });
        assert.equal(elRequests.length, 2);
        assert.equal(elRequests[1].body.text, DEFAULT_KOREAN_VOICE_TEST_SAMPLE);

        // 스트리밍 분할기 + enqueueStreamingTtsSentence 연동 시 이미 추출된 대사가 이중 필터링으로 침묵되지 않음
        resetStreamingTtsQueue();
        const splitter = new KoreanStreamingSentenceSplitter({ readNarration: false, quoteFilter: 'double' });
        const streamReady = [
          ...splitter.pushDelta('조용히 다가왔다. "오늘 날씨 정말 좋죠?"'),
          ...splitter.flush(),
        ];
        assert.deepEqual(streamReady, ['오늘 날씨 정말 좋죠?']);
        for (const s of streamReady) {
          enqueueStreamingTtsSentence({
            itemId: 'stream-check',
            sentence: s,
            settings: cloudSettingsWithEl,
            character: {
              id: 'c_blob',
              name: '하늘',
              voiceProfile: { mode: 'cloned_voice', localVoiceBlobId: localId },
            },
          });
        }
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(elRequests.length, 3);
        assert.equal(elRequests[2].body.text, '오늘 날씨 정말 좋죠?');

        // 명시적 ElevenLabs 선택 시 API 422 실패 -> 기본 시스템/브라우저 TTS로 몰래 떨어지지 않고 즉시 에러 throw
        globalThis.fetch = async () =>
          new Response(JSON.stringify({ detail: { message: 'Voice limit reached' } }), { status: 422 });
        await assert.rejects(
          () =>
            speakWithUnifiedTts({
              itemId: 'el-explicit-fail',
              text: '"테스트 대사입니다."',
              settings: {
                ...cloudSettingsWithEl,
                voiceRouting: {
                  ...cloudSettingsWithEl.voiceRouting,
                  ttsProvider: 'elevenlabs_direct',
                  elevenLabsVoiceId: 'global_el_voice',
                },
              },
            }),
          /HTTP 422|Voice limit reached/
        );
        assert.equal(browserSpeakCalls, 0);

        // voice.previewSpeak RPC에서 캐릭터 미선택 + overrideProfile 전달 시 무시되지 않음
        let rpcVoiceUrl = '';
        globalThis.fetch = async (url) => {
          rpcVoiceUrl = String(url);
          return new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { 'Content-Type': 'audio/mpeg' },
          });
        };
        const rpcRes = await handleDomainExtensionRpc(
          'voice.previewSpeak',
          {
            text: DEFAULT_KOREAN_VOICE_TEST_SAMPLE,
            voiceProfile: {
              mode: 'elevenlabs_direct',
              elevenLabsVoiceId: 'override_voice_99',
              sampleLabel: '임시 보이스',
            },
          },
          {
            getSettings: () => cloudSettingsWithEl,
            getModels: () => [],
            getCharacters: () => [],
          }
        );
        assert.equal(rpcRes.handled, true);
        assert.ok(rpcVoiceUrl.includes('/v1/text-to-speech/override_voice_99'));
      } finally {
        globalThis.Audio = origAudio;
        URL.createObjectURL = origCreateObjectUrl;
        URL.revokeObjectURL = origRevokeObjectUrl;
      }
    } finally {
      await deleteLocalVoiceBlob(localId);
    }
  });
});
