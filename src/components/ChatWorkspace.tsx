import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AnchoredPortalPopover } from './AnchoredPortalPopover';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  Cpu,
  Database,
  Download,
  Edit3,
  GitBranch,
  Globe,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  MessageSquare,
  MessageSquarePlus,
  MoreVertical,
  Palette,
  Plus,
  RefreshCw,
  Server,
  Settings2,
  Sliders,
  Smile,
  Sparkles,
  Square,
  Trash2,
  Upload,
  User,
  UserCheck,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { KoreanStreamingSentenceSplitter } from '@rona/core-ai';
import { KOREAN_SUMMARY_PROSE_GUIDELINE } from '../utils/koreanProseGuidelines';
import {
  buildServerLlmSettings,
  getPcServerCtxHint,
  hasPcServerConfigured,
  isPcServerLlm,
  PC_SERVER_CTX_UPDATED_EVENT,
  syncPcServerCtxHints,
} from '../utils/pcServerClient';
import type {
  CharacterCard,
  CharxAsset,
  ChatEmotionState,
  ChatMessage,
  ChatSession,
  EngineSettings,
  ExtractedImageMeta,
  GallerySourceType,
  GroupWorldview,
  KoraCustomAgent,
  KoraCustomSkill,
  LocalModel,
  LtmMemoryNode,
  LtmSettings,
  MlKitAgentToolId,
  PresetToggle,
  RisuModule,
  RisuPreset,
  UserPersona,
  VisionReversePromptResult,
} from '../types/studio';
import {
  applyRisuModuleRegexScripts,
  compileActiveModulesBundle,
  isRisuModuleActiveForContext,
  matchModuleLorebookEntries,
  resolveActiveRisuModules,
} from '../utils/risuModuleStore';
import {
  applyPresetSamplingAndContext,
  assemblePresetOrderedMessages,
} from '../utils/risuChatPipeline';
import {
  hasPresetMemoryMacro,
  maybeAutoSummarizeHypaAsync,
  resolveActiveHypaPreset,
  scheduleHypaIdleTask,
  selectHypaMemoryContextAsync,
} from '../utils/hypaMemoryEngine';
import {
  applyRegexScripts,
  parseCharacterFile,
  parseRisuPresetFile,
} from '../utils/fileParsers';
import type { ModelHubLaunchContext } from '../utils/modelHubAndComfy';
import { retrieveLocalContext } from '../utils/localRag';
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
  fitMessagesToContextBudget,
  normalizeUrl,
  resolveLocalExecutionModelLabel,
  runAutonomousLlmChatWithTools,
  sendLocalLlmChat,
  testLocalLlmConnection,
  type AutonomousToolDefinition,
  type LlmChatMessage,
} from '../utils/localBackends';
import {
  readWebpageForAutonomousTool,
  searchWebForAutonomousTool,
} from '../utils/webSearchClient';
import {
  applyPresetSampling,
  buildChatStyleRuleBlocks,
  resolveActivePreset,
} from '../utils/presetUtils';
import {
  clampLtmTurnInterval,
  formatLtmPromptBlock,
  summarizeTurnsWithLtmRouting,
  type LtmTurnInput,
} from '../utils/ltmEngine';
import {
  assembleThreeStageImagePrompt,
  buildScenePromptFromChat,
  composePromptWithLanaPreset,
  extractPromptFromMessageCodeBlock,
  generateStudioImage,
  isDirectImageGenTriggerCommand,
  resolveActiveLanaPrefixPreset,
  type ImageGenerationProgress,
} from '../utils/imageBackends';
import {
  probeImageDimensions,
  saveGalleryImageToIdb,
} from '../utils/imageGalleryIdb';
import {
  persistableImageDataUrlFromUrl,
  revokePcServerObjectUrl,
} from '../utils/pcServerClient';
import {
  buildExtractedMetaFromGalleryItem,
  extractImageMetadata,
  extractImageMetadataFromDataUrl,
} from '../utils/imageMetadataExtractor';
import {
  buildComfyOverridesFromExtractedSpec,
  loadCachedComfyWorkflowSchema,
  parseComfyWorkflowJson,
  type ComfyPcWorkflowSchemaCache,
} from '../utils/modelHubAndComfy';
import { ChatImageAnalysisCard } from './ChatImageAnalysisCard';
import { PresetToggleControlList } from './PresetToggleControlList';
import { MlKitTextAssistBar } from './MlKitAssistWidgets';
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
  composeAgentSystemPrompt,
  formatAgentEngineModeLabel,
  hydrateAgentHubFromIdb,
  loadActiveChatAgentId,
  loadCustomAgents,
  loadCustomSkills,
  resolveEffectiveSettingsForCustomAgent,
  saveActiveChatAgentId,
  subscribeAgentHub,
} from '../utils/agentHubStore';
import { isSyncTombstoned } from '../utils/ronaSyncClient';
import {
  ImageMetaGenerateModal,
  type MetaGenerateSubmission,
} from './ImageMetaGenerateModal';
import { CharacterAvatar, EmotionCharacterAvatar } from './CharacterAvatar';
import { CountUpNumber, MarqueeText } from './MotionPrimitives';
import {
  buildEmotionContinuityLine,
  buildEmotionSystemInstruction,
  extractExplicitEmotionTag,
  getEmotionDefinition,
  parseEmotionAndCleanText,
  resolveExpressionImageForEmotion,
  shouldTriggerEmotionHaptic,
  stripEmotionTagsForStreaming,
} from '../utils/emotionEngine';
import { resolveEmotionVoiceModulation } from '../utils/voiceEmotionProsody';
import {
  abortBackgroundLlm,
  getEffectiveContextSizeForRuntime,
  hasActiveLocalImageSlot,
  isMmprojModelFile,
  preloadActiveLlm,
  registerBackgroundLlmController,
  runWithAuxiliaryRouting,
  runWithImageBackendLifecycle,
  runWithLocalLlmLifecycle,
  scheduleLocalLlmIdleUnload,
  subscribeLiteRtRuntimeInfo,
  subscribeLlamaRuntimeInfo,
  subscribeLocalEngineActivity,
  unloadAllLocalLlm,
  unregisterBackgroundLlmController,
  type LocalEngineActivitySnapshot,
} from '../utils/onDeviceLifecycle';
import {
  applyDynamicTurnContextForKvPrefix,
  isKvPrefixCachedRuntime,
  isOnDeviceLocalRuntime,
  stabilizeStaticPrefixMacros,
} from '../utils/kvPrefixPolicy';
import {
  detectMaxFirstMsgIndex,
  evaluateRisuCbs,
  processRisuDisplayContent,
  type RisuStreamingContext,
} from '../utils/risuRenderer';
import { runRisuTriggers } from '../utils/risuTriggerEngine';
import { parseMultiSelectIndices } from '../utils/risupCodec';
import { isNativeAndroidApp } from '../utils/nativeBridge';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { type RisuCardButtonEvent } from './RisuMessageView';
import {
  createTpsChannel,
  IsolatedChatComposer,
  type IsolatedChatComposerHandle,
  StreamingElapsedBadge,
  StreamingTpsBadge,
} from './ChatPerfPrimitives';
import { CharacterConfigModal } from './CharacterConfigModal';
import { UnifiedGalleryPickerModal } from './UnifiedGalleryPickerModal';
import { RagContextBadge } from './RagContextBadge';
import {
  createStreamingChannel,
  StreamingAssistantBubble,
} from './StreamingAssistantBubble';
import {
  ChatMessageRow,
  type ChatMessageRowActions,
} from './ChatMessageRow';

interface ChatWorkspaceProps {
  characters: CharacterCard[];
  activeCharId: string;
  onSelectChar: (id: string) => void;
  onAddCharacter: (card: CharacterCard) => void;
  onUpdateCharacter: (card: CharacterCard) => void;
  onDeleteCharacter: (id: string) => void;
  presets: RisuPreset[];
  activePresetId: string;
  onSelectPreset: (id: string) => void;
  onAddPreset: (preset: RisuPreset) => void;
  onUpdatePreset: (preset: RisuPreset) => void;
  onDeletePreset: (id: string) => void;
  sessionsByChar: Record<string, ChatSession[]>;
  activeSessionByChar: Record<string, string>;
  onSelectSession: (charId: string, sessionId: string) => void;
  onUpdateSessions: (
    charId: string,
    nextSessions: ChatSession[],
    nextActiveId?: string
  ) => void;
  onPatchSession?: (
    charId: string,
    sessionId: string,
    updater: (session: ChatSession) => ChatSession
  ) => void;
  personas: UserPersona[];
  activePersonaId: string;
  onSelectPersona: (id: string) => void;
  onAddPersona: (persona: UserPersona) => void;
  onUpdatePersona: (persona: UserPersona) => void;
  onDeletePersona: (id: string) => void;
  models: LocalModel[];
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenModelsApp: () => void;
  onOpenSettingsApp: () => void;
  onOpenQuickModelRouting?: () => void;
  onOpenAiCore?: () => void;
  onOpenImageStudio?: () => void;
  onOpenSdStudio?: () => void;
  onOpenFullRisu?: () => void;
  onOpenModelHub?: (ctx: ModelHubLaunchContext) => void;
  ltmMemories?: LtmMemoryNode[];
  ltmSettings?: LtmSettings;
  onAddLtmMemory?: (node: LtmMemoryNode) => void;
  onOpenGroupChat?: () => void;
  onOpenWorkshop?: () => void;
  onOpenAssetStudio?: () => void;
  onOpenLtm?: (sessionId?: string) => void;
  onBack?: () => void;
  worldviews?: GroupWorldview[];
  risuModules?: RisuModule[];
  onUpdateRisuModule?: (mod: RisuModule) => void;
}

function isImageAsset(asset: CharxAsset): boolean {
  return (
    asset.type.toLowerCase().startsWith('image') ||
    asset.dataUrl.startsWith('data:image/')
  );
}

function isAudioAsset(asset: CharxAsset): boolean {
  return (
    asset.type.toLowerCase().startsWith('audio') ||
    asset.dataUrl.startsWith('data:audio/')
  );
}

function nowTimeStamp(): string {
  return new Date().toISOString();
}

