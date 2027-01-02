import { isPreQuantized8BitModelFile, type HubTargetRole } from '@rona/core-image-hub';
export { isPreQuantized8BitModelFile };
import type { SdModelConfig, SdStudioSettings } from '../types/studio';
import type { PcSdConvertWeightType } from './pcServerClient';
import type {
  ConvertSdModelParams,
  ConvertSdModelResult,
  OnDeviceEngineStatus,
  SdModelConvertProgressEvent,
} from './nativeBridge';

export const MOBILE_HUB_AUTO_Q4_STORAGE_KEY = 'kora_hub_mobile_auto_q4_0_v1';
export const PC_HUB_AUTO_GGUF_STORAGE_KEY = 'kora_hub_pc_auto_gguf_v1';
export const PC_HUB_GGUF_GRADE_STORAGE_KEY = 'kora_hub_pc_gguf_grade_v1';
export const PC_HUB_DELETE_SOURCE_STORAGE_KEY = 'kora_hub_pc_delete_source_v1';

const VALID_PC_GGUF_GRADES = new Set<PcSdConvertWeightType>(['q8_0', 'q6_K', 'q4_K_M', 'q4_0']);

export function loadPcHubAutoGgufPreference(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    const raw = localStorage.getItem(PC_HUB_AUTO_GGUF_STORAGE_KEY);
    if (raw === 'false' || raw === '0') return false;
    return true;
  } catch {
    return true;
  }
}

export function savePcHubAutoGgufPreference(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(PC_HUB_AUTO_GGUF_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

export function loadPcHubGgufGradePreference(): PcSdConvertWeightType {
  try {
    if (typeof localStorage === 'undefined') return 'q8_0';
    const raw = (localStorage.getItem(PC_HUB_GGUF_GRADE_STORAGE_KEY) || '').trim() as PcSdConvertWeightType;
    return VALID_PC_GGUF_GRADES.has(raw) ? raw : 'q8_0';
  } catch {
    return 'q8_0';
  }
}

export function savePcHubGgufGradePreference(grade: PcSdConvertWeightType): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const safe: PcSdConvertWeightType = VALID_PC_GGUF_GRADES.has(grade) ? grade : 'q8_0';
    localStorage.setItem(PC_HUB_GGUF_GRADE_STORAGE_KEY, safe);
  } catch {
    // Ignore storage quota errors
  }
}

export function loadPcHubDeleteSourcePreference(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem(PC_HUB_DELETE_SOURCE_STORAGE_KEY);
    return raw === 'true' || raw === '1';
  } catch {
    return false;
  }
}

