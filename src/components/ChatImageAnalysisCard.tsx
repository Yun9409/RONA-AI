import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Eye,
  Layers,
  RefreshCw,
  Sparkles,
  Square,
  UserCheck,
  Wand2,
} from 'lucide-react';
import type {
  EngineSettings,
  ExtractedImageMeta,
  LocalModel,
  VisionAspectRatio,
  VisionReversePromptResult,
} from '../types/studio';
import {
  matchComfyAssetInCache,
  type ComfyPcWorkflowSchemaCache,
} from '../utils/modelHubAndComfy';
import {
  analyzeImageWithVisionLlm,
  getVisionAspectDimensions,
} from '../utils/imageVisionAnalyzer';
import { MlKitImageDescribeButton } from './MlKitAssistWidgets';
import { PromptTagAutocompleteDropdown, useTagInputFocus } from './TagAutocompletePanel';

interface ChatImageAnalysisCardProps {
  imageDataUrl: string;
  meta: ExtractedImageMeta;
  visionAnalysis?: VisionReversePromptResult | null;
  userContextText?: string;
  settings: EngineSettings;
  models: LocalModel[];
  comfySchemaCache?: ComfyPcWorkflowSchemaCache | null;
  isGeneratingImage?: boolean;
  onOpenMetaGenerate: (meta: ExtractedImageMeta) => void;
  onGenerateFromVision: (analysis: VisionReversePromptResult) => void;
  onVisionAnalyzed: (analysis: VisionReversePromptResult) => void;
  onApplyToCharacter: (payload: {
    positivePrompt: string;
    meta?: ExtractedImageMeta;
  }) => void;
  onOpenModelSheet?: () => void;
  compact?: boolean;
}

const FORMAT_BADGE_MAP: Record<
  ExtractedImageMeta['sourceFormat'],
  { label: string; className: string }
> = {
  comfyui: {
    label: 'ComfyUI',
    className:
      'bg-emerald-500/14 text-emerald-700 dark:text-emerald-300 border-emerald-500/35',
  },
  a1111: {
    label: 'A1111 · Forge',
    className: 'bg-sky-500/14 text-sky-700 dark:text-sky-300 border-sky-500/35',
  },
  novelai: {
    label: 'NovelAI',
    className:
      'bg-violet-500/14 text-violet-700 dark:text-violet-300 border-violet-500/35',
  },
  unknown: {
    label: '메타데이터',
    className:
      'bg-slate-500/14 text-slate-700 dark:text-slate-300 border-slate-400/35',
  },
};

const ROLE_SHORT_LABEL: Record<string, string> = {
  checkpoint: 'CKPT',
  unet: 'UNET',
  clip: 'CLIP',
  vae: 'VAE',
  model: 'MODEL',
};

function formatLoraStrength(strength: number, strengthClip?: number): string {
  const fmt = (n: number) => Number(n.toFixed(2)).toString();
  if (
    strengthClip !== undefined &&
    Number.isFinite(strengthClip) &&
    Math.abs(strengthClip - strength) > 0.005
  ) {
    return `M:${fmt(strength)} · C:${fmt(strengthClip)}`;
  }
  return `×${fmt(strength)}`;
}

function buildFullCopyText(meta: ExtractedImageMeta): string {
  const lines: string[] = [];
  if (meta.positivePrompt) {
    lines.push(meta.positivePrompt);
  }
  if (meta.negativePrompt) {
    lines.push(`Negative prompt: ${meta.negativePrompt}`);
  }
  const params: string[] = [];
  if (meta.steps !== undefined) params.push(`Steps: ${meta.steps}`);
  if (meta.sampler) params.push(`Sampler: ${meta.sampler}`);
  if (meta.scheduler) params.push(`Schedule type: ${meta.scheduler}`);
  if (meta.cfgScale !== undefined) params.push(`CFG scale: ${meta.cfgScale}`);
  if (meta.seed !== undefined) params.push(`Seed: ${meta.seed}`);
  if (meta.width && meta.height) params.push(`Size: ${meta.width}x${meta.height}`);
  if (meta.model) params.push(`Model: ${meta.model}`);
  if (meta.loras.length > 0) {
    const loraSummary = meta.loras
      .filter((l) => l.enabled)
      .map((l) => `<lora:${l.name}:${l.strength}>`)
      .join(' ');
    if (loraSummary) params.push(`LoRAs: ${loraSummary}`);
  }
  if (params.length > 0) {
    lines.push(params.join(', '));
  }
  return lines.join('\n');
}

