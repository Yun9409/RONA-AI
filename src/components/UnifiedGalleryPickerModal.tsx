import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Images, RefreshCw, Search, X } from 'lucide-react';
import type { EngineSettings, GeneratedImageItem, ImageBackendMode } from '../types/studio';
import {
  isVideoGalleryItem,
  loadGalleryImagesFromIdb,
  resolveFullGalleryItem,
  syncUnifiedGalleryFromNative,
} from '../utils/imageGalleryIdb';
import {
  GALLERY_PAGE_SIZE,
  ensureRuntimeThumbnailForItem,
  resolveGridThumbnailSrc,
} from '../utils/galleryThumbnail';
import { useOverlayBackHandler } from '../utils/backNavigation';
import {
  getCachedGallerySemanticScores,
  isMlKitFeatureUsable,
  scheduleGallerySemanticSearch,
} from '../utils/mlKitGenAiService';

interface UnifiedGalleryPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (item: GeneratedImageItem) => void;
  title?: string;
  subtitle?: string;
  currentImageUrl?: string;
  settings?: EngineSettings;
}

const BACKEND_LABELS: Record<ImageBackendMode, string> = {
  sd: '로컬 이미지 (SD)',
  forge: 'Forge',
  comfyui: 'ComfyUI',
  openrouter: 'OpenRouter',
  novelai: 'NovelAI',
  custom_api: '커스텀 API',
};

