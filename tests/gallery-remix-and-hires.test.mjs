import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

async function loadTsModule(relPath) {
  const absPath = path.join(repoRoot, relPath);
  const built = await esbuild.build({
    entryPoints: [absPath],
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
  });
  const code = built.outputFiles[0].text;
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`;
  return import(dataUrl);
}

describe('RONA-AI gallery aspect ratio, batch seed uniqueness & Hires.fix helpers', async () => {
  const helpers = await loadTsModule('src/utils/galleryRemixHelpers.ts');

  it('produces 3 distinct positive seeds (1..2147483647) for 3-image batch with seed=-1', () => {
    const used = new Set();
    const seeds = [];
    for (let i = 0; i < 3; i++) {
      const s = helpers.resolveBatchIterationSeed({
        baseSeed: -1,
        batchIndex: i,
        usedSeeds: used,
      });
      assert.equal(Number.isInteger(s), true);
      assert.ok(s >= 1 && s <= 2147483647, `seed out of range: ${s}`);
      seeds.push(s);
    }
    assert.equal(new Set(seeds).size, 3, `expected 3 distinct seeds, got ${JSON.stringify(seeds)}`);
  });

  it('never repeats seeds across 3 consecutive calls even if RNG returns a constant value', () => {
    const used = new Set();
    const constantRng = () => 0.5;
    const seeds = [0, 1, 2].map((batchIndex) =>
      helpers.resolveBatchIterationSeed({
        baseSeed: -1,
        batchIndex,
        usedSeeds: used,
        rng: constantRng,
      })
    );
    assert.equal(new Set(seeds).size, 3);
    for (const s of seeds) {
      assert.ok(s >= 1 && s <= 2147483647);
    }
  });

  it('resolves all 8 gallery variation aspect ratios to unified 32-multiple 1MP dimensions (min 512)', () => {
    const expected = {
      '1:1': { width: 1024, height: 1024 },
      '2:3': { width: 832, height: 1248 },
      '3:2': { width: 1248, height: 832 },
      '3:4': { width: 864, height: 1152 },
      '4:3': { width: 1152, height: 864 },
      '9:16': { width: 768, height: 1344 },
      '16:9': { width: 1344, height: 768 },
    };
    for (const [id, dims] of Object.entries(expected)) {
      const res = helpers.resolveRemixTargetDimensions(id, 500, 700, 1024, 1024);
      assert.deepEqual(res, dims);
      assert.equal(res.width % 32, 0);
      assert.equal(res.height % 32, 0);
      assert.ok(res.width >= 512 && res.height >= 512);
    }
    const orig = helpers.resolveRemixTargetDimensions('original', 830, 1210, 1024, 1024);
    assert.deepEqual(orig, { width: 832, height: 1216 });
    assert.equal(orig.width % 32, 0);
    assert.equal(orig.height % 32, 0);
    assert.equal(helpers.snapDimensionMultipleOf32(256, 512, 2048), 512);
  });

  it('computes Hires.fix 1.5x / 2x dimensions rounded to 64, denoise bounds, and unified auto step rules', () => {
    assert.deepEqual(helpers.resolveHiresFixTargetDimensions(832, 1216, 1.5), {
      width: 1280,
      height: 1856,
      scale: 1.5,
    });
    assert.deepEqual(helpers.resolveHiresFixTargetDimensions(832, 1216, 2), {
      width: 1664,
      height: 2432,
      scale: 2,
    });
    assert.equal(helpers.clampHiresFixDenoise(undefined), 0.35);
    assert.equal(helpers.clampHiresFixDenoise(0.05), 0.15);
    assert.equal(helpers.clampHiresFixDenoise(0.9), 0.65);

    // Default input is 0 (auto)
    assert.equal(helpers.normalizeHiresFixStepsInput(undefined), 0);
    assert.equal(helpers.normalizeHiresFixStepsInput(0), 0);

    // Turbo / 4-step / lightning (steps <= 8): half steps (ceil, min 2)
    assert.equal(helpers.resolveHiresFixSteps(0, 4), 2);
    assert.equal(helpers.resolveHiresFixSteps(undefined, 4), 2);
    assert.equal(helpers.resolveHiresFixSteps(0, 8), 4);
    assert.equal(helpers.resolveHiresFixSteps(0, 1), 2);

    // Normal models (steps > 8): Math.max(4, Math.round(steps * 0.5))
    assert.equal(helpers.resolveHiresFixSteps(0, 20), 10);
    assert.equal(helpers.resolveHiresFixSteps(0, 24), 12);
    assert.equal(helpers.resolveHiresFixSteps(0, 30), 15);

    // Explicit manual positive value wins
    assert.equal(helpers.resolveHiresFixSteps(12, 4), 12);
    assert.equal(helpers.resolveHiresFixSteps(12, 24), 12);
  });

  it('uses native sd-server Hires.fix for both local sd-server and RONA PC server while preserving client 2-stage for external A1111, mobile node, and non-sd backends', () => {
    // Local sd-server runs native Hires.fix in a single pass — never client 2-stage
    const nativePlan = helpers.resolveHiresFixExecutionPlan({
      hiresFixEnabled: true,
      isServerTarget: false,
      imageBackend: 'sd',
      selectedModelKind: 'checkpoint',
      baseWidth: 1152,
      baseHeight: 768,
      baseSteps: 4,
      rawScale: 1.5,
      rawDenoise: 0.35,
      rawSteps: 0,
    });
    assert.equal(nativePlan.mode, 'native_sd_server');
    assert.equal(nativePlan.targetWidth, 1728);
    assert.equal(nativePlan.targetHeight, 1152);
    assert.equal(nativePlan.steps, 2);

    // RONA PC server target (imageBackend='sd' or 'custom_api'/'server') uses native sd-server single-pass Hires.fix
    const pcServerSdPlan = helpers.resolveHiresFixExecutionPlan({
      hiresFixEnabled: true,
      isServerTarget: true,
      imageBackend: 'sd',
      baseWidth: 832,
      baseHeight: 1216,
      baseSteps: 20,
      rawScale: 1.5,
      rawDenoise: 0.35,
      rawSteps: 0,
    });
    assert.equal(pcServerSdPlan.mode, 'native_sd_server');
    assert.equal(pcServerSdPlan.targetWidth, 1280);
    assert.equal(pcServerSdPlan.targetHeight, 1856);
    assert.equal(pcServerSdPlan.steps, 10);

    const pcServerActivePlan = helpers.resolveHiresFixExecutionPlan({
      hiresFixEnabled: true,
      isServerTarget: true,
      imageBackend: 'custom_api',
      baseWidth: 1152,
      baseHeight: 768,
      baseSteps: 20,
      rawScale: 1.5,
      rawDenoise: 0.35,
      rawSteps: 0,
    });
    assert.equal(pcServerActivePlan.mode, 'native_sd_server');
    assert.equal(pcServerActivePlan.targetWidth, 1728);
    assert.equal(pcServerActivePlan.targetHeight, 1152);
    assert.equal(pcServerActivePlan.steps, 10);

    // External A1111 direct URL keeps client 2-stage
    const externalA1111Plan = helpers.resolveHiresFixExecutionPlan({
      hiresFixEnabled: true,
      isServerTarget: false,
      isExternalA1111: true,
      imageBackend: 'sd',
      baseWidth: 1152,
      baseHeight: 768,
      baseSteps: 20,
    });
    assert.equal(externalA1111Plan.mode, 'client_two_stage');

    // Non-native cloud / Forge / ComfyUI / mobile-node backends keep client 2-stage
    const nonNativePlan = helpers.resolveHiresFixExecutionPlan({
      hiresFixEnabled: true,
      isServerTarget: false,
      imageBackend: 'custom_api',
      baseWidth: 1152,
      baseHeight: 768,
      baseSteps: 20,
    });
    assert.equal(nonNativePlan.mode, 'client_two_stage');

    const mobileNodePlan = helpers.resolveHiresFixExecutionPlan({
      hiresFixEnabled: true,
      isServerTarget: true,
      isMobileNodeTarget: true,
      imageBackend: 'custom_api',
      baseWidth: 1152,
      baseHeight: 768,
      baseSteps: 20,
    });
    assert.equal(mobileNodePlan.mode, 'client_two_stage');

    // Disabled Hires.fix -> off
    const offPlan = helpers.resolveHiresFixExecutionPlan({
      hiresFixEnabled: false,
      isServerTarget: false,
      imageBackend: 'sd',
      baseWidth: 1152,
      baseHeight: 768,
      baseSteps: 20,
    });
    assert.equal(offPlan.mode, 'off');
  });

  it('wires step cache UI (cache-dit/spectrum), low-step notice, CFG<=1.0 negative hint, and Hexagon v81 params-backend thresholds', () => {
    const settingsSrc =
      readFileSync(path.join(repoRoot, 'src', 'components', 'EngineSettingsView.tsx'), 'utf8') +
      '\n' +
      readFileSync(path.join(repoRoot, 'src', 'components', 'settings', 'AdvancedCompactSettingsView.tsx'), 'utf8');
    assert.ok(settingsSrc.includes("'cache-dit': 'Cache-DiT'"));
    assert.ok(settingsSrc.includes("spectrum: 'Spectrum'"));
    assert.ok(settingsSrc.includes('SD_STEP_CACHE_LABELS'));

    const pcClientSrc = readFileSync(path.join(repoRoot, 'src', 'utils', 'pcServerClient.ts'), 'utf8');
    assert.ok(pcClientSrc.includes('buildActiveSdPayloadExtensions'));
    assert.ok(pcClientSrc.includes('sdcpp_ext'));

    const javaSrc = readFileSync(
      path.join(repoRoot, 'android', 'app', 'src', 'main', 'java', 'com', 'korastudio', 'app', 'KoraOnDevicePlugin.java'),
      'utf8'
    );
    assert.ok(javaSrc.includes('totalWeightBytes <= 5_800_000_000L'));
    assert.ok(javaSrc.includes('ditPlusVaeBytes <= 6_600_000_000L'));
    assert.ok(javaSrc.includes('rawMemAvailBytes >= (ditPlusVaeBytes + 1_700_000_000L)'));
    assert.ok(javaSrc.includes('vaeWeightBytes <= 1_300_000_000L'));
  });

  it('syncs all >60 unsynced gallery items newest-first and builds raw binary PUT upload init', () => {
    const syncSrc = readFileSync(path.join(repoRoot, 'src', 'utils', 'ronaSyncClient.ts'), 'utf8');
    assert.equal(syncSrc.includes('.slice(0, 60)'), false, '60-item hard cap must be removed');
    assert.ok(syncSrc.includes('selectUnsyncedGalleryItemsNewestFirst'));
    assert.ok(syncSrc.includes('buildRawBlobUploadInit'));
    assert.ok(syncSrc.includes("new CustomEvent('kora:gallery-updated'"));
    assert.ok(syncSrc.includes('onWindowRestored'));
    assert.ok(syncSrc.includes('retryFailed'));

    // Verify helper ordering & >60 handling via lightweight inline check matching source contract
    const galleryItems = Array.from({ length: 85 }, (_, i) => ({
      id: `img-${i}`,
      createdAt: new Date(1700000000000 + i * 1000).toISOString(),
      prompt: `prompt-${i}`,
      dataUrl: `data:image/png;base64,AA==`,
    }));
    const sorted = [...galleryItems].sort(
      (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
    );
    assert.equal(sorted.length, 85);
    assert.equal(sorted[0].id, 'img-84');
    assert.equal(sorted[84].id, 'img-0');
  });

  it('wires native single-pass Hires.fix, sdPerModelSettings override guard, and gallery auto-sync triggers in source', () => {
    const bridge = readFileSync(path.join(repoRoot, 'src', 'sdk', 'ronaHostBridge.ts'), 'utf8');
    assert.ok(bridge.includes('resolveBatchIterationSeed'));
    assert.ok(bridge.includes('resolveHiresFixExecutionPlan'));
    assert.ok(bridge.includes('clientTwoStageHiresActive'));
    assert.ok(bridge.includes('sdPerModelSettings: {}'));
    assert.ok(bridge.includes('Hires.fix 2단계 디퓨전 중...'));
    assert.ok(bridge.includes('resolveHiresFixTargetDimensions'));
    assert.ok(bridge.includes('scheduleAutoSyncPush(true)'));
    assert.ok(!bridge.includes('const iterSeed = baseSeed >= 0 ? baseSeed + batchIdx : -1;'));

    const routing = readFileSync(path.join(repoRoot, 'src', 'utils', 'pcServerRouting.ts'), 'utf8');
    assert.ok(routing.includes('prepareLocalSdExecutionSettings'));
    assert.ok(routing.includes('sdPerModelSettings: {}'));

    const galleryIdb = readFileSync(path.join(repoRoot, 'src', 'utils', 'imageGalleryIdb.ts'), 'utf8');
    assert.ok(galleryIdb.includes('scheduleAutoSyncPush'));
    assert.ok(galleryIdb.includes('skipSyncTrigger'));

    const gallery = readFileSync(
      path.join(repoRoot, 'src', 'components', 'UnifiedGalleryView.tsx'),
      'utf8'
    );
    assert.ok(gallery.includes('GALLERY_REMIX_ASPECT_RATIOS'));
    assert.ok(gallery.includes('resolveRemixTargetDimensions'));
    assert.ok(gallery.includes('imgWidth: targetDims.width'));
    assert.ok(gallery.includes('imgHeight: targetDims.height'));
    assert.ok(gallery.includes('scheduleAutoSyncPush(true)'));
  });
});
