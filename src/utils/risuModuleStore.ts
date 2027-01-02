import { estimateTextTokens } from '@rona/core-ai';
import type {
  CharacterCard,
  CharxAsset,
  ChatSession,
  GroupChatSession,
  LorebookEntry,
  RegexScript,
  RisuModule,
  RisuTriggerScript,
} from '../types/studio';
import { parseRisumBuffer, parseTriggerScripts } from './fileParsers.ts';
import { evaluateRisuCbs, type ExtendedCbsEvalContext } from './risuRenderer.ts';
import { parseRisuCustomToggles } from './risupCodec.ts';
import { idbGetValue, idbSetValue, PERSIST_KEYS } from './studioPersistenceIdb.ts';

const LS_KEY = 'kora_risu_modules_v1';

function makeModuleId(name: string): string {
  const slug = (name || 'mod')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return `rmod-${slug || 'mod'}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeLorebookList(raw: unknown, prefix: string): LorebookEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const rawKeys = r.keys ?? r.key;
    const keys: string[] = Array.isArray(rawKeys)
      ? rawKeys.map((k) => String(k).trim()).filter(Boolean)
      : typeof rawKeys === 'string'
        ? rawKeys
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean)
        : [];
    const rawSec = r.secondaryKeys ?? r.secondkey;
    const secondaryKeys: string[] | undefined = Array.isArray(rawSec)
      ? rawSec.map((k) => String(k).trim()).filter(Boolean)
      : typeof rawSec === 'string' && rawSec.trim()
        ? rawSec
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean)
        : undefined;
    return {
      id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `${prefix}-lore-${idx}`,
      name: String(r.name || r.comment || `로어북 #${idx + 1}`),
      keys,
      secondaryKeys,
      selective: Boolean(r.selective),
      content: String(r.content || ''),
      enabled: r.enabled !== false && r.disable !== true,
      alwaysActive: Boolean(r.alwaysActive ?? r.alwaysInclude ?? r.constant),
      constant: Boolean(r.constant ?? r.alwaysActive ?? r.alwaysInclude),
      insertionOrder:
        typeof r.insertionOrder === 'number' && Number.isFinite(r.insertionOrder)
          ? r.insertionOrder
          : typeof r.insertorder === 'number' && Number.isFinite(r.insertorder)
            ? r.insertorder
            : typeof r.priority === 'number' && Number.isFinite(r.priority)
              ? r.priority
              : 100,
      useRegex: Boolean(r.useRegex),
      caseSensitive: Boolean(r.caseSensitive),
      category:
        r.category === 'character' ||
        r.category === 'location' ||
        r.category === 'faction' ||
        r.category === 'event' ||
        r.category === 'rule' ||
        r.category === 'general'
          ? r.category
          : undefined,
    };
  });
}

function normalizeRegexList(raw: unknown, prefix: string): RegexScript[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item, idx) => {
      const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const rawType = String(r.phase || r.type || 'editdisplay').trim().toLowerCase();
      const phase = (
        rawType === 'editinput' ||
        rawType === 'editoutput' ||
        rawType === 'editdisplay' ||
        rawType === 'editprocess' ||
        rawType === 'regenerate'
          ? rawType
          : 'editdisplay'
      ) as RegexScript['phase'];
      const pattern = String(r.pattern ?? r.in ?? '');
      if (!pattern) return null;
      const flags =
        r.ableFlag === false
          ? 'g'
          : String(r.flags ?? r.flag ?? 'g');
      return {
        id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `${prefix}-rx-${idx}`,
        name: String(r.name || r.comment || `정규식 ${idx + 1}`),
        phase,
        pattern,
        flags: flags || 'g',
        replacement: String(r.replacement ?? r.out ?? ''),
        enabled: r.enabled !== false && r.disable !== true && r.disabled !== true,
      };
    })
    .filter((x): x is RegexScript => x !== null);
}

