import '../adapters/bootstrapImageHub';
import {
  saveGalleryImageToIdb as coreSaveGalleryImageToIdb,
  saveGalleryImagesBatchToIdb as coreSaveGalleryImagesBatchToIdb,
} from '@rona/core-image-hub';
import type { GeneratedImageItem } from '../types/studio';
export * from '@rona/core-image-hub';

function triggerGalleryAutoSyncPush(): void {
  void import('./ronaSyncClient')
    .then(({ isEchoSuppressed, scheduleAutoSyncPush }) => {
      if (!isEchoSuppressed()) {
        scheduleAutoSyncPush(true);
      }
    })
    .catch(() => undefined);
}

export async function saveGalleryImageToIdb(
  item: GeneratedImageItem,
  opts?: { force?: boolean; skipSyncTrigger?: boolean }
): Promise<GeneratedImageItem> {
  const saved = await coreSaveGalleryImageToIdb(item, opts);
  if (!opts?.skipSyncTrigger && saved?.id) {
    triggerGalleryAutoSyncPush();
  }
  return saved;
}

export async function saveGalleryImagesBatchToIdb(
  items: GeneratedImageItem[],
  opts?: { force?: boolean; concurrency?: number; skipSyncTrigger?: boolean }
): Promise<GeneratedImageItem[]> {
  const saved = await coreSaveGalleryImagesBatchToIdb(items, opts);
  if (!opts?.skipSyncTrigger && saved.length > 0) {
    triggerGalleryAutoSyncPush();
  }
  return saved;
}