export const UnifiedGalleryPickerModal: React.FC<UnifiedGalleryPickerModalProps> = ({
  isOpen,
  onClose,
  onSelect,
  title = '통합 갤러리',
  subtitle = 'SD · WebUI 저장 이미지',
  currentImageUrl,
  settings,
}) => {
  useOverlayBackHandler(isOpen, onClose);

  const [images, setImages] = useState<GeneratedImageItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(GALLERY_PAGE_SIZE);
  const [brokenIds, setBrokenIds] = useState<Set<string>>(() => new Set());
  const [runtimeThumbMap, setRuntimeThumbMap] = useState<Record<string, string>>({});
  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [semanticTick, setSemanticTick] = useState(0);
  const mountedRef = useRef(true);
  const fetchSeqRef = useRef(0);

  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      fetchSeqRef.current += 1;
    };
  }, []);

  const fetchGallery = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    try {
      const list = await loadGalleryImagesFromIdb();
      if (!mountedRef.current || !isOpenRef.current || seq !== fetchSeqRef.current) return;
      setImages(list);
      const synced = await syncUnifiedGalleryFromNative(list, { drainAll: true });
      if (!mountedRef.current || !isOpenRef.current || seq !== fetchSeqRef.current) return;
      setImages(synced.items);
    } catch {
      // Ignore sync errors gracefully
    } finally {
      if (mountedRef.current && isOpenRef.current && seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setVisibleLimit(GALLERY_PAGE_SIZE);
      void fetchGallery();
    } else {
      fetchSeqRef.current += 1;
      setLoading(false);
      setImages([]);
      setBrokenIds(new Set());
      setRuntimeThumbMap({});
      setSelectingId(null);
      setQuery('');
    }
  }, [isOpen, fetchGallery]);

  const imageOnly = useMemo(
    () => images.filter((item) => !isVideoGalleryItem(item)),
    [images]
  );

  useEffect(() => {
    if (!isOpen || !query.trim() || !settings) return;
    scheduleGallerySemanticSearch({
      query,
      items: imageOnly,
      settings,
      onUpdated: () => setSemanticTick((t) => t + 1),
    });
  }, [isOpen, query, imageOnly, settings]);

  const semanticResult = useMemo(() => {
    void semanticTick;
    return getCachedGallerySemanticScores(imageOnly, query);
  }, [imageOnly, query, semanticTick]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return imageOnly;
    const list = imageOnly.filter((item) => {
      const backendLabel = BACKEND_LABELS[item.backend] || item.backend || '';
      const lexical =
        (item.prompt || '').toLowerCase().includes(q) ||
        (item.model || '').toLowerCase().includes(q) ||
        backendLabel.toLowerCase().includes(q);
      if (lexical) return true;
      return (semanticResult.scores.get(item.id) ?? 0) >= 0.42;
    });
    if (semanticResult.active) {
      return [...list].sort(
        (a, b) => (semanticResult.scores.get(b.id) ?? 0) - (semanticResult.scores.get(a.id) ?? 0)
      );
    }
    return list;
  }, [imageOnly, query, semanticResult]);

  const visibleFiltered = useMemo(
    () => filtered.slice(0, visibleLimit),
    [filtered, visibleLimit]
  );

  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    const pending = visibleFiltered.filter((it) => {
      if (runtimeThumbMap[it.id]) return false;
      return resolveGridThumbnailSrc(it).needsAsyncThumbnail;
    });
    if (pending.length === 0) return undefined;
    for (const item of pending) {
      void ensureRuntimeThumbnailForItem(item).then((thumb) => {
        if (cancelled || !mountedRef.current || !thumb) return;
        setRuntimeThumbMap((prev) => (prev[item.id] === thumb ? prev : { ...prev, [item.id]: thumb }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [isOpen, visibleFiltered, runtimeThumbMap]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="kora-glass-modal w-full sm:max-w-3xl max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="kora-glass-bar flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-slate-200/60 dark:border-white/[0.08]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#3B9EFF]/15 border border-[#3B9EFF]/35 flex items-center justify-center shrink-0">
              <Images className="w-4 h-4 text-[#3B9EFF]" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
                {title}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void fetchGallery()}
              disabled={loading}
              className="kora-btn-glass h-9 w-9 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 disabled:opacity-50"
              aria-label="갤러리 새로고침"
              title="새로고침"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="kora-btn-glass h-9 w-9 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300"
              aria-label="닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search & Counter Bar */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200/50 dark:border-white/[0.06] flex items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                settings &&
                isMlKitFeatureUsable('embedding', settings) &&
                settings.mlKitGenAi?.enableSemanticGallerySearch !== false
                  ? '시맨틱 · 프롬프트, 모델명, 엔진으로 검색...'
                  : '프롬프트, 모델명, 엔진으로 검색...'
              }
              className="kora-input w-full h-10 pl-9 pr-3 rounded-xl text-xs text-slate-900 dark:text-white"
            />
          </div>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
            {filtered.length} / {imageOnly.length}장
          </span>
        </div>

        {/* Gallery Grid */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 pb-[max(1.5rem,var(--safe-bottom))]">
          {loading && images.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-400">
              <RefreshCw className="w-6 h-6 animate-spin text-[#3B9EFF]" />
              <p className="text-xs">통합 갤러리를 불러오는 중...</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-14 px-4 text-center rounded-2xl border border-dashed border-slate-300/70 dark:border-white/10 space-y-2">
              <Images className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                {imageOnly.length === 0
                  ? '통합 갤러리에 저장된 이미지가 아직 없습니다.'
                  : '검색 조건에 맞는 이미지가 없습니다.'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {imageOnly.length === 0
                  ? 'Lana(이미지 생성)나 WebUI 브라우저에서 이미지를 생성하면 자동으로 표시됩니다.'
                  : '다른 검색어를 입력하거나 검색어를 지워보세요.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="columns-2 sm:columns-3 md:columns-4 gap-2.5">
                {visibleFiltered.map((item) => {
                  const isSelected = Boolean(currentImageUrl && currentImageUrl === item.dataUrl);
                  const backendLabel = BACKEND_LABELS[item.backend] || item.backend;
                  const gridThumb = resolveGridThumbnailSrc(item);
                  const imgSrc = runtimeThumbMap[item.id] || gridThumb.src;
                  const waitingThumb = !imgSrc && gridThumb.needsAsyncThumbnail;
                  const isBroken = brokenIds.has(item.id) || (!imgSrc && !waitingThumb);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={isBroken || Boolean(selectingId)}
                      onClick={() => {
                        if (isBroken || selectingId) return;
                        setSelectingId(item.id);
                        void resolveFullGalleryItem(item)
                          .catch(() => item)
                          .then((full) => {
                            if (!mountedRef.current) return;
                            onSelect(full);
                            onClose();
                          })
                          .finally(() => {
                            if (mountedRef.current) setSelectingId(null);
                          });
                      }}
                      className={`group relative block w-full break-inside-avoid mb-2.5 rounded-2xl overflow-hidden text-left transition-all border ${
                        isBroken
                          ? 'opacity-45 cursor-not-allowed border-slate-300/40 dark:border-white/[0.06]'
                          : isSelected
                            ? 'border-[#3B9EFF] ring-2 ring-[#3B9EFF]/50'
                            : 'border-slate-200/70 dark:border-white/[0.08] hover:border-[#3B9EFF]/60'
                      } bg-slate-900/40`}
                    >
                    <div className="w-full overflow-hidden bg-black/30">
                      {isBroken ? (
                        <div className="aspect-[4/3] w-full flex flex-col items-center justify-center gap-1 text-slate-400 p-2 text-center">
                          <Images className="w-5 h-5 opacity-60" />
                          <span className="text-[10px]">불러올 수 없음</span>
                        </div>
                      ) : waitingThumb ? (
                        <div
                          className="w-full bg-slate-900/40 animate-pulse"
                          style={{
                            aspectRatio:
                              item.width > 0 && item.height > 0 ? `${item.width} / ${item.height}` : '4 / 3',
                          }}
                        />
                      ) : (
                        <img
                          src={imgSrc}
                          alt={item.prompt || '갤러리 이미지'}
                          loading="lazy"
                          decoding="async"
                          onError={() =>
                            setBrokenIds((prev) => {
                              if (prev.has(item.id)) return prev;
                              const next = new Set(prev);
                              next.add(item.id);
                              return next;
                            })
                          }
                          className="block w-full h-auto object-contain group-hover:scale-[1.03] transition-transform duration-200"
                        />
                      )}
                    </div>

                    {isSelected && (
                      <div className="absolute top-2 right-2 w-6 h-6 rounded-full bg-[#3B9EFF] text-white flex items-center justify-center shadow-md">
                        <Check className="w-3.5 h-3.5" />
                      </div>
                    )}

                    <div className="p-2 bg-slate-950/75 backdrop-blur-sm space-y-0.5">
                      <p className="text-[11px] font-medium text-white truncate">
                        {item.prompt?.trim() || item.model || '생성 이미지'}
                      </p>
                      <div className="flex items-center justify-between gap-1 text-[10px] text-slate-400 font-mono">
                        <span className="truncate">{backendLabel}</span>
                        {item.width > 0 && item.height > 0 && (
                          <span className="shrink-0">
                            {item.width}×{item.height}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
              </div>
              {filtered.length > visibleLimit && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((n) => n + GALLERY_PAGE_SIZE)}
                    className="kora-btn-glass h-9 px-4 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    더 보기 ({filtered.length - visibleLimit}개 남음)
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
