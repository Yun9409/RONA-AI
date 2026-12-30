import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { findMatchingServerVoiceTombstone } from '../src/utils/elevenLabsAudioConditioner';
import { shouldForceFullPullOnServerCursorReset } from '../src/utils/ronaSyncClient';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Batch 12 RONA-AI: Hexagon speed, VoxCPM2 CI/error label, battery lifecycle, llamacpp b13733, LiteRT emoji guard, sync cursor reset & voice tombstones', () => {
  it('Item 1: KoraOnDevicePlugin keeps dual HTP0&HTP1 and GGML_HEXAGON_HOSTBUF=1 eligible for te=disk while collapsing full eviction', () => {
    const javaSrc = readNorm('android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java');
    assert.match(javaSrc, /static boolean isTeOnlyDiskParamsBackend\(String paramsBackendArg\)/);
    assert.match(javaSrc, /static boolean shouldEnableSafeHexagonHostBuf\(/);
    assert.match(javaSrc, /"resident"\.equals\(paramsBackendArg\)\s*\|\|\s*isTeOnlyDiskParamsBackend\(paramsBackendArg\)/);
    assert.match(javaSrc, /blocksMultiHtpEviction\s*=\s*useParamsEviction\s*&&\s*!isTeOnlyDisk/);
  });

  it('Item 3: build-android-apk.yml separates audiocpp cache outside .rona-cache with voxcpm2 symbol check and KoraQwen3TtsEngine branches family label', () => {
    const yml = readNorm('.github/workflows/build-android-apk.yml');
    assert.match(yml, /path:\s*\.audiocpp-cache/);
    assert.equal(yml.includes('.rona-cache/audiocpp-qwen3'), false, 'audiocpp cache must live outside .rona-cache');
    assert.match(yml, /audiocpp-qwen3-voxcpm2-v0\.9\.9-arm64-v2-/);
    assert.match(yml, /b"voxcpm2" in data/);

    const kt = readNorm('android/app/src/main/java/com/korastudio/app/KoraQwen3TtsEngine.kt');
    assert.match(kt, /internal fun resolveModelFamilyDisplayName\(modelId: String\): String/);
    assert.match(kt, /\$familyLabel 온디바이스 합성 실패:/);
    assert.equal(kt.includes('"Qwen3-TTS 온디바이스 합성 실패:'), false);
  });

  it('Items 4, 5, 6, 7, 8: Mobile background battery lifecycle removes START_STICKY/Doze bypass/60s watchdog, adds 45s bg unload, WebView.onPause, and 10m/20m WakeLock caps', () => {
    const keepAlive = readNorm('android/app/src/main/java/com/korastudio/app/KoraKeepAliveService.java');
    assert.equal(keepAlive.includes('return START_STICKY;'), false);
    assert.match(keepAlive, /return START_NOT_STICKY;/);
    assert.match(keepAlive, /GENERAL_WAKE_LOCK_TIMEOUT_MS\s*=\s*10L \* 60L \* 1000L/);
    assert.match(keepAlive, /IMAGE_WAKE_LOCK_TIMEOUT_MS\s*=\s*20L \* 60L \* 1000L/);
    assert.match(keepAlive, /purgeNonImageTasksOnAppExitLocked/);
    assert.match(keepAlive, /stopMobileNodeForAppExitStatic/);

    const manifest = readNorm('android/app/src/main/AndroidManifest.xml');
    assert.equal(manifest.includes('REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'), false);

    const mainAct = readNorm('android/app/src/main/java/com/korastudio/app/MainActivity.java');
    assert.match(mainAct, /!KoraKeepAliveService\.hasRunningWorkload\(\)/);
    assert.match(mainAct, /bridgeWebView\.onPause\(\)/);
    assert.match(mainAct, /webView\.onResume\(\)/);
    assert.match(mainAct, /stopMobileNodeForAppExitStatic/);
    assert.match(mainAct, /!KoraKeepAliveService\.hasActiveImageGenerationTask\(\)/);

    const plugin = readNorm('android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java');
    assert.equal(plugin.includes('scheduleWithFixedDelay'), false, 'permanent 60s fixed-delay watchdog must be removed');
    assert.match(plugin, /LOCAL_ENGINE_BG_IDLE_SLEEP_MS\s*=\s*45_000L/);
    assert.match(plugin, /ScheduledFuture<\?> idleSleepFuture/);
    assert.match(plugin, /protected void handleOnStop\(\)/);
    assert.equal(plugin.includes('ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'), false);
    assert.match(plugin, /setOnImageTasksDrainedOnce/);
    assert.match(plugin, /ensureAllLocalEnginesUnloadedInternal\("handleOnDestroy", false, excludeSdOnDestroy, appCtx\)/);

    const shareCard = readNorm('src/components/MobileNodeShareCard.tsx');
    assert.equal(shareCard.includes('openBatteryOptimizationSettings'), false);
    assert.equal(shareCard.includes('배터리 제한 없음 설정 열기'), false);
  });

  it('Item 14: rona-artifacts.lock.json promotes rona-engine-llamacpp to v1.0.4 (b13733) and KoraOnDevicePlugin sanitizes LiteRT-LM prompts', () => {
    const lock = JSON.parse(readNorm('rona-artifacts.lock.json'));
    assert.equal(lock.artifacts['rona-engine-llamacpp'].version, '1.0.4');
    assert.equal(lock.artifacts['rona-engine-llamacpp'].tag, 'v1.0.4');
    assert.equal(lock.artifacts['rona-engine-llamacpp'].upstream.shortSha, 'fa786e7');

    const plugin = readNorm('android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java');
    assert.match(plugin, /static String sanitizeLiteRtJniText\(String input\)/);
    assert.match(plugin, /static JSArray sanitizeLiteRtMessages\(JSArray messagesArr\)/);
  });

  it('Item 15: MobileNodeSettingsCard exposes optional VoxCPM2 fast cache toggle using theme CSS variables and clean copy', () => {
    const card = readNorm('src/components/MobileNodeSettingsCard.tsx');
    assert.match(card, /voxcpm2FastCache/);
    assert.match(card, /VoxCPM2 빠른 응답 캐시/);
    assert.match(card, /var\(--kora-surface-1\)/);
    assert.match(card, /var\(--kora-border\)/);
  });

  it('Item 17: shouldForceFullPullOnServerCursorReset detects server cursor < local cursor even when counts match', () => {
    assert.equal(shouldForceFullPullOnServerCursorReset(0, 12), true);
    assert.equal(shouldForceFullPullOnServerCursorReset(5, 12), true);
    assert.equal(shouldForceFullPullOnServerCursorReset(12, 12), false);
    assert.equal(shouldForceFullPullOnServerCursorReset(15, 12), false);
    assert.equal(shouldForceFullPullOnServerCursorReset(0, 0), false);
    assert.equal(shouldForceFullPullOnServerCursorReset(undefined, 12), false);
  });

  it('Item 20: findMatchingServerVoiceTombstone matches server deletions by pcVoiceBankId, id, or name and blocks resurrection', () => {
    const tombstones = [
      { id: 'v_arona_1', deletedAt: 2000, name: '아로나' },
      { id: 'v_plana_2', deletedAt: 1500, name: '프라나', elevenLabsVoiceId: 'el-2' },
    ];
    assert.ok(
      findMatchingServerVoiceTombstone(
        { id: 'local_1', pcVoiceBankId: 'v_arona_1', name: '아로나', updatedAt: 1800 },
        tombstones
      )
    );
    assert.ok(
      findMatchingServerVoiceTombstone(
        { id: 'pc_v_arona_1', name: '다른이름', updatedAt: 1900 },
        tombstones
      )
    );
    // Re-created newer local record after tombstone deletion is NOT blocked
    assert.equal(
      findMatchingServerVoiceTombstone(
        { id: 'local_new', pcVoiceBankId: 'v_arona_1', name: '아로나', updatedAt: 2500 },
        tombstones
      ),
      null
    );
    // Name + elevenLabsVoiceId match when deletedAt >= updatedAt
    assert.ok(
      findMatchingServerVoiceTombstone(
        { id: 'local_2', name: '프라나', elevenLabsVoiceId: 'el-2', updatedAt: 1400 },
        tombstones
      )
    );
  });
});
