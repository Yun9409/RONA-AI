import '../adapters/bootstrapImageHub';
import { useSyncExternalStore } from 'react';
import {
  bindModelHubStoreCallbacks as coreBindModelHubStoreCallbacks,
  cancelActiveHubDownload as coreCancelActiveHubDownload,
  clearHubDownloadFeedback as coreClearHubDownloadFeedback,
  enqueueOrStartHubDownload as coreEnqueueOrStartHubDownload,
  getHubDownloadManagerSnapshot as coreGetHubDownloadManagerSnapshot,
  inferLoraBaseModelFromHints,
  isGatedAccessErrorMessage,
  isTrustedHuggingFaceAuthHost,
  normalizeLoraTriggerWords,
  reconcileHubDownloadsNow as coreReconcileHubDownloadsNow,
  resolveEffectiveHubItemTarget,
  resolveSdStudioSettings,
  saveLoraMetadata,
  stripModelFileExtension,
  subscribeHubDownloadManager as coreSubscribeHubDownloadManager,
  syncSdModelsRegistry,
  type HubDownloadItem,
  type HubDownloadManagerSnapshot as CoreHubDownloadManagerSnapshot,
  type HubRegistrationEvent,
  type HubTargetRole,
} from '@rona/core-image-hub';
import type { EngineSettings, LocalModel } from '../types/studio';
import { isNativeAndroidApp, KoraOnDevice } from './nativeBridge';
import {
  applyConvertedQ4PathToSdStudio,
  INITIAL_HUB_Q4_CONVERT_STATE,
  loadMobileHubAutoQ4Preference,
  loadPcHubAutoGgufPreference,
  loadPcHubDeleteSourcePreference,
  loadPcHubGgufGradePreference,
  resolveMobileHubAutoConvertWeightType,
  runMobileHubQ4ConversionJob,
  saveMobileHubAutoQ4Preference,
  savePcHubAutoGgufPreference,
  savePcHubDeleteSourcePreference,
  savePcHubGgufGradePreference,
  shouldTriggerMobileHubQ4Conversion,
  shouldTriggerPcHubGgufConversion,
  type HubQ4ConvertState,
  type MobileHubQ4ConvertJob,
} from './modelHubQ4Convert';
import {
  cancelPcServerModelDownload,
  cancelPcServerSdConvert,
  fetchPcServerModelDownloadStatus,
  fetchPcServerSdConvertStatus,
  hasPcServerConfigured,
  startPcServerModelDownload,
  startPcServerSdConvert,
  type PcModelDownloadJob,
  type PcSdConvertJob,
  type PcSdConvertWeightType,
} from './pcServerClient';
import { createVisibilityAwareInterval } from './visibilityPolling';

export * from '@rona/core-image-hub';
export {
  isMobileHubQ4ConvertibleFilePath,
  shouldTriggerMobileHubQ4Conversion,
  shouldTriggerPcHubGgufConversion,
  type HubQ4ConvertState,
  type MobileHubQ4ConvertJob,
} from './modelHubQ4Convert';

export interface HubDownloadManagerSnapshot extends CoreHubDownloadManagerSnapshot {
  q4Convert: HubQ4ConvertState;
  autoConvertQ4: boolean;
  canRetryQ4Convert: boolean;
  pcAutoConvertGguf: boolean;
  pcConvertWeightType: PcSdConvertWeightType;
  pcDeleteSourceAfterConvert: boolean;
  pcDownload: PcModelDownloadJob | null;
  pcConvert: PcSdConvertJob | null;
}

interface HubStoreBindings {
  getSettings: () => EngineSettings;
  getModels: () => LocalModel[];
  onAddLocalModel: (model: LocalModel) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onRegisteredToast?: (event: HubRegistrationEvent) => void;
}

type Q4ErrorOverride = { message: string; isGated: boolean; itemName?: string } | null;

