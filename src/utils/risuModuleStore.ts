import type {
  CharacterCard,
  CharxAsset,
  ChatSession,
  GroupChatSession,
  LorebookEntry,
  RegexScript,
  RisuModule,
} from '../types/studio';
import { parseRisumBuffer } from './fileParsers';
import { parseRisuCustomToggles } from './risupCodec';
import { idbGetValue, idbSetValue, PERSIST_KEYS } from './studioPersistenceIdb';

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
      const phase: RegexScript['phase'] =
        rawType === 'editinput' ||
        rawType === 'editoutput' ||
        rawType === 'editdisplay' ||
        rawType === 'editprocess'
          ? rawType
          : 'editdisplay';
      const pattern = String(r.pattern ?? r.in ?? '');
      if (!pattern) return null;
      return {
        id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `${prefix}-rx-${idx}`,
        name: String(r.name || r.comment || `정규식 #${idx + 1}`),
        phase,
        pattern,
        flags: String(r.flags ?? r.flag ?? 'g'),
        replacement: String(r.replacement ?? r.out ?? ''),
        enabled: r.enabled !== false && r.disable !== true,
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

  return {
    id,
    name,
    description: String(inner.description || '').trim(),
    namespace: typeof inner.namespace === 'string' ? inner.namespace.trim() || undefined : undefined,
    version: typeof inner.version === 'string' ? inner.version.trim() || undefined : undefined,
    enabledGlobally: inner.enabledGlobally !== false,
    lorebook: normalizeLorebookList(inner.lorebook, id),
    regexScripts: normalizeRegexList(inner.regexScripts ?? inner.regex, id),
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
  return allModules.filter((m) => isRisuModuleActiveForContext(m, character, session));
}

export interface CompiledModulesBundle {
  lorebook: LorebookEntry[];
  regexScripts: RegexScript[];
  backgroundHTML: string;
  toggleValues: Record<string, string>;
  assets: CharxAsset[];
  enabledModuleNames: string[];
}

export function compileActiveModulesBundle(activeModules: RisuModule[]): CompiledModulesBundle {
  const lorebook: LorebookEntry[] = [];
  const regexScripts: RegexScript[] = [];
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
    backgroundHTML: bgParts.join('\n'),
    toggleValues,
    assets,
    enabledModuleNames,
  };
}
