import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import { buildRonaBootstrapScript } from '../src/sdk/ronaBridgeBootstrap.ts';
import {
  extractBlobRecordBuffer,
  normalizeBlobWriteData,
  ronaStorageGetBlob,
  ronaStorageGetBlobBinary,
  ronaStorageQueryPrefix,
  ronaStorageSet,
  ronaStorageSetBlob,
} from '../src/sdk/ronaExtensionStore.ts';
import {
  applyRonaLlmRequestOverrides,
  getRonaLlmStatusSnapshot,
  isRpcMethodPermitted,
  resolveRequiredPermissionsForRpc,
  validateNetProxyTargetUrl,
} from '../src/sdk/ronaHostBridge.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function createFakeIndexedDb() {
  const stores = new Map();

  const makeStoreApi = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const map = stores.get(name);
    return {
      createIndex() {},
      put(val) {
        const key = String(val.nsKey ?? val.packId ?? val.key ?? val.verKey ?? '');
        map.set(key, val);
        return {};
      },
      get(key) {
        const req = {};
        queueMicrotask(() => {
          req.result = map.get(String(key));
          req.onsuccess?.();
        });
        return req;
      },
      delete(key) {
        map.delete(String(key));
        return {};
      },
      openCursor(range) {
        const req = {};
        const entries = Array.from(map.entries())
          .filter(([k]) => {
            if (!range) return true;
            if (range.lower !== undefined && k < range.lower) return false;
            if (range.upper !== undefined && k > range.upper) return false;
            return true;
          })
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        let idx = 0;
        const advance = () => {
          if (idx >= entries.length) {
            req.result = null;
            req.onsuccess?.();
            return;
          }
          const [key, value] = entries[idx++];
          req.result = {
            key,
            value,
            continue() {
              queueMicrotask(advance);
            },
          };
          req.onsuccess?.();
        };
        queueMicrotask(advance);
        return req;
      },
    };
  };

  const db = {
    objectStoreNames: {
      contains: (name) => stores.has(name),
    },
    createObjectStore(name) {
      return makeStoreApi(name);
    },
    transaction() {
      const tx = {
        objectStore: (name) => makeStoreApi(name),
      };
      queueMicrotask(() => tx.oncomplete?.());
      return tx;
    },
    close() {
      db.onclose?.();
    },
    onversionchange: undefined,
    onclose: undefined,
  };

  return {
    stores,
    indexedDB: {
      open() {
        const req = {};
        queueMicrotask(() => {
          req.result = db;
          req.onupgradeneeded?.();
          req.onsuccess?.();
        });
        return req;
      },
    },
    IDBKeyRange: {
      bound: (lower, upper) => ({ lower, upper }),
      only: (val) => ({ lower: val, upper: val }),
    },
  };
}

