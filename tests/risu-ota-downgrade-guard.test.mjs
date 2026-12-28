import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_RISU_OTA_MANIFEST_URL,
  migrateStoredRisuOtaManifestUrlInStorage,
  normalizeRisuOtaManifestUrl,
} from '../src/utils/componentUpdater.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

function createMockStorage(initialEntries = {}) {
  const map = new Map(Object.entries(initialEntries));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

describe('RisuAI OTA downgrade loop permanent guard', () => {
  it('normalizeRisuOtaManifestUrl normalizes all legacy Yun9409 repo variants to rona-mod-risu-bridge', () => {
    assert.equal(normalizeRisuOtaManifestUrl(undefined), DEFAULT_RISU_OTA_MANIFEST_URL);
    assert.equal(normalizeRisuOtaManifestUrl(''), DEFAULT_RISU_OTA_MANIFEST_URL);
    assert.equal(normalizeRisuOtaManifestUrl('   '), DEFAULT_RISU_OTA_MANIFEST_URL);

    const legacyUrls = [
      'https://github.com/Yun9409/RONA-AI/releases/download/risu-latest/risu-version.json',
      'https://github.com/Yun9409/Kora-Studio/releases/download/risu-latest/risu-version.json',
      'https://github.com/Yun9409/KoraStudio/releases/download/risu-latest/risu-version.json',
      'https://github.com/Yun9409/RONA/releases/download/risu-latest/risu-version.json',
      'https://github.com/Yun9409/rona-mod-risu-bridge-legacy/releases/download/risu-latest/risu-version.json',
      'https://github.com/Yun9409/any-old-repo/releases/latest/download/risu-version.json',
      'https://github.com/Yun9409/RONA-AI/releases/download/v1.0.350/risu-version.json?t=12345',
      'http://www.github.com/Yun9409/RONA-AI/releases/download/risu-latest/risu-version.json',
      'https://raw.githubusercontent.com/Yun9409/RONA-AI/main/risu-version.json',
    ];
    for (const url of legacyUrls) {
      assert.equal(
        normalizeRisuOtaManifestUrl(url),
        DEFAULT_RISU_OTA_MANIFEST_URL,
        `expected legacy URL to normalize: ${url}`
      );
    }

    assert.equal(
      normalizeRisuOtaManifestUrl(DEFAULT_RISU_OTA_MANIFEST_URL),
      DEFAULT_RISU_OTA_MANIFEST_URL
    );

    const betaBridgeUrl =
      'https://github.com/Yun9409/rona-mod-risu-bridge/releases/download/risu-beta/risu-version.json';
    assert.equal(normalizeRisuOtaManifestUrl(betaBridgeUrl), betaBridgeUrl);

    const customUrl = 'https://github.com/example/custom-risu/releases/download/v1/risu-version.json';
    assert.equal(normalizeRisuOtaManifestUrl(customUrl), customUrl);
  });

  it('migrateStoredRisuOtaManifestUrlInStorage permanently repairs localStorage settings without bumping savedAt', () => {
    const mockStorage = createMockStorage({
      kora_studio_settings_fast_v1: JSON.stringify({
        savedAt: 1700000000000,
        settings: {
          theme: 'dark',
          risuOtaManifestUrl:
            'https://github.com/Yun9409/RONA-AI/releases/download/risu-latest/risu-version.json',
        },
      }),
      kora_studio_state_v1: JSON.stringify({
        characters: [],
        settings: {
          llmModelName: 'test-model',
          risuOtaManifestUrl:
            'https://github.com/Yun9409/KoraStudio/releases/download/v1.0.300/risu-version.json?cache=1',
        },
      }),
    });

    assert.equal(migrateStoredRisuOtaManifestUrlInStorage(mockStorage), true);

    const fastAfter = JSON.parse(mockStorage.getItem('kora_studio_settings_fast_v1'));
    assert.equal(fastAfter.savedAt, 1700000000000);
    assert.equal(fastAfter.settings.theme, 'dark');
    assert.equal(fastAfter.settings.risuOtaManifestUrl, DEFAULT_RISU_OTA_MANIFEST_URL);

    const stateAfter = JSON.parse(mockStorage.getItem('kora_studio_state_v1'));
    assert.equal(stateAfter.settings.llmModelName, 'test-model');
    assert.equal(stateAfter.settings.risuOtaManifestUrl, DEFAULT_RISU_OTA_MANIFEST_URL);

    // Idempotent on subsequent load
    assert.equal(migrateStoredRisuOtaManifestUrlInStorage(mockStorage), false);

    // Non-Yun9409 custom URL is preserved
    const customUrl = 'https://github.com/example/custom-risu/releases/download/v1/risu-version.json';
    const customStorage = createMockStorage({
      kora_studio_settings_fast_v1: JSON.stringify({
        savedAt: 1700000001000,
        settings: { risuOtaManifestUrl: customUrl },
      }),
    });
    assert.equal(migrateStoredRisuOtaManifestUrlInStorage(customStorage), false);
    assert.equal(
      JSON.parse(customStorage.getItem('kora_studio_settings_fast_v1')).settings.risuOtaManifestUrl,
      customUrl
    );
  });

  it('App.tsx permanently migrates stored risuOtaManifestUrl and KoraOnDevicePlugin.java guards URL + downgrade', () => {
    const appSrc = readFileSync(path.join(repoRoot, 'src/App.tsx'), 'utf8');
    assert.match(appSrc, /migrateStoredRisuOtaManifestUrlInStorage\(\)/);
    assert.match(appSrc, /normalizeRisuOtaManifestUrl\(/);

    const javaSrc = readFileSync(
      path.join(repoRoot, 'android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java'),
      'utf8'
    );
    const installStart = javaSrc.indexOf('public void installRisuOtaFromUrl(PluginCall call)');
    assert.ok(installStart >= 0, 'installRisuOtaFromUrl must exist');
    const installEnd = javaSrc.indexOf('public void resetRisuOta(PluginCall call)', installStart);
    assert.ok(installEnd > installStart, 'resetRisuOta must follow installRisuOtaFromUrl');
    const block = javaSrc.slice(installStart, installEnd);

    const normIdx = block.indexOf('normalizeRisuOtaManifestUrlNative(rawManifestUrl)');
    const trustIdx = block.indexOf('isTrustedHttpsOtaUrl(manifestUrl)');
    assert.ok(normIdx >= 0 && trustIdx > normIdx, 'native URL normalization must happen before trust check');

    assert.match(block, /shouldBlockRisuOtaDowngrade\(force,\s*installedOnDisk,\s*builtAt,\s*effectiveCurrentBuiltAt\)/);
    assert.match(block, /ret\.put\("ok",\s*true\)/);
    assert.match(block, /ret\.put\("updated",\s*false\)/);
    assert.match(block, /ret\.put\("upToDate",\s*true\)/);
  });
});
