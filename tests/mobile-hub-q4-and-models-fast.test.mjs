import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  applyConvertedQ4PathToSdStudio,
  isMobileHubQ4ConvertibleFilePath,
  parseSdConvertProgressPercent,
  runMobileHubQ4ConversionJob,
  shouldTriggerMobileHubQ4Conversion,
} from '../src/utils/modelHubQ4Convert.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

describe('모바일 모델 허브 Q4_0 GGUF 변환 트리거 · 실행 · 등록 회귀 테스트', () => {
  it('Android 모바일에서만 변환 가능한 이미지(DiT/Checkpoint) 파일에 대해 Q4_0 변환을 트리거한다', () => {
    assert.equal(isMobileHubQ4ConvertibleFilePath('/vault/sd_models/checkpoints/flux.safetensors'), true);
    assert.equal(isMobileHubQ4ConvertibleFilePath('/vault/sd_models/checkpoints/model.sft'), true);
    assert.equal(isMobileHubQ4ConvertibleFilePath('/vault/sd_models/checkpoints/sdxl.ckpt'), true);
    assert.equal(isMobileHubQ4ConvertibleFilePath('/vault/sd_models/checkpoints/flux-q4_0.gguf'), false);

    assert.equal(
      shouldTriggerMobileHubQ4Conversion({
        isNative: true,
        role: 'sd_dit',
        filePath: '/vault/sd_models/checkpoints/z_image.safetensors',
        autoConvertQ4Enabled: true,
      }),
      true
    );
    assert.equal(
      shouldTriggerMobileHubQ4Conversion({
        isNative: true,
        role: 'sd_checkpoint',
        filePath: '/vault/sd_models/checkpoints/illustrious.ckpt',
        autoConvertQ4Enabled: true,
      }),
      true
    );
    assert.equal(
      shouldTriggerMobileHubQ4Conversion({
        isNative: false,
        role: 'sd_dit',
        filePath: '/vault/sd_models/checkpoints/z_image.safetensors',
        autoConvertQ4Enabled: true,
      }),
      false
    );
    assert.equal(
      shouldTriggerMobileHubQ4Conversion({
        isNative: true,
        role: 'sd_dit',
        filePath: '/vault/sd_models/checkpoints/z_image.safetensors',
        autoConvertQ4Enabled: false,
      }),
      false
    );
    assert.equal(
      shouldTriggerMobileHubQ4Conversion({
        isNative: true,
        role: 'sd_lora',
        filePath: '/vault/sd_models/loras/style.safetensors',
        autoConvertQ4Enabled: true,
      }),
      false
    );
    assert.equal(
      shouldTriggerMobileHubQ4Conversion({
        isNative: true,
        role: 'llm',
        filePath: '/vault/llm_models/qwen3-8b-q4_k_m.gguf',
        autoConvertQ4Enabled: true,
      }),
      false
    );
  });

  it('진행률 문자열(% 및 N/M 텐서 카운트)을 정확히 파싱하고 변환 후 SD 모델 경로를 Q4_0 GGUF로 갱신한다', () => {
    assert.equal(parseSdConvertProgressPercent('converting tensor 25/100 (weight)'), 25);
    assert.equal(parseSdConvertProgressPercent('quantizing [=====>  ] 67.4%'), 67);
    assert.equal(parseSdConvertProgressPercent('initializing converter'), null);

    const studio = {
      selectedModelId: 'sd-1',
      models: [
        {
          id: 'sd-1',
          name: 'FLUX Dev',
          kind: 'dit',
          diffusionModelPath: '/vault/sd_models/checkpoints/flux-dev.safetensors',
          weightType: 'q4_0',
          tags: ['dit'],
          downloaded: true,
        },
      ],
    };

    const applied = applyConvertedQ4PathToSdStudio(studio, {
      sdModelId: 'sd-1',
      inputPath: '/vault/sd_models/checkpoints/flux-dev.safetensors',
      outputPath: '/vault/sd_models/checkpoints/flux-dev-q4_0.gguf',
      weightType: 'q4_0',
      currentSdModelName: '/vault/sd_models/checkpoints/flux-dev.safetensors',
    });

    assert.ok(applied.updatedModel);
    assert.equal(
      applied.updatedModel.diffusionModelPath,
      '/vault/sd_models/checkpoints/flux-dev-q4_0.gguf'
    );
    assert.equal(applied.updatedModel.weightType, 'q4_0');
    assert.ok(applied.updatedModel.tags?.includes('q4_0'));
    assert.equal(applied.nextSdModelName, '/vault/sd_models/checkpoints/flux-dev-q4_0.gguf');
  });

  it('정상 실행 시 sdModelConvertProgress 이벤트를 UI 상태로 스트리밍하고 변환 완료 결과를 등록한다', async () => {
    const states = [];
    let progressCb = null;
    let listenerRemoved = false;
    let convertedOutput = '';

    const res = await runMobileHubQ4ConversionJob(
      {
        getEngineStatus: async () => ({ hasSdCliBinary: true }),
        addProgressListener: async (cb) => {
          progressCb = cb;
          return {
            remove: async () => {
              listenerRemoved = true;
            },
          };
        },
        convertSdModel: async (opts) => {
          assert.equal(opts.weightType, 'q4_0');
          progressCb?.({
            stage: 'progress',
            inputPath: opts.modelPath,
            line: 'converting tensor 50/100',
          });
          return {
            ok: true,
            converted: true,
            skipped: false,
            inputPath: opts.modelPath,
            outputPath: '/vault/sd_models/checkpoints/flux-dev-q4_0.gguf',
            weightType: 'q4_0',
            sizeBytes: 3_200_000_000,
          };
        },
        onStateChange: (st) => states.push(st),
        onConverted: (_job, convRes) => {
          convertedOutput = convRes.outputPath;
        },
      },
      {
        role: 'sd_dit',
        displayName: 'FLUX Dev',
        fileName: 'flux-dev.safetensors',
        inputPath: '/vault/sd_models/checkpoints/flux-dev.safetensors',
        sdModelId: 'sd-1',
      }
    );

    assert.equal(res.ok, true);
    assert.equal(convertedOutput, '/vault/sd_models/checkpoints/flux-dev-q4_0.gguf');
    assert.equal(listenerRemoved, true);
    assert.ok(states.some((s) => s.active && s.status === 'converting' && s.percent === 50));
    assert.equal(states[states.length - 1].status, 'completed');
    assert.equal(states[states.length - 1].outputPath, '/vault/sd_models/checkpoints/flux-dev-q4_0.gguf');
  });

  it('libsd_cli.so 누락 또는 변환 실패 시 조용히 스킵하지 않고 실제 오류 원인을 UI에 노출한다', async () => {
    const missingStates = [];
    let missingErr = '';
    const missingRes = await runMobileHubQ4ConversionJob(
      {
        getEngineStatus: async () => ({ hasSdCliBinary: false }),
        convertSdModel: async () => {
          throw new Error('should not be invoked when binary missing');
        },
        onStateChange: (st) => missingStates.push(st),
        onConverted: () => {
          throw new Error('should not succeed');
        },
        onError: (_job, msg) => {
          missingErr = msg;
        },
      },
      {
        role: 'sd_dit',
        displayName: 'Z-Image',
        fileName: 'z_image.safetensors',
        inputPath: '/vault/sd_models/checkpoints/z_image.safetensors',
      }
    );

    assert.equal(missingRes.ok, false);
    assert.match(missingErr, /GGUF 변환 도구가 현재 앱에 없거나 실행할 수 없어/);
    assert.equal(missingStates[missingStates.length - 1].status, 'error');

    let nativeErr = '';
    const nativeFailRes = await runMobileHubQ4ConversionJob(
      {
        getEngineStatus: async () => ({ hasSdCliBinary: true }),
        convertSdModel: async () => {
          throw new Error('sd-cli GGUF 변환 실패 (exit 137): out of memory');
        },
        onStateChange: () => {},
        onConverted: () => {},
        onError: (_job, msg) => {
          nativeErr = msg;
        },
      },
      {
        role: 'sd_checkpoint',
        displayName: 'SDXL',
        fileName: 'sdxl.safetensors',
        inputPath: '/vault/sd_models/checkpoints/sdxl.safetensors',
      }
    );

    assert.equal(nativeFailRes.ok, false);
    assert.match(nativeErr, /exit 137/);
  });
});

