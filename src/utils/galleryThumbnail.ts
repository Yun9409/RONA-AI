import type { GeneratedImageItem } from '../types/studio';

export const GALLERY_PAGE_SIZE = 24;
export const GALLERY_THUMBNAIL_MAX_SIDE = 360;
const INLINE_SAFE_DATA_URL_MAX_CHARS = 48 * 1024;
const THUMB_CACHE_MAX_ENTRIES = 180;
const MAX_CONCURRENT_THUMB_JOBS = 2;

const runtimeThumbCache = new Map<string, string>();
const inFlightThumbJobs = new Map<string, Promise<string>>();
let activeThumbJobs = 0;
const pendingQueue: Array<() => void> = [];

let cachedWebpSupported: boolean | null = null;

function supportsCanvasWebp(): boolean {
  if (cachedWebpSupported !== null) return cachedWebpSupported;
  if (typeof document === 'undefined') {
    cachedWebpSupported = false;
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 2;
    const encoded = canvas.toDataURL('image/webp', 0.78);
    cachedWebpSupported = encoded.startsWith('data:image/webp');
  } catch {
    cachedWebpSupported = false;
  }
  return cachedWebpSupported;
}

function setRuntimeThumbCache(key: string, value: string): void {
  if (!key || !value) return;
  if (runtimeThumbCache.has(key)) {
    runtimeThumbCache.delete(key);
  }
  runtimeThumbCache.set(key, value);
  while (runtimeThumbCache.size > THUMB_CACHE_MAX_ENTRIES) {
    const oldestKey = runtimeThumbCache.keys().next().value;
    if (oldestKey === undefined) break;
    runtimeThumbCache.delete(oldestKey);
  }
}

export function clearGalleryThumbnailCache(): void {
  runtimeThumbCache.clear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('kora:memory-cleanup', clearGalleryThumbnailCache);
  window.addEventListener('kora:engine-memory-trim', clearGalleryThumbnailCache);
}

function withThumbConcurrency<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      activeThumbJobs += 1;
      task()
        .then(resolve, reject)
        .finally(() => {
          activeThumbJobs = Math.max(0, activeThumbJobs - 1);
          const next = pendingQueue.shift();
          if (next) next();
        });
    };
    if (activeThumbJobs < MAX_CONCURRENT_THUMB_JOBS) {
      run();
    } else {
      pendingQueue.push(run);
    }
  });
}

/**
 * Downscales an image Data URL to a lightweight WebP/JPEG thumbnail (max 360px)
 * so gallery grids avoid decoding full-resolution PNGs in mobile WebViews.
 */
export async function generateLightweightThumbnail(
  sourceDataUrl: string,
  maxSide = GALLERY_THUMBNAIL_MAX_SIDE,
  quality = 0.78
): Promise<string> {
  if (
    !sourceDataUrl ||
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    !sourceDataUrl.startsWith('data:image/') ||
    sourceDataUrl.startsWith('data:image/gif')
  ) {
    return sourceDataUrl;
  }
  if (sourceDataUrl.length <= INLINE_SAFE_DATA_URL_MAX_CHARS) {
    return sourceDataUrl;
  }

  return withThumbConcurrency(
    () =>
      new Promise<string>((resolve) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => {
          try {
            const w = img.naturalWidth || img.width || 0;
            const h = img.naturalHeight || img.height || 0;
            if (w <= 0 || h <= 0) {
              resolve(sourceDataUrl);
              return;
            }
            const scale = Math.min(1, maxSide / Math.max(w, h));
            const targetW = Math.max(32, Math.round(w * scale));
            const targetH = Math.max(32, Math.round(h * scale));
            const canvas = document.createElement('canvas');
            canvas.width = targetW;
            canvas.height = targetH;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              resolve(sourceDataUrl);
              return;
            }
            ctx.drawImage(img, 0, 0, targetW, targetH);
            const mime = supportsCanvasWebp() ? 'image/webp' : 'image/jpeg';
            const out = canvas.toDataURL(mime, quality);
            canvas.width = 0;
            canvas.height = 0;
            resolve(out && out.startsWith('data:image/') && out.length < sourceDataUrl.length ? out : sourceDataUrl);
          } catch {
            resolve(sourceDataUrl);
          }
        };
        img.onerror = () => resolve(sourceDataUrl);
        img.src = sourceDataUrl;
      })
  );
}

/**
 * Returns a lightweight thumbnail URL for gallery grid rendering without forcing
 * full-resolution PNG decoding when a dedicated thumbnail exists or is cached.
 */
export function resolveGridThumbnailSrc(item: Partial<GeneratedImageItem>): {
  src: string;
  needsAsyncThumbnail: boolean;
} {
  if (item.thumbnailDataUrl && item.thumbnailDataUrl.startsWith('data:image/')) {
    return { src: item.thumbnailDataUrl, needsAsyncThumbnail: false };
  }
  if (item.id) {
    const cached = runtimeThumbCache.get(item.id);
    if (cached) {
      return { src: cached, needsAsyncThumbnail: false };
    }
  }
  const raw = item.dataUrl || '';
  if (!raw) {
    return { src: '', needsAsyncThumbnail: false };
  }
  if (
    raw.startsWith('data:image/') &&
    !raw.startsWith('data:image/gif') &&
    raw.length > INLINE_SAFE_DATA_URL_MAX_CHARS
  ) {
    return { src: '', needsAsyncThumbnail: true };
  }
  return { src: raw, needsAsyncThumbnail: false };
}

export function ensureRuntimeThumbnailForItem(
  item: Pick<GeneratedImageItem, 'id' | 'dataUrl' | 'thumbnailDataUrl'>
): Promise<string> {
  if (item.thumbnailDataUrl && item.thumbnailDataUrl.startsWith('data:image/')) {
    return Promise.resolve(item.thumbnailDataUrl);
  }
  const cached = runtimeThumbCache.get(item.id);
  if (cached) return Promise.resolve(cached);

  const existing = inFlightThumbJobs.get(item.id);
  if (existing) return existing;

  const raw = item.dataUrl || '';
  if (!raw) return Promise.resolve('');

  const job = generateLightweightThumbnail(raw, GALLERY_THUMBNAIL_MAX_SIDE)
    .then((thumb) => {
      if (thumb) {
        setRuntimeThumbCache(item.id, thumb);
      }
      return thumb;
    })
    .finally(() => {
      inFlightThumbJobs.delete(item.id);
    });
  inFlightThumbJobs.set(item.id, job);
  return job;
}
