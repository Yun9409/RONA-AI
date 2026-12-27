import { getActiveAiCoreRuntimeInfo } from '@rona/core-ai';
import type {
  CustomAgentEngineMode,
  EngineSettings,
  KoraCustomAgent,
  KoraCustomSkill,
  LocalModel,
  MlKitAgentToolId,
} from '../types/studio';
import { isNativeAndroidApp } from './nativeBridge.ts';
import {
  idbGetValue,
  PERSIST_KEYS,
  schedulePersistedWrite,
} from './studioPersistenceIdb.ts';

const AGENTS_LS_KEY = 'kora_custom_agents_v1';
const SKILLS_LS_KEY = 'kora_custom_skills_v1';
const ACTIVE_CHAT_AGENT_LS_KEY = 'kora_active_chat_agent_id_v1';
const ACTIVE_WORKSHOP_AGENT_LS_KEY = 'kora_active_workshop_agent_id_v1';
const AGENT_BINDINGS_UPDATED_AT_LS_KEY = 'kora_agent_bindings_updated_at_v1';
const SYNC_TOMBSTONES_LS_KEY = 'rona_sync_tombstones_v1';
const DEFAULT_SEED_UPDATED_AT = '1970-01-01T00:00:00.000Z';

const LEGACY_UTC_MINUTE_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/;

function parseAgentTimestampMs(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return Math.round(v);
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (!trimmed) return 0;
    const normalized = LEGACY_UTC_MINUTE_RE.test(trimmed)
      ? `${trimmed.replace(' ', 'T')}Z`
      : trimmed;
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed);
  }
  return 0;
}

