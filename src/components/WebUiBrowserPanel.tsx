import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Images,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  Play,
  RefreshCw,
  Search,
  Smartphone,
  Trash2,
} from 'lucide-react';
import type { EngineSettings, GeneratedImageItem } from '../types/studio';
import { SkeletonPill } from './MotionPrimitives';
import {
  exportActiveKoreanTagCsv,
  loadActiveKoreanTagDictionaryAsync,
  searchKoreanTags,
} from '../data/koreanTagCsv';
import {
  TagDictionarySelector,
  TagSuggestionItem,
  useKoreanTagDictionary,
} from './TagAutocompletePanel';
import { isSafeHttpUrl, normalizeUrl } from '../utils/localBackends';
import { isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';
import {
  idbGetMany,
  PERSIST_KEYS,
  schedulePersistedWrite,
} from '../utils/studioPersistenceIdb';

import {
  isVideoGalleryItem,
  loadGalleryImagesFromIdb,
  resolveGalleryPosterUrl,
  resolveGalleryVideoUrl,
  syncUnifiedGalleryFromNative,
} from '../utils/imageGalleryIdb';

interface WebUiBrowserPanelProps {
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenGallery: () => void;
}

type EndpointPreset = 'comfyui' | 'forge' | 'custom';

interface SavedBookmark {
  id: string;
  label: string;
  url: string;
}

const BOOKMARKS_KEY = 'kora_webui_bookmarks_v1';

function isAllowedWebUiIframeUrl(rawUrl: string): boolean {
  const norm = normalizeUrl(rawUrl);
  if (!norm || !isSafeHttpUrl(norm)) return false;
  try {
    if (typeof window !== 'undefined' && new URL(norm).origin === window.location.origin) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function loadBookmarks(): SavedBookmark[] {
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((b) => {
        const safeUrl = typeof b?.url === 'string' ? normalizeUrl(b.url) : '';
        return safeUrl && isAllowedWebUiIframeUrl(safeUrl)
          ? {
              id: String(b.id || `bm-${Date.now()}`),
              label: String(b.label || safeUrl),
              url: safeUrl,
            }
          : null;
      })
      .filter((b): b is SavedBookmark => Boolean(b));
  } catch {
    return [];
  }
}

export const WebUiBrowserPanel: React.FC<WebUiBrowserPanelProps> = ({
  settings,
  onUpdateSettings,
  onOpenGallery,
}) => {
  const isNative = isNativeAndroidApp();
  const [gallery, setGallery] = useState<GeneratedImageItem[]>([]);
  const initialPreset: EndpointPreset =
    settings.imageBackend === 'forge'
      ? 'forge'
      : settings.imageBackend === 'custom_api' && settings.customImageApiUrl.trim()
        ? 'custom'
        : 'comfyui';

  const [preset, setPreset] = useState<EndpointPreset>(initialPreset);
  const [urlInput, setUrlInput] = useState<string>(() => {
    if (initialPreset === 'forge') return settings.forgeBaseUrl || 'http://127.0.0.1:7860';
    if (initialPreset === 'custom') return settings.customImageApiUrl || '';
    return settings.comfyBaseUrl || 'http://127.0.0.1:8188';
  });
  const [activeUrl, setActiveUrl] = useState<string>(() =>
    normalizeUrl(
      initialPreset === 'forge'
        ? settings.forgeBaseUrl || 'http://127.0.0.1:7860'
        : initialPreset === 'custom'
          ? settings.customImageApiUrl || ''
          : settings.comfyBaseUrl || 'http://127.0.0.1:8188'
    )
  );
  const [iframeKey, setIframeKey] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [desktopMode, setDesktopMode] = useState(true);
  const [autoDownloadGallery, setAutoDownloadGallery] = useState(true);
  const [bookmarks, setBookmarks] = useState<SavedBookmark[]>(() => loadBookmarks());
  const [prefsHydrated, setPrefsHydrated] = useState(false);
  const [syncingGallery, setSyncingGallery] = useState(false);
  const [brokenThumbIds, setBrokenThumbIds] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Quick Korean CSV tag helper so user can search Korean tags and copy into ComfyUI / Forge WebUI
  const [showTagHelper, setShowTagHelper] = useState(false);
  const [tagQuery, setTagQuery] = useState('');
  const deferredTagQuery = useDeferredValue(tagQuery);
  const [tagDraft, setTagDraft] = useState('');
  const [copiedTagBar, setCopiedTagBar] = useState(false);
  const {
    entries: tagEntries,
    meta: tagDictMeta,
    presetId: tagDictPresetId,
    loading: tagDictLoading,
    hasCustomCsv: tagDictHasCustomCsv,
    switchPreset: switchTagDictPreset,
  } = useKoreanTagDictionary(showTagHelper);

  useEffect(() => {
    let active = true;
    void idbGetMany([PERSIST_KEYS.WEBUI_BOOKMARKS, PERSIST_KEYS.WEBUI_PREFS]).then(
      (stored) => {
        if (!active) return;
        const savedBm = stored[PERSIST_KEYS.WEBUI_BOOKMARKS];
        if (Array.isArray(savedBm) && savedBm.length > 0) {
          const safeBookmarks = (savedBm as SavedBookmark[])
            .map((b) => {
              const safeUrl = typeof b?.url === 'string' ? normalizeUrl(b.url) : '';
              return safeUrl && isAllowedWebUiIframeUrl(safeUrl)
                ? { ...b, url: safeUrl }
                : null;
            })
            .filter((b): b is SavedBookmark => Boolean(b));
          if (safeBookmarks.length > 0) setBookmarks(safeBookmarks);
        }
        const savedPrefs = stored[PERSIST_KEYS.WEBUI_PREFS] as
          | { desktopMode?: boolean; autoDownloadGallery?: boolean }
          | undefined;
        if (savedPrefs) {
          if (typeof savedPrefs.desktopMode === 'boolean') {
            setDesktopMode(savedPrefs.desktopMode);
          }
          if (typeof savedPrefs.autoDownloadGallery === 'boolean') {
            setAutoDownloadGallery(savedPrefs.autoDownloadGallery);
          }
        }
        setPrefsHydrated(true);
      }
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!prefsHydrated) return;
    schedulePersistedWrite(PERSIST_KEYS.WEBUI_PREFS, {
      desktopMode,
      autoDownloadGallery,
    });
  }, [desktopMode, autoDownloadGallery, prefsHydrated]);

  const tagMatches = useMemo(() => {
    if (!deferredTagQuery.trim()) return [];
    return searchKoreanTags(tagEntries, deferredTagQuery, 12);
  }, [tagEntries, deferredTagQuery]);

  const recentGallery = useMemo(() => gallery.slice(0, 8), [gallery]);

  useEffect(() => {
    let active = true;
    const sync = async () => {
      try {
        const stored = await loadGalleryImagesFromIdb();
        if (!active) return;
        setGallery(stored);
        if (isNative) {
          const res = await syncUnifiedGalleryFromNative(stored);
          if (active) setGallery(res.items);
        }
      } catch {
        // Ignore sync errors gracefully
      }
    };
    void sync();
    const onGalleryUpdated = () => {
      void loadGalleryImagesFromIdb()
        .then((latest) => {
          if (active) setGallery(latest);
        })
        .catch(() => undefined);
    };
    window.addEventListener('kora:gallery-updated', onGalleryUpdated);
    if (!isNative) {
      return () => {
        active = false;
        window.removeEventListener('kora:gallery-updated', onGalleryUpdated);
      };
    }
    const onFocus = () => void sync();
    window.addEventListener('focus', onFocus);
    window.addEventListener('kora:native-resume', onFocus);
    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('kora:native-resume', onFocus);
      window.removeEventListener('kora:gallery-updated', onGalleryUpdated);
    };
  }, [isNative]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const saveBookmarksList = (next: SavedBookmark[]) => {
    setBookmarks(next);
    schedulePersistedWrite(PERSIST_KEYS.WEBUI_BOOKMARKS, next);
    try {
      localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next));
    } catch {
      // IndexedDB holds the unlimited primary copy
    }
  };

  const handleAddBookmark = () => {
    const normalized = normalizeUrl(urlInput);
    if (!normalized || !isAllowedWebUiIframeUrl(normalized)) {
      setErrorMsg('http:// 또는 https:// 형식의 올바른 외부 WebUI 주소를 입력해 주세요.');
      return;
    }
    if (bookmarks.some((b) => b.url === normalized)) {
      setNotice('이미 북마크에 등록된 주소입니다.');
      return;
    }
    const host = normalized.replace(/^https?:\/\//, '').split('/')[0] || normalized;
    const next: SavedBookmark = {
      id: `bm-${Date.now()}`,
      label: host,
      url: normalized,
    };
    saveBookmarksList([next, ...bookmarks]);
    setNotice(`AI 엔드포인트 북마크 저장됨: ${host}`);
  };

  const handleRemoveBookmark = (id: string) => {
    saveBookmarksList(bookmarks.filter((b) => b.id !== id));
  };

  const handleSelectPreset = (next: EndpointPreset) => {
    setPreset(next);
    setErrorMsg(null);
    const target =
      next === 'comfyui'
        ? settings.comfyBaseUrl || 'http://127.0.0.1:8188'
        : next === 'forge'
          ? settings.forgeBaseUrl || 'http://127.0.0.1:7860'
          : settings.customImageApiUrl || 'http://192.168.0.10:8188';
    setUrlInput(target);
    const normalized = normalizeUrl(target);
    setActiveUrl(isAllowedWebUiIframeUrl(normalized) ? normalized : '');
    setIframeKey((k) => k + 1);
  };

  const handleNavigate = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMsg(null);
    const normalized = normalizeUrl(urlInput);
    if (!normalized || !isAllowedWebUiIframeUrl(normalized)) {
      setErrorMsg('http:// 또는 https:// 형식의 올바른 ComfyUI 또는 Forge Neo 주소를 입력해 주세요.');
      return;
    }
    setUrlInput(normalized);
    setActiveUrl(normalized);
    setIframeKey((k) => k + 1);

    if (preset === 'comfyui') {
      onUpdateSettings({ comfyBaseUrl: normalized });
    } else if (preset === 'forge') {
      onUpdateSettings({ forgeBaseUrl: normalized });
    } else if (preset === 'custom') {
      onUpdateSettings({ customImageApiUrl: normalized });
    }
  };

  const handleOpenNativeBrowser = async () => {
    setErrorMsg(null);
    const normalized = normalizeUrl(urlInput || activeUrl);
    if (!normalized || !isAllowedWebUiIframeUrl(normalized)) {
      setErrorMsg('http:// 또는 https:// 형식의 올바른 엔드포인트 주소를 입력해 주세요.');
      return;
    }
    if (preset === 'comfyui') onUpdateSettings({ comfyBaseUrl: normalized });
    else if (preset === 'forge') onUpdateSettings({ forgeBaseUrl: normalized });
    else if (preset === 'custom') onUpdateSettings({ customImageApiUrl: normalized });

    if (!isNative) {
      setActiveUrl(normalized);
      setIframeKey((k) => k + 1);
      setFullscreen(true);
      setNotice('웹 미리보기에서는 앱 화면 전체보기로 열었습니다.');
      return;
    }

    try {
      const entriesForBrowser =
        tagEntries.length > 0
          ? tagEntries
          : (await loadActiveKoreanTagDictionaryAsync()).entries;
      const csvText = exportActiveKoreanTagCsv(entriesForBrowser, 10000);
      await KoraOnDevice.openWebUiBrowser({
        url: normalized,
        title:
          preset === 'comfyui'
            ? 'ComfyUI WebUI'
            : preset === 'forge'
              ? 'Forge Neo WebUI'
              : 'AI 엔드포인트 WebUI',
        desktopMode,
        autoCapture: autoDownloadGallery,
        comfyUrl:
          preset === 'comfyui'
            ? normalized
            : normalizeUrl(settings.comfyBaseUrl || 'http://127.0.0.1:8188'),
        forgeUrl:
          preset === 'forge'
            ? normalized
            : normalizeUrl(settings.forgeBaseUrl || 'http://127.0.0.1:7860'),
        customUrl: normalizeUrl(
          preset === 'custom' ? normalized : settings.customImageApiUrl || ''
        ),
        koreanCsv: csvText,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '앱 내 AI 전용 브라우저를 열 수 없습니다.'
      );
    }
  };

  const handleManualSyncGallery = async () => {
    setSyncingGallery(true);
    try {
      const res = await syncUnifiedGalleryFromNative(gallery);
      setGallery(res.items);
      setNotice(
        res.addedCount > 0
          ? `새 이미지 ${res.addedCount}장을 통합 갤러리에 저장했습니다.`
          : '최신 상태입니다.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '갤러리 동기화에 실패했습니다.');
    } finally {
      setSyncingGallery(false);
    }
  };

  const handleAppendTag = (tag: string) => {
    setTagDraft((prev) => {
      const clean = prev.trim();
      if (!clean) return tag;
      return clean.endsWith(',') ? `${clean} ${tag}` : `${clean}, ${tag}`;
    });
    setTagQuery('');
  };

  const handleCopyTagDraft = async () => {
    const text = tagDraft.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTagBar(true);
      window.setTimeout(() => setCopiedTagBar(false), 1800);
    } catch {
      setNotice('클립보드 복사에 실패했습니다. 텍스트를 길게 눌러 복사해 주세요.');
    }
  };

  return (
    <div
      className={
        fullscreen
          ? 'kora-studio-canvas fixed inset-0 z-50 flex flex-col pt-[max(0.5rem,var(--safe-top))] pb-[max(0.5rem,var(--safe-bottom))] px-2 sm:px-3 gap-2.5'
          : 'kora-studio-canvas w-full flex-1 min-w-0 min-h-0 overflow-y-auto overscroll-contain'
      }
    >
      <div
        className={
          fullscreen
            ? 'flex-1 flex flex-col min-h-0 gap-2.5'
            : 'max-w-6xl xl:max-w-[1320px] w-full mx-auto px-3 sm:px-6 lg:px-8 py-3 pb-[max(1.5rem,var(--safe-bottom))] space-y-3'
        }
      >
      {/* AI-Specialized Browser Control Card */}
      <section className="kora-surface rounded-2xl p-3.5 space-y-3">
        {/* Preset + AI Mode Toggles */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
          <div className="grid grid-cols-3 lg:inline-grid items-center gap-1.5 w-full lg:w-auto">
            {(
              [
                { id: 'comfyui', label: 'ComfyUI' },
                { id: 'forge', label: 'Forge Neo' },
                { id: 'custom', label: '커스텀 주소' },
              ] as const
            ).map((p) => {
              const selected = preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPreset(p.id)}
                  className={`min-h-[38px] min-w-0 overflow-hidden px-3 rounded-xl text-xs font-semibold flex items-center justify-center whitespace-nowrap ${
                    selected
                      ? 'kora-btn-primary'
                      : 'kora-btn-glass text-slate-600 dark:text-slate-200'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-[1fr_1fr_1fr_auto] lg:flex items-center gap-1.5 w-full lg:w-auto">
            <button
              type="button"
              onClick={() => setAutoDownloadGallery((v) => !v)}
              className={`min-h-[38px] px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                autoDownloadGallery
                  ? 'border-emerald-500/50 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                  : 'kora-btn-glass text-slate-500 dark:text-slate-400'
              }`}
              title="생성 이미지를 통합 갤러리로 자동 저장"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              {autoDownloadGallery ? '자동저장 ON' : '자동저장 OFF'}
            </button>

            <button
              type="button"
              onClick={() => setShowTagHelper((v) => !v)}
              className={`min-h-[38px] px-2.5 rounded-xl border text-xs font-medium flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                showTagHelper
                  ? 'border-[#3B9EFF]/60 bg-[#3B9EFF]/14 text-[#1A7FE8] dark:text-[#7CC4FF]'
                  : 'kora-btn-glass text-slate-600 dark:text-slate-300'
              }`}
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              한국어 태그
            </button>

            <button
              type="button"
              onClick={() => setDesktopMode((v) => !v)}
              className="kora-btn-glass min-h-[38px] px-2.5 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1 whitespace-nowrap"
              title="네이티브 AI 브라우저 PC/모바일 화면 비율 전환"
            >
              {desktopMode ? (
                <Monitor className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
              ) : (
                <Smartphone className="w-3.5 h-3.5 text-[#3B9EFF] shrink-0" />
              )}
              {desktopMode ? 'PC 화면' : '모바일'}
            </button>

            <button
              type="button"
              onClick={() => setFullscreen((v) => !v)}
              className="kora-btn-glass min-h-[38px] min-w-[38px] rounded-xl text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0"
              aria-label={fullscreen ? '전체화면 종료' : '전체화면'}
            >
              {fullscreen ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {/* Address Bar + Bookmark + Native AI Browser CTA */}
        <form onSubmit={handleNavigate} className="flex flex-col sm:flex-row gap-2">
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Globe className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                inputMode="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="192.168.0.10:8188 또는 도메인 (http/https 생략 가능)"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="kora-input w-full h-11 pl-8 pr-3 rounded-xl text-xs sm:text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="kora-btn-glass h-11 px-3.5 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0"
            >
              접속
            </button>
            <button
              type="button"
              onClick={handleAddBookmark}
              className="kora-btn-glass h-11 w-11 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#3B9EFF] flex items-center justify-center shrink-0"
              aria-label="현재 주소 북마크 저장"
              title="현재 주소 북마크 저장"
            >
              <BookmarkPlus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setIframeKey((k) => k + 1)}
              className="kora-btn-glass h-11 w-11 rounded-xl text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0"
              aria-label="새로고침"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleOpenNativeBrowser()}
            className="kora-btn-primary h-11 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            전용 브라우저 열기
          </button>
        </form>

        {/* Saved Endpoint Bookmarks */}
        {bookmarks.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {bookmarks.map((bm) => (
              <div
                key={bm.id}
                className="kora-glass-tile flex items-center rounded-xl overflow-hidden shrink-0"
              >
                <button
                  type="button"
                  onClick={() => {
                    const safeUrl = normalizeUrl(bm.url);
                    if (!safeUrl || !isAllowedWebUiIframeUrl(safeUrl)) {
                      setErrorMsg('허용되지 않는 북마크 URL입니다.');
                      return;
                    }
                    setErrorMsg(null);
                    setUrlInput(safeUrl);
                    setActiveUrl(safeUrl);
                    setIframeKey((k) => k + 1);
                  }}
                  className="px-2.5 py-1.5 text-[12px] font-mono text-slate-700 dark:text-slate-200 hover:text-[#3B9EFF]"
                >
                  {bm.label}
                </button>
                <button
                  type="button"
                  onClick={() => handleRemoveBookmark(bm.id)}
                  className="px-1.5 py-1.5 text-slate-400 hover:text-rose-500"
                  aria-label="북마크 삭제"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Optional Quick Korean CSV Tag Copy Bar */}
        {showTagHelper && (
          <div className="pt-2.5 border-t border-white/40 dark:border-white/[0.08] space-y-2">
            <TagDictionarySelector
              presetId={tagDictPresetId}
              onChange={switchTagDictPreset}
              loading={tagDictLoading}
              count={tagDictMeta.count}
              hasCustomCsv={tagDictHasCustomCsv}
              compact
            />
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={tagQuery}
                onChange={(e) => setTagQuery(e.target.value)}
                placeholder="한글 키워드·부연설명 또는 영문 태그 검색 (예: 긴머리, 감상자, 교복)..."
                className="kora-input flex-1 min-w-0 h-10 px-3 rounded-xl text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
              />
              <button
                type="button"
                disabled={!tagDraft.trim()}
                onClick={() => void handleCopyTagDraft()}
                className="h-10 px-3 rounded-xl border border-[#3B9EFF]/45 bg-[#3B9EFF]/12 text-[#1A7FE8] dark:text-[#7CC4FF] text-xs font-semibold flex items-center justify-center gap-1 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                {copiedTagBar ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedTagBar ? '복사됨' : '조합 복사'}
              </button>
            </div>
            {tagDictLoading && tagQuery.trim() && tagMatches.length === 0 ? (
              <div role="status" aria-label="태그 사전 불러오는 중" className="py-2 flex flex-wrap gap-1.5">
                <SkeletonPill className="h-7 w-20" />
                <SkeletonPill className="h-7 w-24" />
                <SkeletonPill className="h-7 w-16" />
                <SkeletonPill className="h-7 w-28" />
              </div>
            ) : (
              tagMatches.length > 0 && (
                <div className="max-h-60 overflow-y-auto space-y-1.5 pr-0.5">
                  {tagMatches.map((entry) => (
                    <TagSuggestionItem
                      key={entry.rawTag || entry.tag}
                      entry={entry}
                      dense
                      onSelect={(selected) => handleAppendTag(selected.tag)}
                    />
                  ))}
                </div>
              )
            )}
            {tagDraft && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  className="kora-input flex-1 min-w-0 h-9 px-2.5 rounded-xl text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setTagDraft('')}
                  className="text-xs text-slate-400 hover:text-rose-500 px-2 whitespace-nowrap shrink-0"
                >
                  지우기
                </button>
              </div>
            )}
          </div>
        )}

        {notice && <p className="text-xs text-emerald-600 dark:text-emerald-400">{notice}</p>}
        {errorMsg && <p className="text-xs text-rose-600 dark:text-rose-400">{errorMsg}</p>}
      </section>

      {/* Recent Unified Gallery Strip */}
      {!fullscreen && (
        <section className="kora-surface rounded-2xl p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onOpenGallery}
              className="flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:text-[#3B9EFF]"
            >
              <Images className="w-4 h-4 text-[#3B9EFF]" />
              <span>통합 갤러리 ({gallery.length}장)</span>
            </button>
            <div className="flex items-center gap-1.5">
              {isNative && (
                <button
                  type="button"
                  disabled={syncingGallery}
                  onClick={() => void handleManualSyncGallery()}
                  className="kora-btn-glass min-h-[30px] px-2.5 rounded-xl text-[12px] font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3 h-3 text-[#3B9EFF] ${syncingGallery ? 'animate-spin' : ''}`} />
                  동기화
                </button>
              )}
              <button
                type="button"
                onClick={onOpenGallery}
                className="kora-btn-glass min-h-[30px] px-2.5 rounded-xl text-[12px] font-semibold text-[#3B9EFF] whitespace-nowrap shrink-0"
              >
                전체 보기
              </button>
            </div>
          </div>
          {recentGallery.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              {recentGallery.map((item) => {
                const isVideo = isVideoGalleryItem(item);
                const poster = resolveGalleryPosterUrl(item);
                const videoSrc = isVideo && !poster ? resolveGalleryVideoUrl(item) : '';
                const imgSrc = poster || item.dataUrl || '';
                const isBroken = brokenThumbIds.has(item.id) || (isVideo && !poster ? !videoSrc : !imgSrc);
                const markBroken = () =>
                  setBrokenThumbIds((prev) => {
                    if (prev.has(item.id)) return prev;
                    const next = new Set(prev);
                    next.add(item.id);
                    return next;
                  });
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={onOpenGallery}
                    className="kora-glass-tile relative h-14 min-w-[44px] max-w-[96px] bg-black/30 flex items-center justify-center rounded-xl overflow-hidden hover:border-[#3B9EFF] shrink-0"
                    title={`${item.model || 'WebUI'} · ${item.width || 0}×${item.height || 0}`}
                  >
                    {isBroken ? (
                      <div className="w-14 h-full flex items-center justify-center bg-slate-900/50 text-slate-400">
                        <Images className="w-4 h-4 opacity-60" />
                      </div>
                    ) : isVideo && !poster ? (
                      <video
                        src={videoSrc}
                        muted
                        playsInline
                        preload="metadata"
                        onError={markBroken}
                        className="block h-full w-auto max-w-full object-contain"
                      />
                    ) : (
                      <img
                        src={imgSrc}
                        alt={item.prompt || '갤러리 이미지'}
                        onError={markBroken}
                        className="block h-full w-auto max-w-full object-contain"
                      />
                    )}
                    {isVideo && (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/25 pointer-events-none">
                        <span className="w-5 h-5 rounded-full bg-black/65 text-white flex items-center justify-center">
                          <Play className="w-2.5 h-2.5 fill-current ml-0.5" />
                        </span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Embedded Live Endpoint Viewport */}
      <section
        className={`kora-surface rounded-2xl overflow-hidden flex flex-col ${
          fullscreen ? 'flex-1 min-h-0' : 'h-[64dvh] min-h-[340px]'
        }`}
      >
        {activeUrl && isAllowedWebUiIframeUrl(activeUrl) ? (
          <>
            <iframe
              key={`${activeUrl}::${iframeKey}`}
              src={activeUrl}
              title="WebUI 브라우저"
              sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups"
              className="w-full flex-1 border-0 bg-[#0B0C0F]"
              allow="clipboard-read; clipboard-write; fullscreen"
            />
            <div className="kora-glass-bar px-3.5 py-2 border-t border-white/40 dark:border-white/[0.08] flex items-center justify-between gap-2 text-[12px] text-slate-500 dark:text-slate-400">
              <span className="truncate font-mono">{activeUrl}</span>
              <span className="shrink-0">앱 내부 보관함</span>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-2">
            <Globe className="w-8 h-8 text-slate-400" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              ComfyUI · Forge 주소를 입력해 접속하세요
            </p>
          </div>
        )}
      </section>
      </div>
    </div>
  );
};
