import React, { useMemo } from 'react';
import { Loader2, RefreshCw, Shuffle, SlidersHorizontal, Square, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { ImageGenerationProgress } from '../utils/imageBackends';
import {
  GALLERY_REMIX_ASPECT_RATIOS,
  GALLERY_REMIX_MIN_DIM,
  detectGalleryRemixAspectRatioId,
  resolveRemixTargetDimensions,
  snapDimensionMultipleOf32,
  type GalleryRemixAspectRatioId,
  type GalleryRemixModelOption,
} from '../utils/galleryRemixHelpers';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { PromptTagAutocompleteDropdown, useTagInputFocus } from './TagAutocompletePanel';

export type GalleryRemixModalMode = 'variation' | 'edit';

export interface GalleryRemixCompletedResult {
  id: string;
  dataUrl: string;
  width: number;
  height: number;
  seed: number;
  model: string;
}

export interface GalleryRemixModalProps {
  open: boolean;
  mode: GalleryRemixModalMode;
  activeEnvironmentLabel: string;
  isServerImage: boolean;
  sourceWidth?: number;
  sourceHeight?: number;
  fallbackWidth: number;
  fallbackHeight: number;
  sourceSeed?: number;
  modelOptions: readonly GalleryRemixModelOption[];
  selectedModelId: string;
  onSelectModelId: (modelId: string) => void;
  loadingModels?: boolean;
  onRefreshModels?: () => void;
  modelPreviewMeta?: {
    steps: number;
    cfgScale: number;
    hasPrefix: boolean;
  };
  aspectRatio: GalleryRemixAspectRatioId;
  onSelectAspectRatio: (ratio: GalleryRemixAspectRatioId) => void;
  widthDraft: string;
  heightDraft: string;
  onChangeWidthDraft: (val: string) => void;
  onChangeHeightDraft: (val: string) => void;
  positiveDraft: string;
  negativeDraft: string;
  seedDraft: string;
  onChangePositiveDraft: (val: string) => void;
  onChangeNegativeDraft: (val: string) => void;
  onChangeSeedDraft: (val: string) => void;
  remixing: boolean;
  remixStatus: string | null;
  remixProgress: ImageGenerationProgress | null;
  remixTargetDims: { width: number; height: number } | null;
  remixError: string | null;
  completedResult: GalleryRemixCompletedResult | null;
  onDismissError: () => void;
  onClose: () => void;
  onCancel: () => void;
  onSubmit: () => void;
}

const ARONA_IDLE_ICON_SRC = '/icons/lana-ribbon-arona.png';
const PLANA_IDLE_ICON_SRC = '/icons/lana-ribbon-plana.png';

export const GalleryRemixModal: React.FC<GalleryRemixModalProps> = ({
  open,
  mode,
  activeEnvironmentLabel,
  isServerImage,
  sourceWidth,
  sourceHeight,
  fallbackWidth,
  fallbackHeight,
  sourceSeed,
  modelOptions,
  selectedModelId,
  onSelectModelId,
  loadingModels = false,
  onRefreshModels,
  modelPreviewMeta,
  aspectRatio,
  onSelectAspectRatio,
  widthDraft,
  heightDraft,
  onChangeWidthDraft,
  onChangeHeightDraft,
  positiveDraft,
  negativeDraft,
  seedDraft,
  onChangePositiveDraft,
  onChangeNegativeDraft,
  onChangeSeedDraft,
  remixing,
  remixStatus,
  remixProgress,
  remixTargetDims,
  remixError,
  completedResult,
  onDismissError,
  onClose,
  onCancel,
  onSubmit,
}) => {
  useOverlayBackHandler(open, onClose);

  const {
    focusedField: tagFocusField,
    setFocusedField: setTagFocusField,
    cursorPos: tagCursorPos,
    setCursorPos: setTagCursorPos,
    syncCursor: syncTagCursor,
    handleFocus: handleTagFocus,
    handleBlur: handleTagBlur,
    markDropdownInteraction: markTagDropdownInteraction,
  } = useTagInputFocus<'remixPositive' | 'remixNegative'>();

  const originalDims = useMemo(
    () =>
      resolveRemixTargetDimensions(
        'original',
        sourceWidth,
        sourceHeight,
        fallbackWidth,
        fallbackHeight
      ),
    [sourceWidth, sourceHeight, fallbackWidth, fallbackHeight]
  );

  const parsedEditDims = useMemo(() => {
    const wNum = Number.parseInt(widthDraft, 10);
    const hNum = Number.parseInt(heightDraft, 10);
    return {
      width: snapDimensionMultipleOf32(
        Number.isFinite(wNum) && wNum > 0 ? wNum : originalDims.width,
        GALLERY_REMIX_MIN_DIM,
        2048
      ),
      height: snapDimensionMultipleOf32(
        Number.isFinite(hNum) && hNum > 0 ? hNum : originalDims.height,
        GALLERY_REMIX_MIN_DIM,
        2048
      ),
    };
  }, [widthDraft, heightDraft, originalDims.width, originalDims.height]);

  const plannedDims = mode === 'variation' ? originalDims : parsedEditDims;

  const matchedRatioId = useMemo(
    () =>
      detectGalleryRemixAspectRatioId(
        parsedEditDims.width,
        parsedEditDims.height,
        sourceWidth,
        sourceHeight,
        fallbackWidth,
        fallbackHeight
      ),
    [
      parsedEditDims.width,
      parsedEditDims.height,
      sourceWidth,
      sourceHeight,
      fallbackWidth,
      fallbackHeight,
    ]
  );

  const activePreviewDims = remixing
    ? remixTargetDims || plannedDims
    : completedResult
      ? {
          width: Math.max(256, completedResult.width || plannedDims.width),
          height: Math.max(256, completedResult.height || plannedDims.height),
        }
      : plannedDims;

  const previewStageState: 'idle' | 'generating' | 'completed' = remixing
    ? 'generating'
    : completedResult?.dataUrl
      ? 'completed'
      : 'idle';

  const percentValue =
    typeof remixProgress?.percent === 'number' && Number.isFinite(remixProgress.percent)
      ? Math.min(100, Math.max(0, Math.round(remixProgress.percent)))
      : null;

  const handleApplyRatioPreset = (ratioId: GalleryRemixAspectRatioId) => {
    onSelectAspectRatio(ratioId);
    const dims = resolveRemixTargetDimensions(
      ratioId,
      sourceWidth,
      sourceHeight,
      fallbackWidth,
      fallbackHeight
    );
    onChangeWidthDraft(String(dims.width));
    onChangeHeightDraft(String(dims.height));
  };

  const handleSnapWidthBlur = () => {
    const raw = Number.parseInt(widthDraft, 10);
    const snapped = snapDimensionMultipleOf32(
      Number.isFinite(raw) && raw > 0 ? raw : originalDims.width,
      GALLERY_REMIX_MIN_DIM,
      2048
    );
    onChangeWidthDraft(String(snapped));
    const detected = detectGalleryRemixAspectRatioId(
      snapped,
      parsedEditDims.height,
      sourceWidth,
      sourceHeight,
      fallbackWidth,
      fallbackHeight
    );
    if (detected) onSelectAspectRatio(detected);
  };

  const handleSnapHeightBlur = () => {
    const raw = Number.parseInt(heightDraft, 10);
    const snapped = snapDimensionMultipleOf32(
      Number.isFinite(raw) && raw > 0 ? raw : originalDims.height,
      GALLERY_REMIX_MIN_DIM,
      2048
    );
    onChangeHeightDraft(String(snapped));
    const detected = detectGalleryRemixAspectRatioId(
      parsedEditDims.width,
      snapped,
      sourceWidth,
      sourceHeight,
      fallbackWidth,
      fallbackHeight
    );
    if (detected) onSelectAspectRatio(detected);
  };

  const canSubmit = !remixing && (mode === 'variation' || positiveDraft.trim().length > 0);
  const titleText = mode === 'variation' ? '변형 생성' : '수정 재생성';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="gallery-remix-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-[85] bg-black/75 backdrop-blur-md flex items-center justify-center p-3 sm:p-5"
          onClick={onClose}
        >
          <motion.div
            key="gallery-remix-modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={titleText}
            data-testid="gallery-remix-modal"
            data-mode={mode}
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            className="kora-glass-modal w-full max-w-lg max-h-[92dvh] rounded-2xl border border-[var(--kora-border-strong)] overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--kora-border)]">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] flex items-center justify-center shrink-0">
                  {mode === 'variation' ? (
                    <Shuffle className="w-4 h-4 text-[var(--kora-accent-text)]" />
                  ) : (
                    <SlidersHorizontal className="w-4 h-4 text-[var(--kora-accent-text)]" />
                  )}
                </div>
                <div className="min-w-0">
                  <h2 className="text-[15px] font-bold text-[var(--kora-text)] truncate">
                    {titleText}
                  </h2>
                </div>
                <span className="shrink-0 whitespace-nowrap text-[12px] font-semibold px-2.5 py-0.5 rounded-lg bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] border border-[var(--kora-accent-border)]">
                  {activeEnvironmentLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="닫기"
                className="min-w-[42px] min-h-[42px] rounded-xl kora-btn-glass text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)] flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto overscroll-y-auto p-4 space-y-4">
              {/* 1. Top Preview Stage */}
              <div
                data-testid="gallery-remix-preview-stage"
                data-preview-state={previewStageState}
                className="space-y-2.5"
              >
                {previewStageState === 'idle' ? (
                  <div
                    data-testid="gallery-remix-preview-idle"
                    className="aspect-square w-full max-w-[232px] sm:max-w-[256px] mx-auto rounded-[22px] bg-[var(--kora-bg)] border border-[var(--kora-border-strong)] p-4 flex flex-col items-center justify-center gap-2"
                  >
                    <img
                      src={ARONA_IDLE_ICON_SRC}
                      alt="아로나 아이콘"
                      draggable={false}
                      className="block dark:hidden w-36 h-36 sm:w-40 sm:h-40 object-contain select-none"
                    />
                    <img
                      src={PLANA_IDLE_ICON_SRC}
                      alt="프라나 아이콘"
                      draggable={false}
                      className="hidden dark:block w-36 h-36 sm:w-40 sm:h-40 object-contain select-none"
                    />
                    <span className="text-[12px] font-semibold text-[var(--kora-accent-text)] tabular-nums whitespace-nowrap">
                      {plannedDims.width} × {plannedDims.height}
                    </span>
                  </div>
                ) : (
                  <div
                    data-testid={
                      previewStageState === 'generating'
                        ? 'gallery-remix-preview-active'
                        : 'gallery-remix-preview-completed'
                    }
                    className="relative w-full max-w-[320px] max-h-[380px] mx-auto rounded-[22px] overflow-hidden border border-[var(--kora-accent-border)] bg-[var(--kora-bg)] flex items-center justify-center"
                    style={{
                      aspectRatio: `${activePreviewDims.width} / ${activePreviewDims.height}`,
                    }}
                  >
                    {previewStageState === 'completed' && completedResult?.dataUrl ? (
                      <img
                        src={completedResult.dataUrl}
                        alt="완성 이미지"
                        decoding="async"
                        className="w-full h-full object-contain"
                      />
                    ) : remixProgress?.previewDataUrl ? (
                      <img
                        src={remixProgress.previewDataUrl}
                        alt="실시간 생성 미리보기"
                        decoding="async"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <div className="flex flex-col items-center justify-center gap-2 p-4 text-center">
                        <Loader2 className="w-7 h-7 animate-spin text-[var(--kora-accent-text)]" />
                        <span className="text-[12px] font-semibold text-[var(--kora-text-secondary)] tabular-nums">
                          {activePreviewDims.width} × {activePreviewDims.height}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {remixing && (
                  <div
                    data-testid="gallery-remix-progress-box"
                    className="rounded-xl border border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--kora-accent-text)]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span className="truncate">{remixStatus || '이미지 생성 중'}</span>
                      </div>
                      <span className="shrink-0 whitespace-nowrap tabular-nums">
                        {percentValue !== null ? `${percentValue}%` : ''}
                        {typeof remixProgress?.step === 'number' &&
                        typeof remixProgress?.totalSteps === 'number' &&
                        remixProgress.totalSteps > 0
                          ? `${percentValue !== null ? ' · ' : ''}${remixProgress.step}/${remixProgress.totalSteps}`
                          : ''}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-[var(--kora-accent)] transition-[width] duration-200"
                        style={{ width: `${percentValue ?? 8}%` }}
                      />
                    </div>
                  </div>
                )}

                {!remixing && completedResult && (
                  <div className="flex flex-wrap items-center justify-center gap-2 text-[12px] font-semibold text-[var(--kora-text-secondary)] tabular-nums">
                    <span className="px-2.5 py-1 rounded-lg bg-[var(--kora-surface-2)] border border-[var(--kora-border)]">
                      {completedResult.width} × {completedResult.height}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-[var(--kora-surface-2)] border border-[var(--kora-border)]">
                      시드 {completedResult.seed}
                    </span>
                  </div>
                )}
              </div>

              {/* 2. Common Model Selection Dropdown */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="gallery-remix-model-select"
                    className="text-[13px] font-semibold text-[var(--kora-text)]"
                  >
                    생성 모델
                  </label>
                  {isServerImage && onRefreshModels && (
                    <button
                      type="button"
                      disabled={loadingModels || remixing}
                      onClick={onRefreshModels}
                      className="min-h-[42px] px-2.5 rounded-xl kora-btn-glass text-[12px] font-semibold text-[var(--kora-text-secondary)] inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-45"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 shrink-0 ${loadingModels ? 'animate-spin' : ''}`}
                      />
                      <span>목록 갱신</span>
                    </button>
                  )}
                </div>
                <select
                  id="gallery-remix-model-select"
                  data-testid="gallery-remix-model-select"
                  disabled={remixing || modelOptions.length === 0}
                  value={selectedModelId}
                  onChange={(e) => onSelectModelId(e.target.value)}
                  className="kora-input w-full min-h-[44px] px-3.5 rounded-xl text-[13px] font-medium text-[var(--kora-text)] disabled:opacity-60"
                >
                  {modelOptions.length === 0 ? (
                    <option value="">
                      {loadingModels
                        ? '모델 목록 불러오는 중'
                        : isServerImage
                          ? 'PC 서버 기본 모델'
                          : '등록된 이미지 모델 없음'}
                    </option>
                  ) : (
                    modelOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))
                  )}
                </select>
                {modelPreviewMeta && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--kora-text-muted)] tabular-nums">
                    <span>스텝 {modelPreviewMeta.steps}</span>
                    <span>·</span>
                    <span>CFG {modelPreviewMeta.cfgScale}</span>
                    {modelPreviewMeta.hasPrefix && (
                      <span className="px-2 py-0.5 rounded-md bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] border border-[var(--kora-accent-border)] font-semibold">
                        모델 접두사 적용
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* 3. Edit-Remix Only Controls: Aspect Ratio, Direct Width/Height, Prompt Editors */}
              {mode === 'edit' && (
                <div className="space-y-4">
                  {/* Aspect Ratio Buttons */}
                  <div className="space-y-2" data-testid="gallery-remix-aspect-ratios">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[var(--kora-text)]">
                        이미지 비율
                      </span>
                      <span className="text-[12px] font-semibold text-[var(--kora-text-muted)] tabular-nums">
                        {parsedEditDims.width} × {parsedEditDims.height}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {GALLERY_REMIX_ASPECT_RATIOS.map((opt) => {
                        const active =
                          matchedRatioId !== null
                            ? matchedRatioId === opt.id
                            : aspectRatio === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={remixing}
                            data-testid={`gallery-remix-ratio-${opt.id}`}
                            aria-pressed={active}
                            onClick={() => handleApplyRatioPreset(opt.id)}
                            className={`min-h-[42px] px-2 rounded-xl text-[12px] font-semibold border transition-colors whitespace-nowrap tabular-nums disabled:opacity-50 ${
                              active
                                ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                                : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)] text-[var(--kora-text-secondary)] hover:border-[var(--kora-accent-border)] hover:text-[var(--kora-text)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Direct Width & Height Inputs */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label
                        htmlFor="gallery-remix-width-input"
                        className="text-[12px] font-semibold text-[var(--kora-text-secondary)] block"
                      >
                        가로
                      </label>
                      <input
                        id="gallery-remix-width-input"
                        data-testid="gallery-remix-width-input"
                        type="number"
                        inputMode="numeric"
                        min={512}
                        max={2048}
                        step={32}
                        disabled={remixing}
                        value={widthDraft}
                        onChange={(e) => onChangeWidthDraft(e.target.value)}
                        onBlur={handleSnapWidthBlur}
                        className="kora-input w-full min-h-[44px] px-3.5 rounded-xl text-[13px] font-semibold text-[var(--kora-text)] tabular-nums disabled:opacity-60"
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="gallery-remix-height-input"
                        className="text-[12px] font-semibold text-[var(--kora-text-secondary)] block"
                      >
                        세로
                      </label>
                      <input
                        id="gallery-remix-height-input"
                        data-testid="gallery-remix-height-input"
                        type="number"
                        inputMode="numeric"
                        min={512}
                        max={2048}
                        step={32}
                        disabled={remixing}
                        value={heightDraft}
                        onChange={(e) => onChangeHeightDraft(e.target.value)}
                        onBlur={handleSnapHeightBlur}
                        className="kora-input w-full min-h-[44px] px-3.5 rounded-xl text-[13px] font-semibold text-[var(--kora-text)] tabular-nums disabled:opacity-60"
                      />
                    </div>
                  </div>

                  {/* Positive Prompt */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="gallery-remix-positive-input"
                      className="text-[13px] font-semibold text-[var(--kora-text)] block"
                    >
                      긍정 프롬프트
                    </label>
                    <textarea
                      id="gallery-remix-positive-input"
                      data-testid="gallery-remix-positive-input"
                      rows={4}
                      disabled={remixing}
                      value={positiveDraft}
                      onFocus={(e) => handleTagFocus('remixPositive', e.currentTarget)}
                      onBlur={() => handleTagBlur('remixPositive')}
                      onClick={(e) => syncTagCursor(e.currentTarget)}
                      onKeyUp={(e) => syncTagCursor(e.currentTarget)}
                      onSelect={(e) => syncTagCursor(e.currentTarget)}
                      onChange={(e) => {
                        syncTagCursor(e.currentTarget);
                        onChangePositiveDraft(e.target.value);
                      }}
                      placeholder="긍정 프롬프트를 입력하세요"
                      className="kora-input w-full rounded-xl px-3.5 py-2.5 text-[13px] text-[var(--kora-text)] placeholder:text-[var(--kora-text-muted)] resize-y disabled:opacity-60"
                    />
                    <PromptTagAutocompleteDropdown
                      value={positiveDraft}
                      onChange={onChangePositiveDraft}
                      active={tagFocusField === 'remixPositive'}
                      cursorPos={tagCursorPos}
                      onCursorAdvance={setTagCursorPos}
                      onInteract={markTagDropdownInteraction}
                      onClose={() => setTagFocusField(null)}
                    />
                  </div>

                  {/* Negative Prompt */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="gallery-remix-negative-input"
                      className="text-[13px] font-semibold text-[var(--kora-text)] block"
                    >
                      부정 프롬프트
                    </label>
                    <textarea
                      id="gallery-remix-negative-input"
                      data-testid="gallery-remix-negative-input"
                      rows={2}
                      disabled={remixing}
                      value={negativeDraft}
                      onFocus={(e) => handleTagFocus('remixNegative', e.currentTarget)}
                      onBlur={() => handleTagBlur('remixNegative')}
                      onClick={(e) => syncTagCursor(e.currentTarget)}
                      onKeyUp={(e) => syncTagCursor(e.currentTarget)}
                      onSelect={(e) => syncTagCursor(e.currentTarget)}
                      onChange={(e) => {
                        syncTagCursor(e.currentTarget);
                        onChangeNegativeDraft(e.target.value);
                      }}
                      placeholder="부정 프롬프트를 입력하세요"
                      className="kora-input w-full rounded-xl px-3.5 py-2.5 text-[13px] text-[var(--kora-text)] placeholder:text-[var(--kora-text-muted)] resize-y disabled:opacity-60"
                    />
                    {modelPreviewMeta && modelPreviewMeta.cfgScale <= 1.0 && (
                      <p className="text-[12px] text-amber-700 dark:text-amber-300 leading-snug">
                        CFG 1.0 이하에서는 부정 프롬프트가 반영되지 않습니다
                      </p>
                    )}
                    <PromptTagAutocompleteDropdown
                      value={negativeDraft}
                      onChange={onChangeNegativeDraft}
                      active={tagFocusField === 'remixNegative'}
                      cursorPos={tagCursorPos}
                      onCursorAdvance={setTagCursorPos}
                      onInteract={markTagDropdownInteraction}
                      onClose={() => setTagFocusField(null)}
                    />
                  </div>

                  {/* Seed */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="gallery-remix-seed-input"
                      className="text-[12px] font-semibold text-[var(--kora-text-secondary)] block"
                    >
                      시드
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="gallery-remix-seed-input"
                        data-testid="gallery-remix-seed-input"
                        type="number"
                        inputMode="numeric"
                        disabled={remixing}
                        value={seedDraft}
                        onChange={(e) => onChangeSeedDraft(e.target.value)}
                        placeholder="비우면 랜덤 시드"
                        className="kora-input flex-1 min-w-0 min-h-[44px] px-3.5 rounded-xl text-[13px] font-semibold text-[var(--kora-text)] placeholder:text-[var(--kora-text-muted)] tabular-nums disabled:opacity-60"
                      />
                      {sourceSeed !== undefined && (
                        <button
                          type="button"
                          disabled={remixing}
                          onClick={() => onChangeSeedDraft(String(sourceSeed))}
                          className="min-h-[42px] px-3 rounded-xl kora-btn-glass text-[12px] font-semibold text-[var(--kora-text)] whitespace-nowrap shrink-0 disabled:opacity-45"
                        >
                          원본
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={remixing}
                        onClick={() => onChangeSeedDraft('')}
                        className="min-h-[42px] px-3 rounded-xl kora-btn-glass text-[12px] font-semibold text-[var(--kora-text)] whitespace-nowrap shrink-0 disabled:opacity-45"
                      >
                        랜덤
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Error Banner */}
              {remixError && (
                <div
                  data-testid="gallery-remix-modal-error"
                  className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 flex items-center justify-between gap-2 text-[12px] text-rose-700 dark:text-rose-300"
                >
                  <span className="break-words flex-1">{remixError}</span>
                  <button
                    type="button"
                    onClick={onDismissError}
                    aria-label="오류 닫기"
                    className="min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center text-rose-600 dark:text-rose-300 hover:bg-rose-500/15 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            {/* Footer Action Button */}
            <div className="shrink-0 p-4 border-t border-[var(--kora-border)] flex items-center gap-2">
              {remixing ? (
                <button
                  type="button"
                  data-testid="gallery-remix-cancel-btn"
                  onClick={onCancel}
                  className="w-full min-h-[44px] px-4 rounded-xl border border-rose-500/45 bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 text-[14px] font-semibold flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
                >
                  <Square className="w-3.5 h-3.5 fill-current shrink-0" />
                  <span>생성 중단</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="gallery-remix-submit-btn"
                  disabled={!canSubmit}
                  onClick={onSubmit}
                  className="kora-btn-primary w-full min-h-[44px] px-4 rounded-xl text-[14px] font-semibold flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-45 disabled:pointer-events-none"
                >
                  {mode === 'variation' ? (
                    <>
                      <Shuffle className="w-4 h-4 shrink-0" />
                      <span>변형 생성 시작</span>
                    </>
                  ) : (
                    <>
                      <SlidersHorizontal className="w-4 h-4 shrink-0" />
                      <span>수정 재생성 시작</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
