import {
  buildNormalizedRemoteSamplingPayload,
  normalizeMinP,
  normalizePenalty,
  normalizeRepetitionPenalty,
  normalizeTemperature,
  normalizeTopP,
} from '@rona/core-codecs';
import { configureCoreAiAdapters } from '@rona/core-ai';
import { getSelectedSdModelConfig, isExcludedImageModelPath } from '@rona/core-image-hub';
import {
  buildStartLlamaParams,
  getLocalLlmAuthPort,
  getLocalLlmAuthToken,
  isNativeAndroidApp,
  KoraOnDevice,
  setLocalLlmAuthToken,
} from '../utils/nativeBridge';

let aiCoreInitialized = false;

export function ensureAiCoreBootstrapped(): void {
  if (aiCoreInitialized) return;
  aiCoreInitialized = true;
  configureCoreAiAdapters({
    nativeBridge: {
      isNativeAndroidApp,
      KoraOnDevice,
      buildStartLlamaParams,
      getLocalLlmAuthPort,
      getLocalLlmAuthToken,
      setLocalLlmAuthToken,
    },
    presetUtils: {
      buildNormalizedRemoteSamplingPayload,
      normalizeMinP,
      normalizePenalty,
      normalizeRepetitionPenalty,
      normalizeTemperature,
      normalizeTopP,
    },
    sdHelpers: {
      getSelectedSdModelConfig,
      isExcludedImageModelPath,
    },
  });
}

ensureAiCoreBootstrapped();
