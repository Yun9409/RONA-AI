import '../adapters/bootstrapImageHub';
import { useSyncExternalStore } from 'react';
import {
  bindModelHubStoreCallbacks as coreBindModelHubStoreCallbacks,
  clearHubDownloadFeedback as coreClearHubDownloadFeedback,
  getHubDownloadManagerSnapshot as coreGetHubDownloadManagerSnapshot,
  resolveSdStudioSettings,
  subscribeHubDownloadManager as coreSubscribeHubDownloadManager,
  syncSdModelsRegistry,
  type HubDownloadManagerSnapshot as CoreHubDownloadManagerSnapshot,
  type HubRegistrationEvent,
} from '@rona/core-image-hub';
import type { EngineSettings, LocalModel } from '../types/studio';
import { isNativeAndroidApp, KoraOnDevice } from './nativeBridge';
import {
  applyConvertedQ4PathToSdStudio,
  INITIAL_HUB_Q4_CONVERT_STATE,
  loadMobileHubAutoQ4Preference,
  runMobileHubQ4ConversionJob,
  saveMobileHubAutoQ4Preference,
  shouldTriggerMobileHubQ4Conversion,
  type HubQ4ConvertState,
  type MobileHubQ4ConvertJob,
} from './modelHubQ4Convert';

export * from '@rona/core-image-hub';
export {
  isMobileHubQ4ConvertibleFilePath,
  shouldTriggerMobileHubQ4Conversion,
  type HubQ4ConvertState,
  type MobileHubQ4ConvertJob,
} from './modelHubQ4Convert';

export interface HubDownloadManagerSnapshot extends CoreHubDownloadManagerSnapshot {
  q4Convert: HubQ4ConvertState;
  autoConvertQ4: boolean;
  canRetryQ4Convert: boolean;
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

const extraListeners = new Set<() => void>();
let lastCoreSnap: CoreHubDownloadManagerSnapshot | null = null;
let lastQ4Ref: HubQ4ConvertState | null = null;
let lastAutoQ4Ref: boolean | null = null;
let lastNoticeRef: string | null = null;
let lastErrorRef: Q4ErrorOverride = null;
let lastCanRetryRef: boolean | null = null;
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

export function clearMobileHubQ4Feedback(): void {
  q4NoticeOverride = null;
  q4ErrorOverride = null;
  if (!q4ConvertState.active) {
    q4ConvertState = { ...INITIAL_HUB_Q4_CONVERT_STATE };
  }
  notifyExtraListeners();
}

export function clearHubDownloadFeedback(): void {
  coreClearHubDownloadFeedback();
  clearMobileHubQ4Feedback();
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
            if (activeBindings) {
              const curSettings = activeBindings.getSettings();
              const studio = resolveSdStudioSettings(curSettings.sdStudio);
              const applied = applyConvertedQ4PathToSdStudio(studio, {
                sdModelId: doneJob.sdModelId,
                inputPath: doneJob.inputPath,
                outputPath: outPath,
                weightType: 'q4_0',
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
                badge: doneJob.role === 'sd_dit' ? 'DiT · Q4_0 GGUF' : 'Checkpoint · Q4_0 GGUF',
                sdModelId: doneJob.sdModelId,
                createdAt: Date.now(),
              });
            }
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('kora:sd-vault-updated'));
            }
            q4ErrorOverride = null;
            q4NoticeOverride = `Q4_0 GGUF 변환·등록 완료: ${doneJob.displayName} (${outFileName})`;
            notifyExtraListeners();
          },
          onError: (failedJob, message) => {
            lastFailedQ4Job = failedJob;
            q4NoticeOverride = null;
            q4ErrorOverride = {
              message: `Q4_0 GGUF 변환 실패 (${failedJob.fileName}): ${message}`,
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
    canRetry === lastCanRetryRef
  ) {
    return cachedMergedSnapshot;
  }
  lastCoreSnap = coreSnap;
  lastQ4Ref = q4ConvertState;
  lastAutoQ4Ref = autoConvertQ4Enabled;
  lastNoticeRef = q4NoticeOverride;
  lastErrorRef = q4ErrorOverride;
  lastCanRetryRef = canRetry;
  cachedMergedSnapshot = {
    ...coreSnap,
    notice: q4NoticeOverride || coreSnap.notice,
    error: q4ErrorOverride || coreSnap.error,
    q4Convert: q4ConvertState,
    autoConvertQ4: autoConvertQ4Enabled,
    canRetryQ4Convert: canRetry,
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
          autoConvertQ4Enabled,
        })
      ) {
        enqueueMobileHubQ4Conversion({
          role: ev.role,
          displayName: ev.displayName,
          fileName: ev.fileName,
          inputPath: ev.filePath,
          sdModelId: ev.sdModelId,
        });
      }
      bindings.onRegisteredToast?.(ev);
    },
  });
  return () => {
    unbindCore();
    if (activeBindings === bindings) {
      activeBindings = null;
    }
  };
}