export function normalizeRisuModuleObject(
  raw: Record<string, unknown>,
  fallbackName = '가져온 모듈'
): RisuModule {
  const inner =
    raw.type === 'risuModule' && raw.module && typeof raw.module === 'object'
      ? (raw.module as Record<string, unknown>)
      : raw.module && typeof raw.module === 'object' && !raw.lorebook && !raw.regex
        ? (raw.module as Record<string, unknown>)
        : raw;
  const now = new Date().toISOString();
  const name = String(inner.name || fallbackName).trim() || fallbackName;
  const id =
    typeof inner.id === 'string' && inner.id.trim()
      ? inner.id.trim()
      : makeModuleId(name);
  const customModuleToggle =
    typeof inner.customModuleToggle === 'string' ? inner.customModuleToggle : undefined;
  const savedToggleValues =
    inner.toggleValues && typeof inner.toggleValues === 'object'
      ? (inner.toggleValues as Record<string, string>)
      : {};
  const parsedToggles = customModuleToggle
    ? parseRisuCustomToggles(customModuleToggle, savedToggleValues, `mtgl-${id.slice(-6)}`)
    : {
        toggles: Array.isArray(inner.toggles) ? (inner.toggles as RisuModule['toggles']) || [] : [],
        initialValues: { ...savedToggleValues },
      };

  const priorityRaw = Number(inner.priority);
  const priority = Number.isFinite(priorityRaw) ? Math.round(priorityRaw) : undefined;

  return {
    id,
    name,
    description: String(inner.description || '').trim(),
    namespace: typeof inner.namespace === 'string' ? inner.namespace.trim() || undefined : undefined,
    version: typeof inner.version === 'string' ? inner.version.trim() || undefined : undefined,
    ...(priority !== undefined ? { priority } : {}),
    enabledGlobally: inner.enabledGlobally !== false,
    lorebook: normalizeLorebookList(inner.lorebook, id),
    regexScripts: normalizeRegexList(inner.regexScripts ?? inner.regex, id),
    ...(parseTriggerScripts(inner.triggerscripts ?? inner.triggerscript ?? inner.trigger).length > 0
      ? { triggerscripts: parseTriggerScripts(inner.triggerscripts ?? inner.triggerscript ?? inner.trigger) }
      : {}),
    backgroundHTML: String(inner.backgroundHTML ?? inner.backgroundEmbedding ?? '').trim(),
    customModuleToggle,
    toggles: parsedToggles.toggles,
    toggleValues: parsedToggles.initialValues,
    assets: Array.isArray(inner.assets)
      ? (inner.assets as unknown[]).filter(
          (a): a is CharxAsset =>
            Boolean(a && typeof a === 'object' && 'name' in a && 'dataUrl' in a)
        )
      : [],
    hideIcon: Boolean(inner.hideIcon),
    lowLevelAccess: Boolean(inner.lowLevelAccess),
    createdAt: typeof inner.createdAt === 'string' ? inner.createdAt : now,
    updatedAt: typeof inner.updatedAt === 'string' ? inner.updatedAt : now,
  };
}

export async function parseRisuModuleBytes(
  bytes: Uint8Array,
  fileName = 'module'
): Promise<RisuModule> {
  const lower = fileName.toLowerCase();
  const baseName = fileName.replace(/\.[^.]+$/, '') || '가져온 모듈';
  const now = new Date().toISOString();

  // Binary .risum format (magic 111, version 0)
  if (lower.endsWith('.risum') || (bytes.length > 8 && bytes[0] === 111 && bytes[1] === 0)) {
    const parsed = await parseRisumBuffer(bytes);
    if (!parsed) {
      throw new Error('유효한 RisuAI 모듈(.risum) 파일이 아닙니다.');
    }
    const id = makeModuleId(parsed.name || baseName);
    const toggleSpec = parsed.customModuleToggle || '';
    const parsedToggles = toggleSpec
      ? parseRisuCustomToggles(toggleSpec, {}, `mtgl-${id.slice(-6)}`)
      : { toggles: [], initialValues: {} };
    return {
      id,
      name: parsed.name || baseName,
      description: parsed.description || '',
      enabledGlobally: true,
      lorebook: parsed.lorebook || [],
      regexScripts: parsed.regexScripts || [],
      ...(parsed.triggerscripts && parsed.triggerscripts.length > 0
        ? { triggerscripts: parsed.triggerscripts }
        : {}),
      backgroundHTML: parsed.backgroundHTML || '',
      customModuleToggle: toggleSpec || undefined,
      toggles: parsedToggles.toggles,
      toggleValues: parsedToggles.initialValues,
      assets: parsed.assets || [],
      createdAt: now,
      updatedAt: now,
    };
  }

  // JSON module format
  const text = new TextDecoder('utf-8').decode(bytes);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('유효한 JSON 또는 .risum 모듈 파일이 아닙니다.');
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new Error('모듈 파일 형식이 올바르지 않습니다.');
  }
  return normalizeRisuModuleObject(json as Record<string, unknown>, baseName);
}

