export const SD_SEED_MIN = 1;
export const SD_SEED_MAX = 2147483647;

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
  { id: 'original', label: '원본 유지' },
  { id: '1:1', label: '1:1', width: 1024, height: 1024 },
  { id: '2:3', label: '2:3', width: 832, height: 1216 },
  { id: '3:2', label: '3:2', width: 1216, height: 832 },
  { id: '3:4', label: '3:4', width: 896, height: 1152 },
  { id: '4:3', label: '4:3', width: 1152, height: 896 },
  { id: '9:16', label: '9:16', width: 768, height: 1344 },
  { id: '16:9', label: '16:9', width: 1344, height: 768 },
] as const;

export function snapDimensionMultipleOf64(
  value: number,
  minDim = 256,
  maxDim = 4096
): number {
  const safe = Number.isFinite(value) && value > 0 ? value : 1024;
  const snapped = Math.round(safe / 64) * 64;
  return Math.min(maxDim, Math.max(minDim, snapped));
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
  const rawW =
    typeof sourceWidth === 'number' && Number.isFinite(sourceWidth) && sourceWidth > 0
      ? sourceWidth
      : fallbackWidth;
  const rawH =
    typeof sourceHeight === 'number' && Number.isFinite(sourceHeight) && sourceHeight > 0
      ? sourceHeight
      : fallbackHeight;
  return {
    width: snapDimensionMultipleOf64(rawW, 256, 2048),
    height: snapDimensionMultipleOf64(rawH, 256, 2048),
  };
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
