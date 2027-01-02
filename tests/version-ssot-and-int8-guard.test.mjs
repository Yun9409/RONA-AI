import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  applyConvertedQ4PathToSdStudio,
  isPreQuantized8BitModelFile,
  resolveCivitaiFileRuntimeBadge,
  resolveMobileHubAutoConvertWeightType,
  shouldTriggerMobileHubQ4Conversion,
  shouldTriggerPcHubGgufConversion,
} from '../src/utils/modelHubQ4Convert.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('v1.0.425: Version SSOT, full-path INT8/FP8 q8_0 auto-promotion & UI/glass/color unification', () => {
  it('1) package.json, android/app/build.gradle, and build-android-apk.yml share package.json as version SSOT (1.0.425 / 525) and pin core-image-hub 1.0.24', () => {
    const pkg = JSON.parse(readNorm('package.json'));
    assert.equal(pkg.version, '1.0.425');
    const verParts = pkg.version.match(/^(\d+)\.(\d+)\.(\d+)$/);
    assert.ok(verParts, 'package.json version must be semver major.minor.patch');
    const expectedCode = 100 + Number(verParts[3]);
    assert.equal(expectedCode, 525);

    const gradle = readNorm('android/app/build.gradle');
    assert.match(gradle, /file\(['"]\.\.\/\.\.\/package\.json['"]\)/);
    assert.match(gradle, /JsonSlurper/);
    assert.match(gradle, /ronaDefaultVersionName\s*=\s*'1\.0\.425'/);
    assert.match(gradle, /ronaDefaultVersionCode\s*=\s*525/);
    assert.match(gradle, /100\s*\+\s*verMatcher\[0\]\[3\]\.toInteger\(\)/);
    assert.match(gradle, /versionCode\(\(project\.findProperty\('koraVersionCode'\)\s*\?:\s*ronaDefaultVersionCode\.toString\(\)\)\.toInteger\(\)\)/);
    assert.match(gradle, /versionName\(project\.findProperty\('koraVersionName'\)\s*\?:\s*ronaDefaultVersionName\)/);

    const workflow = readNorm('.github/workflows/build-android-apk.yml');
    assert.equal(
      workflow.includes('GITHUB_RUN_NUMBER'),
      false,
      'build-android-apk.yml must not compute version from GITHUB_RUN_NUMBER'
    );
    assert.match(workflow, /require\(['"]\.\/package\.json['"]\)\.version\.trim\(\)/);
    assert.match(workflow, /require\(['"]\.\.\/package\.json['"]\)\.version\.trim\(\)/);
    const codeFormulaMatches = workflow.match(/VERSION_CODE=\$\(\(100\s*\+\s*10#\$VERSION_PATCH\)\)/g) || [];
    assert.equal(codeFormulaMatches.length, 2, 'Both manifest and APK steps must derive VERSION_CODE = 100 + patch');

    const lock = JSON.parse(readNorm('rona-artifacts.lock.json'));
    assert.equal(lock.artifacts['rona-core-image-hub']?.version, '1.0.24');
    assert.equal(lock.artifacts['rona-core-image-hub']?.tag, 'v1.0.24');
    assert.equal(
      pkg.dependencies['@rona/core-image-hub'],
      'file:.rona-packages/rona-core-image-hub-1.0.24.tgz'
    );
  });

  it('2) KoraOnDevicePlugin.java detects 8-bit models by name/path and .safetensors header dtypes and promotes q4_* -> q8_0 in both convertSdModel and startSdServer', () => {
    const javaSrc = readNorm('android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java');

    const helperStart = javaSrc.indexOf('private static boolean isPreQuantized8BitModelFile(File file)');
    assert.ok(helperStart > 0, 'isPreQuantized8BitModelFile(File file) helper must exist');
    const helperEnd = javaSrc.indexOf('private static boolean isConvertibleSourceModelPath(String path)', helperStart);
    assert.ok(helperEnd > helperStart);
    const helperBlock = javaSrc.slice(helperStart - 450, helperEnd);

    for (const token of [
      'int8_convrot',
      'convrot8',
      'int8',
      'fp8',
      'mxfp8',
      'float8',
      'f8_e4m3',
      'f8_e5m2',
      'e4m3',
      'e5m2',
      'i8|f8',
    ]) {
      assert.ok(helperBlock.includes(token), `Java helper missing 8-bit token pattern: ${token}`);
    }
    assert.ok(helperBlock.includes('.safetensors'));
    assert.ok(helperBlock.includes('.sft'));
    assert.match(helperBlock, /8L\s*\*\s*1024L\s*\*\s*1024L/);
    assert.ok(helperBlock.includes('"I8"'));
    assert.ok(helperBlock.includes('"U8"'));
    assert.ok(helperBlock.includes('"F8_E4M3"'));
    assert.ok(helperBlock.includes('"F8_E5M2"'));

    // convertSdModel entry point promotes 8-bit q4_* requests to q8_0 and returns actual weightType
    const convStart = javaSrc.indexOf('public void convertSdModel(PluginCall call)');
    assert.ok(convStart > 0, 'convertSdModel method must exist');
    const convEnd = javaSrc.indexOf('private String resolveSdFileInRoot(', convStart);
    assert.ok(convEnd > convStart);
    const convSlice = javaSrc.slice(convStart, convEnd);
    assert.ok(
      convSlice.includes('final boolean inputIsPreQuant8Bit = isPreQuantized8BitModelFile(inputFile);'),
      'convertSdModel must inspect inputFile with isPreQuantized8BitModelFile (name + safetensors header)'
    );
    assert.ok(
      convSlice.includes('if (inputIsPreQuant8Bit && requestedSub8Bit)'),
      'convertSdModel must guard sub-8-bit requests for 8-bit models'
    );
    assert.ok(
      convSlice.includes('normType = "q8_0";'),
      'convertSdModel must promote sub-8-bit requests to q8_0'
    );
    assert.ok(
      convSlice.includes('ret.put("weightType", normType);'),
      'convertSdModel must return applied weightType in result JSON'
    );

    // startSdServer promotes convertible 8-bit models to effConvertWeightType="q8_0" while blocking q4 reuse/conversion
    const startSdIdx = javaSrc.indexOf('final boolean primaryIsPreQuant8Bit =');
    assert.ok(startSdIdx > 0, 'startSdServer must evaluate primaryIsPreQuant8Bit');
    const startSdSlice = javaSrc.slice(startSdIdx, startSdIdx + 17000);
    assert.ok(
      startSdSlice.includes('final String effConvertWeightType;'),
      'startSdServer must compute effConvertWeightType'
    );
    assert.ok(
      startSdSlice.includes('[SD] Pre-quantized 8-bit model detected; promoting auto GGUF conversion to '),
      'startSdServer must emit 8-bit q8_0 promotion diagnostic log'
    );
    assert.ok(
      startSdSlice.includes('if (primaryIsPreQuant8Bit && primaryHasConvertibleSource)'),
      'startSdServer must promote convertible 8-bit models to q8_0'
    );
    const effBlocks = startSdSlice.match(/if\s*\(isQuantizedGgufWeightType\(effConvertWeightType\)\)/g) || [];
    assert.equal(
      effBlocks.length,
      2,
      'startSdServer must use effConvertWeightType for both existing GGUF reuse and convertSdModelInternal'
    );
    assert.match(
      startSdSlice,
      /effServerWeightType\s*=\s*\(primaryIsGguf\s*\|\|\s*primaryIsPreQuant8Bit\)\s*\?\s*""\s*:\s*normWeightType;/
    );
  });

  it('3) Full TS/UI pipeline promotes all 8-bit models to q8_0 on mobile while preserving raw 8-bit execution on PC server', () => {
    const eightBitFiles = [
      'Dirty-MossV3-CONVROT8.safetensors',
      '1111_hina_MOSSImage_R4A_int8_convrot.safetensors',
      'MOSS_Image_FP8_E4M3FN.safetensors',
      'juggernaut_mxfp8.safetensors',
      'dit_float8.safetensors',
      'flux_f8_e4m3.safetensors',
      'flux_f8_e5m2.safetensors',
      'anima_e4m3.safetensors',
      'anima_e5m2.safetensors',
      'model-i8.safetensors',
      'model_f8.safetensors',
    ];
    for (const fileName of eightBitFiles) {
      assert.equal(isPreQuantized8BitModelFile({ fileName }), true, `Expected 8-bit detection for ${fileName}`);
      // PC server GPU keeps raw 8-bit execution (skips GGUF conversion)
      assert.equal(
        shouldTriggerPcHubGgufConversion({
          pcServerReady: true,
          autoConvertEnabled: true,
          role: 'sd_dit',
          fileName,
        }),
        false,
        `PC auto GGUF conversion must skip 8-bit file: ${fileName}`
      );
      // Mobile hub download triggers automatic conversion queue and selects q8_0 for ALL 8-bit models (not just MOSS/Anima)
      assert.equal(
        shouldTriggerMobileHubQ4Conversion({
          isNative: true,
          autoConvertQ4Enabled: true,
          role: 'sd_dit',
          filePath: `/vault/sd_models/checkpoints/${fileName}`,
          fileName,
        }),
        true,
        `Mobile auto conversion must trigger for 8-bit file: ${fileName}`
      );
      assert.equal(
        resolveMobileHubAutoConvertWeightType({ fileName }),
        'q8_0',
        `Mobile auto convert weightType must be q8_0 for all 8-bit files: ${fileName}`
      );
      assert.equal(
        resolveCivitaiFileRuntimeBadge({
          fileName,
          isNative: true,
          targetRole: 'sd_dit',
        }),
        'Q8_0 자동 변환',
        `Civitai mobile badge must indicate Q8_0 자동 변환 for ${fileName}`
      );
    }

    // Metadata fp hint also promotes to q8_0 on mobile and skips on PC
    assert.equal(
      resolveMobileHubAutoConvertWeightType({ fileName: 'plain_flux.safetensors', fp: 'fp8' }),
      'q8_0'
    );
    assert.equal(
      shouldTriggerPcHubGgufConversion({
        pcServerReady: true,
        autoConvertEnabled: true,
        role: 'sd_dit',
        fileName: 'plain_flux.safetensors',
        fp: 'fp8',
      }),
      false
    );

    // Uncompressed BF16 / FP16 models remain q4_0 on mobile and eligible on PC
    assert.equal(
      resolveMobileHubAutoConvertWeightType({ fileName: 'MOSS_winpic_bf16_1.2.safetensors' }),
      'q4_0'
    );
    assert.equal(
      shouldTriggerPcHubGgufConversion({
        pcServerReady: true,
        autoConvertEnabled: true,
        role: 'sd_dit',
        fileName: 'MOSS_winpic_bf16_1.2.safetensors',
      }),
      true
    );

    // applyConvertedQ4PathToSdStudio records q8_0 weightType & strips stale q4_0 tag
    const applied = applyConvertedQ4PathToSdStudio(
      {
        models: [
          {
            id: 'm1',
            name: 'Flux FP8',
            kind: 'dit',
            diffusionModelPath: '/vault/flux_fp8.safetensors',
            weightType: 'q4_0',
            tags: ['dit', 'q4_0'],
            downloaded: true,
          },
        ],
        selectedModelId: 'm1',
      },
      {
        sdModelId: 'm1',
        inputPath: '/vault/flux_fp8.safetensors',
        outputPath: '/vault/flux_fp8-q8_0.gguf',
        weightType: 'q8_0',
        currentSdModelName: '/vault/flux_fp8.safetensors',
      }
    );
    assert.equal(applied.updatedModel?.weightType, 'q8_0');
    assert.equal(applied.updatedModel?.diffusionModelPath, '/vault/flux_fp8-q8_0.gguf');
    assert.ok(applied.updatedModel?.tags?.includes('q8_0'));
    assert.equal(applied.updatedModel?.tags?.includes('q4_0'), false);

    // Source verification: ModelHubManageTab manual registration & manual convert button
    const manageTabSrc = readNorm('src/components/ModelHubManageTab.tsx');
    assert.ok(
      manageTabSrc.includes("const targetWeightType: 'q4_0' | 'q8_0' = isPreQuant8Bit ? 'q8_0' : 'q4_0';"),
      'ModelHubManageTab manual registration must convert 8-bit DiT with q8_0'
    );
    assert.ok(
      manageTabSrc.includes("const manualConvertTarget: 'q4_0' | 'q8_0' = itemIsPreQuant8Bit ? 'q8_0' : 'q4_0';"),
      'ModelHubManageTab manual GGUF convert button must use q8_0 for 8-bit models'
    );

    // Source verification: SdModelPickerSheet & SdModelConfigModal
    const pickerSrc = readNorm('src/components/SdModelPickerSheet.tsx');
    assert.ok(pickerSrc.includes('isPreQuantized8BitModelFile'));
    assert.ok(pickerSrc.includes("typeof conv.weightType === 'string' && conv.weightType.trim()"));

    const configSrc = readNorm('src/components/SdModelConfigModal.tsx');
    assert.ok(configSrc.includes('isPreQuantized8BitModelFile'));
    assert.ok(configSrc.includes("typeof res.weightType === 'string' && res.weightType.trim()"));
    assert.ok(configSrc.includes("typeof conv.weightType === 'string' && conv.weightType.trim()"));

    // Source verification: CustomPackRunner (PC keeps raw 8-bit default, mobile uses q8_0)
    const runnerSrc = readNorm('src/components/CustomPackRunner.tsx');
    assert.match(
      runnerSrc,
      /weightType:\s*existingSaved\?\.weightType\s*\|\|\s*\(isDit\s*&&\s*!isPreQuant8BitServer\s*\?\s*'q4_0'\s*:\s*'default'\)/
    );
    assert.match(
      runnerSrc,
      /weightType:\s*isDit\s*\?\s*\(isPreQuant8BitLocal\s*\?\s*'q8_0'\s*:\s*'q4_0'\)\s*:\s*'default'/
    );
  });
});
