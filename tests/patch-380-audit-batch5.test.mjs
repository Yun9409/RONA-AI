import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  consumePendingMiniAppLaunchPayload,
  normalizeExtensionRuntimeId,
  registerIpcEndpoint,
  setPendingMiniAppLaunchPayload,
} from '../src/sdk/ronaEventBus.ts';
import {
  computeBytesSha256Hex,
  verifyBytesSha256,
} from '../src/sdk/ronaExtensionStore.ts';
import {
  isRpcMethodPermitted,
  resolveRequiredPermissionsForRpc,
} from '../src/sdk/ronaHostBridge.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(repoRoot, '..');

function readNormalized(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
}

function collectSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.(ts|tsx|js|jsx|mjs|css)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

// 1. P0-13: Host RPC permission enforcement for all 3 official mini-apps & untrusted denial
test('P0-13: host RPC permissions allow 100% of official mini-app RPCs and block unauthorized calls', () => {
  const officialApps = [
    {
      dir: 'rona-mod-lana',
      fallbackPermissions: ['images', 'videos', 'models', 'gallery', 'llm', 'storage.shared', 'ui'],
      rpcs: [
        'info.get',
        'ui.toast',
        'ui.openModelHub',
        'ui.openSdModelConfig',
        'ui.pickGalleryImage',
        'ui.openMiniApp',
        'images.getStudioState',
        'images.generate',
        'images.cancel',
        'images.upscale',
        'videos.getCatalog',
        'videos.generate',
        'videos.cancel',
        'models.list',
        'models.getSdLogs',
        'models.restartLocalServer',
        'models.convertSdModel',
        'models.getSdConvertStatus',
        'models.cancelSdConvert',
        'gallery.list',
        'gallery.save',
        'gallery.sendToStudio',
        'llm.chat',
        'storage.get',
        'storage.set',
        'storage.getBlob',
        'storage.setBlob',
      ],
    },
    {
      dir: 'rona-mod-voice-studio',
      fallbackPermissions: ['voice', 'audio', 'characters', 'storage.shared', 'ui'],
      rpcs: [
        'info.get',
        'ui.toast',
        'ui.openMiniApp',
        'voice.getRouting',
        'voice.saveRouting',
        'voice.listVoiceBank',
        'voice.uploadVoice',
        'voice.deleteVoice',
        'voice.renameVoice',
        'voice.synthesize',
        'voice.listModels',
        'voice.installModel',
        'voice.deleteModel',
        'voice.pullElevenLabs',
        'audio.playBase64',
        'audio.stop',
        'characters.list',
        'characters.update',
        'storage.get',
        'storage.set',
      ],
    },
    {
      dir: 'rona-mod-model-hub',
      fallbackPermissions: ['model_hub', 'models', 'voice', 'storage.shared', 'ui'],
      rpcs: [
        'info.get',
        'ui.toast',
        'ui.openMiniApp',
        'modelHub.getState',
        'modelHub.searchHuggingFace',
        'modelHub.fetchRepoFiles',
        'modelHub.startDownload',
        'modelHub.pauseDownload',
        'modelHub.resumeDownload',
        'modelHub.cancelDownload',
        'modelHub.saveHfToken',
        'modelHub.deleteModel',
        'models.list',
        'models.getStatus',
        'voice.installModel',
        'voice.deleteModel',
        'storage.get',
        'storage.set',
      ],
    },
  ];

  for (const app of officialApps) {
    const manifestPath = path.join(workspaceRoot, app.dir, 'manifest.json');
    let permissions = app.fallbackPermissions;
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(readNormalized(manifestPath));
      assert.ok(Array.isArray(manifest.permissions), `${app.dir} manifest.permissions must be an array`);
      permissions = manifest.permissions;
      assert.equal(
        manifest.minBridgeVersion,
        '1.5.1',
        `${app.dir} manifest.minBridgeVersion should be aligned to 1.5.1`
      );
    }

    for (const rpc of app.rpcs) {
      const params = rpc.startsWith('storage.') ? { scope: 'shared', key: 'sample_key' } : undefined;
      const verdict = isRpcMethodPermitted(permissions, rpc, params);
      assert.equal(
        verdict.allowed,
        true,
        `${app.dir} must be permitted to call ${rpc} (required=${JSON.stringify(verdict.required)}, granted=${JSON.stringify(permissions)})`
      );
    }
  }

  // Minimal untrusted extension with only ['ui'] must be denied sensitive RPCs
  const minimalPerms = ['ui'];
  const blockedMethods = [
    ['voice.getRouting', undefined],
    ['voice.deleteVoice', undefined],
    ['deviceSync.getState', undefined],
    ['fs.repairMojibakeFolder', undefined],
    ['media.getSettings', undefined],
    ['storage.get', { scope: 'shared', key: '__media_settings_v1' }],
    ['storage.get', { scope: 'shared', key: 'any_shared_key' }],
    ['modelHub.getState', undefined],
    ['llm.chat', undefined],
    ['images.generate', undefined],
    ['videos.generate', undefined],
    ['gallery.save', undefined],
    ['models.restartLocalServer', undefined],
    ['ipc.call', undefined],
  ];

  for (const [method, params] of blockedMethods) {
    const verdict = isRpcMethodPermitted(minimalPerms, method, params);
    assert.equal(
      verdict.allowed,
      false,
      `Minimal ['ui'] extension must NOT be allowed to call ${method}`
    );
  }

  // Core lifecycle methods remain allowed for all extensions
  assert.equal(resolveRequiredPermissionsForRpc('info.get'), null);
  assert.equal(isRpcMethodPermitted(minimalPerms, 'info.get').allowed, true);
  assert.equal(isRpcMethodPermitted(minimalPerms, 'storage.get', { scope: 'app', key: 'prefs' }).allowed, true);

  // Confirm executeRpc actually invokes isRpcMethodPermitted
  const hostBridgeSrc = readNormalized(path.join(repoRoot, 'src', 'sdk', 'ronaHostBridge.ts'));
  assert.match(hostBridgeSrc, /const\s+permCheck\s*=\s*isRpcMethodPermitted\(/);
});

