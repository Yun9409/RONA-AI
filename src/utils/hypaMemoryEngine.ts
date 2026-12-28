/**
 * HypaMemory (HypaV3-style) hybrid memory pipeline:
 * - Presets (summary prompt, interval, token budget, recent/similarity ratios, embedding mode, format)
 * - 3-tier hybrid selection: Pinned + Recent N + Semantic/Lexical Top-K within token budget
 * - Asynchronous post-reply auto summarization (battery-safe idle scheduling)
 * - Multi-scope bulk memory deletion planner (character / group_all / group_single / all + preservePinned)
 */

import { cosineSimilarity, estimateTextTokens } from '@rona/core-ai';
import type {
  ChatSession,
  EngineSettings,
  GroupChatSession,
  HypaEmbeddingMode,
  HypaInjectionFormat,
  HypaMemoryPreset,
  HypaSummaryModelRole,
  LtmMemoryNode,
  LtmSettings,
  RegexScript,
} from '../types/studio';
import { KOREAN_SUMMARY_PROSE_GUIDELINE } from './koreanProseGuidelines.ts';
import { summarizeTurnsWithLtmRouting, type LtmTurnInput } from './ltmEngine.ts';
import { embedTextsUnified } from './unifiedEmbeddingRouter.ts';
import { isExternalCloudApiLlm, sendLocalLlmChat } from './pcServerRouting.ts';
import { applyRisuModuleRegexScripts } from './risuModuleStore.ts';

/** 미수정 기본/시드 하이파 프리셋에 부여하는 고정 과거 타임스탬프 (LWW에서 항상 커스텀 프리셋 우선) */
export const DEFAULT_HYPA_PRESET_SEED_UPDATED_AT = '1970-01-01T00:00:00.000Z';

export const DEFAULT_HYPA_PRESETS: ReadonlyArray<HypaMemoryPreset> = [
  {
    id: 'hypa-balanced',
    name: '균형 요약',
    description: '최근 요약과 관련 과거 기억을 균형 있게 조합합니다.',
    summaryPrompt:
      '대화의 핵심 사건, 인물 간 감정·관계 변화, 약속, 중요한 사실만 간결하고 정확하게 한국어로 요약하세요.',
    summaryIntervalTurns: 6,
    maxInjectTokens: 1200,
    recentRatio: 0.45,
    similarityRatio: 0.55,
    embeddingMode: 'auto',
    injectionFormat: 'bracket',
    includePinnedFirst: true,
    updatedAt: DEFAULT_HYPA_PRESET_SEED_UPDATED_AT,
  },
  {
    id: 'hypa-story',
    name: '장편 서사',
    description: '긴 이야기에서 복선과 과거 사건 회상을 넓게 유지합니다.',
    summaryPrompt:
      '장편 소설의 연속성을 위해 장소·시간 흐름, 인물 성격/비밀, 복선, 감정선 변화를 빠짐없이 구조화해 요약하세요.',
    summaryIntervalTurns: 8,
    maxInjectTokens: 2000,
    recentRatio: 0.35,
    similarityRatio: 0.65,
    embeddingMode: 'auto',
    injectionFormat: 'xml',
    includePinnedFirst: true,
    updatedAt: DEFAULT_HYPA_PRESET_SEED_UPDATED_AT,
  },
  {
    id: 'hypa-battery',
    name: '배터리 절약',
    description: '키워드 유사도와 긴 요약 주기로 전력·비용 소모를 줄입니다.',
    summaryPrompt: '중요한 사실과 관계 변화만 2~3문장으로 아주 간결하게 요약하세요.',
    summaryIntervalTurns: 12,
    maxInjectTokens: 800,
    recentRatio: 0.55,
    similarityRatio: 0.45,
    embeddingMode: 'lexical',
    injectionFormat: 'markdown',
    includePinnedFirst: true,
    updatedAt: DEFAULT_HYPA_PRESET_SEED_UPDATED_AT,
  },
];

