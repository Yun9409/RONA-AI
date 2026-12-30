import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { buildRonaBootstrapScript } from '../src/sdk/ronaBridgeBootstrap.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function createBootstrapSandbox() {
  const listeners = new Map();
  const postedToParent = [];
  const createdUrls = [];
  const revokedUrls = [];
  let urlSeq = 0;

  const mockParent = {
    postMessage(msg) {
      postedToParent.push(msg);
    },
  };

  class MockBlob {
    constructor(parts, opts = {}) {
      this.parts = parts;
      this.type = opts.type || '';
    }
  }

  class MockDOMException extends Error {
    constructor(message, name = 'Error') {
      super(message);
      this.name = name;
    }
  }

  const mockWindow = {
    parent: mockParent,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      const set = listeners.get(ev?.type);
      if (set) {
        for (const fn of set) fn(ev);
      }
      return true;
    },
    fetch: async () => ({ ok: true, blob: async () => new MockBlob([]) }),
  };

  const sandbox = {
    window: mockWindow,
    document: {
      documentElement: {
        classList: { add() {}, remove() {} },
        dataset: {},
      },
    },
    URL: {
      createObjectURL(blob) {
        const url = `blob:mock-${++urlSeq}`;
        createdUrls.push({ url, type: blob?.type || '' });
        return url;
      },
      revokeObjectURL(url) {
        revokedUrls.push(url);
      },
    },
    Blob: MockBlob,
    DOMException: MockDOMException,
    ArrayBuffer,
    Uint8Array,
    Map,
    Set,
    Promise,
    Error,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Math,
    Date,
    RegExp,
    JSON,
    Symbol,
    isFinite,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  };

  const script = buildRonaBootstrapScript({
    extensionId: 'rona-mod-lana',
    initialTheme: 'dark',
    initialPalette: 'arona',
  });
  vm.runInNewContext(script, sandbox);

  const emitParentMessage = (data) => {
    const msgListeners = listeners.get('message');
    if (!msgListeners) return;
    for (const fn of msgListeners) {
      fn({ source: mockParent, data });
    }
  };

  return {
    window: mockWindow,
    rona: mockWindow.rona,
    postedToParent,
    createdUrls,
    revokedUrls,
    emitParentMessage,
  };
}

