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
import { runWithAuxiliaryRouting, sendLocalLlmChat } from '../utils/pcServerRouting.ts';
import {
  embedTextsUnified,
  isUnifiedSemanticEmbeddingUsable,
} from '../utils/unifiedEmbeddingRouter.ts';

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
      isSemanticEmbeddingUsable: (settings) => isUnifiedSemanticEmbeddingUsable(settings),
      embedTexts: async (texts, opts) => {
        const res = await embedTextsUnified(texts, {
          role: opts?.role,
          settings: opts?.settings,
          signal: opts?.signal,
        });
        return {
          vectors: res.vectors,
          provider: res.provider,
        };
      },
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
