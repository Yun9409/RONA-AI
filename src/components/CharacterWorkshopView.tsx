import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Database,
  Download,
  Globe2,
  Image as ImageIcon,
  Images,
  Languages,
  Loader2,
  MessageSquare,
  MoreVertical,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shirt,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { hasPcServerConfigured, isPcServerImage, isPcServerLlm } from '../utils/pcServerClient';
import { AnimatePresence, motion } from 'motion/react';
import type {
  AuxiliaryTaskKind,
  CharacterCard,
  CharxAsset,
  EngineSettings,
  GeneratedImageItem,
  GroupWorldview,
  KoraCustomAgent,
  KoraCustomSkill,
  LocalModel,
  LorebookEntry,
  LtmMemoryNode,
  MlKitAgentToolId,
  RisuPreset,
} from '../types/studio';
import { UnifiedGalleryPickerModal } from './UnifiedGalleryPickerModal';
import { CommaTokenInput } from './CommaTokenInput';
import { getAvatarImageStyle, normalizeAvatarPosition } from './CharacterAvatar';
import {
  deleteCharExpressionImageFromIdb,
  ensureIndependentImageDataUrl,
  loadSingleCharAssetsFromIdb,
} from '../utils/assetStore';
import { parseCharacterFile, parseRisuPresetFile } from '../utils/fileParsers';
import {
  combineImagePrompt,
  generateStudioImage,
  type ImageGenerationProgress,
} from '../utils/imageBackends';
import { validateAndSummarizeComfyWorkflow } from '../utils/modelHubAndComfy';
import { CharComfyWorkflowEditor } from './CharComfyWorkflowEditor';
import {
  probeImageDimensions,
  saveGalleryImageToIdb,
} from '../utils/imageGalleryIdb';
import {
  persistableImageDataUrlFromUrl,
  revokePcServerObjectUrl,
} from '../utils/pcServerClient';
import { sendLocalLlmChat } from '../utils/localBackends';
import { MlKitImageDescribeButton, MlKitTextAssistBar } from './MlKitAssistWidgets';
import { CharacterVoiceBankPanel } from './CharacterVoiceBankPanel';
import { KnowledgeDocumentPanel } from './KnowledgeDocumentPanel';
import {
  isMlKitAgentToolEnabled,
  isMlKitFeatureUsable,
  runMlKitAgentWithTools,
  sanitizeMlKitSessionId,
} from '../utils/mlKitGenAiService';
import {
  composeAgentSystemPrompt,
  formatAgentEngineModeLabel,
  hydrateAgentHubFromIdb,
  loadActiveWorkshopAgentId,
  loadCustomAgents,
  loadCustomSkills,
  resolveEffectiveSettingsForCustomAgent,
  saveActiveWorkshopAgentId,
  subscribeAgentHub,
} from '../utils/agentHubStore';
import {
  appLanguageToTargetName,
  resolveTranslationTargetLang,
} from '../utils/i18n';
import {
  runWithAuxiliaryRouting,
  runWithImageBackendLifecycle,
  runWithLocalLlmLifecycle,
  scheduleLocalLlmIdleUnload,
} from '../utils/onDeviceLifecycle';
import {
  buildWorkshopRagIndex,
  clearWorkshopRagLogs,
  composeWorkshopImagePrompt,
  getWorkshopRagLogs,
  loadWorkshopGlobalRagEnabled,
  runWorkshopGlobalRagSync,
  sanitizeBaseVisualTags,
  saveWorkshopGlobalRagEnabled,
  type WorkshopGlobalRagSyncSummary,
  type WorkshopImagePromptResult,
  type WorkshopRagQueryOptions,
  type WorkshopRagTraceEntry,
  type WorkshopSheetPreset,
} from '../utils/workshopRag';
import {
  clearUnifiedRagLogs,
  getUnifiedRagEngine,
  getUnifiedRagLogs,
  syncUnifiedRagIndex,
  type UnifiedRagResult,
  type UnifiedRagTraceEntry,
} from '../utils/unifiedRagEngine';
import { RagContextBadge } from './RagContextBadge';
import { ImagePromptRefineControl } from './ImagePromptRefineControl';
import {
  PromptTagAutocompleteDropdown,
  useTagInputFocus,
} from './TagAutocompletePanel';
import { PresetSamplingEditor } from './PresetSamplingEditor';
import { WorkshopLorebookList } from './WorkshopLorebookList';
import { WorkshopCopilotTab } from './WorkshopCopilotTab';
import { KOREAN_NATURAL_PROSE_GUIDELINE } from '../utils/koreanProseGuidelines';
import {
  buildCopilotApplyFeedback,
  type CopilotLoreProposal,
  type CopilotUndoSnapshot,
  type WorkshopCopilotProposal,
} from '../utils/workshopCopilot';
import {
  applyPresetSampling,
  buildPresetGuidanceText,
  extractJsonFromLlm,
  resolveActivePreset,
} from '../utils/presetUtils';
import {
  exportCharacterCardCharx,
  exportCharacterCardJson,
  exportCharacterCardPng,
  exportLorebookJson,
  parseLorebookJsonText,
} from '../utils/cardExport';
import { useOverlayBackHandler } from '../utils/backNavigation';

export type WorkshopTab = 'copilot' | 'character' | 'lorebook' | 'worldview';

type EditableCardField =
  | 'name'
  | 'subtitle'
  | 'tags'
  | 'personality'
  | 'description'
  | 'scenario'
  | 'firstMessage'
  | 'mesExample'
  | 'systemPrompt'
  | 'postHistoryInstructions'
  | 'creatorNotes';

type CardTranslateLang = 'auto' | '한국어' | 'English' | '日本語' | '中文' | 'Français';

function normalizeCardResponseLang(lang: string): CharacterCard['responseLang'] {
  if (lang === '中文' || lang === '简体中文') return '简体中文';
  if (lang === '한국어' || lang === 'English' || lang === '日本語' || lang === 'Français') {
    return lang;
  }
  return '자동 (원문 유지)';
}

interface CharacterWorkshopViewProps {
  characters: CharacterCard[];
  activeCharId: string;
  onSelectChar: (id: string) => void;
  onAddCharacter: (card: CharacterCard) => void;
  onUpdateCharacter: (card: CharacterCard) => void;
  onDeleteCharacter: (id: string) => void;
  worldviews: GroupWorldview[];
  activeWorldviewId: string;
  onSelectWorldview: (id: string) => void;
  onAddWorldview: (worldview: GroupWorldview) => void;
  onUpdateWorldview: (worldview: GroupWorldview) => void;
  onDeleteWorldview: (id: string) => void;
  presets: RisuPreset[];
  activePresetId: string;
  onSelectPreset: (id: string) => void;
  onAddPreset: (preset: RisuPreset) => void;
  onUpdatePreset: (preset: RisuPreset) => void;
  models?: LocalModel[];
  settings: EngineSettings;
  ltmMemories?: LtmMemoryNode[];
  initialTab?: WorkshopTab;
  onSyncFirstMessage?: (charId: string, firstMessage: string) => void;
  onOpenChat: () => void;
  onOpenGroupChat: () => void;
  onOpenSettings: () => void;
  onOpenModels: () => void;
  onOpenQuickModelRouting?: () => void;
  onOpenAssetStudio?: () => void;
}

interface GeneratedCharacterDraft {
  name?: string;
  subtitle?: string;
  personality?: string;
  description?: string;
  scenario?: string;
  firstMessage?: string;
  alternateGreetings?: string[];
  mesExample?: string;
  systemPrompt?: string;
  postHistoryInstructions?: string;
  creatorNotes?: string;
  tags?: string[];
  visualAppearance?: string;
  visualOutfits?: Array<{
    name?: string;
    prompt?: string;
  }>;
  lorebook?: Array<{
    name?: string;
    keys?: string[];
    content?: string;
    alwaysActive?: boolean;
  }>;
}

interface GeneratedLoreDraft {
  id?: string;
  name?: string;
  keys?: string[];
  content?: string;
  alwaysActive?: boolean;
}

function stripThinkAndFences(raw: string): string {
  let out = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenced = out.match(/^```(?:\w+)?\s*([\s\S]*?)```$/);
  if (fenced) out = fenced[1].trim();
  return out.trim();
}

function parseLlmJsonSafe<T>(
  raw: string,
  opts?: { expectArray?: boolean; debugLabel?: string }
): T {
  return extractJsonFromLlm<T>(raw, opts);
}

const STRICT_JSON_OBJECT_OUTPUT_RULE = [
  '[출력 형식 엄수 규칙]',
  '- 마크다운 코드블록(```json, ```), 인사말, 부연 설명 없이 오직 유효한 단일 JSON 객체({ ... })만 출력하세요.',
  '- 문자열 값 내부의 큰따옴표(")는 반드시 백슬래시로 이스케이프(\\")하고, 줄바꿈은 실제 개행 대신 \\n을 사용하세요.',
  '- 마지막 항목 뒤에 불필요한 후행 쉼표(trailing comma)를 절대 넣지 마세요.',
].join('\n');

const STRICT_JSON_ARRAY_OUTPUT_RULE = [
  '[출력 형식 엄수 규칙]',
  '- 마크다운 코드블록(```json, ```), 인사말, 부연 설명 없이 오직 유효한 단일 JSON 배열([ ... ])만 출력하세요.',
  '- 문자열 값 내부의 큰따옴표(")는 반드시 백슬래시로 이스케이프(\\")하고, 줄바꿈은 실제 개행 대신 \\n을 사용하세요.',
  '- 마지막 항목 뒤에 불필요한 후행 쉼표(trailing comma)를 절대 넣지 마세요.',
].join('\n');

function coerceOptionalText(val: unknown): string | undefined {
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) {
    const joined = val
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean)
      .join('\n');
    return joined || undefined;
  }
  return undefined;
}

function coerceStringArray(val: unknown): string[] | undefined {
  if (Array.isArray(val)) {
    return val.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  if (typeof val === 'string') {
    return val
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return undefined;
}

function normalizeGeneratedLoreList(raw: unknown): GeneratedLoreDraft[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const candidate = obj.lorebook ?? obj.entries ?? obj.items ?? obj.data;
    if (Array.isArray(candidate)) {
      list = candidate;
    } else if (typeof obj.name === 'string' || typeof obj.content === 'string') {
      list = [obj];
    }
  }
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      ...(typeof item.id === 'string' && item.id.trim() ? { id: item.id.trim() } : {}),
      name: coerceOptionalText(item.name) ?? '',
      keys: coerceStringArray(item.keys ?? item.keywords) ?? [],
      content: coerceOptionalText(item.content ?? item.description) ?? '',
      alwaysActive: Boolean(item.alwaysActive ?? item.constant),
    }));
}

function normalizeGeneratedCharacterDraft(
  raw: unknown,
  fillMissingDefaults = false
): GeneratedCharacterDraft {
  let src: Record<string, unknown> = {};
  if (Array.isArray(raw)) {
    const first = raw.find((x) => x && typeof x === 'object');
    if (first && typeof first === 'object') src = first as Record<string, unknown>;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const wrapped = obj.character ?? obj.card ?? obj.data ?? obj.result;
    src =
      wrapped && typeof wrapped === 'object' && !Array.isArray(wrapped)
        ? (wrapped as Record<string, unknown>)
        : obj;
  }

  const pickStr = (key: string): string | undefined => {
    const v = coerceOptionalText(src[key]);
    if (v !== undefined) return v;
    return fillMissingDefaults ? '' : undefined;
  };
  const pickArr = (key: string): string[] | undefined => {
    const v = coerceStringArray(src[key]);
    if (v !== undefined) return v;
    return fillMissingDefaults ? [] : undefined;
  };

  const outfitsRaw = Array.isArray(src.visualOutfits) ? src.visualOutfits : undefined;
  const visualOutfits = outfitsRaw
    ? outfitsRaw
        .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
        .map((o) => ({
          name: coerceOptionalText(o.name) ?? '',
          prompt: coerceOptionalText(o.prompt) ?? '',
        }))
    : fillMissingDefaults
      ? []
      : undefined;

  const loreRaw = src.lorebook !== undefined ? normalizeGeneratedLoreList(src.lorebook) : undefined;

  return {
    name: pickStr('name'),
    subtitle: pickStr('subtitle'),
    personality: pickStr('personality'),
    description: pickStr('description'),
    scenario: pickStr('scenario'),
    firstMessage: pickStr('firstMessage'),
    alternateGreetings: pickArr('alternateGreetings'),
    mesExample: pickStr('mesExample'),
    systemPrompt: pickStr('systemPrompt'),
    postHistoryInstructions: pickStr('postHistoryInstructions'),
    creatorNotes: pickStr('creatorNotes'),
    tags: pickArr('tags'),
    visualAppearance: pickStr('visualAppearance'),
    visualOutfits,
    lorebook: loreRaw ?? (fillMissingDefaults ? [] : undefined),
  };
}

const WORKSHOP_BACKEND_LABELS: Record<EngineSettings['imageBackend'], string> = {
  sd: '온디바이스 이미지',
  comfyui: 'ComfyUI',
  forge: 'WebUI Forge Neo',
  openrouter: 'OpenRouter',
  novelai: 'NovelAI V5',
  custom_api: '커스텀 API',
};

const DETAILED_PROFILE_WRITING_RULES = [
  '상세 프로필 작성 기준 (추상적·짧은 요약 금지, 구체적 묘사 필수):',
  '1. description 항목에는 반드시 다음 5개 섹션 제목을 순서대로 포함하여 입체적으로 서술하세요:',
  '   [외형 디테일] 헤어스타일·색상, 눈동자(색상·눈매·시선), 체형·인상, 시그니처 액세서리/소품, 기본 의상 구성',
  '   [성격 및 내면] 겉으로 드러나는 태도, 내면의 가치관·핵심 동기, 약점/콤플렉스, 감정 기복 패턴',
  '   [말투 및 행동 습관] 고유 어미·화법, {{user}} 및 타인 호칭 규칙, 상황별 대표 대사 예시 3가지 이상(평상시 / 당황 / 분노·진지함), 무의식적 버릇·제스처',
  '   [배경 스토리 및 현재 목표] 출신·과거 주요 사건, 현재 처한 상황, 단기·장기 목표',
  '   [관계 및 세계관 접점] 주변 인물·세력과의 구체적 관계, 세계관 규칙·질서 속 역할과 위치',
  '2. personality 항목에는 겉태도·내면 동기·약점/콤플렉스·감정 패턴·고유 말투 및 호칭 핵심을 밀도 있게 정리하세요.',
  '3. visualAppearance 항목에는 이미지 모델 전용 고정 외형(Base) 영어 태그만 쉼표(,)로 구분해 작성하세요(예: silver long hair, crimson eyes, slender build, silver hairpin). 서술문·성격·배경·한국어를 절대 섞지 마세요.',
  '4. visualOutfits 항목에는 대표 기본 의상 1~2개를 {"name":"의상명","prompt":"clean English outfit tags"} 형태로 작성하세요.',
].join('\n');

const CARD_FIELD_META: Record<
  EditableCardField,
  { label: string; guide: string; singleLine?: boolean }
> = {
  name: {
    label: '캐릭터 이름',
    guide: '캐릭터의 이름만 간결하게 한 줄로 출력하세요. 설명이나 따옴표 없이 이름만 출력하세요.',
    singleLine: true,
  },
  subtitle: {
    label: '한 줄 소개',
    guide: '캐릭터의 매력을 한 줄로 요약한 짧은 소개문만 출력하세요.',
    singleLine: true,
  },
  tags: {
    label: '태그',
    guide: '캐릭터와 배경을 대표하는 태그 4~8개를 쉼표(,)로 구분한 한 줄 텍스트로만 출력하세요. 예: 미스터리, 차분함, 기록관, 한국어',
    singleLine: true,
  },
  personality: {
    label: '성격 · 말투 요약',
    guide: '추상적 단어 나열을 피하고, 겉으로 드러나는 태도, 내면의 가치관·핵심 동기, 약점/콤플렉스, 감정 기복 패턴, 고유 어미·화법·호칭 규칙, 무의식적 행동 버릇을 구체적으로 정리한 본문만 출력하세요.',
  },
  description: {
    label: '캐릭터 상세 설정',
    guide: '반드시 [외형 디테일], [성격 및 내면], [말투 및 행동 습관](상황별 대표 대사 예시 3가지 이상 포함), [배경 스토리 및 현재 목표], [관계 및 세계관 접점] 섹션으로 구분해 매우 구체적이고 입체적인 프로필 본문만 출력하세요.',
  },
  scenario: {
    label: '초기 시나리오',
    guide: '{{user}}와 {{char}}가 처한 현재 시간·장소·분위기, 직전 사건의 맥락, 서로의 관계 및 당면한 목표를 생생하게 서술한 본문만 출력하세요.',
  },
  firstMessage: {
    label: '첫 메시지',
    guide: '롤플레잉 시작 시 {{char}}가 {{user}}에게 건네는 몰입감 있는 첫 지문과 대사 본문만 출력하세요. {{char}}, {{user}} 매크로를 자연스럽게 유지/활용하세요.',
  },
  mesExample: {
    label: '예시 대화',
    guide: '평상시, 당황했을 때, 분노/진지할 때 등 3가지 이상의 상황별 {{user}}와 {{char}}의 대표 대화({{user}}: ... / {{char}}: ...)를 말투와 무의식적 버릇이 드러나게 작성하세요.',
  },
  systemPrompt: {
    label: '캐릭터 전용 시스템 프롬프트',
    guide: '이 캐릭터 전용 롤플레잉 지침/서술 규칙 프롬프트 본문만 출력하세요.',
  },
  postHistoryInstructions: {
    label: '대화 후 지시문',
    guide: '대화 기록 직후 모델에 전달할 리마인드/연출 지시문 본문만 출력하세요.',
  },
  creatorNotes: {
    label: '제작자 메모',
    guide: '권장 플레이 방식, 주의사항, 설정 메모 본문만 출력하세요.',
  },
};

function createBlankCharacter(): CharacterCard {
  const id = `char-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
  return {
    id,
    spec: 'chara_card_v2',
    name: '새 캐릭터',
    subtitle: '',
    creator: '사용자',
    creatorNotes: '',
    version: '1.0',
    avatar: '',
    description: '',
    personality: '',
    scenario: '',
    firstMessage: '',
    alternateGreetings: [],
    mesExample: '',
    systemPrompt: '',
    postHistoryInstructions: '',
    tags: [],
    lorebook: [],
    loreSettings: {
      scanDepth: 4,
      tokenBudget: 1024,
      recursiveScanning: true,
      fullWordMatching: false,
    },
    regexScripts: [],
    assets: [],
    responseLang: '한국어',
    auxStatusMode: 'off',
  };
}

function createBlankLoreEntry(order: number): LorebookEntry {
  return {
    id: `lore-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    name: '새 로어북 항목',
    keys: [],
    secondaryKeys: [],
    content: '',
    enabled: true,
    alwaysActive: false,
    constant: false,
    insertionOrder: order,
  };
}

