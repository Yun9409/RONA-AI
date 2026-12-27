/**
 * HypaMemory (HypaV3-style) hybrid memory pipeline:
 * - Presets (summary prompt, interval, token budget, recent/similarity ratios, embedding mode, format)
 * - 3-tier hybrid selection: Pinned + Recent N + Semantic/Lexical Top-K within token budget
 * - Asynchronous post-reply auto summarization (battery-safe idle scheduling)
 * - Multi-scope bulk memory deletion planner (character / group_all / group_single / all + preservePinned)
 */

import { estimateTextTokens } from '@rona/core-ai';
import type {
  ChatSession,
  EngineSettings,
  GroupChatSession,
  HypaEmbeddingMode,
  HypaInjectionFormat,
  HypaMemoryPreset,
  LtmMemoryNode,
  LtmSettings,
} from '../types/studio';
import { summarizeTurnsWithLtmRouting, type LtmTurnInput } from './ltmEngine';
import { embedTextsUnified } from './unifiedEmbeddingRouter';
import { cosineSimilarity } from '@rona/core-ai';
import { isExternalCloudApiLlm } from './pcServerRouting';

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
    updatedAt: '2026-12-27T00:00:00.000Z',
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
    updatedAt: '2026-12-27T00:00:00.000Z',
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
    updatedAt: '2026-12-27T00:00:00.000Z',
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
    Math.min(8000, Math.round(Number(raw.maxInjectTokens ?? base.maxInjectTokens) || 1200))
  );
  let recentRatio = Number(raw.recentRatio ?? base.recentRatio);
  let similarityRatio = Number(raw.similarityRatio ?? base.similarityRatio);
  if (!Number.isFinite(recentRatio)) recentRatio = base.recentRatio;
  if (!Number.isFinite(similarityRatio)) similarityRatio = base.similarityRatio;
  recentRatio = Math.max(0, Math.min(1, recentRatio));
  similarityRatio = Math.max(0, Math.min(1, similarityRatio));
  const sum = recentRatio + similarityRatio;
  if (sum <= 0.001) {
    recentRatio = 0.5;
    similarityRatio = 0.5;
  } else {
    recentRatio = Number((recentRatio / sum).toFixed(2));
    similarityRatio = Number((1 - recentRatio).toFixed(2));
  }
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
    summaryIntervalTurns: interval,
    maxInjectTokens: maxTokens,
    recentRatio,
    similarityRatio,
    embeddingMode,
    injectionFormat,
    injectionTemplate:
      typeof raw.injectionTemplate === 'string' ? raw.injectionTemplate : base.injectionTemplate,
    includePinnedFirst:
      typeof raw.includePinnedFirst === 'boolean' ? raw.includePinnedFirst : base.includePinnedFirst,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
        ? raw.updatedAt
        : new Date().toISOString(),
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
  const inner =
    obj.preset && typeof obj.preset === 'object' ? (obj.preset as Partial<HypaMemoryPreset>) : (obj as Partial<HypaMemoryPreset>);
  const normalized = clampHypaPreset({
    ...inner,
    id: `hypa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    updatedAt: new Date().toISOString(),
  });
  return normalized;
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
  }
): LtmMemoryNode[] {
  return (memories || []).filter((m) => {
    if (!m?.id) return false;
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
  });

  if (scoped.length === 0) {
    return {
      text: '',
      selectedNodes: [],
      pinnedCount: 0,
      recentCount: 0,
      similarCount: 0,
      usedTokens: 0,
      embeddingProvider: preset.embeddingMode === 'lexical' ? 'lexical' : 'none',
    };
  }

  const maxBudget = preset.maxInjectTokens;
  let usedTokens = 0;
  const pickedIds = new Set<string>();
  const pinnedNodes: LtmMemoryNode[] = [];
  const recentNodes: LtmMemoryNode[] = [];
  const similarNodes: LtmMemoryNode[] = [];

  const approxTokens = (n: LtmMemoryNode): number =>
    Math.max(16, estimateTextTokens(nodeToMemoryLine(n)) + 4);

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
  const similarBudget = Math.max(0, remainingBudget - recentBudget);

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
  if (candidates.length > 0 && opts.queryText.trim()) {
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
          opts.queryText.slice(0, 600),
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
        opts.queryText,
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
    const simCap = similarBudget > 0 ? similarBudget : Math.max(0, maxBudget - usedTokens);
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

  const ordered = [
    ...pinnedNodes,
    ...[...similarNodes, ...recentNodes].sort(
      (a, b) => (a.turnRange?.[0] ?? 0) - (b.turnRange?.[0] ?? 0)
    ),
  ];

  return {
    text: formatHypaMemoryBlock(ordered, preset),
    selectedNodes: ordered,
    pinnedCount: pinnedNodes.length,
    recentCount: recentNodes.length,
    similarCount: similarNodes.length,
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
}): Promise<LtmMemoryNode | null> {
  if (!opts.ltmSettings?.enabled || !opts.ltmSettings?.autoSummarize) return null;
  const preset = resolveActiveHypaPreset(opts.ltmSettings);
  const delta = opts.totalTurnCount - (opts.lastSummarizedCount || 0);
  if (delta < preset.summaryIntervalTurns) return null;
  if (!opts.turns.length) return null;

  const startIdx = Math.max(0, opts.turns.length - preset.summaryIntervalTurns * 2);
  const slice = opts.turns.slice(startIdx);
  if (slice.length === 0) return null;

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
