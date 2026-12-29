import type { EngineSettings } from '../types/studio';
import type { SecretSyncEntry } from './ronaSyncClient';
import {
  DEFAULT_EMBEDDING_ROUTING,
  DEFAULT_KOREAN_VOICE_ROUTING,
} from '../data/defaults.ts';

export function applyApiSecretsToSettings(
  prev: EngineSettings,
  entries: Record<string, SecretSyncEntry>
): EngineSettings {
  const pick = (key: string, cur: string | undefined): string => {
    const e = entries[key];
    if (!e) return cur || '';
    if (e.value && e.value.trim()) return e.value.trim();
    if (e.clearedAt && !e.value) return '';
    return cur || '';
  };

  const nextProviderKeys: Record<string, string> = { ...(prev.providerApiKeys || {}) };
  const nextSdModelKeys: Record<string, string> = {};
  for (const [k, e] of Object.entries(entries)) {
    if (k.startsWith('provider:')) {
      const pk = k.slice('provider:'.length);
      if (!pk) continue;
      if (e.value && e.value.trim()) nextProviderKeys[pk] = e.value.trim();
      else if (e.clearedAt && !e.value) delete nextProviderKeys[pk];
    } else if (k.startsWith('sdModel:')) {
      const mid = k.slice('sdModel:'.length);
      if (!mid) continue;
      if (e.value && e.value.trim()) nextSdModelKeys[mid] = e.value.trim();
      else if (e.clearedAt && !e.value) nextSdModelKeys[mid] = '';
    }
  }

  const nextElevenLabsKey = pick('elevenLabsApiKey', prev.voiceRouting?.elevenLabsApiKey);
  const nextEmbeddingKey = pick('embeddingCustomApiKey', prev.embeddingRouting?.customApiKey);
  const shouldWriteVoiceRouting = Boolean(
    prev.voiceRouting || nextElevenLabsKey || Object.prototype.hasOwnProperty.call(entries, 'elevenLabsApiKey')
  );
  const shouldWriteEmbeddingRouting = Boolean(
    prev.embeddingRouting ||
      nextEmbeddingKey ||
      Object.prototype.hasOwnProperty.call(entries, 'embeddingCustomApiKey')
  );

  return {
    ...prev,
    llmAccessToken: pick('llmAccessToken', prev.llmAccessToken),
    providerApiKeys: nextProviderKeys,
    hfToken: pick('hfToken', prev.hfToken),
    civitaiToken: pick('civitaiToken', prev.civitaiToken),
    sdAccessToken: pick('sdAccessToken', prev.sdAccessToken),
    imageAccessToken: pick('imageAccessToken', prev.imageAccessToken),
    novelAiAccessToken: pick('novelAiAccessToken', prev.novelAiAccessToken),
    customImageAccessToken: pick('customImageAccessToken', prev.customImageAccessToken),
    forgeAccessToken: pick('forgeAccessToken', prev.forgeAccessToken),
    comfyAccessToken: pick('comfyAccessToken', prev.comfyAccessToken),
    voiceRouting: shouldWriteVoiceRouting
      ? {
          ...DEFAULT_KOREAN_VOICE_ROUTING,
          ...(prev.voiceRouting || {}),
          elevenLabsApiKey: nextElevenLabsKey,
        }
      : prev.voiceRouting,
    embeddingRouting: shouldWriteEmbeddingRouting
      ? {
          ...DEFAULT_EMBEDDING_ROUTING,
          ...(prev.embeddingRouting || {}),
          customApiKey: nextEmbeddingKey,
        }
      : prev.embeddingRouting,
    sdStudio:
      prev.sdStudio && Object.keys(nextSdModelKeys).length > 0
        ? {
            ...prev.sdStudio,
            models: (prev.sdStudio.models || []).map((m) =>
              m.id in nextSdModelKeys ? { ...m, apiKey: nextSdModelKeys[m.id] } : m
            ),
          }
        : prev.sdStudio,
  };
}
