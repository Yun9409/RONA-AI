import React, { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { AnchoredPortalPopover } from '../AnchoredPortalPopover';
import {
  ArrowLeft,
  Brain,
  Cpu,
  HelpCircle,
  Image as ImageIcon,
  Plus,
  Settings2,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  ChatTemplatePreset,
  EmbeddingProviderChoice,
  EngineSettings,
  ImageBackendMode,
  KvCacheQuantType,
  LlamaMoeMode,
  LocalModel,
  LtmSettings,
  SdModelConfig,
  SdTaeDecodeMode,
} from '../../types/studio';
import {
  DEFAULT_EMBEDDING_ROUTING,
  DEFAULT_MLKIT_GENAI_SETTINGS,
} from '../../data/defaults';
import { estimateKvCacheMB } from '../../utils/fileParsers';
import { clampLtmTurnInterval, DEFAULT_LTM_SETTINGS } from '../../utils/ltmEngine';
import type { ModelHubLaunchContext } from '../../utils/modelHubAndComfy';
import {
  getInstalledMmprojModels,
  isDraftEligibleGgufModel,
  updateLocalLlmIdleUnloadSetting,
} from '../../utils/onDeviceLifecycle';
import { getEffectiveImageBackend } from '../../utils/pcServerClient';
import {
  computeAdaptiveDitFlowShift,
  getSelectedSdModelConfig,
  MOSS_RECOMMENDED_SLG,
  normalizeSdStepCacheMode,
  resolveSdStudioSettings,
  SD_STEP_CACHE_MODES,
  syncSdModelsRegistry,
} from '../../utils/sdStudioHelpers';
import { AuxiliaryRoutingSettingsCard } from '../AiCoreAndRoutingPanel';
import { KnowledgeDocumentPanel } from '../KnowledgeDocumentPanel';

const SdModelConfigModal = lazy(() =>
  import('../SdModelConfigModal').then((m) => ({ default: m.SdModelConfigModal }))
);

interface SamplingPresetItem {
  id: string;
  label: string;
  builtin?: boolean;
  values: {
    temperature: number;
    dynatempRange: number;
    topP: number;
    topK: number;
    minP: number;
    repeatPenalty: number;
  };
}

const CUSTOM_SAMPLING_PRESETS_KEY = 'rona_custom_sampling_presets_v1';

const BUILTIN_SAMPLING_PRESETS: SamplingPresetItem[] = [
  {
    id: 'precise',
    label: '정확',
    builtin: true,
    values: { temperature: 0.35, dynatempRange: 0, topP: 0.85, topK: 20, minP: 0.08, repeatPenalty: 1.08 },
  },
  {
    id: 'balanced',
    label: '기본',
    builtin: true,
    values: { temperature: 0.75, dynatempRange: 0, topP: 0.92, topK: 40, minP: 0.05, repeatPenalty: 1.1 },
  },
  {
    id: 'creative',
    label: '창의',
    builtin: true,
    values: { temperature: 1.05, dynatempRange: 0.2, topP: 0.96, topK: 80, minP: 0.03, repeatPenalty: 1.06 },
  },
];

function loadCustomSamplingPresets(): SamplingPresetItem[] {
  try {
    const raw = localStorage.getItem(CUSTOM_SAMPLING_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCustomSamplingPresets(list: SamplingPresetItem[]): void {
  try {
    localStorage.setItem(CUSTOM_SAMPLING_PRESETS_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

const ACCEL_OPTIONS: ReadonlyArray<{ id: EngineSettings['llamaAccelerator']; label: string }> = [
  { id: 'auto', label: '자동' },
  { id: 'hexagon', label: 'Hexagon v81' },
  { id: 'vulkan', label: 'Vulkan' },
  { id: 'opencl', label: 'OpenCL' },
  { id: 'cpu', label: 'CPU' },
];

const KV_QUANT_OPTIONS: ReadonlyArray<KvCacheQuantType> = [
  'f16',
  'bf16',
  'q8_0',
  'q4_0',
  'q4_1',
  'iq4_nl',
];

const MOE_MODE_OPTIONS: ReadonlyArray<{ id: LlamaMoeMode; label: string }> = [
  { id: 'auto', label: '자동' },
  { id: 'all_cpu', label: '전체 CPU' },
  { id: 'partial_cpu', label: '부분 CPU' },
  { id: 'off', label: '끔' },
];

const VISION_ACCEL_OPTIONS: ReadonlyArray<{ id: 'auto' | 'gpu' | 'npu' | 'cpu'; label: string }> = [
  { id: 'auto', label: '자동' },
  { id: 'gpu', label: 'GPU' },
  { id: 'npu', label: 'NPU' },
  { id: 'cpu', label: 'CPU' },
];

const IMAGE_BACKEND_OPTIONS: ReadonlyArray<{ id: ImageBackendMode | 'pc_server'; label: string }> = [
  { id: 'sd', label: '온디바이스 SD' },
  { id: 'pc_server', label: 'PC 서버' },
  { id: 'comfyui', label: 'ComfyUI' },
  { id: 'forge', label: 'Forge' },
  { id: 'openrouter', label: 'OpenRouter' },
  { id: 'novelai', label: 'NovelAI' },
  { id: 'custom_api', label: '커스텀 API' },
];

const SD_STEP_CACHE_LABELS: Record<string, string> = {
  default: '기본값',
  disabled: '사용 안 함',
  easycache: 'EasyCache',
  ucache: 'UCache',
  dbcache: 'DBCache',
  taylorseer: 'TaylorSeer',
  'cache-dit': 'Cache-DiT',
  spectrum: 'Spectrum',
};

const EMBEDDING_PROVIDER_OPTIONS: ReadonlyArray<{ id: EmbeddingProviderChoice; label: string }> = [
  { id: 'auto_korean_best', label: '자동 (한국어 최적)' },
  { id: 'pc_bge_m3', label: 'PC BGE-M3 한국어' },
  { id: 'ondevice_embedding_gemma', label: '온디바이스 EmbeddingGemma' },
  { id: 'mlkit_embedding', label: 'Android ML Kit' },
  { id: 'openai_compatible_embedding', label: '원격 OpenAI 호환 API' },
  { id: 'lexical_only', label: '키워드 전용 (초경량)' },
];

const CHAT_TEMPLATE_OPTIONS: ReadonlyArray<{ id: ChatTemplatePreset; label: string }> = [
  { id: 'auto', label: '자동 감지' },
  { id: 'chatml', label: 'ChatML' },
  { id: 'llama3', label: 'Llama 3' },
  { id: 'gemma', label: 'Gemma' },
  { id: 'deepseek3', label: 'DeepSeek V3' },
  { id: 'mistral-v3', label: 'Mistral V3' },
  { id: 'command-r', label: 'Command-R' },
  { id: 'phi4', label: 'Phi-4' },
  { id: 'custom', label: '커스텀' },
];

interface HelpLabelProps {
  id: string;
  label: string;
  helpText: string;
  openHelpId: string | null;
  onToggleHelp: (id: string) => void;
}

const HelpLabel: React.FC<HelpLabelProps> = ({ id, label, helpText, openHelpId, onToggleHelp }) => {
  const helpBtnRef = useRef<HTMLButtonElement | null>(null);
  return (
    <div className="relative flex items-start gap-1.5 flex-1 min-w-0">
      <span className="text-[13px] font-medium text-[var(--kora-text)] leading-snug break-words">{label}</span>
      <button
        ref={helpBtnRef}
        type="button"
        onClick={() => onToggleHelp(id)}
        aria-label={`${label} 도움말`}
        aria-expanded={openHelpId === id}
        className="w-6 h-6 mt-0.5 rounded-full flex items-center justify-center text-[var(--kora-text-muted)] hover:text-[var(--kora-accent-text)] shrink-0"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>
      <AnchoredPortalPopover
        open={openHelpId === id}
        anchorEl={helpBtnRef.current}
        onClose={() => {
          if (openHelpId === id) onToggleHelp(id);
        }}
        align="start"
        side="bottom"
        role="tooltip"
        className="w-60 max-w-[75vw] rounded-xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] backdrop-blur-xl p-3 text-xs text-[var(--kora-text-secondary)] shadow-xl leading-relaxed"
      >
        <div className="flex items-start justify-between gap-2">
          <span>{helpText}</span>
          <button
            type="button"
            onClick={() => onToggleHelp(id)}
            className="text-[var(--kora-text-muted)] hover:text-[var(--kora-text)] shrink-0"
            aria-label="도움말 닫기"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </AnchoredPortalPopover>
    </div>
  );
};

interface CompactNumberRowProps {
  id: string;
  label: string;
  help: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  openHelpId: string | null;
  onToggleHelp: (id: string) => void;
  onChange: (next: number) => void;
}

const CompactNumberRow: React.FC<CompactNumberRowProps> = ({
  id,
  label,
  help,
  value,
  step = 0.05,
  min,
  max,
  openHelpId,
  onToggleHelp,
  onChange,
}) => {
  const inputId = `adv-num-${id}`;
  return (
    <div className="min-h-[46px] px-3.5 py-2 flex items-center justify-between gap-3">
      <HelpLabel id={id} label={label} helpText={help} openHelpId={openHelpId} onToggleHelp={onToggleHelp} />
      <input
        id={inputId}
        type="number"
        aria-label={label}
        step={step}
        min={min}
        max={max}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => {
          const num = Number(e.target.value);
          if (Number.isFinite(num)) onChange(num);
        }}
        className="kora-input w-24 h-8 px-2.5 rounded-lg text-right text-xs font-semibold tabular-nums shrink-0"
      />
    </div>
  );
};

interface CompactToggleRowProps {
  id: string;
  label: string;
  help: string;
  checked: boolean;
  openHelpId: string | null;
  onToggleHelp: (id: string) => void;
  onChange: (next: boolean) => void;
}

const CompactToggleRow: React.FC<CompactToggleRowProps> = ({
  id,
  label,
  help,
  checked,
  openHelpId,
  onToggleHelp,
  onChange,
}) => (
  <div className="min-h-[46px] px-3.5 py-2 flex items-center justify-between gap-3">
    <HelpLabel id={id} label={label} helpText={help} openHelpId={openHelpId} onToggleHelp={onToggleHelp} />
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-[22px] w-10 shrink-0 items-center rounded-full transition-colors ${
        checked ? 'bg-[var(--kora-accent)]' : 'bg-black/15 dark:bg-white/15'
      }`}
    >
      <span
        className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow-sm transition-transform ${
          checked ? 'translate-x-[20px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
  </div>
);

type AdvancedTabId = 'sampling' | 'engine' | 'image' | 'rag_aux';

interface AdvancedCompactSettingsViewProps {
  settings: EngineSettings;
  models?: LocalModel[];
  modelCount: number;
  messageCount: number;
  ltmSettings?: LtmSettings;
  ltmMemoryCount?: number;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onUpdateLtmSettings?: (patch: Partial<LtmSettings>) => void;
  onOpenLtmView?: () => void;
  onOpenModelHub?: (ctx: ModelHubLaunchContext) => void;
  onOpenSdStudio?: () => void;
  onOpenHwAccel?: () => void;
  onBack: () => void;
  embeddedInSplitLayout?: boolean;
}

export const AdvancedCompactSettingsView: React.FC<AdvancedCompactSettingsViewProps> = ({
  settings,
  models = [],
  modelCount,
  messageCount,
  ltmSettings: ltmSettingsProp,
  ltmMemoryCount = 0,
  onUpdateSettings,
  onUpdateLtmSettings,
  onOpenLtmView,
  onOpenModelHub,
  onOpenSdStudio,
  onOpenHwAccel,
  onBack,
  embeddedInSplitLayout = false,
}) => {
  const [activeTab, setActiveTab] = useState<AdvancedTabId>('engine');
  const [openHelpId, setOpenHelpId] = useState<string | null>(null);
  const [customPresets, setCustomPresets] = useState<SamplingPresetItem[]>(loadCustomSamplingPresets);
  const [newPresetOpen, setNewPresetOpen] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [shareToast, setShareToast] = useState<string | null>(null);
  const [sdConfigModalOpen, setSdConfigModalOpen] = useState(false);

  const ltmSettings = ltmSettingsProp ?? DEFAULT_LTM_SETTINGS;
  const sdStudio = useMemo(() => resolveSdStudioSettings(settings.sdStudio), [settings.sdStudio]);
  const selectedSdModel = useMemo(() => getSelectedSdModelConfig(settings), [settings]);
  const effectiveImageBackend = getEffectiveImageBackend(settings);
  const installedMmprojModels = useMemo(() => getInstalledMmprojModels(models), [models]);
  const draftCandidateModels = useMemo(
    () => models.filter((m) => isDraftEligibleGgufModel(m)),
    [models]
  );

  const estimatedKvMB = useMemo(() => {
    const kMB = estimateKvCacheMB(settings.contextSize, settings.kvCacheTypeK) / 2;
    const vMB = estimateKvCacheMB(settings.contextSize, settings.kvCacheTypeV) / 2;
    return Math.max(16, Math.round(kMB + vMB));
  }, [settings.contextSize, settings.kvCacheTypeK, settings.kvCacheTypeV]);

  const toggleHelp = (id: string) => {
    setOpenHelpId((prev) => (prev === id ? null : id));
  };

  const allPresets = [...BUILTIN_SAMPLING_PRESETS, ...customPresets];

  const applyPreset = (preset: SamplingPresetItem) => {
    onUpdateSettings({
      temperature: preset.values.temperature,
      dynatempRange: preset.values.dynatempRange,
      topP: preset.values.topP,
      topK: preset.values.topK,
      minP: preset.values.minP,
      repeatPenalty: preset.values.repeatPenalty,
    });
  };

  const handleSaveCustomPreset = () => {
    const clean = newPresetName.trim();
    if (!clean) return;
    const created: SamplingPresetItem = {
      id: `custom-${Date.now()}`,
      label: clean,
      values: {
        temperature: settings.temperature,
        dynatempRange: settings.dynatempRange,
        topP: settings.topP,
        topK: settings.topK,
        minP: settings.minP,
        repeatPenalty: settings.repeatPenalty,
      },
    };
    const next = [...customPresets, created];
    setCustomPresets(next);
    saveCustomSamplingPresets(next);
    setNewPresetName('');
    setNewPresetOpen(false);
  };

  const handleDeleteCustomPreset = (id: string) => {
    const next = customPresets.filter((p) => p.id !== id);
    setCustomPresets(next);
    saveCustomSamplingPresets(next);
  };

  const patchSdStudio = (patch: Partial<typeof sdStudio>) => {
    onUpdateSettings({
      sdStudio: {
        ...sdStudio,
        ...patch,
      },
    });
  };

  const patchSelectedSdModel = (patch: Partial<SdModelConfig>) => {
    if (!selectedSdModel) return;
    const nextModels = sdStudio.models.map((m) =>
      m.id === selectedSdModel.id ? { ...m, ...patch } : m
    );
    onUpdateSettings({
      sdStudio: {
        ...sdStudio,
        models: nextModels,
      },
    });
    syncSdModelsRegistry(nextModels, settings.activeLoras || []);
  };

  const handleShareDiagnostics = async () => {
    const payload = {
      timestamp: new Date().toISOString(),
      runtime: settings.activeLlmRuntime,
      pcServerLlmActive: Boolean(settings.pcServerLlmActive),
      accelerator: settings.llamaAccelerator,
      nGpuLayers: settings.nGpuLayers,
      kvCache: `${settings.kvCacheTypeK}/${settings.kvCacheTypeV}`,
      moeMode: settings.llamaMoeMode || 'auto',
      nCpuMoe: settings.llamaNCpuMoe ?? 0,
      contextSize: settings.contextSize,
      maxTokens: settings.maxTokens,
      batchSize: settings.batchSize,
      ubatchSize: settings.ubatchSize,
      threads: `${settings.llamaThreads ?? settings.nThreads}/${settings.llamaThreadsBatch ?? 0}`,
      flashAttn: settings.flashAttn,
      useMmap: settings.useMmap,
      specMtp: Boolean(settings.llamaSpecMtpEnabled),
      specNgram: Boolean(settings.llamaSpecNgramEnabled),
      imageBackend: effectiveImageBackend,
      sdBackend: selectedSdModel?.backend || 'default',
      taeDecodeMode: selectedSdModel?.taeDecodeMode || 'preview_only',
      autoUpscale: Boolean(sdStudio.autoUpscale),
      hiresFix: sdStudio.hiresFix?.enabled === 'on',
      stepCache: sdStudio.stepCache?.mode || 'default',
      embeddingProvider: settings.embeddingRouting?.provider || 'auto_korean_best',
      voiceProvider: settings.voiceRouting?.ttsProvider || 'auto_korean_best',
      modelCount,
      messageCount,
    };
    const text = JSON.stringify(payload, null, 2);
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title: 'RONA 진단 로그', text });
      } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
      setShareToast('민감 키가 제외된 진단 로그를 공유 준비했습니다.');
    } catch {
      setShareToast('진단 로그를 클립보드에 복사했습니다.');
    }
    window.setTimeout(() => setShareToast(null), 2600);
  };

  const currentAccel = settings.llamaAccelerator || 'auto';
  const currentStepCache = normalizeSdStepCacheMode(sdStudio.stepCache?.mode);
  const advSampling = sdStudio.advancedSampling || {};
  const slgCfg = sdStudio.slg || {};
  const adaptiveFlowPreview = computeAdaptiveDitFlowShift(
    Number(settings.imgWidth) || 1024,
    Number(settings.imgHeight) || 1024
  );
  const isMossSlgApplied =
    slgCfg.scale === MOSS_RECOMMENDED_SLG.scale &&
    (slgCfg.skipLayers || '').replace(/\s+/g, '') ===
      MOSS_RECOMMENDED_SLG.skipLayers.replace(/\s+/g, '');
  const hiresFix = sdStudio.hiresFix || { enabled: 'off' as const };
  const hiresOn = hiresFix.enabled === 'on';
  const hiresMode = /^(esrgan|model)$/i.test((hiresFix.upscaler || '').trim())
    ? 'esrgan'
    : 'latent';
  const embeddingCfg = settings.embeddingRouting || DEFAULT_EMBEDDING_ROUTING;
  const mlKitCfg = settings.mlKitGenAi || DEFAULT_MLKIT_GENAI_SETTINGS;

  return (
    <div data-testid="advanced-settings-screen" className="h-full flex flex-col overflow-hidden">
      {/* Sticky Translucent Glass Header (fixed 53px height matching SettingsHomeView) */}
      <header className="sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div className={`${embeddedInSplitLayout ? 'w-full px-6' : 'max-w-2xl md:max-w-none w-full mx-auto px-4 md:px-8'} h-13 flex items-center justify-between gap-2`}>
          <div className="flex items-center gap-2 min-w-0">
            {!embeddedInSplitLayout && (
              <button
                type="button"
                onClick={onBack}
                className="touch-target w-11 h-11 min-w-[44px] min-h-[44px] -ml-2 rounded-xl flex items-center justify-center text-[var(--kora-text)] hover:bg-black/[0.06] dark:hover:bg-white/10 shrink-0"
                aria-label="설정으로 돌아가기"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <h1 className="text-[15px] font-semibold text-[var(--kora-text)] truncate">
              고급 엔진 설정
            </h1>
          </div>
          {onOpenHwAccel && (
            <button
              type="button"
              onClick={onOpenHwAccel}
              className="h-8 px-2.5 rounded-lg bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] text-[var(--kora-accent-text)] text-xs font-semibold inline-flex items-center gap-1 shrink-0"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Hexagon NPU</span>
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="max-w-2xl md:max-w-[960px] mx-auto px-4 md:px-6 lg:px-8 pt-4 pb-[max(2.5rem,var(--safe-bottom))] space-y-5">
          {/* 4-Section Slim Tab Switch (placed in scrollable body to keep header 53px fixed) */}
          <div
            role="tablist"
            aria-label="고급 설정 분류"
            className="grid grid-cols-4 gap-1 p-1 rounded-xl rona-glass-card"
          >
            {(
              [
                { id: 'engine', label: 'KV·MoE', icon: Cpu },
                { id: 'image', label: '이미지·TAE', icon: ImageIcon },
                { id: 'rag_aux', label: 'RAG·보조', icon: Brain },
                { id: 'sampling', label: '샘플링', icon: SlidersHorizontal },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`advanced-tab-${t.id}`}
                  onClick={() => setActiveTab(t.id)}
                  className={`min-h-[38px] px-2 rounded-lg text-[12px] font-semibold flex items-center justify-center gap-1 transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                      : 'text-[var(--kora-text-secondary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0 hidden sm:block" />
                  <span className="truncate">{t.label}</span>
                </button>
              );
            })}
          </div>
          {/* ==================== TAB 1: KV · MoE · 로컬 엔진 · 추측 디코딩 ==================== */}
          {activeTab === 'engine' && (
            <>
              <section className="space-y-1.5">
                <div className="px-1 flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold text-[var(--kora-text-muted)]">
                    가속 방식 · KV / MoE 캐시
                  </h2>
                  <span className="text-[12px] font-mono text-[var(--kora-accent-text)] tabular-nums">
                    예상 KV 약 {estimatedKvMB} MB
                  </span>
                </div>
                <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
                  <div className="px-3.5 py-2.5 space-y-2">
                    <HelpLabel
                      id="accel"
                      label="하드웨어 가속"
                      helpText="로컬 모델 연산에 사용할 Qualcomm Hexagon v81 NPU, GPU, CPU 연산 방식을 선택합니다."
                      openHelpId={openHelpId}
                      onToggleHelp={toggleHelp}
                    />
                    <div className="grid grid-cols-6 sm:grid-cols-5 gap-1.5 w-full">
                      {ACCEL_OPTIONS.map((opt, idx) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdateSettings({ llamaAccelerator: opt.id })}
                          className={`${
                            idx < 3 ? 'col-span-2' : 'col-span-3'
                          } sm:col-span-1 min-h-[38px] min-w-0 overflow-hidden px-2 rounded-lg text-[12px] font-semibold transition-colors whitespace-nowrap ${
                            currentAccel === opt.id
                              ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <CompactNumberRow
                    id="ngl"
                    label="GPU/NPU 오프로딩 레이어 (-ngl)"
                    help="가속기에 올릴 레이어 수이며 -1은 가능한 모든 레이어를 올립니다."
                    value={settings.nGpuLayers}
                    step={1}
                    min={-1}
                    max={256}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ nGpuLayers: Math.round(v) })}
                  />

                  <div className="px-3.5 py-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-[var(--kora-text-secondary)]">
                        KV 캐시 K 양자화 (-ctk)
                      </label>
                      <select
                        aria-label="KV 캐시 K 양자화"
                        value={settings.kvCacheTypeK}
                        onChange={(e) =>
                          onUpdateSettings({ kvCacheTypeK: e.target.value as KvCacheQuantType })
                        }
                        className="kora-input w-full h-9 px-2.5 rounded-lg text-xs font-mono"
                      >
                        {KV_QUANT_OPTIONS.map((q) => (
                          <option key={q} value={q}>
                            {q.toUpperCase()}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-[var(--kora-text-secondary)]">
                        KV 캐시 V 양자화 (-ctv)
                      </label>
                      <select
                        aria-label="KV 캐시 V 양자화"
                        value={settings.kvCacheTypeV}
                        onChange={(e) =>
                          onUpdateSettings({ kvCacheTypeV: e.target.value as KvCacheQuantType })
                        }
                        className="kora-input w-full h-9 px-2.5 rounded-lg text-xs font-mono"
                      >
                        {KV_QUANT_OPTIONS.map((q) => (
                          <option key={q} value={q}>
                            {q.toUpperCase()}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="px-3.5 py-2.5 space-y-2">
                    <HelpLabel
                      id="moeMode"
                      label="MoE 전문가 오프로딩 모드"
                      helpText="MoE 모델의 전문가 텐서를 CPU/RAM에 분산 배치해 VRAM/메모리 부족을 방지합니다."
                      openHelpId={openHelpId}
                      onToggleHelp={toggleHelp}
                    />
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 w-full">
                      {MOE_MODE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdateSettings({ llamaMoeMode: opt.id })}
                          className={`min-h-[38px] min-w-0 overflow-hidden px-2.5 rounded-lg text-[12px] font-semibold transition-colors whitespace-nowrap ${
                            (settings.llamaMoeMode || 'auto') === opt.id
                              ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {(settings.llamaMoeMode === 'partial_cpu' || (settings.llamaNCpuMoe ?? 0) > 0) && (
                    <CompactNumberRow
                      id="nCpuMoe"
                      label="CPU MoE 레이어 수 (-ncmoe)"
                      help="부분 CPU 오프로딩 시 CPU에 둘 MoE 레이어 수입니다."
                      value={settings.llamaNCpuMoe ?? 0}
                      step={1}
                      min={0}
                      max={128}
                      openHelpId={openHelpId}
                      onToggleHelp={toggleHelp}
                      onChange={(v) => onUpdateSettings({ llamaNCpuMoe: Math.max(0, Math.round(v)) })}
                    />
                  )}

                  <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <HelpLabel
                      id="flash"
                      label="Flash Attention"
                      helpText="긴 컨텍스트에서 메모리 사용량을 줄이고 속도를 높입니다."
                      openHelpId={openHelpId}
                      onToggleHelp={toggleHelp}
                    />
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: 'auto', label: '자동' },
                          { id: 'on', label: '항상 켜기' },
                          { id: 'off', label: '끄기' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdateSettings({ flashAttn: opt.id })}
                          className={`h-8 px-2.5 rounded-lg text-[12px] font-semibold transition-colors ${
                            settings.flashAttn === opt.id
                              ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <CompactToggleRow
                    id="cachePrompt"
                    label="프롬프트 KV 캐시 재사용"
                    help="매 턴 캐릭터 시트와 시스템 프롬프트 재연산을 생략해 응답 시작을 빠르게 합니다."
                    checked={Boolean(settings.cachePrompt)}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ cachePrompt: v })}
                  />
                  <CompactToggleRow
                    id="contextShift"
                    label="Context Shift 자동 슬라이딩"
                    help="컨텍스트 초과 시 앞부분을 자동으로 밀어내 대화를 끊김 없이 이어갑니다."
                    checked={Boolean(settings.contextShift)}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ contextShift: v })}
                  />
                  <CompactToggleRow
                    id="maxMem"
                    label="대용량 모델 최대 메모리 허용"
                    help="안전 메모리 제한을 완화해 더 큰 로컬 모델을 시도합니다."
                    checked={settings.llamaMaxMemoryMode !== false}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ llamaMaxMemoryMode: v })}
                  />
                  <CompactToggleRow
                    id="mmap"
                    label="mmap 메모리 매핑 사용"
                    help="OS 페이지 캐시를 공유해 빠르게 로드합니다. 일부 기기 충돌 시 끄세요."
                    checked={Boolean(settings.useMmap)}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ useMmap: v })}
                  />
                  <CompactToggleRow
                    id="mlock"
                    label="RAM 스왑 방지 잠금 (mlock)"
                    help="여유 RAM이 충분할 때 모델이 디스크로 스왑되지 않도록 고정합니다."
                    checked={Boolean(settings.useMlock)}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ useMlock: v })}
                  />
                  <CompactToggleRow
                    id="vulkanSafe"
                    label="Vulkan 안전 모드"
                    help="Adreno/Mali 드라이버 호환성을 위해 안전 연산 플래그를 적용합니다."
                    checked={settings.llamaVulkanSafeMode !== false}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ llamaVulkanSafeMode: v })}
                  />
                </div>
              </section>

              <section className="space-y-1.5">
                <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
                  스레드 · 배치 · RoPE · 비전
                </h2>
                <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
                  <CompactNumberRow
                    id="threads"
                    label="디코드 스레드 (-t, 0=자동)"
                    help="토큰 생성 단계 CPU 스레드 수이며 0은 성능 코어 기준으로 자동 설정됩니다."
                    value={settings.llamaThreads ?? 0}
                    step={1}
                    min={0}
                    max={32}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => {
                      const n = Math.max(0, Math.round(v));
                      onUpdateSettings({ llamaThreads: n, nThreads: n || settings.nThreads });
                    }}
                  />
                  <CompactNumberRow
                    id="threadsBatch"
                    label="프리필 스레드 (-tb, 0=자동)"
                    help="입력 프롬프트 처리 단계 CPU 스레드 수입니다."
                    value={settings.llamaThreadsBatch ?? 0}
                    step={1}
                    min={0}
                    max={32}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ llamaThreadsBatch: Math.max(0, Math.round(v)) })}
                  />
                  <CompactNumberRow
                    id="batch"
                    label="논리 배치 크기 (-b)"
                    help="프롬프트 처리 논리 배치 크기입니다."
                    value={settings.batchSize}
                    step={64}
                    min={32}
                    max={8192}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ batchSize: Math.round(v) })}
                  />
                  <CompactNumberRow
                    id="ubatch"
                    label="물리 uBatch (-ub)"
                    help="한 번에 연산하는 물리 마이크로배치 크기입니다."
                    value={settings.ubatchSize}
                    step={64}
                    min={32}
                    max={4096}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ ubatchSize: Math.round(v) })}
                  />
                  <CompactNumberRow
                    id="ropeScale"
                    label="RoPE Freq Scale (0=자동)"
                    help="긴 문맥 확장을 위한 RoPE 주파수 스케일입니다."
                    value={settings.ropeFreqScale}
                    step={0.1}
                    min={0}
                    max={16}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ ropeFreqScale: v })}
                  />
                  <CompactNumberRow
                    id="ropeBase"
                    label="RoPE Freq Base (0=모델 기본)"
                    help="RoPE 기본 주파수 값이며 0이면 모델 기본값을 유지합니다."
                    value={settings.ropeFreqBase}
                    step={1000}
                    min={0}
                    max={10000000}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ ropeFreqBase: v })}
                  />
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-[13px] font-medium text-[var(--kora-text)]">
                      유휴 모델 자동 언로드
                    </span>
                    <select
                      aria-label="유휴 모델 자동 언로드 시간"
                      value={typeof settings.llmIdleUnloadSec === 'number' ? settings.llmIdleUnloadSec : 60}
                      onChange={(e) => {
                        const sec = Number(e.target.value);
                        onUpdateSettings({ llmIdleUnloadSec: sec });
                        updateLocalLlmIdleUnloadSetting(sec);
                      }}
                      className="kora-input h-8 px-2.5 rounded-lg text-xs"
                    >
                      <option value={0}>즉시 해제</option>
                      <option value={30}>30초 후</option>
                      <option value={60}>1분 후</option>
                      <option value={180}>3분 후</option>
                      <option value={300}>5분 후</option>
                      <option value={-1}>계속 유지</option>
                    </select>
                  </div>
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-[13px] font-medium text-[var(--kora-text)] shrink-0">
                      비전 mmproj ({installedMmprojModels.length})
                    </span>
                    <select
                      aria-label="비전 mmproj 모델 선택"
                      value={settings.llamaMmprojModelId || ''}
                      onChange={(e) => onUpdateSettings({ llamaMmprojModelId: e.target.value })}
                      className="kora-input max-w-[200px] h-8 px-2.5 rounded-lg text-xs font-mono"
                    >
                      <option value="">자동 매칭</option>
                      {installedMmprojModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.fileName}
                        </option>
                      ))}
                      <option value="off">사용 안 함</option>
                    </select>
                  </div>
                  <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <HelpLabel
                      id="visAccel"
                      label="비전 가속"
                      helpText="이미지 분석 모델에 우선 사용할 연산 장치입니다."
                      openHelpId={openHelpId}
                      onToggleHelp={toggleHelp}
                    />
                    <div className="flex flex-wrap gap-1">
                      {VISION_ACCEL_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdateSettings({ visionAccelerator: opt.id })}
                          className={`h-8 px-2.5 rounded-lg text-[12px] font-semibold ${
                            (settings.visionAccelerator || 'auto') === opt.id
                              ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <CompactNumberRow
                    id="visMax"
                    label="전송 이미지 축소 크기 (px)"
                    help="이미지를 모델에 전달하기 전 긴 변을 이 픽셀 이하로 자동 축소합니다."
                    value={settings.visionMaxImagePx ?? 1024}
                    step={128}
                    min={256}
                    max={2048}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ visionMaxImagePx: Math.round(v) })}
                  />
                </div>
              </section>

              <section className="space-y-1.5">
                <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
                  추측 디코딩 (MTP · N-gram · Draft) · 추가 인자
                </h2>
                <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
                  <CompactToggleRow
                    id="specMtp"
                    label="MTP 추측 디코딩 (llama.cpp)"
                    help="기본 MTP 헤드 또는 외부 MTP 어시스턴트로 토큰 생성 속도를 가속합니다."
                    checked={Boolean(settings.llamaSpecMtpEnabled)}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ llamaSpecMtpEnabled: v })}
                  />
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--kora-text-secondary)]">
                      MTP 드래프트 토큰 수 (1~4)
                    </span>
                    <div className="flex items-center gap-1">
                      {([1, 2, 3, 4] as const).map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => onUpdateSettings({ llamaSpecMtpDraftMax: n })}
                          className={`h-8 w-8 rounded-lg text-xs font-mono font-semibold ${
                            (settings.llamaSpecMtpDraftMax ?? 2) === n
                              ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                  <CompactToggleRow
                    id="litertMtp"
                    label="LiteRT-LM MTP 추측 디코딩"
                    help="LiteRT-LM(.litertlm) 모델에서 추측 디코딩을 활성화합니다."
                    checked={settings.liteRtSpeculativeDecoding !== false}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ liteRtSpeculativeDecoding: v })}
                  />
                  <CompactToggleRow
                    id="specNgram"
                    label="N-gram 추측 디코딩 (--spec-type)"
                    help="반복·정형 문구 생성을 추가 모델 없이 가속합니다."
                    checked={Boolean(settings.llamaSpecNgramEnabled)}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ llamaSpecNgramEnabled: v })}
                  />
                  <div className="px-3.5 py-2.5 space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--kora-text-secondary)]">
                      드래프트 모델 (-md)
                    </label>
                    <select
                      aria-label="드래프트 모델 선택"
                      value={settings.llamaDraftModelPath || ''}
                      onChange={(e) => onUpdateSettings({ llamaDraftModelPath: e.target.value })}
                      className="kora-input w-full h-9 px-2.5 rounded-lg text-xs font-mono"
                    >
                      <option value="">사용 안 함</option>
                      {draftCandidateModels.map((m) => (
                        <option key={m.id} value={m.filePath}>
                          {m.fileName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="px-3.5 py-2.5 space-y-1.5">
                    <label htmlFor="adv-llama-extra-args" className="block text-xs font-medium text-[var(--kora-text-secondary)]">
                      추가 실행 인자 (llama.cpp)
                    </label>
                    <input
                      id="adv-llama-extra-args"
                      aria-label="추가 실행 인자"
                      type="text"
                      value={settings.llamaExtraArgs || ''}
                      onChange={(e) => onUpdateSettings({ llamaExtraArgs: e.target.value })}
                      placeholder="--draft-max 6 -ub 512"
                      className="kora-input w-full h-9 px-3 rounded-lg text-xs font-mono"
                    />
                  </div>
                </div>
              </section>

              <section className="space-y-1.5">
                <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
                  컨텍스트 보호 · 대화 템플릿 · 스트리밍
                </h2>
                <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
                  <CompactNumberRow
                    id="maxHist"
                    label="최근 전송 대화 수 (-1=전체)"
                    help="매 턴 모델에 전달할 최근 메시지 수입니다."
                    value={settings.contextMaxHistoryMessages ?? 20}
                    step={2}
                    min={-1}
                    max={200}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ contextMaxHistoryMessages: Math.round(v) })}
                  />
                  <CompactNumberRow
                    id="reserveTok"
                    label="응답 예약 토큰"
                    help="답변 생성을 위해 컨텍스트 끝부분에 남겨두는 여유 토큰 수입니다."
                    value={settings.contextReserveTokens ?? 1024}
                    step={128}
                    min={128}
                    max={16384}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ contextReserveTokens: Math.round(v) })}
                  />
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-[13px] font-medium text-[var(--kora-text)]">
                      컨텍스트 초과 정리
                    </span>
                    <select
                      aria-label="컨텍스트 초과 정리"
                      value={settings.contextOverflowStrategy || 'smart_trim'}
                      onChange={(e) =>
                        onUpdateSettings({
                          contextOverflowStrategy: e.target.value as EngineSettings['contextOverflowStrategy'],
                        })
                      }
                      className="kora-input h-8 px-2.5 rounded-lg text-xs"
                    >
                      <option value="smart_trim">오래된 대화 정리</option>
                      <option value="compact_system">시스템까지 압축</option>
                      <option value="off">자동 정리 끄기</option>
                    </select>
                  </div>
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-[13px] font-medium text-[var(--kora-text)]">
                      대화 템플릿
                    </span>
                    <select
                      aria-label="대화 템플릿"
                      value={settings.chatTemplateMode || 'auto'}
                      onChange={(e) =>
                        onUpdateSettings({
                          chatTemplateMode: e.target.value as ChatTemplatePreset,
                        })
                      }
                      className="kora-input h-8 px-2.5 rounded-lg text-xs"
                    >
                      {CHAT_TEMPLATE_OPTIONS.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <CompactToggleRow
                    id="jinja"
                    label="Jinja 템플릿 사용"
                    help="GGUF 기본 Jinja 채팅 템플릿을 활성화합니다."
                    checked={Boolean(settings.useJinja)}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ useJinja: v })}
                  />
                  <CompactToggleRow
                    id="thinking"
                    label="추론 (Thinking) 모드"
                    help="지원 모델에서 사고 과정(<think>)을 생성합니다."
                    checked={Boolean(settings.enableThinking)}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ enableThinking: v })}
                  />
                  <CompactToggleRow
                    id="stream"
                    label="SSE 실시간 스트리밍"
                    help="답변이 생성되는 즉시 글자 단위로 출력합니다."
                    checked={settings.streamEnabled !== false}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ streamEnabled: v })}
                  />
                  <CompactNumberRow
                    id="timeout"
                    label="요청 응답 대기 시간 (초)"
                    help="긴 프롬프트 처리 시 타임아웃까지 기다리는 최대 시간입니다."
                    value={settings.requestTimeoutSec ?? 180}
                    step={30}
                    min={30}
                    max={900}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ requestTimeoutSec: Math.round(v) })}
                  />
                </div>
              </section>
            </>
          )}

          {/* ==================== TAB 2: 이미지 생성 · 업스케일러 · Hexagon v81 · TAE · Hires.fix ==================== */}
          {activeTab === 'image' && (
            <>
              <section className="space-y-1.5">
                <div className="px-1 flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold text-[var(--kora-text-muted)]">
                    이미지 엔진 · Hexagon v81 · TAE
                  </h2>
                  {onOpenSdStudio && (
                    <button
                      type="button"
                      onClick={onOpenSdStudio}
                      className="h-7 px-2.5 rounded-lg bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[12px] font-semibold"
                    >
                      Lana 열기
                    </button>
                  )}
                </div>
                <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
                  <div className="px-3.5 py-2.5 space-y-2">
                    <span className="text-xs font-medium text-[var(--kora-text-secondary)]">
                      이미지 생성 엔진
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {IMAGE_BACKEND_OPTIONS.map((opt) => {
                        const selected = effectiveImageBackend === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              opt.id === 'pc_server'
                                ? onUpdateSettings({ imageBackend: 'custom_api', pcServerImageActive: true })
                                : onUpdateSettings({ imageBackend: opt.id, pcServerImageActive: false })
                            }
                            className={`h-8 px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                              selected
                                ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                                : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {selectedSdModel && (
                    <>
                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-semibold text-[var(--kora-text)] truncate">
                            활성 로컬 SD 모델 · {selectedSdModel.name}
                          </p>
                          <p className="text-[12px] text-[var(--kora-text-muted)] truncate">
                            연산 방식 {selectedSdModel.backend || 'default'} · TAE{' '}
                            {selectedSdModel.taePath ? selectedSdModel.taeDecodeMode || 'preview_only' : '미지정'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSdConfigModalOpen(true)}
                          className="h-8 px-3 rounded-lg bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] text-[var(--kora-accent-text)] text-xs font-semibold inline-flex items-center gap-1 shrink-0"
                        >
                          <Settings2 className="w-3.5 h-3.5" />
                          <span>세부 설정</span>
                        </button>
                      </div>

                      <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--kora-text-secondary)]">
                          이미지 연산 방식 (Hexagon v81)
                        </span>
                        <div className="flex flex-wrap gap-1">
                          {(
                            [
                              { id: 'default', label: '기본' },
                              { id: 'hexagon', label: 'Hexagon v81 NPU' },
                              { id: 'vulkan', label: 'Vulkan' },
                              { id: 'cpu', label: 'CPU' },
                            ] as const
                          ).map((b) => (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => patchSelectedSdModel({ backend: b.id })}
                              className={`h-8 px-2.5 rounded-lg text-[12px] font-semibold ${
                                (selectedSdModel.backend || 'default') === b.id
                                  ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                                  : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
                              }`}
                            >
                              {b.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <HelpLabel
                          id="taeMode"
                          label="TAE 디코드 모드"
                          helpText="TAE(Tiny AutoEncoder)가 연결된 모델에서 실시간 프리뷰만 사용할지 최종 출력까지 고속 디코딩할지 설정합니다."
                          openHelpId={openHelpId}
                          onToggleHelp={toggleHelp}
                        />
                        <div className="flex items-center gap-1">
                          {(
                            [
                              { id: 'preview_only', label: '프리뷰 전용 (원본 VAE 출력)' },
                              { id: 'fast_decode', label: '고속 디코드 (TAE 출력)' },
                            ] as Array<{ id: SdTaeDecodeMode; label: string }>
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => patchSelectedSdModel({ taeDecodeMode: opt.id })}
                              className={`h-8 px-2.5 rounded-lg text-[12px] font-semibold ${
                                (selectedSdModel.taeDecodeMode || 'preview_only') === opt.id
                                  ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                                  : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </section>

              {/* Upscaler & Hires.fix */}
              <section className="space-y-1.5">
                <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
                  업스케일러 · Hires.fix 고해상도 보정
                </h2>
                <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
                  <CompactToggleRow
                    id="autoUpscale"
                    label="생성 후 자동 업스케일"
                    help="생성 완료된 이미지를 자동으로 2배 또는 4배 업스케일합니다."
                    checked={Boolean(sdStudio.autoUpscale)}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => patchSdStudio({ autoUpscale: v })}
                  />
                  {sdStudio.autoUpscale && (
                    <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--kora-text-secondary)]">
                        자동 업스케일 배율
                      </span>
                      <div className="flex items-center gap-1">
                        {([2, 4] as const).map((sc) => (
                          <button
                            key={sc}
                            type="button"
                            onClick={() => patchSdStudio({ autoUpscaleScale: sc })}
                            className={`h-8 px-3 rounded-lg text-xs font-semibold ${
                              (sdStudio.autoUpscaleScale === 4 ? 4 : 2) === sc
                                ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                                : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
                            }`}
                          >
                            {sc}x
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <CompactToggleRow
                    id="hiresFix"
                    label="Hires.fix 활성화"
                    help="1차 생성 후 잠재 공간(Latent) 또는 업스케일러(ESRGAN)로 2차 정밀 디노이즈를 수행합니다."
                    checked={hiresOn}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) =>
                      patchSdStudio({
                        hiresFix: {
                          ...hiresFix,
                          enabled: v ? 'on' : 'off',
                        },
                      })
                    }
                  />

                  {hiresOn && (
                    <>
                      <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--kora-text-secondary)]">
                          Hires.fix 업스케일 방식
                        </span>
                        <div className="flex items-center gap-1">
                          {(
                            [
                              { id: 'latent', label: '잠재 보간 (Latent)' },
                              { id: 'esrgan', label: '업스케일러 모델 (ESRGAN)' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                patchSdStudio({
                                  hiresFix: { ...hiresFix, upscaler: opt.id },
                                })
                              }
                              className={`h-8 px-2.5 rounded-lg text-[12px] font-semibold ${
                                hiresMode === opt.id
                                  ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                                  : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--kora-text-secondary)]">
                          Hires.fix 배율
                        </span>
                        <div className="flex items-center gap-1">
                          {([1.5, 2] as const).map((sc) => (
                            <button
                              key={sc}
                              type="button"
                              onClick={() =>
                                patchSdStudio({
                                  hiresFix: { ...hiresFix, scale: sc },
                                })
                              }
                              className={`h-8 px-3 rounded-lg text-xs font-semibold ${
                                (hiresFix.scale === 2 ? 2 : 1.5) === sc
                                  ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                                  : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-secondary)]'
                              }`}
                            >
                              {sc}x
                            </button>
                          ))}
                        </div>
                      </div>

                      <CompactNumberRow
                        id="hiresDenoise"
                        label="Hires.fix 디노이즈 강도"
                        help="2차 패스 변화량입니다 (권장 0.35 ~ 0.55)."
                        value={hiresFix.denoisingStrength ?? 0.45}
                        step={0.05}
                        min={0.1}
                        max={0.95}
                        openHelpId={openHelpId}
                        onToggleHelp={toggleHelp}
                        onChange={(v) =>
                          patchSdStudio({
                            hiresFix: { ...hiresFix, denoisingStrength: v },
                          })
                        }
                      />
                      <CompactNumberRow
                        id="hiresSteps"
                        label="Hires.fix 스텝 수 (0=자동)"
                        help="0이면 기본 생성 스텝의 절반을 자동 사용합니다."
                        value={hiresFix.steps ?? 0}
                        step={1}
                        min={0}
                        max={60}
                        openHelpId={openHelpId}
                        onToggleHelp={toggleHelp}
                        onChange={(v) =>
                          patchSdStudio({
                            hiresFix: { ...hiresFix, steps: Math.max(0, Math.round(v)) },
                          })
                        }
                      />
                      <CompactNumberRow
                        id="hiresTile"
                        label="업스케일 타일 크기 (px)"
                        help="메모리 절약을 위한 업스케일러 타일 분할 크기입니다 (권장 128~512)."
                        value={hiresFix.tileSize ?? 256}
                        step={32}
                        min={32}
                        max={1024}
                        openHelpId={openHelpId}
                        onToggleHelp={toggleHelp}
                        onChange={(v) =>
                          patchSdStudio({
                            hiresFix: { ...hiresFix, tileSize: Math.max(32, Math.round(v)) },
                          })
                        }
                      />
                    </>
                  )}

                  <div className="px-3.5 py-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label htmlFor="adv-local-upscaler" className="block text-xs font-medium text-[var(--kora-text-secondary)]">
                        로컬 업스케일러 경로 / 모델명
                      </label>
                      <input
                        id="adv-local-upscaler"
                        aria-label="로컬 업스케일러 경로 및 모델명"
                        type="text"
                        value={hiresFix.upscalerModel || ''}
                        onChange={(e) =>
                          patchSdStudio({
                            hiresFix: { ...hiresFix, upscalerModel: e.target.value },
                          })
                        }
                        placeholder="RealESRGAN_x4plus_anime_6B.pth"
                        className="kora-input w-full h-9 px-2.5 rounded-lg text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="adv-pc-upscaler" className="block text-xs font-medium text-[var(--kora-text-secondary)]">
                        PC 서버 업스케일러 모델
                      </label>
                      <input
                        id="adv-pc-upscaler"
                        aria-label="PC 서버 업스케일러 모델"
                        type="text"
                        value={settings.pcServerSdUpscalerModel || ''}
                        onChange={(e) =>
                          onUpdateSettings({ pcServerSdUpscalerModel: e.target.value })
                        }
                        placeholder="4x-UltraSharp / RealESRGAN"
                        className="kora-input w-full h-9 px-2.5 rounded-lg text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>
              </section>

              {/* Base Generation Parameters & DiT Step Cache / Flow Shift / SLG */}
              <section className="space-y-1.5">
                <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
                  해상도 · DiT 스텝 캐시 · Flow Shift · SLG
                </h2>
                <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
                  <div className="px-3.5 py-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <label className="space-y-1">
                      <span className="block text-[12px] text-[var(--kora-text-muted)]">가로</span>
                      <input
                        type="number"
                        step={64}
                        min={256}
                        max={2048}
                        value={settings.imgWidth}
                        onChange={(e) => onUpdateSettings({ imgWidth: Number(e.target.value) || 832 })}
                        className="kora-input w-full h-8 px-2 rounded-lg text-xs font-mono tabular-nums"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[12px] text-[var(--kora-text-muted)]">세로</span>
                      <input
                        type="number"
                        step={64}
                        min={256}
                        max={2048}
                        value={settings.imgHeight}
                        onChange={(e) => onUpdateSettings({ imgHeight: Number(e.target.value) || 1216 })}
                        className="kora-input w-full h-8 px-2 rounded-lg text-xs font-mono tabular-nums"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[12px] text-[var(--kora-text-muted)]">스텝</span>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={settings.imgSteps}
                        onChange={(e) => onUpdateSettings({ imgSteps: Number(e.target.value) || 28 })}
                        className="kora-input w-full h-8 px-2 rounded-lg text-xs font-mono tabular-nums"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[12px] text-[var(--kora-text-muted)]">CFG</span>
                      <input
                        type="number"
                        step={0.5}
                        min={0}
                        max={30}
                        value={settings.imgCfgScale}
                        onChange={(e) => onUpdateSettings({ imgCfgScale: Number(e.target.value) })}
                        className="kora-input w-full h-8 px-2 rounded-lg text-xs font-mono tabular-nums"
                      />
                    </label>
                  </div>

                  <div className="px-3.5 py-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="block text-[12px] text-[var(--kora-text-muted)]">샘플러</span>
                      <input
                        type="text"
                        value={settings.imgSampler}
                        onChange={(e) => onUpdateSettings({ imgSampler: e.target.value })}
                        placeholder="euler_ancestral / dpmpp_2m"
                        className="kora-input w-full h-8 px-2.5 rounded-lg text-xs font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[12px] text-[var(--kora-text-muted)]">스케줄러</span>
                      <input
                        type="text"
                        value={settings.imgScheduler}
                        onChange={(e) => onUpdateSettings({ imgScheduler: e.target.value })}
                        placeholder="karras / normal / simple"
                        className="kora-input w-full h-8 px-2.5 rounded-lg text-xs font-mono"
                      />
                    </label>
                  </div>

                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-[13px] font-medium text-[var(--kora-text)]">
                      DiT 스텝 캐시 (Step Cache)
                    </span>
                    <select
                      aria-label="DiT 스텝 캐시 모드 선택"
                      value={currentStepCache}
                      onChange={(e) =>
                        patchSdStudio({
                          stepCache: {
                            ...sdStudio.stepCache,
                            mode: normalizeSdStepCacheMode(e.target.value),
                          },
                        })
                      }
                      className="kora-input h-8 px-2.5 rounded-lg text-xs"
                    >
                      {SD_STEP_CACHE_MODES.map((m) => (
                        <option key={m} value={m}>
                          {SD_STEP_CACHE_LABELS[m] || m}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div data-testid="dit-advanced-sampling-helpers" className="divide-y divide-[var(--kora-border)]">
                  <div data-testid="dit-auto-flow-shift-toggle">
                    <CompactToggleRow
                      id="autoFlowShift"
                      label={`해상도 비례 Flow Shift 자동 보정 (${adaptiveFlowPreview})`}
                      help="DiT 계열 모델 생성 시 해상도에 맞춰 Flow Shift를 자동 보정합니다."
                      checked={advSampling.autoFlowShift === true}
                      openHelpId={openHelpId}
                      onToggleHelp={toggleHelp}
                      onChange={(v) =>
                        patchSdStudio({
                          advancedSampling: { ...advSampling, autoFlowShift: v },
                        })
                      }
                    />
                  </div>

                  <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-[var(--kora-text)]">
                        SLG (Skip Layer Guidance)
                      </p>
                      <p className="text-[12px] text-[var(--kora-text-muted)]">
                        {typeof slgCfg.scale === 'number' && slgCfg.scale > 0
                          ? `scale ${slgCfg.scale} · layers ${slgCfg.skipLayers || '기본'}`
                          : 'MOSS-Image 등 DiT 세부 묘사 강화 프리셋'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        data-testid="dit-moss-slg-apply-btn"
                        onClick={() =>
                          patchSdStudio({
                            slg: {
                              scale: MOSS_RECOMMENDED_SLG.scale,
                              skipLayers: MOSS_RECOMMENDED_SLG.skipLayers,
                              layerStart: MOSS_RECOMMENDED_SLG.layerStart,
                              layerEnd: MOSS_RECOMMENDED_SLG.layerEnd,
                            },
                          })
                        }
                        className={`h-8 px-2.5 rounded-lg text-xs font-semibold ${
                          isMossSlgApplied
                            ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                            : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text)]'
                        }`}
                      >
                        MOSS 권장 SLG
                      </button>
                      {typeof slgCfg.scale === 'number' && slgCfg.scale > 0 && (
                        <button
                          type="button"
                          onClick={() => patchSdStudio({ slg: {} })}
                          className="h-8 px-2.5 rounded-lg bg-rose-500/12 text-rose-500 text-xs font-semibold"
                        >
                          해제
                        </button>
                      )}
                    </div>
                  </div>
                  </div>

                  <div className="px-3.5 py-2.5 space-y-1.5">
                    <label htmlFor="adv-default-negative-prompt" className="block text-xs font-medium text-[var(--kora-text-secondary)]">
                      기본 Negative 프롬프트
                    </label>
                    <textarea
                      id="adv-default-negative-prompt"
                      aria-label="기본 Negative 프롬프트"
                      rows={2}
                      value={settings.imgNegativePrompt || ''}
                      onChange={(e) => onUpdateSettings({ imgNegativePrompt: e.target.value })}
                      placeholder="lowres, worst quality, bad anatomy..."
                      className="kora-input w-full px-3 py-2 rounded-lg text-xs font-mono resize-y"
                    />
                  </div>

                  <CompactToggleRow
                    id="comfyPreserveNeg"
                    label="ComfyUI 워크플로우 원본 Negative 유지"
                    help="켜 두면 ComfyUI JSON 워크플로우의 부정 프롬프트를 덮어쓰지 않고 보존합니다."
                    checked={settings.comfyPreserveWorkflowNegative !== false}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ comfyPreserveWorkflowNegative: v })}
                  />
                </div>
              </section>
            </>
          )}

          {/* ==================== TAB 3: 보조 모델 라우팅 · RAG · 장기 기억 ==================== */}
          {activeTab === 'rag_aux' && (
            <>
              <section className="space-y-1.5">
                <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
                  작업별 보조 모델 · RAM 보호
                </h2>
                <AuxiliaryRoutingSettingsCard
                  settings={settings}
                  models={models}
                  onUpdateRouting={(next) => onUpdateSettings({ auxiliaryModelRouting: next })}
                />
              </section>

              <section className="space-y-1.5">
                <div className="px-1 flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold text-[var(--kora-text-muted)]">
                    장기 기억 · 시맨틱 RAG · 한국어 임베딩
                  </h2>
                  {onOpenLtmView && (
                    <button
                      type="button"
                      onClick={onOpenLtmView}
                      className="h-7 px-2.5 rounded-lg bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[12px] font-semibold inline-flex items-center gap-1"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>기억 별자리 ({ltmMemoryCount})</span>
                    </button>
                  )}
                </div>
                <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
                  <CompactToggleRow
                    id="ltmEnabled"
                    label="대화 시 장기 기억 자동 주입"
                    help="질문과 관련된 핵심 기억을 대화 프롬프트에 자동 반영합니다."
                    checked={Boolean(ltmSettings.enabled)}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateLtmSettings?.({ enabled: v })}
                  />
                  <CompactToggleRow
                    id="ltmAuto"
                    label="턴 주기 자동 기억 추출"
                    help="설정한 턴 간격마다 사건·감정·관계·사실을 장기 기억 노드로 자동 추출합니다."
                    checked={Boolean(ltmSettings.autoSummarize)}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateLtmSettings?.({ autoSummarize: v })}
                  />
                  <CompactNumberRow
                    id="ltmInterval"
                    label="자동 추출 주기 (턴)"
                    help="2 ~ 20턴 사이로 자동 요약 주기를 지정합니다."
                    value={clampLtmTurnInterval(ltmSettings.turnInterval)}
                    step={1}
                    min={2}
                    max={20}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) =>
                      onUpdateLtmSettings?.({ turnInterval: clampLtmTurnInterval(v) })
                    }
                  />
                  <CompactNumberRow
                    id="ltmMaxInject"
                    label="최대 주입 기억 수"
                    help="한 턴에 주입할 최대 장기 기억 개수입니다 (1 ~ 12)."
                    value={ltmSettings.maxInjectedMemories}
                    step={1}
                    min={1}
                    max={12}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) =>
                      onUpdateLtmSettings?.({
                        maxInjectedMemories: Math.min(12, Math.max(1, Math.round(v))),
                      })
                    }
                  />
                  <CompactToggleRow
                    id="ltmCharToChar"
                    label="1:1 대화에 캐릭터 간 기억 포함"
                    help="그룹 대화에서 형성된 캐릭터 간 관계 기억을 1:1 대화에도 반영합니다."
                    checked={Boolean(ltmSettings.includeCharToCharInSolo)}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateLtmSettings?.({ includeCharToCharInSolo: v })}
                  />
                  <CompactToggleRow
                    id="semRag"
                    label="로어북 · LTM 시맨틱 RAG 리랭킹"
                    help="한국어 자모·바이그램 + 벡터 하이브리드 검색으로 관련 문맥을 정밀 정렬합니다."
                    checked={mlKitCfg.enableSemanticRagRerank !== false}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) =>
                      onUpdateSettings({
                        mlKitGenAi: { ...mlKitCfg, enableSemanticRagRerank: v },
                      })
                    }
                  />
                  <CompactToggleRow
                    id="semGallery"
                    label="통합 갤러리 시맨틱 검색"
                    help="자연어 의미 기반으로 저장된 이미지·프롬프트를 검색합니다."
                    checked={mlKitCfg.enableSemanticGallerySearch !== false}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) =>
                      onUpdateSettings({
                        mlKitGenAi: { ...mlKitCfg, enableSemanticGallerySearch: v },
                      })
                    }
                  />
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-[13px] font-medium text-[var(--kora-text)]">
                      한국어 임베딩 라우팅
                    </span>
                    <select
                      aria-label="한국어 임베딩 프로바이더 선택"
                      value={embeddingCfg.provider || 'auto_korean_best'}
                      onChange={(e) =>
                        onUpdateSettings({
                          embeddingRouting: {
                            ...embeddingCfg,
                            provider: e.target.value as EmbeddingProviderChoice,
                          },
                        })
                      }
                      className="kora-input h-8 px-2.5 rounded-lg text-xs max-w-[200px]"
                    >
                      {EMBEDDING_PROVIDER_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </section>

              <KnowledgeDocumentPanel
                scope="global"
                settings={settings}
                onUpdateSettings={onUpdateSettings}
                showPcEmbeddingCard={true}
              />
            </>
          )}

          {/* ==================== TAB 4: 샘플링 · 반복 제어 ==================== */}
          {activeTab === 'sampling' && (
            <>
              <section className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {allPresets.map((preset) => {
                    const active =
                      Math.abs(settings.temperature - preset.values.temperature) < 0.01 &&
                      Math.abs(settings.topP - preset.values.topP) < 0.01;
                    return (
                      <div key={preset.id} className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => applyPreset(preset)}
                          className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors ${
                            active
                              ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'rona-glass-card text-[var(--kora-text-secondary)]'
                          }`}
                        >
                          {preset.label}
                        </button>
                        {!preset.builtin && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCustomPreset(preset.id)}
                            aria-label={`${preset.label} 삭제`}
                            className="w-7 h-7 rounded-lg flex items-center justify-center text-rose-500 hover:bg-rose-500/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setNewPresetOpen((v) => !v)}
                    className="h-8 px-3 rounded-lg bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>새로 만들기</span>
                  </button>
                </div>
                {newPresetOpen && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      aria-label="새 샘플링 프리셋 이름"
                      value={newPresetName}
                      onChange={(e) => setNewPresetName(e.target.value)}
                      placeholder="현재 수치로 저장할 프리셋 이름"
                      className="kora-input flex-1 min-w-0 h-9 px-3 rounded-lg text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleSaveCustomPreset}
                      className="h-9 px-3.5 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold"
                    >
                      저장
                    </button>
                  </div>
                )}
              </section>

              <section className="space-y-1.5">
                <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">샘플링</h2>
                <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
                  <CompactNumberRow
                    id="temp"
                    label="Temperature"
                    help="값이 높을수록 답변 표현이 다양해지고, 낮을수록 일관되고 정확해집니다."
                    value={settings.temperature}
                    step={0.05}
                    min={0}
                    max={2}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ temperature: v })}
                  />
                  <CompactNumberRow
                    id="dynatemp"
                    label="동적 온도 범위"
                    help="문맥 불확실성에 따라 온도를 자동으로 조절하는 변동 폭입니다."
                    value={settings.dynatempRange}
                    step={0.05}
                    min={0}
                    max={2}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ dynatempRange: v })}
                  />
                  <CompactNumberRow
                    id="topP"
                    label="Top P"
                    help="누적 확률 상위 구간 안의 후보 단어만 선택하도록 제한합니다."
                    value={settings.topP}
                    step={0.02}
                    min={0}
                    max={1}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ topP: v })}
                  />
                  <CompactNumberRow
                    id="topK"
                    label="Top K"
                    help="매 단계에서 확률이 가장 높은 K개 단어만 후보로 남깁니다."
                    value={settings.topK}
                    step={1}
                    min={0}
                    max={200}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ topK: Math.round(v) })}
                  />
                  <CompactNumberRow
                    id="minP"
                    label="Min P"
                    help="최고 확률 단어 대비 최소 비율 미만인 엉뚱한 단어를 걸러냅니다."
                    value={settings.minP}
                    step={0.01}
                    min={0}
                    max={1}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ minP: v })}
                  />
                  <CompactNumberRow
                    id="ctx"
                    label="컨텍스트 길이"
                    help="모델이 한 번에 기억할 수 있는 최대 대화 토큰 길이입니다."
                    value={settings.contextSize}
                    step={1024}
                    min={1024}
                    max={131072}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ contextSize: Math.round(v) })}
                  />
                  <CompactNumberRow
                    id="maxTok"
                    label="최대 응답 길이"
                    help="한 번의 응답에서 생성할 최대 토큰 수이며 -1은 제한 없음입니다."
                    value={settings.maxTokens}
                    step={128}
                    min={-1}
                    max={32768}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ maxTokens: Math.round(v) })}
                  />
                  <CompactNumberRow
                    id="xtcProb"
                    label="XTC 확률"
                    help="진부한 상위 표현을 일정 확률로 제외해 문체를 신선하게 만듭니다."
                    value={settings.xtcProbability}
                    step={0.05}
                    min={0}
                    max={1}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ xtcProbability: v })}
                  />
                  <CompactNumberRow
                    id="xtcThresh"
                    label="XTC 임계값"
                    help="XTC 제외 대상이 되는 최소 단어 확률 기준선입니다."
                    value={settings.xtcThreshold}
                    step={0.05}
                    min={0}
                    max={0.5}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ xtcThreshold: v })}
                  />
                  <CompactNumberRow
                    id="mirostat"
                    label="Mirostat 모드 (0/1/2)"
                    help="출력 엔트로피를 일정하게 유지하는 샘플링 모드입니다 (0=끔)."
                    value={settings.mirostat}
                    step={1}
                    min={0}
                    max={2}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ mirostat: Math.max(0, Math.min(2, Math.round(v))) as 0 | 1 | 2 })}
                  />
                </div>
              </section>

              <section className="space-y-1.5">
                <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">반복 제어</h2>
                <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
                  <CompactNumberRow
                    id="repPen"
                    label="반복 페널티"
                    help="최근 등장한 단어를 다시 쓰지 않도록 억제하는 강도입니다."
                    value={settings.repeatPenalty}
                    step={0.02}
                    min={1}
                    max={2}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ repeatPenalty: v })}
                  />
                  <CompactNumberRow
                    id="dryMult"
                    label="DRY 배수"
                    help="같은 문장 패턴이 반복될 때 감점을 부여하는 강도이며 0이면 꺼집니다."
                    value={settings.dryMultiplier}
                    step={0.1}
                    min={0}
                    max={3}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ dryMultiplier: v })}
                  />
                  <CompactNumberRow
                    id="dryBase"
                    label="DRY 기본값"
                    help="연속 반복 길이가 길어질수록 감점을 키우는 지수 밑값입니다."
                    value={settings.dryBase}
                    step={0.05}
                    min={1}
                    max={3}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ dryBase: v })}
                  />
                  <CompactNumberRow
                    id="dryAllow"
                    label="DRY 허용 길이"
                    help="감점을 적용하지 않고 허용할 짧은 구절 반복 길이입니다."
                    value={settings.dryAllowedLength}
                    step={1}
                    min={1}
                    max={16}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ dryAllowedLength: Math.round(v) })}
                  />
                  <CompactNumberRow
                    id="repRange"
                    label="반복 페널티 범위"
                    help="반복 검사를 수행할 최근 토큰 길이입니다."
                    value={settings.repeatPenaltyRange}
                    step={16}
                    min={0}
                    max={2048}
                    openHelpId={openHelpId}
                    onToggleHelp={toggleHelp}
                    onChange={(v) => onUpdateSettings({ repeatPenaltyRange: Math.round(v) })}
                  />
                </div>
              </section>
            </>
          )}

          {/* Diagnostic Log Share */}
          <section>
            <button
              type="button"
              onClick={() => void handleShareDiagnostics()}
              className="w-full h-10 px-4 rounded-xl rona-glass-interactive text-xs font-semibold text-[var(--kora-text)] flex items-center justify-center gap-2"
            >
              <Share2 className="w-3.5 h-3.5 text-[var(--kora-accent-text)]" />
              <span>진단 로그 공유</span>
            </button>
          </section>
        </div>
      </div>

      {/* Full Local SD Model Config Modal (TAE / VAE / Encoders / LoRA / Hexagon v81) */}
      {sdConfigModalOpen && selectedSdModel && (
        <Suspense fallback={null}>
          <SdModelConfigModal
            open={sdConfigModalOpen}
            model={selectedSdModel}
            sharedPaths={sdStudio.sharedPaths}
            existingModels={sdStudio.models}
            localModels={models}
            onOpenModelHub={onOpenModelHub}
            onClose={() => setSdConfigModalOpen(false)}
            onSave={(updated) => {
              const nextModels = sdStudio.models.map((m) =>
                m.id === updated.id ? updated : m
              );
              onUpdateSettings({
                sdStudio: {
                  ...sdStudio,
                  models: nextModels,
                },
              });
              syncSdModelsRegistry(nextModels, settings.activeLoras || []);
              setSdConfigModalOpen(false);
            }}
          />
        </Suspense>
      )}

      {shareToast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-slate-900/95 border border-white/15 text-slate-100 text-xs font-semibold shadow-lg">
          {shareToast}
        </div>
      )}
    </div>
  );
};
