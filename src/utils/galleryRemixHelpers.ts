import type { EngineSettings, SdModelConfig, SdModelWorkState } from '../types/studio';

export const SD_SEED_MIN = 1;
export const SD_SEED_MAX = 2147483647;
export const GALLERY_REMIX_MIN_DIM = 512;

export type GalleryRemixAspectRatioId =
  | 'original'
  | '1:1'
  | '2:3'
  | '3:2'
  | '3:4'
  | '4:3'
  | '9:16'
  | '16:9';

export interface GalleryRemixAspectRatioOption {
  id: GalleryRemixAspectRatioId;
  label: string;
  width?: number;
  height?: number;
}

export const GALLERY_REMIX_ASPECT_RATIOS: readonly GalleryRemixAspectRatioOption[] = [
  { id: 'original', label: '원본 비율' },
  { id: '1:1', label: '1:1', width: 1024, height: 1024 },
  { id: '2:3', label: '2:3', width: 832, height: 1248 },
  { id: '3:2', label: '3:2', width: 1248, height: 832 },
  { id: '3:4', label: '3:4', width: 864, height: 1152 },
  { id: '4:3', label: '4:3', width: 1152, height: 864 },
  { id: '9:16', label: '9:16', width: 768, height: 1344 },
  { id: '16:9', label: '16:9', width: 1344, height: 768 },
] as const;

export function detectGalleryRemixAspectRatioId(
  width: number,
  height: number,
  sourceWidth?: number,
  sourceHeight?: number,
  fallbackWidth = 1024,
  fallbackHeight = 1024
): GalleryRemixAspectRatioId | null {
  const safeW = snapDimensionMultipleOf32(width, GALLERY_REMIX_MIN_DIM, 2048);
  const safeH = snapDimensionMultipleOf32(height, GALLERY_REMIX_MIN_DIM, 2048);
  const origDims = resolveRemixTargetDimensions(
    'original',
    sourceWidth,
    sourceHeight,
    fallbackWidth,
    fallbackHeight
  );
  if (safeW === origDims.width && safeH === origDims.height) {
    return 'original';
  }
  for (const preset of GALLERY_REMIX_ASPECT_RATIOS) {
    if (
      typeof preset.width === 'number' &&
      typeof preset.height === 'number' &&
      preset.width === safeW &&
      preset.height === safeH
    ) {
      return preset.id;
    }
  }
  return null;
}

export interface GalleryRemixModelOption {
  id: string;
  label: string;
  source: 'server' | 'ondevice' | 'external';
}

