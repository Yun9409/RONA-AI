import '../adapters/bootstrapRagLtm';
import type {
  CharacterCard,
  GroupWorldview,
  LorebookCategory,
} from '../types/studio';
import { extractJsonFromLlm } from './presetUtils';
import type { UnifiedRagResult } from './unifiedRagEngine';
import { sanitizeBaseVisualTags } from './workshopRag';
import {
  detectCopilotResponseIssue as coreDetectCopilotResponseIssue,
  detectProposalConflicts as coreDetectProposalConflicts,
  type CopilotConflictWarning,
  type CopilotResponseIssue,
  type CopilotUndoSnapshot,
  type CopilotWorldviewPatch,
} from '@rona/core-rag-ltm';

export type {
  CopilotConflictWarning,
  CopilotResponseIssue,
  CopilotUndoSnapshot,
  CopilotWorldviewPatch,
};

export interface CopilotCharacterPatch {
  mode: 'update' | 'create';
  name?: string;
  subtitle?: string;
  tags?: string[];
  personality?: string;
  description?: string;
  scenario?: string;
  firstMessage?: string;
  alternateGreetings?: string[];
  mesExample?: string;
  /** Normalized character fixed prompt (synced with systemPrompt). */
  fixedPrompt?: string;
  systemPrompt?: string;
  postHistoryInstructions?: string;
  creatorNotes?: string;
  visualAppearance?: string;
  visualOutfits?: Array<{ name: string; prompt: string }>;
}

export interface CopilotLoreProposal {
  tempId: string;
  target: 'character' | 'worldview';
  action: 'add' | 'update';
  targetEntryId?: string;
  name: string;
  category: LorebookCategory;
  keys: string[];
  aliases: string[];
  content: string;
  enabled: boolean;
  alwaysActive: boolean;
}

export interface WorkshopCopilotProposal {
  id: string;
  summary: string;
  character?: CopilotCharacterPatch;
  worldview?: CopilotWorldviewPatch;
  lorebooks?: CopilotLoreProposal[];
  conflicts: CopilotConflictWarning[];
}

export interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  proposal?: WorkshopCopilotProposal;
  ragResult?: UnifiedRagResult | null;
  appliedSections?: Record<string, boolean>;
  applySummary?: string;
  issueKind?: CopilotResponseIssue;
  issueDetail?: string;
}

export interface CopilotParsedResponse {
  reply: string;
  proposal?: WorkshopCopilotProposal;
  partialPatch: boolean;
  needsRetry: boolean;
}

const VALID_CATEGORIES = new Set<LorebookCategory>([
  'character',
  'location',
  'faction',
  'event',
  'rule',
  'general',
]);

function coerceStr(v: unknown): string | undefined {
  if (typeof v === 'string') {
    const t = v.trim();
    return t.length > 0 ? t : undefined;
  }
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return undefined;
}

function coerceStrAllowEmpty(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim();
  return undefined;
}

function coerceStrList(v: unknown): string[] | undefined {
  if (Array.isArray(v)) {
    const arr = v.map((x) => String(x ?? '').trim()).filter(Boolean);
    return arr.length > 0 ? arr : undefined;
  }
  if (typeof v === 'string') {
    const arr = v
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return arr.length > 0 ? arr : undefined;
  }
  return undefined;
}

function normalizeLoreCategory(v: unknown): LorebookCategory {
  if (typeof v === 'string') {
    const low = v.trim().toLowerCase() as LorebookCategory;
    if (VALID_CATEGORIES.has(low)) return low;
    if (/인물|character|npc|person/i.test(low)) return 'character';
    if (/장소|지역|location|place/i.test(low)) return 'location';
    if (/세력|집단|조직|faction|group/i.test(low)) return 'faction';
    if (/사건|역사|event|history/i.test(low)) return 'event';
    if (/규칙|설정|rule|system/i.test(low)) return 'rule';
  }
  return 'general';
}

function pickFirstStr(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) {
    const val = coerceStr(obj[k]);
    if (val) return val;
  }
  return undefined;
}

import { KOREAN_NATURAL_PROSE_GUIDELINE } from './koreanProseGuidelines';

const FIXED_PROMPT_KEYS = [
  'fixedPrompt',
  'fixed_prompt',
  'systemPrompt',
  'system_prompt',
  'characterPrompt',
  'character_prompt',
  'charPrompt',
  'char_prompt',
  'authorNote',
  'author_note',
  'characterInstructions',
  'instructions',
];

