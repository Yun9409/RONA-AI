import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  Globe2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  UserPlus,
  Wand2,
} from 'lucide-react';
import type {
  CharacterCard,
  EngineSettings,
  GroupWorldview,
  LocalModel,
  LtmMemoryNode,
  RisuPreset,
} from '../types/studio';
import { sendLocalLlmChat } from '../utils/localBackends';
import {
  registerBackgroundLlmController,
  runWithLocalLlmLifecycle,
  unregisterBackgroundLlmController,
} from '../utils/onDeviceLifecycle';
import { applyPresetSampling } from '../utils/presetUtils';
import {
  getUnifiedRagEngine,
  syncUnifiedRagIndex,
  type UnifiedRagResult,
} from '../utils/unifiedRagEngine';
import {
  buildCopilotApplyFeedback,
  buildCopilotSystemPrompt,
  buildCopilotUserPrompt,
  detectCopilotResponseIssue,
  detectProposalConflicts,
  mergeCopilotProposal,
  parseCopilotResponseSafe,
  type CopilotLoreProposal,
  type CopilotMessage,
  type WorkshopCopilotProposal,
} from '../utils/workshopCopilot';
import { RagContextBadge } from './RagContextBadge';
import { LOREBOOK_CATEGORY_META } from './WorkshopLorebookList';
import {
  idbGetValue,
  PERSIST_KEYS,
  schedulePersistedWrite,
} from '../utils/studioPersistenceIdb';

interface WorkshopCopilotTabProps {
  characters: CharacterCard[];
  activeChar: CharacterCard | null;
  worldviews: GroupWorldview[];
  activeWorldview: GroupWorldview | null;
  ltmMemories: LtmMemoryNode[];
  settings: EngineSettings;
  activePreset: RisuPreset | null;
  usePresetForAi: boolean;
  models: LocalModel[];
  ragEnabled: boolean;
  hasLlmReady: boolean;
  activeModelSummary: string;
  onApplyFullProposal: (
    proposal: WorkshopCopilotProposal,
    modeOverride?: 'update' | 'create'
  ) => void;
  onApplyCharacterPatch: (
    proposal: WorkshopCopilotProposal,
    modeOverride?: 'update' | 'create'
  ) => void;
  onApplyWorldviewPatch: (proposal: WorkshopCopilotProposal) => void;
  onApplyLoreProposal: (lore: CopilotLoreProposal) => void;
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
  onOpenModels: () => void;
  onOpenSettings: () => void;
}

const STARTER_PROMPTS = [
  '새 캐릭터의 성격, 말투, 첫 상황 초안을 함께 기획해 줘',
  '현재 캐릭터의 설정과 말투를 더 입체적으로 다듬어 줘',
  '현재 세계관에 어울리는 장소·세력·규칙 로어북 3개를 제안해 줘',
  '기존 캐릭터·세계관·장기기억과 충돌하는 설정이 있는지 점검해 줘',
];

const COPILOT_STORAGE_KEY = 'kora_workshop_copilot_v1';

interface PersistedCopilotState {
  copilotMode: 'update' | 'create';
  messages: CopilotMessage[];
  expandedCardKeys: Record<string, boolean>;
  updatedAt: number;
}

