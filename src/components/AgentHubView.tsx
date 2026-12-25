import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Edit3,
  FileUp,
  Loader2,
  MessageSquare,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  CustomAgentEngineMode,
  EngineSettings,
  KoraCustomAgent,
  KoraCustomSkill,
  LocalModel,
  MlKitAgentToolId,
} from '../types/studio';
import { SegmentedControl } from './ui/RonaPrimitives';
import {
  composeAgentSystemPrompt,
  hydrateAgentHubFromIdb,
  loadActiveChatAgentId,
  loadActiveWorkshopAgentId,
  loadCustomAgents,
  loadCustomSkills,
  parseSkillMarkdown,
  saveActiveChatAgentId,
  saveActiveWorkshopAgentId,
  saveCustomAgents,
  saveCustomSkills,
  subscribeAgentHub,
} from '../utils/agentHubStore';
import { recordSyncDeletion } from '../utils/ronaSyncClient';
import { flushAllPendingPersistedWrites } from '../utils/studioPersistenceIdb';
import {
  formatMlKitError,
  MLKIT_AGENT_TOOLS,
  runMlKitAgentWithTools,
  type MlKitRegisteredTool,
} from '../utils/mlKitGenAiService';
import { sendLocalLlmChat } from '../utils/localBackends';
import { isNativeAndroidApp } from '../utils/nativeBridge';

interface AgentHubViewProps {
  settings: EngineSettings;
  models: LocalModel[];
  onOpenChat?: () => void;
  onOpenWorkshop?: () => void;
}

type HubTab = 'agents' | 'skills';

const AGENT_ICON_CHOICES = ['🤖', '🧭', '✨', '📚', '🎭', '🛠️', '🧠', '🎨', '⚡', '🔮'];

const ENGINE_LABELS: Record<CustomAgentEngineMode, { label: string; desc: string }> = {
  aicore: {
    label: 'AICore (Gemini Nano)',
    desc: '온디바이스 AgentRunner · 네이티브 도구 호출',
  },
  local: {
    label: '온디바이스 모델',
    desc: '기기에 설치된 로컬 LLM 사용',
  },
  api: {
    label: '원격 API',
    desc: '설정에 연결된 OpenAI · OpenRouter API',
  },
};

function createEmptyAgentDraft(): Omit<KoraCustomAgent, 'id' | 'updatedAt'> {
  return {
    name: '',
    icon: '🤖',
    description: '',
    systemPrompt: '',
    engineMode: 'aicore',
    localModelId: '',
    toolIds: ['search_lorebook', 'search_ltm'],
    skillIds: [],
    temperature: 0.7,
  };
}

function createEmptySkillDraft(): Omit<KoraCustomSkill, 'id' | 'updatedAt'> {
  return {
    name: '',
    description: '',
    trigger: '',
    instructions: '',
    enabled: true,
  };
}