function isAgentOrSkillTombstonedAt(key: string, entityUpdatedAt?: unknown): boolean {
  try {
    const raw = localStorage.getItem(SYNC_TOMBSTONES_LS_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Record<string, { deleted?: boolean; deletedAt?: number } | number>;
    const entry = parsed?.[key];
    if (!entry) return false;
    const deletedAt =
      typeof entry === 'number'
        ? entry
        : entry.deleted
          ? Number(entry.deletedAt) || 0
          : 0;
    if (deletedAt <= 0) return false;
    const entityTs = parseAgentTimestampMs(entityUpdatedAt);
    return deletedAt >= entityTs;
  } catch {
    return false;
  }
}

export const DEFAULT_CUSTOM_SKILLS: KoraCustomSkill[] = [
  {
    id: 'skill-lore-keeper',
    name: '로어북 정합성 검수',
    description: '캐릭터 설정과 세계관 로어북 모순을 방지하고 호칭·배경을 유지합니다.',
    trigger: '대화 응답 생성 또는 세계관 설정 보강 시',
    instructions:
      '- 응답 작성 전 로어북과 장기 기억(LTM)에 기록된 인물 관계, 호칭, 장소 설정을 우선 확인하세요.\n- 기존 설정과 충돌하는 사실을 임의로 만들지 말고 자연스럽게 이어가세요.',
    enabled: true,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
  {
    id: 'skill-scene-director',
    name: '시네마틱 장면 묘사',
    description: '장면 조명·감정선·배경 디테일을 균형 있게 서술하고 이미지 프롬프트 태그를 준비합니다.',
    trigger: '스토리 전개, 장면 전환 또는 삽화 프롬프트 생성 시',
    instructions:
      '- 오감 묘사를 과하지 않게 1~2문장 섞어 현장감을 높이세요.\n- 이미지 태그 요청 시 영어 단부루/자연어 태그를 간결하게 정리하세요.',
    enabled: true,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
];

export const DEFAULT_CUSTOM_AGENTS: KoraCustomAgent[] = [
  {
    id: 'agent-story-assistant',
    name: '로어북·기억 보조 에이전트',
    icon: '🧭',
    description: '로어북과 장기기억 도구를 연결해 캐릭터 설정과 문맥을 유지하는 기본 에이전트',
    systemPrompt:
      '당신은 KORA의 스토리·롤플레이 보조 에이전트입니다. 필요한 경우 연결된 도구(로어북 검색, 장기기억 검색, 실시간 웹 검색, 장면 태그 준비)를 활용해 정확한 맥락을 바탕으로 자연스러운 한국어 응답을 작성하세요.',
    engineMode: 'inherit',
    toolIds: [
      'search_lorebook',
      'search_ltm',
      'search_knowledge_docs',
      'web_search',
      'read_webpage',
      'prepare_scene_prompt',
      'search_worldview_lore',
    ],
    skillIds: ['skill-lore-keeper'],
    temperature: 0.7,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
];

const LEGACY_SEED_STORY_ASSISTANT_DESC =
  '로어북과 장기기억 도구를 연결해 캐릭터 설정과 문맥을 정밀하게 유지하는 기본 에이전트';
const LEGACY_SEED_STORY_ASSISTANT_PROMPT =
  '당신은 KORA의 지능형 스토리·롤플레이 보조 에이전트입니다. 필요한 경우 연결된 도구(로어북 검색, 장기기억 검색, 장면 태그 준비)를 활용해 정확한 맥락을 바탕으로 자연스러운 한국어 응답을 작성하세요.';
const LEGACY_SEED_STORY_ASSISTANT_PROMPT_V2 =
  '당신은 KORA의 스토리·롤플레이 보조 에이전트입니다. 필요한 경우 연결된 도구(로어북 검색, 장기기억 검색, 장면 태그 준비)를 활용해 정확한 맥락을 바탕으로 자연스러운 한국어 응답을 작성하세요.';
export const LEGACY_SEED_STORY_ASSISTANT_TOOL_IDS: MlKitAgentToolId[] = [
  'search_lorebook',
  'search_ltm',
  'prepare_scene_prompt',
  'search_worldview_lore',
];

export const LEGACY_SEED_STORY_ASSISTANT_TOOL_IDS_V2: MlKitAgentToolId[] = [
  'search_lorebook',
  'search_ltm',
  'web_search',
  'read_webpage',
  'prepare_scene_prompt',
  'search_worldview_lore',
];

export function normalizeCustomAgent(agent: KoraCustomAgent): KoraCustomAgent {
  if (!agent) return agent;
  const def = DEFAULT_CUSTOM_AGENTS.find((d) => d.id === agent.id);
  const toolIdsJson = JSON.stringify(agent.toolIds || []);
  const isDefaultSeedToolIds =
    Boolean(def) &&
    (toolIdsJson === JSON.stringify(def!.toolIds || []) ||
      toolIdsJson === JSON.stringify(LEGACY_SEED_STORY_ASSISTANT_TOOL_IDS) ||
      toolIdsJson === JSON.stringify(LEGACY_SEED_STORY_ASSISTANT_TOOL_IDS_V2));
  const isDefaultSeedCopy =
    Boolean(def) &&
    agent.id === 'agent-story-assistant' &&
    agent.name === def!.name &&
    (agent.description === def!.description ||
      agent.description === LEGACY_SEED_STORY_ASSISTANT_DESC) &&
    (agent.systemPrompt === def!.systemPrompt ||
      agent.systemPrompt === LEGACY_SEED_STORY_ASSISTANT_PROMPT ||
      agent.systemPrompt === LEGACY_SEED_STORY_ASSISTANT_PROMPT_V2) &&
    isDefaultSeedToolIds &&
    JSON.stringify(agent.skillIds || []) === JSON.stringify(def!.skillIds || []);

  if (def && isDefaultSeedCopy) {
    const needsInherit = agent.engineMode === 'aicore' || !agent.engineMode;
    const needsWebTools = toolIdsJson === JSON.stringify(LEGACY_SEED_STORY_ASSISTANT_TOOL_IDS);
    if (needsInherit || needsWebTools) {
      return {
        ...agent,
        engineMode: needsInherit ? 'inherit' : agent.engineMode,
        toolIds: needsWebTools ? [...def.toolIds] : agent.toolIds,
      };
    }
  }
  if (!agent.engineMode) {
    return {
      ...agent,
      engineMode: 'inherit',
    };
  }
  return agent;
}

export function formatAgentEngineModeLabel(mode?: CustomAgentEngineMode): string {
  switch (mode || 'inherit') {
    case 'inherit':
      return '메인 모델';
    case 'aicore':
      return 'AICore';
    case 'local':
      return '로컬 모델';
    case 'api':
      return '원격 API';
    default:
      return '메인 모델';
  }
}

type AgentHubListener = () => void;
const listeners = new Set<AgentHubListener>();

function emitAgentHubChange(): void {
  for (const fn of Array.from(listeners)) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
}

export function subscribeAgentHub(listener: AgentHubListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function loadCustomAgents(): KoraCustomAgent[] {
  const defaultList = () =>
    DEFAULT_CUSTOM_AGENTS.filter((a) => !isAgentOrSkillTombstonedAt(`presets:agent:${a.id}`, a.updatedAt)).map((a) => ({
      ...a,
      toolIds: [...a.toolIds],
      skillIds: [...a.skillIds],
    }));
  try {
    const raw = localStorage.getItem(AGENTS_LS_KEY);
    if (!raw) return defaultList();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaultList();
    return (parsed as KoraCustomAgent[])
      .filter((a) => a && !isAgentOrSkillTombstonedAt(`presets:agent:${a.id}`, a.updatedAt))
      .map(normalizeCustomAgent);
  } catch {
    return defaultList();
  }
}

export function saveCustomAgents(
  agents: KoraCustomAgent[],
  opts?: { silent?: boolean }
): void {
  try {
    localStorage.setItem(AGENTS_LS_KEY, JSON.stringify(agents));
  } catch {
    // ignore quota error
  }
  schedulePersistedWrite(PERSIST_KEYS.CUSTOM_AGENTS, agents, 150);
  if (!opts?.silent) {
    emitAgentHubChange();
  }
}

export function loadCustomSkills(): KoraCustomSkill[] {
  const defaultList = () =>
    DEFAULT_CUSTOM_SKILLS.filter((s) => !isAgentOrSkillTombstonedAt(`presets:skill:${s.id}`, s.updatedAt)).map((s) => ({ ...s }));
  try {
    const raw = localStorage.getItem(SKILLS_LS_KEY);
    if (!raw) return defaultList();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaultList();
    return (parsed as KoraCustomSkill[]).filter(
      (s) => s && !isAgentOrSkillTombstonedAt(`presets:skill:${s.id}`, s.updatedAt)
    );
  } catch {
    return defaultList();
  }
}

export function saveCustomSkills(
  skills: KoraCustomSkill[],
  opts?: { silent?: boolean }
): void {
  try {
    localStorage.setItem(SKILLS_LS_KEY, JSON.stringify(skills));
  } catch {
    // ignore quota error
  }
  schedulePersistedWrite(PERSIST_KEYS.CUSTOM_SKILLS, skills, 150);
  if (!opts?.silent) {
    emitAgentHubChange();
  }
}

export async function hydrateAgentHubFromIdb(): Promise<{
  agents: KoraCustomAgent[];
  skills: KoraCustomSkill[];
}> {
  const [idbAgents, idbSkills] = await Promise.all([
    idbGetValue<KoraCustomAgent[]>(PERSIST_KEYS.CUSTOM_AGENTS),
    idbGetValue<KoraCustomSkill[]>(PERSIST_KEYS.CUSTOM_SKILLS),
  ]);
  const agents = Array.isArray(idbAgents)
    ? idbAgents
        .filter((a) => a && !isAgentOrSkillTombstonedAt(`presets:agent:${a.id}`, a.updatedAt))
        .map(normalizeCustomAgent)
    : loadCustomAgents();
  const skills = Array.isArray(idbSkills)
    ? idbSkills.filter((s) => s && !isAgentOrSkillTombstonedAt(`presets:skill:${s.id}`, s.updatedAt))
    : loadCustomSkills();
  try {
    if (Array.isArray(idbAgents)) localStorage.setItem(AGENTS_LS_KEY, JSON.stringify(agents));
    if (Array.isArray(idbSkills)) localStorage.setItem(SKILLS_LS_KEY, JSON.stringify(skills));
  } catch {
    // ignore
  }
  emitAgentHubChange();
  return { agents, skills };
}

export function loadAgentBindingsUpdatedAt(): number {
  try {
    const n = Number(localStorage.getItem(AGENT_BINDINGS_UPDATED_AT_LS_KEY) || '0');
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  } catch {
    return 0;
  }
}

export function saveAgentBindingsUpdatedAt(ts: number): void {
  try {
    if (Number.isFinite(ts) && ts > 0) {
      localStorage.setItem(AGENT_BINDINGS_UPDATED_AT_LS_KEY, String(Math.round(ts)));
    }
  } catch {
    // ignore
  }
}

export function loadActiveChatAgentId(): string {
  try {
    return localStorage.getItem(ACTIVE_CHAT_AGENT_LS_KEY) || '';
  } catch {
    return '';
  }
}

export function saveActiveChatAgentId(
  agentId: string,
  opts?: { silent?: boolean; updatedAt?: number }
): void {
  try {
    if (agentId) localStorage.setItem(ACTIVE_CHAT_AGENT_LS_KEY, agentId);
    else localStorage.removeItem(ACTIVE_CHAT_AGENT_LS_KEY);
    if (typeof opts?.updatedAt === 'number' && opts.updatedAt > 0) {
      saveAgentBindingsUpdatedAt(opts.updatedAt);
    } else if (!opts?.silent) {
      saveAgentBindingsUpdatedAt(Date.now());
    }
  } catch {
    // ignore
  }
  if (!opts?.silent) {
    emitAgentHubChange();
  }
}

export function loadActiveWorkshopAgentId(): string {
  try {
    return localStorage.getItem(ACTIVE_WORKSHOP_AGENT_LS_KEY) || '';
  } catch {
    return '';
  }
}

export function saveActiveWorkshopAgentId(
  agentId: string,
  opts?: { silent?: boolean; updatedAt?: number }
): void {
  try {
    if (agentId) localStorage.setItem(ACTIVE_WORKSHOP_AGENT_LS_KEY, agentId);
    else localStorage.removeItem(ACTIVE_WORKSHOP_AGENT_LS_KEY);
    if (typeof opts?.updatedAt === 'number' && opts.updatedAt > 0) {
      saveAgentBindingsUpdatedAt(opts.updatedAt);
    } else if (!opts?.silent) {
      saveAgentBindingsUpdatedAt(Date.now());
    }
  } catch {
    // ignore
  }
  if (!opts?.silent) {
    emitAgentHubChange();
  }
}

/**
 * Parses a Markdown or SKILL.md document (including optional YAML frontmatter) into a KoraCustomSkill draft.
 */
export function parseSkillMarkdown(
  rawText: string,
  fileName?: string
): Omit<KoraCustomSkill, 'id' | 'enabled' | 'updatedAt'> {
  const normalized = (rawText || '').replace(/\r\n/g, '\n').trim();
  let name = '';
  let description = '';
  let trigger = '';
  let body = normalized;

  if (normalized.startsWith('---')) {
    const endIdx = normalized.indexOf('\n---', 3);
    if (endIdx > 0) {
      const fm = normalized.slice(3, endIdx).trim();
      body = normalized.slice(endIdx + 4).trim();
      for (const line of fm.split('\n')) {
        const colon = line.indexOf(':');
        if (colon <= 0) continue;
        const k = line.slice(0, colon).trim().toLowerCase();
        const v = line
          .slice(colon + 1)
          .trim()
          .replace(/^['"]|['"]$/g, '');
        if (k === 'name' || k === 'title') name = v;
        else if (k === 'description' || k === 'summary') description = v;
        else if (k === 'trigger' || k === 'when' || k === 'usage') trigger = v;
      }
    }
  }

  if (!name) {
    const h1 = body.match(/^#\s+(.+)$/m);
    if (h1?.[1]) {
      name = h1[1].trim();
    } else if (fileName) {
      name = fileName.replace(/\.(md|markdown|txt)$/i, '');
    } else {
      name = '가져온 스킬';
    }
  }
  if (!description) {
    const firstPara = body
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'));
    description = (firstPara || 'Markdown 파일에서 가져온 커스텀 스킬').slice(0, 140);
  }
  if (!trigger) {
    trigger = '해당 스킬이 장착된 에이전트 실행 시 자동 적용';
  }

  return {
    name,
    description,
    trigger,
    instructions: body || normalized,
    sourceFileName: fileName,
  };
}

/**
 * Composes an agent's effective system prompt including all enabled attached skills.
 */
export function composeAgentSystemPrompt(
  agent: KoraCustomAgent,
  allSkills: KoraCustomSkill[]
): string {
  const sections: string[] = [];
  if (agent.systemPrompt.trim()) {
    sections.push(agent.systemPrompt.trim());
  }
  const skillMap = new Map(allSkills.map((s) => [s.id, s]));
  const activeSkills = (agent.skillIds || [])
    .map((id) => skillMap.get(id))
    .filter((s): s is KoraCustomSkill => Boolean(s && s.enabled));

  if (activeSkills.length > 0) {
    const skillBlocks = activeSkills.map((s) => {
      const head = `### Skill: ${s.name}${s.trigger ? ` (용도: ${s.trigger})` : ''}`;
      return `${head}\n${s.instructions.trim()}`;
    });
    sections.push(`[장착된 스킬 지침]\n${skillBlocks.join('\n\n')}`);
  }
  return sections.join('\n\n');
}

export function getAgentEnabledTools(agent: KoraCustomAgent): MlKitAgentToolId[] {
  return Array.isArray(agent.toolIds) ? agent.toolIds : [];
}

/**
 * Resolves effective EngineSettings when a custom agent is active.
 * - `'inherit'` always preserves the currently selected main runtime.
 * - When the user is using remote API (`activeLlmRuntime === 'api'`), never overrides into an
 *   unregistered or unloadable local/AICore runtime.
 */
export function resolveEffectiveSettingsForCustomAgent(
  baseSettings: EngineSettings,
  agent: KoraCustomAgent | null | undefined,
  models: ReadonlyArray<LocalModel>,
  opts?: { isNativeAndroid?: boolean; aiCoreAvailable?: boolean }
): EngineSettings {
  if (!agent) return baseSettings;
  const next: EngineSettings = {
    ...baseSettings,
    ...(typeof agent.temperature === 'number' ? { temperature: agent.temperature } : {}),
  };
  const mode: CustomAgentEngineMode = agent.engineMode || 'inherit';
  if (mode === 'inherit') {
    return next;
  }

  const isNative = opts?.isNativeAndroid ?? isNativeAndroidApp();
  const baseIsApi = baseSettings.activeLlmRuntime === 'api';

  if (mode === 'aicore') {
    const aiCoreReady =
      typeof opts?.aiCoreAvailable === 'boolean'
        ? opts.aiCoreAvailable
        : Boolean(getActiveAiCoreRuntimeInfo()?.available);
    if (baseIsApi && (!isNative || !aiCoreReady)) {
      return next;
    }
    next.activeLlmRuntime = 'aicore';
    next.pcServerLlmActive = false;
    next.mlKitGenAi = {
      ...(next.mlKitGenAi || {
        enabled: true,
        disabledFeatures: [],
        enableAgentToolsInChat: true,
        enableSemanticGallerySearch: true,
        enableSemanticRagRerank: true,
      }),
      enabled: true,
      enableAgentToolsInChat: true,
    };
    return next;
  }

  if (mode === 'local') {
    const validLocalLlms = (models || []).filter(
      (m) =>
        m &&
        m.category === 'llm' &&
        Boolean(m.filePath?.trim()) &&
        !/mmproj/i.test(m.fileName || '')
    );
    const explicitId = (agent.localModelId || '').trim();
    const pickedLocal = explicitId
      ? validLocalLlms.find((m) => m.id === explicitId)
      : validLocalLlms.find((m) => m.id === baseSettings.activeLocalModelId) || validLocalLlms[0];

    if (baseIsApi && (!isNative || !pickedLocal)) {
      return next;
    }
    if (pickedLocal) {
      const isLiteRtPicked =
        (pickedLocal.format || '').toUpperCase() === 'LITERT' ||
        /\.(litertlm|task)$/i.test(pickedLocal.fileName);
      next.activeLlmRuntime = isLiteRtPicked ? 'litert_native' : 'llama_native';
      next.pcServerLlmActive = false;
      next.activeLocalModelId = pickedLocal.id;
    } else if (!baseIsApi) {
      next.activeLlmRuntime = 'llama_native';
      next.pcServerLlmActive = false;
    }
    return next;
  }

  if (mode === 'api') {
    next.activeLlmRuntime = 'api';
    next.pcServerLlmActive = false;
    next.desktopLlmTarget = 'cloud_api';
    return next;
  }

  return next;
}

/**
 * When the user explicitly switches the main model to external API (`activeLlmRuntime: 'api'`,
 * `pcServerLlmActive: false`), relaxes any currently active chat/workshop agent locked to
 * `'local'` or `'aicore'` back to `'inherit'` so the user's explicit API choice takes precedence.
 */
export function reconcileActiveAgentsForExternalApiSelection(): boolean {
  const activeIds = new Set(
    [loadActiveChatAgentId(), loadActiveWorkshopAgentId()].filter(Boolean)
  );
  if (activeIds.size === 0) return false;
  const agents = loadCustomAgents();
  let changed = false;
  const next = agents.map((a) => {
    if (
      activeIds.has(a.id) &&
      (a.engineMode === 'local' || a.engineMode === 'aicore')
    ) {
      changed = true;
      return {
        ...a,
        engineMode: 'inherit' as const,
        updatedAt: new Date().toISOString(),
      };
    }
    return a;
  });
  if (changed) {
    saveCustomAgents(next);
  }
  return changed;
}
