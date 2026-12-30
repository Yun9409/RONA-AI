import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  MAX_TRACKED_PC_IMAGE_OBJECT_URLS_DESKTOP,
  MAX_TRACKED_PC_IMAGE_OBJECT_URLS_MOBILE,
  cleanupUnreferencedPcServerObjectUrls,
  createTrackedPcServerObjectUrl,
  getMaxTrackedPcImageObjectUrls,
  getTrackedPcServerObjectUrlCount,
  isMobilePcImageCacheEnv,
  isTrackedPcServerObjectUrl,
  revokePcServerObjectUrl,
} from '../src/utils/pcServerClient.ts';
import {
  base64ToArrayBuffer,
  conditionMono44kSamples,
  createConditionedAudioBlobUrl,
  encodeFloat32ToWav16BitMono,
  revokeAllConditionedAudioBlobUrls,
  revokeConditionedAudioBlobUrl,
} from '../src/utils/elevenLabsAudioConditioner.ts';
import {
  ASSET_STUDIO_INTER_CUT_YIELD_MS,
  pruneInactiveCharIdbMediaCache,
  yieldForWebViewGc,
} from '../src/components/AssetStudioView.tsx';
import { runAssetBatchQueueWithRetry } from '../src/utils/assetStudioTemplate.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function createMockEventBus() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      const type = typeof ev === 'string' ? ev : ev?.type;
      const set = listeners.get(type);
      if (set) {
        for (const fn of Array.from(set)) fn(ev);
      }
      return true;
    },
    listenerCount(type) {
      return listeners.get(type)?.size || 0;
    },
  };
}

