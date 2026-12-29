import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import { handleDomainExtensionRpc } from '../src/sdk/ronaDomainRpcHandlers.ts';
import {
  getEffectiveVoiceRouting,
  resolveEffectiveTtsRoute,
} from '../src/utils/unifiedVoiceRouter.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(repoRoot, '..');

function readNorm(absPath) {
  return fs.readFileSync(absPath, 'utf8').replace(/\r\n/g, '\n');
}

describe('Patch 384 (Batch 9): Mobile-First On-Device Qwen3-TTS, Slim Mobile List & Compact Voice Create UI', () => {
  it('1) ondevice_qwen3_tts_clone 라우팅: PC 연결·준비 시 PC 우선 가속, PC 미연결·오프라인 시 안드로이드 온디바이스 Qwen3-TTS 자동 분기', () => {
    const preserved = getEffectiveVoiceRouting({
      ...DEFAULT_ENGINE_SETTINGS,
      voiceRouting: {
        ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
        ttsProvider: 'ondevice_qwen3_tts_clone',
      },
    });
    assert.equal(preserved.ttsProvider, 'ondevice_qwen3_tts_clone');

    const clonedChar = {
      id: 'char-qwen3-mobile',
      name: '아로나',
      voiceProfile: {
        mode: 'cloned_voice',
        localVoiceBlobId: 'local-wav-arona',
        voiceBankId: 'pc-wav-arona',
        sampleLabel: '아로나 목소리',
      },
    };

    const qwen3Ready = {
      available: true,
      binaryReady: true,
      baseInstalled: true,
      base06bInstalled: true,
      base17bInstalled: false,
      voiceDesignInstalled: true,
      customVoiceInstalled: true,
      ready: true,
    };

    // PC 연결 + PC Qwen3-TTS 준비됨 -> PC 우선 가속
    const pcSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: true,
      pcServerLlmActive: true,
      pcServerBaseUrl: 'http://127.0.0.1:48720',
      activeLlmRuntime: 'api',
      desktopLlmTarget: 'pc_cuda',
    };
    const pcRoute = resolveEffectiveTtsRoute(pcSettings, clonedChar, {
      isNativeAndroid: true,
      pcAudioStatus: {
        ok: true,
        stt: { provider: 'qwen3_asr_local', available: true, binaryPath: '', modelPath: '', fallback: null, message: '' },
        tts: { provider: 'qwen3_tts_clone', available: true, engine: 'qwen3_tts_server', binaryPath: '', voice: '', fallback: null, message: '' },
        engines: {
          stt: { qwen3_asr_local: { available: true, binaryPath: '', modelPath: '' } },
          tts: { qwen3_tts_clone: { available: true, binaryPath: '', modelPath: '' } },
        },
      },
      qwen3TtsStatus: qwen3Ready,
    });
    assert.equal(pcRoute.route, 'pc_qwen3_tts_clone');
    assert.equal(pcRoute.usesPcServer, true);

    // PC 미연결 안드로이드 단독 -> ondevice_qwen3_tts_clone 자동 분기 (ZONOS3가 있어도 Qwen3-TTS 우선)
    const offlineAndroidSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: false,
      pcServerLlmActive: false,
      pcServerBaseUrl: '',
      activeLlmRuntime: 'llama_native',
    };
    const mobileCloneRoute = resolveEffectiveTtsRoute(offlineAndroidSettings, clonedChar, {
      isNativeAndroid: true,
      pcAudioStatus: null,
      qwen3TtsStatus: qwen3Ready,
      zonosStatus: { available: true, binaryReady: true, installed: true, ready: true },
    });
    assert.equal(mobileCloneRoute.route, 'ondevice_qwen3_tts_clone');
    assert.equal(mobileCloneRoute.usesPcServer, false);

    // PC 미연결 안드로이드 단독 커스텀 보이스 캐릭터 -> ondevice_qwen3_tts_clone 자동 분기
    const customChar = {
      id: 'char-custom-mobile',
      name: '소희',
      voiceProfile: {
        mode: 'custom_voice',
        customVoiceSpeaker: 'Sohee',
        customVoiceInstruction: '따뜻하고 부드럽게 말해줘',
      },
    };
    const mobileCustomRoute = resolveEffectiveTtsRoute(offlineAndroidSettings, customChar, {
      isNativeAndroid: true,
      pcAudioStatus: null,
      qwen3TtsStatus: qwen3Ready,
    });
    assert.equal(mobileCustomRoute.route, 'ondevice_qwen3_tts_clone');
    assert.equal(mobileCustomRoute.usesPcServer, false);
    assert.equal(mobileCustomRoute.customVoiceSpeaker, 'Sohee');
    assert.equal(mobileCustomRoute.customVoiceInstruction, '따뜻하고 부드럽게 말해줘');
  });

  it('2) PC 미연결 시 voice.designVoice 및 voice.synthesizeCustomVoice RPC가 안드로이드 온디바이스 Qwen3-TTS로 자동 실행된다', async () => {
    const offlineSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: false,
      pcServerLlmActive: false,
      pcServerBaseUrl: '',
      activeLlmRuntime: 'llama_native',
    };

    const calls = [];
    const deps = {
      getSettings: () => offlineSettings,
      getModels: () => [],
      getCharacters: () => [],
      isNativeAndroidOverride: true,
      onDeviceQwen3VoiceOverride: {
        designVoice: async (opts) => {
          calls.push({ kind: 'designVoice', opts });
          return {
            ok: true,
            audioBase64: 'UklGRiQAAABXQVZFZm10IBAAAAABAAEA',
            mimeType: 'audio/wav',
            durationSec: 2.1,
            sampleRate: 24000,
          };
        },
        synthesizeCustomVoice: async (opts) => {
          calls.push({ kind: 'synthesizeCustomVoice', opts });
          return {
            ok: true,
            speaker: opts.speaker,
            audioBase64: 'UklGRiQAAABXQVZFZm10IBAAAAABAAEA',
            mimeType: 'audio/wav',
            durationSec: 1.8,
            sampleRate: 24000,
          };
        },
      },
    };

    const designRes = await handleDomainExtensionRpc(
      'voice.designVoice',
      { description: '따뜻하고 차분한 여성 목소리', text: '안녕하세요, 반가워요.', speed: 1.05, language: 'ko' },
      deps
    );
    assert.equal(designRes.handled, true);
    assert.equal(designRes.result.ok, true);
    assert.equal(designRes.result.sampleRate, 24000);
    assert.equal(calls[0]?.kind, 'designVoice');
    assert.equal(calls[0]?.opts?.description, '따뜻하고 차분한 여성 목소리');

    const customRes = await handleDomainExtensionRpc(
      'voice.synthesizeCustomVoice',
      { speaker: 'Sohee', instruction: '다정하게 말해 주세요', text: '오늘도 좋은 하루 보내세요.', speed: 1.0, language: 'ko' },
      deps
    );
    assert.equal(customRes.handled, true);
    assert.equal(customRes.result.ok, true);
    assert.equal(customRes.result.speaker, 'Sohee');
    assert.equal(calls[1]?.kind, 'synthesizeCustomVoice');
    assert.equal(calls[1]?.opts?.speaker, 'Sohee');
  });

  it('3) 안드로이드 ARM64 audio.cpp v0.9.9 빌드·캐시·16KB 검증과 독립 KoraQwen3TtsPlugin이 일관되게 구성된다', () => {
    const buildScript = readNorm(path.join(repoRoot, 'scripts/build-audiocpp-qwen3-android.sh'));
    assert.match(buildScript, /0xShug0\/audio\.cpp/);
    assert.match(buildScript, /v0\.9\.9/);
    assert.match(buildScript, /-DANDROID_ABI=arm64-v8a/);
    assert.match(buildScript, /-DAUDIOCPP_MODELS=qwen3_tts/);
    assert.match(buildScript, /max-page-size=16384/);
    assert.match(buildScript, /libaudiocpp_cli\.so/);

    const workflow = readNorm(path.join(repoRoot, '.github/workflows/build-android-apk.yml'));
    assert.match(workflow, /audiocpp-qwen3/);
    assert.match(workflow, /build-audiocpp-qwen3-android\.sh/);
    assert.match(workflow, /libaudiocpp_cli\.so/);
    assert.match(workflow, /"lib\/arm64-v8a\/libaudiocpp_cli\.so"/);

    const engineKt = readNorm(path.join(repoRoot, 'android/app/src/main/java/com/korastudio/app/KoraQwen3TtsEngine.kt'));
    assert.match(engineKt, /libaudiocpp_cli\.so/);
    assert.match(engineKt, /"models\/audio"/);
    assert.match(engineKt, /qwen3-tts-12hz-0\.6b-base-q8_0\.gguf/);
    assert.match(engineKt, /qwen3-tts-12hz-1\.7b-base-q8_0_v2\.gguf/);
    assert.match(engineKt, /qwen3-tts-12hz-1\.7b-voicedesign-q8_0\.gguf/);
    assert.match(engineKt, /qwen3-tts-12hz-1\.7b-customvoice-q8_0\.gguf/);
    for (const sp of ['Sohee', 'Serena', 'Vivian', 'Ryan', 'Aiden', 'Ono_Anna', 'Dylan', 'Eric', 'Uncle_Fu']) {
      assert.ok(engineKt.includes(`"${sp}"`), `Missing speaker ${sp} in KoraQwen3TtsEngine.kt`);
    }

    const pluginKt = readNorm(path.join(repoRoot, 'android/app/src/main/java/com/korastudio/app/KoraQwen3TtsPlugin.kt'));
    assert.match(pluginKt, /@CapacitorPlugin\(name = "KoraQwen3Tts"\)/);
    assert.match(pluginKt, /fun synthesizeClone\(/);
    assert.match(pluginKt, /fun designVoice\(/);
    assert.match(pluginKt, /fun synthesizeCustomVoice\(/);

    const mainAct = readNorm(path.join(repoRoot, 'android/app/src/main/java/com/korastudio/app/MainActivity.java'));
    assert.match(mainAct, /registerPlugin\(KoraQwen3TtsPlugin\.class\)/);

    const quickSheet = readNorm(path.join(repoRoot, 'src/components/QuickModelRoutingSheet.tsx'));
    assert.ok(quickSheet.includes('value="ondevice_qwen3_tts_clone"'));
  });

  it('4) rona-mod-voice-studio v1.8.7 모바일 핵심 2종 필터링, 기본 한국어 목소리 제거, 보이스 제작 모바일 단독 및 컴팩트 여백 검증', () => {
    const appPath = path.join(workspaceRoot, 'rona-mod-voice-studio/src/App.tsx');
    const src = readNorm(appPath);

    // 모바일 카드 구간 추출
    const mobileCardStart = src.indexOf('data-testid="voice-studio-device-env-card"');
    const pcCardStart = src.indexOf('data-testid="voice-studio-pc-env-card"');
    assert.ok(mobileCardStart > 0 && pcCardStart > mobileCardStart);
    const mobileCardSrc = src.slice(mobileCardStart, pcCardStart);

    // 핵심 2종만 표시 + 하단 상태 바 PC 통일
    assert.ok(src.includes("name: 'Qwen3-TTS 보이스 클로닝'"));
    assert.ok(src.includes("name: 'Qwen3-ASR 0.6B 한국어 음성 인식'"));
    assert.ok(mobileCardSrc.includes('mobileCoreModels.map'));
    assert.ok(mobileCardSrc.includes('필수 실행 엔진 자동 관리됨 · 목록 숨김'));
    assert.ok(mobileCardSrc.includes('준비됨'));
    for (const hiddenLabel of ['ZONOS3-Mini', 'Supertonic-3', 'Zipformer', 'SenseVoice', 'Silero']) {
      assert.equal(mobileCardSrc.includes(hiddenLabel), false, `Mobile card must hide ${hiddenLabel}`);
    }

    // 하단 기본 한국어 목소리 10종 접이식 섹션 제거 확인
    assert.equal(src.includes('별도 파일 없이 바로 쓰는 기본 한국어 목소리 10종'), false);
    assert.equal(src.includes('SPEAKER_OPTIONS'), false);
    assert.equal(src.includes('basicSpeakersOpen'), false);

    // 보이스 제작 탭 모바일 단독 + 컴팩트 간격 확인
    const createStart = src.indexOf('id="panel-voice_create"');
    const extStart = src.indexOf('id="panel-external"');
    assert.ok(createStart > 0 && extStart > createStart);
    const createSrc = src.slice(createStart, extStart);

    assert.match(createSrc, /p-2\.5 sm:p-3/);
    assert.match(createSrc, /gap-2/);
    assert.match(createSrc, /p-3\.5 sm:p-4/);
    assert.match(createSrc, /gap-3 sm:gap-4/);
    assert.match(createSrc, /space-y-2\.5 sm:space-y-3\.5/);
    assert.match(createSrc, /id="voice-design-description"[\s\S]{0,160}rows=\{2\}/);
    assert.match(createSrc, /min-h-\[68px\] sm:min-h-\[84px\]/);
    assert.equal(createSrc.includes('!pcConnected ||'), false, 'Voice Create buttons must not be disabled solely by !pcConnected');
  });

  it('5) 보호 파일(KoraZonosVoiceEngine, koreanSpeechNormalizer, rona-engine-audio, rona-engine-asr, rona-core-ai) 수정 0건 검증', () => {
    const ronaStatus = execFileSync(
      'git',
      ['-C', repoRoot, 'status', '--porcelain', '--', 'android/app/src/main/java/com/korastudio/app/KoraZonosVoiceEngine.java', 'src/utils/koreanSpeechNormalizer.ts'],
      { encoding: 'utf8' }
    ).trim();
    assert.equal(ronaStatus, '', `Protected RONA-AI files must remain unmodified: ${ronaStatus}`);

    for (const protectedRepo of ['rona-engine-audio', 'rona-engine-asr', 'rona-core-ai']) {
      const p = path.join(workspaceRoot, protectedRepo);
      if (!fs.existsSync(path.join(p, '.git'))) continue;
      const st = execFileSync('git', ['-C', p, 'status', '--porcelain'], { encoding: 'utf8' }).trim();
      assert.equal(st, '', `Protected repository ${protectedRepo} must remain unmodified: ${st}`);
    }
  });
});
