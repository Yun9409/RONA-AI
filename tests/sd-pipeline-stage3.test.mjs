import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import {
  buildSdStudioSnapshot,
  invalidateSdStudioSnapshotCache,
  SD_STUDIO_SNAPSHOT_CACHE_TTL_MS,
} from '../src/sdk/ronaHostBridge.ts';
import { prepareLocalSdExecutionSettings } from '../src/utils/pcServerRouting.ts';
import { createSdModelConfig } from '../src/utils/sdStudioHelpers.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const FORBIDDEN_RE = /(공식|호환판|호환|완전판|최종|완전|완벽|초고도|원본\s*기준)/;

describe('RONA-AI Stage 3 SD pipeline, snapshot cache, TAE & server upscale', () => {
  it('forces generationOptions.batchCount=1 in prepareLocalSdExecutionSettings and ronaHostBridge', () => {
    const dirty = {
      ...DEFAULT_ENGINE_SETTINGS,
      imageBackend: 'sd',
      sdStudio: {
        ...DEFAULT_ENGINE_SETTINGS.sdStudio,
        generationOptions: {
          ...DEFAULT_ENGINE_SETTINGS.sdStudio.generationOptions,
          batchCount: 6,
        },
      },
    };
    const prepared = prepareLocalSdExecutionSettings(dirty);
    assert.equal(prepared.sdStudio.generationOptions.batchCount, 1);

    const bridgeSrc = readFileSync(path.join(repoRoot, 'src', 'sdk', 'ronaHostBridge.ts'), 'utf8');
    assert.ok(bridgeSrc.includes('batchCount: 1'));
  });

  it('exposes hasTae and normalized taeDecodeMode in buildSdStudioSnapshot and caches server requests within 8s TTL', async () => {
    const origFetch = globalThis.fetch;
    const origLocalStorage = globalThis.localStorage;
    const memStore = new Map();
    globalThis.localStorage = {
      getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
      setItem: (k, v) => memStore.set(String(k), String(v)),
      removeItem: (k) => memStore.delete(k),
      clear: () => memStore.clear(),
    };

    let fetchCalls = 0;
    globalThis.fetch = async (url) => {
      fetchCalls += 1;
      const u = String(url);
      if (u.includes('/api/models')) {
        return new Response(
          JSON.stringify({ scannedAt: Date.now(), counts: {}, warnings: [], models: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ ok: true, state: 'IDLE', stateLabel: '대기 중' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    try {
      assert.equal(SD_STUDIO_SNAPSHOT_CACHE_TTL_MS, 8000);
      invalidateSdStudioSnapshotCache();

      const taeModel = createSdModelConfig({
        id: 'flux-tae',
        name: 'FLUX Klein',
        kind: 'dit',
        diffusionModelPath: '/vault/checkpoints/flux.gguf',
        taePath: '/vault/vae/tiny_klein3.safetensors',
        taeDecodeMode: 'fast_decode',
      });
      const localSnap = await buildSdStudioSnapshot({
        ...DEFAULT_ENGINE_SETTINGS,
        pcServerEnabled: false,
        imageBackend: 'sd',
        sdStudio: {
          ...DEFAULT_ENGINE_SETTINGS.sdStudio,
          models: [taeModel],
          selectedModelId: taeModel.id,
        },
      });
      assert.equal(localSnap.hasTae, true);
      assert.equal(localSnap.taeDecodeMode, 'fast_decode');
      assert.equal(localSnap.models[0].taePath, '/vault/vae/tiny_klein3.safetensors');
      assert.equal(localSnap.models[0].taeDecodeMode, 'fast_decode');

      const noTaeModel = createSdModelConfig({
        id: 'sdxl-plain',
        name: 'SDXL Base',
        kind: 'checkpoint',
        checkpointPath: '/vault/checkpoints/sdxl.safetensors',
      });
      const noTaeSnap = await buildSdStudioSnapshot({
        ...DEFAULT_ENGINE_SETTINGS,
        pcServerEnabled: false,
        imageBackend: 'sd',
        sdStudio: {
          ...DEFAULT_ENGINE_SETTINGS.sdStudio,
          models: [noTaeModel],
          selectedModelId: noTaeModel.id,
        },
      });
      assert.equal(noTaeSnap.hasTae, false);
      assert.equal(noTaeSnap.taeDecodeMode, 'preview_only');

      // Server snapshot TTL caching: second call within 8s must reuse cached HTTP responses
      const serverSettings = {
        ...DEFAULT_ENGINE_SETTINGS,
        pcServerEnabled: true,
        pcServerBaseUrl: 'http://127.0.0.1:18787',
        pcServerAccessToken: 'tok-cache',
        pcServerImageActive: true,
        imageBackend: 'custom_api',
      };
      fetchCalls = 0;
      await buildSdStudioSnapshot(serverSettings);
      const callsAfterFirst = fetchCalls;
      assert.ok(callsAfterFirst >= 1, 'initial server snapshot should query server');

      await buildSdStudioSnapshot(serverSettings);
      assert.equal(fetchCalls, callsAfterFirst, 'second snapshot within 8s TTL must not re-fetch');

      invalidateSdStudioSnapshotCache();
      await buildSdStudioSnapshot(serverSettings);
      assert.ok(fetchCalls > callsAfterFirst, 'invalidated cache must trigger fresh fetch');
    } finally {
      invalidateSdStudioSnapshotCache();
      globalThis.fetch = origFetch;
      globalThis.localStorage = origLocalStorage;
    }
  });

  it('wires server autoUpscale post-processing, execution location banner, and Java policy fixes cleanly', () => {
    const bridgeSrc = readFileSync(path.join(repoRoot, 'src', 'sdk', 'ronaHostBridge.ts'), 'utf8');
    assert.ok(bridgeSrc.includes('iterStudio.autoUpscale === true'));
    assert.ok(bridgeSrc.includes('!clientTwoStageHiresActive'));
    assert.ok(bridgeSrc.includes('upscaleImageViaDesktopTarget'));
    assert.ok(bridgeSrc.includes('taeDecodeMode: normalizeSdTaeDecodeMode(params.taeDecodeMode)'));

    const panelSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'PcServerSettingsPanel.tsx'),
      'utf8'
    );
    assert.ok(panelSrc.includes('data-testid="pc-server-image-route-banner"'));
    assert.ok(panelSrc.includes('이미지 생성 실행 위치'));
    assert.ok(panelSrc.includes('이 기기'));
    assert.ok(panelSrc.includes('PC 서버'));
    const bannerBlock = panelSrc.slice(
      panelSrc.indexOf('data-testid="pc-server-image-route-banner"'),
      panelSrc.indexOf('data-testid="pc-server-image-route-banner"') + 2000
    );
    assert.equal(FORBIDDEN_RE.test(bannerBlock), false);

    const javaSrc = readFileSync(
      path.join(
        repoRoot,
        'android',
        'app',
        'src',
        'main',
        'java',
        'com',
        'korastudio',
        'app',
        'KoraOnDevicePlugin.java'
      ),
      'utf8'
    );
    assert.ok(javaSrc.includes('"diffusion=disk,te=disk,vae=disk"'));
    assert.equal(javaSrc.includes('"all=disk"'), false, 'all=disk must be replaced to keep upscaler in RAM');
    assert.ok(javaSrc.includes('applyBaselineMobileVulkanSafetyEnv(sdEnv, useCpuOnly)'));
    assert.ok(javaSrc.includes('rawMemAvailBytes >= (ditPlusVaeBytes + 1_700_000_000L)'));
    assert.ok(javaSrc.includes('resolveSdModeCpuThreads'));
    assert.ok(javaSrc.includes('Math.min(6, autoThreads)'));
  });
});
