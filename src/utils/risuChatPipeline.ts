import { applyPresetSampling } from '@rona/core-codecs';
import type { LlmChatMessage } from '@rona/core-ai';
import type { EngineSettings, RisuPreset } from '../types/studio';

/**
 * Applies preset sampling overrides plus `maxContext` (mapped to `contextSize`)
 * without losing any existing user settings.
 */
export function applyPresetSamplingAndContext(
  settings: EngineSettings,
  preset?: RisuPreset | null
): EngineSettings {
  const base = applyPresetSampling(
    settings,
    (preset || undefined) as unknown as Parameters<typeof applyPresetSampling>[1]
  ) as EngineSettings;
  const maxContext = preset?.samplingOverrides?.maxContext;
  if (typeof maxContext === 'number' && Number.isFinite(maxContext) && maxContext >= 512) {
    return {
      ...base,
      contextSize: Math.round(maxContext),
    };
  }
  return base;
}

export interface PresetOrderAssemblyInput {
  preset?: RisuPreset | null;
  historyMessages: LlmChatMessage[];
  evalCbs: (raw: string, forStaticPrefix?: boolean) => string;
  charDescription?: string;
  personaBlock?: string;
  lorebookBlock?: string;
  memoryBlock?: string;
  globalNote?: string;
  jailbreakPrompt?: string;
  authorNote?: string;
  prefill?: string;
  baseStaticSystemPrompt: string;
  dynamicTurnContext?: string;
}

export interface PresetOrderAssemblyResult {
  hasExplicitChatOrder: boolean;
  systemPrompt: string;
  messages: LlmChatMessage[];
  prefillApplied: boolean;
}

function toChatRole(raw?: string): 'system' | 'user' | 'assistant' {
  const r = String(raw || 'system').trim().toLowerCase();
  if (r === 'user') return 'user';
  if (r === 'assistant' || r === 'char' || r === 'bot') return 'assistant';
  return 'system';
}

/**
 * Assembles LLM messages following RisuAI `promptTemplate` block ordering when the preset
 * defines an explicit `chat` marker block, or falls back cleanly to RONA's default layout
 * while preserving `globalNote`, `jailbreakPrompt`, and assistant `prefill`.
 */
export function assemblePresetOrderedMessages(
  input: PresetOrderAssemblyInput
): PresetOrderAssemblyResult {
  const blocks = (input.preset?.promptBlocks || []).filter((b) => b && b.enabled !== false);
  const chatMarkerIdx = blocks.findIndex((b) => String(b.type || '').trim().toLowerCase() === 'chat');
  const resolvedPrefill = (
    input.prefill ??
    input.preset?.prefill ??
    ''
  ).trim();
  const evaluatedPrefill = resolvedPrefill ? input.evalCbs(resolvedPrefill, false).trim() : '';

  if (chatMarkerIdx >= 0) {
    const preSystemParts: string[] = [];
    const preMessages: LlmChatMessage[] = [];
    const postMessages: LlmChatMessage[] = [];

    const resolveBlockText = (b: (typeof blocks)[number], isBeforeChat: boolean): string => {
      const t = String(b.type || 'plain').trim().toLowerCase();
      if (t === 'description') return input.evalCbs(b.content || input.charDescription || '', isBeforeChat).trim();
      if (t === 'persona') return input.evalCbs(b.content || input.personaBlock || '', isBeforeChat).trim();
      if (t === 'lorebook') return (input.lorebookBlock || input.evalCbs(b.content || '', false)).trim();
      if (t === 'memory') return (input.memoryBlock || input.evalCbs(b.content || '', false)).trim();
      if (t === 'globalnote') return input.evalCbs(b.content || input.globalNote || '', false).trim();
      if (t === 'jailbreak') return input.evalCbs(b.content || input.jailbreakPrompt || '', false).trim();
      if (t === 'authornote') return input.evalCbs(b.content || input.authorNote || '', false).trim();
      if (t === 'prefill') return input.evalCbs(b.content || resolvedPrefill, false).trim();
      return input.evalCbs(b.content || '', isBeforeChat).trim();
    };

    for (let i = 0; i < blocks.length; i += 1) {
      if (i === chatMarkerIdx) continue;
      const b = blocks[i];
      const isBefore = i < chatMarkerIdx;
      const t = String(b.type || 'plain').trim().toLowerCase();
      const text = resolveBlockText(b, isBefore);
      if (!text) continue;
      const role = t === 'prefill' ? 'assistant' : toChatRole(b.role);
      if (isBefore && role === 'system') {
        preSystemParts.push(text);
      } else if (isBefore) {
        preMessages.push({ role, content: text });
      } else {
        postMessages.push({ role, content: text });
      }
    }

    const messages: LlmChatMessage[] = [
      ...preMessages,
      ...input.historyMessages,
      ...postMessages,
    ];
    let prefillApplied = postMessages.some((m) => m.role === 'assistant');
    if (evaluatedPrefill && !blocks.some((b) => String(b.type || '').trim().toLowerCase() === 'prefill')) {
      messages.push({ role: 'assistant', content: evaluatedPrefill });
      prefillApplied = true;
    }

    if (input.dynamicTurnContext?.trim()) {
      preSystemParts.push(input.dynamicTurnContext.trim());
    }

    return {
      hasExplicitChatOrder: true,
      systemPrompt: preSystemParts.join('\n\n'),
      messages,
      prefillApplied,
    };
  }

  // Legacy / non-marker presets: preserve RONA static system prefix + history + jailbreak + prefill
  const jailbreakText = (input.jailbreakPrompt ?? input.preset?.jailbreakPrompt ?? '').trim();
  const evalJailbreak = jailbreakText ? input.evalCbs(jailbreakText, false).trim() : '';
  const systemParts = [input.baseStaticSystemPrompt];
  if (evalJailbreak && !input.baseStaticSystemPrompt.includes(evalJailbreak)) {
    systemParts.push(evalJailbreak);
  }
  const messages: LlmChatMessage[] = [...input.historyMessages];
  let prefillApplied = false;
  if (evaluatedPrefill) {
    messages.push({ role: 'assistant', content: evaluatedPrefill });
    prefillApplied = true;
  }

  return {
    hasExplicitChatOrder: false,
    systemPrompt: systemParts.filter(Boolean).join('\n\n'),
    messages,
    prefillApplied,
  };
}