describe('Batch 18: AssetStudio 30-cut stability, pcServerClient blob cleanup, modelHub visibility polling, audio conditioner & UI touch target', () => {
  it('1) pcServerClient: protects DOM img/video/source blob URLs on kora:memory-cleanup, revokes unreferenced entries, and enforces mobile(16)/desktop(32) caps', () => {
    const origWindow = globalThis.window;
    const origDocument = globalThis.document;
    const origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;

    const revoked = [];
    const created = [];
    let seq = 0;
    let activeDomMedia = [];

    const winBus = createMockEventBus();
    const mockWindow = {
      ...winBus,
      Capacitor: { isNativePlatform: () => true },
      ronaDesktop: undefined,
    };
    const mockDocument = {
      querySelectorAll(selector) {
        if (
          typeof selector === 'string' &&
          selector.includes('img[src^="blob:"]') &&
          selector.includes('video[src^="blob:"]') &&
          selector.includes('source[src^="blob:"]')
        ) {
          return activeDomMedia;
        }
        return [];
      },
    };

    URL.createObjectURL = () => {
      const u = `blob:http://localhost/b18-${++seq}`;
      created.push(u);
      return u;
    };
    URL.revokeObjectURL = (u) => {
      revoked.push(u);
    };

    try {
      globalThis.window = mockWindow;
      globalThis.document = mockDocument;
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Mobile' },
      });

      // Clear any leftover entries from other tests
      cleanupUnreferencedPcServerObjectUrls();
      revoked.length = 0;

      // Mobile cap: 16
      assert.equal(MAX_TRACKED_PC_IMAGE_OBJECT_URLS_MOBILE, 16);
      assert.equal(MAX_TRACKED_PC_IMAGE_OBJECT_URLS_DESKTOP, 32);
      assert.equal(isMobilePcImageCacheEnv(), true);
      assert.equal(getMaxTrackedPcImageObjectUrls(), 16);

      const mobileUrls = [];
      for (let i = 0; i < 20; i += 1) {
        mobileUrls.push(createTrackedPcServerObjectUrl(new Blob([new Uint8Array([i])]), 'image/png'));
      }
      assert.equal(getTrackedPcServerObjectUrlCount(), 16, 'mobile blob cache must stay capped at 16');
      assert.deepEqual(
        revoked,
        mobileUrls.slice(0, 4),
        'oldest 4 entries should be evicted on mobile overflow'
      );

      // Protect 3 URLs referenced by <img>, <video>, <source> in DOM; unreferenced 13 should be revoked on kora:memory-cleanup
      const keptImg = mobileUrls[4];
      const keptVideo = mobileUrls[10];
      const keptSource = mobileUrls[19];
      activeDomMedia = [
        { getAttribute: (name) => (name === 'src' ? keptImg : null) },
        { src: keptVideo },
        { currentSrc: keptSource },
      ];
      revoked.length = 0;

      mockWindow.dispatchEvent({ type: 'kora:memory-cleanup' });

      assert.equal(getTrackedPcServerObjectUrlCount(), 3, 'only the 3 DOM-referenced URLs must remain');
      assert.equal(isTrackedPcServerObjectUrl(keptImg), true);
      assert.equal(isTrackedPcServerObjectUrl(keptVideo), true);
      assert.equal(isTrackedPcServerObjectUrl(keptSource), true);
      assert.equal(revoked.length, 13, 'all 13 unreferenced entries must be revoked');
      assert.equal(revoked.includes(keptImg), false);
      assert.equal(revoked.includes(keptVideo), false);
      assert.equal(revoked.includes(keptSource), false);

      // Clear DOM refs and test Desktop cap: 32
      activeDomMedia = [];
      cleanupUnreferencedPcServerObjectUrls();
      revoked.length = 0;

      mockWindow.Capacitor = { isNativePlatform: () => false };
      mockWindow.ronaDesktop = { isDesktop: true };
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron/34.0' },
      });

      assert.equal(isMobilePcImageCacheEnv(), false);
      assert.equal(getMaxTrackedPcImageObjectUrls(), 32);

      const desktopUrls = [];
      for (let i = 0; i < 38; i += 1) {
        desktopUrls.push(createTrackedPcServerObjectUrl(new Blob([new Uint8Array([i])]), 'image/png'));
      }
      assert.equal(getTrackedPcServerObjectUrlCount(), 32, 'desktop blob cache must stay capped at 32');
      assert.deepEqual(
        revoked,
        desktopUrls.slice(0, 6),
        'oldest 6 entries should be evicted on desktop overflow'
      );

      for (const u of desktopUrls) revokePcServerObjectUrl(u);
      assert.equal(getTrackedPcServerObjectUrlCount(), 0);
    } finally {
      activeDomMedia = [];
      cleanupUnreferencedPcServerObjectUrls();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
      if (origWindow === undefined) delete globalThis.window;
      else globalThis.window = origWindow;
      if (origDocument === undefined) delete globalThis.document;
      else globalThis.document = origDocument;
      if (origNavigator) Object.defineProperty(globalThis, 'navigator', origNavigator);
      else delete globalThis.navigator;
    }
  });

  it('2) modelHubDownloader: pauses PC task polling when document is hidden and resumes on visible at 1200ms', async () => {
    const origWindow = globalThis.window;
    const origDocument = globalThis.document;
    const origFetch = globalThis.fetch;

    const winBus = createMockEventBus();
    const docBus = createMockEventBus();
    let nextTimerId = 1;
    const activeIntervals = new Map();

    const mockWindow = {
      ...winBus,
      setInterval(fn, ms) {
        const id = nextTimerId++;
        activeIntervals.set(id, { fn, ms });
        return id;
      },
      clearInterval(id) {
        activeIntervals.delete(id);
      },
      setTimeout,
      clearTimeout,
      ronaDesktop: { isDesktop: true },
    };

    const mockDocument = {
      ...docBus,
      visibilityState: 'visible',
    };

    let statusFetchCount = 0;
    const fetchMock = async (url) => {
      const s = String(url);
      if (s.includes('/api/models/download/status')) {
        statusFetchCount += 1;
        return new Response(
          JSON.stringify({
            ok: true,
            active: {
              id: 'dl-job-b18',
              status: 'downloading',
              fileName: 'model.gguf',
              displayName: 'Test Model',
              category: 'checkpoints',
              percent: 42,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (s.includes('/api/models/sd-convert/status')) {
        return new Response(JSON.stringify({ ok: true, active: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    let unbind = () => {};
    try {
      globalThis.window = mockWindow;
      globalThis.document = mockDocument;
      globalThis.fetch = fetchMock;

      // Fresh import with query string so visibilityPolling binds to mockWindow/mockDocument
      const mod = await import(`../src/utils/modelHubDownloader.ts?b18=${Date.now()}`);
      unbind = mod.bindModelHubStoreCallbacks({
        getSettings: () => ({
          pcServerEnabled: true,
          pcServerBaseUrl: 'http://127.0.0.1:48720',
          pcServerAccessToken: 'test-token',
          sdStudio: { models: [], selectedModelId: '' },
        }),
        getModels: () => [],
        onAddLocalModel: () => {},
        onUpdateSettings: () => {},
      });

      await mod.reconcileHubDownloadsNow();
      assert.equal(statusFetchCount, 1, 'initial reconcile should poll PC job status once');
      assert.equal(activeIntervals.size, 1, 'active PC download must arm 1 visibility-aware interval');
      const [firstInterval] = Array.from(activeIntervals.values());
      assert.equal(firstInterval.ms, 1200, 'PC hub polling interval must be 1200ms');

      // Visible tick executes poll
      firstInterval.fn();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(statusFetchCount, 2, 'visible interval tick must poll PC job status');

      // Transition to background (hidden): timer must pause immediately
      mockDocument.visibilityState = 'hidden';
      mockDocument.dispatchEvent({ type: 'visibilitychange' });
      assert.equal(activeIntervals.size, 0, 'polling interval must be cleared while document is hidden');

      const countWhileHidden = statusFetchCount;
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(statusFetchCount, countWhileHidden, 'no polling should happen while hidden');

      // Transition back to foreground (visible): immediate catch-up poll + 1200ms timer resumed
      mockDocument.visibilityState = 'visible';
      mockDocument.dispatchEvent({ type: 'visibilitychange' });
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(
        statusFetchCount,
        countWhileHidden + 1,
        'returning to visible must immediately run a catch-up poll'
      );
      assert.equal(activeIntervals.size, 1, 'returning to visible must resume polling interval');
      const [resumedInterval] = Array.from(activeIntervals.values());
      assert.equal(resumedInterval.ms, 1200, 'resumed interval must remain 1200ms');
    } finally {
      unbind();
      assert.equal(activeIntervals.size, 0, 'unbind must clear active poll interval');
      globalThis.fetch = origFetch;
      if (origWindow === undefined) delete globalThis.window;
      else globalThis.window = origWindow;
      if (origDocument === undefined) delete globalThis.document;
      else globalThis.document = origDocument;
    }

    const downloaderSrc = readNorm('src/utils/modelHubDownloader.ts');
    assert.ok(downloaderSrc.includes('createVisibilityAwareInterval('));
    assert.equal(/\bsetInterval\s*\([\s\S]{0,120}\b550\b/.test(downloaderSrc), false);
  });

  it('3) AssetStudioView: enforces awaited IDB backpressure, inter-cut preview clear & 80ms GC yield, thumbnail-first lazy/async img, and inactive char cache eviction', async () => {
    // 3-a) Inactive character idbMediaByChar pruning
    const cache = {
      char_a: { avatar: 'a', assets: [], expressionImages: { happy: { dataUrl: 'data:a' } } },
      char_b: { avatar: 'b', assets: [], expressionImages: { happy: { dataUrl: 'data:b' } } },
      char_c: { avatar: 'c', assets: [], expressionImages: { happy: { dataUrl: 'data:c' } } },
    };
    const pruned = pruneInactiveCharIdbMediaCache(cache, 'char_b');
    assert.deepEqual(Object.keys(pruned), ['char_b']);
    assert.equal(pruned.char_b, cache.char_b);
    assert.equal(
      pruneInactiveCharIdbMediaCache(pruned, 'char_b'),
      pruned,
      'already-pruned single-key cache should preserve object identity'
    );
    assert.deepEqual(pruneInactiveCharIdbMediaCache(cache, ''), {});
    assert.deepEqual(pruneInactiveCharIdbMediaCache(cache, 'char_missing'), {});

    // 3-b) Inter-cut 80ms GC yield & abort responsiveness
    assert.equal(ASSET_STUDIO_INTER_CUT_YIELD_MS, 80);
    const t0 = Date.now();
    await yieldForWebViewGc(ASSET_STUDIO_INTER_CUT_YIELD_MS);
    const elapsed = Date.now() - t0;
    assert.ok(elapsed >= 60, `expected ~80ms GC yield, got ${elapsed}ms`);

    const abortCtrl = new AbortController();
    const tAbort0 = Date.now();
    setTimeout(() => abortCtrl.abort(), 10);
    await yieldForWebViewGc(250, abortCtrl.signal);
    const abortElapsed = Date.now() - tAbort0;
    assert.ok(abortElapsed < 150, `aborted GC yield should exit promptly, got ${abortElapsed}ms`);

    // 3-c) Simulated batch loop verifying IDB await completion order & immediate preview clear on both success and failure
    const timeline = [];
    let activeCutPreview = null;
    const ctrl = new AbortController();
    const items = [
      { key: 'happy', label: '행복' },
      { key: 'angry', label: '화남' },
      { key: 'sad', label: '슬픔' },
    ];

    const outcome = await runAssetBatchQueueWithRetry({
      items,
      signal: ctrl.signal,
      retryDelayMs: 10,
      maxRetries: 0,
      runItem: async (item, i, attempt) => {
        if (i > 0 && attempt === 0) {
          assert.equal(activeCutPreview, null, `preview must be cleared before cut ${item.key}`);
          await yieldForWebViewGc(20, ctrl.signal);
        }
        timeline.push(`start:${item.key}`);
        activeCutPreview = { key: item.key, dataUrl: `data:image/jpeg;base64,TEMP_${item.key}` };
        try {
          if (item.key === 'angry') {
            throw new Error('simulated permanent failure');
          }
          // Simulate awaited IDB persistence backpressure
          await new Promise((r) => setTimeout(r, 25));
          timeline.push(`idb-done:${item.key}`);
        } finally {
          activeCutPreview = activeCutPreview ? { ...activeCutPreview, dataUrl: '' } : null;
          activeCutPreview = null;
          timeline.push(`preview-cleared:${item.key}`);
        }
      },
    });

    assert.equal(outcome.completedCount, 2);
    assert.equal(outcome.failedItems.length, 1);
    assert.equal(activeCutPreview, null);
    assert.deepEqual(timeline, [
      'start:happy',
      'idb-done:happy',
      'preview-cleared:happy',
      'start:angry',
      'preview-cleared:angry',
      'start:sad',
      'idb-done:sad',
      'preview-cleared:sad',
    ]);

    // 3-d) Source verification of AssetStudioView.tsx wiring
    const src = readNorm('src/components/AssetStudioView.tsx');
    const exprPersistStart = src.indexOf('const persistSingleExpressionCut = useCallback(');
    const scenePersistStart = src.indexOf('const persistSingleSceneAsset = useCallback(');
    const deleteExprStart = src.indexOf('const executeDeleteExpressionCut =');
    assert.ok(exprPersistStart > 0 && scenePersistStart > exprPersistStart && deleteExprStart > scenePersistStart);
    const exprPersistBody = src.slice(exprPersistStart, scenePersistStart);
    const scenePersistBody = src.slice(scenePersistStart, deleteExprStart);

    assert.equal(
      /void\s+upsertCharExpressionImageInIdb\s*\(/.test(exprPersistBody),
      false,
      'persistSingleExpressionCut must not fire-and-forget upsertCharExpressionImageInIdb'
    );
    assert.equal(
      /void\s+upsertCharAssetInIdb\s*\(/.test(scenePersistBody),
      false,
      'persistSingleSceneAsset must not fire-and-forget upsertCharAssetInIdb'
    );
    assert.match(exprPersistBody, /async\s*\(/);
    assert.match(exprPersistBody, /await\s+upsertCharExpressionImageInIdb\s*\(/);
    assert.match(scenePersistBody, /async\s*\(/);
    assert.match(scenePersistBody, /await\s+upsertCharAssetInIdb\s*\(/);
    assert.match(src, /await\s+persistSingleExpressionCut\s*\(/);
    assert.match(src, /await\s+persistSingleSceneAsset\s*\(/);
    assert.match(src, /await\s+yieldForWebViewGc\s*\(\s*ASSET_STUDIO_INTER_CUT_YIELD_MS/);
    assert.match(src, /window\.addEventListener\(\s*'kora:memory-cleanup'/);
    assert.match(src, /pruneInactiveCharIdbMediaCache\(prev,\s*selectedCharId\)/);
    assert.match(src, /expressionThumbs\[item\.key\]\s*\|\|\s*saved\?\.dataUrl/);
    assert.match(src, /sceneThumbs\[sc\.key\]\s*\|\|\s*sc\.thumbnailDataUrl\s*\|\|\s*sc\.dataUrl/);

    // Every <img> in AssetStudioView must have both loading="lazy" and decoding="async"
    const imgTags = src.match(/<img\b[\s\S]*?\/>/g) || [];
    assert.ok(imgTags.length >= 4, `expected >= 4 <img> tags in AssetStudioView, found ${imgTags.length}`);
    for (const tag of imgTags) {
      assert.ok(tag.includes('decoding="async"'), `missing decoding="async" on img: ${tag}`);
      assert.ok(tag.includes('loading="lazy"'), `missing loading="lazy" on img: ${tag}`);
    }
  });

  it('4) elevenLabsAudioConditioner: eliminates unrevoked URL.createObjectURL leaks while keeping base64ToArrayBuffer and encodeFloat32ToWav16BitMono intact', () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const created = [];
    const revoked = [];
    let seq = 0;

    URL.createObjectURL = () => {
      const u = `blob:http://localhost/audio-${++seq}`;
      created.push(u);
      return u;
    };
    URL.revokeObjectURL = (u) => {
      revoked.push(u);
    };

    try {
      // Build 1.2s of audible 440Hz sine at 44.1kHz
      const sr = 44100;
      const samples = new Float32Array(Math.round(sr * 1.2));
      for (let i = 0; i < samples.length; i += 1) {
        samples[i] = 0.25 * Math.sin((2 * Math.PI * 440 * i) / sr);
      }

      // Default calls (normal & skipConditioning) must NOT leak object URLs
      const normal = conditionMono44kSamples(samples, 1.2);
      assert.equal(normal.blobUrl, '');
      assert.ok(normal.wavBuffer.byteLength > 44);
      assert.ok(normal.wavBase64.length > 0);

      const skipped = conditionMono44kSamples(samples, 1.2, { skipConditioning: true });
      assert.equal(skipped.blobUrl, '');
      assert.equal(created.length, 0, 'default conditioning must not allocate unrevoked Blob URLs');

      // Explicit helper creation + revocation
      const explicitUrl = createConditionedAudioBlobUrl(normal);
      assert.ok(explicitUrl.startsWith('blob:'));
      assert.equal(created.length, 1);
      assert.equal(revokeConditionedAudioBlobUrl(explicitUrl), true);
      assert.deepEqual(revoked, [explicitUrl]);

      // Opt-in createBlobUrl + object-form revoke clears blobUrl field
      const withUrl = conditionMono44kSamples(samples, 1.2, { createBlobUrl: true });
      assert.ok(withUrl.blobUrl.startsWith('blob:'));
      const optUrl = withUrl.blobUrl;
      assert.equal(revokeConditionedAudioBlobUrl(withUrl), true);
      assert.equal(withUrl.blobUrl, '');
      assert.ok(revoked.includes(optUrl));

      // Preserved external exports: encodeFloat32ToWav16BitMono & base64ToArrayBuffer
      const wav = encodeFloat32ToWav16BitMono(new Float32Array([0, 0.5, -0.5, 0]), 16000);
      const header = Buffer.from(wav).subarray(0, 4).toString('ascii');
      assert.equal(header, 'RIFF');
      const b64 = Buffer.from(wav).toString('base64');
      const roundTrip = base64ToArrayBuffer(b64);
      assert.equal(Buffer.from(roundTrip).equals(Buffer.from(wav)), true);
    } finally {
      revokeAllConditionedAudioBlobUrls();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('5) HomeLauncher QA touch target & Batch 17 Hexagon protected invariants', () => {
    const homeSrc = readNorm('src/components/HomeLauncher.tsx');
    const histIdx = homeSrc.indexOf('data-testid="home-history-btn"');
    assert.ok(histIdx > 0, 'home-history-btn must exist in HomeLauncher.tsx');
    const histBlock = homeSrc.slice(histIdx, histIdx + 420);
    assert.ok(histBlock.includes('touch-target'), 'home-history-btn must include .touch-target');
    assert.ok(histBlock.includes('min-w-[44px]'), 'home-history-btn must include min-w-[44px]');
    assert.ok(histBlock.includes('min-h-[44px]'), 'home-history-btn must include min-h-[44px]');
    assert.equal(/\bw-10\s+h-10\b/.test(histBlock), false, 'home-history-btn must no longer be 40x40 (w-10 h-10)');

    // Protected artifacts unchanged & version bumped to 1.0.402 / 502
    const lock = JSON.parse(readNorm('rona-artifacts.lock.json'));
    assert.equal(lock.artifacts['rona-engine-sdcpp']?.version, '1.0.6');
    assert.equal(lock.artifacts['rona-core-image-hub']?.version, '1.0.22');
    const pkg = JSON.parse(readNorm('package.json'));
    assert.equal(pkg.version, '1.0.402');
    const gradle = readNorm('android/app/build.gradle');
    assert.ok(gradle.includes('com.rona:rona-engine-mlkit-genai:1.0.1'));
    assert.match(gradle, /koraVersionCode'\)\s*\?:\s*'502'/);
    assert.match(gradle, /koraVersionName'\)\s*\?:\s*'1\.0\.402'/);
  });
});
