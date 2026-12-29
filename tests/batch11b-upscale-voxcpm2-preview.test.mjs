import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults';
import { upscaleImageViaDesktopTarget } from '../src/utils/mobileNodeClient';
import {
  createTrackedPcServerObjectUrl,
  revokePcServerObjectUrl,
} from '../src/utils/pcServerClient';
import { assertOnDeviceCloneReferenceAvailable } from '../src/utils/unifiedVoiceRouter';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readNormalized(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

// Valid minimal 1x1 PNG bytes
const MINIMAL_PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
  0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d,
  0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

describe('Batch 11-B: Upscale blob conversion, VoxCPM2 ref guard, and live image previews', () => {
  it('1. upscaleImageViaDesktopTarget converts tracked blob: URL into data:image/png;base64,... before POST', async () => {
    const blob = new Blob([MINIMAL_PNG_BYTES], { type: 'image/png' });
    const blobUrl = createTrackedPcServerObjectUrl(blob, 'image/png');
    assert.ok(blobUrl.startsWith('blob:'), 'expected a blob: object URL');

    const origFetch = globalThis.fetch;
    let capturedUrl = '';
    let capturedPayload = null;
    globalThis.fetch = async (url, init) => {
      capturedUrl = String(url);
      capturedPayload = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          ok: true,
          dataUrl: 'data:image/png;base64,' + Buffer.from(MINIMAL_PNG_BYTES).toString('base64'),
          width: 2,
          height: 2,
          model: 'RealESRGAN_x2plus',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    try {
      const settings = {
        ...DEFAULT_ENGINE_SETTINGS,
        pcServerEnabled: true,
        pcServerBaseUrl: 'http://127.0.0.1:48720',
        desktopImageTarget: 'pc_cuda',
      };
      const res = await upscaleImageViaDesktopTarget(settings, {
        image: blobUrl,
        upscalerModel: 'RealESRGAN_x2plus.pth',
        scale: 2,
      });
      assert.equal(res.ok, true);
      assert.ok(capturedUrl.endsWith('/api/sd/upscale'));
      assert.ok(
        typeof capturedPayload?.image === 'string' &&
          capturedPayload.image.startsWith('data:image/png;base64,'),
        `expected data:image/png;base64,..., got ${String(capturedPayload?.image).slice(0, 48)}`
      );
      const b64 = capturedPayload.image.slice('data:image/png;base64,'.length);
      assert.deepEqual(Buffer.from(b64, 'base64'), Buffer.from(MINIMAL_PNG_BYTES));
    } finally {
      globalThis.fetch = origFetch;
      revokePcServerObjectUrl(blobUrl);
    }
  });

  it('2. upscaleImageViaDesktopTarget rejects unconverted blob:, http://, https://, or empty image before calling fetch', async () => {
    const origFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = async (input) => {
      if (String(input).startsWith('blob:')) {
        return new Response(null, { status: 404 });
      }
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    };

    try {
      const settings = {
        ...DEFAULT_ENGINE_SETTINGS,
        pcServerEnabled: true,
        pcServerBaseUrl: 'http://127.0.0.1:48720',
      };
      for (const badInput of ['', 'blob:http://127.0.0.1/dead-ref', 'http://127.0.0.1/img.png', 'https://example.com/a.png']) {
        await assert.rejects(
          () => upscaleImageViaDesktopTarget(settings, { image: badInput, scale: 2 }),
          /업스케일할 이미지를 데이터 형식으로 변환하지 못했습니다/
        );
      }
      assert.equal(fetchCalls, 0, 'invalid image payloads must fail before POSTing to server');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('3. VoxCPM2 clone path rejects missing reference audio instead of falling through to default voice', () => {
    assert.throws(
      () =>
        assertOnDeviceCloneReferenceAvailable({
          isVoxCpm2: true,
          refBase64: '',
          cachedRefPath: '',
        }),
      /VoxCPM2.*참조 음성/
    );
    assert.throws(
      () =>
        assertOnDeviceCloneReferenceAvailable({
          isVoxCpm2: false,
          refBase64: '',
          cachedRefPath: '',
        }),
      /저장된 내 목소리 파일이 없습니다/
    );
    assert.doesNotThrow(() =>
      assertOnDeviceCloneReferenceAvailable({
        isVoxCpm2: true,
        refBase64: 'UklGRg==',
        cachedRefPath: '',
      })
    );
    assert.doesNotThrow(() =>
      assertOnDeviceCloneReferenceAvailable({
        isVoxCpm2: true,
        refBase64: '',
        cachedRefPath: '/data/user/0/com.korastudio.app/files/ref.wav',
      })
    );

    const ktSrc = readNormalized('android/app/src/main/java/com/korastudio/app/KoraQwen3TtsEngine.kt');
    const cloneStart = ktSrc.indexOf('fun synthesizeClone(');
    const cloneEnd = ktSrc.indexOf('fun designVoice(');
    assert.ok(cloneStart >= 0 && cloneEnd > cloneStart);
    const cloneBody = ktSrc.slice(cloneStart, cloneEnd);
    assert.equal(cloneBody.includes('if (!isVoxCpm2 && refWav == null)'), false);
    assert.match(cloneBody, /resolveReferenceWavFile\([^)]+\)\s*\?:\s*throw IllegalStateException/);
    const designBody = ktSrc.slice(cloneEnd, cloneEnd + 3000);
    assert.match(designBody, /voiceRefPath\s*=\s*null/);
  });

  it('4. ronaHostBridge converts blob: before upscale and revokes replaced stage1 blob: URL', () => {
    const bridgeSrc = readNormalized('src/sdk/ronaHostBridge.ts');
    assert.match(bridgeSrc, /hiresUpscaleInput[\s\S]*?persistableImageDataUrlFromUrl\(stage1Result\.dataUrl\)/);
    assert.match(bridgeSrc, /autoUpscaleInput[\s\S]*?persistableImageDataUrlFromUrl\(stage1Result\.dataUrl\)/);
    assert.match(bridgeSrc, /prevStage1Url\s*!==\s*upRes\.dataUrl[\s\S]*?revokePcServerObjectUrl\(prevStage1Url\)/);
  });

  it('5. Chat, AssetStudio, Workshop, and Gallery views render live previews with original aspect ratio and memory guards', () => {
    const chatSrc = readNormalized('src/components/ChatWorkspace.tsx');
    const rowSrc = readNormalized('src/components/ChatMessageRow.tsx');
    const assetSrc = readNormalized('src/components/AssetStudioView.tsx');
    const workshopSrc = readNormalized('src/components/CharacterWorkshopView.tsx');
    const gallerySrc = readNormalized('src/components/UnifiedGalleryView.tsx');

    assert.equal(chatSrc.includes('w-6 h-6 rounded-lg object-cover'), false);
    assert.match(rowSrc, /data-testid="chat-message-live-scene-preview"/);
    assert.match(rowSrc, /activeSceneProgress\?\.previewDataUrl/);
    assert.match(chatSrc, /data-testid="chat-incoming-scene-preview"/);

    assert.match(assetSrc, /generateLightweightThumbnail/);
    assert.match(assetSrc, /loading="lazy"/);
    assert.match(assetSrc, /decoding="async"/);
    assert.match(assetSrc, /prog\.previewDataUrl/);
    assert.equal(assetSrc.includes('aspect-square bg-black/[0.04]'), false);
    assert.equal(assetSrc.includes('aspect-video bg-black/[0.04]'), false);

    assert.match(workshopSrc, /workshopImgProgress\?\.previewDataUrl/);
    assert.match(gallerySrc, /remixProgress\?\.previewDataUrl/);
  });
});
