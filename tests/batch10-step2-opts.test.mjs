import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  createTrackedPcServerObjectUrl,
  getTrackedPcServerObjectUrlCount,
  isTrackedPcServerObjectUrl,
  persistableImageDataUrlFromUrl,
  revokePcServerObjectUrl,
} from '../src/utils/pcServerClient.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const WORKSPACE_ROOT = path.resolve(ROOT, '..');
const JAVA_SRC = readFileSync(
  path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'korastudio', 'app', 'KoraOnDevicePlugin.java'),
  'utf8'
).replace(/\r\n/g, '\n');

describe('Batch 10 Step 2 Speed Optimizations & Guardrails (OPT-03, OPT-07, OPT-09)', () => {
  it('OPT-03: build-llamacpp.sh never forces +i8mm globally on baseline libllama_server.so and builds runtime-dispatched i8mm variant', () => {
    const scriptSrc = readFileSync(
      path.join(WORKSPACE_ROOT, 'rona-engine-llamacpp', 'scripts', 'build-llamacpp.sh'),
      'utf8'
    ).replace(/\r\n/g, '\n');
    assert.ok(scriptSrc.includes('configure_npu_llama build-sd-npu "-march=armv8.2-a+fp16+dotprod" OFF'));
    assert.ok(scriptSrc.includes('configure_npu_llama build-sd-npu-i8mm "-march=armv8.2-a+fp16+dotprod+i8mm"'));
    assert.ok(scriptSrc.includes('libllama_server_i8mm.so'));
    assert.ok(JAVA_SRC.includes('cpuSupportsArmI8mm'));
    assert.ok(JAVA_SRC.includes('resolveLlamaServerBinary()'));
  });

  it('OPT-07: KoraOnDevicePlugin.java removes boot-time --reasoning-budget 0 lock', () => {
    assert.equal(JAVA_SRC.includes('cmd.add("--reasoning-budget");'), false);
  });

  it('OPT-09: PC server Object URL tracking converts cleanly to persistent data URL and revokes without leaks', async () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const revoked = [];
    let seq = 0;
    URL.createObjectURL = () => `blob:http://localhost/test-${++seq}`;
    URL.revokeObjectURL = (u) => {
      revoked.push(u);
    };
    try {
      const sampleBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const blob = new Blob([sampleBytes], { type: 'image/png' });
      const objUrl = createTrackedPcServerObjectUrl(blob, 'image/png');
      assert.ok(objUrl.startsWith('blob:'));
      assert.equal(isTrackedPcServerObjectUrl(objUrl), true);
      assert.ok(getTrackedPcServerObjectUrlCount() >= 1);

      const persisted = await persistableImageDataUrlFromUrl(objUrl);
      assert.ok(persisted.startsWith('data:image/png;base64,'));
      assert.equal(Buffer.from(persisted.split(',')[1], 'base64').equals(Buffer.from(sampleBytes)), true);

      assert.equal(revokePcServerObjectUrl(objUrl), true);
      assert.equal(isTrackedPcServerObjectUrl(objUrl), false);
      assert.deepEqual(revoked, [objUrl]);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }

    // Verify gallery persistence & caller cleanup hooks exist
    const idbSrc = readFileSync(path.join(ROOT, 'src', 'utils', 'imageGalleryIdb.ts'), 'utf8').replace(/\r\n/g, '\n');
    const workshopSrc = readFileSync(path.join(ROOT, 'src', 'components', 'CharacterWorkshopView.tsx'), 'utf8').replace(/\r\n/g, '\n');
    const gallerySrc = readFileSync(path.join(ROOT, 'src', 'components', 'UnifiedGalleryView.tsx'), 'utf8').replace(/\r\n/g, '\n');
    const chatSrc = readFileSync(path.join(ROOT, 'src', 'components', 'ChatWorkspace.tsx'), 'utf8').replace(/\r\n/g, '\n');
    const assetSrc = readFileSync(path.join(ROOT, 'src', 'components', 'AssetStudioView.tsx'), 'utf8').replace(/\r\n/g, '\n');
    const hostSrc = readFileSync(path.join(ROOT, 'src', 'sdk', 'ronaHostBridge.ts'), 'utf8').replace(/\r\n/g, '\n');

    assert.ok(idbSrc.includes('persistableImageDataUrlFromUrl'));
    assert.ok(workshopSrc.includes('revokePcServerObjectUrl') && workshopSrc.includes('persistableImageDataUrlFromUrl'));
    assert.ok(gallerySrc.includes('revokePcServerObjectUrl'));
    assert.ok(chatSrc.includes('revokePcServerObjectUrl') && chatSrc.includes('persistableImageDataUrlFromUrl'));
    assert.ok(assetSrc.includes('revokePcServerObjectUrl') && assetSrc.includes('persistableImageDataUrlFromUrl'));
    assert.ok(hostSrc.includes('revokePcServerObjectUrl') && hostSrc.includes('persistableImageDataUrlFromUrl'));
  });
});