let activeBindings: HubStoreBindings | null = null;
let autoConvertQ4Enabled = loadMobileHubAutoQ4Preference();
let q4ConvertState: HubQ4ConvertState = { ...INITIAL_HUB_Q4_CONVERT_STATE };
let q4NoticeOverride: string | null = null;
let q4ErrorOverride: Q4ErrorOverride = null;
let lastFailedQ4Job: MobileHubQ4ConvertJob | null = null;
const q4PendingQueue: MobileHubQ4ConvertJob[] = [];
let q4WorkerRunning = false;

// PC Server Download & GGUF Conversion live state
let pcAutoConvertGguf = loadPcHubAutoGgufPreference();
let pcConvertWeightType: PcSdConvertWeightType = loadPcHubGgufGradePreference();
let pcDeleteSourceAfterConvert = loadPcHubDeleteSourcePreference();
let pcDownloadState: PcModelDownloadJob | null = null;
let pcConvertState: PcSdConvertJob | null = null;
const PC_POLL_INTERVAL_MS = 1200;
let stopPcPollInterval: (() => void) | null = null;
let pcPollInFlight = false;
const handledPcDownloadIds = new Set<string>();
const handledPcConvertIds = new Set<string>();

const extraListeners = new Set<() => void>();
let lastCoreSnap: CoreHubDownloadManagerSnapshot | null = null;
let lastQ4Ref: HubQ4ConvertState | null = null;
let lastAutoQ4Ref: boolean | null = null;
let lastNoticeRef: string | null = null;
let lastErrorRef: Q4ErrorOverride = null;
let lastCanRetryRef: boolean | null = null;
let lastPcAutoRef: boolean | null = null;
let lastPcGradeRef: PcSdConvertWeightType | null = null;
let lastPcDelRef: boolean | null = null;
let lastPcDlRef: PcModelDownloadJob | null = null;
let lastPcConvRef: PcSdConvertJob | null = null;
let cachedMergedSnapshot: HubDownloadManagerSnapshot | null = null;

function notifyExtraListeners(): void {
  extraListeners.forEach((fn) => fn());
}

function updateQ4ConvertState(next: HubQ4ConvertState): void {
  q4ConvertState = next;
  notifyExtraListeners();
}

export function setMobileHubAutoQ4Enabled(enabled: boolean): void {
  autoConvertQ4Enabled = Boolean(enabled);
  saveMobileHubAutoQ4Preference(autoConvertQ4Enabled);
  notifyExtraListeners();
}

export function setPcHubAutoConvertEnabled(enabled: boolean): void {
  pcAutoConvertGguf = Boolean(enabled);
  savePcHubAutoGgufPreference(pcAutoConvertGguf);
  notifyExtraListeners();
}

export function setPcHubConvertWeightType(grade: PcSdConvertWeightType): void {
  pcConvertWeightType = grade;
  savePcHubGgufGradePreference(grade);
  notifyExtraListeners();
}

export function setPcHubDeleteSourceAfterConvert(enabled: boolean): void {
  pcDeleteSourceAfterConvert = Boolean(enabled);
  savePcHubDeleteSourcePreference(pcDeleteSourceAfterConvert);
  notifyExtraListeners();
}

export function clearMobileHubQ4Feedback(): void {
  q4NoticeOverride = null;
  q4ErrorOverride = null;
  if (!q4ConvertState.active) {
    q4ConvertState = { ...INITIAL_HUB_Q4_CONVERT_STATE };
  }
  if (pcDownloadState && pcDownloadState.status !== 'queued' && pcDownloadState.status !== 'downloading') {
    pcDownloadState = null;
  }
  if (pcConvertState && pcConvertState.status !== 'queued' && pcConvertState.status !== 'running') {
    pcConvertState = null;
  }
  notifyExtraListeners();
}

export function clearHubDownloadFeedback(): void {
  coreClearHubDownloadFeedback();
  clearMobileHubQ4Feedback();
}

