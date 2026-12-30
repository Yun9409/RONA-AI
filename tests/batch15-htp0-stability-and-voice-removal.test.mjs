import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import { BUILTIN_CARTRIDGES, OTA_SLOT_BY_BUILTIN_PACK_ID } from '../src/utils/cartridgeStore.ts';
import { getEffectiveVoiceRouting, resolveEffectiveTtsRoute } from '../src/utils/unifiedVoiceRouter.ts';
import { handleDomainExtensionRpc } from '../src/sdk/ronaDomainRpcHandlers.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(repoRoot, '..');

function readNorm(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Batch 15: Single-HTP0 stabilization & Voice Studio removal', () => {
  it('1) KoraOnDevicePlugin.java enforces single-HTP0 te=disk baseline, htp_auto_budget, conservative reserve/vram caps, cache=4, hostbuf=0, and LLM mutual exclusion', () => {
    const javaSrc = readNorm('android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java');
    assert.match(javaSrc, /SD_HEXAGON_DIT_WORK_OVERHEAD_BYTES\s*=\s*1_073_741_824L/);
    assert.match(javaSrc, /SD_HEXAGON_DIT_VAE_MIN_HEADROOM_BYTES\s*=\s*1_850_000_000L/);
    assert.match(javaSrc, /SD_HEXAGON_SINGLE_HTP_AUTO_CAP_12G_GIB\s*=\s*3\.80/);
    assert.match(javaSrc, /SD_HEXAGON_SINGLE_HTP_AUTO_CAP_16G_GIB\s*=\s*4\.80/);
    assert.match(javaSrc, /availGiB >= 7\.0 \? 1\.85 : \(availGiB >= 5\.5 \? 2\.00 : 2\.25\)/);
    assert.match(javaSrc, /availGiB >= 7\.0 \? 2\.10 : \(availGiB >= 5\.5 \? 2\.30 : 2\.50\)/);
    assert.match(javaSrc, /static int resolveSdConditioningCacheSize\(/);
    assert.match(javaSrc, /static String\[\] resolveSdVaeTilingPolicy\(/);
    assert.match(javaSrc, /shouldEnforceSdPreLaunchLlmUnload\(/);
    assert.equal(javaSrc.includes('KoraQwen3TtsPlugin'), false);
    assert.equal(javaSrc.includes('stopKoraQwen3TtsIfRegistered'), false);
  });

  it('2) Voice Studio UI, launcher, stores, SDK registrations, and unifiedVoiceRouter custom TTS paths are removed', async () => {
    assert.equal(BUILTIN_CARTRIDGES.some((c) => c.id === 'pack-voice-studio'), false);
    assert.equal('pack-voice-studio' in OTA_SLOT_BY_BUILTIN_PACK_ID, false);

    for (const rel of [
      'src/App.tsx',
      'src/utils/cartridgeStore.ts',
      'src/utils/miniAppLauncherStore.ts',
      'src/components/CartridgeVaultModal.tsx',
      'src/components/OtaSlotInstallCard.tsx',
      'src/components/CharacterWorkshopView.tsx',
      'src/sdk/ronaExtensionStore.ts',
      'src/sdk/ronaSdkTypes.ts',
      'src/sdk/ronaDomainRpcHandlers.ts',
      'src/utils/unifiedVoiceRouter.ts',
      'src/utils/nativeBridge.ts',
    ]) {
      const src = readNorm(rel);
      assert.equal(src.includes('voice-studio'), false, `${rel} must not reference voice-studio`);
      assert.equal(src.includes('pack-voice-studio'), false, `${rel} must not reference pack-voice-studio`);
      assert.equal(src.includes('KoraQwen3Tts'), false, `${rel} must not reference KoraQwen3Tts`);
    }

    assert.equal(fs.existsSync(path.join(repoRoot, 'src/components/settings/VoiceSimpleSettingsView.tsx')), false);
    assert.equal(fs.existsSync(path.join(repoRoot, 'src/components/CharacterVoiceBankPanel.tsx')), false);

    const cfg = getEffectiveVoiceRouting(DEFAULT_ENGINE_SETTINGS);
    assert.equal(cfg.ttsProvider, 'auto_korean_best');
    const androidRoute = resolveEffectiveTtsRoute(DEFAULT_ENGINE_SETTINGS, null, { isNativeAndroid: true });
    assert.equal(androidRoute.route, 'mlkit_system');
    const webRoute = resolveEffectiveTtsRoute(DEFAULT_ENGINE_SETTINGS, null, { isNativeAndroid: false });
    assert.equal(webRoute.route, 'browser_web_speech');

    const rpcRes = await handleDomainExtensionRpc('voice.getStatus', {}, {
      getSettings: () => DEFAULT_ENGINE_SETTINGS,
      getModels: () => [],
      getCharacters: () => [],
    });
    assert.equal(rpcRes.handled, true);
    assert.equal((rpcRes.result && typeof rpcRes.result === 'object' ? rpcRes.result.ok : true), false);
  });

  it('3) Android native Qwen3-TTS, CI audio.cpp build, lockfile rona-engine-audio, and RONA-SDK voice studio are removed while MLKit & protected files remain intact', () => {
    const mainAct = readNorm('android/app/src/main/java/com/korastudio/app/MainActivity.java');
    assert.equal(mainAct.includes('KoraQwen3TtsPlugin'), false);
    assert.equal(mainAct.includes('stopKoraQwen3TtsIfRegistered'), false);

    assert.equal(
      fs.existsSync(path.join(repoRoot, 'android/app/src/main/java/com/korastudio/app/KoraQwen3TtsEngine.kt')),
      false
    );
    assert.equal(
      fs.existsSync(path.join(repoRoot, 'android/app/src/main/java/com/korastudio/app/KoraQwen3TtsPlugin.kt')),
      false
    );

    // Protected files MUST still exist
    assert.equal(
      fs.existsSync(path.join(repoRoot, 'android/app/src/main/java/com/korastudio/app/KoraZonosVoiceEngine.java')),
      true
    );
    assert.equal(
      fs.existsSync(path.join(repoRoot, 'src/utils/koreanSpeechNormalizer.ts')),
      true
    );

    // MLKit GenAI dependency preserved
    const buildGradle = readNorm('android/app/build.gradle');
    assert.match(buildGradle, /com\.rona:rona-engine-mlkit-genai:1\.0\.1/);

    // CI workflow removes audiocpp cache & build and asserts libaudiocpp_cli.so is absent
    const workflow = readNorm('.github/workflows/build-android-apk.yml');
    assert.equal(workflow.includes('.audiocpp-cache'), false);
    assert.equal(workflow.includes('build-audiocpp-qwen3-android.sh'), false);
    assert.match(workflow, /libaudiocpp_cli\.so must NOT be bundled inside APK/);

    // Lockfile removes rona-engine-audio while preserving MLKit, SD, llama, ASR
    const lock = JSON.parse(readNorm('rona-artifacts.lock.json'));
    assert.equal('rona-engine-audio' in lock.artifacts, false);
    assert.equal('rona-engine-mlkit-genai' in lock.artifacts, true);
    assert.equal('rona-engine-sdcpp' in lock.artifacts, true);
    assert.equal('rona-engine-asr' in lock.artifacts, true);

    // RONA-SDK removes rona-mod-voice-studio
    const sdkOtaPath = path.join(workspaceRoot, 'RONA-SDK', 'ota-modules.json');
    if (fs.existsSync(sdkOtaPath)) {
      const sdkOta = JSON.parse(fs.readFileSync(sdkOtaPath, 'utf8'));
      assert.equal(
        (sdkOta.modules || []).some((m) => m.id === 'rona-mod-voice-studio' || m.slot === 'voice-studio'),
        false
      );
    }
  });
});
