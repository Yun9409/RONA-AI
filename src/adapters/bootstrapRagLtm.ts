import { applyPresetSampling, extractJsonFromLlm } from '@rona/core-codecs';
import {
  cosineSimilarity,
  embedWithMlKit,
  estimateTextTokens,
  getEffectiveContextSizeForRuntime,
  isMlKitFeatureUsable,
  summarizeWithMlKit,
} from '@rona/core-ai';
import { configureRagLtmAdapters } from '@rona/core-rag-ltm';
import { runWithAuxiliaryRouting, sendLocalLlmChat } from '../utils/pcServerRouting';

let ragLtmInitialized = false;

export function ensureRagLtmBootstrapped(): void {
  if (ragLtmInitialized) return;
  ragLtmInitialized = true;
  configureRagLtmAdapters({
    tokens: {
      estimateTextTokens,
      getEffectiveContextSizeForRuntime,
    },
    embedding: {
      isMlKitFeatureUsable,
      embedWithMlKit,
      cosineSimilarity,
    },
    llm: {
      sendLocalLlmChat,
      runWithAuxiliaryRouting,
      summarizeWithMlKit,
    },
    codecs: {
      applyPresetSampling,
      extractJsonFromLlm,
    },
  });
}

ensureRagLtmBootstrapped();
