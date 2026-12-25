import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cpu,
  Layers,
  RefreshCw,
  Shuffle,
  Wand2,
  X,
} from 'lucide-react';
import type {
  EngineSettings,
  ExtractedImageMeta,
  ExtractedImageModel,
  LocalModel,
} from '../types/studio';
import { ImagePromptRefineControl } from './ImagePromptRefineControl';
import {
  PromptTagAutocompleteDropdown,
  useTagInputFocus,
} from './TagAutocompletePanel';
import {
  ALL_IMAGE_SAMPLERS,
  ALL_IMAGE_SCHEDULERS,
  appendActiveLorasToPrompt,
} from '../utils/imageBackends';
import { normalizeUrl } from '../utils/localBackends';
import {
  fetchComfyWorkflowSchemaCatalog,
  loadCachedComfyWorkflowSchema,
  matchComfyAssetInCache,
  type ComfyDynamicOverrideSpec,
  type ComfyPcWorkflowSchemaCache,
} from '../utils/modelHubAndComfy';
import { useOverlayBackHandler } from '../utils/backNavigation';

export interface MetaGenerateSubmission {
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  steps: number;
  cfgScale: number;
  sampler: string;
  scheduler: string;
  seed: number;
  comfyOverride?: ComfyDynamicOverrideSpec;
}

interface ImageMetaGenerateModalProps {
  isOpen: boolean;
  meta: ExtractedImageMeta | null;
  settings: EngineSettings;
  models?: LocalModel[];
  fixedAppearance?: string;
  onClose: () => void;
  onGenerate: (submission: MetaGenerateSubmission) => void;
  onSchemaUpdated?: (cache: ComfyPcWorkflowSchemaCache) => void;
}

interface EditableModelOverrideRow {
  role: ExtractedImageModel['role'];
  extractedName: string;
  selectedName: string; // '' = keep workflow default
  matchedInCache: boolean;
  candidates: string[];
}

interface EditableLoraOverrideRow {
  extractedName: string;
  selectedName: string;
  strength: number;
  strengthClip?: number;
  enabled: boolean;
  matchedInCache: boolean;
}

const BACKEND_LABELS: Record<EngineSettings['imageBackend'], string> = {
  sd: '로컬 이미지 (SD)',
  comfyui: 'ComfyUI',
  forge: 'WebUI Forge Neo',
  openrouter: 'OpenRouter',
  novelai: 'NovelAI V5',
  custom_api: '커스텀 API',
};

function getCandidatesForRole(
  role: ExtractedImageModel['role'],
  cache: ComfyPcWorkflowSchemaCache | null
): string[] {
  if (!cache) return [];
  switch (role) {
    case 'checkpoint':
      return cache.folderFallbacks?.checkpoints || [];
    case 'unet':
      return cache.folderFallbacks?.unets || [];
    case 'clip':
      return cache.folderFallbacks?.clips || [];
    case 'vae':
      return cache.folderFallbacks?.vaes || [];
    case 'model':
    default:
      return Array.from(
        new Set([
          ...(cache.folderFallbacks?.checkpoints || []),
          ...(cache.folderFallbacks?.unets || []),
        ])
      );
  }
}