function isPcDownloadActive(job: PcModelDownloadJob | null): boolean {
  return Boolean(job && (job.status === 'queued' || job.status === 'downloading'));
}

function isPcConvertActive(job: PcSdConvertJob | null): boolean {
  return Boolean(job && (job.status === 'queued' || job.status === 'running'));
}

function stopPcPollTimer(): void {
  if (stopPcPollInterval) {
    stopPcPollInterval();
    stopPcPollInterval = null;
  }
}

function mapTargetRoleToPcCategory(role: HubTargetRole): string {
  switch (role) {
    case 'sd_dit':
      return 'diffusion_models';
    case 'sd_checkpoint':
      return 'checkpoints';
    case 'sd_lora':
      return 'loras';
    case 'sd_vae':
      return 'vae';
    case 'sd_encoder':
    case 'mmproj':
      return 'text_encoders';
    case 'sd_upscaler':
      return 'upscalers';
    case 'llm':
    default:
      return 'llm';
  }
}

function inferProviderForDownloadUrl(
  url: string,
  fallbackSource?: HubDownloadItem['source']
): 'huggingface' | 'civitai' | '' {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === 'huggingface.co' || host.endsWith('.huggingface.co')) return 'huggingface';
    if (host === 'civitai.com' || host.endsWith('.civitai.com')) return 'civitai';
    if (isTrustedHuggingFaceAuthHost(url)) return 'huggingface';
    return '';
  } catch {
    if (fallbackSource === 'civitai') return 'civitai';
    if (fallbackSource === 'huggingface') return 'huggingface';
    return '';
  }
}

function handlePcDownloadTerminal(job: PcModelDownloadJob): void {
  if (handledPcDownloadIds.has(job.id)) return;
  handledPcDownloadIds.add(job.id);

  if (job.status === 'done') {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
    }
    if (job.convertJobId) {
      q4ErrorOverride = null;
      q4NoticeOverride = `다운로드 완료 — ${job.convertWeightType} GGUF 자동 변환을 시작했습니다.`;
    } else if (job.convertError) {
      q4ErrorOverride = {
        message: `다운로드는 완료되었으나 GGUF 자동 변환에 실패했습니다: ${job.convertError}`,
        isGated: false,
        itemName: job.displayName,
      };
      q4NoticeOverride = null;
    } else {
      if (activeBindings && job.savedModelId && (job.category === 'checkpoints' || job.category === 'diffusion_models')) {
        const cur = activeBindings.getSettings();
        if (!cur.pcServerSdModelId) {
          activeBindings.onUpdateSettings({
            pcServerSdModelId: job.savedModelId,
            pcServerSdModelLabel: job.displayName,
          });
        }
      }
      q4ErrorOverride = null;
      q4NoticeOverride = `PC 모델 다운로드 및 등록 완료: ${job.displayName} (${job.fileName})`;
      activeBindings?.onRegisteredToast?.({
        id: `pc-dl-${job.id}`,
        role:
          job.category === 'diffusion_models'
            ? 'sd_dit'
            : job.category === 'checkpoints'
              ? 'sd_checkpoint'
              : job.category === 'loras'
                ? 'sd_lora'
                : job.category === 'vae'
                  ? 'sd_vae'
                  : job.category === 'upscalers'
                    ? 'sd_upscaler'
                    : job.category === 'text_encoders'
                      ? 'sd_encoder'
                      : 'llm',
        displayName: job.displayName,
        fileName: job.fileName,
        filePath: job.savedRelativePath || job.fileName,
        badge: 'PC 모델',
        createdAt: Date.now(),
      });
    }
  } else if (job.status === 'cancelled') {
    q4ErrorOverride = null;
    q4NoticeOverride = 'PC 모델 다운로드가 취소되었으며 임시 파일을 정리했습니다.';
  } else if (job.status === 'error') {
    const msg = job.error || 'PC 모델 다운로드 중 오류가 발생했습니다.';
    const gated = isGatedAccessErrorMessage(msg, job.httpStatus);
    q4NoticeOverride = null;
    q4ErrorOverride = {
      message: gated
        ? '접근 토큰이 필요한 모델입니다. 설정에서 토큰을 입력하거나 라이선스 동의를 확인해 주세요.'
        : msg,
      isGated: gated,
      itemName: job.displayName,
    };
  }
}

