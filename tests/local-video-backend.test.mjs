import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeMobileSafeVideoParams,
  resolveLocalVideoModelBundle,
  snapMiniMaxH3FrameCount,
  snapNeodragonFrameCount,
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
    assert.equal(neo.i2vReady, false);
    assert.equal(neo.t2vReady, false);
    assert.ok(neo.missingComponents.includes('dit_stage0_10x16_int4.tflite'));
    assert.ok(neo.missingComponents.includes('causal_video_vae_decoder.tflite'));

    const mm = resolveLocalVideoModelBundle(baseSettings, vault, 'minimax_h3');
    assert.equal(mm.ready, false);
    assert.ok(mm.missingComponents.some((m) => /MiniMax-H3/.test(m)));
  });

  it('Neodragon LiteRT(.tflite) 12개 필수 세트(I2V)와 SSD1B 4개(T2V) 구성을 정확히 판별한다', () => {
    const coreVault = [
      { path: '/vault/checkpoints/dit_stage0_10x16_int4.tflite', name: 'dit_stage0_10x16_int4.tflite', sizeBytes: 855_641_104, category: 'checkpoints' },
      { path: '/vault/checkpoints/dit_stage1_20x32_int4.tflite', name: 'dit_stage1_20x32_int4.tflite', sizeBytes: 856_659_680, category: 'checkpoints' },
      { path: '/vault/checkpoints/dit_stage2_40x64_int4.tflite', name: 'dit_stage2_40x64_int4.tflite', sizeBytes: 861_885_920, category: 'checkpoints' },
      { path: '/vault/encoders/dt5_text_encoder.tflite', name: 'dt5_text_encoder.tflite', sizeBytes: 518_898_176, category: 'encoders' },
      { path: '/vault/encoders/context_adapter_dynamic_int8.tflite', name: 'context_adapter_dynamic_int8.tflite', sizeBytes: 130_314_976, category: 'encoders' },
      { path: '/vault/encoders/clip_l_text_encoder.tflite', name: 'clip_l_text_encoder.tflite', sizeBytes: 494_994_068, category: 'encoders' },
      { path: '/vault/encoders/clip_g_text_encoder_int8.tflite', name: 'clip_g_text_encoder_int8.tflite', sizeBytes: 702_166_032, category: 'encoders' },
      { path: '/vault/vae/causal_video_vae_encoder_320x512_conv2d.tflite', name: 'causal_video_vae_encoder_320x512_conv2d.tflite', sizeBytes: 149_878_588, category: 'vae' },
      { path: '/vault/vae/causal_video_vae_decoder.tflite', name: 'causal_video_vae_decoder.tflite', sizeBytes: 39_720_268, category: 'vae' },
      { path: '/vault/encoders/clip_vocab.json', name: 'clip_vocab.json', sizeBytes: 1_059_962, category: 'encoders' },
      { path: '/vault/encoders/clip_merges.txt', name: 'clip_merges.txt', sizeBytes: 524_619, category: 'encoders' },
      { path: '/vault/encoders/t5_spiece.model', name: 't5_spiece.model', sizeBytes: 791_656, category: 'encoders' },
    ];
    const i2vOnly = resolveLocalVideoModelBundle(baseSettings, coreVault, 'neodragon');
    assert.equal(i2vOnly.ready, true);
    assert.equal(i2vOnly.i2vReady, true);
    assert.equal(i2vOnly.t2vReady, false);
    assert.deepEqual(i2vOnly.missingComponents, []);
    assert.equal(i2vOnly.missingSsd1bComponents?.length, 4);

    const fullVault = [
      ...coreVault,
      { path: '/vault/encoders/ssd_1b_clip_l.tflite', name: 'ssd_1b_clip_l.tflite', sizeBytes: 464_132_792, category: 'encoders' },
      { path: '/vault/encoders/ssd_1b_clip_g.tflite', name: 'ssd_1b_clip_g.tflite', sizeBytes: 2_779_194_992, category: 'encoders' },
      { path: '/vault/checkpoints/ssd_1b_unet_640x1024.tflite', name: 'ssd_1b_unet_640x1024.tflite', sizeBytes: 5_314_769_280, category: 'checkpoints' },
      { path: '/vault/vae/ssd_1b_vae_decoder_640x1024.tflite', name: 'ssd_1b_vae_decoder_640x1024.tflite', sizeBytes: 198_303_220, category: 'vae' },
    ];
    const full = resolveLocalVideoModelBundle(baseSettings, fullVault, 'neodragon');
    assert.equal(full.ready, true);
    assert.equal(full.i2vReady, true);
    assert.equal(full.t2vReady, true);
    assert.deepEqual(full.missingSsd1bComponents, []);
    assert.equal(full.neodragonPaths?.ditStage2, '/vault/checkpoints/dit_stage2_40x64_int4.tflite');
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

    const p6 = computeMobileSafeVideoParams(
      { width: 832, height: 480, durationSec: 5, fps: 24, steps: 20, cfgScale: 5.0, seed: 7 },
      6
    );
    assert.ok(p6.width <= 448);
    assert.ok(p6.videoFrames <= 13);
    assert.equal(p6.vaeTileSize, 256);

    const p8 = computeMobileSafeVideoParams(
      { width: 832, height: 480, durationSec: 5, fps: 24, steps: 20, cfgScale: 5.0, seed: 8 },
      8
    );
    assert.ok(p8.width <= 512);
    assert.ok(p8.videoFrames <= 17);
    assert.equal(p8.vaeTileSize, 384);

    const p16 = computeMobileSafeVideoParams(
      { width: 832, height: 480, durationSec: 3, fps: 16, steps: 16, cfgScale: 5.5, seed: -1 },
      16
    );
    assert.equal(p16.width, 832);
    assert.equal(p16.height, 480);
    assert.equal((p16.videoFrames - 1) % 4, 0);
    assert.ok(p16.videoFrames <= 49);
    assert.equal(p16.vaeTileSize, 512);
    assert.ok(p16.seed >= 0);
  });

  it('Neodragon 무제한 멀티 청크(300·600프레임), 정확한 FPS·길이 반영, ssd_1b_clip 혼용 차단을 검증한다', () => {
    assert.deepEqual(snapNeodragonFrameCount(9), { frames: 9, chunks: 1, rawGeneratedFrames: 9 });
    assert.deepEqual(snapNeodragonFrameCount(17), { frames: 17, chunks: 2, rawGeneratedFrames: 17 });
    assert.deepEqual(snapNeodragonFrameCount(25), { frames: 25, chunks: 3, rawGeneratedFrames: 25 });
    assert.deepEqual(snapNeodragonFrameCount(300), { frames: 300, chunks: 38, rawGeneratedFrames: 305 });
    assert.deepEqual(snapNeodragonFrameCount(600), { frames: 600, chunks: 75, rawGeneratedFrames: 601 });

    // 5s x 60fps = exact 300 frames (no 49-frame hard cap)
    const neo300 = computeMobileSafeVideoParams(
      { width: 832, height: 480, durationSec: 5, fps: 60, steps: 20, cfgScale: 7.0, seed: 99 },
      12,
      'neodragon'
    );
    assert.equal(neo300.width, 512);
    assert.equal(neo300.height, 320);
    assert.equal(neo300.fps, 60);
    assert.equal(neo300.videoFrames, 300);
    assert.equal(neo300.steps, 3);
    assert.equal(neo300.cfgScale, 1.0);

    // 10s x 60fps = exact 600 frames
    const neo600 = computeMobileSafeVideoParams(
      { width: 832, height: 480, durationSec: 10, fps: 60, steps: 20, cfgScale: 7.0, seed: 100 },
      12,
      'neodragon'
    );
    assert.equal(neo600.fps, 60);
    assert.equal(neo600.videoFrames, 600);

    // Ensure ssd_1b_clip_* is never bound to Neodragon DiT clip_l / clip_g slots
    const wrongClipVault = [
      { path: '/vault/encoders/ssd_1b_clip_l.tflite', name: 'ssd_1b_clip_l.tflite', sizeBytes: 1, category: 'encoders' },
      { path: '/vault/encoders/ssd_1b_clip_g.tflite', name: 'ssd_1b_clip_g.tflite', sizeBytes: 1, category: 'encoders' },
    ];
    const neoWrong = resolveLocalVideoModelBundle(baseSettings, wrongClipVault, 'neodragon');
    assert.equal(neoWrong.neodragonPaths?.clipLEncoder, undefined);
    assert.equal(neoWrong.neodragonPaths?.clipGEncoder, undefined);
    assert.equal(neoWrong.neodragonPaths?.ssd1bClipL, '/vault/encoders/ssd_1b_clip_l.tflite');
  });

  it('MiniMax-H3 CFG 1.0 · 24fps · 17k+5 프레임 · 32px 정렬 · Visual/Audio VAE 분리를 검증한다', () => {
    assert.equal(snapMiniMaxH3FrameCount(22, 124), 22);
    assert.equal(snapMiniMaxH3FrameCount(56, 124), 56);
    assert.equal(snapMiniMaxH3FrameCount(50, 124), 56);

    const h3Params = computeMobileSafeVideoParams(
      { width: 640, height: 384, durationSec: 2, fps: 16, steps: 20, cfgScale: 5.0, seed: 7 },
      16,
      'minimax_h3'
    );
    assert.equal(h3Params.width % 32, 0);
    assert.equal(h3Params.height % 32, 0);
    assert.equal(h3Params.fps, 24);
    assert.equal(h3Params.cfgScale, 1.0);
    assert.equal(h3Params.flowShift, 12.0);
    assert.equal((h3Params.videoFrames - 5) % 17, 0);

    const h3Vault = [
      { path: '/vault/checkpoints/minimax_h3_fl2va-Q4_K_M.gguf', name: 'minimax_h3_fl2va-Q4_K_M.gguf', sizeBytes: 1, category: 'checkpoints' },
      { path: '/vault/vae/minimax_h3_audio_vae_fp32.safetensors', name: 'minimax_h3_audio_vae_fp32.safetensors', sizeBytes: 1, category: 'vae' },
      { path: '/vault/encoders/qwen3vl_32b_minimax_h3-Q4_K_M.gguf', name: 'qwen3vl_32b_minimax_h3-Q4_K_M.gguf', sizeBytes: 1, category: 'encoders' },
    ];
    const h3MissingVisual = resolveLocalVideoModelBundle(baseSettings, h3Vault, 'minimax_h3');
    assert.equal(h3MissingVisual.ready, false);
    assert.equal(h3MissingVisual.vaePath, undefined);
    assert.equal(h3MissingVisual.audioVaePath, '/vault/vae/minimax_h3_audio_vae_fp32.safetensors');

    const h3Full = resolveLocalVideoModelBundle(
      baseSettings,
      [
        ...h3Vault,
        { path: '/vault/vae/minimax_h3_video_vae_fp16.safetensors', name: 'minimax_h3_video_vae_fp16.safetensors', sizeBytes: 1, category: 'vae' },
        { path: '/vault/encoders/mmh3-4b-ClipProj-v3.1.safetensors', name: 'mmh3-4b-ClipProj-v3.1.safetensors', sizeBytes: 1, category: 'encoders' },
      ],
      'minimax_h3'
    );
    assert.equal(h3Full.ready, true);
    assert.equal(h3Full.vaePath, '/vault/vae/minimax_h3_video_vae_fp16.safetensors');
    assert.equal(h3Full.audioVaePath, '/vault/vae/minimax_h3_audio_vae_fp32.safetensors');
    assert.equal(h3Full.embeddingsConnectorsPath, '/vault/encoders/mmh3-4b-ClipProj-v3.1.safetensors');
  });
});