const POST_HISTORY_KEYS = [
  'postHistoryInstructions',
  'post_history_instructions',
  'afterHistoryInstructions',
  'after_history_instructions',
];

const LORE_CONTAINER_KEYS = [
  'lorebook',
  'lorebooks',
  'loreEntries',
  'lore_entries',
  'worldInfo',
  'world_info',
  'worldbook',
  'entries',
  'character_book',
  'characterBook',
];

export function buildCopilotSystemPrompt(params: {
  mode: 'update' | 'create';
  outputLanguage: string;
  hasActiveProposal: boolean;
}): string {
  const { mode, outputLanguage, hasActiveProposal } = params;
  return [
    '당신은 캐릭터·세계관·로어북·고정 프롬프트를 함께 설계하고 다듬는 대화형 [AI 공방 상담사]입니다.',
    '먼저 <unified_rag_context>와 <current_state>를 확인해 기존 설정·고정 프롬프트·로어북·장기기억과 모순되지 않도록 파악하세요.',
    '사용자의 의도를 파악해 아래 두 가지 중 적절한 형태로 응답하세요:',
    '1) 기획/질문/상담 단계: reply에 방향성, 선택지, 구체적 제안을 친절히 설명하세요 (초안이 필요하면 proposal 포함).',
    '2) 생성/수정 요청 단계: reply에 간결한 요약 설명을 담고, proposal에 구조화된 변경안을 빠짐없이 작성하세요.',
    hasActiveProposal
      ? [
          '[부분 수정 핵심 규칙]',
          '- 직전 <active_proposal>이 존재합니다. 사용자가 특정 항목이나 방향만 수정을 요청했다면 전체를 갈아엎지 말고 지적된 영역/필드/고정 프롬프트/로어북 항목만 수정해 proposal에 담고 partialPatch: true로 반환하세요.',
          '- 수정 요청과 무관한 필드·항목은 proposal에서 생략하거나 기존과 동일하게 유지하세요.',
        ].join('\n')
      : mode === 'create'
        ? '새 캐릭터 기획 모드입니다. character.mode는 "create"로 지정하고, 캐릭터의 말투·행동 원칙을 담은 fixedPrompt와 세계관·배경 설정을 담은 lorebook 배열을 함께 채워 넣으세요.'
        : '현재 캐릭터 편집 모드입니다. character.mode는 "update"로 지정하고, 사용자가 요청한 캐릭터 설정·고정 프롬프트(fixedPrompt)·로어북(lorebook)을 누락 없이 정밀하게 제안하세요.',
    '기존 설정(특히 <unified_rag_context> 내 핵심/로어/장기기억)과 충돌하거나 모순되는 점이 발견되면 conflicts 배열에 명확히 보고하세요.',
    `출력 언어: ${outputLanguage} (단, visualAppearance와 visualOutfits[].prompt는 이미지 모델용 간결한 영문 태그만 사용하세요).`,
    '대사와 지문에는 {{char}}, {{user}} 매크로를 자연스럽게 활용하세요.',
    KOREAN_NATURAL_PROSE_GUIDELINE,
    '[엄격한 단일 JSON 출력 스키마 — 반드시 준수]',
    '- 마크다운 코드블록(```)이나 바깥 서문/설명 없이 반드시 유효한 단일 JSON 객체({ ... })만 출력하세요.',
    '- 문자열 내부 큰따옴표(")는 \\", 줄바꿈은 \\n으로 이스케이프하고 후행 쉼표를 넣지 마세요.',
    '- 캐릭터 고정 프롬프트(시스템 지침/역할 고정 규칙/말투 지시)는 반드시 proposal.character.fixedPrompt 필드에 문자열로 작성하세요(누락 금지).',
    '- 로어북 항목은 반드시 proposal.lorebook 배열에 [{ "keys": ["키워드1", "키워드2"], "name": "항목 제목", "content": "상세 설정 본문", "enabled": true }] 형식으로 작성하세요(누락 금지).',
    '단일 JSON 스키마: {"reply":"사용자에게 보낼 한국어 상담/안내 메시지","partialPatch":false,"proposal":{"summary":"이번 제안의 한 줄 요약","character":{"mode":"update|create","name":"이름","subtitle":"한 줄 소개","tags":["태그1"],"description":"외형·내면·말투·배경·관계 상세","personality":"성격·말투 요약","firstMessage":"첫 메시지","scenario":"초기 상황","fixedPrompt":"캐릭터 고정 프롬프트(시스템 지침·말투·행동 규칙)","postHistoryInstructions":"대화 후 지시사항(선택)","mesExample":"예시 대화","visualAppearance":"clean English Base tags","visualOutfits":[{"name":"의상명","prompt":"clean English outfit tags"}]},"worldview":{"mode":"update|create","name":"세계관 이름","description":"세계관 개요","scenario":"기본 시나리오"},"lorebook":[{"keys":["발동 키워드1","키워드2"],"name":"로어북 제목","content":"설정 본문","enabled":true,"target":"character|worldview","action":"add|update","targetEntryId":"수정 시 기존 ID(선택)","category":"character|location|faction|event|rule|general","aliases":["별칭"],"alwaysActive":false}]},"conflicts":[{"severity":"warn|info","target":"character|worldview|lorebook","title":"충돌 요약","detail":"구체적 충돌 사유","sourceTitle":"충돌한 기존 항목명"}]}',
  ].join('\n\n');
}

