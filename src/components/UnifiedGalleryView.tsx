import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BlurUpImage, CountUpNumber, SkeletonThumbnailGrid } from './MotionPrimitives';
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Film,
  Filter,
  Globe,
  Heart,
  Images,
  Loader2,
  Minus,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { SegmentedControl } from './ui/RonaPrimitives';
import type {
  CharacterCard,
  EngineSettings,
  GallerySourceType,
  GeneratedImageItem,
} from '../types/studio';
import { parseCharacterFile } from '../utils/fileParsers';
import {
  generateStudioImage,
  type ImageGenerationProgress,
} from '../utils/imageBackends';
import {
  fetchPcServerModels,
  isPcServerImage,
  revokePcServerObjectUrl,
} from '../utils/pcServerClient';
import { extractImageMetadataFromDataUrl } from '../utils/imageMetadataExtractor';
import type { RonaServerModelsCatalog } from '../sdk/ronaSdkTypes';
import { buildIsolatedLocalModelSwitchPatch } from '../sdk/ronaHostBridge';
import { resolveSdStudioSettings } from '../utils/sdStudioHelpers';
import {
  GalleryRemixModal,
  type GalleryRemixCompletedResult,
  type GalleryRemixModalMode,
} from './GalleryRemixModal';
import {
  clearAllGalleryItemsCompletely,
  computeDataUrlFingerprint,
  deleteGalleryItemsCompletely,
  getGallerySourceCategory,
  isVideoGalleryItem,
  loadFullGalleryImageById,
  loadGalleryImagesFromIdb,
  resolveFullGalleryItem,
  probeImageDimensions,
  resolveGalleryPosterUrl,
  resolveGalleryVideoUrl,
  saveGalleryImageToIdb,
  syncUnifiedGalleryFromNative,
} from '../utils/imageGalleryIdb';
import { scheduleAutoSyncPush } from '../utils/ronaSyncClient';
import {
  GALLERY_PAGE_SIZE,
  ensureRuntimeThumbnailForItem,
  generateLightweightThumbnail,
  resolveGridThumbnailSrc,
} from '../utils/galleryThumbnail';
import { KoraOnDevice, isNativeAndroidApp } from '../utils/nativeBridge';
import { runWithImageBackendLifecycle } from '../utils/onDeviceLifecycle';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { hapticMedium, hapticSelection } from '../utils/haptics';
import { MlKitImageDescribeButton } from './MlKitAssistWidgets';
import {
  GALLERY_REMIX_ASPECT_RATIOS,
  GALLERY_REMIX_MIN_DIM,
  buildGalleryRemixModelOptions,
  generateUniquePositiveSeed,
  resolveGalleryRemixExecutionSettings,
  resolveRemixTargetDimensions,
  snapDimensionMultipleOf32,
  type GalleryRemixAspectRatioId,
} from '../utils/galleryRemixHelpers';
import {
  GALLERY_ORIENTATION_FILTERS,
  GALLERY_RATIO_PRESETS,
  GALLERY_SORT_OPTIONS,
  aggregateGalleryFacets,
  distributeItemsRowMajor,
  extractGalleryMetadataForIndex,
  matchesGalleryAttributeFilters,
  readGalleryFavoriteIds,
  readGalleryMetaIndex,
  resolveGalleryColumnCount,
  resolveGalleryItemMeta,
  sortGalleryItems,
  toggleGalleryFavoriteId,
  writeGalleryMetaIndex,
  type GalleryAspectFilter,
  type GalleryIndexedMetadata,
  type GalleryLoraMatchMode,
  type GallerySortOption,
} from '../utils/galleryFilterSort';
import {
  checkMlKitFeatureReadyOrExplain,
  ensureMlKitCapabilitiesChecked,
  getCachedGallerySemanticScores,
  getMlKitFeatureCapability,
  scheduleGallerySemanticSearch,
  shouldShowMlKitFeatureButton,
  subscribeMlKitCapabilities,
  type MlKitCapabilitiesSnapshot,
} from '../utils/mlKitGenAiService';

const GALLERY_COLUMNS_STORAGE_KEY = 'kora_gallery_columns_v1';
const MIN_GALLERY_COLUMNS = 1;
const MAX_GALLERY_COLUMNS = 5;
const PINCH_ZOOM_IN_RATIO = 1.22;
const PINCH_ZOOM_OUT_RATIO = 0.82;
const LONG_PRESS_SELECT_MS = 380;
const DRAG_AUTO_SCROLL_EDGE_PX = 64;

function clampGalleryColumns(value: number): number {
  if (!Number.isFinite(value)) return 2;
  return Math.max(MIN_GALLERY_COLUMNS, Math.min(MAX_GALLERY_COLUMNS, Math.round(value)));
}

function readStoredGalleryColumns(): number | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(GALLERY_COLUMNS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= MIN_GALLERY_COLUMNS && parsed <= MAX_GALLERY_COLUMNS) {
      return parsed;
    }
  } catch {
    // Ignore storage read error
  }
  return null;
}

function writeStoredGalleryColumns(cols: number): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(GALLERY_COLUMNS_STORAGE_KEY, String(clampGalleryColumns(cols)));
  } catch {
    // Ignore storage write error
  }
}

interface UnifiedGalleryViewProps {
  settings: EngineSettings;
  characters: CharacterCard[];
  activeCharId: string;
  onSetCharacterAvatar: (charId: string, dataUrl: string) => void;
  onAddCharacterAsset: (charId: string, assetName: string, dataUrl: string) => void;
  onImportCharacterCard?: (card: CharacterCard) => void;
  onOpenWebUi: () => void;
  onOpenSdStudio?: () => void;
  onSetWallpaper?: (dataUrl: string) => void;
}

type SourceFilter = 'all' | GallerySourceType;
type MediaFilter = 'all' | 'image' | 'video';

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.max(1, Math.round(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const SOURCE_META: Record<
  GallerySourceType,
  { label: string; badgeClass: string; tileBadgeClass: string }
> = {
  webui: {
    label: 'SD · WebUI',
    badgeClass:
      'bg-sky-500/15 text-sky-700 border-sky-500/35 dark:bg-sky-500/20 dark:text-sky-200 dark:border-sky-400/35',
    tileBadgeClass: 'bg-slate-950/75 text-sky-200 border-sky-400/50',
  },
  chat: {
    label: '채팅',
    badgeClass:
      'bg-violet-500/15 text-violet-700 border-violet-500/35 dark:bg-violet-500/20 dark:text-violet-200 dark:border-violet-400/35',
    tileBadgeClass: 'bg-slate-950/75 text-violet-200 border-violet-400/50',
  },
  import: {
    label: '가져옴',
    badgeClass:
      'bg-emerald-500/15 text-emerald-700 border-emerald-500/35 dark:bg-emerald-500/20 dark:text-emerald-200 dark:border-emerald-400/35',
    tileBadgeClass: 'bg-slate-950/75 text-emerald-200 border-emerald-400/50',
  },
};

const BACKEND_LABEL_MAP: Record<EngineSettings['imageBackend'], string> = {
  sd: '온디바이스 이미지',
  comfyui: 'ComfyUI',
  forge: 'WebUI Forge Neo',
  openrouter: 'OpenRouter',
  novelai: 'NovelAI V5',
  custom_api: '커스텀 API',
};

const PLACEHOLDER_PROMPTS = new Set([
  'WebUI 생성 이미지',
  'WebUI 생성 영상',
  'WebUI 저장 이미지',
  'WebUI 브라우저에서 생성됨',
  '가져온 이미지',
  '가져온 영상',
]);

interface ResolvedRemixMetadata {
  hasPrompt: boolean;
  prompt: string;
  negativePrompt: string;
  seed?: number;
}

function isPlaceholderOrFilenamePrompt(prompt: string, fileName?: string): boolean {
  const trimmed = (prompt || '').trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_PROMPTS.has(trimmed)) return true;
  if (/원본\s*다운로드\s*\([^)]+\)$/.test(trimmed)) return true;
  const cleanFile = (fileName || '').trim();
  if (cleanFile && trimmed.toLowerCase() === cleanFile.toLowerCase()) return true;
  if (/^[^,\n\r]+\.(png|jpe?g|webp|gif|bmp|avif|mp4|webm|mov|m4v)$/i.test(trimmed)) {
    return true;
  }
  return false;
}

function hasPngCharacterCardChunk(dataUrl?: string): boolean {
  if (!dataUrl || typeof dataUrl !== 'string') return false;
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return false;
  try {
    const bin = atob(match[1].replace(/\s+/g, ''));
    if (bin.length < 24) return false;
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    for (let i = 0; i < sig.length; i += 1) {
      if (bin.charCodeAt(i) !== sig[i]) return false;
    }
    let offset = 8;
    while (offset + 12 <= bin.length) {
      const length =
        ((bin.charCodeAt(offset) << 24) |
          (bin.charCodeAt(offset + 1) << 16) |
          (bin.charCodeAt(offset + 2) << 8) |
          bin.charCodeAt(offset + 3)) >>>
        0;
      const type = bin.slice(offset + 4, offset + 8);
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > bin.length) break;
      if (type === 'IEND') break;
      if ((type === 'tEXt' || type === 'iTXt' || type === 'zTXt') && length > 0) {
        const nullIdx = bin.indexOf('\0', dataStart);
        if (nullIdx > dataStart && nullIdx < dataEnd) {
          const kw = bin.slice(dataStart, nullIdx).trim().toLowerCase();
          if (kw === 'chara' || kw === 'ccv3') return true;
        }
      }
      offset = dataEnd + 4;
    }
  } catch {
    return false;
  }
  return false;
}

function resolveRemixMetadata(item: GeneratedImageItem | null): ResolvedRemixMetadata {
  if (!item || isVideoGalleryItem(item)) {
    return { hasPrompt: false, prompt: '', negativePrompt: '' };
  }
  const rawPrompt = (item.prompt || '').trim();
  const rawNegative = (item.negativePrompt || '').trim();
  const itemSeed =
    typeof item.seed === 'number' && Number.isFinite(item.seed) && item.seed > 0
      ? Math.floor(item.seed)
      : undefined;

  if (!isPlaceholderOrFilenamePrompt(rawPrompt, item.fileName)) {
    return {
      hasPrompt: true,
      prompt: rawPrompt,
      negativePrompt: rawNegative,
      ...(itemSeed !== undefined ? { seed: itemSeed } : {}),
    };
  }

  const extracted = extractImageMetadataFromDataUrl(item.dataUrl);
  const extractedPrompt = (extracted?.rawPositivePrompt || extracted?.positivePrompt || '').trim();
  if (extracted?.hasMetadata && extractedPrompt) {
    const resolvedSeed = extracted.seed ?? itemSeed;
    return {
      hasPrompt: true,
      prompt: extractedPrompt,
      negativePrompt: (extracted.negativePrompt || rawNegative).trim(),
      ...(resolvedSeed !== undefined ? { seed: resolvedSeed } : {}),
    };
  }

  return { hasPrompt: false, prompt: '', negativePrompt: '' };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('파일 읽기 실패'));
    reader.readAsDataURL(file);
  });
}

function probeVideoFile(
  source: File | string
): Promise<{ width: number; height: number; durationSec?: number; thumbnailDataUrl?: string }> {
  const objectUrl = typeof source === 'string' ? null : URL.createObjectURL(source);
  const videoUrl = objectUrl ?? (source as string);
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    let settled = false;
    const finish = (res: {
      width: number;
      height: number;
      durationSec?: number;
      thumbnailDataUrl?: string;
    }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // Ignore revoke error
        }
      }
      resolve(res);
    };
    const timer = window.setTimeout(
      () => finish({ width: 720, height: 1280 }),
      4500
    );
    video.onloadedmetadata = () => {
      const w = video.videoWidth || 720;
      const h = video.videoHeight || 1280;
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? Number(video.duration.toFixed(1)) : undefined;
      try {
        video.currentTime = Math.min(0.15, (video.duration || 1) * 0.1);
      } catch {
        finish({ width: w, height: h, durationSec: dur });
      }
    };
    video.onseeked = () => {
      const w = video.videoWidth || 720;
      const h = video.videoHeight || 1280;
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? Number(video.duration.toFixed(1)) : undefined;
      let thumb: string | undefined;
      try {
        const scale = Math.min(1, 480 / Math.max(w, h));
        const cw = Math.max(64, Math.round(w * scale));
        const ch = Math.max(64, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, cw, ch);
          thumb = canvas.toDataURL('image/jpeg', 0.84);
        }
      } catch {
        // Ignore thumbnail capture failure
      }
      finish({ width: w, height: h, durationSec: dur, thumbnailDataUrl: thumb });
    };
    video.onerror = () => finish({ width: 720, height: 1280 });
    video.src = videoUrl;
  });
}

interface FullscreenImageZoomOverlayProps {
  open: boolean;
  src: string;
  alt: string;
  onClose: () => void;
}