export const CharacterWorkshopView: React.FC<CharacterWorkshopViewProps> = ({
  characters,
  activeCharId,
  onSelectChar,
  onAddCharacter,
  onUpdateCharacter,
  onDeleteCharacter,
  worldviews,
  activeWorldviewId,
  onSelectWorldview,
  onAddWorldview,
  onUpdateWorldview,
  onDeleteWorldview,
  presets,
  activePresetId,
  onSelectPreset,
  onAddPreset,
  onUpdatePreset,
  models = [],
  settings,
  ltmMemories = [],
  initialTab,
  onSyncFirstMessage,
  onOpenChat,
  onOpenGroupChat,
  onOpenSettings,
  onOpenModels,
  onOpenQuickModelRouting,
  onOpenAssetStudio,
}) => {
  const activeChar = useMemo(
    () => characters.find((c) => c.id === activeCharId) || characters[0],
    [characters, activeCharId]
  );
  const charactersRef = useRef(characters);
  charactersRef.current = characters;
  const activeCharIdRef = useRef(activeChar?.id || '');
  activeCharIdRef.current = activeChar?.id || '';
  const activeWorldview = useMemo(
    () => worldviews.find((w) => w.id === activeWorldviewId) || worldviews[0] || null,
    [worldviews, activeWorldviewId]
  );
  const worldviewsRef = useRef(worldviews);
  worldviewsRef.current = worldviews;
  const activeWorldviewIdRef = useRef(activeWorldview?.id || '');
  activeWorldviewIdRef.current = activeWorldview?.id || '';
  const activePreset = useMemo(
    () => resolveActivePreset(presets, activePresetId),
    [presets, activePresetId]
  );

  const [tab, setTab] = useState<WorkshopTab>(initialTab || 'character');
  const [manageMenuOpen, setManageMenuOpen] = useState(false);
  useOverlayBackHandler(manageMenuOpen, () => setManageMenuOpen(false));
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      workshopImgAbortRef.current?.abort();
      if (
        (settings.activeLlmRuntime === 'llama_native' ||
          settings.activeLlmRuntime === 'litert_native' ||
          settings.activeLlmRuntime === 'aicore') &&
        settings.llmIdleUnloadSec === 0
      ) {
        scheduleLocalLlmIdleUnload(0);
      }
    };
  }, []);

  const [usePresetForAi, setUsePresetForAi] = useState(true);
  const [customAgents, setCustomAgents] = useState<KoraCustomAgent[]>(() => loadCustomAgents());
  const [customSkills, setCustomSkills] = useState<KoraCustomSkill[]>(() => loadCustomSkills());
  const [activeWorkshopAgentId, setActiveWorkshopAgentId] = useState<string>(() =>
    loadActiveWorkshopAgentId()
  );

  useEffect(() => {
    void hydrateAgentHubFromIdb().then(({ agents, skills }) => {
      setCustomAgents(agents);
      setCustomSkills(skills);
      setActiveWorkshopAgentId(loadActiveWorkshopAgentId());
    });
    return subscribeAgentHub(() => {
      setCustomAgents(loadCustomAgents());
      setCustomSkills(loadCustomSkills());
      setActiveWorkshopAgentId(loadActiveWorkshopAgentId());
    });
  }, []);

  const activeWorkshopAgent = useMemo(
    () => customAgents.find((a) => a.id === activeWorkshopAgentId) || null,
    [customAgents, activeWorkshopAgentId]
  );

  const handleSelectWorkshopAgent = (agentId: string) => {
    setActiveWorkshopAgentId(agentId);
    saveActiveWorkshopAgentId(agentId);
  };
  const [aiRequest, setAiRequest] = useState('');
  const [translateTargetLang, setTranslateTargetLang] = useState<CardTranslateLang>('auto');
  const [undoSnapshot, setUndoSnapshot] = useState<CharacterCard | null>(null);
  const [copilotUndo, setCopilotUndo] = useState<CopilotUndoSnapshot | null>(null);
  const [aiStatusText, setAiStatusText] = useState<string | null>(null);

  // Workshop Global Lightweight RAG & Visual Sheet Generation State (lazily indexed on demand / debounced)
  const ragIndexCacheRef = useRef<{
    characters: CharacterCard[];
    worldviews: GroupWorldview[];
    index: ReturnType<typeof buildWorkshopRagIndex>;
  } | null>(null);
  const getWorkshopRagIndex = () => {
    const cached = ragIndexCacheRef.current;
    if (cached && cached.characters === characters && cached.worldviews === worldviews) {
      return cached.index;
    }
    const index = buildWorkshopRagIndex(characters, worldviews);
    ragIndexCacheRef.current = { characters, worldviews, index };
    return index;
  };
  const [ragChunkSummary, setRagChunkSummary] = useState<{
    total: number;
    characterChunkCount: number;
    lorebookChunkCount: number;
    worldviewChunkCount: number;
  }>(() => ({
    total: 0,
    characterChunkCount: 0,
    lorebookChunkCount: 0,
    worldviewChunkCount: 0,
  }));
  useEffect(() => {
    syncUnifiedRagIndex(characters, worldviews, ltmMemories);
    const stats = getUnifiedRagEngine().getStats();
    const t = window.setTimeout(() => {
      const idx = getWorkshopRagIndex();
      setRagChunkSummary({
        total: stats.totalChunks || idx.chunks.length,
        characterChunkCount: stats.charChunks || idx.characterChunkCount,
        lorebookChunkCount: stats.loreChunks || idx.lorebookChunkCount,
        worldviewChunkCount: stats.worldChunks || idx.worldviewChunkCount,
      });
    }, 150);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [characters, worldviews, ltmMemories]);
  const [ragEnabled, setRagEnabled] = useState<boolean>(() =>
    loadWorkshopGlobalRagEnabled()
  );
  const includeLoreInWholeAi = ragEnabled;
  const [ragDebugOpen, setRagDebugOpen] = useState(false);
  const [ragTestQuery, setRagTestQuery] = useState('');
  const [ragLogs, setRagLogs] = useState<WorkshopRagTraceEntry[]>(() =>
    getWorkshopRagLogs()
  );
  const [unifiedRagLogs, setUnifiedRagLogs] = useState<UnifiedRagTraceEntry[]>(() =>
    getUnifiedRagLogs()
  );
  const [lastWorkshopRagResult, setLastWorkshopRagResult] =
    useState<UnifiedRagResult | null>(null);
  const [lastGlobalRagSync, setLastGlobalRagSync] =
    useState<WorkshopGlobalRagSyncSummary | null>(null);
  const [sheetPreset, setSheetPreset] = useState<WorkshopSheetPreset>('portrait');
  const [userPoseOverride, setUserPoseOverride] = useState('');
  const [userBgOverride, setUserBgOverride] = useState('');
  const [userVisualExtra, setUserVisualExtra] = useState('');
  const [composedImagePrompt, setComposedImagePrompt] = useState('');
  const {
    focusedField: tagFocusField,
    setFocusedField: setTagFocusField,
    cursorPos: tagCursorPos,
    setCursorPos: setTagCursorPos,
    syncCursor: syncTagCursor,
    handleFocus: handleTagFocus,
    handleBlur: handleTagBlur,
    markDropdownInteraction: markTagDropdownInteraction,
  } = useTagInputFocus<string>();
  const [lastVisualComposition, setLastVisualComposition] =
    useState<WorkshopImagePromptResult | null>(null);
  const [generatingWorkshopImg, setGeneratingWorkshopImg] = useState(false);
  const [workshopImgStatus, setWorkshopImgStatus] = useState<string | null>(null);
  const [workshopImgProgress, setWorkshopImgProgress] =
    useState<ImageGenerationProgress | null>(null);
  const [workshopImgPreview, setWorkshopImgPreview] = useState<string | null>(null);
  const workshopImgPreviewUrlRef = useRef<string | null>(null);
  const workshopImgAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const prev = workshopImgPreviewUrlRef.current;
    if (prev && prev !== workshopImgPreview) {
      revokePcServerObjectUrl(prev);
    }
    workshopImgPreviewUrlRef.current = workshopImgPreview;
  }, [workshopImgPreview]);

  useEffect(() => {
    return () => {
      if (workshopImgPreviewUrlRef.current) {
        revokePcServerObjectUrl(workshopImgPreviewUrlRef.current);
        workshopImgPreviewUrlRef.current = null;
      }
    };
  }, []);

  const runScopedRag = (opts: Omit<WorkshopRagQueryOptions, 'enabled'>) => {
    syncUnifiedRagIndex(characters, worldviews, ltmMemories);
    const resolvedWorldviewId =
      opts.targetWorldviewId ||
      (opts.targetCharacterId
        ? characters.find((c) => c.id === opts.targetCharacterId)?.worldviewId
        : undefined) ||
      activeWorldview?.id;
    const linkedCharIds = resolvedWorldviewId
      ? characters.filter((c) => c.worldviewId === resolvedWorldviewId).map((c) => c.id)
      : [];
    const unified = getUnifiedRagEngine().search({
      caller: `workshop:${opts.caller}`,
      mode: 'workshop',
      query: opts.query,
      keywords: opts.keywords,
      activeCharacterId: opts.targetCharacterId,
      linkedCharacterIds: opts.targetCharacterId ? [] : linkedCharIds,
      worldviewId: opts.includeWorldview === false ? undefined : resolvedWorldviewId,
      settings,
      loreSettings: activeChar?.loreSettings || activeWorldview?.loreSettings,
      tokenBudgetOverride: opts.maxChars ? Math.round(opts.maxChars / 3.5) : undefined,
      enabled: ragEnabled,
      silentPreview: false,
    });
    setLastWorkshopRagResult(unified);
    setUnifiedRagLogs(getUnifiedRagLogs());
    return {
      promptContextBlock: unified.promptBlock,
      unified,
    };
  };

  const [loreSearch, setLoreSearch] = useState('');
  const [worldLoreSearch, setWorldLoreSearch] = useState('');
  const [worldAiTopic, setWorldAiTopic] = useState('');
  const [worldAiLoreCount, setWorldAiLoreCount] = useState(4);
  const [aiLoreTopic, setAiLoreTopic] = useState('');
  const [aiLoreBatchCount, setAiLoreBatchCount] = useState(3);

  const [aiBusyKey, setAiBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [galleryPickerMode, setGalleryPickerMode] = useState<
    'avatar' | 'asset' | null
  >(null);

  const abortRef = useRef<AbortController | null>(null);
  const cardImportRef = useRef<HTMLInputElement>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const assetInputRef = useRef<HTMLInputElement>(null);
  const loreImportRef = useRef<HTMLInputElement>(null);
  const worldLoreImportRef = useRef<HTMLInputElement>(null);
  const presetImportRef = useRef<HTMLInputElement>(null);
  const charComfyInputRef = useRef<HTMLInputElement>(null);

  const [charComfyError, setCharComfyError] = useState<string | null>(null);
  const [avatarPosModalOpen, setAvatarPosModalOpen] = useState(false);
  useOverlayBackHandler(avatarPosModalOpen, () => setAvatarPosModalOpen(false));
  const [avatarPreviewCircle, setAvatarPreviewCircle] = useState(true);
  const avatarDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
  } | null>(null);

  const charComfySummary = useMemo(
    () =>
      activeChar?.comfyWorkflowJson?.trim()
        ? validateAndSummarizeComfyWorkflow(activeChar.comfyWorkflowJson)
        : null,
    [activeChar?.comfyWorkflowJson]
  );

  // Clear undo snapshot & visual draft when switching to a different character card
  useEffect(() => {
    setUndoSnapshot((prev) => (prev && prev.id === activeChar?.id ? prev : null));
    setComposedImagePrompt('');
    setLastVisualComposition(null);
    setWorkshopImgPreview(null);
    setLastGlobalRagSync(null);
    setCharComfyError(null);
    setAvatarPosModalOpen(false);
  }, [activeChar?.id]);

  const updateWorldviewField = (patch: Partial<GroupWorldview>, targetId?: string) => {
    const idToUpdate = targetId || activeWorldviewIdRef.current;
    const cur =
      worldviewsRef.current.find((w) => w.id === idToUpdate) || activeWorldview;
    if (!cur) return;
    onUpdateWorldview({
      ...cur,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleCreateNewWorldview = () => {
    const fresh: GroupWorldview = {
      id: `world-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: `새 그룹 세계관 ${worldviews.length + 1}`,
      description: '',
      scenario: '',
      lorebook: [
        {
          id: `wlore-${Date.now()}`,
          name: '공유 세계관 핵심 규칙',
          keys: ['세계관', '배경', '규칙'],
          secondaryKeys: [],
          content: '',
          enabled: true,
          alwaysActive: true,
          constant: true,
          insertionOrder: 10,
        },
      ],
      updatedAt: new Date().toISOString(),
    };
    onAddWorldview(fresh);
    onSelectWorldview(fresh.id);
    setNotice('새 그룹 세계관을 만들었습니다.');
    setErrorMsg(null);
  };

  const handleAddWorldLoreEntry = () => {
    if (!activeWorldview) return;
    const nextOrder = (activeWorldview.lorebook.length + 1) * 10;
    const entry = createBlankLoreEntry(nextOrder);
    entry.name = '공유 로어북 항목';
    updateWorldviewField({
      lorebook: [...activeWorldview.lorebook, entry],
    });
  };

  const handleUpdateWorldLoreEntry = (id: string, patch: Partial<LorebookEntry>) => {
    if (!activeWorldview) return;
    updateWorldviewField({
      lorebook: activeWorldview.lorebook.map((item) =>
        item.id === id ? { ...item, ...patch } : item
      ),
    });
  };

  const handleDuplicateWorldLoreEntry = (entry: LorebookEntry) => {
    if (!activeWorldview) return;
    const copy: LorebookEntry = {
      ...entry,
      id: `wlore-copy-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: `${entry.name} (복사)`,
    };
    updateWorldviewField({
      lorebook: [...activeWorldview.lorebook, copy],
    });
  };

  const handleDeleteWorldLoreEntry = (id: string) => {
    if (!activeWorldview) return;
    updateWorldviewField({
      lorebook: activeWorldview.lorebook.filter((item) => item.id !== id),
    });
  };

  const handleImportWorldLoreJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeWorldview) return;
    const targetWvId = activeWorldview.id;
    try {
      const text = await file.text();
      const imported = parseLorebookJsonText(text);
      const latestWv =
        worldviewsRef.current.find((w) => w.id === targetWvId) || activeWorldview;
      updateWorldviewField(
        {
          lorebook: [...latestWv.lorebook, ...imported],
        },
        targetWvId
      );
      setNotice(`공유 로어북 항목 ${imported.length}개를 추가했습니다.`);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '로어북 JSON을 읽지 못했습니다.');
    }
  };

  const handleGenerateWorldviewWithAi = async (
    mode: 'full' | 'lore_only',
    topicOverride?: string,
    countOverride?: number
  ) => {
    const targetWv = activeWorldview;
    if (!targetWv) return;
    const targetWvId = targetWv.id;
    const topic = (topicOverride ?? worldAiTopic).trim() || targetWv.name || '공용 배경 세계관';
    const loreCount = countOverride ?? worldAiLoreCount;
    const ragRes = runScopedRag({
      caller: `worldview:${mode}`,
      query: [topic, targetWv.name, targetWv.description.slice(0, 200)]
        .filter(Boolean)
        .join(' '),
      targetWorldviewId: targetWvId,
      includeWorldview: true,
      topK: 5,
      allowEmptyQueryFallback: true,
    });
    const ragBlock = ragRes.promptContextBlock
      ? `<workshop_rag_context>\n${ragRes.promptContextBlock}\n</workshop_rag_context>`
      : '';
    if (mode === 'full') {
      const sys = [
        '당신은 다인 그룹 롤플레잉(그룹 채팅)용 세계관 및 공유 로어북 전문 작가입니다.',
        '모든 캐릭터가 함께 공유할 수 있는 세계관 설정과 로어북 항목을 반드시 유효한 JSON 객체 하나로만 출력하세요.',
        KOREAN_NATURAL_PROSE_GUIDELINE,
        STRICT_JSON_OBJECT_OUTPUT_RULE,
        '스키마: {"name":"세계관 이름","description":"세계관 핵심 개요(3~5문장)","scenario":"그룹 캐릭터들이 함께 모이는 기본 시나리오","lorebook":[{"name":"항목 제목","keys":["키워드1","키워드2"],"content":"상세 설정 본문","alwaysActive":false}]}',
      ].join('\n');
      const userMsg = [
        `[세계관 컨셉/주제] ${topic}`,
        `[생성할 공유 로어북 수] ${loreCount}개 (첫 항목은 alwaysActive: true로 핵심 배경 요약)`,
        ragBlock,
        '한국어로 자연스럽고 구체적으로 작성하세요.',
      ]
        .filter(Boolean)
        .join('\n');
      await runAiTask(
        'world-full',
        sys,
        userMsg,
        (raw) => {
          const parsed = parseLlmJsonSafe<{
            name?: unknown;
            description?: unknown;
            scenario?: unknown;
            lorebook?: unknown;
          }>(raw, { debugLabel: 'world-full' });
          const normalizedLore = normalizeGeneratedLoreList(parsed.lorebook);
          const generatedLore: LorebookEntry[] = normalizedLore
            .filter((l) => Boolean(l.name || l.content))
            .map((l, idx) => ({
              id: `wlore-ai-${Date.now()}-${idx}`,
              name: (l.name || `공유 설정 ${idx + 1}`).trim(),
              keys: Array.isArray(l.keys) ? l.keys : [],
              secondaryKeys: [],
              content: (l.content || '').trim(),
              enabled: true,
              alwaysActive: Boolean(l.alwaysActive),
              constant: Boolean(l.alwaysActive),
              insertionOrder: (idx + 1) * 10,
            }));
          const curWv =
            worldviewsRef.current.find((w) => w.id === targetWvId) || targetWv;
          const nextName = coerceOptionalText(parsed.name);
          const nextDesc = coerceOptionalText(parsed.description);
          const nextScenario = coerceOptionalText(parsed.scenario);
          updateWorldviewField(
            {
              name: nextName || curWv.name,
              description: nextDesc || curWv.description,
              scenario: nextScenario || curWv.scenario,
              lorebook:
                generatedLore.length > 0 ? generatedLore : curWv.lorebook,
            },
            targetWvId
          );
          setNotice(
            `AI가 그룹 세계관과 공유 로어북 ${generatedLore.length}개를 생성해 반영했습니다.`
          );
        },
        { minOutputTokens: 4096, jsonMode: true }
      );
    } else {
      const sys = [
        '당신은 다인 그룹 채팅용 공유 로어북 작가입니다.',
        '현재 세계관에 자연스럽게 이어지는 새 공유 로어북 항목을 JSON 배열로만 출력하세요.',
        KOREAN_NATURAL_PROSE_GUIDELINE,
        STRICT_JSON_ARRAY_OUTPUT_RULE,
        '스키마: [{"name":"항목 제목","keys":["키워드1","키워드2"],"content":"상세 설정 본문","alwaysActive":false}]',
      ].join('\n');
      const userMsg = [
        `[현재 세계관] ${activeWorldview.name}`,
        activeWorldview.description ? `[세계관 개요] ${activeWorldview.description}` : '',
        `[추가할 로어북 주제] ${topic}`,
        `[생성 개수] ${loreCount}개`,
        ragBlock,
      ]
        .filter(Boolean)
        .join('\n');
      await runAiTask(
        'world-lore',
        sys,
        userMsg,
        (raw) => {
          const parsed = parseLlmJsonSafe<unknown>(raw, {
            expectArray: true,
            debugLabel: 'world-lore',
          });
          const curWv =
            worldviewsRef.current.find((w) => w.id === targetWvId) || targetWv;
          const list = normalizeGeneratedLoreList(parsed);
          const baseOrder = curWv.lorebook.length * 10;
          const added: LorebookEntry[] = list
            .filter((l) => Boolean(l.name || l.content))
            .map((l, idx) => ({
              id: `wlore-ai-${Date.now()}-${idx}`,
              name: (l.name || `공유 설정 ${idx + 1}`).trim(),
              keys: Array.isArray(l.keys) ? l.keys : [],
              secondaryKeys: [],
              content: (l.content || '').trim(),
              enabled: true,
              alwaysActive: Boolean(l.alwaysActive),
              constant: Boolean(l.alwaysActive),
              insertionOrder: baseOrder + (idx + 1) * 10,
            }));
          updateWorldviewField(
            {
              lorebook: [...curWv.lorebook, ...added],
            },
            targetWvId
          );
          setNotice(`공유 로어북 ${added.length}개를 추가했습니다.`);
        },
        { minOutputTokens: 4096 }
      );
    }
  };

  const activeModelSummary = useMemo(() => {
    if (isPcServerLlm(settings)) {
      return `PC 서버 · ${settings.pcServerLlmModelLabel || settings.pcServerLlmModelId || '모델 미선택'}`;
    }
    const localModel = models.find((m) => m.id === settings.activeLocalModelId);
    if (settings.activeLlmRuntime === 'aicore') {
      return 'Android AICore · Gemini Nano';
    }
    if (settings.activeLlmRuntime === 'litert_native') {
      return `LiteRT-LM · ${localModel?.fileName || '로컬 모델 미선택'}`;
    }
    if (settings.activeLlmRuntime === 'llama_native') {
      return `llama.cpp · ${localModel?.fileName || '로컬 모델 미선택'}`;
    }
    if (settings.llmBaseUrl.trim()) {
      return settings.llmModelName || settings.llmBaseUrl.replace(/^https?:\/\//, '').split('/')[0];
    }
    return '연결된 모델 없음';
  }, [settings, models]);

  const hasLlmReady =
    settings.activeLlmRuntime === 'aicore' ||
    ((settings.activeLlmRuntime === 'litert_native' ||
      settings.activeLlmRuntime === 'llama_native') &&
      models.some((m) => m.category === 'llm' && Boolean(m.filePath))) ||
    Boolean(settings.llmBaseUrl.trim()) ||
    (isPcServerLlm(settings) && hasPcServerConfigured(settings));

  const updateCharById = (
    charId: string,
    updater: (cur: CharacterCard) => CharacterCard
  ) => {
    const cur = charactersRef.current.find((c) => c.id === charId);
    if (!cur) return;
    onUpdateCharacter(updater(cur));
  };

  const updateCharField = (patch: Partial<CharacterCard>, charId?: string) => {
    const id = charId || activeCharIdRef.current;
    updateCharById(id, (cur) => ({ ...cur, ...patch }));
  };

  const handleCreateNewChar = () => {
    const fresh = createBlankCharacter();
    onAddCharacter(fresh);
    onSelectChar(fresh.id);
    setTab('character');
    setNotice('새 캐릭터를 만들었습니다.');
    setErrorMsg(null);
  };

  const handleImportCardFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setNotice(null);
    try {
      const card = await parseCharacterFile(file);
      onAddCharacter(card);
      onSelectChar(card.id);
      setTab('character');
      setNotice(`"${card.name}" 카드를 불러왔습니다 (로어북 ${card.lorebook.length}개).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '캐릭터 카드를 불러오지 못했습니다.');
    }
  };

  const handleImportPresetFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setNotice(null);
    try {
      const preset = await parseRisuPresetFile(file);
      onAddPreset(preset);
      onSelectPreset(preset.id);
      setNotice(`전역 프리셋 "${preset.name}"을 불러와 적용했습니다.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '프리셋 파일을 읽지 못했습니다.');
    }
  };

  const handleCharComfyUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeChar) return;
    const targetCharId = activeChar.id;
    setCharComfyError(null);
    try {
      const text = await file.text();
      const validation = validateAndSummarizeComfyWorkflow(text);
      if (!validation.ok || !validation.normalizedJson) {
        const msg =
          validation.error ||
          "ComfyUI에서 'Export (API)'로 내보낸 JSON 파일을 선택해 주세요.";
        setCharComfyError(msg);
        setErrorMsg(msg);
        return;
      }
      updateCharField(
        {
          comfyWorkflowJson: validation.normalizedJson,
          comfyWorkflowName: file.name,
          comfyPromptMode: activeChar.comfyPromptMode || 'append',
          comfyWorkflowOverrides: undefined,
        },
        targetCharId
      );
      setErrorMsg(null);
      setNotice(`캐릭터 전용 ComfyUI 워크플로우 "${file.name}"을 등록했습니다.`);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : '워크플로우 JSON 파일을 읽지 못했습니다.';
      setCharComfyError(msg);
      setErrorMsg(msg);
    }
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeChar) return;
    const targetCharId = activeChar.id;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateCharField({ avatar: reader.result }, targetCharId);
        setNotice('캐릭터 아바타를 변경했습니다.');
      }
    };
    reader.readAsDataURL(file);
  };

  const inferImageMetaFromDataUrl = (dataUrl: string): { type: string; ext: string } => {
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,/i.exec(dataUrl);
    const mime = match ? match[1].toLowerCase() : 'image/png';
    if (mime.includes('jpeg') || mime.includes('jpg')) return { type: 'image/jpeg', ext: 'jpg' };
    if (mime.includes('webp')) return { type: 'image/webp', ext: 'webp' };
    if (mime.includes('gif')) return { type: 'image/gif', ext: 'gif' };
    return { type: mime, ext: 'png' };
  };

  const handleAssetUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0 || !activeChar) return;
    const targetCharId = activeChar.id;

    Promise.all(
      files.map(
        (file) =>
          new Promise<CharxAsset | null>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => {
              if (typeof reader.result !== 'string') {
                resolve(null);
                return;
              }
              const meta = inferImageMetaFromDataUrl(reader.result);
              const baseName = file.name.replace(/\.[^.]+$/, '').trim() || 'asset';
              resolve({
                name: baseName,
                type: file.type || meta.type,
                ext: meta.ext,
                dataUrl: reader.result,
              });
            };
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(file);
          })
      )
    ).then(async (loaded) => {
      const valid = loaded.filter((item): item is CharxAsset => Boolean(item));
      if (valid.length === 0) return;
      const latest = charactersRef.current.find((c) => c.id === targetCharId);
      let baseAssets = latest?.assets || [];
      if (baseAssets.length === 0) {
        const stored = await loadSingleCharAssetsFromIdb(targetCharId);
        if (stored && stored.assets.length > 0) baseAssets = stored.assets;
      }
      updateCharById(targetCharId, (cur) => ({
        ...cur,
        assets: [...(cur.assets.length > 0 ? cur.assets : baseAssets), ...valid],
      }));
      setNotice(`캐릭터 에셋 이미지 ${valid.length}장을 추가했습니다.`);
    });
  };

  const handleSelectFromUnifiedGallery = async (item: GeneratedImageItem) => {
    if (!activeChar) return;
    const targetCharId = activeChar.id;
    const independentDataUrl = (await ensureIndependentImageDataUrl(item.dataUrl)) || item.dataUrl;
    if (galleryPickerMode === 'asset') {
      let baseAssets = activeChar.assets;
      if (baseAssets.length === 0) {
        const stored = await loadSingleCharAssetsFromIdb(targetCharId);
        if (stored && stored.assets.length > 0) baseAssets = stored.assets;
      }
      const meta = inferImageMetaFromDataUrl(independentDataUrl);
      const nextIndex = baseAssets.length + 1;
      const newAsset: CharxAsset = {
        name: `gallery_${nextIndex}`,
        type: meta.type,
        ext: meta.ext,
        dataUrl: independentDataUrl,
      };
      updateCharById(targetCharId, (cur) => ({
        ...cur,
        assets: [...(cur.assets.length > 0 ? cur.assets : baseAssets), newAsset],
      }));
      setNotice('통합 갤러리 이미지를 독립 사본으로 캐릭터 에셋에 추가했습니다.');
      return;
    }
    updateCharField({ avatar: independentDataUrl }, targetCharId);
    setNotice('통합 갤러리 이미지를 독립 사본으로 캐릭터 아바타에 적용했습니다.');
  };

  const handleExportPng = async () => {
    if (!activeChar) return;
    setErrorMsg(null);
    try {
      await exportCharacterCardPng(activeChar);
      setNotice(`"${activeChar.name}.png" 카드를 저장했습니다.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PNG 내보내기에 실패했습니다.');
    }
  };

  const handleExportCharx = async () => {
    if (!activeChar) return;
    setErrorMsg(null);
    try {
      let cardToExport = activeChar;
      if (cardToExport.assets.length === 0) {
        const stored = await loadSingleCharAssetsFromIdb(cardToExport.id);
        if (stored && stored.assets.length > 0) {
          cardToExport = {
            ...cardToExport,
            avatar: stored.avatar || cardToExport.avatar,
            assets: stored.assets,
          };
        }
      }
      await exportCharacterCardCharx(cardToExport);
      setNotice(`"${cardToExport.name}.charx" (에셋·정규식 포함) 카드를 저장했습니다.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '.charx 내보내기에 실패했습니다.');
    }
  };

  const handleImportLorebookFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeChar) return;
    const targetCharId = activeChar.id;
    setErrorMsg(null);
    setNotice(null);
    try {
      const text = await file.text();
      const imported = parseLorebookJsonText(text);
      if (imported.length === 0) {
        setErrorMsg('가져올 수 있는 로어북 항목이 없습니다.');
        return;
      }
      updateCharById(targetCharId, (cur) => ({
        ...cur,
        lorebook: [...cur.lorebook, ...imported],
      }));
      setNotice(`로어북 항목 ${imported.length}개를 추가했습니다.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '로어북 JSON을 해석하지 못했습니다.');
    }
  };

  const buildEffectiveAiRequest = (
    taskSystemPrompt: string,
    opts?: { skipPreset?: boolean }
  ) => {
    const baseEffectiveSettings =
      usePresetForAi && !opts?.skipPreset
        ? applyPresetSampling(settings, activePreset)
        : settings;

    const effectiveSettings: EngineSettings = resolveEffectiveSettingsForCustomAgent(
      baseEffectiveSettings,
      activeWorkshopAgent,
      models
    );

    const presetGuidance =
      usePresetForAi && !opts?.skipPreset && activePreset
        ? buildPresetGuidanceText(activePreset, {
            charName: activeChar?.name || '캐릭터',
            userName: settings.userPersonaName || '사용자',
            modelName: settings.llmModelName,
            maxContext: settings.contextSize,
          })
        : '';

    const agentPromptBlock = activeWorkshopAgent
      ? composeAgentSystemPrompt(activeWorkshopAgent, customSkills)
      : '';

    // Place preset & custom agent guidance BEFORE core task rules so JSON/output format always wins
    const preamble = [
      agentPromptBlock,
      presetGuidance
        ? `[참고용 문체·표현 지침 — 전역 RisuP 프리셋 (${activePreset?.name})]\n아래 문체 참고 사항보다 핵심 작업 규칙과 사용자 요청사항이 항상 최우선이며, 출력 형식(JSON/단일 항목 본문)을 절대 위반하지 마세요.\n${presetGuidance}`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const combinedSystem = preamble
      ? `${preamble}\n\n[핵심 작업 규칙]\n${taskSystemPrompt}`
      : taskSystemPrompt;

    return { effectiveSettings, combinedSystem };
  };

  const invokeWorkshopLlm = async (
    taskSystemPrompt: string,
    userPrompt: string,
    signal: AbortSignal,
    opts?: {
      skipPreset?: boolean;
      onStatus?: (msg: string) => void;
      minOutputTokens?: number;
      jsonMode?: boolean;
      auxiliaryTaskKind?: AuxiliaryTaskKind;
    }
  ): Promise<string> => {
    const { effectiveSettings, combinedSystem } = buildEffectiveAiRequest(
      taskSystemPrompt,
      opts
    );
    let requestSettings = effectiveSettings;
    if (opts?.minOutputTokens && opts.minOutputTokens > 0) {
      if (effectiveSettings.activeLlmRuntime === 'api') {
        if (
          effectiveSettings.maxTokens <= 0 ||
          effectiveSettings.maxTokens < opts.minOutputTokens
        ) {
          requestSettings = { ...effectiveSettings, maxTokens: opts.minOutputTokens };
        }
      } else {
        const ctxCap = Math.max(
          2048,
          Math.floor((effectiveSettings.contextSize || 8192) * 0.7)
        );
        const desired = Math.min(ctxCap, opts.minOutputTokens);
        if (effectiveSettings.maxTokens <= 0 || effectiveSettings.maxTokens < desired) {
          requestSettings = { ...effectiveSettings, maxTokens: desired };
        }
      }
    }
    const runCall = async (cfg: EngineSettings, s: AbortSignal) => {
      const allowWorkshopAgent =
        cfg.activeLlmRuntime === 'aicore' &&
        !opts?.jsonMode &&
        (Boolean(activeWorkshopAgent) ||
          (cfg.mlKitGenAi?.enableAgentToolsInChat !== false &&
            isMlKitFeatureUsable('agent', cfg) &&
            isMlKitAgentToolEnabled('search_worldview_lore', cfg)));
      if (allowWorkshopAgent) {
        try {
          const allWorkshopTools = [
            {
              definition: {
                name: 'search_worldview_lore',
                description: 'Search existing shared worldview descriptions and lorebook entries',
                parameters: {
                  type: 'object',
                  properties: {
                    query: { type: 'string', description: 'Keyword or world topic' },
                  },
                  required: ['query'],
                },
              },
              execute: async (args: Record<string, unknown>) => {
                const q = String(args.query || '').trim();
                const ragRes = getUnifiedRagEngine().search({
                  caller: 'aicore-workshop-agent',
                  mode: 'workshop',
                  query: q,
                  activeCharacterId: activeChar?.id,
                  worldviewId: activeChar?.worldviewId || activeWorldview?.id,
                  silentPreview: true,
                  settings: cfg,
                });
                return ragRes.promptBlock || '연결된 세계관/로어북 항목 없음';
              },
            },
            {
              definition: {
                name: 'search_lorebook',
                description: 'Search character lorebook entries for consistency',
                parameters: {
                  type: 'object',
                  properties: {
                    query: { type: 'string', description: 'Keyword or lore topic' },
                  },
                  required: ['query'],
                },
              },
              execute: async (args: Record<string, unknown>) => {
                const q = String(args.query || '').trim();
                const ragRes = getUnifiedRagEngine().search({
                  caller: 'aicore-workshop-lore',
                  mode: 'workshop',
                  query: q,
                  activeCharacterId: activeChar?.id,
                  worldviewId: activeChar?.worldviewId || activeWorldview?.id,
                  includeLore: true,
                  includeLtm: false,
                  silentPreview: true,
                  settings: cfg,
                });
                return ragRes.promptBlock || '관련 로어북 항목 없음';
              },
            },
            {
              definition: {
                name: 'prepare_scene_prompt',
                description: 'Prepare visual scene tags for character art generation',
                parameters: {
                  type: 'object',
                  properties: {
                    scene: { type: 'string', description: 'Scene summary' },
                  },
                  required: ['scene'],
                },
              },
              execute: async (args: Record<string, unknown>) => ({
                scenePromptDraft: `${activeChar?.name || 'character'}, ${String(args.scene || '').trim()}`,
              }),
            },
          ].filter((tool) => {
            const name = tool.definition.name as MlKitAgentToolId;
            if (activeWorkshopAgent) {
              return activeWorkshopAgent.toolIds.includes(name);
            }
            return name === 'search_worldview_lore';
          });

          const agentOut = await runMlKitAgentWithTools({
            sessionId: sanitizeMlKitSessionId(
              activeWorkshopAgent
                ? `workshop:${activeChar?.id || 'draft'}:agent:${activeWorkshopAgent.id}`
                : `workshop:${activeChar?.id || 'draft'}`
            ),
            systemInstruction: combinedSystem,
            userMessage: userPrompt,
            settings: cfg,
            models,
            temperature: cfg.temperature,
            signal: s,
            onToolActivity: (m) => opts?.onStatus?.(m),
            tools: allWorkshopTools,
          });
          if (agentOut.text.trim()) {
            return {
              text: agentOut.text,
              thinking: '',
              model: activeWorkshopAgent
                ? `${activeWorkshopAgent.icon || '🤖'} ${activeWorkshopAgent.name} (Agent)`
                : 'Gemini Nano (Agent)',
            };
          }
        } catch (agentErr) {
          if ((agentErr instanceof Error && agentErr.name === 'AbortError') || s.aborted) {
            throw agentErr;
          }
        }
      }
      return sendLocalLlmChat(
        cfg,
        combinedSystem,
        [{ role: 'user', content: userPrompt }],
        s,
        settings.userPersonaName || '사용자',
        undefined,
        {
          ...(opts?.jsonMode ? { jsonMode: true } : {}),
          ...(cfg.activeLlmRuntime === 'aicore'
            ? { aiCoreSessionId: sanitizeMlKitSessionId(`workshop:${activeChar?.id || 'draft'}`) }
            : {}),
        }
      );
    };

    if (opts?.auxiliaryTaskKind) {
      const auxRes = await runWithAuxiliaryRouting({
        baseSettings: requestSettings,
        models,
        taskKind: opts.auxiliaryTaskKind,
        signal,
        onStatus: opts.onStatus,
        activityLabel: opts.auxiliaryTaskKind === 'utility' ? '보조 모델 전환 중…' : undefined,
        task: (routedSettings, auxSignal) => runCall(routedSettings, auxSignal),
      });
      return auxRes.text;
    }

    const res =
      settings.activeLlmRuntime !== 'api' &&
      (settings.activeLlmRuntime === 'aicore' || models.length > 0)
        ? await runWithLocalLlmLifecycle(
            requestSettings,
            models,
            () => runCall(requestSettings, signal),
            { onStatus: opts?.onStatus }
          )
        : await runCall(requestSettings, signal);
    return res.text;
  };

  const runAiTask = async <T,>(
    busyKey: string,
    taskSystemPrompt: string,
    userPrompt: string,
    onResult: (text: string) => T,
    opts?: {
      skipPreset?: boolean;
      statusLabel?: string;
      minOutputTokens?: number;
      jsonMode?: boolean;
    }
  ) => {
    if (!hasLlmReady) {
      setErrorMsg('연결된 AI 모델이 없습니다. [설정 → 모델 · API]에서 먼저 연결해 주세요.');
      return;
    }
    const startCharId = activeCharIdRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setAiBusyKey(busyKey);
    setAiStatusText(opts?.statusLabel || 'AI가 요청사항을 반영하고 있습니다...');
    setErrorMsg(null);
    setNotice(null);

    try {
      const text = await invokeWorkshopLlm(
        taskSystemPrompt,
        userPrompt,
        controller.signal,
        {
          skipPreset: opts?.skipPreset,
          minOutputTokens: opts?.minOutputTokens,
          jsonMode: opts?.jsonMode,
          onStatus: (m) => setAiStatusText(m),
        }
      );
      if (controller.signal.aborted) return;
      if (
        startCharId &&
        busyKey !== 'full-char' &&
        busyKey !== 'world-full' &&
        busyKey !== 'world-lore' &&
        activeCharIdRef.current !== startCharId
      ) {
        setNotice('캐릭터가 전환되어 이전 AI 작업 결과 반영을 취소했습니다.');
        return;
      }
      onResult(text);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setNotice('AI 작업을 중단했습니다.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'AI 처리 중 오류가 발생했습니다.');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setAiBusyKey(null);
      setAiStatusText(null);
    }
  };

  const handleCancelAi = () => {
    abortRef.current?.abort();
  };

  const saveUndoSnapshot = (card: CharacterCard) => {
    setUndoSnapshot({
      ...card,
      tags: [...card.tags],
      alternateGreetings: [...card.alternateGreetings],
      lorebook: card.lorebook.map((l) => ({
        ...l,
        keys: [...l.keys],
        secondaryKeys: l.secondaryKeys ? [...l.secondaryKeys] : undefined,
      })),
    });
  };

  const handleUndoLastAiChange = () => {
    if (!undoSnapshot || !activeChar || undoSnapshot.id !== activeChar.id) return;
    onUpdateCharacter(undoSnapshot);
    setUndoSnapshot(null);
    setNotice('직전 AI 수정/번역 전 상태로 되돌렸습니다.');
    setErrorMsg(null);
  };

  const getTargetOutputLanguage = (card: CharacterCard): string =>
    card.responseLang === '자동 (원문 유지)' || String(card.responseLang) === '원문 유지'
      ? appLanguageToTargetName(settings.language)
      : card.responseLang;

  const buildCardContextSummary = (
    card: CharacterCard,
    excludeField?: EditableCardField
  ): string => {
    const lines: string[] = [];
    if (excludeField !== 'name' && card.name.trim()) lines.push(`- 캐릭터 이름: ${card.name}`);
    if (excludeField !== 'subtitle' && card.subtitle.trim()) lines.push(`- 한 줄 소개: ${card.subtitle}`);
    if (excludeField !== 'tags' && card.tags.length > 0) lines.push(`- 태그: ${card.tags.join(', ')}`);
    if (excludeField !== 'personality' && card.personality.trim()) {
      lines.push(`- 성격·말투:\n${card.personality.slice(0, 1600)}`);
    }
    if (excludeField !== 'description' && card.description.trim()) {
      lines.push(`- 상세 설정:\n${card.description.slice(0, 3200)}`);
    }
    if (excludeField !== 'scenario' && card.scenario.trim()) {
      lines.push(`- 시나리오:\n${card.scenario.slice(0, 1400)}`);
    }
    if (excludeField !== 'firstMessage' && card.firstMessage.trim()) {
      lines.push(`- 첫 메시지:\n${card.firstMessage.slice(0, 1600)}`);
    }
    if (excludeField !== 'mesExample' && card.mesExample.trim()) {
      lines.push(`- 예시 대화:\n${card.mesExample.slice(0, 1400)}`);
    }
    if (excludeField !== 'systemPrompt' && card.systemPrompt.trim()) {
      lines.push(`- 캐릭터 시스템 프롬프트:\n${card.systemPrompt.slice(0, 800)}`);
    }
    if (excludeField !== 'postHistoryInstructions' && card.postHistoryInstructions.trim()) {
      lines.push(`- 대화 후 지시사항:\n${card.postHistoryInstructions.slice(0, 800)}`);
    }
    if (card.lorebook.length > 0) {
      lines.push(
        `- 연결된 로어북(${card.lorebook.length}개): ${card.lorebook
          .slice(0, 8)
          .map((l) => `${l.name}(${l.keys.slice(0, 3).join('/')})`)
          .join(', ')}`
      );
    }
    return lines.join('\n');
  };

  /**
   * Top-level Whole-Card AI Actions:
   * - generate: create full character content from user request / seed
   * - edit: modify existing card content faithfully according to user request
   * - regenerate: rewrite all card fields fresh with a new take while honoring user request
   */
  const handleAiWholeCard = async (mode: 'generate' | 'edit' | 'regenerate') => {
    if (!activeChar) return;
    const req = aiRequest.trim();

    if (mode === 'edit' && !req) {
      setErrorMsg('전체내용 수정을 하려면 위 [AI 요청사항] 칸에 어떻게 수정할지 먼저 적어 주세요.');
      return;
    }

    const hasExistingContent = Boolean(
      activeChar.description.trim() ||
        activeChar.personality.trim() ||
        activeChar.scenario.trim() ||
        activeChar.firstMessage.trim()
    );

    if (mode === 'generate' && !req && !activeChar.subtitle.trim() && (!activeChar.name.trim() || activeChar.name === '새 캐릭터')) {
      setErrorMsg('전체내용 생성을 하려면 [AI 요청사항] 칸에 원하는 캐릭터 컨셉이나 키워드를 입력해 주세요.');
      return;
    }

    const targetLang = getTargetOutputLanguage(activeChar);
    const schemaLine = includeLoreInWholeAi
      ? '{"name":"이름","subtitle":"한 줄 소개","tags":["태그1","태그2"],"personality":"겉태도·내면동기·약점·감정패턴·말투·호칭 요약","description":"[외형 디테일]\\n...\\n[성격 및 내면]\\n...\\n[말투 및 행동 습관]\\n...\\n[배경 스토리 및 현재 목표]\\n...\\n[관계 및 세계관 접점]\\n...","scenario":"현재 시간·장소·사건 맥락과 당면 목표","firstMessage":"{{user}}에게 건네는 생생한 첫 메시지","alternateGreetings":["대체 첫 상황 1"],"mesExample":"{{user}}: ...\\n{{char}}: ...","visualAppearance":"clean English Base tags only","visualOutfits":[{"name":"기본 의상","prompt":"clean English outfit tags"}],"systemPrompt":"캐릭터 전용 시스템 프롬프트(불필요 시 빈 문자열)","postHistoryInstructions":"대화 후 지시사항(불필요 시 빈 문자열)","creatorNotes":"제작자 메모(불필요 시 빈 문자열)","lorebook":[{"name":"항목 제목","keys":["키워드1","키워드2"],"content":"상세 설정 본문","alwaysActive":false}]}'
      : '{"name":"이름","subtitle":"한 줄 소개","tags":["태그1","태그2"],"personality":"겉태도·내면동기·약점·감정패턴·말투·호칭 요약","description":"[외형 디테일]\\n...\\n[성격 및 내면]\\n...\\n[말투 및 행동 습관]\\n...\\n[배경 스토리 및 현재 목표]\\n...\\n[관계 및 세계관 접점]\\n...","scenario":"현재 시간·장소·사건 맥락과 당면 목표","firstMessage":"{{user}}에게 건네는 생생한 첫 메시지","alternateGreetings":["대체 첫 상황 1"],"mesExample":"{{user}}: ...\\n{{char}}: ...","visualAppearance":"clean English Base tags only","visualOutfits":[{"name":"기본 의상","prompt":"clean English outfit tags"}],"systemPrompt":"캐릭터 전용 시스템 프롬프트(불필요 시 빈 문자열)","postHistoryInstructions":"대화 후 지시사항(불필요 시 빈 문자열)","creatorNotes":"제작자 메모(불필요 시 빈 문자열)"}';

    const modeRules =
      mode === 'edit'
        ? [
            '작업 모드: [전체내용 수정]',
            '1. <user_request>에 적힌 사용자의 수정 요청사항을 최우선으로 정확하고 철저하게 반영하여 관련 있는 모든 항목을 일관되게 수정하세요.',
            '2. 사용자가 변경을 요청하지 않은 기존 설정, 고유명사, 관계, 서식, {{char}}/{{user}} 매크로, 분량은 절대 임의로 삭제하거나 축약하지 말고 그대로 유지하세요.',
            '3. 수정·확장이 필요한 부분은 아래 상세 프로필 작성 기준에 맞춰 입체적이고 구체적으로 보강하세요.',
          ].join('\n')
        : mode === 'regenerate'
          ? [
              '작업 모드: [전체내용 재생성]',
              '1. 기존 카드의 핵심 정체성/테마와 <user_request>를 바탕으로 모든 항목을 처음부터 새롭고 더 입체적인 설정·대표 대사·전개로 다시 작성하세요.',
              '2. 기존 문장을 그대로 복사하지 말고 참신한 디테일, 뚜렷한 말투, 몰입감 있는 첫 메시지로 재구성하세요.',
              '3. <user_request>가 있다면 그 조건을 100% 최우선으로 반영하세요.',
            ].join('\n')
          : [
              '작업 모드: [전체내용 생성]',
              '1. <user_request>와 기본 정보를 바탕으로 완성도 높은 RisuAI/SillyTavern 캐릭터 카드 전체 항목을 새로 창작하세요.',
              '2. 모든 설정이 서로 유기적으로 이어지도록 구체적이고 입체적으로 작성하세요.',
            ].join('\n');

    const sys = [
      '당신은 RisuAI · SillyTavern 캐릭터 카드 및 로어북 전문 작가이자 정밀 편집자입니다.',
      modeRules,
      DETAILED_PROFILE_WRITING_RULES,
      KOREAN_NATURAL_PROSE_GUIDELINE,
      `출력 언어: ${targetLang} (단, visualAppearance와 visualOutfits[].prompt는 이미지 모델용 영문 태그로 유지하고, 사용자가 다른 언어를 지정했다면 사용자 요청을 따르세요.)`,
      '대사와 지문에서는 {{char}}, {{user}} 매크로를 자연스럽게 유지·활용하세요.',
      STRICT_JSON_OBJECT_OUTPUT_RULE,
      `JSON 스키마: ${schemaLine}`,
    ].join('\n\n');

    const currentCardJson = JSON.stringify(
      {
        name: activeChar.name,
        subtitle: activeChar.subtitle,
        tags: activeChar.tags,
        personality: activeChar.personality,
        description: activeChar.description,
        scenario: activeChar.scenario,
        firstMessage: activeChar.firstMessage,
        alternateGreetings: activeChar.alternateGreetings,
        mesExample: activeChar.mesExample,
        systemPrompt: activeChar.systemPrompt,
        postHistoryInstructions: activeChar.postHistoryInstructions,
        creatorNotes: activeChar.creatorNotes || '',
        ...(includeLoreInWholeAi
          ? {
              lorebook: activeChar.lorebook.map((l) => ({
                id: l.id,
                name: l.name,
                keys: l.keys,
                content: l.content,
                alwaysActive: Boolean(l.alwaysActive || l.constant),
              })),
            }
          : {}),
      },
      null,
      2
    );

    const ragRes = runScopedRag({
      caller: `character-whole:${mode}`,
      query: [req, activeChar.name, activeChar.subtitle, activeChar.scenario.slice(0, 140)]
        .filter(Boolean)
        .join(' '),
      keywords: [activeChar.name, ...activeChar.tags],
      targetCharacterId: activeChar.id,
      targetWorldviewId: activeWorldview?.id,
      includeWorldview: true,
      topK: 6,
      allowEmptyQueryFallback: true,
    });

    const userMsg = [
      `<user_request>\n${req || (mode === 'regenerate' ? '기존 테마를 살려 더 입체적이고 매력적인 버전으로 새롭게 재작성해 주세요.' : '입력된 기본 정보를 바탕으로 완성도 높은 캐릭터 카드를 작성해 주세요.')}\n</user_request>`,
      hasExistingContent || activeChar.name.trim()
        ? `<current_card>\n${currentCardJson}\n</current_card>`
        : '',
      ragRes.promptContextBlock
        ? `<workshop_rag_context>\n${ragRes.promptContextBlock}\n</workshop_rag_context>`
        : '',
      includeLoreInWholeAi && (mode === 'generate' || (mode === 'regenerate' && activeChar.lorebook.length === 0))
        ? '로어북(lorebook)은 세계관·장소·인물·핵심 규칙 중심으로 3개 내외를 함께 생성해 주세요.'
        : '',
      '반드시 ``` 코드블록이나 서문·후문 없이 { 로 시작해 } 로 끝나는 단일 JSON 객체만 출력하세요. 문자열 내부 큰따옴표는 \\", 줄바꿈은 \\n으로 이스케이프하세요.',
    ]
      .filter(Boolean)
      .join('\n\n');

    const statusLabel =
      mode === 'edit'
        ? '요청사항대로 카드 전체를 수정하는 중...'
        : mode === 'regenerate'
          ? '카드 전체 내용을 새롭게 재생성하는 중...'
          : '카드 전체 내용을 생성하는 중...';

    await runAiTask(
      `whole-${mode}`,
      sys,
      userMsg,
      (raw) => {
        const latestChar =
          charactersRef.current.find((c) => c.id === activeChar.id) || activeChar;
        const parsed = normalizeGeneratedCharacterDraft(
          parseLlmJsonSafe<unknown>(raw, { debugLabel: `whole-${mode}` }),
          mode === 'generate'
        );
        saveUndoSnapshot(latestChar);

        const prevById = new Map(latestChar.lorebook.map((e) => [e.id, e]));
        const prevByName = new Map(
          latestChar.lorebook.map((e) => [e.name.trim().toLowerCase(), e])
        );
        const matchedPrevIds = new Set<string>();
        const nextLore: LorebookEntry[] =
          includeLoreInWholeAi && Array.isArray(parsed.lorebook)
            ? (() => {
                const mapped: LorebookEntry[] = parsed.lorebook
                  .filter((l) => l && (l.name || l.content))
                  .map((l, idx) => {
                    const rawObj = l as Record<string, unknown>;
                    const incomingId =
                      typeof rawObj.id === 'string' ? rawObj.id.trim() : '';
                    const incomingName = String(l.name || '').trim();
                    const prevEntry =
                      (incomingId ? prevById.get(incomingId) : undefined) ||
                      (incomingName
                        ? prevByName.get(incomingName.toLowerCase())
                        : undefined) ||
                      (mode === 'edit' ? undefined : latestChar.lorebook[idx]);
                    if (prevEntry) matchedPrevIds.add(prevEntry.id);
                    const incomingKeys = Array.isArray(l.keys)
                      ? l.keys.map((k) => String(k).trim()).filter(Boolean)
                      : [];
                    return {
                      ...(prevEntry || {}),
                      id: prevEntry?.id || `lore-ai-${Date.now()}-${idx}`,
                      name: incomingName || prevEntry?.name || `로어북 ${idx + 1}`,
                      keys:
                        incomingKeys.length > 0
                          ? incomingKeys
                          : prevEntry?.keys || [],
                      secondaryKeys: prevEntry?.secondaryKeys || [],
                      content:
                        String(l.content || '').trim() || prevEntry?.content || '',
                      enabled: prevEntry ? prevEntry.enabled : true,
                      alwaysActive: Boolean(l.alwaysActive),
                      constant: Boolean(l.alwaysActive),
                      insertionOrder: prevEntry?.insertionOrder ?? (idx + 1) * 10,
                    };
                  });
                if (mode === 'edit') {
                  for (const orig of latestChar.lorebook) {
                    if (!matchedPrevIds.has(orig.id)) {
                      mapped.push(orig);
                    }
                  }
                }
                return mapped;
              })()
            : latestChar.lorebook;

        const pickStr = (incoming: unknown, fallback: string) =>
          typeof incoming === 'string'
            ? mode === 'edit'
              ? incoming.trim()
              : incoming.trim() || fallback
            : fallback;

        const cleanedBase = sanitizeBaseVisualTags(parsed.visualAppearance);
        const existingOutfits = latestChar.visualOutfits || [];
        const hasNewOutfits =
          Array.isArray(parsed.visualOutfits) &&
          parsed.visualOutfits.some((o) => o && (o.name?.trim() || o.prompt?.trim()));
        const shouldReplaceOutfits =
          existingOutfits.length === 0 || mode === 'edit' || mode === 'regenerate';
        const parsedOutfits =
          shouldReplaceOutfits && hasNewOutfits && Array.isArray(parsed.visualOutfits)
            ? parsed.visualOutfits
                .filter((o) => o && (o.name?.trim() || o.prompt?.trim()))
                .slice(0, 3)
                .map((o, idx) => ({
                  id: existingOutfits[idx]?.id || `outfit-ai-${Date.now()}-${idx}`,
                  name: String(o.name || `기본 의상 ${idx + 1}`).trim(),
                  prompt: sanitizeBaseVisualTags(o.prompt) || String(o.prompt || '').trim(),
                }))
            : existingOutfits;

        const updated: CharacterCard = {
          ...latestChar,
          name: pickStr(parsed.name, latestChar.name),
          subtitle: pickStr(parsed.subtitle, latestChar.subtitle),
          tags: Array.isArray(parsed.tags) && parsed.tags.length > 0
            ? parsed.tags.map((t) => String(t).trim()).filter(Boolean)
            : latestChar.tags,
          personality: pickStr(parsed.personality, latestChar.personality),
          description: pickStr(parsed.description, latestChar.description),
          scenario: pickStr(parsed.scenario, latestChar.scenario),
          firstMessage: pickStr(parsed.firstMessage, latestChar.firstMessage),
          alternateGreetings: Array.isArray(parsed.alternateGreetings)
            ? parsed.alternateGreetings.map((g) => String(g).trim()).filter(Boolean)
            : latestChar.alternateGreetings,
          mesExample: pickStr(parsed.mesExample, latestChar.mesExample),
          systemPrompt:
            typeof parsed.systemPrompt === 'string'
              ? parsed.systemPrompt.trim()
              : latestChar.systemPrompt,
          postHistoryInstructions:
            typeof parsed.postHistoryInstructions === 'string'
              ? parsed.postHistoryInstructions.trim()
              : latestChar.postHistoryInstructions,
          creatorNotes:
            typeof parsed.creatorNotes === 'string'
              ? parsed.creatorNotes.trim()
              : latestChar.creatorNotes,
          visualAppearance:
            cleanedBase || latestChar.visualAppearance,
          visualOutfits: parsedOutfits,
          activeOutfitId:
            latestChar.activeOutfitId ||
            (existingOutfits.length === 0 && parsedOutfits[0]?.id ? parsedOutfits[0].id : latestChar.activeOutfitId),
          lorebook: nextLore,
        };

        onUpdateCharacter(updated);
        if (ragEnabled) {
          const nextIdx = buildWorkshopRagIndex(
            characters.map((c) => (c.id === updated.id ? updated : c)),
            worldviews
          );
          const syncSummary = runWorkshopGlobalRagSync(nextIdx, updated, activeWorldview, true);
          setLastGlobalRagSync(syncSummary);
          setRagLogs(getWorkshopRagLogs());
        }
        setNotice(
          mode === 'edit'
            ? '요청사항을 반영해 카드 전체 내용을 수정했습니다. (마음에 들지 않으면 되돌리기 가능)'
            : mode === 'regenerate'
              ? '카드 전체 내용을 새롭게 재생성했습니다.'
              : `"${updated.name}" 캐릭터 카드 전체 내용을 생성했습니다.`
        );
      },
      { statusLabel, minOutputTokens: 8192, jsonMode: true }
    );
  };

  /**
   * Per-field AI Edit & Regenerate:
   * - edit: strictly applies aiRequest to the CURRENT value entered in this input box
   * - regenerate: creates a fresh new value for this field from scratch using card context + aiRequest
   */
  const handleAiFieldAction = async (
    field: EditableCardField,
    mode: 'edit' | 'regenerate'
  ) => {
    if (!activeChar) return;
    const meta = CARD_FIELD_META[field];
    const req = aiRequest.trim();
    const currentVal =
      field === 'tags'
        ? activeChar.tags.join(', ')
        : String(activeChar[field] || '');
    const targetLang = getTargetOutputLanguage(activeChar);

    if (mode === 'edit' && !currentVal.trim() && !req) {
      setErrorMsg(
        `[${meta.label}] 칸이 비어 있습니다. 내용을 입력하거나 [AI 요청사항]을 적은 뒤 누르거나 [재생성]을 사용해 주세요.`
      );
      return;
    }

    const sys = [
      `당신은 RisuAI 캐릭터 카드 정밀 편집 전문가입니다. 대상 항목: "${meta.label}".`,
      meta.guide,
      mode === 'edit'
        ? [
            '작업 모드: [AI 수정]',
            '- <current_value>에 현재 입력된 값을 기반으로 <user_request>의 지시사항을 정확히 반영해 수정하세요.',
            '- 사용자가 수정하라고 한 부분은 확실하게 고치고, 수정 요청과 무관한 기존 정보·고유명사·서식·{{char}}/{{user}} 매크로는 최대한 유지하세요.',
            '- <user_request>가 비어 있다면 현재 입력된 값의 의도를 유지하면서 문장을 더 자연스럽고 구체적으로 다듬으세요.',
          ].join('\n')
        : [
            '작업 모드: [재생성]',
            '- 카드의 전체 설정(<card_context>)과 <user_request>를 바탕으로 이 항목을 처음부터 새롭게 다시 작성하세요.',
            '- <previous_value>가 있더라도 그대로 베끼지 말고 새로운 구상·표현으로 다시 생성하세요.',
          ].join('\n'),
      `기본 언어: ${targetLang} (단, <user_request>나 <current_value>에서 다른 언어를 원하면 그에 맞추세요.)`,
      KOREAN_NATURAL_PROSE_GUIDELINE,
      '절대 설명, 머리말("수정 결과:" 등), 마크다운 코드블록(```)을 붙이지 말고 해당 항목에 바로 들어갈 결과 텍스트만 출력하세요.',
    ].join('\n\n');

    const ragRes = runScopedRag({
      caller: `character-field:${field}`,
      query: [req, meta.label, currentVal.slice(0, 180)].filter(Boolean).join(' '),
      keywords: [activeChar.name, ...activeChar.tags],
      targetCharacterId: activeChar.id,
      targetWorldviewId: activeWorldview?.id,
      includeWorldview: true,
      topK: 5,
      allowEmptyQueryFallback: true,
    });

    const contextSummary = buildCardContextSummary(activeChar, field);
    const userMsg = [
      contextSummary ? `<card_context>\n${contextSummary}\n</card_context>` : '',
      ragRes.promptContextBlock
        ? `<workshop_rag_context>\n${ragRes.promptContextBlock}\n</workshop_rag_context>`
        : '',
      mode === 'edit'
        ? `<current_value>\n${currentVal || '(비어 있음)'}\n</current_value>`
        : currentVal.trim()
          ? `<previous_value>\n${currentVal}\n</previous_value>`
          : '',
      `<user_request>\n${req || (mode === 'edit' ? '현재 입력된 내용을 더 자연스럽고 완성도 높게 다듬어 주세요.' : '캐릭터 설정에 잘 어울리게 새롭게 작성해 주세요.')}\n</user_request>`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const targetCharId = activeChar.id;
    await runAiTask(
      `field-${field}-${mode}`,
      sys,
      userMsg,
      (raw) => {
        let cleaned = stripThinkAndFences(raw);
        if (meta.singleLine) {
          cleaned = cleaned.split('\n').map((s) => s.trim()).filter(Boolean)[0] || cleaned;
          cleaned = cleaned.replace(/^["'「『]+|["'」』]+$/g, '').trim();
        }
        const latestChar =
          charactersRef.current.find((c) => c.id === targetCharId) || activeChar;
        saveUndoSnapshot(latestChar);
        if (field === 'tags') {
          const parsedTags = cleaned
            .split(/[,\n#]+/)
            .map((t) => t.trim())
            .filter(Boolean);
          updateCharField({ tags: parsedTags }, targetCharId);
        } else {
          updateCharField({ [field]: cleaned } as Partial<CharacterCard>, targetCharId);
        }
        setNotice(
          `[${meta.label}] 항목을 ${mode === 'edit' ? '요청사항에 맞춰 AI 수정' : '새롭게 재생성'}했습니다.`
        );
      },
      {
        statusLabel: `[${meta.label}] ${mode === 'edit' ? 'AI 수정' : '재생성'} 중...`,
        ...(field === 'description' ||
        field === 'personality' ||
        field === 'scenario' ||
        field === 'firstMessage' ||
        field === 'mesExample'
          ? { minOutputTokens: 2048 }
          : {}),
      }
    );
  };

  /**
   * Per-item AI Edit & Regenerate for Alternate Greetings
   */
  const handleAiAltGreetingAction = async (
    idx: number,
    mode: 'edit' | 'regenerate'
  ) => {
    if (!activeChar) return;
    const currentVal = activeChar.alternateGreetings[idx] || '';
    const req = aiRequest.trim();
    const targetLang = getTargetOutputLanguage(activeChar);

    const sys = [
      '당신은 RisuAI 캐릭터 카드 첫 메시지 전문 작가입니다.',
      mode === 'edit'
        ? '작업 모드: [AI 수정] — <current_value>에 입력된 대체 첫 메시지를 <user_request>대로 정확히 수정하세요. 요청과 무관한 서식과 {{char}}/{{user}} 매크로는 유지하세요.'
        : '작업 모드: [재생성] — 기본 첫 메시지 및 기존 대체 인사말과 겹치지 않는 새롭고 매력적인 시작 상황의 대체 첫 메시지를 작성하세요.',
      `언어: ${targetLang}. 설명이나 코드블록 없이 대체 첫 메시지 본문만 출력하세요.`,
    ].join('\n\n');

    const ragRes = runScopedRag({
      caller: 'character-alt-greeting',
      query: [req, activeChar.scenario.slice(0, 160), currentVal.slice(0, 160)]
        .filter(Boolean)
        .join(' '),
      keywords: [activeChar.name, ...activeChar.tags],
      targetCharacterId: activeChar.id,
      targetWorldviewId: activeWorldview?.id,
      includeWorldview: true,
      topK: 5,
      allowEmptyQueryFallback: true,
    });

    const userMsg = [
      `<card_context>\n${buildCardContextSummary(activeChar)}\n</card_context>`,
      ragRes.promptContextBlock
        ? `<workshop_rag_context>\n${ragRes.promptContextBlock}\n</workshop_rag_context>`
        : '',
      mode === 'edit'
        ? `<current_value>\n${currentVal || '(비어 있음)'}\n</current_value>`
        : currentVal.trim()
          ? `<previous_value>\n${currentVal}\n</previous_value>`
          : '',
      `<user_request>\n${req || (mode === 'edit' ? '기존 대체 첫 메시지를 더 생생하고 자연스럽게 다듬어 주세요.' : '기존과 다른 새로운 만남/상황의 대체 첫 메시지를 작성해 주세요.')}\n</user_request>`,
    ]
      .filter(Boolean)
      .join('\n\n');

    await runAiTask(
      `alt-${idx}-${mode}`,
      sys,
      userMsg,
      (raw) => {
        const latestChar =
          charactersRef.current.find((c) => c.id === activeChar.id) || activeChar;
        const cleaned = stripThinkAndFences(raw);
        saveUndoSnapshot(latestChar);
        const next = [...latestChar.alternateGreetings];
        next[idx] = cleaned;
        updateCharField({ alternateGreetings: next }, latestChar.id);
        setNotice(
          `대체 인사말 #${idx + 1}을 ${mode === 'edit' ? 'AI 수정' : '재생성'}했습니다.`
        );
      },
      {
        statusLabel: `대체 인사말 #${idx + 1} ${mode === 'edit' ? 'AI 수정' : '재생성'} 중...`,
      }
    );
  };

  /**
   * Full Character Card Translator (Core fields + Alternate Greetings + Lorebook)
   */
  const handleTranslateFullCard = async () => {
    if (!activeChar) return;
    if (!hasLlmReady) {
      setErrorMsg('연결된 AI 모델이 없습니다. [설정 → 모델 · API]에서 먼저 연결해 주세요.');
      return;
    }

    const startChar = activeChar;
    const startCharId = startChar.id;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setAiBusyKey('translate-card');
    setErrorMsg(null);
    setNotice(null);

    try {
      const targetLang = resolveTranslationTargetLang(
        translateTargetLang,
        settings.language
      );

      const payload: Record<string, unknown> = {};
      if (startChar.subtitle.trim()) payload.subtitle = startChar.subtitle;
      if (startChar.personality.trim()) payload.personality = startChar.personality;
      if (startChar.description.trim()) payload.description = startChar.description;
      if (startChar.scenario.trim()) payload.scenario = startChar.scenario;
      if (startChar.firstMessage.trim()) payload.firstMessage = startChar.firstMessage;
      if (startChar.alternateGreetings.some((g) => g.trim())) {
        payload.alternateGreetings = startChar.alternateGreetings;
      }
      if (startChar.mesExample.trim()) payload.mesExample = startChar.mesExample;
      if (startChar.systemPrompt.trim()) payload.systemPrompt = startChar.systemPrompt;
      if (startChar.postHistoryInstructions.trim()) {
        payload.postHistoryInstructions = startChar.postHistoryInstructions;
      }
      if ((startChar.creatorNotes || '').trim()) {
        payload.creatorNotes = startChar.creatorNotes;
      }
      if (startChar.tags.length > 0) payload.tags = startChar.tags;

      const loreChunks: LorebookEntry[][] = [];
      const CHUNK_SIZE = 6;
      for (let i = 0; i < startChar.lorebook.length; i += CHUNK_SIZE) {
        loreChunks.push(startChar.lorebook.slice(i, i + CHUNK_SIZE));
      }
      const totalSteps = (Object.keys(payload).length > 0 ? 1 : 0) + loreChunks.length;
      let stepIdx = 0;

      let translatedCore: Partial<CharacterCard> = {};
      if (Object.keys(payload).length > 0) {
        stepIdx += 1;
        setAiStatusText(
          `카드 본문 ${targetLang} 번역 중... (${stepIdx}/${Math.max(1, totalSteps)})`
        );
        const sys = [
          `당신은 RisuAI · SillyTavern 캐릭터 카드 전문 번역가입니다.`,
          `입력된 JSON 객체의 모든 문자열 값을 자연스럽고 문학적인 ${targetLang}(으)로 번역하여 동일한 키 구조의 유효한 JSON 객체 하나로만 반환하세요.`,
          '필수 규칙:',
          '1. {{char}}, {{user}}, {{original}}, HTML 태그, CSS, 정규식, 마크다운 기호(*, ", ```, <...>) 등 구조와 매크로는 절대 변형하지 말고 그대로 유지하세요.',
          '2. 내용을 생략하거나 요약하지 말고 원문의 의미·뉘앙스·말투를 빠짐없이 번역하세요.',
          '3. JSON 키 이름은 절대 바꾸지 마세요.',
          STRICT_JSON_OBJECT_OUTPUT_RULE,
        ].join('\n');

        const raw = await invokeWorkshopLlm(
          sys,
          JSON.stringify(payload, null, 2),
          controller.signal,
          {
            skipPreset: true,
            minOutputTokens: 8192,
            jsonMode: true,
            auxiliaryTaskKind: 'utility',
            onStatus: (m) => setAiStatusText(m),
          }
        );
        if (controller.signal.aborted) return;

        const parsed = normalizeGeneratedCharacterDraft(
          parseLlmJsonSafe<unknown>(raw, { debugLabel: 'translate-card' })
        );
        translatedCore = {
          ...(typeof parsed.subtitle === 'string' ? { subtitle: parsed.subtitle.trim() } : {}),
          ...(typeof parsed.personality === 'string' ? { personality: parsed.personality.trim() } : {}),
          ...(typeof parsed.description === 'string' ? { description: parsed.description.trim() } : {}),
          ...(typeof parsed.scenario === 'string' ? { scenario: parsed.scenario.trim() } : {}),
          ...(typeof parsed.firstMessage === 'string' ? { firstMessage: parsed.firstMessage.trim() } : {}),
          ...(Array.isArray(parsed.alternateGreetings)
            ? { alternateGreetings: parsed.alternateGreetings.map((g) => String(g)) }
            : {}),
          ...(typeof parsed.mesExample === 'string' ? { mesExample: parsed.mesExample.trim() } : {}),
          ...(typeof parsed.systemPrompt === 'string' ? { systemPrompt: parsed.systemPrompt.trim() } : {}),
          ...(typeof parsed.postHistoryInstructions === 'string'
            ? { postHistoryInstructions: parsed.postHistoryInstructions.trim() }
            : {}),
          ...(typeof parsed.creatorNotes === 'string' ? { creatorNotes: parsed.creatorNotes.trim() } : {}),
          ...(Array.isArray(parsed.tags)
            ? { tags: parsed.tags.map((t) => String(t).trim()).filter(Boolean) }
            : {}),
        };
      }

      const translatedLore: LorebookEntry[] = [];
      for (const chunk of loreChunks) {
        if (controller.signal.aborted) return;
        stepIdx += 1;
        setAiStatusText(
          `로어북 ${targetLang} 번역 중... (${stepIdx}/${Math.max(1, totalSteps)})`
        );
        const loreInput = chunk.map((entry) => ({
          id: entry.id,
          name: entry.name,
          keys: entry.keys,
          content: entry.content,
        }));
        const loreSys = [
          `당신은 RisuAI 로어북 전문 번역가입니다.`,
          `입력된 JSON 배열 각 항목의 name, keys, content를 자연스러운 ${targetLang}(으)로 번역하여 동일한 id와 키 구조의 JSON 배열로만 반환하세요.`,
          '{{char}}, {{user}}, 매크로, 마크다운/HTML 서식은 유지하고, 트리거 키워드(keys)는 번역어와 핵심 원문 키워드가 잘 매칭되도록 자연스럽게 번역하세요.',
          STRICT_JSON_ARRAY_OUTPUT_RULE,
        ].join('\n');

        const rawLore = await invokeWorkshopLlm(
          loreSys,
          JSON.stringify(loreInput, null, 2),
          controller.signal,
          {
            skipPreset: true,
            minOutputTokens: 4096,
            auxiliaryTaskKind: 'utility',
            onStatus: (m) => setAiStatusText(m),
          }
        );
        if (controller.signal.aborted) return;

        const parsedLore = normalizeGeneratedLoreList(
          parseLlmJsonSafe<unknown>(rawLore, {
            expectArray: true,
            debugLabel: 'translate-lore',
          })
        );
        const byId = new Map(
          parsedLore.map((item, i) => [item.id || chunk[i]?.id, item])
        );
        for (let i = 0; i < chunk.length; i++) {
          const orig = chunk[i];
          const tr = byId.get(orig.id) || parsedLore[i];
          translatedLore.push({
            ...orig,
            name: typeof tr?.name === 'string' && tr.name.trim() ? tr.name.trim() : orig.name,
            keys: Array.isArray(tr?.keys) && tr.keys.length > 0
              ? tr.keys.map((k) => String(k).trim()).filter(Boolean)
              : orig.keys,
            content:
              typeof tr?.content === 'string' && tr.content.trim().length > 0
                ? tr.content.trim()
                : orig.content,
          });
        }
      }

      if (controller.signal.aborted || activeCharIdRef.current !== startCharId) {
        setNotice('캐릭터가 전환되어 카드 번역 결과 반영을 취소했습니다.');
        return;
      }
      const latestChar =
        charactersRef.current.find((c) => c.id === startCharId);
      if (!latestChar) return;
      const nextCard: CharacterCard = {
        ...latestChar,
        ...translatedCore,
        responseLang: normalizeCardResponseLang(targetLang),
        lorebook: loreChunks.length > 0 ? translatedLore : latestChar.lorebook,
      };
      saveUndoSnapshot(latestChar);
      onUpdateCharacter(nextCard);
      setNotice(
        `"${nextCard.name}" 카드${loreChunks.length > 0 ? `와 로어북 ${translatedLore.length}개` : ''}를 ${targetLang}(으)로 번역했습니다. (원본 복원은 되돌리기)`
      );
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setNotice('카드 번역을 중단했습니다.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : '카드 번역 중 오류가 발생했습니다.');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setAiBusyKey(null);
      setAiStatusText(null);
    }
  };

  const cloneCardForUndo = (card: CharacterCard): CharacterCard => ({
    ...card,
    tags: [...card.tags],
    alternateGreetings: [...card.alternateGreetings],
    lorebook: card.lorebook.map((l) => ({
      ...l,
      keys: [...l.keys],
      aliases: l.aliases ? [...l.aliases] : undefined,
      secondaryKeys: l.secondaryKeys ? [...l.secondaryKeys] : undefined,
    })),
    visualOutfits: card.visualOutfits
      ? card.visualOutfits.map((o) => ({ ...o }))
      : undefined,
  });

  const cloneWorldviewForUndo = (wv: GroupWorldview): GroupWorldview => ({
    ...wv,
    lorebook: wv.lorebook.map((l) => ({
      ...l,
      keys: [...l.keys],
      aliases: l.aliases ? [...l.aliases] : undefined,
      secondaryKeys: l.secondaryKeys ? [...l.secondaryKeys] : undefined,
    })),
  });

  const mergeLoreProposalIntoList = (
    existingList: LorebookEntry[],
    proposals: CopilotLoreProposal[],
    idPrefix: string
  ): LorebookEntry[] => {
    const next = existingList.map((e) => ({ ...e }));
    for (const [idx, p] of proposals.entries()) {
      const cleanName = (p.name || '').trim().toLowerCase();
      const targetIdx = next.findIndex(
        (e) =>
          (p.targetEntryId && e.id === p.targetEntryId) ||
          (cleanName.length > 0 && e.name.trim().toLowerCase() === cleanName)
      );
      if (targetIdx >= 0) {
        const cur = next[targetIdx];
        next[targetIdx] = {
          ...cur,
          name: p.name || cur.name,
          category: p.category || cur.category,
          keys: p.keys.length > 0 ? p.keys : cur.keys,
          aliases: p.aliases.length > 0 ? p.aliases : cur.aliases,
          content: p.content || cur.content,
          enabled: p.enabled !== false,
          alwaysActive: p.alwaysActive,
          constant: p.alwaysActive,
        };
      } else {
        next.push({
          id: `${idPrefix}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
          name: p.name,
          category: p.category,
          keys: p.keys,
          aliases: p.aliases,
          secondaryKeys: [],
          content: p.content,
          enabled: p.enabled !== false,
          alwaysActive: p.alwaysActive,
          constant: p.alwaysActive,
          insertionOrder: (next.length + 1) * 10,
        });
      }
    }
    return next;
  };

  const handleUndoCopilotApply = () => {
    if (!copilotUndo) return;
    if (copilotUndo.createdCharId) {
      onDeleteCharacter(copilotUndo.createdCharId);
    } else if (copilotUndo.targetCharBefore) {
      onUpdateCharacter(copilotUndo.targetCharBefore);
    }
    if (copilotUndo.createdWorldviewId) {
      onDeleteWorldview(copilotUndo.createdWorldviewId);
    } else if (copilotUndo.targetWorldviewBefore) {
      onUpdateWorldview(copilotUndo.targetWorldviewBefore);
    }
    setNotice(`"${copilotUndo.label}" 적용을 취소하고 직전 상태로 되돌렸습니다.`);
    setCopilotUndo(null);
    setErrorMsg(null);
  };

  const applyCopilotCharacterPatch = (
    proposal: WorkshopCopilotProposal,
    modeOverride?: 'update' | 'create',
    skipUndoSave = false
  ): { nextChars: CharacterCard[]; createdOrUpdated: CharacterCard | null } => {
    const patch = proposal.character;
    if (!patch) return { nextChars: charactersRef.current, createdOrUpdated: null };
    const effectiveMode = modeOverride || patch.mode;
    const isCreate = effectiveMode === 'create' || !activeChar;
    const base = isCreate ? createBlankCharacter() : activeChar!;

    if (!skipUndoSave) {
      setCopilotUndo({
        label: '캐릭터 변경안',
        targetCharBefore: !isCreate && activeChar ? cloneCardForUndo(activeChar) : undefined,
        createdCharId: isCreate ? base.id : undefined,
      });
    }

    const cleanedVis = sanitizeBaseVisualTags(patch.visualAppearance);
    const nextOutfits =
      Array.isArray(patch.visualOutfits) && patch.visualOutfits.length > 0
        ? patch.visualOutfits.slice(0, 3).map((o, idx) => ({
            id: `outfit-cop-${Date.now()}-${idx}`,
            name: o.name || `의상 ${idx + 1}`,
            prompt: sanitizeBaseVisualTags(o.prompt) || o.prompt,
          }))
        : base.visualOutfits;

    const charLoreProposals = (proposal.lorebooks || []).filter(
      (l) => l.target === 'character'
    );
    const resolvedFixedPrompt =
      patch.fixedPrompt?.trim() || patch.systemPrompt?.trim() || '';
    const resolvedPostHistory = patch.postHistoryInstructions?.trim() || '';
    const hasFixedPromptUpdate = Boolean(resolvedFixedPrompt || resolvedPostHistory);

    const built: CharacterCard = {
      ...base,
      name: patch.name?.trim() || base.name,
      subtitle: patch.subtitle !== undefined ? patch.subtitle.trim() : base.subtitle,
      tags: patch.tags && patch.tags.length > 0 ? patch.tags : base.tags,
      personality: patch.personality?.trim() || base.personality,
      description: patch.description?.trim() || base.description,
      scenario: patch.scenario?.trim() || base.scenario,
      firstMessage: patch.firstMessage?.trim() || base.firstMessage,
      alternateGreetings:
        patch.alternateGreetings && patch.alternateGreetings.length > 0
          ? patch.alternateGreetings
          : base.alternateGreetings,
      mesExample: patch.mesExample?.trim() || base.mesExample,
      systemPrompt: resolvedFixedPrompt || base.systemPrompt,
      postHistoryInstructions: resolvedPostHistory || base.postHistoryInstructions,
      creatorNotes: patch.creatorNotes?.trim() || base.creatorNotes,
      visualAppearance: cleanedVis || base.visualAppearance,
      visualOutfits: nextOutfits,
      worldviewId: base.worldviewId || activeWorldview?.id,
      lorebook:
        isCreate && charLoreProposals.length > 0
          ? mergeLoreProposalIntoList([], charLoreProposals, 'lore-cop')
          : base.lorebook,
    };

    if (isCreate) {
      onAddCharacter(built);
      onSelectChar(built.id);
      if (!skipUndoSave) {
        const summaryFb = buildCopilotApplyFeedback({
          hasFixedPrompt: hasFixedPromptUpdate,
          loreCount: charLoreProposals.length,
          fallbackLabel: `"${built.name}" 캐릭터를 새로 추가했습니다.`,
        });
        setNotice(
          hasFixedPromptUpdate || charLoreProposals.length > 0
            ? `"${built.name}" 추가 완료 · ${summaryFb}`
            : summaryFb
        );
      }
      const nextChars = [built, ...charactersRef.current];
      syncUnifiedRagIndex(nextChars, worldviewsRef.current, ltmMemories);
      return { nextChars, createdOrUpdated: built };
    }

    onUpdateCharacter(built);
    if (!skipUndoSave) {
      const summaryFb = buildCopilotApplyFeedback({
        hasFixedPrompt: hasFixedPromptUpdate,
        fallbackLabel: `"${built.name}" 캐릭터에 변경안을 적용했습니다.`,
      });
      setNotice(
        hasFixedPromptUpdate
          ? `"${built.name}" 적용 완료 · ${summaryFb}`
          : summaryFb
      );
    }
    const nextChars = charactersRef.current.map((c) => (c.id === built.id ? built : c));
    syncUnifiedRagIndex(nextChars, worldviewsRef.current, ltmMemories);
    return { nextChars, createdOrUpdated: built };
  };

  const applyCopilotWorldviewPatch = (
    proposal: WorkshopCopilotProposal,
    skipUndoSave = false
  ): { nextWorlds: GroupWorldview[]; targetWorld: GroupWorldview | null } => {
    const patch = proposal.worldview;
    if (!patch) return { nextWorlds: worldviewsRef.current, targetWorld: activeWorldview };
    const isCreate = patch.mode === 'create' || !activeWorldview;
    const now = new Date().toISOString();

    if (isCreate) {
      const fresh: GroupWorldview = {
        id: `world-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: patch.name?.trim() || `새 세계관 ${worldviewsRef.current.length + 1}`,
        description: patch.description?.trim() || '',
        scenario: patch.scenario?.trim() || '',
        lorebook: [],
        updatedAt: now,
      };
      if (!skipUndoSave) {
        setCopilotUndo({ label: '세계관 개요', createdWorldviewId: fresh.id });
      }
      onAddWorldview(fresh);
      onSelectWorldview(fresh.id);
      if (!skipUndoSave) setNotice(`"${fresh.name}" 공유 세계관을 생성했습니다.`);
      const nextWorlds = [fresh, ...worldviewsRef.current];
      syncUnifiedRagIndex(charactersRef.current, nextWorlds, ltmMemories);
      return { nextWorlds, targetWorld: fresh };
    }

    const cur = activeWorldview!;
    if (!skipUndoSave) {
      setCopilotUndo({
        label: '세계관 개요',
        targetWorldviewBefore: cloneWorldviewForUndo(cur),
      });
    }
    const updated: GroupWorldview = {
      ...cur,
      name: patch.name?.trim() || cur.name,
      description: patch.description?.trim() || cur.description,
      scenario: patch.scenario?.trim() || cur.scenario,
      updatedAt: now,
    };
    onUpdateWorldview(updated);
    if (!skipUndoSave) setNotice(`"${updated.name}" 세계관 개요를 반영했습니다.`);
    const nextWorlds = worldviewsRef.current.map((w) =>
      w.id === updated.id ? updated : w
    );
    syncUnifiedRagIndex(charactersRef.current, nextWorlds, ltmMemories);
    return { nextWorlds, targetWorld: updated };
  };

  const applyCopilotLoreProposal = (lore: CopilotLoreProposal) => {
    if (lore.target === 'worldview' && activeWorldview) {
      setCopilotUndo({
        label: `공유 로어 "${lore.name}"`,
        targetWorldviewBefore: cloneWorldviewForUndo(activeWorldview),
      });
      const updated: GroupWorldview = {
        ...activeWorldview,
        lorebook: mergeLoreProposalIntoList(
          activeWorldview.lorebook,
          [lore],
          'wlore-cop'
        ),
        updatedAt: new Date().toISOString(),
      };
      onUpdateWorldview(updated);
      syncUnifiedRagIndex(
        charactersRef.current,
        worldviewsRef.current.map((w) => (w.id === updated.id ? updated : w)),
        ltmMemories
      );
      setNotice(`공유 로어북 "${lore.name}" 적용 · 로어북 1개 반영됨`);
      return;
    }

    if (!activeChar) return;
    setCopilotUndo({
      label: `로어 "${lore.name}"`,
      targetCharBefore: cloneCardForUndo(activeChar),
    });
    const updatedChar: CharacterCard = {
      ...activeChar,
      lorebook: mergeLoreProposalIntoList(activeChar.lorebook, [lore], 'lore-cop'),
    };
    onUpdateCharacter(updatedChar);
    syncUnifiedRagIndex(
      charactersRef.current.map((c) => (c.id === updatedChar.id ? updatedChar : c)),
      worldviewsRef.current,
      ltmMemories
    );
    setNotice(`캐릭터 로어북 "${lore.name}" 적용 · 로어북 1개 반영됨`);
  };

  const applyCopilotFullProposal = (
    proposal: WorkshopCopilotProposal,
    modeOverride?: 'update' | 'create'
  ) => {
    const isCreateChar =
      modeOverride === 'create' || proposal.character?.mode === 'create' || !activeChar;
    const isCreateWorld = proposal.worldview?.mode === 'create' || !activeWorldview;

    const snapshot: CopilotUndoSnapshot = {
      label: proposal.summary || '상담 제안 전체',
      ...(proposal.character && !isCreateChar && activeChar
        ? { targetCharBefore: cloneCardForUndo(activeChar) }
        : {}),
      ...(proposal.worldview && !isCreateWorld && activeWorldview
        ? { targetWorldviewBefore: cloneWorldviewForUndo(activeWorldview) }
        : {}),
    };

    let nextChars = charactersRef.current;
    let targetChar: CharacterCard | null = activeChar || null;
    if (proposal.character) {
      const res = applyCopilotCharacterPatch(proposal, modeOverride, true);
      nextChars = res.nextChars;
      targetChar = res.createdOrUpdated;
      if (isCreateChar && targetChar) {
        snapshot.createdCharId = targetChar.id;
      }
    }

    let nextWorlds = worldviewsRef.current;
    let targetWorld: GroupWorldview | null = activeWorldview;
    if (proposal.worldview) {
      const res = applyCopilotWorldviewPatch(proposal, true);
      nextWorlds = res.nextWorlds;
      targetWorld = res.targetWorld;
      if (isCreateWorld && targetWorld) {
        snapshot.createdWorldviewId = targetWorld.id;
      }
    }

    const charLores = (proposal.lorebooks || []).filter(
      (l) => l.target === 'character'
    );
    const worldLores = (proposal.lorebooks || []).filter(
      (l) => l.target === 'worldview'
    );

    let appliedLoreCount = isCreateChar && proposal.character ? charLores.length : 0;

    if (charLores.length > 0 && targetChar && !(isCreateChar && proposal.character)) {
      if (!snapshot.targetCharBefore) {
        snapshot.targetCharBefore = cloneCardForUndo(targetChar);
      }
      const updatedChar: CharacterCard = {
        ...targetChar,
        lorebook: mergeLoreProposalIntoList(targetChar.lorebook, charLores, 'lore-cop'),
      };
      onUpdateCharacter(updatedChar);
      nextChars = nextChars.map((c) => (c.id === updatedChar.id ? updatedChar : c));
      appliedLoreCount += charLores.length;
    }

    if (worldLores.length > 0 && targetWorld) {
      if (!isCreateWorld && !snapshot.targetWorldviewBefore) {
        snapshot.targetWorldviewBefore = cloneWorldviewForUndo(targetWorld);
      }
      const updatedWorld: GroupWorldview = {
        ...targetWorld,
        lorebook: mergeLoreProposalIntoList(
          targetWorld.lorebook,
          worldLores,
          'wlore-cop'
        ),
        updatedAt: new Date().toISOString(),
      };
      onUpdateWorldview(updatedWorld);
      nextWorlds = nextWorlds.map((w) =>
        w.id === updatedWorld.id ? updatedWorld : w
      );
      appliedLoreCount += worldLores.length;
    }

    const hasFixedPromptApplied = Boolean(
      proposal.character?.fixedPrompt?.trim() ||
        proposal.character?.systemPrompt?.trim() ||
        proposal.character?.postHistoryInstructions?.trim()
    );

    setCopilotUndo(snapshot);
    syncUnifiedRagIndex(nextChars, nextWorlds, ltmMemories);
    const detailFeedback = buildCopilotApplyFeedback({
      hasFixedPrompt: hasFixedPromptApplied,
      loreCount: appliedLoreCount,
      fallbackLabel: `"${proposal.summary}" 전체 제안을 적용했습니다.`,
    });
    setNotice(
      hasFixedPromptApplied || appliedLoreCount > 0
        ? `${detailFeedback} (통합 RAG 갱신됨)`
        : detailFeedback
    );
  };

  const handleAiGenerateLoreEntries = async (
    topicOverride?: string,
    countOverride?: number
  ) => {
    if (!activeChar) return;
    const topic = (topicOverride ?? aiLoreTopic).trim() || aiRequest.trim();
    const count = countOverride ?? aiLoreBatchCount;
    if (!topic) {
      setErrorMsg('생성할 로어북 주제(인물, 장소, 세력, 규칙 등)를 입력해 주세요.');
      return;
    }
    const sys = [
      '당신은 롤플레잉 세계관 로어북 설계자입니다.',
      '요청한 주제에 맞는 로어북 항목들을 반드시 유효한 JSON 배열로만 출력하세요.',
      KOREAN_NATURAL_PROSE_GUIDELINE,
      STRICT_JSON_ARRAY_OUTPUT_RULE,
      '형식: [{"name":"항목 제목","keys":["트리거키워드1","키워드2"],"content":"상세 세계관 설정","alwaysActive":false}]',
    ].join('\n');

    const ragRes = runScopedRag({
      caller: 'lorebook-batch-gen',
      query: topic,
      keywords: [activeChar.name, ...activeChar.tags],
      targetCharacterId: activeChar.id,
      targetWorldviewId: activeWorldview?.id,
      includeWorldview: true,
      topK: 6,
      allowEmptyQueryFallback: true,
    });

    const userMsg = [
      `캐릭터: ${activeChar.name}`,
      activeChar.description ? `배경 설정: ${activeChar.description.slice(0, 900)}` : '',
      activeChar.scenario ? `시나리오: ${activeChar.scenario.slice(0, 500)}` : '',
      `기존 로어북 제목들: ${activeChar.lorebook.map((l) => l.name).join(', ') || '없음'}`,
      ragRes.promptContextBlock
        ? `<workshop_rag_context>\n${ragRes.promptContextBlock}\n</workshop_rag_context>`
        : '',
      `[추가할 로어북 주제/요청사항] ${topic}`,
      `[항목 수] ${count}개`,
      '기존 로어북과 겹치지 않으면서 대화에서 키워드로 잘 발동되도록 작성해 주세요.',
    ]
      .filter(Boolean)
      .join('\n');

    await runAiTask(
      'lore-gen',
      sys,
      userMsg,
      (raw) => {
        const latestChar =
          charactersRef.current.find((c) => c.id === activeChar.id) || activeChar;
        const list = normalizeGeneratedLoreList(
          parseLlmJsonSafe<unknown>(raw, { expectArray: true, debugLabel: 'lore-gen' })
        );
        const baseOrder = (latestChar.lorebook.length + 1) * 10;
        const newEntries: LorebookEntry[] = list
          .filter((item) => Boolean(item.content || item.name))
          .map((item, idx) => ({
            id: `lore-ai-${Date.now()}-${idx}`,
            name: (item.name || `로어북 ${latestChar.lorebook.length + idx + 1}`).trim(),
            keys: Array.isArray(item.keys) ? item.keys : [],
            secondaryKeys: [],
            content: (item.content || '').trim(),
            enabled: true,
            alwaysActive: Boolean(item.alwaysActive),
            constant: Boolean(item.alwaysActive),
            insertionOrder: baseOrder + idx * 10,
          }));
        if (newEntries.length === 0) {
          setErrorMsg('생성된 로어북 항목이 비어 있습니다.');
          return;
        }
        saveUndoSnapshot(latestChar);
        updateCharField({ lorebook: [...latestChar.lorebook, ...newEntries] }, latestChar.id);
        setAiLoreTopic('');
        setNotice(`AI가 로어북 항목 ${newEntries.length}개를 추가했습니다.`);
      },
      { minOutputTokens: 4096 }
    );
  };

  const handleAiLoreEntryAction = async (
    entry: LorebookEntry,
    mode: 'edit' | 'regenerate'
  ) => {
    if (!activeChar) return;
    const req = aiRequest.trim() || aiLoreTopic.trim();
    const sys = [
      '당신은 롤플레잉 로어북 전문 작가이자 편집자입니다.',
      mode === 'edit'
        ? '작업 모드: [AI 수정] — <current_value>의 기존 로어북 본문을 <user_request>에 맞춰 정확히 수정하고, 무관한 설정은 유지하세요.'
        : '작업 모드: [재생성] — 항목 제목, 트리거 키워드, <user_request>를 바탕으로 새롭고 입체적인 로어북 본문을 처음부터 다시 작성하세요.',
      KOREAN_NATURAL_PROSE_GUIDELINE,
      '설명이나 코드블록 없이 로어북 본문 텍스트만 출력하세요.',
    ].join('\n\n');

    const ragRes = runScopedRag({
      caller: `lorebook-entry:${mode}`,
      query: [entry.name, entry.keys.join(' '), req].filter(Boolean).join(' '),
      keywords: [activeChar.name, ...entry.keys],
      targetCharacterId: activeChar.id,
      targetWorldviewId: activeWorldview?.id,
      includeWorldview: true,
      topK: 5,
      allowEmptyQueryFallback: true,
    });

    const userMsg = [
      `캐릭터: ${activeChar.name}`,
      `항목 제목: ${entry.name}`,
      `트리거 키워드: ${entry.keys.join(', ') || '없음'}`,
      ragRes.promptContextBlock
        ? `<workshop_rag_context>\n${ragRes.promptContextBlock}\n</workshop_rag_context>`
        : '',
      mode === 'edit'
        ? `<current_value>\n${entry.content || '(비어 있음)'}\n</current_value>`
        : entry.content.trim()
          ? `<previous_value>\n${entry.content}\n</previous_value>`
          : '',
      `<user_request>\n${req || (mode === 'edit' ? '기존 설정을 유지하면서 디테일과 표현을 더 구체적으로 다듬어 주세요.' : '이 제목과 키워드에 어울리는 새로운 로어북 설정 본문을 작성해 주세요.')}\n</user_request>`,
    ]
      .filter(Boolean)
      .join('\n\n');

    await runAiTask(
      `lore-${entry.id}-${mode}`,
      sys,
      userMsg,
      (raw) => {
        const latestChar =
          charactersRef.current.find((c) => c.id === activeChar.id) || activeChar;
        saveUndoSnapshot(latestChar);
        const nextContent = stripThinkAndFences(raw);
        updateCharById(latestChar.id, (cur) => ({
          ...cur,
          lorebook: cur.lorebook.map((item) =>
            item.id === entry.id ? { ...item, content: nextContent } : item
          ),
        }));
        setNotice(
          `"${entry.name}" 로어북 내용을 ${mode === 'edit' ? 'AI 수정' : '재생성'}했습니다.`
        );
      },
      {
        statusLabel: `"${entry.name}" 로어북 ${mode === 'edit' ? 'AI 수정' : '재생성'} 중...`,
      }
    );
  };

  const renderFieldAiButtons = (field: EditableCardField, compact = false) => {
    const editKey = `field-${field}-edit`;
    const regenKey = `field-${field}-regenerate`;
    const editBusy = aiBusyKey === editKey;
    const regenBusy = aiBusyKey === regenKey;
    const btnHeight = compact ? 'min-h-[28px] px-2 text-[12px]' : 'min-h-[32px] px-2.5 text-[12px]';

    return (
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          disabled={Boolean(aiBusyKey)}
          onClick={() => void handleAiFieldAction(field, 'edit')}
          className={`${btnHeight} rounded-lg border border-[#3B9EFF]/45 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] hover:bg-[#3B9EFF]/20 font-semibold flex items-center justify-center gap-1 disabled:opacity-45 whitespace-nowrap transition-colors`}
          title="상단 AI 요청사항을 반영해 현재 입력된 값을 수정"
        >
          <Wand2 className={`w-3 h-3 shrink-0 ${editBusy ? 'animate-spin' : ''}`} />
          AI 수정
        </button>
        <button
          type="button"
          disabled={Boolean(aiBusyKey)}
          onClick={() => void handleAiFieldAction(field, 'regenerate')}
          className={`kora-btn-glass ${btnHeight} rounded-lg text-slate-700 dark:text-slate-200 hover:text-[#3B9EFF] font-medium flex items-center justify-center gap-1 disabled:opacity-45 whitespace-nowrap transition-colors`}
          title="카드 설정과 요청사항을 바탕으로 이 항목을 새로 생성"
        >
          <RefreshCw className={`w-3 h-3 shrink-0 ${regenBusy ? 'animate-spin' : ''}`} />
          재생성
        </button>
      </div>
    );
  };

  const updateLoreEntry = (entryId: string, patch: Partial<LorebookEntry>) => {
    if (!activeChar) return;
    updateCharField({
      lorebook: activeChar.lorebook.map((item) =>
        item.id === entryId ? { ...item, ...patch } : item
      ),
    });
  };

  const handleAddLoreEntry = () => {
    if (!activeChar) return;
    const nextOrder = (activeChar.lorebook.length + 1) * 10;
    updateCharField({
      lorebook: [createBlankLoreEntry(nextOrder), ...activeChar.lorebook],
    });
  };

  const handleDuplicateLoreEntry = (entry: LorebookEntry) => {
    if (!activeChar) return;
    const copy: LorebookEntry = {
      ...entry,
      id: `lore-copy-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: `${entry.name} (복사)`,
    };
    updateCharField({ lorebook: [...activeChar.lorebook, copy] });
  };

  const handleDeleteLoreEntry = (entryId: string) => {
    if (!activeChar) return;
    updateCharField({
      lorebook: activeChar.lorebook.filter((item) => item.id !== entryId),
    });
  };

  const handleComposeWorkshopPrompt = (
    overrideRagEnabled?: boolean
  ): WorkshopImagePromptResult | null => {
    if (!activeChar) return null;
    const outfitExplicitlyOmitted = activeChar.activeOutfitId === '__none__';
    const selectedOutfit = outfitExplicitlyOmitted
      ? null
      : (activeChar.visualOutfits || []).find((o) => o.id === activeChar.activeOutfitId) ||
        activeChar.visualOutfits?.[0] ||
        null;

    const composed = composeWorkshopImagePrompt({
      index: getWorkshopRagIndex(),
      character: activeChar,
      worldview: activeWorldview,
      mode: 'auto',
      sheetPreset,
      selectedOutfit,
      outfitExplicitlyOmitted,
      userPoseOverride,
      userBackgroundOverride: userBgOverride,
      userExtraPrompt: userVisualExtra,
      ragEnabled: overrideRagEnabled ?? ragEnabled,
    });
    setRagLogs(getWorkshopRagLogs());
    setLastVisualComposition(composed);
    setComposedImagePrompt(composed.prompt);
    return composed;
  };

  const handleToggleGlobalRag = () => {
    const next = !ragEnabled;
    setRagEnabled(next);
    saveWorkshopGlobalRagEnabled(next);
    const summary = runWorkshopGlobalRagSync(
      getWorkshopRagIndex(),
      activeChar,
      activeWorldview,
      next
    );
    setLastGlobalRagSync(summary);
    setRagLogs(getWorkshopRagLogs());
    setErrorMsg(null);
    setNotice(
      next
        ? `공방 전역 RAG(캐릭터 · 세계관 · 로어북)를 일괄 활성화했습니다 (hits=${summary.totalHits}, ${summary.durationMs}ms).`
        : '공방 전역 RAG를 일괄 비활성화했습니다 (기본 설정/Base만 사용).'
    );
  };

  const handleBatchApplyGlobalRag = () => {
    setRagEnabled(true);
    saveWorkshopGlobalRagEnabled(true);
    const summary = runWorkshopGlobalRagSync(
      getWorkshopRagIndex(),
      activeChar,
      activeWorldview,
      true
    );
    setLastGlobalRagSync(summary);
    handleComposeWorkshopPrompt(true);
    setRagLogs(getWorkshopRagLogs());
    setErrorMsg(null);
    setNotice(
      `공방 전역 RAG를 캐릭터·세계관·로어북에 일괄 적용했습니다 (hits=${summary.totalHits}, ${summary.durationMs}ms).`
    );
  };

  const handleResetGlobalRag = () => {
    clearWorkshopRagLogs();
    clearUnifiedRagLogs();
    setRagLogs([]);
    setUnifiedRagLogs([]);
    setLastWorkshopRagResult(null);
    setUserPoseOverride('');
    setUserBgOverride('');
    setUserVisualExtra('');
    setComposedImagePrompt('');
    setLastVisualComposition(null);
    setLastGlobalRagSync(null);
    setRagEnabled(true);
    saveWorkshopGlobalRagEnabled(true);
    setErrorMsg(null);
    setNotice('공방 RAG 로그와 이미지 오버라이드 옵션을 초기화했습니다.');
  };

  const handleCancelWorkshopImage = () => {
    workshopImgAbortRef.current?.abort();
  };

  const handleGenerateWorkshopImage = async () => {
    if (!activeChar || generatingWorkshopImg) return;

    let rawPrompt = composedImagePrompt.trim();
    if (!rawPrompt || !lastVisualComposition) {
      const composed = handleComposeWorkshopPrompt();
      if (!rawPrompt) {
        rawPrompt = composed?.prompt.trim() || '';
      }
    }
    if (!rawPrompt) {
      setErrorMsg('이미지 프롬프트가 비어 있습니다. 고정 외형이나 추가 키워드를 입력해 주세요.');
      return;
    }

    const finalPrompt = combineImagePrompt(settings.imgPromptPrefix || '', rawPrompt);
    const activeToolLabel = isPcServerImage(settings)
      ? 'PC 서버'
      : WORKSHOP_BACKEND_LABELS[settings.imageBackend] || settings.imageBackend;

    const controller = new AbortController();
    workshopImgAbortRef.current = controller;
    setGeneratingWorkshopImg(true);
    setWorkshopImgProgress(null);
    setWorkshopImgStatus(`${activeToolLabel}로 캐릭터 이미지 생성 중...`);
    setErrorMsg(null);
    setNotice(null);

    try {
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
            onProgress: (prog) => {
              if (controller.signal.aborted) return;
              setWorkshopImgProgress((prev) => ({
                ...prev,
                ...prog,
                previewDataUrl: prog.previewDataUrl || prev?.previewDataUrl,
                accelerator: prog.accelerator || prev?.accelerator,
              }));
              if (prog.phase) {
                setWorkshopImgStatus(prog.phase);
              }
            },
          }),
        {
          onStatus: (msg) => {
            if (controller.signal.aborted) return;
            setWorkshopImgStatus(`${activeToolLabel} · ${msg}`);
          },
          signal: controller.signal,
        }
      );

      if (controller.signal.aborted) {
        revokePcServerObjectUrl(res.dataUrl);
        return;
      }

      const dims = await probeImageDimensions(res.dataUrl);
      if (controller.signal.aborted) {
        revokePcServerObjectUrl(res.dataUrl);
        return;
      }

      const resolvedSource =
        res.backend === 'comfyui' || res.backend === 'forge' || res.backend === 'sd'
          ? ('webui' as const)
          : ('chat' as const);

      const item: GeneratedImageItem = {
        id: `workshop-img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        dataUrl: res.dataUrl,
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
        source: resolvedSource,
        createdAt: new Date().toISOString(),
      };

      await saveGalleryImageToIdb(item, { force: true });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('kora:gallery-updated', { detail: { addedCount: 1 } })
        );
      }
      setWorkshopImgPreview(res.dataUrl);
      setNotice(`캐릭터 이미지를 생성해 통합 갤러리에 저장했습니다 (Seed: ${res.seed}).`);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setNotice('캐릭터 이미지 생성을 중단했습니다.');
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : '캐릭터 이미지 생성에 실패했습니다.'
        );
      }
    } finally {
      if (workshopImgAbortRef.current === controller) {
        workshopImgAbortRef.current = null;
      }
      setGeneratingWorkshopImg(false);
      setWorkshopImgStatus(null);
      setWorkshopImgProgress(null);
    }
  };

  if (!activeChar) {
    return (
      <div className="kora-studio-canvas flex-1 flex flex-col items-center justify-center p-6 gap-3">
        <p className="text-sm text-slate-600 dark:text-slate-300">등록된 캐릭터가 없습니다.</p>
        <button
          type="button"
          onClick={handleCreateNewChar}
          className="kora-btn-primary min-h-[44px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5"
        >
          <UserPlus className="w-4 h-4" />
          새 캐릭터 만들기
        </button>
      </div>
    );
  }

  return (
    <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      {/* No restrictive accept attribute on custom Risu extensions (.risup/.charx/.risum) so Android Files picker never greys them out */}
      <input
        ref={cardImportRef}
        type="file"
        onChange={(e) => void handleImportCardFile(e)}
        className="hidden"
      />
      <input
        ref={avatarInputRef}
        type="file"
        accept="image/*"
        onChange={handleAvatarUpload}
        className="hidden"
      />
      <input
        ref={assetInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleAssetUpload}
        className="hidden"
      />
      <input
        ref={loreImportRef}
        type="file"
        onChange={(e) => void handleImportLorebookFile(e)}
        className="hidden"
      />
      <input
        ref={presetImportRef}
        type="file"
        onChange={(e) => void handleImportPresetFile(e)}
        className="hidden"
      />
      <input
        ref={charComfyInputRef}
        type="file"
        accept=".json,application/json"
        onChange={(e) => void handleCharComfyUpload(e)}
        className="hidden"
      />

      <div className="max-w-6xl xl:max-w-[1320px] mx-auto px-3 sm:px-6 lg:px-8 pt-3 pb-[max(5rem,var(--safe-bottom))] space-y-4">
        {/* Compact Top Context Bar */}
        <section className="rona-glass-card rounded-2xl p-3 space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <select
              value={activeChar.id}
              onChange={(e) => onSelectChar(e.target.value)}
              aria-label="편집할 캐릭터 선택"
              className="kora-input w-full sm:flex-1 sm:min-w-[150px] min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-xl text-sm font-semibold text-[var(--kora-text)]"
            >
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · 로어북 {c.lorebook.length}
                </option>
              ))}
            </select>

            <div className={`grid ${onOpenQuickModelRouting ? 'grid-cols-2 sm:flex' : 'grid-cols-3 sm:flex'} items-center gap-1.5 w-full sm:w-auto shrink-0`}>
              {onOpenQuickModelRouting && (
                <button
                  type="button"
                  onClick={onOpenQuickModelRouting}
                  className="kora-btn-glass kora-press min-h-[44px] w-full sm:w-auto px-2.5 sm:px-3 rounded-xl text-xs font-semibold text-[var(--kora-text)] flex items-center justify-center gap-1 whitespace-nowrap min-w-0 overflow-hidden"
                  title="모델 · 기능 빠른 전환"
                >
                  <Sliders className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                  <span className="truncate">모델 · 기능</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCreateNewChar}
                className="kora-btn-glass min-h-[44px] w-full sm:w-auto px-2.5 sm:px-3 rounded-xl text-xs font-semibold text-[var(--kora-text)] flex items-center justify-center gap-1 whitespace-nowrap min-w-0 overflow-hidden"
              >
                <UserPlus className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                <span className="truncate">새 캐릭터</span>
              </button>

              <button
                type="button"
                onClick={() => setManageMenuOpen(true)}
                className="kora-btn-glass min-h-[44px] w-full sm:w-auto px-2.5 sm:px-3 rounded-xl text-xs font-semibold text-[var(--kora-text)] flex items-center justify-center gap-1 whitespace-nowrap min-w-0 overflow-hidden"
                title="가져오기 · 내보내기 · 번역 · 프리셋 · RAG 관리"
              >
                <MoreVertical className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">관리</span>
              </button>

              <button
                type="button"
                onClick={onOpenChat}
                className="kora-btn-primary min-h-[44px] w-full sm:w-auto px-2.5 sm:px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0 overflow-hidden"
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">채팅 열기</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[12px] text-slate-500 dark:text-[#9AA0A6] truncate">
                {activeChar.worldviewId
                  ? `연결된 세계관: ${worldviews.find((w) => w.id === activeChar.worldviewId)?.name || '알 수 없음'}`
                  : '연결된 공유 세계관 없음'}
              </span>
            </div>
            <RagContextBadge
              result={lastWorkshopRagResult}
              ragEnabled={ragEnabled}
              label="통합 RAG"
              compact
              onToggleRag={handleToggleGlobalRag}
              onOpenLogs={() => {
                setManageMenuOpen(true);
                setRagDebugOpen(true);
              }}
            />
          </div>
        </section>

        {/* Liquid Glass Segmented Tab Strip */}
        <div className="rona-glass-card p-1 rounded-2xl grid grid-cols-4 gap-1 w-full">
          {(
            [
              { id: 'copilot', label: 'AI 상담', icon: Sparkles },
              { id: 'character', label: '캐릭터', icon: Wand2 },
              {
                id: 'lorebook',
                label: `로어북 (${activeChar.lorebook.length})`,
                icon: BookOpen,
              },
              {
                id: 'worldview',
                label: `세계관 (${worldviews.length})`,
                icon: Globe2,
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const selected = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative h-9 px-1.5 sm:px-3 rounded-xl text-xs font-semibold flex items-center justify-center whitespace-nowrap transition-colors ${
                  selected
                    ? 'text-[var(--kora-accent-text)]'
                    : 'text-slate-500 dark:text-[#9AA0A6] hover:text-slate-800 dark:hover:text-[#E3E3E3]'
                }`}
              >
                {selected && (
                  <motion.span
                    layoutId="workshop-tab-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="kora-glass-pill absolute inset-0 rounded-xl z-0"
                  />
                )}
                <span className="relative z-10 inline-flex items-center justify-center gap-1 sm:gap-1.5 min-w-0">
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
              </button>
            );
          })}
        </div>

        {/* TAB 0: Conversational AI Workshop Copilot */}
        {tab === 'copilot' && (
          <WorkshopCopilotTab
            characters={characters}
            activeChar={activeChar}
            worldviews={worldviews}
            activeWorldview={activeWorldview}
            ltmMemories={ltmMemories}
            settings={settings}
            activePreset={activePreset ?? null}
            usePresetForAi={usePresetForAi}
            models={models}
            ragEnabled={ragEnabled}
            hasLlmReady={hasLlmReady}
            activeModelSummary={activeModelSummary}
            onApplyFullProposal={applyCopilotFullProposal}
            onApplyCharacterPatch={(prop, modeOverride) =>
              applyCopilotCharacterPatch(prop, modeOverride)
            }
            onApplyWorldviewPatch={(prop) => applyCopilotWorldviewPatch(prop)}
            onApplyLoreProposal={applyCopilotLoreProposal}
            onNotify={(msg) => {
              setErrorMsg(null);
              setNotice(msg);
            }}
            onError={(msg) => {
              setNotice(null);
              setErrorMsg(msg);
            }}
            onOpenModels={onOpenModels}
            onOpenSettings={onOpenSettings}
          />
        )}

        {/* TAB 1: Direct Character Editing + Top Whole-Card AI Bar + Per-Field AI Edit & Regenerate */}
        {tab === 'character' && (
          <div className="space-y-4">
            {/* TOP AI COMMAND BAR: Request Input + Whole-Card Generate / Edit / Regenerate */}
            <section className="kora-surface rounded-2xl !border-[#3B9EFF]/35 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400" />
                    AI 도우미
                  </h2>
                  <p className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
                    입력한 요청이 전체 생성과 항목별 수정에 함께 반영됩니다.
                  </p>
                </div>
              </div>

              <div className="relative">
                <textarea
                  rows={2}
                  value={aiRequest}
                  onChange={(e) => setAiRequest(e.target.value)}
                  placeholder="예: 말투를 더 차분하고 신중하게 다듬어 줘 / 배경 설정을 현대 도시의 기록관으로 변경 / 첫 메시지를 빗소리 들리는 실내 장면으로 바꿔 줘..."
                  className="kora-input w-full rounded-xl p-3 pr-14 text-xs sm:text-sm text-slate-900 dark:text-white leading-relaxed"
                />
                {aiRequest.trim() && (
                  <button
                    type="button"
                    onClick={() => setAiRequest('')}
                    className="absolute top-2 right-2 px-2 py-1 rounded-md text-[12px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    지우기
                  </button>
                )}
              </div>
              <MlKitTextAssistBar
                value={aiRequest}
                onChange={setAiRequest}
                settings={settings}
                models={models}
                actions={['stt', 'proofread', 'rewrite', 'summarize']}
                summarizeInputType="article"
                compact
                disabled={Boolean(aiBusyKey)}
                onNotice={(m) => setNotice(m)}
              />

              <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                <button
                  type="button"
                  disabled={Boolean(aiBusyKey)}
                  onClick={() => void handleAiWholeCard('generate')}
                  className="kora-btn-primary h-10 w-full min-w-0 px-1.5 sm:px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 sm:gap-1.5 disabled:opacity-45 whitespace-nowrap overflow-hidden"
                >
                  <Sparkles
                    className={`w-3.5 h-3.5 shrink-0 ${aiBusyKey === 'whole-generate' ? 'animate-spin' : ''}`}
                  />
                  <span className="truncate">전체 생성</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(aiBusyKey)}
                  onClick={() => void handleAiWholeCard('edit')}
                  className="h-10 w-full min-w-0 px-1.5 sm:px-2.5 rounded-xl border border-[#3B9EFF]/55 bg-[#3B9EFF]/14 hover:bg-[#3B9EFF]/24 text-[#1A7FE8] dark:text-[#7CC4FF] text-xs font-semibold flex items-center justify-center gap-1 sm:gap-1.5 disabled:opacity-45 whitespace-nowrap overflow-hidden transition-colors"
                >
                  <Wand2
                    className={`w-3.5 h-3.5 shrink-0 ${aiBusyKey === 'whole-edit' ? 'animate-spin' : ''}`}
                  />
                  <span className="truncate">전체 수정</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(aiBusyKey)}
                  onClick={() => void handleAiWholeCard('regenerate')}
                  className="kora-btn-glass h-10 w-full min-w-0 px-1.5 sm:px-2.5 rounded-xl text-slate-800 dark:text-slate-100 hover:text-[#3B9EFF] text-xs font-semibold flex items-center justify-center gap-1 sm:gap-1.5 disabled:opacity-45 whitespace-nowrap overflow-hidden transition-colors"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 shrink-0 ${aiBusyKey === 'whole-regenerate' ? 'animate-spin' : ''}`}
                  />
                  <span className="truncate">전체 재생성</span>
                </button>
              </div>
            </section>

            {/* Avatar + Basic Metadata */}
            <section className="kora-surface rounded-2xl p-4 space-y-4">
              <div className="flex flex-col sm:flex-row gap-4">
                {/* Avatar Picker */}
                <div className="flex sm:flex-col items-center gap-3 shrink-0 sm:w-52 md:w-56 min-w-0">
                  <button
                    type="button"
                    onClick={() => setGalleryPickerMode('avatar')}
                    className="kora-glass-tile w-24 h-24 sm:w-32 sm:h-32 rounded-2xl overflow-hidden flex items-center justify-center hover:border-[#3B9EFF]/60 transition-colors shrink-0"
                    title="통합 갤러리에서 아바타 선택"
                  >
                    {activeChar.avatar ? (
                      <img
                        src={activeChar.avatar}
                        alt={activeChar.name}
                        style={getAvatarImageStyle(activeChar.avatarPosition)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-1 text-slate-400">
                        <ImageIcon className="w-6 h-6" />
                        <span className="text-[12px]">이미지</span>
                      </div>
                    )}
                  </button>
                  <div className="flex flex-col gap-2 flex-1 sm:flex-none w-full min-w-0">
                    <button
                      type="button"
                      onClick={() => setGalleryPickerMode('avatar')}
                      className="w-full min-w-0 overflow-hidden min-h-[42px] px-3 rounded-xl border border-[#3B9EFF]/45 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] hover:bg-[#3B9EFF]/20 text-[12px] font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <Images className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">RONA 갤러리에서 선택</span>
                    </button>
                    <div className={`grid ${activeChar.avatar ? 'grid-cols-2' : 'grid-cols-1'} gap-2 w-full min-w-0`}>
                      <button
                        type="button"
                        onClick={() => avatarInputRef.current?.click()}
                        className="kora-btn-glass w-full min-w-0 overflow-hidden min-h-[42px] px-2.5 rounded-xl text-[12px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap"
                      >
                        <Upload className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">기기 파일</span>
                      </button>
                      {activeChar.avatar && (
                        <button
                          type="button"
                          onClick={() =>
                            updateCharField({ avatar: '', avatarPosition: undefined })
                          }
                          className="kora-btn-glass w-full min-w-0 overflow-hidden min-h-[42px] px-2.5 rounded-xl text-[12px] text-slate-500 hover:text-rose-500 flex items-center justify-center whitespace-nowrap"
                        >
                          <span className="truncate">제거</span>
                        </button>
                      )}
                    </div>
                    {activeChar.avatar && (
                      <button
                        type="button"
                        onClick={() => setAvatarPosModalOpen(true)}
                        className="kora-btn-glass w-full min-w-0 overflow-hidden min-h-[42px] px-3 rounded-xl text-[12px] font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap"
                      >
                        <Sliders className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                        <span className="truncate">위치 조정</span>
                      </button>
                    )}
                    {activeChar.avatar && (
                      <div className="w-full min-w-0 overflow-hidden">
                        <MlKitImageDescribeButton
                          imageDataUrl={activeChar.avatar}
                          settings={settings}
                          models={models}
                          compact
                          label="아바타 외형 추출"
                          onDescribed={(desc) => {
                            const prevDesc = (activeChar.description || '').trim();
                            const nextDesc = prevDesc
                              ? `${prevDesc}\n\n[외형 · 의상 묘사]\n${desc}`
                              : `[외형 · 의상 묘사]\n${desc}`;
                            updateCharField({
                              description: nextDesc,
                              ...(activeChar.visualAppearance?.trim()
                                ? {}
                                : { visualAppearance: desc }),
                            });
                            setNotice('아바타 이미지에서 온디바이스 외형 묘사를 추출해 설정에 반영했습니다.');
                          }}
                          onNotice={(m) => setErrorMsg(m)}
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Basic Fields — each text input has AI 수정 & 재생성 */}
                <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        캐릭터 이름
                      </label>
                      {renderFieldAiButtons('name', true)}
                    </div>
                    <input
                      type="text"
                      value={activeChar.name}
                      onChange={(e) => updateCharField({ name: e.target.value })}
                      className="kora-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        한 줄 소개
                      </label>
                      {renderFieldAiButtons('subtitle', true)}
                    </div>
                    <input
                      type="text"
                      value={activeChar.subtitle}
                      onChange={(e) => updateCharField({ subtitle: e.target.value })}
                      placeholder="예: 오래된 기록관의 차분한 안내자"
                      className="kora-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      응답 언어
                    </label>
                    <select
                      aria-label="응답 언어"
                      value={String(activeChar.responseLang) === '원문 유지' ? '자동 (원문 유지)' : activeChar.responseLang}
                      onChange={(e) =>
                        updateCharField({
                          responseLang: e.target.value as CharacterCard['responseLang'],
                        })
                      }
                      className="kora-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                    >
                      <option value="한국어">한국어</option>
                      <option value="English">English</option>
                      <option value="日本語">日本語</option>
                      <option value="简体中文">简体中文</option>
                      <option value="Français">Français</option>
                      <option value="자동 (원문 유지)">원문 유지</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        태그 · 쉼표 구분
                      </label>
                      {renderFieldAiButtons('tags', true)}
                    </div>
                    <CommaTokenInput
                      values={activeChar.tags}
                      onCommit={(tags) => updateCharField({ tags })}
                      placeholder="일상, 미스터리, 한국어"
                      className="kora-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* Character <-> Shared Worldview Link */}
            <section className="kora-surface rounded-3xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Globe2 className="w-4 h-4 text-teal-400 shrink-0" />
                  <div className="min-w-0">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-[#E3E3E3]">
                      연결된 공유 세계관
                    </h3>
                    <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6]">
                      연결된 세계관의 개요와 공유 로어북이 1:1 채팅 및 공방 RAG에 자동 연동됩니다.
                    </p>
                  </div>
                </div>
                {activeChar.worldviewId && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectWorldview(activeChar.worldviewId!);
                        setTab('worldview');
                      }}
                      className="kora-btn-tonal h-8 px-3 rounded-full text-[12px] font-semibold"
                    >
                      세계관 편집
                    </button>
                    <button
                      type="button"
                      onClick={() => updateCharField({ worldviewId: undefined })}
                      className="kora-btn-glass h-8 px-3 rounded-full text-[12px] text-slate-600 dark:text-[#C4C7C5]"
                    >
                      연결 해제
                    </button>
                  </div>
                )}
              </div>

              <select
                value={activeChar.worldviewId || ''}
                onChange={(e) =>
                  updateCharField({ worldviewId: e.target.value || undefined })
                }
                aria-label="캐릭터에 연결할 공유 세계관 선택"
                className="kora-input w-full min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-2xl text-xs font-semibold"
              >
                <option value="">연결된 공유 세계관 없음</option>
                {worldviews.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} (공유 로어북 {w.lorebook.length}개)
                  </option>
                ))}
              </select>

              {(() => {
                const linkedWv = activeChar.worldviewId
                  ? worldviews.find((w) => w.id === activeChar.worldviewId)
                  : null;
                if (!linkedWv) return null;
                return (
                  <p className="text-[12px] text-slate-600 dark:text-[#C4C7C5] bg-[var(--kora-surface-2)] rounded-2xl px-3 py-2 line-clamp-2 leading-relaxed">
                    {linkedWv.description || linkedWv.scenario || '세계관 설명이 아직 비어 있습니다.'}
                  </p>
                );
              })()}
            </section>

            {/* Editable Sections — every field has AI 수정 + 재생성 */}
            {(
              [
                {
                  key: 'personality',
                  label: '성격 · 말투 요약',
                  rows: 3,
                  placeholder: '성격 키워드, 말버릇, 태도 등을 직접 적거나 AI 수정/재생성하세요.',
                },
                {
                  key: 'description',
                  label: '캐릭터 상세 설정',
                  rows: 7,
                  placeholder: '캐릭터의 외형, 배경 스토리, 능력, 습관 등을 자유롭게 작성하세요.',
                },
                {
                  key: 'scenario',
                  label: '초기 시나리오',
                  rows: 4,
                  placeholder: '{{user}}와 {{char}}가 처음 마주치는 장소와 상황을 적어주세요.',
                },
                {
                  key: 'firstMessage',
                  label: '첫 메시지',
                  rows: 6,
                  placeholder: '채팅 시작 시 캐릭터가 먼저 출력할 지문과 대사를 입력하세요.',
                },
                {
                  key: 'mesExample',
                  label: '예시 대화',
                  rows: 4,
                  placeholder: '{{user}}: 안녕?\n{{char}}: ...무슨 일이지?',
                },
              ] as const
            ).map((sec) => (
              <section
                key={sec.key}
                className="kora-surface rounded-2xl p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    {sec.label}
                  </label>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {sec.key === 'firstMessage' && onSyncFirstMessage && (
                      <button
                        type="button"
                        onClick={() => {
                          onSyncFirstMessage(activeChar.id, activeChar.firstMessage);
                          setNotice('수정된 첫 메시지를 현재 1:1 채팅 첫 인사에 반영했습니다.');
                        }}
                        className="kora-btn-glass h-7 px-2.5 rounded-lg text-[12px] font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] flex items-center justify-center gap-1 whitespace-nowrap"
                        title="현재 활성 채팅방의 첫 인사말(0번 메시지)로 즉시 동기화"
                      >
                        <MessageSquare className="w-3 h-3 shrink-0" />
                        현재 채팅에 반영
                      </button>
                    )}
                    {renderFieldAiButtons(sec.key)}
                  </div>
                </div>
                <textarea
                  rows={sec.rows}
                  value={activeChar[sec.key] || ''}
                  onChange={(e) => updateCharField({ [sec.key]: e.target.value })}
                  placeholder={sec.placeholder}
                  className="kora-input w-full rounded-xl p-3 text-sm text-slate-900 dark:text-slate-100 leading-relaxed"
                />
                <MlKitTextAssistBar
                  value={activeChar[sec.key] || ''}
                  onChange={(next) => updateCharField({ [sec.key]: next })}
                  settings={settings}
                  models={models}
                  actions={['stt', 'proofread', 'rewrite', 'summarize']}
                  summarizeInputType="article"
                  compact
                  onNotice={(m) => setNotice(m)}
                />
              </section>
            ))}

            {/* 캐릭터 한국어 음성 · ElevenLabs 보이스 복제 */}
            <CharacterVoiceBankPanel
              character={activeChar}
              settings={settings}
              onUpdateVoiceProfile={(voiceProfile) => updateCharField({ voiceProfile })}
              onUpdateEmotionVoiceSamples={(emotionVoiceSamples) =>
                updateCharField({ emotionVoiceSamples })
              }
              onNotice={setNotice}
            />

            {/* 캐릭터 전용 참고 문서 지식베이스 */}
            <KnowledgeDocumentPanel
              scope="character"
              targetId={activeChar.id}
              targetLabel={activeChar.name}
              settings={settings}
              onNotice={setNotice}
            />

            {/* Alternate Greetings — each item has AI 수정 + 재생성 */}
            <section className="kora-surface rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  대체 첫 메시지 ({activeChar.alternateGreetings.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    updateCharField({
                      alternateGreetings: [...activeChar.alternateGreetings, ''],
                    })
                  }
                  className="kora-btn-glass min-h-[34px] px-2.5 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 text-[#3B9EFF]" />
                  인사말 추가
                </button>
              </div>
              {activeChar.alternateGreetings.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  다른 시작 상황을 추가하면 채팅 시작 시 좌우로 스와이프해 선택할 수 있습니다.
                </p>
              ) : (
                <div className="space-y-3">
                  {activeChar.alternateGreetings.map((greet, idx) => (
                    <div key={idx} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-[12px] font-medium text-slate-500">
                          대체 인사말 #{idx + 1}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={Boolean(aiBusyKey)}
                            onClick={() => void handleAiAltGreetingAction(idx, 'edit')}
                            className="min-h-[28px] px-2 rounded-lg border border-[#3B9EFF]/45 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] text-[12px] font-semibold flex items-center justify-center gap-1 disabled:opacity-45 whitespace-nowrap"
                          >
                            <Wand2
                              className={`w-3 h-3 ${aiBusyKey === `alt-${idx}-edit` ? 'animate-spin' : ''}`}
                            />
                            AI 수정
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(aiBusyKey)}
                            onClick={() => void handleAiAltGreetingAction(idx, 'regenerate')}
                            className="kora-btn-glass min-h-[28px] px-2 rounded-lg text-slate-700 dark:text-slate-200 text-[12px] font-medium flex items-center justify-center gap-1 disabled:opacity-45 whitespace-nowrap"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${aiBusyKey === `alt-${idx}-regenerate` ? 'animate-spin' : ''}`}
                            />
                            재생성
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateCharField({
                                alternateGreetings: activeChar.alternateGreetings.filter(
                                  (_, i) => i !== idx
                                ),
                              })
                            }
                            className="min-h-[28px] px-2 rounded-lg text-[12px] text-rose-500 hover:bg-rose-500/10"
                          >
                            삭제
                          </button>
                        </div>
                      </div>
                      <textarea
                        rows={3}
                        value={greet}
                        onChange={(e) => {
                          const next = [...activeChar.alternateGreetings];
                          next[idx] = e.target.value;
                          updateCharField({ alternateGreetings: next });
                        }}
                        className="kora-input w-full rounded-xl p-3 text-sm text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Fixed Visual Appearance & Manual Outfit Switcher (Image-Gen Only, Excluded from Chat) */}
            <section className="kora-surface rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Shirt className="w-4 h-4 text-pink-500" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    이미지 전용 외형 · 의상 목록
                  </h3>
                </div>
                <span className="text-[12px] font-medium px-2 py-0.5 rounded-full bg-pink-500/10 text-pink-700 dark:text-pink-300 border border-pink-500/20">
                  대화 프롬프트 제외
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                아래 외형과 의상은 채팅 LLM 컨텍스트에 포함되지 않고, 채팅 중 [장면 생성] 시 이미지 프롬프트에만 반영됩니다.
              </p>

              {onOpenAssetStudio && (
                <button
                  type="button"
                  data-testid="workshop-asset-studio-shortcut"
                  onClick={onOpenAssetStudio}
                  className="kora-glass-tile kora-press w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-left border border-fuchsia-500/25 hover:border-fuchsia-500/45 transition-colors"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Palette className="w-4 h-4 text-fuchsia-500 shrink-0" />
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                      에셋 스튜디오에서 표정 번들 만들기
                    </span>
                    {Object.keys(activeChar.expressionImages || {}).length > 0 && (
                      <span className="text-[12px] font-mono px-1.5 py-0.5 rounded-full bg-fuchsia-500/12 text-fuchsia-600 dark:text-fuchsia-300 shrink-0">
                        {Object.keys(activeChar.expressionImages || {}).length}컷
                      </span>
                    )}
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  고정 외형 (머리색 · 눈동자 · 체형 · 인상)
                </label>
                <textarea
                  value={activeChar.visualAppearance || ''}
                  onFocus={(e) => handleTagFocus('appearance', e.currentTarget)}
                  onBlur={() => handleTagBlur('appearance')}
                  onClick={(e) => syncTagCursor(e.currentTarget)}
                  onKeyUp={(e) => syncTagCursor(e.currentTarget)}
                  onSelect={(e) => syncTagCursor(e.currentTarget)}
                  onChange={(e) => {
                    syncTagCursor(e.currentTarget);
                    updateCharField({ visualAppearance: e.target.value });
                  }}
                  rows={3}
                  placeholder="예: silver long hair, crimson eyes, slender build, calm expression (영문/태그 권장)"
                  className="kora-input w-full rounded-xl p-3 text-sm text-slate-900 dark:text-slate-100"
                />
                <PromptTagAutocompleteDropdown
                  value={activeChar.visualAppearance || ''}
                  onChange={(next) => updateCharField({ visualAppearance: next })}
                  active={tagFocusField === 'appearance'}
                  cursorPos={tagCursorPos}
                  onCursorAdvance={setTagCursorPos}
                  onInteract={markTagDropdownInteraction}
                  onClose={() => setTagFocusField(null)}
                />
              </div>

              <div className="pt-1 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    의상 목록 ({(activeChar.visualOutfits || []).length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const prev = activeChar.visualOutfits || [];
                      const nextId = `outfit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                      const next = [
                        ...prev,
                        { id: nextId, name: `의상 ${prev.length + 1}`, prompt: '' },
                      ];
                      updateCharField({
                        visualOutfits: next,
                        activeOutfitId:
                          activeChar.activeOutfitId && activeChar.activeOutfitId !== '__none__'
                            ? activeChar.activeOutfitId
                            : nextId,
                      });
                    }}
                    className="kora-btn px-3 py-1.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1 text-slate-800 dark:text-slate-100"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>의상 추가</span>
                  </button>
                </div>

                {(activeChar.visualOutfits || []).length === 0 ? (
                  <p className="text-xs text-slate-400 dark:text-slate-500 py-2">
                    등록된 의상이 없습니다. 의상을 추가하면 채팅 중 이미지 생성 시 원하는 의상으로 수동 전환할 수 있습니다.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {(activeChar.visualOutfits || []).map((outfit, idx) => {
                      const resolvedActiveId =
                        activeChar.activeOutfitId === '__none__'
                          ? '__none__'
                          : activeChar.activeOutfitId || activeChar.visualOutfits?.[0]?.id || '';
                      const isSelected = resolvedActiveId === outfit.id;
                      return (
                        <div
                          key={outfit.id}
                          className={`rounded-xl p-3 border space-y-2 transition-colors ${
                            isSelected
                              ? 'border-pink-500/40 bg-pink-500/5'
                              : 'border-slate-300/60 dark:border-white/10 bg-white/40 dark:bg-white/[0.02]'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => updateCharField({ activeOutfitId: outfit.id })}
                              className={`shrink-0 px-2.5 py-1 rounded-lg text-[12px] font-semibold transition-colors ${
                                isSelected
                                  ? 'bg-pink-500 text-white'
                                  : 'bg-slate-200/70 dark:bg-white/10 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {isSelected ? '현재 착용' : '착용 선택'}
                            </button>
                            <input
                              type="text"
                              value={outfit.name}
                              onChange={(e) => {
                                const next = [...(activeChar.visualOutfits || [])];
                                next[idx] = { ...outfit, name: e.target.value };
                                updateCharField({ visualOutfits: next });
                              }}
                              placeholder="의상 이름 (예: 교복, 드레스)"
                              className="kora-input flex-1 min-w-0 min-h-[44px] px-3 py-[11px] leading-[20px] rounded-lg text-xs text-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const next = (activeChar.visualOutfits || []).filter(
                                  (o) => o.id !== outfit.id
                                );
                                updateCharField({
                                  visualOutfits: next,
                                  activeOutfitId:
                                    activeChar.activeOutfitId === outfit.id
                                      ? next[0]?.id || ''
                                      : activeChar.activeOutfitId,
                                });
                              }}
                              className="shrink-0 p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10"
                              aria-label="의상 삭제"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <textarea
                            value={outfit.prompt}
                            onFocus={(e) => handleTagFocus(`outfit-${outfit.id}`, e.currentTarget)}
                            onBlur={() => handleTagBlur(`outfit-${outfit.id}`)}
                            onClick={(e) => syncTagCursor(e.currentTarget)}
                            onKeyUp={(e) => syncTagCursor(e.currentTarget)}
                            onSelect={(e) => syncTagCursor(e.currentTarget)}
                            onChange={(e) => {
                              syncTagCursor(e.currentTarget);
                              const next = [...(activeChar.visualOutfits || [])];
                              next[idx] = { ...outfit, prompt: e.target.value };
                              updateCharField({ visualOutfits: next });
                            }}
                            rows={2}
                            placeholder="의상 프롬프트 / 태그 (예: navy blazer, pleated skirt, white ribbon)"
                            className="kora-input w-full rounded-xl p-2.5 text-xs text-slate-900 dark:text-slate-100"
                          />
                          <PromptTagAutocompleteDropdown
                            value={outfit.prompt}
                            onChange={(nextPrompt) => {
                              const next = [...(activeChar.visualOutfits || [])];
                              next[idx] = { ...outfit, prompt: nextPrompt };
                              updateCharField({ visualOutfits: next });
                            }}
                            active={tagFocusField === `outfit-${outfit.id}`}
                            cursorPos={tagCursorPos}
                            onCursorAdvance={setTagCursorPos}
                            onInteract={markTagDropdownInteraction}
                            onClose={() => setTagFocusField(null)}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Per-Character ComfyUI Workflow (.json) */}
              <div className="kora-glass-tile rounded-2xl p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Sliders className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      캐릭터 전용 ComfyUI 워크플로우 (.json)
                    </span>
                  </div>
                  <span
                    className={`text-[12px] font-semibold px-2 py-0.5 rounded-full border ${
                      activeChar.comfyWorkflowJson?.trim()
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                        : 'bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-300/40 dark:border-white/10'
                    }`}
                  >
                    {activeChar.comfyWorkflowJson?.trim()
                      ? '우선 적용 중'
                      : '미등록 · 글로벌 폴백'}
                  </span>
                </div>

                <p className="text-[12px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  ComfyUI로 이미지를 생성할 때 글로벌 워크플로우보다 이 캐릭터의 API JSON을
                  최우선으로 실행합니다. (Negative 노드는 원본 그대로 보호)
                </p>

                {activeChar.comfyWorkflowJson?.trim() ? (
                  <div className="space-y-2.5">
                    <div className="rounded-xl bg-black/5 dark:bg-black/25 border border-slate-200/60 dark:border-white/[0.08] px-3 py-2 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {activeChar.comfyWorkflowName || 'workflow-api.json'}
                        </span>
                        <span className="text-[12px] font-medium px-1.5 py-0.5 rounded bg-sky-500/12 text-sky-700 dark:text-sky-300">
                          부정(Negative) 보호됨
                        </span>
                      </div>
                      {charComfySummary?.ok && charComfySummary.summary && (
                        <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400 truncate">
                          {charComfySummary.summary}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <span className="text-[12px] font-semibold text-slate-600 dark:text-slate-300 block">
                        Positive 프롬프트 주입 방식
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateCharField({ comfyPromptMode: 'append' })}
                          className={`min-h-[36px] px-2.5 rounded-xl text-[12px] font-semibold transition-colors ${
                            (activeChar.comfyPromptMode || 'append') === 'append'
                              ? 'kora-glass-pill border border-[#3B9EFF]/55 bg-[#3B9EFF]/14 text-[#1A7FE8] dark:text-[#7CC4FF]'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          원본 유지 + 이어붙이기
                        </button>
                        <button
                          type="button"
                          onClick={() => updateCharField({ comfyPromptMode: 'replace' })}
                          className={`min-h-[36px] px-2.5 rounded-xl text-[12px] font-semibold transition-colors ${
                            activeChar.comfyPromptMode === 'replace'
                              ? 'kora-glass-pill border border-[#3B9EFF]/55 bg-[#3B9EFF]/14 text-[#1A7FE8] dark:text-[#7CC4FF]'
                              : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          RONA 프롬프트로 덮어쓰기
                        </button>
                      </div>
                    </div>

                    <CharComfyWorkflowEditor
                      workflowJson={activeChar.comfyWorkflowJson}
                      overrides={activeChar.comfyWorkflowOverrides}
                      settings={settings}
                      onChangeOverrides={(next) =>
                        updateCharField({ comfyWorkflowOverrides: next })
                      }
                      onNotice={setNotice}
                    />

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => charComfyInputRef.current?.click()}
                        className="kora-btn-glass flex-1 min-h-[38px] px-3 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-1.5"
                      >
                        <Upload className="w-3.5 h-3.5 text-[#3B9EFF]" />
                        워크플로우 교체
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCharComfyError(null);
                          updateCharField({
                            comfyWorkflowJson: undefined,
                            comfyWorkflowName: undefined,
                            comfyPromptMode: undefined,
                            comfyWorkflowOverrides: undefined,
                          });
                          setNotice('캐릭터 전용 ComfyUI 워크플로우를 제거했습니다.');
                        }}
                        className="min-h-[38px] px-3 rounded-xl border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 text-xs font-semibold flex items-center justify-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        제거
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => charComfyInputRef.current?.click()}
                    className="kora-btn-glass w-full min-h-[40px] px-3 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#3B9EFF]" />
                    ComfyUI API JSON 불러오기
                  </button>
                )}

                {charComfyError && (
                  <div className="rounded-xl border border-rose-500/40 bg-rose-500/12 px-3 py-2 text-[12px] text-rose-600 dark:text-rose-300">
                    {charComfyError}
                  </div>
                )}
              </div>

              {/* RAG Visual Prompt & Character Sheet Generation (known_char + custom_rag) */}
              <div className="pt-3 border-t border-slate-200/70 dark:border-white/[0.08] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Sparkles className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      RAG 이미지 프롬프트 · 캐릭터 시트 생성
                    </span>
                  </div>
                  <span className="text-[12px] font-medium px-2 py-0.5 rounded-md bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] border border-[#3B9EFF]/25">
                    {isPcServerImage(settings) ? 'PC 서버' : WORKSHOP_BACKEND_LABELS[settings.imageBackend] || settings.imageBackend}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-end">
                  <div className="space-y-1">
                    <span className="text-[12px] font-medium text-slate-500 dark:text-slate-400 block">
                      외형 · RAG 반영 (상단 전역 RAG 연동)
                    </span>
                    <div
                      className={`h-8 px-2.5 rounded-lg border text-[12px] font-semibold flex items-center gap-1.5 truncate ${
                        ragEnabled
                          ? 'bg-[#3B9EFF]/12 border-[#3B9EFF]/30 text-[#1A7FE8] dark:text-[#7CC4FF]'
                          : 'border-slate-300/60 dark:border-white/10 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <Database className="w-3 h-3 shrink-0" />
                      <span className="truncate">
                        {ragEnabled
                          ? '전역 RAG ON · Base 우선 + 미등록/커스텀 자동 보강'
                          : '전역 RAG OFF · 고정 외형(Base)만 사용'}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[12px] font-medium text-slate-500 dark:text-slate-400 block">
                      구도 · 시트 프리셋
                    </span>
                    <div className="grid grid-cols-4 gap-1">
                      {(
                        [
                          { id: 'portrait', label: '포트레이트' },
                          { id: 'sheet', label: '캐릭터 시트' },
                          { id: 'full_body', label: '전신' },
                          { id: 'scene', label: '자유 장면' },
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setSheetPreset(p.id)}
                          className={`h-8 px-1.5 rounded-lg text-[12px] font-medium border transition-colors truncate ${
                            sheetPreset === p.id
                              ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-transparent'
                              : 'border-slate-300/60 dark:border-white/10 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={userPoseOverride}
                    onChange={(e) => setUserPoseOverride(e.target.value)}
                    placeholder="포즈 · 표정 (최우선, 예: dynamic action pose)"
                    className="kora-input min-h-[44px] px-3 py-[11px] leading-[20px] rounded-lg text-xs text-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    value={userBgOverride}
                    onChange={(e) => setUserBgOverride(e.target.value)}
                    placeholder="배경 · 장소 (최우선, 예: rocky canyon)"
                    className="kora-input min-h-[44px] px-3 py-[11px] leading-[20px] rounded-lg text-xs text-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    value={userVisualExtra}
                    onChange={(e) => setUserVisualExtra(e.target.value)}
                    placeholder="추가 키워드 / RAG 쿼리 (예: 야간 조명, 외투)"
                    className="kora-input min-h-[44px] px-3 py-[11px] leading-[20px] rounded-lg text-xs text-slate-900 dark:text-white"
                  />
                </div>

                <div className={`grid ${generatingWorkshopImg ? 'grid-cols-3' : 'grid-cols-2'} gap-2`}>
                  <button
                    type="button"
                    disabled={generatingWorkshopImg}
                    onClick={() => handleComposeWorkshopPrompt()}
                    className="kora-btn-glass h-9 w-full px-2.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-1.5 whitespace-nowrap min-w-0 disabled:opacity-45"
                  >
                    <Database className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
                    <span className="truncate">RAG 프롬프트</span>
                  </button>
                  <button
                    type="button"
                    disabled={generatingWorkshopImg}
                    onClick={() => void handleGenerateWorkshopImage()}
                    className="kora-btn-primary h-9 w-full px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap min-w-0 disabled:opacity-45"
                  >
                    {generatingWorkshopImg ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">이미지 생성</span>
                  </button>
                  {generatingWorkshopImg && (
                    <button
                      type="button"
                      onClick={handleCancelWorkshopImage}
                      className="h-9 w-full px-2.5 rounded-xl border border-rose-500/40 bg-rose-500/15 text-rose-500 text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                    >
                      <Square className="w-3 h-3 fill-current shrink-0" />
                      <span className="truncate">중단</span>
                    </button>
                  )}
                </div>

                {generatingWorkshopImg && (
                  <div className="rounded-xl border border-[#3B9EFF]/35 bg-[#3B9EFF]/10 p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[12px] font-medium text-[#1A7FE8] dark:text-[#7CC4FF]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span className="truncate">{workshopImgStatus || '이미지 생성 중...'}</span>
                      </div>
                      {typeof workshopImgProgress?.percent === 'number' && (
                        <span className="font-mono tabular-nums shrink-0">
                          {Math.min(100, Math.max(0, Math.round(workshopImgProgress.percent)))}%
                        </span>
                      )}
                    </div>
                    {typeof workshopImgProgress?.percent === 'number' && (
                      <div className="w-full h-1.5 rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-[#3B9EFF] transition-all duration-200"
                          style={{
                            width: `${Math.min(100, Math.max(0, workshopImgProgress.percent))}%`,
                          }}
                        />
                      </div>
                    )}
                    {workshopImgProgress?.previewDataUrl && (
                      <div
                        className="w-full max-w-[320px] max-h-[360px] mx-auto rounded-xl overflow-hidden border border-slate-300/60 dark:border-white/15 bg-black/10 dark:bg-black/35 flex items-center justify-center"
                        style={{
                          aspectRatio: `${Math.max(256, settings.imgWidth || 832)} / ${Math.max(256, settings.imgHeight || 1216)}`,
                        }}
                      >
                        <img
                          src={workshopImgProgress.previewDataUrl}
                          alt="생성 실시간 미리보기"
                          decoding="async"
                          className="w-full h-full object-contain"
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-[12px] font-semibold text-slate-600 dark:text-slate-300">
                      조합된 이미지 생성 프롬프트 (Positive)
                    </label>
                    <ImagePromptRefineControl
                      value={composedImagePrompt}
                      onChange={setComposedImagePrompt}
                      settings={settings}
                      models={models}
                      stylePrefix={settings.imgPromptPrefix}
                      fixedAppearance={activeChar?.visualAppearance}
                      disabled={generatingWorkshopImg}
                      compact
                    />
                  </div>
                  <textarea
                    rows={3}
                    value={composedImagePrompt}
                    onFocus={(e) => handleTagFocus('composed', e.currentTarget)}
                    onBlur={() => handleTagBlur('composed')}
                    onClick={(e) => syncTagCursor(e.currentTarget)}
                    onKeyUp={(e) => syncTagCursor(e.currentTarget)}
                    onSelect={(e) => syncTagCursor(e.currentTarget)}
                    onChange={(e) => {
                      syncTagCursor(e.currentTarget);
                      setComposedImagePrompt(e.target.value);
                    }}
                    placeholder="[RAG 프롬프트 조합]을 누르거나 한글 장면 초안을 입력한 뒤 [AI 다듬기 & 영문 번역]을 눌러 보세요."
                    className="kora-input w-full rounded-xl p-2.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                  <PromptTagAutocompleteDropdown
                    value={composedImagePrompt}
                    onChange={setComposedImagePrompt}
                    active={tagFocusField === 'composed'}
                    cursorPos={tagCursorPos}
                    onCursorAdvance={setTagCursorPos}
                    onInteract={markTagDropdownInteraction}
                    onClose={() => setTagFocusField(null)}
                  />
                  {lastVisualComposition && (
                    <div className="flex flex-wrap gap-1.5 text-[12px]">
                      <span className="px-2 py-0.5 rounded-md bg-slate-900/[0.05] dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 font-mono">
                        hits={lastVisualComposition.ragResult.trace.hitCount} ({lastVisualComposition.ragResult.trace.durationMs}ms)
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-pink-500/10 text-pink-700 dark:text-pink-300">
                        Base {lastVisualComposition.slots.baseAppearance.length}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF]">
                        RAG 외형 {lastVisualComposition.slots.ragAppearance.length}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                        RAG 맥락 {lastVisualComposition.slots.ragContext.length}
                      </span>
                    </div>
                  )}
                </div>

                {workshopImgPreview && (
                  <div className="rounded-xl border border-slate-200/80 dark:border-white/[0.1] bg-black/20 p-2.5 flex flex-col sm:flex-row items-center gap-3">
                    <img
                      src={workshopImgPreview}
                      alt="생성된 캐릭터 이미지"
                      className="w-28 h-28 rounded-xl object-contain bg-black/40 shrink-0"
                    />
                    <div className="flex-1 min-w-0 space-y-2 text-center sm:text-left">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        통합 갤러리에 자동 저장되었습니다.
                      </p>
                      <div className="flex flex-wrap justify-center sm:justify-start gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            const persisted = await persistableImageDataUrlFromUrl(workshopImgPreview);
                            updateCharField({ avatar: persisted });
                            setNotice('생성한 이미지를 캐릭터 아바타로 적용했습니다.');
                          }}
                          className="h-8 px-2.5 rounded-lg bg-[#3B9EFF] text-white text-[12px] font-semibold flex items-center gap-1"
                        >
                          <Check className="w-3 h-3" />
                          아바타로 적용
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const persisted = await persistableImageDataUrlFromUrl(workshopImgPreview);
                            const meta = inferImageMetaFromDataUrl(persisted);
                            const newAsset: CharxAsset = {
                              name: `rag_${sheetPreset}_${activeChar.assets.length + 1}`,
                              type: meta.type,
                              ext: meta.ext,
                              dataUrl: persisted,
                            };
                            updateCharField({ assets: [...activeChar.assets, newAsset] });
                            setNotice('생성한 이미지를 캐릭터 에셋에 추가했습니다.');
                          }}
                          className="kora-btn-glass h-8 px-2.5 rounded-lg text-[12px] font-semibold text-slate-700 dark:text-slate-200"
                        >
                          에셋에 추가
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Synced Official Expression Assets (Shared Single Canonical Store with Asset Studio & Chat) */}
            <section
              data-testid="workshop-synced-expressions"
              className="kora-surface rounded-2xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    표정 에셋 · 자동 연동 ({Object.keys(activeChar.expressionImages || {}).length}컷)
                  </span>
                  <p className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
                    에셋 스튜디오에서 생성·업로드한 표정이 별도 수동 등록 없이 즉시 반영되며, 갤러리에서 삭제해도 유지됩니다.
                  </p>
                </div>
                {onOpenAssetStudio && (
                  <button
                    type="button"
                    onClick={() => onOpenAssetStudio()}
                    className="min-h-[36px] px-3 rounded-xl border border-fuchsia-500/35 bg-fuchsia-500/12 text-fuchsia-700 dark:text-fuchsia-300 hover:bg-fuchsia-500/20 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    에셋 스튜디오 열기
                  </button>
                )}
              </div>

              {Object.keys(activeChar.expressionImages || {}).length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  아직 등록된 표정 에셋이 없습니다. 에셋 스튜디오에서 생성하면 이 자리에 자동으로 표시됩니다.
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {Object.entries(activeChar.expressionImages || {}).map(([exprKey, expr]) => (
                    <div
                      key={exprKey}
                      className="kora-glass-tile rounded-xl overflow-hidden flex flex-col"
                    >
                      <div className="aspect-square bg-black/25 overflow-hidden">
                        <img
                          src={expr.dataUrl}
                          alt={expr.label || exprKey}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="p-2 space-y-1.5">
                        <div className="min-w-0">
                          <p className="text-[12px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {expr.label || exprKey}
                          </p>
                          <p className="text-[12px] font-mono text-slate-400 truncate">
                            {exprKey}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              updateCharField({ avatar: expr.dataUrl });
                              setNotice(`"${expr.label || exprKey}" 표정을 대표 아바타로 적용했습니다.`);
                            }}
                            className="kora-btn-glass flex-1 h-7 px-1.5 rounded-md text-[12px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center whitespace-nowrap"
                          >
                            아바타로
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const nextMap = { ...(activeChar.expressionImages || {}) };
                              delete nextMap[exprKey];
                              void deleteCharExpressionImageFromIdb(activeChar.id, exprKey);
                              updateCharField({ expressionImages: nextMap });
                              setNotice(`"${expr.label || exprKey}" 표정 에셋을 삭제했습니다.`);
                            }}
                            className="kora-btn-glass h-7 w-7 rounded-md flex items-center justify-center text-slate-400 hover:text-rose-500 shrink-0"
                            aria-label="표정 에셋 삭제"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Character Image Assets (Unified Gallery + Local Files) */}
            <section className="kora-surface rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    캐릭터 이미지 에셋 ({activeChar.assets.length})
                  </span>
                  <p className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
                    통합 갤러리나 파일에서 표정·장면 이미지를 추가합니다.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setGalleryPickerMode('asset')}
                    className="min-h-[34px] px-2.5 rounded-lg border border-[#3B9EFF]/45 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] hover:bg-[#3B9EFF]/20 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <Images className="w-3.5 h-3.5" />
                    RONA 갤러리에서 선택
                  </button>
                  <button
                    type="button"
                    onClick={() => assetInputRef.current?.click()}
                    className="kora-btn-glass min-h-[34px] px-2.5 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    파일 추가
                  </button>
                </div>
              </div>

              {activeChar.assets.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  등록된 에셋이 없습니다.
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {activeChar.assets.map((asset, idx) => (
                    <div
                      key={`${asset.name}-${idx}`}
                      className="kora-glass-tile rounded-xl overflow-hidden flex flex-col"
                    >
                      <div className="aspect-square bg-black/25 overflow-hidden">
                        {asset.type.startsWith('image/') || asset.dataUrl.startsWith('data:image/') ? (
                          <img
                            src={asset.dataUrl}
                            alt={asset.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[12px] font-mono text-slate-400">
                            {asset.ext || asset.type}
                          </div>
                        )}
                      </div>
                      <div className="p-2 space-y-1.5">
                        <input
                          type="text"
                          value={asset.name}
                          onChange={(e) => {
                            const next = [...activeChar.assets];
                            next[idx] = { ...asset, name: e.target.value };
                            updateCharField({ assets: next });
                          }}
                          className="kora-input w-full h-7 px-2 rounded-md text-[12px] font-mono text-slate-900 dark:text-slate-100"
                          aria-label="에셋 이름"
                        />
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              updateCharField({ avatar: asset.dataUrl });
                              setNotice(`"${asset.name}" 에셋을 대표 아바타로 적용했습니다.`);
                            }}
                            className="kora-btn-glass flex-1 h-7 px-1.5 rounded-md text-[12px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center whitespace-nowrap"
                          >
                            아바타로
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateCharField({
                                assets: activeChar.assets.filter((_, i) => i !== idx),
                              })
                            }
                            className="kora-btn-glass h-7 w-7 rounded-md flex items-center justify-center text-slate-400 hover:text-rose-500 shrink-0"
                            aria-label="에셋 삭제"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                        {(asset.type.startsWith('image/') || asset.dataUrl.startsWith('data:image/')) && (
                          <MlKitImageDescribeButton
                            imageDataUrl={asset.dataUrl}
                            settings={settings}
                            models={models}
                            compact
                            label="이미지 설명"
                            className="w-full justify-center"
                            onDescribed={(desc) => {
                              const prevDesc = (activeChar.description || '').trim();
                              const nextDesc = prevDesc
                                ? `${prevDesc}\n\n[에셋(${asset.name}) 묘사]\n${desc}`
                                : `[에셋(${asset.name}) 묘사]\n${desc}`;
                              updateCharField({ description: nextDesc });
                              setNotice(`"${asset.name}" 에셋 이미지 설명을 캐릭터 설명에 추가했습니다.`);
                            }}
                            onNotice={(m) => setNotice(m)}
                          />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* System Prompt, Post-History & Creator Notes — each with AI 수정 + 재생성 */}
            <section className="kora-surface rounded-2xl p-4 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    캐릭터 전용 시스템 프롬프트
                  </label>
                  {renderFieldAiButtons('systemPrompt')}
                </div>
                <textarea
                  rows={3}
                  value={activeChar.systemPrompt}
                  onChange={(e) => updateCharField({ systemPrompt: e.target.value })}
                  placeholder="비워두면 전역 RisuP 프리셋의 시스템 프롬프트를 그대로 사용합니다."
                  className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    대화 후 지시문
                  </label>
                  {renderFieldAiButtons('postHistoryInstructions')}
                </div>
                <textarea
                  rows={2}
                  value={activeChar.postHistoryInstructions || ''}
                  onChange={(e) => updateCharField({ postHistoryInstructions: e.target.value })}
                  placeholder="대화 기록 바로 뒤에 덧붙일 연출/말투 리마인드 지침"
                  className="kora-input w-full rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    제작자 메모 (대화 전송 안 됨)
                  </label>
                  {renderFieldAiButtons('creatorNotes')}
                </div>
                <textarea
                  rows={2}
                  value={activeChar.creatorNotes || ''}
                  onChange={(e) => updateCharField({ creatorNotes: e.target.value })}
                  placeholder="권장 프리셋, 주의사항, 버전 기록 등을 남겨두세요."
                  className="kora-input w-full rounded-xl p-3 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            </section>
          </div>
        )}

        {/* TAB 2: Lorebook Accordion + Category Filter + AI Editor */}
        {tab === 'lorebook' && (
          <WorkshopLorebookList
            entries={activeChar.lorebook}
            searchQuery={loreSearch}
            onSearchChange={setLoreSearch}
            onAddEntry={handleAddLoreEntry}
            onUpdateEntry={updateLoreEntry}
            onDuplicateEntry={handleDuplicateLoreEntry}
            onDeleteEntry={handleDeleteLoreEntry}
            onImportJson={() => loreImportRef.current?.click()}
            onExportJson={() =>
              void exportLorebookJson(activeChar.lorebook, activeChar.name).catch((err) =>
                setErrorMsg(
                  `로어북 내보내기 실패: ${err instanceof Error ? err.message : String(err)}`
                )
              )
            }
            onAiBatchGenerate={(topic, count) =>
              handleAiGenerateLoreEntries(topic, count)
            }
            onAiEntryAction={handleAiLoreEntryAction}
            aiBusyKey={aiBusyKey}
            aiTopicPlaceholder="예: 주요 인물, 배경 장소, 소속 세력, 핵심 규칙..."
            settings={settings}
            models={models}
          />
        )}

        {/* TAB 3: Shared Worldview & Linked Characters & Shared Lorebook */}
        {tab === 'worldview' && (
          <div className="space-y-4">
            <input
              ref={worldLoreImportRef}
              type="file"
              className="hidden"
              onChange={(e) => void handleImportWorldLoreJson(e)}
            />

            {/* Worldview Selector & Quick Actions */}
            <section className="kora-surface rounded-3xl p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <Globe2 className="w-4 h-4 text-[#14B8A6] shrink-0" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-[#E3E3E3]">
                    공유 세계관
                  </h2>
                </div>
                <div className="grid grid-cols-2 gap-1.5 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={handleCreateNewWorldview}
                    className="kora-btn-glass h-9 w-full px-3 rounded-full text-xs font-semibold text-slate-700 dark:text-[#E3E3E3] flex items-center justify-center gap-1.5 whitespace-nowrap min-w-0"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#14B8A6] shrink-0" />
                    <span className="truncate">새 세계관</span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenGroupChat}
                    className="kora-btn-primary h-9 w-full px-3 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap min-w-0"
                  >
                    <Users className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">그룹 채팅 열기</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={activeWorldview?.id || ''}
                  onChange={(e) => onSelectWorldview(e.target.value)}
                  aria-label="편집할 공유 세계관 선택"
                  className="kora-input flex-1 min-w-0 min-h-[42px] px-3 rounded-2xl text-sm font-semibold text-slate-900 dark:text-[#E3E3E3]"
                >
                  {worldviews.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} (공유 로어북 {w.lorebook.length}개)
                    </option>
                  ))}
                </select>
                {activeWorldview && worldviews.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteWorldview(activeWorldview.id);
                      setNotice(`"${activeWorldview.name}" 세계관을 삭제했습니다.`);
                    }}
                    className="kora-btn-glass min-h-[42px] min-w-[42px] rounded-2xl text-rose-500 flex items-center justify-center shrink-0"
                    aria-label="현재 세계관 삭제"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              {activeWorldview && (
                <div className="space-y-3 pt-1">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-600 dark:text-[#C4C7C5]">
                        세계관 이름
                      </span>
                      <input
                        type="text"
                        value={activeWorldview.name}
                        onChange={(e) => updateWorldviewField({ name: e.target.value })}
                        placeholder="예: 낡은 등대 마을, 심야 라운지"
                        className="kora-input w-full min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-2xl text-sm text-slate-900 dark:text-[#E3E3E3]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-600 dark:text-[#C4C7C5]">
                        기본 그룹 시나리오
                      </span>
                      <input
                        type="text"
                        value={activeWorldview.scenario}
                        onChange={(e) => updateWorldviewField({ scenario: e.target.value })}
                        placeholder="인물들이 함께 모이는 상황·분위기"
                        className="kora-input w-full min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-2xl text-sm text-slate-900 dark:text-[#E3E3E3]"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-600 dark:text-[#C4C7C5]">
                      공통 세계관 설명 (연결된 캐릭터·그룹 채팅에 자동 공유)
                    </span>
                    <textarea
                      value={activeWorldview.description}
                      onChange={(e) => updateWorldviewField({ description: e.target.value })}
                      rows={3}
                      placeholder="시대 배경, 장소, 공통 규칙, 세력 관계 등 모든 참가 인물이 알아야 할 핵심 설정을 적어 주세요."
                      className="kora-input w-full p-3 rounded-2xl text-xs sm:text-sm text-slate-900 dark:text-[#E3E3E3] leading-relaxed"
                    />
                    <MlKitTextAssistBar
                      value={activeWorldview.description}
                      onChange={(next) => updateWorldviewField({ description: next })}
                      settings={settings}
                      models={models}
                      actions={['stt', 'proofread', 'rewrite', 'summarize']}
                      summarizeInputType="article"
                      compact
                      onNotice={(m) => setNotice(m)}
                    />
                  </label>

                  {/* Linked Characters Toggle Strip */}
                  <div className="space-y-1.5 pt-1">
                    <span className="text-xs font-semibold text-slate-600 dark:text-[#C4C7C5] block">
                      이 세계관에 연결된 캐릭터 (탭하여 연결 · 해제)
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {characters.map((c) => {
                        const linked = c.worldviewId === activeWorldview.id;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() =>
                              updateCharField(
                                { worldviewId: linked ? undefined : activeWorldview.id },
                                c.id
                              )
                            }
                            className={`h-8 px-3 rounded-full text-xs font-semibold flex items-center gap-1 transition-colors ${
                              linked
                                ? 'kora-btn-tonal'
                                : 'bg-[var(--kora-surface-2)] text-slate-600 dark:text-[#9AA0A6]'
                            }`}
                          >
                            {linked && <Check className="w-3 h-3" />}
                            <span>{c.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* AI Worldview & Shared Lorebook Generator */}
            {activeWorldview && (
              <section className="kora-surface rounded-3xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-800 dark:text-[#E3E3E3] flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#14B8A6]" />
                    AI 세계관 · 공유 로어북 생성
                  </h3>
                  <span className="text-[12px] font-mono text-slate-500 dark:text-[#9AA0A6]">
                    {activeModelSummary}
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={worldAiTopic}
                    onChange={(e) => setWorldAiTopic(e.target.value)}
                    placeholder="예: 각자 사연을 지닌 인물들이 드나드는 항구 도시의 야간 쉼터"
                    className="kora-input w-full sm:flex-1 min-w-0 min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-2xl text-xs sm:text-sm text-slate-900 dark:text-[#E3E3E3]"
                  />
                  <select
                    value={worldAiLoreCount}
                    onChange={(e) => setWorldAiLoreCount(Number(e.target.value))}
                    aria-label="생성할 공유 로어북 수"
                    className="kora-input min-h-[44px] px-3.5 py-[11px] leading-[20px] rounded-2xl text-xs"
                  >
                    {[2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>
                        로어 {n}개
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={Boolean(aiBusyKey)}
                    onClick={() => void handleGenerateWorldviewWithAi('full')}
                    className="kora-btn-primary h-9 w-full min-w-0 px-2.5 rounded-full text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">세계관·로어북 생성</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(aiBusyKey)}
                    onClick={() => void handleGenerateWorldviewWithAi('lore_only')}
                    className="kora-btn-glass h-9 w-full min-w-0 px-2.5 rounded-full text-xs font-semibold text-slate-700 dark:text-[#E3E3E3] flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-50"
                  >
                    <BookOpen className="w-3.5 h-3.5 text-[#14B8A6] shrink-0" />
                    <span className="truncate">공유 로어북 추가</span>
                  </button>
                </div>
              </section>
            )}

            {/* Shared Lorebook Entries Accordion */}
            {activeWorldview && (
              <WorkshopLorebookList
                entries={activeWorldview.lorebook}
                searchQuery={worldLoreSearch}
                onSearchChange={setWorldLoreSearch}
                onAddEntry={handleAddWorldLoreEntry}
                onUpdateEntry={handleUpdateWorldLoreEntry}
                onDuplicateEntry={handleDuplicateWorldLoreEntry}
                onDeleteEntry={handleDeleteWorldLoreEntry}
                onImportJson={() => worldLoreImportRef.current?.click()}
                onExportJson={() =>
                  void exportLorebookJson(
                    activeWorldview.lorebook,
                    activeWorldview.name || 'shared-world'
                  ).catch((err) =>
                    setErrorMsg(
                      `세계관 로어북 내보내기 실패: ${err instanceof Error ? err.message : String(err)}`
                    )
                  )
                }
                onAiBatchGenerate={(topic, count) =>
                  handleGenerateWorldviewWithAi('lore_only', topic, count)
                }
                aiBusyKey={aiBusyKey}
                emptyDescription="등록된 공유 로어북 항목이 없습니다. 항목을 추가하거나 AI로 생성해 보세요."
                contentPlaceholder="연결된 캐릭터 대화 및 그룹 채팅에서 키워드가 등장하거나 항상 포함일 때 주입되는 공유 설정"
                searchPlaceholder="공유 로어북 제목 · 키워드 · 별칭 · 내용 검색..."
                aiTopicPlaceholder="예: 주요 거점, 공동 규약, 지역 역사, 주요 세력..."
                settings={settings}
                models={models}
              />
            )}

            {/* 공유 세계관 참고 문서 지식베이스 */}
            {activeWorldview && (
              <KnowledgeDocumentPanel
                scope="worldview"
                targetId={activeWorldview.id}
                targetLabel={activeWorldview.name}
                settings={settings}
                onNotice={setNotice}
              />
            )}
          </div>
        )}
      </div>

      {/* Floating Status / Notice / Error / Undo Toast */}
      {(notice || errorMsg || aiBusyKey || copilotUndo || (undoSnapshot && undoSnapshot.id === activeChar.id)) && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,var(--safe-bottom))] z-40 flex justify-center px-4">
          <div className="pointer-events-auto kora-sheet max-w-xl w-full rounded-2xl px-4 py-2.5 flex items-center justify-between gap-2.5">
            <div className="min-w-0 flex-1">
              {aiBusyKey ? (
                <p className="text-xs text-[var(--kora-accent-text)] flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span className="truncate">
                    {aiStatusText || 'AI가 내용을 작성하고 있습니다...'}
                  </span>
                </p>
              ) : errorMsg ? (
                <p className="text-xs text-rose-500 dark:text-rose-400 break-words">
                  {errorMsg}
                </p>
              ) : (
                <p className="text-xs text-emerald-600 dark:text-emerald-400 break-words">
                  {notice || '변경 전 상태로 되돌릴 수 있습니다.'}
                </p>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {!aiBusyKey && copilotUndo && (
                <button
                  type="button"
                  onClick={handleUndoCopilotApply}
                  className="kora-btn-tonal h-8 px-3 rounded-full text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  적용 취소
                </button>
              )}
              {!aiBusyKey && !copilotUndo && undoSnapshot && undoSnapshot.id === activeChar.id && (
                <button
                  type="button"
                  onClick={handleUndoLastAiChange}
                  className="kora-btn-tonal h-8 px-3 rounded-full text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  되돌리기
                </button>
              )}
              {aiBusyKey ? (
                <button
                  type="button"
                  onClick={handleCancelAi}
                  className="h-8 px-3 rounded-full bg-rose-500/15 text-rose-400 text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
                >
                  <Square className="w-3 h-3" />
                  중단
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setNotice(null);
                    setErrorMsg(null);
                    setCopilotUndo(null);
                    setUndoSnapshot(null);
                  }}
                  className="h-7 w-7 rounded-full hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center text-slate-400"
                  aria-label="알림 닫기"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <UnifiedGalleryPickerModal
        isOpen={galleryPickerMode !== null}
        onClose={() => setGalleryPickerMode(null)}
        onSelect={handleSelectFromUnifiedGallery}
        title={
          galleryPickerMode === 'asset'
            ? '통합 갤러리에서 캐릭터 에셋 추가'
            : '통합 갤러리에서 캐릭터 아바타 선택'
        }
        currentImageUrl={
          galleryPickerMode === 'avatar' ? activeChar.avatar : undefined
        }
        settings={settings}
      />

      {/* Interactive Character Avatar Focal Position Editor */}
      <AnimatePresence>
      {avatarPosModalOpen && activeChar.avatar && (
        <motion.div
          key="avatar-pos-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={() => setAvatarPosModalOpen(false)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <motion.div
            key="avatar-pos-modal"
            initial={{ opacity: 0, y: 20, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="kora-glass-modal w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 pb-[max(1.25rem,var(--safe-bottom))] space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  프로필 이미지 위치 조정
                </h2>
                <p className="text-[12px] text-slate-500 dark:text-slate-400">
                  사진을 드래그하거나 슬라이더로 얼굴 등 중심 위치를 맞추세요.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAvatarPosModalOpen(false)}
                className="kora-press touch-target -mr-2 rounded-full flex items-center justify-center text-slate-500 dark:text-[#C4C7C5]"
                aria-label="닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {(() => {
              const pos = normalizeAvatarPosition(activeChar.avatarPosition);
              const updatePos = (patch: Partial<{ x: number; y: number; scale: number }>) => {
                const merged = normalizeAvatarPosition({ ...pos, ...patch });
                updateCharField({
                  avatarPosition: {
                    x: Math.round(merged.x * 10) / 10,
                    y: Math.round(merged.y * 10) / 10,
                    scale: Math.round(merged.scale * 100) / 100,
                  },
                });
              };
              return (
                <>
                  <div className="flex flex-col items-center gap-2.5">
                    <div
                      onPointerDown={(e) => {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        avatarDragRef.current = {
                          pointerId: e.pointerId,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          startX: pos.x,
                          startY: pos.y,
                        };
                      }}
                      onPointerMove={(e) => {
                        const drag = avatarDragRef.current;
                        if (!drag || drag.pointerId !== e.pointerId) return;
                        const rect = e.currentTarget.getBoundingClientRect();
                        if (!rect.width || !rect.height) return;
                        const dx = e.clientX - drag.startClientX;
                        const dy = e.clientY - drag.startClientY;
                        const factor = 100 / Math.max(1, pos.scale);
                        updatePos({
                          x: drag.startX - (dx / rect.width) * factor,
                          y: drag.startY - (dy / rect.height) * factor,
                        });
                      }}
                      onPointerUp={(e) => {
                        if (avatarDragRef.current?.pointerId === e.pointerId) {
                          avatarDragRef.current = null;
                        }
                      }}
                      onPointerCancel={() => {
                        avatarDragRef.current = null;
                      }}
                      className={`relative w-56 h-56 overflow-hidden touch-none select-none cursor-grab active:cursor-grabbing border-2 border-white/40 dark:border-white/25 bg-black/25 shadow-xl ${
                        avatarPreviewCircle ? 'rounded-full' : 'rounded-2xl'
                      }`}
                    >
                      <img
                        src={activeChar.avatar}
                        alt={activeChar.name}
                        draggable={false}
                        style={getAvatarImageStyle(pos)}
                        className="w-full h-full object-cover pointer-events-none"
                      />
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 border border-white/25"
                      />
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute left-1/2 top-0 bottom-0 w-px bg-white/20"
                      />
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1/2 left-0 right-0 h-px bg-white/20"
                      />
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setAvatarPreviewCircle(true)}
                        className={`h-7 px-2.5 rounded-full text-[12px] font-semibold ${
                          avatarPreviewCircle ? 'kora-btn-primary' : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        원형 미리보기
                      </button>
                      <button
                        type="button"
                        onClick={() => setAvatarPreviewCircle(false)}
                        className={`h-7 px-2.5 rounded-full text-[12px] font-semibold ${
                          !avatarPreviewCircle ? 'kora-btn-primary' : 'kora-btn-glass text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        정사각형 미리보기
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          가로 위치 (X)
                        </span>
                        <span className="font-mono tabular-nums text-[#3B9EFF]">
                          {Math.round(pos.x)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={pos.x}
                        onChange={(e) => updatePos({ x: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          세로 위치 (Y)
                        </span>
                        <span className="font-mono tabular-nums text-[#3B9EFF]">
                          {Math.round(pos.y)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={pos.y}
                        onChange={(e) => updatePos({ y: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          확대 (Scale)
                        </span>
                        <span className="font-mono tabular-nums text-[#3B9EFF]">
                          {pos.scale.toFixed(2)}x
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={2.5}
                        step={0.05}
                        value={pos.scale}
                        onChange={(e) => updatePos({ scale: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => updatePos({ x: 50, y: 18, scale: 1 })}
                      className="kora-btn-glass min-h-[38px] px-2 rounded-xl text-[12px] font-semibold text-slate-700 dark:text-slate-200"
                    >
                      상단(얼굴)
                    </button>
                    <button
                      type="button"
                      onClick={() => updatePos({ x: 50, y: 50, scale: 1 })}
                      className="kora-btn-glass min-h-[38px] px-2 rounded-xl text-[12px] font-semibold text-slate-700 dark:text-slate-200"
                    >
                      중앙
                    </button>
                    <button
                      type="button"
                      onClick={() => updatePos({ x: 50, y: 50, scale: 1 })}
                      className="kora-btn-glass min-h-[38px] px-2 rounded-xl text-[12px] font-semibold text-slate-700 dark:text-slate-200"
                    >
                      초기화
                    </button>
                    <button
                      type="button"
                      onClick={() => setAvatarPosModalOpen(false)}
                      className="kora-btn-primary min-h-[38px] px-2 rounded-xl text-[12px] font-semibold"
                    >
                      완료
                    </button>
                  </div>
                </>
              );
            })()}
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Unified Workshop Management Sheet (Import / Export / Translate / Preset / RAG) */}
      {manageMenuOpen && (
        <div
          onClick={() => setManageMenuOpen(false)}
          className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="kora-sheet w-full sm:max-w-lg max-h-[86dvh] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden pb-[max(1rem,var(--safe-bottom))]"
          >
            <div className="px-5 py-4 flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-[#E3E3E3]">
                  카드 관리 · 내보내기
                </h2>
                <p className="text-xs text-slate-500 dark:text-[#9AA0A6]">
                  {activeChar.name} · 가져오기, 번역, 프리셋, RAG 설정
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManageMenuOpen(false)}
                className="kora-press touch-target -mr-2 rounded-full flex items-center justify-center text-slate-500 dark:text-[#C4C7C5]"
                aria-label="닫기"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-4">
              {/* Import / Export Actions */}
              <div className="rounded-2xl bg-[var(--kora-surface-1)] p-3.5 space-y-2.5">
                <p className="text-xs font-semibold text-slate-700 dark:text-[#C4C7C5]">
                  파일 가져오기 · 내보내기
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setManageMenuOpen(false);
                      cardImportRef.current?.click();
                    }}
                    className="kora-btn-glass h-10 px-3 rounded-xl text-xs font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center justify-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                    카드 열기
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManageMenuOpen(false);
                      void handleExportPng();
                    }}
                    className="kora-btn-glass h-10 px-3 rounded-xl text-xs font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                    PNG 내보내기
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManageMenuOpen(false);
                      void handleExportCharx();
                    }}
                    className="kora-btn-glass h-10 px-3 rounded-xl text-xs font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    .charx 내보내기
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManageMenuOpen(false);
                      void exportCharacterCardJson(activeChar).catch((err) =>
                        setErrorMsg(
                          `JSON 내보내기 실패: ${err instanceof Error ? err.message : String(err)}`
                        )
                      );
                    }}
                    className="kora-btn-glass h-10 px-3 rounded-xl text-xs font-medium text-slate-800 dark:text-[#E3E3E3] flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    JSON 내보내기
                  </button>
                </div>
              </div>

              {/* Card Full Translation */}
              <div className="rounded-2xl bg-[var(--kora-surface-1)] p-3.5 space-y-2.5">
                <p className="text-xs font-semibold text-slate-700 dark:text-[#C4C7C5]">
                  카드 전체 번역
                </p>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                  <select
                    value={translateTargetLang}
                    onChange={(e) => setTranslateTargetLang(e.target.value as CardTranslateLang)}
                    aria-label="번역 대상 언어"
                    className="kora-input min-h-[44px] px-3 py-[11px] leading-[20px] rounded-xl text-xs font-medium min-w-0"
                  >
                    <option value="auto">
                      앱 언어 자동 · {appLanguageToTargetName(settings.language)}
                    </option>
                    <option value="한국어">한국어</option>
                    <option value="English">English</option>
                    <option value="日本語">日本語</option>
                    <option value="中文">中文</option>
                    <option value="Français">Français</option>
                  </select>
                  <button
                    type="button"
                    disabled={Boolean(aiBusyKey)}
                    onClick={() => {
                      setManageMenuOpen(false);
                      void handleTranslateFullCard();
                    }}
                    className="kora-btn-primary h-10 px-4 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-45"
                  >
                    <Languages className="w-3.5 h-3.5 shrink-0" />
                    카드 번역
                  </button>
                </div>
              </div>

              {/* Global Preset & Engine */}
              <div className="rounded-2xl bg-[var(--kora-surface-1)] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-[#C4C7C5]">
                    전역 프리셋 · 모델
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setManageMenuOpen(false);
                      (hasLlmReady ? onOpenSettings : onOpenModels)();
                    }}
                    className="text-[12px] font-mono text-[var(--kora-accent-text)] hover:underline truncate max-w-[170px]"
                  >
                    {activeModelSummary}
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={activePreset?.id || ''}
                    onChange={(e) => onSelectPreset(e.target.value)}
                    aria-label="전역 RisuP 프리셋 선택"
                    className="kora-input flex-1 min-w-0 min-h-[44px] px-3 py-[11px] leading-[20px] rounded-xl text-xs"
                  >
                    <option value="">프리셋 사용 안 함 (끄기)</option>
                    {presets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sourceFormat})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => presetImportRef.current?.click()}
                    className="kora-btn-glass h-9 px-3 rounded-xl text-[12px] font-semibold whitespace-nowrap shrink-0"
                  >
                    .risup
                  </button>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-[#C4C7C5] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={usePresetForAi}
                    onChange={(e) => setUsePresetForAi(e.target.checked)}
                    className="accent-[var(--kora-accent)]"
                  />
                  AI 입력에 프리셋 반영
                </label>

                {/* Custom Agent Selector for Workshop */}
                <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.08] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-slate-700 dark:text-[#C4C7C5] flex items-center gap-1.5">
                      <Bot className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                      커스텀 에이전트 (공방)
                    </span>
                    {activeWorkshopAgent && (
                      <span className="text-[12px] font-mono text-violet-600 dark:text-violet-300">
                        {formatAgentEngineModeLabel(activeWorkshopAgent.engineMode)}
                      </span>
                    )}
                  </div>
                  <select
                    aria-label="캐릭터 공방 커스텀 에이전트 선택"
                    value={activeWorkshopAgentId}
                    onChange={(e) => handleSelectWorkshopAgent(e.target.value)}
                    className="kora-input w-full min-h-[44px] px-3 py-[11px] leading-[20px] rounded-xl text-xs"
                  >
                    <option value="">사용 안 함 (기본 공방 AI)</option>
                    {customAgents.map((ag) => (
                      <option key={ag.id} value={ag.id}>
                        {ag.icon || '🤖'} {ag.name} ({formatAgentEngineModeLabel(ag.engineMode)})
                      </option>
                    ))}
                  </select>
                </div>
                {activePreset && (
                  <PresetSamplingEditor
                    preset={activePreset}
                    settings={settings}
                    onUpdatePreset={onUpdatePreset}
                    compact
                    onNotice={(msg) => setNotice(msg)}
                  />
                )}
              </div>

              {/* Global RAG Controls & Logs */}
              <div className="rounded-2xl bg-[var(--kora-surface-1)] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-[#C4C7C5]">
                    전역 RAG · 청크 {ragChunkSummary.total}
                  </span>
                  {(lastGlobalRagSync || ragLogs[0]) && (
                    <span className="text-[12px] px-2 py-0.5 rounded-full bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-mono">
                      {ragLogs[0]
                        ? ragLogs[0].called
                          ? `hits=${ragLogs[0].hitCount} · ${ragLogs[0].durationMs}ms`
                          : 'off'
                        : `hits=${lastGlobalRagSync?.totalHits ?? 0} · ${lastGlobalRagSync?.durationMs ?? 0}ms`}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={handleToggleGlobalRag}
                    className={`h-8 w-full px-2.5 rounded-full text-[12px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0 ${
                      ragEnabled
                        ? 'kora-btn-primary'
                        : 'kora-btn-glass text-slate-600 dark:text-[#C4C7C5]'
                    }`}
                  >
                    <Database className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{ragEnabled ? '전역 RAG ON' : '전역 RAG OFF'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleBatchApplyGlobalRag}
                    className="kora-btn-tonal h-8 w-full px-2.5 rounded-full text-[12px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                  >
                    <RefreshCw className="w-3 h-3 shrink-0" />
                    <span className="truncate">일괄 적용</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleResetGlobalRag}
                    className="kora-btn-glass h-8 w-full px-2.5 rounded-full text-[12px] text-slate-600 dark:text-[#C4C7C5] flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                  >
                    <RotateCcw className="w-3 h-3 shrink-0" />
                    <span className="truncate">초기화</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRagDebugOpen((prev) => !prev)}
                    className="kora-btn-glass h-8 w-full px-2.5 rounded-full text-[12px] font-semibold text-slate-700 dark:text-[#E3E3E3] flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                  >
                    <span className="truncate">로그 {unifiedRagLogs.length + ragLogs.length}</span>
                    {ragDebugOpen ? (
                      <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                    )}
                  </button>
                </div>

                {ragDebugOpen && (
                  <div className="rounded-xl bg-[var(--kora-surface-2)] p-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="text"
                        value={ragTestQuery}
                        onChange={(e) => setRagTestQuery(e.target.value)}
                        placeholder="RAG 검색 테스트 쿼리..."
                        className="kora-input flex-1 min-w-[160px] min-h-[44px] px-3 py-[11px] leading-[20px] rounded-lg text-xs"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          runScopedRag({
                            caller: `debug-test:${tab}`,
                            query:
                              ragTestQuery.trim() ||
                              activeChar.name ||
                              activeWorldview?.name ||
                              '',
                            targetCharacterId:
                              tab === 'worldview' || tab === 'copilot'
                                ? undefined
                                : activeChar.id,
                            targetWorldviewId: activeWorldview?.id,
                            includeWorldview: true,
                            allowEmptyQueryFallback: true,
                          })
                        }
                        className="kora-btn-tonal h-8 px-2.5 rounded-lg text-[12px] font-semibold whitespace-nowrap"
                      >
                        검색 테스트
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          clearWorkshopRagLogs();
                          clearUnifiedRagLogs();
                          setRagLogs([]);
                          setUnifiedRagLogs([]);
                        }}
                        className="kora-btn-glass h-8 px-2.5 rounded-lg text-[12px] whitespace-nowrap"
                      >
                        로그 지우기
                      </button>
                    </div>

                    {unifiedRagLogs.length === 0 && ragLogs.length === 0 ? (
                      <p className="text-[12px] text-slate-500 dark:text-[#9AA0A6]">
                        아직 실행된 RAG 검색 기록이 없습니다.
                      </p>
                    ) : (
                      <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                        {unifiedRagLogs.map((log) => (
                          <div
                            key={log.id}
                            className="rounded-lg bg-black/15 px-2.5 py-1.5 text-[12px] space-y-0.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1 font-mono">
                              <span className="font-semibold">
                                [{log.timestamp}] {log.caller}
                              </span>
                              <span className="text-[var(--kora-accent-text)]">
                                T1:{log.tierCounts.tier1}/T2:{log.tierCounts.tier2}/T3:{log.tierCounts.tier3} · {log.totalTokensUsed}t · {log.durationMs}ms
                              </span>
                            </div>
                            <p className="text-slate-500 dark:text-[#9AA0A6] truncate">
                              쿼리: {log.querySummary}
                            </p>
                          </div>
                        ))}
                        {ragLogs.map((log) => (
                          <div
                            key={log.id}
                            className="rounded-lg bg-black/15 px-2.5 py-1.5 text-[12px] space-y-0.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1 font-mono">
                              <span className="font-semibold">
                                [{log.timestamp}] {log.caller}
                              </span>
                              <span className="text-[var(--kora-accent-text)]">
                                hits={log.hitCount} · {log.durationMs}ms
                              </span>
                            </div>
                            <p className="text-slate-500 dark:text-[#9AA0A6] truncate">
                              쿼리: {log.querySummary}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {characters.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setManageMenuOpen(false);
                    onDeleteCharacter(activeChar.id);
                  }}
                  className="w-full min-h-[44px] px-4 rounded-full bg-rose-500/15 text-rose-500 dark:text-rose-300 text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  현재 캐릭터 삭제
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