export const ChatImageAnalysisCard: React.FC<ChatImageAnalysisCardProps> = ({
  imageDataUrl,
  meta,
  visionAnalysis,
  userContextText = '',
  settings,
  models,
  comfySchemaCache,
  isGeneratingImage = false,
  onOpenMetaGenerate,
  onGenerateFromVision,
  onVisionAnalyzed,
  onApplyToCharacter,
  onOpenModelSheet,
  compact = false,
}) => {
  const [promptsExpanded, setPromptsExpanded] = useState(false);
  const [copiedMode, setCopiedMode] = useState<'positive' | 'all' | null>(null);

  // Vision analysis local draft & request state (Case B)
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeStatus, setAnalyzeStatus] = useState<string | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [hintDraft, setHintDraft] = useState(userContextText.trim());
  const [hintManuallyEdited, setHintManuallyEdited] = useState(false);
  const [draftAnalysis, setDraftAnalysis] = useState<VisionReversePromptResult | null>(
    visionAnalysis || null
  );
  const [mlKitDesc, setMlKitDesc] = useState<string>('');
  const analyzeAbortRef = useRef<AbortController | null>(null);
  const {
    focusedField: tagFocusField,
    setFocusedField: setTagFocusField,
    cursorPos: tagCursorPos,
    setCursorPos: setTagCursorPos,
    syncCursor: syncTagCursor,
    handleFocus: handleTagFocus,
    handleBlur: handleTagBlur,
    markDropdownInteraction: markTagDropdownInteraction,
  } = useTagInputFocus<'positive' | 'negative'>();

  useEffect(() => {
    setDraftAnalysis(visionAnalysis || null);
  }, [visionAnalysis]);

  useEffect(() => {
    if (!hintManuallyEdited) {
      setHintDraft(userContextText.trim());
    }
  }, [userContextText, hintManuallyEdited]);

  useEffect(() => {
    return () => {
      analyzeAbortRef.current?.abort();
    };
  }, []);

  const comfyCandidateModels = useMemo(() => {
    if (!comfySchemaCache) return [] as string[];
    return Array.from(
      new Set([
        ...(comfySchemaCache.folderFallbacks?.checkpoints || []),
        ...(comfySchemaCache.folderFallbacks?.unets || []),
      ])
    );
  }, [comfySchemaCache]);

  const comfyCandidateLoras = useMemo(
    () => comfySchemaCache?.loras || comfySchemaCache?.folderFallbacks?.loras || [],
    [comfySchemaCache]
  );

  const isComfyBackend = settings.imageBackend === 'comfyui';
  const hasComfyCache = Boolean(
    isComfyBackend &&
      comfySchemaCache &&
      (comfyCandidateModels.length > 0 || comfyCandidateLoras.length > 0)
  );

  const primaryModelMissingOnPc = useMemo(() => {
    if (!hasComfyCache || !meta.model || comfyCandidateModels.length === 0) return false;
    return !matchComfyAssetInCache(meta.model, comfyCandidateModels);
  }, [hasComfyCache, meta.model, comfyCandidateModels]);

  const handleCopy = async (mode: 'positive' | 'all', text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMode(mode);
      window.setTimeout(() => setCopiedMode((c) => (c === mode ? null : c)), 1800);
    } catch {
      // Ignore clipboard permission failure
    }
  };

  const handleRunVisionAnalyze = async () => {
    if (analyzing) return;
    const ctrl = new AbortController();
    analyzeAbortRef.current = ctrl;
    setAnalyzing(true);
    setAnalyzeError(null);
    setAnalyzeStatus('비전 모델 준비 중...');
    try {
      const effectiveHint = (hintDraft || userContextText).trim();
      const result = await analyzeImageWithVisionLlm({
        settings,
        models,
        imageDataUrl,
        userModificationHint: effectiveHint || undefined,
        signal: ctrl.signal,
        onStatus: (msg) => setAnalyzeStatus(msg),
      });
      if (ctrl.signal.aborted) return;
      setDraftAnalysis(result);
      onVisionAnalyzed(result);
    } catch (err) {
      if (ctrl.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        return;
      }
      setAnalyzeError(
        err instanceof Error ? err.message : '이미지 비전 분석 중 오류가 발생했습니다.'
      );
    } finally {
      if (analyzeAbortRef.current === ctrl) {
        analyzeAbortRef.current = null;
      }
      setAnalyzing(false);
      setAnalyzeStatus(null);
    }
  };

  const paramSummaryParts = useMemo(() => {
    const parts: string[] = [];
    if (meta.width && meta.height) parts.push(`${meta.width}×${meta.height}`);
    if (meta.steps !== undefined) parts.push(`${meta.steps} steps`);
    if (meta.cfgScale !== undefined) parts.push(`CFG ${meta.cfgScale}`);
    if (meta.sampler) parts.push(meta.sampler);
    if (meta.scheduler) parts.push(meta.scheduler);
    if (meta.seed !== undefined) parts.push(`Seed ${meta.seed}`);
    return parts;
  }, [meta]);

  // ============================================================================
  // Case A: Metadata Detected
  // ============================================================================
  if (meta.hasMetadata) {
    const fmt = FORMAT_BADGE_MAP[meta.sourceFormat] || FORMAT_BADGE_MAP.unknown;
    const extraModels = meta.models.filter(
      (m) => m.name !== meta.model && (m.role === 'clip' || m.role === 'vae' || m.role === 'unet')
    );

    return (
      <div
        className={`mt-2 rounded-xl border border-slate-200/75 dark:border-white/[0.12] bg-white/92 dark:bg-slate-900/86 backdrop-blur-md text-slate-800 dark:text-slate-100 shadow-sm text-left ${
          compact ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'
        }`}
      >
        {/* Header Badges: Format + Model */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span
              className={`px-2 py-0.5 rounded-md border text-[12px] font-bold tracking-tight shrink-0 ${fmt.className}`}
            >
              {fmt.label}
            </span>
            {meta.model && (
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[12px] font-mono max-w-[220px] truncate ${
                  primaryModelMissingOnPc
                    ? 'bg-amber-500/12 border-amber-500/40 text-amber-700 dark:text-amber-300'
                    : 'bg-slate-900/[0.04] dark:bg-white/[0.06] border-slate-300/60 dark:border-white/[0.1] text-slate-700 dark:text-slate-200'
                }`}
                title={
                  primaryModelMissingOnPc
                    ? `${meta.model} (PC ComfyUI 목록에서 찾을 수 없음 — 생성 시 대체 모델 선택 가능)`
                    : meta.model
                }
              >
                <Cpu className="w-3 h-3 shrink-0 text-[var(--kora-accent)]" />
                <span className="truncate">{meta.model}</span>
                {primaryModelMissingOnPc && (
                  <AlertTriangle className="w-3 h-3 shrink-0 text-amber-500" />
                )}
              </span>
            )}
            {extraModels.slice(0, 3).map((em) => (
              <span
                key={`${em.role}:${em.name}`}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-900/[0.04] dark:bg-white/[0.05] border border-slate-200/70 dark:border-white/[0.08] text-[12px] font-mono text-slate-500 dark:text-slate-400 max-w-[150px] truncate"
                title={`${em.role.toUpperCase()}: ${em.name}`}
              >
                <span className="text-[12px] font-bold opacity-75">
                  {ROLE_SHORT_LABEL[em.role] || em.role.toUpperCase()}
                </span>
                <span className="truncate">{em.name}</span>
              </span>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setPromptsExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-[12px] font-semibold text-slate-500 dark:text-slate-400 hover:text-[var(--kora-accent-text)] shrink-0"
          >
            <span>{promptsExpanded ? '접기' : '펼치기'}</span>
            {promptsExpanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* LoRA Badges */}
        {meta.loras.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-slate-500 dark:text-slate-400">
              <Layers className="w-3 h-3 text-pink-500" />
              LoRA
            </span>
            {meta.loras.map((lora, idx) => {
              const missingOnPc =
                hasComfyCache &&
                comfyCandidateLoras.length > 0 &&
                !matchComfyAssetInCache(lora.name, comfyCandidateLoras);
              return (
                <span
                  key={`${lora.name}-${idx}`}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[12px] font-mono max-w-[230px] ${
                    missingOnPc
                      ? 'bg-amber-500/12 border-amber-500/40 text-amber-700 dark:text-amber-300'
                      : 'bg-pink-500/10 border-pink-500/30 text-pink-700 dark:text-pink-200'
                  }`}
                  title={
                    missingOnPc
                      ? `${lora.name} (PC ComfyUI LoRA 폴더에서 찾을 수 없음)`
                      : lora.name
                  }
                >
                  <span className="truncate">{lora.name}</span>
                  <span className="px-1 py-0.2 rounded bg-black/10 dark:bg-white/10 text-[12px] font-bold shrink-0">
                    {formatLoraStrength(lora.strength, lora.strengthClip)}
                  </span>
                  {missingOnPc && <AlertTriangle className="w-3 h-3 shrink-0 text-amber-500" />}
                </span>
              );
            })}
          </div>
        )}

        {/* Parameter Summary */}
        {paramSummaryParts.length > 0 && (
          <div className="text-[12px] font-mono text-slate-500 dark:text-slate-400 leading-relaxed break-words">
            {paramSummaryParts.join(' · ')}
          </div>
        )}

        {/* Positive / Negative Prompts */}
        {(meta.positivePrompt || meta.negativePrompt) && (
          <div className="space-y-1.5 rounded-lg bg-slate-900/[0.035] dark:bg-black/30 border border-slate-200/60 dark:border-white/[0.07] p-2">
            {meta.positivePrompt && (
              <div>
                <p className="text-[12px] font-bold text-emerald-600 dark:text-emerald-400 mb-0.5">
                  Positive
                </p>
                <p
                  data-no-i18n="true"
                  className={`kora-selectable select-text text-[12px] text-slate-700 dark:text-slate-200 leading-relaxed break-words ${
                    promptsExpanded ? 'whitespace-pre-wrap max-h-48 overflow-y-auto' : 'line-clamp-2'
                  }`}
                >
                  {meta.positivePrompt}
                </p>
              </div>
            )}
            {promptsExpanded && meta.negativePrompt && (
              <div className="pt-1 border-t border-slate-200/60 dark:border-white/[0.06]">
                <p className="text-[12px] font-bold text-rose-500 dark:text-rose-400 mb-0.5">
                  Negative
                </p>
                <p
                  data-no-i18n="true"
                  className="kora-selectable select-text text-[12px] text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap break-words max-h-32 overflow-y-auto"
                >
                  {meta.negativePrompt}
                </p>
              </div>
            )}
          </div>
        )}

        {/* One-tap Actions */}
        <div
          className={`grid ${
            meta.negativePrompt || paramSummaryParts.length > 0 ? 'grid-cols-2' : 'grid-cols-3'
          } gap-1.5 pt-0.5`}
        >
          <button
            type="button"
            disabled={!meta.positivePrompt}
            onClick={() => void handleCopy('positive', meta.positivePrompt)}
            className="kora-btn-glass h-8 w-full px-2 rounded-lg text-[12px] font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap min-w-0 disabled:opacity-40"
          >
            {copiedMode === 'positive' ? (
              <Check className="w-3 h-3 text-emerald-500 shrink-0" />
            ) : (
              <Copy className="w-3 h-3 text-[var(--kora-accent)] shrink-0" />
            )}
            <span className="truncate">{copiedMode === 'positive' ? '복사됨' : '프롬프트 복사'}</span>
          </button>

          {(meta.negativePrompt || paramSummaryParts.length > 0) && (
            <button
              type="button"
              onClick={() => void handleCopy('all', buildFullCopyText(meta))}
              className="kora-btn-glass h-8 w-full px-2 rounded-lg text-[12px] font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
            >
              {copiedMode === 'all' ? (
                <Check className="w-3 h-3 text-emerald-500 shrink-0" />
              ) : (
                <Copy className="w-3 h-3 text-slate-400 shrink-0" />
              )}
              <span className="truncate">{copiedMode === 'all' ? '전체 복사됨' : '전체 복사'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={isGeneratingImage}
            onClick={() => onOpenMetaGenerate(meta)}
            className="kora-btn-primary h-8 w-full px-2 rounded-lg text-[12px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0 disabled:opacity-45"
          >
            <Wand2 className="w-3 h-3 shrink-0" />
            <span className="truncate">이 설정으로 생성</span>
          </button>

          <button
            type="button"
            disabled={!meta.positivePrompt && meta.loras.length === 0 && !meta.model}
            onClick={() =>
              onApplyToCharacter({
                positivePrompt: meta.positivePrompt,
                meta,
              })
            }
            className="kora-btn-glass h-8 w-full px-2 rounded-lg text-[12px] font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap min-w-0 disabled:opacity-40"
          >
            <UserCheck className="w-3 h-3 text-pink-500" />
            캐릭터 설정에 반영
          </button>
        </div>
      </div>
    );
  }

  // ============================================================================
  // Case B: No Metadata -> Vision LLM Reverse-Prompt & Similar Generation
  // ============================================================================
  return (
    <div
      className={`mt-2 rounded-xl border border-slate-200/75 dark:border-white/[0.12] bg-white/92 dark:bg-slate-900/86 backdrop-blur-md text-slate-800 dark:text-slate-100 shadow-sm text-left ${
        compact ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-500/12 border border-slate-400/30 text-[12px] font-semibold text-slate-600 dark:text-slate-300">
          <Eye className="w-3 h-3 text-[var(--kora-accent)]" />
          메타데이터가 없는 이미지입니다
        </span>

        {!draftAnalysis && !analyzing && (
          <button
            type="button"
            disabled={isGeneratingImage}
            onClick={() => void handleRunVisionAnalyze()}
            className="kora-btn-primary h-8 px-2.5 rounded-lg text-[12px] font-semibold flex items-center gap-1.5 disabled:opacity-45"
          >
            <Sparkles className="w-3.5 h-3.5" />
            AI로 분석해 비슷하게 생성
          </button>
        )}

        {!analyzing && (
          <MlKitImageDescribeButton
            imageDataUrl={imageDataUrl}
            settings={settings}
            models={models}
            compact
            label="온디바이스 1차 묘사"
            onDescribed={(desc) => {
              setMlKitDesc(desc);
              setAnalyzeError(null);
            }}
            onNotice={(msg) => setAnalyzeError(msg)}
          />
        )}

        {analyzing && (
          <button
            type="button"
            onClick={() => analyzeAbortRef.current?.abort()}
            className="h-8 px-2.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-600 dark:text-rose-300 text-[12px] font-semibold flex items-center gap-1"
          >
            <Square className="w-3 h-3 fill-current" />
            분석 중단
          </button>
        )}
      </div>

      {/* Optional modification instruction input */}
      <div className="space-y-1">
        <input
          type="text"
          value={hintDraft}
          disabled={analyzing}
          onChange={(e) => {
            setHintManuallyEdited(true);
            setHintDraft(e.target.value);
          }}
          placeholder="변형 요청 · 예: 이 그림과 비슷하게 하되 배경만 밤바다로 변경"
          className="kora-input w-full h-8 px-2.5 rounded-lg text-[12px] text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
        />
      </div>

      {analyzing && (
        <div className="flex items-center gap-2 text-[12px] text-[var(--kora-accent-text)] font-medium px-1">
          <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span className="truncate">{analyzeStatus || '비전 LLM으로 이미지 분석 중...'}</span>
        </div>
      )}

      {analyzeError && (
        <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-2 text-[12px] text-rose-700 dark:text-rose-300 space-y-1.5">
          <p className="kora-selectable select-text leading-relaxed break-words">{analyzeError}</p>
          {onOpenModelSheet && (
            <button
              type="button"
              onClick={onOpenModelSheet}
              className="px-2.5 py-1 rounded-md bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-[12px] font-semibold"
            >
              비전 지원 모델로 전환
            </button>
          )}
        </div>
      )}

      {mlKitDesc && (
        <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-bold text-sky-700 dark:text-sky-300">
              ML Kit 온디바이스 이미지 묘사 (mmproj 불필요)
            </span>
            <button
              type="button"
              onClick={() => setMlKitDesc('')}
              className="text-[12px] text-slate-500 hover:text-slate-700 dark:hover:text-slate-200"
            >
              닫기
            </button>
          </div>
          <p className="kora-selectable select-text text-[12px] text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
            {mlKitDesc}
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopy('positive', mlKitDesc)}
              className="kora-btn-glass h-8 w-full px-1.5 rounded-md text-[12px] font-medium flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
            >
              <Copy className="w-3 h-3 text-[var(--kora-accent)] shrink-0" />
              <span className="truncate">묘사 복사</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setHintManuallyEdited(true);
                setHintDraft(mlKitDesc);
                const dims = getVisionAspectDimensions('portrait');
                const nextAnalysis: VisionReversePromptResult = draftAnalysis
                  ? { ...draftAnalysis, positivePrompt: mlKitDesc }
                  : {
                      styleCategory: 'other',
                      positivePrompt: mlKitDesc,
                      negativePrompt: settings.imgNegativePrompt || 'lowres, bad anatomy, blurry',
                      styleLabel: 'ML Kit 온디바이스 묘사',
                      aspectRatio: 'portrait',
                      suggestedWidth: dims.width,
                      suggestedHeight: dims.height,
                      analyzedByModel: 'ML Kit Image Description',
                      analyzedAt: new Date().toISOString(),
                    };
                setDraftAnalysis(nextAnalysis);
                onVisionAnalyzed(nextAnalysis);
              }}
              className="kora-btn-glass h-8 w-full px-1.5 rounded-md text-[12px] font-medium flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
            >
              <Wand2 className="w-3 h-3 text-sky-500 shrink-0" />
              <span className="truncate">프롬프트 채우기</span>
            </button>
            <button
              type="button"
              onClick={() => onApplyToCharacter({ positivePrompt: mlKitDesc })}
              className="kora-btn-glass h-8 w-full px-1.5 rounded-md text-[12px] font-medium flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
            >
              <UserCheck className="w-3 h-3 text-pink-500 shrink-0" />
              <span className="truncate">외형 반영</span>
            </button>
          </div>
        </div>
      )}

      {draftAnalysis && (
        <div className="space-y-2 pt-1 border-t border-slate-200/60 dark:border-white/[0.08]">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2 py-0.5 rounded-md bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] text-[12px] font-bold text-[var(--kora-accent-text)]">
                {draftAnalysis.styleLabel}
              </span>
              {draftAnalysis.appliedUserHint && (
                <span className="px-2 py-0.5 rounded-md bg-violet-500/12 border border-violet-500/30 text-[12px] text-violet-700 dark:text-violet-300 max-w-[200px] truncate">
                  변형 반영: {draftAnalysis.appliedUserHint}
                </span>
              )}
            </div>

            {/* Editable Aspect Ratio Selector */}
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'portrait', label: '세로' },
                  { id: 'landscape', label: '가로' },
                  { id: 'square', label: '정방형' },
                ] as const
              ).map((opt) => {
                const active = draftAnalysis.aspectRatio === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      const dims = getVisionAspectDimensions(opt.id as VisionAspectRatio);
                      const updated: VisionReversePromptResult = {
                        ...draftAnalysis,
                        aspectRatio: opt.id,
                        suggestedWidth: dims.width,
                        suggestedHeight: dims.height,
                      };
                      setDraftAnalysis(updated);
                      onVisionAnalyzed(updated);
                    }}
                    className={`px-2 py-0.5 rounded-md text-[12px] font-semibold border transition-colors ${
                      active
                        ? 'border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                        : 'border-slate-300/60 dark:border-white/10 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <div>
              <label className="block text-[12px] font-bold text-emerald-600 dark:text-emerald-400 mb-0.5">
                추출된 영문 Positive 프롬프트 (수정 가능)
              </label>
              <textarea
                rows={3}
                value={draftAnalysis.positivePrompt}
                onFocus={(e) => handleTagFocus('positive', e.currentTarget)}
                onClick={(e) => syncTagCursor(e.currentTarget)}
                onKeyUp={(e) => syncTagCursor(e.currentTarget)}
                onSelect={(e) => syncTagCursor(e.currentTarget)}
                onChange={(e) => {
                  syncTagCursor(e.currentTarget);
                  const updated = { ...draftAnalysis, positivePrompt: e.target.value };
                  setDraftAnalysis(updated);
                }}
                onBlur={() => {
                  handleTagBlur('positive');
                  onVisionAnalyzed(draftAnalysis);
                }}
                className="kora-input w-full rounded-lg p-2 text-[12px] font-mono text-slate-800 dark:text-slate-100 leading-relaxed"
              />
              <PromptTagAutocompleteDropdown
                value={draftAnalysis.positivePrompt}
                onChange={(next) => {
                  const updated = { ...draftAnalysis, positivePrompt: next };
                  setDraftAnalysis(updated);
                  onVisionAnalyzed(updated);
                }}
                active={tagFocusField === 'positive'}
                cursorPos={tagCursorPos}
                onCursorAdvance={setTagCursorPos}
                onInteract={markTagDropdownInteraction}
                onClose={() => setTagFocusField(null)}
              />
            </div>

            <div>
              <label className="block text-[12px] font-bold text-rose-500 dark:text-rose-400 mb-0.5">
                추천 Negative 프롬프트
              </label>
              <textarea
                rows={2}
                value={draftAnalysis.negativePrompt}
                onFocus={(e) => handleTagFocus('negative', e.currentTarget)}
                onClick={(e) => syncTagCursor(e.currentTarget)}
                onKeyUp={(e) => syncTagCursor(e.currentTarget)}
                onSelect={(e) => syncTagCursor(e.currentTarget)}
                onChange={(e) => {
                  syncTagCursor(e.currentTarget);
                  const updated = { ...draftAnalysis, negativePrompt: e.target.value };
                  setDraftAnalysis(updated);
                }}
                onBlur={() => {
                  handleTagBlur('negative');
                  onVisionAnalyzed(draftAnalysis);
                }}
                className="kora-input w-full rounded-lg p-2 text-[12px] font-mono text-slate-700 dark:text-slate-200 leading-relaxed"
              />
              <PromptTagAutocompleteDropdown
                value={draftAnalysis.negativePrompt}
                onChange={(next) => {
                  const updated = { ...draftAnalysis, negativePrompt: next };
                  setDraftAnalysis(updated);
                  onVisionAnalyzed(updated);
                }}
                active={tagFocusField === 'negative'}
                cursorPos={tagCursorPos}
                onCursorAdvance={setTagCursorPos}
                onInteract={markTagDropdownInteraction}
                onClose={() => setTagFocusField(null)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={isGeneratingImage || !draftAnalysis.positivePrompt.trim()}
              onClick={() => {
                onVisionAnalyzed(draftAnalysis);
                onGenerateFromVision(draftAnalysis);
              }}
              className="kora-btn-primary h-8 w-full px-2.5 rounded-lg text-[12px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0 disabled:opacity-45"
            >
              <Wand2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                비슷하게 생성 {draftAnalysis.suggestedWidth}×{draftAnalysis.suggestedHeight}
              </span>
            </button>

            <button
              type="button"
              disabled={analyzing || isGeneratingImage}
              onClick={() => void handleRunVisionAnalyze()}
              className="kora-btn-glass h-8 w-full px-2.5 rounded-lg text-[12px] font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap min-w-0 disabled:opacity-45"
            >
              <RefreshCw className="w-3 h-3 shrink-0" />
              <span className="truncate">다시 분석</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopy('positive', draftAnalysis.positivePrompt)}
              className="kora-btn-glass h-8 w-full px-2.5 rounded-lg text-[12px] font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
            >
              {copiedMode === 'positive' ? (
                <Check className="w-3 h-3 text-emerald-500 shrink-0" />
              ) : (
                <Copy className="w-3 h-3 text-[var(--kora-accent)] shrink-0" />
              )}
              <span className="truncate">{copiedMode === 'positive' ? '복사됨' : '프롬프트 복사'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onApplyToCharacter({
                  positivePrompt: draftAnalysis.positivePrompt,
                })
              }
              className="kora-btn-glass h-8 w-full px-2.5 rounded-lg text-[12px] font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
            >
              <UserCheck className="w-3 h-3 text-pink-500 shrink-0" />
              <span className="truncate">캐릭터 외형 반영</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
