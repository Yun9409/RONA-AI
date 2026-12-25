export interface GallerySyncHooks {
  onGalleryMutated: () => void;
  onGalleryDeleted: (ids: string[]) => void;
}

let registeredHooks: GallerySyncHooks | null = null;

export function registerGallerySyncHooks(hooks: GallerySyncHooks): void {
  registeredHooks = hooks;
}

export function notifyGalleryMutated(): void {
  try {
    registeredHooks?.onGalleryMutated();
  } catch {
    // Ignore sync notification failure so local gallery save always succeeds
  }
}

export function notifyGalleryDeleted(ids: string[]): void {
  if (!Array.isArray(ids) || ids.length === 0) return;
  try {
    registeredHooks?.onGalleryDeleted(ids);
  } catch {
    // Ignore sync deletion hook failure so local deletion always completes
  }
}
