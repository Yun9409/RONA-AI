import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  isPreQuantized8BitModelFile,
  shouldTriggerMobileHubQ4Conversion,
  shouldTriggerPcHubGgufConversion,
} from '../src/utils/modelHubQ4Convert.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('v1.0.423: Version single-source-of-truth & full-stack INT8/FP8 pre-quantized guard', () => {
  it('1) package.json, android/app/build.gradle, and build-android-apk.yml share package.json as version SSOT without GITHUB_RUN_NUMBER', () => {
    const pkg = JSON.parse(readNorm('package.json'));
    assert.equal(pkg.version, '1.0.423');
    const verParts = pkg.version.match(/^(\d+)\.(\d+)\.(\d+)$/);
    assert.ok(verParts, 'package.json version must be semver major.minor.patch');
    const expectedCode = 100 + Number(verParts[3]);
    assert.equal(expectedCode, 523);

    const gradle = readNorm('android/app/build.gradle');
    assert.match(gradle, /file\(['"]\.\.\/\.\.\/package\.json['"]\)/);
    assert.match(gradle, /JsonSlurper/);
    assert.match(gradle, /ronaDefaultVersionName\s*=\s*'1\.0\.423'/);
    assert.match(gradle, /ronaDefaultVersionCode\s*=\s*523/);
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
    const minGuardMatches = workflow.match(/\[\s*"\$VERSION_CODE"\s*-lt\s*523\s*\]/g) || [];
    assert.equal(minGuardMatches.length, 2, 'Both manifest and APK steps must enforce VERSION_CODE >= 523 guard');

    const lock = JSON.parse(readNorm('rona-artifacts.lock.json'));
    assert.equal(lock.artifacts['rona-core-image-hub']?.version, '1.0.23');
    assert.equal(lock.artifacts['rona-core-image-hub']?.tag, 'v1.0.23');
    assert.equal(
      pkg.dependencies['@rona/core-image-hub'],
      'file:.rona-packages/rona-core-image-hub-1.0.23.tgz'
    );
  });

  it('2) KoraOnDevicePlugin.java detects 8-bit models by name/path and .safetensors header dtypes and skips startSdServer auto GGUF conversion', () => {
    const javaSrc = readNorm('android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java');

    const helperStart = javaSrc.indexOf('private static boolean isPreQuantized8BitModelFile(File file)');
    assert.ok(helperStart > 0, 'isPreQuantized8BitModelFile(File file) helper must exist');
    const helperEnd = javaSrc.indexOf('private static boolean isConvertibleSourceModelPath(String path)', helperStart);
    assert.ok(helperEnd > helperStart);
    const helperBlock = javaSrc.slice(helperStart - 450, helperEnd);

    // Stage 1: filename & path patterns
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

    // Stage 2: .safetensors / .sft header length (8 bytes LE, max 8MB) and tensor dtype inspection
    assert.ok(helperBlock.includes('.safetensors'));
    assert.ok(helperBlock.includes('.sft'));
    assert.match(helperBlock, /8L\s*\*\s*1024L\s*\*\s*1024L/);
    assert.ok(helperBlock.includes('"I8"'));
    assert.ok(helperBlock.includes('"U8"'));
    assert.ok(helperBlock.includes('"F8_E4M3"'));
    assert.ok(helperBlock.includes('"F8_E5M2"'));
    assert.ok(helperBlock.includes('catch (Throwable ignored)'));

    // startSdServer skips both pre-converted GGUF reuse and convertSdModelInternal, clears effServerWeightType, and logs diagnostic message
    const startSdIdx = javaSrc.indexOf('final boolean primaryIsPreQuant8Bit =');
    assert.ok(startSdIdx > 0, 'startSdServer must evaluate primaryIsPreQuant8Bit');
    const startSdSlice = javaSrc.slice(startSdIdx, startSdIdx + 15000);
    assert.ok(
      startSdSlice.includes('[SD] Pre-quantized 8-bit model detected; skipping auto GGUF conversion'),
      'startSdServer must emit 8-bit skip diagnostic log'
    );
    assert.match(
      startSdSlice,
      /isPreQuantized8BitModelFile\(new File\(effDiff\)\)/
    );
    assert.match(
      startSdSlice,
      /isPreQuantized8BitModelFile\(new File\(effCkpt\)\)/
    );
    const guardedBlocks = startSdSlice.match(/if\s*\(isQuantizedGgufWeightType\(normWeightType\)\s*&&\s*!primaryIsPreQuant8Bit\)/g) || [];
    assert.equal(
      guardedBlocks.length,
      2,
      'startSdServer must guard both existing GGUF reuse and convertSdModelInternal blocks with !primaryIsPreQuant8Bit'
    );
    assert.match(
      startSdSlice,
      /effServerWeightType\s*=\s*\(primaryIsGguf\s*\|\|\s*primaryIsPreQuant8Bit\)\s*\?\s*""\s*:\s*normWeightType;/
    );
  });

  it('3) modelHubQ4Convert.ts, ModelHubManageTab.tsx, and CustomPackRunner.tsx block INT8/FP8 q4_0 conversion and defaults', () => {
    // Runtime checks for shouldTriggerPcHubGgufConversion and shouldTriggerMobileHubQ4Conversion
    const blocked8BitFiles = [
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
    for (const fileName of blocked8BitFiles) {
      assert.equal(isPreQuantized8BitModelFile({ fileName }), true, `Expected 8-bit detection for ${fileName}`);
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
      assert.equal(
        shouldTriggerMobileHubQ4Conversion({
          isNative: true,
          autoConvertQ4Enabled: true,
          role: 'sd_dit',
          filePath: `/vault/sd_models/checkpoints/${fileName}`,
          fileName,
        }),
        false,
        `Mobile auto Q4 conversion must skip 8-bit file: ${fileName}`
      );
    }

    // Metadata fp / displayName hints also block PC conversion
    assert.equal(
      shouldTriggerPcHubGgufConversion({
        pcServerReady: true,
        autoConvertEnabled: true,
        role: 'sd_dit',
        fileName: 'plain_model.safetensors',
        fp: 'fp8',
      }),
      false
    );

    // Uncompressed BF16 / FP16 models remain eligible for PC & Mobile conversion
    assert.equal(
      shouldTriggerPcHubGgufConversion({
        pcServerReady: true,
        autoConvertEnabled: true,
        role: 'sd_dit',
        fileName: 'MOSS_winpic_bf16_1.2.safetensors',
      }),
      true
    );
    assert.equal(
      shouldTriggerPcHubGgufConversion({
        pcServerReady: true,
        autoConvertEnabled: true,
        role: 'sd_checkpoint',
        fileName: 'illustrious_fp16.safetensors',
      }),
      true
    );

    // Source verification for ModelHubManageTab.tsx
    const manageTabSrc = readNorm('src/components/ModelHubManageTab.tsx');
    assert.match(
      manageTabSrc,
      /const\s+isPreQuant8Bit\s*=\s*isPreQuantized8BitModelFile\(\{\s*fileName:\s*picked\.name,\s*filePath:\s*picked\.path,\s*\}\);/
    );
    assert.match(
      manageTabSrc,
      /if\s*\(\s*isNative\s*&&\s*isDit\s*&&\s*!isPreQuant8Bit\s*&&\s*isMobileHubQ4ConvertibleFilePath\(picked\.path\)\s*\)/
    );
    assert.match(
      manageTabSrc,
      /weightType:\s*isDit\s*&&\s*!isPreQuant8Bit\s*\?\s*'q4_0'\s*:\s*'default'/
    );

    // Source verification for CustomPackRunner.tsx
    const runnerSrc = readNorm('src/components/CustomPackRunner.tsx');
    assert.match(
      runnerSrc,
      /weightType:\s*existingSaved\?\.weightType\s*\|\|\s*\(isDit\s*&&\s*!isPreQuant8BitServer\s*\?\s*'q4_0'\s*:\s*'default'\)/
    );
    assert.match(
      runnerSrc,
      /weightType:\s*isDit\s*&&\s*!isPreQuant8BitLocal\s*\?\s*'q4_0'\s*:\s*'default'/
    );
  });
});