export function savePcHubDeleteSourcePreference(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(PC_HUB_DELETE_SOURCE_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

export function shouldTriggerPcHubGgufConversion(params: {
  pcServerReady: boolean;
  role: HubTargetRole;
  fileName: string;
  displayName?: string;
  filePath?: string;
  fp?: string;
  autoConvertEnabled: boolean;
}): boolean {
  if (!params.pcServerReady || !params.autoConvertEnabled) return false;
  if (params.role !== 'sd_dit' && params.role !== 'sd_checkpoint') return false;
  if (!isMobileHubQ4ConvertibleFilePath(params.fileName)) return false;
  if (
    isPreQuantized8BitModelFile({
      fileName: params.fileName,
      displayName: params.displayName,
      filePath: params.filePath,
      fp: params.fp,
    })
  ) {
    return false;
  }
  return true;
}

export type MobileHubAutoConvertWeightType = 'q4_0' | 'q8_0';

export interface HubQ4ConvertState {
  active: boolean;
  status: 'idle' | 'converting' | 'completed' | 'error';
  fileName: string;
  displayName: string;
  inputPath: string;
  outputPath: string;
  weightType: MobileHubAutoConvertWeightType;
  progressLine: string;
  percent: number | null;
  error: string | null;
  pendingCount: number;
  startedAt: number | null;
}

export interface MobileHubQ4ConvertJob {
  role: HubTargetRole;
  displayName: string;
  fileName: string;
  inputPath: string;
  sdModelId?: string;
  preferredWeightType?: MobileHubAutoConvertWeightType;
}

export const INITIAL_HUB_Q4_CONVERT_STATE: HubQ4ConvertState = {
  active: false,
  status: 'idle',
  fileName: '',
  displayName: '',
  inputPath: '',
  outputPath: '',
  weightType: 'q4_0',
  progressLine: '',
  percent: null,
  error: null,
  pendingCount: 0,
  startedAt: null,
};

export function isMobileHubQ4ConvertibleFilePath(filePath?: string): boolean {
  const lower = String(filePath || '').trim().toLowerCase();
  if (!lower || lower.endsWith('.gguf')) return false;
  return /\.(safetensors|sft|ckpt|pt|pth|bin)$/i.test(lower);
}

export function isModelWeightFileName(fileName?: string): boolean {
  const lower = String(fileName || '').trim().toLowerCase();
  if (!lower) return false;
  return /\.(safetensors|sft|gguf|ckpt|pt|pth|bin)$/i.test(lower);
}

export function resolveCivitaiFileRuntimeBadge(params: {
  fileName?: string;
  fp?: string;
  runtimeTag?: string;
  isNative: boolean;
  targetRole?: HubTargetRole;
}): string | null {
  if (!isModelWeightFileName(params.fileName)) {
    return null;
  }
  const isMainImageModel =
    !params.targetRole || params.targetRole === 'sd_dit' || params.targetRole === 'sd_checkpoint';
  if (
    params.isNative &&
    isMainImageModel &&
    isPreQuantized8BitModelFile({ fileName: params.fileName, fp: params.fp })
  ) {
    return 'Q8_0 자동 변환';
  }
  return (params.runtimeTag || '').trim() || 'SD Vault';
}

/**
 * Selects the default mobile GGUF target grade for automatic Hub conversion.
 * Pre-quantized 8-bit (INT8/CONVROT8/FP8/MXFP8/E4M3/E5M2) source files default to `q8_0`
 * to prevent 4-bit double-quantization blur.
 */
export function resolveMobileHubAutoConvertWeightType(params: {
  fileName?: string;
  displayName?: string;
  inputPath?: string;
  fp?: string;
}): MobileHubAutoConvertWeightType {
  const isInt8OrFp8 = isPreQuantized8BitModelFile({
    fileName: params.fileName,
    displayName: params.displayName,
    filePath: params.inputPath,
    fp: params.fp,
  });
  return isInt8OrFp8 ? 'q8_0' : 'q4_0';
}

export function loadMobileHubAutoQ4Preference(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    const raw = localStorage.getItem(MOBILE_HUB_AUTO_Q4_STORAGE_KEY);
    if (raw === 'false' || raw === '0') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveMobileHubAutoQ4Preference(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(MOBILE_HUB_AUTO_Q4_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

export function shouldTriggerMobileHubQ4Conversion(params: {
  isNative: boolean;
  role: HubTargetRole;
  filePath: string;
  fileName?: string;
  displayName?: string;
  fp?: string;
  autoConvertQ4Enabled: boolean;
}): boolean {
  if (!params.isNative || !params.autoConvertQ4Enabled) return false;
  if (params.role !== 'sd_dit' && params.role !== 'sd_checkpoint') return false;
  if (!isMobileHubQ4ConvertibleFilePath(params.filePath)) return false;
  return true;
}

export function parseSdConvertProgressPercent(line?: string): number | null {
  const text = String(line || '').trim();
  if (!text) return null;
  const pctMatch = text.match(/(\d{1,3}(?:\.\d+)?)\s*%/);
  if (pctMatch) {
    const val = Math.round(Number(pctMatch[1]));
    if (Number.isFinite(val) && val >= 0 && val <= 100) return val;
  }
  const fracMatch = text.match(/\b(\d{1,5})\s*\/\s*(\d{1,5})\b/);
  if (fracMatch) {
    const cur = Number(fracMatch[1]);
    const total = Number(fracMatch[2]);
    if (Number.isFinite(cur) && Number.isFinite(total) && total > 0 && cur >= 0 && cur <= total) {
      return Math.min(100, Math.max(0, Math.round((cur * 100) / total)));
    }
  }
  return null;
}

export function applyConvertedQ4PathToSdStudio(
  studio: SdStudioSettings,
  params: {
    sdModelId?: string;
    inputPath: string;
    outputPath: string;
    weightType?: string;
    currentSdModelName?: string;
  }
): {
  nextStudio: SdStudioSettings;
  updatedModel: SdModelConfig | null;
  nextSdModelName?: string;
} {
  const normIn = params.inputPath.trim().toLowerCase();
  const outPath = params.outputPath.trim();
  const wt = (params.weightType || 'q4_0').trim() || 'q4_0';
  if (!outPath) {
    return { nextStudio: studio, updatedModel: null };
  }

  let updatedModel: SdModelConfig | null = null;
  const nextModels = (studio.models || []).map((m) => {
    const diffNorm = (m.diffusionModelPath || '').trim().toLowerCase();
    const ckptNorm = (m.checkpointPath || '').trim().toLowerCase();
    const matchesId = Boolean(params.sdModelId && m.id === params.sdModelId);
    const matchesDiff = Boolean(normIn && diffNorm && diffNorm === normIn);
    const matchesCkpt = Boolean(normIn && ckptNorm && ckptNorm === normIn);
    if (!matchesId && !matchesDiff && !matchesCkpt) return m;

    const useDiffField = m.kind === 'dit' || matchesDiff || Boolean(m.diffusionModelPath?.trim());
    const baseTags = (m.tags || []).filter((t) =>
      wt.toLowerCase() === 'q8_0' ? !/^q4/i.test(t.trim()) : true
    );
    const nextTags = Array.from(new Set([...baseTags, wt]));
    const nextModel: SdModelConfig = {
      ...m,
      ...(useDiffField ? { diffusionModelPath: outPath } : { checkpointPath: outPath }),
      weightType: wt,
      tags: nextTags,
      downloaded: true,
    };
    updatedModel = nextModel;
    return nextModel;
  });

  if (!updatedModel) {
    return { nextStudio: studio, updatedModel: null };
  }

  const resolvedModel: SdModelConfig = updatedModel;
  const curNameNorm = (params.currentSdModelName || '').trim().toLowerCase();
  const shouldUpdateSdModelName =
    studio.selectedModelId === resolvedModel.id || (Boolean(normIn) && curNameNorm === normIn);

  return {
    nextStudio: {
      ...studio,
      models: nextModels,
    },
    updatedModel: resolvedModel,
    ...(shouldUpdateSdModelName ? { nextSdModelName: outPath } : {}),
  };
}

export interface MobileHubQ4RunnerDeps {
  getEngineStatus: (opts?: { light?: boolean }) => Promise<Partial<OnDeviceEngineStatus> | null>;
  convertSdModel: (opts: ConvertSdModelParams) => Promise<ConvertSdModelResult>;
  addProgressListener?: (
    cb: (evt: SdModelConvertProgressEvent) => void
  ) => Promise<{ remove: () => Promise<void> }>;
  onStateChange: (state: HubQ4ConvertState) => void;
  onConverted: (job: MobileHubQ4ConvertJob, result: ConvertSdModelResult) => void;
  onError?: (job: MobileHubQ4ConvertJob, message: string) => void;
}

export async function runMobileHubQ4ConversionJob(
  deps: MobileHubQ4RunnerDeps,
  job: MobileHubQ4ConvertJob,
  pendingCount = 0
): Promise<{ ok: boolean; outputPath?: string; error?: string }> {
  const startedAt = Date.now();
  const targetWeightType =
    job.preferredWeightType ||
    resolveMobileHubAutoConvertWeightType({
      fileName: job.fileName,
      displayName: job.displayName,
      inputPath: job.inputPath,
    });
  let currentWeightType: MobileHubAutoConvertWeightType = targetWeightType;
  const getCurrentGradeLabel = () => currentWeightType.toUpperCase();
  const emit = (patch: Partial<HubQ4ConvertState>) => {
    deps.onStateChange({
      active: true,
      status: 'converting',
      fileName: job.fileName,
      displayName: job.displayName,
      inputPath: job.inputPath,
      outputPath: '',
      weightType: currentWeightType,
      progressLine: 'GGUF 변환 도구 확인 중...',
      percent: null,
      error: null,
      pendingCount,
      startedAt,
      ...patch,
    });
  };

  emit({});

  let listenerHandle: { remove: () => Promise<void> } | null = null;
  try {
    const engineStatus = await deps.getEngineStatus({ light: true }).catch(() => null);
    if (engineStatus && engineStatus.hasSdCliBinary === false) {
      throw new Error(
        `GGUF 변환 도구가 현재 앱에 없거나 실행할 수 없어 ${getCurrentGradeLabel()} 변환을 시작하지 못했습니다.`
      );
    }

    if (deps.addProgressListener) {
      const targetNorm = job.inputPath.trim().replace(/\\/g, '/').toLowerCase();
      const targetBase = targetNorm.split('/').pop() || '';
      listenerHandle = await deps
        .addProgressListener((evt) => {
          const evtPath = (evt.inputPath || '').trim().replace(/\\/g, '/').toLowerCase();
          const evtBase = evtPath ? evtPath.split('/').pop() || '' : '';
          if (
            evtPath &&
            targetNorm &&
            evtPath !== targetNorm &&
            (!targetBase || !evtBase || evtBase !== targetBase)
          ) {
            return;
          }
          const evtWeightLower = String(evt.weightType || '').trim().toLowerCase();
          if (evtWeightLower === 'q8_0' || evtWeightLower === 'q4_0') {
            currentWeightType = evtWeightLower;
          }
          const line = (evt.line || '').trim();
          const parsedPct =
            typeof evt.percent === 'number' && Number.isFinite(evt.percent)
              ? Math.min(100, Math.max(0, Math.round(evt.percent)))
              : parseSdConvertProgressPercent(line);
          emit({
            weightType: currentWeightType,
            progressLine: line || `${getCurrentGradeLabel()} GGUF 양자화 진행 중...`,
            ...(parsedPct !== null ? { percent: parsedPct } : {}),
          });
        })
        .catch(() => null);
    }

    emit({
      weightType: currentWeightType,
      progressLine: `${getCurrentGradeLabel()} GGUF 양자화 변환 시작: ${job.fileName}`,
      percent: 5,
    });

    const res = await deps.convertSdModel({
      modelPath: job.inputPath,
      weightType: targetWeightType,
    });

    if (!res?.ok || !res.outputPath) {
      const detail = (res?.logTail || '').trim();
      throw new Error(
        detail
          ? `${getCurrentGradeLabel()} GGUF 변환 결과를 확인하지 못했습니다: ${detail}`
          : `${getCurrentGradeLabel()} GGUF 변환 출력 파일 경로를 확인하지 못했습니다.`
      );
    }

    const resWeightLower = String(res.weightType || '').trim().toLowerCase();
    const resolvedWeightType: MobileHubAutoConvertWeightType =
      resWeightLower === 'q8_0' ? 'q8_0' : resWeightLower === 'q4_0' ? 'q4_0' : currentWeightType;
    const resolvedGradeLabel = resolvedWeightType.toUpperCase();

    deps.onConverted(job, res);
    deps.onStateChange({
      active: false,
      status: 'completed',
      fileName: res.outputPath.split(/[\\/]/).pop() || job.fileName,
      displayName: job.displayName,
      inputPath: job.inputPath,
      outputPath: res.outputPath,
      weightType: resolvedWeightType,
      progressLine: `${resolvedGradeLabel} GGUF 변환 완료: ${res.outputPath.split(/[\\/]/).pop() || res.outputPath}`,
      percent: 100,
      error: null,
      pendingCount,
      startedAt,
    });
    return { ok: true, outputPath: res.outputPath };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    const cleanMsg =
      rawMsg.trim() || `${getCurrentGradeLabel()} GGUF 변환 중 알 수 없는 오류가 발생했습니다.`;
    deps.onStateChange({
      active: false,
      status: 'error',
      fileName: job.fileName,
      displayName: job.displayName,
      inputPath: job.inputPath,
      outputPath: '',
      weightType: currentWeightType,
      progressLine: '',
      percent: null,
      error: cleanMsg,
      pendingCount,
      startedAt,
    });
    deps.onError?.(job, cleanMsg);
    return { ok: false, error: cleanMsg };
  } finally {
    if (listenerHandle) {
      await listenerHandle.remove().catch(() => undefined);
    }
  }
}
