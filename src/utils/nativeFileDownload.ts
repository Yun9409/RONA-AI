import { isNativeAndroidApp, KoraOnDevice } from './nativeBridge.ts';

function arrayBufferToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunk) {
    const sub = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    parts.push(String.fromCharCode(...sub));
  }
  return btoa(parts.join(''));
}

/**
 * Saves a Blob reliably across both Android Capacitor WebView (via chunked MediaStore/Downloads bridge)
 * and desktop/mobile web browsers (with deferred URL.revokeObjectURL).
 */
export async function downloadBlobCrossPlatform(
  blob: Blob,
  fileName: string,
  subDir = 'RonaAI'
): Promise<{ savedOnNative: boolean; displayPath?: string }> {
  const safeName = fileName.trim() || `rona_export_${Date.now()}.dat`;
  const mimeType = blob.type || 'application/octet-stream';

  if (isNativeAndroidApp()) {
    const { sessionId, displayPath } = await KoraOnDevice.beginNativeFileSave({
      fileName: safeName,
      mimeType,
      subDir,
    });
    try {
      const buf = new Uint8Array(await blob.arrayBuffer());
      const RAW_CHUNK_SIZE = 256 * 1024; // 256 KB raw (~340 KB base64) per Binder call
      for (let offset = 0; offset < buf.length; offset += RAW_CHUNK_SIZE) {
        const slice = buf.subarray(offset, Math.min(offset + RAW_CHUNK_SIZE, buf.length));
        await KoraOnDevice.appendNativeFileChunk({
          sessionId,
          base64: arrayBufferToBase64(slice),
        });
      }
      await KoraOnDevice.finishNativeFileSave({ sessionId, abort: false });
      return { savedOnNative: true, displayPath };
    } catch (err) {
      await KoraOnDevice.finishNativeFileSave({ sessionId, abort: true }).catch(() => undefined);
      throw err;
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.style.display = 'none';
  if (document.body) {
    document.body.appendChild(a);
    a.click();
    a.remove();
  } else {
    a.click();
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return { savedOnNative: false };
}
