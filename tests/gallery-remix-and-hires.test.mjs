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

  it('resolves all 8 gallery variation aspect ratios to 64-multiple dimensions', () => {
    const expected = {
      '1:1': { width: 1024, height: 1024 },
      '2:3': { width: 832, height: 1216 },
      '3:2': { width: 1216, height: 832 },
      '3:4': { width: 896, height: 1152 },
      '4:3': { width: 1152, height: 896 },
      '9:16': { width: 768, height: 1344 },
      '16:9': { width: 1344, height: 768 },
    };
    for (const [id, dims] of Object.entries(expected)) {
      const res = helpers.resolveRemixTargetDimensions(id, 500, 700, 1024, 1024);
      assert.deepEqual(res, dims);
      assert.equal(res.width % 64, 0);
      assert.equal(res.height % 64, 0);
    }
    const orig = helpers.resolveRemixTargetDimensions('original', 830, 1210, 1024, 1024);
    assert.deepEqual(orig, { width: 832, height: 1216 });
    assert.equal(orig.width % 64, 0);
    assert.equal(orig.height % 64, 0);
  });

  it('computes Hires.fix 1.5x / 2x dimensions rounded to 64, denoise bounds, and step half-mode', () => {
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
    assert.equal(helpers.resolveHiresFixSteps(12, 24), 12);
    assert.equal(helpers.resolveHiresFixSteps(0, 24), 12);
    assert.equal(helpers.resolveHiresFixSteps(0, 30), 15);
  });

  it('wires Hires.fix 2nd-stage diffusion, unique batch seeds, and gallery aspect ratio UI in source', () => {
    const bridge = readFileSync(path.join(repoRoot, 'src', 'sdk', 'ronaHostBridge.ts'), 'utf8');
    assert.ok(bridge.includes('resolveBatchIterationSeed'));
    assert.ok(bridge.includes('Hires.fix 2단계 디퓨전 중...'));
    assert.ok(bridge.includes('resolveHiresFixTargetDimensions'));
    assert.ok(!bridge.includes('const iterSeed = baseSeed >= 0 ? baseSeed + batchIdx : -1;'));

    const gallery = readFileSync(
      path.join(repoRoot, 'src', 'components', 'UnifiedGalleryView.tsx'),
      'utf8'
    );
    assert.ok(gallery.includes('GALLERY_REMIX_ASPECT_RATIOS'));
    assert.ok(gallery.includes('resolveRemixTargetDimensions'));
    assert.ok(gallery.includes('imgWidth: targetDims.width'));
    assert.ok(gallery.includes('imgHeight: targetDims.height'));
  });
});
