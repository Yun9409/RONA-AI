import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const JAVA_PATH = path.join(
  ROOT,
  'android',
  'app',
  'src',
  'main',
  'java',
  'com',
  'korastudio',
  'app',
  'KoraOnDevicePlugin.java'
);

const javaSrc = readFileSync(JAVA_PATH, 'utf8').replace(/\r\n/g, '\n');

describe('Batch 10 Step 1 Android regressions (BUG-01, BUG-02, BUG-09, BUG-12)', () => {
  it('BUG-01: launchSdServer avoids false-positive backend htp match and stops leaked sd process before soft-failure return', () => {
    const launchIdx = javaSrc.indexOf('private String launchSdServer(');
    assert.ok(launchIdx > 0, 'launchSdServer method must exist');
    const startIdx = javaSrc.indexOf('if (checkLocalSdHttpOk("http://127.0.0.1:" + port + "/sdcpp/v1/capabilities"))', launchIdx);
    assert.ok(startIdx > launchIdx, 'launchSdServer capability check block must exist');
    const block = javaSrc.slice(startIdx, startIdx + 2200);
    assert.ok(
      !block.includes('bootLower.contains("backend \'htp")'),
      'launchSdServer must not trigger Hexagon failure on bare backend htp substring'
    );
    assert.ok(
      block.includes('isHexagonBootSoftFailureLog(bootTail)'),
      'launchSdServer must use strict isHexagonBootSoftFailureLog helper'
    );
    const hexIdx = block.indexOf('if (useHexagon)');
    const oclIdx = block.indexOf('if (useOpenCl)');
    assert.ok(hexIdx > 0 && oclIdx > hexIdx);
    const hexBranch = block.slice(hexIdx, oclIdx);
    const oclBranch = block.slice(oclIdx, block.indexOf('setSdCurrentStage("ready")'));
    assert.ok(hexBranch.includes('stopSdInternal();'), 'Hexagon soft-failure path must call stopSdInternal()');
    assert.ok(oclBranch.includes('stopSdInternal();'), 'OpenCL soft-failure path must call stopSdInternal()');
    assert.ok(
      hexBranch.indexOf('stopSdInternal();') < hexBranch.indexOf('return "Hexagon NPU 초기화 실패'),
      'Hexagon soft-failure must call stopSdInternal() before returning'
    );
    assert.ok(
      oclBranch.indexOf('stopSdInternal();') < oclBranch.indexOf('return "OpenCL 초기화 실패'),
      'OpenCL soft-failure must call stopSdInternal() before returning'
    );
  });

  it('BUG-02: buildLlamaProbeCacheKey includes vulkanDisableF16, mmproj, draft, mtpModel, ctxSize, and extraArgs hash', () => {
    const callIdx = javaSrc.indexOf('String probeCacheKey = buildLlamaProbeCacheKey(');
    assert.ok(callIdx > 0);
    const callBlock = javaSrc.slice(callIdx, callIdx + 900);
    for (const token of ['vulkanDisableF16', 'mmprojFile', 'draftFile', 'mtpModelFile', 'effContextSize', 'extraArgs']) {
      assert.ok(callBlock.includes(token), `launchLlamaAttempt must pass ${token} into buildLlamaProbeCacheKey`);
    }
    const defIdx = javaSrc.indexOf('boolean vulkanDisableF16,\n        String canonicalMmprojPath');
    assert.ok(defIdx > 0, '16-arg buildLlamaProbeCacheKey overload must exist');
    const defBlock = javaSrc.slice(defIdx, defIdx + 1200);
    assert.ok(defBlock.includes('hashExtraArgsForProbeKey(extraArgs)'));
    assert.ok(defBlock.includes('"vk_fp32" : "vk_fp16"'));
  });

  it('BUG-09: launchLlamaAttempt and probeLlamaInferenceReady use caller-scoped myLoadGen instead of activeLlamaLoadGen', () => {
    assert.ok(
      !javaSrc.includes('isLlamaLoadCancelled(activeLlamaLoadGen)'),
      'No isLlamaLoadCancelled(activeLlamaLoadGen) race should remain'
    );
    const attemptIdx = javaSrc.indexOf('long deadline = System.currentTimeMillis() + timeoutMs;');
    assert.ok(attemptIdx > 0);
    const attemptBlock = javaSrc.slice(attemptIdx, attemptIdx + 4200);
    const matches = attemptBlock.match(/isLlamaLoadCancelled\(myLoadGen\)/g) || [];
    assert.ok(matches.length >= 2, 'launchLlamaAttempt must check isLlamaLoadCancelled(myLoadGen) in boot loop and post-health check');
    assert.ok(
      attemptBlock.includes('probeLlamaInferenceReady(port, proc, 30_000L, parallelSlots, myLoadGen)'),
      'probeLlamaInferenceReady must receive myLoadGen'
    );
  });

  it('BUG-12: Android OpenCL and Hexagon ngl offload defaults use 999 instead of 99', () => {
    assert.ok(!javaSrc.includes('nglArg = "99";'), 'nglArg must not hardcode "99"');
    assert.ok(!javaSrc.includes('String oclNgl = nGpuLayers < 0 ? "99"'), 'oclNgl must not hardcode "99"');
    assert.ok(javaSrc.includes('nglArg = "999";'));
    assert.ok(javaSrc.includes('String oclNgl = nGpuLayers < 0 ? "999" : String.valueOf(nGpuLayers);'));
  });
});