function loadCopilotFromLocalStorage(): PersistedCopilotState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(COPILOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedCopilotState>;
    if (!parsed || !Array.isArray(parsed.messages)) return null;
    return {
      copilotMode: parsed.copilotMode === 'create' ? 'create' : 'update',
      messages: parsed.messages.filter(
        (m): m is CopilotMessage =>
          Boolean(m && typeof m === 'object' && typeof m.id === 'string' && typeof m.text === 'string')
      ),
      expandedCardKeys:
        parsed.expandedCardKeys && typeof parsed.expandedCardKeys === 'object'
          ? parsed.expandedCardKeys
          : {},
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

function compactCopilotMessagesForLocalStorage(msgs: CopilotMessage[]): CopilotMessage[] {
  return msgs.map((m) => {
    if (!m.ragResult?.promptBlock || m.ragResult.promptBlock.length <= 4000) {
      return m;
    }
    return {
      ...m,
      ragResult: {
        ...m.ragResult,
        promptBlock: `${m.ragResult.promptBlock.slice(0, 4000)}…`,
      },
    };
  });
}

function nowTimeCompact(): string {
  return new Date().toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const WorkshopCopilotTab: React.FC<WorkshopCopilotTabProps> = ({
  characters,
  activeChar,
  worldviews,
  activeWorldview,
  ltmMemories,
  settings,
  activePreset,
  usePresetForAi,
  models,
  ragEnabled,
  hasLlmReady,
  activeModelSummary,
  onApplyFullProposal,
  onApplyCharacterPatch,
  onApplyWorldviewPatch,
  onApplyLoreProposal,
  onNotify,
  onError,
  onOpenModels,
  onOpenSettings,
}) => {
  const initialPersisted = useMemo(() => loadCopilotFromLocalStorage(), []);
  const initialUpdatedAtRef = useRef<number>(initialPersisted?.updatedAt ?? 0);
  const userTouchedRef = useRef(false);

  const [copilotMode, setCopilotMode] = useState<'update' | 'create'>(() => {
    if (initialPersisted?.copilotMode) {
      if (initialPersisted.copilotMode === 'update' && !activeChar) return 'create';
      return initialPersisted.copilotMode;
    }
    return activeChar ? 'update' : 'create';
  });
  const [messages, setMessages] = useState<CopilotMessage[]>(
    () => initialPersisted?.messages || []
  );
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusLabel, setStatusLabel] = useState<string | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [lastRagResult, setLastRagResult] = useState<UnifiedRagResult | null>(() => {
    const list = initialPersisted?.messages || [];
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].ragResult) return list[i].ragResult!;
    }
    return null;
  });
  const [expandedCardKeys, setExpandedCardKeys] = useState<Record<string, boolean>>(
    () => initialPersisted?.expandedCardKeys || {}
  );
  const abortRef = useRef<AbortController | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const persistenceReadyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void idbGetValue<PersistedCopilotState>(PERSIST_KEYS.WORKSHOP_COPILOT)
      .then((rec) => {
        if (cancelled || userTouchedRef.current || !rec || !Array.isArray(rec.messages)) {
          persistenceReadyRef.current = true;
          return;
        }
        const idbUpdatedAt = typeof rec.updatedAt === 'number' ? rec.updatedAt : 0;
        if (idbUpdatedAt >= initialUpdatedAtRef.current && rec.messages.length > 0) {
          setMessages(rec.messages);
          setCopilotMode(rec.copilotMode === 'create' || !activeChar ? 'create' : 'update');
          setExpandedCardKeys(
            rec.expandedCardKeys && typeof rec.expandedCardKeys === 'object'
              ? rec.expandedCardKeys
              : {}
          );
          let foundRag: UnifiedRagResult | null = null;
          for (let i = rec.messages.length - 1; i >= 0; i--) {
            if (rec.messages[i].ragResult) {
              foundRag = rec.messages[i].ragResult!;
              break;
            }
          }
          setLastRagResult(foundRag);
        }
        persistenceReadyRef.current = true;
      })
      .catch(() => {
        persistenceReadyRef.current = true;
      });
    return () => {
      cancelled = true;
    };
    // Hydrate once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!persistenceReadyRef.current && !userTouchedRef.current) return;
    const payload: PersistedCopilotState = {
      copilotMode,
      messages,
      expandedCardKeys,
      updatedAt: Date.now(),
    };
    schedulePersistedWrite(PERSIST_KEYS.WORKSHOP_COPILOT, payload);
    try {
      const compactPayload: PersistedCopilotState = {
        ...payload,
        messages: compactCopilotMessagesForLocalStorage(messages),
      };
      window.localStorage.setItem(COPILOT_STORAGE_KEY, JSON.stringify(compactPayload));
    } catch {
      // IndexedDB holds the full payload cleanly
    }
  }, [copilotMode, messages, expandedCardKeys]);

  useEffect(() => {
    if (!confirmResetOpen) return;
    const id = window.setTimeout(() => setConfirmResetOpen(false), 5000);
    return () => window.clearTimeout(id);
  }, [confirmResetOpen]);

  const linkedWorldview = useMemo(() => {
    if (activeChar?.worldviewId) {
      return worldviews.find((w) => w.id === activeChar.worldviewId) || activeWorldview;
    }
    return activeWorldview;
  }, [activeChar?.worldviewId, worldviews, activeWorldview]);

  const latestProposal = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].proposal) return messages[i].proposal!;
    }
    return null;
  }, [messages]);

  const toggleCardSection = (key: string) => {
    userTouchedRef.current = true;
    setExpandedCardKeys((prev) => ({ ...prev, [key]: prev[key] === false }));
  };

  const isSectionOpen = (key: string) => expandedCardKeys[key] !== false;

  const markSectionApplied = (
    msgId: string,
    sectionKey: string,
    summaryFeedback?: string
  ) => {
    userTouchedRef.current = true;
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              appliedSections: { ...(m.appliedSections || {}), [sectionKey]: true },
              ...(summaryFeedback ? { applySummary: summaryFeedback } : {}),
            }
          : m
      )
    );
  };

  const markAllApplied = (msgId: string, proposal: WorkshopCopilotProposal) => {
    userTouchedRef.current = true;
    const nextApplied: Record<string, boolean> = {};
    if (proposal.character) nextApplied.character = true;
    if (proposal.worldview) nextApplied.worldview = true;
    for (const l of proposal.lorebooks || []) {
      nextApplied[`lore:${l.tempId}`] = true;
    }
    const hasFixedPrompt = Boolean(
      proposal.character?.fixedPrompt?.trim() ||
        proposal.character?.systemPrompt?.trim() ||
        proposal.character?.postHistoryInstructions?.trim()
    );
    const loreCount = (proposal.lorebooks || []).length;
    const applySummary = buildCopilotApplyFeedback({
      hasFixedPrompt,
      loreCount,
      fallbackLabel: '제안 전체 반영됨',
    });
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              appliedSections: { ...(m.appliedSections || {}), ...nextApplied },
              applySummary,
            }
          : m
      )
    );
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const runCopilotTurn = async (params: {
    userText: string;
    historyBeforeUser: CopilotMessage[];
    baseMessagesWithUser: CopilotMessage[];
    insertAfterUserId?: string;
    scrollOnDone?: boolean;
  }) => {
    const {
      userText,
      historyBeforeUser,
      baseMessagesWithUser,
      insertAfterUserId,
      scrollOnDone = true,
    } = params;
    if (!userText.trim() || busy) return;

    if (!hasLlmReady) {
      onError('연결된 LLM 모델이 없습니다. 먼저 로컬 모델이나 API를 연결해 주세요.');
      return;
    }

    let baseProposal: WorkshopCopilotProposal | null = null;
    for (let i = historyBeforeUser.length - 1; i >= 0; i--) {
      if (historyBeforeUser[i].proposal) {
        baseProposal = historyBeforeUser[i].proposal!;
        break;
      }
    }

    userTouchedRef.current = true;
    setMessages(baseMessagesWithUser);
    setBusy(true);
    setStatusLabel('통합 RAG 맥락 조회 중...');

    const controller = new AbortController();
    abortRef.current = controller;
    registerBackgroundLlmController(controller);

    try {
      // 1. Always consult Phase 1 Unified RAG first
      syncUnifiedRagIndex(characters, worldviews, ltmMemories);
      const linkedCharIds = linkedWorldview
        ? characters
            .filter((c) => c.worldviewId === linkedWorldview.id)
            .map((c) => c.id)
        : [];
      const ragRes = getUnifiedRagEngine().search({
        caller: `workshop:copilot:${copilotMode}`,
        mode: 'workshop',
        query: [
          userText,
          activeChar?.name,
          activeChar?.subtitle,
          linkedWorldview?.name,
        ]
          .filter(Boolean)
          .join(' '),
        recentTurns: historyBeforeUser
          .filter(
            (m) =>
              m.issueKind !== 'refusal' &&
              m.issueKind !== 'error' &&
              m.issueKind !== 'empty'
          )
          .slice(-4)
          .map((m) => m.text),
        keywords: [
          ...(activeChar ? [activeChar.name, ...activeChar.tags] : []),
          ...(linkedWorldview ? [linkedWorldview.name] : []),
        ],
        activeCharacterId: copilotMode === 'update' ? activeChar?.id : undefined,
        linkedCharacterIds: linkedCharIds,
        worldviewId: linkedWorldview?.id,
        settings,
        loreSettings: activeChar?.loreSettings || linkedWorldview?.loreSettings,
        enabled: ragEnabled,
        silentPreview: false,
      });
      setLastRagResult(ragRes);

      setStatusLabel('AI 공방 상담사가 초안을 작성 중...');

      const baseSettings = applyPresetSampling(
        settings,
        usePresetForAi && activePreset ? activePreset : undefined
      );
      const copilotSettings: EngineSettings = {
        ...baseSettings,
        temperature: Math.min(0.75, baseSettings.temperature ?? 0.65),
        maxTokens:
          baseSettings.maxTokens > 0
            ? Math.max(2048, baseSettings.maxTokens)
            : -1,
      };

      const targetLang =
        activeChar?.responseLang &&
        activeChar.responseLang !== '자동 (원문 유지)' &&
        String(activeChar.responseLang) !== '원문 유지'
          ? activeChar.responseLang
          : '한국어';

      const sysPrompt = buildCopilotSystemPrompt({
        mode: copilotMode,
        outputLanguage: targetLang,
        hasActiveProposal: Boolean(baseProposal),
      });
      const userPrompt = buildCopilotUserPrompt({
        userInput: userText,
        mode: copilotMode,
        activeChar: copilotMode === 'update' ? activeChar : null,
        activeWorldview: linkedWorldview,
        ragBlock: ragRes.promptBlock,
        history: historyBeforeUser,
        activeProposal: baseProposal,
      });

      const rawResponse = await runWithLocalLlmLifecycle(
        copilotSettings,
        models,
        async () => {
          const res = await sendLocalLlmChat(
            copilotSettings,
            sysPrompt,
            [{ role: 'user', content: userPrompt }],
            controller.signal,
            undefined,
            undefined,
            { jsonMode: true }
          );
          return res.text;
        },
        { activityKind: 'llm', activityLabel: 'AI 공방 상담 생성 중...' }
      );

      let finalRawResponse = rawResponse;
      let parsed = parseCopilotResponseSafe(rawResponse, copilotMode);
      const initialIssue = detectCopilotResponseIssue(rawResponse, parsed);

      // Local model safety: 1 automatic lightweight JSON repair retry if malformed JSON (skip if refusal/empty)
      if (
        parsed.needsRetry &&
        initialIssue.issueKind !== 'refusal' &&
        initialIssue.issueKind !== 'empty' &&
        !controller.signal.aborted
      ) {
        setStatusLabel('응답 구조 복구 재시도 중...');
        const repairRaw = await runWithLocalLlmLifecycle(
          copilotSettings,
          models,
          async () => {
            const res = await sendLocalLlmChat(
              { ...copilotSettings, temperature: 0.2 },
              '주어진 초안 텍스트를 반드시 유효한 단일 JSON 객체({"reply":"...","proposal":{...}})로만 복구해 출력하세요. 설명이나 코드블록은 넣지 마세요.',
              [{ role: 'user', content: rawResponse.slice(0, 3500) }],
              controller.signal,
              undefined,
              undefined,
              { jsonMode: true }
            );
            return res.text;
          },
          { activityKind: 'llm', activityLabel: 'JSON 구조 복구 중...' }
        );
        const repaired = parseCopilotResponseSafe(repairRaw, copilotMode);
        if (repaired.proposal || !repaired.needsRetry) {
          parsed = repaired;
          finalRawResponse = repairRaw;
        }
      }

      const finalIssue = detectCopilotResponseIssue(finalRawResponse, parsed);
      let finalProposal = parsed.proposal;
      if (finalProposal && parsed.partialPatch && baseProposal) {
        finalProposal = mergeCopilotProposal(baseProposal, finalProposal);
      }
      if (finalProposal) {
        finalProposal = {
          ...finalProposal,
          conflicts: detectProposalConflicts(
            finalProposal,
            copilotMode === 'update' ? activeChar : null,
            linkedWorldview,
            ragRes
          ),
        };
      }

      const assistantMsg: CopilotMessage = {
        id: `cop-a-${Date.now()}`,
        role: 'assistant',
        text: parsed.reply,
        createdAt: nowTimeCompact(),
        proposal: finalProposal,
        ragResult: ragRes,
        ...(finalIssue.issueKind
          ? {
              issueKind: finalIssue.issueKind,
              issueDetail: finalIssue.issueDetail,
            }
          : {}),
      };

      setMessages((prev) => {
        if (insertAfterUserId) {
          const anchorIdx = prev.findIndex((m) => m.id === insertAfterUserId);
          if (anchorIdx >= 0) {
            return [
              ...prev.slice(0, anchorIdx + 1),
              assistantMsg,
              ...prev.slice(anchorIdx + 1),
            ];
          }
        }
        return [...prev, assistantMsg];
      });

      if (scrollOnDone) {
        window.setTimeout(
          () => feedEndRef.current?.scrollIntoView({ behavior: 'smooth' }),
          60
        );
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        onNotify('AI 공방 상담 응답을 중단했습니다.');
      } else {
        onError(
          err instanceof Error
            ? err.message
            : 'AI 공방 상담사 응답 생성 중 오류가 발생했습니다.'
        );
      }
    } finally {
      unregisterBackgroundLlmController(controller);
      abortRef.current = null;
      setBusy(false);
      setStatusLabel(null);
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || busy) return;
    if (!hasLlmReady) {
      onError('연결된 LLM 모델이 없습니다. 먼저 로컬 모델이나 API를 연결해 주세요.');
      return;
    }

    const userMsg: CopilotMessage = {
      id: `cop-u-${Date.now()}`,
      role: 'user',
      text,
      createdAt: nowTimeCompact(),
    };

    if (!overrideText) setInput('');
    await runCopilotTurn({
      userText: text,
      historyBeforeUser: messages,
      baseMessagesWithUser: [...messages, userMsg],
    });
  };

  const handleDeleteMessage = (msgId: string) => {
    if (busy) return;
    userTouchedRef.current = true;
    setMessages((prev) => prev.filter((m) => m.id !== msgId));
  };

  const handleRetryAssistantMessage = async (assistantMsgId: string) => {
    if (busy) return;
    const idx = messages.findIndex((m) => m.id === assistantMsgId);
    if (idx < 0) return;

    let userIdx = -1;
    for (let i = idx - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        userIdx = i;
        break;
      }
    }
    if (userIdx < 0) {
      onError('다시 요청할 직전 사용자 메시지를 찾지 못했습니다.');
      return;
    }

    const prevUserMsg = messages[userIdx];
    const historyBeforeUser = messages.slice(0, userIdx);
    const remainingMessages = messages.filter((m) => m.id !== assistantMsgId);

    await runCopilotTurn({
      userText: prevUserMsg.text,
      historyBeforeUser,
      baseMessagesWithUser: remainingMessages,
      insertAfterUserId: prevUserMsg.id,
      scrollOnDone: idx === messages.length - 1,
    });
  };

  const handleResendUserMessage = async (userMsgId: string) => {
    if (busy) return;
    const userIdx = messages.findIndex((m) => m.id === userMsgId);
    if (userIdx < 0) return;
    const userMsg = messages[userIdx];
    await runCopilotTurn({
      userText: userMsg.text,
      historyBeforeUser: messages.slice(0, userIdx),
      baseMessagesWithUser: messages,
      insertAfterUserId: userMsg.id,
      scrollOnDone: userIdx === messages.length - 1,
    });
  };

  return (
    <div className="space-y-3">
      {/* Context Strip */}
      <section className="kora-surface rounded-3xl p-3.5 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="grid grid-cols-2 gap-1 bg-[var(--kora-surface-2)] p-1 rounded-full w-full sm:w-auto">
            <button
              type="button"
              onClick={() => {
                userTouchedRef.current = true;
                setCopilotMode('update');
              }}
              disabled={!activeChar}
              className={`h-8 w-full px-3 rounded-full text-xs font-semibold flex items-center justify-center transition-colors whitespace-nowrap min-w-0 ${
                copilotMode === 'update'
                  ? 'kora-btn-primary'
                  : 'text-slate-600 dark:text-[#C4C7C5]'
              }`}
            >
              <span className="truncate">현재 캐릭터 보완</span>
            </button>
            <button
              type="button"
              onClick={() => {
                userTouchedRef.current = true;
                setCopilotMode('create');
              }}
              className={`h-8 w-full px-3 rounded-full text-xs font-semibold flex items-center justify-center transition-colors whitespace-nowrap min-w-0 ${
                copilotMode === 'create'
                  ? 'kora-btn-primary'
                  : 'text-slate-600 dark:text-[#C4C7C5]'
              }`}
            >
              <span className="truncate">새 캐릭터 기획</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <RagContextBadge
              result={lastRagResult}
              ragEnabled={ragEnabled}
              label="통합 RAG"
              compact
            />
            {messages.length > 0 && (
              confirmResetOpen ? (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      userTouchedRef.current = true;
                      setConfirmResetOpen(false);
                      setMessages([]);
                      setLastRagResult(null);
                      setExpandedCardKeys({});
                      const cleared: PersistedCopilotState = {
                        copilotMode,
                        messages: [],
                        expandedCardKeys: {},
                        updatedAt: Date.now(),
                      };
                      schedulePersistedWrite(PERSIST_KEYS.WORKSHOP_COPILOT, cleared, 0);
                      try {
                        window.localStorage.removeItem(COPILOT_STORAGE_KEY);
                      } catch {
                        // Ignore
                      }
                      onNotify('새 AI 공방 상담을 시작합니다.');
                    }}
                    className="h-8 px-2.5 rounded-full bg-rose-500 text-white text-[12px] font-semibold flex items-center gap-1 whitespace-nowrap"
                  >
                    초기화 확인
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResetOpen(false)}
                    className="kora-btn-glass h-8 px-2.5 rounded-full text-[12px] font-medium text-slate-600 dark:text-[#C4C7C5] whitespace-nowrap"
                  >
                    취소
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmResetOpen(true)}
                  className="kora-btn-glass h-8 px-2.5 rounded-full text-[12px] font-medium text-slate-600 dark:text-[#C4C7C5] flex items-center gap-1 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>새 상담</span>
                </button>
              )
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[12px] text-slate-500 dark:text-[#9AA0A6] px-1">
          <span>
            대상:{' '}
            <strong className="text-slate-800 dark:text-[#E3E3E3]">
              {copilotMode === 'create'
                ? '신규 캐릭터 초안'
                : activeChar?.name || '선택 없음'}
            </strong>
          </span>
          {linkedWorldview && (
            <span>
              · 세계관:{' '}
              <strong className="text-teal-600 dark:text-teal-300">
                {linkedWorldview.name}
              </strong>
            </span>
          )}
          <span className="font-mono ml-auto truncate max-w-[160px]">
            {activeModelSummary}
          </span>
        </div>
      </section>

      {!hasLlmReady && (
        <section className="kora-surface rounded-3xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-600 dark:text-amber-300">
          <span>상담을 시작하려면 로컬 LLM 또는 API 모델을 먼저 연결해 주세요.</span>
          <div className="grid grid-cols-2 gap-1.5 w-full sm:w-auto shrink-0">
            <button
              type="button"
              onClick={onOpenModels}
              className="kora-btn-tonal h-8 w-full min-w-0 overflow-hidden px-3 rounded-full text-xs font-semibold flex items-center justify-center whitespace-nowrap"
            >
              로컬 모델
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="kora-btn-glass h-8 w-full min-w-0 overflow-hidden px-3 rounded-full text-xs font-semibold flex items-center justify-center whitespace-nowrap"
            >
              API 설정
            </button>
          </div>
        </section>
      )}

      {/* Consultation Feed */}
      <section className="space-y-3">
        {messages.length === 0 ? (
          <div className="kora-surface rounded-3xl p-6 space-y-4 text-center">
            <div className="w-11 h-11 rounded-2xl bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] flex items-center justify-center mx-auto">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-[#E3E3E3]">
                AI 공방 상담사
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#9AA0A6] max-w-md mx-auto leading-relaxed">
                원하는 방향을 편하게 말씀하시면 기존 캐릭터·로어북·세계관·장기기억을
                조회한 뒤 구조화된 검토 카드로 제안해 드립니다.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left max-w-2xl mx-auto">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={busy || !hasLlmReady}
                  onClick={() => void handleSend(prompt)}
                  className="kora-surface-interactive rounded-2xl bg-[var(--kora-surface-1)] p-3 text-xs text-slate-700 dark:text-[#E3E3E3] leading-relaxed disabled:opacity-45"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg, msgIndex) => {
            if (msg.role === 'user') {
              const isLastMessage = msgIndex === messages.length - 1;
              return (
                <div key={msg.id} className="flex flex-col items-end gap-1">
                  <div className="max-w-[88%] sm:max-w-[75%] rounded-3xl bg-[var(--kora-tonal-bg)] text-[var(--kora-tonal-text)] px-4 py-2.5 text-xs sm:text-sm whitespace-pre-wrap leading-relaxed">
                    {msg.text}
                  </div>
                  <div className="flex items-center gap-1.5 px-1">
                    {isLastMessage && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleResendUserMessage(msg.id)}
                        className="kora-btn-tonal h-6 px-2.5 rounded-full text-[12px] font-semibold flex items-center gap-1 disabled:opacity-45"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>재전송</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDeleteMessage(msg.id)}
                      className="h-6 px-2 rounded-full text-[12px] text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 flex items-center gap-1 transition-colors disabled:opacity-45"
                      title="메시지 삭제"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>삭제</span>
                    </button>
                  </div>
                </div>
              );
            }

            const prop = msg.proposal;
            const applied = msg.appliedSections || {};
            const hasIssue = Boolean(msg.issueKind);
            const isSevereIssue =
              msg.issueKind === 'refusal' || msg.issueKind === 'error';
            const issueBadgeText =
              msg.issueKind === 'refusal'
                ? '안전 필터 답변 거부 감지'
                : msg.issueKind === 'parse_error'
                  ? 'JSON 형식 오류 · 검토 카드 미생성'
                  : msg.issueKind === 'empty'
                    ? '빈 응답 감지'
                    : msg.issueKind === 'error'
                      ? '응답 생성 오류'
                      : '';

            return (
              <div key={msg.id} className="space-y-2.5">
                <div
                  className={`kora-surface rounded-3xl p-4 space-y-2.5 ${
                    isSevereIssue
                      ? 'ring-1 ring-rose-500/40 bg-rose-500/[0.04]'
                      : hasIssue
                        ? 'ring-1 ring-amber-500/40 bg-amber-500/[0.04]'
                        : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--kora-accent-text)] flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      AI 공방 상담사
                    </span>
                    <div className="flex items-center gap-1.5">
                      {msg.ragResult && (
                        <RagContextBadge result={msg.ragResult} label="참조" compact />
                      )}
                      <span className="text-[12px] text-slate-400">{msg.createdAt}</span>
                    </div>
                  </div>
                  {hasIssue && (
                    <div
                      className={`rounded-2xl px-3 py-2 text-[12px] flex items-start gap-1.5 leading-relaxed ${
                        isSevereIssue
                          ? 'bg-rose-500/10 text-rose-500 dark:text-rose-300'
                          : 'bg-amber-500/10 text-amber-600 dark:text-amber-300'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <div className="space-y-0.5 min-w-0">
                        <p className="font-semibold">{issueBadgeText}</p>
                        {msg.issueDetail && (
                          <p className="opacity-90">{msg.issueDetail}</p>
                        )}
                      </div>
                    </div>
                  )}
                  <p className="text-xs sm:text-sm text-slate-800 dark:text-[#E3E3E3] whitespace-pre-wrap leading-relaxed">
                    {msg.text}
                  </p>
                  <div className="flex items-center justify-end gap-1.5 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRetryAssistantMessage(msg.id)}
                      className={`${
                        hasIssue || !prop
                          ? 'kora-btn-tonal font-semibold'
                          : 'kora-btn-glass text-slate-600 dark:text-[#C4C7C5]'
                      } h-7 px-2.5 rounded-full text-[12px] flex items-center gap-1 disabled:opacity-45`}
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>다시 받기</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDeleteMessage(msg.id)}
                      className={`h-7 px-2.5 rounded-full text-[12px] flex items-center gap-1 transition-colors disabled:opacity-45 ${
                        hasIssue
                          ? 'bg-rose-500/15 text-rose-500 dark:text-rose-300 font-semibold hover:bg-rose-500/20'
                          : 'kora-btn-glass text-slate-500 dark:text-[#9AA0A6] hover:text-rose-400'
                      }`}
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>삭제</span>
                    </button>
                  </div>
                </div>

                {/* Structured Review Proposal Card */}
                {prop && (
                  <div className="kora-surface rounded-3xl p-4 space-y-3 ring-1 ring-[var(--kora-accent)]/30">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <p className="text-[12px] font-semibold text-[var(--kora-accent-text)]">
                          검토 카드
                        </p>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                          {prop.summary}
                        </h3>
                      </div>

                      <div
                        className={`grid ${
                          prop.character ? 'grid-cols-2' : 'grid-cols-1'
                        } gap-1.5 w-full sm:w-auto shrink-0`}
                      >
                        {prop.character && (
                          <button
                            type="button"
                            onClick={() => {
                              onApplyFullProposal(prop, 'create');
                              markAllApplied(msg.id, prop);
                            }}
                            className="kora-btn-glass h-8 w-full px-3 rounded-full text-[12px] font-semibold text-slate-700 dark:text-[#E3E3E3] flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                          >
                            <UserPlus className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                            <span className="truncate">새 캐릭터로 추가</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            onApplyFullProposal(prop);
                            markAllApplied(msg.id, prop);
                          }}
                          className="kora-btn-primary h-8 w-full px-3.5 rounded-full text-[12px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                        >
                          <Check className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">전체 적용</span>
                        </button>
                      </div>
                    </div>

                    {msg.applySummary && (
                      <div
                        data-testid="copilot-apply-summary"
                        role="status"
                        className="rounded-2xl bg-emerald-500/12 border border-emerald-500/30 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5"
                      >
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>{msg.applySummary}</span>
                      </div>
                    )}

                    {/* RAG Conflict Warning Banner */}
                    {prop.conflicts.length > 0 && (
                      <div className="rounded-2xl bg-amber-500/10 p-3 space-y-1.5">
                        <p className="text-xs font-semibold text-amber-600 dark:text-amber-300 flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>RAG 설정 충돌·중복 확인 ({prop.conflicts.length}건)</span>
                        </p>
                        <div className="space-y-1">
                          {prop.conflicts.map((c) => (
                            <div
                              key={c.id}
                              className="text-[12px] text-amber-700 dark:text-amber-200/90 leading-relaxed"
                            >
                              • <strong>{c.title}</strong>
                              {c.detail ? `: ${c.detail}` : ''}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* [캐릭터 변경안] */}
                    {prop.character && (() => {
                      const secKey = `${msg.id}:char`;
                      const open = isSectionOpen(secKey);
                      const isApplied = Boolean(applied.character);
                      const char = prop.character;
                      const charFixedPrompt =
                        char.fixedPrompt?.trim() || char.systemPrompt?.trim() || '';
                      const changedFields = [
                        char.name && '이름',
                        char.subtitle !== undefined && '한 줄 소개',
                        char.tags?.length && '태그',
                        char.personality && '성격·말투',
                        char.description && '상세 설정',
                        char.scenario && '시나리오',
                        char.firstMessage && '첫 메시지',
                        (charFixedPrompt || char.postHistoryInstructions) && '고정 프롬프트',
                        char.mesExample && '예시 대화',
                        char.visualAppearance && '고정 외형',
                      ].filter(Boolean) as string[];

                      return (
                        <div className="rounded-2xl bg-[var(--kora-surface-2)] p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => toggleCardSection(secKey)}
                              className="flex items-center gap-1.5 min-w-0 text-left"
                            >
                              <ChevronDown
                                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                                  open ? 'rotate-180' : ''
                                }`}
                              />
                              <Wand2 className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                              <span className="text-xs font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                                [캐릭터 변경안]{char.name ? ` · ${char.name}` : ''}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                onApplyCharacterPatch(prop);
                                const fb = buildCopilotApplyFeedback({
                                  hasFixedPrompt: Boolean(
                                    charFixedPrompt || char.postHistoryInstructions?.trim()
                                  ),
                                  fallbackLabel: '캐릭터 변경안 반영됨',
                                });
                                markSectionApplied(msg.id, 'character', fb);
                              }}
                              className={`h-7 px-2.5 rounded-full text-[12px] font-semibold flex items-center gap-1 shrink-0 ${
                                isApplied
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : 'kora-btn-tonal'
                              }`}
                            >
                              {isApplied && <Check className="w-3 h-3" />}
                              <span>{isApplied ? '적용됨' : '선택 적용'}</span>
                            </button>
                          </div>

                          {changedFields.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {changedFields.map((f) => (
                                <span
                                  key={f}
                                  className="px-2 py-0.5 rounded-full bg-[var(--kora-surface-1)] text-[12px] font-medium text-slate-600 dark:text-[#C4C7C5]"
                                >
                                  {f}
                                </span>
                              ))}
                            </div>
                          )}

                          {open && (
                            <div className="space-y-1.5 text-xs text-slate-700 dark:text-[#C4C7C5] leading-relaxed">
                              {char.subtitle && (
                                <p>
                                  <strong className="text-slate-900 dark:text-[#E3E3E3]">
                                    소개:
                                  </strong>{' '}
                                  {char.subtitle}
                                </p>
                              )}
                              {char.personality && (
                                <p className="whitespace-pre-wrap">
                                  <strong className="text-slate-900 dark:text-[#E3E3E3]">
                                    성격·말투:
                                  </strong>{' '}
                                  {char.personality}
                                </p>
                              )}
                              {char.description && (
                                <p className="whitespace-pre-wrap line-clamp-6">
                                  <strong className="text-slate-900 dark:text-[#E3E3E3]">
                                    상세 설정:
                                  </strong>{' '}
                                  {char.description}
                                </p>
                              )}
                              {char.scenario && (
                                <p className="whitespace-pre-wrap">
                                  <strong className="text-slate-900 dark:text-[#E3E3E3]">
                                    시나리오:
                                  </strong>{' '}
                                  {char.scenario}
                                </p>
                              )}
                              {char.firstMessage && (
                                <div className="rounded-xl bg-[var(--kora-surface-1)] p-2.5 text-[12px] whitespace-pre-wrap">
                                  {char.firstMessage}
                                </div>
                              )}
                              {charFixedPrompt && (
                                <div className="rounded-xl bg-[var(--kora-surface-1)] border border-[var(--kora-accent-border)] p-2.5 space-y-1">
                                  <p className="text-[12px] font-semibold text-[var(--kora-accent-text)]">
                                    고정 프롬프트
                                  </p>
                                  <p className="text-[12px] whitespace-pre-wrap line-clamp-6">
                                    {charFixedPrompt}
                                  </p>
                                </div>
                              )}
                              {char.postHistoryInstructions && (
                                <div className="rounded-xl bg-[var(--kora-surface-1)] p-2.5 space-y-1">
                                  <p className="text-[12px] font-semibold text-slate-500 dark:text-[#9AA0A6]">
                                    대화 후 지시사항
                                  </p>
                                  <p className="text-[12px] whitespace-pre-wrap line-clamp-4">
                                    {char.postHistoryInstructions}
                                  </p>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* [세계관 개요] */}
                    {prop.worldview && (() => {
                      const secKey = `${msg.id}:world`;
                      const open = isSectionOpen(secKey);
                      const isApplied = Boolean(applied.worldview);
                      const wv = prop.worldview;

                      return (
                        <div className="rounded-2xl bg-[var(--kora-surface-2)] p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => toggleCardSection(secKey)}
                              className="flex items-center gap-1.5 min-w-0 text-left"
                            >
                              <ChevronDown
                                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                                  open ? 'rotate-180' : ''
                                }`}
                              />
                              <Globe2 className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                              <span className="text-xs font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                                [세계관 개요]{wv.name ? ` · ${wv.name}` : ''}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                onApplyWorldviewPatch(prop);
                                markSectionApplied(msg.id, 'worldview');
                              }}
                              className={`h-7 px-2.5 rounded-full text-[12px] font-semibold flex items-center gap-1 shrink-0 ${
                                isApplied
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : 'kora-btn-tonal'
                              }`}
                            >
                              {isApplied && <Check className="w-3 h-3" />}
                              <span>{isApplied ? '적용됨' : '선택 적용'}</span>
                            </button>
                          </div>

                          {open && (
                            <div className="space-y-1.5 text-xs text-slate-700 dark:text-[#C4C7C5] leading-relaxed">
                              {wv.description && (
                                <p className="whitespace-pre-wrap">{wv.description}</p>
                              )}
                              {wv.scenario && (
                                <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6]">
                                  기본 상황: {wv.scenario}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* [로어북 제안 #1~N] */}
                    {(prop.lorebooks || []).map((lore, idx) => {
                      const secKey = `${msg.id}:lore:${lore.tempId}`;
                      const open = isSectionOpen(secKey);
                      const isApplied = Boolean(applied[`lore:${lore.tempId}`]);
                      const catMeta = LOREBOOK_CATEGORY_META[lore.category];

                      return (
                        <div
                          key={lore.tempId}
                          className="rounded-2xl bg-[var(--kora-surface-2)] p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => toggleCardSection(secKey)}
                              className="flex items-center gap-1.5 min-w-0 text-left"
                            >
                              <ChevronDown
                                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                                  open ? 'rotate-180' : ''
                                }`}
                              />
                              <BookOpen className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                              <span className="text-xs font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                                [로어북 제안 #{idx + 1}] {lore.name}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded-full text-[12px] font-semibold shrink-0 ${catMeta.badgeCls}`}
                              >
                                {catMeta.label}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                onApplyLoreProposal(lore);
                                markSectionApplied(
                                  msg.id,
                                  `lore:${lore.tempId}`,
                                  buildCopilotApplyFeedback({ loreCount: 1 })
                                );
                              }}
                              className={`h-7 px-2.5 rounded-full text-[12px] font-semibold flex items-center gap-1 shrink-0 ${
                                isApplied
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : 'kora-btn-tonal'
                              }`}
                            >
                              {isApplied && <Check className="w-3 h-3" />}
                              <span>{isApplied ? '적용됨' : '선택 적용'}</span>
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-1 text-[12px]">
                            <span className="kora-badge">
                              {lore.target === 'worldview' ? '공유 세계관' : '캐릭터 전용'}
                            </span>
                            {lore.alwaysActive && (
                              <span className="kora-badge-accent">항상 포함</span>
                            )}
                            {lore.keys.slice(0, 4).map((k) => (
                              <span
                                key={k}
                                className="px-1.5 py-0.5 rounded-md bg-[var(--kora-surface-1)] font-mono text-slate-500 dark:text-[#9AA0A6]"
                              >
                                {k}
                              </span>
                            ))}
                          </div>

                          {open && (
                            <p className="text-xs text-slate-700 dark:text-[#C4C7C5] whitespace-pre-wrap leading-relaxed">
                              {lore.content}
                            </p>
                          )}
                        </div>
                      );
                    })}

                    {/* Quick Partial Refinement Chips */}
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setInput('방금 제안에서 캐릭터 말투와 첫 메시지만 더 자연스럽게 다듬어 줘')
                        }
                        className="kora-btn-glass h-7 px-2.5 rounded-full text-[12px] text-slate-700 dark:text-[#E3E3E3] whitespace-nowrap shrink-0"
                      >
                        캐릭터 부분 수정
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setInput('방금 제안에서 로어북 항목만 구체적인 키워드와 함께 보강해 줘')
                        }
                        className="kora-btn-glass h-7 px-2.5 rounded-full text-[12px] text-slate-700 dark:text-[#E3E3E3] whitespace-nowrap shrink-0"
                      >
                        로어북 보강
                      </button>
                      {prop.conflicts.length > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleSend(
                              '감지된 RAG 설정 충돌·중복 경고를 해소하도록 해당 항목만 수정해 줘'
                            )
                          }
                          className="kora-btn-tonal h-7 px-2.5 rounded-full text-[12px] font-semibold whitespace-nowrap shrink-0"
                        >
                          충돌 자동 해소
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={feedEndRef} />
      </section>

      {/* Bottom Copilot Composer */}
      <section className="kora-surface rounded-3xl p-2.5 space-y-2">
        {busy && statusLabel && (
          <div className="flex items-center justify-between gap-2 px-2 text-xs text-[var(--kora-accent-text)]">
            <span className="flex items-center gap-1.5 truncate">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span className="truncate">{statusLabel}</span>
            </span>
            <button
              type="button"
              onClick={handleStop}
              className="h-7 px-2.5 rounded-full bg-rose-500/15 text-rose-400 text-[12px] font-semibold flex items-center gap-1 shrink-0"
            >
              <Square className="w-3 h-3" />
              중단
            </button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Enter' && !e.shiftKey && !busy) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={
              latestProposal
                ? '검토 카드에서 수정하고 싶은 부분만 말씀해 주세요...'
                : '만들고 싶은 캐릭터, 세계관, 로어북 방향을 자유롭게 입력해 주세요...'
            }
            className="kora-input flex-1 min-w-0 min-h-[44px] max-h-32 rounded-2xl px-3.5 py-[11px] text-sm leading-[20px] resize-none"
          />
          <button
            type="button"
            disabled={busy || !input.trim()}
            onClick={() => void handleSend()}
            className="kora-btn-primary h-11 w-11 rounded-full flex items-center justify-center shrink-0 disabled:opacity-45"
            aria-label="상담사에게 전송"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </section>
    </div>
  );
};