export async function parseRisuModuleFile(file: File): Promise<RisuModule> {
  const buf = await file.arrayBuffer();
  return parseRisuModuleBytes(new Uint8Array(buf), file.name);
}

export function exportRisuModuleJson(mod: RisuModule): string {
  return JSON.stringify(
    {
      type: 'risuModule',
      module: {
        id: mod.id,
        name: mod.name,
        description: mod.description,
        namespace: mod.namespace || '',
        version: mod.version || '1.0',
        lorebook: mod.lorebook.map((l) => ({
          key: l.keys.join(', '),
          secondkey: l.secondaryKeys?.join(', ') || '',
          insertorder: l.insertionOrder ?? 100,
          comment: l.name,
          content: l.content,
          alwaysActive: Boolean(l.alwaysActive ?? l.constant),
          selective: Boolean(l.selective),
          useRegex: Boolean(l.useRegex),
          enabled: l.enabled,
        })),
        regex: mod.regexScripts.map((r) => ({
          comment: r.name,
          in: r.pattern,
          out: r.replacement,
          flag: r.flags,
          type: r.phase,
          enabled: r.enabled,
        })),
        ...(mod.triggerscripts && mod.triggerscripts.length > 0
          ? { trigger: mod.triggerscripts }
          : {}),
        backgroundEmbedding: mod.backgroundHTML || '',
        customModuleToggle: mod.customModuleToggle || '',
        toggleValues: mod.toggleValues || {},
        hideIcon: Boolean(mod.hideIcon),
        lowLevelAccess: Boolean(mod.lowLevelAccess),
      },
    },
    null,
    2
  );
}

export async function loadRisuModulesFromStorage(): Promise<RisuModule[]> {
  try {
    const idbVal = await idbGetValue<RisuModule[]>(PERSIST_KEYS.RISU_MODULES);
    if (Array.isArray(idbVal)) return idbVal;
  } catch {
    /* fallback below */
  }
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as RisuModule[]) : [];
  } catch {
    return [];
  }
}

export async function saveRisuModulesToStorage(modules: RisuModule[]): Promise<void> {
  try {
    await idbSetValue(PERSIST_KEYS.RISU_MODULES, modules);
  } catch {
    /* ignore */
  }
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(modules));
  } catch {
    /* ignore quota errors when assets are large */
  }
}

/**
 * Resolves whether each module is active for the given character and chat/group session.
 * Priority: Session override > Character override > Global toggle.
 */
export function isRisuModuleActiveForContext(
  mod: RisuModule,
  character?: Pick<CharacterCard, 'enabledModuleIds' | 'disabledModuleIds'> | null,
  session?: Pick<ChatSession | GroupChatSession, 'enabledModuleIds' | 'disabledModuleIds'> | null
): boolean {
  if (session?.disabledModuleIds?.includes(mod.id)) return false;
  if (session?.enabledModuleIds?.includes(mod.id)) return true;
  if (character?.disabledModuleIds?.includes(mod.id)) return false;
  if (character?.enabledModuleIds?.includes(mod.id)) return true;
  return Boolean(mod.enabledGlobally);
}

export function resolveActiveRisuModules(
  allModules: RisuModule[],
  character?: Pick<CharacterCard, 'enabledModuleIds' | 'disabledModuleIds'> | null,
  session?: Pick<ChatSession | GroupChatSession, 'enabledModuleIds' | 'disabledModuleIds'> | null
): RisuModule[] {
  if (!Array.isArray(allModules) || allModules.length === 0) return [];
  return allModules
    .map((mod, index) => ({ mod, index }))
    .filter(({ mod }) => isRisuModuleActiveForContext(mod, character, session))
    .sort((a, b) => {
      const pa = typeof a.mod.priority === 'number' && Number.isFinite(a.mod.priority) ? a.mod.priority : Number.MAX_SAFE_INTEGER;
      const pb = typeof b.mod.priority === 'number' && Number.isFinite(b.mod.priority) ? b.mod.priority : Number.MAX_SAFE_INTEGER;
      if (pa !== pb) return pa - pb;
      return a.index - b.index;
    })
    .map(({ mod }) => mod);
}

