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
    category: '설정·기억',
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
    category: '서사·연출',
    description: '장면 조명·감정선·배경 디테일을 균형 있게 서술하고 이미지 프롬프트 태그를 준비합니다.',
    trigger: '스토리 전개, 장면 전환 또는 삽화 프롬프트 생성 시',
    instructions:
      '- 오감 묘사를 과하지 않게 1~2문장 섞어 현장감을 높이세요.\n- 이미지 태그 요청 시 영어 단부루/자연어 태그를 간결하게 정리하세요.',
    enabled: true,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
  {
    id: 'skill-voice-consistency',
    name: '캐릭터 말투 · 감정선 유지',
    category: '캐릭터·대화',
    description: '캐릭터 고유의 어미·호칭·버릇과 직전 턴의 감정 흐름을 흔들리지 않게 유지합니다.',
    trigger: '장기 1:1 대화 또는 감정 전환이 일어나는 응답 생성 시',
    instructions:
      '- 캐릭터 프로필에 정의된 반말/존댓말, 말버릇, 호칭, 감정 표현 습관을 매 턴 일관되게 유지하세요.\n- 감정이 급격히 바뀌지 않도록 직전 턴의 여운과 계기를 대사와 행동에 자연스럽게 연결하세요.',
    enabled: true,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
  {
    id: 'skill-slice-of-life-pacing',
    name: '소꿉친구 · 일상 대화 템포 조절',
    category: '캐릭터·대화',
    description: '과장된 극적 전개 대신 현실감 있는 티키타카, 생활감, 여유로운 호흡을 살립니다.',
    trigger: '일상물, 소꿉친구, 학원·동네 생활 대화 진행 시',
    instructions:
      '- 대사는 한 번에 너무 길어지지 않게 주고받는 호흡을 살리고, 소소한 농담·배려·생활 디테일을 자연스럽게 섞으세요.\n- 매 턴 거창한 사건을 억지로 만들지 말고 날씨, 간식, 걸음걸이, 시선 같은 일상 감각으로 장면을 채우세요.',
    enabled: true,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
  {
    id: 'skill-romance-tension-coach',
    name: '갈등 · 긴장 · 로맨스 서사 코칭',
    category: '서사·연출',
    description: '인물 간 거리감 변화, 숨긴 진심, 갈등과 설렘의 완급을 자연스럽게 조율합니다.',
    trigger: '감정선 고조, 갈등 해소, 로맨스·드라마 전개 시',
    instructions:
      '- 감정을 직접 설명하기보다 짧은 침묵, 시선 회피, 말끝 흐림 같은 간접 행동으로 긴장과 설렘을 드러내세요.\n- 갈등이나 고백 장면은 서둘러 결론내지 말고 상대가 반응하고 선택할 여지를 남겨 두세요.',
    enabled: true,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
  {
    id: 'skill-ltm-event-archivist',
    name: '장기기억 요약 · 핵심 사건 기록',
    category: '설정·기억',
    description: '대화에서 약속, 비밀, 관계 변화 등 오래 기억해야 할 핵심 사실을 간결하게 정리합니다.',
    trigger: '대화 회고, 장기기억 정리 또는 중요 사건 직후',
    instructions:
      '- 장기기억 검색 도구를 참고해 이미 기록된 사건과 중복되지 않는 새로운 약속·비밀·관계 변화를 중심으로 정리하세요.\n- 날짜/계절, 장소, 관련 인물, 감정 여운을 1~3줄의 명확한 사실 문장으로 구조화하세요.',
    enabled: true,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
  {
    id: 'skill-timeline-continuity-audit',
    name: '설정 충돌 · 시간선 · 인물 관계 검수',
    category: '설정·기억',
    description: '시간대·계절·장소 이동·인물 호칭과 이전 발언 사이의 앞뒤 모순을 점검합니다.',
    trigger: '장편 롤플레이, 그룹 채팅 또는 로어북·세계관 편집 시',
    instructions:
      '- 현재 시간대(아침/방과 후/밤), 계절, 날씨, 소지품과 현재 위치가 직전 장면과 자연스럽게 이어지는지 확인하세요.\n- 세계관 로어북과 캐릭터 로어북 간 설정 충돌이 발견되면 기존 확립 사실을 우선해 보정하세요.',
    enabled: true,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
  {
    id: 'skill-no-user-impersonation',
    name: '사용자 대사 · 행동 대리 작성 방지',
    category: '캐릭터·대화',
    description: '사용자의 대사, 감정, 선택을 대신 서술하지 않고 캐릭터 시점의 반응만 작성합니다.',
    trigger: '모든 롤플레이 및 1:1·그룹 대화 응답 생성 시',
    instructions:
      '- 사용자의 대사를 따옴표로 대신 작성하거나 사용자의 행동·결심을 임의로 확정하지 마세요.\n- 사용자의 직전 입력에 대한 캐릭터의 시선, 감정, 대사, 다음 제안까지만 작성하고 주도권을 사용자에게 넘기세요.',
    enabled: true,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
  {
    id: 'skill-image-tag-composer',
    name: '이미지 생성 영어 태그 · 구도 변환',
    category: '시각·음성',
    description: '한국어 장면 설명을 이미지 생성 모델에 최적화된 영어 태그와 구도 프롬프트로 변환합니다.',
    trigger: '장면 삽화, 표정 에셋 또는 이미지 프롬프트 생성 요청 시',
    instructions:
      '- 인물의 고정 외형, 표정, 포즈, 의상, 배경, 조명, 화풍 순으로 깔끔한 영어 프롬프트 태그를 구성하세요.\n- 모호한 추상어 대신 시각적으로 그려지는 요소(색상, 광원, 구도, 샷 크기)를 구체적으로 적으세요.',
    enabled: true,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
  {
    id: 'skill-scene-lighting-camera',
    name: '배경 조명 · 소품 · 카메라 앵글 보강',
    category: '시각·음성',
    description: '장면의 광원, 계절 공기감, 손에 든 소품과 카메라 프레이밍 디테일을 정교하게 보강합니다.',
    trigger: '시각 연출 강화, 삽화 프롬프트 세밀화 또는 영화적 장면 묘사 시',
    instructions:
      '- 시간대별 빛의 색온도(노을 금빛, 창가 오후 햇살, 비 온 뒤 푸른 반사광, 주황 가로등)와 소품 1~2개를 구체화하세요.\n- 샷 구도(클로즈업, 미디엄 샷, 어깨 너머 시선, 로우/아이레벨)를 장면 감정에 맞춰 선택하세요.',
    enabled: true,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
  {
    id: 'skill-tts-speech-polish',
    name: '음성 낭독 문장 다듬기 · 호흡 정리',
    category: '시각·음성',
    description: '보이스 채팅에서 자연스럽게 읽히도록 구어체 리듬, 쉼표, 발음 친화적 문장으로 다듬습니다.',
    trigger: '보이스 채팅, 음성 낭독용 대사 작성 또는 발화 리듬 교정 시',
    instructions:
      '- 소리 내어 읽었을 때 막히는 과도한 괄호, 특수기호, 불필요한 말줄임표 남발을 줄이세요.\n- 한 호흡에 자연스럽게 들리는 문장 길이와 구어체 억양으로 대사를 구성하세요.',
    enabled: true,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
  {
    id: 'skill-web-factcheck-citations',
    name: '실시간 정보 팩트체크 · 출처 요약',
    category: '리서치·문서',
    description: '웹 검색과 본문 읽기 도구를 활용해 사실 여부를 교차 확인하고 핵심 출처를 정리합니다.',
    trigger: '최신 정보 확인, 실존 지명·역사·기술 팩트체크 요청 시',
    instructions:
      '- 추측으로 단정하지 말고 실시간 웹 검색 및 웹페이지 읽기 도구로 핵심 사실을 먼저 확인하세요.\n- 확인된 사실과 불확실한 부분을 구분하고, 출처 제목이나 핵심 근거를 간결하게 함께 제시하세요.',
    enabled: true,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
  {
    id: 'skill-longdoc-structurer',
    name: '장문 문서 핵심 요약 · 구조화',
    category: '리서치·문서',
    description: '긴 자료, 설정집, 참조 문서를 핵심 요점·항목·실행 목록으로 깔끔하게 구조화합니다.',
    trigger: '문서 지식베이스 검색, 장문 설정집 분석 또는 브리핑 정리 시',
    instructions:
      '- 핵심 결론 1~2줄을 맨 앞에 제시한 뒤, 중요도 순으로 3~5개 항목으로 간결하게 분류하세요.\n- 원문의 수치·고유명사·조건을 왜곡하지 말고 중복 문장을 덜어내 가독성을 높이세요.',
    enabled: true,
    updatedAt: DEFAULT_SEED_UPDATED_AT,
  },
  {
    id: 'skill-korean-prose-polish',
    name: '자연스러운 한국어 윤문 · 번역투 교정',
    category: '서사·연출',
    description: '영어·일본어 직역체와 어색한 피동 표현을 매끄럽고 생동감 있는 한국어 문장으로 교정합니다.',
    trigger: '소설체 서술, 캐릭터 대사 다듬기 또는 번역투 교정 시',
    instructions:
      '- "그것은 ~였다", "~에 의해 ~되었다" 같은 번역투와 과도한 대명사 반복을 자연스러운 한국어 어순으로 바꾸세요.\n- 문장 끝 어미가 단조롭게 반복되지 않도록 리듬을 조절하고, 화자의 감정이 살아 있는 어휘를 선택하세요.',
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

const LEGACY_DEFAULT_SKILL_IDS = new Set(['skill-lore-keeper', 'skill-scene-director']);
const DEFAULT_SKILLS_SEED_VER_LS_KEY = 'kora_default_skills_seed_ver_v1';
const CURRENT_DEFAULT_SKILLS_SEED_VER = 'v369';

function mergeMissingDefaultSkills(list: KoraCustomSkill[]): KoraCustomSkill[] {
  const existingIds = new Set(list.map((s) => s.id));
  const merged = list.map((s) => {
    if (!s.category) {
      const def = DEFAULT_CUSTOM_SKILLS.find((d) => d.id === s.id);
      if (def?.category) return { ...s, category: def.category };
    }
    return s;
  });
  // 기존 v1.0.368 이전 사용자(기본 2종 중 하나 이상 보유, 아직 v369 저장/삭제 전)에게만 신규 기본 스킬을 자동 보충합니다.
  // 사용자가 기본 스킬을 전부 삭제하고 자체 스킬만 운용 중이거나 v369 시드 이후 저장한 경우에는 재주입하지 않습니다.
  let alreadySeeded = false;
  try {
    alreadySeeded = localStorage.getItem(DEFAULT_SKILLS_SEED_VER_LS_KEY) === CURRENT_DEFAULT_SKILLS_SEED_VER;
  } catch {
    // ignore
  }
  const hasLegacyDefault = list.some((s) => LEGACY_DEFAULT_SKILL_IDS.has(s.id));
  if (!alreadySeeded && hasLegacyDefault) {
    for (const def of DEFAULT_CUSTOM_SKILLS) {
      if (existingIds.has(def.id)) continue;
      if (LEGACY_DEFAULT_SKILL_IDS.has(def.id)) continue;
      if (isAgentOrSkillTombstonedAt(`presets:skill:${def.id}`, def.updatedAt)) continue;
      merged.push({ ...def });
    }
  }
  return merged;
}

export function loadCustomSkills(): KoraCustomSkill[] {
  const defaultList = () =>
    DEFAULT_CUSTOM_SKILLS.filter((s) => !isAgentOrSkillTombstonedAt(`presets:skill:${s.id}`, s.updatedAt)).map((s) => ({ ...s }));
  try {
    const raw = localStorage.getItem(SKILLS_LS_KEY);
    if (!raw) return defaultList();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaultList();
    const visible = (parsed as KoraCustomSkill[]).filter(
      (s) => s && !isAgentOrSkillTombstonedAt(`presets:skill:${s.id}`, s.updatedAt)
    );
    return mergeMissingDefaultSkills(visible);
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
    localStorage.setItem(DEFAULT_SKILLS_SEED_VER_LS_KEY, CURRENT_DEFAULT_SKILLS_SEED_VER);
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
    ? mergeMissingDefaultSkills(
        idbSkills.filter((s) => s && !isAgentOrSkillTombstonedAt(`presets:skill:${s.id}`, s.updatedAt))
      )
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