function appendDeletedMessageIds(
  existing: Record<string, number> | undefined,
  removedIds: string[],
  nowMs = Date.now()
): Record<string, number> {
  const next: Record<string, number> = { ...existing };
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

function createFreshEmptySession(card: CharacterCard): ChatSession {
  const nowMs = Date.now();
  const rand4 = Math.random().toString(36).slice(2, 6);
  return {
    id: `session-${card.id}-${nowMs}-${rand4}`,
    name: '기본 채팅 #1',
    updatedAt: new Date(1000).toISOString(),
    messages: [
      {
        id: `init-${card.id}-${nowMs}`,
        role: 'assistant',
        content: card.firstMessage,
        createdAt: '시작',
        greetingIndex: 0,
      },
    ],
    authorNote: '',
    authorNoteDepth: 2,
    memorySummary: '',
    firstMessageDisabled: false,
    scriptState: card.risuVars ? { ...card.risuVars } : {},
  };
}

function formatSessionUpdatedAt(raw?: string): string {
  if (!raw) return '';
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return raw;
  if (parsed <= 1000) return '새 대화';
  const d = new Date(parsed);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  characters,
  activeCharId,
  onSelectChar,
  onAddCharacter,
  onUpdateCharacter,
  onDeleteCharacter,
  presets,
  activePresetId,
  onSelectPreset,
  onAddPreset,
  onUpdatePreset,
  onDeletePreset,
  sessionsByChar,
  activeSessionByChar,
  onSelectSession,
  onUpdateSessions,
  onPatchSession,
  personas,
  activePersonaId,
  onSelectPersona,
  onAddPersona,
  onUpdatePersona,
  onDeletePersona,
  models,
  settings,
  onUpdateSettings,
  onOpenModelsApp,
  onOpenSettingsApp,
  onOpenQuickModelRouting,
  onOpenAiCore,
  onOpenImageStudio,
  onOpenSdStudio,
  onOpenFullRisu,
  onOpenModelHub,
  ltmMemories = [],
  ltmSettings,
  onAddLtmMemory,
  onOpenGroupChat,
  onOpenWorkshop,
  onOpenAssetStudio,
  onOpenLtm,
  onBack,
  worldviews = [],
  risuModules = [],
  onUpdateRisuModule,
}) => {
  const turnHypaMemoryRef = useRef<string | undefined>(undefined);
  const activeChar =
    characters.find((c) => c.id === activeCharId) || characters[0];
  const activePreset = resolveActivePreset(presets, activePresetId);
  const activePersona =
    personas.find((p) => p.id === activePersonaId) || personas[0];
  const effectiveUserName =
    activePersona?.name?.trim() || settings.userPersonaName || '사용자';
  const effectiveCharName =
    activeChar?.nickname?.trim() || activeChar?.name || '캐릭터';
  const isNative = isNativeAndroidApp();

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

  const fallbackSessionByCharRef = useRef<Record<string, ChatSession>>({});

  const charSessions: ChatSession[] = useMemo(() => {
    if (!activeChar) return [];
    const list = sessionsByChar[activeChar.id];
    if (list && list.length > 0) return list;
    const cached = fallbackSessionByCharRef.current[activeChar.id];
    const fixedDefaultId = `session-${activeChar.id}-1`;
    if (
      cached &&
      cached.id !== fixedDefaultId &&
      !isSyncTombstoned('chats', `solo:${activeChar.id}:${cached.id}`)
    ) {
      return [cached];
    }
    const fresh = createFreshEmptySession(activeChar);
    fallbackSessionByCharRef.current[activeChar.id] = fresh;
    return [fresh];
  }, [sessionsByChar, activeChar]);

  const activeSession: ChatSession = useMemo(() => {
    if (!activeChar) return charSessions[0];
    const desiredId = activeSessionByChar[activeChar.id];
    return (
      charSessions.find((s) => s.id === desiredId) || charSessions[0]
    );
  }, [charSessions, activeSessionByChar, activeChar]);

  const messages = activeSession?.messages || [];

  const updateActiveSession = (patch: Partial<ChatSession>) => {
    if (!activeChar || !activeSession) return;
    const updated: ChatSession = {
      ...activeSession,
      ...patch,
      updatedAt: nowTimeStamp(),
    };
    const exists = (sessionsByChar[activeChar.id] || []).some(
      (s) => s.id === activeSession.id
    );
    const nextList = exists
      ? charSessions.map((s) => (s.id === activeSession.id ? updated : s))
      : [updated];
    onUpdateSessions(activeChar.id, nextList, updated.id);
  };

  const patchTargetSession = (
    charId: string,
    sessionId: string,
    updater: (session: ChatSession) => ChatSession
  ) => {
    if (onPatchSession) {
      onPatchSession(charId, sessionId, updater);
      return;
    }
    const list = sessionsByChar[charId] || [];
    const nextList = list.map((s) => (s.id === sessionId ? updater(s) : s));
    onUpdateSessions(charId, nextList);
  };

  const updateMessagesInActiveSession = (
    nextMsgs: ChatMessage[],
    scriptStatePatch?: Record<string, string>,
    extraSessionPatch?: Partial<ChatSession>
  ) => {
    updateActiveSession({
      ...extraSessionPatch,
      messages: nextMsgs,
      ...(scriptStatePatch
        ? {
            scriptState: {
              ...activeSession?.scriptState,
              ...scriptStatePatch,
            },
          }
        : {}),
    });
  };

  const [inputText, setInputText] = useState('');
  const [quickChatSummary, setQuickChatSummary] = useState<string | null>(null);
  const [quickImageDescription, setQuickImageDescription] = useState<string | null>(null);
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
  const [debouncedInputText, setDebouncedInputText] = useState('');
  useEffect(() => {
    if (!inputText) {
      setDebouncedInputText('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedInputText(inputText), 250);
    return () => window.clearTimeout(timer);
  }, [inputText]);

  const [liteRtRuntimeVersion, setLiteRtRuntimeVersion] = useState(0);
  useEffect(() => {
    const unsubLiteRt = subscribeLiteRtRuntimeInfo(() => {
      setLiteRtRuntimeVersion((v) => v + 1);
    });
    const unsubLlama = subscribeLlamaRuntimeInfo(() => {
      setLiteRtRuntimeVersion((v) => v + 1);
    });
    const onPcServerCtxUpdated = () => {
      setLiteRtRuntimeVersion((v) => v + 1);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener(PC_SERVER_CTX_UPDATED_EVENT, onPcServerCtxUpdated);
    }
    return () => {
      unsubLiteRt();
      unsubLlama();
      if (typeof window !== 'undefined') {
        window.removeEventListener(PC_SERVER_CTX_UPDATED_EVENT, onPcServerCtxUpdated);
      }
    };
  }, []);

  useEffect(() => {
    if (!isPcServerLlm(settings) || !hasPcServerConfigured(settings)) return;
    void syncPcServerCtxHints(settings, { llmModelId: settings.pcServerLlmModelId }).catch(
      () => undefined
    );
  }, [
    settings.pcServerLlmActive,
    settings.pcServerBaseUrl,
    settings.pcServerAccessToken,
    settings.pcServerLlmModelId,
  ]);

  const [isSending, setIsSending] = useState(false);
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
  const [isSummarizing, setIsSummarizing] = useState(false);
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
  const sessionKvAnchorRef = useRef<{ sessionId: string; date: string; time: string }>({
    sessionId: '',
    date: new Date().toISOString().slice(0, 10),
    time: new Date().toTimeString().slice(0, 5),
  });
  if (sessionKvAnchorRef.current.sessionId !== (activeSession?.id || '')) {
    const now = new Date();
    sessionKvAnchorRef.current = {
      sessionId: activeSession?.id || '',
      date: now.toISOString().slice(0, 10),
      time: now.toTimeString().slice(0, 5),
    };
  }

  useEffect(() => {
    if (!isSending) {
      tpsChannelRef.current?.set(null);
      lastTpsUpdateAtRef.current = 0;
    }
  }, [isSending]);
  const [chatError, setChatError] = useState<string | null>(null);
  const [charDrawerOpen, setCharDrawerOpen] = useState(false);
  const [sessionsModalOpen, setSessionsModalOpen] = useState(false);
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [personaModalOpen, setPersonaModalOpen] = useState(false);
  const [editingPersonaId, setEditingPersonaId] = useState<string | null>(null);
  const [personaFormName, setPersonaFormName] = useState('');
  const [personaFormMemo, setPersonaFormMemo] = useState('');
  const [personaFormDesc, setPersonaFormDesc] = useState('');
  const [startingLocalLlm, setStartingLocalLlm] = useState(false);
  const [presetTab, setPresetTab] = useState<
    'toggles' | 'module' | 'regex' | 'compiled'
  >('toggles');
  const [presetFilter, setPresetFilter] = useState('');
  const [charConfigOpen, setCharConfigOpen] = useState(false);
  const [assetsModalOpen, setAssetsModalOpen] = useState(false);
  const [assetSearch, setAssetSearch] = useState('');
  const [previewAsset, setPreviewAsset] = useState<CharxAsset | null>(null);
  const [charxEnabled, setCharxEnabled] = useState(true);
  const startedTriggerSessionsRef = useRef<Set<string>>(new Set());
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [llmStatusMsg, setLlmStatusMsg] = useState<string | null>(null);
  const [engineActivitySnap, setEngineActivitySnap] = useState<LocalEngineActivitySnapshot>({
    busy: false,
    kind: 'idle',
    label: '',
    activeLlmRequests: 0,
    activeImageRequests: 0,
    backgroundLlmCount: 0,
  });

  useEffect(() => {
    return subscribeLocalEngineActivity(setEngineActivitySnap);
  }, []);

  // Chat Scene Image Generation ("현재 대화 이미지 생성")
  const [generatingSceneMsgId, setGeneratingSceneMsgId] = useState<string | null>(null);
  const [sceneGenStatus, setSceneGenStatus] = useState<string | null>(null);
  const [sceneProgress, setSceneProgress] = useState<ImageGenerationProgress | null>(null);
  const [sceneGenDims, setSceneGenDims] = useState<{ width: number; height: number } | null>(null);
  const [sceneToolMenuOpen, setSceneToolMenuOpen] = useState(false);
  const [previewChatImage, setPreviewChatImage] = useState<{
    msgId: string;
    dataUrl: string;
    prompt?: string;
  } | null>(null);
  const [pendingChatImage, setPendingChatImage] = useState<string | null>(null);
  const [pendingChatImageMeta, setPendingChatImageMeta] = useState<ExtractedImageMeta | null>(
    null
  );
  const [pendingChatVisionAnalysis, setPendingChatVisionAnalysis] =
    useState<VisionReversePromptResult | null>(null);
  const [metaGenerateModalState, setMetaGenerateModalState] = useState<{
    meta: ExtractedImageMeta;
    imageDataUrl: string;
  } | null>(null);
  const [applyToCharModalState, setApplyToCharModalState] = useState<{
    positivePrompt: string;
    meta?: ExtractedImageMeta;
  } | null>(null);
  const [applyAppearanceMode, setApplyAppearanceMode] = useState<'replace' | 'append' | 'skip'>(
    'replace'
  );
  const [applyAddOutfit, setApplyAddOutfit] = useState(false);
  const [applyOutfitName, setApplyOutfitName] = useState('참조 이미지 스타일');
  const [applyComfyModelsLoras, setApplyComfyModelsLoras] = useState(true);
  const [comfySchemaCache, setComfySchemaCache] = useState<ComfyPcWorkflowSchemaCache | null>(
    () => loadCachedComfyWorkflowSchema(normalizeUrl(settings.comfyBaseUrl || 'http://127.0.0.1:8188'))
  );
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);

  useEffect(() => {
    setComfySchemaCache(
      loadCachedComfyWorkflowSchema(normalizeUrl(settings.comfyBaseUrl || 'http://127.0.0.1:8188'))
    );
  }, [settings.comfyBaseUrl]);
  const [chatGalleryPickerOpen, setChatGalleryPickerOpen] = useState(false);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const sceneAbortRef = useRef<AbortController | null>(null);
  const sceneToolMenuRef = useRef<HTMLDivElement | null>(null);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);

  // Inline message editor state
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgDraft, setEditingMsgDraft] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  // Expanded Emotion Expression Engine state (live stream emotion, typing breath, haptic guard, inspector)
  const [liveStreamEmotion, setLiveStreamEmotion] = useState<ChatEmotionState | null>(null);
  const [typingBreathActive, setTypingBreathActive] = useState(false);
  const [emotionInspectorOpen, setEmotionInspectorOpen] = useState(false);
  const typingBreathTimerRef = useRef<number | null>(null);
  const lastStreamEllipsisCountRef = useRef<number>(0);
  const lastStreamEmotionRef = useRef<ChatEmotionState | null>(null);
  const lastHapticEmotionRef = useRef<ChatEmotionState | null>(null);
  const [pendingDeleteMsgId, setPendingDeleteMsgId] = useState<string | null>(null);
  useOverlayBackHandler(Boolean(pendingDeleteMsgId), () => setPendingDeleteMsgId(null));
  useOverlayBackHandler(emotionInspectorOpen, () => setEmotionInspectorOpen(false));

  const clearTypingBreathTimer = useCallback(() => {
    if (typingBreathTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(typingBreathTimerRef.current);
      typingBreathTimerRef.current = null;
    }
    setTypingBreathActive(false);
  }, []);

  const triggerTypingBreathPulse = useCallback(() => {
    if (typeof window === 'undefined') return;
    setTypingBreathActive(true);
    if (typingBreathTimerRef.current !== null) {
      window.clearTimeout(typingBreathTimerRef.current);
    }
    typingBreathTimerRef.current = window.setTimeout(() => {
      typingBreathTimerRef.current = null;
      setTypingBreathActive(false);
    }, 240);
  }, []);

  const triggerEmotionHapticIfNeeded = useCallback(
    (nextEmotion: ChatEmotionState | null | undefined) => {
      if (!nextEmotion) return;
      const pattern = shouldTriggerEmotionHaptic(
        lastHapticEmotionRef.current,
        nextEmotion,
        settings.hapticsEnabled !== false
      );
      lastHapticEmotionRef.current = nextEmotion;
      if (pattern && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(pattern);
        } catch {
          // Ignore unsupported vibration permission
        }
      }
    },
    [settings.hapticsEnabled]
  );

  useEffect(() => {
    setLiveStreamEmotion(null);
    lastStreamEmotionRef.current = null;
    lastStreamEllipsisCountRef.current = 0;
    lastHapticEmotionRef.current = null;
    clearTypingBreathTimer();
  }, [activeCharId, activeSessionByChar[activeCharId], clearTypingBreathTimer]);

  useEffect(() => {
    return () => {
      if (typingBreathTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(typingBreathTimerRef.current);
      }
    };
  }, []);

  // Custom Agents & Skills Hub integration
  const [customAgents, setCustomAgents] = useState<KoraCustomAgent[]>(() => loadCustomAgents());
  const [customSkills, setCustomSkills] = useState<KoraCustomSkill[]>(() => loadCustomSkills());
  const [activeChatAgentId, setActiveChatAgentId] = useState<string>(() =>
    loadActiveChatAgentId()
  );

  useEffect(() => {
    void hydrateAgentHubFromIdb().then(({ agents, skills }) => {
      setCustomAgents(agents);
      setCustomSkills(skills);
      setActiveChatAgentId(loadActiveChatAgentId());
    });
    return subscribeAgentHub(() => {
      setCustomAgents(loadCustomAgents());
      setCustomSkills(loadCustomSkills());
      setActiveChatAgentId(loadActiveChatAgentId());
    });
  }, []);

  const activeCustomAgent = useMemo(
    () => customAgents.find((a) => a.id === activeChatAgentId) || null,
    [customAgents, activeChatAgentId]
  );

  const handleSelectChatAgent = (agentId: string) => {
    setActiveChatAgentId(agentId);
    saveActiveChatAgentId(agentId);
  };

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

  const latestSettingsRef = useRef(settings);
  latestSettingsRef.current = settings;

  // Abort in-flight completions, scene generation, and summarization on unmount
  useEffect(() => {
    return () => {
      generationRunIdRef.current += 1;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      summarizeAbortRef.current?.abort();
      summarizeAbortRef.current = null;
      sceneAbortRef.current?.abort();
      resetStreamingTtsQueue();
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

  // Register overlays on LIFO Android Back stack (deeper modals close before parent modals!)
  useOverlayBackHandler(charDrawerOpen, () => setCharDrawerOpen(false));
  useOverlayBackHandler(modelSheetOpen, () => setModelSheetOpen(false));
  useOverlayBackHandler(toolsMenuOpen, () => setToolsMenuOpen(false));
  useOverlayBackHandler(sessionsModalOpen, () => setSessionsModalOpen(false));
  useOverlayBackHandler(presetModalOpen, () => setPresetModalOpen(false));
  useOverlayBackHandler(personaModalOpen, () => {
    if (editingPersonaId) setEditingPersonaId(null);
    else setPersonaModalOpen(false);
  });
  useOverlayBackHandler(assetsModalOpen, () => setAssetsModalOpen(false));
  useOverlayBackHandler(attachMenuOpen, () => setAttachMenuOpen(false));
  useOverlayBackHandler(Boolean(previewAsset), () => setPreviewAsset(null));
  useOverlayBackHandler(Boolean(previewChatImage), () => setPreviewChatImage(null));
  useOverlayBackHandler(Boolean(metaGenerateModalState), () => setMetaGenerateModalState(null));
  useOverlayBackHandler(Boolean(applyToCharModalState), () => setApplyToCharModalState(null));
  useOverlayBackHandler(Boolean(editingMsgId), () => {
    setEditingMsgId(null);
    setEditingMsgDraft('');
  });

  const sendingLockRef = useRef(false);
  const latestModelsRef = useRef(models);
  latestModelsRef.current = models;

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
  const abortControllerRef = useRef<AbortController | null>(null);
  const summarizeAbortRef = useRef<AbortController | null>(null);
  const generationRunIdRef = useRef(0);
  const messageFeedRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const streamingContentRef = useRef('');
  const streamingThinkingRef = useRef('');
  const pendingHistoryRef = useRef<ChatMessage[] | null>(null);
  const pendingAppendRef = useRef(false);
  const pendingTargetRef = useRef<{ charId: string; sessionId: string } | null>(null);
  const pendingModelLabelRef = useRef<string>('');

  // Abort in-flight generation when switching character or session so output never leaks across chats
  useEffect(() => {
    if (abortControllerRef.current) {
      generationRunIdRef.current += 1;
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    if (summarizeAbortRef.current) {
      summarizeAbortRef.current.abort();
      summarizeAbortRef.current = null;
    }
    resetStreamingTtsQueue();
    pendingHistoryRef.current = null;
    pendingAppendRef.current = false;
    pendingTargetRef.current = null;
    pendingModelLabelRef.current = '';
    streamingContentRef.current = '';
    streamingThinkingRef.current = '';
    lastStreamEmotionRef.current = null;
    lastStreamEllipsisCountRef.current = 0;
    setLiveStreamEmotion(null);
    clearTypingBreathTimer();
    sendingLockRef.current = false;
    setIsSending(false);
    setLlmStatusMsg(null);
    streamChannelRef.current?.reset();
    setStreamPhase('preparing');
    tpsChannelRef.current?.set(null);
    lastTpsUpdateAtRef.current = 0;
  }, [activeCharId, activeSession?.id]);
  const charFileInputRef = useRef<HTMLInputElement>(null);
  const presetFileInputRef = useRef<HTMLInputElement>(null);
  const charxFileInputRef = useRef<HTMLInputElement>(null);
  const chatImageInputRef = useRef<HTMLInputElement>(null);

  const handleStreamingContentTick = () => {
    if (settings.autoScrollOnStream === false || !shouldAutoScrollRef.current) return;
    const el = messageFeedRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  };

  useEffect(() => {
    if (settings.autoScrollOnStream === false) return;
    if (!shouldAutoScrollRef.current) return;
    const el = messageFeedRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, isSending, settings.autoScrollOnStream]);

  const activeRisuModules = useMemo(
    () => resolveActiveRisuModules(risuModules, activeChar, activeSession),
    [risuModules, activeChar, activeSession]
  );

  const risuModBundle = useMemo(
    () => compileActiveModulesBundle(activeRisuModules),
    [activeRisuModules]
  );

  const allRegexScripts = useMemo(() => {
    const presetRx = activePreset?.regexScripts || [];
    const charRx = charxEnabled ? activeChar?.regexScripts || [] : [];
    const modRx = risuModBundle.regexScripts || [];
    return [...presetRx, ...charRx, ...modRx];
  }, [activePreset, activeChar, charxEnabled, risuModBundle.regexScripts]);

  const allTriggerScripts = useMemo(() => {
    const charTriggers = charxEnabled ? activeChar?.triggerscripts || [] : [];
    const modTriggers = risuModBundle.triggerscripts || [];
    return [...charTriggers, ...modTriggers];
  }, [activeChar, charxEnabled, risuModBundle.triggerscripts]);

  const effectiveAllowCardScripts = Boolean(
    activeSession?.allowCardScripts ?? activeChar?.allowCardScripts ?? false
  );

  const mergedToggleValues = useMemo(() => {
    const map: Record<string, string> = {};
    if (activePreset?.toggleValues) {
      Object.assign(map, activePreset.toggleValues);
    }
    for (const t of activePreset?.toggles || []) {
      if (t.kind === 'divider' || t.kind === 'group' || t.kind === 'caption') continue;
      if (t.kind === 'select' || t.kind === 'text' || t.kind === 'number') {
        map[t.key] = t.value ?? '0';
      } else {
        map[t.key] = t.enabled ? '1' : '0';
      }
    }
    if (charxEnabled && activeChar) {
      if (activeChar.moduleToggleValues) {
        Object.assign(map, activeChar.moduleToggleValues);
      }
      for (const mt of activeChar.moduleToggles || []) {
        if (mt.kind === 'divider' || mt.kind === 'group' || mt.kind === 'caption') continue;
        if (mt.kind === 'select' || mt.kind === 'text' || mt.kind === 'number') {
          map[mt.key] = mt.value ?? '0';
        } else {
          map[mt.key] = mt.enabled ? '1' : '0';
        }
      }
    }
    Object.assign(map, risuModBundle.toggleValues);
    for (const [k, v] of Object.entries({ ...map })) {
      if (!k.startsWith('toggle_')) map[`toggle_${k}`] = v;
    }
    return map;
  }, [activePreset, activeChar, charxEnabled, risuModBundle.toggleValues]);

  const firstMsgGreetingIdx = messages[0]?.greetingIndex ?? 0;

  const soloRisuStreamingCtx = useMemo<RisuStreamingContext | undefined>(() => {
    if (!activeChar) return undefined;
    return {
      charName: effectiveCharName,
      userName: effectiveUserName,
      card: activeChar,
      regexScripts: allRegexScripts,
      toggleValues: mergedToggleValues,
      scriptState: activeSession?.scriptState,
      activeModuleNames: risuModBundle.enabledModuleNames,
      personaDesc: activePersona?.description,
      authorNote: activeSession?.authorNote,
      extraAssets: risuModBundle.assets,
    };
  }, [
    activeChar,
    effectiveCharName,
    effectiveUserName,
    allRegexScripts,
    mergedToggleValues,
    activeSession?.scriptState,
    risuModBundle.enabledModuleNames,
    risuModBundle.assets,
    activePersona?.description,
    activeSession?.authorNote,
  ]);

  const processedMessages = useMemo(() => {
    let prevMsgText = '';
    let prevCharText = '';
    let prevUserText = '';
    return messages.map((msg, idx) => {
      const isUser = msg.role === 'user';
      const cleanContent = isUser
        ? msg.content
        : extractThinkingAndContent(msg.content).content;
      const res = processRisuDisplayContent(
        cleanContent,
        activeChar,
        allRegexScripts,
        effectiveUserName,
        {
          messageIndex: idx,
          lastMessageId: Math.max(0, messages.length - 1),
          firstMsgIndex: idx === 0 ? (msg.greetingIndex ?? 0) : firstMsgGreetingIdx,
          role: isUser ? 'user' : 'char',
          charxEnabled,
          toggleValues: mergedToggleValues,
          scriptState: activeSession?.scriptState,
          personaDesc: activePersona?.description,
          authorNote: activeSession?.authorNote,
          lastMessageText: prevMsgText,
          prevCharChat: prevCharText,
          prevUserChat: prevUserText,
          extraBackgroundHtml: risuModBundle.backgroundHTML,
          extraAssets: risuModBundle.assets,
          activeModuleNames: risuModBundle.enabledModuleNames,
          allowCardScripts: effectiveAllowCardScripts,
        }
      );
      prevMsgText = cleanContent;
      if (isUser) {
        prevUserText = cleanContent;
      } else if (msg.role === 'assistant') {
        prevCharText = cleanContent;
      }
      return res;
    });
  }, [
    messages,
    activeChar,
    allRegexScripts,
    effectiveUserName,
    firstMsgGreetingIdx,
    charxEnabled,
    mergedToggleValues,
    activeSession?.scriptState,
    activePersona?.description,
    activeSession?.authorNote,
    risuModBundle.backgroundHTML,
    risuModBundle.assets,
    risuModBundle.enabledModuleNames,
    effectiveAllowCardScripts,
  ]);

  // Run RisuAI `start` lifecycle triggers once when opening a fresh untouched session
  useEffect(() => {
    if (!activeChar || !activeSession) return;
    if (allTriggerScripts.length === 0) return;
    if (startedTriggerSessionsRef.current.has(activeSession.id)) return;
    if (activeSession.messages.length > 1) {
      startedTriggerSessionsRef.current.add(activeSession.id);
      return;
    }
    startedTriggerSessionsRef.current.add(activeSession.id);
    const startRes = runRisuTriggers({
      mode: 'start',
      triggers: allTriggerScripts,
      messages: activeSession.messages,
      vars: {
        ...activeChar.risuVars,
        ...activeSession.scriptState,
        ...mergedToggleValues,
      },
      charName: effectiveCharName,
      userName: effectiveUserName,
      card: activeChar,
      assets: [...(activeChar.assets || []), ...risuModBundle.assets],
      activeModuleNames: risuModBundle.enabledModuleNames,
      personaDesc: activePersona?.description,
      authorNote: activeSession.authorNote,
    });
    if (Object.keys(startRes.mutatedVars).length > 0 || startRes.messagesMutated) {
      patchTargetSession(activeChar.id, activeSession.id, (sess) => ({
        ...sess,
        ...(startRes.messagesMutated ? { messages: startRes.messages as ChatMessage[] } : {}),
        ...(Object.keys(startRes.mutatedVars).length > 0
          ? { scriptState: { ...sess.scriptState, ...startRes.mutatedVars } }
          : {}),
      }));
    }
    if (startRes.alerts.length > 0) {
      setImportNotice(startRes.alerts.map((a) => a.message).join(' · '));
      setTimeout(() => setImportNotice(null), 4000);
    }
  }, [activeChar?.id, activeSession?.id, allTriggerScripts.length]);

  const linkedWorldview = useMemo(
    () =>
      activeChar?.worldviewId
        ? worldviews.find((w) => w.id === activeChar.worldviewId) || null
        : null,
    [activeChar?.worldviewId, worldviews]
  );

  const ltmById = useMemo(
    () => new Map(ltmMemories.map((m) => [m.id, m])),
    [ltmMemories]
  );

  const [lastTurnRagResult, setLastTurnRagResult] = useState<UnifiedRagResult | null>(
    null
  );

  useEffect(() => {
    setLastTurnRagResult(null);
  }, [activeChar?.id, activeSession?.id]);

  const effectiveMaxHistoryTurns = settings.contextMaxHistoryMessages ?? 20;

  const resolveEffectiveSoloSettings = () =>
    isPcServerLlm(settings) ? buildServerLlmSettings(settings) : settings;

  const buildSoloUnifiedRagOptions = (
    historySource: ChatMessage[],
    queryText: string,
    silentPreview: boolean,
    signal?: AbortSignal
  ) => {
    if (!activeChar) return null;
    const effectiveSettings = resolveEffectiveSoloSettings();
    syncUnifiedRagIndex(characters, worldviews, ltmMemories, {
      settings: effectiveSettings,
    });
    const activeTurns = historySource.filter(
      (m, idx) => !m.disabled && !(activeSession?.firstMessageDisabled && idx === 0)
    );
    const effectiveRuntimeCtx = getEffectiveContextSizeForRuntime(effectiveSettings);
    const isTightLocalCtx =
      (effectiveSettings.activeLlmRuntime === 'litert_native' ||
        effectiveSettings.activeLlmRuntime === 'llama_native' ||
        effectiveSettings.activeLlmRuntime === 'aicore') &&
      effectiveRuntimeCtx <= 4096;
    const baseLoreSettings = activeChar.loreSettings || linkedWorldview?.loreSettings;
    const effectiveLoreSettings =
      isTightLocalCtx && baseLoreSettings
        ? {
            ...baseLoreSettings,
            tokenBudget: Math.min(baseLoreSettings.tokenBudget ?? 1500, 450),
          }
        : baseLoreSettings;
    const rawMaxLtm = ltmSettings?.enabled ? ltmSettings.maxInjectedMemories : 0;
    const hasKnowledgeDocs = getUnifiedRagEngine().getStats().knowledgeDocChunks > 0;
    return {
      caller: 'chat:solo',
      mode: 'solo' as const,
      query: queryText,
      recentTurns: activeTurns.map((m) => m.content),
      keywords: [activeChar.name, ...(activeChar.tags || [])].filter(Boolean),
      activeCharacterId: activeChar.id,
      worldviewId: linkedWorldview?.id,
      sessionId: activeSession?.id,
      excludeSelfProfileCharId: activeChar.id,
      ltmEnabled: Boolean(ltmSettings?.enabled),
      includeCharToCharInSolo: ltmSettings?.includeCharToCharInSolo ?? true,
      maxLtmHits: isTightLocalCtx ? Math.min(rawMaxLtm, 2) : rawMaxLtm,
      activeTurnCount: activeTurns.filter((m) => m.role !== 'system').length,
      sentHistoryWindow: isTightLocalCtx
        ? Math.min(effectiveMaxHistoryTurns, 8)
        : effectiveMaxHistoryTurns,
      settings: effectiveSettings,
      loreSettings: effectiveLoreSettings,
      includeLore: charxEnabled,
      includeLtm: Boolean(ltmSettings?.enabled),
      includeKnowledgeDocs: true,
      enabled: charxEnabled || Boolean(ltmSettings?.enabled) || hasKnowledgeDocs,
      silentPreview,
      signal,
    };
  };

  const runSoloUnifiedRag = (
    historySource: ChatMessage[],
    queryText: string,
    silentPreview: boolean
  ): UnifiedRagResult | null => {
    const opts = buildSoloUnifiedRagOptions(historySource, queryText, silentPreview);
    if (!opts) return null;
    return getUnifiedRagEngine().search(opts);
  };

  const runSoloUnifiedRagAsync = async (
    historySource: ChatMessage[],
    queryText: string,
    silentPreview: boolean,
    signal?: AbortSignal
  ): Promise<UnifiedRagResult | null> => {
    const opts = buildSoloUnifiedRagOptions(historySource, queryText, silentPreview, signal);
    if (!opts) return null;
    return getUnifiedRagEngine().searchAsync(opts);
  };

  const unifiedRagResult = useMemo(
    () => runSoloUnifiedRag(messages, debouncedInputText, true),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      characters,
      worldviews,
      ltmMemories,
      activeChar,
      linkedWorldview?.id,
      activeSession?.id,
      activeSession?.firstMessageDisabled,
      charxEnabled,
      debouncedInputText,
      messages,
      ltmSettings,
      effectiveMaxHistoryTurns,
      settings.activeLlmRuntime,
      settings.pcServerLlmActive,
      settings.pcServerBaseUrl,
      settings.pcServerLlmModelId,
      settings.contextSize,
      settings.liteRtContextSize,
      liteRtRuntimeVersion,
    ]
  );

  const totalGreetingsCount = useMemo(() => {
    if (!activeChar) return 1;
    const explicitCount = 1 + activeChar.alternateGreetings.length;
    const cbsFirstMsgCount = detectMaxFirstMsgIndex(activeChar.firstMessage);
    return Math.max(explicitCount, cbsFirstMsgCount);
  }, [activeChar]);

  const ltmSummarizedCountRef = useRef<Record<string, number>>({});
  const ltmBusyRef = useRef(false);
  const [ltmSummarizing, setLtmSummarizing] = useState(false);

  const ltmCountForChar = useMemo(() => {
    if (!activeChar) return 0;
    return ltmMemories.filter((m) =>
      m.participants.some((p) => p.id === activeChar.id)
    ).length;
  }, [activeChar, ltmMemories]);

  const compilePromptBundleForHistory = (
    historySource: ChatMessage[],
    queryText: string,
    explicitUnifiedRag?: UnifiedRagResult | null
  ): { staticSystemPrompt: string; dynamicTurnContext: string } => {
    if (!activeChar) {
      return { staticSystemPrompt: '', dynamicTurnContext: '' };
    }
    const cbsVars: Record<string, string> = {
      ...activeChar.risuVars,
      ...activeSession?.scriptState,
      ...mergedToggleValues,
    };

    const effectiveGlobalNote =
      activeChar.replaceGlobalNote?.trim() ||
      activePreset?.postHistory ||
      '';

    const greetingIdxForHistory = historySource[0]?.greetingIndex ?? firstMsgGreetingIdx;
    const effectiveSettings = resolveEffectiveSoloSettings();
    const effectiveRuntimeCtx = getEffectiveContextSizeForRuntime(effectiveSettings);
    const activeCbsModelName = isPcServerLlm(settings)
      ? activeModelChipLabel
      : settings.activeLlmRuntime === 'aicore'
        ? 'Gemini Nano (AICore)'
        : settings.activeLlmRuntime === 'llama_native' ||
            settings.activeLlmRuntime === 'litert_native'
          ? activeModelChipLabel !== '모델 선택'
            ? activeModelChipLabel
            : settings.llmModelName
          : settings.llmModelName;
    const isLocalRuntime = isOnDeviceLocalRuntime(settings);
    const isKvCachedRuntime = isKvPrefixCachedRuntime(settings);

    const stabilizeStaticMacros = (raw: string): string =>
      stabilizeStaticPrefixMacros(raw, sessionKvAnchorRef.current, isKvCachedRuntime);

    const presetUsesMemoryMacro = hasPresetMemoryMacro(
      activePreset?.promptBlocks,
      activePreset?.systemTemplate
    );
    const activeHypaText = turnHypaMemoryRef.current;

    const evalPromptCbs = (raw: string, forStaticPrefix = false) =>
      evaluateRisuCbs(forStaticPrefix ? stabilizeStaticMacros(raw) : raw, {
        charName: effectiveCharName,
        userName: effectiveUserName,
        assets: [...(activeChar.assets || []), ...risuModBundle.assets],
        vars: cbsVars,
        messageIndex: forStaticPrefix && isKvCachedRuntime ? 0 : Math.max(0, historySource.length - 1),
        lastMessageId: forStaticPrefix && isKvCachedRuntime ? 0 : Math.max(0, historySource.length - 1),
        firstMsgIndex: greetingIdxForHistory,
        role: 'system',
        card: activeChar,
        personaDesc: activePersona?.description || '',
        authorNote: activeSession?.authorNote || '',
        globalNote: effectiveGlobalNote,
        modelName: activeCbsModelName,
        maxContext: effectiveRuntimeCtx,
        activeModuleNames: risuModBundle.enabledModuleNames,
        ...(activeHypaText !== undefined ? { hypaMemoryText: activeHypaText } : {}),
      }).trim();

    const activeRawBlockText = (activePreset?.promptBlocks || [])
      .filter((b) => b.enabled && b.content.trim())
      .map((b) => b.content)
      .join('\n');

    const evaluatedBlocks = (activePreset?.promptBlocks || [])
      .filter((b) => b.enabled && b.content.trim())
      .map((b) => evalPromptCbs(b.content, true))
      .filter(Boolean);

    const activeToggles = (activePreset?.toggles || [])
      .filter((t) => t.kind !== 'divider' && t.kind !== 'group' && t.kind !== 'caption')
      .filter((t) => !(evaluatedBlocks.length > 0 && t.promptBlockId))
      .filter((t) => {
        if (t.kind === 'select') return Boolean(t.value && t.value !== '0');
        if (t.kind === 'text' || t.kind === 'number') return Boolean((t.value || '').trim());
        return t.enabled;
      })
      .map((t) => {
        if (t.kind === 'select' && t.options) {
          const picked = parseMultiSelectIndices(t.value || '0', t.options.length)
            .map((idxStr) => t.options?.[Number(idxStr)] || idxStr)
            .join(', ');
          return `- [${t.label}] ${picked}`;
        }
        if (t.kind === 'text' || t.kind === 'number') {
          return `- [${t.label}] ${t.value || ''}`;
        }
        return `- [${t.label}] ${t.promptSnippet}`;
      })
      .join('\n');

    const resolvedUnified =
      explicitUnifiedRag !== undefined
        ? explicitUnifiedRag
        : runSoloUnifiedRag(historySource, queryText, true);

    const fallbackOlderMemories =
      charxEnabled && !ltmSettings?.enabled
        ? retrieveLocalContext(
            queryText,
            [],
            historySource,
            activeChar.loreSettings,
            3,
            { firstMessageDisabled: activeSession?.firstMessageDisabled }
          )
        : [];

    const formatLoreHit = (h: NonNullable<UnifiedRagResult['loreHits']>[number]) => {
      const tag =
        h.chunk.sourceType === 'world_overview' || h.chunk.sourceType === 'world_lore'
          ? `세계관:${h.chunk.worldviewName || '공유'}`
          : h.tier === 3 && h.hopFromTitle
            ? `연관:${h.hopFromTitle}→${h.chunk.title}`
            : '로어북';
      return `[${tag}: ${h.chunk.title}]\n${evalPromptCbs(h.chunk.content)}`;
    };

    const allUnifiedLoreHits = resolvedUnified?.loreHits || [];
    const staticLoreParts = allUnifiedLoreHits
      .filter((h) => Boolean(h.chunk.alwaysInclude))
      .map(formatLoreHit);
    const dynamicLoreParts = [
      ...allUnifiedLoreHits
        .filter((h) => !h.chunk.alwaysInclude)
        .map(formatLoreHit),
      ...fallbackOlderMemories.map(
        (h) => `[장기기억: ${h.title}]\n${evalPromptCbs(h.content)}`
      ),
    ];
    const staticLoreSection = staticLoreParts.join('\n\n');
    const dynamicLoreSection = dynamicLoreParts.join('\n\n');

    const resolvedLtmNodes = (resolvedUnified?.ltmHits || [])
      .map((h) => (h.chunk.ltmNodeId ? ltmById.get(h.chunk.ltmNodeId) : undefined))
      .filter((n): n is LtmMemoryNode => Boolean(n))
      .sort((a, b) => a.turnRange[0] - b.turnRange[0] || a.turnRange[1] - b.turnRange[1]);
    const ltmPromptBlock = presetUsesMemoryMacro
      ? ''
      : activeHypaText || formatLtmPromptBlock(resolvedLtmNodes);
    const activeModuleLoreSection = matchModuleLorebookEntries(
      risuModBundle.lorebook,
      [...historySource.slice(-6).map((m) => m.content), queryText],
      {
        scanDepth: activeChar.loreSettings?.scanDepth ?? 6,
        tokenBudget: activeChar.loreSettings?.tokenBudget ?? 1500,
      }
    )
      .map((l) => `[모듈 로어북: ${l.name}]\n${evalPromptCbs(l.content)}`)
      .join('\n\n');

    const personaDesc = activePersona?.description?.trim()
      ? evalPromptCbs(activePersona.description, true)
      : '';
    const personaBlock = `[사용자 페르소나]\n이름: ${effectiveUserName}${
      personaDesc ? `\n${personaDesc}` : ''
    }`;

    const sysTemplateEvaluated = evalPromptCbs(activePreset?.systemTemplate || '', true);
    const blocksJoined = evaluatedBlocks.join('\n\n');
    const presetMainBlock =
      evaluatedBlocks.length > 0
        ? sysTemplateEvaluated &&
          !blocksJoined.includes(sysTemplateEvaluated) &&
          !(activePreset?.promptBlocks || []).some(
            (b) => b.content.trim() === (activePreset?.systemTemplate || '').trim()
          )
          ? `${sysTemplateEvaluated}\n\n${blocksJoined}`
          : blocksJoined
        : sysTemplateEvaluated;

    const blocksIncludePersona = /\{\{(persona|userpersona)\}\}/i.test(activeRawBlockText);
    const blocksIncludeDescription = /\{\{description\}\}/i.test(activeRawBlockText);
    const blocksIncludeGlobalNote = /\{\{(globalnote|jailbreak)\}\}/i.test(activeRawBlockText);

    const memorySummaryBlock = activeSession?.memorySummary?.trim()
      ? `[장기기억 · 이전 대화 요약]\n${evalPromptCbs(activeSession.memorySummary)}`
      : '';

    // Keep static character/preset/always-active lore prefix intact so llama.cpp (cache_prompt:true)
    // and LiteRT-LM (cached conversation) reuse KV cache across turns without full re-prefill.
    const staticBlocks = [
      presetMainBlock,
      evalPromptCbs(activeChar.systemPrompt, true),
      blocksIncludePersona ? '' : personaBlock,
      `[캐릭터 이름] ${effectiveCharName}`,
      activeChar.description && !blocksIncludeDescription
        ? `[캐릭터 설명]\n${evalPromptCbs(activeChar.description, true)}`
        : '',
      activeChar.additionalText?.trim()
        ? `[추가 캐릭터 정보]\n${evalPromptCbs(activeChar.additionalText, true)}`
        : '',
      activeChar.personality ? `[성격] ${evalPromptCbs(activeChar.personality, true)}` : '',
      activeChar.scenario ? `[시나리오] ${evalPromptCbs(activeChar.scenario, true)}` : '',
      activeChar.mesExample?.trim()
        ? `[예시 대화]\n${evalPromptCbs(activeChar.mesExample, true)}`
        : '',
      activeChar.responseLang &&
      activeChar.responseLang !== '자동 (원문 유지)' &&
      String(activeChar.responseLang) !== '원문 유지'
        ? `[응답 언어] ${activeChar.responseLang}`
        : '',
      activeToggles ? `[활성화된 RisuP 설정]\n${activeToggles}` : '',
      blocksIncludeGlobalNote ? '' : evalPromptCbs(effectiveGlobalNote, true),
      activeChar.postHistoryInstructions?.trim()
        ? `[대화 후 지시문]\n${evalPromptCbs(activeChar.postHistoryInstructions, true)}`
        : '',
      !isKvCachedRuntime ? memorySummaryBlock : '',
      staticLoreSection ? `[핵심 고정 설정 · 로어북]\n${staticLoreSection}` : '',
      ...buildChatStyleRuleBlocks(settings, { compact: isLocalRuntime }),
      buildEmotionSystemInstruction({
        settings,
        character: activeChar,
        compact: isLocalRuntime,
      }),
    ].filter(Boolean);

    const dynamicBlocks = [
      isKvCachedRuntime ? memorySummaryBlock : '',
      ltmPromptBlock,
      activeModuleLoreSection,
      dynamicLoreSection ? `[활성 로어북 · RAG 컨텍스트]\n${dynamicLoreSection}` : '',
      settings.emotionEngineEnabled !== false
        ? buildEmotionContinuityLine(
            activeSession?.lastEmotion,
            Boolean(settings.showSensitiveContent)
          )
        : '',
    ].filter(Boolean);

    return {
      staticSystemPrompt: staticBlocks.join('\n\n'),
      dynamicTurnContext:
        dynamicBlocks.length > 0
          ? `<turn_context>\n${dynamicBlocks.join('\n\n')}\n</turn_context>`
          : '',
    };
  };

  const compileSystemPromptForHistory = (
    historySource: ChatMessage[],
    queryText: string,
    explicitUnifiedRag?: UnifiedRagResult | null
  ) => {
    const bundle = compilePromptBundleForHistory(
      historySource,
      queryText,
      explicitUnifiedRag
    );
    return [bundle.staticSystemPrompt, bundle.dynamicTurnContext]
      .filter(Boolean)
      .join('\n\n');
  };

  const compiledSystemPrompt = useMemo(
    () => compileSystemPromptForHistory(messages, debouncedInputText, unifiedRagResult),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      activeChar,
      activePreset,
      activePersona,
      activeSession,
      effectiveCharName,
      effectiveUserName,
      unifiedRagResult,
      mergedToggleValues,
      messages.length,
      firstMsgGreetingIdx,
      settings.activeLlmRuntime,
      settings.llmModelName,
      settings.contextSize,
      settings.liteRtContextSize,
      settings.chatTextColors?.enabled,
      settings.preventUserImpersonation,
      liteRtRuntimeVersion,
    ]
  );

  /**
   * Builds final message array sent to LLM, honoring:
   * - `session.firstMessageDisabled` & per-message `msg.disabled`
   * - CBS evaluation on greeting #0 (`{{firstmsgindex}}` so only the chosen opening is sent to LLM!)
   * - `editprocess` regex scripts
   * - `card.maxHistoryMessages` (`<= 0` = send all)
   * - `card.depthPrompt` injected at `depthPrompt.depth` from end
   * - `session.authorNote` injected at `authorNoteDepth` from end
   */
  const buildApiMessagesForCompletion = (historySource: ChatMessage[]) => {
    const cbsVars: Record<string, string> = {
      ...activeChar?.risuVars,
      ...activeSession?.scriptState,
      ...mergedToggleValues,
    };

    const filtered: LlmChatMessage[] = [];
    historySource.forEach((m, idx) => {
      if (m.disabled) return;
      if (idx === 0 && activeSession?.firstMessageDisabled) return;

      let content = m.content;
      if (activeChar) {
        content = evaluateRisuCbs(content, {
          charName: effectiveCharName,
          userName: effectiveUserName,
          assets: activeChar.assets,
          vars: { ...cbsVars },
          messageIndex: idx,
          lastMessageId: Math.max(0, historySource.length - 1),
          firstMsgIndex: idx === 0 ? (m.greetingIndex ?? 0) : firstMsgGreetingIdx,
          role: m.role === 'user' ? 'user' : 'char',
          card: activeChar,
        });
      }
      content = applyRegexScripts(content, allRegexScripts, 'editprocess');
      const userAttachedImage = m.role === 'user' ? m.attachedImage : undefined;
      if (content.trim() || userAttachedImage) {
        filtered.push({
          role: m.role,
          content: content.trim()
            ? content
            : '첨부된 이미지를 보고 자연스럽게 반응해 주세요.',
          ...(userAttachedImage ? { images: [userAttachedImage] } : {}),
        });
      }
    });

    const maxTurns = effectiveMaxHistoryTurns;
    let windowed: LlmChatMessage[];
    if (maxTurns > 0 && filtered.length > maxTurns) {
      if (settings.contextKeepFirstMessage === true && maxTurns >= 2) {
        windowed = [filtered[0], ...filtered.slice(-(maxTurns - 1))];
      } else {
        windowed = filtered.slice(-maxTurns);
      }
    } else {
      windowed = [...filtered];
    }

    // Limit heavy image payloads to the 2 most recent messages with attachments in the window
    let remainingImageSlots = 2;
    for (let i = windowed.length - 1; i >= 0; i--) {
      if (windowed[i].images?.length) {
        if (remainingImageSlots > 0) {
          remainingImageSlots -= 1;
        } else {
          windowed[i] = { role: windowed[i].role, content: windowed[i].content };
        }
      }
    }

    // Inject Character Depth Prompt (from end)
    if (activeChar?.depthPrompt?.prompt?.trim()) {
      const resolvedDepthPrompt = evaluateRisuCbs(activeChar.depthPrompt.prompt, {
        charName: effectiveCharName,
        userName: effectiveUserName,
        assets: activeChar.assets,
        vars: { ...cbsVars },
        role: 'system',
        card: activeChar,
      }).trim();
      if (resolvedDepthPrompt) {
        const depth = Math.max(0, activeChar.depthPrompt.depth ?? 4);
        const insertIdx = Math.max(0, windowed.length - depth);
        windowed.splice(insertIdx, 0, {
          role: 'system',
          content: `[심층 지시문] ${resolvedDepthPrompt}`,
        });
      }
    }

    // Inject Author's Note at `authorNoteDepth` from end
    if (activeSession?.authorNote?.trim() && activeChar) {
      const resolvedNote = evaluateRisuCbs(activeSession.authorNote, {
        charName: effectiveCharName,
        userName: effectiveUserName,
        assets: activeChar.assets,
        vars: { ...cbsVars },
        role: 'system',
        card: activeChar,
      }).trim();
      if (resolvedNote) {
        const depth = Math.max(0, activeSession.authorNoteDepth ?? 2);
        const insertIdx = Math.max(0, windowed.length - depth);
        windowed.splice(insertIdx, 0, {
          role: 'system',
          content: `[작가의 노트] ${resolvedNote}`,
        });
      }
    }

    return windowed;
  };

  const contextUsage = useMemo(() => {
    const activeCount = messages.filter(
      (m, idx) =>
        !m.disabled &&
        !(idx === 0 && activeSession?.firstMessageDisabled) &&
        (Boolean(m.content.trim()) || (m.role === 'user' && Boolean(m.attachedImage)))
    ).length;
    const preparedMsgs = buildApiMessagesForCompletion(messages);
    const windowedOutCount =
      effectiveMaxHistoryTurns > 0 && activeCount > effectiveMaxHistoryTurns
        ? activeCount - effectiveMaxHistoryTurns
        : 0;
    const effectiveMeterSettings = resolveEffectiveSettingsForCustomAgent(
      resolveEffectiveSoloSettings(),
      activeCustomAgent,
      models
    );
    const fit = fitMessagesToContextBudget(
      compiledSystemPrompt,
      preparedMsgs,
      effectiveMeterSettings
    );
    return { ...fit, windowedOutCount };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    compiledSystemPrompt,
    messages,
    activeChar,
    activeSession?.firstMessageDisabled,
    activeSession?.authorNote,
    activeSession?.authorNoteDepth,
    activeSession?.scriptState,
    effectiveMaxHistoryTurns,
    mergedToggleValues,
    allRegexScripts,
    settings,
    activeCustomAgent,
    models,
    liteRtRuntimeVersion,
  ]);

  const handleImportCharacter = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const card = await parseCharacterFile(file);
      onAddCharacter(card);
      onSelectChar(card.id);
      setImportNotice(
        `${card.name} (${card.spec.toUpperCase()} · 로어북 ${card.lorebook.length} · 정규식 ${card.regexScripts.length} · 에셋 ${card.assets.length}개${card.backgroundHTML ? ' · 커스텀 UI' : ''}) 불러오기 완료`
      );
      setTimeout(() => setImportNotice(null), 5000);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : '캐릭터 카드 파싱 실패');
    } finally {
      e.target.value = '';
    }
  };

  const handleImportPreset = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const preset = await parseRisuPresetFile(file);
      onAddPreset(preset);
      onSelectPreset(preset.id);
      setImportNotice(`프리셋 "${preset.name}" 가져오기 완료 (토글 ${preset.toggles.length}개)`);
      setTimeout(() => setImportNotice(null), 4500);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : '프리셋 파싱 실패');
    } finally {
      e.target.value = '';
    }
  };

  const handleImportCharxModule = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeChar) return;
    try {
      const parsed = await parseCharacterFile(file);
      const mergedBg = [activeChar.backgroundHTML || '', parsed.backgroundHTML || '']
        .filter(Boolean)
        .join('\n');
      const merged: CharacterCard = {
        ...activeChar,
        lorebook: [...activeChar.lorebook, ...parsed.lorebook],
        regexScripts: [...activeChar.regexScripts, ...parsed.regexScripts],
        assets: [...activeChar.assets, ...parsed.assets],
        backgroundHTML: mergedBg || activeChar.backgroundHTML,
        moduleToggles: [
          ...(activeChar.moduleToggles || []),
          ...(parsed.moduleToggles || []),
        ],
        moduleToggleValues: {
          ...activeChar.moduleToggleValues,
          ...parsed.moduleToggleValues,
        },
      };
      onUpdateCharacter(merged);
      setCharxEnabled(true);
      setImportNotice(
        `모듈 병합 완료 · 로어북 +${parsed.lorebook.length}, 정규식 +${parsed.regexScripts.length}, 에셋 +${parsed.assets.length}`
      );
      setTimeout(() => setImportNotice(null), 5000);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'CharX 모듈 로드 실패');
    } finally {
      e.target.value = '';
    }
  };

  const handleSwipeGreeting = (delta: number) => {
    if (!activeChar || messages.length === 0 || totalGreetingsCount <= 1) return;
    const allExplicitGreetings = [
      activeChar.firstMessage,
      ...activeChar.alternateGreetings,
    ];
    const firstMsg = messages[0];
    const currIdx = firstMsg.greetingIndex ?? 0;
    const nextIdx =
      (currIdx + delta + totalGreetingsCount) % totalGreetingsCount;
    // If card uses explicit alternateGreetings, pick that entry; if card uses {{firstmsgindex}} inside firstMessage, keep firstMessage and update greetingIndex!
    const nextContent =
      nextIdx < allExplicitGreetings.length && allExplicitGreetings[nextIdx]
        ? allExplicitGreetings[nextIdx]
        : activeChar.firstMessage;

    const updated = [...messages];
    updated[0] = {
      ...firstMsg,
      content: nextContent,
      greetingIndex: nextIdx,
      updatedAt: Date.now(),
    };
    updateMessagesInActiveSession(updated);
  };

  const handleCardButtonClick = (ev: RisuCardButtonEvent) => {
    const raw = (ev.trigger || ev.btnAttr || '').trim();
    const label = ev.label.trim();

    // 1) Execute RisuAI v1/v2 manual or Lua onButtonClick triggers when defined on card/modules
    if (activeChar && activeSession && allTriggerScripts.length > 0) {
      const trigRes = runRisuTriggers({
        mode: 'manual',
        buttonCode: raw || label,
        triggers: allTriggerScripts,
        messages,
        vars: {
          ...activeChar.risuVars,
          ...activeSession.scriptState,
          ...mergedToggleValues,
        },
        charName: effectiveCharName,
        userName: effectiveUserName,
        card: activeChar,
        assets: [...(activeChar.assets || []), ...risuModBundle.assets],
        activeModuleNames: risuModBundle.enabledModuleNames,
        personaDesc: activePersona?.description,
        authorNote: activeSession.authorNote,
      });
      const hasMutation =
        Object.keys(trigRes.mutatedVars).length > 0 ||
        trigRes.messagesMutated ||
        trigRes.alerts.length > 0 ||
        trigRes.errors.length > 0;
      if (hasMutation) {
        if (trigRes.messagesMutated) {
          updateMessagesInActiveSession(
            trigRes.messages as ChatMessage[],
            Object.keys(trigRes.mutatedVars).length > 0 ? trigRes.mutatedVars : undefined
          );
        } else if (Object.keys(trigRes.mutatedVars).length > 0) {
          updateActiveSession({
            scriptState: {
              ...activeSession.scriptState,
              ...trigRes.mutatedVars,
            },
          });
        }
        if (trigRes.alerts.length > 0) {
          setImportNotice(trigRes.alerts.map((a) => a.message).join(' · '));
          setTimeout(() => setImportNotice(null), 4000);
        } else if (trigRes.errors.length > 0) {
          setImportNotice(`트리거 실행 제한: ${trigRes.errors[0]}`);
          setTimeout(() => setImportNotice(null), 4500);
        }
        return;
      }
    }

    // Check if trigger sets a variable directly (e.g. "key=val" or "setvar::k::v")
    const varMatch = raw.match(/^(?:setvar::)?([a-zA-Z0-9_.-]+)\s*(?:::|=)\s*(.+)$/);
    if (varMatch && !raw.includes(' ')) {
      updateActiveSession({
        scriptState: {
          ...activeSession?.scriptState,
          [varMatch[1]]: varMatch[2].trim(),
        },
      });
      return;
    }

    // Check if trigger selects a greeting index (e.g. "start_2", "greeting_1", "firstmsg_3", or integer)
    const idxMatch = raw.match(/(?:greeting|firstmsg|prologue|scene|start|select)[_\-:]?(\d+)$/i);
    if (idxMatch && totalGreetingsCount > 1 && messages.length > 0) {
      const targetIdx = Math.max(0, Math.min(totalGreetingsCount - 1, Number(idxMatch[1])));
      const allExplicitGreetings = activeChar
        ? [activeChar.firstMessage, ...activeChar.alternateGreetings]
        : [];
      const nextContent =
        targetIdx < allExplicitGreetings.length && allExplicitGreetings[targetIdx]
          ? allExplicitGreetings[targetIdx]
          : activeChar?.firstMessage || messages[0].content;
      const updated = [...messages];
      updated[0] = {
        ...messages[0],
        content: nextContent,
        greetingIndex: targetIdx,
        updatedAt: Date.now(),
      };
      updateMessagesInActiveSession(updated);
      return;
    }

    // Complex RisuAI Lua trigger button (e.g. Hogwarts -IF- "이 메시지로 시작하기")
    setImportNotice(
      `이 버튼("${label || raw}")은 RisuAI Lua 트리거(${raw || 'risu-btn'})를 사용합니다. RisuAI 팩에서 정상 작동합니다.`
    );
  };

  const handleCreateNewSession = () => {
    if (!activeChar) return;
    const nextNum = charSessions.length + 1;
    const nowMs = Date.now();
    const rand4 = Math.random().toString(36).slice(2, 6);
    const created: ChatSession = {
      id: `session-${activeChar.id}-${nowMs}-${rand4}`,
      name: `채팅 #${nextNum}`,
      updatedAt: new Date(1000).toISOString(),
      messages: [
        {
          id: `init-${activeChar.id}-${nowMs}`,
          role: 'assistant',
          content: activeChar.firstMessage,
          createdAt: '시작',
          greetingIndex: 0,
        },
      ],
      authorNote: '',
      authorNoteDepth: 2,
      memorySummary: '',
      firstMessageDisabled: false,
      scriptState: activeChar.risuVars ? { ...activeChar.risuVars } : {},
    };
    if (allTriggerScripts.length > 0) {
      startedTriggerSessionsRef.current.add(created.id);
      const startRes = runRisuTriggers({
        mode: 'start',
        triggers: allTriggerScripts,
        messages: created.messages,
        vars: {
          ...created.scriptState,
          ...mergedToggleValues,
        },
        charName: effectiveCharName,
        userName: effectiveUserName,
        card: activeChar,
        assets: [...(activeChar.assets || []), ...risuModBundle.assets],
        activeModuleNames: risuModBundle.enabledModuleNames,
        personaDesc: activePersona?.description,
        authorNote: created.authorNote,
      });
      if (startRes.messagesMutated) {
        created.messages = startRes.messages as ChatMessage[];
      }
      if (Object.keys(startRes.mutatedVars).length > 0) {
        created.scriptState = {
          ...created.scriptState,
          ...startRes.mutatedVars,
        };
      }
      if (startRes.alerts.length > 0) {
        setImportNotice(startRes.alerts.map((a) => a.message).join(' · '));
        setTimeout(() => setImportNotice(null), 4000);
      }
    }
    onUpdateSessions(activeChar.id, [created, ...charSessions], created.id);
    setSessionsModalOpen(false);
    setImportNotice(`새 대화(${created.name})를 시작했습니다.`);
    setTimeout(() => setImportNotice(null), 3000);
  };

  const handleBranchSessionAt = (uptoIndex: number, customName?: string) => {
    if (!activeChar || !activeSession) return;
    const sliced = messages.slice(0, uptoIndex + 1).map((m) => ({ ...m }));
    const slicedDialogCount = sliced.filter((m) => !m.disabled && m.role !== 'system').length;
    const clampedLtmCount = Math.min(activeSession.ltmLastSummarizedCount ?? 0, slicedDialogCount);
    const createdId = `session-${activeChar.id}-${Date.now()}`;
    const created: ChatSession = {
      ...activeSession,
      id: createdId,
      name: customName || `${activeSession.name} (분기 #${uptoIndex + 1})`,
      updatedAt: nowTimeStamp(),
      messages: sliced,
      ltmLastSummarizedCount: clampedLtmCount,
      scriptState: activeSession.scriptState ? { ...activeSession.scriptState } : {},
    };
    ltmSummarizedCountRef.current[createdId] = clampedLtmCount;
    onUpdateSessions(activeChar.id, [created, ...charSessions], created.id);
    setSessionsModalOpen(false);
    setImportNotice(`대화를 분기하여 "${created.name}"으로 전환했습니다.`);
    setTimeout(() => setImportNotice(null), 3500);
  };

  const handleDeleteSession = (sessionId: string) => {
    if (!activeChar) return;
    const remaining = charSessions.filter((s) => s.id !== sessionId);
    if (remaining.length === 0) {
      let fresh = createFreshEmptySession(activeChar);
      if (fresh.id === sessionId) {
        fresh = createFreshEmptySession(activeChar);
      }
      fallbackSessionByCharRef.current[activeChar.id] = fresh;
      onUpdateSessions(activeChar.id, [fresh], fresh.id);
      return;
    }
    const nextActive =
      activeSession.id === sessionId ? remaining[0].id : activeSession.id;
    onUpdateSessions(activeChar.id, remaining, nextActive);
  };

  const handleSummarizeMemory = async () => {
    if (!activeChar || !activeSession || isSummarizing || messages.length < 2) return;
    const targetCharId = activeChar.id;
    const targetSessionId = activeSession.id;
    const controller = new AbortController();
    summarizeAbortRef.current?.abort();
    summarizeAbortRef.current = controller;
    setIsSummarizing(true);
    setChatError(null);
    try {
      const transcript = messages
        .filter((m) => !m.disabled)
        .slice(-24)
        .map(
          (m) =>
            `${m.role === 'user' ? effectiveUserName : effectiveCharName}: ${m.content.slice(0, 800)}`
        )
        .join('\n\n');

      const res = await runWithLocalLlmLifecycle(
        settings,
        models,
        () => {
          setLlmStatusMsg(null);
          return sendLocalLlmChat(
            settings,
            `당신은 롤플레잉 장기기억 요약 보조기입니다. 주어진 대화에서 핵심 사건, 장소, 감정/관계 변화, 중요 약속만 간결한 한국어 개조식(5~8줄)으로 요약하세요.\n\n${KOREAN_SUMMARY_PROSE_GUIDELINE}`,
            [
              {
                role: 'user',
                content: `${
                  activeSession.memorySummary
                    ? `[기존 요약]\n${activeSession.memorySummary}\n\n`
                    : ''
                }[최근 대화 기록]\n${transcript}\n\n위 내용을 통합해 최신 장기기억 요약을 작성하세요.`,
              },
            ],
            controller.signal
          );
        },
        { onStatus: (msg) => setLlmStatusMsg(msg) }
      );
      if (controller.signal.aborted) return;
      if (res.text.trim()) {
        patchTargetSession(targetCharId, targetSessionId, (sess) => ({
          ...sess,
          memorySummary: res.text.trim(),
          updatedAt: nowTimeStamp(),
        }));
      }
    } catch (err) {
      if ((err instanceof Error && err.name === 'AbortError') || controller.signal.aborted) {
        return;
      }
      setChatError(
        err instanceof Error ? err.message : '대화 요약 생성에 실패했습니다.'
      );
    } finally {
      if (summarizeAbortRef.current === controller) {
        summarizeAbortRef.current = null;
      }
      setLlmStatusMsg(null);
      setIsSummarizing(false);
    }
  };

  const handleStopGeneration = () => {
    generationRunIdRef.current += 1;
    resetStreamingTtsQueue();
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    const partialContent = streamingContentRef.current.trim();
    const partialThinking = streamingThinkingRef.current.trim();
    const historySnap = pendingHistoryRef.current;
    const appendMode = pendingAppendRef.current;
    const targetSnap = pendingTargetRef.current;
    const stoppedModelBadge =
      pendingModelLabelRef.current ||
      (isPcServerLlm(settings)
        ? activeModelChipLabel
        : settings.activeLlmRuntime === 'aicore'
        ? 'Gemini Nano (AICore)'
        : settings.activeLlmRuntime === 'llama_native' ||
            settings.activeLlmRuntime === 'litert_native'
          ? activeModelChipLabel !== '모델 선택'
            ? activeModelChipLabel
            : '로컬 모델'
          : settings.llmModelName) ||
      '중단됨';

    if ((partialContent || partialThinking) && historySnap && targetSnap) {
      const parsedPartial = parseEmotionAndCleanText(partialContent, {
        showSensitiveContent: Boolean(settings.showSensitiveContent),
        emotionEngineEnabled: settings.emotionEngineEnabled !== false,
      });
      const displayContent =
        parsedPartial.cleanText ||
        '(생성이 중단되었습니다. 위의 [추론 과정 보기]를 확인해 주세요.)';
      const partialEmotion =
        settings.emotionEngineEnabled !== false && parsedPartial.cleanText
          ? parsedPartial.emotion
          : undefined;
      if (appendMode && historySnap.length > 0 && historySnap[historySnap.length - 1].role === 'assistant') {
        const lastMsg = historySnap[historySnap.length - 1];
        const targetAppendId = lastMsg.id;
        patchTargetSession(targetSnap.charId, targetSnap.sessionId, (sess) => {
          const nextMessages = sess.messages.map((m) => {
            if (m.id !== targetAppendId) return m;
            const glue =
              m.content.endsWith('\n') || displayContent.startsWith('\n') ? '' : '\n';
            return {
              ...m,
              content: `${m.content}${glue}${displayContent}`,
              thinking: partialThinking
                ? [m.thinking, partialThinking].filter(Boolean).join('\n\n---\n\n')
                : m.thinking,
              ...(partialEmotion ? { emotion: partialEmotion } : {}),
              modelUsed: stoppedModelBadge || m.modelUsed || '중단됨',
              updatedAt: Date.now(),
            };
          });
          return {
            ...sess,
            messages: nextMessages,
            ...(partialEmotion ? { lastEmotion: partialEmotion } : {}),
            updatedAt: nowTimeStamp(),
          };
        });
      } else {
        const partialTs = Date.now();
        const partialId = `msg-${partialTs}-a`;
        const partialMsg: ChatMessage = {
          id: partialId,
          role: 'assistant',
          content: displayContent,
          ...(partialThinking ? { thinking: partialThinking } : {}),
          ...(partialEmotion ? { emotion: partialEmotion } : {}),
          createdAt: new Date(partialTs).toLocaleTimeString('ko-KR', {
            hour: '2-digit',
            minute: '2-digit',
          }),
          timestamp: partialTs,
          modelUsed: stoppedModelBadge,
        };
        patchTargetSession(targetSnap.charId, targetSnap.sessionId, (sess) => ({
          ...sess,
          messages: sess.messages.some((m) => m.id === partialId)
            ? sess.messages
            : [...sess.messages, partialMsg],
          ...(partialEmotion ? { lastEmotion: partialEmotion } : {}),
          updatedAt: nowTimeStamp(),
        }));
        if (partialThinking && (!parsedPartial.cleanText || settings.autoExpandThinking)) {
          setExpandedThinkingIds((prev) => ({ ...prev, [partialId]: true }));
        }
      }
    }

    pendingHistoryRef.current = null;
    pendingAppendRef.current = false;
    pendingTargetRef.current = null;
    pendingModelLabelRef.current = '';
    streamingContentRef.current = '';
    streamingThinkingRef.current = '';
    lastStreamEmotionRef.current = null;
    lastStreamEllipsisCountRef.current = 0;
    setLiveStreamEmotion(null);
    clearTypingBreathTimer();
    sendingLockRef.current = false;
    setIsSending(false);
    setLlmStatusMsg(null);
    streamChannelRef.current?.reset();
    setStreamPhase('preparing');
    tpsChannelRef.current?.set(null);
    lastTpsUpdateAtRef.current = 0;
    setImportNotice(
      partialContent || partialThinking
        ? '생성을 중단하고 지금까지 출력된 내용을 저장했습니다.'
        : '생성을 중단했습니다.'
    );
    setTimeout(() => setImportNotice(null), 2500);
  };

  const runCompletionForHistory = async (
    historyToSend: ChatMessage[],
    options?: { appendToLastAssistant?: boolean; isRegenerate?: boolean }
  ) => {
    if (!activeChar || !activeSession || sendingLockRef.current) return;
    sendingLockRef.current = true;
    const abortedBg = abortBackgroundLlm();
    const targetCharId = activeChar.id;
    const targetSessionId = activeSession.id;
    const runId = ++generationRunIdRef.current;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    pendingHistoryRef.current = historyToSend;
    pendingAppendRef.current = Boolean(options?.appendToLastAssistant);
    pendingTargetRef.current = { charId: targetCharId, sessionId: targetSessionId };
    streamingContentRef.current = '';
    streamingThinkingRef.current = '';
    lastStreamEmotionRef.current = null;
    lastStreamEllipsisCountRef.current = 0;
    setLiveStreamEmotion(null);
    clearTypingBreathTimer();
    shouldAutoScrollRef.current = true;
    setChatError(null);
    if (abortedBg > 0) {
      setLlmStatusMsg('백그라운드 장기기억 작업을 전환하고 응답을 준비하는 중...');
    }
    streamChannelRef.current?.reset();
    setStreamPhase('preparing');
    tpsChannelRef.current?.set(null);
    lastTpsUpdateAtRef.current = 0;
    setIsSending(true);

    try {
      const apiMessages = buildApiMessagesForCompletion(historyToSend);

      if (options?.appendToLastAssistant) {
        apiMessages.push({
          role: 'user',
          content:
            '[이어서 작성] 직전 응답이 끝난 지점부터 문맥과 문체를 자연스럽게 이어서 계속 작성하세요. 이미 작성한 문장을 반복하지 마세요.',
        });
      }

      if (
        isPcServerLlm(settings) &&
        hasPcServerConfigured(settings) &&
        !getPcServerCtxHint(settings)
      ) {
        await syncPcServerCtxHints(settings, {
          llmModelId: settings.pcServerLlmModelId,
          signal: controller.signal,
        }).catch(() => undefined);
      }

      const lastQueryForRun =
        [...historyToSend].reverse().find((m) => m.role === 'user')?.content || '';
      if (ltmSettings?.enabled && ltmSettings.hypaEnabled !== false && ltmMemories.length > 0) {
        try {
          const validSessionIds = Object.values(sessionsByChar)
            .flat()
            .map((s) => s.id)
            .filter(Boolean);
          const hypaRes = await selectHypaMemoryContextAsync({
            memories: ltmMemories,
            queryText: lastQueryForRun,
            recentMessages: historyToSend.filter((m) => !m.disabled).map((m) => m.content),
            validSessionIds,
            effectiveContextSize: getEffectiveContextSizeForRuntime(settings),
            scope: 'solo',
            characterId: activeChar.id,
            sessionId: activeSession?.id,
            ltmSettings,
            engineSettings: settings,
            signal: controller.signal,
          });
          turnHypaMemoryRef.current = hypaRes.text || undefined;
        } catch {
          turnHypaMemoryRef.current = undefined;
        }
      } else {
        turnHypaMemoryRef.current = undefined;
      }
      const turnRagResult = await runSoloUnifiedRagAsync(
        historyToSend,
        lastQueryForRun,
        false,
        controller.signal
      );
      setLastTurnRagResult(turnRagResult);
      const promptBundleForRun = compilePromptBundleForHistory(
        historyToSend,
        lastQueryForRun,
        turnRagResult
      );

      const hasVisionInput = apiMessages.some(
        (m) => Boolean(m.images && m.images.length > 0)
      );
      const baseChatSettings = applyPresetSamplingAndContext(settings, activePreset);
      const effectiveChatSettings: EngineSettings = resolveEffectiveSettingsForCustomAgent(
        baseChatSettings,
        activeCustomAgent,
        localLlms
      );
      const customAgentPromptBlock = activeCustomAgent
        ? composeAgentSystemPrompt(activeCustomAgent, customSkills)
        : '';
      const isLocalRuntimeForRun = isOnDeviceLocalRuntime(effectiveChatSettings);
      const isKvCachedRuntimeForRun = isKvPrefixCachedRuntime(effectiveChatSettings);
      const activeLocalModelObj =
        effectiveChatSettings.activeLlmRuntime === 'llama_native' ||
        effectiveChatSettings.activeLlmRuntime === 'litert_native'
          ? localLlms.find((m) => m.id === effectiveChatSettings.activeLocalModelId) ||
            localLlms.find((m) => {
              const isL =
                (m.format || '').toUpperCase() === 'LITERT' ||
                /\.(litertlm|task)$/i.test(m.fileName);
              return effectiveChatSettings.activeLlmRuntime === 'litert_native' ? isL : !isL;
            }) ||
            localLlms[0]
          : undefined;
      const activeLocalDisplayName = activeLocalModelObj
        ? activeLocalModelObj.name || activeLocalModelObj.fileName
        : '';
      pendingModelLabelRef.current = isLocalRuntimeForRun
        ? resolveLocalExecutionModelLabel(
            effectiveChatSettings,
            undefined,
            activeLocalDisplayName
          )
        : effectiveChatSettings.llmModelName || '';
      const presetOrdered = assemblePresetOrderedMessages({
        preset: activePreset,
        historyMessages: apiMessages,
        evalCbs: (raw) =>
          evaluateRisuCbs(raw, {
            charName: effectiveCharName,
            userName: effectiveUserName,
            assets: [...(activeChar.assets || []), ...risuModBundle.assets],
            vars: {
              ...activeChar.risuVars,
              ...activeSession?.scriptState,
              ...mergedToggleValues,
            },
            role: 'system',
            card: activeChar,
            personaDesc: activePersona?.description || '',
            authorNote: activeSession?.authorNote || '',
            globalNote: activeChar.replaceGlobalNote?.trim() || activePreset?.postHistory || '',
            activeModuleNames: risuModBundle.enabledModuleNames,
            ...(turnHypaMemoryRef.current !== undefined ? { hypaMemoryText: turnHypaMemoryRef.current } : {}),
          }),
        charDescription: activeChar.description || '',
        personaBlock: activePersona?.description || '',
        memoryBlock: turnHypaMemoryRef.current || '',
        globalNote: activeChar.replaceGlobalNote?.trim() || activePreset?.postHistory || '',
        jailbreakPrompt: activePreset?.jailbreakPrompt || '',
        authorNote: activeSession?.authorNote || '',
        prefill: activePreset?.prefill || '',
        baseStaticSystemPrompt: promptBundleForRun.staticSystemPrompt,
        dynamicTurnContext: promptBundleForRun.dynamicTurnContext,
      });
      const kvPromptApplied = applyDynamicTurnContextForKvPrefix({
        isKvPrefixCached: isKvCachedRuntimeForRun,
        customAgentPromptBlock,
        staticSystemPrompt: presetOrdered.systemPrompt,
        dynamicTurnContext: presetOrdered.hasExplicitChatOrder ? '' : promptBundleForRun.dynamicTurnContext,
        apiMessages: presetOrdered.messages,
      });
      const systemPromptForRun = kvPromptApplied.systemPromptForRun;
      apiMessages.splice(0, apiMessages.length, ...kvPromptApplied.apiMessages);
      const streamTtsItemId = `stream-tts-${runId}`;
      const voiceCfgForRun = getEffectiveVoiceRouting(effectiveChatSettings);
      const autoReadTurn = Boolean(
        activeChar.voiceProfile?.autoPlayReplies ?? voiceCfgForRun.autoPlayAssistantReplies
      );
      const effectiveQuoteFilter =
        activeChar.voiceProfile?.quoteFilter && activeChar.voiceProfile.quoteFilter !== 'inherit'
          ? activeChar.voiceProfile.quoteFilter
          : voiceCfgForRun.quoteFilter;
      const streamTtsSplitter = autoReadTurn
        ? new KoreanStreamingSentenceSplitter({
            readNarration:
              activeChar.voiceProfile?.readNarration ?? voiceCfgForRun.readNarrationByDefault,
            quoteFilter: effectiveQuoteFilter,
          })
        : null;
      if (autoReadTurn) {
        resetStreamingTtsQueue();
      }
      const localRes = await runWithLocalLlmLifecycle(
        effectiveChatSettings,
        models,
        async () => {
          if (runId !== generationRunIdRef.current || controller.signal.aborted) {
            const abortErr = new Error('생성이 중단되었습니다.');
            abortErr.name = 'AbortError';
            throw abortErr;
          }
          setLlmStatusMsg(null);
          const mergeToolRagHit = (ragRes: UnifiedRagResult) => {
            setLastTurnRagResult((prev) =>
              mergeAutonomousToolRagResults(prev ?? turnRagResult, [ragRes])
            );
          };
          const handleLiveStream = (upd: {
            content: string;
            thinking: string;
            isThinking: boolean;
            tokensPerSec?: number;
          }) => {
            if (runId !== generationRunIdRef.current || controller.signal.aborted) return;
            streamingContentRef.current = upd.content;
            streamingThinkingRef.current = upd.thinking;

            const emoEngineOn = effectiveChatSettings.emotionEngineEnabled !== false;
            const showSensitive = Boolean(effectiveChatSettings.showSensitiveContent);
            if (emoEngineOn && upd.content) {
              const detected = extractExplicitEmotionTag(upd.content, showSensitive);
              if (
                detected &&
                (!lastStreamEmotionRef.current ||
                  lastStreamEmotionRef.current.key !== detected.key ||
                  Math.abs(lastStreamEmotionRef.current.intensity - detected.intensity) >= 0.15)
              ) {
                lastStreamEmotionRef.current = detected;
                setLiveStreamEmotion(detected);
                triggerEmotionHapticIfNeeded(detected);
              }
            }

            const cleanedStreamContent = stripEmotionTagsForStreaming(upd.content);
            if (
              emoEngineOn &&
              effectiveChatSettings.emotionTypingBreathEnabled !== false &&
              cleanedStreamContent
            ) {
              const ellipsisMatches = cleanedStreamContent.match(/(?:\.{3,}|…|—)/g);
              const ellipsisCount = ellipsisMatches ? ellipsisMatches.length : 0;
              if (ellipsisCount > lastStreamEllipsisCountRef.current) {
                lastStreamEllipsisCountRef.current = ellipsisCount;
                triggerTypingBreathPulse();
              }
            }

            streamChannelRef.current?.push({
              ...upd,
              content: cleanedStreamContent,
            });
            if (streamTtsSplitter && cleanedStreamContent) {
              const readySentences = streamTtsSplitter.pushCumulative(cleanedStreamContent);
              const liveEmotionForTts = emoEngineOn
                ? lastStreamEmotionRef.current || activeSession?.lastEmotion || undefined
                : undefined;
              for (const sentence of readySentences) {
                enqueueStreamingTtsSentence({
                  itemId: streamTtsItemId,
                  sentence,
                  settings: effectiveChatSettings,
                  character: activeChar,
                  emotion: liveEmotionForTts,
                });
              }
            }
            const nextPhase = upd.isThinking
              ? 'thinking'
              : cleanedStreamContent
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

          const allowAgentRunner =
            effectiveChatSettings.activeLlmRuntime === 'aicore' &&
            !hasVisionInput &&
            (Boolean(activeCustomAgent) ||
              (effectiveChatSettings.mlKitGenAi?.enableAgentToolsInChat !== false &&
                isMlKitFeatureUsable('agent', effectiveChatSettings)));
          if (allowAgentRunner) {
            try {
              const lastUserText =
                [...apiMessages].reverse().find((m) => m.role === 'user')?.content || '';
              if (lastUserText.trim()) {
                const agentOut = await runMlKitAgentWithTools({
                  sessionId: sanitizeMlKitSessionId(
                    activeCustomAgent
                      ? `solo:${activeChar.id}:${targetSessionId}:agent:${activeCustomAgent.id}`
                      : `solo:${activeChar.id}:${targetSessionId}`
                  ),
                  systemInstruction: systemPromptForRun,
                  userMessage: lastUserText,
                  settings: effectiveChatSettings,
                  models,
                  temperature: effectiveChatSettings.temperature,
                  signal: controller.signal,
                  onToolActivity: (lbl) => setLlmStatusMsg(lbl),
                  onDelta: (delta) => {
                    if (runId !== generationRunIdRef.current || controller.signal.aborted) return;
                    streamingContentRef.current += delta;
                    const cleanedAgentStream = stripEmotionTagsForStreaming(
                      streamingContentRef.current
                    );
                    if (effectiveChatSettings.emotionEngineEnabled !== false) {
                      const detected = extractExplicitEmotionTag(
                        streamingContentRef.current,
                        Boolean(effectiveChatSettings.showSensitiveContent)
                      );
                      if (
                        detected &&
                        (!lastStreamEmotionRef.current ||
                          lastStreamEmotionRef.current.key !== detected.key)
                      ) {
                        lastStreamEmotionRef.current = detected;
                        setLiveStreamEmotion(detected);
                        triggerEmotionHapticIfNeeded(detected);
                      }
                    }
                    streamChannelRef.current?.push({
                      content: cleanedAgentStream,
                      thinking: streamingThinkingRef.current,
                      isThinking: false,
                    });
                    setStreamPhase('writing');
                  },
                  tools: [
                    {
                      definition: {
                        name: 'search_lorebook',
                        description: 'Search character lorebook and worldview entries for facts',
                        parameters: {
                          type: 'object',
                          properties: {
                            query: { type: 'string', description: 'Search keyword or topic' },
                          },
                          required: ['query'],
                        },
                      },
                      execute: async (args: Record<string, unknown>) => {
                        const q = String(args.query || '').trim();
                        const ragRes = getUnifiedRagEngine().search({
                          caller: 'aicore-agent-lore',
                          mode: 'solo',
                          query: q,
                          activeCharacterId: activeChar.id,
                          worldviewId: linkedWorldview?.id,
                          sessionId: targetSessionId,
                          excludeSelfProfileCharId: activeChar.id,
                          includeLtm: false,
                          includeLore: true,
                          silentPreview: true,
                          settings: effectiveChatSettings,
                        });
                        mergeToolRagHit(ragRes);
                        return ragRes.promptBlock || '관련 로어북 항목 없음';
                      },
                    },
                    {
                      definition: {
                        name: 'search_ltm',
                        description: 'Search long-term episodic memories from past turns',
                        parameters: {
                          type: 'object',
                          properties: {
                            query: { type: 'string', description: 'Memory topic or character name' },
                          },
                          required: ['query'],
                        },
                      },
                      execute: async (args: Record<string, unknown>) => {
                        const q = String(args.query || '').trim();
                        const ragRes = getUnifiedRagEngine().search({
                          caller: 'aicore-agent-ltm',
                          mode: 'solo',
                          query: q,
                          activeCharacterId: activeChar.id,
                          worldviewId: linkedWorldview?.id,
                          sessionId: targetSessionId,
                          excludeSelfProfileCharId: activeChar.id,
                          ltmEnabled: true,
                          includeLtm: true,
                          includeLore: false,
                          silentPreview: true,
                          settings: effectiveChatSettings,
                        });
                        mergeToolRagHit(ragRes);
                        return ragRes.promptBlock || '관련 장기기억 없음';
                      },
                    },
                    {
                      definition: {
                        name: 'web_search',
                        description: 'Search the public web for up-to-date facts or news',
                        parameters: {
                          type: 'object',
                          properties: {
                            query: { type: 'string', description: 'Search query' },
                            maxResults: { type: 'number', description: 'Max result count (1-8)' },
                          },
                          required: ['query'],
                        },
                      },
                      execute: async (args: Record<string, unknown>) =>
                        (await searchWebForAutonomousTool(
                          effectiveChatSettings,
                          String(args.query || ''),
                          controller.signal,
                          typeof args.maxResults === 'number' ? args.maxResults : 5
                        )) as unknown as Record<string, unknown>,
                    },
                    {
                      definition: {
                        name: 'read_webpage',
                        description: 'Read clean text content from a public HTTP(S) webpage URL',
                        parameters: {
                          type: 'object',
                          properties: {
                            url: { type: 'string', description: 'Target webpage URL' },
                            maxChars: { type: 'number', description: 'Max character length' },
                          },
                          required: ['url'],
                        },
                      },
                      execute: async (args: Record<string, unknown>) =>
                        (await readWebpageForAutonomousTool(
                          effectiveChatSettings,
                          String(args.url || ''),
                          controller.signal,
                          typeof args.maxChars === 'number' ? args.maxChars : 6000
                        )) as unknown as Record<string, unknown>,
                    },
                    {
                      definition: {
                        name: 'prepare_scene_prompt',
                        description: 'Prepare visual scene tags for image generation',
                        parameters: {
                          type: 'object',
                          properties: {
                            scene: { type: 'string', description: 'Scene summary' },
                          },
                          required: ['scene'],
                        },
                      },
                      execute: async (args: Record<string, unknown>) => ({
                        scenePromptDraft: `${activeChar.name}, ${String(args.scene || '').trim()}`,
                      }),
                    },
                    {
                      definition: {
                        name: 'search_worldview_lore',
                        description: 'Search shared worldview descriptions and lorebook entries',
                        parameters: {
                          type: 'object',
                          properties: {
                            query: { type: 'string', description: 'Worldview keyword or topic' },
                          },
                          required: ['query'],
                        },
                      },
                      execute: async (args: Record<string, unknown>) => {
                        const q = String(args.query || '').trim();
                        const ragRes = getUnifiedRagEngine().search({
                          caller: 'aicore-agent-worldview',
                          mode: 'solo',
                          query: q,
                          activeCharacterId: activeChar.id,
                          worldviewId: linkedWorldview?.id,
                          sessionId: targetSessionId,
                          excludeSelfProfileCharId: activeChar.id,
                          includeLtm: false,
                          includeLore: true,
                          silentPreview: true,
                          settings: effectiveChatSettings,
                        });
                        mergeToolRagHit(ragRes);
                        return ragRes.promptBlock || '관련 세계관 설정 없음';
                      },
                    },
                  ].filter((tool) => {
                    const toolName = tool.definition.name as MlKitAgentToolId;
                    if (
                      (toolName === 'web_search' || toolName === 'read_webpage') &&
                      effectiveChatSettings.autonomousWebSearchEnabled === false
                    ) {
                      return false;
                    }
                    if (activeCustomAgent) {
                      return activeCustomAgent.toolIds.includes(toolName);
                    }
                    return (
                      toolName !== 'search_worldview_lore' &&
                      (toolName === 'search_knowledge_docs' ||
                        isMlKitAgentToolEnabled(toolName, effectiveChatSettings))
                    );
                  }),
                });
                if (agentOut.text.trim()) {
                  return {
                    text: agentOut.text,
                    thinking: '',
                    model: activeCustomAgent
                      ? `${activeCustomAgent.icon || '🤖'} ${activeCustomAgent.name} · 에이전트`
                      : `${pendingModelLabelRef.current || 'Gemini Nano'} · 에이전트`,
                  };
                }
              }
            } catch (agentErr) {
              if (
                (agentErr instanceof Error && agentErr.name === 'AbortError') ||
                controller.signal.aborted
              ) {
                throw agentErr;
              }
              streamingContentRef.current = '';
            }
          }

          // PC 서버(BigMoeOnEdge · llama-server), 모바일 로컬(llama_native · litert_native), 외부 API 공용 자율 도구 루프
          const isNormalUserTurn =
            !hasVisionInput &&
            !options?.appendToLastAssistant &&
            apiMessages.some((m) => m.role === 'user');
          if (
            effectiveChatSettings.activeLlmRuntime !== 'aicore' &&
            effectiveChatSettings.autonomousToolsEnabled !== false &&
            isNormalUserTurn
          ) {
            const allowToolByAgent = (id: MlKitAgentToolId) =>
              !activeCustomAgent || activeCustomAgent.toolIds.includes(id);
            const autonomousTools: AutonomousToolDefinition[] = [];

            if (charxEnabled && allowToolByAgent('search_lorebook')) {
              autonomousTools.push({
                name: 'search_lorebook',
                description: '캐릭터 로어북과 연결된 세계관 설정을 검색합니다.',
                parameters: {
                  type: 'object',
                  properties: { query: { type: 'string', description: '검색할 설정 키워드' } },
                  required: ['query'],
                },
                activityLabel: (args) => {
                  const q = String(args.query || '').trim().slice(0, 28);
                  return q ? `로어북 검색 중 · ${q}` : '로어북 검색 중';
                },
                execute: async (args) => {
                  const q = String(args.query || '').trim();
                  const ragRes = getUnifiedRagEngine().search({
                    caller: 'autonomous-lore',
                    mode: 'solo',
                    query: q,
                    activeCharacterId: activeChar.id,
                    worldviewId: linkedWorldview?.id,
                    sessionId: targetSessionId,
                    excludeSelfProfileCharId: activeChar.id,
                    includeLore: true,
                    includeLtm: false,
                    settings: effectiveChatSettings,
                  });
                  mergeToolRagHit(ragRes);
                  return ragRes.promptBlock || '관련 로어북 항목 없음';
                },
              });
            }

            if (Boolean(ltmSettings?.enabled) && allowToolByAgent('search_ltm')) {
              autonomousTools.push({
                name: 'search_ltm',
                description: '과거 대화에서 저장된 장기기억 노드를 검색합니다.',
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
                    caller: 'autonomous-ltm',
                    mode: 'solo',
                    query: q,
                    activeCharacterId: activeChar.id,
                    worldviewId: linkedWorldview?.id,
                    sessionId: targetSessionId,
                    excludeSelfProfileCharId: activeChar.id,
                    includeLore: false,
                    includeLtm: true,
                    ltmEnabled: true,
                    settings: effectiveChatSettings,
                  });
                  mergeToolRagHit(ragRes);
                  return ragRes.promptBlock || '관련 장기기억 없음';
                },
              });
            }

            if (
              getUnifiedRagEngine().getStats().knowledgeDocChunks > 0 &&
              allowToolByAgent('search_knowledge_docs')
            ) {
              autonomousTools.push({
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
                    caller: 'autonomous-knowledge-docs',
                    mode: 'solo',
                    activeCharacterId: activeChar.id,
                    worldviewId: linkedWorldview?.id,
                    settings: effectiveChatSettings,
                    signal: controller.signal,
                  });
                  mergeToolRagHit(ragRes);
                  return ragRes.promptBlock || '관련 지식 문서 없음';
                },
              });
            }

            if (
              effectiveChatSettings.autonomousWebSearchEnabled !== false &&
              allowToolByAgent('web_search')
            ) {
              autonomousTools.push({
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
                    effectiveChatSettings,
                    String(args.query || ''),
                    sig,
                    typeof args.maxResults === 'number' ? args.maxResults : 5
                  )) as unknown as Record<string, unknown>,
              });
            }

            if (
              effectiveChatSettings.autonomousWebSearchEnabled !== false &&
              allowToolByAgent('read_webpage')
            ) {
              autonomousTools.push({
                name: 'read_webpage',
                description: '지정한 공개 웹페이지 URL의 본문 텍스트를 정제해 읽습니다.',
                parameters: {
                  type: 'object',
                  properties: {
                    url: { type: 'string', description: '열람할 웹페이지 주소' },
                    maxChars: { type: 'number', description: '최대 글자 수' },
                  },
                  required: ['url'],
                },
                activityLabel: () => '웹문서 읽는 중',
                execute: async (args, sig) =>
                  (await readWebpageForAutonomousTool(
                    effectiveChatSettings,
                    String(args.url || ''),
                    sig,
                    typeof args.maxChars === 'number' ? args.maxChars : 6000
                  )) as unknown as Record<string, unknown>,
              });
            }

            if (allowToolByAgent('prepare_scene_prompt')) {
              autonomousTools.push({
                name: 'prepare_scene_prompt',
                description: '현재 대화 장면을 이미지 생성용 태그 초안으로 정리합니다.',
                parameters: {
                  type: 'object',
                  properties: { scene: { type: 'string', description: '장면 요약' } },
                  required: ['scene'],
                },
                activityLabel: () => '장면 프롬프트 준비 중',
                execute: async (args) => ({
                  scenePromptDraft: `${activeChar.name}, ${String(args.scene || '').trim()}`,
                }),
              });
            }

            if (autonomousTools.length > 0) {
              const autoRes = await runAutonomousLlmChatWithTools({
                settings: effectiveChatSettings,
                systemInstruction: systemPromptForRun,
                messages: apiMessages,
                tools: autonomousTools,
                sendChat: sendLocalLlmChat,
                signal: controller.signal,
                userPersonaName: effectiveUserName,
                activeLocalModelName: activeLocalDisplayName || undefined,
                onStream: handleLiveStream,
                onToolActivity: (label) => setLlmStatusMsg(label),
              });
              return {
                text: autoRes.text,
                thinking: autoRes.thinking,
                model: autoRes.model,
              };
            }
          }

          return sendLocalLlmChat(
            effectiveChatSettings,
            systemPromptForRun,
            apiMessages,
            controller.signal,
            effectiveUserName,
            handleLiveStream,
            {
              activeLocalModelName: activeLocalDisplayName || undefined,
              aiCoreSessionId:
                effectiveChatSettings.activeLlmRuntime === 'aicore'
                  ? sanitizeMlKitSessionId(`solo:${activeChar.id}:${targetSessionId}`)
                  : undefined,
            }
          );
        },
        {
          onStatus: (msg) => setLlmStatusMsg(msg),
          requireVision: hasVisionInput,
        }
      );

      if (runId !== generationRunIdRef.current || controller.signal.aborted) {
        return;
      }

      const rawPostProcessed = applyRisuModuleRegexScripts(
        localRes.text,
        allRegexScripts,
        'editoutput',
        {
          isRegenerate: Boolean(options?.isRegenerate),
          cbsCtx: {
            charName: effectiveCharName,
            userName: effectiveUserName,
            assets: [...(activeChar.assets || []), ...risuModBundle.assets],
            vars: {
              ...activeChar.risuVars,
              ...activeSession?.scriptState,
              ...mergedToggleValues,
            },
            role: 'char',
            card: activeChar,
            activeModuleNames: risuModBundle.enabledModuleNames,
          },
        }
      );
      const emotionEngineOn = effectiveChatSettings.emotionEngineEnabled !== false;
      const parsedEmotionResult = parseEmotionAndCleanText(rawPostProcessed, {
        showSensitiveContent: Boolean(effectiveChatSettings.showSensitiveContent),
        emotionEngineEnabled: emotionEngineOn,
      });
      const postProcessed = parsedEmotionResult.cleanText;
      const resolvedTurnEmotion =
        emotionEngineOn && postProcessed.trim() ? parsedEmotionResult.emotion : undefined;
      if (resolvedTurnEmotion) {
        triggerEmotionHapticIfNeeded(resolvedTurnEmotion);
      }
      if (autoReadTurn && streamTtsSplitter && postProcessed.trim()) {
        const remainingFromStream = [
          ...streamTtsSplitter.pushCumulative(postProcessed),
          ...streamTtsSplitter.flush(),
        ];
        for (const sentence of remainingFromStream) {
          enqueueStreamingTtsSentence({
            itemId: streamTtsItemId,
            sentence,
            settings: effectiveChatSettings,
            character: activeChar,
            emotion: resolvedTurnEmotion,
          });
        }
      }
      const thinkingOnly = !postProcessed.trim() && Boolean(localRes.thinking);
      const finalAssistantContent = thinkingOnly
        ? '(추론 과정만 생성되었습니다. 위의 [추론 과정 보기]를 눌러 확인해 주세요.)'
        : postProcessed;

      // Capture any CBS {{setvar::k::v}} / {{addvar::k::n}} side-effects emitted in the response
      const prevAssistantBeforeSend = [...historyToSend]
        .reverse()
        .find((m) => m.role === 'assistant')?.content;
      const prevUserBeforeSend = [...historyToSend]
        .reverse()
        .find((m) => m.role === 'user')?.content;
      const baseVarValues: Record<string, string> = {
        ...activeChar.risuVars,
        ...activeSession?.scriptState,
        ...mergedToggleValues,
      };
      const varProbe: Record<string, string> = { ...baseVarValues };
      evaluateRisuCbs(postProcessed, {
        charName: effectiveCharName,
        userName: effectiveUserName,
        assets: activeChar.assets,
        vars: varProbe,
        messageIndex: historyToSend.length,
        lastMessageId: historyToSend.length,
        firstMsgIndex: firstMsgGreetingIdx,
        role: 'char',
        card: activeChar,
        lastMessageText: historyToSend[historyToSend.length - 1]?.content || '',
        prevCharChat: prevAssistantBeforeSend || '',
        prevUserChat: prevUserBeforeSend || '',
      });
      const cleanMutatedVars: Record<string, string> = {};
      for (const [k, v] of Object.entries(varProbe)) {
        if (!k.startsWith('toggle_') && baseVarValues[k] !== v) {
          cleanMutatedVars[k] = v;
        }
      }

      if (options?.appendToLastAssistant && historyToSend.length > 0) {
        const lastIdx = historyToSend.length - 1;
        const lastMsg = historyToSend[lastIdx];
        if (lastMsg.role === 'assistant') {
          const targetAppendId = lastMsg.id;
          patchTargetSession(targetCharId, targetSessionId, (sess) => {
            const nextMsgs = sess.messages.map((m) => {
              if (m.id !== targetAppendId) return m;
              const glue =
                m.content.endsWith('\n') || postProcessed.startsWith('\n')
                  ? ''
                  : '\n';
              return {
                ...m,
                content: `${m.content}${glue}${postProcessed}`,
                thinking: localRes.thinking
                  ? [m.thinking, localRes.thinking].filter(Boolean).join('\n\n---\n\n')
                  : m.thinking,
                ...(resolvedTurnEmotion ? { emotion: resolvedTurnEmotion } : {}),
                modelUsed: localRes.model,
                updatedAt: Date.now(),
              };
            });
            return {
              ...sess,
              messages: nextMsgs,
              ...(resolvedTurnEmotion ? { lastEmotion: resolvedTurnEmotion } : {}),
              ...(Object.keys(cleanMutatedVars).length > 0
                ? {
                    scriptState: {
                      ...sess.scriptState,
                      ...cleanMutatedVars,
                    },
                  }
                : {}),
              updatedAt: nowTimeStamp(),
            };
          });
          return;
        }
      }

      const assistantTs = Date.now();
      const assistantId = `msg-${assistantTs}-a`;
      const assistantMsg: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: finalAssistantContent,
        ...(localRes.thinking ? { thinking: localRes.thinking } : {}),
        ...(resolvedTurnEmotion ? { emotion: resolvedTurnEmotion } : {}),
        createdAt: new Date(assistantTs).toLocaleTimeString('ko-KR', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        timestamp: assistantTs,
        modelUsed: localRes.model,
      };
      if (localRes.thinking && (thinkingOnly || settings.autoExpandThinking)) {
        setExpandedThinkingIds((prev) => ({ ...prev, [assistantId]: true }));
      }

      const nextMessages = [...historyToSend, assistantMsg];
      let finalCommittedMessages: ChatMessage[] = nextMessages;
      if (allTriggerScripts.length > 0) {
        const outputTrigRes = runRisuTriggers({
          mode: 'output',
          triggers: allTriggerScripts,
          messages: nextMessages,
          vars: {
            ...baseVarValues,
            ...cleanMutatedVars,
          },
          charName: effectiveCharName,
          userName: effectiveUserName,
          card: activeChar,
          assets: [...(activeChar.assets || []), ...risuModBundle.assets],
          activeModuleNames: risuModBundle.enabledModuleNames,
          personaDesc: activePersona?.description,
          authorNote: activeSession?.authorNote,
        });
        for (const [k, v] of Object.entries(outputTrigRes.mutatedVars)) {
          cleanMutatedVars[k] = v;
        }
        if (outputTrigRes.messagesMutated) {
          finalCommittedMessages = outputTrigRes.messages as ChatMessage[];
        }
        if (outputTrigRes.alerts.length > 0) {
          setImportNotice(outputTrigRes.alerts.map((a) => a.message).join(' · '));
          setTimeout(() => setImportNotice(null), 4000);
        } else if (outputTrigRes.errors.length > 0) {
          setImportNotice(`트리거 실행 제한: ${outputTrigRes.errors[0]}`);
          setTimeout(() => setImportNotice(null), 4500);
        }
      }

      // Auto-crystallize LTM every 3-5 turns in the background (atomic session patch prevents stale overwrite!)
      let ltmPendingChunk: ChatMessage[] | null = null;
      let ltmTurnStart = 0;
      let ltmTurnEnd = 0;
      if (
        onAddLtmMemory &&
        ltmSettings?.enabled &&
        ltmSettings.autoSummarize &&
        activeSession &&
        !ltmBusyRef.current
      ) {
        const dialogMsgs = finalCommittedMessages.filter((m) => !m.disabled && m.role !== 'system');
        const baselineCount =
          activeSession.ltmLastSummarizedCount !== undefined
            ? activeSession.ltmLastSummarizedCount
            : Math.max(
                0,
                ...ltmMemories
                  .filter((n) => n.sessionId === activeSession.id)
                  .map((n) => n.turnRange[1])
              );
        const prevCount = Math.min(
          dialogMsgs.length,
          Math.max(baselineCount, ltmSummarizedCountRef.current[activeSession.id] ?? 0)
        );
        const interval = clampLtmTurnInterval(ltmSettings.turnInterval);
        if (dialogMsgs.length - prevCount >= interval) {
          ltmPendingChunk = dialogMsgs.slice(prevCount);
          ltmTurnStart = prevCount + 1;
          ltmTurnEnd = dialogMsgs.length;
        }
      }

      const outputMutatedMsgs = finalCommittedMessages !== nextMessages;
      patchTargetSession(targetCharId, targetSessionId, (sess) => ({
        ...sess,
        messages: outputMutatedMsgs
          ? finalCommittedMessages
          : sess.messages.some((m) => m.id === assistantId)
            ? sess.messages
            : [...sess.messages, assistantMsg],
        ...(resolvedTurnEmotion ? { lastEmotion: resolvedTurnEmotion } : {}),
        ...(Object.keys(cleanMutatedVars).length > 0
          ? {
              scriptState: {
                ...sess.scriptState,
                ...cleanMutatedVars,
              },
            }
          : {}),
        updatedAt: nowTimeStamp(),
      }));

      if (
        !ltmPendingChunk &&
        activeSession &&
        ltmSettings?.enabled &&
        ltmSettings.autoSummarize &&
        ltmSettings.hypaEnabled !== false &&
        onAddLtmMemory
      ) {
        const hypaSessionSnap = activeSession;
        const hypaHistorySnap = [...historyToSend, assistantMsg];
        const hypaTurnCount = hypaHistorySnap.filter((m) => m.role !== 'system').length;
        const hypaLast =
          ltmSummarizedCountRef.current[hypaSessionSnap.id] ??
          hypaSessionSnap.ltmLastSummarizedCount ??
          0;
        scheduleHypaIdleTask(() => {
          void maybeAutoSummarizeHypaAsync({
            scope: 'solo',
            sessionId: hypaSessionSnap.id,
            sessionName: `${effectiveCharName} · ${hypaSessionSnap.name}`,
            primaryCharId: activeChar.id,
            turns: hypaHistorySnap.map((m) => ({
              speakerId: m.role === 'user' ? 'user' : activeChar.id,
              speakerName: m.role === 'user' ? effectiveUserName : effectiveCharName,
              speakerKind: m.role === 'user' ? 'user' : 'char',
              content: m.content,
            })),
            totalTurnCount: hypaTurnCount,
            lastSummarizedCount: hypaLast,
            existingMemories: ltmMemories,
            ltmSettings,
            engineSettings: effectiveChatSettings,
            userName: effectiveUserName,
            participants: [
              { id: 'user', name: effectiveUserName, kind: 'user' },
              { id: activeChar.id, name: effectiveCharName, kind: 'char' },
            ],
            models,
            regexScripts: allRegexScripts,
            isRegenerate: Boolean(options?.isRegenerate),
          })
            .then((node) => {
              if (!node) return;
              ltmSummarizedCountRef.current[hypaSessionSnap.id] = Math.max(
                ltmSummarizedCountRef.current[hypaSessionSnap.id] ?? 0,
                hypaTurnCount
              );
              onAddLtmMemory(node);
              patchTargetSession(targetCharId, hypaSessionSnap.id, (sess) => ({
                ...sess,
                ltmLastSummarizedCount: hypaTurnCount,
              }));
            })
            .catch(() => undefined);
        });
      }

      if (ltmPendingChunk && activeSession) {
        const sessionIdSnap = activeSession.id;
        const sessionNameSnap = activeSession.name;
        const turnEndSnap = ltmTurnEnd;
        const ltmAbortCtrl = new AbortController();
        registerBackgroundLlmController(ltmAbortCtrl);
        ltmBusyRef.current = true;
        setLtmSummarizing(true);
        const turns: LtmTurnInput[] = ltmPendingChunk.map((m) => ({
          speakerId: m.role === 'user' ? 'user' : activeChar.id,
          speakerName: m.role === 'user' ? effectiveUserName : effectiveCharName,
          speakerKind: m.role === 'user' ? 'user' : 'char',
          content: m.content,
        }));
        void summarizeTurnsWithLtmRouting({
          settings: effectiveChatSettings,
          ltmSettings,
          models,
          activePreset,
          scope: 'solo',
          sessionId: sessionIdSnap,
          sessionName: `${effectiveCharName} · ${sessionNameSnap}`,
          primaryCharId: activeChar.id,
          turnRange: [ltmTurnStart, turnEndSnap],
          turns,
          participants: [
            { id: 'user', name: effectiveUserName, kind: 'user' },
            {
              id: activeChar.id,
              name: effectiveCharName,
              kind: 'char',
            },
          ],
          userName: effectiveUserName,
          signal: ltmAbortCtrl.signal,
        })
          .then((node) => {
            if (ltmAbortCtrl.signal.aborted) return;
            ltmSummarizedCountRef.current[sessionIdSnap] = Math.max(
              ltmSummarizedCountRef.current[sessionIdSnap] ?? 0,
              turnEndSnap
            );
            patchTargetSession(targetCharId, sessionIdSnap, (sess) => ({
              ...sess,
              ltmLastSummarizedCount: Math.max(
                sess.ltmLastSummarizedCount ?? 0,
                turnEndSnap
              ),
            }));
            onAddLtmMemory?.(node);
          })
          .catch(() => {
            // Ignore silent background / abort errors
          })
          .finally(() => {
            unregisterBackgroundLlmController(ltmAbortCtrl);
            ltmBusyRef.current = false;
            setLtmSummarizing(false);
          });
      }
    } catch (err) {
      if (
        runId !== generationRunIdRef.current ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return;
      }
      const msg =
        err instanceof Error ? err.message : '응답 생성 중 오류가 발생했습니다.';
      setChatError(msg);
    } finally {
      if (runId === generationRunIdRef.current) {
        abortControllerRef.current = null;
        pendingHistoryRef.current = null;
        pendingAppendRef.current = false;
        pendingTargetRef.current = null;
        streamingContentRef.current = '';
        streamingThinkingRef.current = '';
        sendingLockRef.current = false;
        setLlmStatusMsg(null);
        streamChannelRef.current?.reset();
        setStreamPhase('preparing');
        tpsChannelRef.current?.set(null);
        lastTpsUpdateAtRef.current = 0;
        lastStreamEmotionRef.current = null;
        lastStreamEllipsisCountRef.current = 0;
        setLiveStreamEmotion(null);
        clearTypingBreathTimer();
        setIsSending(false);
      }
    }
  };

  const handleManualSoloLtmSummarize = async () => {
    if (!activeChar || !activeSession || !onAddLtmMemory || ltmBusyRef.current) return;
    const dialogMsgs = messages.filter((m) => !m.disabled && m.role !== 'system');
    if (dialogMsgs.length < 2) {
      setImportNotice('최소 2개 이상의 대화가 있어야 장기기억으로 요약할 수 있습니다.');
      setTimeout(() => setImportNotice(null), 3000);
      return;
    }
    const targetCharId = activeChar.id;
    const targetSessionId = activeSession.id;
    const targetSessionName = activeSession.name;
    const baselineCount =
      activeSession.ltmLastSummarizedCount !== undefined
        ? activeSession.ltmLastSummarizedCount
        : Math.max(
            0,
            ...ltmMemories
              .filter((n) => n.sessionId === targetSessionId)
              .map((n) => n.turnRange[1])
          );
    const prevCount = Math.min(
      dialogMsgs.length,
      Math.max(baselineCount, ltmSummarizedCountRef.current[targetSessionId] ?? 0)
    );
    const interval = clampLtmTurnInterval(ltmSettings?.turnInterval);
    const sliceStart =
      dialogMsgs.length - prevCount >= 2
        ? prevCount
        : Math.max(0, dialogMsgs.length - interval);
    const chunk = dialogMsgs.slice(sliceStart);
    const controller = new AbortController();
    summarizeAbortRef.current?.abort();
    summarizeAbortRef.current = controller;
    ltmBusyRef.current = true;
    setLtmSummarizing(true);
    try {
      const turns: LtmTurnInput[] = chunk.map((m) => ({
        speakerId: m.role === 'user' ? 'user' : targetCharId,
        speakerName: m.role === 'user' ? effectiveUserName : effectiveCharName,
        speakerKind: m.role === 'user' ? 'user' : 'char',
        content: m.content,
      }));
      const manualSettings = applyPresetSampling(settings, activePreset);
      const node = await summarizeTurnsWithLtmRouting({
        settings: manualSettings,
        ltmSettings,
        models,
        activePreset,
        scope: 'solo',
        sessionId: targetSessionId,
        sessionName: `${effectiveCharName} · ${targetSessionName}`,
        primaryCharId: targetCharId,
        turnRange: [sliceStart + 1, dialogMsgs.length],
        turns,
        participants: [
          { id: 'user', name: effectiveUserName, kind: 'user' },
          {
            id: targetCharId,
            name: effectiveCharName,
            kind: 'char',
          },
        ],
        userName: effectiveUserName,
        signal: controller.signal,
        onStatus: (msg) => setImportNotice(msg),
      });
      if (controller.signal.aborted) return;
      ltmSummarizedCountRef.current[targetSessionId] = Math.max(
        ltmSummarizedCountRef.current[targetSessionId] ?? 0,
        dialogMsgs.length
      );
      patchTargetSession(targetCharId, targetSessionId, (sess) => ({
        ...sess,
        ltmLastSummarizedCount: Math.max(
          sess.ltmLastSummarizedCount ?? 0,
          dialogMsgs.length
        ),
        updatedAt: nowTimeStamp(),
      }));
      onAddLtmMemory(node);
      setImportNotice(`장기기억 별자리 노드를 생성했습니다: "${node.title}"`);
      setTimeout(() => setImportNotice(null), 3500);
    } catch (err) {
      if ((err instanceof Error && err.name === 'AbortError') || controller.signal.aborted) {
        return;
      }
      setChatError(
        err instanceof Error ? err.message : '장기기억 요약 생성에 실패했습니다.'
      );
    } finally {
      if (summarizeAbortRef.current === controller) {
        summarizeAbortRef.current = null;
      }
      ltmBusyRef.current = false;
      setLtmSummarizing(false);
    }
  };

  const handleManualHypaSummarizeNow = async () => {
    if (!activeChar || !activeSession || !onAddLtmMemory || ltmBusyRef.current) return;
    const dialogMsgs = messages.filter((m) => !m.disabled && m.role !== 'system');
    if (dialogMsgs.length < 2) {
      setImportNotice('최소 2개 이상의 대화가 있어야 하이파메모리를 요약할 수 있습니다.');
      setTimeout(() => setImportNotice(null), 3000);
      return;
    }
    const targetCharId = activeChar.id;
    const targetSessionId = activeSession.id;
    const targetSessionName = activeSession.name;
    const hypaPreset = resolveActiveHypaPreset(ltmSettings);
    const sliceCount = Math.max(2, Math.min(dialogMsgs.length, hypaPreset.summaryIntervalTurns * 2));
    const sliceStart = Math.max(0, dialogMsgs.length - sliceCount);
    const chunk = dialogMsgs.slice(sliceStart);
    const controller = new AbortController();
    summarizeAbortRef.current?.abort();
    summarizeAbortRef.current = controller;
    ltmBusyRef.current = true;
    setLtmSummarizing(true);
    try {
      const turns: LtmTurnInput[] = chunk.map((m) => ({
        speakerId: m.role === 'user' ? 'user' : targetCharId,
        speakerName: m.role === 'user' ? effectiveUserName : effectiveCharName,
        speakerKind: m.role === 'user' ? 'user' : 'char',
        content: m.content,
      }));
      const hypaActivePreset: RisuPreset | undefined = hypaPreset.summaryPrompt?.trim()
        ? {
            id: hypaPreset.id,
            name: hypaPreset.name,
            sourceFormat: 'json',
            description: hypaPreset.description || '',
            systemTemplate: hypaPreset.summaryPrompt,
            postHistory: '',
            toggles: [],
            promptBlocks: [],
            regexScripts: [],
          }
        : undefined;
      const manualSettings = applyPresetSampling(settings, activePreset);
      const node = await summarizeTurnsWithLtmRouting({
        settings: manualSettings,
        ltmSettings,
        models,
        activePreset: hypaActivePreset,
        scope: 'solo',
        sessionId: targetSessionId,
        sessionName: `${effectiveCharName} · ${targetSessionName}`,
        primaryCharId: targetCharId,
        turnRange: [sliceStart + 1, dialogMsgs.length],
        turns,
        participants: [
          { id: 'user', name: effectiveUserName, kind: 'user' },
          { id: targetCharId, name: effectiveCharName, kind: 'char' },
        ],
        userName: effectiveUserName,
        signal: controller.signal,
        onStatus: (msg) => setImportNotice(msg),
      });
      if (controller.signal.aborted) return;
      ltmSummarizedCountRef.current[targetSessionId] = Math.max(
        ltmSummarizedCountRef.current[targetSessionId] ?? 0,
        dialogMsgs.length
      );
      patchTargetSession(targetCharId, targetSessionId, (sess) => ({
        ...sess,
        ltmLastSummarizedCount: Math.max(
          sess.ltmLastSummarizedCount ?? 0,
          dialogMsgs.length
        ),
        updatedAt: nowTimeStamp(),
      }));
      onAddLtmMemory(node);
      setImportNotice(`하이파메모리 요약 저장됨 (${hypaPreset.name}): "${node.title}"`);
      setTimeout(() => setImportNotice(null), 3500);
    } catch (err) {
      if ((err instanceof Error && err.name === 'AbortError') || controller.signal.aborted) {
        return;
      }
      setChatError(
        err instanceof Error ? err.message : '하이파메모리 요약 생성에 실패했습니다.'
      );
    } finally {
      if (summarizeAbortRef.current === controller) {
        summarizeAbortRef.current = null;
      }
      ltmBusyRef.current = false;
      setLtmSummarizing(false);
    }
  };

  const handleAttachChatImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      // Extract metadata from the raw file bytes BEFORE canvas resizing/re-encoding strips chunks/EXIF
      const extractedMeta = await extractImageMetadata(file);
      const dataUrl = await compressImageFileToDataUrl(file, 1280, 0.86);
      setPendingChatImage(dataUrl);
      setPendingChatImageMeta(extractedMeta);
      setPendingChatVisionAnalysis(null);
      setAttachMenuOpen(false);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : '이미지 파일을 불러오지 못했습니다.'
      );
    }
  };

  const handleSend = async (overrideText?: string) => {
    const rawDraft = (overrideText !== undefined ? overrideText : composerRef.current?.getText() ?? inputText).trim();
    if (
      (!rawDraft && !pendingChatImage) ||
      !activeChar ||
      isSending ||
      sendingLockRef.current
    ) {
      return;
    }
    const processedInput = applyRisuModuleRegexScripts(
      rawDraft,
      allRegexScripts,
      'editinput',
      {
        cbsCtx: {
          charName: effectiveCharName,
          userName: effectiveUserName,
          assets: [...(activeChar.assets || []), ...risuModBundle.assets],
          vars: {
            ...activeChar.risuVars,
            ...activeSession?.scriptState,
            ...mergedToggleValues,
          },
          role: 'user',
          card: activeChar,
          activeModuleNames: risuModBundle.enabledModuleNames,
        },
      }
    );
    const attachedForTurn = pendingChatImage || undefined;
    const metaForTurn = attachedForTurn ? pendingChatImageMeta || undefined : undefined;
    const visionForTurn = attachedForTurn ? pendingChatVisionAnalysis || undefined : undefined;
    const userTs = Date.now();
    const userMsg: ChatMessage = {
      id: `msg-${userTs}-u`,
      role: 'user',
      content: processedInput,
      ...(attachedForTurn ? { attachedImage: attachedForTurn } : {}),
      ...(metaForTurn ? { imageMeta: metaForTurn } : {}),
      ...(visionForTurn ? { visionAnalysis: visionForTurn } : {}),
      createdAt: new Date(userTs).toLocaleTimeString('ko-KR', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      timestamp: userTs,
    };

    let nextHistory = [...messages, userMsg];
    let inputScriptStatePatch: Record<string, string> | undefined;
    let shouldAbortCompletion = false;
    if (allTriggerScripts.length > 0) {
      const inputTrigRes = runRisuTriggers({
        mode: 'input',
        triggers: allTriggerScripts,
        messages: nextHistory,
        vars: {
          ...activeChar.risuVars,
          ...activeSession?.scriptState,
          ...mergedToggleValues,
        },
        charName: effectiveCharName,
        userName: effectiveUserName,
        card: activeChar,
        assets: [...(activeChar.assets || []), ...risuModBundle.assets],
        activeModuleNames: risuModBundle.enabledModuleNames,
        personaDesc: activePersona?.description,
        authorNote: activeSession?.authorNote,
      });
      if (inputTrigRes.messagesMutated) {
        nextHistory = inputTrigRes.messages as ChatMessage[];
      }
      if (Object.keys(inputTrigRes.mutatedVars).length > 0) {
        inputScriptStatePatch = inputTrigRes.mutatedVars;
      }
      if (inputTrigRes.alerts.length > 0) {
        setImportNotice(inputTrigRes.alerts.map((a) => a.message).join(' · '));
        setTimeout(() => setImportNotice(null), 4000);
      } else if (inputTrigRes.errors.length > 0) {
        setImportNotice(`트리거 실행 제한: ${inputTrigRes.errors[0]}`);
        setTimeout(() => setImportNotice(null), 4500);
      }
      if (inputTrigRes.stopPromptSending) {
        shouldAbortCompletion = true;
      }
    }
    updateMessagesInActiveSession(nextHistory, inputScriptStatePatch);
    composerRef.current?.clear();
    setInputText('');
    setPendingChatImage(null);
    setPendingChatImageMeta(null);
    setPendingChatVisionAnalysis(null);
    if (shouldAbortCompletion) {
      return;
    }

    if (!attachedForTurn && isDirectImageGenTriggerCommand(processedInput)) {
      const latestAssistant = [...messages]
        .reverse()
        .find((m) => !m.disabled && m.role === 'assistant');
      const extractedPrompt = latestAssistant
        ? extractPromptFromMessageCodeBlock(latestAssistant.content)
        : null;
      if (extractedPrompt) {
        await handleGenerateFromDirectPrompt(extractedPrompt, {
          appendAssistantMessage: true,
        });
        return;
      }
    }

    await runCompletionForHistory(nextHistory);
  };

  const clampLtmPatchForMessages = (nextMsgs: ChatMessage[]) => {
    const remDialogCount = nextMsgs.filter((m) => !m.disabled && m.role !== 'system').length;
    const prevSummarized = activeSession?.ltmLastSummarizedCount ?? 0;
    const clamped = Math.min(prevSummarized, remDialogCount);
    if (activeSession?.id) {
      ltmSummarizedCountRef.current[activeSession.id] = Math.min(
        ltmSummarizedCountRef.current[activeSession.id] ?? prevSummarized,
        remDialogCount
      );
    }
    return clamped < prevSummarized ? { ltmLastSummarizedCount: clamped } : undefined;
  };

  const performDeleteMessage = (msgId: string) => {
    if (!activeChar) return;
    const remaining = messages.filter((m) => m.id !== msgId);
    const deletedMessages = appendDeletedMessageIds(activeSession?.deletedMessages, [msgId]);
    updateMessagesInActiveSession(remaining, undefined, {
      ...clampLtmPatchForMessages(remaining),
      deletedMessages,
    });
  };

  const handleDeleteMessage = (msgId: string) => {
    if (!activeChar) return;
    if (settings.confirmBeforeDelete) {
      setPendingDeleteMsgId(msgId);
      return;
    }
    performDeleteMessage(msgId);
  };

  const handleToggleDisableMessage = (msgId: string) => {
    const nowMs = Date.now();
    const toggled = messages.map((m) =>
      m.id === msgId ? { ...m, disabled: !m.disabled, updatedAt: nowMs } : m
    );
    updateMessagesInActiveSession(toggled, undefined, clampLtmPatchForMessages(toggled));
  };

  const handleSaveEditedMessage = async (
    msgId: string,
    regenerateAfter = false
  ) => {
    const idx = messages.findIndex((m) => m.id === msgId);
    if (idx === -1) return;
    const nowMs = Date.now();
    const updated = messages.map((m) =>
      m.id === msgId ? { ...m, content: editingMsgDraft, updatedAt: nowMs } : m
    );
    setEditingMsgId(null);
    setEditingMsgDraft('');

    if (regenerateAfter) {
      const sliceEnd = updated[idx].role === 'user' ? idx + 1 : idx;
      const sliced = updated.slice(0, sliceEnd);
      const removedIds = updated.slice(sliceEnd).map((m) => m.id);
      const deletedMessages = appendDeletedMessageIds(
        activeSession?.deletedMessages,
        removedIds,
        nowMs
      );
      if (updated[idx].role === 'user' && msgId in deletedMessages) {
        delete deletedMessages[msgId];
      }
      updateMessagesInActiveSession(sliced, undefined, {
        ...clampLtmPatchForMessages(sliced),
        deletedMessages,
      });
      await runCompletionForHistory(sliced);
    } else {
      let nextDeleted = activeSession?.deletedMessages;
      if (nextDeleted && msgId in nextDeleted) {
        nextDeleted = { ...nextDeleted };
        delete nextDeleted[msgId];
      }
      updateMessagesInActiveSession(
        updated,
        undefined,
        nextDeleted ? { deletedMessages: nextDeleted } : undefined
      );
    }
  };

  const handleCopyMessage = async (msgId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsgId(msgId);
      setTimeout(() => setCopiedMsgId((cur) => (cur === msgId ? null : cur)), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleRegenerateLast = async () => {
    if (!activeChar || isSending || sendingLockRef.current || messages.length < 2) return;
    const last = messages[messages.length - 1];
    if (last.role !== 'assistant') return;
    const trimmed = messages.slice(0, -1);
    const deletedMessages = appendDeletedMessageIds(activeSession?.deletedMessages, [last.id]);
    updateMessagesInActiveSession(trimmed, undefined, {
      ...clampLtmPatchForMessages(trimmed),
      deletedMessages,
    });
    await runCompletionForHistory(trimmed, { isRegenerate: true });
  };

  const handleContinueLast = async () => {
    if (!activeChar || isSending || sendingLockRef.current || messages.length === 0) return;
    const last = messages[messages.length - 1];
    if (last.role !== 'assistant') {
      await runCompletionForHistory(messages);
      return;
    }
    await runCompletionForHistory(messages, { appendToLastAssistant: true });
  };

  const handleLoadLocalModel = async (model: LocalModel) => {
    if (!model.filePath || startingLocalLlm) return;
    setStartingLocalLlm(true);
    setChatError(null);
    try {
      const isLiteRt =
        model.format === 'LITERT' || /\.(litertlm|task)$/i.test(model.fileName);
      const nextRuntime = isLiteRt ? 'litert_native' : 'llama_native';
      // Skip unloading if the exact same local model and runtime are already selected
      if (
        settings.activeLlmRuntime === nextRuntime &&
        settings.activeLocalModelId === model.id
      ) {
        setImportNotice(`이미 선택된 로컬 모델입니다: ${model.name || model.fileName}`);
        setTimeout(() => setImportNotice(null), 2500);
        return;
      }
      // Lightweight selection: never blocks the UI with a manual Load wait;
      // the selected model auto-loads seamlessly when sending a message and auto-unloads when leaving Chat.
      if (isNative) {
        void unloadAllLocalLlm();
      }
      onUpdateSettings({
        activeLlmRuntime: nextRuntime,
        activeLocalModelId: model.id,
      });
      setImportNotice(
        `${model.fileName} 선택됨 — 메시지를 보내면 자동 로드되며 채팅을 나가면 메모리에서 자동 해제됩니다.`
      );
      setTimeout(() => setImportNotice(null), 4000);
    } finally {
      setStartingLocalLlm(false);
    }
  };

  const handleGenerateSceneImage = async (targetMessageId?: string) => {
    if (!activeChar || generatingSceneMsgId || messages.length === 0) return;

    const targetIdx = targetMessageId
      ? messages.findIndex((m) => m.id === targetMessageId)
      : (() => {
          for (let i = messages.length - 1; i >= 0; i--) {
            if (!messages[i].disabled) return i;
          }
          return messages.length - 1;
        })();

    if (targetIdx < 0 || !messages[targetIdx] || !activeSession) return;
    const targetMsg = messages[targetIdx];
    const targetCharId = activeChar.id;
    const targetSessionId = activeSession.id;

    const controller = new AbortController();
    sceneAbortRef.current = controller;
    setGeneratingSceneMsgId(targetMsg.id);
    setSceneProgress(null);
    setSceneGenDims({
      width: Math.max(256, settings.imgWidth || 832),
      height: Math.max(256, settings.imgHeight || 1216),
    });
    setSceneGenStatus('현재 대화 장면 프롬프트 추출 중...');
    setChatError(null);

    const handleSceneProgress = (p: ImageGenerationProgress) => {
      setSceneProgress((prev) => ({
        ...prev,
        ...p,
        previewDataUrl: p.previewDataUrl || prev?.previewDataUrl,
        accelerator: p.accelerator || prev?.accelerator,
      }));
    };

    try {
      const recentSlice = messages
        .slice(Math.max(0, targetIdx - 3), targetIdx + 1)
        .filter((m) => !m.disabled)
        .map((m) => {
          const cleanText = m.content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          return `${m.role === 'user' ? effectiveUserName : effectiveCharName}: ${cleanText.slice(0, 420)}`;
        })
        .join('\n');

      const activeOutfit =
        activeChar.activeOutfitId === '__none__'
          ? null
          : (activeChar.visualOutfits || []).find((o) => o.id === activeChar.activeOutfitId) ||
            activeChar.visualOutfits?.[0] ||
            null;

      // Ensure local/auxiliary LLM is loaded if prompt extraction needs it, then schedule idle unload
      const scenePrompt = await runWithAuxiliaryRouting({
        baseSettings: settings,
        models,
        taskKind: 'scene_prompt',
        signal: controller.signal,
        onStatus: (msg) => setSceneGenStatus(msg),
        activityLabel: '이미지 프롬프트 작성 중…',
        task: (routedSettings, auxSignal, meta) =>
          buildScenePromptFromChat(routedSettings, {
            charName: effectiveCharName,
            charAppearance: [activeChar.description, activeChar.personality]
              .filter(Boolean)
              .join('\n'),
            fixedAppearance: activeChar.visualAppearance?.trim() || undefined,
            selectedOutfitName: activeOutfit?.name,
            selectedOutfitPrompt: activeOutfit?.prompt?.trim() || undefined,
            recentDialogue: recentSlice || targetMsg.content.slice(0, 400),
            signal: auxSignal,
            rethrowOnLlmError: meta.usedAuxModel,
          }),
      });

      if (controller.signal.aborted) return;

      const activeLanaPreset = resolveActiveLanaPrefixPreset(settings);
      const baseThreeStage = assembleThreeStageImagePrompt({
        prefix: activeLanaPreset.prefix,
        fixedAppearance: activeChar.visualAppearance?.trim() || '',
        selectedOutfit: (activeOutfit?.prompt || activeOutfit?.name || '').trim(),
        scenePrompt,
      });
      const finalPrompt = activeLanaPreset.suffix
        ? composePromptWithLanaPreset(baseThreeStage, { suffix: activeLanaPreset.suffix })
        : baseThreeStage;
      // Always remember the assembled Positive Prompt in Image Studio settings
      onUpdateSettings({ imgPositivePrompt: finalPrompt });

      const toolLabelMap: Record<EngineSettings['imageBackend'], string> = {
        sd: '온디바이스 이미지',
        comfyui: 'ComfyUI',
        forge: 'WebUI Forge Neo',
        openrouter: 'OpenRouter',
        novelai: 'NovelAI V5',
        custom_api: '커스텀 API',
      };
      const activeToolLabel = toolLabelMap[settings.imageBackend] || settings.imageBackend;

      setSceneGenStatus(`${activeToolLabel}로 장면 이미지 생성 중...`);

      // Preserve external tool/workflow Model & LoRA settings; pass prompt + seed only
      const res = await runWithImageBackendLifecycle(
        settings,
        () =>
          generateStudioImage(settings, {
            prompt: finalPrompt,
            negativePrompt: settings.imgNegativePrompt,
            promptOnly: true,
            overrideComfyWorkflowJson: activeChar.comfyWorkflowJson?.trim() || undefined,
            overrideComfyWorkflowName: activeChar.comfyWorkflowName?.trim() || undefined,
            comfyPromptMode: activeChar.comfyPromptMode || 'append',
            overrideComfyWorkflowOverrides: activeChar.comfyWorkflowOverrides,
            signal: controller.signal,
            onProgress: handleSceneProgress,
          }),
        {
          onStatus: (msg) => setSceneGenStatus(`${activeToolLabel} · ${msg}`),
          signal: controller.signal,
          activityLabel: `${activeToolLabel} 생성 중…`,
        }
      );

      if (controller.signal.aborted) {
        revokePcServerObjectUrl(res.dataUrl);
        return;
      }

      let persistedDataUrl = res.dataUrl;
      let dims = { width: 0, height: 0 };
      try {
        dims = await probeImageDimensions(res.dataUrl);
        persistedDataUrl = await persistableImageDataUrlFromUrl(res.dataUrl);
      } finally {
        revokePcServerObjectUrl(res.dataUrl);
      }

      patchTargetSession(targetCharId, targetSessionId, (sess) => ({
        ...sess,
        messages: sess.messages.map((m) =>
          m.id === targetMsg.id ? { ...m, attachedImage: persistedDataUrl, updatedAt: Date.now() } : m
        ),
        updatedAt: nowTimeStamp(),
      }));

      await saveGalleryImageToIdb(
        {
          id: `chat-img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: persistedDataUrl,
          mediaType: 'image',
          prompt: finalPrompt,
          negativePrompt: settings.imgNegativePrompt,
          width: dims.width,
          height: dims.height,
          steps: settings.imgSteps,
          cfgScale: settings.imgCfgScale,
          sampler: settings.imgSampler,
          seed: res.seed,
          model: res.model,
          backend: res.backend,
          source: 'chat',
          createdAt: new Date().toISOString(),
        },
        { force: true }
      );
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('kora:gallery-updated', { detail: { addedCount: 1 } })
        );
      }

      setImportNotice('장면 이미지를 생성하고 통합 갤러리에 저장했습니다.');
      setTimeout(() => setImportNotice(null), 4000);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setImportNotice('장면 이미지 생성이 취소되었습니다.');
        setTimeout(() => setImportNotice(null), 2500);
      } else {
        setChatError(
          err instanceof Error ? err.message : '대화 장면 이미지 생성에 실패했습니다.'
        );
      }
    } finally {
      sceneAbortRef.current = null;
      setGeneratingSceneMsgId(null);
      setSceneGenStatus(null);
      setSceneProgress(null);
      setSceneGenDims(null);
    }
  };

  const handleGenerateFromDirectPrompt = async (
    rawCodePrompt: string,
    options?: { targetMessageId?: string; appendAssistantMessage?: boolean }
  ) => {
    if (!activeChar || !activeSession || generatingSceneMsgId) return;
    const cleanPrompt = rawCodePrompt.trim();
    if (!cleanPrompt) return;

    const targetCharId = activeChar.id;
    const targetSessionId = activeSession.id;
    const targetMsgId = options?.targetMessageId;
    const activeRunKey = targetMsgId || `direct-gen-${Date.now()}`;

    const controller = new AbortController();
    sceneAbortRef.current = controller;
    setGeneratingSceneMsgId(activeRunKey);
    setSceneProgress(null);
    setSceneGenDims({
      width: Math.max(256, settings.imgWidth || 832),
      height: Math.max(256, settings.imgHeight || 1216),
    });
    setChatError(null);

    const handleDirectProgress = (p: ImageGenerationProgress) => {
      setSceneProgress((prev) => ({
        ...prev,
        ...p,
        previewDataUrl: p.previewDataUrl || prev?.previewDataUrl,
        accelerator: p.accelerator || prev?.accelerator,
      }));
    };

    try {
      // Preserve extracted prompt as-is (do NOT force character Base appearance); apply active Lana prefix/suffix preset
      const activeLanaPreset = resolveActiveLanaPrefixPreset(settings);
      const finalPrompt =
        activeLanaPreset.prefix || activeLanaPreset.suffix
          ? composePromptWithLanaPreset(cleanPrompt, activeLanaPreset)
          : cleanPrompt;
      onUpdateSettings({ imgPositivePrompt: finalPrompt });

      const toolLabelMap: Record<EngineSettings['imageBackend'], string> = {
        sd: '온디바이스 이미지',
        comfyui: 'ComfyUI',
        forge: 'WebUI Forge Neo',
        openrouter: 'OpenRouter',
        novelai: 'NovelAI V5',
        custom_api: '커스텀 API',
      };
      const activeToolLabel = toolLabelMap[settings.imageBackend] || settings.imageBackend;
      setSceneGenStatus(`${activeToolLabel}로 프롬프트 바로 생성 중...`);

      const res = await runWithImageBackendLifecycle(
        settings,
        () =>
          generateStudioImage(settings, {
            prompt: finalPrompt,
            negativePrompt: settings.imgNegativePrompt,
            promptOnly: true,
            overrideComfyWorkflowJson: activeChar.comfyWorkflowJson?.trim() || undefined,
            overrideComfyWorkflowName: activeChar.comfyWorkflowName?.trim() || undefined,
            comfyPromptMode: activeChar.comfyPromptMode || 'append',
            overrideComfyWorkflowOverrides: activeChar.comfyWorkflowOverrides,
            signal: controller.signal,
            onProgress: handleDirectProgress,
          }),
        {
          onStatus: (msg) => setSceneGenStatus(`${activeToolLabel} · ${msg}`),
          signal: controller.signal,
          activityLabel: `${activeToolLabel} 바로 생성 중…`,
        }
      );

      if (controller.signal.aborted) {
        revokePcServerObjectUrl(res.dataUrl);
        return;
      }

      let persistedDirectUrl = res.dataUrl;
      let dims = { width: 0, height: 0 };
      try {
        dims = await probeImageDimensions(res.dataUrl);
        persistedDirectUrl = await persistableImageDataUrlFromUrl(res.dataUrl);
      } finally {
        revokePcServerObjectUrl(res.dataUrl);
      }

      if (targetMsgId && !options?.appendAssistantMessage) {
        patchTargetSession(targetCharId, targetSessionId, (sess) => ({
          ...sess,
          messages: sess.messages.map((m) =>
            m.id === targetMsgId ? { ...m, attachedImage: persistedDirectUrl, updatedAt: Date.now() } : m
          ),
          updatedAt: nowTimeStamp(),
        }));
      } else {
        const imgTs = Date.now();
        const assistantImageMsg: ChatMessage = {
          id: `msg-${imgTs}-a-gen`,
          role: 'assistant',
          content: `프롬프트를 바탕으로 이미지를 생성했습니다.\n\n\`\`\`prompt\n${finalPrompt}\n\`\`\``,
          attachedImage: persistedDirectUrl,
          createdAt: new Date(imgTs).toLocaleTimeString('ko-KR', {
            hour: '2-digit',
            minute: '2-digit',
          }),
          timestamp: imgTs,
        };
        patchTargetSession(targetCharId, targetSessionId, (sess) => ({
          ...sess,
          messages: [...sess.messages, assistantImageMsg],
          updatedAt: nowTimeStamp(),
        }));
      }

      await saveGalleryImageToIdb(
        {
          id: `chat-direct-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: persistedDirectUrl,
          mediaType: 'image',
          prompt: finalPrompt,
          negativePrompt: settings.imgNegativePrompt,
          width: dims.width,
          height: dims.height,
          steps: settings.imgSteps,
          cfgScale: settings.imgCfgScale,
          sampler: settings.imgSampler,
          seed: res.seed,
          model: res.model,
          backend: res.backend,
          source: 'chat',
          createdAt: new Date().toISOString(),
        },
        { force: true }
      );
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('kora:gallery-updated', { detail: { addedCount: 1 } })
        );
      }

      setImportNotice('프롬프트로 이미지를 바로 생성하고 통합 갤러리에 저장했습니다.');
      setTimeout(() => setImportNotice(null), 4000);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setImportNotice('이미지 생성이 취소되었습니다.');
        setTimeout(() => setImportNotice(null), 2500);
      } else {
        setChatError(
          err instanceof Error ? err.message : '프롬프트 바로 생성에 실패했습니다.'
        );
      }
    } finally {
      sceneAbortRef.current = null;
      setGeneratingSceneMsgId(null);
      setSceneGenStatus(null);
      setSceneProgress(null);
      setSceneGenDims(null);
    }
  };

  const openApplyToCharacterModal = (payload: {
    positivePrompt: string;
    meta?: ExtractedImageMeta;
  }) => {
    if (!activeChar) return;
    setApplyAppearanceMode(payload.positivePrompt.trim() ? 'replace' : 'skip');
    setApplyAddOutfit(false);
    setApplyOutfitName('참조 이미지 스타일');
    setApplyComfyModelsLoras(
      Boolean(
        activeChar.comfyWorkflowJson?.trim() &&
          payload.meta &&
          (payload.meta.models.length > 0 || payload.meta.loras.length > 0)
      )
    );
    setApplyToCharModalState(payload);
  };

  const handleConfirmApplyToCharacter = () => {
    if (!activeChar || !applyToCharModalState) return;
    const { positivePrompt, meta } = applyToCharModalState;
    const cleanPrompt = positivePrompt.trim();
    const updatedChar: CharacterCard = { ...activeChar };
    const appliedNotes: string[] = [];

    if (cleanPrompt && applyAppearanceMode === 'replace') {
      updatedChar.visualAppearance = cleanPrompt;
      appliedNotes.push('고정 외형 덮어쓰기');
    } else if (cleanPrompt && applyAppearanceMode === 'append') {
      updatedChar.visualAppearance = assembleThreeStageImagePrompt({
        prefix: activeChar.visualAppearance || '',
        scenePrompt: cleanPrompt,
      });
      appliedNotes.push('고정 외형 추가');
    }

    if (cleanPrompt && applyAddOutfit) {
      const outfitId = `outfit-${Date.now()}`;
      const outfitName = applyOutfitName.trim() || '참조 스타일';
      updatedChar.visualOutfits = [
        ...(activeChar.visualOutfits || []),
        { id: outfitId, name: outfitName, prompt: cleanPrompt },
      ];
      updatedChar.activeOutfitId = outfitId;
      appliedNotes.push(`의상 "${outfitName}" 추가`);
    }

    if (
      applyComfyModelsLoras &&
      activeChar.comfyWorkflowJson?.trim() &&
      meta &&
      (meta.models.length > 0 || meta.loras.length > 0)
    ) {
      const parsed = parseComfyWorkflowJson(activeChar.comfyWorkflowJson);
      if (parsed.apiGraph) {
        const nextOverrides = buildComfyOverridesFromExtractedSpec(
          parsed.apiGraph,
          comfySchemaCache,
          {
            models: meta.models.map((m) => ({ role: m.role, name: m.name })),
            loras: meta.loras,
          },
          activeChar.comfyWorkflowOverrides
        );
        if (nextOverrides) {
          updatedChar.comfyWorkflowOverrides = nextOverrides;
          appliedNotes.push('워크플로우 모델/LoRA 반영');
        }
      }
    }

    onUpdateCharacter(updatedChar);
    setApplyToCharModalState(null);
    setImportNotice(
      appliedNotes.length > 0
        ? `캐릭터 '${activeChar.name}'에 반영했습니다 (${appliedNotes.join(' · ')}).`
        : '변경된 항목이 없습니다.'
    );
    setTimeout(() => setImportNotice(null), 3500);
  };

  const handleGenerateFromAnalysis = async (spec: {
    prompt: string;
    negativePrompt: string;
    width: number;
    height: number;
    steps: number;
    cfgScale: number;
    sampler: string;
    scheduler: string;
    seed: number;
    comfyOverride?: MetaGenerateSubmission['comfyOverride'];
    sourceLabel?: string;
  }) => {
    if (!activeChar || !activeSession || generatingSceneMsgId) return;

    const targetCharId = activeChar.id;
    const targetSessionId = activeSession.id;
    const controller = new AbortController();
    sceneAbortRef.current = controller;
    const syntheticRunId = `gen-ref-${Date.now()}`;
    setGeneratingSceneMsgId(syntheticRunId);
    setSceneProgress(null);
    setSceneGenDims({
      width: Math.max(256, spec.width || settings.imgWidth || 832),
      height: Math.max(256, spec.height || settings.imgHeight || 1216),
    });

    const toolLabelMap: Record<EngineSettings['imageBackend'], string> = {
      sd: '온디바이스 이미지',
      comfyui: 'ComfyUI',
      forge: 'WebUI Forge Neo',
      openrouter: 'OpenRouter',
      novelai: 'NovelAI V5',
      custom_api: '커스텀 API',
    };
    const activeToolLabel = toolLabelMap[settings.imageBackend] || settings.imageBackend;
    setSceneGenStatus(`${activeToolLabel}로 참조 기반 이미지 생성 중...`);
    setChatError(null);

    const genSettings: EngineSettings = {
      ...settings,
      imgWidth: spec.width,
      imgHeight: spec.height,
      imgSteps: spec.steps,
      imgCfgScale: spec.cfgScale,
      imgSampler: spec.sampler || settings.imgSampler,
      imgScheduler: spec.scheduler || settings.imgScheduler,
      imgSeed: spec.seed,
      imgNegativePrompt: spec.negativePrompt,
    };

    try {
      const res = await runWithImageBackendLifecycle(
        genSettings,
        () =>
          generateStudioImage(genSettings, {
            prompt: spec.prompt,
            negativePrompt: spec.negativePrompt,
            promptOnly: false,
            overrideComfyWorkflowJson: activeChar.comfyWorkflowJson?.trim() || undefined,
            overrideComfyWorkflowName: activeChar.comfyWorkflowName?.trim() || undefined,
            overrideComfyWorkflowOverrides: activeChar.comfyWorkflowOverrides,
            comfyDynamicModelLoraOverride: spec.comfyOverride,
            comfyApplyGenerationParams: true,
            signal: controller.signal,
            onProgress: (p) => {
              setSceneProgress((prev) => ({
                ...prev,
                ...p,
                previewDataUrl: p.previewDataUrl || prev?.previewDataUrl,
                accelerator: p.accelerator || prev?.accelerator,
              }));
            },
          }),
        {
          onStatus: (msg) => setSceneGenStatus(`${activeToolLabel} · ${msg}`),
          signal: controller.signal,
          activityLabel: `${activeToolLabel} 생성 중…`,
        }
      );

      if (controller.signal.aborted) {
        revokePcServerObjectUrl(res.dataUrl);
        return;
      }

      let persistedRefUrl = res.dataUrl;
      let dims = { width: 0, height: 0 };
      try {
        dims = await probeImageDimensions(res.dataUrl);
        persistedRefUrl = await persistableImageDataUrlFromUrl(res.dataUrl);
      } finally {
        revokePcServerObjectUrl(res.dataUrl);
      }
      const resultMetaRaw = extractImageMetadataFromDataUrl(persistedRefUrl);
      const fallbackResultMeta: ExtractedImageMeta =
        resultMetaRaw && resultMetaRaw.hasMetadata
          ? resultMetaRaw
          : {
              hasMetadata: true,
              sourceFormat:
                res.backend === 'comfyui'
                  ? 'comfyui'
                  : res.backend === 'novelai'
                    ? 'novelai'
                    : 'a1111',
              positivePrompt: spec.prompt,
              negativePrompt: spec.negativePrompt,
              model: res.model,
              models: res.model ? [{ name: res.model, role: 'model' }] : [],
              loras: (spec.comfyOverride?.loras || [])
                .filter((l) => l.enabled && l.name)
                .map((l) => ({
                  name: l.name,
                  strength: l.strength,
                  ...(l.strengthClip !== undefined ? { strengthClip: l.strengthClip } : {}),
                  enabled: true,
                })),
              width: dims.width,
              height: dims.height,
              steps: spec.steps,
              cfgScale: spec.cfgScale,
              sampler: spec.sampler,
              scheduler: spec.scheduler,
              seed: res.seed,
            };

      const genImgTs = Date.now();
      const generatedMsg: ChatMessage = {
        id: `msg-${genImgTs}-img`,
        role: 'assistant',
        content: spec.sourceLabel || `${activeToolLabel} 참조 설정으로 생성한 이미지입니다.`,
        attachedImage: persistedRefUrl,
        imageMeta: fallbackResultMeta,
        createdAt: new Date(genImgTs).toLocaleTimeString('ko-KR', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        timestamp: genImgTs,
        modelUsed: res.model,
      };

      patchTargetSession(targetCharId, targetSessionId, (sess) => ({
        ...sess,
        messages: [...sess.messages, generatedMsg],
        updatedAt: nowTimeStamp(),
      }));

      const resolvedGallerySource: GallerySourceType =
        res.backend === 'comfyui' || res.backend === 'forge' || res.backend === 'sd'
          ? 'webui'
          : 'chat';

      await saveGalleryImageToIdb(
        {
          id: `chat-ref-img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: persistedRefUrl,
          mediaType: 'image',
          prompt: spec.prompt,
          negativePrompt: spec.negativePrompt,
          width: dims.width,
          height: dims.height,
          steps: spec.steps,
          cfgScale: spec.cfgScale,
          sampler: spec.sampler,
          seed: res.seed,
          model: res.model,
          backend: res.backend,
          source: resolvedGallerySource,
          createdAt: new Date().toISOString(),
        },
        { force: true }
      );
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('kora:gallery-updated', { detail: { addedCount: 1 } })
        );
      }

      setImportNotice('참조 이미지 설정으로 생성하고 통합 갤러리에 저장했습니다.');
      setTimeout(() => setImportNotice(null), 4000);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setImportNotice('이미지 생성이 취소되었습니다.');
        setTimeout(() => setImportNotice(null), 2500);
      } else {
        setChatError(
          err instanceof Error ? err.message : '이미지 생성 중 오류가 발생했습니다.'
        );
      }
    } finally {
      sceneAbortRef.current = null;
      setGeneratingSceneMsgId(null);
      setSceneGenStatus(null);
      setSceneProgress(null);
      setSceneGenDims(null);
    }
  };

  const openNewPersonaForm = () => {
    setEditingPersonaId('__new__');
    setPersonaFormName('');
    setPersonaFormMemo('');
    setPersonaFormDesc('');
  };

  const openEditPersonaForm = (p: UserPersona) => {
    setEditingPersonaId(p.id);
    setPersonaFormName(p.name);
    setPersonaFormMemo(p.memo);
    setPersonaFormDesc(p.description);
  };

  const handleSavePersonaForm = () => {
    const trimmedName = personaFormName.trim();
    if (!trimmedName) return;
    const nowLabel = new Date().toISOString();
    if (editingPersonaId === '__new__') {
      const created: UserPersona = {
        id: `persona-${Date.now()}`,
        name: trimmedName,
        memo: personaFormMemo.trim(),
        description: personaFormDesc.trim(),
        updatedAt: nowLabel,
      };
      onAddPersona(created);
      onUpdateSettings({ userPersonaName: created.name });
    } else if (editingPersonaId) {
      const updated: UserPersona = {
        id: editingPersonaId,
        name: trimmedName,
        memo: personaFormMemo.trim(),
        description: personaFormDesc.trim(),
        updatedAt: nowLabel,
      };
      onUpdatePersona(updated);
      if (activePersona?.id === updated.id) {
        onUpdateSettings({ userPersonaName: updated.name });
      }
    }
    setEditingPersonaId(null);
  };

  const updatePresetToggleField = (
    toggleId: string,
    patch: Partial<PresetToggle>,
    isCharModule = false
  ) => {
    if (isCharModule) {
      if (!activeChar) return;
      const nextList = (activeChar.moduleToggles || []).map((t) =>
        t.id === toggleId ? { ...t, ...patch } : t
      );
      const nextVals: Record<string, string> = {
        ...activeChar.moduleToggleValues,
      };
      const changed = nextList.find((t) => t.id === toggleId);
      if (changed) {
        if (
          changed.kind === 'select' ||
          changed.kind === 'text' ||
          changed.kind === 'number'
        ) {
          nextVals[changed.key] = changed.value ?? '0';
        } else {
          nextVals[changed.key] = changed.enabled ? '1' : '0';
        }
      }
      onUpdateCharacter({
        ...activeChar,
        moduleToggles: nextList,
        moduleToggleValues: nextVals,
      });
      return;
    }

    if (!activePreset) return;
    const nextList = activePreset.toggles.map((t) =>
      t.id === toggleId ? { ...t, ...patch } : t
    );
    const nextVals: Record<string, string> = {
      ...activePreset.toggleValues,
    };
    const changed = nextList.find((t) => t.id === toggleId);
    if (changed) {
      if (
        changed.kind === 'select' ||
        changed.kind === 'text' ||
        changed.kind === 'number'
      ) {
        nextVals[changed.key] = changed.value ?? '0';
      } else {
        nextVals[changed.key] = changed.enabled ? '1' : '0';
      }
    }
    let nextBlocks = activePreset.promptBlocks;
    if (changed && Array.isArray(activePreset.promptBlocks)) {
      const targetBlockId = changed.promptBlockId;
      const targetLabel = changed.label;
      const canMatchByLabel = !activePreset.customToggleSpec;
      nextBlocks = activePreset.promptBlocks.map((b) => {
        if (targetBlockId && b.id === targetBlockId) {
          return { ...b, enabled: Boolean(changed.enabled) };
        }
        if (!targetBlockId && canMatchByLabel && b.name === targetLabel) {
          return { ...b, enabled: Boolean(changed.enabled) };
        }
        return b;
      });
    }
    onUpdatePreset({
      ...activePreset,
      toggles: nextList,
      toggleValues: nextVals,
      ...(nextBlocks ? { promptBlocks: nextBlocks } : {}),
    });
  };

  const toggleRegexScript = (scriptId: string, isCharScript: boolean) => {
    if (isCharScript && activeChar) {
      onUpdateCharacter({
        ...activeChar,
        regexScripts: activeChar.regexScripts.map((r) =>
          r.id === scriptId ? { ...r, enabled: !r.enabled } : r
        ),
      });
    } else if (activePreset) {
      onUpdatePreset({
        ...activePreset,
        regexScripts: activePreset.regexScripts.map((r) =>
          r.id === scriptId ? { ...r, enabled: !r.enabled } : r
        ),
      });
    }
  };

  const interactivePresetToggleCount = (activePreset?.toggles || []).filter(
    (t) => t.kind !== 'divider' && t.kind !== 'group' && t.kind !== 'caption'
  ).length;
  const interactiveModuleToggleCount = (activeChar?.moduleToggles || []).filter(
    (t) => t.kind !== 'divider' && t.kind !== 'group' && t.kind !== 'caption'
  ).length;
  const activeToggleCount = (activePreset?.toggles || []).filter(
    (t) =>
      t.kind !== 'divider' &&
      t.kind !== 'group' &&
      t.kind !== 'caption' &&
      (t.kind === 'select' ? Boolean(t.value && t.value !== '0') : t.enabled)
  ).length;
  const activeRegexCount = allRegexScripts.filter((r) => r.enabled).length;

  const renderToggleControlList = (list: PresetToggle[], isCharModule: boolean) => (
    <PresetToggleControlList
      toggles={list}
      filterQuery={presetFilter}
      onUpdateToggle={(toggleId, patch) =>
        updatePresetToggleField(toggleId, patch, isCharModule)
      }
    />
  );

  const emotionFxEnabled = settings.emotionEngineEnabled !== false;
  const showSensitive = Boolean(settings.showSensitiveContent);
  const latestMsgEmotion = (() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'assistant' && messages[i].emotion?.key) {
        return messages[i].emotion;
      }
    }
    return null;
  })();
  const activeChatEmotion = emotionFxEnabled
    ? (isSending && liveStreamEmotion) || activeSession?.lastEmotion || latestMsgEmotion || null
    : null;
  const activeEmotionDef = activeChatEmotion
    ? getEmotionDefinition(activeChatEmotion.key)
    : null;
  const headerAvatarResolved = resolveExpressionImageForEmotion(
    activeChar,
    activeChatEmotion?.key,
    { showSensitiveContent: showSensitive }
  );
  const auraOpacity =
    emotionFxEnabled && activeEmotionDef && activeEmotionDef.key !== 'neutral'
      ? Math.min(1, 0.55 + (activeChatEmotion?.intensity ?? 0.7) * 0.45)
      : 0;

  const messageRowActionsRef = useRef<ChatMessageRowActions>(null as unknown as ChatMessageRowActions);
  messageRowActionsRef.current = {
    onEditingDraftChange: (draft) => setEditingMsgDraft(draft),
    onCancelEdit: () => {
      setEditingMsgId(null);
      setEditingMsgDraft('');
    },
    onSaveEditedMessage: (msgId, resend) => void handleSaveEditedMessage(msgId, resend),
    onStartEdit: (msgId, content) => {
      setEditingMsgId(msgId);
      setEditingMsgDraft(content);
    },
    onToggleThinking: (msgId) =>
      setExpandedThinkingIds((prev) => ({
        ...prev,
        [msgId]: !prev[msgId],
      })),
    onCardButtonClick: handleCardButtonClick,
    onGenerateCodePrompt: (code, targetMessageId) =>
      void handleGenerateFromDirectPrompt(code, { targetMessageId }),
    onPreviewChatImage: (payload) => setPreviewChatImage(payload),
    onOpenMetaGenerate: (meta, imageDataUrl) =>
      setMetaGenerateModalState({ meta, imageDataUrl }),
    onGenerateFromVision: (analysis) => {
      void handleGenerateFromAnalysis({
        prompt: analysis.positivePrompt,
        negativePrompt: analysis.negativePrompt,
        width: analysis.suggestedWidth,
        height: analysis.suggestedHeight,
        steps: settings.imgSteps,
        cfgScale: settings.imgCfgScale,
        sampler: settings.imgSampler,
        scheduler: settings.imgScheduler,
        seed: -1,
        sourceLabel: `비전 분석(${analysis.styleLabel}) 기반 유사 이미지`,
      });
    },
    onVisionAnalyzed: (msgId, analysis) => {
      if (!activeChar || !activeSession) return;
      patchTargetSession(activeChar.id, activeSession.id, (sess) => ({
        ...sess,
        messages: sess.messages.map((m) =>
          m.id === msgId ? { ...m, visionAnalysis: analysis } : m
        ),
      }));
    },
    onApplyToCharacter: openApplyToCharacterModal,
    onOpenModelSheet: () => setModelSheetOpen(true),
    onSwipeGreeting: handleSwipeGreeting,
    onRegenerateLast: () => void handleRegenerateLast(),
    onContinueLast: () => void handleContinueLast(),
    onGenerateSceneImage: (msgId) => void handleGenerateSceneImage(msgId),
    onRerunLastUser: () => void runCompletionForHistory(messages),
    onCopyMessage: (msgId, text) => void handleCopyMessage(msgId, text),
    onToggleDisableMessage: handleToggleDisableMessage,
    onBranchSessionAt: handleBranchSessionAt,
    onDeleteMessage: handleDeleteMessage,
    onMlKitNotice: showMlKitToast,
  };

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden relative">
      {/* Hidden file inputs */}
      <input
        ref={charFileInputRef}
        type="file"
        className="hidden"
        onChange={handleImportCharacter}
      />
      <input
        ref={presetFileInputRef}
        type="file"
        className="hidden"
        onChange={handleImportPreset}
      />
      <input
        ref={charxFileInputRef}
        type="file"
        className="hidden"
        onChange={handleImportCharxModule}
      />

      {/* Left Character & Card Rail */}
      <aside
        className={`${
          charDrawerOpen
            ? 'fixed inset-y-0 left-0 z-50 flex w-80 max-w-[88vw] shadow-2xl'
            : 'hidden'
        } lg:static lg:z-auto lg:flex lg:w-76 lg:shrink-0 flex-col kora-glass-sidebar border-r border-slate-200/60 dark:border-white/[0.08]`}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-slate-200/60 dark:border-white/[0.08]">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              캐릭터 카드
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              CharX · ST v2/v3 · .risum
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => charFileInputRef.current?.click()}
              className="kora-btn-primary h-9 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              카드 가져오기
            </button>
            <button
              type="button"
              onClick={() => setCharDrawerOpen(false)}
              className="kora-btn-glass lg:hidden h-9 w-9 flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-300 shrink-0"
              aria-label="캐릭터 목록 닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {characters.map((card) => {
            const isSelected = card.id === activeChar?.id;
            const chatCount = (sessionsByChar[card.id] || []).length || 1;
            return (
              <div
                key={card.id}
                className={`group flex items-start gap-2 p-2.5 rounded-xl transition-all border ${
                  isSelected
                    ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent-border)] shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]'
                    : 'bg-transparent border-transparent hover:bg-white/45 dark:hover:bg-white/[0.05] hover:border-slate-200/60 dark:hover:border-white/[0.08]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectChar(card.id);
                    setCharDrawerOpen(false);
                  }}
                  className="flex items-start gap-3 min-w-0 flex-1 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kora-accent)] rounded-lg"
                >
                  <CharacterAvatar
                    src={card.avatar}
                    charId={card.id}
                    fallbackLabel={card.name}
                    alt={card.name}
                    position={card.avatarPosition}
                    className="kora-glass-tile w-12 h-12 rounded-xl shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {card.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {card.subtitle}
                    </p>
                    <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 mt-1 truncate tabular-nums">
                      채팅 {chatCount} · 로어북 {card.lorebook.length} · 정규식 {card.regexScripts.length}
                    </p>
                  </div>
                </button>
                {characters.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeleteCharacter(card.id)}
                    className="opacity-60 sm:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1.5 text-slate-400 hover:text-rose-500 transition-opacity shrink-0"
                    aria-label="캐릭터 삭제"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Active Preset & Local RAG Summary */}
        <div className="p-3 pb-[max(0.75rem,var(--safe-bottom))] border-t border-slate-200/60 dark:border-white/[0.08] space-y-2">
          <button
            type="button"
            onClick={() => setPresetModalOpen(true)}
            className="kora-glass-tile w-full min-h-[44px] flex items-center justify-between px-3 py-2 rounded-xl hover:border-[var(--kora-accent-border)] transition-colors text-left"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activePreset ? activePreset.name : '프리셋 사용 안 함'}
              </p>
              <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                {activePreset
                  ? `토글 ${activeToggleCount} · 정규식 ${activeRegexCount}`
                  : `프리셋 꺼짐 · CharX 정규식 ${activeRegexCount}`}
              </p>
            </div>
            <Sliders className="w-4 h-4 text-[var(--kora-accent)] shrink-0 ml-2" />
          </button>

          <div className="flex items-center justify-between text-[12px] text-slate-500 dark:text-slate-400 px-1">
            <span className="flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
              통합 계층형 RAG
            </span>
            <RagContextBadge
              result={lastTurnRagResult || unifiedRagResult}
              ragEnabled={charxEnabled || Boolean(ltmSettings?.enabled)}
              label="청크"
              compact
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-[12px] text-slate-500 dark:text-slate-400 px-1">
            <span className="truncate">
              컨텍스트
              {contextUsage.windowedOutCount > 0 && contextUsage.trimmedCount > 0
                ? ` (${contextUsage.windowedOutCount}턴 LTM · ${contextUsage.trimmedCount}턴 정리)`
                : contextUsage.windowedOutCount > 0
                  ? ` (${contextUsage.windowedOutCount}턴 → LTM)`
                  : contextUsage.trimmedCount > 0
                    ? ` (${contextUsage.trimmedCount}턴 정리)`
                    : ''}
            </span>
            <span
              className={`font-mono tabular-nums shrink-0 ${
                contextUsage.estimatedInputTokens > contextUsage.inputBudget * 0.85
                  ? 'text-amber-500 font-semibold'
                  : ''
              }`}
            >
              ~<CountUpNumber value={contextUsage.estimatedInputTokens} /> /{' '}
              {contextUsage.inputBudget.toLocaleString()} tok
            </span>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer Backdrop */}
      {charDrawerOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs lg:hidden"
          onClick={() => setCharDrawerOpen(false)}
        />
      )}

      {/* Main Chat Column */}
      <div className="kora-studio-canvas relative flex flex-1 flex-col min-w-0">
        {emotionFxEnabled && activeEmotionDef && activeEmotionDef.key !== 'neutral' && (
          <div
            aria-hidden="true"
            data-chat-emotion-aura={activeEmotionDef.key}
            className="rona-chat-emotion-aura"
            style={{
              opacity: auraOpacity,
              background: `radial-gradient(ellipse 92% 55% at 20% 8%, ${activeEmotionDef.tintPrimary}, transparent 68%), radial-gradient(ellipse 84% 58% at 84% 88%, ${activeEmotionDef.tintSecondary}, transparent 72%)`,
            }}
          />
        )}
        {/* Slim 1-Row Immersive Top Header */}
        <header className="kora-header pt-[var(--safe-top)] px-2 sm:px-4 shrink-0 z-20">
          <div className="h-[54px] flex items-center justify-between gap-2">
            {/* Left: Back + Character Switcher */}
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
                onClick={() => setCharDrawerOpen(true)}
                className="kora-press min-h-[44px] min-w-0 flex-1 px-1.5 sm:px-2 rounded-2xl flex items-center gap-2 sm:gap-2.5 hover:bg-black/5 dark:hover:bg-white/[0.05] text-left"
                title="캐릭터 목록 열기"
              >
                <EmotionCharacterAvatar
                  src={headerAvatarResolved.src || activeChar?.avatar}
                  charId={activeChar?.id}
                  fallbackLabel={activeChar?.name}
                  alt={activeChar?.name || '캐릭터'}
                  position={activeChar?.avatarPosition}
                  emotionKey={activeEmotionDef?.key}
                  emotionMotion={activeEmotionDef?.motion}
                  emotionGlowColor={activeEmotionDef?.glowColor}
                  enableEmotionFx={emotionFxEnabled}
                  className="w-8 h-8 rounded-full shrink-0 text-xs"
                />
                <div className="min-w-0 flex-1">
                  <h1 className="text-sm font-semibold text-slate-900 dark:text-[#E3E3E3] min-w-0">
                    <MarqueeText text={activeChar?.name || '채팅'} />
                  </h1>
                  <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6] truncate">
                    {activeSession?.name || '채팅 #1'}
                  </p>
                </div>
              </button>
              {emotionFxEnabled &&
                settings.showEmotionStatusBadge !== false &&
                activeChatEmotion &&
                activeEmotionDef && (
                  <button
                    type="button"
                    data-testid="chat-active-emotion-pill"
                    onClick={() => setEmotionInspectorOpen((v) => !v)}
                    className="kora-press shrink-0 h-8 px-2 min-[390px]:px-2.5 rounded-full text-[12px] font-semibold bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] border border-[var(--kora-accent-border)] inline-flex items-center gap-1 tabular-nums whitespace-nowrap"
                    title="감정 엔진 상태 자세히 보기"
                  >
                    <span>{activeEmotionDef.shortLabelKo}</span>
                    <span className="hidden min-[390px]:inline opacity-80">
                      {Math.round((activeChatEmotion.intensity ?? 0.5) * 100)}%
                    </span>
                  </button>
                )}
            </div>

            {/* Right: Novel/Bubble View Toggle + Auto-Voice Toggle + Compact Model Chip + Tools Menu Button */}
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0" data-testid="chat-header-right-actions">
              {(() => {
                const isNovel = settings.chatViewMode === 'novel';
                return (
                  <button
                    type="button"
                    data-testid="chat-view-mode-toggle"
                    onClick={() =>
                      onUpdateSettings({ chatViewMode: isNovel ? 'bubble' : 'novel' })
                    }
                    className={`kora-press h-9 w-9 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                      isNovel
                        ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] border border-[var(--kora-accent-border)]'
                        : 'kora-btn-glass text-slate-600 dark:text-[#C4C7C5]'
                    }`}
                    aria-label={isNovel ? '말풍선 뷰로 전환' : '소설 몰입 뷰로 전환'}
                    title={isNovel ? '소설 몰입 뷰 (탭하여 말풍선 뷰)' : '말풍선 뷰 (탭하여 소설 몰입 뷰)'}
                  >
                    {isNovel ? (
                      <BookOpen className="w-4 h-4" />
                    ) : (
                      <MessageSquare className="w-4 h-4" />
                    )}
                  </button>
                );
              })()}
              {(() => {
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
                    className={`kora-press h-9 w-9 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                      autoReadOn
                        ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] border border-[var(--kora-accent-border)]'
                        : 'kora-btn-glass text-slate-600 dark:text-[#C4C7C5]'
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
                className="kora-btn-glass kora-press h-9 sm:max-w-[168px] px-2.5 sm:px-3 rounded-full text-[12px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-1 shrink-0 whitespace-nowrap"
                aria-label={`모델 선택: ${activeModelChipLabel}`}
                title={`모델 · 기능 빠른 전환 (${activeModelChipLabel})`}
              >
                {isPcServerLlm(settings) ? (
                  <Server className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                ) : settings.activeLlmRuntime === 'api' && settings.llmBaseUrl.trim() ? (
                  <Globe className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                ) : (
                  <Cpu className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                )}
                <span className="hidden sm:inline-flex min-w-0 max-w-[116px]">
                  <MarqueeText text={activeModelChipLabel} />
                </span>
                {startingLocalLlm || refreshingModels ? (
                  <RefreshCw className="w-3 h-3 animate-spin text-[var(--kora-accent-text)] shrink-0" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setToolsMenuOpen(true)}
                className="kora-btn-glass kora-press h-9 w-9 rounded-full flex items-center justify-center text-slate-700 dark:text-[#E3E3E3] shrink-0"
                aria-label="채팅 도구 메뉴"
                title="채팅 도구 및 설정"
              >
                <MoreVertical className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>

        {/* Active Custom Agent Banner */}
        {activeCustomAgent && (
          <div className="mx-3 sm:mx-4 mt-2 px-3 py-1.5 rounded-xl bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] flex items-center justify-between gap-2 text-xs text-[var(--kora-accent-text)] shrink-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <Bot className="w-3.5 h-3.5 shrink-0" />
              <span className="font-semibold truncate">
                에이전트 활성: {activeCustomAgent.icon || '🤖'} {activeCustomAgent.name}
              </span>
              <span className="text-[12px] opacity-80 shrink-0">
                ({formatAgentEngineModeLabel(activeCustomAgent.engineMode)})
              </span>
            </div>
            <button
              type="button"
              onClick={() => handleSelectChatAgent('')}
              className="inline-flex items-center justify-center min-h-[28px] px-2.5 rounded-lg bg-[var(--kora-accent)]/15 hover:bg-[var(--kora-accent)]/25 text-[12px] font-semibold leading-none whitespace-nowrap shrink-0"
            >
              해제
            </button>
          </div>
        )}

        {/* Notices */}
        {importNotice && (
          <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Check className="w-4 h-4 shrink-0" />
              <span>{importNotice}</span>
            </div>
            {onOpenFullRisu && importNotice.includes('Lua') && (
              <button
                type="button"
                onClick={onOpenFullRisu}
                className="px-2.5 py-1 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-[12px] font-semibold whitespace-nowrap shrink-0"
              >
                RisuAI 풀버전 열기
              </button>
            )}
          </div>
        )}
        {chatError && (
          <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-start justify-between gap-2 overflow-hidden">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="kora-selectable select-text min-w-0 break-words [overflow-wrap:anywhere]">{chatError}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onOpenImageStudio &&
                /vae|이미지|sd\.cpp|dit|프롬프트|openrouter|novelai|comfy|forge/i.test(
                  chatError
                ) && (
                  <button
                    type="button"
                    onClick={onOpenImageStudio}
                    className="text-[var(--kora-accent-text)] font-semibold hover:underline whitespace-nowrap"
                  >
                    통합 갤러리
                  </button>
                )}
              <button
                type="button"
                onClick={() => setChatError(null)}
                className="text-rose-500 hover:underline whitespace-nowrap"
              >
                닫기
              </button>
            </div>
          </div>
        )}

        {/* Message Feed */}
        <div
          ref={messageFeedRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            shouldAutoScrollRef.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 120;
          }}
          className="relative z-10 flex-1 overflow-y-auto px-3 sm:px-4 py-4 space-y-4"
        >
          <div
            data-chat-view-mode={settings.chatViewMode === 'novel' ? 'novel' : 'bubble'}
            className={
              settings.chatViewMode === 'novel'
                ? 'max-w-3xl mx-auto divide-y divide-[var(--kora-border)]'
                : 'max-w-4xl mx-auto space-y-4'
            }
          >
            {messages.map((msg, idx) => {
              const isUser = msg.role === 'user';
              const isLastMessage = idx === messages.length - 1;
              const isEditingThis = editingMsgId === msg.id;
              const isContextDisabled =
                Boolean(msg.disabled) ||
                (idx === 0 && Boolean(activeSession?.firstMessageDisabled));
              const processed = processedMessages[idx];
              const msgEmotionKey = !isUser
                ? msg.emotion?.key || (isLastMessage ? activeChatEmotion?.key : undefined)
                : undefined;
              const msgEmotionDef = msgEmotionKey ? getEmotionDefinition(msgEmotionKey) : null;
              const msgResolvedAvatar =
                !isUser && activeChar
                  ? resolveExpressionImageForEmotion(activeChar, msgEmotionKey, {
                      showSensitiveContent: showSensitive,
                    })
                  : null;
              return (
                <ChatMessageRow
                  key={msg.id}
                  msg={msg}
                  idx={idx}
                  isLastMessage={isLastMessage}
                  totalGreetingsCount={totalGreetingsCount}
                  processed={processed}
                  isContextDisabled={isContextDisabled}
                  isEditingThis={isEditingThis}
                  editingDraft={isEditingThis ? editingMsgDraft : ''}
                  isThinkingExpanded={Boolean(expandedThinkingIds[msg.id])}
                  isCopied={copiedMsgId === msg.id}
                  isGeneratingThisScene={generatingSceneMsgId === msg.id}
                  isAnyGeneratingScene={Boolean(generatingSceneMsgId)}
                  activeSceneProgress={generatingSceneMsgId === msg.id ? sceneProgress : null}
                  activeSceneStatus={generatingSceneMsgId === msg.id ? sceneGenStatus : null}
                  activeSceneDims={generatingSceneMsgId === msg.id ? sceneGenDims : null}
                  isSending={isSending}
                  effectiveUserName={effectiveUserName}
                  effectiveCharName={effectiveCharName}
                  activeChar={activeChar}
                  allowCardScripts={effectiveAllowCardScripts}
                  avatarSrc={msgResolvedAvatar?.src || undefined}
                  emotionDef={msgEmotionDef}
                  enableEmotionFx={emotionFxEnabled && !isUser && isLastMessage}
                  settings={settings}
                  settingsRef={latestSettingsRef}
                  models={models}
                  comfySchemaCache={comfySchemaCache}
                  actionsRef={messageRowActionsRef}
                />
              );
            })}

            {/* Active Character Turn Bubble during Generation / Thinking (Isolated Streaming Renderer) */}
            {isSending && activeChar && streamChannelRef.current && (() => {
              const streamEmo = liveStreamEmotion || activeChatEmotion;
              const streamEmoDef = streamEmo ? getEmotionDefinition(streamEmo.key) : null;
              const streamAvatar = resolveExpressionImageForEmotion(
                activeChar,
                streamEmo?.key,
                { showSensitiveContent: showSensitive }
              );
              return (
              <StreamingAssistantBubble
                channel={streamChannelRef.current}
                charId={activeChar.id}
                speakerName={effectiveCharName}
                avatar={streamAvatar.src || activeChar.avatar}
                avatarPosition={activeChar.avatarPosition}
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
                novelView={settings.chatViewMode === 'novel'}
                fontSize={settings.chatFontSize ?? 15}
                lineHeight={settings.chatLineHeight ?? 1.65}
                chatTextColors={settings.chatTextColors}
                theme={settings.theme}
                autoExpandThinking={Boolean(settings.autoExpandThinking)}
                emotionKey={streamEmoDef?.key}
                emotionMotion={streamEmoDef?.motion}
                emotionGlowColor={streamEmoDef?.glowColor}
                enableEmotionFx={emotionFxEnabled}
                typingBreathActive={typingBreathActive}
                risuStreamingCtx={soloRisuStreamingCtx}
                onContentTick={handleStreamingContentTick}
              />
              );
            })()}

            {generatingSceneMsgId &&
              !messages.some((m) => m.id === generatingSceneMsgId) && (
                <div
                  data-testid="chat-incoming-scene-preview"
                  className={
                    settings.chatViewMode === 'novel'
                      ? 'relative py-4 space-y-2'
                      : 'relative flex gap-3 justify-start'
                  }
                >
                  <div className="kora-surface rounded-2xl p-3 w-full max-w-[440px] space-y-2">
                    <div
                      className="relative w-full max-h-[420px] mx-auto overflow-hidden rounded-xl border border-[var(--kora-accent)]/40 bg-black/[0.06] dark:bg-black/35 flex items-center justify-center"
                      style={{
                        aspectRatio: `${Math.max(256, sceneGenDims?.width || settings.imgWidth || 832)} / ${Math.max(256, sceneGenDims?.height || settings.imgHeight || 1216)}`,
                      }}
                    >
                      {sceneProgress?.previewDataUrl ? (
                        <img
                          src={sceneProgress.previewDataUrl}
                          alt="장면 이미지 실시간 미리보기"
                          decoding="async"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <div className="flex flex-col items-center justify-center gap-2 px-4 py-6 text-center text-[var(--kora-text-secondary)]">
                          <RefreshCw className="w-5 h-5 text-[var(--kora-accent)] animate-spin" />
                          <span className="text-xs font-medium">
                            {sceneProgress?.phase || sceneGenStatus || '장면 이미지 생성 중...'}
                          </span>
                        </div>
                      )}
                      <div className="absolute inset-x-0 bottom-0 px-3 py-1.5 bg-black/65 text-white flex items-center justify-between gap-2 text-[12px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span className="truncate font-medium">
                            {sceneProgress?.phase || sceneGenStatus || '장면 이미지 생성 중...'}
                          </span>
                        </div>
                        {typeof sceneProgress?.percent === 'number' && (
                          <span className="font-mono font-semibold tabular-nums shrink-0">
                            {Math.min(100, Math.max(0, Math.round(sceneProgress.percent)))}%
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
          </div>
        </div>

        {/* Bottom Composer (Single-row status + assist chips above pill) */}
        <div className="relative z-10 px-3 pt-1.5 sm:px-4 sm:pt-2 pb-[max(0.75rem,var(--safe-bottom))] space-y-1.5 shrink-0">
          <div
            data-testid="chat-composer-status-row"
            className="max-w-3xl mx-auto flex items-center justify-between gap-1.5 px-1 overflow-visible flex-nowrap"
          >
            <div className="flex items-center gap-1 min-w-0 flex-1 overflow-visible">
              <RagContextBadge
                result={lastTurnRagResult || unifiedRagResult}
                ragEnabled={charxEnabled || Boolean(ltmSettings?.enabled)}
                compact
              />
              {linkedWorldview && (
                <span
                  title={linkedWorldview.name}
                  className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full bg-teal-500/12 text-teal-600 dark:text-teal-300 text-[12px] font-medium min-w-0 max-w-[180px] md:max-w-[280px] lg:max-w-[360px] shrink"
                >
                  <span className="block truncate">{linkedWorldview.name}</span>
                </span>
              )}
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
            <span className="text-[12px] font-mono text-slate-500 dark:text-[#9AA0A6] tabular-nums whitespace-nowrap shrink-0">
              ~<CountUpNumber value={contextUsage.estimatedInputTokens} /> /{' '}
              {contextUsage.inputBudget.toLocaleString()} tok
            </span>
          </div>
          {pendingChatImage && (
            <div className="max-w-3xl mx-auto pb-2 px-1 space-y-2">
              <div className="flex items-center gap-2.5">
                <div className="relative shrink-0">
                  <img
                    src={pendingChatImage}
                    alt="첨부 이미지"
                    className="w-12 h-12 rounded-xl object-cover border border-[var(--kora-accent-border)] bg-black/20"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setPendingChatImage(null);
                      setPendingChatImageMeta(null);
                      setPendingChatVisionAnalysis(null);
                    }}
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-500 text-white flex items-center justify-center shadow"
                    aria-label="첨부 이미지 제거"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                <div className="min-w-0 text-[12px] text-slate-600 dark:text-slate-300">
                  <p className="font-semibold text-[var(--kora-accent-text)]">
                    이미지 첨부됨 · 비전 및 메타데이터 분석
                  </p>
                  <p className="text-slate-500 dark:text-slate-400 truncate">
                    메시지와 함께 전송하거나 아래 카드에서 바로 이미지를 생성·적용할 수 있습니다.
                  </p>
                </div>
              </div>
              <ChatImageAnalysisCard
                compact
                imageDataUrl={pendingChatImage}
                meta={
                  pendingChatImageMeta || {
                    hasMetadata: false,
                    sourceFormat: 'unknown',
                    positivePrompt: '',
                    negativePrompt: '',
                    models: [],
                    loras: [],
                  }
                }
                visionAnalysis={pendingChatVisionAnalysis}
                userContextText={inputText}
                settings={settings}
                models={models}
                comfySchemaCache={comfySchemaCache}
                isGeneratingImage={Boolean(generatingSceneMsgId)}
                onOpenMetaGenerate={(targetMeta) =>
                  setMetaGenerateModalState({
                    meta: targetMeta,
                    imageDataUrl: pendingChatImage,
                  })
                }
                onGenerateFromVision={(analysis) => {
                  void handleGenerateFromAnalysis({
                    prompt: analysis.positivePrompt,
                    negativePrompt: analysis.negativePrompt,
                    width: analysis.suggestedWidth,
                    height: analysis.suggestedHeight,
                    steps: settings.imgSteps,
                    cfgScale: settings.imgCfgScale,
                    sampler: settings.imgSampler,
                    scheduler: settings.imgScheduler,
                    seed: -1,
                    sourceLabel: `비전 분석(${analysis.styleLabel}) 기반 유사 이미지`,
                  });
                }}
                onVisionAnalyzed={(analysis) => setPendingChatVisionAnalysis(analysis)}
                onApplyToCharacter={openApplyToCharacterModal}
                onOpenModelSheet={() => setModelSheetOpen(true)}
              />
            </div>
          )}
          {mlKitToast && (
            <div
              data-testid="kora-mlkit-notice-banner"
              className="max-w-3xl mx-auto mb-2 rounded-xl border border-[var(--kora-accent-border)] bg-[var(--kora-surface-2)] px-3 py-1.5 text-[12px] text-[var(--kora-accent-text)] flex items-center justify-between gap-2"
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
                    className="min-h-[44px] px-2 inline-flex items-center text-[12px] font-semibold text-[var(--kora-accent-text)] hover:underline whitespace-nowrap"
                  >
                    AI Core 열기
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMlKitToast(null)}
                  className="min-h-[44px] px-2 inline-flex items-center text-[12px] text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]"
                >
                  닫기
                </button>
              </div>
            </div>
          )}

          {quickImageDescription && (
            <div className="max-w-3xl mx-auto mb-2 rounded-2xl border border-[var(--kora-accent-border)] bg-[var(--kora-surface-1)] px-3 py-2 text-[12px] text-[var(--kora-text)] space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[var(--kora-accent-text)]">
                  ML Kit 이미지 설명
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const nextVal = (prev: string) =>
                        prev.trim()
                          ? `${prev.trim()}\n[이미지 설명: ${quickImageDescription}]`
                          : `[이미지 설명: ${quickImageDescription}]`;
                      composerRef.current?.setText(nextVal);
                      setInputText(nextVal);
                      showMlKitToast('입력창에 이미지 설명을 삽입했습니다.');
                    }}
                    className="min-h-[44px] px-2 inline-flex items-center text-[12px] text-[var(--kora-accent-text)] hover:underline"
                  >
                    입력창에 삽입
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickImageDescription(null)}
                    className="min-h-[44px] px-2 inline-flex items-center text-[12px] text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]"
                  >
                    닫기
                  </button>
                </div>
              </div>
              <p className="whitespace-pre-wrap leading-relaxed">{quickImageDescription}</p>
            </div>
          )}

          {quickChatSummary && (
            <div className="max-w-3xl mx-auto mb-2 rounded-2xl border border-[var(--kora-accent-border)] bg-[var(--kora-surface-1)] px-3 py-2 text-[12px] text-[var(--kora-text)] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[var(--kora-accent-text)]">
                  ML Kit 최근 대화 요약
                </span>
                <button
                  type="button"
                  onClick={() => setQuickChatSummary(null)}
                  className="min-h-[44px] px-2 inline-flex items-center text-[12px] text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]"
                >
                  닫기
                </button>
              </div>
              <p className="whitespace-pre-wrap leading-relaxed">{quickChatSummary}</p>
            </div>
          )}

          <div className="relative kora-composer-bar max-w-3xl mx-auto rounded-[28px] px-2 py-1.5 flex items-end gap-1.5">
            {engineActivitySnap.busy &&
              !isSending &&
              !generatingSceneMsgId &&
              (engineActivitySnap.label.includes('전환 중') ||
                engineActivitySnap.label.includes('복귀 중') ||
                engineActivitySnap.kind === 'ltm') && (
                <div className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-30">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-medium bg-zinc-900/85 dark:bg-zinc-800/90 text-white shadow-lg backdrop-blur-md border border-white/10 whitespace-nowrap">
                    <RefreshCw className="w-3 h-3 animate-spin text-sky-400 shrink-0" />
                    <span>{engineActivitySnap.label}</span>
                  </div>
                </div>
              )}
            <input
              ref={chatImageInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handleAttachChatImageFile(e)}
            />
            <div ref={attachMenuRef} className="relative shrink-0">
              <button
                type="button"
                disabled={isSending}
                onClick={() => {
                  setSceneToolMenuOpen(false);
                  setAttachMenuOpen((v) => !v);
                }}
                className={`kora-btn-glass h-11 w-11 rounded-xl flex items-center justify-center disabled:opacity-45 shrink-0 ${
                  pendingChatImage
                    ? 'border border-[var(--kora-accent-border)] text-[var(--kora-accent-text)]'
                    : 'text-slate-700 dark:text-slate-200'
                }`}
                aria-label="비전 이미지 첨부"
                title="비전 모델용 이미지 첨부"
              >
                <ImagePlus className="w-4 h-4 text-[var(--kora-accent)] shrink-0" />
              </button>
              <AnchoredPortalPopover
                open={attachMenuOpen}
                anchorEl={attachMenuRef.current}
                onClose={() => setAttachMenuOpen(false)}
                align="start"
                side="top"
                gap={8}
                role="menu"
                className="kora-glass-modal w-48 rounded-2xl p-2 shadow-2xl space-y-1 border border-white/50 dark:border-white/[0.12]"
              >
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      chatImageInputRef.current?.click();
                    }}
                    className="kora-btn-glass w-full min-h-[38px] px-3 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                    기기 이미지 업로드
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      setChatGalleryPickerOpen(true);
                    }}
                    className="kora-btn-glass w-full min-h-[38px] px-3 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 whitespace-nowrap"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                    RONA 갤러리에서 선택
                  </button>
              </AnchoredPortalPopover>
            </div>
            <div ref={sceneToolMenuRef} className="relative flex items-center shrink-0">
              <div className="kora-btn-glass h-11 rounded-xl flex items-center overflow-hidden shrink-0">
                <button
                  type="button"
                  disabled={isSending || Boolean(generatingSceneMsgId) || messages.length === 0}
                  onClick={() => void handleGenerateSceneImage()}
                  className="h-full pl-3 pr-2.5 text-slate-700 dark:text-slate-200 hover:bg-white/10 disabled:opacity-45 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  aria-label="현재 대화 이미지 생성"
                  title={`선택한 이미지 툴(${settings.imageBackend})로 현재 대화 장면 이미지 자동 생성`}
                >
                  <ImageIcon
                    className={`w-4 h-4 shrink-0 ${
                      generatingSceneMsgId ? 'animate-pulse text-[var(--kora-accent)]' : 'text-[var(--kora-accent)]'
                    }`}
                  />
                  <span className="hidden sm:inline text-xs font-semibold whitespace-nowrap">
                    장면 생성
                  </span>
                </button>
                <span className="w-px h-5 bg-slate-300/60 dark:bg-white/15 shrink-0" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => {
                    setAttachMenuOpen(false);
                    setSceneToolMenuOpen((v) => !v);
                  }}
                  className="h-full w-7 text-slate-500 dark:text-slate-300 hover:text-[var(--kora-accent-text)] hover:bg-white/10 flex items-center justify-center shrink-0 transition-colors"
                  aria-label="장면 생성 툴 및 워크플로우 선택"
                  title="장면 생성 툴 · 워크플로우 빠른 선택"
                >
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      sceneToolMenuOpen ? 'rotate-180 text-[var(--kora-accent)]' : ''
                    }`}
                  />
                </button>
              </div>

              <AnchoredPortalPopover
                open={sceneToolMenuOpen}
                anchorEl={sceneToolMenuRef.current}
                onClose={() => setSceneToolMenuOpen(false)}
                align="start"
                side="top"
                gap={8}
                className="kora-glass-modal w-[min(20rem,calc(100vw-1.5rem))] max-h-[75dvh] overflow-y-auto rounded-2xl p-3.5 shadow-2xl space-y-3 border border-white/50 dark:border-white/[0.12]"
              >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
                      장면 생성 툴 · 워크플로우
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSceneToolMenuOpen(false);
                        onOpenImageStudio?.();
                      }}
                      className="text-[12px] font-semibold text-[var(--kora-accent-text)] hover:underline whitespace-nowrap"
                    >
                      통합 갤러리
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'sd', label: '로컬 SD' },
                        { id: 'comfyui', label: 'ComfyUI' },
                        { id: 'forge', label: 'Forge Neo' },
                        { id: 'openrouter', label: 'OpenRouter' },
                        { id: 'novelai', label: 'NovelAI' },
                        { id: 'custom_api', label: '커스텀 API' },
                      ] as const
                    ).map((tool) => {
                      const active = settings.imageBackend === tool.id;
                      return (
                        <button
                          key={tool.id}
                          type="button"
                          onClick={() => onUpdateSettings({ imageBackend: tool.id })}
                          className={`min-h-[34px] px-2 rounded-xl border text-[12px] font-semibold whitespace-nowrap transition-colors ${
                            active
                              ? 'border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                              : 'kora-btn-glass text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {tool.label}
                        </button>
                      );
                    })}
                  </div>

                  {settings.imageBackend === 'sd' && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                          온디바이스 이미지 연결 주소
                        </label>
                        {onOpenSdStudio && (
                          <button
                            type="button"
                            onClick={onOpenSdStudio}
                            className="text-[12px] font-semibold text-[var(--kora-accent-text)] hover:underline"
                          >
                            Lana 이미지 생성
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        inputMode="url"
                        value={settings.sdBaseUrl}
                        onChange={(e) => onUpdateSettings({ sdBaseUrl: e.target.value })}
                        placeholder="127.0.0.1:8081"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        className="kora-input w-full min-h-[44px] px-3 py-[11px] leading-[20px] rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
                      />
                    </div>
                  )}

                  {settings.imageBackend === 'comfyui' && (
                    <div className="space-y-1.5">
                      <label className="block text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                        ComfyUI 워크플로우
                      </label>
                      {activeChar.comfyWorkflowJson?.trim() && (
                        <div className="rounded-xl border border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] px-2.5 py-1.5 text-[12px] text-[var(--kora-accent-text)] font-semibold">
                          캐릭터 전용 워크플로우 우선 적용 중:{' '}
                          {activeChar.comfyWorkflowName || '등록된 JSON'}
                        </div>
                      )}
                      <select
                        aria-label="ComfyUI 워크플로 선택"
                        value={settings.comfySelectedWorkflowId || '__last__'}
                        onChange={(e) =>
                          onUpdateSettings({ comfySelectedWorkflowId: e.target.value })
                        }
                        className="kora-input w-full min-h-[44px] px-3 py-[11px] leading-[20px] rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
                      >
                        <option value="__last__">
                          마지막 실행 워크플로우 자동 연결
                        </option>
                        {(settings.comfySavedWorkflows || []).map((wf) => (
                          <option key={wf.id} value={wf.id}>
                            저장됨: {wf.name}
                          </option>
                        ))}
                        {settings.comfyCustomWorkflowJson.trim() && (
                          <option value="__custom__">ComfyChair 현재 편집 JSON</option>
                        )}
                      </select>
                    </div>
                  )}

                  {((activeChar.visualOutfits && activeChar.visualOutfits.length > 0) ||
                    activeChar.visualAppearance?.trim()) && (
                    <div className="pt-2 border-t border-slate-200/60 dark:border-white/10 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                          장면 의상 선택
                        </span>
                        {activeChar.visualAppearance?.trim() && (
                          <span className="text-[12px] font-medium px-1.5 py-0.5 rounded bg-pink-500/10 text-pink-600 dark:text-pink-300">
                            고정 외형 적용
                          </span>
                        )}
                      </div>
                      {(activeChar.visualOutfits || []).length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {(activeChar.visualOutfits || []).map((outfit, idx) => {
                            const resolvedId =
                              activeChar.activeOutfitId === '__none__'
                                ? '__none__'
                                : activeChar.activeOutfitId ||
                                  activeChar.visualOutfits?.[0]?.id ||
                                  '';
                            const isSelected = resolvedId === outfit.id;
                            return (
                              <button
                                key={outfit.id}
                                type="button"
                                onClick={() =>
                                  onUpdateCharacter({
                                    ...activeChar,
                                    activeOutfitId: outfit.id,
                                  })
                                }
                                className={`px-2.5 py-1 rounded-lg text-[12px] font-medium border transition-colors ${
                                  isSelected
                                    ? 'bg-pink-500/15 border-pink-500/50 text-pink-700 dark:text-pink-200'
                                    : 'border-slate-300/60 dark:border-white/10 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {outfit.name || `의상 ${idx + 1}`}
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateCharacter({
                                ...activeChar,
                                activeOutfitId: '__none__',
                              })
                            }
                            className={`px-2.5 py-1 rounded-lg text-[12px] font-medium border transition-colors ${
                              activeChar.activeOutfitId === '__none__'
                                ? 'bg-slate-600/20 border-slate-500/50 text-slate-900 dark:text-white'
                                : 'border-slate-300/60 dark:border-white/10 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            의상 미지정
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <p className="text-[12px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    모델·LoRA·해상도는 선택한 툴/워크플로우의 세팅값을 그대로 따르며, 프롬프트만 전달해 결과물을 받습니다.
                  </p>
              </AnchoredPortalPopover>
            </div>
            {(isSending || generatingSceneMsgId) ? (
              <div className="flex-1 min-w-0 min-h-[44px] px-2.5 flex items-center justify-between gap-2 text-xs sm:text-sm text-slate-700 dark:text-[#E3E3E3]">
                <div className="flex items-center gap-2 min-w-0">
                  <RefreshCw className="w-4 h-4 text-[var(--kora-accent-text)] animate-spin shrink-0" />
                  <span className="truncate font-medium">
                    {generatingSceneMsgId
                      ? sceneProgress?.phase || sceneGenStatus || '장면 이미지 생성 중...'
                      : llmStatusMsg ||
                        (streamPhase === 'thinking'
                          ? '추론 중...'
                          : streamPhase === 'writing'
                            ? '응답 입력 중...'
                            : '응답 준비 중...')}
                  </span>
                  <StreamingTpsBadge
                    channel={tpsChannelRef.current}
                    visible={!generatingSceneMsgId}
                  />
                </div>
                <StreamingElapsedBadge
                  active={Boolean(isSending || generatingSceneMsgId)}
                  resetKey={generatingSceneMsgId || (isSending ? 'llm' : 'idle')}
                />
              </div>
            ) : (
              <IsolatedChatComposer
                ref={composerRef}
                enterToSend={settings.enterToSend !== false}
                hasAttachment={Boolean(pendingChatImage)}
                placeholder={
                  settings.enterToSend !== false
                    ? '메시지 입력...'
                    : '메시지 입력... (Ctrl+Enter)'
                }
                onSubmit={(text) => void handleSend(text)}
                onDraftSync={handleComposerDraftSync}
              />
            )}
            {isSending ? (
              <button
                type="button"
                onClick={handleStopGeneration}
                className="h-11 w-11 rounded-full bg-rose-500 hover:bg-rose-600 text-white flex items-center justify-center transition-colors shrink-0"
                aria-label="생성 중단"
                title="생성 중단"
              >
                <Square className="w-4 h-4 fill-current shrink-0" />
              </button>
            ) : generatingSceneMsgId ? (
              <button
                type="button"
                onClick={() => sceneAbortRef.current?.abort()}
                className="h-11 w-11 rounded-full bg-rose-500 hover:bg-rose-600 text-white flex items-center justify-center transition-colors shrink-0"
                aria-label="장면 생성 중단"
                title="장면 생성 중단"
              >
                <Square className="w-4 h-4 fill-current shrink-0" />
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Multi-Chat Sessions Switcher / Brancher Modal */}
      {sessionsModalOpen && activeChar && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
          <div className="kora-glass-modal w-full sm:max-w-lg max-h-[85%] flex flex-col rounded-t-3xl sm:rounded-2xl overflow-hidden">
            <div className="shrink-0 flex items-center justify-between gap-2 px-5 py-4 border-b border-slate-200/60 dark:border-white/[0.08]">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeChar.name} · 채팅방 관리 ({charSessions.length}개)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  캐릭터별로 여러 개의 독립된 대화 세션을 만들고 분기할 수 있습니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSessionsModalOpen(false)}
                className="kora-btn-glass h-9 w-9 shrink-0 flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-300"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-slate-200/60 dark:border-white/[0.08] flex items-center gap-2 bg-white/30 dark:bg-white/[0.02]">
              <button
                type="button"
                onClick={handleCreateNewSession}
                className="kora-btn-primary flex-1 h-10 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-4 h-4 shrink-0" />새 채팅 시작
              </button>
              <button
                type="button"
                onClick={() =>
                  handleBranchSessionAt(
                    messages.length - 1,
                    `${activeSession.name} (복제본)`
                  )
                }
                className="kora-btn-glass flex-1 h-10 px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <GitBranch className="w-4 h-4 text-[var(--kora-accent)] shrink-0" />
                현재 대화 복제
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 pb-[max(1.25rem,var(--safe-bottom))] space-y-2.5">
              {charSessions.map((sess) => {
                const isCurr = sess.id === activeSession?.id;
                const lastPreview =
                  sess.messages[sess.messages.length - 1]?.content
                    ?.replace(/<[^>]+>/g, '')
                    .slice(0, 70) || '(메시지 없음)';
                return (
                  <div
                    key={sess.id}
                    className={`p-3.5 rounded-xl border transition-all flex items-start justify-between gap-3 ${
                      isCurr
                        ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent-border)] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]'
                        : 'kora-glass-tile hover:border-[var(--kora-accent-border)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSession(activeChar.id, sess.id);
                        setSessionsModalOpen(false);
                      }}
                      className="min-w-0 flex-1 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kora-accent)] rounded-lg"
                    >
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {sess.name}
                        </p>
                        <span className="text-[12px] font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          {sess.messages.length}턴
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-1">
                        {lastPreview}
                      </p>
                      <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 mt-1">
                        최근 수정: {formatSessionUpdatedAt(sess.updatedAt)}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSession(sess.id)}
                      className="p-2 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 shrink-0"
                      aria-label="채팅방 삭제"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* RisuP Preset & CharX Module Engine Modal */}
      {presetModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
          <div className="kora-glass-modal w-full sm:max-w-2xl max-h-[88%] flex flex-col rounded-t-3xl sm:rounded-2xl overflow-hidden">
            <div className="shrink-0 flex items-center justify-between gap-2 px-5 py-4 border-b border-slate-200/60 dark:border-white/[0.08]">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  프리셋 & CharX 모듈 엔진
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  RisuAI 프리셋 (.risup / .risupreset / .json) · CharX 커스텀 모듈 토글
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPresetModalOpen(false)}
                className="kora-btn-glass h-9 w-9 shrink-0 flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-300"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="shrink-0 px-5 py-4 space-y-3 border-b border-slate-200/60 dark:border-white/[0.08] bg-white/30 dark:bg-white/[0.02]">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="flex items-center gap-2 flex-1 min-w-0">
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 w-12 shrink-0">
                    프리셋
                  </span>
                  <select
                    aria-label="채팅 프리셋 선택"
                    value={activePreset?.id || ''}
                    onChange={(e) => onSelectPreset(e.target.value)}
                    className="kora-input flex-1 min-w-0 min-h-[44px] px-3 py-[11px] leading-[20px] rounded-xl text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="">프리셋 사용 안 함 · 컨텍스트 절약</option>
                    {presets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div
                  className={`grid ${
                    presets.length > 0 && activePreset ? 'grid-cols-2' : 'grid-cols-1'
                  } gap-1.5 w-full sm:w-auto shrink-0`}
                >
                  <button
                    type="button"
                    onClick={() => presetFileInputRef.current?.click()}
                    className="kora-btn-primary h-10 w-full px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap min-w-0"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">가져오기</span>
                  </button>
                  {presets.length > 0 && activePreset && (
                    <button
                      type="button"
                      onClick={() => onDeletePreset(activePreset.id)}
                      className="h-10 w-full px-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-semibold hover:bg-rose-500/20 flex items-center justify-center whitespace-nowrap min-w-0"
                    >
                      <span className="truncate">삭제</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="flex items-center gap-2 flex-1 min-w-0">
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 w-12 shrink-0">
                    CharX
                  </span>
                  <div className="kora-glass-tile flex-1 min-w-0 h-10 px-3 rounded-xl flex items-center justify-between text-xs text-slate-700 dark:text-slate-200">
                    <span className="truncate">
                      {activeChar?.name} 모듈 · 로어북 {activeChar?.lorebook.length ?? 0} · 정규식{' '}
                      {activeChar?.regexScripts.length ?? 0}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCharxEnabled((v) => !v)}
                      className={`ml-2 px-2 py-0.5 rounded-lg text-[12px] font-semibold whitespace-nowrap shrink-0 ${
                        charxEnabled
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {charxEnabled ? 'ON' : 'OFF'}
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => charxFileInputRef.current?.click()}
                  className="kora-btn-glass h-10 w-full sm:w-auto px-3.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>.risum/.charx 병합</span>
                </button>
              </div>

              <div className="kora-glass-tile min-h-[44px] px-3 py-2 rounded-xl flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[12.5px] font-semibold text-[var(--kora-text)]">
                    카드 커스텀 스크립트 허용 (격리 실행)
                  </p>
                  <p className="text-[12px] text-[var(--kora-text-muted)]">
                    기본 꺼짐 · 켜면 격리된 프레임에서만 상태창 스크립트를 실행합니다
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={effectiveAllowCardScripts}
                  onClick={() =>
                    updateActiveSession({ allowCardScripts: !effectiveAllowCardScripts })
                  }
                  className={`min-h-[42px] px-3 rounded-xl text-[12px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    effectiveAllowCardScripts
                      ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                      : 'bg-slate-500/15 text-[var(--kora-text-muted)]'
                  }`}
                >
                  {effectiveAllowCardScripts ? '허용' : '차단'}
                </button>
              </div>
            </div>

            <div className="shrink-0 min-h-[44px] relative z-10 flex items-center gap-1 px-5 pt-2.5 border-b border-slate-200/60 dark:border-white/[0.08] overflow-x-auto">
              {[
                {
                  id: 'toggles' as const,
                  label: `프리셋 설정 (${interactivePresetToggleCount})`,
                },
                ...(interactiveModuleToggleCount > 0
                  ? [
                      {
                        id: 'module' as const,
                        label: `CharX 모듈 (${interactiveModuleToggleCount})`,
                      },
                    ]
                  : []),
                {
                  id: 'regex' as const,
                  label: `정규식 (${activeRegexCount}/${allRegexScripts.length})`,
                },
                {
                  id: 'compiled' as const,
                  label: `컴파일된 프롬프트`,
                },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setPresetTab(t.id)}
                  className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    presetTab === t.id
                      ? 'border-[var(--kora-accent)] text-[var(--kora-accent-text)]'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 min-h-0 relative z-0 overflow-y-auto p-5 pb-[max(1.5rem,var(--safe-bottom))] space-y-3">
              {presetTab !== 'compiled' && (
                <input
                  type="text"
                  value={presetFilter}
                  onChange={(e) => setPresetFilter(e.target.value)}
                  placeholder="설정 이름, 드롭다운 옵션, 정규식 패턴, 키로 검색..."
                  className="kora-input w-full min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs text-slate-900 dark:text-slate-100"
                />
              )}

              {presetTab === 'toggles' &&
                (activePreset ? (
                  renderToggleControlList(activePreset.toggles || [], false)
                ) : (
                  <div className="kora-glass-tile rounded-xl p-4 text-xs text-slate-600 dark:text-slate-300">
                    프리셋이 꺼져 있어 프롬프트·토글·샘플링 덮어쓰기가 적용되지 않습니다.
                  </div>
                ))}

              {presetTab === 'module' && (
                <div className="space-y-3">
                  {risuModules.length > 0 && activeSession && (
                    <div className="space-y-2 pb-2 border-b border-[var(--kora-border)]">
                      <p className="text-[13px] font-semibold text-slate-700 dark:text-slate-200">
                        이 대화방 적용 모듈
                      </p>
                      {risuModules.map((mod) => {
                        const isActive = isRisuModuleActiveForContext(mod, activeChar, activeSession);
                        return (
                          <div
                            key={mod.id}
                            className="kora-glass-tile rounded-xl p-3 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-[14px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {mod.name}
                                </p>
                                <p className="text-[12px] text-slate-500 dark:text-slate-400 truncate">
                                  전역 {mod.enabledGlobally ? '켬' : '끔'} · 로어북 {mod.lorebook.length} · 정규식 {mod.regexScripts.length}
                                </p>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={isActive}
                                onClick={() => {
                                  const nextOn = (activeSession.enabledModuleIds || []).filter((id) => id !== mod.id);
                                  const nextOff = (activeSession.disabledModuleIds || []).filter((id) => id !== mod.id);
                                  if (isActive) nextOff.push(mod.id);
                                  else nextOn.push(mod.id);
                                  updateActiveSession({
                                    enabledModuleIds: nextOn,
                                    disabledModuleIds: nextOff,
                                  });
                                }}
                                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                                  isActive ? 'bg-[var(--kora-accent)]' : 'bg-slate-300/80 dark:bg-white/15'
                                }`}
                              >
                                <span
                                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                                    isActive ? 'translate-x-6' : 'translate-x-1'
                                  }`}
                                />
                              </button>
                            </div>
                            {isActive && mod.toggles && mod.toggles.length > 0 && onUpdateRisuModule && (
                              <PresetToggleControlList
                                toggles={mod.toggles}
                                filterQuery={presetFilter}
                                onUpdateToggle={(toggleId, patch) => {
                                  const nextToggles = (mod.toggles || []).map((t) =>
                                    t.id === toggleId ? { ...t, ...patch } : t
                                  );
                                  const nextVals = { ...mod.toggleValues };
                                  const changed = nextToggles.find((t) => t.id === toggleId);
                                  if (changed && changed.key) {
                                    nextVals[changed.key] =
                                      changed.value !== undefined
                                        ? String(changed.value)
                                        : changed.enabled
                                          ? '1'
                                          : '0';
                                  }
                                  onUpdateRisuModule({
                                    ...mod,
                                    toggles: nextToggles,
                                    toggleValues: nextVals,
                                  });
                                }}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {renderToggleControlList(activeChar?.moduleToggles || [], true)}
                </div>
              )}

              {presetTab === 'regex' && (() => {
                const q = presetFilter.trim().toLowerCase();
                const filteredScripts = q
                  ? allRegexScripts.filter((r) => `${r.name} ${r.pattern}`.toLowerCase().includes(q))
                  : allRegexScripts;
                if (filteredScripts.length === 0) {
                  return (
                    <div className="kora-glass-tile p-6 text-center text-xs text-slate-500 dark:text-slate-400 rounded-xl border-dashed">
                      {q ? '검색 결과와 일치하는 설정이 없습니다.' : '표시할 설정 항목이 없습니다.'}
                    </div>
                  );
                }
                return filteredScripts.map((script) => (
                  <div
                    key={script.id}
                    className="kora-glass-tile flex items-center justify-between gap-4 p-3.5 rounded-xl"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{script.name}</p>
                      <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        [{script.phase}] /{script.pattern}/{script.flags}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={script.enabled}
                      onClick={() => {
                        const isCharScript = Boolean(
                          activeChar?.regexScripts.some((cr) => cr.id === script.id)
                        );
                        toggleRegexScript(script.id, isCharScript);
                      }}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                        script.enabled ? 'bg-[var(--kora-accent)]' : 'bg-slate-300/80 dark:bg-white/15'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                          script.enabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                ));
              })()}

              {presetTab === 'compiled' && (
                <div className="space-y-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    현재 캐릭터 카드 + 활성화된 RisuP 토글 + 로어북/장기기억이 결합되어 LLM에 전달되는 실제 시스템 프롬프트입니다.
                  </p>
                  <pre className="kora-glass-tile p-4 rounded-xl text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed max-h-[380px] overflow-y-auto">
                    {compiledSystemPrompt}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full PocketRisu Character & Chat Settings Modal */}
      {activeChar && activeSession && (
        <CharacterConfigModal
          isOpen={charConfigOpen}
          onClose={() => setCharConfigOpen(false)}
          card={activeChar}
          onUpdateCharacter={onUpdateCharacter}
          session={activeSession}
          onUpdateSession={updateActiveSession}
          onSyncFirstGreetingToChat={() => {
            if (messages.length === 0) return;
            const next = [...messages];
            next[0] = {
              ...next[0],
              content: activeChar.firstMessage,
              greetingIndex: 0,
              updatedAt: Date.now(),
            };
            updateMessagesInActiveSession(next);
            setImportNotice('첫 인사말 변경사항을 현재 대화에 반영했습니다.');
            setTimeout(() => setImportNotice(null), 3000);
          }}
          onSummarizeMemory={handleSummarizeMemory}
          isSummarizing={isSummarizing}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          risuModules={risuModules}
        />
      )}

      {/* Multi-Persona Picker & Editor Modal */}
      {personaModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
          <div className="kora-glass-modal w-full sm:max-w-xl max-h-[88%] flex flex-col rounded-t-3xl sm:rounded-2xl overflow-hidden">
            <div className="shrink-0 flex items-center justify-between gap-2 px-5 py-4 border-b border-slate-200/60 dark:border-white/[0.08]">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  내 페르소나 선택 · 관리
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  같은 이름의 페르소나도 메모로 구분할 수 있습니다. 메모는 LLM에 전달되지 않습니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPersonaModalOpen(false)}
                className="kora-btn-glass h-9 w-9 shrink-0 flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-300"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 pb-[max(1.5rem,var(--safe-bottom))] space-y-4">
              {editingPersonaId ? (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {editingPersonaId === '__new__' ? '새 페르소나 추가' : '페르소나 수정'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setEditingPersonaId(null)}
                      className="text-xs text-slate-500 hover:underline whitespace-nowrap"
                    >
                      목록으로
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      이름 · {'{{user}}'} 치환
                    </label>
                    <input
                      type="text"
                      value={personaFormName}
                      onChange={(e) => setPersonaFormName(e.target.value)}
                      placeholder="예: 민준"
                      className="kora-input w-full min-h-[44px] px-3 py-[11px] leading-[20px] rounded-xl text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      목록 구분 메모 · 프롬프트 미전송
                    </label>
                    <input
                      type="text"
                      value={personaFormMemo}
                      onChange={(e) => setPersonaFormMemo(e.target.value)}
                      placeholder="예: 호그와트 슬리데린 편입생 버전"
                      className="kora-input w-full min-h-[44px] px-3 py-[11px] leading-[20px] rounded-xl text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      페르소나 설명 · 프롬프트 전송
                    </label>
                    <textarea
                      rows={5}
                      value={personaFormDesc}
                      onChange={(e) => setPersonaFormDesc(e.target.value)}
                      placeholder="외모, 성격, 배경, 말투 등 캐릭터가 알아야 할 나의 정보를 입력하세요..."
                      className="kora-input w-full rounded-xl p-3 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setEditingPersonaId(null)}
                      className="kora-btn-glass flex-1 h-10 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      disabled={!personaFormName.trim()}
                      onClick={handleSavePersonaForm}
                      className="kora-btn-primary flex-1 h-10 rounded-xl text-xs font-semibold flex items-center justify-center disabled:opacity-40"
                    >
                      저장
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      저장된 페르소나 ({personas.length}개)
                    </span>
                    <button
                      type="button"
                      onClick={openNewPersonaForm}
                      className="kora-btn-primary h-9 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />새 페르소나 추가
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {personas.map((p) => {
                      const selected = p.id === activePersona?.id;
                      return (
                        <div
                          key={p.id}
                          className={`p-3.5 rounded-xl border transition-all flex items-start justify-between gap-2 ${
                            selected
                              ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent-border)] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]'
                              : 'kora-glass-tile hover:border-[var(--kora-accent-border)]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectPersona(p.id);
                              onUpdateSettings({ userPersonaName: p.name });
                            }}
                            className="min-w-0 flex-1 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kora-accent)] rounded-lg"
                          >
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                {p.name}
                              </p>
                              {p.memo && (
                                <>
                                  <span aria-hidden="true" className="text-slate-400">
                                    ·
                                  </span>
                                  <span className="text-[var(--kora-accent-text)]">{p.memo}</span>
                                </>
                              )}
                              {selected && (
                                <>
                                  <span aria-hidden="true" className="text-slate-400">
                                    ·
                                  </span>
                                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-0.5">
                                    <Check className="w-3 h-3" /> 사용 중
                                  </span>
                                </>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 line-clamp-2">
                              {p.description || '(LLM 전달 내용 없음 — 이름만 전달됨)'}
                            </p>
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => openEditPersonaForm(p)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-[var(--kora-accent-text)] hover:bg-white/50 dark:hover:bg-white/[0.08]"
                              aria-label="페르소나 수정"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            {personas.length > 1 && (
                              <button
                                type="button"
                                onClick={() => onDeletePersona(p.id)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10"
                                aria-label="페르소나 삭제"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Embedded CharX / PNG / risum + Synced Expression Asset Preview Gallery Modal */}
      {assetsModalOpen && activeChar && (() => {
        const syncedExprAssets: CharxAsset[] = Object.entries(
          activeChar.expressionImages || {}
        )
          .filter(([, entry]) => Boolean(entry?.dataUrl))
          .map(([exprKey, entry]) => ({
            name: `expression_${exprKey}`,
            alias: entry.label ? `표정 · ${entry.label}` : `표정 · ${exprKey}`,
            type: 'image/png',
            ext: 'png',
            dataUrl: entry.dataUrl,
          }));
        const combinedAssets: CharxAsset[] = [...syncedExprAssets, ...activeChar.assets];
        return (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 p-0 sm:p-4">
          <div className="kora-glass-modal w-full sm:max-w-3xl max-h-[88%] flex flex-col rounded-t-3xl sm:rounded-2xl overflow-hidden">
            <div className="shrink-0 flex items-center justify-between gap-2 px-5 py-4 border-b border-slate-200/60 dark:border-white/[0.08]">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeChar.name} · 에셋 미리보기 ({combinedAssets.length}개)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  에셋 스튜디오 표정({syncedExprAssets.length}컷)과 카드 에셋({activeChar.assets.length}개)을 함께 미리봅니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPreviewAsset(null);
                  setAssetsModalOpen(false);
                }}
                className="kora-btn-glass h-9 w-9 shrink-0 flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-300"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {combinedAssets.length > 6 && (
              <div className="px-4 pt-3">
                <input
                  type="text"
                  value={assetSearch}
                  onChange={(e) => setAssetSearch(e.target.value)}
                  placeholder="에셋 이름 또는 표정 검색..."
                  className="kora-input w-full min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 pb-[max(1.25rem,var(--safe-bottom))] grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {combinedAssets
                .filter((a) => {
                  const q = assetSearch.trim().toLowerCase();
                  if (!q) return true;
                  return `${a.alias || ''} ${a.name}`.toLowerCase().includes(q);
                })
                .map((asset, i) => {
                  const img = isImageAsset(asset);
                  const audio = !img && isAudioAsset(asset);
                  return (
                    <div
                      key={`${asset.name}-${asset.alias || i}`}
                      className="kora-glass-tile rounded-xl overflow-hidden flex flex-col"
                    >
                      {img ? (
                        <button
                          type="button"
                          onClick={() => setPreviewAsset(asset)}
                          className="w-full h-36 bg-slate-900/5 dark:bg-black/30 overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kora-accent)]"
                        >
                          <img
                            src={asset.dataUrl}
                            alt={asset.alias || asset.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-contain hover:scale-105 transition-transform"
                          />
                        </button>
                      ) : audio ? (
                        <div className="h-36 flex items-center justify-center p-2">
                          <audio src={asset.dataUrl} controls className="w-full" />
                        </div>
                      ) : (
                        <video
                          src={asset.dataUrl}
                          controls
                          muted
                          className="w-full h-36 object-contain bg-black"
                        />
                      )}
                      <div className="p-2">
                        <p className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {asset.alias || asset.name}
                        </p>
                        <p className="text-[12px] font-mono text-slate-400 truncate">
                          {asset.name}
                        </p>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
        );
      })()}

      {/* Full-Size Asset Lightbox */}
      {previewAsset && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
          onClick={() => setPreviewAsset(null)}
        >
          <div
            className="max-w-3xl w-full max-h-[90%] flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="kora-glass-dark w-full flex items-center justify-between gap-2 px-4 py-2.5 rounded-2xl text-white">
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">
                  {previewAsset.alias || previewAsset.name}
                </p>
                <p className="text-xs font-mono text-slate-300 truncate">
                  {`{{img::${previewAsset.alias || previewAsset.name}}}`} · {previewAsset.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewAsset(null)}
                className="h-9 w-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white shrink-0"
                aria-label="미리보기 닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={previewAsset.dataUrl}
              alt={previewAsset.alias || previewAsset.name}
              referrerPolicy="no-referrer"
              className="max-h-[76%] max-w-full rounded-2xl object-contain bg-black/40 border border-white/10"
            />
          </div>
        </div>
      )}

      {/* Full-Size Chat Scene Image Lightbox */}
      {previewChatImage && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/82 backdrop-blur-md p-4"
          onClick={() => setPreviewChatImage(null)}
        >
          <div
            className="max-w-3xl w-full max-h-[92%] flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="kora-glass-dark w-full flex items-center justify-between gap-2 px-4 py-2.5 rounded-2xl text-white">
              <p className="text-sm font-semibold truncate">대화 장면 이미지</p>
              <div className="flex items-center gap-1.5 shrink-0">
                <a
                  href={previewChatImage.dataUrl}
                  download={`kora-scene-${Date.now()}.png`}
                  className="h-9 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  저장
                </a>
                {onOpenImageStudio && (
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewChatImage(null);
                      onOpenImageStudio();
                    }}
                    className="kora-btn-primary h-9 px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    통합 갤러리
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    updateMessagesInActiveSession(
                      messages.map((m) =>
                        m.id === previewChatImage.msgId
                          ? { ...m, attachedImage: undefined, updatedAt: Date.now() }
                          : m
                      )
                    );
                    setPreviewChatImage(null);
                  }}
                  className="h-9 px-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  제거
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewChatImage(null)}
                  className="h-9 w-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white shrink-0"
                  aria-label="닫기"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <img
              src={previewChatImage.dataUrl}
              alt="대화 장면 이미지"
              referrerPolicy="no-referrer"
              className="max-h-[78dvh] max-w-full rounded-2xl object-contain bg-black/40 border border-white/10"
            />
          </div>
        </div>
      )}

      <UnifiedGalleryPickerModal
        isOpen={chatGalleryPickerOpen}
        onClose={() => setChatGalleryPickerOpen(false)}
        onSelect={(item) => {
          if (item?.dataUrl) {
            const rawMeta = extractImageMetadataFromDataUrl(item.dataUrl);
            const fallbackMeta = buildExtractedMetaFromGalleryItem(item);
            const mergedMeta = rawMeta?.hasMetadata ? rawMeta : fallbackMeta;
            setPendingChatImage(item.dataUrl);
            setPendingChatImageMeta(mergedMeta);
            setPendingChatVisionAnalysis(null);
          }
          setChatGalleryPickerOpen(false);
        }}
        title="비전 첨부 이미지 선택"
        subtitle="SD · WebUI 저장 이미지를 채팅에 첨부합니다"
        currentImageUrl={pendingChatImage || undefined}
        settings={settings}
      />

      <ImageMetaGenerateModal
        isOpen={Boolean(metaGenerateModalState)}
        meta={metaGenerateModalState?.meta || null}
        settings={settings}
        models={models}
        fixedAppearance={activeChar?.visualAppearance}
        onClose={() => setMetaGenerateModalState(null)}
        onSchemaUpdated={(cache) => setComfySchemaCache(cache)}
        onGenerate={(sub) => {
          void handleGenerateFromAnalysis({
            ...sub,
            sourceLabel: '추출 메타데이터 설정으로 생성한 이미지',
          });
        }}
      />

      {applyToCharModalState && activeChar && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-md p-0 sm:p-4"
          onClick={() => setApplyToCharModalState(null)}
        >
          <div
            className="kora-glass-modal w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="kora-glass-bar flex items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-200/60 dark:border-white/[0.08]">
              <div className="flex items-center gap-2 min-w-0">
                <UserCheck className="w-4 h-4 text-pink-500 shrink-0" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeChar.name} · 캐릭터 설정에 반영
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setApplyToCharModalState(null)}
                className="kora-btn-glass h-8 w-8 rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-300"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs">
              {applyToCharModalState.positivePrompt.trim() && (
                <div className="space-y-2">
                  <p className="font-semibold text-slate-700 dark:text-slate-200">
                    고정 외형 프롬프트
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'replace', label: '덮어쓰기' },
                        { id: 'append', label: '기존에 추가' },
                        { id: 'skip', label: '반영 안 함' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setApplyAppearanceMode(opt.id)}
                        className={`h-8 rounded-lg border text-[12px] font-semibold ${
                          applyAppearanceMode === opt.id
                            ? 'border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                            : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <label className="flex items-center gap-2 pt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyAddOutfit}
                      onChange={(e) => setApplyAddOutfit(e.target.checked)}
                    />
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      새 의상 프리셋으로도 추가
                    </span>
                  </label>
                  {applyAddOutfit && (
                    <input
                      type="text"
                      value={applyOutfitName}
                      onChange={(e) => setApplyOutfitName(e.target.value)}
                      placeholder="의상 이름"
                      className="kora-input w-full min-h-[44px] px-3 py-[11px] leading-[20px] rounded-lg text-xs text-slate-900 dark:text-slate-100"
                    />
                  )}
                </div>
              )}

              {activeChar.comfyWorkflowJson?.trim() &&
                applyToCharModalState.meta &&
                (applyToCharModalState.meta.models.length > 0 ||
                  applyToCharModalState.meta.loras.length > 0) && (
                  <label className="flex items-start gap-2 pt-2 border-t border-slate-200/60 dark:border-white/[0.08] cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={applyComfyModelsLoras}
                      onChange={(e) => setApplyComfyModelsLoras(e.target.checked)}
                    />
                    <span className="text-slate-700 dark:text-slate-200 leading-relaxed">
                      캐릭터 전용 ComfyUI 워크플로우에 추출된 모델 · LoRA 오버라이드 반영
                    </span>
                  </label>
                )}
            </div>

            <div className="kora-glass-bar px-4 py-3 pb-[max(0.75rem,var(--safe-bottom))] border-t border-slate-200/60 dark:border-white/[0.08] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setApplyToCharModalState(null)}
                className="kora-btn-glass h-9 px-3.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleConfirmApplyToCharacter}
                className="kora-btn-primary h-9 px-4 rounded-xl text-xs font-semibold flex items-center gap-1"
              >
                <Check className="w-3.5 h-3.5" />
                반영하기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Model Picker & Reload Sheet */}
      <AnimatePresence>
      {modelSheetOpen && (
        <motion.div
          key="chat-model-sheet-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={() => setModelSheetOpen(false)}
          className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <motion.div
            key="chat-model-sheet"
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
              <div className="flex items-center gap-1 shrink-0">
                {settings.llmBaseUrl.trim() && (
                  <button
                    type="button"
                    disabled={refreshingModels || startingLocalLlm}
                    onClick={async () => {
                      setRefreshingModels(true);
                      setChatError(null);
                      try {
                        const res = await testLocalLlmConnection(
                          settings.llmBaseUrl,
                          settings.llmAccessToken,
                          settings.llmExtraHeadersJson
                        );
                        if (res.ok && res.models) {
                          onUpdateSettings({
                            llmFetchedModels: res.models,
                            activeLlmRuntime: 'api',
                            ...(res.models[0] && !res.models.includes(settings.llmModelName)
                              ? { llmModelName: res.models[0] }
                              : {}),
                          });
                          setImportNotice(`API 모델 ${res.models.length}개를 불러왔습니다.`);
                          setTimeout(() => setImportNotice(null), 3500);
                        } else {
                          setChatError(res.message);
                        }
                      } finally {
                        setRefreshingModels(false);
                      }
                    }}
                    className="kora-press touch-target rounded-full flex items-center justify-center text-slate-500 dark:text-[#C4C7C5] hover:bg-black/5 dark:hover:bg-white/[0.06]"
                    aria-label="API 모델 새로고침"
                    title="API 모델 새로고침"
                  >
                    <RefreshCw className={`w-4 h-4 ${refreshingModels ? 'animate-spin' : ''}`} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setModelSheetOpen(false)}
                  className="kora-press touch-target -mr-2 rounded-full flex items-center justify-center text-slate-500 dark:text-[#C4C7C5]"
                  aria-label="닫기"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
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
                      onUpdateSettings({ activeLlmRuntime: 'api', pcServerLlmActive: true });
                      setModelSheetOpen(false);
                    }}
                    className={`w-full min-h-[46px] p-2.5 rounded-2xl text-left border transition-colors ${
                      isPcServerLlm(settings)
                        ? 'border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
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
                            onUpdateSettings({ activeLlmRuntime: 'api' });
                            setModelSheetOpen(false);
                          }}
                          className={`p-2.5 rounded-2xl text-left border transition-colors ${
                            isApiActive
                              ? 'border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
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
                          disabled={startingLocalLlm}
                          onClick={() => {
                            setModelSheetOpen(false);
                            void handleLoadLocalModel(quickLocal);
                          }}
                          className={`p-2.5 rounded-2xl text-left border transition-colors ${
                            isLocalActive
                              ? 'border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                              : 'border-white/10 bg-[var(--kora-surface-1)] hover:bg-[var(--kora-surface-2)] text-slate-800 dark:text-[#E3E3E3]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="inline-flex items-center gap-1 text-[12px] font-bold uppercase tracking-wide">
                              <Cpu className="w-3 h-3 text-[var(--kora-accent)] shrink-0" />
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
                      onUpdateSettings({ activeLlmRuntime: 'aicore' });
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
                        disabled={startingLocalLlm}
                        onClick={() => {
                          setModelSheetOpen(false);
                          void handleLoadLocalModel(lm);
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
                            onUpdateSettings({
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

              {localLlms.length === 0 && !settings.llmBaseUrl.trim() && !hasPcServerConfigured(settings) && (
                <div className="rounded-2xl bg-[var(--kora-surface-1)] p-5 text-center space-y-1">
                  <p className="text-sm font-medium text-slate-800 dark:text-[#E3E3E3]">
                    연결된 모델이 없습니다
                  </p>
                  <p className="text-xs text-slate-500 dark:text-[#9AA0A6]">
                    아래 설정에서 로컬 모델이나 API를 연결하세요.
                  </p>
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
                    onOpenModelsApp();
                  }}
                  className="kora-btn-glass min-h-[44px] px-3 rounded-full text-xs font-semibold text-slate-800 dark:text-[#E3E3E3]"
                >
                  로컬 모델 관리
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setModelSheetOpen(false);
                    onOpenSettingsApp();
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

      {/* Compact Tools Sheet */}
      <AnimatePresence>
      {toolsMenuOpen && (
        <motion.div
          key="chat-tools-sheet-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={() => setToolsMenuOpen(false)}
          className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <motion.div
            key="chat-tools-sheet"
            initial={{ opacity: 0, y: 20, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="kora-sheet w-full sm:max-w-md max-h-[85dvh] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden pb-[max(1rem,var(--safe-bottom))]"
          >
            <div className="px-5 py-3.5 flex items-center justify-between shrink-0 border-b border-black/[0.06] dark:border-white/[0.06]">
              <h2 className="text-base font-semibold text-slate-900 dark:text-[#E3E3E3]">
                채팅 도구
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

            <div className="px-3.5 pt-3 pb-3 overflow-y-auto overscroll-contain grid grid-cols-2 gap-2">
              {/* Custom Agent Selector (Full-width header row) */}
              <div className="col-span-2 kora-glass-tile w-full px-3.5 py-2.5 rounded-2xl space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-[#E3E3E3] flex items-center gap-1.5">
                    <Bot className="w-3.5 h-3.5 text-[var(--kora-accent)] shrink-0" />
                    커스텀 에이전트
                  </span>
                  {activeCustomAgent && (
                    <span className="text-[12px] font-mono text-[var(--kora-accent-text)]">
                      {formatAgentEngineModeLabel(activeCustomAgent.engineMode)}
                    </span>
                  )}
                </div>
                <select
                  aria-label="1:1 채팅 커스텀 에이전트 선택"
                  value={activeChatAgentId}
                  onChange={(e) => handleSelectChatAgent(e.target.value)}
                  className="kora-input w-full min-h-[44px] px-3 py-[11px] leading-[20px] rounded-xl text-xs"
                >
                  <option value="">사용 안 함 (기본 캐릭터 채팅)</option>
                  {customAgents.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {ag.icon || '🤖'} {ag.name} ({formatAgentEngineModeLabel(ag.engineMode)})
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  onUpdateSettings({
                    chatViewMode: settings.chatViewMode === 'novel' ? 'bubble' : 'novel',
                  });
                  setToolsMenuOpen(false);
                }}
                className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center justify-between gap-1.5 text-left min-w-0"
              >
                <span className="flex items-center gap-2 min-w-0">
                  {settings.chatViewMode === 'novel' ? (
                    <MessageSquare className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                  ) : (
                    <BookOpen className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                  )}
                  <span className="truncate">
                    {settings.chatViewMode === 'novel' ? '말풍선 뷰' : '소설 몰입 뷰'}
                  </span>
                </span>
                <span className="text-[12px] font-semibold text-[var(--kora-accent-text)] shrink-0">
                  전환
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setToolsMenuOpen(false);
                  setSessionsModalOpen(true);
                }}
                className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left min-w-0"
              >
                <MessageSquarePlus className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                <span className="truncate">채팅방 · 분기</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setToolsMenuOpen(false);
                  setCharConfigOpen(true);
                }}
                className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left min-w-0"
              >
                <Settings2 className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                <span className="truncate">캐릭터 · 채팅 설정</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setToolsMenuOpen(false);
                  setEditingPersonaId(null);
                  setPersonaModalOpen(true);
                }}
                className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left min-w-0"
              >
                <User className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="truncate">페르소나 ({effectiveUserName})</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setToolsMenuOpen(false);
                  setPresetModalOpen(true);
                }}
                className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left min-w-0"
              >
                <Layers className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="truncate">프리셋 · 모듈</span>
              </button>

              <button
                type="button"
                data-testid="chat-tools-risu-modules-toggle"
                onClick={() => {
                  if (!activeSession || risuModules.length === 0) {
                    setToolsMenuOpen(false);
                    setPresetTab('module');
                    setPresetModalOpen(true);
                    return;
                  }
                  const hasActive = activeRisuModules.length > 0;
                  if (hasActive) {
                    updateActiveSession({
                      enabledModuleIds: [],
                      disabledModuleIds: risuModules.map((m) => m.id),
                    });
                    setImportNotice('이 채팅방의 Risu 모듈을 껐습니다.');
                  } else {
                    updateActiveSession({
                      enabledModuleIds: risuModules.map((m) => m.id),
                      disabledModuleIds: [],
                    });
                    setImportNotice(`이 채팅방의 Risu 모듈 ${risuModules.length}개를 켰습니다.`);
                  }
                  setTimeout(() => setImportNotice(null), 2600);
                }}
                className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center justify-between gap-1.5 text-left min-w-0"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Layers className="w-4 h-4 text-sky-400 shrink-0" />
                  <span className="truncate">Risu 모듈</span>
                </span>
                <span
                  className={`text-[12px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 whitespace-nowrap ${
                    activeRisuModules.length > 0
                      ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                      : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {risuModules.length === 0
                    ? '관리'
                    : activeRisuModules.length > 0
                      ? `켜짐 ${activeRisuModules.length}`
                      : '꺼짐'}
                </span>
              </button>

              {activeChar &&
                activeChar.assets.length + Object.keys(activeChar.expressionImages || {}).length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setAssetsModalOpen(true);
                  }}
                  className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left min-w-0"
                >
                  <ImageIcon className="w-4 h-4 text-sky-400 shrink-0" />
                  <span className="truncate">
                    에셋 ({activeChar.assets.length + Object.keys(activeChar.expressionImages || {}).length})
                  </span>
                </button>
              )}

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
                      const validMsgs = messages.filter((m) => !m.disabled);
                      if (validMsgs.length < 2) {
                        showMlKitToast('요약할 대화가 2개 이상 필요합니다.');
                        return;
                      }
                      setIsQuickSummarizing(true);
                      const transcript = validMsgs
                        .slice(-16)
                        .map(
                          (m) =>
                            `${m.role === 'user' ? effectiveUserName : effectiveCharName}: ${m.content.slice(0, 400)}`
                        )
                        .join('\n');
                      void summarizeWithMlKit({
                        text: transcript,
                        settings,
                        models,
                        inputType: 'conversation',
                        outputType: 'three_bullets',
                      })
                        .then((s) => setQuickChatSummary(s || '요약 결과가 비어 있습니다.'))
                        .catch((e) => showMlKitToast(formatMlKitError(e)))
                        .finally(() => setIsQuickSummarizing(false));
                    });
                  }}
                  className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left min-w-0 disabled:opacity-50"
                >
                  <Sparkles className={`w-4 h-4 text-sky-400 shrink-0 ${isQuickSummarizing ? 'animate-spin' : ''}`} />
                  <span className="truncate">{isQuickSummarizing ? '대화 요약 중...' : '대화 요약'}</span>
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
                        pendingChatImage ||
                        [...messages].reverse().find((m) => Boolean(m.attachedImage))?.attachedImage;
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
                          setQuickImageDescription(desc || '이미지에서 추출된 설명이 비어 있습니다.')
                        )
                        .catch((e) => showMlKitToast(formatMlKitError(e)))
                        .finally(() => setIsQuickDescribingImage(false));
                    });
                  }}
                  className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left min-w-0 disabled:opacity-50"
                >
                  <ImageIcon className="w-4 h-4 text-sky-400 shrink-0" />
                  <span className="truncate">{isQuickDescribingImage ? '설명 추출 중...' : '첨부 이미지 설명'}</span>
                </button>
              )}

              {onOpenAiCore && (
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    onOpenAiCore();
                  }}
                  className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left min-w-0"
                >
                  <Cpu className="w-4 h-4 text-sky-500 shrink-0" />
                  <span className="truncate">AI Core · 에이전트</span>
                </button>
              )}

              {onAddLtmMemory && (
                <button
                  type="button"
                  disabled={ltmSummarizing}
                  onClick={() => {
                    setToolsMenuOpen(false);
                    void handleManualSoloLtmSummarize();
                  }}
                  className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left min-w-0 disabled:opacity-50"
                >
                  <Sparkles className={`w-4 h-4 text-violet-400 shrink-0 ${ltmSummarizing ? 'animate-spin' : ''}`} />
                  <span className="truncate">{ltmSummarizing ? '기억 요약 중...' : '기억 요약'}</span>
                </button>
              )}

              {onAddLtmMemory && (
                <button
                  type="button"
                  data-testid="chat-tools-hypa-summarize-now"
                  disabled={ltmSummarizing}
                  onClick={() => {
                    setToolsMenuOpen(false);
                    void handleManualHypaSummarizeNow();
                  }}
                  className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left min-w-0 disabled:opacity-50"
                >
                  <Database className={`w-4 h-4 text-indigo-400 shrink-0 ${ltmSummarizing ? 'animate-spin' : ''}`} />
                  <span className="truncate">{ltmSummarizing ? '하이파 요약 중...' : '하이파 지금 요약'}</span>
                </button>
              )}

              {onOpenLtm && (
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    onOpenLtm(activeSession?.id);
                  }}
                  className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left min-w-0"
                >
                  <Database className="w-4 h-4 text-violet-400 shrink-0" />
                  <span className="truncate">기억 그래프 {ltmCountForChar > 0 ? `(${ltmCountForChar})` : ''}</span>
                </button>
              )}

              {onOpenGroupChat && (
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    onOpenGroupChat();
                  }}
                  className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left min-w-0"
                >
                  <Users className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="truncate">그룹 대화</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onUpdateSettings({
                    emotionEngineEnabled: settings.emotionEngineEnabled === false,
                  });
                }}
                className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center justify-between gap-1.5 text-left min-w-0"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Smile className="w-4 h-4 text-pink-400 shrink-0" />
                  <span className="truncate">감정 엔진</span>
                </span>
                <span
                  className={`text-[12px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${
                    settings.emotionEngineEnabled !== false
                      ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                      : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {settings.emotionEngineEnabled !== false ? '켜짐' : '꺼짐'}
                </span>
              </button>

              {settings.emotionEngineEnabled !== false && (
                <button
                  type="button"
                  onClick={() => {
                    onUpdateSettings({
                      emotionTypingBreathEnabled:
                        settings.emotionTypingBreathEnabled === false,
                    });
                  }}
                  className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center justify-between gap-1.5 text-left min-w-0"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Sparkles className="w-4 h-4 text-sky-400 shrink-0" />
                    <span className="truncate">타이핑 호흡</span>
                  </span>
                  <span
                    className={`text-[12px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${
                      settings.emotionTypingBreathEnabled !== false
                        ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                        : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {settings.emotionTypingBreathEnabled !== false ? '켜짐' : '꺼짐'}
                  </span>
                </button>
              )}

              {onOpenAssetStudio && (
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    onOpenAssetStudio();
                  }}
                  className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left min-w-0"
                >
                  <Palette className="w-4 h-4 text-fuchsia-400 shrink-0" />
                  <span className="truncate">에셋 스튜디오</span>
                </button>
              )}

              {onOpenWorkshop && (
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    onOpenWorkshop();
                  }}
                  className="kora-glass-tile kora-press w-full min-h-[46px] px-3 py-2 rounded-2xl text-[12px] sm:text-[13px] font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center gap-2 text-left min-w-0"
                >
                  <BookOpen className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="truncate">공방에서 편집</span>
                </button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
      {/* Emotion Engine Status Inspector Popover / Sheet */}
      {emotionInspectorOpen && activeChatEmotion && activeEmotionDef && (() => {
        const baseSpeed = activeChar?.voiceProfile?.speed ?? 1.0;
        const basePitch = activeChar?.voiceProfile?.pitch ?? 1.0;
        const voiceMod = resolveEmotionVoiceModulation({
          emotionKey: activeChatEmotion.key,
          intensity: activeChatEmotion.intensity,
          baseSpeed,
          basePitch,
        });
        const speedPct = Math.round(voiceMod.speedDeltaRatio * 100);
        const pitchPct = Math.round(voiceMod.pitchDeltaRatio * 100);
        const formatSignedPct = (n: number) => (n > 0 ? `+${n}%` : `${n}%`);
        const continuityState = activeSession?.lastEmotion;
        const continuityDef = continuityState ? getEmotionDefinition(continuityState.key) : null;
        return (
          <div
            data-testid="chat-emotion-inspector-modal"
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-4"
            onClick={() => setEmotionInspectorOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="감정 엔진 상태 상세"
              className="w-full max-w-sm rounded-2xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] p-4 space-y-3 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Smile className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                  <h3 className="text-sm font-bold text-[var(--kora-text)] truncate">
                    감정 엔진 동작 상태
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setEmotionInspectorOpen(false)}
                  className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--kora-text-muted)] hover:bg-black/5 dark:hover:bg-white/10"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded-xl border border-[var(--kora-border)] bg-black/[0.025] dark:bg-white/[0.03] divide-y divide-[var(--kora-border)] text-xs">
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-[var(--kora-text-muted)]">현재 감정 · 강도</span>
                  <span className="font-semibold text-[var(--kora-text)] tabular-nums">
                    {activeEmotionDef.labelKo} ({Math.round((activeChatEmotion.intensity ?? 0.5) * 100)}%)
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-[var(--kora-text-muted)]">감지 방식</span>
                  <span className="font-semibold text-[var(--kora-accent-text)]">
                    {activeChatEmotion.source === 'tag' ? 'AI 태그 감지' : '문장 추정'}
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-[var(--kora-text-muted)]">음성 속도 · 톤 보정</span>
                  <span className="font-mono font-semibold text-[var(--kora-text)] tabular-nums">
                    속도 {formatSignedPct(speedPct)} ({voiceMod.speed.toFixed(2)}x) · 톤 {formatSignedPct(pitchPct)} ({voiceMod.pitch.toFixed(2)})
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-[var(--kora-text-muted)]">감정 관성 상태</span>
                  <span className="font-semibold text-[var(--kora-text)] truncate max-w-[190px] text-right">
                    {continuityState && continuityDef
                      ? `유지 중 · ${continuityDef.shortLabelKo} ${Math.round((continuityState.intensity ?? 0.5) * 100)}%`
                      : '초기 대기 상태'}
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-[var(--kora-text-muted)]">표정 이미지 매칭</span>
                  <span className="font-medium text-[var(--kora-text-secondary)]">
                    {headerAvatarResolved.isExpressionAsset
                      ? `전용 표정 (${headerAvatarResolved.matchedKey})`
                      : '기본 프로필 모션 적용'}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    onUpdateSettings({ showEmotionStatusBadge: false });
                    setEmotionInspectorOpen(false);
                  }}
                  className="text-xs font-medium text-[var(--kora-text-muted)] hover:text-[var(--kora-text)]"
                >
                  상단 배지 숨기기
                </button>
                <button
                  type="button"
                  onClick={() => setEmotionInspectorOpen(false)}
                  className="h-8 px-3.5 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold"
                >
                  확인
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      </AnimatePresence>

      {pendingDeleteMsgId && (
        <div
          data-testid="chat-delete-confirm-modal"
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
                data-testid="chat-delete-confirm-accept"
                onClick={() => {
                  const target = pendingDeleteMsgId;
                  setPendingDeleteMsgId(null);
                  performDeleteMessage(target);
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