export const AgentHubView: React.FC<AgentHubViewProps> = ({
  settings,
  models,
  onOpenChat,
  onOpenWorkshop,
}) => {
  const isAndroid = isNativeAndroidApp();
  const [activeTab, setActiveTab] = useState<HubTab>('agents');
  const [agents, setAgents] = useState<KoraCustomAgent[]>(() => loadCustomAgents());
  const [skills, setSkills] = useState<KoraCustomSkill[]>(() => loadCustomSkills());
  const [activeChatAgentId, setActiveChatAgentId] = useState<string>(() =>
    loadActiveChatAgentId()
  );
  const [activeWorkshopAgentId, setActiveWorkshopAgentId] = useState<string>(() =>
    loadActiveWorkshopAgentId()
  );
  const [notice, setNotice] = useState<string | null>(null);

  // Agent editor modal/inline form state
  const [editingAgentId, setEditingAgentId] = useState<string | null>(null);
  const [showAgentForm, setShowAgentForm] = useState(false);
  const [agentDraft, setAgentDraft] = useState<Omit<KoraCustomAgent, 'id' | 'updatedAt'>>(
    createEmptyAgentDraft
  );

  // Skill editor state
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [showSkillForm, setShowSkillForm] = useState(false);
  const [skillDraft, setSkillDraft] = useState<Omit<KoraCustomSkill, 'id' | 'updatedAt'>>(
    createEmptySkillDraft
  );
  const skillFileInputRef = useRef<HTMLInputElement | null>(null);

  // Inline test runner state
  const [testingAgentId, setTestingAgentId] = useState<string | null>(null);
  const [testInput, setTestInput] = useState('현재 연결된 역할과 스킬을 간단히 요약해 줘.');
  const [testOutput, setTestOutput] = useState('');
  const [testLogs, setTestLogs] = useState<string[]>([]);
  const [testRunning, setTestRunning] = useState(false);

  useEffect(() => {
    void hydrateAgentHubFromIdb();
    return subscribeAgentHub(() => {
      setAgents(loadCustomAgents());
      setSkills(loadCustomSkills());
      setActiveChatAgentId(loadActiveChatAgentId());
      setActiveWorkshopAgentId(loadActiveWorkshopAgentId());
    });
  }, []);

  const llmModels = useMemo(
    () => models.filter((m) => m.category === 'llm'),
    [models]
  );

  const skillById = useMemo(() => {
    const map = new Map<string, KoraCustomSkill>();
    for (const s of skills) map.set(s.id, s);
    return map;
  }, [skills]);

  // ==================== Agent CRUD ====================

  const openNewAgentForm = () => {
    setEditingAgentId(null);
    setAgentDraft(createEmptyAgentDraft());
    setShowAgentForm(true);
  };

  const openEditAgentForm = (agent: KoraCustomAgent) => {
    setEditingAgentId(agent.id);
    setAgentDraft({
      name: agent.name,
      icon: agent.icon || '🤖',
      description: agent.description || '',
      systemPrompt: agent.systemPrompt || '',
      engineMode: agent.engineMode || 'aicore',
      localModelId: agent.localModelId || '',
      toolIds: [...(agent.toolIds || [])],
      skillIds: [...(agent.skillIds || [])],
      temperature: agent.temperature ?? 0.7,
    });
    setShowAgentForm(true);
  };

  const handleSaveAgent = () => {
    const name = agentDraft.name.trim();
    if (!name) {
      setNotice('에이전트 이름을 입력해 주세요.');
      return;
    }
    const now = new Date().toISOString();
    let next: KoraCustomAgent[];
    if (editingAgentId) {
      next = agents.map((a) =>
        a.id === editingAgentId
          ? { ...a, ...agentDraft, name, updatedAt: now }
          : a
      );
      setNotice(`에이전트 "${name}"을(를) 수정했습니다.`);
    } else {
      const created: KoraCustomAgent = {
        ...agentDraft,
        id: `agent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        updatedAt: now,
      };
      next = [created, ...agents];
      setNotice(`새 에이전트 "${name}"을(를) 등록했습니다.`);
    }
    setAgents(next);
    saveCustomAgents(next);
    setShowAgentForm(false);
    setEditingAgentId(null);
  };

  const handleDuplicateAgent = (agent: KoraCustomAgent) => {
    const copy: KoraCustomAgent = {
      ...agent,
      id: `agent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: `${agent.name} (복사본)`,
      toolIds: [...agent.toolIds],
      skillIds: [...agent.skillIds],
      updatedAt: new Date().toISOString(),
    };
    const next = [copy, ...agents];
    setAgents(next);
    saveCustomAgents(next);
    setNotice(`에이전트 "${agent.name}"을(를) 복제했습니다.`);
  };

  const handleDeleteAgent = (agent: KoraCustomAgent) => {
    const next = agents.filter((a) => a.id !== agent.id);
    setAgents(next);
    saveCustomAgents(next);
    recordSyncDeletion('presets', `agent:${agent.id}`);
    flushAllPendingPersistedWrites();
    if (activeChatAgentId === agent.id) saveActiveChatAgentId('');
    if (activeWorkshopAgentId === agent.id) saveActiveWorkshopAgentId('');
    if (testingAgentId === agent.id) setTestingAgentId(null);
    setNotice(`에이전트 "${agent.name}"을(를) 삭제했습니다.`);
  };

  const toggleDraftTool = (toolId: MlKitAgentToolId) => {
    setAgentDraft((prev) => {
      const exists = prev.toolIds.includes(toolId);
      return {
        ...prev,
        toolIds: exists
          ? prev.toolIds.filter((t) => t !== toolId)
          : [...prev.toolIds, toolId],
      };
    });
  };

  const toggleDraftSkill = (skillId: string) => {
    setAgentDraft((prev) => {
      const exists = prev.skillIds.includes(skillId);
      return {
        ...prev,
        skillIds: exists
          ? prev.skillIds.filter((s) => s !== skillId)
          : [...prev.skillIds, skillId],
      };
    });
  };

  // ==================== Skill CRUD & Import ====================

  const openNewSkillForm = () => {
    setEditingSkillId(null);
    setSkillDraft(createEmptySkillDraft());
    setShowSkillForm(true);
  };

  const openEditSkillForm = (skill: KoraCustomSkill) => {
    setEditingSkillId(skill.id);
    setSkillDraft({
      name: skill.name,
      description: skill.description,
      trigger: skill.trigger,
      instructions: skill.instructions,
      enabled: skill.enabled,
      sourceFileName: skill.sourceFileName,
    });
    setShowSkillForm(true);
  };

  const handleSaveSkill = () => {
    const name = skillDraft.name.trim();
    if (!name) {
      setNotice('스킬 이름을 입력해 주세요.');
      return;
    }
    const now = new Date().toISOString();
    let next: KoraCustomSkill[];
    if (editingSkillId) {
      next = skills.map((s) =>
        s.id === editingSkillId
          ? { ...s, ...skillDraft, name, updatedAt: now }
          : s
      );
      setNotice(`스킬 "${name}"을(를) 수정했습니다.`);
    } else {
      const created: KoraCustomSkill = {
        ...skillDraft,
        id: `skill-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        updatedAt: now,
      };
      next = [created, ...skills];
      setNotice(`새 스킬 "${name}"을(를) 등록했습니다.`);
    }
    setSkills(next);
    saveCustomSkills(next);
    setShowSkillForm(false);
    setEditingSkillId(null);
  };

  const handleToggleSkill = (skillId: string) => {
    const now = new Date().toISOString();
    const next = skills.map((s) =>
      s.id === skillId ? { ...s, enabled: !s.enabled, updatedAt: now } : s
    );
    setSkills(next);
    saveCustomSkills(next);
  };

  const handleDeleteSkill = (skill: KoraCustomSkill) => {
    const nextSkills = skills.filter((s) => s.id !== skill.id);
    setSkills(nextSkills);
    saveCustomSkills(nextSkills);
    recordSyncDeletion('presets', `skill:${skill.id}`);
    // Clean dangling references from agents
    const nextAgents = agents.map((a) => ({
      ...a,
      skillIds: a.skillIds.filter((id) => id !== skill.id),
    }));
    setAgents(nextAgents);
    saveCustomAgents(nextAgents);
    flushAllPendingPersistedWrites();
    setNotice(`스킬 "${skill.name}"을(를) 삭제했습니다.`);
  };

  const handleImportSkillFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseSkillMarkdown(text, file.name);
      const created: KoraCustomSkill = {
        ...parsed,
        id: `skill-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        enabled: true,
        updatedAt: new Date().toISOString(),
      };
      const next = [created, ...skills];
      setSkills(next);
      saveCustomSkills(next);
      setNotice(`"${file.name}"에서 스킬 "${created.name}"을(를) 가져왔습니다.`);
    } catch (err) {
      setNotice(
        `스킬 파일 가져오기 실패: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  // ==================== Inline Agent Test Runner ====================

  const handleRunTestAgent = async (agent: KoraCustomAgent) => {
    const prompt = testInput.trim();
    if (!prompt) return;
    setTestRunning(true);
    setTestOutput('');
    setTestLogs([]);
    const composedSystem = composeAgentSystemPrompt(agent, skills);
    const logs: string[] = [
      `엔진: ${ENGINE_LABELS[agent.engineMode].label}`,
      `장착 도구: ${agent.toolIds.length > 0 ? agent.toolIds.join(', ') : '없음'}`,
      `활성 스킬: ${
        agent.skillIds
          .map((id) => skillById.get(id))
          .filter((s) => s && s.enabled)
          .map((s) => s!.name)
          .join(', ') || '없음'
      }`,
    ];
    setTestLogs(logs);

    try {
      if (agent.engineMode === 'aicore') {
        if (!isAndroid) {
          setTestOutput(
            `[웹 미리보기 시뮬레이션]\n에이전트 "${agent.name}" 구성 검증 완료.\n\n적용 시스템 프롬프트:\n${composedSystem.slice(0, 600)}\n\n실기기 Android APK에서는 AICore AgentRunner 세션과 선택한 도구(${agent.toolIds.join(', ') || '없음'})로 즉시 실행됩니다.`
          );
          return;
        }
        const disabledTools = MLKIT_AGENT_TOOLS.map((t) => t.id).filter(
          (id) => !agent.toolIds.includes(id)
        );
        const testSettings: EngineSettings = {
          ...settings,
          mlKitGenAi: {
            ...(settings.mlKitGenAi || {
              enabled: true,
              disabledFeatures: [],
              enableAgentToolsInChat: true,
              enableSemanticGallerySearch: true,
              enableSemanticRagRerank: true,
            }),
            enabled: true,
            enableAgentToolsInChat: agent.toolIds.length > 0,
            disabledAgentTools: disabledTools,
          },
        };
        const sandboxTools: MlKitRegisteredTool[] = (
          [
            {
              definition: {
                name: 'search_lorebook',
                description: '캐릭터 로어북/세계관 설정 검색 (에이전트 테스트 샌드박스)',
                parameters: {
                  query: { type: 'string', description: '검색 키워드' },
                },
              },
              execute: async (args: Record<string, unknown>) => {
                const query = String(args.query || '');
                setTestLogs((prev) => [...prev, `🔧 search_lorebook("${query}") 호출`]);
                return { query, matches: [], note: '테스트 샌드박스 모드' };
              },
            },
            {
              definition: {
                name: 'search_ltm',
                description: '장기 기억 검색 · 테스트 샌드박스',
                parameters: {
                  query: { type: 'string', description: '검색 키워드' },
                },
              },
              execute: async (args: Record<string, unknown>) => {
                const query = String(args.query || '');
                setTestLogs((prev) => [...prev, `🔧 search_ltm("${query}") 호출`]);
                return { query, matches: [], note: '테스트 샌드박스 모드' };
              },
            },
            {
              definition: {
                name: 'prepare_scene_prompt',
                description: '장면 일러스트 프롬프트 태그 구성 (에이전트 테스트 샌드박스)',
                parameters: {
                  scene: { type: 'string', description: '장면 설명' },
                  mood: { type: 'string', description: '분위기' },
                },
              },
              execute: async (args: Record<string, unknown>) => {
                const scene = String(args.scene || '');
                const mood = String(args.mood || 'cinematic');
                setTestLogs((prev) => [
                  ...prev,
                  `🔧 prepare_scene_prompt("${scene}", "${mood}") 호출`,
                ]);
                return { tags: `${scene}, ${mood}, detailed` };
              },
            },
            {
              definition: {
                name: 'search_worldview_lore',
                description: '공방/그룹 세계관 로어 검색 (에이전트 테스트 샌드박스)',
                parameters: {
                  query: { type: 'string', description: '검색 키워드' },
                },
              },
              execute: async (args: Record<string, unknown>) => {
                const query = String(args.query || '');
                setTestLogs((prev) => [...prev, `🔧 search_worldview_lore("${query}") 호출`]);
                return { query, matches: [], note: '테스트 샌드박스 모드' };
              },
            },
          ] as MlKitRegisteredTool[]
        ).filter((t) => agent.toolIds.includes(t.definition.name as MlKitAgentToolId));

        const res = await runMlKitAgentWithTools({
          sessionId: `agent-hub-test-${agent.id}`,
          systemInstruction: composedSystem,
          userMessage: prompt,
          settings: testSettings,
          models,
          temperature: agent.temperature ?? 0.7,
          tools: sandboxTools,
          onToolActivity: (label) => setTestLogs((prev) => [...prev, `⚡ ${label}`]),
          onDelta: (delta) => setTestOutput((prev) => prev + delta),
        });
        setTestOutput(res.text || '(빈 응답)');
      } else {
        const matchedLocal = models.find((m) => m.id === agent.localModelId);
        const overrideSettings: EngineSettings = {
          ...settings,
          activeLlmRuntime:
            agent.engineMode === 'local'
              ? (matchedLocal?.format || '').toUpperCase() === 'LITERT' ||
                /\.(litertlm|task)$/i.test(matchedLocal?.fileName || '')
                ? 'litert_native'
                : 'llama_native'
              : 'api',
          activeLocalModelId:
            agent.engineMode === 'local' && agent.localModelId
              ? agent.localModelId
              : settings.activeLocalModelId,
          temperature: agent.temperature ?? settings.temperature,
        };
        const res = await sendLocalLlmChat(
          overrideSettings,
          composedSystem,
          [{ role: 'user', content: prompt }],
          undefined,
          settings.userPersonaName || '사용자',
          (update) => {
            if (update?.content) {
              setTestOutput(update.content);
            }
          }
        );
        setTestOutput(res.text || '(빈 응답)');
      }
    } catch (err) {
      setTestOutput(`실행 오류: ${formatMlKitError(err)}`);
    } finally {
      setTestRunning(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-3.5 sm:px-6 pt-3 pb-24">
      <div className="max-w-3xl mx-auto space-y-4">
        {/* Header Card */}
        <section className="kora-surface-card rounded-[22px] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-11 h-11 rounded-[14px] flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'color-mix(in srgb, #7C3AED 13%, transparent)',
                  border: '1px solid color-mix(in srgb, #7C3AED 24%, transparent)',
                  color: '#7C3AED',
                }}
              >
                <Bot className="w-5 h-5" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[var(--kora-text)]">
                  커스텀 에이전트 · 스킬 허브
                </h2>
                <p className="text-xs text-[var(--kora-text-muted)] tabular-nums">
                  에이전트 {agents.length}개 · 활성 스킬{' '}
                  {skills.filter((s) => s.enabled).length}/{skills.length}개 · 1:1 채팅 및 공방 연동
                </p>
              </div>
            </div>

            <SegmentedControl<'agents' | 'skills'>
              value={activeTab}
              layoutId="agent-hub-tab"
              size="sm"
              fullWidth
              ariaLabel="에이전트 허브 탭"
              onChange={setActiveTab}
              options={[
                { value: 'agents', label: '에이전트', count: agents.length },
                { value: 'skills', label: '스킬 관리', count: skills.length },
              ]}
            />
          </div>

          {notice && (
            <div className="rounded-xl border border-[var(--kora-border-strong)] bg-[var(--kora-accent-soft)] px-3.5 py-2 text-xs text-[var(--kora-accent-text)] flex items-center justify-between gap-2">
              <span className="min-w-0 flex-1">{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-[11px] font-medium opacity-75 hover:opacity-100 shrink-0"
              >
                닫기
              </button>
            </div>
          )}
        </section>

        {/* ==================== TAB 1: AGENTS ==================== */}
        {activeTab === 'agents' && (
          <div className="space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <p className="text-xs text-[var(--kora-text-muted)]">
                등록한 에이전트는 아래에서 즉시 테스트하거나 1:1 채팅 · 캐릭터 공방에서 선택해 실행할 수 있습니다.
              </p>
              <button
                type="button"
                onClick={openNewAgentForm}
                className="kora-btn-primary kora-press h-9 w-full sm:w-auto px-3.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span>새 에이전트 만들기</span>
              </button>
            </div>

            {/* Agent Create/Edit Form */}
            {showAgentForm && (
              <section className="kora-surface-card rounded-[22px] p-4 sm:p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {editingAgentId ? '에이전트 편집' : '새 커스텀 에이전트 등록'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAgentForm(false);
                      setEditingAgentId(null);
                    }}
                    className="p-1.5 rounded-xl text-slate-500 hover:bg-black/5 dark:hover:bg-white/10"
                    aria-label="폼 닫기"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 block">
                    <span className="text-[11.5px] font-semibold text-slate-700 dark:text-slate-200">
                      에이전트 이름 *
                    </span>
                    <input
                      type="text"
                      value={agentDraft.name}
                      onChange={(e) =>
                        setAgentDraft((prev) => ({ ...prev, name: e.target.value }))
                      }
                      placeholder="예: 세계관 고증 에이전트"
                      className="kora-input w-full h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100"
                    />
                  </label>

                  <div className="space-y-1">
                    <span className="text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 block">
                      아이콘
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {AGENT_ICON_CHOICES.map((ic) => (
                        <button
                          key={ic}
                          type="button"
                          onClick={() => setAgentDraft((prev) => ({ ...prev, icon: ic }))}
                          className={`w-8 h-8 rounded-xl text-base flex items-center justify-center border transition ${
                            agentDraft.icon === ic
                              ? 'border-violet-500 bg-violet-500/20'
                              : 'border-black/10 dark:border-white/10 bg-white/40 dark:bg-white/5'
                          }`}
                        >
                          {ic}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <label className="space-y-1 block">
                  <span className="text-[11.5px] font-semibold text-slate-700 dark:text-slate-200">
                    설명
                  </span>
                  <input
                    type="text"
                    value={agentDraft.description}
                    onChange={(e) =>
                      setAgentDraft((prev) => ({ ...prev, description: e.target.value }))
                    }
                    placeholder="에이전트의 목적과 역할을 간단히 적어 주세요."
                    className="kora-input w-full h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="text-[11.5px] font-semibold text-slate-700 dark:text-slate-200">
                    시스템 프롬프트 (역할 지침)
                  </span>
                  <textarea
                    rows={4}
                    value={agentDraft.systemPrompt}
                    onChange={(e) =>
                      setAgentDraft((prev) => ({ ...prev, systemPrompt: e.target.value }))
                    }
                    placeholder="에이전트가 따를 행동 원칙, 말투, 출력 형식을 입력하세요..."
                    className="kora-input w-full rounded-2xl p-3 text-xs text-slate-900 dark:text-slate-100"
                  />
                </label>

                {/* Engine Selection */}
                <div className="space-y-1.5">
                  <span className="text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 block">
                    사용 모델 / 엔진
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(['aicore', 'local', 'api'] as const).map((mode) => {
                      const active = agentDraft.engineMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() =>
                            setAgentDraft((prev) => ({ ...prev, engineMode: mode }))
                          }
                          className={`p-2.5 rounded-2xl border text-left transition ${
                            active
                              ? 'border-violet-500 bg-violet-500/15'
                              : 'border-black/10 dark:border-white/10 bg-white/40 dark:bg-white/[0.03]'
                          }`}
                        >
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            {ENGINE_LABELS[mode].label}
                          </div>
                          <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {ENGINE_LABELS[mode].desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {agentDraft.engineMode === 'local' && (
                    <select
                      aria-label="에이전트 로컬 모델 선택"
                      value={agentDraft.localModelId || ''}
                      onChange={(e) =>
                        setAgentDraft((prev) => ({ ...prev, localModelId: e.target.value }))
                      }
                      className="kora-input w-full h-9 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100 mt-1.5"
                    >
                      <option value="">현재 활성 로컬 모델 자동 사용</option>
                      {llmModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.format})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Connected Tools */}
                <div className="space-y-1.5">
                  <span className="text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                    <Wrench className="w-3.5 h-3.5 text-sky-500" />
                    연결할 도구 선택 (멀티 선택)
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {MLKIT_AGENT_TOOLS.map((tool) => {
                      const checked = agentDraft.toolIds.includes(tool.id);
                      return (
                        <label
                          key={tool.id}
                          className={`rounded-xl border px-2.5 py-2 flex items-start justify-between gap-2 cursor-pointer ${
                            checked
                              ? 'border-sky-500/45 bg-sky-500/10'
                              : 'border-black/10 dark:border-white/10 bg-white/40 dark:bg-white/[0.03]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[11.5px] font-semibold text-slate-800 dark:text-slate-100">
                              {tool.label.replace(/\s*\([a-z0-9_]+\)\s*$/i, '')}
                            </div>
                            <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                              {tool.description}
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDraftTool(tool.id)}
                            className="w-4 h-4 accent-[#7C3AED] mt-0.5 shrink-0"
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Connected Skills */}
                <div className="space-y-1.5">
                  <span className="text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-violet-500" />
                    연결할 스킬 선택 ({skills.length}개 등록됨)
                  </span>
                  {skills.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      등록된 스킬이 없습니다. [스킬 관리] 탭에서 스킬을 추가해 보세요.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {skills.map((sk) => {
                        const checked = agentDraft.skillIds.includes(sk.id);
                        return (
                          <label
                            key={sk.id}
                            className={`rounded-xl border px-2.5 py-2 flex items-start justify-between gap-2 cursor-pointer ${
                              checked
                                ? 'border-violet-500/45 bg-violet-500/10'
                                : 'border-black/10 dark:border-white/10 bg-white/40 dark:bg-white/[0.03]'
                            } ${!sk.enabled ? 'opacity-60' : ''}`}
                          >
                            <div className="min-w-0">
                              <div className="text-[11.5px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                                {sk.name} {!sk.enabled && '(OFF)'}
                              </div>
                              <div className="text-[10.5px] text-slate-500 dark:text-slate-400 line-clamp-1">
                                {sk.description}
                              </div>
                            </div>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleDraftSkill(sk.id)}
                              className="w-4 h-4 accent-[#7C3AED] mt-0.5 shrink-0"
                            />
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAgentForm(false);
                      setEditingAgentId(null);
                    }}
                    className="kora-btn-glass min-h-[38px] px-3.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveAgent}
                    className="kora-btn-primary min-h-[38px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{editingAgentId ? '수정 저장' : '에이전트 저장'}</span>
                  </button>
                </div>
              </section>
            )}

            {/* Registered Agents List */}
            {agents.length === 0 ? (
              <div className="kora-surface-card rounded-[22px] p-8 text-center space-y-2">
                <p className="text-sm font-semibold text-[var(--kora-text)]">
                  등록된 커스텀 에이전트가 없습니다.
                </p>
                <p className="text-xs text-[var(--kora-text-muted)]">
                  새 에이전트 만들기로 시스템 프롬프트, 모델, 도구, 스킬 조합을 구성하세요.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {agents.map((agent) => {
                  const isChatActive = activeChatAgentId === agent.id;
                  const isWorkshopActive = activeWorkshopAgentId === agent.id;
                  const isTesting = testingAgentId === agent.id;
                  const attachedSkills = agent.skillIds
                    .map((id) => skillById.get(id))
                    .filter((s): s is KoraCustomSkill => Boolean(s));

                  return (
                    <div
                      key={agent.id}
                      className="kora-surface-card rounded-[22px] p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div
                            className="w-10 h-10 rounded-[12px] flex items-center justify-center text-base shrink-0"
                            style={{
                              backgroundColor: 'color-mix(in srgb, #7C3AED 13%, transparent)',
                              border: '1px solid color-mix(in srgb, #7C3AED 24%, transparent)',
                            }}
                          >
                            {agent.icon || <Bot className="w-4 h-4 text-[#7C3AED]" strokeWidth={1.75} />}
                          </div>
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="text-sm font-semibold text-[var(--kora-text)]">
                                {agent.name}
                              </h3>
                              <span className="inline-flex items-center text-[10.5px] font-medium leading-none whitespace-nowrap shrink-0 px-2 py-0.5 rounded-lg bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]">
                                {ENGINE_LABELS[agent.engineMode].label}
                              </span>
                              {isChatActive && (
                                <span className="inline-flex items-center text-[10.5px] font-medium leading-none whitespace-nowrap shrink-0 px-2 py-0.5 rounded-lg bg-emerald-500/14 text-emerald-700 dark:text-emerald-300">
                                  1:1 채팅 활성
                                </span>
                              )}
                              {isWorkshopActive && (
                                <span className="inline-flex items-center text-[10.5px] font-medium leading-none whitespace-nowrap shrink-0 px-2 py-0.5 rounded-lg bg-amber-500/14 text-amber-700 dark:text-amber-300">
                                  공방 활성
                                </span>
                              )}
                            </div>
                            {agent.description && (
                              <p className="text-xs text-[var(--kora-text-secondary)]">
                                {agent.description}
                              </p>
                            )}
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {agent.toolIds.map((tid) => (
                                <span
                                  key={tid}
                                  className="inline-flex items-center gap-1 text-[10.5px] font-mono px-1.5 py-0.5 rounded-md bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)]"
                                >
                                  <Wrench className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                                  {tid}
                                </span>
                              ))}
                              {attachedSkills.map((sk) => (
                                <span
                                  key={sk.id}
                                  className={`inline-flex items-center gap-1 text-[10.5px] px-1.5 py-0.5 rounded-md ${
                                    sk.enabled
                                      ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                                      : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-muted)] line-through'
                                  }`}
                                >
                                  <Sparkles className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                                  {sk.name}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditAgentForm(agent)}
                            title="편집"
                            className="w-8 h-8 rounded-xl inline-flex items-center justify-center shrink-0 text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDuplicateAgent(agent)}
                            title="복제"
                            className="w-8 h-8 rounded-xl inline-flex items-center justify-center shrink-0 text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteAgent(agent)}
                            title="삭제"
                            className="w-8 h-8 rounded-xl inline-flex items-center justify-center shrink-0 text-rose-500 hover:bg-rose-500/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Quick Action Row */}
                      <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
                        <button
                          type="button"
                          onClick={() => {
                            setTestingAgentId(isTesting ? null : agent.id);
                            setTestOutput('');
                            setTestLogs([]);
                          }}
                          className="kora-btn-primary h-9 w-full px-2 rounded-xl text-xs font-semibold leading-none whitespace-nowrap min-w-0 inline-flex items-center justify-center gap-1"
                        >
                          <Play className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{isTesting ? '닫기' : '테스트'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            const nextId = isChatActive ? '' : agent.id;
                            saveActiveChatAgentId(nextId);
                            setNotice(
                              nextId
                                ? `1:1 채팅에 "${agent.name}" 에이전트를 연결했습니다.`
                                : '1:1 채팅 에이전트 연결을 해제했습니다.'
                            );
                            if (nextId && onOpenChat) onOpenChat();
                          }}
                          className={`h-9 w-full px-2 rounded-xl text-xs font-semibold leading-none whitespace-nowrap min-w-0 inline-flex items-center justify-center gap-1 ${
                            isChatActive
                              ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
                              : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{isChatActive ? '1:1 연결됨' : '1:1 적용'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            const nextId = isWorkshopActive ? '' : agent.id;
                            saveActiveWorkshopAgentId(nextId);
                            setNotice(
                              nextId
                                ? `캐릭터 공방에 "${agent.name}" 에이전트를 연결했습니다.`
                                : '캐릭터 공방 에이전트 연결을 해제했습니다.'
                            );
                            if (nextId && onOpenWorkshop) onOpenWorkshop();
                          }}
                          className={`h-9 w-full px-2 rounded-xl text-xs font-semibold leading-none whitespace-nowrap min-w-0 inline-flex items-center justify-center gap-1 ${
                            isWorkshopActive
                              ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/35'
                              : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <Wand2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{isWorkshopActive ? '공방 연결됨' : '공방 적용'}</span>
                        </button>
                      </div>

                      {/* Inline Test Runner */}
                      {isTesting && (
                        <div className="kora-glass-tile rounded-2xl p-3 space-y-2.5">
                          <textarea
                            rows={2}
                            value={testInput}
                            onChange={(e) => setTestInput(e.target.value)}
                            placeholder="이 에이전트에게 보낼 테스트 프롬프트를 입력하세요..."
                            className="kora-input w-full rounded-xl p-2.5 text-xs text-slate-900 dark:text-slate-100"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-slate-500">
                              시스템 프롬프트 + 활성 스킬 + 선택 도구 반영
                            </span>
                            <button
                              type="button"
                              disabled={testRunning || !testInput.trim()}
                              onClick={() => void handleRunTestAgent(agent)}
                              className="kora-btn-primary min-h-[34px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                            >
                              {testRunning ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Play className="w-3.5 h-3.5" />
                              )}
                              <span>실행</span>
                            </button>
                          </div>
                          {testLogs.length > 0 && (
                            <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 space-y-0.5">
                              {testLogs.map((l, idx) => (
                                <div key={idx}>{l}</div>
                              ))}
                            </div>
                          )}
                          {testOutput && (
                            <div className="rounded-xl bg-black/5 dark:bg-black/30 p-3 text-xs text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                              {testOutput}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 2: SKILLS ==================== */}
        {activeTab === 'skills' && (
          <div className="space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                스킬을 등록·ON/OFF하거나 <span className="font-mono">.md / SKILL.md</span> 파일을 가져와 원하는 에이전트에 장착할 수 있습니다.
              </p>
              <div className="grid grid-cols-2 gap-1.5 w-full sm:w-auto shrink-0">
                <button
                  type="button"
                  onClick={() => skillFileInputRef.current?.click()}
                  className="kora-btn-glass h-9 w-full px-2.5 rounded-xl text-xs font-semibold leading-none whitespace-nowrap min-w-0 text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5"
                >
                  <FileUp className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">파일 가져오기</span>
                </button>
                <input
                  ref={skillFileInputRef}
                  type="file"
                  accept=".md,.markdown,.txt"
                  onChange={(e) => void handleImportSkillFile(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={openNewSkillForm}
                  className="kora-btn-primary h-9 w-full px-2.5 rounded-xl text-xs font-semibold leading-none whitespace-nowrap min-w-0 inline-flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">새 스킬 등록</span>
                </button>
              </div>
            </div>

            {showSkillForm && (
              <section className="kora-surface-card rounded-[22px] p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {editingSkillId ? '스킬 편집' : '새 스킬 등록'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setShowSkillForm(false);
                      setEditingSkillId(null);
                    }}
                    className="p-1.5 rounded-xl text-slate-500 hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 block">
                    <span className="text-[11.5px] font-semibold text-slate-700 dark:text-slate-200">
                      스킬 이름 *
                    </span>
                    <input
                      type="text"
                      value={skillDraft.name}
                      onChange={(e) =>
                        setSkillDraft((prev) => ({ ...prev, name: e.target.value }))
                      }
                      placeholder="예: 문체 윤문 스킬"
                      className="kora-input w-full h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11.5px] font-semibold text-slate-700 dark:text-slate-200">
                      트리거 / 용도
                    </span>
                    <input
                      type="text"
                      value={skillDraft.trigger}
                      onChange={(e) =>
                        setSkillDraft((prev) => ({ ...prev, trigger: e.target.value }))
                      }
                      placeholder="예: 장문 서사 작성 또는 대사 교정 시"
                      className="kora-input w-full h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100"
                    />
                  </label>
                </div>

                <label className="space-y-1 block">
                  <span className="text-[11.5px] font-semibold text-slate-700 dark:text-slate-200">
                    설명
                  </span>
                  <input
                    type="text"
                    value={skillDraft.description}
                    onChange={(e) =>
                      setSkillDraft((prev) => ({ ...prev, description: e.target.value }))
                    }
                    placeholder="스킬의 핵심 역할을 1줄로 설명하세요."
                    className="kora-input w-full h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="text-[11.5px] font-semibold text-slate-700 dark:text-slate-200">
                    본문 지침 · Markdown
                  </span>
                  <textarea
                    rows={5}
                    value={skillDraft.instructions}
                    onChange={(e) =>
                      setSkillDraft((prev) => ({ ...prev, instructions: e.target.value }))
                    }
                    placeholder="에이전트 프롬프트에 주입할 구체적인 절차·규칙을 작성하세요..."
                    className="kora-input w-full rounded-2xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </label>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowSkillForm(false);
                      setEditingSkillId(null);
                    }}
                    className="kora-btn-glass min-h-[36px] px-3.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveSkill}
                    className="kora-btn-primary min-h-[36px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{editingSkillId ? '수정 저장' : '스킬 저장'}</span>
                  </button>
                </div>
              </section>
            )}

            <div className="space-y-2.5">
              {skills.map((skill) => {
                const usedBy = agents.filter((a) => a.skillIds.includes(skill.id));
                return (
                  <div
                    key={skill.id}
                    className={`kora-surface-card rounded-[22px] p-4 space-y-2 ${
                      !skill.enabled ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                            {skill.name}
                          </h3>
                          {skill.sourceFileName && (
                            <span className="inline-flex items-center text-[10px] font-mono leading-none whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                              {skill.sourceFileName}
                            </span>
                          )}
                          <span className="inline-flex items-center text-[10px] font-semibold leading-none whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-700 dark:text-violet-300">
                            장착 에이전트 {usedBy.length}개
                          </span>
                        </div>
                        {skill.description && (
                          <p className="text-xs text-slate-600 dark:text-slate-300">
                            {skill.description}
                          </p>
                        )}
                        {skill.trigger && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            트리거/용도: {skill.trigger}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <label className="inline-flex items-center justify-center gap-1.5 min-h-[32px] px-2.5 rounded-xl text-[11px] font-semibold leading-none whitespace-nowrap shrink-0 text-slate-700 dark:text-slate-200 cursor-pointer bg-black/5 dark:bg-white/5">
                          <input
                            type="checkbox"
                            checked={skill.enabled}
                            onChange={() => handleToggleSkill(skill.id)}
                            aria-label={`${skill.name} 활성화 토글`}
                            className="w-3.5 h-3.5 accent-[#7C3AED] shrink-0"
                          />
                          <span>{skill.enabled ? 'ON' : 'OFF'}</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => openEditSkillForm(skill)}
                          title="편집"
                          className="w-8 h-8 rounded-xl inline-flex items-center justify-center shrink-0 text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSkill(skill)}
                          title="삭제"
                          className="w-8 h-8 rounded-xl inline-flex items-center justify-center shrink-0 text-rose-500 hover:bg-rose-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {skill.instructions && (
                      <pre className="rounded-2xl bg-black/[0.04] dark:bg-black/25 p-2.5 text-[11px] font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap max-h-28 overflow-y-auto">
                        {skill.instructions}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