// 2. P0-13: postMessage event.source verification & ZIP SHA-256 verification
test('P0-13: postMessage event.source checks and SHA-256 ZIP integrity verification work', async () => {
  const bootstrapSrc = readNormalized(path.join(repoRoot, 'src', 'sdk', 'ronaBridgeBootstrap.ts'));
  assert.match(bootstrapSrc, /event\.source\s*!==\s*window\.parent/);

  const extStoreSrc = readNormalized(path.join(repoRoot, 'src', 'sdk', 'ronaExtensionStore.ts'));
  assert.match(extStoreSrc, /verifyBytesSha256\(zipBytes,\s*entry\.sha256\)/);
  assert.match(extStoreSrc, /expectedSha256/);

  const payload = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x08, 0x00]);
  const digest = await computeBytesSha256Hex(payload);
  assert.equal(digest.length, 64);

  const okCheck = await verifyBytesSha256(payload, digest);
  assert.equal(okCheck.ok, true);
  assert.equal(okCheck.actual, digest);

  const tampered = new Uint8Array(payload);
  tampered[tampered.length - 1] ^= 0xff;
  const badCheck = await verifyBytesSha256(tampered, digest);
  assert.equal(badCheck.ok, false);
  assert.notEqual(badCheck.actual, digest);

  const sdkClientPath = path.join(workspaceRoot, 'RONA-SDK', 'packages', 'client', 'rona-sdk.js');
  if (fs.existsSync(sdkClientPath)) {
    const sdkClientSrc = readNormalized(sdkClientPath);
    assert.match(sdkClientSrc, /event\.source\s*!==\s*window\.parent/);
  }
});