describe('Batch 14.1 (RONA-AI): Hexagon single-HTP0 recovery escalation & mobile memory diet', () => {
  it('1. ronaBridgeBootstrap revokes previous preview Blob URL on replacement and on completion/cancel/error', async () => {
    const sb = createBootstrapSandbox();

    // (a) Preview replacement + normal completion
    const progressUrls = [];
    const genPromise1 = sb.rona.images.generate({
      prompt: 'test sunset',
      onProgress(chunk) {
        if (chunk.previewDataUrl) progressUrls.push(chunk.previewDataUrl);
      },
    });
    const rpc1 = sb.postedToParent.find((m) => m.__ronaRpc && m.method === 'images.generate');
    assert.ok(rpc1?.requestId);

    sb.emitParentMessage({
      __ronaStreamChunk: true,
      requestId: rpc1.requestId,
      chunk: { __ronaPreviewBuffer: new Uint8Array([1, 2, 3]).buffer, __ronaPreviewMime: 'image/jpeg' },
    });
    assert.equal(progressUrls.length, 1);
    const preview1 = progressUrls[0];
    assert.equal(sb.revokedUrls.length, 0);

    // Second preview MUST immediately revoke preview1
    sb.emitParentMessage({
      __ronaStreamChunk: true,
      requestId: rpc1.requestId,
      chunk: { __ronaPreviewBuffer: new Uint8Array([4, 5, 6]).buffer, __ronaPreviewMime: 'image/jpeg' },
    });
    assert.equal(progressUrls.length, 2);
    const preview2 = progressUrls[1];
    assert.deepEqual(sb.revokedUrls, [preview1]);

    // Completing generation MUST revoke last preview2
    sb.emitParentMessage({
      __ronaRpcRes: true,
      requestId: rpc1.requestId,
      ok: true,
      result: { __ronaDataBuffer: new Uint8Array([7, 8, 9]).buffer, __ronaDataMime: 'image/png' },
    });
    const finalRes = await genPromise1;
    assert.ok(finalRes.dataUrl.startsWith('blob:mock-'));
    assert.ok(sb.revokedUrls.includes(preview2), `expected ${preview2} to be revoked on completion`);

    // (b) Abort/cancel MUST revoke active preview URL and ignore late preview chunks
    const ac = new AbortController();
    const genPromise2 = sb.rona.images.generate({
      prompt: 'cancel me',
      signal: ac.signal,
      onProgress() {},
    });
    const rpc2 = sb.postedToParent.filter((m) => m.__ronaRpc && m.method === 'images.generate')[1];
    assert.ok(rpc2?.requestId);

    const createdBeforePreview3 = sb.createdUrls.length;
    sb.emitParentMessage({
      __ronaStreamChunk: true,
      requestId: rpc2.requestId,
      chunk: { __ronaPreviewBuffer: new Uint8Array([10, 11]).buffer, __ronaPreviewMime: 'image/jpeg' },
    });
    assert.equal(sb.createdUrls.length, createdBeforePreview3 + 1);
    const preview3 = sb.createdUrls[sb.createdUrls.length - 1].url;

    ac.abort();
    await assert.rejects(genPromise2, (err) => err && err.name === 'AbortError');
    assert.ok(sb.revokedUrls.includes(preview3), `expected ${preview3} to be revoked on abort`);

    // Late stream chunk after abort MUST NOT create a leaked Blob URL
    const createdAfterAbort = sb.createdUrls.length;
    sb.emitParentMessage({
      __ronaStreamChunk: true,
      requestId: rpc2.requestId,
      chunk: { __ronaPreviewBuffer: new Uint8Array([12, 13]).buffer, __ronaPreviewMime: 'image/jpeg' },
    });
    assert.equal(sb.createdUrls.length, createdAfterAbort, 'late preview chunk after abort must not leak ObjectURL');

    // (c) Error settlement MUST revoke active preview URL
    const genPromise3 = sb.rona.images.generate({
      prompt: 'error case',
      onProgress() {},
    });
    const rpc3 = sb.postedToParent.filter((m) => m.__ronaRpc && m.method === 'images.generate')[2];
    sb.emitParentMessage({
      __ronaStreamChunk: true,
      requestId: rpc3.requestId,
      chunk: { __ronaPreviewBuffer: new Uint8Array([14, 15]).buffer, __ronaPreviewMime: 'image/jpeg' },
    });
    const preview4 = sb.createdUrls[sb.createdUrls.length - 1].url;
    sb.emitParentMessage({
      __ronaRpcRes: true,
      requestId: rpc3.requestId,
      ok: false,
      error: 'OOM failed',
    });
    await assert.rejects(genPromise3, /OOM failed/);
    assert.ok(sb.revokedUrls.includes(preview4), `expected ${preview4} to be revoked on error`);
  });

  it('2. KoraOnDevicePlugin enforces Hexagon recovery escalation, forceMemoryReclaim, Sherpa release, trim memory & upscaler gating', () => {
    const javaSrc = readNorm('android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java');

    // Task 1: Hexagon recovery escalation & pre-relaunch log with paramsBackendArg + batchedCfg
    assert.match(javaSrc, /resolveHexagonSingleHtpRecoveryFlags\(/);
    assert.match(javaSrc, /sdBatchedCfgOomFallback\s*=\s*recoveryFlags\.batchedCfgOomFallback;/);
    assert.match(javaSrc, /sdHexagonResidentAllocFailed\s*=\s*recoveryFlags\.residentAllocFailed;/);
    assert.match(javaSrc, /paramsBackendArg="\s*\+\s*recoveryFlags\.targetParamsBackendArg/);
    assert.match(javaSrc, /batchedCfg="\s*\+\s*recoveryFlags\.targetBatchedCfg/);

    // Task 2: forceMemoryReclaim bypasses fast-return, releases sherpaVoiceEngine, dispatches kora:memory-cleanup
    assert.match(javaSrc, /shouldFastReturnFromUnloadAll\(/);
    assert.match(javaSrc, /releaseSherpaVoiceEngineInternal\(\)/);
    assert.match(javaSrc, /eng\.releaseAll\(\)/);
    assert.match(javaSrc, /window\.dispatchEvent\(new CustomEvent\('kora:memory-cleanup'\)\)/);

    // Task 2: onSystemTrimMemory handles TRIM_MEMORY_RUNNING_LOW & TRIM_MEMORY_RUNNING_CRITICAL
    assert.match(javaSrc, /ComponentCallbacks2\.TRIM_MEMORY_RUNNING_LOW/);
    assert.match(javaSrc, /ComponentCallbacks2\.TRIM_MEMORY_RUNNING_CRITICAL/);
    assert.match(javaSrc, /shouldTrimIdleForegroundEnginesOnMemoryLevel\(level\)/);

    // Task 2: --hires-upscalers-dir gated behind enableHiresUpscalers & isolated staging
    assert.match(javaSrc, /if \(enableHiresUpscalers\)/);
    assert.match(javaSrc, /appendHiresUpscalersDirArgIfNeeded\(/);
    assert.match(javaSrc, /resolveStagedHiresUpscalersDir\(/);
  });

  it('3. Android build.gradle version is at least 1.0.397 / versionCode 497', () => {
    const gradle = readNorm('android/app/build.gradle');
    const codeMatch = gradle.match(/koraVersionCode'\)\s*\?:\s*'(\d+)'/);
    const nameMatch = gradle.match(/koraVersionName'\)\s*\?:\s*'1\.0\.(\d+)'/);
    assert.ok(codeMatch && Number(codeMatch[1]) >= 497);
    assert.ok(nameMatch && Number(nameMatch[1]) >= 397);
  });
});
