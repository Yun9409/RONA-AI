/**
 * Lazy domain-level bootstrapper facade for @rona/* packages.
 * Individual domain modules (bootstrapKoreanTags, bootstrapCodecs, bootstrapAiCore,
 * bootstrapImageHub, bootstrapRagLtm, bootstrapRpgBridge) are initialized on demand
 * when their corresponding feature modules are loaded.
 */
export async function bootstrapKoreanTags(): Promise<void> {
  const m = await import('./bootstrapKoreanTags');
  m.ensureKoreanTagsBootstrapped();
}

export async function bootstrapCodecs(): Promise<void> {
  const m = await import('./bootstrapCodecs');
  m.ensureCodecsBootstrapped();
}

export async function bootstrapAiCore(): Promise<void> {
  const m = await import('./bootstrapAiCore');
  m.ensureAiCoreBootstrapped();
}

export async function bootstrapImageHub(): Promise<void> {
  const m = await import('./bootstrapImageHub');
  m.ensureImageHubBootstrapped();
}

export async function bootstrapRagLtm(): Promise<void> {
  const m = await import('./bootstrapRagLtm');
  m.ensureRagLtmBootstrapped();
}

export async function bootstrapRpgBridge(): Promise<void> {
  const m = await import('./bootstrapRpgBridge');
  m.ensureRpgBridgeBootstrapped();
}

export async function ensureRonaCoreAdaptersInitialized(): Promise<void> {
  await Promise.all([
    bootstrapKoreanTags(),
    bootstrapCodecs(),
    bootstrapAiCore(),
    bootstrapImageHub(),
    bootstrapRagLtm(),
    bootstrapRpgBridge(),
  ]);
}