export function clampHypaPreset(raw: Partial<HypaMemoryPreset>, fallback?: HypaMemoryPreset): HypaMemoryPreset {
  const base = fallback || DEFAULT_HYPA_PRESETS[0];
  const interval = Math.max(
    2,
    Math.min(40, Math.round(Number(raw.summaryIntervalTurns ?? base.summaryIntervalTurns) || 6))
  );
  const maxTokens = Math.max(
    200,
    Math.min(16000, Math.round(Number(raw.maxInjectTokens ?? base.maxInjectTokens) || 1200))
  );
  let recentRatio = Number(raw.recentRatio ?? base.recentRatio);
  let similarityRatio = Number(raw.similarityRatio ?? base.similarityRatio);
  let randomRatio = Number(raw.randomRatio ?? base.randomRatio ?? 0);
  if (!Number.isFinite(recentRatio)) recentRatio = base.recentRatio;
  if (!Number.isFinite(similarityRatio)) similarityRatio = base.similarityRatio;
  if (!Number.isFinite(randomRatio)) randomRatio = 0;
  recentRatio = Math.max(0, Math.min(1, recentRatio));
  similarityRatio = Math.max(0, Math.min(1, similarityRatio));
  randomRatio = Math.max(0, Math.min(1, randomRatio));
  const sum = recentRatio + similarityRatio + randomRatio;
  if (sum <= 0.001) {
    recentRatio = 0.5;
    similarityRatio = 0.5;
    randomRatio = 0;
  } else {
    recentRatio = Number((recentRatio / sum).toFixed(2));
    randomRatio = Number((randomRatio / sum).toFixed(2));
    similarityRatio = Number(Math.max(0, 1 - recentRatio - randomRatio).toFixed(2));
  }
  const summaryModelRole: HypaSummaryModelRole =
    raw.summaryModelRole === 'main' || raw.summaryModelRole === 'aux'
      ? raw.summaryModelRole
      : base.summaryModelRole || 'aux';
  const memoryTokensRatioRaw = Number(raw.memoryTokensRatio ?? base.memoryTokensRatio);
  const memoryTokensRatio = Number.isFinite(memoryTokensRatioRaw)
    ? Math.max(0.05, Math.min(0.95, Number(memoryTokensRatioRaw.toFixed(2))))
    : undefined;
  const extraSummarizationRatioRaw = Number(raw.extraSummarizationRatio ?? base.extraSummarizationRatio);
  const extraSummarizationRatio = Number.isFinite(extraSummarizationRatioRaw)
    ? Math.max(0, Math.min(2, Number(extraSummarizationRatioRaw.toFixed(2))))
    : undefined;
  const maxChatsRaw = Number(raw.maxChatsPerSummary ?? base.maxChatsPerSummary);
  const maxChatsPerSummary = Number.isFinite(maxChatsRaw) && maxChatsRaw >= 1
    ? Math.max(1, Math.min(60, Math.round(maxChatsRaw)))
    : undefined;
  const queryChatRaw = Number(raw.queryChatCount ?? base.queryChatCount);
  const queryChatCount = Number.isFinite(queryChatRaw) && queryChatRaw >= 1
    ? Math.max(1, Math.min(30, Math.round(queryChatRaw)))
    : undefined;
  const embeddingMode: HypaEmbeddingMode =
    raw.embeddingMode === 'auto' ||
    raw.embeddingMode === 'api' ||
    raw.embeddingMode === 'pc_local' ||
    raw.embeddingMode === 'ondevice' ||
    raw.embeddingMode === 'lexical'
      ? raw.embeddingMode
      : base.embeddingMode;
  const injectionFormat: HypaInjectionFormat =
    raw.injectionFormat === 'bracket' ||
    raw.injectionFormat === 'xml' ||
    raw.injectionFormat === 'markdown' ||
    raw.injectionFormat === 'plain'
      ? raw.injectionFormat
      : base.injectionFormat;
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : base.id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : base.name,
    description: typeof raw.description === 'string' ? raw.description.trim() : base.description,
    summaryPrompt:
      typeof raw.summaryPrompt === 'string' && raw.summaryPrompt.trim()
        ? raw.summaryPrompt.trim()
        : base.summaryPrompt,
    ...(typeof raw.reSummaryPrompt === 'string'
      ? { reSummaryPrompt: raw.reSummaryPrompt }
      : base.reSummaryPrompt !== undefined
        ? { reSummaryPrompt: base.reSummaryPrompt }
        : {}),
    summaryModelRole,
    summaryIntervalTurns: interval,
    maxInjectTokens: maxTokens,
    ...(memoryTokensRatio !== undefined ? { memoryTokensRatio } : {}),
    ...(extraSummarizationRatio !== undefined ? { extraSummarizationRatio } : {}),
    ...(maxChatsPerSummary !== undefined ? { maxChatsPerSummary } : {}),
    ...(queryChatCount !== undefined ? { queryChatCount } : {}),
    ...(typeof raw.chunkSeparatorRegex === 'string'
      ? { chunkSeparatorRegex: raw.chunkSeparatorRegex }
      : base.chunkSeparatorRegex !== undefined
        ? { chunkSeparatorRegex: base.chunkSeparatorRegex }
        : {}),
    recentRatio,
    similarityRatio,
    randomRatio,
    preserveOrphanedMemory:
      typeof raw.preserveOrphanedMemory === 'boolean'
        ? raw.preserveOrphanedMemory
        : base.preserveOrphanedMemory ?? true,
    applyRegexOnRegenerate:
      typeof raw.applyRegexOnRegenerate === 'boolean'
        ? raw.applyRegexOnRegenerate
        : base.applyRegexOnRegenerate ?? false,
    doNotSummarizeUserMessage:
      typeof raw.doNotSummarizeUserMessage === 'boolean'
        ? raw.doNotSummarizeUserMessage
        : base.doNotSummarizeUserMessage ?? false,
    embeddingMode,
    injectionFormat,
    injectionTemplate:
      typeof raw.injectionTemplate === 'string' ? raw.injectionTemplate : base.injectionTemplate,
    includePinnedFirst:
      typeof raw.includePinnedFirst === 'boolean' ? raw.includePinnedFirst : base.includePinnedFirst,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
        ? raw.updatedAt
        : DEFAULT_HYPA_PRESET_SEED_UPDATED_AT,
  };
}

export function getHypaPresetsList(ltmSettings?: LtmSettings | null): HypaMemoryPreset[] {
  const custom = Array.isArray(ltmSettings?.hypaPresets) ? ltmSettings!.hypaPresets : [];
  if (custom.length === 0) return DEFAULT_HYPA_PRESETS.map((p) => ({ ...p }));
  return custom.map((p) => clampHypaPreset(p));
}

export function resolveActiveHypaPreset(ltmSettings?: LtmSettings | null): HypaMemoryPreset {
  const list = getHypaPresetsList(ltmSettings);
  const activeId = (ltmSettings?.activeHypaPresetId || '').trim();
  if (activeId) {
    const found = list.find((p) => p.id === activeId);
    if (found) return found;
  }
  return list[0] || { ...DEFAULT_HYPA_PRESETS[0] };
}

export function exportHypaPresetJson(preset: HypaMemoryPreset): string {
  return JSON.stringify(
    {
      type: 'ronaHypaPreset',
      version: 1,
      preset: clampHypaPreset(preset),
    },
    null,
    2
  );
}

export interface ParsedChatMlPrompt {
  isChatMl: boolean;
  systemPrompt: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
}

/**
 * Parses RisuAI HypaV3 ChatML templates (`<|im_start|>system`, `user`, `assistant` ... `<|im_end|>`)
 * and substitutes `{{slot}}`, `{{char}}`, `{{user}}`. Falls back cleanly for plain prompts.
 */
export function parseHypaChatMlPrompt(
  template: string,
  vars: { slot?: string; charName?: string; userName?: string } = {}
): ParsedChatMlPrompt {
  const applyVars = (s: string): string =>
    s
      .replace(/\{\{\s*slot\s*\}\}/gi, () => vars.slot ?? '')
      .replace(/\{\{\s*char\s*\}\}/gi, () => vars.charName ?? '캐릭터')
      .replace(/\{\{\s*user\s*\}\}/gi, () => vars.userName ?? '사용자');

  const raw = (template || '').trim();
  if (!raw || !/<\|im_start\|>/i.test(raw)) {
    const resolvedSys = applyVars(raw);
    const slotMsg = vars.slot?.trim()
      ? /\{\{\s*slot\s*\}\}/i.test(raw)
        ? ''
        : vars.slot
      : '';
    return {
      isChatMl: false,
      systemPrompt: resolvedSys,
      messages: slotMsg ? [{ role: 'user', content: slotMsg }] : [{ role: 'user', content: vars.slot ?? '' }],
    };
  }

  const blockRe = /<\|im_start\|>\s*(system|user|assistant)\s*\r?\n?([\s\S]*?)(?:<\|im_end\|>|(?=<\|im_start\|>)|$)/gi;
  const parsedBlocks: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(raw)) !== null) {
    const role = match[1].toLowerCase() as 'system' | 'user' | 'assistant';
    const content = applyVars((match[2] || '').trim());
    if (content) {
      parsedBlocks.push({ role, content });
    }
  }

  if (parsedBlocks.length === 0) {
    return {
      isChatMl: false,
      systemPrompt: applyVars(raw),
      messages: [{ role: 'user', content: vars.slot ?? '' }],
    };
  }

  let systemPrompt = '';
  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
  let consumedLeadingSystem = false;
  for (const blk of parsedBlocks) {
    if (!consumedLeadingSystem && blk.role === 'system') {
      systemPrompt = systemPrompt ? `${systemPrompt}\n\n${blk.content}` : blk.content;
      continue;
    }
    consumedLeadingSystem = true;
    messages.push(blk);
  }
  if (messages.length === 0) {
    messages.push({ role: 'user', content: vars.slot ?? '' });
  }
  return {
    isChatMl: true,
    systemPrompt,
    messages,
  };
}

