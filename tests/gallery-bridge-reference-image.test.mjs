import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  normalizePickedGalleryItemForBridge,
  resolvePickedGalleryImageDataUrl,
} from '../src/sdk/galleryBridgeHelpers.ts';

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X4sAAAAASUVORK5CYII=';

describe('WebView · 브릿지 I2V 참조 이미지 전달 검증', () => {
  it('이미 data:image/* 형식이면 변환 없이 그대로 전달한다', async () => {
    const out = await normalizePickedGalleryItemForBridge({
      id: 'gal-1',
      dataUrl: SAMPLE_PNG_DATA_URL,
      width: 512,
      height: 512,
      prompt: 'test',
      negativePrompt: '',
      steps: 20,
      cfgScale: 6,
      sampler: 'euler',
      seed: 1,
      model: 'test',
      backend: 'sd',
      source: 'webui',
      createdAt: '2026-12-20T00:00:00Z',
    });
    assert.ok(out);
    assert.equal(out.dataUrl, SAMPLE_PNG_DATA_URL);
    assert.equal(out.width, 512);
    assert.equal(out.height, 512);
  });

  it('http://localhost 또는 상대 경로 이미지 URL을 샌드박스 iframe용 data:image/*로 변환한다', async () => {
    const pngBytes = Buffer.from(SAMPLE_PNG_DATA_URL.split(',')[1], 'base64');
    const prevFileReader = globalThis.FileReader;
    globalThis.FileReader = class MockFileReader {
      result = null;
      onload = null;
      onerror = null;
      readAsDataURL(blob) {
        blob
          .arrayBuffer()
          .then((buf) => {
            const b64 = Buffer.from(buf).toString('base64');
            this.result = `data:${blob.type || 'image/png'};base64,${b64}`;
            this.onload?.();
          })
          .catch((err) => this.onerror?.(err));
      }
    };
    try {
      const mockFetch = async () =>
        new Response(pngBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      const resolved = await resolvePickedGalleryImageDataUrl(
        {
          dataUrl: 'http://localhost/__kora_media__/sample.png',
          thumbnailDataUrl: '',
        },
        mockFetch
      );
      assert.ok(resolved.startsWith('data:image/png;base64,'));
    } finally {
      globalThis.FileReader = prevFileReader;
    }
  });

  it('원본 URL 로드 실패 시 thumbnailDataUrl(data:image/*)로 안전 폴백한다', async () => {
    const failingFetch = async () => new Response('not found', { status: 404 });
    const resolved = await resolvePickedGalleryImageDataUrl(
      {
        dataUrl: 'http://localhost/__kora_media__/missing.png',
        thumbnailDataUrl: SAMPLE_PNG_DATA_URL,
      },
      failingFetch
    );
    assert.equal(resolved, SAMPLE_PNG_DATA_URL);
  });

  it('UnifiedGalleryPickerModal은 resolveFullGalleryItem 완료 후 onSelect를 onClose보다 먼저 호출한다', () => {
    const modalSrc = readFileSync(
      path.resolve(process.cwd(), 'src/components/UnifiedGalleryPickerModal.tsx'),
      'utf8'
    );
    const onSelectIdx = modalSrc.indexOf('onSelect(full);');
    const onCloseIdx = modalSrc.indexOf('onClose();', onSelectIdx);
    assert.ok(onSelectIdx > 0, 'onSelect(full) 호출이 존재해야 합니다');
    assert.ok(onCloseIdx > onSelectIdx, 'onClose()는 onSelect(full) 이후에 호출되어야 합니다');
  });
});