function handlePcConvertTerminal(job: PcSdConvertJob): void {
  if (handledPcConvertIds.has(job.id)) return;
  handledPcConvertIds.add(job.id);

  if (job.status === 'done') {
    if (activeBindings && job.outputModelId) {
      const cur = activeBindings.getSettings();
      const shouldSelect =
        !cur.pcServerSdModelId ||
        cur.pcServerSdModelId === job.sourceModelId ||
        job.sourceDeleted;
      if (shouldSelect) {
        activeBindings.onUpdateSettings({
          pcServerSdModelId: job.outputModelId,
          pcServerSdModelLabel: job.outputDisplayName || job.outputFileName,
        });
      }
      activeBindings.onRegisteredToast?.({
        id: `pc-conv-${job.id}`,
        role: job.sourceCategory === 'diffusion_models' ? 'sd_dit' : 'sd_checkpoint',
        displayName: job.outputDisplayName || job.sourceDisplayName,
        fileName: job.outputFileName,
        filePath: job.outputRelativePath || job.outputFileName,
        badge: `PC · ${job.weightType} GGUF`,
        createdAt: Date.now(),
      });
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
    }
    q4ErrorOverride = null;
    q4NoticeOverride = `GGUF(${job.weightType}) 변환 완료: ${job.outputFileName}${
      job.sourceDeleted ? ' (원본 정리됨)' : ''
    }`;
  } else if (job.status === 'cancelled') {
    q4ErrorOverride = null;
    q4NoticeOverride = 'GGUF 양자화 변환을 취소하고 임시 파일을 정리했습니다.';
  } else if (job.status === 'error') {
    q4NoticeOverride = null;
    q4ErrorOverride = {
      message: `GGUF 변환 실패 (${job.sourceFileName}): ${job.error || '알 수 없는 오류가 발생했습니다.'}`,
      isGated: false,
      itemName: job.sourceDisplayName,
    };
  }
}

let pcPollConsecutiveFailures = 0;
const PC_POLL_MAX_CONSECUTIVE_FAILURES = 6;

async function pollPcJobsOnce(): Promise<void> {
  if (isNativeAndroidApp() || !activeBindings || pcPollInFlight) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  const settings = activeBindings.getSettings();
  if (!hasPcServerConfigured(settings)) {
    pcPollConsecutiveFailures = 0;
    stopPcPollTimer();
    return;
  }
  pcPollInFlight = true;
  try {
    const [dlRes, convRes] = await Promise.all([
      fetchPcServerModelDownloadStatus(settings).catch(() => null),
      fetchPcServerSdConvertStatus(settings, pcConvertState?.id || undefined).catch(() => null),
    ]);

    if (!dlRes?.ok && !convRes?.ok) {
      pcPollConsecutiveFailures += 1;
      if (pcPollConsecutiveFailures >= PC_POLL_MAX_CONSECUTIVE_FAILURES) {
        pcPollConsecutiveFailures = 0;
        stopPcPollTimer();
      }
      return;
    }
    pcPollConsecutiveFailures = 0;

    let changed = false;

    if (dlRes?.ok) {
      const nextDl = dlRes.active || (pcDownloadState && dlRes.latest?.id === pcDownloadState.id ? dlRes.latest : null);
      if (nextDl) {
        pcDownloadState = nextDl;
        changed = true;
        if (!isPcDownloadActive(nextDl)) {
          handlePcDownloadTerminal(nextDl);
        }
      }
      if (dlRes.convert && (!pcConvertState || pcConvertState.id === dlRes.convert.id || isPcConvertActive(dlRes.convert))) {
        pcConvertState = dlRes.convert;
        changed = true;
        if (!isPcConvertActive(dlRes.convert)) {
          handlePcConvertTerminal(dlRes.convert);
        }
      }
    }

    if (convRes?.ok) {
      const candidate =
        convRes.active ||
        (pcConvertState && convRes.job?.id === pcConvertState.id ? convRes.job : null) ||
        (pcConvertState && convRes.latest?.id === pcConvertState.id ? convRes.latest : null);
      if (candidate) {
        pcConvertState = candidate;
        changed = true;
        if (!isPcConvertActive(candidate)) {
          handlePcConvertTerminal(candidate);
        }
      }
    }

    if (changed) notifyExtraListeners();

    if (!isPcDownloadActive(pcDownloadState) && !isPcConvertActive(pcConvertState)) {
      stopPcPollTimer();
    }
  } finally {
    pcPollInFlight = false;
  }
}