/**
 * Splits transcript text using RisuAI HypaV3 chunk separator regex literal (e.g. `/(?!)/`, `/\n---\n/g`).
 * `/(?!)/` never matches and returns the intact text as a single chunk.
 */
export function splitTextByHypaChunkSeparator(
  text: string,
  separatorRegex?: string
): string[] {
  const cleanText = String(text ?? '');
  if (!cleanText) return [];
  const rawSep = (separatorRegex || '').trim();
  if (!rawSep || rawSep === '/(?!)/' || rawSep === '(?!)') {
    return [cleanText];
  }
  let pattern = rawSep;
  let flags = 'g';
  const lit = rawSep.match(/^\/(.+)\/([gimsuy]*)$/);
  if (lit) {
    pattern = lit[1];
    flags = lit[2].includes('g') ? lit[2] : `${lit[2]}g`;
  }
  if (!pattern || pattern.length > 200 || /\([^)]*(?:[+*]|\{\d+,?\d*\})[^)]*\)[+*{]/.test(pattern)) {
    return [cleanText];
  }
  try {
    const re = new RegExp(pattern, flags);
    const parts = cleanText.split(re).map((s) => s.trim()).filter(Boolean);
    return parts.length > 0 ? parts : [cleanText];
  } catch {
    return [cleanText];
  }
}