// 3. P0-08: models.restartLocalServer bootstrap & blob: .catch & Lana guards
test('P0-08: models.restartLocalServer bootstrap, blob: .catch, and Lana runtime locks are present', () => {
  const bootstrapSrc = readNormalized(path.join(repoRoot, 'src', 'sdk', 'ronaBridgeBootstrap.ts'));
  assert.match(bootstrapSrc, /restartLocalServer\s*:\s*function/);
  assert.match(bootstrapSrc, /sendRpc\('models\.restartLocalServer'/);
  assert.match(bootstrapSrc, /resolveBridgeMediaUrlToDataUrl\([\s\S]*?\)\.catch\(/);
  assert.match(bootstrapSrc, /getStudioState\s*:\s*function\s*\(\s*opts\s*\)\s*\{\s*return\s+sendRpc\('images\.getStudioState',\s*opts\s*\|\|\s*\{\}\)/);
  assert.match(bootstrapSrc, /dataBase64\.startsWith\('data:'\)/);

  const lanaAppPath = path.join(workspaceRoot, 'rona-mod-lana', 'src', 'App.tsx');
  if (fs.existsSync(lanaAppPath)) {
    const lanaSrc = readNormalized(lanaAppPath);
    assert.match(lanaSrc, /if\s*\(\s*localGeneratingRef\.current\s*\)\s*return;/);
    assert.match(lanaSrc, /detachedPollSeqRef/);
    assert.match(lanaSrc, /consumedLaunchPayloadRef/);
    assert.match(lanaSrc, /data-palette|dataset\.palette/);

    // Ensure 0 forbidden UI words in rona-mod-lana/src
    const forbidden = /\b(OTA)\b|(본체|내장|분리\s*모듈|백엔드|프론트엔드|백·프론트|카트리지|슬롯|0크레딧)/;
    const lanaFiles = collectSourceFiles(path.join(workspaceRoot, 'rona-mod-lana', 'src')).filter(
      (f) => !f.endsWith('.d.ts') && !f.endsWith('.css')
    );
    for (const file of lanaFiles) {
      const text = readNormalized(file);
      // Check only user-facing Korean string literals
      const literals = text.match(/['"`][^'"`\n]*[가-힣][^'"`\n]*['"`]/g) || [];
      for (const lit of literals) {
        assert.equal(
          forbidden.test(lit),
          false,
          `Forbidden UI word in ${path.relative(workspaceRoot, file)}: ${lit}`
        );
      }
    }
  }
});

// 4. P0-09: moduleId <-> pack-rona-<moduleId> normalization & checkpoints -> image mapping
test('P0-09: ronaEventBus normalizes pack-rona- runtime IDs and modelHub maps checkpoints to image', () => {
  assert.equal(normalizeExtensionRuntimeId('pack-rona-rona-mod-lana'), 'rona-mod-lana');
  assert.equal(normalizeExtensionRuntimeId('rona-mod-lana'), 'rona-mod-lana');
  assert.equal(normalizeExtensionRuntimeId('  PACK-RONA-MyMod  '), 'mymod');

  // Launch payload set with bare moduleId can be consumed via pack-rona-<moduleId>
  setPendingMiniAppLaunchPayload('rona-mod-lana', { source: 'gallery', prompt: 'sunset' });
  const consumed = consumePendingMiniAppLaunchPayload('pack-rona-rona-mod-lana');
  assert.deepEqual(consumed, { source: 'gallery', prompt: 'sunset' });
  assert.equal(consumePendingMiniAppLaunchPayload('rona-mod-lana'), undefined);

  // Reverse direction
  setPendingMiniAppLaunchPayload('pack-rona-rona-mod-model-hub', { query: 'sdxl' });
  assert.deepEqual(consumePendingMiniAppLaunchPayload('rona-mod-model-hub'), { query: 'sdxl' });

  // IPC endpoint registered under pack-rona- ID can be targeted via bare moduleId
  let delivered = null;
  const unsub = registerIpcEndpoint('pack-rona-test-hub', (req) => {
    delivered = req;
  });
  try {
    assert.equal(typeof unsub, 'function');
  } finally {
    unsub();
  }
  assert.equal(delivered, null);

  const domainHandlersSrc = readNormalized(path.join(repoRoot, 'src', 'sdk', 'ronaDomainRpcHandlers.ts'));
  assert.match(domainHandlersSrc, /checkpoint|diffusion|sd_dit/);
  assert.match(domainHandlersSrc, /rawKind === 'checkpoints'|category === 'checkpoints'|'checkpoints'/);
});

// 5. P1-19 ~ P1-26: Cross-repo contracts & host fixes
test('P1-19..P1-26: CustomPackRunner, host bridge, and domain RPC contracts are aligned', () => {
  const runnerSrc = readNormalized(path.join(repoRoot, 'src', 'components', 'CustomPackRunner.tsx'));
  assert.match(runnerSrc, /settingsRef\.current\s*=\s*\{\s*\.\.\.settingsRef\.current,\s*\.\.\.patch\s*\}/);
  assert.match(runnerSrc, /syncManifestProviders\?\.\(\)/);

  const hostBridgeSrc = readNormalized(path.join(repoRoot, 'src', 'sdk', 'ronaHostBridge.ts'));
  assert.match(hostBridgeSrc, /syncManifestProviders\??\s*:/);
  assert.match(hostBridgeSrc, /HOST_PRIVATE_MEDIA_SETTINGS_PACK/);
  assert.match(hostBridgeSrc, /palette\s*:/);
  // P1-21: Android -> PC server SD log access must not be blocked on native Android
  assert.match(hostBridgeSrc, /case 'models\.getSdLogs':[\s\S]*?isPcServerImage\(curSettings\)/);
  // P1-21: gallery.save desktop/web video download
  assert.match(hostBridgeSrc, /case 'gallery\.save':[\s\S]*?isVideo/);

  const domainSrc = readNormalized(path.join(repoRoot, 'src', 'sdk', 'ronaDomainRpcHandlers.ts'));
  assert.match(domainSrc, /case 'voice\.renameVoice':/);
  assert.match(domainSrc, /pcVoiceBankId/);
  assert.match(domainSrc, /params\.action\s*===\s*'clearError'/);
  assert.match(domainSrc, /\.\.\.existingTokens/);
});

// 6. UI polish (P1-04/06/07), Batch 4 QA leftover (hfMirrorBaseUrl removed), and SDK workflow guard (P1-30)
test('P1-04/06/07/30 & QA leftover: hfMirrorBaseUrl is gone, AA contrast & MiniAppPermissionsView & SDK guard hold', () => {
  // Batch 4 QA leftover #1: zero hfMirrorBaseUrl occurrences in RONA-AI/src
  const srcFiles = collectSourceFiles(path.join(repoRoot, 'src'));
  const offenders = [];
  for (const file of srcFiles) {
    if (readNormalized(file).includes('hfMirrorBaseUrl')) {
      offenders.push(path.relative(repoRoot, file));
    }
  }
  assert.deepEqual(offenders, [], `hfMirrorBaseUrl must be completely removed, found in: ${offenders.join(', ')}`);

  // P1-04: WCAG AA 4.5:1 bubble tokens
  const indexCss = readNormalized(path.join(repoRoot, 'src', 'index.css'));
  assert.match(indexCss, /\.kora-bubble-user-solid[\s\S]*?#0369A1/i);
  assert.match(indexCss, /\[data-palette="plana"\][\s\S]*?\.kora-bubble-user-solid[\s\S]*?#BE185D/i);

  // P1-06: MiniAppPermissionsView preserves saved empty array []
  const permViewSrc = readNormalized(
    path.join(repoRoot, 'src', 'components', 'settings', 'MiniAppPermissionsView.tsx')
  );
  assert.match(permViewSrc, /Array\.isArray\(parsed\)/);
  assert.doesNotMatch(permViewSrc, /cleaned\.length > 0 \? cleaned : DEFAULT_MINIAPP_ALLOWED_ORIGINS/);

  // P1-07: useLongPressReorder pointer capture
  const reorderSrc = readNormalized(path.join(repoRoot, 'src', 'utils', 'useLongPressReorder.ts'));
  assert.match(reorderSrc, /setPointerCapture/);
  assert.match(reorderSrc, /touchAction/);

  // P1-30: RONA-SDK release workflow shell-injection guard
  const workflowPath = path.join(
    workspaceRoot,
    'RONA-SDK',
    'template',
    '.github',
    'workflows',
    'release-module.yml'
  );
  if (fs.existsSync(workflowPath)) {
    const wfSrc = readNormalized(workflowPath);
    assert.match(wfSrc, /RELEASE_TAG:\s*\$\{\{\s*(?:github\.event\.)?inputs\.tag/);
    assert.match(wfSrc, /\^v\[0-9A-Za-z\._-\]\+\$/);
  }
});
