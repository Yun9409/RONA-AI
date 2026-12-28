import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import {
  setDesktopLoopbackServerBinding,
} from '../src/utils/desktopEnv.ts';
import {
  clampHypaPreset,
  DEFAULT_HYPA_PRESET_SEED_UPDATED_AT,
  DEFAULT_HYPA_PRESETS,
} from '../src/utils/hypaMemoryEngine.ts';
import {
  buildServerLlmSettings,
  isPcServerLlm,
} from '../src/utils/pcServerClient.ts';
import {
  synthesizePcTtsSegmentWithVoiceFallback,
} from '../src/utils/unifiedVoiceRouter.ts';
import {
  isRawPcModelHashId,
  resolvePcServerModelDisplayName,
} from '../src/components/settings/InferenceEquipView.tsx';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

function withMockDesktopWindow(fn) {
  const prevWindow = globalThis.window;
  globalThis.window = {
    ronaDesktop: {
      isDesktop: true,
      getServerInfo: async () => ({ ok: true, baseUrl: 'http://127.0.0.1:8787', authToken: 'tok-desktop', models: { items: [] } }),
    },
  };
  try {
    return fn();
  } finally {
    setDesktopLoopbackServerBinding('', '');
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
}

describe('RONA v1.0.373 integrated QA defect regressions', () => {
  it('Task 1: KoraOnDevicePlugin uses .part Range resume, Content-Length check, and post-swap disk meta verify', () => {
    const javaSrc = readFileSync(
      path.join(repoRoot, 'android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java'),
      'utf8'
    );
    assert.match(javaSrc, /Range",\s*"bytes="\s*\+\s*rangeStartBytes\s*\+\s*"-"/);
    assert.match(javaSrc, /destFile\.getName\(\)\s*\+\s*"\.part"/);
    assert.match(javaSrc, /expectedTotal\s*>\s*0L\s*&&\s*readSum\s*!=\s*expectedTotal/);
    assert.match(javaSrc, /RisuAI 버전 메타 검증에 실패했습니다/);

    const launcherSrc = readFileSync(
      path.join(repoRoot, 'src/components/MiniAppsLauncherView.tsx'),
      'utf8'
    );
    assert.match(launcherSrc, /failedItems\.push\(/);
    assert.match(launcherSrc, /업데이트 실패 ·/);
  });

  it('Task 2: synthesizePcTtsSegmentWithVoiceFallback auto-registers missing voiceId on 404 and falls back to wavBase64', async () => {
    // 1) Auto-register succeeds on 404 -> retries with registered voiceId
    const calls = [];
    let registerCount = 0;
    const state1 = { voiceId: 'synced-voice-1', promptText: '안녕' };
    const res1 = await synthesizePcTtsSegmentWithVoiceFallback({
      state: state1,
      localRefAudioBase64: 'UklGRg==',
      localVoiceName: '서연',
      callTts: async (vid, refB64) => {
        calls.push({ vid, refB64 });
        if (calls.length === 1) {
          const e = new Error('선택한 음성 레퍼런스를 PC 서버에서 찾을 수 없습니다.');
          e.status = 404;
          throw e;
        }
        return { ok: true, audioBase64: 'AAAA' };
      },
      registerVoice: async (payload) => {
        registerCount += 1;
        assert.equal(payload.id, 'synced-voice-1');
        assert.equal(payload.audioBase64, 'UklGRg==');
        return { ok: true, voice: { id: 'synced-voice-1' } };
      },
    });
    assert.equal(res1.ok, true);
    assert.equal(registerCount, 1);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].vid, 'synced-voice-1');

    // 2) Auto-register fails -> falls back to inline wavBase64
    const calls2 = [];
    const state2 = { voiceId: 'missing-voice-2' };
    const res2 = await synthesizePcTtsSegmentWithVoiceFallback({
      state: state2,
      localRefAudioBase64: 'UklGRkZG',
      callTts: async (vid, refB64) => {
        calls2.push({ vid, refB64 });
        if (!refB64) {
          const e = new Error('선택한 음성 레퍼런스를 PC 서버에서 찾을 수 없습니다.');
          e.status = 404;
          throw e;
        }
        return { ok: true, audioBase64: 'BBBB' };
      },
      registerVoice: async () => {
        throw new Error('import unavailable');
      },
    });
    assert.equal(res2.ok, true);
    assert.equal(calls2.length, 2);
    assert.equal(calls2[1].refB64, 'UklGRkZG');

    // 3) No local wavBase64 -> propagates 404 error without synthesizing default voice
    await assert.rejects(
      () =>
        synthesizePcTtsSegmentWithVoiceFallback({
          state: { voiceId: 'ghost-voice' },
          localRefAudioBase64: undefined,
          callTts: async () => {
            const e = new Error('선택한 음성 레퍼런스를 PC 서버에서 찾을 수 없습니다.');
            e.status = 404;
            throw e;
          },
        }),
      /선택한 음성 레퍼런스를 PC 서버에서 찾을 수 없습니다/
    );
  });

  it('Task 3: default Hypa presets and clampHypaPreset without updatedAt use fixed epoch seed timestamp', () => {
    assert.equal(DEFAULT_HYPA_PRESET_SEED_UPDATED_AT, '1970-01-01T00:00:00.000Z');
    for (const preset of DEFAULT_HYPA_PRESETS) {
      assert.equal(preset.updatedAt, DEFAULT_HYPA_PRESET_SEED_UPDATED_AT);
    }

    const clampedDefault = clampHypaPreset({ id: 'hypa-balanced', name: '균형 요약' });
    assert.equal(clampedDefault.updatedAt, DEFAULT_HYPA_PRESET_SEED_UPDATED_AT);

    const customIso = '2026-12-20T05:30:00.000Z';
    const clampedCustom = clampHypaPreset({
      id: 'hypa-custom-1',
      name: '내 커스텀 요약',
      updatedAt: customIso,
    });
    assert.equal(clampedCustom.updatedAt, customIso);
    assert.ok(Date.parse(clampedCustom.updatedAt) > Date.parse(clampedDefault.updatedAt));
  });

  it('Task 4-A: desktop isPcServerLlm auto-routes local LLM and buildServerLlmSettings uses desktop loopback token', () => {
    withMockDesktopWindow(() => {
      setDesktopLoopbackServerBinding('http://127.0.0.1:18787', 'loopback-secret-token');

      // Stuck llama_native + pcServerLlmActive=false on Desktop -> auto-routes to PC server
      assert.equal(
        isPcServerLlm({
          pcServerEnabled: true,
          pcServerLlmActive: false,
          activeLlmRuntime: 'llama_native',
          desktopLlmTarget: undefined,
          llmBaseUrl: 'http://127.0.0.1:8080/v1',
        }),
        true
      );

      // Explicit cloud_api and mobile_node stay isolated
      assert.equal(
        isPcServerLlm({
          pcServerEnabled: true,
          pcServerLlmActive: false,
          activeLlmRuntime: 'api',
          desktopLlmTarget: 'cloud_api',
          llmBaseUrl: 'https://openrouter.ai/api/v1',
        }),
        false
      );
      assert.equal(
        isPcServerLlm({
          pcServerEnabled: true,
          pcServerLlmActive: false,
          activeLlmRuntime: 'api',
          desktopLlmTarget: 'mobile_node',
        }),
        false
      );

      const built = buildServerLlmSettings({
        ...DEFAULT_ENGINE_SETTINGS,
        pcServerEnabled: true,
        pcServerLlmActive: true,
        pcServerBaseUrl: 'http://192.168.0.10:8787',
        pcServerAccessToken: 'old-token',
        pcServerLlmModelId: 'llm:abc123',
      });
      assert.equal(built.llmBaseUrl, 'http://127.0.0.1:18787/v1');
      assert.equal(built.llmAccessToken, 'loopback-secret-token');
    });
  });

  it('Task 4-B: rona-artifacts.lock.json pins verified rona-engine-llamacpp v1.0.3 (b13604)', () => {
    const lock = JSON.parse(readFileSync(path.join(repoRoot, 'rona-artifacts.lock.json'), 'utf8'));
    const llama = lock.artifacts['rona-engine-llamacpp'];
    assert.equal(llama.version, '1.0.3');
    assert.equal(llama.tag, 'v1.0.3');
    assert.equal(llama.upstream.shortSha, 'eab7ba7');
  });

  it('Task 5: InferenceEquipView hides raw PC image hash IDs and supports AI Core option', () => {
    assert.equal(isRawPcModelHashId('diffusion_models:85804e57e72b'), true);
    assert.equal(isRawPcModelHashId('checkpoints:a1b2c3d4e5f6'), true);
    assert.equal(isRawPcModelHashId('Illustrious XL v2'), false);

    // Resolves from catalog when label is missing
    assert.equal(
      resolvePcServerModelDisplayName(
        '',
        'diffusion_models:85804e57e72b',
        [{ id: 'diffusion_models:85804e57e72b', displayName: 'Z-Image Turbo', filename: 'z-image.safetensors' }],
        'PC 이미지 모델'
      ),
      'Z-Image Turbo'
    );

    // Falls back cleanly without exposing raw hash ID when catalog is empty
    assert.equal(
      resolvePcServerModelDisplayName('', 'diffusion_models:85804e57e72b', [], 'PC 이미지 모델'),
      'PC 이미지 모델'
    );

    const equipSrc = readFileSync(
      path.join(repoRoot, 'src/components/settings/InferenceEquipView.tsx'),
      'utf8'
    );
    assert.match(equipSrc, /settings\.activeLlmRuntime === 'aicore'\)\s*\{\s*return '기기 기본 AI';/);
    assert.match(equipSrc, /equip-llm-aicore/);
    assert.match(equipSrc, /handleEquipPcLlm/);
  });
});