export function importHypaPresetJson(rawJson: string): HypaMemoryPreset {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('유효한 JSON 형식의 하이파 프리셋이 아닙니다.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('하이파 프리셋 형식이 올바르지 않습니다.');
  }
  const obj = parsed as Record<string, unknown>;
  const settingsObj =
    obj.settings && typeof obj.settings === 'object' && !Array.isArray(obj.settings)
      ? (obj.settings as Record<string, unknown>)
      : null;
  const inner = (
    obj.preset && typeof obj.preset === 'object' && !Array.isArray(obj.preset)
      ? (obj.preset as Record<string, unknown>)
      : settingsObj
        ? { ...settingsObj, name: obj.name ?? settingsObj.name, description: obj.description ?? settingsObj.description }
        : obj
  ) as Record<string, unknown>;

  const pickStr = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      const v = inner[k];
      if (typeof v === 'string' && v.trim()) return v;
    }
    return undefined;
  };
  const pickNum = (...keys: string[]): number | undefined => {
    for (const k of keys) {
      const n = Number(inner[k]);
      if (inner[k] !== undefined && inner[k] !== null && inner[k] !== '' && Number.isFinite(n)) return n;
    }
    return undefined;
  };
  const pickBool = (...keys: string[]): boolean | undefined => {
    for (const k of keys) {
      if (typeof inner[k] === 'boolean') return inner[k] as boolean;
    }
    return undefined;
  };

  const modelHint = String(inner.summarizationModel ?? inner.summaryModelRole ?? '').toLowerCase();
  const summaryModelRole: HypaSummaryModelRole =
    modelHint === 'main' || modelHint === 'primary' ? 'main' : 'aux';

  const memoryTokensRatio = pickNum('memoryTokensRatio', 'memory_tokens_ratio');
  const maxInjectTokens =
    pickNum('maxInjectTokens', 'max_inject_tokens') ??
    (memoryTokensRatio !== undefined ? Math.round(8192 * memoryTokensRatio) : undefined);

  const normalized = clampHypaPreset({
    id: `hypa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: pickStr('name', 'title') || '가져온 하이파 프리셋',
    description: pickStr('description') || '',
    summaryPrompt: pickStr('summaryPrompt', 'summarizationPrompt', 'summarization_prompt', 'prompt'),
    reSummaryPrompt: pickStr('reSummaryPrompt', 'reSummarizationPrompt', 're_summarization_prompt'),
    summaryModelRole,
    summaryIntervalTurns: pickNum('summaryIntervalTurns', 'maxChatsPerSummary', 'summary_interval_turns') ?? 6,
    maxInjectTokens: maxInjectTokens ?? 1200,
    ...(memoryTokensRatio !== undefined ? { memoryTokensRatio } : {}),
    ...(pickNum('extraSummarizationRatio', 'extra_summarization_ratio') !== undefined
      ? { extraSummarizationRatio: pickNum('extraSummarizationRatio', 'extra_summarization_ratio') }
      : {}),
    ...(pickNum('maxChatsPerSummary', 'max_chats_per_summary') !== undefined
      ? { maxChatsPerSummary: pickNum('maxChatsPerSummary', 'max_chats_per_summary') }
      : {}),
    ...(pickNum('queryChatCount', 'query_chat_count') !== undefined
      ? { queryChatCount: pickNum('queryChatCount', 'query_chat_count') }
      : {}),
    ...(pickStr('chunkSeparatorRegex', 'chunkSeparator', 'chunk_separator') !== undefined
      ? { chunkSeparatorRegex: pickStr('chunkSeparatorRegex', 'chunkSeparator', 'chunk_separator') }
      : {}),
    recentRatio: pickNum('recentRatio', 'recentMemoryRatio', 'recent_memory_ratio') ?? 0.45,
    similarityRatio: pickNum('similarityRatio', 'similarMemoryRatio', 'similar_memory_ratio') ?? 0.55,
    randomRatio: pickNum('randomRatio', 'randomMemoryRatio', 'random_memory_ratio') ?? 0,
    preserveOrphanedMemory: pickBool('preserveOrphanedMemory', 'preserve_orphaned_memory') ?? true,
    applyRegexOnRegenerate: pickBool('applyRegexOnRegenerate', 'processRegexScript', 'process_regex_script') ?? false,
    doNotSummarizeUserMessage:
      pickBool('doNotSummarizeUserMessage', 'do_not_summarize_user_message') ?? false,
    embeddingMode: (inner.embeddingMode as HypaEmbeddingMode) || 'auto',
    injectionFormat: (inner.injectionFormat as HypaInjectionFormat) || 'bracket',
    includePinnedFirst: pickBool('includePinnedFirst') ?? true,
    updatedAt: new Date().toISOString(),
  });
  return normalized;
}

/**
 * Executes a Hypa summarization / re-summarization call using either the active main model
 * directly (`main`) or the auxiliary model with automatic seamless fallback to the active main model
 * whenever the auxiliary model is unconfigured, disabled (AI Core / MLKit OFF), or fails.
 */
export async function executeHypaLlmCall(opts: {
  engineSettings: EngineSettings;
  ltmSettings?: LtmSettings | null;
  preset: HypaMemoryPreset;
  parsedPrompt: ParsedChatMlPrompt;
  signal?: AbortSignal;
  auxChatFn?: (
    system: string,
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    signal?: AbortSignal
  ) => Promise<{ text: string; model?: string }>;
  mainChatFn?: (
    settings: EngineSettings,
    system: string,
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    signal?: AbortSignal
  ) => Promise<{ text: string; model?: string }>;
}): Promise<{ text: string; usedRole: 'main' | 'aux'; fallbackUsed: boolean }> {
  const rolePreference: 'main' | 'aux' =
    opts.preset.summaryModelRole === 'main' ||
    opts.ltmSettings?.summarizerEngine === 'main' ||
    opts.ltmSettings?.summarizerEngine === 'llm'
      ? 'main'
      : 'aux';

  const runMain = async (fallbackUsed: boolean) => {
    const mainCaller = opts.mainChatFn || ((s, sys, msgs, sig) => sendLocalLlmChat(s, sys, msgs, sig));
    const res = await mainCaller(
      {
        ...opts.engineSettings,
        desktopAuxiliaryRoute: false,
      },
      opts.parsedPrompt.systemPrompt,
      opts.parsedPrompt.messages,
      opts.signal
    );
    return { text: res?.text || '', usedRole: 'main' as const, fallbackUsed };
  };

  if (rolePreference === 'main') {
    return runMain(false);
  }

  // Check if an auxiliary model is actually configured and usable when AI Core / MLKit is off
  const aiCoreOn = Boolean(opts.engineSettings.mlKitGenAi?.enabled);
  const auxRoute = opts.engineSettings.auxiliaryModelRouting?.ltm;
  const auxConfigured =
    Boolean(opts.auxChatFn) ||
    (auxRoute &&
      auxRoute.engine !== 'main' &&
      (auxRoute.engine === 'api'
        ? Boolean(opts.engineSettings.llmBaseUrl?.trim())
        : auxRoute.engine === 'local_model'
          ? Boolean(opts.engineSettings.activeLocalModelId?.trim())
          : aiCoreOn));

  if (!auxConfigured) {
    return runMain(true);
  }

  try {
    if (opts.auxChatFn) {
      const auxRes = await opts.auxChatFn(
        opts.parsedPrompt.systemPrompt,
        opts.parsedPrompt.messages,
        opts.signal
      );
      if (auxRes?.text?.trim()) {
        return { text: auxRes.text, usedRole: 'aux', fallbackUsed: false };
      }
      return runMain(true);
    }
    const auxRes = await sendLocalLlmChat(
      opts.engineSettings,
      opts.parsedPrompt.systemPrompt,
      opts.parsedPrompt.messages,
      opts.signal
    );
    if (auxRes?.text?.trim()) {
      return { text: auxRes.text, usedRole: 'aux', fallbackUsed: false };
    }
    return runMain(true);
  } catch (err) {
    if ((err instanceof Error && err.name === 'AbortError') || opts.signal?.aborted) {
      throw err;
    }
    return runMain(true);
  }
}

function lexicalScore(query: string, doc: string): number {
  const tokenize = (s: string): Set<string> => {
    const out = new Set<string>();
    const words = (s || '')
      .toLowerCase()
      .replace(/[^0-9a-z가-힣\s]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2);
    for (const w of words) {
      out.add(w);
      if (w.length >= 3) {
        for (let i = 0; i <= w.length - 2; i += 1) out.add(w.slice(i, i + 2));
      }
    }
    return out;
  };
  const qSet = tokenize(query);
  if (qSet.size === 0) return 0;
  const dSet = tokenize(doc);
  if (dSet.size === 0) return 0;
  let overlap = 0;
  for (const tok of qSet) {
    if (dSet.has(tok)) overlap += 1;
  }
  return overlap / Math.sqrt(qSet.size * dSet.size);
}

function nodeToMemoryLine(node: LtmMemoryNode): string {
  const title = (node.title || '').trim();
  const body = (node.summary || node.detail || '').trim();
  const pinTag = node.pinned ? '[고정] ' : '';
  return title ? `${pinTag}${title}: ${body}` : `${pinTag}${body}`;
}

function nodeUpdatedMs(node: LtmMemoryNode): number {
  const t1 = node.updatedAt ? Date.parse(node.updatedAt) : NaN;
  if (Number.isFinite(t1)) return t1;
  const t2 = node.createdAt ? Date.parse(node.createdAt) : NaN;
  return Number.isFinite(t2) ? t2 : 0;
}

export function formatHypaMemoryBlock(
  nodes: LtmMemoryNode[],
  preset: HypaMemoryPreset
): string {
  if (!nodes || nodes.length === 0) return '';
  const lines = nodes.map((n) => `- ${nodeToMemoryLine(n)}`).join('\n');
  if (preset.injectionTemplate && preset.injectionTemplate.includes('{{content}}')) {
    return preset.injectionTemplate.replace('{{content}}', lines);
  }
  switch (preset.injectionFormat) {
    case 'xml':
      return `<hypamemory>\n${lines}\n</hypamemory>`;
    case 'markdown':
      return `### 장기 기억 요약\n${lines}`;
    case 'plain':
      return nodes.map(nodeToMemoryLine).join('\n');
    default:
      return `[장기기억 · 하이파메모리]\n${lines}`;
  }
}

export function hasPresetMemoryMacro(
  promptBlocks?: Array<{ content?: string; enabled?: boolean }> | null,
  systemTemplate?: string
): boolean {
  const re = /\{\{\s*(?:hypamemory|memory|slot::memory)\s*\}\}/i;
  if (systemTemplate && re.test(systemTemplate)) return true;
  if (Array.isArray(promptBlocks)) {
    return promptBlocks.some((b) => b.enabled !== false && b.content && re.test(b.content));
  }
  return false;
}

