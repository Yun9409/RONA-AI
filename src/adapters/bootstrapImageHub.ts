import { boundedUnzipBytes } from '@rona/core-codecs';
import {
  buildHttpFallbackUrl,
  buildHttpsUpgradeUrl,
  dedicateResourcesForLocalImageGeneration,
  deriveChatCompletionsUrl,
  deriveModelsUrl,
  getActiveAiCoreRuntimeInfo,
  getNativeWebViewFetch,
  getWebProxyAuthHeaders,
  hasActiveLocalImageSlot,
  isImageDiffusionGgufFile,
  isLocalOrLanUrl,
  isLoopbackHttpUrl,
  isMmprojModelFile,
  isPlainHttpNetworkFailure,
  isPlainHttpToHttpsPortResponse,
  isPrivateOrLocalCleartextAllowed,
  isTlsProtocolMismatchError,
  normalizeUrl,
  parseExtraHeadersJson,
  recordHttpFallbackForOrigin,
  recordHttpsUpgradeForOrigin,
  resolveEffectiveHttpUrl,
  resolveMmprojPathForModel,
  sanitizeBearerToken,
} from '@rona/core-ai';
import {
  configureImageHubAdapters,
  detectComfyWorkflowControls,
} from '@rona/core-image-hub';
import {
  runWithImageBackendLifecycle,
  runWithLocalLlmLifecycle,
  sendLocalLlmChat,
  sendVisionLlmPrompt,
} from '../utils/pcServerRouting.ts';
import {
  getLocalSdAuthToken,
  isNativeAndroidApp,
  KoraOnDevice,
  setLocalSdAuthToken,
} from '../utils/nativeBridge.ts';
import { registerComfyWorkflowDetector } from './bootstrapCodecs.ts';

let imageHubInitialized = false;

export function ensureImageHubBootstrapped(): void {
  if (imageHubInitialized) return;
  imageHubInitialized = true;
  registerComfyWorkflowDetector((graph) => detectComfyWorkflowControls(graph as any));
  configureImageHubAdapters({
    native: {
      isNativeAndroidApp,
      KoraOnDevice,
      getLocalSdAuthToken,
      setLocalSdAuthToken,
    },
    http: {
      buildHttpFallbackUrl,
      buildHttpsUpgradeUrl,
      deriveChatCompletionsUrl,
      deriveModelsUrl,
      getNativeWebViewFetch,
      getWebProxyAuthHeaders,
      isLocalOrLanUrl,
      isLoopbackHttpUrl,
      isPlainHttpNetworkFailure,
      isPlainHttpToHttpsPortResponse,
      isPrivateOrLocalCleartextAllowed,
      isTlsProtocolMismatchError,
      normalizeUrl,
      parseExtraHeadersJson,
      recordHttpFallbackForOrigin,
      recordHttpsUpgradeForOrigin,
      resolveEffectiveHttpUrl: (rawUrl: string) => {
        const trimmed = (rawUrl || '').trim();
        if (trimmed.startsWith('/')) return trimmed;
        return resolveEffectiveHttpUrl(trimmed);
      },
      sanitizeBearerToken,
    },
    ai: {
      sendLocalLlmChat,
      sendVisionLlmPrompt,
      dedicateResourcesForLocalImageGeneration,
      hasActiveLocalImageSlot,
      runWithImageBackendLifecycle,
      runWithLocalLlmLifecycle,
      isImageDiffusionGgufFile,
      isMmprojModelFile,
      getActiveAiCoreRuntimeInfo,
      resolveMmprojPathForModel,
    },
    codecs: {
      boundedUnzipBytes,
    },
  });
}

ensureImageHubBootstrapped();
