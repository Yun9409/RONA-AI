import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AnchoredPortalPopover } from './AnchoredPortalPopover';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  Cpu,
  Download,
  Edit3,
  Globe,
  Globe2,
  Image as ImageIcon,
  ImagePlus,
  MoreVertical,
  Plus,
  RefreshCw,
  Send,
  Server,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserMinus,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { KoreanStreamingSentenceSplitter } from '@rona/core-ai';
import { hasPcServerConfigured, isPcServerLlm } from '../utils/pcServerClient';
import type {
  CharacterCard,
  EngineSettings,
  GroupChatMessage,
  GroupChatSession,
  GroupWorldview,
  LocalModel,
  LtmEntityRef,
  LtmMemoryNode,
  LtmSettings,
  RisuModule,
  RisuPreset,
  UserPersona,
} from '../types/studio';
import type { ModelHubLaunchContext } from '../utils/modelHubAndComfy';
import { applyRegexScripts } from '../utils/fileParsers';
import { evaluateRisuCbs, processRisuDisplayContent, type RisuStreamingContext } from '../utils/risuRenderer';
import {
  hasPresetMemoryMacro,
  maybeAutoSummarizeHypaAsync,
  resolveActiveHypaPreset,
  scheduleHypaIdleTask,
  selectHypaMemoryContextAsync,
} from '../utils/hypaMemoryEngine';
import {
  compileActiveModulesBundle,
  resolveActiveRisuModules,
} from '../utils/risuModuleStore';
import {
  getUnifiedRagEngine,
  mergeAutonomousToolRagResults,
  searchKnowledgeDocsForTool,
  syncUnifiedRagIndex,
  type UnifiedRagResult,
} from '../utils/unifiedRagEngine';
import {
  compressImageFileToDataUrl,
  extractThinkingAndContent,
  runAutonomousLlmChatWithTools,
  sendLocalLlmChat,
  type AutonomousToolDefinition,
  type LlmChatMessage,
} from '../utils/localBackends';
import {
  readWebpageForAutonomousTool,
  searchWebForAutonomousTool,
} from '../utils/webSearchClient';
import {
  abortBackgroundLlm,
  getEffectiveContextSizeForRuntime,
  hasActiveLocalImageSlot,
  isMmprojModelFile,
  preloadActiveLlm,
  registerBackgroundLlmController,
  runWithAuxiliaryRouting,
  runWithLocalLlmLifecycle,
  scheduleLocalLlmIdleUnload,
  unloadAllLocalLlm,
  unregisterBackgroundLlmController,
} from '../utils/onDeviceLifecycle';
import {
  isKvPrefixCachedRuntime,
  isOnDeviceLocalRuntime,
  stabilizeStaticPrefixMacros,
} from '../utils/kvPrefixPolicy';
import { isNativeAndroidApp } from '../utils/nativeBridge';
import { appLanguageToTargetName } from '../utils/i18n';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { CharacterAvatar } from './CharacterAvatar';
import {
  applyPresetSampling,
  buildChatStyleRuleBlocks,
  buildPresetGuidanceText,
  resolveActivePreset,
} from '../utils/presetUtils';
import {
  clampLtmTurnInterval,
  formatLtmPromptBlock,
  summarizeTurnsWithLtmRouting,
  type LtmTurnInput,
} from '../utils/ltmEngine';
import { ChatFormattedText } from './ChatFormattedText';
import {
  createTpsChannel,
  IsolatedChatComposer,
  type IsolatedChatComposerHandle,
  MemoizedChatFormattedText,
  MemoizedRisuMessageView,
  StreamingElapsedBadge,
  StreamingTpsBadge,
} from './ChatPerfPrimitives';
import { UnifiedGalleryPickerModal } from './UnifiedGalleryPickerModal';
import { RagContextBadge } from './RagContextBadge';
import { MlKitImageDescribeButton, MlKitTextAssistBar, MlKitTtsButton } from './MlKitAssistWidgets';
import {
  enqueueStreamingTtsSentence,
  getEffectiveVoiceRouting,
  resetStreamingTtsQueue,
  stopUnifiedTts,
} from '../utils/unifiedVoiceRouter';
import {
  checkMlKitFeatureReadyOrExplain,
  describeImageWithMlKit,
  formatMlKitError,
  isMlKitAgentToolEnabled,
  isMlKitFeatureUsable,
  runMlKitAgentWithTools,
  sanitizeMlKitSessionId,
  shouldShowMlKitFeatureButton,
  summarizeWithMlKit,
} from '../utils/mlKitGenAiService';
import {
  createStreamingChannel,
  StreamingAssistantBubble,
} from './StreamingAssistantBubble';

interface GroupChatViewProps {
  characters: CharacterCard[];
  worldviews: GroupWorldview[];
  groupSessions: GroupChatSession[];
  activeGroupId: string;
  onSelectGroup: (id: string) => void;
  onAddGroup: (session: GroupChatSession) => void;
  onUpdateGroup: (session: GroupChatSession) => void;
  onPatchGroup?: (
    groupId: string,
    updater: (prev: GroupChatSession) => GroupChatSession
  ) => void;
  onDeleteGroup: (id: string) => void;
  ltmMemories: LtmMemoryNode[];
  ltmSettings: LtmSettings;
  onAddLtmMemory: (node: LtmMemoryNode) => void;
  presets: RisuPreset[];
  activePresetId: string;
  onSelectPreset?: (id: string) => void;
  personas: UserPersona[];
  activePersonaId: string;
  models: LocalModel[];
  settings: EngineSettings;
  onOpenWorldviewEditor: () => void;
  onOpenWorkshop?: () => void;
  onOpenLtmView: (sessionId?: string) => void;
  onOpenSettings: () => void;
  onOpenModels: () => void;
  onOpenQuickModelRouting?: () => void;
  onOpenAiCore?: () => void;
  onOpenModelHub?: (ctx: ModelHubLaunchContext) => void;
  onBack?: () => void;
  onUpdateSettings?: (patch: Partial<EngineSettings>) => void;
  risuModules?: RisuModule[];
  onUpdateRisuModule?: (mod: RisuModule) => void;
}

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function nowStamp(): string {
  return new Date().toISOString();
}

function appendDeletedGroupMessageIds(
  existing: Record<string, number> | undefined,
  removedIds: string[],
  nowMs = Date.now()
): Record<string, number> {
  const next: Record<string, number> = { ...(existing || {}) };
  for (const id of removedIds) {
    if (id) next[id] = Math.max(next[id] || 0, nowMs);
  }
  const entries = Object.entries(next);
  if (entries.length > 500) {
    entries.sort((a, b) => b[1] - a[1]);
    return Object.fromEntries(entries.slice(0, 500));
  }
  return next;
}