function ensurePcPollTimerRunning(): void {
  if (stopPcPollInterval || isNativeAndroidApp()) return;
  pcPollConsecutiveFailures = 0;
  stopPcPollInterval = createVisibilityAwareInterval(
    () => {
      void pollPcJobsOnce();
    },
    PC_POLL_INTERVAL_MS,
    { runOnResume: true }
  );
}

export async function startPcServerManualSdConversion(opts: {
  modelId: string;
  weightType: PcSdConvertWeightType;
  deleteSource: boolean;
  overwrite?: boolean;
}): Promise<{ ok: boolean; job?: PcSdConvertJob; error?: string }> {
  if (!activeBindings) {
    return { ok: false, error: '모델 허브 연결이 준비되지 않았습니다.' };
  }
  const settings = activeBindings.getSettings();
  if (!hasPcServerConfigured(settings)) {
    return { ok: false, error: 'PC 서버가 연결되어 있지 않습니다.' };
  }
  q4ErrorOverride = null;
  q4NoticeOverride = null;
  try {
    const res = await startPcServerSdConvert(settings, {
      modelId: opts.modelId,
      weightType: opts.weightType,
      deleteSource: opts.deleteSource,
      overwrite: opts.overwrite,
    });
    pcConvertState = res.job;
    notifyExtraListeners();
    ensurePcPollTimerRunning();
    void pollPcJobsOnce();
    return { ok: true, job: res.job };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'GGUF 양자화 변환을 시작하지 못했습니다.';
    q4ErrorOverride = { message: msg, isGated: false };
    notifyExtraListeners();
    return { ok: false, error: msg };
  }
}

export async function cancelPcServerSdConversion(): Promise<void> {
  if (!activeBindings) return;
  const settings = activeBindings.getSettings();
  if (!hasPcServerConfigured(settings)) return;
  await cancelPcServerSdConvert(settings, pcConvertState?.id || undefined).catch(() => undefined);
  void pollPcJobsOnce();
}

