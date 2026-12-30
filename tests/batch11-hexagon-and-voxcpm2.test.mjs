import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults';
import {
  buildKoreanOptimalVoicePatch,
  buildMobileOnlySettingsPatch,
} from '../src/utils/quickModelRouting';
import {
  getEffectiveVoiceRouting,
  resolveEffectiveTtsRoute,
  shouldNormalizeKoreanTextForPcRoute,
} from '../src/utils/unifiedVoiceRouter';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readNormalized(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Batch 11: Android Hexagon DiT Budget Recovery & VoxCPM2 Korean TTS Integration', () => {
  it('1. KoraOnDevicePlugin.java guards Hexagon HTP0&HTP1 split for params eviction & tight DiT budget and detects runtime HTP budget errors', () => {
    const javaSrc = readNormalized('android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java');
    assert.match(javaSrc, /SD_HEXAGON_SPLIT_DIT_RATIO\s*=\s*0\.70/);
    assert.match(javaSrc, /SD_HEXAGON_SPLIT_WORK_BUFFER_GIB\s*=\s*1\.0/);
    assert.match(javaSrc, /cannot make enough memory available on htp/i);
    assert.match(javaSrc, /failed during weight preparation/i);
    assert.match(javaSrc, /tryRecoverAliveHexagonToSingleHtp/);
  });

  it('2. Android build-audiocpp-qwen3-android.sh compiles both qwen3_tts and voxcpm2 into libaudiocpp_cli.so', () => {
    const scriptSrc = readNormalized('scripts/build-audiocpp-qwen3-android.sh');
    assert.match(scriptSrc, /-DAUDIOCPP_MODELS=qwen3_tts,voxcpm2/);
    assert.match(scriptSrc, /assert b"voxcpm2" in data/);
  });

  it('3. KoraQwen3TtsEngine.kt defines voxcpm2-q8 top spec, 3.6GB RAM preflight, 0.75s ref silence pad, 48kHz check, Adreno Vulkan guard, and valid audio.cpp v0.9.9 CLI options', () => {
    const ktSrc = readNormalized('android/app/src/main/java/com/korastudio/app/KoraQwen3TtsEngine.kt');
    assert.match(ktSrc, /const val MODEL_VOXCPM2_Q8 = "voxcpm2-q8"/);
    assert.match(ktSrc, /MIN_RAM_BYTES_VOXCPM2 = 3_600L \* 1024L \* 1024L/);
    assert.match(ktSrc, /VOXCPM2_SAMPLE_RATE = 48000/);
    assert.match(ktSrc, /VOXCPM2_REF_TRAILING_SILENCE_SEC = 0\.75/);
    assert.match(
      ktSrc,
      /https:\/\/huggingface\.co\/audio-cpp\/audio\.cpp-gguf\/resolve\/main\/VoxCPM2-GGUF\/voxcpm2-q8_0\.gguf/
    );
    assert.match(ktSrc, /voxcpm2\.mem_saver=true/);
    assert.match(ktSrc, /voxcpm2\.audiovae_tile_frames=128/);
    assert.match(ktSrc, /"--guidance-scale",\s*"2\.0"/);
    assert.match(ktSrc, /VOXCPM2_DEFAULT_INFERENCE_STEPS\s*=\s*6/);
    assert.match(ktSrc, /"--num-inference-steps",\s*VOXCPM2_DEFAULT_INFERENCE_STEPS\.toString\(\)/);
    assert.match(ktSrc, /retry_badcase=true/);
    assert.match(ktSrc, /VOXCPM2_RETRY_BADCASE_MAX_TIMES\s*=\s*1/);
    assert.match(ktSrc, /retry_badcase_max_times=\$VOXCPM2_RETRY_BADCASE_MAX_TIMES/);
    assert.match(ktSrc, /GGML_VK_DISABLE_INTEGER_DOT_PRODUCT/);
    assert.match(ktSrc, /ultimate_clone=true/);
    assert.match(ktSrc, /ultimate_clone=false/);
    assert.match(ktSrc, /formatVoxCpm2VoiceDesignText/);
    assert.match(ktSrc, /appendTrailingSilenceToWavFile/);
    // Ensure VoxCPM2 CLI builder never passes --language
    const builderIdx = ktSrc.indexOf('internal fun buildVoxCpm2CliArgs');
    const builderSlice = ktSrc.slice(builderIdx, builderIdx + 1800);
    assert.equal(builderSlice.includes('--language'), false, 'VoxCPM2 CLI must not pass --language');
  });

  it('4. UnifiedVoiceRouter supports pc_voxcpm2_tts & ondevice_voxcpm2_tts explicit + auto_korean_best priority without breaking Qwen3-TTS', () => {
    assert.equal(shouldNormalizeKoreanTextForPcRoute('pc_voxcpm2_tts'), true);

    const pcSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: true,
      pcServerBaseUrl: 'http://127.0.0.1:48720',
      pcServerLlmActive: true,
      voiceRouting: {
        ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
        enabled: true,
        ttsProvider: 'pc_voxcpm2_tts',
      },
    };
    assert.equal(getEffectiveVoiceRouting(pcSettings).ttsProvider, 'pc_voxcpm2_tts');

    const explicitPc = resolveEffectiveTtsRoute(pcSettings, null, {
      isNativeAndroid: false,
      pcAudioStatus: {
        ok: true,
        stt: { provider: 'qwen3_asr_local', available: true, binaryPath: '', modelPath: '', fallback: null, message: '' },
        tts: { provider: 'voxcpm2_tts', available: true, engine: 'voxcpm2', binaryPath: '', voice: '', fallback: null, message: '' },
        engines: {
          stt: {},
          tts: {
            voxcpm2_tts: { available: true, message: 'ok' },
            qwen3_tts_clone: { available: true, message: 'ok' },
          },
        },
      },
    });
    assert.equal(explicitPc.route, 'pc_voxcpm2_tts');
    assert.equal(explicitPc.usesPcServer, true);
    assert.equal(explicitPc.pcProvider, 'voxcpm2_tts');

    // auto_korean_best picks PC VoxCPM2 when available, and keeps Qwen3 fallback when not
    const autoPcSettings = {
      ...pcSettings,
      voiceRouting: { ...pcSettings.voiceRouting, ttsProvider: 'auto_korean_best' },
    };
    const autoPcVox = resolveEffectiveTtsRoute(autoPcSettings, null, {
      isNativeAndroid: false,
      pcAudioStatus: {
        ok: true,
        stt: { provider: 'qwen3_asr_local', available: true, binaryPath: '', modelPath: '', fallback: null, message: '' },
        tts: { provider: 'voxcpm2_tts', available: true, engine: 'voxcpm2', binaryPath: '', voice: '', fallback: null, message: '' },
        engines: {
          stt: {},
          tts: {
            voxcpm2_tts: { available: true, message: 'ok' },
            qwen3_tts_clone: { available: true, message: 'ok' },
          },
        },
      },
    });
    assert.equal(autoPcVox.route, 'pc_voxcpm2_tts');

    // Explicit ondevice_voxcpm2_tts
    const mobileSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: false,
      pcServerBaseUrl: '',
      voiceRouting: {
        ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
        enabled: true,
        ttsProvider: 'ondevice_voxcpm2_tts',
      },
    };
    assert.equal(getEffectiveVoiceRouting(mobileSettings).ttsProvider, 'ondevice_voxcpm2_tts');
    const explicitMobile = resolveEffectiveTtsRoute(mobileSettings, null, {
      isNativeAndroid: true,
      qwen3TtsStatus: {
        available: true,
        binaryReady: true,
        voxcpm2Installed: true,
        baseInstalled: true,
        voiceDesignInstalled: false,
        customVoiceInstalled: false,
        ready: true,
      },
    });
    assert.equal(explicitMobile.route, 'ondevice_voxcpm2_tts');
    assert.equal(explicitMobile.usesPcServer, false);

    // auto_korean_best on Android prefers ondevice_voxcpm2_tts when voxcpm2Installed is true
    const autoMobileVox = resolveEffectiveTtsRoute(
      {
        ...mobileSettings,
        voiceRouting: { ...mobileSettings.voiceRouting, ttsProvider: 'auto_korean_best' },
      },
      { id: 'c1', name: 'Arona', voiceProfile: { mode: 'cloned_voice', localVoiceBlobId: 'vb1' } },
      {
        isNativeAndroid: true,
        qwen3TtsStatus: {
          available: true,
          binaryReady: true,
          voxcpm2Installed: true,
          baseInstalled: true,
          voiceDesignInstalled: false,
          customVoiceInstalled: false,
          ready: true,
        },
      }
    );
    assert.equal(autoMobileVox.route, 'ondevice_voxcpm2_tts');

    // quickModelRouting preserves VoxCPM2 when switching PC <-> mobile while keeping Qwen3 default
    const mobilePatchFromVox = buildMobileOnlySettingsPatch(pcSettings, []);
    assert.equal(mobilePatchFromVox.voiceRouting?.ttsProvider, 'ondevice_voxcpm2_tts');
    const optimalVoxPc = buildKoreanOptimalVoicePatch(pcSettings);
    assert.equal(optimalVoxPc.voiceRouting?.ttsProvider, 'pc_voxcpm2_tts');
    const optimalDefaultQwen = buildKoreanOptimalVoicePatch({
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: false,
      pcServerBaseUrl: '',
    });
    assert.equal(optimalDefaultQwen.voiceRouting?.ttsProvider, 'ondevice_qwen3_tts_clone');
  });

  it('5. QuickModelRoutingSheet & ronaDomainRpcHandlers expose pc_voxcpm2_tts and ondevice_voxcpm2_tts cleanly', () => {
    const sheetSrc = readNormalized('src/components/QuickModelRoutingSheet.tsx');
    assert.ok(sheetSrc.includes('value="pc_voxcpm2_tts"'));
    assert.ok(sheetSrc.includes('value="ondevice_voxcpm2_tts"'));

    const rpcSrc = readNormalized('src/sdk/ronaDomainRpcHandlers.ts');
    assert.ok(rpcSrc.includes("clean.startsWith('voxcpm2')"));
    assert.ok(rpcSrc.includes('voxcpm2Installed: Boolean(raw.voxcpm2Installed)'));
  });
});