const HAS_NESTED_QUANTIFIER_RE = /\([^)]*(?:[+*]|\{\d+,?\d*\})[^)]*\)[+*{]/;

function isSafeRegexPattern(pattern: string): boolean {
  return Boolean(pattern) && pattern.length <= 500 && !HAS_NESTED_QUANTIFIER_RE.test(pattern);
}

function testLoreKeyMatch(
  haystack: string,
  key: string,
  opts: { useRegex: boolean; caseSensitive: boolean }
): boolean {
  const trimmed = key.trim();
  if (!trimmed) return false;
  if (opts.useRegex) {
    let pattern = trimmed;
    let flags = opts.caseSensitive ? '' : 'i';
    const lit = trimmed.match(/^\/(.+)\/([gimsuy]*)$/);
    if (lit) {
      pattern = lit[1];
      flags = lit[2].replace(/g/g, '');
      if (!opts.caseSensitive && !flags.includes('i')) flags += 'i';
    }
    if (!isSafeRegexPattern(pattern)) return false;
    try {
      return new RegExp(pattern, flags).test(haystack);
    } catch {
      return false;
    }
  }
  return opts.caseSensitive
    ? haystack.includes(trimmed)
    : haystack.toLowerCase().includes(trimmed.toLowerCase());
}

/**
 * Matches active module lorebook entries honoring:
 * - `enabled !== false`
 * - `alwaysActive || constant`
 * - keyword / regex matching (`useRegex`, `caseSensitive`)
 * - selective secondary key AND condition (`selective && secondaryKeys?.length`)
 * - `insertionOrder` priority and `tokenBudget` cap
 */
export function matchModuleLorebookEntries(
  entries: LorebookEntry[],
  recentTexts: string[],
  opts: { scanDepth?: number; tokenBudget?: number; defaultCaseSensitive?: boolean } = {}
): LorebookEntry[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const scanDepth =
    typeof opts.scanDepth === 'number' && opts.scanDepth > 0
      ? Math.floor(opts.scanDepth)
      : 6;
  const tokenBudget =
    typeof opts.tokenBudget === 'number' && opts.tokenBudget > 0
      ? Math.floor(opts.tokenBudget)
      : 1500;
  const haystack = recentTexts
    .filter((t) => typeof t === 'string' && t.trim().length > 0)
    .slice(-scanDepth)
    .join('\n');

  const matched: LorebookEntry[] = [];
  for (const entry of entries) {
    if (!entry || entry.enabled === false || !entry.content?.trim()) continue;
    if (entry.alwaysActive || entry.constant) {
      matched.push(entry);
      continue;
    }
    const keys = (entry.keys || []).filter((k) => typeof k === 'string' && k.trim().length > 0);
    if (keys.length === 0 || !haystack) continue;
    const matchOpts = {
      useRegex: Boolean(entry.useRegex),
      caseSensitive: entry.caseSensitive ?? Boolean(opts.defaultCaseSensitive),
    };
    const primaryHit = keys.some((k) => testLoreKeyMatch(haystack, k, matchOpts));
    if (!primaryHit) continue;
    if (entry.selective && Array.isArray(entry.secondaryKeys) && entry.secondaryKeys.length > 0) {
      const secondaryHit = entry.secondaryKeys.some((k) => testLoreKeyMatch(haystack, k, matchOpts));
      if (!secondaryHit) continue;
    }
    matched.push(entry);
  }

  matched.sort((a, b) => (a.insertionOrder ?? 100) - (b.insertionOrder ?? 100));

  const selected: LorebookEntry[] = [];
  let usedTokens = 0;
  for (const entry of matched) {
    const tk = Math.max(1, estimateTextTokens(entry.content) + 8);
    if (selected.length > 0 && usedTokens + tk > tokenBudget) continue;
    if (usedTokens + tk > tokenBudget && !entry.alwaysActive && !entry.constant) continue;
    selected.push(entry);
    usedTokens += tk;
  }
  return selected;
}

/**
 * Applies regex scripts for all 5 phases (`editinput`, `editoutput`, `editdisplay`, `editprocess`, `regenerate`).
 * When `isRegenerate === true` and `phase === 'editoutput'`, applies `editoutput` first and then `regenerate`.
 * Evaluates CBS macros inside replacement strings when `cbsCtx` is provided.
 */
export function applyRisuModuleRegexScripts(
  text: string,
  scripts: RegexScript[],
  phase: RegexScript['phase'] | 'regenerate',
  opts?: { isRegenerate?: boolean; cbsCtx?: ExtendedCbsEvalContext }
): string {
  if (!text || !Array.isArray(scripts) || scripts.length === 0) return text;

  const phasesToRun: Array<RegexScript['phase'] | 'regenerate'> =
    opts?.isRegenerate && phase === 'editoutput' ? ['editoutput', 'regenerate'] : [phase];

  let working = text;
  const shielded: string[] = [];
  if (phase === 'editoutput') {
    working = working.replace(
      /<(send_image|reply|dream_state)[^>]*>[\s\S]*?<\/\1>/gi,
      (match) => {
        const token = `__ENVELOPE_SHIELD_${shielded.length}__`;
        shielded.push(match);
        return token;
      }
    );
  }

  for (const currentPhase of phasesToRun) {
    for (const script of scripts) {
      if (!script || script.enabled === false || script.phase !== currentPhase || !script.pattern) continue;
      if (!isSafeRegexPattern(script.pattern)) continue;
      try {
        const cleanFlags =
          Array.from(new Set((script.flags || 'g').replace(/[^gimsuy]/g, '').split(''))).join('') ||
          'g';
        const re = new RegExp(script.pattern, cleanFlags);
        const replacement = opts?.cbsCtx
          ? evaluateRisuCbs(script.replacement ?? '', opts.cbsCtx)
          : script.replacement ?? '';
        working = working.replace(re, replacement);
      } catch {
        // Ignore invalid user regex safely
      }
    }
  }

  shielded.forEach((orig, idx) => {
    working = working.replace(`__ENVELOPE_SHIELD_${idx}__`, () => orig);
  });

  return working;
}

export interface CompiledModulesBundle {
  lorebook: LorebookEntry[];
  regexScripts: RegexScript[];
  triggerscripts: RisuTriggerScript[];
  backgroundHTML: string;
  toggleValues: Record<string, string>;
  assets: CharxAsset[];
  enabledModuleNames: string[];
}

export function compileActiveModulesBundle(activeModules: RisuModule[]): CompiledModulesBundle {
  const lorebook: LorebookEntry[] = [];
  const regexScripts: RegexScript[] = [];
  const triggerscripts: RisuTriggerScript[] = [];
  const bgParts: string[] = [];
  const toggleValues: Record<string, string> = {};
  const assets: CharxAsset[] = [];
  const enabledModuleNames: string[] = [];

  for (const mod of activeModules) {
    enabledModuleNames.push(mod.name, mod.id);
    if (mod.namespace) enabledModuleNames.push(mod.namespace);
    for (const l of mod.lorebook || []) {
      if (l.enabled !== false) lorebook.push(l);
    }
    for (const r of mod.regexScripts || []) {
      if (r.enabled !== false) regexScripts.push(r);
    }
    for (const t of mod.triggerscripts || []) {
      if (t) triggerscripts.push(t);
    }
    if (mod.backgroundHTML?.trim()) {
      bgParts.push(mod.backgroundHTML.trim());
    }
    if (mod.toggleValues) {
      for (const [k, v] of Object.entries(mod.toggleValues)) {
        const str = String(v ?? '');
        toggleValues[k] = str;
        if (!k.startsWith('toggle_')) {
          toggleValues[`toggle_${k}`] = str;
        }
      }
    }
    for (const t of mod.toggles || []) {
      if (t.kind === 'divider' || t.kind === 'group' || t.kind === 'caption' || !t.key) continue;
      if (toggleValues[t.key] === undefined) {
        const val = t.value !== undefined ? String(t.value) : t.enabled ? '1' : '0';
        toggleValues[t.key] = val;
        if (!t.key.startsWith('toggle_')) {
          toggleValues[`toggle_${t.key}`] = val;
        }
      }
    }
    if (Array.isArray(mod.assets)) {
      assets.push(...mod.assets);
    }
  }

  return {
    lorebook,
    regexScripts,
    triggerscripts,
    backgroundHTML: bgParts.join('\n'),
    toggleValues,
    assets,
    enabledModuleNames,
  };
}