export async function enqueueOrStartHubDownload(item: HubDownloadItem): Promise<void> {
  if (!isNativeAndroidApp() && activeBindings) {
    const settings = activeBindings.getSettings();
    if (hasPcServerConfigured(settings)) {
      q4ErrorOverride = null;
      q4NoticeOverride = null;
      const target = resolveEffectiveHubItemTarget(item);
      if (
        target.targetRole === 'sd_lora' &&
        ((item.trainedWords && item.trainedWords.length > 0) ||
          item.recommendedStrength !== undefined ||
          item.civitaiBaseModel ||
          item.baseModel ||
          item.sourceUrl)
      ) {
        const resolvedBase = inferLoraBaseModelFromHints({
          explicitBaseModel: item.civitaiBaseModel || item.baseModel,
          repoId: item.repoId,
          fileName: item.fileName,
        });
        saveLoraMetadata(
          {
            name:
              item.name && item.name !== item.fileName
                ? item.name
                : stripModelFileExtension(item.fileName),
            fileName: item.fileName,
          },
          {
            triggerWords: normalizeLoraTriggerWords(item.trainedWords),
            recommendedStrength: item.recommendedStrength,
            ...(resolvedBase ? { baseModel: resolvedBase } : {}),
            notes: item.modelDescriptionSummary,
            sourceUrl: item.sourceUrl,
          },
          { overwriteExisting: false }
        );
      }

      const effectiveUrl = item.downloadUrl;
      const provider = inferProviderForDownloadUrl(effectiveUrl, item.source);
      const authToken =
        provider === 'huggingface'
          ? isTrustedHuggingFaceAuthHost(effectiveUrl)
            ? (settings.hfToken || '').trim()
            : ''
          : provider === 'civitai'
            ? (settings.civitaiToken || '').trim()
            : '';

      const autoConvert = shouldTriggerPcHubGgufConversion({
        pcServerReady: true,
        role: target.targetRole,
        fileName: item.fileName,
        displayName: item.name,
        fp: item.civitaiFp,
        autoConvertEnabled: pcAutoConvertGguf,
      });

      try {
        const res = await startPcServerModelDownload(settings, {
          url: effectiveUrl,
          fileName: item.fileName,
          displayName: item.name && item.name !== item.fileName ? item.name : stripModelFileExtension(item.fileName),
          category: mapTargetRoleToPcCategory(target.targetRole),
          authToken,
          authProvider: provider,
          autoConvertGguf: autoConvert,
          convertWeightType: pcConvertWeightType,
          deleteSourceAfterConvert: pcDeleteSourceAfterConvert,
        });
        pcDownloadState = res.job;
        notifyExtraListeners();
        ensurePcPollTimerRunning();
        void pollPcJobsOnce();
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'PC 모델 다운로드를 시작하지 못했습니다.';
        q4ErrorOverride = {
          message: msg,
          isGated: isGatedAccessErrorMessage(msg),
          itemName: item.name,
        };
        notifyExtraListeners();
        return;
      }
    }
  }
  await coreEnqueueOrStartHubDownload(item);
}

export async function cancelActiveHubDownload(alsoClearQueue = false): Promise<void> {
  if (!isNativeAndroidApp() && activeBindings && isPcDownloadActive(pcDownloadState)) {
    const settings = activeBindings.getSettings();
    if (hasPcServerConfigured(settings)) {
      await cancelPcServerModelDownload(settings).catch(() => undefined);
      void pollPcJobsOnce();
      return;
    }
  }
  await coreCancelActiveHubDownload(alsoClearQueue);
}

export async function reconcileHubDownloadsNow(): Promise<void> {
  await coreReconcileHubDownloadsNow();
  if (!isNativeAndroidApp() && activeBindings && hasPcServerConfigured(activeBindings.getSettings())) {
    await pollPcJobsOnce();
    if (isPcDownloadActive(pcDownloadState) || isPcConvertActive(pcConvertState)) {
      ensurePcPollTimerRunning();
    }
  }
}

