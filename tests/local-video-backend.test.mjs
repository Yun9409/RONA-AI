import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeMobileSafeVideoParams,
  resolveLocalVideoModelBundle,
} from '../src/utils/localVideoBackend.ts';

describe('폰 로컬 영상 엔진(localVideoBackend) 모델 번들 해석 및 모바일 안전 파라미터', () => {
  const baseSettings = { sdStudio: { models: [] } };

  it('Wan 2.2 TI2V 5B 모델과 Wan2.2_VAE · UMT5-XXL 조합을 정확히 해석하고 FLUX t5xxl은 오매칭하지 않는다', () => {
    const partialVault = [
      { path: '/vault/checkpoints/Wan2.2-TI2V-5B-Q4_K_M.gguf', name: 'Wan2.2-TI2V-5B-Q4_K_M.gguf', sizeBytes: 3_800_000_000, category: 'checkpoints' },
      { path: '/vault/encoders/t5xxl_fp8_e4m3fn.safetensors', name: 't5xxl_fp8_e4m3fn.safetensors', sizeBytes: 4_800_000_000, category: 'encoders' },
    ];
    const partial = resolveLocalVideoModelBundle(baseSettings, partialVault, 'wan22_5b');
    assert.equal(partial.ready, false);
    assert.equal(partial.diffusionModelPath, '/vault/checkpoints/Wan2.2-TI2V-5B-Q4_K_M.gguf');
    assert.equal(partial.t5xxlPath, undefined);
    assert.ok(partial.missingComponents.some((m) => /Wan2\.2_VAE/i.test(m)));
    assert.ok(partial.missingComponents.some((m) => /umt5/i.test(m)));

    const readyVault = [
      ...partialVault,
      { path: '/vault/vae/Wan2.2_VAE.safetensors', name: 'Wan2.2_VAE.safetensors', sizeBytes: 1_400_000_000, category: 'vae' },
      { path: '/vault/encoders/umt5-xxl-encoder-Q4_K_M.gguf', name: 'umt5-xxl-encoder-Q4_K_M.gguf', sizeBytes: 3_100_000_000, category: 'encoders' },
    ];
    const ready = resolveLocalVideoModelBundle(baseSettings, readyVault, 'wan22_5b');
    assert.equal(ready.ready, true);
    assert.deepEqual(ready.missingComponents, []);
    assert.equal(ready.vaePath, '/vault/vae/Wan2.2_VAE.safetensors');
    assert.equal(ready.t5xxlPath, '/vault/encoders/umt5-xxl-encoder-Q4_K_M.gguf');
  });

  it('Wan 2.2 14B(LowNoise+HighNoise) · MiniMax-H3 · Neodragon 상태를 정직하게 구분한다', () => {
    const vault = [
      { path: '/vault/checkpoints/Wan2.2-I2V-A14B-LowNoise-Q4_K_M.gguf', name: 'Wan2.2-I2V-A14B-LowNoise-Q4_K_M.gguf', sizeBytes: 9_000_000_000, category: 'checkpoints' },
      { path: '/vault/checkpoints/Wan2.2-I2V-A14B-HighNoise-Q4_K_M.gguf', name: 'Wan2.2-I2V-A14B-HighNoise-Q4_K_M.gguf', sizeBytes: 9_000_000_000, category: 'checkpoints' },
      { path: '/vault/vae/wan_2.1_vae.safetensors', name: 'wan_2.1_vae.safetensors', sizeBytes: 500_000_000, category: 'vae' },
      { path: '/vault/encoders/umt5-xxl-encoder-Q4_K_M.gguf', name: 'umt5-xxl-encoder-Q4_K_M.gguf', sizeBytes: 3_100_000_000, category: 'encoders' },
    ];
    const b14 = resolveLocalVideoModelBundle(baseSettings, vault, 'wan22_14b');
    assert.equal(b14.ready, true);
    assert.equal(b14.highNoiseDiffusionModelPath, '/vault/checkpoints/Wan2.2-I2V-A14B-HighNoise-Q4_K_M.gguf');

    const neo = resolveLocalVideoModelBundle(baseSettings, vault, 'neodragon');
    assert.equal(neo.ready, false);

    const mm = resolveLocalVideoModelBundle(baseSettings, vault, 'minimax_h3');
    assert.equal(mm.ready, false);
    assert.ok(mm.missingComponents.some((m) => /MiniMax-H3/.test(m)));
  });

  it('모바일 안전 파라미터가 16px 해상도 정렬, 4k+1 프레임 정렬, 12GB 이하 RAM 상한을 적용한다', () => {
    const p12 = computeMobileSafeVideoParams(
      { width: 832, height: 480, durationSec: 5, fps: 24, steps: 20, cfgScale: 5.0, seed: 42 },
      12
    );
    assert.equal(p12.width % 16, 0);
    assert.equal(p12.height % 16, 0);
    assert.ok(p12.width <= 640);
    assert.equal((p12.videoFrames - 1) % 4, 0);
    assert.ok(p12.videoFrames <= 25);
    assert.equal(p12.flowShift, 3.0);
    assert.equal(p12.seed, 42);

    const p16 = computeMobileSafeVideoParams(
      { width: 832, height: 480, durationSec: 3, fps: 16, steps: 16, cfgScale: 5.5, seed: -1 },
      16
    );
    assert.equal(p16.width, 832);
    assert.equal(p16.height, 480);
    assert.equal((p16.videoFrames - 1) % 4, 0);
    assert.ok(p16.videoFrames <= 49);
    assert.ok(p16.seed >= 0);
  });
});