export interface SelectHypaMemoryResult {
  text: string;
  selectedNodes: LtmMemoryNode[];
  pinnedCount: number;
  recentCount: number;
  similarCount: number;
  randomCount?: number;
  usedTokens: number;
  embeddingProvider: string;
}

function filterScopedMemories(
  memories: LtmMemoryNode[],
  opts: {
    scope: 'solo' | 'group';
    characterId?: string;
    sessionId?: string;
    groupMemberIds?: string[];
    includeCharToCharInSolo?: boolean;
    preserveOrphanedMemory?: boolean;
    validSessionIds?: string[];
  }
): LtmMemoryNode[] {
  const validSet =
    opts.preserveOrphanedMemory === false && Array.isArray(opts.validSessionIds)
      ? new Set(opts.validSessionIds)
      : null;
  return (memories || []).filter((m) => {
    if (!m?.id) return false;
    if (validSet && !m.pinned && m.sessionId && !validSet.has(m.sessionId) && m.sessionId !== 'manual-solo' && m.sessionId !== 'manual-group' && m.sessionId !== 'imported') {
      return false;
    }
    if (opts.scope === 'solo') {
      if (opts.sessionId && m.sessionId === opts.sessionId) return true;
      if (opts.characterId && m.primaryCharId === opts.characterId) {
        if (m.scope === 'group' && !opts.includeCharToCharInSolo) return false;
        return true;
      }
      if (
        opts.characterId &&
        m.participants?.some((p) => p.kind === 'char' && p.id === opts.characterId)
      ) {
        if (m.scope === 'group' && !opts.includeCharToCharInSolo) return false;
        return true;
      }
      return false;
    }
    if (opts.sessionId && m.sessionId === opts.sessionId) return true;
    const memberSet = new Set(opts.groupMemberIds || []);
    if (m.primaryCharId && memberSet.has(m.primaryCharId)) return true;
    if (m.participants?.some((p) => p.kind === 'char' && memberSet.has(p.id))) return true;
    return false;
  });
}

function buildEffectiveSettingsForEmbeddingMode(
  base: EngineSettings,
  mode: HypaEmbeddingMode
): EngineSettings {
  if (mode === 'lexical') {
    return {
      ...base,
      embeddingRouting: {
        ...(base.embeddingRouting || { provider: 'lexical_only' }),
        provider: 'lexical_only',
      },
    } as EngineSettings;
  }
  if (mode === 'api') {
    return {
      ...base,
      embeddingRouting: {
        ...(base.embeddingRouting || { provider: 'openai_compatible_embedding' }),
        provider: 'openai_compatible_embedding',
      },
    } as EngineSettings;
  }
  if (mode === 'pc_local') {
    // Respect external cloud API isolation: do not force PC embedding if user is on cloud LLM without PC enabled
    if (isExternalCloudApiLlm(base)) return base;
    return {
      ...base,
      embeddingRouting: {
        ...(base.embeddingRouting || { provider: 'pc_bge_m3' }),
        provider: 'pc_bge_m3',
      },
    } as EngineSettings;
  }
  if (mode === 'ondevice') {
    return {
      ...base,
      embeddingRouting: {
        ...(base.embeddingRouting || { provider: 'ondevice_embedding_gemma' }),
        provider: 'ondevice_embedding_gemma',
      },
    } as EngineSettings;
  }
  return base;
}