describe('Batch 23 (v1.0.410~v1.0.411): Settings Layout Stability, Shared Hub Header 44px & Minimal RONA-SDK P0/P1 Extensions', () => {
  it('1) Bumps RONA-AI to v1.0.415 / versionCode 515 and preserves protected engine lock versions', () => {
    const pkg = JSON.parse(readNorm('package.json'));
    const lockPkg = JSON.parse(readNorm('package-lock.json'));
    assert.equal(pkg.version, '1.0.415');
    assert.equal(lockPkg.version, '1.0.415');
    assert.equal(lockPkg.packages[''].version, '1.0.415');

    const gradle = readNorm('android/app/build.gradle');
    assert.match(gradle, /koraVersionCode'\)\s*\?:\s*'515'/);
    assert.match(gradle, /koraVersionName'\)\s*\?:\s*'1\.0\.415'/);

    const lock = JSON.parse(readNorm('rona-artifacts.lock.json'));
    assert.equal(lock.artifacts['rona-engine-sdcpp']?.version, '1.0.6');
    assert.equal(lock.artifacts['rona-core-image-hub']?.version, '1.0.22');
    assert.ok(gradle.includes('com.rona:rona-engine-mlkit-genai:1.0.1'));
  });

  it('2) Separates 4-tab switcher out of AdvancedCompactSettingsView <header> (53px fixed) and unifies all settings back buttons to 44x44px (.touch-target)', () => {
    const advSrc = readNorm('src/components/settings/AdvancedCompactSettingsView.tsx');
    const headerStart = advSrc.indexOf('<header');
    const headerEnd = advSrc.indexOf('</header>', headerStart);
    assert.ok(headerStart > 0 && headerEnd > headerStart);
    const advHeader = advSrc.slice(headerStart, headerEnd);

    assert.ok(advHeader.includes('h-13'), 'AdvancedCompactSettingsView header must use fixed h-13 (53px)');
    assert.equal(
      advHeader.includes('role="tablist"'),
      false,
      '4-section tablist must be outside <header> to prevent +58px jump'
    );
    const tablistIdx = advSrc.indexOf('aria-label="고급 설정 분류"');
    assert.ok(tablistIdx > headerEnd, '4-section tablist must sit inside body below </header>');

    const settingsFiles = [
      'src/components/settings/SettingsHomeView.tsx',
      'src/components/settings/MiniAppPermissionsView.tsx',
      'src/components/settings/InferenceEquipView.tsx',
      'src/components/settings/ProfileEditView.tsx',
      'src/components/settings/AdvancedCompactSettingsView.tsx',
      'src/components/settings/SettingsSubViews.tsx',
      'src/components/EngineSettingsView.tsx',
    ];
    for (const relPath of settingsFiles) {
      const src = readNorm(relPath);
      const headerBlocks = src.match(/<header[\s\S]*?<\/header>/g) || [];
      assert.ok(headerBlocks.length >= 1, `${relPath} must have at least one <header>`);
      for (const hb of headerBlocks) {
        if (!hb.includes('ArrowLeft')) continue;
        assert.ok(
          hb.includes('w-11 h-11 min-w-[44px] min-h-[44px]') && hb.includes('touch-target'),
          `${relPath} back button must use unified 44x44px (.touch-target) sizing`
        );
        assert.equal(
          hb.includes('w-8 h-8') || hb.includes('h-9 w-9'),
          false,
          `${relPath} must not keep legacy 32px/36px back button sizing`
        );
      }
    }

    // Shared hub <header> in App.tsx (server_hub, hw_accel, etc.) matches 53px bar & 44px back/theme buttons
    const appSrc = readNorm('src/App.tsx');
    const appHeaderMatch = appSrc.match(/<header className="kora-header[\s\S]*?<\/header>/);
    assert.ok(appHeaderMatch, 'App.tsx shared kora-header must exist');
    const appHeader = appHeaderMatch[0];
    assert.ok(
      appHeader.includes('kora-header-inner h-[52px]'),
      'App.tsx shared header must keep h-[52px] (53px with 1px border-b)'
    );
    assert.ok(
      appHeader.includes('h-11 min-h-[44px] min-w-[44px]'),
      'App.tsx shared header back button must enforce 44px height & touch target'
    );
    assert.ok(
      appHeader.includes('<ArrowLeft className="w-5 h-5 shrink-0" />'),
      'App.tsx shared header back icon must match SettingsHomeView w-5 h-5'
    );
    assert.ok(
      appHeader.includes('h-11 w-11 min-w-[44px] min-h-[44px]'),
      'App.tsx shared header theme toggle button must enforce 44x44px touch target'
    );
    assert.equal(
      appHeader.includes('h-9 ') || appHeader.includes('h-9 w-9'),
      false,
      'App.tsx shared header must not keep legacy h-9 (36px) button sizing'
    );
  });

  it('3) Extends RonaLlmChatRequest optional overrides & llm.getStatus() without mutating defaults when omitted', () => {
    const base = { ...DEFAULT_ENGINE_SETTINGS };
    const unchanged = applyRonaLlmRequestOverrides(base, {});
    assert.equal(unchanged.temperature, base.temperature);
    assert.equal(unchanged.maxTokens, base.maxTokens);
    assert.equal(unchanged.stopStrings, base.stopStrings);
    assert.equal(unchanged.requestTimeoutSec, base.requestTimeoutSec);

    const overridden = applyRonaLlmRequestOverrides(base, {
      runtime: 'api',
      temperature: 1.15,
      maxTokens: 1024,
      timeoutMs: 45000,
      stop: ['\nUser:', '<|end|>'],
      modelId: 'openai/gpt-4o-mini',
    });
    assert.equal(overridden.activeLlmRuntime, 'api');
    assert.equal(overridden.temperature, 1.15);
    assert.equal(overridden.maxTokens, 1024);
    assert.equal(overridden.requestTimeoutSec, 45);
    assert.equal(overridden.stopStrings, '\nUser:\n<|end|>');
    assert.equal(overridden.llmModelName, 'openai/gpt-4o-mini');

    const status = getRonaLlmStatusSnapshot(base, []);
    assert.equal(status.busy, null);
    assert.equal(status.activeCount, 0);
    assert.equal(typeof status.runtime, 'string');
    assert.equal(typeof status.model, 'string');

    const bootstrap = buildRonaBootstrapScript({ extensionId: 'pack-test' });
    assert.ok(bootstrap.includes("sendRpc('llm.getStatus')"));
    assert.ok(bootstrap.includes("sendRpc('net.fetch'"));
    assert.ok(bootstrap.includes("sendRpc('storage.queryPrefix'"));
  });

  it('4) Enforces net.proxy permission on net.fetch and blocks private/internal SSRF targets', () => {
    assert.deepEqual(resolveRequiredPermissionsForRpc('net.fetch'), ['net.proxy']);
    assert.deepEqual(resolveRequiredPermissionsForRpc('llm.getStatus'), ['llm']);
    assert.equal(resolveRequiredPermissionsForRpc('storage.queryPrefix', { scope: 'app' }), null);
    assert.deepEqual(
      resolveRequiredPermissionsForRpc('storage.queryPrefix', { scope: 'shared' }),
      ['storage.shared']
    );

    assert.equal(isRpcMethodPermitted(['llm', 'ui'], 'net.fetch').allowed, false);
    assert.equal(isRpcMethodPermitted(['llm', 'net.proxy'], 'net.fetch').allowed, true);

    for (const blocked of [
      'http://127.0.0.1:8787/api/status',
      'http://localhost:8080/v1/chat/completions',
      'http://10.0.0.5/api',
      'http://192.168.1.10/v1',
      'http://172.16.0.2/v1',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]:8080/',
      'http://[::ffff:127.0.0.1]/',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://mybox.local/api',
      'file:///etc/passwd',
      'javascript:alert(1)',
    ]) {
      const check = validateNetProxyTargetUrl(blocked);
      assert.equal(check.ok, false, `must block SSRF / non-external URL: ${blocked}`);
    }

    for (const allowed of [
      'https://api.openai.com/v1/chat/completions',
      'https://openrouter.ai/api/v1/chat/completions',
      'http://example.com/v1/models',
    ]) {
      const check = validateNetProxyTargetUrl(allowed);
      assert.equal(check.ok, true, `must allow external URL: ${allowed}`);
    }
  });

  it('5) Stores native ArrayBuffer/Blob in STORE_BLOBS without Base64 bloat, reads legacy dataBase64 transparently, and paginates storage.queryPrefix', async () => {
    const fake = createFakeIndexedDb();
    const prevIdb = globalThis.indexedDB;
    const prevKeyRange = globalThis.IDBKeyRange;
    Object.defineProperty(globalThis, 'indexedDB', { value: fake.indexedDB, configurable: true });
    Object.defineProperty(globalThis, 'IDBKeyRange', { value: fake.IDBKeyRange, configurable: true });

    try {
      // A) Native ArrayBuffer write (no dataBase64 stored in IDB record)
      const rawBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 42, 99]);
      const normalized = normalizeBlobWriteData(rawBytes.buffer);
      assert.ok(normalized.dataBuffer instanceof ArrayBuffer);
      assert.equal(normalized.byteLength, rawBytes.byteLength);

      await ronaStorageSetBlob('pack-sim', 'avatar:char-001', rawBytes.buffer, 'image/png', 'app');
      const storedRec = fake.stores.get('blobs')?.get('app:pack-sim::avatar:char-001');
      assert.ok(storedRec, 'stored blob record must exist');
      assert.ok(storedRec.dataBuffer instanceof ArrayBuffer, 'must persist native ArrayBuffer');
      assert.equal(storedRec.dataBase64, undefined, 'must not persist bloated dataBase64 on new writes');

      const binRead = await ronaStorageGetBlobBinary('pack-sim', 'avatar:char-001', 'app');
      assert.ok(binRead);
      assert.equal(binRead.mimeType, 'image/png');
      assert.deepEqual(Array.from(new Uint8Array(binRead.buffer)), Array.from(rawBytes));

      // B) Legacy Base64 record transparent read compatibility
      const legacyBytes = new Uint8Array([1, 2, 3, 4, 250, 251, 252]);
      const legacyB64 = Buffer.from(legacyBytes).toString('base64');
      fake.stores.get('blobs').set('app:pack-sim::avatar:legacy', {
        nsKey: 'app:pack-sim::avatar:legacy',
        namespace: 'app:pack-sim',
        key: 'avatar:legacy',
        mimeType: 'image/webp',
        dataBase64: legacyB64,
        updatedAt: '2026-01-01T00:00:00Z',
      });
      const legacyBin = await ronaStorageGetBlobBinary('pack-sim', 'avatar:legacy', 'app');
      assert.ok(legacyBin);
      assert.equal(legacyBin.mimeType, 'image/webp');
      assert.deepEqual(Array.from(new Uint8Array(legacyBin.buffer)), Array.from(legacyBytes));

      const legacyCompat = await ronaStorageGetBlob('pack-sim', 'avatar:legacy', 'app');
      assert.equal(legacyCompat?.dataBase64, legacyB64);

      const blobWrite = normalizeBlobWriteData(new Blob([rawBytes], { type: 'image/png' }));
      assert.ok(blobWrite.dataBuffer instanceof Blob);
      const extractedBlob = await extractBlobRecordBuffer({
        nsKey: 'k',
        namespace: 'app:pack-sim',
        key: 'blob-key',
        mimeType: 'image/png',
        dataBuffer: blobWrite.dataBuffer,
        updatedAt: '2026-12-31T00:00:00Z',
      });
      assert.deepEqual(Array.from(new Uint8Array(extractedBlob)), Array.from(rawBytes));

      // C) storage.queryPrefix pagination over 250+ cards + unrelated keys + other namespace
      for (let i = 0; i < 250; i++) {
        const id = String(i).padStart(4, '0');
        await ronaStorageSet('pack-sim', `card:${id}`, { id, name: `Char ${id}` }, 'app');
      }
      await ronaStorageSet('pack-sim', 'settings:main', { theme: 'dark' }, 'app');
      await ronaStorageSet('pack-other', 'card:0000', { id: 'other' }, 'app');

      const page1 = await ronaStorageQueryPrefix('pack-sim', 'card:', {
        limit: 50,
        offset: 0,
        scope: 'app',
      });
      assert.equal(page1.total, 250);
      assert.equal(page1.items.length, 50);
      assert.equal(page1.hasMore, true);
      assert.equal(page1.items[0].key, 'card:0000');
      assert.equal(page1.items[49].key, 'card:0049');

      const pageLast = await ronaStorageQueryPrefix('pack-sim', 'card:', {
        limit: 50,
        offset: 225,
        scope: 'app',
      });
      assert.equal(pageLast.total, 250);
      assert.equal(pageLast.items.length, 25);
      assert.equal(pageLast.hasMore, false);
      assert.equal(pageLast.items[0].key, 'card:0225');
      assert.equal(pageLast.items[24].key, 'card:0249');
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', { value: prevIdb, configurable: true });
      Object.defineProperty(globalThis, 'IDBKeyRange', { value: prevKeyRange, configurable: true });
    }
  });

  it('6) Connects wallpaper props through EngineSettingsView to ThemeGeneralSettingsView with 3-mode tile opacity & 2-step wallpaper delete', () => {
    const engineViewSrc = readNorm('src/components/EngineSettingsView.tsx');
    assert.ok(engineViewSrc.includes("wallpaperDataUrl = '',"));
    assert.ok(engineViewSrc.includes('wallpaperDim = 35,'));
    assert.ok(engineViewSrc.includes('onChangeWallpaper,'));
    assert.ok(engineViewSrc.includes('wallpaperDataUrl={wallpaperDataUrl}'));
    assert.ok(engineViewSrc.includes('wallpaperDim={wallpaperDim}'));
    assert.ok(engineViewSrc.includes('onChangeWallpaper={onChangeWallpaper}'));

    const subViewsSrc = readNorm('src/components/settings/SettingsSubViews.tsx');
    const themeStart = subViewsSrc.indexOf('export const ThemeGeneralSettingsView');
    const themeEnd = subViewsSrc.indexOf('export const ChatStyleSettingsView', themeStart);
    assert.ok(themeStart > 0 && themeEnd > themeStart);
    const themeBlock = subViewsSrc.slice(themeStart, themeEnd);

    // 1) Tile transparency 0~100% continuous slider (replaces old 3-mode buttons)
    assert.ok(themeBlock.includes('타일 투명도'));
    assert.ok(themeBlock.includes('data-testid="theme-tile-transparency-slider"'));
    assert.ok(themeBlock.includes('type="range"'));
    assert.ok(themeBlock.includes('max={100}'));
    assert.ok(themeBlock.includes('homeTileOpacity: nextOpacity'));
    assert.ok(themeBlock.includes('0% 선명'));
    assert.ok(themeBlock.includes('50% 균형'));
    assert.ok(themeBlock.includes('100% 투명'));
    assert.equal(themeBlock.includes("{ id: 'crystal', label: '투명' }"), false);

    // 2) Wallpaper 2-step delete + 0~85 dim slider, no preview img
    assert.ok(themeBlock.includes('배경화면'));
    assert.ok(themeBlock.includes('적용된 배경화면 없음'));
    assert.ok(themeBlock.includes('배경화면 삭제'));
    assert.ok(themeBlock.includes('배경화면을 삭제할까요?'));
    assert.ok(themeBlock.includes('삭제 확인'));
    assert.ok(themeBlock.includes("onChangeWallpaper?.('', wallpaperDim)"));
    assert.ok(themeBlock.includes('배경 어둡기'));
    assert.ok(themeBlock.includes('max={85}'));
    assert.ok(themeBlock.includes('tabular-nums'));
    assert.ok(themeBlock.includes('onChangeWallpaper?.(wallpaperDataUrl, Number(e.target.value))'));
    assert.equal(themeBlock.includes('<img'), false);
    assert.equal(/#(?:FFFFFF|F8FAFC)\b/i.test(themeBlock), false);
    assert.equal(/\btext-white\b/.test(themeBlock), false);
  });
});