const FullscreenImageZoomOverlay: React.FC<FullscreenImageZoomOverlayProps> = ({
  open,
  src,
  alt,
  onClose,
}) => {
  const MIN_SCALE = 1;
  const MAX_SCALE = 5;
  const DOUBLE_TAP_SCALE = 2.5;

  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [animating, setAnimating] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const scaleRef = useRef(1);
  const panRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    startScale: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);
  const dragStartRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    moved: boolean;
    startedOnImage: boolean;
  } | null>(null);
  const didMultiTouchRef = useRef(false);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);

  scaleRef.current = scale;
  panRef.current = pan;

  useOverlayBackHandler(open, onClose);

  useEffect(() => {
    if (!open) return;
    setScale(1);
    setPan({ x: 0, y: 0 });
    setAnimating(false);
    scaleRef.current = 1;
    panRef.current = { x: 0, y: 0 };
    pointersRef.current.clear();
    pinchStartRef.current = null;
    dragStartRef.current = null;
    didMultiTouchRef.current = false;
    lastTapRef.current = null;
  }, [open, src]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const clampPan = useCallback(
    (nextPan: { x: number; y: number }, targetScale: number): { x: number; y: number } => {
      if (targetScale <= 1.001) return { x: 0, y: 0 };
      const container = containerRef.current;
      const img = imgRef.current;
      if (!container) return nextPan;
      const rect = container.getBoundingClientRect();
      const baseW = img && img.offsetWidth > 0 ? img.offsetWidth : rect.width;
      const baseH = img && img.offsetHeight > 0 ? img.offsetHeight : rect.height;
      const maxX = Math.max(0, (baseW * targetScale - rect.width) / 2);
      const maxY = Math.max(0, (baseH * targetScale - rect.height) / 2);
      return {
        x: Math.max(-maxX, Math.min(maxX, nextPan.x)),
        y: Math.max(-maxY, Math.min(maxY, nextPan.y)),
      };
    },
    [],
  );

  const applyTransform = useCallback(
    (nextScale: number, nextPan: { x: number; y: number }, animate: boolean) => {
      const clampedScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, nextScale));
      const clampedPan = clampPan(nextPan, clampedScale);
      scaleRef.current = clampedScale;
      panRef.current = clampedPan;
      setAnimating(animate);
      setScale(clampedScale);
      setPan(clampedPan);
    },
    [clampPan],
  );

  const zoomAroundPoint = useCallback(
    (clientX: number, clientY: number, targetScale: number, animate: boolean) => {
      const container = containerRef.current;
      const s1 = Math.max(MIN_SCALE, Math.min(MAX_SCALE, targetScale));
      if (s1 <= 1.001 || !container) {
        applyTransform(1, { x: 0, y: 0 }, animate);
        return;
      }
      const rect = container.getBoundingClientRect();
      const dx = clientX - (rect.left + rect.width / 2);
      const dy = clientY - (rect.top + rect.height / 2);
      const s0 = scaleRef.current;
      const p0 = panRef.current;
      const nextX = dx - ((dx - p0.x) / s0) * s1;
      const nextY = dy - ((dy - p0.y) / s0) * s1;
      applyTransform(s1, { x: nextX, y: nextY }, animate);
    },
    [applyTransform],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture failure
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      dragStartRef.current = null;
      didMultiTouchRef.current = true;
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      pinchStartRef.current = {
        dist,
        midX,
        midY,
        startScale: scaleRef.current,
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
      };
      setAnimating(false);
    } else if (pointersRef.current.size === 1) {
      didMultiTouchRef.current = false;
      dragStartRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
        moved: false,
        startedOnImage: e.target === imgRef.current,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size >= 2 && pinchStartRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const {
        dist: startDist,
        midX: startMidX,
        midY: startMidY,
        startScale,
        startPanX,
        startPanY,
      } = pinchStartRef.current;
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, startScale * (dist / startDist)));
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const dx0 = startMidX - (rect.left + rect.width / 2);
      const dy0 = startMidY - (rect.top + rect.height / 2);
      const dx1 = midX - (rect.left + rect.width / 2);
      const dy1 = midY - (rect.top + rect.height / 2);
      const nextX = dx1 - ((dx0 - startPanX) / startScale) * nextScale;
      const nextY = dy1 - ((dy0 - startPanY) / startScale) * nextScale;
      applyTransform(nextScale, { x: nextX, y: nextY }, false);
    } else if (
      pointersRef.current.size === 1 &&
      dragStartRef.current &&
      dragStartRef.current.pointerId === e.pointerId
    ) {
      const dx = e.clientX - dragStartRef.current.startX;
      const dy = e.clientY - dragStartRef.current.startY;
      if (Math.hypot(dx, dy) > 6) {
        dragStartRef.current.moved = true;
      }
      if (scaleRef.current > 1.01) {
        applyTransform(
          scaleRef.current,
          {
            x: dragStartRef.current.startPanX + dx,
            y: dragStartRef.current.startPanY + dy,
          },
          false,
        );
      }
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size === 1) {
      pinchStartRef.current = null;
      const remaining = Array.from(pointersRef.current.entries())[0];
      if (remaining) {
        const [remId, remPt] = remaining;
        dragStartRef.current = {
          pointerId: remId,
          startX: remPt.x,
          startY: remPt.y,
          startPanX: panRef.current.x,
          startPanY: panRef.current.y,
          moved: true,
          startedOnImage: true,
        };
      }
      return;
    }

    if (pointersRef.current.size === 0) {
      pinchStartRef.current = null;
      if (scaleRef.current < 1.03) {
        applyTransform(1, { x: 0, y: 0 }, true);
      }
      if (
        e.type === 'pointerup' &&
        !didMultiTouchRef.current &&
        dragStartRef.current &&
        !dragStartRef.current.moved
      ) {
        const now = Date.now();
        if (
          lastTapRef.current &&
          now - lastTapRef.current.time <= 300 &&
          Math.hypot(e.clientX - lastTapRef.current.x, e.clientY - lastTapRef.current.y) <= 36
        ) {
          lastTapRef.current = null;
          if (scaleRef.current > 1.05) {
            applyTransform(1, { x: 0, y: 0 }, true);
          } else {
            zoomAroundPoint(e.clientX, e.clientY, DOUBLE_TAP_SCALE, true);
          }
        } else if (!dragStartRef.current.startedOnImage) {
          lastTapRef.current = null;
          onClose();
        } else {
          lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
        }
      }
      dragStartRef.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    zoomAroundPoint(e.clientX, e.clientY, scaleRef.current * factor, false);
  };

  return (
    <AnimatePresence>
      {open && src && (
        <motion.div
          key="gallery-fullscreen-zoom-overlay"
          ref={containerRef}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUpOrCancel}
          onPointerCancel={handlePointerUpOrCancel}
          onWheel={handleWheel}
          className="fixed inset-0 z-[90] bg-black/95 flex items-center justify-center overflow-hidden select-none touch-none"
          role="dialog"
          aria-modal="true"
          aria-label="전체 화면 이미지 확대 보기"
        >
          <div className="fixed top-[max(0.75rem,var(--safe-top))] right-3 z-10 flex items-center gap-2">
            {scale > 1.05 && (
              <button
                type="button"
                onClick={() => applyTransform(1, { x: 0, y: 0 }, true)}
                className="h-9 px-3 rounded-full bg-black/60 hover:bg-black/80 border border-white/20 text-xs font-mono font-semibold text-white tabular-nums"
                aria-label="원래 크기로 되돌리기"
              >
                {Math.round(scale * 100)}%
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="전체 화면 닫기"
              className="w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 border border-white/20 text-white flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <img
            ref={imgRef}
            src={src}
            alt={alt}
            draggable={false}
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
              transformOrigin: 'center center',
            }}
            className={`block max-w-full max-h-full w-auto h-auto object-contain select-none will-change-transform ${
              animating ? 'transition-transform duration-200 ease-out' : 'transition-none'
            } ${scale > 1.01 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
          />

          <div className="pointer-events-none fixed bottom-[max(1rem,var(--safe-bottom))] left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/55 border border-white/15 text-[12px] text-white/75 whitespace-nowrap">
            더블탭 확대 · 핀치 줌 · 드래그 이동
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export const UnifiedGalleryView: React.FC<UnifiedGalleryViewProps> = ({
  settings,
  characters,
  activeCharId,
  onSetCharacterAvatar,
  onAddCharacterAsset,
  onImportCharacterCard,
  onOpenWebUi,
  onOpenSdStudio,
  onSetWallpaper,
}) => {
  const isNative = isNativeAndroidApp();
  const [items, setItems] = useState<GeneratedImageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [hasMoreNative, setHasMoreNative] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [query, setQuery] = useState('');
  const [checkpointFilter, setCheckpointFilter] = useState<string>('');
  const [selectedLoras, setSelectedLoras] = useState<string[]>([]);
  const [loraMatchMode, setLoraMatchMode] = useState<GalleryLoraMatchMode>('any');
  const [loraSearch, setLoraSearch] = useState('');
  const [aspectFilter, setAspectFilter] = useState<GalleryAspectFilter>('all');
  const [sortBy, setSortBy] = useState<GallerySortOption>('newest');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(() => readGalleryFavoriteIds());
  const [metaIndex, setMetaIndex] = useState<Record<string, GalleryIndexedMetadata>>(() =>
    readGalleryMetaIndex(),
  );
  const [userColumnCount, setUserColumnCount] = useState<number | null>(() =>
    readStoredGalleryColumns(),
  );
  const userColumnCountRef = useRef<number | null>(userColumnCount);
  userColumnCountRef.current = userColumnCount;
  const [columnCount, setColumnCount] = useState<number>(() => {
    const stored = readStoredGalleryColumns();
    if (stored !== null) return stored;
    return resolveGalleryColumnCount(typeof window !== 'undefined' ? window.innerWidth : 390);
  });
  const columnCountRef = useRef<number>(columnCount);
  columnCountRef.current = columnCount;
  const [columnHudBadge, setColumnHudBadge] = useState<string | null>(null);
  const columnHudTimerRef = useRef<number | null>(null);
  const [dragSelectActive, setDragSelectActive] = useState(false);
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const [statusToastTone, setStatusToastTone] = useState<'info' | 'success' | 'error'>('info');

  // Lightbox state
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailDownloadState, setDetailDownloadState] = useState<'idle' | 'saving' | 'done'>('idle');
  const [zoomLightboxOpen, setZoomLightboxOpen] = useState(false);
  const [targetCharId, setTargetCharId] = useState<string>(
    activeCharId || characters[0]?.id || '',
  );
  const [assetNameInput, setAssetNameInput] = useState('');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [mlKitDescriptions, setMlKitDescriptions] = useState<Record<string, string>>({});
  const [semanticTick, setSemanticTick] = useState(0);
  const [semanticSearchEnabled, setSemanticSearchEnabled] = useState<boolean>(
    () => settings.mlKitGenAi?.enableSemanticGallerySearch !== false,
  );
  const [, setMlKitCapSnap] = useState<MlKitCapabilitiesSnapshot | null>(null);

  useEffect(() => {
    setSemanticSearchEnabled(settings.mlKitGenAi?.enableSemanticGallerySearch !== false);
  }, [settings.mlKitGenAi?.enableSemanticGallerySearch]);

  useEffect(() => {
    ensureMlKitCapabilitiesChecked();
    return subscribeMlKitCapabilities(setMlKitCapSnap);
  }, []);

  useEffect(() => {
    if (!confirmClearAll) return;
    const id = window.setTimeout(() => setConfirmClearAll(false), 5000);
    return () => window.clearTimeout(id);
  }, [confirmClearAll]);

  // One-click remix state
  const [remixing, setRemixing] = useState(false);
  const remixingRef = useRef(false);
  remixingRef.current = remixing;
  const [remixStatus, setRemixStatus] = useState<string | null>(null);
  const [remixProgress, setRemixProgress] = useState<ImageGenerationProgress | null>(null);
  const [remixTargetDims, setRemixTargetDims] = useState<{ width: number; height: number } | null>(null);
  const [remixError, setRemixError] = useState<string | null>(null);
  const [remixModalMode, setRemixModalMode] = useState<GalleryRemixModalMode | null>(null);
  const lastRemixModeRef = useRef<GalleryRemixModalMode>('variation');
  const [remixSourceItem, setRemixSourceItem] = useState<GeneratedImageItem | null>(null);
  const [remixSourceSeed, setRemixSourceSeed] = useState<number | undefined>(undefined);
  const [remixPositiveDraft, setRemixPositiveDraft] = useState('');
  const [remixNegativeDraft, setRemixNegativeDraft] = useState('');
  const [remixSeedDraft, setRemixSeedDraft] = useState('');
  const [remixAspectRatio, setRemixAspectRatio] = useState<GalleryRemixAspectRatioId>('original');
  const [remixWidthDraft, setRemixWidthDraft] = useState('');
  const [remixHeightDraft, setRemixHeightDraft] = useState('');
  const [remixSelectedModelId, setRemixSelectedModelId] = useState('');
  const [remixServerModels, setRemixServerModels] = useState<RonaServerModelsCatalog['models']>([]);
  const [remixLoadingModels, setRemixLoadingModels] = useState(false);
  const [remixCompletedResult, setRemixCompletedResult] =
    useState<GalleryRemixCompletedResult | null>(null);
  const lastRemixSeedRef = useRef<number | undefined>(undefined);
  const remixAbortRef = useRef<AbortController | null>(null);

  // Multi-select state (entered by long-pressing any gallery item)
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [visibleCount, setVisibleCount] = useState(GALLERY_PAGE_SIZE);
  const [brokenMediaIds, setBrokenMediaIds] = useState<Set<string>>(() => new Set());
  const [runtimeThumbMap, setRuntimeThumbMap] = useState<Record<string, string>>({});

  const markMediaBroken = useCallback((id: string) => {
    if (!id) return;
    setBrokenMediaIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const gridScrollRef = useRef<HTMLDivElement | null>(null);
  const gridContentRef = useRef<HTMLDivElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const metaIndexRef = useRef<Record<string, GalleryIndexedMetadata>>(metaIndex);
  metaIndexRef.current = metaIndex;
  const metaIndexingInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const syncInFlightRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);
  const detailDownloadTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const longPressFiredRef = useRef(false);
  const suppressNextClickUntilRef = useRef<number>(0);
  const pinchActiveRef = useRef(false);
  const pinchAnchorDistRef = useRef<number | null>(null);
  const pinchResetTimerRef = useRef<number | null>(null);
  const wheelZoomLastAtRef = useRef<number>(0);
  const dragSelectActiveRef = useRef(false);
  const dragSelectAnchorIdxRef = useRef<number | null>(null);
  const dragSelectLastIdxRef = useRef<number | null>(null);
  const dragSelectTargetSelectedRef = useRef(true);
  const dragSelectBaseSetRef = useRef<Set<string>>(new Set());
  const dragSelectPointerIdRef = useRef<number | null>(null);
  const dragSelectClientXRef = useRef<number | null>(null);
  const dragSelectClientYRef = useRef<number | null>(null);
  const dragAutoScrollRafRef = useRef<number | null>(null);
  const selectedIdsRef = useRef<Set<string>>(selectedIds);
  selectedIdsRef.current = selectedIds;
  const selectionModeRef = useRef<boolean>(selectionMode);
  selectionModeRef.current = selectionMode;
  const visibleItemsRef = useRef<GeneratedImageItem[]>([]);

  const showToast = useCallback((msg: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setStatusToast(msg);
    setStatusToastTone(tone);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setStatusToast(null);
    }, 3200);
  }, []);

  useEffect(() => {
    if (detailDownloadTimerRef.current !== null) {
      window.clearTimeout(detailDownloadTimerRef.current);
      detailDownloadTimerRef.current = null;
    }
    setDetailDownloadState('idle');
  }, [selectedId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      remixAbortRef.current?.abort();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (detailDownloadTimerRef.current !== null) {
        window.clearTimeout(detailDownloadTimerRef.current);
      }
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
      if (columnHudTimerRef.current !== null) {
        window.clearTimeout(columnHudTimerRef.current);
      }
      if (pinchResetTimerRef.current !== null) {
        window.clearTimeout(pinchResetTimerRef.current);
      }
      if (dragAutoScrollRafRef.current !== null) {
        window.cancelAnimationFrame(dragAutoScrollRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setZoomLightboxOpen(false);
    if (!remixingRef.current) {
      setRemixAspectRatio('original');
    }
  }, [selectedId]);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }, []);

  const stopDragSelect = useCallback(() => {
    if (dragAutoScrollRafRef.current !== null) {
      window.cancelAnimationFrame(dragAutoScrollRafRef.current);
      dragAutoScrollRafRef.current = null;
    }
    if (dragSelectActiveRef.current) {
      suppressNextClickUntilRef.current = Date.now() + 260;
    }
    dragSelectActiveRef.current = false;
    dragSelectAnchorIdxRef.current = null;
    dragSelectLastIdxRef.current = null;
    dragSelectPointerIdRef.current = null;
    dragSelectClientXRef.current = null;
    dragSelectClientYRef.current = null;
    setDragSelectActive(false);
  }, []);

  const resolveGalleryIndexAtPoint = useCallback((clientX: number, clientY: number): number | null => {
    if (typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') {
      return null;
    }
    const hit = document.elementFromPoint(clientX, clientY);
    const card = hit?.closest?.('[data-gallery-item-index]') as HTMLElement | null;
    if (!card) return null;
    const raw = card.dataset.galleryItemIndex;
    const parsed = raw !== undefined ? Number.parseInt(raw, 10) : Number.NaN;
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
  }, []);

  const applyDragRangeSelection = useCallback((currentIdx: number) => {
    const anchorIdx = dragSelectAnchorIdxRef.current;
    if (anchorIdx === null || currentIdx === dragSelectLastIdxRef.current) return;
    dragSelectLastIdxRef.current = currentIdx;
    const start = Math.min(anchorIdx, currentIdx);
    const end = Math.max(anchorIdx, currentIdx);
    const list = visibleItemsRef.current;
    const next = new Set(dragSelectBaseSetRef.current);
    const shouldSelect = dragSelectTargetSelectedRef.current;
    for (let i = start; i <= end; i += 1) {
      const it = list[i];
      if (!it) continue;
      if (shouldSelect) next.add(it.id);
      else next.delete(it.id);
    }
    const prev = selectedIdsRef.current;
    let changed = next.size !== prev.size;
    if (!changed) {
      for (const id of next) {
        if (!prev.has(id)) {
          changed = true;
          break;
        }
      }
    }
    if (changed) {
      selectedIdsRef.current = next;
      setSelectedIds(next);
      hapticSelection();
    }
  }, []);

  const ensureDragAutoScrollLoop = useCallback(() => {
    if (dragAutoScrollRafRef.current !== null || typeof window === 'undefined') return;
    const step = () => {
      if (!dragSelectActiveRef.current) {
        dragAutoScrollRafRef.current = null;
        return;
      }
      const scroller = gridScrollRef.current;
      const clientY = dragSelectClientYRef.current;
      const clientX = dragSelectClientXRef.current;
      if (scroller && clientY !== null) {
        const rect = scroller.getBoundingClientRect();
        let delta = 0;
        if (clientY < rect.top + DRAG_AUTO_SCROLL_EDGE_PX) {
          const depth = Math.min(1, Math.max(0, (rect.top + DRAG_AUTO_SCROLL_EDGE_PX - clientY) / DRAG_AUTO_SCROLL_EDGE_PX));
          delta = -Math.round(4 + depth * 12);
        } else if (clientY > rect.bottom - DRAG_AUTO_SCROLL_EDGE_PX) {
          const depth = Math.min(1, Math.max(0, (clientY - (rect.bottom - DRAG_AUTO_SCROLL_EDGE_PX)) / DRAG_AUTO_SCROLL_EDGE_PX));
          delta = Math.round(4 + depth * 12);
        }
        if (delta !== 0) {
          const before = scroller.scrollTop;
          scroller.scrollTop += delta;
          if (scroller.scrollTop !== before && clientX !== null) {
            const idx = resolveGalleryIndexAtPoint(clientX, clientY);
            if (idx !== null) applyDragRangeSelection(idx);
          }
        }
      }
      dragAutoScrollRafRef.current = window.requestAnimationFrame(step);
    };
    dragAutoScrollRafRef.current = window.requestAnimationFrame(step);
  }, [applyDragRangeSelection, resolveGalleryIndexAtPoint]);

  const startDragSelectAt = useCallback(
    (flatIndex: number, itemId: string, pointerId: number | null, clientX: number, clientY: number) => {
      const wasAlreadySelected = selectionModeRef.current && selectedIdsRef.current.has(itemId);
      const targetSelected = !wasAlreadySelected;
      dragSelectBaseSetRef.current = new Set(selectionModeRef.current ? selectedIdsRef.current : []);
      dragSelectAnchorIdxRef.current = flatIndex;
      dragSelectLastIdxRef.current = flatIndex;
      dragSelectTargetSelectedRef.current = targetSelected;
      dragSelectPointerIdRef.current = pointerId;
      dragSelectClientXRef.current = clientX;
      dragSelectClientYRef.current = clientY;
      dragSelectActiveRef.current = true;
      setDragSelectActive(true);
      setSelectionMode(true);
      selectionModeRef.current = true;
      const next = new Set(dragSelectBaseSetRef.current);
      if (targetSelected) next.add(itemId);
      else next.delete(itemId);
      selectedIdsRef.current = next;
      setSelectedIds(next);
      ensureDragAutoScrollLoop();
    },
    [ensureDragAutoScrollLoop],
  );

  const applyUserColumnCount = useCallback((nextRaw: number) => {
    const clamped = clampGalleryColumns(nextRaw);
    const changed = clamped !== columnCountRef.current;
    userColumnCountRef.current = clamped;
    columnCountRef.current = clamped;
    setUserColumnCount(clamped);
    setColumnCount(clamped);
    writeStoredGalleryColumns(clamped);
    if (changed) {
      hapticSelection();
    }
    setColumnHudBadge(`${clamped}열`);
    if (columnHudTimerRef.current !== null) {
      window.clearTimeout(columnHudTimerRef.current);
    }
    columnHudTimerRef.current = window.setTimeout(() => {
      columnHudTimerRef.current = null;
      setColumnHudBadge(null);
    }, 900);
  }, []);

  const exitSelectionMode = useCallback(() => {
    clearLongPressTimer();
    stopDragSelect();
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, [clearLongPressTimer, stopDragSelect]);

  const toggleSelectItem = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!targetCharId && characters[0]?.id) {
      setTargetCharId(characters[0].id);
    }
  }, [characters, targetCharId]);

  useOverlayBackHandler(selectedId !== null, () => setSelectedId(null));
  useOverlayBackHandler(selectionMode, exitSelectionMode);

  const runSync = useCallback(
    async (silent = false) => {
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      setSyncing(true);
      try {
        const stored = await loadGalleryImagesFromIdb();
        if (!mountedRef.current) return;
        setItems(stored);
        setBrokenMediaIds(new Set());
        setLoading(false);
        if (isNative) {
          const res = await syncUnifiedGalleryFromNative(stored, {
            drainAll: true,
            onBatch: (batchItems, info) => {
              if (!mountedRef.current) return;
              setItems(batchItems);
              setHasMoreNative(info.hasMore);
            },
          });
          if (!mountedRef.current) return;
          setItems(res.items);
          setBrokenMediaIds(new Set());
          setHasMoreNative(res.hasMore);
          if (res.prunedCount > 0 && res.addedCount > 0) {
            showToast(`게임 리소스 ${res.prunedCount}개 정리 · 새 미디어 ${res.addedCount}개를 불러왔습니다.`);
          } else if (res.prunedCount > 0) {
            showToast(`게임 리소스 ${res.prunedCount}개를 갤러리에서 제외했습니다.`);
          } else if (res.addedCount > 0) {
            showToast(`새 미디어 ${res.addedCount}개를 불러왔습니다.`);
          } else if (!silent) {
            showToast('최신 상태입니다.');
          }
        } else if (!silent) {
          showToast('갤러리를 새로고침했습니다.');
        }
      } catch (e) {
        if (mountedRef.current) {
          const msg = e instanceof Error ? e.message : '동기화에 실패했습니다.';
          if (!silent || /저장|IndexedDB|트랜잭션|Quota/i.test(msg)) {
            showToast(msg);
          }
        }
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setSyncing(false);
        }
        syncInFlightRef.current = false;
      }
    },
    [isNative, showToast],
  );

  useEffect(() => {
    void runSync(true);
  }, [runSync]);

  // Auto-sync when returning from WebUI Browser Activity
  useEffect(() => {
    if (!isNative) return;
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        void runSync(true);
      }
    };
    const onFocus = () => void runSync(true);
    window.addEventListener('focus', onFocus);
    window.addEventListener('kora:native-resume', onFocus);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('kora:native-resume', onFocus);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [isNative, runSync]);

  useEffect(() => {
    const onMemoryCleanup = () => {
      setZoomLightboxOpen(false);
      setConfirmClearAll(false);
      exitSelectionMode();
      if (!remixingRef.current) {
        setSelectedId(null);
        setRemixModalMode(null);
      }
    };
    const onGalleryUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ addedCount?: number; deletedCount?: number; deletedIds?: string[] }>).detail;
      void loadGalleryImagesFromIdb()
        .then((latest) => {
          if (!mountedRef.current) return;
          setItems(latest);
          setBrokenMediaIds(new Set());
          const latestIds = new Set(latest.map((item) => item.id));
          setSelectedId((prev) => (prev && !latestIds.has(prev) ? null : prev));
          setSelectedIds((prev) => {
            if (prev.size === 0) return prev;
            let changed = false;
            const next = new Set<string>();
            for (const id of prev) {
              if (latestIds.has(id)) next.add(id);
              else changed = true;
            }
            return changed ? next : prev;
          });
          if (!syncInFlightRef.current && detail?.addedCount && detail.addedCount > 0) {
            showToast(`새 미디어 ${detail.addedCount}개를 불러왔습니다.`);
          }
        })
        .catch(() => undefined);
    };
    window.addEventListener('kora:memory-cleanup', onMemoryCleanup);
    window.addEventListener('kora:gallery-updated', onGalleryUpdated);
    return () => {
      window.removeEventListener('kora:memory-cleanup', onMemoryCleanup);
      window.removeEventListener('kora:gallery-updated', onGalleryUpdated);
    };
  }, [exitSelectionMode, showToast]);

  const counts = useMemo(() => {
    const map: Record<SourceFilter, number> = {
      all: items.length,
      webui: 0,
      chat: 0,
      import: 0,
    };
    for (const item of items) {
      map[getGallerySourceCategory(item)] += 1;
    }
    return map;
  }, [items]);

  const videoCount = useMemo(
    () => items.filter((it) => isVideoGalleryItem(it)).length,
    [items],
  );

  const [gemmaScores, setGemmaScores] = useState<Map<string, number>>(() => new Map());
  const [gemmaSearchActive, setGemmaSearchActive] = useState(false);
  const gemmaSearchReqIdRef = useRef(0);

  useEffect(() => {
    const cleanQ = query.trim();
    const requestId = ++gemmaSearchReqIdRef.current;
    if (!cleanQ || !isNativeAndroidApp()) {
      setGemmaScores(new Map());
      setGemmaSearchActive(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void KoraOnDevice.searchGalleryWithEmbeddingGemma({
        query: cleanQ,
        items: items.slice(0, 160).map((it) => ({
          id: it.id,
          filePath: it.nativePath || '',
          caption: [it.prompt, mlKitDescriptions[it.id], it.model, it.fileName]
            .filter(Boolean)
            .join(' '),
        })),
        topK: 48,
        precision: 'auto',
        requestId,
      })
        .then((res) => {
          if (cancelled || requestId !== gemmaSearchReqIdRef.current) return;
          if (res.ok && res.available && Array.isArray(res.hits) && res.hits.length > 0) {
            const next = new Map<string, number>();
            for (const h of res.hits) {
              next.set(h.id, h.score);
            }
            setGemmaScores(next);
            setGemmaSearchActive(true);
          } else {
            setGemmaScores(new Map());
            setGemmaSearchActive(false);
          }
        })
        .catch(() => {
          if (!cancelled && requestId === gemmaSearchReqIdRef.current) {
            setGemmaScores(new Map());
            setGemmaSearchActive(false);
          }
        });
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, items, mlKitDescriptions]);

  useEffect(() => {
    if (!query.trim() || !semanticSearchEnabled) return;
    scheduleGallerySemanticSearch({
      query,
      items,
      descriptions: mlKitDescriptions,
      settings,
      forceEnabled: semanticSearchEnabled,
      onUpdated: () => setSemanticTick((t) => t + 1),
    });
  }, [query, items, mlKitDescriptions, settings, semanticSearchEnabled]);

  const semanticResult = useMemo(() => {
    void semanticTick;
    if (!semanticSearchEnabled) {
      return { active: false, scores: new Map<string, number>() };
    }
    return getCachedGallerySemanticScores(items, query);
  }, [items, query, semanticTick, semanticSearchEnabled]);

  const itemMetaMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof resolveGalleryItemMeta>>();
    for (const item of items) {
      map.set(item.id, resolveGalleryItemMeta(item, metaIndex));
    }
    return map;
  }, [items, metaIndex]);

  const facets = useMemo(
    () => aggregateGalleryFacets(items, itemMetaMap),
    [items, itemMetaMap],
  );

  // Measure gallery scroll container width to choose responsive row-major column count (2~5 columns)
  // Respects user-selected column count once persisted so window resizes never overwrite user preference.
  useEffect(() => {
    const node = gridScrollRef.current;
    const updateCols = (width: number) => {
      if (!width || width <= 0) return;
      if (userColumnCountRef.current !== null) return;
      const nextCols = resolveGalleryColumnCount(width);
      setColumnCount((prev) => (prev === nextCols ? prev : nextCols));
    };
    if (node) {
      updateCols(node.clientWidth);
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver((entries) => {
          const w = entries[0]?.contentRect?.width;
          if (w) updateCols(w);
        });
        ro.observe(node);
        return () => ro.disconnect();
      }
    }
    const onResize = () => updateCols(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Two-finger pinch zoom (1~5 columns with GPU elastic scale feedback), Ctrl+Wheel zoom,
  // and continuous long-press drag multi-select with 64px edge auto-scroll.
  useEffect(() => {
    const scroller = gridScrollRef.current;
    if (!scroller) return;

    const resetPinchScale = () => {
      const contentEl = gridContentRef.current;
      if (!contentEl) return;
      contentEl.style.transition = 'transform 180ms var(--rona-ease-out)';
      contentEl.style.transform = 'scale3d(1, 1, 1)';
      if (pinchResetTimerRef.current !== null) {
        window.clearTimeout(pinchResetTimerRef.current);
      }
      pinchResetTimerRef.current = window.setTimeout(() => {
        pinchResetTimerRef.current = null;
        if (gridContentRef.current) {
          gridContentRef.current.style.transition = '';
          gridContentRef.current.style.transform = '';
        }
      }, 190);
    };

    const getTouchDistance = (touches: TouchList): number => {
      const t1 = touches[0];
      const t2 = touches[1];
      if (!t1 || !t2) return 0;
      return Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        // Two-finger gesture immediately cancels long-press & drag-select and hands off to pinch zoom
        clearLongPressTimer();
        stopDragSelect();
        pinchActiveRef.current = true;
        pinchAnchorDistRef.current = Math.max(24, getTouchDistance(e.touches));
        if (gridContentRef.current) {
          gridContentRef.current.style.transition = 'none';
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        if (dragSelectActiveRef.current) {
          stopDragSelect();
        }
        clearLongPressTimer();
        const dist = getTouchDistance(e.touches);
        if (!pinchActiveRef.current || pinchAnchorDistRef.current === null) {
          pinchActiveRef.current = true;
          pinchAnchorDistRef.current = Math.max(24, dist);
          return;
        }
        e.preventDefault();
        const ratio = dist / pinchAnchorDistRef.current;
        const elastic = Math.max(0.95, Math.min(1.05, 1 + (ratio - 1) * 0.22));
        if (gridContentRef.current) {
          gridContentRef.current.style.transition = 'none';
          gridContentRef.current.style.transform = `scale3d(${elastic.toFixed(4)}, ${elastic.toFixed(4)}, 1)`;
        }
        if (ratio >= PINCH_ZOOM_IN_RATIO) {
          if (columnCountRef.current > MIN_GALLERY_COLUMNS) {
            applyUserColumnCount(columnCountRef.current - 1);
          }
          pinchAnchorDistRef.current = Math.max(24, dist);
          resetPinchScale();
        } else if (ratio <= PINCH_ZOOM_OUT_RATIO) {
          if (columnCountRef.current < MAX_GALLERY_COLUMNS) {
            applyUserColumnCount(columnCountRef.current + 1);
          }
          pinchAnchorDistRef.current = Math.max(24, dist);
          resetPinchScale();
        }
        return;
      }

      if (dragSelectActiveRef.current && e.touches.length === 1) {
        const touch = e.touches[0];
        if (!touch) return;
        e.preventDefault();
        dragSelectClientXRef.current = touch.clientX;
        dragSelectClientYRef.current = touch.clientY;
        const idx = resolveGalleryIndexAtPoint(touch.clientX, touch.clientY);
        if (idx !== null) applyDragRangeSelection(idx);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (pinchActiveRef.current && e.touches.length < 2) {
        pinchActiveRef.current = false;
        pinchAnchorDistRef.current = null;
        resetPinchScale();
      }
      if (dragSelectActiveRef.current && e.touches.length === 0) {
        stopDragSelect();
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      if (e.deltaY === 0) return;
      e.preventDefault();
      const now = Date.now();
      if (now - wheelZoomLastAtRef.current < 140) return;
      wheelZoomLastAtRef.current = now;
      if (e.deltaY < 0) {
        if (columnCountRef.current > MIN_GALLERY_COLUMNS) {
          applyUserColumnCount(columnCountRef.current - 1);
        }
      } else if (columnCountRef.current < MAX_GALLERY_COLUMNS) {
        applyUserColumnCount(columnCountRef.current + 1);
      }
    };

    const onWindowPointerMove = (e: PointerEvent) => {
      if (!dragSelectActiveRef.current) return;
      if (dragSelectPointerIdRef.current !== null && e.pointerId !== dragSelectPointerIdRef.current) {
        return;
      }
      dragSelectClientXRef.current = e.clientX;
      dragSelectClientYRef.current = e.clientY;
      const idx = resolveGalleryIndexAtPoint(e.clientX, e.clientY);
      if (idx !== null) applyDragRangeSelection(idx);
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      if (
        longPressStartRef.current &&
        longPressStartRef.current.pointerId === e.pointerId
      ) {
        clearLongPressTimer();
      }
      if (!dragSelectActiveRef.current) return;
      if (dragSelectPointerIdRef.current !== null && e.pointerId !== dragSelectPointerIdRef.current) {
        return;
      }
      stopDragSelect();
    };

    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchmove', onTouchMove, { passive: false });
    scroller.addEventListener('touchend', onTouchEnd, { passive: true });
    scroller.addEventListener('touchcancel', onTouchEnd, { passive: true });
    scroller.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);

    return () => {
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('touchend', onTouchEnd);
      scroller.removeEventListener('touchcancel', onTouchEnd);
      scroller.removeEventListener('wheel', onWheel);
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
    };
  }, [
    applyDragRangeSelection,
    applyUserColumnCount,
    clearLongPressTimer,
    resolveGalleryIndexAtPoint,
    stopDragSelect,
  ]);

  // Incrementally extract & cache PNG/WebP/JPEG metadata for stored images so Checkpoint/LoRA filters stay accurate
  useEffect(() => {
    if (loading || items.length === 0 || metaIndexingInFlightRef.current) return;
    const unindexed = items.filter((it) => {
      if (isVideoGalleryItem(it)) return false;
      if (metaIndexRef.current[it.id]) return false;
      return Boolean(it.hasFullDataUrl || (it.dataUrl && it.dataUrl.startsWith('data:image/')));
    });
    if (unindexed.length === 0) return;

    let cancelled = false;
    metaIndexingInFlightRef.current = true;
    const batch = unindexed.slice(0, 60);

    const run = async () => {
      const additions: Record<string, GalleryIndexedMetadata> = {};
      let addedCount = 0;
      for (const item of batch) {
        if (cancelled || !mountedRef.current) break;
        try {
          let rawUrl = item.dataUrl && item.dataUrl.startsWith('data:image/') ? item.dataUrl : '';
          if (!rawUrl && item.hasFullDataUrl) {
            const full = await loadFullGalleryImageById(item.id);
            rawUrl = full?.dataUrl || '';
          }
          additions[item.id] = extractGalleryMetadataForIndex(rawUrl);
          addedCount += 1;
        } catch {
          additions[item.id] = { loras: [], indexedAt: Date.now() };
          addedCount += 1;
        }
        if (addedCount % 6 === 0) {
          await new Promise<void>((r) => window.setTimeout(r, 30));
        }
      }
      if (!cancelled && mountedRef.current && addedCount > 0) {
        setMetaIndex((prev) => {
          const merged = { ...prev, ...additions };
          writeGalleryMetaIndex(merged);
          return merged;
        });
      }
    };

    const timer = window.setTimeout(() => {
      void run().finally(() => {
        metaIndexingInFlightRef.current = false;
      });
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      metaIndexingInFlightRef.current = false;
    };
  }, [items, loading]);

  const handleToggleFavorite = useCallback(
    (id: string) => {
      setFavoriteIds((prev) => {
        const { next, favorite } = toggleGalleryFavoriteId(prev, id);
        showToast(favorite ? '즐겨찾기에 추가했습니다.' : '즐겨찾기에서 해제했습니다.');
        return next;
      });
    },
    [showToast],
  );

  const toggleLoraFilter = useCallback((loraKey: string) => {
    setSelectedLoras((prev) =>
      prev.includes(loraKey) ? prev.filter((k) => k !== loraKey) : [...prev, loraKey],
    );
  }, []);

  const resetAllFilters = useCallback(() => {
    setSourceFilter('all');
    setMediaFilter('all');
    setCheckpointFilter('');
    setSelectedLoras([]);
    setLoraMatchMode('any');
    setLoraSearch('');
    setAspectFilter('all');
    setQuery('');
  }, []);

  const activeAttributeFilterCount =
    (checkpointFilter ? 1 : 0) + selectedLoras.length + (aspectFilter !== 'all' ? 1 : 0);

  const hasAnyActiveFilter =
    sourceFilter !== 'all' ||
    mediaFilter !== 'all' ||
    activeAttributeFilterCount > 0 ||
    query.trim().length > 0;

  const filteredLorasForPicker = useMemo(() => {
    const q = loraSearch.trim().toLowerCase();
    if (!q) return facets.loras;
    return facets.loras.filter((l) => l.label.toLowerCase().includes(q));
  }, [facets.loras, loraSearch]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = items.filter((item) => {
      const cat = getGallerySourceCategory(item);
      if (sourceFilter !== 'all' && cat !== sourceFilter) return false;
      const isVid = isVideoGalleryItem(item);
      if (mediaFilter === 'image' && isVid) return false;
      if (mediaFilter === 'video' && !isVid) return false;
      const itemMeta = itemMetaMap.get(item.id) || resolveGalleryItemMeta(item, metaIndex);
      if (
        !matchesGalleryAttributeFilters(itemMeta, {
          checkpoint: checkpointFilter,
          loras: selectedLoras,
          loraMatchMode,
          aspect: aspectFilter,
        })
      ) {
        return false;
      }
      if (!q) return true;
      const meta = SOURCE_META[cat] || SOURCE_META.webui;
      const mlDesc = (mlKitDescriptions[item.id] || '').toLowerCase();
      const lexicalMatch =
        (item.prompt || '').toLowerCase().includes(q) ||
        (item.model || '').toLowerCase().includes(q) ||
        itemMeta.checkpoint.toLowerCase().includes(q) ||
        itemMeta.loras.some((l) => l.toLowerCase().includes(q)) ||
        (item.fileName || '').toLowerCase().includes(q) ||
        mlDesc.includes(q) ||
        meta.label.toLowerCase().includes(q);
      if (lexicalMatch) return true;
      if (gemmaSearchActive && (gemmaScores.get(item.id) ?? 0) >= 0.2) return true;
      const sim = semanticResult.scores.get(item.id) ?? 0;
      return sim >= 0.42;
    });
    if (q && sortBy === 'newest' && (gemmaSearchActive || semanticResult.active)) {
      return [...list].sort((a, b) => {
        const ga = gemmaScores.get(a.id) ?? 0;
        const gb = gemmaScores.get(b.id) ?? 0;
        if (gemmaSearchActive && ga !== gb) return gb - ga;
        const sa = semanticResult.scores.get(a.id) ?? 0;
        const sb = semanticResult.scores.get(b.id) ?? 0;
        return sb - sa;
      });
    }
    return sortGalleryItems(list, sortBy, itemMetaMap, favoriteIds);
  }, [
    items,
    sourceFilter,
    mediaFilter,
    checkpointFilter,
    selectedLoras,
    loraMatchMode,
    aspectFilter,
    sortBy,
    query,
    mlKitDescriptions,
    semanticResult,
    gemmaSearchActive,
    gemmaScores,
    itemMetaMap,
    metaIndex,
    favoriteIds,
  ]);

  useEffect(() => {
    setVisibleCount(GALLERY_PAGE_SIZE);
  }, [
    sourceFilter,
    mediaFilter,
    checkpointFilter,
    selectedLoras,
    loraMatchMode,
    aspectFilter,
    sortBy,
    query,
  ]);

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );
  visibleItemsRef.current = visibleItems;
  const visibleIndexById = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < visibleItems.length; i += 1) {
      map.set(visibleItems[i].id, i);
    }
    return map;
  }, [visibleItems]);
  const masonryColumns = useMemo(
    () => distributeItemsRowMajor(visibleItems, columnCount),
    [visibleItems, columnCount],
  );
  const hasMoreVisible = visibleCount < filteredItems.length;

  useEffect(() => {
    let cancelled = false;
    const pending = visibleItems.filter((it) => {
      if (isVideoGalleryItem(it)) return false;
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
  }, [visibleItems, runtimeThumbMap]);

  useEffect(() => {
    if (!hasMoreVisible) return;
    const node = loadMoreSentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((prev) => Math.min(filteredItems.length, prev + GALLERY_PAGE_SIZE));
        }
      },
      { rootMargin: '320px 0px' },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [hasMoreVisible, filteredItems.length]);

  const selectedIndex = useMemo(
    () => (selectedId ? filteredItems.findIndex((i) => i.id === selectedId) : -1),
    [filteredItems, selectedId],
  );
  const selectedMetaItem = selectedIndex >= 0 ? filteredItems[selectedIndex] : null;
  // List records omit heavy Base64; load the single full-res record only for the open detail view.
  const [selectedFull, setSelectedFull] = useState<GeneratedImageItem | null>(null);
  useEffect(() => {
    if (!selectedMetaItem || !selectedMetaItem.hasFullDataUrl || selectedMetaItem.dataUrl) {
      setSelectedFull(null);
      return undefined;
    }
    let cancelled = false;
    void loadFullGalleryImageById(selectedMetaItem.id).then((full) => {
      if (!cancelled) setSelectedFull(full);
    });
    return () => {
      cancelled = true;
      setSelectedFull(null);
    };
  }, [selectedMetaItem?.id, selectedMetaItem?.hasFullDataUrl, selectedMetaItem?.dataUrl]);
  const selectedItem = useMemo(
    () =>
      selectedMetaItem && selectedFull && selectedFull.id === selectedMetaItem.id
        ? { ...selectedMetaItem, dataUrl: selectedFull.dataUrl }
        : selectedMetaItem,
    [selectedMetaItem, selectedFull],
  );
  // Index full-res metadata immediately whenever user opens an unindexed image in the lightbox
  useEffect(() => {
    if (!selectedItem || isVideoGalleryItem(selectedItem)) return;
    if (!selectedItem.dataUrl || !selectedItem.dataUrl.startsWith('data:image/')) return;
    if (metaIndexRef.current[selectedItem.id]) return;
    const extracted = extractGalleryMetadataForIndex(selectedItem.dataUrl);
    setMetaIndex((prev) => {
      if (prev[selectedItem.id]) return prev;
      const merged = { ...prev, [selectedItem.id]: extracted };
      writeGalleryMetaIndex(merged);
      return merged;
    });
  }, [selectedItem]);
  const selectedItemResolvedMeta = useMemo(
    () => (selectedItem ? itemMetaMap.get(selectedItem.id) || resolveGalleryItemMeta(selectedItem, metaIndex) : null),
    [selectedItem, itemMetaMap, metaIndex],
  );
  const selectedRemixMeta = useMemo(
    () => resolveRemixMetadata(selectedItem),
    [selectedItem],
  );
  const selectedHasCharCardChunk = useMemo(
    () =>
      selectedItem &&
      !isVideoGalleryItem(selectedItem) &&
      selectedItem.dataUrl.startsWith('data:image/png')
        ? hasPngCharacterCardChunk(selectedItem.dataUrl)
        : false,
    [selectedItem],
  );
  const isServerImageMode = isPcServerImage(settings);
  const activeBackendLabel = isServerImageMode
    ? 'PC 서버'
    : BACKEND_LABEL_MAP[settings.imageBackend] || settings.imageBackend;
  const sdStudio = useMemo(() => resolveSdStudioSettings(settings.sdStudio), [settings.sdStudio]);

  const loadRemixServerModels = useCallback(
    async (forceRescan = false) => {
      if (!isServerImageMode) return;
      if (!settings.pcServerBaseUrl?.trim() || settings.pcServerEnabled === false) return;
      setRemixLoadingModels(true);
      try {
        const catalog = await fetchPcServerModels(settings, forceRescan);
        if (!mountedRef.current) return;
        setRemixServerModels(Array.isArray(catalog?.models) ? catalog.models : []);
      } catch {
        // Keep cached server model list when server is offline
      } finally {
        if (mountedRef.current) {
          setRemixLoadingModels(false);
        }
      }
    },
    [isServerImageMode, settings],
  );

  const { options: remixModelOptions, defaultModelId: defaultRemixModelId } = useMemo(
    () =>
      buildGalleryRemixModelOptions({
        settings,
        isServerImage: isServerImageMode,
        serverModels: remixServerModels,
        onDeviceModels: sdStudio.models,
        selectedOnDeviceModelId: sdStudio.selectedModelId,
        activeBackendLabel,
      }),
    [
      settings,
      isServerImageMode,
      remixServerModels,
      sdStudio.models,
      sdStudio.selectedModelId,
      activeBackendLabel,
    ],
  );

  useEffect(() => {
    if (!remixModalMode) return;
    if (
      !remixSelectedModelId ||
      (remixModelOptions.length > 0 &&
        !remixModelOptions.some((opt) => opt.id === remixSelectedModelId))
    ) {
      setRemixSelectedModelId(defaultRemixModelId);
    }
  }, [remixModalMode, remixSelectedModelId, remixModelOptions, defaultRemixModelId]);

  const remixModelPreviewMeta = useMemo(() => {
    const activeId = remixSelectedModelId || defaultRemixModelId;
    const pickedOpt = remixModelOptions.find((opt) => opt.id === activeId);
    const pickedLocalModel =
      !isServerImageMode && settings.imageBackend === 'sd'
        ? sdStudio.models.find((m) => m.id === activeId)
        : undefined;
    const localPatch =
      pickedLocalModel && pickedLocalModel.id !== sdStudio.selectedModelId
        ? buildIsolatedLocalModelSwitchPatch(settings, pickedLocalModel, {
            nextModels: sdStudio.models,
          })
        : undefined;
    const resolved = resolveGalleryRemixExecutionSettings(settings, {
      isServerImage: isServerImageMode,
      selectedModelId: activeId,
      selectedModelLabel: pickedOpt?.label,
      targetWidth: settings.imgWidth || 1024,
      targetHeight: settings.imgHeight || 1024,
      seed: 1,
      negativePrompt: '',
      localModelSwitchPatch: localPatch,
    });
    return {
      steps: resolved.settings.imgSteps,
      cfgScale: resolved.settings.imgCfgScale,
      hasPrefix: Boolean(resolved.resolvedPrefix),
    };
  }, [
    remixSelectedModelId,
    defaultRemixModelId,
    remixModelOptions,
    isServerImageMode,
    settings,
    sdStudio.models,
    sdStudio.selectedModelId,
  ]);

  const handleImportFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    let added = 0;
    const imported: GeneratedImageItem[] = [];
    const seenFingerprints = new Set<string>();
    for (const existing of items) {
      const fp = existing.dataUrlFingerprint || computeDataUrlFingerprint(existing.dataUrl);
      if (fp) seenFingerprints.add(fp);
    }
    for (const file of Array.from(fileList)) {
      const isImage = file.type.startsWith('image/');
      const isVideo =
        file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
      if (!isImage && !isVideo) continue;
      try {
        if (isVideo) {
          const probe = await probeVideoFile(file);
          const dataUrl = await readFileAsDataUrl(file);
          const fp = computeDataUrlFingerprint(dataUrl);
          if (fp && seenFingerprints.has(fp)) {
            continue;
          }
          if (fp) seenFingerprints.add(fp);
          const item: GeneratedImageItem = {
            id: `import-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            dataUrl,
            mediaType: 'video',
            mimeType: file.type || 'video/mp4',
            ...(probe.thumbnailDataUrl ? { thumbnailDataUrl: probe.thumbnailDataUrl } : {}),
            ...(probe.durationSec ? { durationSec: probe.durationSec } : {}),
            prompt: file.name,
            negativePrompt: '',
            width: probe.width,
            height: probe.height,
            steps: 0,
            cfgScale: 0,
            sampler: 'import',
            seed: 0,
            model: '가져온 영상',
            backend: 'custom_api',
            source: 'import',
            fileName: file.name,
            fileSize: file.size || undefined,
            createdAt: new Date().toISOString(),
          };
          const metaItem = await saveGalleryImageToIdb(item, { force: true });
          imported.push(metaItem);
        } else {
          const dataUrl = await readFileAsDataUrl(file);
          const fp = computeDataUrlFingerprint(dataUrl);
          if (fp && seenFingerprints.has(fp)) {
            continue;
          }
          if (fp) seenFingerprints.add(fp);
          const dims = await probeImageDimensions(dataUrl);
          const thumbDataUrl = await generateLightweightThumbnail(dataUrl);
          const extractedIdx = extractGalleryMetadataForIndex(dataUrl);
          const itemId = `import-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          const item: GeneratedImageItem = {
            id: itemId,
            dataUrl,
            ...(thumbDataUrl && thumbDataUrl !== dataUrl ? { thumbnailDataUrl: thumbDataUrl } : {}),
            mediaType: 'image',
            mimeType: file.type || undefined,
            prompt: file.name,
            negativePrompt: '',
            width: dims.width,
            height: dims.height,
            steps: 0,
            cfgScale: 0,
            sampler: 'import',
            seed: 0,
            model: extractedIdx.checkpoint || '가져온 이미지',
            ...(extractedIdx.loras.length > 0 ? { loras: extractedIdx.loras } : {}),
            backend: 'custom_api',
            source: 'import',
            fileName: file.name,
            fileSize: file.size || undefined,
            createdAt: new Date().toISOString(),
          };
          const metaItem = await saveGalleryImageToIdb(item, { force: true });
          setMetaIndex((prev) => {
            const merged = { ...prev, [metaItem.id]: extractedIdx };
            writeGalleryMetaIndex(merged);
            return merged;
          });
          imported.push(metaItem);
        }
        added += 1;
        scheduleAutoSyncPush(true);
      } catch (err) {
        if (!added && mountedRef.current) {
          showToast(
            err instanceof Error
              ? `미디어 저장 실패: ${err.message}`
              : '미디어 저장 중 오류가 발생했습니다.',
          );
        }
      }
    }
    if (added > 0) {
      setItems((prev) => [...imported, ...prev]);
      showToast(`미디어 ${added}개를 추가했습니다.`);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const getExportFileName = (item: GeneratedImageItem) => {
    const mime = (item.mimeType || '').toLowerCase();
    const urlLower = (item.dataUrl || '').toLowerCase();
    const ext =
      mime.includes('video/webm') || urlLower.startsWith('data:video/webm')
        ? 'webm'
        : mime.includes('video/quicktime') || urlLower.startsWith('data:video/quicktime')
          ? 'mov'
          : isVideoGalleryItem(item)
            ? 'mp4'
            : mime.includes('image/gif') || urlLower.startsWith('data:image/gif')
              ? 'gif'
              : urlLower.startsWith('data:image/jpeg')
                ? 'jpg'
                : urlLower.startsWith('data:image/webp')
                  ? 'webp'
                  : 'png';
    return item.fileName || `kora-${item.id}.${ext}`;
  };

  const handleDelete = async (id: string) => {
    const target = items.find((item) => item.id === id);
    setItems((prev) => prev.filter((item) => item.id !== id));
    if (selectedId === id) {
      setSelectedId(null);
    }
    setSelectedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    try {
      if (target) {
        await deleteGalleryItemsCompletely([target]);
      }
      showToast('이미지와 원본 파일을 삭제했습니다.');
    } catch (e) {
      showToast(e instanceof Error ? e.message : '삭제 중 오류가 발생했습니다.');
    }
  };

  const handleClearAll = async () => {
    const snapshot = [...items];
    setItems([]);
    setSelectedId(null);
    setConfirmClearAll(false);
    exitSelectionMode();
    try {
      await clearAllGalleryItemsCompletely(snapshot);
      showToast('갤러리와 연결된 원본 이미지를 비웠습니다.');
    } catch (e) {
      showToast(e instanceof Error ? e.message : '갤러리 비우기에 실패했습니다.');
    }
  };

  const handleBatchDelete = async () => {
    if (batchBusy || selectedIds.size === 0) return;
    const targets = items.filter((it) => selectedIds.has(it.id));
    if (targets.length === 0) return;
    setBatchBusy(true);
    try {
      const targetIdSet = new Set(targets.map((t) => t.id));
      setItems((prev) => prev.filter((it) => !targetIdSet.has(it.id)));
      if (selectedId && targetIdSet.has(selectedId)) {
        setSelectedId(null);
      }
      exitSelectionMode();
      await deleteGalleryItemsCompletely(targets);
      showToast(`${targets.length}장을 통합 갤러리에서 삭제했습니다.`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '일괄 삭제 중 오류가 발생했습니다.');
    } finally {
      setBatchBusy(false);
    }
  };

  const formatNativeGallerySaveFailure = (
    errorCode?: string,
    errorMessage?: string
  ): string => {
    const code = (errorCode || '').trim().toUpperCase();
    if (code === 'SOURCE_FILE_NOT_FOUND') {
      return '원본 미디어 파일을 찾을 수 없어 기기 갤러리에 저장하지 못했습니다.';
    }
    if (code === 'SOURCE_PATH_NOT_ALLOWED') {
      return '허용되지 않은 경로의 파일이라 기기 갤러리에 저장하지 못했습니다.';
    }
    if (code === 'CONTENT_URI_READ_FAILED' || code === 'UNSUPPORTED_MEDIA_URI') {
      return '원본 미디어 URI를 읽지 못해 기기 갤러리에 저장하지 못했습니다.';
    }
    if (code === 'INVALID_BASE64' || code === 'INVALID_DATA_URL' || code === 'NON_DATA_URL_SOURCE') {
      return '이미지 데이터를 변환하지 못해 기기 갤러리에 저장하지 못했습니다.';
    }
    if (code === 'MEDIASTORE_INSERT_FAILED' || code === 'STREAM_WRITE_FAILED' || code === 'FILE_WRITE_FAILED') {
      return '기기 저장소 권한 또는 여유 공간 문제로 갤러리에 저장하지 못했습니다.';
    }
    if (code === 'EMPTY_SOURCE' || code === 'EMPTY_WRITE') {
      return '저장할 원본 미디어 데이터가 비어 있습니다.';
    }
    return errorMessage?.trim() || '기기 갤러리에 저장하지 못했습니다.';
  };

  const fetchUrlAsDataUrl = async (rawUrl: string): Promise<string> => {
    const targetUrl = (rawUrl || '').trim();
    if (!targetUrl) return '';
    if (/^data:/i.test(targetUrl)) return targetUrl;
    const res = await fetch(targetUrl);
    if (!res.ok) {
      throw new Error('미디어 파일을 불러오지 못했습니다.');
    }
    const blob = await res.blob();
    if (!blob || blob.size <= 0) {
      throw new Error('불러온 미디어 데이터가 비어 있습니다.');
    }
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        if (result.startsWith('data:')) {
          resolve(result);
        } else {
          reject(new Error('이미지 데이터를 변환하지 못했습니다.'));
        }
      };
      reader.onerror = () => reject(new Error('이미지 데이터를 읽는 중 오류가 발생했습니다.'));
      reader.readAsDataURL(blob);
    });
  };

  const saveSingleGalleryItemNative = async (
    item: GeneratedImageItem
  ): Promise<{ saved: boolean; errorCode?: string; errorMessage?: string }> => {
    const fileName = getExportFileName(item);
    const basePayload = {
      dataUrl: item.dataUrl || '',
      fileName,
      ...(item.nativePath ? { nativePath: item.nativePath } : {}),
      ...(item.mediaUri ? { mediaUri: item.mediaUri } : {}),
      ...(item.mimeType ? { mimeType: item.mimeType } : {}),
    };
    const primaryRes = await KoraOnDevice.saveGalleryImagesToDevice({
      items: [basePayload],
    });
    if (primaryRes.savedCount > 0) {
      return { saved: true };
    }

    const fallbackUrl = isVideoGalleryItem(item)
      ? resolveGalleryVideoUrl(item)
      : item.dataUrl || '';
    if (fallbackUrl && !/^data:/i.test(fallbackUrl)) {
      try {
        const fetchedDataUrl = await fetchUrlAsDataUrl(fallbackUrl);
        if (fetchedDataUrl) {
          const retryRes = await KoraOnDevice.saveGalleryImagesToDevice({
            items: [
              {
                dataUrl: fetchedDataUrl,
                fileName,
                ...(item.mimeType ? { mimeType: item.mimeType } : {}),
              },
            ],
          });
          if (retryRes.savedCount > 0) {
            return { saved: true };
          }
          return {
            saved: false,
            errorCode: retryRes.errorCode || primaryRes.errorCode,
            errorMessage: retryRes.errorMessage || primaryRes.errorMessage,
          };
        }
      } catch (fetchErr) {
        return {
          saved: false,
          errorCode: primaryRes.errorCode || 'FETCH_FALLBACK_FAILED',
          errorMessage:
            fetchErr instanceof Error
              ? fetchErr.message
              : primaryRes.errorMessage,
        };
      }
    }

    return {
      saved: false,
      errorCode: primaryRes.errorCode,
      errorMessage: primaryRes.errorMessage,
    };
  };

  const handleBatchSave = async () => {
    if (batchBusy || selectedIds.size === 0) return;
    const targets = items.filter((it) => selectedIds.has(it.id));
    if (targets.length === 0) return;
    setBatchBusy(true);
    try {
      if (isNative) {
        let savedTotal = 0;
        let failedTotal = 0;
        let lastErrorCode: string | undefined;
        let lastErrorMessage: string | undefined;
        // One item per IPC call so only a single full-res payload is in memory at a time.
        for (const meta of targets) {
          const item = await resolveFullGalleryItem(meta);
          const outcome = await saveSingleGalleryItemNative(item);
          if (outcome.saved) {
            savedTotal += 1;
          } else {
            failedTotal += 1;
            lastErrorCode = outcome.errorCode || lastErrorCode;
            lastErrorMessage = outcome.errorMessage || lastErrorMessage;
          }
        }
        if (savedTotal <= 0) {
          showToast(formatNativeGallerySaveFailure(lastErrorCode, lastErrorMessage));
          return;
        }
        if (failedTotal > 0) {
          showToast(
            `${savedTotal}개를 기기 갤러리에 저장했고 ${failedTotal}개는 실패했습니다. ${formatNativeGallerySaveFailure(lastErrorCode, lastErrorMessage)}`
          );
        } else {
          showToast(`${savedTotal}개를 기기 갤러리에 저장했습니다.`);
        }
      } else {
        for (const meta of targets) {
          const item = await resolveFullGalleryItem(meta);
          const a = document.createElement('a');
          a.href = isVideoGalleryItem(item) ? resolveGalleryVideoUrl(item) : item.dataUrl;
          a.download = getExportFileName(item);
          a.click();
        }
        showToast(`${targets.length}개를 저장했습니다.`);
      }
      exitSelectionMode();
    } catch (e) {
      showToast(e instanceof Error ? e.message : '일괄 저장에 실패했습니다.');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleDownload = async (metaItem: GeneratedImageItem) => {
    if (detailDownloadState === 'saving') return;
    if (detailDownloadTimerRef.current !== null) {
      window.clearTimeout(detailDownloadTimerRef.current);
      detailDownloadTimerRef.current = null;
    }
    setDetailDownloadState('saving');
    try {
      const item = await resolveFullGalleryItem(metaItem);
      if (isNative) {
        const outcome = await saveSingleGalleryItemNative(item);
        if (!mountedRef.current) return;
        if (outcome.saved) {
          setDetailDownloadState('done');
          showToast('갤러리에 저장했습니다.', 'success');
          detailDownloadTimerRef.current = window.setTimeout(() => {
            detailDownloadTimerRef.current = null;
            if (mountedRef.current) {
              setDetailDownloadState('idle');
            }
          }, 1800);
        } else {
          setDetailDownloadState('idle');
          showToast(
            formatNativeGallerySaveFailure(outcome.errorCode, outcome.errorMessage),
            'error',
          );
        }
        return;
      }
      const a = document.createElement('a');
      a.href = isVideoGalleryItem(item) ? resolveGalleryVideoUrl(item) : item.dataUrl;
      a.download = getExportFileName(item);
      a.click();
      if (!mountedRef.current) return;
      setDetailDownloadState('done');
      showToast('갤러리에 저장했습니다.', 'success');
      detailDownloadTimerRef.current = window.setTimeout(() => {
        detailDownloadTimerRef.current = null;
        if (mountedRef.current) {
          setDetailDownloadState('idle');
        }
      }, 1800);
    } catch (e) {
      if (!mountedRef.current) return;
      setDetailDownloadState('idle');
      showToast(
        e instanceof Error ? e.message : '기기 갤러리에 저장하지 못했습니다.',
        'error',
      );
    }
  };

  const handleCopyPrompt = async (text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      // Ignore
    }
  };

  const handleApplyAvatar = async (metaItem: GeneratedImageItem) => {
    const cid = targetCharId || characters[0]?.id;
    if (!cid) {
      showToast('적용할 캐릭터가 없습니다.');
      return;
    }
    const item = await resolveFullGalleryItem(metaItem);
    onSetCharacterAvatar(cid, item.dataUrl);
    const charName = characters.find((c) => c.id === cid)?.name || '캐릭터';
    showToast(`'${charName}' 프로필 이미지로 적용했습니다.`);
  };

  const handleApplyAsset = async (metaItem: GeneratedImageItem) => {
    const cid = targetCharId || characters[0]?.id;
    if (!cid) {
      showToast('적용할 캐릭터가 없습니다.');
      return;
    }
    const item = await resolveFullGalleryItem(metaItem);
    const name = assetNameInput.trim() || `scene_${Date.now().toString().slice(-4)}`;
    onAddCharacterAsset(cid, name, item.dataUrl);
    setAssetNameInput('');
    const charName = characters.find((c) => c.id === cid)?.name || '캐릭터';
    showToast(`'${charName}' 에셋(${name})에 추가했습니다.`);
  };

  const handleOpenRemixModal = (
    mode: GalleryRemixModalMode,
    overridePositivePrompt?: string,
  ) => {
    if (remixingRef.current) {
      lastRemixModeRef.current = mode;
      setRemixModalMode(mode);
      return;
    }
    const basePrompt = (overridePositivePrompt ?? selectedRemixMeta.prompt).trim();
    if (!selectedItem || (!overridePositivePrompt && !selectedRemixMeta.hasPrompt) || !basePrompt) {
      showToast('이 이미지에는 프롬프트 메타데이터가 없어 리믹스할 수 없습니다.');
      return;
    }
    const origDims = resolveRemixTargetDimensions(
      'original',
      selectedItem.width,
      selectedItem.height,
      settings.imgWidth,
      settings.imgHeight,
    );
    setRemixSourceItem(selectedItem);
    setRemixSourceSeed(selectedRemixMeta.seed);
    setRemixPositiveDraft(basePrompt);
    setRemixNegativeDraft(selectedRemixMeta.negativePrompt || '');
    setRemixSeedDraft('');
    setRemixAspectRatio('original');
    setRemixWidthDraft(String(origDims.width));
    setRemixHeightDraft(String(origDims.height));
    setRemixSelectedModelId(defaultRemixModelId);
    setRemixCompletedResult(null);
    setRemixError(null);
    lastRemixModeRef.current = mode;
    setRemixModalMode(mode);
    if (isServerImageMode) {
      void loadRemixServerModels(false);
    }
  };

  const handleCloseRemixModal = useCallback(() => {
    setRemixModalMode(null);
  }, []);

  const handleCancelRemix = () => {
    remixAbortRef.current?.abort();
  };

  const handleRemixGenerate = async (options: {
    prompt: string;
    negativePrompt: string;
    seed?: number;
    aspectRatio?: GalleryRemixAspectRatioId;
    width?: number;
    height?: number;
    modelId?: string;
  }) => {
    if (remixingRef.current) return;
    const trimmedPrompt = options.prompt.trim();
    if (!trimmedPrompt) {
      setRemixError('생성할 긍정 프롬프트를 입력해 주세요.');
      return;
    }

    const activeSource = remixSourceItem || selectedItem;
    const baseSeedForExclusion = remixSourceSeed ?? selectedRemixMeta.seed;
    const nextSeed =
      typeof options.seed === 'number' && Number.isFinite(options.seed) && options.seed >= 0
        ? Math.floor(options.seed)
        : generateUniquePositiveSeed([baseSeedForExclusion, lastRemixSeedRef.current]);
    lastRemixSeedRef.current = nextSeed;

    const chosenRatio = options.aspectRatio ?? remixAspectRatio;
    const fallbackDims = resolveRemixTargetDimensions(
      chosenRatio,
      activeSource?.width,
      activeSource?.height,
      settings.imgWidth,
      settings.imgHeight,
    );
    const targetDims =
      typeof options.width === 'number' &&
      Number.isFinite(options.width) &&
      options.width > 0 &&
      typeof options.height === 'number' &&
      Number.isFinite(options.height) &&
      options.height > 0
        ? {
            width: snapDimensionMultipleOf32(options.width, GALLERY_REMIX_MIN_DIM, 2048),
            height: snapDimensionMultipleOf32(options.height, GALLERY_REMIX_MIN_DIM, 2048),
          }
        : fallbackDims;

    const chosenRatioLabel =
      GALLERY_REMIX_ASPECT_RATIOS.find((opt) => opt.id === chosenRatio)?.label || '원본 비율';
    const chosenModelId = (options.modelId ?? remixSelectedModelId ?? defaultRemixModelId).trim();
    const chosenModelOption = remixModelOptions.find((opt) => opt.id === chosenModelId);
    const pickedLocalModel =
      !isServerImageMode && settings.imageBackend === 'sd'
        ? sdStudio.models.find((m) => m.id === chosenModelId)
        : undefined;
    const localModelSwitchPatch =
      pickedLocalModel && pickedLocalModel.id !== sdStudio.selectedModelId
        ? buildIsolatedLocalModelSwitchPatch(settings, pickedLocalModel, {
            nextModels: sdStudio.models,
          })
        : undefined;

    const resolvedExecution = resolveGalleryRemixExecutionSettings(settings, {
      isServerImage: isServerImageMode,
      selectedModelId: chosenModelId,
      selectedModelLabel: chosenModelOption?.label,
      targetWidth: targetDims.width,
      targetHeight: targetDims.height,
      seed: nextSeed,
      negativePrompt: options.negativePrompt,
      localModelSwitchPatch,
    });

    const controller = new AbortController();
    remixAbortRef.current = controller;
    remixingRef.current = true;
    setRemixing(true);
    setRemixError(null);
    setRemixCompletedResult(null);
    setRemixProgress(null);
    setRemixTargetDims({ width: targetDims.width, height: targetDims.height });
    setRemixStatus(
      `${activeBackendLabel} · ${chosenRatioLabel} · ${targetDims.width}×${targetDims.height} 생성 중`,
    );

    const remixSettings: EngineSettings = {
      ...resolvedExecution.settings,
      imgWidth: targetDims.width,
      imgHeight: targetDims.height,
      imgSeed: nextSeed,
      imgNegativePrompt: resolvedExecution.effectiveNegativePrompt,
      ...(resolvedExecution.effectiveNegativePrompt.trim()
        ? { comfyPreserveWorkflowNegative: false }
        : {}),
    };

    try {
      const res = await runWithImageBackendLifecycle(
        remixSettings,
        () =>
          generateStudioImage(remixSettings, {
            prompt: trimmedPrompt,
            negativePrompt: resolvedExecution.effectiveNegativePrompt,
            promptOnly: false,
            signal: controller.signal,
            onProgress: (prog) => {
              if (!mountedRef.current || controller.signal.aborted) return;
              setRemixProgress((prev) => ({
                ...prev,
                ...prog,
                previewDataUrl: prog.previewDataUrl || prev?.previewDataUrl,
                accelerator: prog.accelerator || prev?.accelerator,
              }));
              if (prog.phase) {
                setRemixStatus(prog.phase);
              }
            },
          }),
        {
          onStatus: (msg) => {
            if (!mountedRef.current || controller.signal.aborted) return;
            setRemixStatus(`${activeBackendLabel} · ${msg}`);
          },
          signal: controller.signal,
        },
      );

      if (controller.signal.aborted || !mountedRef.current) {
        revokePcServerObjectUrl(res.dataUrl);
        return;
      }

      const resolvedSource: GallerySourceType =
        res.backend === 'comfyui' || res.backend === 'forge' || res.backend === 'sd'
          ? 'webui'
          : 'chat';

      const resolvedSeed =
        typeof res.seed === 'number' && Number.isFinite(res.seed) && res.seed > 0
          ? Math.floor(res.seed)
          : nextSeed;
      lastRemixSeedRef.current = resolvedSeed;

      const remixLoras = (remixSettings.activeLoras || [])
        .filter((l) => l && l.enabled !== false && l.name)
        .map((l) => l.name);

      let metaItem: GeneratedImageItem;
      let newItem: GeneratedImageItem;
      try {
        const dims = await probeImageDimensions(res.dataUrl);
        if (!mountedRef.current) return;

        newItem = {
          id: `remix-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: res.dataUrl,
          mediaType: 'image',
          prompt: trimmedPrompt,
          negativePrompt: resolvedExecution.effectiveNegativePrompt.trim(),
          width: dims.width || targetDims.width,
          height: dims.height || targetDims.height,
          steps: remixSettings.imgSteps,
          cfgScale: remixSettings.imgCfgScale,
          sampler: remixSettings.imgSampler,
          seed: resolvedSeed,
          model: res.model,
          ...(remixLoras.length > 0 ? { loras: remixLoras } : {}),
          backend: res.backend,
          source: resolvedSource,
          createdAt: new Date().toISOString(),
        };

        metaItem = await saveGalleryImageToIdb(newItem, { force: true });
      } finally {
        revokePcServerObjectUrl(res.dataUrl);
      }
      if (!mountedRef.current) return;

      const resolvedFullSaved = await resolveFullGalleryItem(metaItem).catch(() => metaItem);
      if (!mountedRef.current) return;
      const completedUrl =
        resolvedFullSaved.dataUrl || metaItem.dataUrl || metaItem.thumbnailDataUrl || '';

      setRemixCompletedResult({
        id: metaItem.id,
        dataUrl: completedUrl,
        width: newItem.width,
        height: newItem.height,
        seed: resolvedSeed,
        model: newItem.model,
      });

      setItems((prev) => [metaItem, ...prev.filter((it) => it.id !== metaItem.id)]);
      window.dispatchEvent(
        new CustomEvent('kora:gallery-updated', { detail: { addedCount: 0 } }),
      );
      scheduleAutoSyncPush(true);

      const q = query.trim().toLowerCase();
      const matchesFilter =
        (sourceFilter === 'all' || sourceFilter === resolvedSource) &&
        mediaFilter !== 'video' &&
        (!q ||
          trimmedPrompt.toLowerCase().includes(q) ||
          (newItem.model || '').toLowerCase().includes(q));

      if (matchesFilter && selectedId !== null) {
        setSelectedId(newItem.id);
      }
      showToast(`변형 이미지를 생성해 갤러리에 저장했습니다 · 시드 ${resolvedSeed}`, 'success');
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof Error && err.name === 'AbortError') {
        showToast('변형 이미지 생성이 취소되었습니다.');
      } else {
        const msg =
          err instanceof Error ? err.message : '변형 이미지 생성에 실패했습니다.';
        setRemixError(msg);
        showToast(msg, 'error');
      }
    } finally {
      if (remixAbortRef.current === controller) {
        remixAbortRef.current = null;
      }
      remixingRef.current = false;
      if (mountedRef.current) {
        setRemixing(false);
        setRemixStatus(null);
        setRemixProgress(null);
      }
    }
  };

  const handleSubmitRemixModal = () => {
    const mode = remixModalMode || lastRemixModeRef.current;
    if (mode === 'variation') {
      const origDims = resolveRemixTargetDimensions(
        'original',
        remixSourceItem?.width ?? selectedItem?.width,
        remixSourceItem?.height ?? selectedItem?.height,
        settings.imgWidth,
        settings.imgHeight,
      );
      void handleRemixGenerate({
        prompt: remixPositiveDraft,
        negativePrompt: remixNegativeDraft,
        aspectRatio: 'original',
        width: origDims.width,
        height: origDims.height,
        modelId: remixSelectedModelId || defaultRemixModelId,
      });
      return;
    }

    const rawW = Number.parseInt(remixWidthDraft, 10);
    const rawH = Number.parseInt(remixHeightDraft, 10);
    const fallbackDims = resolveRemixTargetDimensions(
      remixAspectRatio,
      remixSourceItem?.width ?? selectedItem?.width,
      remixSourceItem?.height ?? selectedItem?.height,
      settings.imgWidth,
      settings.imgHeight,
    );
    const targetW = snapDimensionMultipleOf32(
      Number.isFinite(rawW) && rawW > 0 ? rawW : fallbackDims.width,
      GALLERY_REMIX_MIN_DIM,
      2048,
    );
    const targetH = snapDimensionMultipleOf32(
      Number.isFinite(rawH) && rawH > 0 ? rawH : fallbackDims.height,
      GALLERY_REMIX_MIN_DIM,
      2048,
    );
    setRemixWidthDraft(String(targetW));
    setRemixHeightDraft(String(targetH));

    const rawSeed = remixSeedDraft.trim();
    const parsedSeed =
      rawSeed !== '' && Number.isFinite(Number(rawSeed)) ? Number(rawSeed) : undefined;
    void handleRemixGenerate({
      prompt: remixPositiveDraft,
      negativePrompt: remixNegativeDraft,
      seed: parsedSeed,
      aspectRatio: remixAspectRatio,
      width: targetW,
      height: targetH,
      modelId: remixSelectedModelId || defaultRemixModelId,
    });
  };

  const filterChips: Array<{ id: SourceFilter; label: string }> = [
    { id: 'all', label: '전체' },
    { id: 'webui', label: 'SD · WebUI' },
    { id: 'chat', label: '채팅' },
    ...(counts.import > 0 ? [{ id: 'import' as const, label: '가져옴' }] : []),
  ];

  return (
    <div className="kora-studio-canvas w-full flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => void handleImportFiles(e.target.files)}
      />

      {/* Top Toolbar */}
      <div className="kora-glass-bar shrink-0 px-3 sm:px-5 pt-3 pb-2.5 border-b border-slate-200/60 dark:border-white/[0.08] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] flex items-center justify-center shrink-0">
              <Images className="w-4 h-4 text-[var(--kora-accent-text)]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
                  갤러리
                </h1>
                <span
                  data-testid="gallery-result-count"
                  className="text-[12px] font-medium px-2 py-0.5 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 tabular-nums"
                >
                  {hasAnyActiveFilter ? (
                    <>
                      <CountUpNumber value={filteredItems.length} /> /{' '}
                      <CountUpNumber value={items.length} suffix="개" />
                    </>
                  ) : (
                    <CountUpNumber value={items.length} suffix="개" />
                  )}
                </span>
              </div>
              <p className="text-[12px] text-slate-500 dark:text-slate-400 truncate">
                생성된 이미지를 한곳에 모아둡니다
              </p>
            </div>
          </div>

          {/* Quick Actions: Compact Single Row */}
          <div
            className={`grid ${onOpenSdStudio ? 'grid-cols-4' : 'grid-cols-3'} sm:flex items-center gap-2 w-full sm:w-auto`}
          >
            {onOpenSdStudio && (
              <button
                type="button"
                onClick={onOpenSdStudio}
                className="kora-btn-glass min-h-[40px] px-2.5 sm:px-3 rounded-xl text-xs font-semibold text-[var(--kora-accent-text)] flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Lana</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenWebUi}
              className="kora-btn-glass min-h-[40px] px-2.5 sm:px-3 rounded-xl text-xs font-semibold text-[var(--kora-accent-text)] flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">WebUI</span>
            </button>
            <button
              type="button"
              onClick={() => void runSync(false)}
              disabled={syncing}
              className="kora-btn-glass min-h-[40px] px-2.5 sm:px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-50 min-w-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
              <span className="truncate">{hasMoreNative ? '더 불러오기' : '동기화'}</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="kora-btn-glass min-h-[40px] px-2.5 sm:px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">가져오기</span>
            </button>
          </div>
        </div>

        {/* Source Filters & Search */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar min-w-0 flex-1">
              <SegmentedControl<typeof sourceFilter>
                value={sourceFilter}
                layoutId="gallery-source-tab"
                size="sm"
                fullWidth
                ariaLabel="갤러리 소스 필터"
                onChange={setSourceFilter}
                options={filterChips.map((chip) => ({
                  value: chip.id,
                  label: chip.label,
                  count: counts[chip.id],
                }))}
              />
              {videoCount > 0 && (
                <div className="flex items-center gap-1 pl-2 border-l border-[var(--kora-border)] shrink-0">
                  {(
                    [
                      { id: 'all', label: '전체' },
                      { id: 'image', label: '이미지' },
                      { id: 'video', label: `영상 ${videoCount}` },
                    ] as const
                  ).map((m) => {
                    const active = mediaFilter === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setMediaFilter(m.id)}
                        className={`min-h-[38px] px-3 rounded-xl text-xs font-medium tabular-nums transition-colors whitespace-nowrap shrink-0 flex items-center justify-center gap-1 ${
                          active
                            ? 'kora-btn-primary font-semibold'
                            : 'kora-btn-glass text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
                        }`}
                      >
                        {m.id === 'video' && <Film className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />}
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {items.length > 0 && (
              confirmClearAll ? (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleClearAll()}
                    className="min-h-[38px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-semibold shrink-0 whitespace-nowrap"
                  >
                    확인
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(false)}
                    className="kora-btn-glass min-h-[38px] px-3 rounded-xl text-[var(--kora-text-secondary)] text-[12px] font-medium shrink-0 whitespace-nowrap"
                  >
                    취소
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(true)}
                  title="전체 비우기"
                  aria-label="전체 비우기"
                  className="h-10 w-10 min-h-[40px] min-w-[40px] rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.06] text-[var(--kora-text-secondary)] hover:text-rose-500 flex items-center justify-center shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )
            )}
          </div>

          <div className="flex items-center gap-2 w-full min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-[var(--kora-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="내용 · 프롬프트 · 파일명 검색"
                className="kora-input w-full min-w-0 min-h-[44px] pl-9 pr-3 rounded-xl text-xs text-[var(--kora-text)] placeholder:text-[var(--kora-text-muted)]"
              />
            </div>
            {shouldShowMlKitFeatureButton('embedding', settings) && (() => {
              const embCap = getMlKitFeatureCapability('embedding');
              const embReady = embCap.status === 'available';
              const activeChip = semanticSearchEnabled && embReady;
              return (
                <button
                  type="button"
                  onClick={() => {
                    void checkMlKitFeatureReadyOrExplain('embedding').then((gate) => {
                      if (!gate.ready) {
                        showToast(gate.message || '임베딩 모델을 사용할 수 없습니다.');
                        return;
                      }
                      const next = !semanticSearchEnabled;
                      setSemanticSearchEnabled(next);
                      if (next) {
                        if (query.trim()) {
                          scheduleGallerySemanticSearch({
                            query,
                            items,
                            descriptions: mlKitDescriptions,
                            settings,
                            forceEnabled: true,
                            onUpdated: () => setSemanticTick((t) => t + 1),
                          });
                        }
                        showToast('장면 검색을 켰습니다.');
                      } else {
                        showToast('장면 검색을 껐습니다.');
                      }
                    });
                  }}
                  title={
                    embReady
                      ? '장면 검색 켜기/끄기'
                      : embCap.reason || '장면 검색 상태 확인'
                  }
                  className={`min-h-[40px] px-3 rounded-xl text-xs font-medium border flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    activeChip
                      ? 'kora-glass-pill text-[var(--kora-accent-text)]'
                      : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" strokeWidth={1.75} />
                  <span>장면 검색</span>
                  {!embReady && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        embCap.status === 'downloadable'
                          ? 'bg-amber-400'
                          : embCap.status === 'downloading'
                            ? 'bg-[var(--kora-accent)]'
                            : 'bg-slate-400'
                      }`}
                    />
                  )}
                </button>
              );
            })()}
            {query.trim() && semanticResult.active && (
              <span className="px-2 py-0.5 rounded-md text-[12px] font-semibold bg-sky-500/15 text-sky-600 dark:text-sky-300 whitespace-nowrap shrink-0">
                유사도 정렬
              </span>
            )}
          </div>

          {/* Model/Attribute Filter Toggle, Sort Selector & Quick Reset Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <button
                type="button"
                data-testid="gallery-filter-toggle"
                aria-expanded={filtersOpen}
                onClick={() => setFiltersOpen((v) => !v)}
                className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  filtersOpen || activeAttributeFilterCount > 0
                    ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                    : 'kora-btn-glass text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
                }`}
              >
                <Filter className="w-3.5 h-3.5 shrink-0" />
                <span>모델 · 비율 필터</span>
                {activeAttributeFilterCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-[12px] font-bold inline-flex items-center justify-center tabular-nums">
                    {activeAttributeFilterCount}
                  </span>
                )}
                <ChevronDown
                  className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                    filtersOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <div className="relative flex items-center shrink-0">
                <ArrowUpDown className="w-3.5 h-3.5 text-[var(--kora-text-muted)] absolute left-3 pointer-events-none" />
                <select
                  aria-label="갤러리 정렬 기준"
                  data-testid="gallery-sort-select"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as GallerySortOption)}
                  className="kora-input min-h-[44px] pl-8 pr-7 rounded-xl text-xs font-semibold text-[var(--kora-text)] cursor-pointer"
                >
                  {GALLERY_SORT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div
                role="group"
                aria-label="갤러리 열 수 조절"
                data-testid="gallery-column-stepper"
                className="inline-flex items-center rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-2)] overflow-hidden shrink-0"
              >
                <button
                  type="button"
                  data-testid="gallery-cols-dec"
                  aria-label="갤러리 열 수 줄이기"
                  disabled={columnCount <= MIN_GALLERY_COLUMNS}
                  onClick={() => applyUserColumnCount(columnCount - 1)}
                  className="min-w-[38px] min-h-[38px] px-2 flex items-center justify-center text-[var(--kora-text)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] disabled:opacity-40 whitespace-nowrap transition-colors"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span
                  data-testid="gallery-cols-value"
                  aria-live="polite"
                  className="min-w-[38px] px-1.5 text-center text-[12px] font-semibold text-[var(--kora-text)] tabular-nums whitespace-nowrap select-none"
                >
                  {columnCount}열
                </span>
                <button
                  type="button"
                  data-testid="gallery-cols-inc"
                  aria-label="갤러리 열 수 늘리기"
                  disabled={columnCount >= MAX_GALLERY_COLUMNS}
                  onClick={() => applyUserColumnCount(columnCount + 1)}
                  className="min-w-[38px] min-h-[38px] px-2 flex items-center justify-center text-[var(--kora-text)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] disabled:opacity-40 whitespace-nowrap transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              <span className="text-[12px] font-medium text-[var(--kora-text-muted)] tabular-nums">
                {hasAnyActiveFilter
                  ? `검색 결과 ${filteredItems.length}개`
                  : `총 ${filteredItems.length}개`}
              </span>
              {hasAnyActiveFilter && (
                <button
                  type="button"
                  data-testid="gallery-filter-reset-btn"
                  onClick={resetAllFilters}
                  className="kora-btn-glass min-h-[38px] px-3 rounded-xl text-[12px] font-semibold text-[var(--kora-text)] inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>필터 초기화</span>
                </button>
              )}
            </div>
          </div>

          {/* Expandable Model / LoRA / Aspect Ratio Filter Panel */}
          {filtersOpen && (
            <div
              data-testid="gallery-attribute-filters"
              className="rona-glass-card rounded-2xl p-3 space-y-3 border border-[var(--kora-border)]"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* 1) Checkpoint Filter */}
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="gallery-checkpoint-select"
                      className="text-[12px] font-semibold text-[var(--kora-text-secondary)]"
                    >
                      체크포인트 모델 ({facets.checkpoints.length}종)
                    </label>
                    {checkpointFilter && (
                      <button
                        type="button"
                        onClick={() => setCheckpointFilter('')}
                        className="text-[12px] font-medium text-[var(--kora-accent-text)] hover:underline"
                      >
                        해제
                      </button>
                    )}
                  </div>
                  <select
                    id="gallery-checkpoint-select"
                    data-testid="gallery-checkpoint-select"
                    value={checkpointFilter}
                    onChange={(e) => setCheckpointFilter(e.target.value)}
                    className="kora-input w-full min-h-[44px] px-3 rounded-xl text-xs font-medium text-[var(--kora-text)]"
                  >
                    <option value="">전체 체크포인트 ({items.length})</option>
                    {facets.checkpoints.map((cp) => (
                      <option key={cp.value} value={cp.value}>
                        {cp.label} ({cp.count})
                      </option>
                    ))}
                  </select>
                </div>

                {/* 2) Aspect Ratio Filter */}
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-[var(--kora-text-secondary)]">
                      화면 비율
                    </span>
                    {aspectFilter !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setAspectFilter('all')}
                        className="text-[12px] font-medium text-[var(--kora-accent-text)] hover:underline"
                      >
                        전체 비율
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {GALLERY_ORIENTATION_FILTERS.map((opt) => {
                      const active = aspectFilter === opt.id;
                      const cnt = facets.aspectCounts[opt.id];
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`gallery-aspect-${opt.id}`}
                          onClick={() => setAspectFilter(opt.id)}
                          className={`min-h-[38px] px-3 rounded-xl text-[12px] font-semibold border transition-colors tabular-nums whitespace-nowrap ${
                            active
                              ? 'border-[var(--kora-accent)] bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'border-[var(--kora-border)] bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
                          }`}
                        >
                          {opt.label}
                          {opt.id !== 'all' && cnt > 0 ? ` ${cnt}` : ''}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {GALLERY_RATIO_PRESETS.map((preset) => {
                      const active = aspectFilter === preset.id;
                      const cnt = facets.aspectCounts[preset.id];
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-testid={`gallery-aspect-${preset.id}`}
                          onClick={() => setAspectFilter(active ? 'all' : preset.id)}
                          className={`min-h-[38px] px-3 rounded-xl text-[12px] font-medium border transition-colors tabular-nums whitespace-nowrap ${
                            active
                              ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-semibold'
                              : cnt > 0
                                ? 'border-[var(--kora-border)] bg-[var(--kora-surface-1)] text-[var(--kora-text-secondary)] hover:border-[var(--kora-border-strong)]'
                                : 'border-[var(--kora-border)] bg-transparent text-[var(--kora-text-muted)] opacity-60 hover:opacity-100'
                          }`}
                        >
                          {preset.label}
                          {cnt > 0 ? ` (${cnt})` : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 3) LoRA Multi-Select & Search Filter */}
              <div className="space-y-2 pt-2 border-t border-[var(--kora-border)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-[var(--kora-text-secondary)]">
                    LoRA 필터 ({facets.loras.length}종{selectedLoras.length > 0 ? ` · ${selectedLoras.length}개 선택` : ''})
                  </span>
                  <div className="flex items-center gap-2">
                    {selectedLoras.length >= 2 && (
                      <div className="inline-flex rounded-xl border border-[var(--kora-border)] overflow-hidden text-[12px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setLoraMatchMode('any')}
                          className={`min-h-[38px] px-3 whitespace-nowrap ${
                            loraMatchMode === 'any'
                              ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)]'
                          }`}
                        >
                          하나 이상
                        </button>
                        <button
                          type="button"
                          onClick={() => setLoraMatchMode('all')}
                          className={`min-h-[38px] px-3 whitespace-nowrap ${
                            loraMatchMode === 'all'
                              ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                              : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)]'
                          }`}
                        >
                          모두 일치
                        </button>
                      </div>
                    )}
                    {selectedLoras.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedLoras([])}
                        className="min-h-[38px] px-2 text-[12px] font-medium text-[var(--kora-accent-text)] hover:underline whitespace-nowrap"
                      >
                        선택 해제
                      </button>
                    )}
                  </div>
                </div>

                {facets.loras.length === 0 ? (
                  <p className="text-[12px] text-[var(--kora-text-muted)]">
                    저장된 이미지 메타데이터에서 감지된 LoRA가 아직 없습니다.
                  </p>
                ) : (
                  <>
                    {facets.loras.length > 6 && (
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[var(--kora-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          data-testid="gallery-lora-search"
                          value={loraSearch}
                          onChange={(e) => setLoraSearch(e.target.value)}
                          placeholder="LoRA 이름 검색..."
                          className="kora-input w-full min-h-[44px] pl-9 pr-11 rounded-xl text-xs"
                        />
                        {loraSearch && (
                          <button
                            type="button"
                            onClick={() => setLoraSearch('')}
                            aria-label="LoRA 검색어 지우기"
                            className="absolute right-0 top-1/2 -translate-y-1/2 h-[38px] w-[38px] min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-[var(--kora-text-muted)]"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2 max-h-36 overflow-y-auto pr-0.5">
                      {filteredLorasForPicker.slice(0, 60).map((lora) => {
                        const active = selectedLoras.includes(lora.value);
                        return (
                          <button
                            key={lora.value}
                            type="button"
                            onClick={() => toggleLoraFilter(lora.value)}
                            className={`min-h-[38px] px-3 rounded-xl text-[12px] font-medium border inline-flex items-center gap-1 transition-colors max-w-[220px] ${
                              active
                                ? 'border-[var(--kora-accent)] bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] font-semibold'
                                : 'border-[var(--kora-border)] bg-[var(--kora-surface-2)] text-[var(--kora-text)] hover:border-[var(--kora-accent)]/50'
                            }`}
                          >
                            {active && <Check className="w-3 h-3 shrink-0" />}
                            <span className="truncate">{lora.label}</span>
                            <span className="text-[12px] opacity-80 tabular-nums shrink-0">
                              ({lora.count})
                            </span>
                          </button>
                        );
                      })}
                      {filteredLorasForPicker.length === 0 && (
                        <span className="text-[12px] text-[var(--kora-text-muted)]">
                          일치하는 LoRA가 없습니다.
                        </span>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Active Applied Filter Chips */}
          {hasAnyActiveFilter && (
            <div
              data-testid="gallery-active-filter-chips"
              className="flex flex-wrap items-center gap-2"
            >
              {checkpointFilter && (
                <button
                  type="button"
                  onClick={() => setCheckpointFilter('')}
                  className="min-h-[38px] px-3 rounded-full bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] text-[12px] font-semibold text-[var(--kora-accent-text)] inline-flex items-center gap-1.5 max-w-[220px]"
                >
                  <span className="truncate">
                    모델: {facets.checkpoints.find((c) => c.value === checkpointFilter)?.label || checkpointFilter}
                  </span>
                  <X className="w-3.5 h-3.5 shrink-0" />
                </button>
              )}
              {selectedLoras.map((loraKey) => {
                const label = facets.loras.find((l) => l.value === loraKey)?.label || loraKey;
                return (
                  <button
                    key={loraKey}
                    type="button"
                    onClick={() => toggleLoraFilter(loraKey)}
                    className="min-h-[38px] px-3 rounded-full bg-violet-500/15 border border-violet-500/35 text-[12px] font-semibold text-violet-700 dark:text-violet-200 inline-flex items-center gap-1.5 max-w-[200px]"
                  >
                    <span className="truncate">LoRA: {label}</span>
                    <X className="w-3.5 h-3.5 shrink-0" />
                  </button>
                );
              })}
              {aspectFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setAspectFilter('all')}
                  className="min-h-[38px] px-3 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[12px] font-semibold text-emerald-700 dark:text-emerald-200 inline-flex items-center gap-1.5"
                >
                  <span>
                    비율:{' '}
                    {GALLERY_ORIENTATION_FILTERS.find((o) => o.id === aspectFilter)?.label ||
                      aspectFilter}
                  </span>
                  <X className="w-3.5 h-3.5 shrink-0" />
                </button>
              )}
              {sourceFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSourceFilter('all')}
                  className="min-h-[38px] px-3 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] text-[12px] font-semibold text-[var(--kora-text-secondary)] inline-flex items-center gap-1.5"
                >
                  <span>출처: {SOURCE_META[sourceFilter]?.label || sourceFilter}</span>
                  <X className="w-3.5 h-3.5 shrink-0" />
                </button>
              )}
              {mediaFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setMediaFilter('all')}
                  className="min-h-[38px] px-3 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] text-[12px] font-semibold text-[var(--kora-text-secondary)] inline-flex items-center gap-1.5"
                >
                  <span>유형: {mediaFilter === 'image' ? '이미지' : '영상'}</span>
                  <X className="w-3.5 h-3.5 shrink-0" />
                </button>
              )}
              {query.trim() && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="min-h-[38px] px-3 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] text-[12px] font-semibold text-[var(--kora-text-secondary)] inline-flex items-center gap-1.5 max-w-[180px]"
                >
                  <span className="truncate">검색: {query.trim()}</span>
                  <X className="w-3.5 h-3.5 shrink-0" />
                </button>
              )}
            </div>
          )}
        </div>

        {selectionMode && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[var(--kora-accent-text)] tabular-nums">
                <CountUpNumber value={selectedIds.size} suffix="장 선택" />
              </span>
              <button
                type="button"
                onClick={() => {
                  const allFilteredSelected =
                    filteredItems.length > 0 &&
                    filteredItems.every((it) => selectedIds.has(it.id));
                  if (allFilteredSelected) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(filteredItems.map((it) => it.id)));
                  }
                }}
                className="kora-btn-glass min-h-[40px] px-3 rounded-xl text-[12px] font-semibold text-slate-700 dark:text-slate-100 whitespace-nowrap"
              >
                {filteredItems.length > 0 &&
                filteredItems.every((it) => selectedIds.has(it.id))
                  ? '선택 해제'
                  : '전체 선택'}
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={batchBusy || selectedIds.size === 0}
                onClick={() => void handleBatchSave()}
                className="kora-btn-primary min-h-[40px] px-3.5 rounded-xl text-[12px] font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-45"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                일괄 저장
              </button>
              <button
                type="button"
                disabled={batchBusy || selectedIds.size === 0}
                onClick={() => void handleBatchDelete()}
                className="min-h-[40px] px-3.5 rounded-xl border border-rose-500/45 bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-300 text-[12px] font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-45 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                일괄 삭제
              </button>
              <button
                type="button"
                onClick={exitSelectionMode}
                className="kora-btn-glass h-10 w-10 min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300"
                aria-label="선택 모드 종료"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {remixing && (
          <div
            data-testid="gallery-remix-top-banner"
            className="rounded-2xl border border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] px-3 py-2.5 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1 text-[12px] font-semibold text-[var(--kora-accent-text)]">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span className="truncate">{remixStatus || '변형 이미지 생성 중'}</span>
                {typeof remixProgress?.percent === 'number' && (
                  <span className="shrink-0 whitespace-nowrap tabular-nums">
                    {Math.min(100, Math.max(0, Math.round(remixProgress.percent)))}%
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {!remixModalMode && remixSourceItem && (
                  <button
                    type="button"
                    data-testid="gallery-remix-reopen-btn"
                    onClick={() => setRemixModalMode(lastRemixModeRef.current)}
                    className="kora-btn-glass min-h-[42px] px-3 rounded-xl text-[12px] font-semibold text-[var(--kora-text)] whitespace-nowrap"
                  >
                    생성 창 보기
                  </button>
                )}
                <button
                  type="button"
                  data-testid="gallery-remix-top-cancel-btn"
                  onClick={handleCancelRemix}
                  className="min-h-[42px] px-3 rounded-xl border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 text-[12px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Square className="w-3 h-3 fill-current shrink-0" />
                  <span>중단</span>
                </button>
              </div>
            </div>
            {typeof remixProgress?.percent === 'number' && (
              <div className="w-full h-1.5 rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-[var(--kora-accent)] transition-[width] duration-200"
                  style={{
                    width: `${Math.min(100, Math.max(0, remixProgress.percent))}%`,
                  }}
                />
              </div>
            )}
          </div>
        )}

        {remixError && (
          <div
            data-testid="gallery-remix-error-banner"
            className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 flex items-center justify-between gap-2 text-[12px] text-rose-700 dark:text-rose-300"
          >
            <span className="break-words flex-1">{remixError}</span>
            <button
              type="button"
              onClick={() => setRemixError(null)}
              aria-label="오류 닫기"
              className="min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center text-rose-600 dark:text-rose-300 hover:bg-rose-500/15 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {statusToast && (
          <div className="text-[12px] font-medium text-[var(--kora-accent-text)] bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] rounded-xl px-3 py-1.5">
            {statusToast}
          </div>
        )}
      </div>

      {/* Gallery Viewport (Pinch Zoom 1~5 Cols + Long-Press Drag Multi-Select) */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        {columnHudBadge && (
          <div
            role="status"
            aria-live="polite"
            data-testid="gallery-column-hud"
            className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-full bg-slate-900/85 dark:bg-slate-950/90 text-white text-[13px] font-bold border border-white/15 shadow-lg backdrop-blur-md tabular-nums whitespace-nowrap"
          >
            {columnHudBadge}
          </div>
        )}
        <div
          ref={gridScrollRef}
          className={`flex-1 overflow-y-auto ${columnCount >= 4 ? 'p-1.5 sm:p-3' : 'p-3 sm:p-5'} ${
            dragSelectActive ? 'touch-none select-none' : ''
          }`}
        >
        {loading ? (
          <SkeletonThumbnailGrid count={8} className="py-1" />
        ) : filteredItems.length === 0 ? (
          <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center gap-3 px-4">
            <div className="w-12 h-12 rounded-2xl bg-slate-900/[0.05] dark:bg-white/[0.06] flex items-center justify-center text-slate-400">
              <Images className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                {items.length === 0 ? '저장된 이미지 · 영상이 없습니다' : '조건에 맞는 결과가 없습니다'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {items.length === 0
                  ? 'Lana(이미지 생성) 또는 WebUI 브라우저에서 이미지나 영상을 생성하면 이곳에 모입니다.'
                  : '적용 중인 모델·LoRA·비율 필터를 변경하거나 초기화해 보세요.'}
              </p>
            </div>
            <div className="grid grid-cols-2 sm:flex items-center justify-center gap-2 pt-1 w-full sm:w-auto max-w-xs sm:max-w-none">
              {hasAnyActiveFilter && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="kora-btn-primary h-9 min-w-0 overflow-hidden px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  필터 초기화
                </button>
              )}
              {onOpenSdStudio && (
                <button
                  type="button"
                  onClick={onOpenSdStudio}
                  className="kora-btn-primary h-9 min-w-0 overflow-hidden px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  Lana 열기
                </button>
              )}
              <button
                type="button"
                onClick={onOpenWebUi}
                className="kora-btn-primary h-9 min-w-0 overflow-hidden px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Globe className="w-3.5 h-3.5 shrink-0" />
                WebUI 열기
              </button>
            </div>
          </div>
        ) : (
          <>
          {(() => {
            const isCompactDensity = columnCount >= 4;
            const isFocusSingleColumn = columnCount === 1;
            const isThreeColumnDensity = columnCount === 3;
            const renderGalleryCard = (item: GeneratedImageItem, flatIndex: number) => {
              const cat = getGallerySourceCategory(item);
              const meta = SOURCE_META[cat] || SOURCE_META.webui;
              const isSelected = selectionMode && selectedIds.has(item.id);
              const isFav = favoriteIds.has(item.id);
              const isVideo = isVideoGalleryItem(item);
              const gridThumb = isVideo ? null : resolveGridThumbnailSrc(item);
              const posterUrl = isVideo
                ? resolveGalleryPosterUrl(item)
                : runtimeThumbMap[item.id] || gridThumb?.src || '';
              const videoUrl = isVideo && !posterUrl ? resolveGalleryVideoUrl(item) : '';
              const imgSrc = posterUrl;
              const waitingThumb = !isVideo && !imgSrc && Boolean(gridThumb?.needsAsyncThumbnail);
              const isBroken =
                brokenMediaIds.has(item.id) ||
                (isVideo && !posterUrl ? !videoUrl : !imgSrc && !waitingThumb);
              const durLabel = formatDuration(item.durationSec);
              const cardShapeClass = isCompactDensity
                ? 'aspect-square rounded-lg'
                : isFocusSingleColumn
                  ? 'min-h-[120px] rounded-2xl'
                  : 'min-h-[72px] rounded-[16px]';

              return (
                <button
                  key={item.id}
                  type="button"
                  data-gallery-item-id={item.id}
                  data-gallery-item-index={flatIndex}
                  onPointerDown={(e) => {
                    if (e.button !== 0 && e.pointerType === 'mouse') return;
                    if (pinchActiveRef.current) return;
                    longPressFiredRef.current = false;
                    clearLongPressTimer();
                    const startX = e.clientX;
                    const startY = e.clientY;
                    const pointerId = e.pointerId;
                    longPressStartRef.current = { x: startX, y: startY, pointerId };
                    longPressTimerRef.current = window.setTimeout(() => {
                      longPressTimerRef.current = null;
                      if (pinchActiveRef.current) return;
                      longPressFiredRef.current = true;
                      hapticMedium();
                      startDragSelectAt(flatIndex, item.id, pointerId, startX, startY);
                    }, LONG_PRESS_SELECT_MS);
                  }}
                  onPointerMove={(e) => {
                    if (dragSelectActiveRef.current) return;
                    const start = longPressStartRef.current;
                    if (!start) return;
                    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) {
                      clearLongPressTimer();
                    }
                  }}
                  onPointerUp={clearLongPressTimer}
                  onPointerCancel={clearLongPressTimer}
                  onPointerLeave={(e) => {
                    if (!dragSelectActiveRef.current && e.pointerType === 'mouse') {
                      clearLongPressTimer();
                    }
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                  onClick={() => {
                    if (longPressFiredRef.current || Date.now() < suppressNextClickUntilRef.current) {
                      longPressFiredRef.current = false;
                      return;
                    }
                    if (selectionMode) {
                      toggleSelectItem(item.id);
                      hapticSelection();
                      return;
                    }
                    setSelectedId(item.id);
                  }}
                  className={`group relative block w-full ${cardShapeClass} overflow-hidden bg-slate-900/20 border transition-[border-color,opacity,transform] duration-150 text-left select-none ${
                    isSelected
                      ? 'border-[var(--kora-accent)] ring-2 ring-[var(--kora-accent)] scale-[0.98]'
                      : 'border-[var(--kora-border)] hover:border-[var(--kora-border-strong)]'
                  }`}
                >
                  {isBroken ? (
                    <div
                      className={`${
                        isCompactDensity ? 'w-full h-full' : 'aspect-[4/3] w-full p-2'
                      } flex flex-col items-center justify-center gap-1 bg-slate-900/60 text-slate-400 text-center`}
                    >
                      <Images className="w-5 h-5 opacity-60" strokeWidth={1.75} />
                      {!isCompactDensity && (
                        <span className="text-[12px] leading-tight">미디어를 불러올 수 없습니다</span>
                      )}
                    </div>
                  ) : waitingThumb ? (
                    <div
                      className={`kora-skeleton w-full ${isCompactDensity ? 'h-full' : ''}`}
                      style={
                        isCompactDensity
                          ? undefined
                          : {
                              aspectRatio:
                                item.width > 0 && item.height > 0
                                  ? `${item.width} / ${item.height}`
                                  : '4 / 3',
                            }
                      }
                    />
                  ) : isVideo && !posterUrl ? (
                    <video
                      src={videoUrl}
                      muted
                      playsInline
                      preload="metadata"
                      onError={() => markMediaBroken(item.id)}
                      className={`block w-full ${
                        isCompactDensity ? 'h-full object-cover' : 'h-auto object-contain'
                      } transition-opacity duration-150 group-hover:opacity-95`}
                    />
                  ) : (
                    <BlurUpImage
                      src={imgSrc}
                      alt={item.prompt || (isVideo ? '생성 영상' : '생성 이미지')}
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                      onError={() => markMediaBroken(item.id)}
                      containerClassName={isCompactDensity ? 'w-full h-full' : 'w-full'}
                      className={`block w-full ${
                        isCompactDensity ? 'h-full object-cover' : 'h-auto object-contain'
                      } group-hover:opacity-95`}
                    />
                  )}
                  {isVideo && (
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <span
                        className="w-11 h-11 rounded-full bg-black/60 border border-white/35 text-white flex items-center justify-center shadow-md backdrop-blur-xs"
                      >
                        <Play
                          className={`${isCompactDensity ? 'w-4 h-4' : 'w-4 h-4'} fill-current ml-0.5`}
                        />
                      </span>
                    </div>
                  )}
                  {isCompactDensity ? (
                    (isFav || selectionMode) && (
                      <div className="absolute inset-x-0 top-0 p-1 flex items-center justify-between gap-1 pointer-events-none">
                        {isFav ? (
                          <span
                            aria-label="즐겨찾기됨"
                            className="shrink-0 w-4 h-4 rounded-full bg-rose-500 text-white flex items-center justify-center shadow-sm"
                          >
                            <Heart className="w-2.5 h-2.5 fill-current" />
                          </span>
                        ) : (
                          <span />
                        )}
                        {selectionMode && (
                          <span
                            data-gallery-drag-handle="true"
                            aria-label="연속 선택 드래그 핸들"
                            onPointerDown={(e) => {
                              if (e.button !== 0 && e.pointerType === 'mouse') return;
                              e.stopPropagation();
                              clearLongPressTimer();
                              longPressFiredRef.current = true;
                              hapticSelection();
                              startDragSelectAt(flatIndex, item.id, e.pointerId, e.clientX, e.clientY);
                            }}
                            className={`pointer-events-auto shrink-0 w-5 h-5 rounded-full border flex items-center justify-center touch-none transition-colors ${
                              isSelected
                                ? 'bg-[var(--kora-accent)] border-white text-[var(--kora-accent-ink)] shadow-sm'
                                : 'bg-black/45 border-white/75 text-transparent'
                            }`}
                          >
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                    )
                  ) : (
                    <>
                      <div className="absolute inset-x-0 top-0 p-1.5 sm:p-2 flex items-center justify-between gap-1 overflow-hidden bg-gradient-to-b from-black/65 via-black/25 to-transparent">
                        <div className="flex items-center gap-1 min-w-0">
                          <span
                            className={`min-w-0 truncate whitespace-nowrap text-[12px] leading-tight font-semibold px-1.5 py-0.5 rounded-md border backdrop-blur-sm ${meta.tileBadgeClass}`}
                          >
                            {meta.label}
                          </span>
                          {isFav && (
                            <span
                              aria-label="즐겨찾기됨"
                              className="shrink-0 w-4 h-4 rounded-full bg-rose-500 text-white flex items-center justify-center shadow-sm"
                            >
                              <Heart className="w-2.5 h-2.5 fill-current" />
                            </span>
                          )}
                        </div>
                        {selectionMode ? (
                          <span
                            data-gallery-drag-handle="true"
                            aria-label="연속 선택 드래그 핸들"
                            onPointerDown={(e) => {
                              if (e.button !== 0 && e.pointerType === 'mouse') return;
                              e.stopPropagation();
                              clearLongPressTimer();
                              longPressFiredRef.current = true;
                              hapticSelection();
                              startDragSelectAt(flatIndex, item.id, e.pointerId, e.clientX, e.clientY);
                            }}
                            className={`shrink-0 w-6 h-6 rounded-full border flex items-center justify-center touch-none cursor-grab active:cursor-grabbing transition-colors ${
                              isSelected
                                ? 'bg-[var(--kora-accent)] border-white text-[var(--kora-accent-ink)] shadow-sm'
                                : 'bg-black/45 border-white/75 text-transparent'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                          </span>
                        ) : isVideo ? (
                          <span className="shrink-0 whitespace-nowrap text-[12px] leading-tight font-semibold px-1.5 py-0.5 rounded-md border border-indigo-400/40 bg-indigo-600/85 text-white font-mono">
                            {!isThreeColumnDensity && durLabel ? `VIDEO · ${durLabel}` : 'VIDEO'}
                          </span>
                        ) : (
                          !isThreeColumnDensity &&
                          item.width > 0 &&
                          item.height > 0 && (
                            <span className="shrink-0 whitespace-nowrap text-[12px] leading-tight font-mono font-medium px-1.5 py-0.5 rounded-md border border-white/15 bg-black/60 text-white/95 backdrop-blur-sm tabular-nums">
                              {item.width}×{item.height}
                            </span>
                          )
                        )}
                      </div>
                      <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/75 via-black/30 to-transparent">
                        <p className="text-[12px] text-white/95 truncate font-medium">
                          {item.prompt || item.fileName || meta.label}
                        </p>
                      </div>
                    </>
                  )}
                </button>
              );
            };

            if (isCompactDensity) {
              return (
                <div
                  ref={gridContentRef}
                  data-testid="gallery-row-major-grid"
                  data-columns={columnCount}
                  data-density="compact"
                  style={{
                    gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
                    transformOrigin: 'center top',
                  }}
                  className="grid gap-1"
                >
                  {visibleItems.map((item, flatIndex) => renderGalleryCard(item, flatIndex))}
                </div>
              );
            }

            const columnGapClass = isFocusSingleColumn ? 'gap-3' : 'gap-2.5 sm:gap-3';
            return (
              <div
                ref={gridContentRef}
                data-testid="gallery-row-major-grid"
                data-columns={columnCount}
                data-density={isFocusSingleColumn ? 'focus' : 'standard'}
                style={{ transformOrigin: 'center top' }}
                className={`flex items-start ${columnGapClass}`}
              >
                {masonryColumns.map((colItems, colIdx) => (
                  <div
                    key={`gallery-col-${colIdx}`}
                    className={`flex-1 min-w-0 flex flex-col ${columnGapClass}`}
                  >
                    {colItems.map((item) =>
                      renderGalleryCard(item, visibleIndexById.get(item.id) ?? 0),
                    )}
                  </div>
                ))}
              </div>
            );
          })()}
          {hasMoreVisible && (
            <div ref={loadMoreSentinelRef} className="pt-4 pb-2 flex justify-center">
              <button
                type="button"
                onClick={() =>
                  setVisibleCount((prev) => Math.min(filteredItems.length, prev + GALLERY_PAGE_SIZE))
                }
                className="kora-btn-glass h-9 px-4 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                더 보기 ({visibleItems.length} / {filteredItems.length})
              </button>
            </div>
          )}
          </>
        )}
        </div>
      </div>

      {/* Lightbox Modal */}
      <AnimatePresence>
      {selectedItem && (
        <motion.div
          key="gallery-lightbox-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-5"
          onClick={() => setSelectedId(null)}
        >
          {statusToast && (
            <motion.div
              key={`detail-toast-${statusToast}`}
              initial={{ opacity: 0, y: -10, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.96 }}
              transition={{ duration: 0.16 }}
              className={`pointer-events-none fixed top-4 left-1/2 -translate-x-1/2 z-[90] max-w-[90vw] px-3.5 py-2 rounded-xl border shadow-lg backdrop-blur-md text-xs font-semibold flex items-center gap-1.5 ${
                statusToastTone === 'success'
                  ? 'bg-emerald-950/90 border-emerald-400/45 text-emerald-100'
                  : statusToastTone === 'error'
                    ? 'bg-rose-950/90 border-rose-400/45 text-rose-100'
                    : 'bg-[var(--kora-surface-modal)] border-[var(--kora-accent-border)] text-[var(--kora-accent-text)]'
              }`}
              role="status"
              aria-live="polite"
            >
              {statusToastTone === 'success' && (
                <Check className="w-3.5 h-3.5 shrink-0 text-emerald-300" />
              )}
              <span className="truncate">{statusToast}</span>
            </motion.div>
          )}
          <motion.div
            key="gallery-lightbox-modal"
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            className="kora-glass-modal w-full max-w-4xl max-h-[92dvh] rounded-2xl overflow-y-auto md:overflow-hidden flex flex-col md:flex-row"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Media Preview Pane */}
            <div className="relative shrink-0 md:shrink md:flex-1 md:min-w-0 md:min-h-0 bg-black/50 flex items-center justify-center min-h-[220px] p-1 sm:p-2">
              {(() => {
                const isSelectedVid = isVideoGalleryItem(selectedItem);
                const selectedVideoUrl = isSelectedVid ? resolveGalleryVideoUrl(selectedItem) : '';
                const selectedImgSrc = selectedItem.dataUrl || resolveGalleryPosterUrl(selectedItem);
                const isSelectedBroken =
                  brokenMediaIds.has(selectedItem.id) ||
                  (isSelectedVid ? !selectedVideoUrl : !selectedImgSrc);
                if (isSelectedBroken) {
                  return (
                    <div className="flex flex-col items-center justify-center gap-2 text-slate-400 p-6 text-center">
                      <Images className="w-8 h-8 opacity-60" />
                      <p className="text-xs">미디어를 불러올 수 없습니다</p>
                    </div>
                  );
                }
                if (isSelectedVid) {
                  return (
                    <video
                      key={selectedItem.id}
                      src={selectedVideoUrl}
                      poster={resolveGalleryPosterUrl(selectedItem) || undefined}
                      controls
                      autoPlay
                      loop
                      playsInline
                      onError={() => markMediaBroken(selectedItem.id)}
                      className="block w-auto h-auto max-w-full max-h-[68dvh] md:max-h-[88dvh] object-contain"
                    />
                  );
                }
                return (
                  <img
                    src={selectedImgSrc}
                    alt={selectedItem.prompt || '이미지'}
                    onClick={() => setZoomLightboxOpen(true)}
                    title="탭하여 전체 화면 확대"
                    onError={() => markMediaBroken(selectedItem.id)}
                    className="block w-auto h-auto max-w-full max-h-[68dvh] md:max-h-[88dvh] object-contain cursor-zoom-in"
                  />
                );
              })()}
              {selectedIndex > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedId(filteredItems[selectedIndex - 1].id)}
                  className="kora-glass-dark kora-press absolute left-2.5 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full text-white flex items-center justify-center"
                  aria-label="이전 이미지"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}
              {selectedIndex < filteredItems.length - 1 && (
                <button
                  type="button"
                  onClick={() => setSelectedId(filteredItems[selectedIndex + 1].id)}
                  className="kora-glass-dark kora-press absolute right-2.5 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full text-white flex items-center justify-center"
                  aria-label="다음 이미지"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>

            {/* Detail & Actions Pane */}
            <div className="kora-glass-bar w-full md:w-80 shrink-0 md:min-h-0 flex flex-col border-t md:border-t-0 md:border-l border-slate-200/60 dark:border-white/[0.08]">
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200/60 dark:border-white/[0.08] overflow-hidden">
                <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                  {(() => {
                    const selectedMeta =
                      SOURCE_META[getGallerySourceCategory(selectedItem)] || SOURCE_META.webui;
                    return (
                      <span
                        className={`inline-flex items-center shrink-0 whitespace-nowrap text-[12px] leading-tight font-semibold px-2 py-0.5 rounded-md border ${selectedMeta.badgeClass}`}
                      >
                        {selectedMeta.label}
                      </span>
                    );
                  })()}
                  {selectedItem.width > 0 && selectedItem.height > 0 && (
                    <span className="inline-flex items-center min-w-0 truncate whitespace-nowrap text-[12px] leading-tight font-mono font-medium px-2 py-0.5 rounded-md border border-slate-300/70 dark:border-white/[0.12] bg-slate-900/[0.05] dark:bg-white/[0.07] text-slate-700 dark:text-slate-200 tabular-nums">
                      {selectedItem.width}×{selectedItem.height}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    data-testid="gallery-detail-favorite-btn"
                    onClick={() => handleToggleFavorite(selectedItem.id)}
                    aria-label={favoriteIds.has(selectedItem.id) ? '즐겨찾기 해제' : '즐겨찾기 추가'}
                    className={`w-10 h-10 min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center transition-colors ${
                      favoriteIds.has(selectedItem.id)
                        ? 'bg-rose-500/15 text-rose-500'
                        : 'hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] text-[var(--kora-text-secondary)]'
                    }`}
                  >
                    <Heart
                      className={`w-4 h-4 ${favoriteIds.has(selectedItem.id) ? 'fill-current' : ''}`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-xl hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] flex items-center justify-center text-[var(--kora-text-secondary)]"
                    aria-label="닫기"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 md:overflow-y-auto p-4 space-y-3.5 text-xs">
                {/* Prompt / File Name */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold text-slate-500 dark:text-slate-400">
                      정보
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyPrompt(selectedRemixMeta.prompt || selectedItem.prompt)
                      }
                      className="text-[12px] font-semibold text-[var(--kora-accent-text)] flex items-center justify-center gap-1 whitespace-nowrap"
                    >
                      {copiedPrompt ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedPrompt ? '복사됨' : '복사'}
                    </button>
                  </div>
                  <p className="kora-selectable select-text text-slate-800 dark:text-slate-100 bg-slate-900/[0.04] dark:bg-white/[0.05] rounded-xl p-2.5 break-words leading-relaxed max-h-28 overflow-y-auto overscroll-y-auto">
                    {selectedRemixMeta.prompt ||
                      selectedItem.prompt ||
                      selectedItem.fileName ||
                      '설명 없음'}
                  </p>
                  {selectedRemixMeta.negativePrompt && (
                    <div className="space-y-0.5">
                      <span className="text-[12px] font-semibold text-slate-400 dark:text-slate-500">
                        부정 프롬프트
                      </span>
                      <p className="kora-selectable select-text text-[12px] text-slate-600 dark:text-slate-300 bg-slate-900/[0.03] dark:bg-white/[0.03] rounded-xl px-2.5 py-1.5 break-words leading-relaxed max-h-20 overflow-y-auto overscroll-y-auto">
                        {selectedRemixMeta.negativePrompt}
                      </p>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1.5 pt-1 text-[12px] text-slate-700 dark:text-slate-300">
                    {(selectedItemResolvedMeta?.checkpoint || selectedItem.model) && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-900/[0.05] dark:bg-white/[0.06]">
                        {selectedItemResolvedMeta?.checkpoint || selectedItem.model}
                      </span>
                    )}
                    {selectedItemResolvedMeta?.loras?.map((lora) => (
                      <span
                        key={lora}
                        className="px-2 py-0.5 rounded-md bg-violet-500/12 text-violet-700 dark:text-violet-200 border border-violet-500/25"
                      >
                        LoRA: {lora}
                      </span>
                    ))}
                    {selectedItemResolvedMeta?.standardRatio && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 dark:text-emerald-200 border border-emerald-500/25 tabular-nums">
                        {selectedItemResolvedMeta.standardRatio}
                      </span>
                    )}
                    {selectedItem.backend &&
                      getGallerySourceCategory(selectedItem) !== 'import' && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-900/[0.05] dark:bg-white/[0.06]">
                          {BACKEND_LABEL_MAP[selectedItem.backend] || selectedItem.backend}
                        </span>
                      )}
                    {selectedRemixMeta.seed !== undefined && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-900/[0.05] dark:bg-white/[0.06] font-mono">
                        Seed: {selectedRemixMeta.seed}
                      </span>
                    )}
                    {selectedItem.createdAt && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-900/[0.05] dark:bg-white/[0.06]">
                        {Number.isNaN(Date.parse(selectedItem.createdAt))
                          ? selectedItem.createdAt
                          : new Date(selectedItem.createdAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>

                {/* One-Click Remix */}
                {!isVideoGalleryItem(selectedItem) && (
                  <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.08] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-slate-500 dark:text-slate-400">
                        원클릭 리믹스
                      </span>
                      <span className="text-[12px] font-semibold px-2 py-0.5 rounded-md bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] border border-[var(--kora-accent-border)] truncate max-w-[140px]">
                        {activeBackendLabel}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        data-testid="gallery-open-variation-remix-btn"
                        disabled={!selectedRemixMeta.hasPrompt && !remixing}
                        onClick={() => handleOpenRemixModal('variation')}
                        className="kora-btn-primary w-full min-h-[42px] px-3 rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-45 disabled:pointer-events-none transition-colors"
                      >
                        <Shuffle className="w-3.5 h-3.5 shrink-0" />
                        <span>변형 생성</span>
                      </button>

                      <button
                        type="button"
                        data-testid="gallery-open-edit-remix-btn"
                        disabled={!selectedRemixMeta.hasPrompt && !remixing}
                        onClick={() => handleOpenRemixModal('edit')}
                        className="w-full min-h-[42px] px-3 rounded-xl kora-btn-glass text-[13px] text-[var(--kora-text)] font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-45 disabled:pointer-events-none"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                        <span>수정 재생성</span>
                      </button>
                    </div>

                    {!selectedRemixMeta.hasPrompt && (
                      <p className="text-[12px] text-slate-500 dark:text-slate-400 bg-slate-900/[0.03] dark:bg-white/[0.04] rounded-xl px-2.5 py-2 leading-snug">
                        프롬프트 메타데이터가 없는 이미지라 리믹스를 사용할 수 없습니다.
                      </p>
                    )}

                    <div className="pt-1 space-y-1.5">
                      <MlKitImageDescribeButton
                        imageDataUrl={selectedItem.dataUrl || resolveGalleryPosterUrl(selectedItem)}
                        imageUri={selectedItem.mediaUri || selectedItem.nativePath}
                        settings={settings}
                        compact
                        label="온디바이스 이미지 묘사 추출"
                        onDescribed={(desc) => {
                          setMlKitDescriptions((prev) => ({
                            ...prev,
                            [selectedItem.id]: desc,
                          }));
                        }}
                        onNotice={(m) => setStatusToast(m)}
                      />
                      {mlKitDescriptions[selectedItem.id] && (
                        <div className="rounded-xl border border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] p-2.5 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12px] font-bold text-[var(--kora-accent-text)]">
                              ML Kit 이미지 묘사
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyPrompt(mlKitDescriptions[selectedItem.id])
                              }
                              className="text-[12px] font-semibold text-[var(--kora-accent-text)] hover:underline whitespace-nowrap"
                            >
                              복사
                            </button>
                          </div>
                          <p className="text-[12px] text-[var(--kora-text)] leading-relaxed">
                            {mlKitDescriptions[selectedItem.id]}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenRemixModal('edit', mlKitDescriptions[selectedItem.id])
                              }
                              className="min-h-[42px] px-3 rounded-xl kora-btn-tonal text-[12px] font-semibold whitespace-nowrap"
                            >
                              리믹스 프롬프트로 사용
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {remixing && (
                      <div className="rounded-xl border border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] p-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0 text-[12px] font-semibold text-[var(--kora-accent-text)]">
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            <span className="truncate">{remixStatus || '생성 중'}</span>
                          </div>
                          <button
                            type="button"
                            onClick={handleCancelRemix}
                            className="min-h-[42px] px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-500/35 text-[12px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                          >
                            <Square className="w-3 h-3 fill-current" />
                            <span>중단</span>
                          </button>
                        </div>
                        {typeof remixProgress?.percent === 'number' && (
                          <div className="w-full h-1.5 rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                            <div
                              className="h-full bg-[var(--kora-accent)] transition-[width] duration-200"
                              style={{
                                width: `${Math.min(100, Math.max(0, remixProgress.percent))}%`,
                              }}
                            />
                          </div>
                        )}
                        {remixProgress?.previewDataUrl && (
                          <div
                            className="w-full max-w-[320px] max-h-[360px] mx-auto rounded-xl overflow-hidden border border-[var(--kora-border-strong)] bg-[var(--kora-bg)] flex items-center justify-center"
                            style={{
                              aspectRatio: `${Math.max(256, remixTargetDims?.width || settings.imgWidth || 832)} / ${Math.max(256, remixTargetDims?.height || settings.imgHeight || 1216)}`,
                            }}
                          >
                            <img
                              src={remixProgress.previewDataUrl}
                              alt="생성 실시간 미리보기"
                              decoding="async"
                              className="w-full h-full object-contain"
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {remixError && (
                      <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 flex items-center justify-between gap-2 text-[12px] text-rose-700 dark:text-rose-300">
                        <span className="break-words">{remixError}</span>
                        <button
                          type="button"
                          onClick={() => setRemixError(null)}
                          className="shrink-0 min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center text-rose-600 dark:text-rose-300 hover:bg-rose-500/15"
                          aria-label="오류 닫기"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Apply as App Wallpaper */}
                {onSetWallpaper && !isVideoGalleryItem(selectedItem) && (
                  <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.08]">
                    <button
                      type="button"
                      onClick={async () => {
                        const full = await resolveFullGalleryItem(selectedItem);
                        onSetWallpaper(full.dataUrl);
                        showToast('앱 배경화면으로 설정했습니다.');
                      }}
                      className="w-full min-h-[42px] rounded-xl kora-btn-glass text-[var(--kora-text)] font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <Monitor className="w-3.5 h-3.5 text-[var(--kora-accent-text)]" />
                      <span>배경화면으로 설정</span>
                    </button>
                  </div>
                )}

                {/* Apply to Character */}
                {characters.length > 0 && !isVideoGalleryItem(selectedItem) && (
                  <div className="space-y-2 pt-2 border-t border-slate-200/60 dark:border-white/[0.08]">
                    <span className="text-[12px] font-semibold text-slate-500 dark:text-slate-400 block">
                      캐릭터에 적용
                    </span>
                    <select
                      value={targetCharId}
                      onChange={(e) => setTargetCharId(e.target.value)}
                      className="kora-input w-full min-h-[44px] px-3 rounded-xl text-xs text-[var(--kora-text)]"
                    >
                      {characters.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={assetNameInput}
                        onChange={(e) => setAssetNameInput(e.target.value)}
                        placeholder="에셋 이름 (예: smile)"
                        className="kora-input flex-1 min-w-0 min-h-[44px] px-3 rounded-xl text-xs text-[var(--kora-text)] placeholder:text-[var(--kora-text-muted)]"
                      />
                      <button
                        type="button"
                        onClick={() => handleApplyAsset(selectedItem)}
                        className="kora-btn-glass min-h-[40px] px-3 rounded-xl text-[var(--kora-text)] font-semibold shrink-0 whitespace-nowrap"
                      >
                        에셋 추가
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleApplyAvatar(selectedItem)}
                      className="w-full min-h-[40px] rounded-xl bg-[var(--kora-accent-soft)] hover:opacity-90 text-[var(--kora-accent-text)] border border-[var(--kora-accent-border)] font-semibold flex items-center justify-center gap-1.5 transition-opacity"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      프로필 이미지로 적용
                    </button>
                  </div>
                )}

                {onImportCharacterCard && selectedHasCharCardChunk && (
                  <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.08]">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const blob = await fetch((await resolveFullGalleryItem(selectedItem)).dataUrl).then((r) => r.blob());
                          const file = new File(
                            [blob],
                            selectedItem.fileName || 'card.png',
                            { type: 'image/png' }
                          );
                          const card = await parseCharacterFile(file);
                          onImportCharacterCard(card);
                          setSelectedId(null);
                          showToast(`"${card.name}" 캐릭터 카드를 가져왔습니다.`);
                        } catch {
                          showToast('이 PNG에서 캐릭터 카드(ccv3/chara) 데이터를 파싱하지 못했습니다.');
                        }
                      }}
                      className="w-full min-h-[40px] rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/35 font-semibold flex items-center justify-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      PNG 캐릭터 카드로 가져오기
                    </button>
                  </div>
                )}
              </div>

              {/* Footer Buttons */}
              <div className="p-3 border-t border-slate-200/60 dark:border-white/[0.08] flex items-center gap-2">
                <button
                  type="button"
                  disabled={detailDownloadState === 'saving'}
                  onClick={() => void handleDownload(selectedItem)}
                  className={`flex-1 min-h-[40px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                    detailDownloadState === 'done'
                      ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                      : detailDownloadState === 'saving'
                        ? 'kora-btn-primary opacity-75 cursor-not-allowed'
                        : 'kora-btn-primary'
                  }`}
                >
                  {detailDownloadState === 'saving' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      저장 중...
                    </>
                  ) : detailDownloadState === 'done' ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      저장 완료
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      다운로드
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(selectedItem.id)}
                  className="min-h-[40px] px-3.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  삭제
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      <GalleryRemixModal
        open={remixModalMode !== null}
        mode={remixModalMode || lastRemixModeRef.current}
        activeEnvironmentLabel={activeBackendLabel}
        isServerImage={isServerImageMode}
        sourceWidth={remixSourceItem?.width ?? selectedItem?.width}
        sourceHeight={remixSourceItem?.height ?? selectedItem?.height}
        fallbackWidth={settings.imgWidth || 1024}
        fallbackHeight={settings.imgHeight || 1024}
        sourceSeed={remixSourceSeed}
        modelOptions={remixModelOptions}
        selectedModelId={remixSelectedModelId || defaultRemixModelId}
        onSelectModelId={setRemixSelectedModelId}
        loadingModels={remixLoadingModels}
        onRefreshModels={isServerImageMode ? () => void loadRemixServerModels(true) : undefined}
        modelPreviewMeta={remixModelPreviewMeta}
        aspectRatio={remixAspectRatio}
        onSelectAspectRatio={setRemixAspectRatio}
        widthDraft={remixWidthDraft}
        heightDraft={remixHeightDraft}
        onChangeWidthDraft={setRemixWidthDraft}
        onChangeHeightDraft={setRemixHeightDraft}
        positiveDraft={remixPositiveDraft}
        negativeDraft={remixNegativeDraft}
        seedDraft={remixSeedDraft}
        onChangePositiveDraft={setRemixPositiveDraft}
        onChangeNegativeDraft={setRemixNegativeDraft}
        onChangeSeedDraft={setRemixSeedDraft}
        remixing={remixing}
        remixStatus={remixStatus}
        remixProgress={remixProgress}
        remixTargetDims={remixTargetDims}
        remixError={remixError}
        completedResult={remixCompletedResult}
        onDismissError={() => setRemixError(null)}
        onClose={handleCloseRemixModal}
        onCancel={handleCancelRemix}
        onSubmit={handleSubmitRemixModal}
      />

      <FullscreenImageZoomOverlay
        open={Boolean(zoomLightboxOpen && selectedItem && !isVideoGalleryItem(selectedItem))}
        src={selectedItem ? selectedItem.dataUrl || resolveGalleryPosterUrl(selectedItem) : ''}
        alt={selectedItem?.prompt || '이미지'}
        onClose={() => setZoomLightboxOpen(false)}
      />
    </div>
  );
};