export function buildGalleryRemixModelOptions(options: {
  settings: Pick<
    EngineSettings,
    | 'imageBackend'
    | 'pcServerSdModelId'
    | 'pcServerSdModelLabel'
    | 'sdModelName'
    | 'openRouterImageModel'
    | 'novelAiModel'
  >;
  isServerImage: boolean;
  serverModels?: ReadonlyArray<{ id: string; displayName?: string; category?: string }>;
  onDeviceModels?: ReadonlyArray<Pick<SdModelConfig, 'id' | 'name'>>;
  selectedOnDeviceModelId?: string;
  activeBackendLabel?: string;
}): {
  options: GalleryRemixModelOption[];
  defaultModelId: string;
} {
  const {
    settings,
    isServerImage,
    serverModels = [],
    onDeviceModels = [],
    selectedOnDeviceModelId = '',
    activeBackendLabel = '이미지 생성',
  } = options;

  if (isServerImage) {
    const filtered = serverModels.filter(
      (m) =>
        m &&
        typeof m.id === 'string' &&
        m.id.trim().length > 0 &&
        (!m.category || m.category === 'checkpoints' || m.category === 'diffusion_models')
    );
    const seen = new Set<string>();
    const list: GalleryRemixModelOption[] = [];
    for (const m of filtered) {
      const id = m.id.trim();
      if (seen.has(id)) continue;
      seen.add(id);
      list.push({
        id,
        label: (m.displayName || '').trim() || id,
        source: 'server',
      });
    }
    const activeServerId = (settings.pcServerSdModelId || '').trim();
    if (activeServerId && !seen.has(activeServerId)) {
      list.unshift({
        id: activeServerId,
        label: (settings.pcServerSdModelLabel || '').trim() || activeServerId,
        source: 'server',
      });
    }
    const defaultModelId =
      activeServerId && list.some((m) => m.id === activeServerId)
        ? activeServerId
        : list[0]?.id || activeServerId || '';
    return { options: list, defaultModelId };
  }

  if (settings.imageBackend === 'sd') {
    const seen = new Set<string>();
    const list: GalleryRemixModelOption[] = [];
    for (const m of onDeviceModels) {
      const id = (m?.id || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      list.push({
        id,
        label: (m.name || '').trim() || id,
        source: 'ondevice',
      });
    }
    const preferredId = (selectedOnDeviceModelId || '').trim();
    const defaultModelId =
      preferredId && list.some((m) => m.id === preferredId)
        ? preferredId
        : list[0]?.id || '';
    return { options: list, defaultModelId };
  }

  const externalName =
    settings.imageBackend === 'openrouter'
      ? (settings.openRouterImageModel || '').trim() || activeBackendLabel
      : settings.imageBackend === 'novelai'
        ? (settings.novelAiModel || '').trim() || activeBackendLabel
        : (settings.sdModelName || '').trim() || activeBackendLabel;
  return {
    options: [
      {
        id: externalName,
        label: externalName,
        source: 'external',
      },
    ],
    defaultModelId: externalName,
  };
}

function normalizeRemixPerModelKey(isServer: boolean, modelId?: string | null): string {
  const clean = (modelId || '').trim();
  if (isServer) {
    if (!clean) return 'server:__default__';
    return clean.startsWith('server:') ? clean : `server:${clean}`;
  }
  if (!clean) return 'local:__default__';
  if (clean.startsWith('local:') || clean.startsWith('server:')) return clean;
  return `local:${clean}`;
}

function resolvePrefixTextsFromWorkState(
  baseSettings: EngineSettings,
  work?: SdModelWorkState
): { prefix: string; negativePrefix: string } {
  let prefix = (work?.promptPrefixText || '').trim();
  let negativePrefix = (work?.promptNegativePrefixText || '').trim();
  if (work?.promptPrefixId && work.promptPrefixId !== 'none') {
    const matchedPreset = (baseSettings.imgPromptPrefixPresets || []).find(
      (p) => p.id === work.promptPrefixId
    );
    if (!prefix && matchedPreset?.prefix?.trim()) {
      prefix = matchedPreset.prefix.trim();
    }
    if (!negativePrefix && matchedPreset?.negativePrefix?.trim()) {
      negativePrefix = matchedPreset.negativePrefix.trim();
    }
  }
  return { prefix, negativePrefix };
}

export interface GalleryRemixExecutionResolution {
  settings: EngineSettings;
  effectiveNegativePrompt: string;
  resolvedPrefix: string;
  resolvedNegativePrefix: string;
  appliedSavedWork: boolean;
}

/**
 * Builds isolated per-call EngineSettings for gallery variation / edited remix generation
 * so switching models in the gallery popup applies that model's saved settings and prefix
 * without leaking the previous model's settings or mutating global EngineSettings.
 */
export function resolveGalleryRemixExecutionSettings(
  baseSettings: EngineSettings,
  options: {
    isServerImage: boolean;
    selectedModelId?: string;
    selectedModelLabel?: string;
    targetWidth: number;
    targetHeight: number;
    seed: number;
    negativePrompt: string;
    localModelSwitchPatch?: Partial<EngineSettings>;
  }
): GalleryRemixExecutionResolution {
  const safeWidth = snapDimensionMultipleOf32(options.targetWidth, GALLERY_REMIX_MIN_DIM, 2048);
  const safeHeight = snapDimensionMultipleOf32(options.targetHeight, GALLERY_REMIX_MIN_DIM, 2048);
  const baseStudio = baseSettings.sdStudio;
  const perModel = baseStudio?.sdPerModelSettings || {};

  let merged: EngineSettings = { ...baseSettings };
  let appliedSavedWork = false;
  let resolvedPrefix = (baseSettings.imgPromptPrefix || '').trim();
  let resolvedNegativePrefix = (baseSettings.imgNegativePromptPrefix || '').trim();

  if (options.isServerImage) {
    const prevServerId = (baseSettings.pcServerSdModelId || '').trim();
    const nextServerId = (options.selectedModelId ?? prevServerId).trim();
    const isModelChanged = Boolean(nextServerId && nextServerId !== prevServerId);
    const targetKey = normalizeRemixPerModelKey(true, nextServerId);
    const savedWork =
      perModel[targetKey] ?? (!isModelChanged ? perModel['server:__default__'] : undefined);

    merged = {
      ...merged,
      pcServerSdModelId: nextServerId,
      pcServerSdModelLabel:
        (options.selectedModelLabel || '').trim() ||
        (isModelChanged ? nextServerId : baseSettings.pcServerSdModelLabel || nextServerId),
    };

    if (savedWork) {
      appliedSavedWork = true;
      const fromWork = resolvePrefixTextsFromWorkState(baseSettings, savedWork);
      resolvedPrefix = isModelChanged ? fromWork.prefix : resolvedPrefix || fromWork.prefix;
      resolvedNegativePrefix = isModelChanged
        ? fromWork.negativePrefix
        : resolvedNegativePrefix || fromWork.negativePrefix;
      merged = {
        ...merged,
        imgPromptPrefix: resolvedPrefix,
        imgNegativePromptPrefix: resolvedNegativePrefix,
        imgNegativePrompt:
          typeof savedWork.negativePrompt === 'string'
            ? savedWork.negativePrompt
            : merged.imgNegativePrompt,
        imgSteps: savedWork.steps,
        imgCfgScale: savedWork.cfgScale,
        imgDistilledCfg: savedWork.distilledCfg,
        imgSampler: savedWork.sampler,
        imgScheduler: savedWork.scheduler,
        imgDenoisingStrength: savedWork.denoisingStrength,
        activeLoras: Array.isArray(savedWork.loras)
          ? savedWork.loras.map((l) => ({ ...l }))
          : [],
        ...(baseStudio
          ? {
              sdStudio: {
                ...baseStudio,
                autoUpscale: savedWork.autoUpscale,
                autoUpscaleScale: savedWork.autoUpscaleScale,
                hiresFix: {
                  ...baseStudio.hiresFix,
                  ...savedWork.hiresFix,
                  steps: normalizeHiresFixStepsInput(savedWork.hiresFix?.steps),
                },
                generationOptions: {
                  ...baseStudio.generationOptions,
                  ...savedWork.generationOptions,
                },
                advancedSampling: {
                  ...baseStudio.advancedSampling,
                  ...savedWork.advancedSampling,
                },
                slg: { ...baseStudio.slg, ...savedWork.slg },
                controlNet: { ...baseStudio.controlNet, ...savedWork.controlNet },
                photoMaker: { ...baseStudio.photoMaker, ...savedWork.photoMaker },
                pulid: { ...baseStudio.pulid, ...savedWork.pulid },
                vaeTiling: { ...baseStudio.vaeTiling, ...savedWork.vaeTiling },
                stepCache: { ...baseStudio.stepCache, ...savedWork.stepCache },
              },
            }
          : {}),
      };
    } else if (isModelChanged) {
      resolvedPrefix = '';
      resolvedNegativePrefix = '';
      merged = {
        ...merged,
        imgPromptPrefix: '',
        imgNegativePromptPrefix: '',
        activeLoras: [],
        ...(baseStudio
          ? {
              sdStudio: {
                ...baseStudio,
                sdPerModelSettings: {
                  ...perModel,
                  [targetKey]: {
                    ...(perModel['server:__default__'] || ({} as SdModelWorkState)),
                    promptPrefixId: '',
                    promptPrefixText: '',
                    promptNegativePrefixText: '',
                    loras: [],
                  },
                },
              },
            }
          : {}),
      };
    }
  } else if (baseSettings.imageBackend === 'sd') {
    const models = baseStudio?.models || [];
    const prevLocalId = (baseStudio?.selectedModelId || '').trim();
    const nextLocalId = (options.selectedModelId ?? prevLocalId).trim();
    const isModelChanged = Boolean(nextLocalId && nextLocalId !== prevLocalId);
    const targetModel = models.find((m) => m.id === nextLocalId);
    const targetKey = normalizeRemixPerModelKey(false, nextLocalId);
    const savedWork =
      perModel[targetKey] ??
      (nextLocalId ? perModel[nextLocalId] : undefined) ??
      (!isModelChanged ? perModel['local:__default__'] : undefined);

    if (options.localModelSwitchPatch) {
      merged = {
        ...merged,
        ...options.localModelSwitchPatch,
        ...(options.localModelSwitchPatch.sdStudio
          ? { sdStudio: options.localModelSwitchPatch.sdStudio }
          : {}),
      };
    } else if (targetModel && baseStudio) {
      merged = {
        ...merged,
        sdModelName: targetModel.name,
        sdStudio: {
          ...baseStudio,
          selectedModelId: targetModel.id,
        },
      };
    }

    if (savedWork) {
      appliedSavedWork = true;
      const fromWork = resolvePrefixTextsFromWorkState(baseSettings, savedWork);
      resolvedPrefix = isModelChanged
        ? fromWork.prefix
        : (merged.imgPromptPrefix || '').trim() || fromWork.prefix;
      resolvedNegativePrefix = isModelChanged
        ? fromWork.negativePrefix
        : (merged.imgNegativePromptPrefix || '').trim() || fromWork.negativePrefix;
      const curStudio = merged.sdStudio || baseStudio;
      merged = {
        ...merged,
        imgPromptPrefix: resolvedPrefix,
        imgNegativePromptPrefix: resolvedNegativePrefix,
        imgNegativePrompt:
          typeof savedWork.negativePrompt === 'string'
            ? savedWork.negativePrompt
            : merged.imgNegativePrompt,
        imgSteps: savedWork.steps,
        imgCfgScale: savedWork.cfgScale,
        imgDistilledCfg: savedWork.distilledCfg,
        imgSampler: savedWork.sampler,
        imgScheduler: savedWork.scheduler,
        imgDenoisingStrength: savedWork.denoisingStrength,
        activeLoras: Array.isArray(savedWork.loras)
          ? savedWork.loras.map((l) => ({ ...l }))
          : [],
        ...(curStudio
          ? {
              sdStudio: {
                ...curStudio,
                ...(nextLocalId ? { selectedModelId: nextLocalId } : {}),
                autoUpscale: savedWork.autoUpscale,
                autoUpscaleScale: savedWork.autoUpscaleScale,
                hiresFix: {
                  ...curStudio.hiresFix,
                  ...savedWork.hiresFix,
                  steps: normalizeHiresFixStepsInput(savedWork.hiresFix?.steps),
                },
                generationOptions: {
                  ...curStudio.generationOptions,
                  ...savedWork.generationOptions,
                },
                advancedSampling: {
                  ...curStudio.advancedSampling,
                  ...savedWork.advancedSampling,
                },
                slg: { ...curStudio.slg, ...savedWork.slg },
                controlNet: { ...curStudio.controlNet, ...savedWork.controlNet },
                photoMaker: { ...curStudio.photoMaker, ...savedWork.photoMaker },
                pulid: { ...curStudio.pulid, ...savedWork.pulid },
                vaeTiling: { ...curStudio.vaeTiling, ...savedWork.vaeTiling },
                stepCache: { ...curStudio.stepCache, ...savedWork.stepCache },
              },
            }
          : {}),
      };
    } else if (isModelChanged) {
      resolvedPrefix = (options.localModelSwitchPatch?.imgPromptPrefix || '').trim();
      resolvedNegativePrefix = (
        options.localModelSwitchPatch?.imgNegativePromptPrefix || ''
      ).trim();
      merged = {
        ...merged,
        imgPromptPrefix: resolvedPrefix,
        imgNegativePromptPrefix: resolvedNegativePrefix,
        activeLoras: options.localModelSwitchPatch?.activeLoras || [],
      };
    }
  }

  const effectiveNegativePrompt = options.negativePrompt.trim()
    ? options.negativePrompt
    : (merged.imgNegativePrompt || '').trim();

  merged = {
    ...merged,
    imgWidth: safeWidth,
    imgHeight: safeHeight,
    imgSeed: options.seed,
    imgNegativePrompt: effectiveNegativePrompt,
    ...(effectiveNegativePrompt.trim() ? { comfyPreserveWorkflowNegative: false } : {}),
  };

  return {
    settings: merged,
    effectiveNegativePrompt,
    resolvedPrefix,
    resolvedNegativePrefix,
    appliedSavedWork,
  };
}

export const GALLERY_REMIX_MAX_ORIGINAL_AREA = 1048576;

export function snapDimensionMultipleOf32(
  value: number,
  minDim = GALLERY_REMIX_MIN_DIM,
  maxDim = 4096
): number {
  const safe = Number.isFinite(value) && value > 0 ? value : 1024;
  const snapped = Math.round(safe / 32) * 32;
  return Math.min(maxDim, Math.max(minDim, snapped));
}

export function snapDimensionMultipleOf64(
  value: number,
  minDim = 256,
  maxDim = 4096
): number {
  const safe = Number.isFinite(value) && value > 0 ? value : 1024;
  const snapped = Math.round(safe / 64) * 64;
  return Math.min(maxDim, Math.max(minDim, snapped));
}

export function normalizeRemixOriginalDimensions(
  sourceWidth?: number,
  sourceHeight?: number,
  fallbackWidth = 1024,
  fallbackHeight = 1024
): { width: number; height: number } {
  const safeFallbackW =
    typeof fallbackWidth === 'number' && Number.isFinite(fallbackWidth) && fallbackWidth > 0
      ? fallbackWidth
      : 1024;
  const safeFallbackH =
    typeof fallbackHeight === 'number' && Number.isFinite(fallbackHeight) && fallbackHeight > 0
      ? fallbackHeight
      : 1024;
  const rawW =
    typeof sourceWidth === 'number' && Number.isFinite(sourceWidth) && sourceWidth > 0
      ? sourceWidth
      : safeFallbackW;
  const rawH =
    typeof sourceHeight === 'number' && Number.isFinite(sourceHeight) && sourceHeight > 0
      ? sourceHeight
      : safeFallbackH;

  const area = rawW * rawH;
  if (area > GALLERY_REMIX_MAX_ORIGINAL_AREA) {
    const scale = Math.sqrt(GALLERY_REMIX_MAX_ORIGINAL_AREA / area);
    const idealW = rawW * scale;
    const idealH = rawH * scale;
    const targetRatio = rawW / rawH;
    const baseW = snapDimensionMultipleOf32(idealW, GALLERY_REMIX_MIN_DIM, 2048);
    const baseH = snapDimensionMultipleOf32(idealH, GALLERY_REMIX_MIN_DIM, 2048);
    const candidates: Array<{ width: number; height: number; relErr: number; area: number }> = [];
    const seen = new Set<string>();

    for (let dw = -3; dw <= 3; dw += 1) {
      const w = baseW + dw * 32;
      if (w < GALLERY_REMIX_MIN_DIM || w > 2048) continue;
      for (let dh = -3; dh <= 3; dh += 1) {
        const h = baseH + dh * 32;
        if (h < GALLERY_REMIX_MIN_DIM || h > 2048) continue;
        const candArea = w * h;
        if (candArea > GALLERY_REMIX_MAX_ORIGINAL_AREA) continue;
        const key = `${w}x${h}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const relErr = Math.abs(w / h - targetRatio) / targetRatio;
        candidates.push({ width: w, height: h, relErr, area: candArea });
      }
    }

    if (candidates.length > 0) {
      const idealShort = Math.min(idealW, idealH);
      const preferMin768 = idealShort >= 752;
      const pool = preferMin768
        ? (() => {
            const ge768 = candidates.filter((c) => Math.min(c.width, c.height) >= 768);
            return ge768.length > 0 ? ge768 : candidates;
          })()
        : candidates;

      pool.sort((a, b) => {
        const errDiff = a.relErr - b.relErr;
        if (Math.abs(errDiff) > 1e-6) return errDiff;
        return b.area - a.area;
      });
      return { width: pool[0].width, height: pool[0].height };
    }

    return {
      width: baseW,
      height: baseH,
    };
  }
  return {
    width: snapDimensionMultipleOf32(rawW, GALLERY_REMIX_MIN_DIM, 2048),
    height: snapDimensionMultipleOf32(rawH, GALLERY_REMIX_MIN_DIM, 2048),
  };
}

export function resolveRemixTargetDimensions(
  ratioId: GalleryRemixAspectRatioId,
  sourceWidth?: number,
  sourceHeight?: number,
  fallbackWidth = 1024,
  fallbackHeight = 1024
): { width: number; height: number } {
  const preset = GALLERY_REMIX_ASPECT_RATIOS.find((item) => item.id === ratioId);
  if (preset && typeof preset.width === 'number' && typeof preset.height === 'number') {
    return { width: preset.width, height: preset.height };
  }
  return normalizeRemixOriginalDimensions(sourceWidth, sourceHeight, fallbackWidth, fallbackHeight);
}

function nextRandomUnit(rng?: () => number): number {
  if (typeof rng === 'function') {
    const v = rng();
    if (Number.isFinite(v)) return Math.min(0.9999999999, Math.max(0, v));
  }
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0] / 4294967296;
  }
  return Math.random();
}

export function generateUniquePositiveSeed(
  excludedSeeds?: Iterable<number | null | undefined>,
  rng?: () => number
): number {
  const blocked = new Set<number>();
  if (excludedSeeds) {
    for (const s of excludedSeeds) {
      if (typeof s === 'number' && Number.isFinite(s) && s >= SD_SEED_MIN) {
        blocked.add(Math.floor(s));
      }
    }
  }
  const span = SD_SEED_MAX - SD_SEED_MIN + 1;
  let candidate = SD_SEED_MIN + Math.floor(nextRandomUnit(rng) * span);
  if (candidate < SD_SEED_MIN || candidate > SD_SEED_MAX) {
    candidate = SD_SEED_MIN;
  }
  let guard = 0;
  while (blocked.has(candidate) && guard < 16) {
    candidate = SD_SEED_MIN + Math.floor(nextRandomUnit(rng) * span);
    guard += 1;
  }
  while (blocked.has(candidate)) {
    candidate = candidate >= SD_SEED_MAX ? SD_SEED_MIN : candidate + 1;
  }
  return candidate;
}

export function resolveBatchIterationSeed(options: {
  baseSeed: number;
  batchIndex: number;
  explicitBatchSeeds?: readonly number[];
  usedSeeds: Set<number>;
  rng?: () => number;
}): number {
  const { baseSeed, batchIndex, explicitBatchSeeds, usedSeeds, rng } = options;
  const provided = explicitBatchSeeds?.[batchIndex];
  if (
    typeof provided === 'number' &&
    Number.isFinite(provided) &&
    provided >= SD_SEED_MIN &&
    provided <= SD_SEED_MAX
  ) {
    const floored = Math.floor(provided);
    if (!usedSeeds.has(floored)) {
      usedSeeds.add(floored);
      return floored;
    }
  }

  if (Number.isFinite(baseSeed) && baseSeed >= 0) {
    let candidate = Math.min(SD_SEED_MAX, Math.max(0, Math.floor(baseSeed) + batchIndex));
    while (usedSeeds.has(candidate)) {
      candidate = candidate >= SD_SEED_MAX ? SD_SEED_MIN : candidate + 1;
    }
    usedSeeds.add(candidate);
    return candidate;
  }

  const next = generateUniquePositiveSeed(usedSeeds, rng);
  usedSeeds.add(next);
  return next;
}

export function normalizeHiresFixScale(raw: unknown): 1.5 | 2 {
  const n = Number(raw);
  return n === 2 ? 2 : 1.5;
}

export function clampHiresFixDenoise(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0.35;
  const clamped = Math.min(0.65, Math.max(0.15, n));
  return Math.round(clamped * 100) / 100;
}

export function normalizeHiresFixStepsInput(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(100, Math.max(1, Math.round(n)));
}

export function resolveHiresFixSteps(configuredSteps: unknown, baseSteps: number): number {
  const normalized = normalizeHiresFixStepsInput(configuredSteps);
  if (normalized > 0) {
    return normalized;
  }
  const safeBase = Number.isFinite(baseSteps) && baseSteps > 0 ? Math.round(baseSteps) : 20;
  if (safeBase <= 8) {
    return Math.max(2, Math.ceil(safeBase * 0.5));
  }
  return Math.max(4, Math.round(safeBase * 0.5));
}

export function resolveHiresFixTargetDimensions(
  baseWidth: number,
  baseHeight: number,
  rawScale: unknown
): { width: number; height: number; scale: 1.5 | 2 } {
  const scale = normalizeHiresFixScale(rawScale);
  const safeW = Number.isFinite(baseWidth) && baseWidth > 0 ? baseWidth : 832;
  const safeH = Number.isFinite(baseHeight) && baseHeight > 0 ? baseHeight : 1216;
  return {
    width: snapDimensionMultipleOf64(safeW * scale, 64, 4096),
    height: snapDimensionMultipleOf64(safeH * scale, 64, 4096),
    scale,
  };
}

export interface HiresFixExecutionPlan {
  mode: 'off' | 'native_sd_server' | 'client_two_stage';
  targetWidth: number;
  targetHeight: number;
  scale: 1.5 | 2;
  denoise: number;
  steps: number;
}

export function resolveHiresFixExecutionPlan(options: {
  hiresFixEnabled: boolean;
  isServerTarget: boolean;
  imageBackend: string;
  selectedModelKind?: string;
  isMobileNodeTarget?: boolean;
  isExternalA1111?: boolean;
  baseWidth: number;
  baseHeight: number;
  baseSteps: number;
  rawScale?: unknown;
  rawDenoise?: unknown;
  rawSteps?: unknown;
}): HiresFixExecutionPlan {
  const targetDims = resolveHiresFixTargetDimensions(
    options.baseWidth,
    options.baseHeight,
    options.rawScale
  );
  const denoise = clampHiresFixDenoise(options.rawDenoise);
  const steps = resolveHiresFixSteps(options.rawSteps, options.baseSteps);

  if (!options.hiresFixEnabled) {
    return {
      mode: 'off',
      targetWidth: targetDims.width,
      targetHeight: targetDims.height,
      scale: targetDims.scale,
      denoise,
      steps,
    };
  }

  // Local sd-server and RONA PC Server (/api/sd/generate -> sd-server) natively execute
  // 2-stage Hires.fix in a single request; keep client 2-stage only for external A1111,
  // mobile node proxy, or non-sd backends.
  const isLocalNativeSdServer =
    !options.isServerTarget &&
    options.imageBackend === 'sd' &&
    options.selectedModelKind !== 'api' &&
    options.isExternalA1111 !== true;
  const isPcServerNativeSd =
    options.isServerTarget &&
    options.isMobileNodeTarget !== true &&
    options.isExternalA1111 !== true &&
    options.selectedModelKind !== 'api' &&
    (options.imageBackend === 'sd' ||
      options.imageBackend === 'server' ||
      options.imageBackend === 'custom_api');
  const supportsNativeSdServerHires = isLocalNativeSdServer || isPcServerNativeSd;

  return {
    mode: supportsNativeSdServerHires ? 'native_sd_server' : 'client_two_stage',
    targetWidth: targetDims.width,
    targetHeight: targetDims.height,
    scale: targetDims.scale,
    denoise,
    steps,
  };
}