export async function selectHypaMemoryContextAsync(opts: {
  memories: LtmMemoryNode[];
  queryText: string;
  recentMessages?: string[];
  validSessionIds?: string[];
  effectiveContextSize?: number;
  scope: 'solo' | 'group';
  characterId?: string;
  sessionId?: string;
  groupMemberIds?: string[];
  ltmSettings?: LtmSettings | null;
  engineSettings: EngineSettings;
  signal?: AbortSignal;
}): Promise<SelectHypaMemoryResult> {
  const preset = resolveActiveHypaPreset(opts.ltmSettings);
  const scoped = filterScopedMemories(opts.memories, {
    scope: opts.scope,
    characterId: opts.characterId,
    sessionId: opts.sessionId,
    groupMemberIds: opts.groupMemberIds,
    includeCharToCharInSolo: opts.ltmSettings?.includeCharToCharInSolo ?? true,
    preserveOrphanedMemory: preset.preserveOrphanedMemory ?? true,
    validSessionIds: opts.validSessionIds,
  });

  if (scoped.length === 0) {
    return {
      text: '',
      selectedNodes: [],
      pinnedCount: 0,
      recentCount: 0,
      similarCount: 0,
      randomCount: 0,
      usedTokens: 0,
      embeddingProvider: preset.embeddingMode === 'lexical' ? 'lexical' : 'none',
    };
  }

  const ratioBudget =
    typeof preset.memoryTokensRatio === 'number' &&
    typeof opts.effectiveContextSize === 'number' &&
    opts.effectiveContextSize >= 512
      ? Math.max(200, Math.round(opts.effectiveContextSize * preset.memoryTokensRatio))
      : preset.maxInjectTokens;
  const maxBudget = Math.min(preset.maxInjectTokens, ratioBudget);
  let usedTokens = 0;
  const pickedIds = new Set<string>();
  const pinnedNodes: LtmMemoryNode[] = [];
  const recentNodes: LtmMemoryNode[] = [];
  const similarNodes: LtmMemoryNode[] = [];
  const randomNodes: LtmMemoryNode[] = [];

  const approxTokens = (n: LtmMemoryNode): number =>
    Math.max(16, estimateTextTokens(nodeToMemoryLine(n)) + 4);

  // Build effective query using queryChatCount recent messages when supplied
  const queryChatCount = Math.max(1, preset.queryChatCount ?? 1);
  const effectiveQuery =
    Array.isArray(opts.recentMessages) && opts.recentMessages.length > 0
      ? opts.recentMessages.slice(-queryChatCount).join('\n').trim() || opts.queryText
      : opts.queryText;

  // 1) Pinned memories first (up to 45% of budget so recent/similar still have room)
  if (preset.includePinnedFirst) {
    const pinBudget = Math.floor(maxBudget * 0.45);
    const allPinned = scoped
      .filter((n) => Boolean(n.pinned))
      .sort((a, b) => (b.importance || 3) - (a.importance || 3) || nodeUpdatedMs(b) - nodeUpdatedMs(a));
    for (const n of allPinned) {
      const tk = approxTokens(n);
      if (usedTokens + tk > pinBudget && pinnedNodes.length > 0) continue;
      if (usedTokens + tk > maxBudget) continue;
      pinnedNodes.push(n);
      pickedIds.add(n.id);
      usedTokens += tk;
    }
  }

  const remainingBudget = Math.max(0, maxBudget - usedTokens);
  const recentBudget = Math.floor(remainingBudget * preset.recentRatio);
  const randomBudget = Math.floor(remainingBudget * (preset.randomRatio ?? 0));
  const similarBudget = Math.max(0, remainingBudget - recentBudget - randomBudget);

  // 2) Recent summaries
  const unpicked = scoped
    .filter((n) => !pickedIds.has(n.id))
    .sort(
      (a, b) =>
        (b.turnRange?.[1] ?? 0) - (a.turnRange?.[1] ?? 0) ||
        nodeUpdatedMs(b) - nodeUpdatedMs(a)
    );

  let recentUsed = 0;
  for (const n of unpicked) {
    const tk = approxTokens(n);
    if (recentUsed + tk > recentBudget && recentNodes.length > 0) break;
    if (usedTokens + tk > maxBudget) break;
    recentNodes.push(n);
    pickedIds.add(n.id);
    recentUsed += tk;
    usedTokens += tk;
  }

  // 3) Similar Top-K over older remaining summaries
  const candidates = unpicked.filter((n) => !pickedIds.has(n.id));
  let embeddingProvider = 'lexical';
  if (candidates.length > 0 && effectiveQuery.trim()) {
    const scored: Array<{ node: LtmMemoryNode; score: number }> = [];
    let denseVectors: number[][] | null = null;
    let queryVec: number[] | null = null;

    if (preset.embeddingMode !== 'lexical') {
      try {
        const effSettings = buildEffectiveSettingsForEmbeddingMode(
          opts.engineSettings,
          preset.embeddingMode
        );
        const texts = [
          effectiveQuery.slice(0, 600),
          ...candidates.slice(0, 48).map((c) => `${c.title} ${c.summary} ${(c.keywords || []).join(' ')}`),
        ];
        const embRes = await embedTextsUnified(texts, {
          role: 'query',
          settings: effSettings,
          signal: opts.signal,
        });
        if (embRes?.vectors && embRes.vectors.length === texts.length) {
          queryVec = embRes.vectors[0];
          denseVectors = embRes.vectors.slice(1);
          embeddingProvider = embRes.provider || preset.embeddingMode;
        }
      } catch {
        embeddingProvider = 'lexical';
      }
    }

    for (let i = 0; i < candidates.length; i += 1) {
      const n = candidates[i];
      const lex = lexicalScore(
        effectiveQuery,
        `${n.title} ${n.summary} ${n.detail} ${(n.keywords || []).join(' ')}`
      );
      let dense = 0;
      if (queryVec && denseVectors && i < denseVectors.length && denseVectors[i]) {
        try {
          dense = Math.max(0, cosineSimilarity(queryVec, denseVectors[i]));
        } catch {
          dense = 0;
        }
      }
      const impBoost = ((n.importance || 3) - 3) * 0.04;
      const combined = (queryVec ? dense * 0.65 + lex * 0.35 : lex) + impBoost;
      scored.push({ node: n, score: combined });
    }
    scored.sort((a, b) => b.score - a.score);

    let simUsed = 0;
    const simCap = similarBudget > 0 ? similarBudget : Math.max(0, maxBudget - usedTokens - randomBudget);
    for (const item of scored) {
      if (item.score <= 0.05 && similarNodes.length > 0) break;
      const tk = approxTokens(item.node);
      if (simUsed + tk > simCap) continue;
      if (usedTokens + tk > maxBudget) break;
      similarNodes.push(item.node);
      pickedIds.add(item.node.id);
      simUsed += tk;
      usedTokens += tk;
    }
  }

  // 4) Random memory bucket for diversity when randomRatio > 0
  if (randomBudget > 0) {
    const pool = unpicked.filter((n) => !pickedIds.has(n.id));
    let randUsed = 0;
    while (pool.length > 0 && randUsed < randomBudget && usedTokens < maxBudget) {
      const pickIdx = Math.floor(Math.random() * pool.length);
      const [picked] = pool.splice(pickIdx, 1);
      const tk = approxTokens(picked);
      if (randUsed + tk > randomBudget && randomNodes.length > 0) break;
      if (usedTokens + tk > maxBudget) break;
      randomNodes.push(picked);
      pickedIds.add(picked.id);
      randUsed += tk;
      usedTokens += tk;
    }
  }

  const ordered = [
    ...pinnedNodes,
    ...[...similarNodes, ...randomNodes, ...recentNodes].sort(
      (a, b) => (a.turnRange?.[0] ?? 0) - (b.turnRange?.[0] ?? 0)
    ),
  ];

  return {
    text: formatHypaMemoryBlock(ordered, preset),
    selectedNodes: ordered,
    pinnedCount: pinnedNodes.length,
    recentCount: recentNodes.length,
    similarCount: similarNodes.length,
    randomCount: randomNodes.length,
    usedTokens,
    embeddingProvider,
  };
}

/**
 * Battery-safe idle-scheduled HypaMemory auto summarization after assistant reply completes.
 */
export function scheduleHypaIdleTask(fn: () => void): void {
  if (typeof document !== 'undefined' && document.hidden) return;
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    (window as unknown as { requestIdleCallback: (cb: () => void, o?: { timeout: number }) => void })
      .requestIdleCallback(fn, { timeout: 2500 });
    return;
  }
  setTimeout(fn, 180);
}