export function buildCopilotUserPrompt(params: {
  userInput: string;
  mode: 'update' | 'create';
  activeChar: CharacterCard | null;
  activeWorldview: GroupWorldview | null;
  ragBlock: string;
  history: CopilotMessage[];
  activeProposal: WorkshopCopilotProposal | null;
}): string {
  const {
    userInput,
    mode,
    activeChar,
    activeWorldview,
    ragBlock,
    history,
    activeProposal,
  } = params;

  const stateSummary = {
    mode,
    activeCharacter: activeChar
      ? {
          id: activeChar.id,
          name: activeChar.name,
          subtitle: activeChar.subtitle,
          tags: activeChar.tags,
          personality: activeChar.personality.slice(0, 260),
          descriptionPreview: activeChar.description.slice(0, 320),
          scenarioPreview: activeChar.scenario.slice(0, 200),
          fixedPrompt: (activeChar.systemPrompt || '').slice(0, 600),
          postHistoryInstructions: (activeChar.postHistoryInstructions || '').slice(0, 400),
          lorebook: activeChar.lorebook.map((l) => ({
            id: l.id,
            name: l.name,
            keys: l.keys,
            enabled: l.enabled !== false,
            alwaysActive: Boolean(l.alwaysActive || l.constant),
          })),
        }
      : null,
    linkedWorldview: activeWorldview
      ? {
          id: activeWorldview.id,
          name: activeWorldview.name,
          description: activeWorldview.description.slice(0, 300),
          scenario: activeWorldview.scenario.slice(0, 200),
          sharedLorebook: activeWorldview.lorebook.map((l) => ({
            id: l.id,
            name: l.name,
            keys: l.keys,
            enabled: l.enabled !== false,
          })),
        }
      : null,
  };

  const recentConv = history
    .filter(
      (m) =>
        m.issueKind !== 'refusal' &&
        m.issueKind !== 'error' &&
        m.issueKind !== 'empty'
    )
    .slice(-6)
    .map((m) => `[${m.role === 'user' ? '사용자' : '상담사'}] ${m.text.slice(0, 350)}`)
    .join('\n');

  const compactProposal = activeProposal
    ? {
        summary: activeProposal.summary,
        character: activeProposal.character,
        worldview: activeProposal.worldview,
        lorebook: (activeProposal.lorebooks || []).map((l) => ({
          tempId: l.tempId,
          target: l.target,
          action: l.action,
          name: l.name,
          category: l.category,
          keys: l.keys,
          aliases: l.aliases,
          contentPreview: l.content.slice(0, 220),
          enabled: l.enabled !== false,
          alwaysActive: l.alwaysActive,
        })),
      }
    : null;

  return [
    `<current_state>\n${JSON.stringify(stateSummary, null, 2)}\n</current_state>`,
    ragBlock ? `<unified_rag_context>\n${ragBlock}\n</unified_rag_context>` : '',
    recentConv ? `<recent_consultation>\n${recentConv}\n</recent_consultation>` : '',
    compactProposal
      ? `<active_proposal>\n${JSON.stringify(compactProposal, null, 2)}\n</active_proposal>`
      : '',
    `<user_message>\n${userInput.trim()}\n</user_message>`,
    '위 맥락을 반영해 유효한 단일 JSON 객체({ ... })만 출력하세요. 고정 프롬프트(fixedPrompt)와 로어북(lorebook) 항목이 있다면 스키마에 맞춰 반드시 포함하세요.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function tryRepairTruncatedJson(raw: string): Record<string, unknown> | null {
  let text = (raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
    .replace(/```(?:json|jsonc)?/gi, '')
    .replace(/```/g, '')
    .trim();

  const firstBrace = text.indexOf('{');
  if (firstBrace < 0) return null;
  text = text.slice(firstBrace);

  let repaired = '';
  let inStr = false;
  let escaped = false;
  const stack: string[] = [];

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (escaped) {
        repaired += ch;
        escaped = false;
      } else if (ch === '\\') {
        repaired += ch;
        escaped = true;
      } else if (ch === '"') {
        repaired += ch;
        inStr = false;
      } else if (ch === '\n') {
        repaired += '\\n';
      } else if (ch === '\r') {
        // skip
      } else if (ch === '\t') {
        repaired += '\\t';
      } else {
        repaired += ch;
      }
      continue;
    }

    if (ch === '"') {
      inStr = true;
      repaired += ch;
    } else if (ch === '{') {
      stack.push('}');
      repaired += ch;
    } else if (ch === '[') {
      stack.push(']');
      repaired += ch;
    } else if (ch === '}' || ch === ']') {
      if (stack.length > 0 && stack[stack.length - 1] === ch) {
        stack.pop();
      }
      repaired += ch;
    } else {
      repaired += ch;
    }
  }

  if (inStr) repaired += '"';
  repaired = repaired.replace(/,\s*([}\]])/g, '$1').replace(/,\s*$/, '');
  while (stack.length > 0) {
    repaired += stack.pop();
  }

  try {
    const parsed = JSON.parse(repaired);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through
  }
  return null;
}

