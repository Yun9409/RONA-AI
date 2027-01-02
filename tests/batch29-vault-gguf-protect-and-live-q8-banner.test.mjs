import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runMobileHubQ4ConversionJob } from '../src/utils/modelHubQ4Convert.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Batch 29: inspectVaultStorage GGUF protection & live Q8_0 progress banner switching', () => {
  it('1) inspectVaultStorage resolves relative/bare paths and protects active converted GGUFs while source is referenced', () => {
    const javaSrc = readNorm('android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java');

    const patMatch = javaSrc.match(
      /CONVERTED_GGUF_QUANT_SUFFIX_PATTERN\s*=\s*Pattern\.compile\(\s*"([^"]+)"\s*\);/
    );
    assert.ok(patMatch, 'CONVERTED_GGUF_QUANT_SUFFIX_PATTERN must exist in KoraOnDevicePlugin.java');
    const jsPattern = new RegExp(patMatch[1].replace(/^\(\?i\)/, ''), 'i');

    const inspectStart = javaSrc.indexOf('public void inspectVaultStorage(PluginCall call)');
    assert.ok(inspectStart > 0, 'inspectVaultStorage method must exist');
    const inspectEnd = javaSrc.indexOf('public void cleanupVaultJunk(PluginCall call)', inspectStart);
    assert.ok(inspectEnd > inspectStart);
    const inspectSlice = javaSrc.slice(inspectStart, inspectEnd);

    // Relative/bare path resolution against vault directories
    for (const token of [
      'refResolveDirs',
      'refVaultRelLower',
      'refFileNamesLower',
      'refSourceStemsLower',
      'stripConvertedGgufQuantSuffix',
      'refVaultRelLower.contains("checkpoints/" + nameLower)',
      'refFileNamesLower.contains(nameLower)',
      'refSourceStemsLower.contains(convertedStem)',
      'isConvertibleSourceModelPath(name)',
      'hasMatchingValidConvertedGguf(f, ronaCkptDir)',
    ]) {
      assert.ok(inspectSlice.includes(token), `inspectVaultStorage missing required logic: ${token}`);
    }

    // Mirror exact Java classification logic using the extracted regex
    const stripConvertedGgufQuantSuffix = (fileName) => {
      const lower = String(fileName || '').trim().toLowerCase();
      if (!lower.endsWith('.gguf')) return '';
      const base = lower.slice(0, -5);
      if (!base) return '';
      const stripped = base.replace(jsPattern, '');
      return stripped === base ? '' : stripped;
    };

    const isConvertibleSource = (name) => {
      const lower = name.toLowerCase();
      if (lower.endsWith('.gguf')) return false;
      return ['.safetensors', '.sft', '.ckpt', '.pt', '.pth', '.bin'].some((ext) => lower.endsWith(ext));
    };

    const classifyCheckpoints = (checkpointFiles, referencedPaths) => {
      const refLower = new Set();
      const refVaultRelLower = new Set();
      const refFileNamesLower = new Set();
      const refSourceStemsLower = new Set();

      for (const raw of referencedPaths) {
        const clean = String(raw || '').trim();
        if (!clean) continue;
        const norm = clean.replace(/\\/g, '/');
        const lower = norm.toLowerCase();
        refLower.add(lower);
        const trimmedLead = lower.replace(/^(\.\/)+/, '').replace(/^\/+/, '');
        const ckptIdx = lower.lastIndexOf('/checkpoints/');
        if (ckptIdx >= 0) {
          refVaultRelLower.add(lower.slice(ckptIdx + 1));
        } else if (trimmedLead.startsWith('checkpoints/')) {
          refVaultRelLower.add(trimmedLead);
        }
        const baseName = norm.split('/').pop() || '';
        const baseLower = baseName.toLowerCase();
        if (baseLower) {
          refFileNamesLower.add(baseLower);
          if (isConvertibleSource(baseLower)) {
            const dot = baseLower.lastIndexOf('.');
            if (dot > 0) refSourceStemsLower.add(baseLower.slice(0, dot));
          }
        }
      }

      const junk = [];
      for (const fileName of checkpointFiles) {
        const absLower = `/storage/emulated/0/documents/rona/sd_models/checkpoints/${fileName.toLowerCase()}`;
        const nameLower = fileName.toLowerCase();
        let isReferenced =
          refLower.has(absLower) ||
          refVaultRelLower.has(`checkpoints/${nameLower}`) ||
          refFileNamesLower.has(nameLower);
        if (!isReferenced && nameLower.endsWith('.gguf')) {
          const stem = stripConvertedGgufQuantSuffix(nameLower);
          if (stem && refSourceStemsLower.has(stem)) {
            isReferenced = true;
          }
        }
        if (!isReferenced) {
          const stem = nameLower.includes('.') ? nameLower.slice(0, nameLower.lastIndexOf('.')) : nameLower;
          const hasValidSibling = checkpointFiles.some(
            (other) => other.toLowerCase().endsWith('.gguf') && other.toLowerCase().startsWith(`${stem}-`)
          );
          const reason = isConvertibleSource(fileName) && hasValidSibling ? 'unconverted_original' : 'orphan';
          junk.push({ name: fileName, reason });
        }
      }
      return junk;
    };

    // Case A: Relative path checkpoints/Hassaku-q4_0.gguf referenced -> NOT junk
    const junkA = classifyCheckpoints(['Hassaku-q4_0.gguf'], ['checkpoints/Hassaku-q4_0.gguf']);
    assert.deepEqual(junkA, [], 'Relative path checkpoints/Hassaku-q4_0.gguf must not be flagged as junk');

    // Case B: Source Hassaku.safetensors referenced -> converted GGUFs of same stem are protected
    const junkB = classifyCheckpoints(
      [
        'Hassaku.safetensors',
        'Hassaku-q4_0.gguf',
        'Hassaku-q8_0.gguf',
        'Hassaku-q4_k_m.gguf',
        'Hassaku-q6_k.gguf',
        'Orphan-q4_0.gguf',
      ],
      ['/storage/emulated/0/Documents/RONA/sd_models/checkpoints/Hassaku.safetensors']
    );
    assert.deepEqual(
      junkB,
      [{ name: 'Orphan-q4_0.gguf', reason: 'orphan' }],
      'Active converted GGUFs sharing referenced source stem must be protected while true orphans remain flagged'
    );

    // Case C: Source unreferenced after switching to converted GGUF -> source is unconverted_original, GGUF protected
    const junkC = classifyCheckpoints(
      ['Hassaku.safetensors', 'Hassaku-q8_0.gguf'],
      ['checkpoints/Hassaku-q8_0.gguf']
    );
    assert.deepEqual(junkC, [{ name: 'Hassaku.safetensors', reason: 'unconverted_original' }]);

    // ModelHubManageTab collectAllReferencedPaths sends checkpoints/<fileName> and bare <fileName>
    const manageTabSrc = readNorm('src/components/ModelHubManageTab.tsx');
    const colStart = manageTabSrc.indexOf('const collectAllReferencedPaths = useCallback(');
    assert.ok(colStart > 0);
    const colSlice = manageTabSrc.slice(colStart, colStart + 2200);
    assert.ok(colSlice.includes('out.add(fileName)'), 'collectAllReferencedPaths must include bare filename');
    assert.ok(
      colSlice.includes('const ckptRel = `checkpoints/${fileName}`;'),
      'collectAllReferencedPaths must include checkpoints/<filename> relative path'
    );
    assert.ok(
      colSlice.includes('excluded.add(`checkpoints/${exFile.toLowerCase()}`)'),
      'collectAllReferencedPaths must honor excludePaths across alias variants'
    );
  });

  it('2) runMobileHubQ4ConversionJob immediately updates HubQ4ConvertState.weightType to q8_0 on native progress event', async () => {
    const states = [];
    let progressCb = null;
    let convertedPayload = null;

    const jobPromise = runMobileHubQ4ConversionJob(
      {
        getEngineStatus: async () => ({ hasSdCliBinary: true }),
        addProgressListener: async (cb) => {
          progressCb = cb;
          return { remove: async () => {} };
        },
        convertSdModel: async () => {
          assert.ok(progressCb, 'addProgressListener must register callback before convertSdModel');
          // Simulate Android native header-detected promotion from q4_0 -> q8_0 with canonical /storage/emulated/0 path
          progressCb({
            stage: 'progress',
            inputPath: '/storage/emulated/0/Documents/RONA/sd_models/checkpoints/neutral_dit_v1.safetensors',
            weightType: 'q8_0',
            line: '8비트 모델 감지 · Q8_0 GGUF 변환으로 자동 전환',
            percent: 5,
          });
          // Subsequent native progress event during quantization
          progressCb({
            stage: 'progress',
            inputPath: '/storage/emulated/0/Documents/RONA/sd_models/checkpoints/neutral_dit_v1.safetensors',
            weightType: 'q8_0',
            line: 'converting tensor 42/100',
            percent: 42,
          });
          return {
            ok: true,
            converted: true,
            skipped: false,
            inputPath: '/storage/emulated/0/Documents/RONA/sd_models/checkpoints/neutral_dit_v1.safetensors',
            outputPath: '/storage/emulated/0/Documents/RONA/sd_models/checkpoints/neutral_dit_v1-q8_0.gguf',
            weightType: 'q8_0',
            sizeBytes: 123456789,
          };
        },
        onStateChange: (st) => states.push({ ...st }),
        onConverted: (_job, res) => {
          convertedPayload = res;
        },
      },
      {
        role: 'sd_dit',
        displayName: 'Neutral DiT Model',
        fileName: 'neutral_dit_v1.safetensors',
        inputPath: '/sdcard/Documents/RONA/sd_models/checkpoints/neutral_dit_v1.safetensors',
      }
    );

    const outcome = await jobPromise;
    assert.equal(outcome.ok, true);
    assert.equal(convertedPayload?.weightType, 'q8_0');

    // Initial state started as q4_0 (neutral filename without int8/fp8 markers)
    assert.equal(states[0].weightType, 'q4_0');

    // Live mid-conversion state immediately promoted to q8_0
    const promotedState = states.find(
      (s) => s.active === true && s.status === 'converting' && s.weightType === 'q8_0'
    );
    assert.ok(promotedState, 'HubQ4ConvertState.weightType must switch to q8_0 mid-conversion');
    assert.equal(promotedState.progressLine, '8비트 모델 감지 · Q8_0 GGUF 변환으로 자동 전환');
    assert.equal(promotedState.percent, 5);

    const midProgressState = states.find((s) => s.percent === 42);
    assert.ok(midProgressState);
    assert.equal(midProgressState.weightType, 'q8_0');

    const finalState = states[states.length - 1];
    assert.equal(finalState.status, 'completed');
    assert.equal(finalState.weightType, 'q8_0');
  });

  it('3) Native convertSdModel promotion event, nativeBridge type, and ModelHubPanel live banner copy are aligned', () => {
    const javaSrc = readNorm('android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java');
    const convStart = javaSrc.indexOf('public void convertSdModel(PluginCall call)');
    assert.ok(convStart > 0);
    const convEnd = javaSrc.indexOf('private String resolveSdFileInRoot(', convStart);
    const convSlice = javaSrc.slice(convStart, convEnd);
    assert.ok(convSlice.includes('normType = "q8_0";'));
    assert.ok(
      convSlice.includes('"8비트 모델 감지 · Q8_0 GGUF 변환으로 자동 전환"'),
      'convertSdModel must emit immediate progress event on q8_0 promotion'
    );
    assert.ok(javaSrc.includes('evt.put("weightType", weightType != null ? weightType : "");'));

    const bridgeSrc = readNorm('src/utils/nativeBridge.ts');
    const ifaceIdx = bridgeSrc.indexOf('export interface SdModelConvertProgressEvent');
    assert.ok(ifaceIdx > 0);
    assert.ok(bridgeSrc.slice(ifaceIdx, ifaceIdx + 320).includes('weightType?: string;'));

    const panelSrc = readNorm('src/components/ModelHubPanel.tsx');
    assert.ok(panelSrc.includes('다운로드 후 GGUF 자동 변환'));
    assert.equal(panelSrc.includes('다운로드 후 Q4_0 자동 변환'), false);
    assert.ok(
      panelSrc.includes("{(q4Convert.weightType || 'q4_0').toUpperCase()} GGUF 변환 중:"),
      'Purple conversion banner title must reflect live q4Convert.weightType'
    );
    assert.ok(
      panelSrc.includes("변환이 끝나면 {(q4Convert.weightType || 'q4_0').toUpperCase()} GGUF 파일이 로컬 모델 목록에 자동 등록됩니다"),
      'Purple conversion banner subtitle must reflect live q4Convert.weightType'
    );
  });
});
