import { Capacitor } from '@capacitor/core';
import type { GeneratedImageItem } from '../types/studio';
import type { RonaGalleryItem } from './ronaSdkTypes';
import { isNativeAndroidApp } from '../utils/nativeBridge';

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (result.startsWith('data:image/')) {
        resolve(result);
      } else {
        reject(new Error('이미지 데이터 형식을 확인할 수 없습니다.'));
      }
    };
    reader.onerror = () => reject(new Error('이미지 데이터를 읽지 못했습니다.'));
    reader.readAsDataURL(blob);
  });
}

async function fetchUrlAsImageDataUrl(url: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new Error(`이미지를 불러오지 못했습니다 (${res.status}).`);
  }
  const blob = await res.blob();
  if (!blob || blob.size === 0) {
    throw new Error('이미지 파일이 비어 있습니다.');
  }
  if (blob.type && !blob.type.toLowerCase().startsWith('image/') && blob.type !== 'application/octet-stream') {
    throw new Error('이미지 파일이 아닙니다.');
  }
  return readBlobAsDataUrl(blob);
}

/**
 * Ensures a picked gallery item carries a self-contained `data:image/*` URL
 * so sandboxed `srcDoc` mini-apps (opaque origin) can render previews and draw
 * onto `<canvas>` without cross-origin tainting or broken relative URLs.
 */
export async function resolvePickedGalleryImageDataUrl(
  item: Pick<GeneratedImageItem, 'dataUrl' | 'thumbnailDataUrl' | 'nativePath'>,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const candidates: string[] = [];
  const primary = typeof item.dataUrl === 'string' ? item.dataUrl.trim() : '';
  if (primary) {
    if (primary.startsWith('data:image/')) {
      return primary;
    }
    candidates.push(primary);
  }
  if (isNativeAndroidApp() && item.nativePath && item.nativePath.trim()) {
    try {
      const converted = Capacitor.convertFileSrc(item.nativePath.trim());
      if (converted && !candidates.includes(converted)) {
        candidates.push(converted);
      }
    } catch {
      // Ignore native URL conversion errors
    }
  }

  for (const url of candidates) {
    try {
      const dataUrl = await fetchUrlAsImageDataUrl(url, fetchImpl);
      if (dataUrl.startsWith('data:image/')) {
        return dataUrl;
      }
    } catch {
      // Try next candidate
    }
  }

  const thumb = typeof item.thumbnailDataUrl === 'string' ? item.thumbnailDataUrl.trim() : '';
  if (thumb.startsWith('data:image/')) {
    return thumb;
  }
  if (primary) {
    return primary;
  }
  return '';
}

export async function normalizePickedGalleryItemForBridge(
  item: GeneratedImageItem | null,
  fetchImpl: typeof fetch = fetch
): Promise<RonaGalleryItem | null> {
  if (!item) return null;
  const resolvedDataUrl = await resolvePickedGalleryImageDataUrl(item, fetchImpl);
  if (!resolvedDataUrl) return null;
  return {
    id: item.id,
    dataUrl: resolvedDataUrl,
    ...(item.thumbnailDataUrl ? { thumbnailDataUrl: item.thumbnailDataUrl } : {}),
    mediaType: item.mediaType || 'image',
    prompt: item.prompt,
    negativePrompt: item.negativePrompt,
    width: item.width,
    height: item.height,
    model: item.model,
    backend: item.backend,
    seed: item.seed,
    createdAt: item.createdAt,
    fileName: item.fileName,
    mimeType: item.mimeType,
  };
}