function extractPartialStringField(raw: string, field: string): string | undefined {
  const re = new RegExp(`"${field}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, 's');
  const m = re.exec(raw);
  if (!m?.[1]) return undefined;
  return m[1]
    .replace(/\\n/g, '\n')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\')
    .trim();
}

function normalizeCharacterPatch(
  raw: unknown,
  defaultMode: 'update' | 'create',
  fallbackPromptSource?: Record<string, unknown> | null
): CopilotCharacterPatch | undefined {
  const baseObj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;

  // Allow fixed prompt / authorNote specified at top-level or proposal root even if `character` was omitted
  const topFixed = fallbackPromptSource
    ? pickFirstStr(fallbackPromptSource, FIXED_PROMPT_KEYS)
    : undefined;
  const topPostHistory = fallbackPromptSource
    ? pickFirstStr(fallbackPromptSource, POST_HISTORY_KEYS)
    : undefined;

  if (!baseObj && !topFixed && !topPostHistory) return undefined;
  const obj: Record<string, unknown> = baseObj || {};
  const mode =
    obj.mode === 'create' ? 'create' : obj.mode === 'update' ? 'update' : defaultMode;

  const outfitsRaw = Array.isArray(obj.visualOutfits) ? obj.visualOutfits : undefined;
  const visualOutfits = outfitsRaw
    ? outfitsRaw
        .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
        .map((o) => ({
          name: coerceStr(o.name) || '기본 의상',
          prompt:
            sanitizeBaseVisualTags(coerceStr(o.prompt)) ||
            coerceStr(o.prompt) ||
            '',
        }))
        .filter((o) => o.name || o.prompt)
    : undefined;

  const rawVis = coerceStr(obj.visualAppearance ?? obj.visual_appearance);

  // Normalize all fixed prompt alias keys (`fixedPrompt`, `systemPrompt`, `characterPrompt`, `authorNote`, etc.)
  const explicitMainPrompt =
    pickFirstStr(obj, [
      'fixedPrompt',
      'fixed_prompt',
      'systemPrompt',
      'system_prompt',
      'characterPrompt',
      'character_prompt',
      'charPrompt',
      'char_prompt',
      'characterInstructions',
      'instructions',
    ]) || topFixed;
  const authorNote =
    pickFirstStr(obj, ['authorNote', 'author_note']) ||
    (fallbackPromptSource
      ? pickFirstStr(fallbackPromptSource, ['authorNote', 'author_note'])
      : undefined);
  const explicitPostHistory =
    pickFirstStr(obj, POST_HISTORY_KEYS) || topPostHistory;

  const resolvedFixedPrompt = explicitMainPrompt || authorNote;
  const resolvedPostHistory =
    explicitPostHistory ||
    (explicitMainPrompt && authorNote && authorNote !== explicitMainPrompt
      ? authorNote
      : undefined);

  const firstMessage = pickFirstStr(obj, ['firstMessage', 'first_message', 'greeting', 'firstMes']);
  const mesExample = pickFirstStr(obj, ['mesExample', 'mes_example', 'exampleDialogue', 'examples']);
  const creatorNotes = pickFirstStr(obj, ['creatorNotes', 'creator_notes']);
  const alternateGreetings = coerceStrList(obj.alternateGreetings ?? obj.alternate_greetings);

  const patch: CopilotCharacterPatch = {
    mode,
    ...(coerceStr(obj.name) ? { name: coerceStr(obj.name) } : {}),
    ...(coerceStrAllowEmpty(obj.subtitle) !== undefined
      ? { subtitle: coerceStrAllowEmpty(obj.subtitle) }
      : {}),
    ...(coerceStrList(obj.tags) ? { tags: coerceStrList(obj.tags) } : {}),
    ...(coerceStr(obj.personality) ? { personality: coerceStr(obj.personality) } : {}),
    ...(coerceStr(obj.description) ? { description: coerceStr(obj.description) } : {}),
    ...(coerceStr(obj.scenario) ? { scenario: coerceStr(obj.scenario) } : {}),
    ...(firstMessage ? { firstMessage } : {}),
    ...(alternateGreetings ? { alternateGreetings } : {}),
    ...(mesExample ? { mesExample } : {}),
    ...(resolvedFixedPrompt
      ? { fixedPrompt: resolvedFixedPrompt, systemPrompt: resolvedFixedPrompt }
      : {}),
    ...(resolvedPostHistory ? { postHistoryInstructions: resolvedPostHistory } : {}),
    ...(creatorNotes ? { creatorNotes } : {}),
    ...(rawVis ? { visualAppearance: sanitizeBaseVisualTags(rawVis) || rawVis } : {}),
    ...(visualOutfits && visualOutfits.length > 0 ? { visualOutfits } : {}),
  };

  const hasAnyField = Object.keys(patch).some((k) => k !== 'mode');
  return hasAnyField ? patch : undefined;
}

function normalizeWorldviewPatch(
  raw: unknown,
  defaultMode: 'update' | 'create'
): CopilotWorldviewPatch | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const mode =
    obj.mode === 'create' ? 'create' : obj.mode === 'update' ? 'update' : defaultMode;
  const patch: CopilotWorldviewPatch = {
    mode,
    ...(coerceStr(obj.name) ? { name: coerceStr(obj.name) } : {}),
    ...(coerceStr(obj.description) ? { description: coerceStr(obj.description) } : {}),
    ...(coerceStr(obj.scenario) ? { scenario: coerceStr(obj.scenario) } : {}),
  };
  return Object.keys(patch).some((k) => k !== 'mode') ? patch : undefined;
}

function unwrapLoreContainer(raw: unknown): unknown[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.entries)) return obj.entries;
    if (obj.entries && typeof obj.entries === 'object') {
      return Object.values(obj.entries as Record<string, unknown>);
    }
    if (Array.isArray(obj.items)) return obj.items;
    if (Array.isArray(obj.lorebook)) return obj.lorebook;
    if (Array.isArray(obj.loreEntries)) return obj.loreEntries;
    // Dictionary keyed by numeric or string IDs (SillyTavern worldInfo format)
    const vals = Object.values(obj);
    if (
      vals.length > 0 &&
      vals.every((v) => v && typeof v === 'object' && !Array.isArray(v))
    ) {
      return vals;
    }
  }
  return [];
}

function normalizeLoreProposals(
  raw: unknown,
  defaultTarget: 'character' | 'worldview' = 'character'
): CopilotLoreProposal[] | undefined {
  const rawItems = unwrapLoreContainer(raw);
  if (rawItems.length === 0) return undefined;
  const out: CopilotLoreProposal[] = [];
  rawItems.forEach((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return;
    const obj = item as Record<string, unknown>;
    const name = pickFirstStr(obj, ['name', 'title', 'comment', 'topic']);
    const content = pickFirstStr(obj, ['content', 'description', 'entry', 'text', 'body']);
    if (!name && !content) return;
    const keys =
      coerceStrList(obj.keys ?? obj.keywords ?? obj.triggers ?? obj.key) ||
      (name ? [name] : []);
    const aliases =
      coerceStrList(obj.aliases ?? obj.synonyms ?? obj.secondaryKeys ?? obj.secondary_keys) || [];
    const enabled =
      typeof obj.enabled === 'boolean'
        ? obj.enabled
        : typeof obj.disable === 'boolean'
          ? !obj.disable
          : true;
    const alwaysActive = Boolean(obj.alwaysActive ?? obj.constant ?? obj.always_active);
    out.push({
      tempId:
        coerceStr(obj.tempId) ||
        `prop-lore-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      target:
        obj.target === 'worldview'
          ? 'worldview'
          : obj.target === 'character'
            ? 'character'
            : defaultTarget,
      action: obj.action === 'update' ? 'update' : 'add',
      ...(coerceStr(obj.targetEntryId ?? obj.id)
        ? { targetEntryId: coerceStr(obj.targetEntryId ?? obj.id) }
        : {}),
      name: name || keys[0] || `새 설정 항목 ${idx + 1}`,
      category: normalizeLoreCategory(obj.category ?? obj.folder),
      keys,
      aliases,
      content: content || '',
      enabled,
      alwaysActive,
    });
  });
  return out.length > 0 ? out : undefined;
}