async function drainQ4ConversionQueue(): Promise<void> {
  if (q4WorkerRunning) return;
  q4WorkerRunning = true;
  try {
    while (q4PendingQueue.length > 0) {
      const job = q4PendingQueue.shift()!;
      const res = await runMobileHubQ4ConversionJob(
        {
          getEngineStatus: (opts) => KoraOnDevice.getEngineStatus(opts),
          convertSdModel: (opts) => KoraOnDevice.convertSdModel(opts),
          addProgressListener:
            typeof KoraOnDevice.addListener === 'function'
              ? (cb) => KoraOnDevice.addListener!('sdModelConvertProgress', cb)
              : undefined,
          onStateChange: (st) => {
            updateQ4ConvertState({ ...st, pendingCount: q4PendingQueue.length });
          },
          onConverted: (doneJob, convRes) => {
            lastFailedQ4Job = null;
            const outPath = convRes.outputPath;
            const outFileName = outPath.split(/[\\/]/).pop() || doneJob.fileName;
            const appliedWeightType =
              (convRes.weightType || '').trim() ||
              doneJob.preferredWeightType ||
              resolveMobileHubAutoConvertWeightType({
                fileName: doneJob.fileName,
                displayName: doneJob.displayName,
                inputPath: doneJob.inputPath,
              });
            const gradeLabel = appliedWeightType.toUpperCase();
            if (activeBindings) {
              const curSettings = activeBindings.getSettings();
              const studio = resolveSdStudioSettings(curSettings.sdStudio);
              const applied = applyConvertedQ4PathToSdStudio(studio, {
                sdModelId: doneJob.sdModelId,
                inputPath: doneJob.inputPath,
                outputPath: outPath,
                weightType: appliedWeightType,
                currentSdModelName: curSettings.sdModelName,
              });
              if (applied.updatedModel) {
                activeBindings.onUpdateSettings({
                  ...(applied.nextSdModelName ? { sdModelName: applied.nextSdModelName } : {}),
                  sdStudio: applied.nextStudio,
                });
                syncSdModelsRegistry(applied.nextStudio.models, curSettings.activeLoras || []);
              }
              activeBindings.onRegisteredToast?.({
                id: `q4-${Date.now()}`,
                role: doneJob.role,
                displayName: doneJob.displayName,
                fileName: outFileName,
                filePath: outPath,
                badge:
                  doneJob.role === 'sd_dit'
                    ? `DiT · ${gradeLabel} GGUF`
                    : `Checkpoint · ${gradeLabel} GGUF`,
                sdModelId: doneJob.sdModelId,
                createdAt: Date.now(),
              });
            }
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
            }
            q4ErrorOverride = null;
            q4NoticeOverride = `${gradeLabel} GGUF 변환·등록 완료: ${doneJob.displayName} (${outFileName})`;
            notifyExtraListeners();
          },
          onError: (failedJob, message) => {
            lastFailedQ4Job = failedJob;
            const failedGradeLabel = resolveMobileHubAutoConvertWeightType({
              fileName: failedJob.fileName,
              displayName: failedJob.displayName,
              inputPath: failedJob.inputPath,
            }).toUpperCase();
            q4NoticeOverride = null;
            q4ErrorOverride = {
              message: `${failedGradeLabel} GGUF 변환 실패 (${failedJob.fileName}): ${message}`,
              isGated: false,
              itemName: failedJob.displayName,
            };
            notifyExtraListeners();
          },
        },
        job,
        q4PendingQueue.length
      );
      if (!res.ok) {
        // Error state already surfaced; continue processing any remaining queued conversions
      }
    }
  } finally {
    q4WorkerRunning = false;
  }
}

export function enqueueMobileHubQ4Conversion(job: MobileHubQ4ConvertJob): void {
  const normIn = job.inputPath.trim().toLowerCase();
  if (!normIn) return;
  const alreadyActive =
    q4ConvertState.active && q4ConvertState.inputPath.trim().toLowerCase() === normIn;
  const alreadyQueued = q4PendingQueue.some(
    (q) => q.inputPath.trim().toLowerCase() === normIn
  );
  if (alreadyActive || alreadyQueued) return;
  q4PendingQueue.push(job);
  if (q4ConvertState.active) {
    updateQ4ConvertState({ ...q4ConvertState, pendingCount: q4PendingQueue.length });
  }
  void drainQ4ConversionQueue();
}

export function retryLastMobileHubQ4Conversion(): boolean {
  if (!lastFailedQ4Job || q4ConvertState.active) return false;
  const job = lastFailedQ4Job;
  q4ErrorOverride = null;
  q4NoticeOverride = null;
  enqueueMobileHubQ4Conversion(job);
  return true;
}