describe('KoraOnDevicePlugin Q4_0 변환 강화 · models_fast 삭제 · 가드레일 정적 검증', () => {
  it('KoraOnDevicePlugin.java가 Q4_0 변환 OpenCL 차단/KeepAlive/.sft/진행 이벤트 및 models_fast 해석·삭제·빈 폴더 정리를 포함한다', () => {
    const javaSrc = readFileSync(
      path.join(repoRoot, 'android', 'app', 'src', 'main', 'java', 'com', 'korastudio', 'app', 'KoraOnDevicePlugin.java'),
      'utf8'
    );
    const hubPanelSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'ModelHubPanel.tsx'), 'utf8');
    const manageTabSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'ModelHubManageTab.tsx'), 'utf8');
    const configModalSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'SdModelConfigModal.tsx'), 'utf8');
    const pickerSheetSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'SdModelPickerSheet.tsx'), 'utf8');
    const downloaderSrc = readFileSync(path.join(repoRoot, 'src', 'utils', 'modelHubDownloader.ts'), 'utf8');
    const q4UtilSrc = readFileSync(path.join(repoRoot, 'src', 'utils', 'modelHubQ4Convert.ts'), 'utf8');
    const workflowSrc = readFileSync(path.join(repoRoot, '.github', 'workflows', 'build-android-apk.yml'), 'utf8');
    const lockSrc = readFileSync(path.join(repoRoot, 'rona-artifacts.lock.json'), 'utf8');

    // Q4_0 변환 네이티브 보강
    assert.ok(javaSrc.includes('pb.environment().put("KORA_OPENCL_DISABLE", "1")'));
    assert.ok(javaSrc.includes('KoraKeepAliveService.acquireTask(getContext(), "sd_convert")'));
    assert.ok(javaSrc.includes('KoraKeepAliveService.releaseTask("sd_convert")'));
    assert.ok(javaSrc.includes('lower.endsWith(".sft")'));
    assert.ok(javaSrc.includes('emitSdConvertProgress('));
    assert.ok(javaSrc.includes('내장 GGUF 양자화 변환 바이너리(libsd_cli.so)가 없어'));

    // models_fast 경로 해석 · 허용 루트 화이트리스트 · 빈 폴더 정리
    assert.ok(javaSrc.includes('resolveLocalModelDeleteTarget('));
    assert.ok(javaSrc.includes('getLegacyFastModelsDir('));
    assert.ok(javaSrc.includes('cleanupEmptyFastModelsDir('));
    assert.ok(javaSrc.includes('deleteFastModelMatchingName('));
    assert.ok(javaSrc.includes('ret.put("cleanedEmptyFastDir", cleanedEmptyFastDir)'));
    assert.ok(javaSrc.includes('ret.put("alreadyMissing", alreadyMissing)'));

    // UI 연결 확인 (ModelHubPanel / ModelHubManageTab / SdModelConfigModal / SdModelPickerSheet)
    assert.ok(hubPanelSrc.includes('Q4_0 GGUF 변환 중:'));
    assert.ok(hubPanelSrc.includes('Q4_0 변환 다시 시도'));
    assert.ok(hubPanelSrc.includes('setMobileHubAutoQ4Enabled'));
    assert.ok(manageTabSrc.includes('Q4_0 GGUF 변환'));
    assert.ok(manageTabSrc.includes('await refreshAll(lm.filePath ? [lm.filePath] : undefined)'));
    assert.ok(configModalSrc.includes('status && status.hasSdCliBinary === false'));
    assert.ok(pickerSheetSrc.includes('status && status.hasSdCliBinary === false'));
    assert.ok(downloaderSrc.includes('enqueueMobileHubQ4Conversion'));

    // APK 패키징 및 기존 가드레일 보존
    assert.ok(workflowSrc.includes('"libsd_cli.so"'));
    assert.ok(workflowSrc.includes('"lib/arm64-v8a/libsd_cli.so"'));
    assert.match(lockSrc, /rona-engine-sdcpp-arm64-v8a-v1\.0\.\d+\.zip/);
    assert.ok(javaSrc.includes('remove("GGML_HEXAGON_POWER_MODE")'));
    assert.ok(javaSrc.includes('auto(htp-safe)'));

    // 금지어 0건 확인 (삭제 확인 문구 "완전히 삭제" 제외)
    const forbiddenRe = /(공식|호환판|호환|완전판|최종|완전(?!히\s*삭제)|완벽|초고도|원본\s*기준)/;
    for (const [name, src] of [
      ['modelHubQ4Convert.ts', q4UtilSrc],
      ['modelHubDownloader.ts', downloaderSrc],
      ['ModelHubPanel.tsx', hubPanelSrc],
      ['ModelHubManageTab.tsx', manageTabSrc],
    ]) {
      assert.equal(forbiddenRe.test(src), false, `${name}에 금지어가 포함되어 있습니다.`);
    }
  });
});
