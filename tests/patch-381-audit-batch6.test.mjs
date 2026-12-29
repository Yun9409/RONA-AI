import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import {
  buildIsolatedLocalModelSwitchPatch,
  buildIsolatedModeOrServerSwitchPatch,
} from '../src/sdk/ronaHostBridge.ts';
import {
  pruneDeletionTombstonesForPresentKeys,
  resolveCharacterHydratedMedia,
} from '../src/utils/assetStore.ts';
import {
  parseMarkdownBlocks,
  sanitizeLightweightStatusHtml,
} from '../src/utils/chatFormatting.ts';
import {
  createSdModelConfig,
  resolveSdStudioSettings,
} from '../src/utils/sdStudioHelpers.ts';
import {
  loadTokensFromDevice,
  redactSecretsInText,
  saveTokensToDevice,
} from '../src/utils/tokenVault.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function readNormalized(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function createMockLocalStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

test('1. PC server token vault persistence & boot restore without plaintext backup leak', async () => {
  const origLs = globalThis.localStorage;
  const origIdb = globalThis.indexedDB;
  globalThis.localStorage = createMockLocalStorage();
  // Simulate environment without IDB to exercise deterministic vault save/load roundtrip
  Object.defineProperty(globalThis, 'indexedDB', {
    value: undefined,
    configurable: true,
    writable: true,
  });
  try {
    await saveTokensToDevice({
      pcServerAccessToken: 'MyFixedPcPass!2026',
      llmAccessToken: 'sk-test-llm-123456',
      forgeAccessToken: '',
      comfyAccessToken: '',
      hfToken: '',
      civitaiToken: '',
    });
    const loaded = await loadTokensFromDevice();
    assert.equal(loaded?.pcServerAccessToken, 'MyFixedPcPass!2026');
    assert.equal(loaded?.llmAccessToken, 'sk-test-llm-123456');

    const redacted = redactSecretsInText('Authorization: Bearer MyFixedPcPass!2026 failed', loaded);
    assert.equal(redacted.includes('MyFixedPcPass!2026'), false);
    assert.ok(redacted.includes('***'));
  } finally {
    globalThis.localStorage = origLs;
    Object.defineProperty(globalThis, 'indexedDB', {
      value: origIdb,
      configurable: true,
      writable: true,
    });
  }

  const appSrc = readNormalized('src/App.tsx');
  // Plaintext strip must remain intact
  assert.match(appSrc, /function stripSensitiveTokensFromSettings[\s\S]*?pcServerAccessToken:\s*''/);
  // Boot, STUDIO_CORE hydration, vault load, vault save, and sync apiSecrets save must all handle pcServerAccessToken
  assert.match(appSrc, /pcServerAccessToken:\s*saved\.pcServerAccessToken\s*\|\|\s*syncTokens\?\.pcServerAccessToken/);
  assert.match(appSrc, /pcServerAccessToken:\s*prev\.pcServerAccessToken\s*\|\|\s*savedSettings\.pcServerAccessToken/);
  assert.match(appSrc, /const restoredPcToken\s*=\s*prev\.pcServerAccessToken\s*\|\|\s*stored\.pcServerAccessToken/);
  assert.match(appSrc, /pcServerAccessToken:\s*settings\.pcServerAccessToken\s*\|\|\s*''/);
  assert.match(appSrc, /pcServerAccessToken:\s*next\.pcServerAccessToken\s*\|\|\s*''/);
  assert.match(appSrc, /settings\.rememberTokens,\s*settings\.pcServerAccessToken,/);
  assert.match(appSrc, /if\s*\(!storageHydrated\s*\|\|\s*!vaultReady\s*\|\|\s*!settings\.pcServerBaseUrl/);

  // UI masking + show/hide toggle + custom password support
  const panelSrc = readNormalized('src/components/PcServerSettingsPanel.tsx');
  assert.match(panelSrc, /type=\{showToken\s*\?\s*'text'\s*:\s*'password'\}/);
  assert.match(panelSrc, /서버 비밀번호 \(접속 토큰\)/);
  const adminSrc = readNormalized('src/components/PcServerAdminCards.tsx');
  assert.match(adminSrc, /auth_token_custom:\s*authTokenCustom/);
  assert.match(adminSrc, /고정 서버 비밀번호 \(접속 토큰\)/);
});

test('2. HTML/CSS status window merges consecutive <style> + HTML into 1 card and allows safe local url()', () => {
  const multiLineStatus = [
    '<style>',
    '.hud-card { background: #0f172a; border: 1px solid #38bdf8; }',
    '.hud-title { color: #7dd3fc; }',
    '</style>',
    '<div class="hud-card">',
    '  <h3 class="hud-title">서연 상태창</h3>',
    '  <p>호감도: 92 / 100</p>',
    '</div>',
  ].join('\n');

  const blocks = parseMarkdownBlocks(multiLineStatus);
  const statusBlocks = blocks.filter((b) => b.kind === 'statusHtml');
  assert.equal(statusBlocks.length, 1, `Expected 1 merged statusHtml block, got ${statusBlocks.length}`);
  assert.ok(statusBlocks[0].styleCss?.includes('.rona-status-card-scope .hud-card'));
  assert.ok(statusBlocks[0].html.includes('호감도: 92 / 100'));
  assert.equal(statusBlocks[0].title, '서연 상태창');

  // Blank lines & multiple <style> blocks before <div> must still produce 1 merged block
  const spacedStatus = [
    '<style>.a { color: #38bdf8; }</style>',
    '',
    '<style>.b { font-weight: 700; }</style>',
    '',
    '<section class="a"><span class="b">체력 100</span></section>',
  ].join('\n');
  const spacedBlocks = parseMarkdownBlocks(spacedStatus).filter((b) => b.kind === 'statusHtml');
  assert.equal(spacedBlocks.length, 1);
  assert.ok(spacedBlocks[0].styleCss?.includes('.rona-status-card-scope .a'));
  assert.ok(spacedBlocks[0].styleCss?.includes('.rona-status-card-scope .b'));
  assert.ok(spacedBlocks[0].html.includes('체력 100'));

  // Safe local relative url('/assets/...') allowed; protocol-relative '//', traversal '..', javascript:, svg blocked
  const styled = sanitizeLightweightStatusHtml(
    `<div style="background-image: url('/assets/defaults/char-seoyeon/bg.png'); color: #fff;">OK</div>` +
      `<div style="background: url('//evil.example/tracker.png');">PROTO_REL</div>` +
      `<div style="background: url('/assets/../../etc/passwd');">TRAVERSAL</div>` +
      `<div style="background: url('javascript:alert(1)');">JS</div>` +
      `<div style="background: url('data:image/svg+xml;base64,PHN2Zz4=');">SVG</div>`
  );
  assert.ok(
    styled.html.includes("url('/assets/defaults/char-seoyeon/bg.png')"),
    `Expected safe local url('/assets/...') to be preserved: ${styled.html}`
  );
  assert.equal(styled.html.includes('evil.example'), false);
  assert.equal(styled.html.includes('/etc/passwd'), false);
  assert.equal(/javascript:/i.test(styled.html), false);
  assert.equal(styled.html.includes('image/svg+xml'), false);
});

test('3. PC chat worldview chip avoids inline-flex/truncate conflict, expands desktop width, and adds tooltip', () => {
  const src = readNormalized('src/components/ChatWorkspace.tsx');
  assert.match(
    src,
    /\{linkedWorldview\s*&&\s*\(\s*<span\s+title=\{linkedWorldview\.name\}\s+className="hidden sm:inline-flex items-center px-2 py-0\.5 rounded-full bg-teal-500\/12 text-teal-600 dark:text-teal-300 text-\[12px\] font-medium min-w-0 max-w-\[180px\] md:max-w-\[280px\] lg:max-w-\[360px\] shrink"\s*>\s*<span className="block truncate">\{linkedWorldview\.name\}<\/span>\s*<\/span>\s*\)\}/
  );
});

test('4. Asset Studio 20-cut hydration, unload protection, sync guard & tombstone clearing', () => {
  // Tombstone pruning clears only newly saved keys while keeping genuinely deleted keys
  const prunedExpr = pruneDeletionTombstonesForPresentKeys(
    { happy: 1000, sad: 1000, angry: 2000 },
    ['happy', 'angry']
  );
  assert.deepEqual(prunedExpr, { sad: 1000 });

  // Custom IDB 20 cuts remain intact without bundled fallback overriding
  const custom20 = {};
  for (let i = 0; i < 20; i += 1) {
    custom20[`emo_${i}`] = {
      emotionKey: `emo_${i}`,
      dataUrl: `data:image/png;base64,AA${i}`,
      updatedAt: '2026-12-29T10:00:00.000Z',
    };
  }
  const hydrated = resolveCharacterHydratedMedia(
    { assets: [], expressionImages: undefined },
    { avatar: 'data:image/png;base64,AV', assets: [], expressionImages: custom20 },
    null
  );
  assert.equal(Object.keys(hydrated.expressionImages || {}).length, 20);
  assert.equal(hydrated.expressionImages?.emo_0?.dataUrl, 'data:image/png;base64,AA0');

  const assetStudioSrc = readNormalized('src/components/AssetStudioView.tsx');
  assert.match(assetStudioSrc, /loadSingleCharAssetsFromIdb\(selectedCharId\)/);
  assert.match(assetStudioSrc, /\[isActive,\s*selectedCharId,\s*onHydrateCharacterMedia\]/);

  const appSrc = readNormalized('src/App.tsx');
  // Unload branches must NOT re-inject bundled.expressionImages on custom characters
  assert.equal(
    /if\s*\(hasHeavyInlineMedia\(c\)\)\s*\{\s*const bundled = getBundledDefaultCharMedia/.test(appSrc),
    false,
    'hasHeavyInlineMedia unload branch must not overwrite with bundled defaults'
  );
  assert.match(appSrc, /loadAllCharAssetsFromIdb\(\)/);

  const storeSrc = readNormalized('src/utils/assetStore.ts');
  assert.match(storeSrc, /export function pruneDeletionTombstonesForPresentKeys/);
  assert.match(storeSrc, /pruneDeletionTombstonesForPresentKeys\(\s*mergeDeletionTombstones\(\s*existing\?\.deletedAssetTombstones/);
  assert.match(storeSrc, /pruneDeletionTombstonesForPresentKeys\(\s*rawMergedExprTombs,\s*Object\.keys\(cleanMap\)/);
  assert.match(storeSrc, /pruneDeletionTombstonesForPresentKeys\(\s*mergeDeletionTombstones\(\s*existingExpr\?\.deletedExpressionTombstones/);

  const syncSrc = readNormalized('src/utils/ronaSyncClient.ts');
  assert.match(syncSrc, /storedForPull\s*=\s*await\s+loadAllCharAssetsFromIdb\(\)/);
  assert.match(syncSrc, /incomingExprsForMerge/);
  assert.match(syncSrc, /cardExprsForPush/);
});

test('5. LANA host bridge isolates per-model prefix/negative/LoRAs, shares main prompt, and blanks new models', () => {
  const modelA = createSdModelConfig({ id: 'mod-anime', name: 'Illustrious XL', kind: 'checkpoint' });
  const modelB = createSdModelConfig({ id: 'mod-flux', name: 'Flux Dev', kind: 'dit', modelVariant: 'flux' });
  const baseStudio = resolveSdStudioSettings({
    ...DEFAULT_ENGINE_SETTINGS.sdStudio,
    models: [modelA, modelB],
    selectedModelId: modelA.id,
    sdPerModelSettings: {},
  });
  const baseLocalA = {
    ...DEFAULT_ENGINE_SETTINGS,
    imageBackend: 'sd',
    pcServerImageActive: false,
    imgPositivePrompt: '1girl sitting in a cafe by rain window',
    imgPromptPrefix: 'masterpiece, best quality, anime illustration',
    imgNegativePrompt: 'lowres, bad hands, worst quality',
    imgWidth: 832,
    imgHeight: 1216,
    imgSteps: 30,
    imgCfgScale: 7.0,
    imgSampler: 'euler_a',
    imgScheduler: 'karras',
    activeLoras: [{ id: 'lora-1', name: 'Detailer', weight: 0.7, enabled: true }],
    sdStudio: {
      ...baseStudio,
      hiresFix: { ...baseStudio.hiresFix, enabled: 'on', scale: 1.5, steps: 12 },
    },
  };

  // Switch Local Model A -> Brand-new Local Model B (no saved history)
  const patchToB = buildIsolatedLocalModelSwitchPatch(baseLocalA, modelB);
  assert.equal(patchToB.imgPositivePrompt, '1girl sitting in a cafe by rain window');
  assert.equal(patchToB.imgPromptPrefix, '', 'New local model must start with blank prefix');
  assert.deepEqual(patchToB.activeLoras, [], 'New local model must start with empty LoRAs');
  assert.notEqual(
    patchToB.imgNegativePrompt,
    'lowres, bad hands, worst quality',
    'New local model must NOT inherit previous model negative prompt'
  );
  assert.equal(patchToB.sdStudio?.sdPerModelSettings?.['local:mod-flux']?.promptPrefixId, '');
  assert.equal(patchToB.sdStudio?.sdPerModelSettings?.['local:mod-flux']?.promptPrefixText, '');
  assert.equal(
    patchToB.sdStudio?.sdPerModelSettings?.['local:mod-anime']?.promptPrefixText,
    'masterpiece, best quality, anime illustration'
  );

  // User edits main prompt on Model B, then switches back to Model A
  const onModelB = {
    ...baseLocalA,
    ...patchToB,
    imgPositivePrompt: 'cyberpunk rooftop at night, neon reflections',
    imgPromptPrefix: 'raw photo, cinematic',
    imgNegativePrompt: 'cartoon, anime',
  };
  const patchBackToA = buildIsolatedLocalModelSwitchPatch(onModelB, modelA);
  assert.equal(
    patchBackToA.imgPositivePrompt,
    'cyberpunk rooftop at night, neon reflections',
    'Main prompt must stay shared when returning to Model A'
  );
  assert.equal(patchBackToA.imgPromptPrefix, 'masterpiece, best quality, anime illustration');
  assert.equal(patchBackToA.imgNegativePrompt, 'lowres, bad hands, worst quality');
  assert.equal(patchBackToA.imgSteps, 30);
  assert.equal(patchBackToA.imgCfgScale, 7.0);
  assert.equal(patchBackToA.activeLoras?.length, 1);

  // Server model switch: Server A -> Brand-new Server B -> back to Server A
  const baseServerA = {
    ...DEFAULT_ENGINE_SETTINGS,
    imageBackend: 'custom_api',
    pcServerEnabled: true,
    pcServerImageActive: true,
    pcServerSdModelId: 'checkpoints:animexl.safetensors',
    imgPositivePrompt: 'shared portrait prompt',
    imgPromptPrefix: 'masterpiece, anime style',
    imgNegativePrompt: 'bad anatomy, blurry',
    imgSteps: 28,
    imgCfgScale: 6.5,
    activeLoras: [{ id: 'loras:style.safetensors', name: 'Style', weight: 0.8, enabled: true }],
    sdStudio: resolveSdStudioSettings({ ...DEFAULT_ENGINE_SETTINGS.sdStudio, sdPerModelSettings: {} }),
  };
  const srvToNew = buildIsolatedModeOrServerSwitchPatch(baseServerA, {
    prevServerActive: true,
    serverWillBeActive: true,
    prevServerModelId: 'checkpoints:animexl.safetensors',
    nextServerModelId: 'diffusion_models:qwen-image.gguf',
    prevLocalModelId: '',
    params: { serverSelectedModelId: 'diffusion_models:qwen-image.gguf' },
    patch: { pcServerSdModelId: 'diffusion_models:qwen-image.gguf' },
  });
  assert.equal(srvToNew.patch.imgPositivePrompt, 'shared portrait prompt');
  assert.equal(srvToNew.patch.imgPromptPrefix, '');
  assert.equal(srvToNew.effectivePrefixIdOverride, '');
  assert.equal(srvToNew.patch.imgNegativePrompt, '');
  assert.deepEqual(srvToNew.patch.activeLoras, []);
  assert.equal(srvToNew.patch.sdStudio?.hiresFix?.enabled, 'off');
  assert.equal(
    srvToNew.patch.sdStudio?.sdPerModelSettings?.['server:checkpoints:animexl.safetensors']?.promptPrefixText,
    'masterpiece, anime style'
  );

  // Switch back to Server A with modified shared prompt
  const onServerNew = {
    ...baseServerA,
    ...srvToNew.patch,
    imgPositivePrompt: 'updated shared scenic prompt',
  };
  const srvBackToA = buildIsolatedModeOrServerSwitchPatch(onServerNew, {
    prevServerActive: true,
    serverWillBeActive: true,
    prevServerModelId: 'diffusion_models:qwen-image.gguf',
    nextServerModelId: 'checkpoints:animexl.safetensors',
    prevLocalModelId: '',
    params: { serverSelectedModelId: 'checkpoints:animexl.safetensors' },
    patch: { pcServerSdModelId: 'checkpoints:animexl.safetensors' },
  });
  assert.equal(srvBackToA.patch.imgPositivePrompt, 'updated shared scenic prompt');
  assert.equal(srvBackToA.patch.imgPromptPrefix, 'masterpiece, anime style');
  assert.equal(srvBackToA.patch.imgNegativePrompt, 'bad anatomy, blurry');
  assert.equal(srvBackToA.patch.imgSteps, 28);
  assert.equal(srvBackToA.patch.activeLoras?.length, 1);

  // Version bump parity (1.0.381 / versionCode 481)
  const buildGradle = readNormalized('android/app/build.gradle');
  const vcMatch = buildGradle.match(/koraVersionCode'\)\s*\?:\s*'(\d+)'/);
  const vnMatch = buildGradle.match(/koraVersionName'\)\s*\?:\s*'1\.0\.(\d+)'/);
  assert.ok(vcMatch && Number(vcMatch[1]) >= 481, `Expected versionCode >= 481, got ${vcMatch?.[1]}`);
  assert.ok(vnMatch && Number(vnMatch[1]) >= 381, `Expected versionName >= 1.0.381, got 1.0.${vnMatch?.[1]}`);
});
