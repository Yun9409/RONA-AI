import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  resolveMobileHubAutoConvertWeightType,
  runMobileHubQ4ConversionJob,
} from '../src/utils/modelHubQ4Convert.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Batch 14 (RONA-AI): audiocpp --out, MOSS INT8/FP8 q8_0 auto-promotion, dequant prefix fallback & SD boundary stability', () => {
  it('1. resolveMobileHubAutoConvertWeightType promotes MOSS/Anima INT8/FP8/MXFP8 to q8_0 while keeping others at q4_0', () => {
    // Promoted to q8_0
    assert.equal(
      resolveMobileHubAutoConvertWeightType({ fileName: 'moss-image-int8.safetensors' }),
      'q8_0'
    );
    assert.equal(
      resolveMobileHubAutoConvertWeightType({ fileName: 'MOSS_Image_FP8_E4M3FN.safetensors' }),
      'q8_0'
    );
    assert.equal(
      resolveMobileHubAutoConvertWeightType({ fileName: 'juggernaut_moss_mxfp8.safetensors' }),
      'q8_0'
    );
    assert.equal(
      resolveMobileHubAutoConvertWeightType({ fileName: 'mossyume_v2_fp8.safetensors' }),
      'q8_0'
    );
    assert.equal(
      resolveMobileHubAutoConvertWeightType({ fileName: 'anima-preview3-int8.safetensors' }),
      'q8_0'
    );
    assert.equal(
      resolveMobileHubAutoConvertWeightType({
        fileName: 'dit_model.safetensors',
        displayName: 'Anima 2B MXFP8',
      }),
      'q8_0'
    );

    // Must remain q4_0
    assert.equal(
      resolveMobileHubAutoConvertWeightType({ fileName: 'moss-image-bf16.safetensors' }),
      'q4_0'
    );
    assert.equal(
      resolveMobileHubAutoConvertWeightType({ fileName: 'flux-dev-fp8.safetensors' }),
      'q4_0'
    );
    assert.equal(
      resolveMobileHubAutoConvertWeightType({ fileName: 'animagine-xl-fp8.safetensors' }),
      'q4_0'
    );
    assert.equal(
      resolveMobileHubAutoConvertWeightType({ fileName: 'sdxl_base.safetensors' }),
      'q4_0'
    );
  });

  it('2. runMobileHubQ4ConversionJob passes q8_0 and updates progress/completed state & copy for MOSS FP8/INT8', async () => {
    const states = [];
    let requestedWeightType = '';
    let completedRes = null;

    const result = await runMobileHubQ4ConversionJob(
      {
        getEngineStatus: async () => ({ hasSdCliBinary: true }),
        convertSdModel: async (opts) => {
          requestedWeightType = opts.weightType;
          return {
            ok: true,
            converted: true,
            skipped: false,
            inputPath: opts.modelPath,
            outputPath: '/vault/sd_models/checkpoints/juggernaut_moss_fp8-q8_0.gguf',
            weightType: opts.weightType,
            sizeBytes: 5_500_000_000,
          };
        },
        onStateChange: (st) => states.push(st),
        onConverted: (_job, res) => {
          completedRes = res;
        },
      },
      {
        role: 'sd_dit',
        displayName: 'Juggernaut MOSS FP8',
        fileName: 'juggernaut_moss_fp8.safetensors',
        inputPath: '/vault/sd_models/checkpoints/juggernaut_moss_fp8.safetensors',
        sdModelId: 'moss-1',
      }
    );

    assert.equal(result.ok, true);
    assert.equal(requestedWeightType, 'q8_0');
    assert.equal(completedRes?.weightType, 'q8_0');
    assert.ok(states.some((s) => s.status === 'converting' && s.weightType === 'q8_0' && s.progressLine.includes('Q8_0')));
    const last = states[states.length - 1];
    assert.equal(last.status, 'completed');
    assert.equal(last.weightType, 'q8_0');
    assert.ok(last.progressLine.includes('Q8_0 GGUF 변환 완료'));
  });

  it('3. Native Kotlin/Java sources enforce --out output.wav, MOSS q8_0 rules, prefix fallback, moss token detection & diagnostics', () => {
    const kt = readNorm('android/app/src/main/java/com/korastudio/app/KoraQwen3TtsEngine.kt');
    assert.match(kt, /DEFAULT_OUTPUT_WAV_NAME\s*=\s*"output\.wav"/);
    const outFlagMatches = kt.match(/"--out",\s*outWavPath/g) || [];
    assert.ok(outFlagMatches.length >= 4, `Expected >= 4 --out usages in KoraQwen3TtsEngine.kt, found ${outFlagMatches.length}`);
    assert.match(kt, /val preferred = File\(dir, DEFAULT_OUTPUT_WAV_NAME\)/);

    const plugin = readNorm('android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java');
    assert.ok(plugin.includes('(^|\\\\.)layers\\\\..*\\\\.proj\\\\.ffn_down\\\\.weight$=q8_0'));
    assert.ok(plugin.includes('(^|\\\\.)layers\\\\.(0|1|40|41)\\\\.proj\\\\.(q|k|v|qkv|o|ffn_up_gate)\\\\.weight$=q8_0'));
    assert.match(plugin, /lower\.contains\("moss"\)/);
    assert.match(plugin, /paramsBackendArg=%s \| batchedCfg=%s \| weightType=%s \| steps=%s \| cfgScale=%\.2f/);
    assert.match(plugin, /if \(sdStageMachine\.didOpenNewCycleOnLastLine\)/);

    const dequant = readNorm('android/app/src/main/java/com/korastudio/app/SafetensorsDequantizer.java');
    assert.match(dequant, /MODEL_DIFFUSION_PREFIX\s*=\s*"model\.diffusion_model\."/);
    assert.match(dequant, /lookupQuantMeta\(fileLevelQuantMeta,\s*prefix,\s*name\)/);

    // Manual Q4_0 conversion path in ModelHubManageTab.tsx stays intact
    const manageTab = readNorm('src/components/ModelHubManageTab.tsx');
    assert.ok(manageTab.includes("weightType: 'q4_0'"));
    assert.ok(manageTab.includes('Q4_0 GGUF 변환'));
  });
});