function collectLoreProposalsFromSources(
  sources: Array<{ obj: Record<string, unknown> | null | undefined; defaultTarget: 'character' | 'worldview' }>
): CopilotLoreProposal[] | undefined {
  const combined: CopilotLoreProposal[] = [];
  const seen = new Set<string>();

  for (const { obj, defaultTarget } of sources) {
    if (!obj || typeof obj !== 'object') continue;
    for (const key of LORE_CONTAINER_KEYS) {
      if (!(key in obj) || obj[key] == null) continue;
      const list = normalizeLoreProposals(obj[key], defaultTarget);
      if (!list) continue;
      for (const entry of list) {
        const dedupeKey = `${entry.target}::${entry.name.trim().toLowerCase()}::${entry.content.trim().slice(0, 80).toLowerCase()}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        combined.push(entry);
      }
    }
  }

  return combined.length > 0 ? combined : undefined;
}

function normalizeConflicts(raw: unknown): CopilotConflictWarning[] {
  if (!Array.isArray(raw)) return [];
  const out: CopilotConflictWarning[] = [];
  raw.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as Record<string, unknown>;
    const title = coerceStr(obj.title);
    const detail = coerceStr(obj.detail ?? obj.reason);
    if (!title && !detail) return;
    out.push({
      id: `llm-conf-${idx}-${Date.now()}`,
      severity: obj.severity === 'info' ? 'info' : 'warn',
      target:
        obj.target === 'worldview'
          ? 'worldview'
          : obj.target === 'lorebook'
            ? 'lorebook'
            : 'character',
      title: title || '기존 설정과 확인 필요',
      detail: detail || '',
      ...(coerceStr(obj.sourceTitle) ? { sourceTitle: coerceStr(obj.sourceTitle) } : {}),
    });
  });
  return out;
}

function hasAnyKey(obj: Record<string, unknown>, keys: string[]): boolean {
  return keys.some((k) => k in obj && obj[k] != null);
}

export function parseCopilotResponseSafe(
  rawText: string,
  defaultMode: 'update' | 'create'
): CopilotParsedResponse {
  const cleanRaw = (rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
    .trim();

  let parsedObj: Record<string, unknown> | null = null;

  try {
    const res = extractJsonFromLlm<unknown>(cleanRaw, { debugLabel: 'copilot' });
    if (res && typeof res === 'object' && !Array.isArray(res)) {
      parsedObj = res as Record<string, unknown>;
    }
  } catch {
    parsedObj = tryRepairTruncatedJson(cleanRaw);
  }

  if (parsedObj) {
    const rawProp =
      parsedObj.proposal &&
      typeof parsedObj.proposal === 'object' &&
      !Array.isArray(parsedObj.proposal)
        ? (parsedObj.proposal as Record<string, unknown>)
        : null;

    const looksLikeFlatCharacter = Boolean(
      parsedObj.name ||
        parsedObj.description ||
        parsedObj.personality ||
        parsedObj.firstMessage ||
        parsedObj.first_message ||
        parsedObj.scenario ||
        hasAnyKey(parsedObj, FIXED_PROMPT_KEYS) ||
        hasAnyKey(parsedObj, POST_HISTORY_KEYS)
    );
    const hasTopLore = hasAnyKey(parsedObj, LORE_CONTAINER_KEYS);

    const effectivePropObj: Record<string, unknown> | null =
      rawProp ||
      (parsedObj.character || parsedObj.worldview || hasTopLore || looksLikeFlatCharacter
        ? parsedObj
        : null);

    const rawCharCandidate =
      effectivePropObj?.character &&
      typeof effectivePropObj.character === 'object' &&
      !Array.isArray(effectivePropObj.character)
        ? (effectivePropObj.character as Record<string, unknown>)
        : rawProp &&
            (rawProp.name ||
              rawProp.description ||
              rawProp.personality ||
              hasAnyKey(rawProp, FIXED_PROMPT_KEYS))
          ? rawProp
          : !rawProp && !parsedObj.character && looksLikeFlatCharacter
            ? parsedObj
            : null;

    const fallbackPromptSource: Record<string, unknown> | null = {
      ...(parsedObj || {}),
      ...(rawProp || {}),
    };

    const charPatch = normalizeCharacterPatch(
      rawCharCandidate,
      defaultMode,
      fallbackPromptSource
    );
    const worldPatch = effectivePropObj
      ? normalizeWorldviewPatch(effectivePropObj.worldview, defaultMode)
      : undefined;

    const rawWorldObj =
      effectivePropObj?.worldview &&
      typeof effectivePropObj.worldview === 'object' &&
      !Array.isArray(effectivePropObj.worldview)
        ? (effectivePropObj.worldview as Record<string, unknown>)
        : null;

    const loreList = collectLoreProposalsFromSources([
      { obj: rawProp, defaultTarget: 'character' },
      { obj: rawCharCandidate, defaultTarget: 'character' },
      { obj: rawWorldObj, defaultTarget: 'worldview' },
      { obj: parsedObj, defaultTarget: 'character' },
    ]);

    const llmConflicts = [
      ...normalizeConflicts(parsedObj.conflicts),
      ...normalizeConflicts(effectivePropObj?.conflicts),
    ];

    const hasProposal = Boolean(charPatch || worldPatch || (loreList && loreList.length > 0));
    const reply =
      coerceStr(parsedObj.reply) ||
      coerceStr(parsedObj.message) ||
      (hasProposal
        ? '요청하신 내용을 검토 카드로 정리했습니다. 변경안을 확인하고 적용해 주세요.'
        : '설정을 확인했습니다. 원하는 수정 방향을 말씀해 주세요.');

    const proposal: WorkshopCopilotProposal | undefined = hasProposal
      ? {
          id: `prop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          summary:
            coerceStr(effectivePropObj?.summary) ||
            (charPatch?.name ? `${charPatch.name} 변경안` : '설정 제안 카드'),
          ...(charPatch ? { character: charPatch } : {}),
          ...(worldPatch ? { worldview: worldPatch } : {}),
          ...(loreList ? { lorebooks: loreList } : {}),
          conflicts: llmConflicts,
        }
      : undefined;

    return {
      reply,
      proposal,
      partialPatch: Boolean(parsedObj.partialPatch),
      needsRetry: false,
    };
  }

  // Fallback Stage 3/4: recover fields from broken JSON
  const looksLikeBrokenJson =
    cleanRaw.includes('{') &&
    (cleanRaw.includes('"proposal"') ||
      cleanRaw.includes('"character"') ||
      cleanRaw.includes('"lorebook"') ||
      cleanRaw.includes('"lorebooks"') ||
      cleanRaw.includes('"fixedPrompt"') ||
      cleanRaw.includes('"reply"'));

  const partialReply = extractPartialStringField(cleanRaw, 'reply');
  const partialName = extractPartialStringField(cleanRaw, 'name');
  const partialDesc = extractPartialStringField(cleanRaw, 'description');
  const partialPers = extractPartialStringField(cleanRaw, 'personality');
  const partialFixed =
    extractPartialStringField(cleanRaw, 'fixedPrompt') ||
    extractPartialStringField(cleanRaw, 'systemPrompt') ||
    extractPartialStringField(cleanRaw, 'characterPrompt') ||
    extractPartialStringField(cleanRaw, 'authorNote');
  const partialFirst = extractPartialStringField(cleanRaw, 'firstMessage');
  const partialScenario = extractPartialStringField(cleanRaw, 'scenario');

  if (partialName || partialDesc || partialPers || partialFixed || partialFirst || partialScenario) {
    return {
      reply:
        partialReply ||
        '응답 형식 일부가 불완전해 추출 가능한 초안만 복구했습니다.',
      proposal: {
        id: `prop-rec-${Date.now()}`,
        summary: `${partialName || '복구된'} 초안`,
        character: {
          mode: defaultMode,
          ...(partialName ? { name: partialName } : {}),
          ...(partialPers ? { personality: partialPers } : {}),
          ...(partialDesc ? { description: partialDesc } : {}),
          ...(partialScenario ? { scenario: partialScenario } : {}),
          ...(partialFirst ? { firstMessage: partialFirst } : {}),
          ...(partialFixed ? { fixedPrompt: partialFixed, systemPrompt: partialFixed } : {}),
        },
        conflicts: [],
      },
      partialPatch: false,
      needsRetry: false,
    };
  }

  const proseReply = partialReply || cleanRaw.replace(/```[\s\S]*?```/g, '').trim();
  return {
    reply: proseReply || '응답을 정리하지 못했습니다. 다시 한 번 요청해 주세요.',
    proposal: undefined,
    partialPatch: false,
    needsRetry: looksLikeBrokenJson,
  };
}

export function mergeCopilotProposal(
  prev: WorkshopCopilotProposal,
  incoming: WorkshopCopilotProposal
): WorkshopCopilotProposal {
  const mergedChar: CopilotCharacterPatch | undefined =
    prev.character || incoming.character
      ? {
          ...(prev.character || { mode: incoming.character?.mode || 'update' }),
          ...(incoming.character || {}),
        }
      : undefined;

  const mergedWorld: CopilotWorldviewPatch | undefined =
    prev.worldview || incoming.worldview
      ? {
          ...(prev.worldview || { mode: incoming.worldview?.mode || 'update' }),
          ...(incoming.worldview || {}),
        }
      : undefined;

  let mergedLore: CopilotLoreProposal[] | undefined = prev.lorebooks
    ? [...prev.lorebooks]
    : undefined;

  if (incoming.lorebooks && incoming.lorebooks.length > 0) {
    const base = mergedLore ? [...mergedLore] : [];
    for (const item of incoming.lorebooks) {
      const itemNameNorm = item.name.trim().toLowerCase();
      const matchIdx = base.findIndex(
        (existing) =>
          existing.tempId === item.tempId ||
          (item.targetEntryId && existing.targetEntryId === item.targetEntryId) ||
          (itemNameNorm.length > 0 && existing.name.trim().toLowerCase() === itemNameNorm)
      );
      if (matchIdx >= 0) {
        base[matchIdx] = {
          ...base[matchIdx],
          ...item,
          tempId: base[matchIdx].tempId,
        };
      } else {
        base.push(item);
      }
    }
    mergedLore = base;
  }

  return {
    id: incoming.id || prev.id,
    summary: incoming.summary || prev.summary,
    ...(mergedChar ? { character: mergedChar } : {}),
    ...(mergedWorld ? { worldview: mergedWorld } : {}),
    ...(mergedLore ? { lorebooks: mergedLore } : {}),
    conflicts: incoming.conflicts,
  };
}

export function detectCopilotResponseIssue(
  rawResponse: string,
  parsed: CopilotParsedResponse
): { issueKind?: CopilotResponseIssue; issueDetail?: string } {
  return coreDetectCopilotResponseIssue(rawResponse, parsed as never);
}

export function detectProposalConflicts(
  proposal: WorkshopCopilotProposal,
  activeChar: CharacterCard | null,
  activeWorldview: GroupWorldview | null,
  ragResult: UnifiedRagResult | null
): CopilotConflictWarning[] {
  return coreDetectProposalConflicts(proposal as never, activeChar, activeWorldview, ragResult);
}

/**
 * Formats clear user-facing summary feedback whenever Copilot applies fixed prompt and/or lorebook entries.
 */
export function buildCopilotApplyFeedback(opts: {
  hasFixedPrompt?: boolean;
  loreCount?: number;
  fallbackLabel?: string;
}): string {
  const parts: string[] = [];
  if (opts.hasFixedPrompt) {
    parts.push('고정 프롬프트 반영됨');
  }
  if (opts.loreCount && opts.loreCount > 0) {
    parts.push(`로어북 ${opts.loreCount}개 반영됨`);
  }
  if (parts.length > 0) {
    return parts.join(' · ');
  }
  return opts.fallbackLabel || '변경안 반영됨';
}
