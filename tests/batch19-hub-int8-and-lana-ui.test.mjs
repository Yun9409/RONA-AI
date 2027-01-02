import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  isModelWeightFileName,
  isPreQuantized8BitModelFile,
  resolveCivitaiFileRuntimeBadge,
  resolveMobileHubAutoConvertWeightType,
  runMobileHubQ4ConversionJob,
  shouldTriggerMobileHubQ4Conversion,
} from '../src/utils/modelHubQ4Convert.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WORKSPACE_ROOT = path.resolve(ROOT, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Batch 19: Mobile Model Hub 8-bit original preservation, banner/badge cleanup & Lana header', () => {
  it('1) isPreQuantized8BitModelFile detects INT8/CONVROT8/FP8/MXFP8/E4M3/E5M2/i8/f8 and ignores uncompressed models', () => {
    const preQuantizedCases = [
      { fileName: 'Dirty-MossV3-CONVROT8.safetensors' },
      { fileName: '1111_hina_MOSSImage_R4A_int8_convrot.safetensors' },
      { fileName: 'MOSS_Image_FP8_E4M3FN.safetensors' },
      { fileName: 'juggernaut_moss_mxfp8.safetensors' },
      { fileName: 'model_float8.safetensors' },
      { fileName: 'dit_f8_e4m3.safetensors' },
      { fileName: 'dit_f8_e5m2.safetensors' },
      { fileName: 'anima_e4m3_weights.safetensors' },
      { fileName: 'anima_e5m2_weights.safetensors' },
      { fileName: 'model-i8.safetensors' },
      { fileName: 'model_f8.safetensors' },
      { fileName: 'plain_model.safetensors', fp: 'fp8' },
      { fileName: 'plain_model.safetensors', displayName: 'MOSS INT8 Edition' },
      { filePath: '/vault/sd_models/checkpoints/Dirty-MossV3-CONVROT8.safetensors' },
    ];
    for (const c of preQuantizedCases) {
      assert.equal(
        isPreQuantized8BitModelFile(c),
        true,
        `Expected 8-bit pre-quantized detection for ${JSON.stringify(c)}`
      );
    }

    const uncompressedCases = [
      { fileName: 'Dirty-MossV3.safetensors' },
      { fileName: 'MOSS_winpic_bf16_1.2.safetensors' },
      { fileName: 'flux_dev_fp16.safetensors', fp: 'fp16' },
      { fileName: 'sdxl_base_fp32.safetensors', fp: 'fp32' },
      { fileName: 'cf8a_custom_model.safetensors' },
      { fileName: 'z_image_v2.sft' },
    ];
    for (const c of uncompressedCases) {
      assert.equal(
        isPreQuantized8BitModelFile(c),
        false,
        `Expected non-8-bit model for ${JSON.stringify(c)}`
      );
    }
  });

  it('2) shouldTriggerMobileHubQ4Conversion triggers conversion for both 8-bit (q8_0) and BF16/FP16 (q4_0) models', () => {
    const eightBitFiles = [
      'Dirty-MossV3-CONVROT8.safetensors',
      '1111_hina_MOSSImage_R4A_int8_convrot.safetensors',
      'MOSS_Image_FP8_E4M3FN.safetensors',
    ];
    for (const fileName of eightBitFiles) {
      assert.equal(
        shouldTriggerMobileHubQ4Conversion({
          isNative: true,
          role: 'sd_dit',
          filePath: `/vault/sd_models/checkpoints/${fileName}`,
          fileName,
          autoConvertQ4Enabled: true,
        }),
        true,
        `Mobile auto conversion must trigger for 8-bit file: ${fileName}`
      );
      assert.equal(
        resolveMobileHubAutoConvertWeightType({ fileName }),
        'q8_0',
        `Mobile auto conversion must select q8_0 for 8-bit file: ${fileName}`
      );
    }

    // Even when filename is neutral, fp hint promotes to q8_0
    assert.equal(
      shouldTriggerMobileHubQ4Conversion({
        isNative: true,
        role: 'sd_checkpoint',
        filePath: '/vault/sd_models/checkpoints/model.safetensors',
        fileName: 'model.safetensors',
        fp: 'fp8',
        autoConvertQ4Enabled: true,
      }),
      true
    );
    assert.equal(
      resolveMobileHubAutoConvertWeightType({
        fileName: 'model.safetensors',
        fp: 'fp8',
      }),
      'q8_0'
    );

    // Uncompressed BF16 / FP16 / standard safetensors still convert to Q4_0 on mobile
    const convertedOriginals = [
      'Dirty-MossV3.safetensors',
      'MOSS_winpic_bf16_1.2.safetensors',
      'illustrious_fp16.safetensors',
    ];
    for (const fileName of convertedOriginals) {
      assert.equal(
        shouldTriggerMobileHubQ4Conversion({
          isNative: true,
          role: 'sd_dit',
          filePath: `/vault/sd_models/checkpoints/${fileName}`,
          fileName,
          autoConvertQ4Enabled: true,
        }),
        true,
        `Mobile auto Q4 conversion must run for uncompressed model: ${fileName}`
      );
    }

    // resolveMobileHubAutoConvertWeightType includes convrot8 compatibility
    assert.equal(
      resolveMobileHubAutoConvertWeightType({ fileName: 'Dirty-MossV3-CONVROT8.safetensors' }),
      'q8_0'
    );
    assert.equal(
      resolveMobileHubAutoConvertWeightType({
        fileName: '1111_hina_MOSSImage_R4A_int8_convrot.safetensors',
      }),
      'q8_0'
    );
    assert.equal(
      resolveMobileHubAutoConvertWeightType({ fileName: 'Dirty-MossV3.safetensors' }),
      'q4_0'
    );
    assert.equal(
      resolveMobileHubAutoConvertWeightType({ fileName: 'MOSS_winpic_bf16_1.2.safetensors' }),
      'q4_0'
    );
  });

  it('3) Civitai file badge hides runtimeTag for non-model files and shows Q8_0 자동 변환 for 8-bit mobile models', () => {
    const nonModelFiles = [
      'workflow.json',
      'readme.txt',
      'config.yaml',
      'presets.yml',
      'archive.zip',
      'sample.png',
      'preview.webp',
      'thumb.jpg',
    ];
    for (const fileName of nonModelFiles) {
      assert.equal(isModelWeightFileName(fileName), false);
      assert.equal(
        resolveCivitaiFileRuntimeBadge({
          fileName,
          runtimeTag: 'DiT · q4_0',
          isNative: true,
          targetRole: 'sd_dit',
        }),
        null,
        `Non-model file ${fileName} must hide runtimeTag badge`
      );
      assert.equal(
        resolveCivitaiFileRuntimeBadge({
          fileName,
          runtimeTag: 'DiT · q4_0',
          isNative: false,
          targetRole: 'sd_dit',
        }),
        null,
        `Non-model file ${fileName} must hide runtimeTag badge on desktop too`
      );
    }

    assert.equal(
      resolveCivitaiFileRuntimeBadge({
        fileName: 'Dirty-MossV3-CONVROT8.safetensors',
        runtimeTag: 'DiT · q4_0',
        isNative: true,
        targetRole: 'sd_dit',
      }),
      'Q8_0 자동 변환'
    );
    assert.equal(
      resolveCivitaiFileRuntimeBadge({
        fileName: 'MOSS_Image_FP8_E4M3FN.safetensors',
        fp: 'fp8',
        runtimeTag: 'DiT · q4_0',
        isNative: true,
        targetRole: 'sd_checkpoint',
      }),
      'Q8_0 자동 변환'
    );
    assert.equal(
      resolveCivitaiFileRuntimeBadge({
        fileName: 'Dirty-MossV3.safetensors',
        fp: 'bf16',
        runtimeTag: 'DiT · q4_0',
        isNative: true,
        targetRole: 'sd_dit',
      }),
      'DiT · q4_0'
    );
    assert.equal(
      resolveCivitaiFileRuntimeBadge({
        fileName: 'MOSS_winpic_bf16_1.2.safetensors',
        runtimeTag: 'DiT · q4_0',
        isNative: true,
        targetRole: 'sd_dit',
      }),
      'DiT · q4_0'
    );
    assert.equal(
      resolveCivitaiFileRuntimeBadge({
        fileName: 'Dirty-MossV3-CONVROT8.safetensors',
        runtimeTag: 'DiT · q4_0',
        isNative: false,
        targetRole: 'sd_dit',
      }),
      'DiT · q4_0'
    );
  });

  it('4) ModelHubPanel banners, modelHubDownloader call site & modelHubQ4Convert messages remove truncation and internal binary names', async () => {
    const hubPanel = readNorm('src/components/ModelHubPanel.tsx');
    const downloader = readNorm('src/utils/modelHubDownloader.ts');
    const q4Convert = readNorm('src/utils/modelHubQ4Convert.ts');

    // Mobile banner copy, wrapping, and slim 38px+ toggle
    assert.ok(hubPanel.includes('다운로드 후 Q4_0 자동 변환'));
    assert.ok(
      hubPanel.includes(
        'BF16·FP16 대용량 모델은 Q4_0으로 자동 압축하고 INT8·FP8 모델은 Q8_0 GGUF로 자동 변환합니다.'
      )
    );
    assert.equal(hubPanel.includes('기기 sd-cli로'), false);

    // PC banner copy without parentheses or truncation
    assert.ok(hubPanel.includes('PC 다운로드 후 GGUF 자동 변환'));
    assert.ok(
      hubPanel.includes('PC에서 받은 safetensors 모델을 지정 등급의 GGUF로 자동 변환합니다.')
    );
    assert.equal(hubPanel.includes('다운로드 후 GGUF 자동 변환 (PC)'), false);
    assert.equal(hubPanel.includes('.safetensors(BF16·FP16·FP8·INT8)'), false);

    // Extract banner section and ensure leading-snug + min-h-[38px] and no truncate on banner text
    const bannerStart = hubPanel.indexOf('다운로드 후 Q4_0 자동 변환');
    const bannerEnd = hubPanel.indexOf('PC_SD_CONVERT_GRADE_OPTIONS.map', bannerStart);
    assert.ok(bannerStart > 0 && bannerEnd > bannerStart);
    const bannerBlock = hubPanel.slice(bannerStart - 160, bannerEnd);
    assert.equal(bannerBlock.includes('truncate'), false, 'Auto-convert banners must not truncate copy');
    assert.ok(bannerBlock.includes('leading-snug'));
    assert.ok(bannerBlock.includes('min-h-[38px]'));

    // Civitai badge helper wired in ModelHubPanel
    assert.ok(hubPanel.includes('resolveCivitaiFileRuntimeBadge'));

    // modelHubDownloader passes fileName & displayName
    assert.match(
      downloader,
      /shouldTriggerMobileHubQ4Conversion\(\{[\s\S]*?filePath:\s*ev\.filePath,[\s\S]*?fileName:\s*ev\.fileName,[\s\S]*?displayName:\s*ev\.displayName,/
    );

    // modelHubQ4Convert progress/error messages remove parenthesized binary labels
    assert.equal(q4Convert.includes('GGUF 변환 도구(sd-cli)'), false);
    assert.equal(q4Convert.includes('GGUF 변환 도구(libsd_cli.so)'), false);
    assert.ok(q4Convert.includes('GGUF 변환 도구 확인 중...'));

    const states = [];
    const res = await runMobileHubQ4ConversionJob(
      {
        getEngineStatus: async () => ({ hasSdCliBinary: false }),
        convertSdModel: async () => {
          throw new Error('should not invoke');
        },
        onStateChange: (st) => states.push(st),
        onConverted: () => {},
      },
      {
        role: 'sd_dit',
        displayName: 'Dirty Moss',
        fileName: 'Dirty-MossV3.safetensors',
        inputPath: '/vault/sd_models/checkpoints/Dirty-MossV3.safetensors',
      }
    );
    assert.equal(res.ok, false);
    assert.equal(states[0].progressLine, 'GGUF 변환 도구 확인 중...');
    assert.equal(res.error?.includes('libsd_cli.so'), false);
    assert.match(res.error || '', /GGUF 변환 도구가 현재 앱에 없거나 실행할 수 없어/);

    // Protected artifacts unchanged & version synced to 1.0.425 / 525
    const lock = JSON.parse(readNorm('rona-artifacts.lock.json'));
    assert.equal(lock.artifacts['rona-engine-sdcpp']?.version, '1.0.6');
    assert.equal(lock.artifacts['rona-core-image-hub']?.version, '1.0.24');
    const pkg = JSON.parse(readNorm('package.json'));
    assert.equal(pkg.version, '1.0.425');
    const gradle = readNorm('android/app/build.gradle');
    assert.ok(gradle.includes('com.rona:rona-engine-mlkit-genai:1.0.1'));
    assert.match(gradle, /ronaDefaultVersionCode\s*=\s*525/);
    assert.match(gradle, /ronaDefaultVersionName\s*=\s*'1\.0\.425'/);
  });

  it('5) Sibling rona-mod-lana header layout and accessibility labels are aligned (when present)', () => {
    const lanaAppPath = path.join(WORKSPACE_ROOT, 'rona-mod-lana', 'src', 'App.tsx');
    const lanaComposerPath = path.join(
      WORKSPACE_ROOT,
      'rona-mod-lana',
      'src',
      'components',
      'LanaPromptComposer.tsx'
    );
    const lanaSamplingPath = path.join(
      WORKSPACE_ROOT,
      'rona-mod-lana',
      'src',
      'components',
      'LanaSamplingCard.tsx'
    );
    if (!existsSync(lanaAppPath)) return;

    const lanaApp = readFileSync(lanaAppPath, 'utf8').replace(/\r\n/g, '\n');
    const headerStart = lanaApp.indexOf('<header');
    const headerEnd = lanaApp.indexOf('</header>', headerStart);
    assert.ok(headerStart > 0 && headerEnd > headerStart);
    const headerBlock = lanaApp.slice(headerStart, headerEnd);

    // Duplicate gallery button removed from header card
    assert.equal(headerBlock.includes('window.rona?.gallery.open()'), false);
    assert.equal(headerBlock.includes('통합 갤러리 열기'), false);

    // 3 equal-width buttons with 44px touch target and clear labels
    assert.ok(headerBlock.includes('grid grid-cols-3 gap-2 w-full'));
    assert.ok(headerBlock.includes('min-h-[44px]'));
    assert.ok(headerBlock.includes('whitespace-nowrap'));
    assert.ok(headerBlock.includes('>모델 설정<'));
    assert.ok(headerBlock.includes('>모델 허브<'));
    assert.ok(headerBlock.includes('>이미지 검색<'));

    // Explicit aria-label added for form controls
    const composerSrc = readFileSync(lanaComposerPath, 'utf8').replace(/\r\n/g, '\n');
    assert.ok(composerSrc.includes('aria-label="긍정 프롬프트"'));
    assert.ok(composerSrc.includes('aria-label="부정 프롬프트"'));
    assert.ok(composerSrc.includes('aria-label="긍정 프롬프트 접두사"'));
    assert.ok(composerSrc.includes('aria-label="부정 프롬프트 접두사"'));

    const samplingSrc = readFileSync(lanaSamplingPath, 'utf8').replace(/\r\n/g, '\n');
    assert.ok(samplingSrc.includes('aria-label="샘플러"'));
    assert.ok(samplingSrc.includes('aria-label="스케줄러"'));
  });
});
