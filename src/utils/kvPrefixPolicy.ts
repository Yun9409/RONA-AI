import { isLocalOrLanUrl } from '@rona/core-ai';
import type { EngineSettings } from '../types/studio';
import { isPcServerLlm } from './pcServerClient';

export interface KvAnchor {
  date: string;
  time: string;
}

export function isOnDeviceLocalRuntime(
  settings: Pick<EngineSettings, 'activeLlmRuntime'>
): boolean {
  return (
    settings.activeLlmRuntime === 'llama_native' ||
    settings.activeLlmRuntime === 'litert_native' ||
    settings.activeLlmRuntime === 'aicore'
  );
}

/**
 * Returns true when the active LLM runtime benefits from strict static-prefix KV caching:
 * - On-device native runtimes (llama.cpp, LiteRT-LM, AICore)
 * - RONA PC Server (BigMoeOnEdge CUDA / llama-server CUDA)
 * - Local / LAN / Tailscale (.ts.net) OpenAI-style endpoints
 */
export function isKvPrefixCachedRuntime(
  settings: Pick<EngineSettings, 'activeLlmRuntime' | 'pcServerLlmActive' | 'llmBaseUrl'>
): boolean {
  if (isOnDeviceLocalRuntime(settings)) return true;
  if (isPcServerLlm(settings)) return true;
  if (settings.activeLlmRuntime === 'api' && Boolean(settings.llmBaseUrl?.trim())) {
    return isLocalOrLanUrl(settings.llmBaseUrl);
  }
  return false;
}

export function stabilizeStaticPrefixMacros(
  raw: string,
  anchor: KvAnchor,
  enabled: boolean
): string {
  if (!enabled || !raw) return raw;
  return raw
    .replace(/\{\{\s*(?:time|isotime)\s*\}\}/gi, anchor.time)
    .replace(/\{\{\s*(?:date|isodate)\s*\}\}/gi, anchor.date)
    .replace(/\{\{\s*(?:lastmessageid|lastmessage|idle_duration)\s*\}\}/gi, '');
}

export function applyDynamicTurnContextForKvPrefix<
  T extends { role: string; content: string }
>(params: {
  isKvPrefixCached: boolean;
  customAgentPromptBlock?: string;
  staticSystemPrompt: string;
  dynamicTurnContext: string;
  apiMessages: T[];
}): { systemPromptForRun: string; apiMessages: T[] } {
  const {
    isKvPrefixCached,
    customAgentPromptBlock = '',
    staticSystemPrompt,
    dynamicTurnContext,
    apiMessages,
  } = params;
  const nextMessages = apiMessages.slice();
  let systemPromptForRun = [customAgentPromptBlock, staticSystemPrompt, dynamicTurnContext]
    .filter(Boolean)
    .join('\n\n');

  if (isKvPrefixCached && dynamicTurnContext) {
    let lastUserApiIdx = -1;
    for (let i = nextMessages.length - 1; i >= 0; i--) {
      if (nextMessages[i].role === 'user') {
        lastUserApiIdx = i;
        break;
      }
    }
    if (lastUserApiIdx >= 0) {
      systemPromptForRun = [customAgentPromptBlock, staticSystemPrompt]
        .filter(Boolean)
        .join('\n\n');
      nextMessages[lastUserApiIdx] = {
        ...nextMessages[lastUserApiIdx],
        content: `${dynamicTurnContext}\n\n${nextMessages[lastUserApiIdx].content}`,
      };
    }
  }
  return { systemPromptForRun, apiMessages: nextMessages };
}
