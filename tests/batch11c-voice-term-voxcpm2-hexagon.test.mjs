import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildHostBridgeProgressPayload } from '../src/sdk/ronaHostBridge';
import { resolveOnDeviceCloneEngineSelection } from '../src/utils/unifiedVoiceRouter';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readNormalized(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Batch 11-C: VoxCPM2 standalone fallback, Hexagon diagnostics & relaxation, and preview dedupe', () => {
  it('1. unifiedVoiceRouter switches to voxcpm2-q8 without error when Qwen3-TTS is absent and VoxCPM2 is installed', () => {
    const switched = resolveOnDeviceCloneEngineSelection({
      initialIsVoxCpm2: false,
      qwen3TtsStatus: {
        available: true,
        binaryReady: true,
        voxcpm2Installed: true,
        baseInstalled: false,
        base06bInstalled: false,
        base17bInstalled: false,
        voiceDesignInstalled: false,
        customVoiceInstalled: false,
        ready: true,
      },
    });
    assert.deepEqual(switched, { isVoxCpm2: true, modelId: 'voxcpm2-q8' });

    const keptQwen = resolveOnDeviceCloneEngineSelection({
      initialIsVoxCpm2: false,
      qwen3TtsStatus: {
        available: true,
        binaryReady: true,
        voxcpm2Installed: true,
        baseInstalled: true,
        base06bInstalled: true,
        base17bInstalled: false,
        voiceDesignInstalled: false,
        customVoiceInstalled: false,
        ready: true,
      },
    });
    assert.deepEqual(keptQwen, { isVoxCpm2: false });

    assert.throws(
      () =>
        resolveOnDeviceCloneEngineSelection({
          initialIsVoxCpm2: false,
          qwen3TtsStatus: {
            available: true,
            binaryReady: true,
            voxcpm2Installed: false,
            baseInstalled: false,
            base06bInstalled: false,
            base17bInstalled: false,
            voiceDesignInstalled: false,
            customVoiceInstalled: false,
            ready: false,
          },
        }),
      /Qwen3-TTS/
    );

    assert.throws(
      () =>
        resolveOnDeviceCloneEngineSelection({
          initialIsVoxCpm2: true,
          qwen3TtsStatus: {
            available: true,
            binaryReady: true,
            voxcpm2Installed: false,
            baseInstalled: true,
            base06bInstalled: true,
            base17bInstalled: false,
            voiceDesignInstalled: false,
            customVoiceInstalled: false,
            ready: true,
          },
        }),
      /VoxCPM2/
    );

    const routerSrc = readNormalized('src/utils/unifiedVoiceRouter.ts');
    const fnStart = routerSrc.indexOf('const runOnDeviceQwen3Tts = async');
    assert.ok(fnStart >= 0);
    const fnBody = routerSrc.slice(fnStart, fnStart + 9000);
    assert.match(
      fnBody,
      /let isVoxCpm2\s*=\s*preferredModelId === 'voxcpm2-q8'\s*\|\|\s*resolved\.route === 'ondevice_voxcpm2_tts'/
    );
    assert.match(fnBody, /isVoxCpm2\s*=\s*resolveOnDeviceCloneEngineSelection\(/);
    assert.match(fnBody, /engineLabel:\s*isVoxCpm2/);
    assert.match(fnBody, /\.\.\.\(isVoxCpm2\s*\?\s*\{\s*modelId:\s*'voxcpm2-q8'\s*\}\s*:\s*\{\}\)/);
  });

  it('2. KoraOnDevicePlugin.java emits [KORA-SD-HEX] diagnostics, preserves recovery & useParamsEviction guards, and relaxes headroom pre-block', () => {
    const javaSrc = readNormalized('android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java');

    // Preserved safety guards from Batch 11
    assert.match(javaSrc, /sdHexagonTuningFallback\s*=\s*true;/);
    assert.match(javaSrc, /sdHexagonResidentAllocFailed\s*=\s*true;/);

    const reserveStart = javaSrc.indexOf('static double resolveSdHexagonReserveGiB(');
    const reserveEnd = javaSrc.indexOf('static double computeSdHexagonPerSessionHeadroomGiB(');
    assert.ok(reserveStart >= 0 && reserveEnd > reserveStart);
    const reserveBody = javaSrc.slice(reserveStart, reserveEnd);
    assert.match(reserveBody, /\[KORA-SD-HEX\]/);
    assert.match(reserveBody, /reserveGiB=/);
    assert.match(reserveBody, /totalGiB=/);
    assert.match(reserveBody, /availGiB=/);

    const htpStart = javaSrc.indexOf('long primaryDitBytes,');
    const htpEnd = javaSrc.indexOf('static int resolveSdModeCpuThreads(', htpStart);
    assert.ok(htpStart >= 0 && htpEnd > htpStart);
    const htpBody = javaSrc.slice(htpStart, htpEnd);

    // Preserves full eviction single-HTP0 guard while keeping dual HTP0&HTP1 for te=disk
    assert.match(
      htpBody,
      /else if \(blocksMultiHtpEviction\)\s*\{[\s\S]*?selected\s*=\s*Collections\.singletonList\(requestedList\.get\(0\)\);[\s\S]*?single_htp0:useParamsEviction/
    );
    // Preserves fallback single-HTP0 guards
    assert.match(htpBody, /else if \(hexagonTuningFallback\)/);
    assert.match(htpBody, /else if \(hexagonResidentAllocFailed\)/);
    // Logs full [KORA-SD-HEX] diagnostic fields
    assert.match(
      htpBody,
      /\[KORA-SD-HEX\][\s\S]*?selected=%s[\s\S]*?totalGiB=%\.2f[\s\S]*?availGiB=%\.2f[\s\S]*?reserveGiB=%\.2f[\s\S]*?twoSessionHeadroomGiB=%\.2f[\s\S]*?requiredPerSessionGiB=%\.2f[\s\S]*?reason=%s/
    );
    // Relaxes twoSessionHeadroomGiB < requiredPerSessionGiB from silent single-HTP0 return to warning-only
    const warnIdx = htpBody.indexOf('twoSessionHeadroomGiB < requiredPerSessionGiB');
    assert.ok(warnIdx >= 0);
    const warnSlice = htpBody.slice(warnIdx, warnIdx + 280);
    assert.equal(
      warnSlice.includes('return Collections.singletonList'),
      false,
      'tight 2-session headroom check should log warning instead of pre-blocking to single HTP0'
    );
    assert.match(warnSlice, /warnTightHeadroom\s*=\s*true/);
  });

  it('3. ronaHostBridge emitProgressChunk sends previewDataUrl only when newly updated without repeating identical payloads', () => {
    const first = buildHostBridgeProgressPayload(
      { phase: 'sampling', percent: 25, previewDataUrl: 'data:image/jpeg;base64,FRAME1' },
      undefined
    );
    assert.equal(first.progress.previewDataUrl, 'data:image/jpeg;base64,FRAME1');
    assert.equal(first.nextPreviewDataUrl, 'data:image/jpeg;base64,FRAME1');

    const secondNoPreview = buildHostBridgeProgressPayload(
      { phase: 'sampling', percent: 40 },
      first.nextPreviewDataUrl
    );
    assert.equal('previewDataUrl' in secondNoPreview.progress, false);
    assert.equal(secondNoPreview.nextPreviewDataUrl, 'data:image/jpeg;base64,FRAME1');

    const thirdSamePreview = buildHostBridgeProgressPayload(
      { phase: 'sampling', percent: 55, previewDataUrl: 'data:image/jpeg;base64,FRAME1' },
      secondNoPreview.nextPreviewDataUrl
    );
    assert.equal('previewDataUrl' in thirdSamePreview.progress, false);
    assert.equal(thirdSamePreview.nextPreviewDataUrl, 'data:image/jpeg;base64,FRAME1');

    const fourthNewPreview = buildHostBridgeProgressPayload(
      { phase: 'sampling', percent: 70, previewDataUrl: 'data:image/jpeg;base64,FRAME2' },
      thirdSamePreview.nextPreviewDataUrl
    );
    assert.equal(fourthNewPreview.progress.previewDataUrl, 'data:image/jpeg;base64,FRAME2');
    assert.equal(fourthNewPreview.nextPreviewDataUrl, 'data:image/jpeg;base64,FRAME2');

    const bridgeSrc = readNormalized('src/sdk/ronaHostBridge.ts');
    const emitStart = bridgeSrc.indexOf('const emitProgressChunk = (chunk: Record<string, unknown>) =>');
    assert.ok(emitStart >= 0);
    const emitBody = bridgeSrc.slice(emitStart, emitStart + 700);
    assert.match(emitBody, /buildHostBridgeProgressPayload\(\s*chunk,\s*lastPreviewDataUrl\s*\)/);
    assert.equal(
      emitBody.includes('...(lastPreviewDataUrl ? { previewDataUrl: lastPreviewDataUrl } : {})'),
      false,
      'emitProgressChunk must not re-copy lastPreviewDataUrl on every progress event'
    );
  });
});