export async function summarizeHypaChunkAsync(opts: {
  scope: 'solo' | 'group';
  sessionId: string;
  sessionName: string;
  primaryCharId?: string;
  turns: LtmTurnInput[];
  turnRange: [number, number];
  preset: HypaMemoryPreset;
  ltmSettings?: LtmSettings | null;
  engineSettings: EngineSettings;
  userName?: string;
  charName?: string;
  participants?: Array<{ id: string; name: string; kind: 'user' | 'char' }>;
  regexScripts?: RegexScript[];
  isRegenerate?: boolean;
  signal?: AbortSignal;
  auxChatFn?: Parameters<typeof executeHypaLlmCall>[0]['auxChatFn'];
  mainChatFn?: Parameters<typeof executeHypaLlmCall>[0]['mainChatFn'];
}): Promise<LtmMemoryNode | null> {
  const filteredTurns = opts.preset.doNotSummarizeUserMessage
    ? opts.turns.filter((t) => t.speakerKind !== 'user')
    : opts.turns;
  if (filteredTurns.length === 0) return null;

  const formattedLines = filteredTurns.map((t) => {
    let body = t.content || '';
    if (opts.preset.applyRegexOnRegenerate && opts.regexScripts?.length) {
      body = applyRisuModuleRegexScripts(
        body,
        opts.regexScripts,
        opts.isRegenerate ? 'regenerate' : 'editprocess'
      );
    }
    return `${t.speakerName}: ${body}`;
  });
  const transcript = formattedLines.join('\n');
  const chunks = splitTextByHypaChunkSeparator(transcript, opts.preset.chunkSeparatorRegex);
  const chunkSummaries: string[] = [];

  for (const chunk of chunks) {
    const parsedPrompt = parseHypaChatMlPrompt(opts.preset.summaryPrompt, {
      slot: chunk,
      charName: opts.charName || opts.sessionName,
      userName: opts.userName || '사용자',
    });
    const guidedPrompt = {
      ...parsedPrompt,
      systemPrompt: [parsedPrompt.systemPrompt, KOREAN_SUMMARY_PROSE_GUIDELINE].filter(Boolean).join('\n\n'),
    };
    const out = await executeHypaLlmCall({
      engineSettings: opts.engineSettings,
      ltmSettings: opts.ltmSettings,
      preset: opts.preset,
      parsedPrompt: guidedPrompt,
      signal: opts.signal,
      auxChatFn: opts.auxChatFn,
      mainChatFn: opts.mainChatFn,
    });
    if (out.text.trim()) chunkSummaries.push(out.text.trim());
  }

  const combined = chunkSummaries.join('\n\n').trim();
  if (!combined) return null;
  const nowIso = new Date().toISOString();
  return {
    id: `hypa-mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    scope: opts.scope,
    sessionId: opts.sessionId,
    sessionName: opts.sessionName,
    primaryCharId: opts.primaryCharId,
    turnRange: opts.turnRange,
    category: 'event',
    title: `${opts.preset.name} 요약 ${opts.turnRange[0]}-${opts.turnRange[1]}`,
    summary: combined,
    detail: combined,
    keywords: [],
    emotion: '중립',
    importance: 3,
    participants: opts.participants || [],
    interactions: [],
    sourceExcerpt: transcript.slice(0, 600),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function reSummarizeHypaMemoriesAsync(opts: {
  memories: LtmMemoryNode[];
  preset: HypaMemoryPreset;
  ltmSettings?: LtmSettings | null;
  engineSettings: EngineSettings;
  sessionId: string;
  sessionName: string;
  primaryCharId?: string;
  userName?: string;
  charName?: string;
  signal?: AbortSignal;
  auxChatFn?: Parameters<typeof executeHypaLlmCall>[0]['auxChatFn'];
  mainChatFn?: Parameters<typeof executeHypaLlmCall>[0]['mainChatFn'];
}): Promise<LtmMemoryNode | null> {
  const promptTpl = (opts.preset.reSummaryPrompt || '').trim();
  if (!promptTpl || opts.memories.length < 2) return null;
  const joined = opts.memories.map((m) => `- ${nodeToMemoryLine(m)}`).join('\n');
  const parsedPrompt = parseHypaChatMlPrompt(promptTpl, {
    slot: joined,
    charName: opts.charName || opts.sessionName,
    userName: opts.userName || '사용자',
  });
  const guidedPrompt = {
    ...parsedPrompt,
    systemPrompt: [parsedPrompt.systemPrompt, KOREAN_SUMMARY_PROSE_GUIDELINE].filter(Boolean).join('\n\n'),
  };
  const out = await executeHypaLlmCall({
    engineSettings: opts.engineSettings,
    ltmSettings: opts.ltmSettings,
    preset: opts.preset,
    parsedPrompt: guidedPrompt,
    signal: opts.signal,
    auxChatFn: opts.auxChatFn,
    mainChatFn: opts.mainChatFn,
  });
  const text = out.text.trim();
  if (!text) return null;
  const minTurn = Math.min(...opts.memories.map((m) => m.turnRange?.[0] ?? 1));
  const maxTurn = Math.max(...opts.memories.map((m) => m.turnRange?.[1] ?? 1));
  const nowIso = new Date().toISOString();
  return {
    id: `hypa-resum-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    scope: opts.memories[0].scope,
    sessionId: opts.sessionId,
    sessionName: opts.sessionName,
    primaryCharId: opts.primaryCharId ?? opts.memories[0].primaryCharId,
    turnRange: [minTurn, maxTurn],
    category: 'event',
    title: `재요약 ${minTurn}-${maxTurn}`,
    summary: text,
    detail: text,
    keywords: Array.from(new Set(opts.memories.flatMap((m) => m.keywords || []))).slice(0, 12),
    emotion: opts.memories[opts.memories.length - 1].emotion || '중립',
    importance: Math.max(...opts.memories.map((m) => m.importance || 3)) as 1 | 2 | 3 | 4 | 5,
    participants: opts.memories[0].participants || [],
    interactions: [],
    sourceExcerpt: joined.slice(0, 600),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function maybeAutoSummarizeHypaAsync(opts: {
  scope: 'solo' | 'group';
  sessionId: string;
  sessionName: string;
  primaryCharId?: string;
  turns: LtmTurnInput[];
  totalTurnCount: number;
  lastSummarizedCount: number;
  existingMemories: LtmMemoryNode[];
  ltmSettings?: LtmSettings | null;
  engineSettings: EngineSettings;
  userName?: string;
  participants?: Array<{ id: string; name: string; kind: 'user' | 'char' }>;
  models?: import('../types/studio').LocalModel[];
  regexScripts?: RegexScript[];
  isRegenerate?: boolean;
}): Promise<LtmMemoryNode | null> {
  if (!opts.ltmSettings?.enabled || !opts.ltmSettings?.autoSummarize) return null;
  const preset = resolveActiveHypaPreset(opts.ltmSettings);
  const delta = opts.totalTurnCount - (opts.lastSummarizedCount || 0);
  const stepLimit = preset.maxChatsPerSummary ?? preset.summaryIntervalTurns;
  if (delta < stepLimit) return null;
  if (!opts.turns.length) return null;

  const startIdx = Math.max(0, opts.turns.length - stepLimit * 2);
  let slice = opts.turns.slice(startIdx);
  if (preset.doNotSummarizeUserMessage) {
    slice = slice.filter((t) => t.speakerKind !== 'user');
  }
  if (slice.length === 0) return null;

  if (preset.applyRegexOnRegenerate && opts.regexScripts?.length) {
    slice = slice.map((t) => ({
      ...t,
      content: applyRisuModuleRegexScripts(
        t.content,
        opts.regexScripts!,
        opts.isRegenerate ? 'regenerate' : 'editprocess'
      ),
    }));
  }

  // If the preset uses ChatML or explicitly targets main model, run via Hypa ChatML executor directly
  if (/<\|im_start\|>/i.test(preset.summaryPrompt) || preset.summaryModelRole === 'main' || opts.ltmSettings.summarizerEngine === 'main') {
    const direct = await summarizeHypaChunkAsync({
      scope: opts.scope,
      sessionId: opts.sessionId,
      sessionName: opts.sessionName,
      primaryCharId: opts.primaryCharId,
      turns: slice,
      turnRange: [Math.max(1, opts.lastSummarizedCount + 1), opts.totalTurnCount],
      preset,
      ltmSettings: opts.ltmSettings,
      engineSettings: opts.engineSettings,
      userName: opts.userName,
      participants: opts.participants,
      isRegenerate: opts.isRegenerate,
    });
    if (direct) return direct;
  }

  const activePreset = preset.summaryPrompt?.trim()
    ? ({
        id: preset.id,
        name: preset.name,
        sourceFormat: 'json' as const,
        description: preset.description || '',
        systemTemplate: preset.summaryPrompt,
        postHistory: '',
        toggles: [],
        promptBlocks: [],
        regexScripts: [],
      })
    : undefined;

  const node = await summarizeTurnsWithLtmRouting({
    settings: opts.engineSettings,
    models: opts.models || [],
    ltmSettings: opts.ltmSettings,
    scope: opts.scope,
    sessionId: opts.sessionId,
    sessionName: opts.sessionName,
    primaryCharId: opts.primaryCharId,
    turnRange: [Math.max(1, opts.lastSummarizedCount + 1), opts.totalTurnCount],
    turns: slice,
    userName: opts.userName || '사용자',
    participants: opts.participants || [],
    activePreset,
  });

  if (!node || !node.id) return null;

  // Stage 2 re-summarization when cumulative session summary tokens exceed budget * (1 + extraSummarizationRatio)
  const extraRatio = preset.extraSummarizationRatio ?? 0.2;
  const reSumThreshold = Math.round(preset.maxInjectTokens * (1 + extraRatio));
  if (preset.reSummaryPrompt?.trim()) {
    const sessionMems = (opts.existingMemories || []).filter(
      (m) => m.sessionId === opts.sessionId && !m.pinned
    );
    const totalTokens =
      estimateTextTokens(node.summary) +
      sessionMems.reduce((acc, m) => acc + estimateTextTokens(m.summary || ''), 0);
    if (totalTokens > reSumThreshold && sessionMems.length >= 2) {
      const reSummarized = await reSummarizeHypaMemoriesAsync({
        memories: [...sessionMems, node],
        preset,
        ltmSettings: opts.ltmSettings,
        engineSettings: opts.engineSettings,
        sessionId: opts.sessionId,
        sessionName: opts.sessionName,
        primaryCharId: opts.primaryCharId,
        userName: opts.userName,
      }).catch(() => null);
      if (reSummarized) return reSummarized;
    }
  }

  return {
    ...node,
    updatedAt: new Date().toISOString(),
  };
}

export type BulkDeleteMemoryScope = 'character' | 'group_all' | 'group_single' | 'all';

export interface BulkDeleteMemoryRequest {
  scope: BulkDeleteMemoryScope;
  characterId?: string;
  groupId?: string;
  preservePinned: boolean;
}

export interface BulkDeleteMemoryTargets {
  matchedIds: string[];
  deleteIds: string[];
  preservedPinnedIds: string[];
  affectedSoloSessionKeys: Array<{ charId: string; sessionId: string }>;
  affectedGroupIds: string[];
}

export function computeBulkDeleteMemoryTargets(
  memories: LtmMemoryNode[],
  sessionsByChar: Record<string, ChatSession[]>,
  groupSessions: GroupChatSession[],
  req: BulkDeleteMemoryRequest
): BulkDeleteMemoryTargets {
  const matched: LtmMemoryNode[] = [];

  for (const m of memories || []) {
    if (!m?.id) continue;
    if (req.scope === 'all') {
      matched.push(m);
    } else if (req.scope === 'character') {
      if (!req.characterId) continue;
      if (m.scope === 'group') continue;
      const charSessionIds = new Set(
        (sessionsByChar[req.characterId] || []).map((s) => s.id)
      );
      if (
        m.primaryCharId === req.characterId ||
        charSessionIds.has(m.sessionId) ||
        m.participants?.some((p) => p.kind === 'char' && p.id === req.characterId)
      ) {
        matched.push(m);
      }
    } else if (req.scope === 'group_all') {
      if (m.scope === 'group') matched.push(m);
    } else if (req.scope === 'group_single') {
      if (!req.groupId) continue;
      if (m.scope === 'group' && m.sessionId === req.groupId) {
        matched.push(m);
      }
    }
  }

  const preservedPinnedIds: string[] = [];
  const deleteIds: string[] = [];
  for (const m of matched) {
    if (req.preservePinned && m.pinned) {
      preservedPinnedIds.push(m.id);
    } else {
      deleteIds.push(m.id);
    }
  }

  const affectedSoloSessionKeys: Array<{ charId: string; sessionId: string }> = [];
  const affectedGroupIds: string[] = [];

  if (req.scope === 'all') {
    for (const [charId, list] of Object.entries(sessionsByChar || {})) {
      for (const s of list || []) affectedSoloSessionKeys.push({ charId, sessionId: s.id });
    }
    for (const g of groupSessions || []) affectedGroupIds.push(g.id);
  } else if (req.scope === 'character' && req.characterId) {
    for (const s of sessionsByChar[req.characterId] || []) {
      affectedSoloSessionKeys.push({ charId: req.characterId, sessionId: s.id });
    }
  } else if (req.scope === 'group_all') {
    for (const g of groupSessions || []) affectedGroupIds.push(g.id);
  } else if (req.scope === 'group_single' && req.groupId) {
    affectedGroupIds.push(req.groupId);
  }

  return {
    matchedIds: matched.map((m) => m.id),
    deleteIds,
    preservedPinnedIds,
    affectedSoloSessionKeys,
    affectedGroupIds,
  };
}
