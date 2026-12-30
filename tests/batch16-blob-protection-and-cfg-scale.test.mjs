import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  configureImageHubAdapters,
  createSdModelConfig,
  generateStudioImage,
  invalidateNativeSdReadyCache,
} from '@rona/core-image-hub';
import { buildRonaBootstrapScript } from '../src/sdk/ronaBridgeBootstrap.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

const PNG_1X1_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8b8AAAAASUVORK5CYII=';

function createDomAwareBootstrapSandbox() {
  const listeners = new Map();
  const postedToParent = [];
  const createdUrls = [];
  const revokedUrls = [];
  let activeMediaElements = [];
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
      querySelectorAll(selector) {
        if (
          typeof selector === 'string' &&
          selector.includes('img[src^="blob:"]') &&
          selector.includes('video[src^="blob:"]') &&
          selector.includes('source[src^="blob:"]')
        ) {
          return activeMediaElements;
        }
        return [];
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

  const emitGeneratedImage = async (label) => {
    const before = postedToParent.length;
    const p = mockWindow.rona.images.generate({ prompt: label });
    const rpc = postedToParent.slice(before).find((m) => m.__ronaRpc && m.method === 'images.generate');
    assert.ok(rpc?.requestId, `expected RPC requestId for ${label}`);
    emitParentMessage({
      __ronaRpcRes: true,
      requestId: rpc.requestId,
      ok: true,
      result: { __ronaDataBuffer: new Uint8Array([1, 2, 3, 4]).buffer, __ronaDataMime: 'image/png' },
    });
    const res = await p;
    assert.ok(res.dataUrl.startsWith('blob:mock-'));
    return res.dataUrl;
  };

  return {
    window: mockWindow,
    revokedUrls,
    emitParentMessage,
    emitGeneratedImage,
    setActiveDomMedia(elements) {
      activeMediaElements = elements;
    },
  };
}

describe('Batch 16: Lana active blob protection, startSdServer cfgScale, and launcher copy', () => {
  it('1) memory_cleanup preserves DOM img/video/source blob URLs and the 6 most recent entries, revoking only unreferenced older URLs, while pagehide revokes all', async () => {
    const sb = createDomAwareBootstrapSandbox();
    const urls = [];
    for (let i = 1; i <= 9; i++) {
      urls.push(await sb.emitGeneratedImage(`img-${i}`));
    }
    // urls[0] (1st) is rendered in an <img>, urls[1] (2nd) in a <video>/<source>,
    // urls[2] (3rd) is unreferenced and older than the 6 most recent (urls[3]..urls[8]).
    sb.setActiveDomMedia([
      { getAttribute: (attr) => (attr === 'src' ? urls[0] : null), src: urls[0] },
      { src: urls[1] },
    ]);

    sb.window.dispatchEvent({ type: 'kora:memory-cleanup' });
    assert.deepEqual(
      sb.revokedUrls,
      [urls[2]],
      'only the unreferenced older blob URL outside top-6 should be revoked on kora:memory-cleanup'
    );

    // Generating a 10th image pushes urls[3] out of the top-6 recent set;
    // host memory_cleanup must revoke ONLY urls[3] while preserving DOM refs and urls[4]..urls[9].
    const url10 = await sb.emitGeneratedImage('img-10');
    urls.push(url10);
    sb.emitParentMessage({ __ronaEvent: true, kind: 'memory_cleanup' });
    assert.deepEqual(
      sb.revokedUrls,
      [urls[2], urls[3]],
      'host memory_cleanup must revoke only newly aged-out unreferenced URL'
    );

    // pagehide must force-revoke every remaining cached blob URL (including DOM refs and recent 6).
    sb.window.dispatchEvent({ type: 'pagehide' });
    const expectedAll = new Set(urls);
    const revokedSet = new Set(sb.revokedUrls);
    assert.equal(revokedSet.size, expectedAll.size, 'pagehide must revoke all generated blob URLs');
    for (const u of expectedAll) {
      assert.ok(revokedSet.has(u), `expected ${u} to be revoked on pagehide`);
    }
  });

  it('2) startSdServer receives cfgScale: 1 from @rona/core-image-hub when generating with imgCfgScale=1', async () => {
    const startCalls = [];
    const server = http.createServer((req, res) => {
      if (req.url === '/sdcpp/v1/capabilities') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ upscalers: [], loras: [] }));
        return;
      }
      if (req.url === '/sdcpp/v1/img_gen') {
        req.resume();
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: 'job-b16', poll_url: '/sdcpp/v1/jobs/job-b16' }));
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const rootBase = `http://127.0.0.1:${port}`;

    try {
      configureImageHubAdapters({
        native: {
          isNativeAndroidApp: () => true,
          getLocalSdAuthToken: () => 'sd-tok',
          setLocalSdAuthToken: () => {},
          KoraOnDevice: {
            async startSdServer(params) {
              startCalls.push(params);
              return {
                ok: true,
                reused: false,
                baseUrl: rootBase,
                port,
                localApiToken: 'sd-tok',
                backend: 'Hexagon NPU',
                availRamMb: 6144,
                totalRamMb: 12288,
              };
            },
            async getSdServerStatus() {
              return {
                running: true,
                exitCode: -1,
                crashReason: '',
                port,
                baseUrl: rootBase,
                backend: 'Hexagon NPU',
                modelName: 'qwen-image-turbo',
                loadedComponents: '',
                stage: 'idle',
                timingCycleId: 1,
                timingCycleDone: true,
                lastLog: '',
                logTail: '',
              };
            },
            async pollSdJob() {
              return {
                httpStatus: 200,
                status: 'completed',
                nativeDiag: { running: true, backend: 'Hexagon NPU', timingCycleId: 1, timingCycleDone: true },
                result: { output_format: 'png', images: [{ index: 0, b64_json: PNG_1X1_B64 }] },
              };
            },
            async stopSdServer() {
              return { ok: true };
            },
            async listSdVaultFiles() {
              return { files: [] };
            },
            async inspectVaultStorage() {
              return { llmFiles: [] };
            },
          },
        },
        http: {
          isLocalOrLanUrl: (u) => /^http:\/\/127\.0\.0\.1:/i.test(String(u || '')),
          isLoopbackHttpUrl: (u) => /^http:\/\/127\.0\.0\.1:/i.test(String(u || '')),
          isPrivateOrLocalCleartextAllowed: () => true,
        },
        ai: {
          dedicateResourcesForLocalImageGeneration: async () => {},
          hasActiveLocalImageSlot: () => true,
        },
      });

      const model = createSdModelConfig({
        id: 'dit-turbo-cfg1',
        name: 'Qwen Image Turbo',
        kind: 'dit',
        diffusionModelPath: 'qwen_image_turbo.gguf',
        vaePath: 'qwen_vae.safetensors',
        llmPath: 'qwen_vl.gguf',
      });

      invalidateNativeSdReadyCache();
      await generateStudioImage(
        {
          imageBackend: 'sd',
          sdBaseUrl: rootBase,
          sdModelName: 'qwen_image_turbo.gguf',
          imgWidth: 512,
          imgHeight: 512,
          imgSteps: 8,
          imgCfgScale: 1,
          imgSampler: 'euler',
          imgScheduler: 'simple',
          imgSeed: 123,
          imgPromptPrefix: '',
          imgNegativePrompt: '',
          sdStudio: {
            models: [model],
            selectedModelId: model.id,
          },
        },
        { prompt: 'sunrise over mountains' }
      );

      assert.equal(startCalls.length, 1);
      assert.equal(startCalls[0].cfgScale, 1, 'startSdServer must receive cfgScale: 1');
    } finally {
      invalidateNativeSdReadyCache();
      server.close();
    }
  });

  it('3) MiniAppsLauncherView empty state removes legacy voice wording and build.gradle bumps to 1.0.400 / 500', () => {
    const launcherSrc = readNorm('src/components/MiniAppsLauncherView.tsx');
    assert.ok(
      launcherSrc.includes('설치된 미니앱이 없습니다. 스토어에서 프리셋, 공방, Lana 등을 설치해 보세요.'),
      'MiniAppsLauncherView empty state copy must list 프리셋, 공방, Lana'
    );
    assert.equal(launcherSrc.includes('보이스, 프리셋'), false);

    const gradle = readNorm('android/app/build.gradle');
    assert.match(gradle, /koraVersionCode'\)\s*\?:\s*'500'/);
    assert.match(gradle, /koraVersionName'\)\s*\?:\s*'1\.0\.400'/);

    const lock = JSON.parse(readNorm('rona-artifacts.lock.json'));
    assert.equal(lock.artifacts['rona-engine-sdcpp']?.version, '1.0.6');
    assert.equal(lock.artifacts['rona-engine-sdcpp']?.tag, 'v1.0.6');
    assert.equal(
      lock.artifacts['rona-engine-sdcpp']?.assets?.[0]?.sha256,
      'ae94aa6e3c00c79e6f1c31c201560b57737c2c562fb39c56ee5b6e43538d7aed'
    );
    assert.equal(lock.artifacts['rona-core-image-hub']?.version, '1.0.22');
    assert.equal(
      lock.artifacts['rona-core-image-hub']?.assets?.[0]?.sha256,
      'deb80911d935554cd17ac48b10bee53c5afd34b988032086e4a9a1ee6a661b47'
    );
  });
});