export const ImageMetaGenerateModal: React.FC<ImageMetaGenerateModalProps> = ({
  isOpen,
  meta,
  settings,
  models = [],
  fixedAppearance,
  onClose,
  onGenerate,
  onSchemaUpdated,
}) => {
  useOverlayBackHandler(isOpen && Boolean(meta), onClose);

  const [positive, setPositive] = useState('');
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
  const [negative, setNegative] = useState('');
  const [width, setWidth] = useState(832);
  const [height, setHeight] = useState(1216);
  const [steps, setSteps] = useState(25);
  const [cfgScale, setCfgScale] = useState(7);
  const [sampler, setSampler] = useState('default');
  const [scheduler, setScheduler] = useState('default');
  const [seedText, setSeedText] = useState('');

  const [schemaCache, setSchemaCache] = useState<ComfyPcWorkflowSchemaCache | null>(null);
  const [refreshingPc, setRefreshingPc] = useState(false);
  const [pcError, setPcError] = useState<string | null>(null);

  const [modelRows, setModelRows] = useState<EditableModelOverrideRow[]>([]);
  const [loraRows, setLoraRows] = useState<EditableLoraOverrideRow[]>([]);

  const isComfy = settings.imageBackend === 'comfyui';
  const isSdApiBackend =
    settings.imageBackend === 'forge' ||
    (settings.imageBackend === 'custom_api' && settings.customImageApiProtocol === 'sdapi');

  const rebuildOverrideRows = (
    targetMeta: ExtractedImageMeta,
    cache: ComfyPcWorkflowSchemaCache | null
  ) => {
    const rawModels: ExtractedImageModel[] =
      targetMeta.models.length > 0
        ? targetMeta.models
        : targetMeta.model
          ? [{ name: targetMeta.model, role: 'checkpoint' }]
          : [];

    setModelRows(
      rawModels.map((m) => {
        const candidates = getCandidatesForRole(m.role, cache);
        const matched = candidates.length > 0 ? matchComfyAssetInCache(m.name, candidates) : null;
        return {
          role: m.role,
          extractedName: m.name,
          selectedName: matched || (candidates.length > 0 ? '' : m.name),
          matchedInCache: Boolean(matched),
          candidates,
        };
      })
    );

    const loraCandidates = cache?.loras || cache?.folderFallbacks?.loras || [];
    setLoraRows(
      targetMeta.loras.map((l) => {
        const matched =
          loraCandidates.length > 0 ? matchComfyAssetInCache(l.name, loraCandidates) : null;
        return {
          extractedName: l.name,
          selectedName: matched || l.name,
          strength: l.strength,
          strengthClip: l.strengthClip,
          enabled: loraCandidates.length > 0 ? Boolean(matched) && l.enabled : l.enabled,
          matchedInCache: Boolean(matched),
        };
      })
    );
  };

  useEffect(() => {
    if (!isOpen || !meta) return;
    setPositive(meta.positivePrompt || '');
    setNegative(meta.negativePrompt || settings.imgNegativePrompt || '');
    setWidth(meta.width && meta.width >= 64 ? meta.width : settings.imgWidth);
    setHeight(meta.height && meta.height >= 64 ? meta.height : settings.imgHeight);
    setSteps(meta.steps && meta.steps > 0 ? meta.steps : settings.imgSteps);
    setCfgScale(
      meta.cfgScale !== undefined && Number.isFinite(meta.cfgScale)
        ? meta.cfgScale
        : settings.imgCfgScale
    );
    setSampler(meta.sampler || settings.imgSampler || 'default');
    setScheduler(meta.scheduler || settings.imgScheduler || 'default');
    setSeedText(meta.seed !== undefined ? String(meta.seed) : '');
    setPcError(null);

    const cached = isComfy
      ? loadCachedComfyWorkflowSchema(normalizeUrl(settings.comfyBaseUrl || 'http://127.0.0.1:8188'))
      : null;
    setSchemaCache(cached);
    rebuildOverrideRows(meta, cached);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, meta, isComfy, settings.comfyBaseUrl]);

  const loraCandidates = useMemo(
    () => schemaCache?.loras || schemaCache?.folderFallbacks?.loras || [],
    [schemaCache]
  );

  const handleRefreshPcCache = async () => {
    if (!meta || refreshingPc) return;
    setRefreshingPc(true);
    setPcError(null);
    try {
      const fresh = await fetchComfyWorkflowSchemaCatalog(settings);
      setSchemaCache(fresh);
      onSchemaUpdated?.(fresh);
      rebuildOverrideRows(meta, fresh);
    } catch (err) {
      setPcError(
        err instanceof Error ? err.message : 'PC ComfyUI 모델 목록을 불러오지 못했습니다.'
      );
    } finally {
      setRefreshingPc(false);
    }
  };

  if (!isOpen || !meta) return null;

  const handleSubmit = () => {
    const cleanPos = positive.trim();
    if (!cleanPos) return;
    const parsedSeed = Number(seedText.trim());
    const finalSeed =
      seedText.trim() !== '' && Number.isFinite(parsedSeed) && parsedSeed >= 0
        ? Math.floor(parsedSeed)
        : -1;

    let finalPrompt = cleanPos;
    if (isSdApiBackend) {
      const activeSdLoras = loraRows
        .filter((l) => l.enabled && l.selectedName.trim() && l.strength !== 0)
        .map((l, idx) => ({
          id: `meta-lora-${idx}`,
          name: l.selectedName.trim(),
          weight: l.strength,
        }));
      if (activeSdLoras.length > 0) {
        finalPrompt = appendActiveLorasToPrompt(cleanPos, activeSdLoras);
      }
    }

    const comfyOverride: ComfyDynamicOverrideSpec | undefined = isComfy
      ? {
          models: modelRows
            .filter((m) => m.selectedName.trim().length > 0)
            .map((m) => ({ role: m.role, name: m.selectedName.trim() })),
          loras: loraRows.map((l) => ({
            name: l.selectedName.trim(),
            strength: l.strength,
            strengthClip: l.strengthClip,
            enabled: l.enabled,
          })),
        }
      : undefined;

    onGenerate({
      prompt: finalPrompt,
      negativePrompt: negative.trim(),
      width: Math.max(256, Math.round(width / 8) * 8),
      height: Math.max(256, Math.round(height / 8) * 8),
      steps: Math.max(1, Math.round(steps)),
      cfgScale: Math.max(0, cfgScale),
      sampler: sampler || 'default',
      scheduler: scheduler || 'default',
      seed: finalSeed,
      ...(comfyOverride ? { comfyOverride } : {}),
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-md p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="kora-glass-modal w-full sm:max-w-2xl max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="kora-glass-bar shrink-0 flex items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-200/60 dark:border-white/[0.08]">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
              추출된 설정으로 이미지 생성
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
              현재 백엔드: {BACKEND_LABELS[settings.imageBackend] || settings.imageBackend}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="kora-btn-glass h-9 w-9 shrink-0 rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-300"
            aria-label="닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Prompts */}
          <div className="space-y-2.5">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Positive 프롬프트
                </label>
                <ImagePromptRefineControl
                  value={positive}
                  onChange={setPositive}
                  settings={settings}
                  models={models}
                  stylePrefix={settings.imgPromptPrefix}
                  fixedAppearance={fixedAppearance}
                  compact
                />
              </div>
              <textarea
                rows={4}
                value={positive}
                onFocus={(e) => handleTagFocus('positive', e.currentTarget)}
                onBlur={() => handleTagBlur('positive')}
                onClick={(e) => syncTagCursor(e.currentTarget)}
                onKeyUp={(e) => syncTagCursor(e.currentTarget)}
                onSelect={(e) => syncTagCursor(e.currentTarget)}
                onChange={(e) => {
                  syncTagCursor(e.currentTarget);
                  setPositive(e.target.value);
                }}
                className="kora-input w-full rounded-xl p-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 leading-relaxed"
              />
              <PromptTagAutocompleteDropdown
                value={positive}
                onChange={setPositive}
                active={tagFocusField === 'positive'}
                cursorPos={tagCursorPos}
                onCursorAdvance={setTagCursorPos}
                onInteract={markTagDropdownInteraction}
                onClose={() => setTagFocusField(null)}
                className="mt-1.5"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Negative 프롬프트
              </label>
              <textarea
                rows={2}
                value={negative}
                onFocus={(e) => handleTagFocus('negative', e.currentTarget)}
                onBlur={() => handleTagBlur('negative')}
                onClick={(e) => syncTagCursor(e.currentTarget)}
                onKeyUp={(e) => syncTagCursor(e.currentTarget)}
                onSelect={(e) => syncTagCursor(e.currentTarget)}
                onChange={(e) => {
                  syncTagCursor(e.currentTarget);
                  setNegative(e.target.value);
                }}
                className="kora-input w-full rounded-xl p-2.5 text-xs font-mono text-slate-800 dark:text-slate-200 leading-relaxed"
              />
              {Number(cfgScale) <= 1.0 && (
                <p className="text-[10.5px] text-amber-600 dark:text-amber-300 mt-1 leading-snug">
                  CFG 1.0 이하에서는 부정 프롬프트가 반영되지 않습니다
                </p>
              )}
              <PromptTagAutocompleteDropdown
                value={negative}
                onChange={setNegative}
                active={tagFocusField === 'negative'}
                cursorPos={tagCursorPos}
                onCursorAdvance={setTagCursorPos}
                onInteract={markTagDropdownInteraction}
                onClose={() => setTagFocusField(null)}
                className="mt-1.5"
              />
            </div>
          </div>

          {/* Generation Params Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                가로
              </label>
              <input
                type="number"
                step={8}
                min={64}
                max={4096}
                value={width}
                onChange={(e) => setWidth(Number(e.target.value) || 832)}
                className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                세로
              </label>
              <input
                type="number"
                step={8}
                min={64}
                max={4096}
                value={height}
                onChange={(e) => setHeight(Number(e.target.value) || 1216)}
                className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Steps
              </label>
              <input
                type="number"
                min={1}
                max={150}
                value={steps}
                onChange={(e) => setSteps(Number(e.target.value) || 20)}
                className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                CFG Scale
              </label>
              <input
                type="number"
                step={0.5}
                min={0}
                max={30}
                value={cfgScale}
                onChange={(e) => setCfgScale(Number(e.target.value) || 1)}
                className="kora-input w-full h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Sampler
              </label>
              <select
                value={sampler}
                onChange={(e) => setSampler(e.target.value)}
                className="kora-input w-full h-9 px-2 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100"
              >
                {!ALL_IMAGE_SAMPLERS.some((s) => s.value === sampler || s.comfy === sampler || s.forge === sampler) && (
                  <option value={sampler}>{sampler}</option>
                )}
                {ALL_IMAGE_SAMPLERS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Scheduler
              </label>
              <select
                value={scheduler}
                onChange={(e) => setScheduler(e.target.value)}
                className="kora-input w-full h-9 px-2 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100"
              >
                {!ALL_IMAGE_SCHEDULERS.some((s) => s.value === scheduler || s.comfy === scheduler || s.forge === scheduler) && (
                  <option value={scheduler}>{scheduler}</option>
                )}
                {ALL_IMAGE_SCHEDULERS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Seed */}
          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              시드
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                value={seedText}
                onChange={(e) => setSeedText(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="-1 랜덤"
                className="kora-input flex-1 min-w-0 h-9 px-2.5 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() =>
                  setSeedText(String(Math.floor(Math.random() * 2147483647)))
                }
                className="kora-btn-glass h-9 px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 shrink-0"
              >
                <Shuffle className="w-3.5 h-3.5 text-[#3B9EFF]" />
                랜덤
              </button>
              {seedText && (
                <button
                  type="button"
                  onClick={() => setSeedText('')}
                  className="kora-btn-glass h-9 px-2.5 rounded-xl text-xs text-slate-500 dark:text-slate-300 shrink-0"
                >
                  초기화
                </button>
              )}
            </div>
          </div>

          {/* ComfyUI Model & LoRA PC Compatibility Section */}
          {isComfy && (modelRows.length > 0 || loraRows.length > 0) && (
            <div className="rounded-xl border border-slate-200/70 dark:border-white/[0.1] bg-slate-900/[0.03] dark:bg-white/[0.03] p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-[#3B9EFF]" />
                    ComfyUI 모델 · LoRA 오버라이드
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    {schemaCache
                      ? `PC 캐시 기준 (${schemaCache.fetchedAt.slice(0, 10)})`
                      : 'PC /object_info 캐시가 없으면 목록 갱신을 눌러 대조할 수 있습니다.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={refreshingPc}
                  onClick={() => void handleRefreshPcCache()}
                  className="kora-btn-glass h-8 px-2.5 rounded-lg text-[11px] font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] flex items-center gap-1 shrink-0 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${refreshingPc ? 'animate-spin' : ''}`} />
                  PC 목록 갱신
                </button>
              </div>

              {pcError && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400 break-words">
                  {pcError}
                </p>
              )}

              {modelRows.length > 0 && (
                <div className="space-y-2">
                  {modelRows.map((row, idx) => (
                    <div
                      key={`${row.role}-${idx}`}
                      className="rounded-lg border border-slate-200/70 dark:border-white/[0.08] bg-white/70 dark:bg-black/25 p-2.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-200 truncate">
                          [{row.role.toUpperCase()}] {row.extractedName}
                        </span>
                        {schemaCache && row.candidates.length > 0 && (
                          row.matchedInCache ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold shrink-0">
                              <Check className="w-3 h-3" />
                              PC 설치됨
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold shrink-0">
                              <AlertTriangle className="w-3 h-3" />
                              PC에 없음 (폴백)
                            </span>
                          )
                        )}
                      </div>

                      {row.candidates.length > 0 && (
                        <select
                          value={row.selectedName}
                          onChange={(e) => {
                            const val = e.target.value;
                            setModelRows((prev) =>
                              prev.map((it, i) => (i === idx ? { ...it, selectedName: val } : it))
                            );
                          }}
                          className="kora-input w-full h-8 px-2 rounded-lg text-[11px] font-mono text-slate-900 dark:text-slate-100"
                        >
                          <option value="">현재 워크플로우 기본값 유지</option>
                          {!row.matchedInCache && (
                            <option value={row.extractedName}>
                              원본 이름 강제 시도: {row.extractedName}
                            </option>
                          )}
                          {row.candidates.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {loraRows.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                    <Layers className="w-3 h-3 text-pink-500" />
                    LoRA ({loraRows.filter((l) => l.enabled).length}/{loraRows.length} 활성)
                  </p>
                  {loraRows.map((row, idx) => (
                    <div
                      key={`${row.extractedName}-${idx}`}
                      className="rounded-lg border border-slate-200/70 dark:border-white/[0.08] bg-white/70 dark:bg-black/25 p-2 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={row.enabled}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setLoraRows((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? { ...it, enabled: checked } : it
                                )
                              );
                            }}
                            className="rounded border-slate-400"
                          />
                          <span className="text-[11px] font-mono text-slate-800 dark:text-slate-100 truncate">
                            {row.extractedName}
                          </span>
                        </label>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {schemaCache && loraCandidates.length > 0 && (
                            row.matchedInCache ? (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                                <Check className="w-2.5 h-2.5" />
                                PC
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                                <AlertTriangle className="w-2.5 h-2.5" />
                                없음
                              </span>
                            )
                          )}
                          <input
                            type="number"
                            step={0.05}
                            value={row.strength}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setLoraRows((prev) =>
                                prev.map((it, i) =>
                                  i === idx
                                    ? { ...it, strength: Number.isFinite(val) ? val : 1 }
                                    : it
                                )
                              );
                            }}
                            className="kora-input w-16 h-7 px-1.5 rounded-lg text-[11px] font-mono text-center text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>

                      {loraCandidates.length > 0 && !row.matchedInCache && (
                        <select
                          value={row.selectedName}
                          onChange={(e) => {
                            const val = e.target.value;
                            setLoraRows((prev) =>
                              prev.map((it, i) =>
                                i === idx
                                  ? {
                                      ...it,
                                      selectedName: val,
                                      enabled: Boolean(val && loraCandidates.includes(val)),
                                    }
                                  : it
                              )
                            );
                          }}
                          className="kora-input w-full h-8 px-2 rounded-lg text-[11px] font-mono text-slate-900 dark:text-slate-100"
                        >
                          <option value={row.extractedName}>
                            미설치 원본 ({row.extractedName}) — 비활성 권장
                          </option>
                          {loraCandidates.map((c) => (
                            <option key={c} value={c}>
                              대체 LoRA: {c}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Non-ComfyUI SDAPI LoRA list */}
          {isSdApiBackend && loraRows.length > 0 && (
            <div className="rounded-xl border border-slate-200/70 dark:border-white/[0.1] bg-slate-900/[0.03] dark:bg-white/[0.03] p-3 space-y-2">
              <p className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-pink-500" />
                감지된 LoRA 태그 포함 여부
              </p>
              {loraRows.map((row, idx) => (
                <div
                  key={`${row.extractedName}-${idx}`}
                  className="flex items-center justify-between gap-2 text-[11px]"
                >
                  <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={row.enabled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setLoraRows((prev) =>
                          prev.map((it, i) => (i === idx ? { ...it, enabled: checked } : it))
                        );
                      }}
                    />
                    <span className="font-mono truncate">{row.extractedName}</span>
                  </label>
                  <input
                    type="number"
                    step={0.05}
                    value={row.strength}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setLoraRows((prev) =>
                        prev.map((it, i) =>
                          i === idx ? { ...it, strength: Number.isFinite(val) ? val : 1 } : it
                        )
                      );
                    }}
                    className="kora-input w-16 h-7 px-1.5 rounded-lg text-[11px] font-mono text-center"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="kora-glass-bar shrink-0 px-5 py-3.5 pb-[max(0.875rem,var(--safe-bottom))] border-t border-slate-200/60 dark:border-white/[0.08] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="kora-btn-glass h-10 px-4 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
          >
            취소
          </button>
          <button
            type="button"
            disabled={!positive.trim()}
            onClick={handleSubmit}
            className="kora-btn-primary h-10 px-5 rounded-xl text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
          >
            <Wand2 className="w-3.5 h-3.5" />
            지금 생성
          </button>
        </div>
      </div>
    </div>
  );
};
