import '../adapters/bootstrapImageHub';
import {
  clearAllGalleryItemsCompletely as coreClearAllGalleryItemsCompletely,
  deleteGalleryItemsCompletely as coreDeleteGalleryItemsCompletely,
  loadGalleryImagesFromIdb as coreLoadGalleryImagesFromIdb,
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

async function recordGallerySyncDeletions(ids: string[]): Promise<void> {
  const uniqueIds = Array.from(new Set(ids.map((id) => (id || '').trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return;
  try {
    const { recordSyncDeletions } = await import('./ronaSyncClient');
    recordSyncDeletions(uniqueIds.map((id) => ({ namespace: 'galleryMeta' as const, id })));
  } catch {
    // Ignore sync hook failure so local gallery deletion always completes
  }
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

export async function deleteGalleryItemsCompletely(
  targets: GeneratedImageItem[],
  opts?: { skipSyncDeletion?: boolean }
): Promise<{ deletedCount: number; nativeDeleted: number }> {
  if (!Array.isArray(targets) || targets.length === 0) {
    return { deletedCount: 0, nativeDeleted: 0 };
  }
  const idSet = new Set<string>();
  for (const t of targets) {
    if (t?.id) idSet.add(t.id);
  }
  const onGalleryUpdated = (ev: Event) => {
    const deletedIds = (ev as CustomEvent<{ deletedIds?: unknown }>).detail?.deletedIds;
    if (Array.isArray(deletedIds)) {
      for (const id of deletedIds) {
        if (typeof id === 'string' && id) idSet.add(id);
      }
    }
  };
  const canListen = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
  if (canListen) {
    window.addEventListener('kora:gallery-updated', onGalleryUpdated);
  }
  let res: { deletedCount: number; nativeDeleted: number };
  try {
    res = await coreDeleteGalleryItemsCompletely(targets);
  } finally {
    if (canListen && typeof window.removeEventListener === 'function') {
      window.removeEventListener('kora:gallery-updated', onGalleryUpdated);
    }
  }
  if (!opts?.skipSyncDeletion && idSet.size > 0) {
    await recordGallerySyncDeletions(Array.from(idSet));
  }
  return res;
}

export async function clearAllGalleryItemsCompletely(
  currentItems: GeneratedImageItem[],
  opts?: { skipSyncDeletion?: boolean }
): Promise<{ deletedCount: number; nativeDeleted: number }> {
  const idSet = new Set<string>();
  for (const it of currentItems || []) {
    if (it?.id) idSet.add(it.id);
  }
  if (!opts?.skipSyncDeletion) {
    const idbItems = await coreLoadGalleryImagesFromIdb().catch(() => []);
    for (const it of idbItems) {
      if (it?.id) idSet.add(it.id);
    }
  }
  const onGalleryUpdated = (ev: Event) => {
    const deletedIds = (ev as CustomEvent<{ deletedIds?: unknown }>).detail?.deletedIds;
    if (Array.isArray(deletedIds)) {
      for (const id of deletedIds) {
        if (typeof id === 'string' && id) idSet.add(id);
      }
    }
  };
  const canListen = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
  if (canListen) {
    window.addEventListener('kora:gallery-updated', onGalleryUpdated);
  }
  let res: { deletedCount: number; nativeDeleted: number };
  try {
    res = await coreClearAllGalleryItemsCompletely(currentItems);
  } finally {
    if (canListen && typeof window.removeEventListener === 'function') {
      window.removeEventListener('kora:gallery-updated', onGalleryUpdated);
    }
  }
  if (!opts?.skipSyncDeletion && idSet.size > 0) {
    await recordGallerySyncDeletions(Array.from(idSet));
  }
  return res;
}
