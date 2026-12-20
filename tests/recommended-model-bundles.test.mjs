import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ALL_RECOMMENDED_MODEL_BUNDLES,
  RECOMMENDED_IMAGE_BUNDLES,
  RECOMMENDED_VIDEO_BUNDLES,
  buildMissingBundleDownloadItems,
  buildMissingCompanionItemsForRepoFile,
  evaluateRecommendedBundleStatus,
  getRecommendedBundleByKey,
} from '../src/utils/recommendedModelBundles.ts';
import {
  computeMobileSafeVideoParams,
  resolveLocalVideoModelBundle,
  sanitizeLocalVideoErrorMessage,
} from '../src/utils/localVideoBackend.ts';
import { RECOMMENDED_VIDEO_MODELS } from '../src/utils/videoModelCatalog.ts';

describe('추천 모델 번들 단일 출하 계약 (자동 번들 · 공유 재사용 · 정직 상태 · 검증 기본값)', () => {
  it('모든 추천 영상·이미지 모델에 필수 구성품 정의와 검증 기본 프리셋이 누락 없이 정의된다', () => {
    assert.ok(RECOMMENDED_VIDEO_BUNDLES.length >= 4);
    assert.ok(RECOMMENDED_IMAGE_BUNDLES.length >= 2);

    for (const rec of RECOMMENDED_VIDEO_MODELS) {
      const spec = getRecommendedBundleByKey(rec.modelKey);
      assert.ok(spec, `추천 영상 모델 ${rec.modelKey} 번들 정의가 누락되었습니다.`);
      assert.ok(spec.defaultPreset, `${rec.modelKey} 기본 프리셋이 누락되었습니다.`);
    }

    for (const bundle of ALL_RECOMMENDED_MODEL_BUNDLES) {
      const requiredAssets = bundle.assets.filter((a) => a.required);
      assert.ok(requiredAssets.length >= 3, `${bundle.id} 필수 구성품 정의가 부족합니다.`);
      for (const asset of bundle.assets) {
        assert.ok(asset.id && asset.label && asset.fileName);
        assert.ok(/^https:\/\/huggingface\.co\//.test(asset.downloadUrl));
        assert.ok(['checkpoints', 'vae', 'encoders'].includes(asset.sdCategory));
        assert.ok(asset.matchPatterns.length > 0);
      }
      assert.ok(bundle.defaultPreset.width >= 256);
      assert.ok(bundle.defaultPreset.height >= 256);
      assert.ok(bundle.defaultPreset.steps >= 1);
      assert.ok(bundle.defaultPreset.summaryLabel.length > 0);
    }

    const neo = getRecommendedBundleByKey('neodragon');
    assert.equal(neo?.defaultPreset.width, 512);
    assert.equal(neo?.defaultPreset.height, 320);
    assert.equal(neo?.defaultPreset.fps, 8);
    assert.equal(neo?.defaultPreset.videoFrames, 9);
    assert.equal(neo?.defaultPreset.steps, 3);
    assert.equal(neo?.defaultPreset.fixedResolution, true);
  });

  it('Neodragon 일부 누락/완비 판정과 I2V·T2V 선택 구성품 분리가 정직하게 동작한다', () => {
    const empty = evaluateRecommendedBundleStatus('neodragon', []);
    assert.equal(empty?.installState, 'not_installed');
    assert.equal(empty?.ready, false);
    assert.equal(empty?.installedRequiredCount, 0);
    assert.equal(empty?.totalRequiredCount, 12);

    const partialVault = [
      { path: '/vault/checkpoints/dit_stage0_10x16_int4.tflite', name: 'dit_stage0_10x16_int4.tflite', sizeBytes: 855_641_104, category: 'checkpoints' },
    ];
    const partial = evaluateRecommendedBundleStatus('neodragon', partialVault);
    assert.equal(partial?.installState, 'partial');
    assert.equal(partial?.ready, false);
    assert.equal(partial?.installedRequiredCount, 1);
    assert.equal(partial?.missingRequiredAssets.length, 11);

    const missingOneTokenizer = [
      { path: '/vault/checkpoints/dit_stage0_10x16_int4.tflite', name: 'dit_stage0_10x16_int4.tflite', sizeBytes: 1, category: 'checkpoints' },
      { path: '/vault/checkpoints/dit_stage1_20x32_int4.tflite', name: 'dit_stage1_20x32_int4.tflite', sizeBytes: 1, category: 'checkpoints' },
      { path: '/vault/checkpoints/dit_stage2_40x64_int4.tflite', name: 'dit_stage2_40x64_int4.tflite', sizeBytes: 1, category: 'checkpoints' },
      { path: '/vault/encoders/dt5_text_encoder.tflite', name: 'dt5_text_encoder.tflite', sizeBytes: 1, category: 'encoders' },
      { path: '/vault/encoders/context_adapter_dynamic_int8.tflite', name: 'context_adapter_dynamic_int8.tflite', sizeBytes: 1, category: 'encoders' },
      { path: '/vault/encoders/clip_l_text_encoder.tflite', name: 'clip_l_text_encoder.tflite', sizeBytes: 1, category: 'encoders' },
      { path: '/vault/encoders/clip_g_text_encoder_int8.tflite', name: 'clip_g_text_encoder_int8.tflite', sizeBytes: 1, category: 'encoders' },
      { path: '/vault/vae/causal_video_vae_encoder_320x512_conv2d.tflite', name: 'causal_video_vae_encoder_320x512_conv2d.tflite', sizeBytes: 1, category: 'vae' },
      { path: '/vault/vae/causal_video_vae_decoder.tflite', name: 'causal_video_vae_decoder.tflite', sizeBytes: 1, category: 'vae' },
      { path: '/vault/encoders/clip_merges.txt', name: 'clip_merges.txt', sizeBytes: 1, category: 'encoders' },
      { path: '/vault/encoders/t5_spiece.model', name: 't5_spiece.model', sizeBytes: 1, category: 'encoders' },
    ];
    const missingTok = evaluateRecommendedBundleStatus('neodragon', missingOneTokenizer);
    assert.equal(missingTok?.installState, 'partial');
    assert.equal(missingTok?.ready, false);
    assert.equal(missingTok?.missingRequiredAssets.length, 1);
    assert.equal(missingTok?.missingRequiredAssets[0].fileName, 'clip_vocab.json');

    const fullI2vVault = [
      ...missingOneTokenizer,
      { path: '/vault/encoders/clip_vocab.json', name: 'clip_vocab.json', sizeBytes: 1, category: 'encoders' },
    ];
    const readyI2v = evaluateRecommendedBundleStatus('neodragon', fullI2vVault);
    assert.equal(readyI2v?.installState, 'installed');
    assert.equal(readyI2v?.ready, true);
    assert.equal(readyI2v?.i2vReady, true);
    assert.equal(readyI2v?.t2vReady, false);

    const t2vDl = buildMissingBundleDownloadItems('neodragon', fullI2vVault, [], {
      optionalGroup: 't2v_first_frame',
    });
    assert.equal(t2vDl.items.length, 4);
  });

  it('Wan 2.2 5B는 FLUX t5xxl을 오매칭하지 않고 Wan 2.2 14B와 UMT5 인코더를 중복 없이 재사용한다', () => {
    const fluxOnlyVault = [
      { path: '/vault/checkpoints/Wan2.2-TI2V-5B-Q4_K_M.gguf', name: 'Wan2.2-TI2V-5B-Q4_K_M.gguf', sizeBytes: 1, category: 'checkpoints' },
      { path: '/vault/encoders/t5-v1_1-xxl-encoder-Q4_K_M.gguf', name: 't5-v1_1-xxl-encoder-Q4_K_M.gguf', sizeBytes: 1, category: 'encoders' },
    ];
    const wan5Partial = evaluateRecommendedBundleStatus('wan22_5b', fluxOnlyVault);
    assert.equal(wan5Partial?.installState, 'partial');
    assert.equal(wan5Partial?.installedRequiredCount, 1);
    assert.equal(wan5Partial?.missingRequiredAssets.length, 2);

    const wan5Bundle = resolveLocalVideoModelBundle({ sdStudio: { models: [] } }, fluxOnlyVault, 'wan22_5b');
    assert.equal(wan5Bundle.installState, 'partial');
    assert.equal(wan5Bundle.ready, false);

    const withSharedUmt5 = [
      ...fluxOnlyVault,
      { path: '/vault/vae/Wan2.2_VAE.safetensors', name: 'Wan2.2_VAE.safetensors', sizeBytes: 1, category: 'vae' },
      { path: '/vault/encoders/umt5-xxl-encoder-Q4_K_M.gguf', name: 'umt5-xxl-encoder-Q4_K_M.gguf', sizeBytes: 1, category: 'encoders' },
    ];
    const wan5Ready = evaluateRecommendedBundleStatus('wan22_5b', withSharedUmt5);
    assert.equal(wan5Ready?.installState, 'installed');
    assert.equal(wan5Ready?.ready, true);

    // Wan 2.2 14B should automatically reuse umt5-xxl-encoder-Q4_K_M.gguf and NOT queue it again!
    const wan14Missing = buildMissingBundleDownloadItems('wan22_14b', withSharedUmt5);
    assert.equal(
      wan14Missing.items.some((i) => /umt5/i.test(i.fileName)),
      false,
      '이미 설치된 공용 UMT5 인코더는 중복 다운로드하지 않아야 합니다.'
    );
    assert.ok(wan14Missing.reusedSharedLabels.some((l) => /UMT5/i.test(l)));
  });

  it('추천 이미지 모델(Z-Image Turbo · FLUX.1 Schnell)도 공용 AE VAE를 재사용하고 누락 짝꿍만 자동 큐에 추가한다', () => {
    const zImageInstalled = [
      { path: '/vault/checkpoints/z_image_turbo-Q4_K.gguf', name: 'z_image_turbo-Q4_K.gguf', sizeBytes: 1, category: 'checkpoints' },
      { path: '/vault/vae/ae.safetensors', name: 'ae.safetensors', sizeBytes: 1, category: 'vae' },
      { path: '/vault/encoders/Qwen3-4B-Q4_K_M.gguf', name: 'Qwen3-4B-Q4_K_M.gguf', sizeBytes: 1, category: 'encoders' },
    ];
    const zEval = evaluateRecommendedBundleStatus('z_image_turbo', zImageInstalled);
    assert.equal(zEval?.installState, 'installed');

    // Downloading FLUX Schnell main file should reuse ae.safetensors and only queue clip_l + t5xxl
    const fluxComp = buildMissingCompanionItemsForRepoFile(
      'city96/FLUX.1-schnell-gguf',
      'flux1-schnell-Q4_K_S.gguf',
      zImageInstalled
    );
    assert.equal(fluxComp.bundle?.modelKey, 'flux_schnell');
    assert.equal(fluxComp.companionItems.length, 2);
    assert.equal(
      fluxComp.companionItems.some((i) => i.fileName === 'ae.safetensors'),
      false
    );
    assert.ok(fluxComp.reusedSharedLabels.some((l) => /AE VAE/i.test(l)));
  });

  it('원시 Java 클래스명 오류는 자연스러운 한국어 안내로 변환되고 모델별 기본 flowShift가 적용된다', () => {
    const cleaned = sanitizeLocalVideoErrorMessage(
      new Error('com.korastudio.app.NeodragonVideoEngine$ClipBpeTokenizer')
    );
    assert.equal(cleaned.includes('com.korastudio'), false);
    assert.equal(cleaned.includes('$ClipBpeTokenizer'), false);
    assert.ok(cleaned.includes('토크나이저'));

    const wan14Params = computeMobileSafeVideoParams(
      { width: 640, height: 384, durationSec: 2, fps: 16, steps: 20, cfgScale: 5.0, seed: 1 },
      16,
      'wan22_14b'
    );
    assert.equal(wan14Params.flowShift, 5.0);

    const h3Bundle = getRecommendedBundleByKey('minimax_h3');
    assert.equal(h3Bundle?.defaultPreset.fps, 24);
    assert.equal(h3Bundle?.defaultPreset.cfgScale, 1.0);
    assert.equal(h3Bundle?.defaultPreset.flowShift, 12.0);
    assert.equal(h3Bundle?.defaultPreset.fixedFps, true);
    assert.equal(h3Bundle?.defaultPreset.fixedCfg, true);

    // unsloth/Wan2.2-TI2V-5B-GGUF should also trigger companion auto-bundling
    const unslothComp = buildMissingCompanionItemsForRepoFile(
      'unsloth/Wan2.2-TI2V-5B-GGUF',
      'Wan2.2-TI2V-5B-Q4_K_M.gguf',
      []
    );
    assert.equal(unslothComp.bundle?.modelKey, 'wan22_5b');
    assert.equal(unslothComp.companionItems.length, 2);
  });
});