export const GroupChatView: React.FC<GroupChatViewProps> = ({
  characters,
  worldviews,
  groupSessions,
  activeGroupId,
  onSelectGroup,
  onAddGroup,
  onUpdateGroup,
  onPatchGroup,
  onDeleteGroup,
  ltmMemories,
  ltmSettings,
  onAddLtmMemory,
  presets,
  activePresetId,
  onSelectPreset,
  personas,
  activePersonaId,
  models,
  settings,
  onOpenWorldviewEditor,
  onOpenWorkshop,
  onOpenLtmView,
  onOpenSettings,
  onOpenModels,
  onOpenQuickModelRouting,
  onOpenAiCore,
  onOpenModelHub,
  onBack,
  onUpdateSettings,
  risuModules = [],
}) => {
  const activeGroup = useMemo(
    () => groupSessions.find((g) => g.id === activeGroupId) || groupSessions[0] || null,
    [groupSessions, activeGroupId]
  );
  const groupSessionsRef = useRef(groupSessions);
  groupSessionsRef.current = groupSessions;

  const patchGroup = useCallback(
    (
      groupId: string,
      updater: (prev: GroupChatSession) => GroupChatSession,
      fallbackSnapshot: GroupChatSession
    ) => {
      if (onPatchGroup) {
        onPatchGroup(groupId, updater);
        return;
      }
      const base =
        groupSessionsRef.current.find((g) => g.id === groupId) || fallbackSnapshot;
      onUpdateGroup(updater(base));
    },
    [onPatchGroup, onUpdateGroup]
  );
  const activePreset = useMemo(
    () => resolveActivePreset(presets, activePresetId),
    [presets, activePresetId]
  );
  const activePersona = useMemo(
    () => personas.find((p) => p.id === activePersonaId) || personas[0],
    [personas, activePersonaId]
  );
  const userName = activePersona?.name?.trim() || settings.userPersonaName || '사용자';

  const [inputText, setInputText] = useState('');
  const [quickGroupSummary, setQuickGroupSummary] = useState<string | null>(null);
  const [quickGroupImageDesc, setQuickGroupImageDesc] = useState<string | null>(null);
  const [isQuickSummarizing, setIsQuickSummarizing] = useState(false);
  const [isQuickDescribingImage, setIsQuickDescribingImage] = useState(false);
  const [mlKitToast, setMlKitToast] = useState<string | null>(null);
  const mlKitToastTimerRef = useRef<number | null>(null);

  const showMlKitToast = useCallback((msg: string) => {
    setMlKitToast(msg);
    if (mlKitToastTimerRef.current !== null) {
      window.clearTimeout(mlKitToastTimerRef.current);
    }
    mlKitToastTimerRef.current = window.setTimeout(() => {
      mlKitToastTimerRef.current = null;
      setMlKitToast(null);
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (mlKitToastTimerRef.current !== null) {
        window.clearTimeout(mlKitToastTimerRef.current);
      }
    };
  }, []);
  const [isSending, setIsSending] = useState(false);
  const [speakingCharName, setSpeakingCharName] = useState<string | null>(null);
  const [streamingSpeakerId, setStreamingSpeakerId] = useState<string | null>(null);
  const [streamPhase, setStreamPhase] = useState<'preparing' | 'thinking' | 'writing'>('preparing');
  const tpsChannelRef = useRef<ReturnType<typeof createTpsChannel> | null>(null);
  if (!tpsChannelRef.current) {
    tpsChannelRef.current = createTpsChannel();
  }
  const lastTpsUpdateAtRef = useRef(0);
  const streamChannelRef = useRef<ReturnType<typeof createStreamingChannel> | null>(null);
  if (!streamChannelRef.current) {
    streamChannelRef.current = createStreamingChannel(40);
  }
  const [expandedThinkingIds, setExpandedThinkingIds] = useState<Record<string, boolean>>({});
  const composerRef = useRef<IsolatedChatComposerHandle | null>(null);
  const composerSyncTimerRef = useRef<number | null>(null);
  const handleComposerDraftSync = useCallback((val: string) => {
    if (composerSyncTimerRef.current !== null) {
      window.clearTimeout(composerSyncTimerRef.current);
    }
    composerSyncTimerRef.current = window.setTimeout(() => {
      composerSyncTimerRef.current = null;
      setInputText(val);
    }, 350);
  }, []);
  useEffect(() => {
    return () => {
      if (composerSyncTimerRef.current !== null) {
        window.clearTimeout(composerSyncTimerRef.current);
      }
    };
  }, []);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [ltmBusy, setLtmBusy] = useState(false);
  const [ltmNotice, setLtmNotice] = useState<string | null>(null);
  const [lastGroupRagResult, setLastGroupRagResult] = useState<UnifiedRagResult | null>(null);

  const ltmById = useMemo(
    () => new Map(ltmMemories.map((m) => [m.id, m])),
    [ltmMemories]
  );

  useEffect(() => {
    setLastGroupRagResult(null);
  }, [activeGroupId]);

  const previewGroupRagResult = useMemo(() => {
    if (!activeGroup) return null;
    syncUnifiedRagIndex(characters, worldviews, ltmMemories);
    const activeMsgs = activeGroup.messages.filter((m) => !m.disabled);
    const latestContent =
      activeMsgs[activeMsgs.length - 1]?.content || '';
    const world = worldviews.find((w) => w.id === activeGroup.worldviewId) || null;
    return getUnifiedRagEngine().search({
      caller: 'group:preview',
      mode: 'group',
      query: latestContent,
      recentTurns: activeMsgs.slice(-8).map((m) => `${m.speakerName}: ${m.content}`),
      participantCharacterIds: activeGroup.memberCharIds,
      worldviewId: activeGroup.worldviewId,
      sessionId: activeGroup.id,
      ltmEnabled: ltmSettings.enabled,
      maxLtmHits: ltmSettings.enabled ? ltmSettings.maxInjectedMemories : 0,
      activeTurnCount: activeMsgs.filter((m) => m.role !== 'system').length,
      sentHistoryWindow: settings.contextMaxHistoryMessages ?? 20,
      settings,
      loreSettings: world?.loreSettings,
      silentPreview: true,
    });
  }, [
    activeGroup,
    characters,
    worldviews,
    ltmMemories,
    ltmSettings.enabled,
    ltmSettings.maxInjectedMemories,
    settings,
  ]);

  useEffect(() => {
    if (!isSending) {
      tpsChannelRef.current?.set(null);
      lastTpsUpdateAtRef.current = 0;
    }
  }, [isSending]);

  // Drawers / Panels
  const [createPanelOpen, setCreatePanelOpen] = useState(groupSessions.length === 0);
  const [rosterOpen, setRosterOpen] = useState(false);
  const [roomConfigOpen, setRoomConfigOpen] = useState(false);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState('');
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [galleryPickerOpen, setGalleryPickerOpen] = useState(false);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);

  const localLlms = useMemo(
    () =>
      models.filter(
        (m) =>
          m.category === 'llm' &&
          Boolean(m.filePath) &&
          !isMmprojModelFile(m.fileName) &&
          ((m.format || '').toUpperCase() === 'GGUF' ||
            (m.format || '').toUpperCase() === 'LITERT' ||
            /\.(gguf|litertlm|task)$/i.test(m.fileName))
      ),
    [models]
  );

  const activeModelChipLabel = useMemo(() => {
    if (isPcServerLlm(settings)) {
      return settings.pcServerLlmModelLabel || settings.pcServerLlmModelId || 'PC 서버';
    }
    if (settings.activeLlmRuntime === 'aicore') {
      return 'Gemini Nano (AICore)';
    }
    if (
      (settings.activeLlmRuntime === 'llama_native' ||
        settings.activeLlmRuntime === 'litert_native') &&
      settings.activeLocalModelId
    ) {
      const m = localLlms.find((item) => item.id === settings.activeLocalModelId);
      if (m) return m.name || m.fileName;
    }
    if (settings.llmBaseUrl.trim() && settings.llmModelName.trim()) {
      return settings.llmModelName;
    }
    return '모델 선택';
  }, [settings.activeLlmRuntime, settings.pcServerLlmActive, settings.pcServerLlmModelLabel, settings.pcServerLlmModelId, settings.activeLocalModelId, settings.llmBaseUrl, settings.llmModelName, localLlms]);

  const [pendingDeleteMsgId, setPendingDeleteMsgId] = useState<string | null>(null);
  useOverlayBackHandler(Boolean(pendingDeleteMsgId), () => setPendingDeleteMsgId(null));
  useOverlayBackHandler(createPanelOpen, () => setCreatePanelOpen(false));
  useOverlayBackHandler(rosterOpen, () => setRosterOpen(false));
  useOverlayBackHandler(roomConfigOpen, () => setRoomConfigOpen(false));
  useOverlayBackHandler(attachMenuOpen, () => setAttachMenuOpen(false));
  useOverlayBackHandler(modelSheetOpen, () => setModelSheetOpen(false));
  useOverlayBackHandler(toolsMenuOpen, () => setToolsMenuOpen(false));
  useOverlayBackHandler(Boolean(editingMsgId), () => setEditingMsgId(null));

  // New Room Form
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomMembers, setNewRoomMembers] = useState<string[]>(() =>
    characters.slice(0, Math.min(2, characters.length)).map((c) => c.id)
  );
  const [newRoomWorldId, setNewRoomWorldId] = useState<string>(
    worldviews[0]?.id || ''
  );
  const [newRoomScenario, setNewRoomScenario] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const ltmAbortRef = useRef<AbortController | null>(null);
  const generationRunIdRef = useRef(0);
  const sendingLockRef = useRef(false);
  const ltmBusyRef = useRef(false);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const roundRobinCursorRef = useRef(0);
  const groupImageInputRef = useRef<HTMLInputElement | null>(null);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);

  const charById = useMemo(
    () => new Map(characters.map((c) => [c.id, c])),
    [characters]
  );

  const activeMembers = useMemo(() => {
    if (!activeGroup) return [];
    return activeGroup.memberCharIds
      .map((id) => charById.get(id))
      .filter((c): c is CharacterCard => Boolean(c));
  }, [activeGroup, charById]);

  const activeWorldview = useMemo(
    () => worldviews.find((w) => w.id === activeGroup?.worldviewId) || null,
    [worldviews, activeGroup?.worldviewId]
  );

  const roomLtmCount = useMemo(
    () =>
      activeGroup
        ? ltmMemories.filter((m) => m.sessionId === activeGroup.id).length
        : 0,
    [ltmMemories, activeGroup]
  );

  const nonSystemCount = useMemo(
    () =>
      (activeGroup?.messages || []).filter((m) => m.role !== 'system' && !m.disabled)
        .length,
    [activeGroup?.messages]
  );

  const unsummarizedCount = Math.max(
    0,
    nonSystemCount - (activeGroup?.ltmLastSummarizedCount || 0)
  );

  const liveStreamingSpeaker = useMemo(
    () => (streamingSpeakerId ? charById.get(streamingSpeakerId) : undefined),
    [streamingSpeakerId, charById]
  );

  const groupRisuStreamingCtx = useMemo<RisuStreamingContext | undefined>(() => {
    if (!activeGroup || !liveStreamingSpeaker) return undefined;
    const modBundle = compileActiveModulesBundle(
      resolveActiveRisuModules(risuModules, liveStreamingSpeaker, activeGroup)
    );
    return {
      charName: liveStreamingSpeaker.nickname?.trim() || liveStreamingSpeaker.name,
      userName,
      card: liveStreamingSpeaker,
      regexScripts: [
        ...(activePreset?.regexScripts || []),
        ...(liveStreamingSpeaker.regexScripts || []),
        ...modBundle.regexScripts,
      ],
      toggleValues: {
        ...(activePreset?.toggleValues || {}),
        ...(liveStreamingSpeaker.moduleToggleValues || {}),
        ...modBundle.toggleValues,
      },
      scriptState: activeGroup.scriptState,
      activeModuleNames: modBundle.enabledModuleNames,
      personaDesc: activePersona?.description,
      authorNote: activeGroup.authorNote,
      extraAssets: modBundle.assets,
    };
  }, [
    activeGroup,
    liveStreamingSpeaker,
    risuModules,
    userName,
    activePreset,
    activePersona?.description,
  ]);

  const handleStreamingContentTick = () => {
    if (settings.autoScrollOnStream === false) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
  };

  useEffect(() => {
    if (settings.autoScrollOnStream === false) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeGroup?.messages.length, isSending, settings.autoScrollOnStream]);

  const latestSettingsRef = useRef(settings);
  latestSettingsRef.current = settings;
  const latestModelsRef = useRef(models);
  latestModelsRef.current = models;
  const groupKvAnchorRef = useRef<{ groupId: string; date: string; time: string }>({
    groupId: '',
    date: new Date().toISOString().slice(0, 10),
    time: new Date().toTimeString().slice(0, 5),
  });
  if (groupKvAnchorRef.current.groupId !== (activeGroupId || '')) {
    const now = new Date();
    groupKvAnchorRef.current = {
      groupId: activeGroupId || '',
      date: now.toISOString().slice(0, 10),
      time: now.toTimeString().slice(0, 5),
    };
  }

  useEffect(() => {
    const ac = new AbortController();
    const timer = window.setTimeout(() => {
      if (ac.signal.aborted) return;
      if (sendingLockRef.current || hasActiveLocalImageSlot()) return;
      void preloadActiveLlm(latestSettingsRef.current, latestModelsRef.current, ac.signal).catch(
        () => undefined
      );
    }, 250);
    return () => {
      window.clearTimeout(timer);
      ac.abort();
    };
  }, [
    settings.activeLlmRuntime,
    settings.activeLocalModelId,
    settings.pcServerLlmActive,
    settings.pcServerLlmModelId,
    settings.pcServerBaseUrl,
  ]);

  useEffect(() => {
    return () => {
      generationRunIdRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      ltmAbortRef.current?.abort();
      ltmAbortRef.current = null;
      resetStreamingTtsQueue();
      sendingLockRef.current = false;
      const latestSettings = latestSettingsRef.current;
      if (
        (latestSettings.activeLlmRuntime === 'llama_native' ||
          latestSettings.activeLlmRuntime === 'litert_native' ||
          latestSettings.activeLlmRuntime === 'aicore') &&
        latestSettings.llmIdleUnloadSec === 0
      ) {
        scheduleLocalLlmIdleUnload(0);
      }
    };
  }, []);

  useEffect(() => {
    generationRunIdRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (ltmAbortRef.current) {
      ltmAbortRef.current.abort();
      ltmAbortRef.current = null;
    }
    resetStreamingTtsQueue();
    sendingLockRef.current = false;
    setIsSending(false);
    setSpeakingCharName(null);
    setStreamingSpeakerId(null);
    streamChannelRef.current?.reset();
    setStreamPhase('preparing');
    tpsChannelRef.current?.set(null);
    lastTpsUpdateAtRef.current = 0;
    setStatusMsg(null);
  }, [activeGroupId]);

  const hasLlmReady =
    settings.activeLlmRuntime === 'aicore' ||
    settings.activeLlmRuntime === 'litert_native' ||
    settings.activeLlmRuntime === 'llama_native' ||
    Boolean(settings.llmBaseUrl.trim()) ||
    (isPcServerLlm(settings) && hasPcServerConfigured(settings));

  const handleCreateRoom = () => {
    const picked = newRoomMembers.filter((id) => charById.has(id));
    if (picked.length === 0) {
      setErrorMsg('최소 1명 이상의 캐릭터를 선택해 주세요.');
      return;
    }
    const world = worldviews.find((w) => w.id === newRoomWorldId) || null;
    const memberNames = picked
      .map((id) => charById.get(id)?.name)
      .filter(Boolean)
      .join(', ');
    const roomName = newRoomName.trim() || `${memberNames} 그룹`;

    const openingMessages: GroupChatMessage[] = [
      {
        id: `gmsg-sys-${Date.now()}`,
        role: 'system',
        speakerName: '시스템',
        content: world
          ? `[${world.name}] 세계관에서 ${memberNames}과(와)의 그룹 대화가 시작되었습니다.`
          : `${memberNames}과(와)의 그룹 대화가 시작되었습니다.`,
        createdAt: '시작',
      },
    ];

    const created: GroupChatSession = {
      id: `group-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: roomName,
      memberCharIds: picked,
      worldviewId: world?.id,
      customScenario: newRoomScenario.trim(),
      authorNote: '',
      turnMode: 'auto',
      autoChainReplies: picked.length >= 2 ? 2 : 1,
      messages: openingMessages,
      ltmLastSummarizedCount: 0,
      updatedAt: nowStamp(),
    };

    onAddGroup(created);
    onSelectGroup(created.id);
    setCreatePanelOpen(false);
    setNewRoomName('');
    setNewRoomScenario('');
    setErrorMsg(null);
  };

  /** Add or remove a character mid-conversation! */
  const handleToggleMemberMidChat = (charId: string) => {
    if (!activeGroup) return;
    const targetChar = charById.get(charId);
    if (!targetChar) return;
    const exists = activeGroup.memberCharIds.includes(charId);

    const nextIds = exists
      ? activeGroup.memberCharIds.filter((id) => id !== charId)
      : [...activeGroup.memberCharIds, charId];

    const nowMs = Date.now();
    const eventMsg: GroupChatMessage = {
      id: `gmsg-roster-${nowMs}`,
      role: 'system',
      speakerName: '시스템',
      content: exists
        ? `${targetChar.name}이(가) 대화에서 자리를 비웠습니다.`
        : `${targetChar.name}이(가) 대화에 합류했습니다.`,
      createdAt: nowTimeLabel(),
      timestamp: nowMs,
    };

    onUpdateGroup({
      ...activeGroup,
      memberCharIds: nextIds,
      messages: [...activeGroup.messages, eventMsg],
      updatedAt: nowStamp(),
    });
  };

  const pickNextSpeaker = (
    members: CharacterCard[],
    history: GroupChatMessage[],
    turnMode: GroupChatSession['turnMode'],
    excludeCharId?: string
  ): CharacterCard | null => {
    if (members.length === 0) return null;
    const pool =
      members.length > 1 && excludeCharId
        ? members.filter((m) => m.id !== excludeCharId)
        : members;
    if (pool.length === 0) return members[0];

    // Check if the latest message directly mentions one of the characters
    const lastText = (history[history.length - 1]?.content || '').toLowerCase();
    if (turnMode === 'auto' && lastText) {
      const mentioned = pool.find(
        (c) =>
          lastText.includes(c.name.toLowerCase()) ||
          (c.nickname && lastText.includes(c.nickname.toLowerCase()))
      );
      if (mentioned) return mentioned;
    }

    if (turnMode === 'round_robin') {
      let idx = roundRobinCursorRef.current % members.length;
      if (members.length > 1 && excludeCharId && members[idx].id === excludeCharId) {
        idx = (idx + 1) % members.length;
      }
      roundRobinCursorRef.current = idx + 1;
      return members[idx];
    }

    // Auto: prefer member who hasn't spoken recently
    const recentSpeakerIds = history
      .slice(-4)
      .map((m) => m.speakerCharId)
      .filter(Boolean);
    const leastRecent = pool.find((c) => !recentSpeakerIds.includes(c.id));
    if (leastRecent) return leastRecent;

    const chosen = pool[roundRobinCursorRef.current % pool.length];
    roundRobinCursorRef.current += 1;
    return chosen;
  };

  const triggerLtmSummaryForGroup = async (
    groupSnapshot: GroupChatSession,
    forceAllRecent = false
  ) => {
    if (ltmBusyRef.current) return;
    const activeMsgs = groupSnapshot.messages.filter(
      (m) => m.role !== 'system' && !m.disabled
    );
    const alreadyDone = Math.min(activeMsgs.length, groupSnapshot.ltmLastSummarizedCount || 0);
    const interval = clampLtmTurnInterval(ltmSettings.turnInterval);

    const sliceStart = forceAllRecent
      ? activeMsgs.length - alreadyDone >= 2
        ? alreadyDone
        : Math.max(0, activeMsgs.length - Math.max(interval, 5))
      : alreadyDone;
    const slice = activeMsgs.slice(sliceStart);

    if (slice.length < (forceAllRecent ? 2 : interval)) {
      if (forceAllRecent) {
        setLtmNotice('요약할 새 대화가 아직 2턴 미만입니다.');
      }
      return;
    }

    const targetSlice = forceAllRecent ? slice : slice.slice(0, interval);
    const turnStart = sliceStart + 1;
    const turnEnd = turnStart + targetSlice.length - 1;

    const turns: LtmTurnInput[] = targetSlice.map((m) => ({
      speakerId: m.role === 'user' ? 'user' : m.speakerCharId || `npc:${m.speakerName}`,
      speakerName: m.role === 'user' ? userName : m.speakerName,
      speakerKind: m.role === 'user' ? 'user' : 'char',
      content: m.content,
    }));

    const participantMap = new Map<string, LtmEntityRef>();
    participantMap.set('user', { id: 'user', name: userName, kind: 'user' });
    for (const id of groupSnapshot.memberCharIds) {
      const c = charById.get(id);
      if (c) participantMap.set(c.id, { id: c.id, name: c.name, kind: 'char' });
    }
    for (const t of turns) {
      if (!participantMap.has(t.speakerId)) {
        participantMap.set(t.speakerId, {
          id: t.speakerId,
          name: t.speakerName,
          kind: t.speakerKind,
        });
      }
    }

    ltmBusyRef.current = true;
    setLtmBusy(true);
    setLtmNotice(null);
    ltmAbortRef.current?.abort();
    const ltmController = new AbortController();
    ltmAbortRef.current = ltmController;
    registerBackgroundLlmController(ltmController);
    try {
      const node = await summarizeTurnsWithLtmRouting({
        turns,
        scope: 'group',
        sessionId: groupSnapshot.id,
        sessionName: groupSnapshot.name,
        turnRange: [turnStart, turnEnd],
        participants: [...participantMap.values()],
        userName,
        settings,
        ltmSettings,
        models,
        activePreset,
        signal: ltmController.signal,
      });
      if (ltmController.signal.aborted) return;
      onAddLtmMemory(node);
      patchGroup(
        groupSnapshot.id,
        (prev) => ({
          ...prev,
          ltmLastSummarizedCount: Math.max(
            prev.ltmLastSummarizedCount || 0,
            turnEnd
          ),
          updatedAt: nowStamp(),
        }),
        groupSnapshot
      );
      setLtmNotice(`별자리 기억 저장됨: "${node.title}" (상호작용 ${node.interactions.length}건)`);
    } catch (err) {
      if ((err instanceof Error && err.name === 'AbortError') || ltmController.signal.aborted) {
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : '그룹 장기기억 요약 중 오류가 발생했습니다.'
      );
    } finally {
      unregisterBackgroundLlmController(ltmController);
      if (ltmAbortRef.current === ltmController) {
        ltmAbortRef.current = null;
      }
      ltmBusyRef.current = false;
      setLtmBusy(false);
    }
  };

  const generateCharacterReply = async (
    groupSnapshot: GroupChatSession,
    speaker: CharacterCard,
    controller: AbortController
  ): Promise<GroupChatMessage> => {
    const members = groupSnapshot.memberCharIds
      .map((id) => charById.get(id))
      .filter((c): c is CharacterCard => Boolean(c));
    const world = worldviews.find((w) => w.id === groupSnapshot.worldviewId) || null;

    // 1. Unified 3-Tier Hierarchical RAG (Shared Worldview + All Participating Members + 1-Hop + Group LTM)
    syncUnifiedRagIndex(characters, worldviews, ltmMemories);
    const activeGroupHistory = groupSnapshot.messages.filter((m) => !m.disabled);
    const latestContent =
      activeGroupHistory[activeGroupHistory.length - 1]?.content || '';
    const groupMaxHistory = settings.contextMaxHistoryMessages ?? 20;

    const unifiedRag = await getUnifiedRagEngine().searchAsync({
      caller: `group:reply:${speaker.name}`,
      mode: 'group',
      query: latestContent,
      recentTurns: activeGroupHistory.map((m) => `${m.speakerName}: ${m.content}`),
      keywords: [
        speaker.name,
        ...(speaker.tags || []),
        ...(world ? [world.name] : []),
      ].filter(Boolean),
      activeCharacterId: speaker.id,
      participantCharacterIds: members.map((m) => m.id),
      worldviewId: groupSnapshot.worldviewId,
      sessionId: groupSnapshot.id,
      excludeSelfProfileCharId: speaker.id,
      ltmEnabled: ltmSettings.enabled,
      maxLtmHits: ltmSettings.enabled ? ltmSettings.maxInjectedMemories : 0,
      activeTurnCount: activeGroupHistory.filter((m) => m.role !== 'system').length,
      sentHistoryWindow: groupMaxHistory,
      settings,
      loreSettings: world?.loreSettings || speaker.loreSettings,
      includeKnowledgeDocs: true,
      silentPreview: false,
    });
    setLastGroupRagResult(unifiedRag);

    // 2. Map retrieved Group LTM Nodes in chronological order + HypaMemory hybrid selection
    const relevantLtm = unifiedRag.ltmHits
      .map((h) => (h.chunk.ltmNodeId ? ltmById.get(h.chunk.ltmNodeId) : undefined))
      .filter((n): n is LtmMemoryNode => Boolean(n))
      .sort((a, b) => a.turnRange[0] - b.turnRange[0] || a.turnRange[1] - b.turnRange[1]);
    const ltmBlock = formatLtmPromptBlock(relevantLtm);

    let groupHypaText: string | undefined;
    if (ltmSettings.enabled && ltmSettings.hypaEnabled !== false && ltmMemories.length > 0) {
      try {
        const hypaRes = await selectHypaMemoryContextAsync({
          memories: ltmMemories,
          queryText: latestContent,
          scope: 'group',
          characterId: speaker.id,
          sessionId: groupSnapshot.id,
          groupMemberIds: groupSnapshot.memberCharIds,
          ltmSettings,
          engineSettings: settings,
          signal: controller.signal,
        });
        groupHypaText = hypaRes.text || undefined;
      } catch {
        groupHypaText = undefined;
      }
    }
    const presetUsesMemoryMacro = hasPresetMemoryMacro(
      activePreset?.promptBlocks,
      activePreset?.systemTemplate
    );
    const effectiveGroupMemoryText = groupHypaText || ltmBlock;

    // 3. Roster Profile Block so speaker knows every other character in the room
    const otherCharsSummary = members
      .filter((c) => c.id !== speaker.id)
      .map(
        (c) =>
          `- ${c.name}: ${c.personality || c.subtitle || c.description.slice(0, 140) || '동석한 인물'}`
      )
      .join('\n');

    const speakerDisplayName = speaker.nickname?.trim() || speaker.name;
    const activeSpeakerModules = resolveActiveRisuModules(risuModules, speaker, groupSnapshot);
    const speakerModBundle = compileActiveModulesBundle(activeSpeakerModules);
    const cbsVars: Record<string, string> = {
      ...(speaker.risuVars || {}),
      ...(groupSnapshot.scriptState || {}),
      ...(activePreset?.toggleValues || {}),
      ...(speaker.moduleToggleValues || {}),
      ...speakerModBundle.toggleValues,
    };
    const effectiveGlobalNote =
      speaker.replaceGlobalNote?.trim() || activePreset?.postHistory || '';
    const effectiveRuntimeCtx = getEffectiveContextSizeForRuntime(settings);
    const evalGroupCbs = (raw: string, role: 'system' | 'user' | 'char' = 'system') =>
      evaluateRisuCbs(raw, {
        charName: speakerDisplayName,
        userName,
        assets: [...(speaker.assets || []), ...speakerModBundle.assets],
        vars: { ...cbsVars },
        role,
        card: speaker,
        personaDesc: activePersona?.description || '',
        authorNote: groupSnapshot.authorNote || '',
        globalNote: effectiveGlobalNote,
        modelName: settings.llmModelName,
        maxContext: effectiveRuntimeCtx,
        activeModuleNames: speakerModBundle.enabledModuleNames,
        ...(effectiveGroupMemoryText ? { hypaMemoryText: effectiveGroupMemoryText } : {}),
      }).trim();

    const presetGuideRaw = buildPresetGuidanceText(activePreset, {
      charName: speakerDisplayName,
      userName,
      modelName: settings.llmModelName,
      maxContext: effectiveRuntimeCtx,
    });
    const presetGuide =
      presetUsesMemoryMacro && presetGuideRaw ? evalGroupCbs(presetGuideRaw) : presetGuideRaw;
    const moduleLoreBlock = speakerModBundle.lorebook
      .filter((l) => l.alwaysActive || l.constant)
      .map((l) => `[모듈 로어북: ${l.name}]\n${evalGroupCbs(l.content)}`)
      .join('\n\n');
    const loreBlock = [
      moduleLoreBlock,
      ...unifiedRag.loreHits.map((h) => {
        const tag =
          h.chunk.sourceType === 'world_overview' || h.chunk.sourceType === 'world_lore'
            ? `공유 세계관`
            : h.chunk.sourceType === 'char_profile'
              ? `동석 인물:${h.chunk.characterName || '동료'}`
              : h.tier === 3 && h.hopFromTitle
                ? `연관:${h.hopFromTitle}`
                : `로어:${h.chunk.characterName || speaker.name}`;
        return `[${tag}: ${h.chunk.title}]\n${evalGroupCbs(h.chunk.content)}`;
      }),
    ]
      .filter(Boolean)
      .join('\n\n');
    const speakerRegexScripts = [
      ...(activePreset?.regexScripts || []),
      ...(speaker.regexScripts || []),
      ...speakerModBundle.regexScripts,
    ];

    const isLocalRuntime = isOnDeviceLocalRuntime(settings);
    const isKvCachedRuntime = isKvPrefixCachedRuntime(settings);

    // Invariant group prefix: keep world setting and all participating character base sheets
    // fixed in systemPrompt so local llama.cpp / LiteRT-LM / PC Server Prefix KV cache stays hot across turns & speakers.
    const staticRosterSheets = members
      .map((c) => {
        const display = c.nickname?.trim() || c.name;
        const parts = [
          `### ${display}`,
          c.description?.trim() ? c.description.trim() : '',
          c.personality?.trim() ? `성격: ${c.personality.trim()}` : '',
          c.scenario?.trim() ? `배경: ${c.scenario.trim()}` : '',
        ].filter(Boolean);
        return parts.join('\n');
      })
      .join('\n\n');

    const staticPresetForPrefix =
      activePreset && isKvCachedRuntime
        ? {
            ...activePreset,
            postHistory: activePreset.postHistory
              ? stabilizeStaticPrefixMacros(
                  activePreset.postHistory,
                  groupKvAnchorRef.current,
                  true
                )
              : activePreset.postHistory,
            promptBlocks: activePreset.promptBlocks?.map((b) => ({
              ...b,
              content: stabilizeStaticPrefixMacros(b.content, groupKvAnchorRef.current, true),
            })),
          }
        : activePreset;
    const stablePrefixModelName = isPcServerLlm(settings)
      ? settings.pcServerLlmModelId || settings.llmModelName
      : settings.llmModelName;
    const staticPresetGuideRaw = buildPresetGuidanceText(staticPresetForPrefix, {
      charName: members.map((c) => c.name).join(', ') || speakerDisplayName,
      userName,
      modelName: stablePrefixModelName,
      maxContext: effectiveRuntimeCtx,
    });
    const staticPresetGuide =
      presetUsesMemoryMacro && staticPresetGuideRaw
        ? evalGroupCbs(staticPresetGuideRaw)
        : staticPresetGuideRaw;

    const systemPrompt = [
      staticPresetGuide ? `[적용 프리셋]\n${staticPresetGuide}` : '',
      `[그룹 롤플레잉 규칙]`,
      `다중 캐릭터 그룹 채팅입니다. 매 차례 지정된 발언 캐릭터 1명의 시점과 말투로만 응답하세요.`,
      `다른 캐릭터나 ${userName}(사용자)의 대사를 대신 작성하지 마세요. 이름 접두사를 붙이지 말고 자연스러운 서술과 대사만 출력하세요.`,
      `상황에 따라 ${userName}에게 답하거나, 방금 말한 다른 캐릭터에게 직접 말을 걸어 자연스러운 상호작용을 만들어 주세요.`,
      `[사용자 페르소나]\n이름: ${userName}${activePersona?.description ? `\n${activePersona.description.trim()}` : ''}`,
      world
        ? `[공유 세계관: ${world.name}]\n${world.description.trim()}${world.scenario ? `\n기본 상황: ${world.scenario.trim()}` : ''}`
        : '',
      groupSnapshot.customScenario.trim()
        ? `[현재 그룹 시나리오]\n${groupSnapshot.customScenario.trim()}`
        : '',
      staticRosterSheets ? `[참여 캐릭터 기본 시트]\n${staticRosterSheets}` : '',
      groupSnapshot.authorNote.trim()
        ? `[작가의 노트]\n${groupSnapshot.authorNote.trim()}`
        : '',
      `[응답 언어] ${appLanguageToTargetName(settings.language)}`,
      ...buildChatStyleRuleBlocks(settings, { compact: isLocalRuntime }),
    ]
      .filter(Boolean)
      .join('\n\n');

    const turnDynamicBlocks = [
      `[현재 발언 캐릭터 지시: ${speakerDisplayName}]`,
      `지금은 오직 "${speaker.name}"의 시점과 말투로만 응답하세요. 이름 접두사("${speaker.name}:")를 붙이지 마세요.`,
      speaker.systemPrompt?.trim() ? evalGroupCbs(speaker.systemPrompt) : '',
      speaker.additionalText?.trim() ? `[추가 설정]\n${evalGroupCbs(speaker.additionalText)}` : '',
      speaker.mesExample?.trim() ? `[예시 대화]\n${evalGroupCbs(speaker.mesExample)}` : '',
      speaker.postHistoryInstructions?.trim() ? evalGroupCbs(speaker.postHistoryInstructions) : '',
      speaker.responseLang &&
      speaker.responseLang !== '자동 (원문 유지)' &&
      String(speaker.responseLang) !== '원문 유지'
        ? `[발언자 응답 언어] ${speaker.responseLang}`
        : '',
      otherCharsSummary ? `[동석 캐릭터 요약]\n${otherCharsSummary}` : '',
      presetGuide && presetGuide !== staticPresetGuide ? `[발언자 프리셋 적용]\n${presetGuide}` : '',
      presetUsesMemoryMacro ? '' : effectiveGroupMemoryText,
      loreBlock ? `[활성 세계관 · 로어북]\n${loreBlock}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const activeGroupMsgs = groupSnapshot.messages.filter((m) => !m.disabled);
    let slicedGroupMsgs = activeGroupMsgs;
    if (groupMaxHistory > 0 && activeGroupMsgs.length > groupMaxHistory) {
      if (settings.contextKeepFirstMessage === true && groupMaxHistory >= 2) {
        slicedGroupMsgs = [
          activeGroupMsgs[0],
          ...activeGroupMsgs.slice(-(groupMaxHistory - 1)),
        ];
      } else {
        slicedGroupMsgs = activeGroupMsgs.slice(-groupMaxHistory);
      }
    }
    const apiMessages: LlmChatMessage[] = slicedGroupMsgs.map((m) => {
      const imgList = m.role === 'user' && m.attachedImage ? [m.attachedImage] : undefined;
      const processedMsg = applyRegexScripts(
        evalGroupCbs(m.content, m.role === 'user' ? 'user' : 'char'),
        speakerRegexScripts,
        'editprocess'
      );
      if (m.role === 'system') {
        return { role: 'system', content: `[상황 알림] ${processedMsg}` };
      }
      if (m.role === 'assistant' && m.speakerCharId === speaker.id) {
        return {
          role: 'assistant',
          content: processedMsg,
          ...(imgList ? { images: imgList } : {}),
        };
      }
      return {
        role: 'user',
        content: `[${m.speakerName}]: ${processedMsg || (imgList ? '(이미지 첨부)' : '')}`,
        ...(imgList ? { images: imgList } : {}),
      };
    });

    if (speaker.depthPrompt?.prompt?.trim()) {
      const resolvedDepth = evalGroupCbs(speaker.depthPrompt.prompt);
      if (resolvedDepth) {
        const depth = Math.max(0, speaker.depthPrompt.depth ?? 4);
        const insertIdx = Math.max(0, apiMessages.length - depth);
        apiMessages.splice(insertIdx, 0, {
          role: 'system',
          content: `[심층 지시문] ${resolvedDepth}`,
        });
      }
    }

    // Cap vision image payloads to the 2 most recent messages with attachments
    let remImgs = 2;
    for (let i = apiMessages.length - 1; i >= 0; i--) {
      if (apiMessages[i].images?.length) {
        if (remImgs > 0) remImgs -= 1;
        else apiMessages[i] = { role: apiMessages[i].role, content: apiMessages[i].content };
      }
    }

    apiMessages.push({
      role: 'user',
      content: `${turnDynamicBlocks}\n\n(지금 "${speaker.name}"의 차례입니다. 직전 흐름에 이어 ${speaker.name}답게 자연스럽게 반응해 주세요.)`,
    });

    setStreamingSpeakerId(speaker.id);
    streamChannelRef.current?.reset();
    setStreamPhase('preparing');
    tpsChannelRef.current?.set(null);
    lastTpsUpdateAtRef.current = 0;

    const effectiveSettings: EngineSettings = {
      ...settings,
      ...applyPresetSampling(settings, activePreset || undefined),
    };
    const isLocalGroupRuntime =
      effectiveSettings.activeLlmRuntime === 'llama_native' ||
      effectiveSettings.activeLlmRuntime === 'litert_native';
    const activeGroupLocalModel =
      effectiveSettings.activeLlmRuntime === 'llama_native' ||
      effectiveSettings.activeLlmRuntime === 'litert_native'
        ? localLlms.find((m) => m.id === effectiveSettings.activeLocalModelId) ||
          localLlms.find((m) => {
            const isL =
              (m.format || '').toUpperCase() === 'LITERT' ||
              /\.(litertlm|task)$/i.test(m.fileName);
            return effectiveSettings.activeLlmRuntime === 'litert_native' ? isL : !isL;
          }) ||
          localLlms[0]
        : undefined;
    const activeGroupLocalName = activeGroupLocalModel
      ? activeGroupLocalModel.name || activeGroupLocalModel.fileName
      : undefined;
    let res: { text: string; thinking?: string; model: string } | null = null;
    const mergeGroupToolRag = (ragRes: UnifiedRagResult) => {
      setLastGroupRagResult((prev) =>
        mergeAutonomousToolRagResults(prev ?? unifiedRag, [ragRes])
      );
    };
    const groupVoiceCfg = getEffectiveVoiceRouting(effectiveSettings);
    const groupAutoReadTurn = Boolean(
      speaker.voiceProfile?.autoPlayReplies ?? groupVoiceCfg.autoPlayAssistantReplies
    );
    const groupTtsStreamId = `gstream-tts-${Date.now()}-${speaker.id}`;
    const groupEffectiveQuoteFilter =
      speaker.voiceProfile?.quoteFilter && speaker.voiceProfile.quoteFilter !== 'inherit'
        ? speaker.voiceProfile.quoteFilter
        : groupVoiceCfg.quoteFilter;
    const isGroupCustomVoiceChar =
      speaker.voiceProfile?.mode === 'custom_voice' ||
      Boolean(speaker.voiceProfile?.customVoiceSpeaker?.trim());
    const isGroupOnDeviceZonosLikely =
      isNativeAndroidApp() &&
      !isGroupCustomVoiceChar &&
      groupVoiceCfg.ttsProvider !== 'pc_qwen3_tts_clone' &&
      groupVoiceCfg.ttsProvider !== 'pc_voxcpm2_tts' &&
      (speaker.voiceProfile?.mode === 'cloned_voice' ||
        Boolean(speaker.voiceProfile?.localVoiceBlobId) ||
        groupVoiceCfg.ttsProvider === 'ondevice_voxcpm2_tts' ||
        groupVoiceCfg.ttsProvider === 'ondevice_qwen3_tts_clone' ||
        groupVoiceCfg.ttsProvider === 'ondevice_zonos3_clone' ||
        groupVoiceCfg.ttsProvider === 'pc_zonos3_clone');
    const groupTtsSplitter = groupAutoReadTurn
      ? new KoreanStreamingSentenceSplitter({
          readNarration:
            speaker.voiceProfile?.readNarration ?? groupVoiceCfg.readNarrationByDefault,
          quoteFilter: groupEffectiveQuoteFilter,
          ...(isGroupOnDeviceZonosLikely
            ? {
                maxChunkChars: 135,
                minSentenceChars: Math.max(8, groupVoiceCfg.minStreamCharsBeforeTts || 30),
              }
            : {}),
        })
      : null;
    if (groupAutoReadTurn) {
      resetStreamingTtsQueue();
    }
    const handleGroupStream = (upd: {
      content: string;
      thinking: string;
      isThinking: boolean;
      tokensPerSec?: number;
    }) => {
      if (controller.signal.aborted) return;
      streamChannelRef.current?.push(upd);
      if (groupTtsSplitter && upd.content) {
        const readySentences = groupTtsSplitter.pushCumulative(upd.content);
        for (const sentence of readySentences) {
          enqueueStreamingTtsSentence({
            itemId: groupTtsStreamId,
            sentence,
            settings: effectiveSettings,
            character: speaker,
          });
        }
      }
      const nextPhase = upd.isThinking
        ? 'thinking'
        : upd.content
          ? 'writing'
          : 'preparing';
      setStreamPhase((prev) => (prev === nextPhase ? prev : nextPhase));
      if (
        typeof upd.tokensPerSec === 'number' &&
        Number.isFinite(upd.tokensPerSec) &&
        upd.tokensPerSec > 0
      ) {
        const now = performance.now();
        if (lastTpsUpdateAtRef.current === 0 || now - lastTpsUpdateAtRef.current >= 300) {
          lastTpsUpdateAtRef.current = now;
          tpsChannelRef.current?.set(upd.tokensPerSec);
        }
      }
    };
    const hasGroupVisionInput = apiMessages.some((m) => Boolean(m.images && m.images.length > 0));

    if (
      effectiveSettings.activeLlmRuntime === 'aicore' &&
      !hasGroupVisionInput &&
      effectiveSettings.mlKitGenAi?.enableAgentToolsInChat !== false &&
      isMlKitFeatureUsable('agent', effectiveSettings)
    ) {
      try {
        const lastTurnText =
          [...apiMessages].reverse().find((m) => m.role === 'user')?.content || '';
        if (lastTurnText.trim()) {
          let streamedAgent = '';
          const agentOut = await runMlKitAgentWithTools({
            sessionId: sanitizeMlKitSessionId(`group:${groupSnapshot.id}:${speaker.id}`),
            systemInstruction: systemPrompt,
            userMessage: lastTurnText,
            settings: effectiveSettings,
            models,
            temperature: effectiveSettings.temperature,
            signal: controller.signal,
            onToolActivity: (lbl) => setStatusMsg(lbl),
            onDelta: (delta) => {
              if (controller.signal.aborted) return;
              streamedAgent += delta;
              streamChannelRef.current?.push({
                content: streamedAgent,
                thinking: '',
                isThinking: false,
              });
              setStreamPhase('writing');
            },
            tools: [
              {
                definition: {
                  name: 'search_lorebook',
                  description: 'Search shared worldview and character lorebook entries',
                  parameters: {
                    type: 'object',
                    properties: {
                      query: { type: 'string', description: 'Search keyword or lore topic' },
                    },
                    required: ['query'],
                  },
                },
                execute: async (args: Record<string, unknown>) => {
                  const q = String(args.query || '').trim();
                  const ragRes = getUnifiedRagEngine().search({
                    caller: 'aicore-group-agent-lore',
                    mode: 'group',
                    query: q,
                    activeCharacterId: speaker.id,
                    participantCharacterIds: groupSnapshot.memberCharIds,
                    worldviewId: groupSnapshot.worldviewId,
                    sessionId: groupSnapshot.id,
                    includeLtm: false,
                    includeLore: true,
                    silentPreview: true,
                    settings: effectiveSettings,
                  });
                  mergeGroupToolRag(ragRes);
                  return ragRes.promptBlock || '관련 로어북 항목 없음';
                },
              },
              {
                definition: {
                  name: 'search_ltm',
                  description: 'Search long-term group memories',
                  parameters: {
                    type: 'object',
                    properties: {
                      query: { type: 'string', description: 'Memory topic' },
                    },
                    required: ['query'],
                  },
                },
                execute: async (args: Record<string, unknown>) => {
                  const q = String(args.query || '').trim();
                  const ragRes = getUnifiedRagEngine().search({
                    caller: 'aicore-group-agent-ltm',
                    mode: 'group',
                    query: q,
                    activeCharacterId: speaker.id,
                    participantCharacterIds: groupSnapshot.memberCharIds,
                    sessionId: groupSnapshot.id,
                    ltmEnabled: true,
                    includeLtm: true,
                    includeLore: false,
                    silentPreview: true,
                    settings: effectiveSettings,
                  });
                  mergeGroupToolRag(ragRes);
                  return ragRes.promptBlock || '관련 장기기억 없음';
                },
              },
              {
                definition: {
                  name: 'web_search',
                  description: 'Search public web for up-to-date information',
                  parameters: {
                    type: 'object',
                    properties: {
                      query: { type: 'string', description: 'Search query' },
                      maxResults: { type: 'number', description: 'Max result count' },
                    },
                    required: ['query'],
                  },
                },
                execute: async (args: Record<string, unknown>) =>
                  (await searchWebForAutonomousTool(
                    effectiveSettings,
                    String(args.query || ''),
                    controller.signal,
                    typeof args.maxResults === 'number' ? args.maxResults : 5
                  )) as unknown as Record<string, unknown>,
              },
              {
                definition: {
                  name: 'read_webpage',
                  description: 'Read clean text from a public webpage URL',
                  parameters: {
                    type: 'object',
                    properties: {
                      url: { type: 'string', description: 'Target URL' },
                      maxChars: { type: 'number', description: 'Max characters' },
                    },
                    required: ['url'],
                  },
                },
                execute: async (args: Record<string, unknown>) =>
                  (await readWebpageForAutonomousTool(
                    effectiveSettings,
                    String(args.url || ''),
                    controller.signal,
                    typeof args.maxChars === 'number' ? args.maxChars : 6000
                  )) as unknown as Record<string, unknown>,
              },
              {
                definition: {
                  name: 'get_world_info',
                  description: 'Get active shared worldview and scenario details',
                  parameters: { type: 'object', properties: {} },
                },
                execute: async () => ({
                  worldName: world?.name || '기본 시나리오',
                  description: world?.description || '',
                  scenario: groupSnapshot.customScenario || world?.scenario || '',
                }),
              },
            ].filter((tool) => {
              const name = tool.definition.name;
              if (
                (name === 'web_search' || name === 'read_webpage') &&
                effectiveSettings.autonomousWebSearchEnabled === false
              ) {
                return false;
              }
              return name === 'search_lorebook' ||
                name === 'search_ltm' ||
                name === 'web_search' ||
                name === 'read_webpage'
                ? isMlKitAgentToolEnabled(name, effectiveSettings)
                : true;
            }),
          });
          if (agentOut.text.trim()) {
            res = {
              text: agentOut.text,
              thinking: '',
              model: 'Gemini Nano · 에이전트',
            };
          }
        }
      } catch (agentErr) {
        if ((agentErr instanceof Error && agentErr.name === 'AbortError') || controller.signal.aborted) {
          throw agentErr;
        }
        res = null;
      }
    }

    if (
      !res &&
      effectiveSettings.activeLlmRuntime !== 'aicore' &&
      !hasGroupVisionInput &&
      effectiveSettings.autonomousToolsEnabled !== false
    ) {
      const groupAutonomousTools: AutonomousToolDefinition[] = [
        {
          name: 'search_lorebook',
          description: '공유 세계관과 참여 캐릭터 로어북 설정을 검색합니다.',
          parameters: {
            type: 'object',
            properties: { query: { type: 'string', description: '검색할 세계관 · 로어 키워드' } },
            required: ['query'],
          },
          activityLabel: (args) => {
            const q = String(args.query || '').trim().slice(0, 28);
            return q ? `로어북 검색 중 · ${q}` : '로어북 검색 중';
          },
          execute: async (args) => {
            const q = String(args.query || '').trim();
            const ragRes = getUnifiedRagEngine().search({
              caller: 'autonomous-group-lore',
              mode: 'group',
              query: q,
              activeCharacterId: speaker.id,
              participantCharacterIds: groupSnapshot.memberCharIds,
              worldviewId: groupSnapshot.worldviewId,
              sessionId: groupSnapshot.id,
              includeLore: true,
              includeLtm: false,
              settings: effectiveSettings,
            });
            mergeGroupToolRag(ragRes);
            return ragRes.promptBlock || '관련 로어북 항목 없음';
          },
        },
      ];

      if (Boolean(ltmSettings?.enabled)) {
        groupAutonomousTools.push({
          name: 'search_ltm',
          description: '그룹 대화에서 누적된 장기기억 노드를 검색합니다.',
          parameters: {
            type: 'object',
            properties: { query: { type: 'string', description: '검색할 기억 주제' } },
            required: ['query'],
          },
          activityLabel: (args) => {
            const q = String(args.query || '').trim().slice(0, 28);
            return q ? `장기기억 검색 중 · ${q}` : '장기기억 검색 중';
          },
          execute: async (args) => {
            const q = String(args.query || '').trim();
            const ragRes = getUnifiedRagEngine().search({
              caller: 'autonomous-group-ltm',
              mode: 'group',
              query: q,
              activeCharacterId: speaker.id,
              participantCharacterIds: groupSnapshot.memberCharIds,
              worldviewId: groupSnapshot.worldviewId,
              sessionId: groupSnapshot.id,
              includeLore: false,
              includeLtm: true,
              ltmEnabled: true,
              settings: effectiveSettings,
            });
            mergeGroupToolRag(ragRes);
            return ragRes.promptBlock || '관련 장기기억 없음';
          },
        });
      }

      if (getUnifiedRagEngine().getStats().knowledgeDocChunks > 0) {
        groupAutonomousTools.push({
          name: 'search_knowledge_docs',
          description: '등록된 PDF, TXT, MD 지식 문서에서 세부 근거 본문을 검색합니다.',
          parameters: {
            type: 'object',
            properties: { query: { type: 'string', description: '검색할 문서 주제 또는 키워드' } },
            required: ['query'],
          },
          activityLabel: (args) => {
            const q = String(args.query || '').trim().slice(0, 28);
            return q ? `지식 문서 검색 중 · ${q}` : '지식 문서 검색 중';
          },
          execute: async (args) => {
            const q = String(args.query || '').trim();
            const ragRes = await searchKnowledgeDocsForTool(q, {
              caller: 'autonomous-group-knowledge-docs',
              mode: 'group',
              activeCharacterId: speaker.id,
              participantCharacterIds: groupSnapshot.memberCharIds,
              worldviewId: groupSnapshot.worldviewId,
              settings: effectiveSettings,
              signal: controller.signal,
            });
            mergeGroupToolRag(ragRes);
            return ragRes.promptBlock || '관련 지식 문서 없음';
          },
        });
      }

      if (effectiveSettings.autonomousWebSearchEnabled !== false) {
        groupAutonomousTools.push(
          {
            name: 'web_search',
            description: '최신 정보나 현실 사실 확인을 위해 공개 웹을 검색합니다.',
            parameters: {
              type: 'object',
              properties: {
                query: { type: 'string', description: '검색어' },
                maxResults: { type: 'number', description: '최대 결과 수' },
              },
              required: ['query'],
            },
            activityLabel: (args) => {
              const q = String(args.query || '').trim().slice(0, 28);
              return q ? `웹 검색 중 · ${q}` : '웹 검색 중';
            },
            execute: async (args, sig) =>
              (await searchWebForAutonomousTool(
                effectiveSettings,
                String(args.query || ''),
                sig,
                typeof args.maxResults === 'number' ? args.maxResults : 5
              )) as unknown as Record<string, unknown>,
          },
          {
            name: 'read_webpage',
            description: '지정한 공개 웹페이지 URL의 본문을 정제해 읽습니다.',
            parameters: {
              type: 'object',
              properties: {
                url: { type: 'string', description: '웹페이지 주소' },
                maxChars: { type: 'number', description: '최대 글자 수' },
              },
              required: ['url'],
            },
            activityLabel: () => '웹문서 읽는 중',
            execute: async (args, sig) =>
              (await readWebpageForAutonomousTool(
                effectiveSettings,
                String(args.url || ''),
                sig,
                typeof args.maxChars === 'number' ? args.maxChars : 6000
              )) as unknown as Record<string, unknown>,
          }
        );
      }

      const autoOut = await runAutonomousLlmChatWithTools({
        settings: effectiveSettings,
        systemInstruction: systemPrompt,
        messages: apiMessages,
        tools: groupAutonomousTools,
        sendChat: sendLocalLlmChat,
        signal: controller.signal,
        userPersonaName: userName,
        activeLocalModelName: activeGroupLocalName,
        onStream: handleGroupStream,
        onToolActivity: (lbl) => setStatusMsg(lbl),
      });
      res = {
        text: autoOut.text,
        thinking: autoOut.thinking,
        model: autoOut.model,
      };
    }

    if (!res) {
      res = await sendLocalLlmChat(
        effectiveSettings,
        systemPrompt,
        apiMessages,
        controller.signal,
        userName,
        handleGroupStream,
        {
          activeLocalModelName: activeGroupLocalName,
          aiCoreSessionId:
            effectiveSettings.activeLlmRuntime === 'aicore'
              ? sanitizeMlKitSessionId(`group:${groupSnapshot.id}`)
              : undefined,
        }
      );
    }

    // Strip accidental leading speaker prefix if model emitted "Name: " & apply editoutput regex
    const postRegexText = applyRegexScripts(res.text, speakerRegexScripts, 'editoutput');
    const cleaned = postRegexText
      .trim()
      .replace(new RegExp(`^\\[?${speaker.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]?\\s*[:：]\\s*`), '');
    // Probe CBS setvar/addvar mutations and persist into groupSession.scriptState
    const groupBaseVars: Record<string, string> = {
      ...(speaker.risuVars || {}),
      ...(groupSnapshot.scriptState || {}),
      ...(activePreset?.toggleValues || {}),
      ...speakerModBundle.toggleValues,
    };
    const groupVarProbe: Record<string, string> = { ...groupBaseVars };
    evaluateRisuCbs(cleaned, {
      charName: speakerDisplayName,
      userName,
      assets: [...(speaker.assets || []), ...speakerModBundle.assets],
      vars: groupVarProbe,
      role: 'char',
      card: speaker,
      activeModuleNames: speakerModBundle.enabledModuleNames,
    });
    const mutatedGroupVars: Record<string, string> = {};
    for (const [k, v] of Object.entries(groupVarProbe)) {
      if (!k.startsWith('toggle_') && groupBaseVars[k] !== v) {
        mutatedGroupVars[k] = v;
      }
    }
    if (Object.keys(mutatedGroupVars).length > 0 && onPatchGroup) {
      onPatchGroup(groupSnapshot.id, (prev) => ({
        ...prev,
        scriptState: {
          ...(prev.scriptState || {}),
          ...mutatedGroupVars,
        },
      }));
    }
    if (groupAutoReadTurn && groupTtsSplitter && cleaned) {
      const tailSentences = [
        ...groupTtsSplitter.pushCumulative(cleaned),
        ...groupTtsSplitter.flush(),
      ];
      for (const sentence of tailSentences) {
        enqueueStreamingTtsSentence({
          itemId: groupTtsStreamId,
          sentence,
          settings: effectiveSettings,
          character: speaker,
        });
      }
    }
    const thinkingOnly = !cleaned && !res.text.trim() && Boolean(res.thinking);
    const msgId = `gmsg-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    if (res.thinking && (thinkingOnly || settings.autoExpandThinking)) {
      setExpandedThinkingIds((prev) => ({ ...prev, [msgId]: true }));
    }

    const replyTs = Date.now();
    return {
      id: msgId,
      role: 'assistant',
      speakerCharId: speaker.id,
      speakerName: speaker.name,
      content: thinkingOnly
        ? '(추론 과정만 생성되었습니다. 위의 [추론 과정 보기]를 눌러 확인해 주세요.)'
        : cleaned || res.text.trim(),
      ...(res.thinking ? { thinking: res.thinking } : {}),
      createdAt: nowTimeLabel(),
      timestamp: replyTs,
      modelUsed: res.model,
    };
  };

  const runCharacterTurns = async (
    baseGroup: GroupChatSession,
    forcedSpeakerId?: string,
    replyCount = 1,
    justSentUserMsg?: GroupChatMessage
  ) => {
    if (sendingLockRef.current || isSending) return;
    const members = baseGroup.memberCharIds
      .map((id) => charById.get(id))
      .filter((c): c is CharacterCard => Boolean(c));

    if (members.length === 0) {
      setErrorMsg('대화방에 참여 중인 캐릭터가 없습니다. 상단에서 캐릭터를 추가해 주세요.');
      return;
    }

    abortBackgroundLlm();
    const runId = ++generationRunIdRef.current;
    sendingLockRef.current = true;
    setEditingMsgId(null);
    setErrorMsg(null);
    setIsSending(true);
    const controller = new AbortController();
    abortRef.current = controller;

    const targetGroupId = baseGroup.id;
    let workingGroup = baseGroup;
    const turnAddedMessages: GroupChatMessage[] = justSentUserMsg ? [justSentUserMsg] : [];
    const groupMaxHistory = settings.contextMaxHistoryMessages ?? 20;
    const recentActive = workingGroup.messages.filter((m) => !m.disabled);
    const recentWindow = groupMaxHistory > 0 ? recentActive.slice(-groupMaxHistory) : recentActive;
    const hasVisionInput = recentWindow.some(
      (m) => m.role === 'user' && Boolean(m.attachedImage)
    );
    try {
      await runWithLocalLlmLifecycle(
        settings,
        models,
        async () => {
          if (runId !== generationRunIdRef.current || controller.signal.aborted) return;
          setStatusMsg(null);

          let lastSpeakerId: string | undefined =
            workingGroup.messages[workingGroup.messages.length - 1]?.speakerCharId;

          const totalSteps = forcedSpeakerId ? 1 : Math.min(replyCount, members.length);

          for (let step = 0; step < totalSteps; step++) {
            if (runId !== generationRunIdRef.current || controller.signal.aborted) break;
            const refGroup = groupSessionsRef.current.find((g) => g.id === targetGroupId);
            const liveGroup: GroupChatSession = refGroup
              ? {
                  ...refGroup,
                  messages: [
                    ...refGroup.messages,
                    ...turnAddedMessages.filter(
                      (tm) => !refGroup.messages.some((rm) => rm.id === tm.id)
                    ),
                  ],
                }
              : workingGroup;
            const liveMembers = liveGroup.memberCharIds
              .map((id) => charById.get(id))
              .filter((c): c is CharacterCard => Boolean(c));
            const speaker = forcedSpeakerId
              ? charById.get(forcedSpeakerId) || null
              : pickNextSpeaker(liveMembers, liveGroup.messages, liveGroup.turnMode, lastSpeakerId);
            if (!speaker) break;

            setSpeakingCharName(speaker.name);
            const replyMsg = await generateCharacterReply(liveGroup, speaker, controller);
            if (runId !== generationRunIdRef.current || controller.signal.aborted) break;

            const updatedStamp = nowStamp();
            turnAddedMessages.push(replyMsg);
            const ensuredThisTurn = [...turnAddedMessages];
            workingGroup = {
              ...liveGroup,
              messages: [...liveGroup.messages, replyMsg],
              updatedAt: updatedStamp,
            };
            patchGroup(
              targetGroupId,
              (prev) => {
                const prevIds = new Set(prev.messages.map((m) => m.id));
                const missingFromTurn = ensuredThisTurn.filter((m) => !prevIds.has(m.id));
                return {
                  ...prev,
                  messages:
                    missingFromTurn.length > 0
                      ? [...prev.messages, ...missingFromTurn]
                      : prev.messages,
                  updatedAt: updatedStamp,
                };
              },
              workingGroup
            );
            lastSpeakerId = speaker.id;
          }
        },
        { onStatus: (m) => setStatusMsg(m), requireVision: hasVisionInput }
      );

      // Check automatic 3~5 turn LTM crystallization (non-blocking after reply finishes)
      if (
        runId === generationRunIdRef.current &&
        ltmSettings.enabled &&
        ltmSettings.autoSummarize &&
        !controller.signal.aborted
      ) {
        const refForLtm = groupSessionsRef.current.find((g) => g.id === targetGroupId);
        const latestForLtm: GroupChatSession = {
          ...workingGroup,
          ltmLastSummarizedCount: Math.max(
            workingGroup.ltmLastSummarizedCount || 0,
            refForLtm?.ltmLastSummarizedCount || 0
          ),
        };
        const countNow = latestForLtm.messages.filter(
          (m) => m.role !== 'system' && !m.disabled
        ).length;
        if (ltmSettings.hypaEnabled !== false) {
          const activeHypa = resolveActiveHypaPreset(ltmSettings);
          const lastCount = latestForLtm.ltmLastSummarizedCount || 0;
          if (countNow - lastCount >= activeHypa.summaryIntervalTurns) {
            const activeMsgs = latestForLtm.messages.filter(
              (m) => m.role !== 'system' && !m.disabled
            );
            const turns: LtmTurnInput[] = activeMsgs.map((m) => ({
              speakerId: m.role === 'user' ? 'user' : m.speakerCharId || `npc:${m.speakerName}`,
              speakerName: m.role === 'user' ? userName : m.speakerName,
              speakerKind: m.role === 'user' ? 'user' : 'char',
              content: m.content,
            }));
            const participantMap = new Map<string, LtmEntityRef>();
            participantMap.set('user', { id: 'user', name: userName, kind: 'user' });
            for (const id of latestForLtm.memberCharIds) {
              const c = charById.get(id);
              if (c) participantMap.set(c.id, { id: c.id, name: c.name, kind: 'char' });
            }
            for (const t of turns) {
              if (!participantMap.has(t.speakerId)) {
                participantMap.set(t.speakerId, {
                  id: t.speakerId,
                  name: t.speakerName,
                  kind: t.speakerKind,
                });
              }
            }
            const groupSnapForHypa = latestForLtm;
            const participantsSnap = [...participantMap.values()];
            scheduleHypaIdleTask(() => {
              void maybeAutoSummarizeHypaAsync({
                scope: 'group',
                sessionId: groupSnapForHypa.id,
                sessionName: groupSnapForHypa.name,
                turns,
                totalTurnCount: countNow,
                lastSummarizedCount: lastCount,
                existingMemories: ltmMemories,
                ltmSettings,
                engineSettings: settings,
                userName,
                participants: participantsSnap,
                models,
              })
                .then((node) => {
                  if (!node) return;
                  onAddLtmMemory(node);
                  patchGroup(
                    groupSnapForHypa.id,
                    (prev) => ({
                      ...prev,
                      ltmLastSummarizedCount: Math.max(
                        prev.ltmLastSummarizedCount || 0,
                        countNow
                      ),
                      updatedAt: nowStamp(),
                    }),
                    groupSnapForHypa
                  );
                })
                .catch(() => undefined);
            });
          }
        } else if (countNow - (latestForLtm.ltmLastSummarizedCount || 0) >= clampLtmTurnInterval(ltmSettings.turnInterval)) {
          void triggerLtmSummaryForGroup(latestForLtm, false);
        }
      }
    } catch (err) {
      if (
        runId !== generationRunIdRef.current ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : '그룹 응답 생성 중 오류가 발생했습니다.'
      );
    } finally {
      if (runId === generationRunIdRef.current) {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        sendingLockRef.current = false;
        setIsSending(false);
        setSpeakingCharName(null);
        setStreamingSpeakerId(null);
        streamChannelRef.current?.reset();
        setStreamPhase('preparing');
        tpsChannelRef.current?.set(null);
        lastTpsUpdateAtRef.current = 0;
        setStatusMsg(null);
      }
    }
  };

  const handleAttachGroupImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 1280, 0.86);
      setPendingImage(dataUrl);
      setAttachMenuOpen(false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '이미지 파일을 불러오지 못했습니다.'
      );
    }
  };

  const handleSendUserMessage = async (overrideText?: string) => {
    const rawDraft = (overrideText !== undefined ? overrideText : composerRef.current?.getText() ?? inputText).trim();
    if (!activeGroup || (!rawDraft && !pendingImage) || sendingLockRef.current || isSending) return;
    abortBackgroundLlm();
    const rawText = rawDraft;
    const firstMember = activeMembers[0];
    const groupModBundle = compileActiveModulesBundle(
      resolveActiveRisuModules(risuModules, firstMember, activeGroup)
    );
    const rxScripts = [
      ...(activePreset?.regexScripts || []),
      ...(firstMember?.regexScripts || []),
      ...groupModBundle.regexScripts,
    ];
    const text = applyRegexScripts(rawText, rxScripts, 'editinput');
    const imgData = pendingImage || undefined;
    composerRef.current?.clear();
    setInputText('');
    setPendingImage(null);

    const userMsgTs = Date.now();
    const userMsg: GroupChatMessage = {
      id: `gmsg-u-${userMsgTs}`,
      role: 'user',
      speakerName: userName,
      content: text,
      ...(imgData ? { attachedImage: imgData } : {}),
      createdAt: nowTimeLabel(),
      timestamp: userMsgTs,
    };

    const updated: GroupChatSession = {
      ...activeGroup,
      messages: [...activeGroup.messages, userMsg],
      updatedAt: nowStamp(),
    };
    patchGroup(
      activeGroup.id,
      (prev) => ({
        ...prev,
        messages: prev.messages.some((m) => m.id === userMsg.id)
          ? prev.messages
          : [...prev.messages, userMsg],
        updatedAt: updated.updatedAt,
      }),
      updated
    );

    if (activeGroup.turnMode !== 'manual') {
      await runCharacterTurns(updated, undefined, Math.max(1, activeGroup.autoChainReplies || 1), userMsg);
    }
  };

  const handleStop = () => {
    generationRunIdRef.current += 1;
    resetStreamingTtsQueue();
    abortRef.current?.abort();
    abortRef.current = null;
    sendingLockRef.current = false;
    setIsSending(false);
    setSpeakingCharName(null);
    setStreamingSpeakerId(null);
    streamChannelRef.current?.reset();
    setStreamPhase('preparing');
    tpsChannelRef.current?.set(null);
    lastTpsUpdateAtRef.current = 0;
    setStatusMsg(null);
  };

  const performDeleteMsg = (msgId: string) => {
    if (!activeGroup || isSending || sendingLockRef.current) return;
    const nowMs = Date.now();
    const remaining = activeGroup.messages.filter((m) => m.id !== msgId);
    const remDialogCount = remaining.filter((m) => m.role !== 'system' && !m.disabled).length;
    const deletedMessages = appendDeletedGroupMessageIds(activeGroup.deletedMessages, [msgId], nowMs);
    onUpdateGroup({
      ...activeGroup,
      messages: remaining,
      deletedMessages,
      ltmLastSummarizedCount: Math.min(activeGroup.ltmLastSummarizedCount || 0, remDialogCount),
      updatedAt: nowStamp(),
    });
  };

  const handleDeleteMsg = (msgId: string) => {
    if (!activeGroup || isSending || sendingLockRef.current) return;
    if (settings.confirmBeforeDelete) {
      setPendingDeleteMsgId(msgId);
      return;
    }
    performDeleteMsg(msgId);
  };

  const handleSaveEditMsg = (msgId: string) => {
    if (!activeGroup || isSending || sendingLockRef.current) return;
    const nowMs = Date.now();
    let nextDeleted = activeGroup.deletedMessages;
    if (nextDeleted && msgId in nextDeleted) {
      nextDeleted = { ...nextDeleted };
      delete nextDeleted[msgId];
    }
    onUpdateGroup({
      ...activeGroup,
      messages: activeGroup.messages.map((m) =>
        m.id === msgId ? { ...m, content: editingContent, updatedAt: nowMs } : m
      ),
      ...(nextDeleted ? { deletedMessages: nextDeleted } : {}),
      updatedAt: nowStamp(),
    });
    setEditingMsgId(null);
  };

  return (
    <div className="kora-studio-canvas flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Slim 1-Row Immersive Top Header */}
      <header className="kora-header pt-[var(--safe-top)] px-2 sm:px-4 shrink-0 z-20">
        <div className="h-[54px] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 min-w-0 flex-1">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="kora-press touch-target rounded-full flex items-center justify-center text-slate-800 dark:text-[#E3E3E3] hover:bg-black/5 dark:hover:bg-white/[0.06] shrink-0"
                aria-label="뒤로 가기"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setToolsMenuOpen(true)}
              className="kora-press min-h-[44px] px-2 rounded-2xl flex items-center gap-2 min-w-0 hover:bg-black/5 dark:hover:bg-white/[0.05] text-left"
            >
              <span className="w-8 h-8 rounded-full bg-emerald-600/20 text-emerald-400 flex items-center justify-center shrink-0">
                <Users className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h1 className="text-sm font-semibold text-slate-900 dark:text-[#E3E3E3] truncate">
                  {activeGroup ? activeGroup.name : '그룹'}
                </h1>
                {activeGroup && (
                  <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6] truncate">
                    참여자 {activeMembers.length}명{activeWorldview ? ` · ${activeWorldview.name}` : ''}
                  </p>
                )}
              </div>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onUpdateSettings && (() => {
              const vr = getEffectiveVoiceRouting(settings);
              const autoReadOn = Boolean(vr.autoPlayAssistantReplies);
              return (
                <button
                  type="button"
                  onClick={() => {
                    const nextOn = !autoReadOn;
                    if (!nextOn) void stopUnifiedTts();
                    onUpdateSettings({
                      voiceRouting: {
                        ...vr,
                        enabled: true,
                        autoPlayAssistantReplies: nextOn,
                      },
                    });
                  }}
                  className={`kora-press h-9 w-9 rounded-full flex items-center justify-center transition-colors ${
                    autoReadOn
                      ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] border border-[var(--kora-accent-border)]'
                      : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                  }`}
                  aria-label={autoReadOn ? '자동 음성 낭독 끄기' : '자동 음성 낭독 켜기'}
                  title={autoReadOn ? '자동 음성 낭독 켜짐' : '자동 음성 낭독 꺼짐'}
                >
                  {autoReadOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </button>
              );
            })()}
            <button
              type="button"
              onClick={() =>
                onOpenQuickModelRouting ? onOpenQuickModelRouting() : setModelSheetOpen(true)
              }
              className="kora-btn-glass kora-press h-9 max-w-[108px] min-[390px]:max-w-[144px] sm:max-w-[200px] px-2.5 sm:px-3 rounded-full text-xs font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-1.5"
              title="모델 · 기능 빠른 전환"
            >
              {isPcServerLlm(settings) ? (
                <Server className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              ) : settings.activeLlmRuntime === 'api' && settings.llmBaseUrl.trim() ? (
                <Globe className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              ) : (
                <Cpu className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
              )}
              <span className="truncate">{activeModelChipLabel}</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setToolsMenuOpen(true)}
              className="kora-btn-glass kora-press h-9 w-9 rounded-full flex items-center justify-center text-[var(--kora-text)]"
              aria-label="그룹 도구 메뉴"
              title="그룹 도구 및 설정"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-6xl xl:max-w-[1280px] w-full mx-auto flex-1 flex flex-col min-h-0 px-3 sm:px-6 lg:px-8 pt-1 pb-2 gap-2.5">
        {/* Tap-to-Speak Strip + Expandable Drawers */}
        {(activeGroup || createPanelOpen || ltmNotice || errorMsg) && (
        <section className="space-y-2 shrink-0">
          {activeGroup && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
              {activeMembers.map((char) => (
                <button
                  key={char.id}
                  type="button"
                  disabled={isSending}
                  onClick={() => void runCharacterTurns(activeGroup, char.id, 1)}
                  title={`${char.name} 바로 발언시키기`}
                  className="kora-btn-glass kora-press h-8 pl-1.5 pr-2.5 rounded-full text-xs font-medium leading-none text-slate-800 dark:text-[#E3E3E3] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45"
                >
                  {char.avatar ? (
                    <CharacterAvatar
                      src={char.avatar}
                      alt={char.name}
                      position={char.avatarPosition}
                      className="w-5 h-5 rounded-full shrink-0"
                    />
                  ) : (
                    <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 text-[12px] font-bold flex items-center justify-center shrink-0">
                      {char.name.slice(0, 1)}
                    </span>
                  )}
                  <span>{char.name}</span>
                </button>
              ))}
              {activeMembers.length >= 2 && (
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => void runCharacterTurns(activeGroup, undefined, 1)}
                  className="kora-press h-8 px-3 rounded-full bg-[var(--kora-tonal-bg)] text-[var(--kora-tonal-text)] text-[12px] font-semibold leading-none inline-flex items-center justify-center whitespace-nowrap shrink-0 disabled:opacity-45"
                >
                  + 이어 말하기
                </button>
              )}
              <div className="shrink-0 ml-auto">
                <RagContextBadge
                  result={lastGroupRagResult || previewGroupRagResult}
                  compact
                />
              </div>
            </div>
          )}

          {/* Mid-Chat Dynamic Roster Drawer */}
          {activeGroup && rosterOpen && (
            <div className="kora-surface rounded-3xl p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-800 dark:text-[#E3E3E3]">
                  대화 중 참여 캐릭터 추가 · 제거
                </p>
                <button
                  type="button"
                  onClick={() => setRosterOpen(false)}
                  className="text-xs text-slate-500 hover:text-slate-900 dark:text-[#9AA0A6] dark:hover:text-white"
                >
                  닫기
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {characters.map((char) => {
                  const joined = activeGroup.memberCharIds.includes(char.id);
                  return (
                    <button
                      key={char.id}
                      type="button"
                      onClick={() => handleToggleMemberMidChat(char.id)}
                      className={`min-h-[42px] px-3 py-2 rounded-2xl text-left text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                        joined
                          ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                          : 'bg-[var(--kora-surface-2)] text-slate-600 dark:text-[#C4C7C5]'
                      }`}
                    >
                      <span className="truncate">{char.name}</span>
                      {joined ? (
                        <UserMinus className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <UserPlus className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Room Worldview & Turn Settings Drawer */}
          {activeGroup && roomConfigOpen && (
            <div className="kora-surface rounded-3xl p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[12px] font-semibold text-slate-600 dark:text-slate-300 flex items-center justify-between">
                    <span>공유 세계관</span>
                    <button
                      type="button"
                      onClick={onOpenWorldviewEditor}
                      className="text-[#3B9EFF] hover:underline font-normal"
                    >
                      공방에서 편집
                    </button>
                  </label>
                  <select
                    aria-label="그룹 공유 세계관 선택"
                    value={activeGroup.worldviewId || ''}
                    onChange={(e) =>
                      onUpdateGroup({
                        ...activeGroup,
                        worldviewId: e.target.value || undefined,
                        updatedAt: nowStamp(),
                      })
                    }
                    className="kora-input w-full h-9 px-2.5 rounded-xl text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">선택 안 함 (개별 로어북만 사용)</option>
                    {worldviews.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} (로어북 {w.lorebook.length})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    발언 순서 방식
                  </label>
                  <select
                    aria-label="그룹 대화 차례 모드 선택"
                    value={activeGroup.turnMode}
                    onChange={(e) =>
                      onUpdateGroup({
                        ...activeGroup,
                        turnMode: e.target.value as GroupChatSession['turnMode'],
                      })
                    }
                    className="kora-input w-full h-9 px-2.5 rounded-xl text-xs text-slate-900 dark:text-white"
                  >
                    <option value="auto">자동 추천 (언급 우선)</option>
                    <option value="round_robin">순차 발언</option>
                    <option value="manual">직접 캐릭터 탭해서 발언</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                    한 턴에 이어 말할 캐릭터 수
                  </label>
                  <select
                    aria-label="자동 연속 응답 횟수 선택"
                    value={activeGroup.autoChainReplies}
                    onChange={(e) =>
                      onUpdateGroup({
                        ...activeGroup,
                        autoChainReplies: Number(e.target.value),
                      })
                    }
                    className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-white"
                  >
                    <option value={1}>1명 (빠른 응답)</option>
                    <option value={2}>2명 (캐릭터 간 반응 포함)</option>
                    <option value={3}>3명 (활발한 다자 대화)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                  전역 프리셋 (모든 RONA 채팅 공통)
                </label>
                <select
                  aria-label="그룹 채팅 프리셋 선택"
                  value={activePreset?.id || ''}
                  onChange={(e) => onSelectPreset?.(e.target.value)}
                  disabled={!onSelectPreset}
                  className="kora-input w-full h-9 px-2.5 rounded-xl text-xs text-slate-900 dark:text-white disabled:opacity-60"
                >
                  <option value="">프리셋 사용 안 함 (끄기 · 컨텍스트 절약)</option>
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sourceFormat})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <textarea
                  rows={2}
                  value={activeGroup.customScenario}
                  onChange={(e) =>
                    onUpdateGroup({ ...activeGroup, customScenario: e.target.value })
                  }
                  placeholder="이 그룹방만의 추가 시나리오 / 현재 상황..."
                  className="kora-input w-full rounded-xl p-2.5 text-xs text-slate-900 dark:text-white"
                />
                <textarea
                  rows={2}
                  value={activeGroup.authorNote}
                  onChange={(e) =>
                    onUpdateGroup({ ...activeGroup, authorNote: e.target.value })
                  }
                  placeholder="작가의 노트 (분위기, 연출 지시 등)..."
                  className="kora-input w-full rounded-xl p-2.5 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    onDeleteGroup(activeGroup.id);
                    setRoomConfigOpen(false);
                  }}
                  className="text-xs font-semibold text-rose-500 hover:underline flex items-center justify-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  현재 그룹방 삭제
                </button>
                <button
                  type="button"
                  onClick={() => setRoomConfigOpen(false)}
                  className="kora-btn-glass h-8 px-3 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-100"
                >
                  완료
                </button>
              </div>
            </div>
          )}

          {/* Create New Group Room Panel */}
          {createPanelOpen && (
            <div className="kora-surface rounded-3xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  새 그룹 채팅방 만들기
                </h2>
                {groupSessions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCreatePanelOpen(false)}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  placeholder="그룹방 이름 (비워두면 캐릭터 이름으로 자동 지정)"
                  className="kora-input h-10 px-3 rounded-xl text-xs sm:text-sm text-slate-900 dark:text-white"
                />
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="새 대화방 세계관 선택"
                    value={newRoomWorldId}
                    onChange={(e) => setNewRoomWorldId(e.target.value)}
                    className="kora-input flex-1 min-w-0 h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">공유 세계관 없음</option>
                    {worldviews.map((w) => (
                      <option key={w.id} value={w.id}>
                        [세계관] {w.name} (로어북 {w.lorebook.length})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={onOpenWorldviewEditor}
                    className="kora-btn-glass h-10 px-2.5 rounded-xl text-xs font-semibold text-amber-600 dark:text-amber-300 flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                    title="캐릭터 공방에서 그룹 세계관 관리"
                  >
                    <Globe2 className="w-3.5 h-3.5" />
                    세계관
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  초기 참여 캐릭터 선택 (대화 중 언제든 추가·제거 가능)
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {characters.map((c) => {
                    const checked = newRoomMembers.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          setNewRoomMembers((prev) =>
                            prev.includes(c.id)
                              ? prev.filter((id) => id !== c.id)
                              : [...prev, c.id]
                          )
                        }
                        className={`h-9 w-full px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap min-w-0 transition-colors ${
                          checked
                            ? 'border-teal-500/60 bg-teal-500/15 text-teal-700 dark:text-teal-200'
                            : 'border-white/45 dark:border-white/[0.10] bg-white/20 dark:bg-white/[0.03] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3 shrink-0" />}
                        <span className="truncate">{c.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <textarea
                rows={2}
                value={newRoomScenario}
                onChange={(e) => setNewRoomScenario(e.target.value)}
                placeholder="초기 상황·장면 설명 · 공유 세계관 시나리오와 함께 적용"
                className="kora-input w-full rounded-xl p-2.5 text-xs text-slate-900 dark:text-white"
              />

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleCreateRoom}
                  className="kora-btn-primary w-full sm:w-auto min-h-[40px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center"
                >
                  그룹 채팅 시작
                </button>
              </div>
            </div>
          )}

          {(ltmNotice || errorMsg) && (
            <div className="flex items-center justify-between gap-2 text-xs px-1">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                {ltmNotice && (
                  <p className="text-[var(--kora-accent-text)] font-medium truncate">
                    {ltmNotice}
                  </p>
                )}
                {errorMsg && (
                  <p className="text-rose-500 dark:text-rose-400 font-medium">{errorMsg}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setLtmNotice(null);
                  setErrorMsg(null);
                }}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </section>
        )}

        {/* Scrollable Message Stream */}
        <section className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-3 px-1 py-1">
          {!activeGroup ? (
            <div className="kora-surface rounded-2xl p-8 text-center space-y-2.5">
              <Users className="w-8 h-8 mx-auto text-teal-500/80" />
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                아직 생성된 그룹 채팅방이 없습니다
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                여러 캐릭터를 초대해 공유 세계관으로 대화해 보세요.
              </p>
              <div className="grid grid-cols-2 gap-2 max-w-sm mx-auto w-full pt-1">
                <button
                  type="button"
                  onClick={() => setCreatePanelOpen(true)}
                  className="kora-btn-primary min-h-[40px] min-w-0 overflow-hidden px-3 rounded-xl text-xs font-semibold leading-none flex items-center justify-center whitespace-nowrap shrink-0"
                >
                  첫 그룹방 만들기
                </button>
                <button
                  type="button"
                  onClick={onOpenWorldviewEditor}
                  className="kora-btn-glass min-h-[40px] min-w-0 overflow-hidden px-3 rounded-xl text-xs font-semibold leading-none text-slate-700 dark:text-slate-100 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <BookOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  그룹 세계관 설정
                </button>
              </div>
            </div>
          ) : (
            <>
              {activeGroup.messages.map((msg) => {
                if (msg.role === 'system') {
                  return (
                    <div
                      key={msg.id}
                      className="text-center py-1 text-[12px] text-slate-500 dark:text-slate-400"
                    >
                      {msg.content} · {msg.createdAt}
                    </div>
                  );
                }

                const isUser = msg.role === 'user';
                const isNovelView = settings.chatViewMode === 'novel';
                const speakerCard = msg.speakerCharId
                  ? charById.get(msg.speakerCharId)
                  : undefined;

                return (
                  <div
                    key={msg.id}
                    className={`flex gap-2.5 ${
                      isNovelView ? 'justify-start' : isUser ? 'justify-end' : 'justify-start'
                    }`}
                  >
                    {!isUser && !isNovelView && (
                      <div className="shrink-0 mt-0.5">
                        {speakerCard?.avatar ? (
                          <CharacterAvatar
                            src={speakerCard.avatar}
                            alt={msg.speakerName}
                            position={speakerCard.avatarPosition}
                            className="w-9 h-9 rounded-xl border border-white/40 dark:border-white/15"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-xl bg-teal-500/18 border border-teal-400/35 text-teal-700 dark:text-teal-200 text-xs font-bold flex items-center justify-center">
                            {msg.speakerName.slice(0, 2)}
                          </div>
                        )}
                      </div>
                    )}

                    <div
                      className={`${
                        isNovelView
                          ? isUser
                            ? settings.chatTextColors?.enabled &&
                              settings.chatTextColors?.applyToUserMessages
                              ? 'w-full rounded-xl pl-3.5 py-2 border-l-2 border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]/35 space-y-1.5'
                              : 'w-full rounded-xl pl-3.5 py-2 border-l-2 border-[var(--kora-border-strong)] bg-black/[0.03] dark:bg-white/[0.04] space-y-1.5'
                            : 'w-full py-2 border-b border-[var(--kora-border)]/60 space-y-1.5'
                          : `${
                              settings.chatBubbleWidth === 'compact'
                                ? 'max-w-[74%] sm:max-w-[66%]'
                                : settings.chatBubbleWidth === 'wide'
                                  ? 'max-w-[94%] sm:max-w-[88%]'
                                  : 'max-w-[85%] sm:max-w-[74%]'
                            } rounded-2xl px-3.5 py-2.5 space-y-1.5 ${
                              isUser
                                ? settings.chatTextColors?.enabled &&
                                  settings.chatTextColors?.applyToUserMessages
                                  ? 'kora-bubble-user-tinted text-slate-900 dark:text-white'
                                  : 'kora-bubble-user-solid'
                                : 'kora-surface'
                            }`
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 text-[12px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-bold text-slate-900 dark:text-white truncate">
                            {msg.speakerName}
                          </span>
                          {!isUser && settings.showModelBadge !== false && msg.modelUsed && (
                            <span className="text-[12px] font-mono text-slate-400 truncate max-w-[120px]">
                              · {msg.modelUsed}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 text-slate-400 shrink-0">
                          {settings.showMessageTimestamps !== false && (
                            <span className="tabular-nums leading-none whitespace-nowrap">{msg.createdAt}</span>
                          )}
                          <button
                            type="button"
                            disabled={isSending}
                            onClick={() => {
                              setEditingMsgId(msg.id);
                              setEditingContent(msg.content);
                            }}
                            className="w-6 h-6 rounded-md inline-flex items-center justify-center shrink-0 hover:text-[#3B9EFF] disabled:opacity-35 disabled:pointer-events-none"
                            aria-label="메시지 편집"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={isSending}
                            onClick={() => handleDeleteMsg(msg.id)}
                            className="w-6 h-6 rounded-md inline-flex items-center justify-center shrink-0 hover:text-rose-500 disabled:opacity-35 disabled:pointer-events-none"
                            aria-label="메시지 삭제"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      {!isUser && (() => {
                        const msgThinking =
                          msg.thinking || extractThinkingAndContent(msg.content).thinking;
                        if (!msgThinking) return null;
                        const isOpen = Boolean(expandedThinkingIds[msg.id]);
                        return (
                          <div>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedThinkingIds((prev) => ({
                                  ...prev,
                                  [msg.id]: !prev[msg.id],
                                }))
                              }
                              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/[0.06] dark:bg-white/[0.06] hover:bg-slate-900/[0.10] dark:hover:bg-white/[0.11] border border-slate-300/40 dark:border-white/[0.1] text-[12px] font-semibold text-slate-600 dark:text-slate-300 transition-colors"
                            >
                              <Sparkles className="w-3 h-3 text-[#3B9EFF]" />
                              <span>{isOpen ? '추론 과정 숨기기' : '추론 과정 보기'}</span>
                              <ChevronDown
                                className={`w-3 h-3 transition-transform ${
                                  isOpen ? 'rotate-180' : ''
                                }`}
                              />
                            </button>
                            {isOpen && (
                              <div
                                data-no-i18n="true"
                                className="mt-2 p-2.5 rounded-xl bg-slate-900/[0.04] dark:bg-black/30 border border-slate-200/60 dark:border-white/[0.08] text-xs text-slate-600 dark:text-slate-300/90 whitespace-pre-wrap break-words leading-relaxed max-h-56 overflow-y-auto"
                              >
                                {msgThinking}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {editingMsgId === msg.id ? (
                        <div className="space-y-2">
                          <textarea
                            rows={3}
                            value={editingContent}
                            onChange={(e) => setEditingContent(e.target.value)}
                            className="kora-input w-full rounded-xl p-2 text-xs sm:text-sm text-slate-900 dark:text-white"
                          />
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingMsgId(null)}
                              className="kora-btn-glass min-h-[30px] px-2.5 rounded-lg text-[12px] font-medium leading-none inline-flex items-center justify-center whitespace-nowrap shrink-0"
                            >
                              취소
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEditMsg(msg.id)}
                              className="kora-btn-primary min-h-[30px] px-2.5 rounded-lg text-[12px] font-semibold leading-none inline-flex items-center justify-center whitespace-nowrap shrink-0"
                            >
                              저장
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div
                          data-no-i18n="true"
                          style={{
                            fontSize: `${settings.chatFontSize ?? 15}px`,
                            lineHeight: settings.chatLineHeight ?? 1.65,
                          }}
                          className="min-w-0 max-w-full text-slate-800 dark:text-slate-100 break-words"
                        >
                          {(() => {
                            if (isUser) {
                              return (
                                <MemoizedChatFormattedText
                                  text={msg.content}
                                  colors={settings.chatTextColors}
                                  theme={settings.theme}
                                  isUser
                                  isNovel={isNovelView}
                                />
                              );
                            }
                            const msgModBundle = compileActiveModulesBundle(
                              resolveActiveRisuModules(risuModules, speakerCard, activeGroup)
                            );
                            const msgRx = [
                              ...(activePreset?.regexScripts || []),
                              ...(speakerCard?.regexScripts || []),
                              ...msgModBundle.regexScripts,
                            ];
                            const cleanBody = extractThinkingAndContent(msg.content).content;
                            const processed = processRisuDisplayContent(
                              cleanBody,
                              speakerCard,
                              msgRx,
                              userName,
                              {
                                role: 'char',
                                toggleValues: {
                                  ...(activePreset?.toggleValues || {}),
                                  ...(speakerCard?.moduleToggleValues || {}),
                                  ...msgModBundle.toggleValues,
                                },
                                scriptState: activeGroup.scriptState,
                                personaDesc: activePersona?.description,
                                authorNote: activeGroup.authorNote,
                                extraBackgroundHtml: msgModBundle.backgroundHTML,
                                extraAssets: msgModBundle.assets,
                                activeModuleNames: msgModBundle.enabledModuleNames,
                              }
                            );
                            if (settings.renderRisuCustomUi !== false && processed.hasRichUiOrAssets) {
                              return (
                                <MemoizedRisuMessageView
                                  html={processed.html}
                                  backgroundHTML={processed.backgroundHtml}
                                  theme={settings.theme}
                                  chatTextColors={settings.chatTextColors}
                                  isUser={false}
                                  largePortrait={speakerCard?.largePortrait}
                                  chatFontSize={settings.chatFontSize ?? 15}
                                  chatLineHeight={settings.chatLineHeight ?? 1.65}
                                />
                              );
                            }
                            return (
                              <MemoizedChatFormattedText
                                text={processed.plainText || cleanBody}
                                colors={settings.chatTextColors}
                                theme={settings.theme}
                                isUser={false}
                                isNovel={isNovelView}
                              />
                            );
                          })()}
                          {msg.attachedImage && (
                            <div className="mt-2 pt-2 border-t border-slate-200/60 dark:border-white/[0.08]">
                              <img
                                src={msg.attachedImage}
                                alt="첨부 이미지"
                                referrerPolicy="no-referrer"
                                className="max-h-64 w-auto rounded-xl object-contain border border-slate-200/60 dark:border-white/[0.1]"
                              />
                            </div>
                          )}
                        </div>
                      )}
                      {!isUser && editingMsgId !== msg.id && (
                        <div className="mt-1.5 flex items-center justify-end gap-1.5">
                          <MlKitTtsButton
                            text={extractThinkingAndContent(msg.content).content}
                            itemId={msg.id}
                            settings={settings}
                            character={msg.speakerCharId ? charById.get(msg.speakerCharId) : undefined}
                            models={models}
                            compact
                            onNotice={showMlKitToast}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {isSending && streamChannelRef.current && (() => {
                const liveSpeaker = liveStreamingSpeaker;
                const speakerLabel = liveSpeaker?.name || speakingCharName || '캐릭터';
                return (
                  <StreamingAssistantBubble
                    channel={streamChannelRef.current}
                    speakerName={speakerLabel}
                    avatar={liveSpeaker?.avatar}
                    avatarPosition={liveSpeaker?.avatarPosition}
                    avatarFallbackText={speakerLabel.slice(0, 2)}
                    modelBadge={
                      settings.showModelBadge !== false
                        ? isPcServerLlm(settings)
                          ? activeModelChipLabel
                          : settings.activeLlmRuntime === 'api'
                          ? settings.llmModelName || undefined
                          : activeModelChipLabel !== '모델 선택'
                            ? activeModelChipLabel
                            : undefined
                        : undefined
                    }
                    bubbleWidth={settings.chatBubbleWidth}
                    fontSize={settings.chatFontSize ?? 15}
                    lineHeight={settings.chatLineHeight ?? 1.65}
                    chatTextColors={settings.chatTextColors}
                    theme={settings.theme}
                    autoExpandThinking={Boolean(settings.autoExpandThinking)}
                    novelView={settings.chatViewMode === 'novel'}
                    compactGroupStyle
                    risuStreamingCtx={groupRisuStreamingCtx}
                    onContentTick={handleStreamingContentTick}
                  />
                );
              })()}
              <div ref={scrollEndRef} />
            </>
          )}
        </section>

        {/* Bottom Composer (Inline status inside composer pill) */}
        {activeGroup && (
          <section className="pb-[max(0.5rem,var(--safe-bottom))] shrink-0 space-y-2">
            {!hasLlmReady && (
              <div className="flex items-center justify-between gap-2 px-1 text-[12px] text-amber-600 dark:text-amber-300">
                <span>연결된 LLM 모델이 없습니다. API 또는 로컬 모델을 연결해 주세요.</span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={onOpenModels}
                    className="underline font-semibold"
                  >
                    로컬 모델
                  </button>
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="underline font-semibold"
                  >
                    API 설정
                  </button>
                </div>
              </div>
            )}
            {pendingImage && (
              <div className="flex items-center justify-between gap-2 pb-1 px-1">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative shrink-0">
                    <img
                      src={pendingImage}
                      alt="첨부 이미지"
                      className="w-11 h-11 rounded-xl object-cover bg-black/20"
                    />
                    <button
                      type="button"
                      onClick={() => setPendingImage(null)}
                      className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-500 text-white flex items-center justify-center shadow"
                      aria-label="첨부 이미지 제거"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                  <span className="text-[12px] text-[var(--kora-accent-text)] font-semibold truncate">
                    이미지 첨부됨 · 비전 모델 전송
                  </span>
                </div>
                <MlKitImageDescribeButton
                  imageDataUrl={pendingImage}
                  settings={settings}
                  models={models}
                  compact
                  label="이미지 설명"
                  onDescribed={(desc) => setQuickGroupImageDesc(desc)}
                  onNotice={showMlKitToast}
                />
              </div>
            )}
            {mlKitToast && (
              <div
                data-testid="kora-mlkit-notice-banner"
                className="rounded-xl border border-sky-500/30 bg-sky-500/12 backdrop-blur-md px-3 py-1.5 text-[12px] text-sky-800 dark:text-sky-200 flex items-center justify-between gap-2"
              >
                <span className="leading-snug min-w-0 flex-1">{mlKitToast}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {onOpenAiCore && (mlKitToast.includes('다운로드') || mlKitToast.includes('AICore') || mlKitToast.includes('AI Core')) && (
                    <button
                      type="button"
                      onClick={() => {
                        setMlKitToast(null);
                        onOpenAiCore();
                      }}
                      className="text-[12px] font-semibold text-sky-700 dark:text-sky-300 hover:underline whitespace-nowrap"
                    >
                      AI Core 열기
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMlKitToast(null)}
                    className="text-[12px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    닫기
                  </button>
                </div>
              </div>
            )}
            {quickGroupImageDesc && (
              <div className="rounded-2xl border border-sky-500/25 bg-sky-500/10 backdrop-blur-md px-3 py-2 text-[12px] text-slate-800 dark:text-slate-100 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sky-700 dark:text-sky-300">
                    ML Kit 이미지 설명
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const nextVal = (prev: string) =>
                          prev.trim()
                            ? `${prev.trim()}\n[이미지 설명: ${quickGroupImageDesc}]`
                            : `[이미지 설명: ${quickGroupImageDesc}]`;
                        composerRef.current?.setText(nextVal);
                        setInputText(nextVal);
                        showMlKitToast('입력창에 이미지 설명을 삽입했습니다.');
                      }}
                      className="text-[12px] text-sky-600 dark:text-sky-300 hover:underline"
                    >
                      입력창에 삽입
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuickGroupImageDesc(null)}
                      className="text-[12px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      닫기
                    </button>
                  </div>
                </div>
                <p className="whitespace-pre-wrap leading-relaxed">{quickGroupImageDesc}</p>
              </div>
            )}
            {quickGroupSummary && (
              <div className="rounded-2xl border border-sky-500/25 bg-sky-500/10 backdrop-blur-md px-3 py-2 text-[12px] text-slate-800 dark:text-slate-100 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sky-700 dark:text-sky-300">
                    ML Kit 다자 대화 핵심 요약
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuickGroupSummary(null)}
                    className="text-[12px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    닫기
                  </button>
                </div>
                <p className="whitespace-pre-wrap leading-relaxed">{quickGroupSummary}</p>
              </div>
            )}
            <div className="px-1 flex items-center justify-between gap-1.5">
              <MlKitTextAssistBar
                value={inputText}
                onChange={(val) => {
                  composerRef.current?.setText(val);
                  setInputText(val);
                }}
                settings={settings}
                models={models}
                actions={['stt', 'proofread', 'rewrite']}
                compact
                disabled={isSending}
                onNotice={showMlKitToast}
              />
            </div>
            <div className="kora-composer-bar rounded-[28px] px-2 py-1.5 flex items-end gap-1.5">
              <input
                ref={groupImageInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleAttachGroupImageFile(e)}
              />
              <div ref={attachMenuRef} className="relative shrink-0">
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => setAttachMenuOpen((v) => !v)}
                  className={`kora-btn-glass h-11 w-11 rounded-full flex items-center justify-center shrink-0 disabled:opacity-45 ${
                    pendingImage ? 'text-[var(--kora-accent-text)]' : 'text-slate-700 dark:text-[#E3E3E3]'
                  }`}
                  aria-label="비전 이미지 첨부"
                  title="비전 모델용 이미지 첨부"
                >
                  <ImagePlus className="w-4 h-4 shrink-0" />
                </button>
                <AnchoredPortalPopover
                  open={attachMenuOpen}
                  anchorEl={attachMenuRef.current}
                  onClose={() => setAttachMenuOpen(false)}
                  align="start"
                  side="top"
                  gap={8}
                  role="menu"
                  className="kora-sheet w-48 rounded-2xl p-2 shadow-2xl space-y-1"
                >
                    <button
                      type="button"
                      onClick={() => {
                        setAttachMenuOpen(false);
                        groupImageInputRef.current?.click();
                      }}
                      className="kora-btn-glass w-full min-h-[38px] px-3 rounded-xl text-xs font-semibold text-slate-800 dark:text-[#E3E3E3] flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                      기기 이미지 업로드
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAttachMenuOpen(false);
                        setGalleryPickerOpen(true);
                      }}
                      className="kora-btn-glass w-full min-h-[38px] px-3 rounded-xl text-xs font-semibold text-slate-800 dark:text-[#E3E3E3] flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      <ImageIcon className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                      RONA 갤러리에서 선택
                    </button>
                </AnchoredPortalPopover>
              </div>
              {isSending ? (
                <div className="flex-1 min-w-0 min-h-[44px] px-2.5 flex items-center justify-between gap-2 text-xs sm:text-sm text-slate-700 dark:text-[#E3E3E3]">
                  <div className="flex items-center gap-2 min-w-0">
                    <RefreshCw className="w-4 h-4 text-[var(--kora-accent-text)] animate-spin shrink-0" />
                    <span className="truncate font-medium">
                      {statusMsg ||
                        (streamPhase === 'thinking'
                          ? '추론 중...'
                          : streamPhase === 'writing'
                            ? '응답 입력 중...'
                            : speakingCharName
                              ? `${speakingCharName} 응답 준비 중...`
                              : '응답 준비 중...')}
                    </span>
                    <StreamingTpsBadge channel={tpsChannelRef.current} />
                  </div>
                  <StreamingElapsedBadge
                    active={isSending}
                    resetKey={isSending ? streamingSpeakerId || 'sending' : 'idle'}
                  />
                </div>
              ) : (
                <IsolatedChatComposer
                  ref={composerRef}
                  enterToSend={settings.enterToSend !== false}
                  hasAttachment={Boolean(pendingImage)}
                  placeholder={
                    settings.enterToSend !== false
                      ? `${activeGroup.name}에 메시지 입력...`
                      : `${activeGroup.name}에 메시지 입력 (Ctrl+Enter 전송)`
                  }
                  onSubmit={(text) => void handleSendUserMessage(text)}
                  onDraftSync={handleComposerDraftSync}
                />
              )}
              {isSending ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="h-11 w-11 rounded-full bg-rose-500 hover:bg-rose-600 text-white flex items-center justify-center shrink-0"
                  aria-label="생성 중단"
                  title="생성 중단"
                >
                  <Square className="w-4 h-4 fill-current" />
                </button>
              ) : null}
            </div>
          </section>
        )}
      </div>

      {/* Group Model Picker Sheet */}
      <AnimatePresence>
      {modelSheetOpen && (
        <motion.div
          key="group-model-sheet-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={() => setModelSheetOpen(false)}
          className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <motion.div
            key="group-model-sheet"
            initial={{ opacity: 0, y: 20, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="kora-sheet w-full sm:max-w-md max-h-[82dvh] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden pb-[max(1rem,var(--safe-bottom))]"
          >
            <div className="px-5 py-4 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-[#E3E3E3]">
                  모델 선택
                </h2>
                <p className="text-xs text-slate-500 dark:text-[#9AA0A6] truncate">
                  현재: {activeModelChipLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModelSheetOpen(false)}
                className="kora-press touch-target -mr-2 rounded-full flex items-center justify-center text-slate-500 dark:text-[#C4C7C5]"
                aria-label="닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 pb-3 space-y-4">
              {hasPcServerConfigured(settings) && (
                <div className="space-y-1.5">
                  <p className="px-2 text-[12px] font-semibold text-slate-500 dark:text-[#9AA0A6]">
                    PC 서버
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateSettings?.({ activeLlmRuntime: 'api', pcServerLlmActive: true });
                      setModelSheetOpen(false);
                    }}
                    className={`w-full min-h-[46px] p-2.5 rounded-2xl text-left border transition-colors ${
                      isPcServerLlm(settings)
                        ? 'border-sky-500/60 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                        : 'border-white/10 bg-[var(--kora-surface-1)] hover:bg-[var(--kora-surface-2)] text-slate-800 dark:text-[#E3E3E3]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="inline-flex items-center gap-1 text-[12px] font-bold uppercase tracking-wide">
                        <Server className="w-3 h-3 text-sky-500 shrink-0" />
                        Server
                      </span>
                      {isPcServerLlm(settings) && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </div>
                    <p className="text-xs font-semibold truncate mt-1">
                      {settings.pcServerLlmModelLabel ||
                        settings.pcServerLlmModelId ||
                        (settings.pcServerBaseUrl || '').replace(/^https?:\/\//, '').split('/')[0]}
                    </p>
                  </button>
                </div>
              )}
              {localLlms.length > 0 && Boolean(settings.llmBaseUrl.trim()) && (
                <div className="space-y-1.5">
                  <p className="px-2 text-[12px] font-semibold text-slate-500 dark:text-[#9AA0A6]">
                    1탭 빠른 전환 (원격 API ↔ 로컬 모델)
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {(() => {
                      const isApiActive = settings.activeLlmRuntime === 'api' && !isPcServerLlm(settings);
                      const apiHost = settings.llmBaseUrl
                        .trim()
                        .replace(/^https?:\/\//, '')
                        .split('/')[0];
                      const apiLabel = settings.llmModelName.trim() || apiHost || '원격 API';
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateSettings?.({ activeLlmRuntime: 'api' });
                            setModelSheetOpen(false);
                          }}
                          className={`p-2.5 rounded-2xl text-left border transition-colors ${
                            isApiActive
                              ? 'border-[#3B9EFF]/60 bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                              : 'border-white/10 bg-[var(--kora-surface-1)] hover:bg-[var(--kora-surface-2)] text-slate-800 dark:text-[#E3E3E3]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="inline-flex items-center gap-1 text-[12px] font-bold uppercase tracking-wide">
                              <Globe className="w-3 h-3 text-emerald-500 shrink-0" />
                              원격 API
                            </span>
                            {isApiActive && <Check className="w-3.5 h-3.5 shrink-0" />}
                          </div>
                          <p className="text-xs font-semibold truncate mt-1">{apiLabel}</p>
                        </button>
                      );
                    })()}
                    {(() => {
                      const quickLocal =
                        localLlms.find((m) => m.id === settings.activeLocalModelId) ||
                        localLlms[0];
                      const isLocalActive =
                        settings.activeLlmRuntime === 'llama_native' ||
                        settings.activeLlmRuntime === 'litert_native';
                      const isLiteRt =
                        quickLocal.format === 'LITERT' ||
                        /\.(litertlm|task)$/i.test(quickLocal.fileName);
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateSettings?.({
                              activeLlmRuntime: isLiteRt ? 'litert_native' : 'llama_native',
                              activeLocalModelId: quickLocal.id,
                            });
                            setModelSheetOpen(false);
                          }}
                          className={`p-2.5 rounded-2xl text-left border transition-colors ${
                            isLocalActive
                              ? 'border-[#3B9EFF]/60 bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                              : 'border-white/10 bg-[var(--kora-surface-1)] hover:bg-[var(--kora-surface-2)] text-slate-800 dark:text-[#E3E3E3]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="inline-flex items-center gap-1 text-[12px] font-bold uppercase tracking-wide">
                              <Cpu className="w-3 h-3 text-[#3B9EFF] shrink-0" />
                              {isLiteRt ? 'LiteRT-LM' : 'llama.cpp'}
                            </span>
                            {isLocalActive && <Check className="w-3.5 h-3.5 shrink-0" />}
                          </div>
                          <p className="text-xs font-semibold truncate mt-1">
                            {quickLocal.name || quickLocal.fileName}
                          </p>
                        </button>
                      );
                    })()}
                  </div>
                </div>
              )}
              {isNativeAndroidApp() && (
                <div className="space-y-1.5">
                  <p className="px-2 text-[12px] font-semibold text-slate-500 dark:text-[#9AA0A6]">
                    Android 시스템 온디바이스
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateSettings?.({ activeLlmRuntime: 'aicore' });
                      setModelSheetOpen(false);
                    }}
                    className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-2xl text-left flex items-center justify-between gap-2 transition-colors ${
                      settings.activeLlmRuntime === 'aicore'
                        ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-semibold'
                        : 'bg-[var(--kora-surface-1)] hover:bg-[var(--kora-surface-2)] text-slate-800 dark:text-[#E3E3E3]'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <Sparkles className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                      <span className="text-xs sm:text-sm truncate">Android AICore (Gemini Nano)</span>
                    </div>
                    {settings.activeLlmRuntime === 'aicore' && <Check className="w-4 h-4 shrink-0" />}
                  </button>
                </div>
              )}
              {localLlms.length > 0 && (
                <div className="space-y-1.5">
                  <p className="px-2 text-[12px] font-semibold text-slate-500 dark:text-[#9AA0A6]">
                    로컬 모델
                  </p>
                  {localLlms.map((lm) => {
                    const isLiteRt =
                      lm.format === 'LITERT' || /\.(litertlm|task)$/i.test(lm.fileName);
                    const selected =
                      (settings.activeLlmRuntime === 'llama_native' ||
                        settings.activeLlmRuntime === 'litert_native') &&
                      settings.activeLocalModelId === lm.id;
                    return (
                      <button
                        key={lm.id}
                        type="button"
                        onClick={() => {
                          onUpdateSettings?.({
                            activeLlmRuntime: isLiteRt ? 'litert_native' : 'llama_native',
                            activeLocalModelId: lm.id,
                          });
                          setModelSheetOpen(false);
                        }}
                        className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-2xl text-left flex items-center justify-between gap-2 transition-colors ${
                          selected
                            ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-semibold'
                            : 'bg-[var(--kora-surface-1)] hover:bg-[var(--kora-surface-2)] text-slate-800 dark:text-[#E3E3E3]'
                        }`}
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="text-xs sm:text-sm truncate">{lm.name || lm.fileName}</span>
                          <span className="px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/[0.07] text-[12px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                            {isLiteRt ? 'LiteRT' : 'GGUF'}
                          </span>
                        </div>
                        {selected && <Check className="w-4 h-4 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {Boolean(settings.llmBaseUrl.trim()) &&
                (settings.llmFetchedModels.length > 0 ||
                  Boolean(settings.llmModelName.trim() && !/\.(gguf|litertlm|task)$/i.test(settings.llmModelName))) && (
                  <div className="space-y-1.5">
                    <p className="px-2 text-[12px] font-semibold text-slate-500 dark:text-[#9AA0A6]">
                      API 모델
                    </p>
                    {Array.from(
                      new Set([
                        ...(settings.llmModelName &&
                        !/\.(gguf|litertlm|task)$/i.test(settings.llmModelName)
                          ? [settings.llmModelName]
                          : []),
                        ...settings.llmFetchedModels,
                      ])
                    ).map((m) => {
                      const selected =
                        settings.activeLlmRuntime === 'api' &&
                        !isPcServerLlm(settings) &&
                        settings.llmModelName === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            onUpdateSettings?.({
                              activeLlmRuntime: 'api',
                              llmModelName: m,
                            });
                            setModelSheetOpen(false);
                          }}
                          className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-2xl text-left flex items-center justify-between gap-2 transition-colors ${
                            selected
                              ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-semibold'
                              : 'bg-[var(--kora-surface-1)] hover:bg-[var(--kora-surface-2)] text-slate-800 dark:text-[#E3E3E3]'
                          }`}
                        >
                          <span className="text-xs sm:text-sm truncate">{m}</span>
                          {selected && <Check className="w-4 h-4 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
            </div>

            <div className="px-4 pt-2 space-y-2 shrink-0">
              {onOpenModelHub && (
                <button
                  type="button"
                  onClick={() => {
                    setModelSheetOpen(false);
                    onOpenModelHub({
                      tab: 'huggingface',
                      mode: 'llm',
                      hfFilter: 'gguf',
                    });
                  }}
                  className="kora-btn-primary w-full min-h-[42px] px-3 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>모델 허브에서 찾기 / 다운로드</span>
                </button>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setModelSheetOpen(false);
                    onOpenModels();
                  }}
                  className="kora-btn-glass min-h-[44px] px-3 rounded-full text-xs font-semibold text-slate-800 dark:text-[#E3E3E3]"
                >
                  로컬 모델 관리
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setModelSheetOpen(false);
                    onOpenSettings();
                  }}
                  className="kora-btn-tonal min-h-[44px] px-3 rounded-full text-xs font-semibold"
                >
                  API · 엔진 설정
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Group Tools Sheet */}
      <AnimatePresence>
      {toolsMenuOpen && (
        <motion.div
          key="group-tools-sheet-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={() => setToolsMenuOpen(false)}
          className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <motion.div
            key="group-tools-sheet"
            initial={{ opacity: 0, y: 20, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="kora-sheet w-full sm:max-w-sm max-h-[82dvh] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden pb-[max(1rem,var(--safe-bottom))]"
          >
            <div className="px-5 py-4 flex items-center justify-between shrink-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-[#E3E3E3]">
                그룹 도구
              </h2>
              <button
                type="button"
                onClick={() => setToolsMenuOpen(false)}
                className="kora-press touch-target -mr-2 rounded-full flex items-center justify-center text-slate-500 dark:text-[#C4C7C5]"
                aria-label="닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto px-4 pb-3 space-y-3">
              {groupSessions.length > 0 && (
                <div className="space-y-1.5">
                  <p className="px-2 text-[12px] font-semibold text-slate-500 dark:text-[#9AA0A6]">
                    대화방 전환
                  </p>
                  {groupSessions.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        onSelectGroup(g.id);
                        setToolsMenuOpen(false);
                      }}
                      className={`w-full min-h-[44px] px-3.5 rounded-2xl text-left flex items-center justify-between gap-2 text-xs sm:text-sm ${
                        activeGroup?.id === g.id
                          ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-semibold'
                          : 'bg-[var(--kora-surface-1)] hover:bg-[var(--kora-surface-2)] text-slate-800 dark:text-[#E3E3E3]'
                      }`}
                    >
                      <span className="truncate">{g.name} ({g.memberCharIds.length}명)</span>
                      {activeGroup?.id === g.id && <Check className="w-4 h-4 shrink-0" />}
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setCreatePanelOpen((v) => !v);
                  }}
                  className="kora-glass-tile kora-press w-full min-h-[46px] px-4 rounded-2xl text-xs sm:text-sm font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-3 text-left"
                >
                  <Plus className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                  <span>새 그룹방 만들기</span>
                </button>

                {activeGroup && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        setRosterOpen((v) => !v);
                        setRoomConfigOpen(false);
                      }}
                      className="kora-glass-tile kora-press w-full min-h-[46px] px-4 rounded-2xl text-xs sm:text-sm font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-3 text-left"
                    >
                      <UserPlus className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>참여자 관리 ({activeMembers.length}명)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        setRoomConfigOpen((v) => !v);
                        setRosterOpen(false);
                      }}
                      className="kora-glass-tile kora-press w-full min-h-[46px] px-4 rounded-2xl text-xs sm:text-sm font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-3 text-left"
                    >
                      <Sliders className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                      <span>세계관 · 규칙 · 프리셋</span>
                    </button>

                    {shouldShowMlKitFeatureButton('summarization', settings) && (
                      <button
                        type="button"
                        disabled={isQuickSummarizing}
                        onClick={() => {
                          setToolsMenuOpen(false);
                          void checkMlKitFeatureReadyOrExplain('summarization').then((gate) => {
                            if (!gate.ready) {
                              showMlKitToast(gate.message || '요약 모델을 사용할 수 없습니다.');
                              return;
                            }
                            const validMsgs = activeGroup.messages.filter(
                              (m) => !m.disabled && m.role !== 'system'
                            );
                            if (validMsgs.length < 2) {
                              showMlKitToast('요약할 대화가 2개 이상 필요합니다.');
                              return;
                            }
                            setIsQuickSummarizing(true);
                            const transcript = validMsgs
                              .slice(-18)
                              .map((m) => `${m.speakerName}: ${m.content.slice(0, 360)}`)
                              .join('\n');
                            void summarizeWithMlKit({
                              text: transcript,
                              settings,
                              models,
                              inputType: 'conversation',
                              outputType: 'three_bullets',
                            })
                              .then((s) => setQuickGroupSummary(s || '요약 결과가 비어 있습니다.'))
                              .catch((e) => showMlKitToast(formatMlKitError(e)))
                              .finally(() => setIsQuickSummarizing(false));
                          });
                        }}
                        className="kora-glass-tile kora-press w-full min-h-[46px] px-4 rounded-2xl text-xs sm:text-sm font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-3 text-left disabled:opacity-45"
                      >
                        <Sparkles className={`w-4 h-4 text-sky-400 shrink-0 ${isQuickSummarizing ? 'animate-spin' : ''}`} />
                        <span>{isQuickSummarizing ? '대화 요약 중...' : '다자 대화 요약'}</span>
                      </button>
                    )}

                    {shouldShowMlKitFeatureButton('image_description', settings) && (
                      <button
                        type="button"
                        disabled={isQuickDescribingImage}
                        onClick={() => {
                          setToolsMenuOpen(false);
                          void checkMlKitFeatureReadyOrExplain('image_description').then((gate) => {
                            if (!gate.ready) {
                              showMlKitToast(gate.message || '이미지 설명 모델을 사용할 수 없습니다.');
                              return;
                            }
                            const latestAttached =
                              pendingImage ||
                              [...activeGroup.messages]
                                .reverse()
                                .find((m) => Boolean(m.attachedImage))?.attachedImage;
                            if (!latestAttached) {
                              showMlKitToast('설명할 첨부 이미지가 없습니다. 먼저 이미지를 첨부해 주세요.');
                              return;
                            }
                            setIsQuickDescribingImage(true);
                            void describeImageWithMlKit({
                              imageDataUrl: latestAttached,
                              settings,
                              models,
                            })
                              .then((desc) =>
                                setQuickGroupImageDesc(
                                  desc || '이미지에서 추출된 설명이 비어 있습니다.'
                                )
                              )
                              .catch((e) => showMlKitToast(formatMlKitError(e)))
                              .finally(() => setIsQuickDescribingImage(false));
                          });
                        }}
                        className="kora-glass-tile kora-press w-full min-h-[46px] px-4 rounded-2xl text-xs sm:text-sm font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-3 text-left disabled:opacity-45"
                      >
                        <ImageIcon className="w-4 h-4 text-sky-400 shrink-0" />
                        <span>{isQuickDescribingImage ? '이미지 설명 추출 중...' : '첨부 이미지 설명'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={ltmBusy || nonSystemCount < 2}
                      onClick={() => {
                        setToolsMenuOpen(false);
                        void triggerLtmSummaryForGroup(activeGroup, true);
                      }}
                      className="kora-glass-tile kora-press w-full min-h-[46px] px-4 rounded-2xl text-xs sm:text-sm font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-3 text-left disabled:opacity-45"
                    >
                      <Sparkles className="w-4 h-4 text-violet-400 shrink-0" />
                      <span>
                        {ltmBusy
                          ? '기억 요약 중...'
                          : `지금 기억 요약 (${unsummarizedCount}/${ltmSettings.turnInterval}턴)`}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        onOpenLtmView(activeGroup.id);
                      }}
                      className="kora-glass-tile kora-press w-full min-h-[46px] px-4 rounded-2xl text-xs sm:text-sm font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-3 text-left"
                    >
                      <Sparkles className="w-4 h-4 text-indigo-400 shrink-0" />
                      <span>기억 그래프 ({roomLtmCount})</span>
                    </button>
                  </>
                )}

                {onOpenAiCore && (
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      onOpenAiCore();
                    }}
                    className="kora-glass-tile kora-press w-full min-h-[46px] px-4 rounded-2xl text-xs sm:text-sm font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-3 text-left"
                  >
                    <Cpu className="w-4 h-4 text-sky-500 shrink-0" />
                    <span>AI Core · 에이전트 도구 설정</span>
                  </button>
                )}

                {onOpenWorkshop && (
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      onOpenWorkshop();
                    }}
                    className="kora-glass-tile kora-press w-full min-h-[46px] px-4 rounded-2xl text-xs sm:text-sm font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-3 text-left"
                  >
                    <BookOpen className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>공방에서 편집</span>
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      <UnifiedGalleryPickerModal
        isOpen={galleryPickerOpen}
        onClose={() => setGalleryPickerOpen(false)}
        onSelect={(item) => {
          if (item?.dataUrl) {
            setPendingImage(item.dataUrl);
          }
          setGalleryPickerOpen(false);
        }}
        title="비전 첨부 이미지 선택"
        subtitle="SD · WebUI 저장 이미지를 그룹 채팅에 첨부합니다"
        currentImageUrl={pendingImage || undefined}
        settings={settings}
      />

      {pendingDeleteMsgId && (
        <div
          data-testid="group-delete-confirm-modal"
          role="dialog"
          aria-modal="true"
          aria-label="메시지 삭제 확인"
          onClick={() => setPendingDeleteMsgId(null)}
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="kora-glass-modal w-full max-w-xs rounded-2xl p-5 space-y-4 border border-[var(--kora-border-strong)] shadow-2xl"
          >
            <div className="space-y-1">
              <h3 className="text-[15px] font-semibold text-[var(--kora-text)]">
                메시지 삭제
              </h3>
              <p className="text-[13px] text-[var(--kora-text-secondary)] leading-relaxed">
                이 메시지를 삭제할까요?
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteMsgId(null)}
                className="kora-btn-glass min-h-[42px] min-w-0 overflow-hidden px-3 rounded-xl text-[13px] font-semibold text-[var(--kora-text)] whitespace-nowrap"
              >
                취소
              </button>
              <button
                type="button"
                data-testid="group-delete-confirm-accept"
                onClick={() => {
                  const target = pendingDeleteMsgId;
                  setPendingDeleteMsgId(null);
                  performDeleteMsg(target);
                }}
                className="min-h-[42px] min-w-0 overflow-hidden px-3 rounded-xl bg-[var(--kora-danger)] text-white text-[13px] font-semibold whitespace-nowrap hover:brightness-110 transition-all"
              >
                삭제
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