export function getHubDownloadManagerSnapshot(): HubDownloadManagerSnapshot {
  const coreSnap = coreGetHubDownloadManagerSnapshot();
  const canRetry = Boolean(lastFailedQ4Job && !q4ConvertState.active);
  if (
    cachedMergedSnapshot &&
    coreSnap === lastCoreSnap &&
    q4ConvertState === lastQ4Ref &&
    autoConvertQ4Enabled === lastAutoQ4Ref &&
    q4NoticeOverride === lastNoticeRef &&
    q4ErrorOverride === lastErrorRef &&
    canRetry === lastCanRetryRef &&
    pcAutoConvertGguf === lastPcAutoRef &&
    pcConvertWeightType === lastPcGradeRef &&
    pcDeleteSourceAfterConvert === lastPcDelRef &&
    pcDownloadState === lastPcDlRef &&
    pcConvertState === lastPcConvRef
  ) {
    return cachedMergedSnapshot;
  }
  lastCoreSnap = coreSnap;
  lastQ4Ref = q4ConvertState;
  lastAutoQ4Ref = autoConvertQ4Enabled;
  lastNoticeRef = q4NoticeOverride;
  lastErrorRef = q4ErrorOverride;
  lastCanRetryRef = canRetry;
  lastPcAutoRef = pcAutoConvertGguf;
  lastPcGradeRef = pcConvertWeightType;
  lastPcDelRef = pcDeleteSourceAfterConvert;
  lastPcDlRef = pcDownloadState;
  lastPcConvRef = pcConvertState;
  cachedMergedSnapshot = {
    ...coreSnap,
    notice: q4NoticeOverride || coreSnap.notice,
    error: q4ErrorOverride || coreSnap.error,
    q4Convert: q4ConvertState,
    autoConvertQ4: autoConvertQ4Enabled,
    canRetryQ4Convert: canRetry,
    pcAutoConvertGguf,
    pcConvertWeightType,
    pcDeleteSourceAfterConvert,
    pcDownload: pcDownloadState,
    pcConvert: pcConvertState,
  };
  return cachedMergedSnapshot;
}

export function subscribeHubDownloadManager(listener: () => void): () => void {
  const unsubCore = coreSubscribeHubDownloadManager(listener);
  extraListeners.add(listener);
  return () => {
    unsubCore();
    extraListeners.delete(listener);
  };
}

export function useHubDownloadManager(): HubDownloadManagerSnapshot {
  return useSyncExternalStore(
    subscribeHubDownloadManager,
    getHubDownloadManagerSnapshot,
    getHubDownloadManagerSnapshot
  );
}

export function bindModelHubStoreCallbacks(bindings: HubStoreBindings): () => void {
  activeBindings = bindings;
  const unbindCore = coreBindModelHubStoreCallbacks({
    ...bindings,
    onRegisteredToast: (ev) => {
      if (
        shouldTriggerMobileHubQ4Conversion({
          isNative: isNativeAndroidApp(),
          role: ev.role,
          filePath: ev.filePath,
          fileName: ev.fileName,
          displayName: ev.displayName,
          autoConvertQ4Enabled,
        })
      ) {
        const badgeIsQ8 = typeof ev.badge === 'string' && /q8_0/i.test(ev.badge);
        enqueueMobileHubQ4Conversion({
          role: ev.role,
          displayName: ev.displayName,
          fileName: ev.fileName,
          inputPath: ev.filePath,
          sdModelId: ev.sdModelId,
          ...(badgeIsQ8 ? { preferredWeightType: 'q8_0' as const } : {}),
        });
      }
      bindings.onRegisteredToast?.(ev);
    },
  });
  return () => {
    unbindCore();
    if (activeBindings === bindings) {
      activeBindings = null;
      stopPcPollTimer();
    }
  };
}
