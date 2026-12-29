import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  FileUp,
  Heart,
  Home,
  Layers,
  LayoutGrid,
  MessageCircle,
  Palette,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  User,
  UserPlus,
  Volume2,
  X,
} from 'lucide-react';
import type { CharacterCard, EngineSettings, UserPersona } from '../types/studio';
import { loadSingleCharAssetsFromIdb } from '../utils/assetStore';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { parseCharacterFile } from '../utils/fileParsers';
import {
  computeCircularOffset,
  computeDeckCardDimensions,
  computeDeckCardStyle,
  computeIndicatorRailWindow,
  filterPersonaCharacters,
  normalizeCircularIndex,
  resolveCharacterExpressionCount,
  resolveCharacterIntro,
  resolveCharacterVoiceLabel,
  type PersonaQuickFilter,
} from '../utils/personaDeckMath';
import { getAvatarImageStyle } from './CharacterAvatar';
import { ProfileEditView } from './settings/ProfileEditView';

type PersonasViewMode = 'deck' | 'grid';

interface PersonasViewProps {
  characters: CharacterCard[];
  activeCharId: string;
  settings: EngineSettings;
  personas: UserPersona[];
  activePersonaId: string;
  onSelectPersona: (id: string) => void;
  onAddPersona: (persona: UserPersona) => void;
  onUpdatePersona: (persona: UserPersona) => void;
  onDeletePersona: (id: string) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onBack: () => void;
  onSelectCharacter: (charId: string) => void;
  onChatWithCharacter: (charId: string) => void;
  onOpenWorkshopAiConsult: () => void;
  onOpenWorkshop: () => void;
  active?: boolean;
  expressionCountsByChar?: Record<string, number>;
  assetStudioInstalled?: boolean;
  onAddCharacter?: (card: CharacterCard) => void;
  onDeleteCharacter?: (charId: string) => void;
  onEditCharacterInWorkshop?: (charId: string) => void;
  onOpenAssetStudio?: (charId: string) => void;
}

const USER_AVATAR_STORAGE_KEY = 'rona_user_profile_avatar_v1';
const VIEW_MODE_STORAGE_KEY = 'rona_personas_view_mode_v1';
const FAVORITES_STORAGE_KEY = 'rona_persona_favorites_v1';

function readStoredUserAvatar(): string {
  try {
    return localStorage.getItem(USER_AVATAR_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function readStoredViewMode(): PersonasViewMode {
  try {
    const raw = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    return raw === 'grid' ? 'grid' : 'deck';
  } catch {
    return 'deck';
  }
}

function readStoredFavoriteIds(): Set<string> {
  try {
    const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string' && v.length > 0));
  } catch {
    return new Set();
  }
}

function persistFavoriteIds(ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    /* ignore storage quota */
  }
}

function createBlankPersonaCard(): CharacterCard {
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

export const PersonasView: React.FC<PersonasViewProps> = ({
  characters,
  activeCharId,
  settings,
  personas,
  activePersonaId,
  onSelectPersona,
  onAddPersona,
  onUpdatePersona,
  onDeletePersona,
  onUpdateSettings,
  onBack,
  onSelectCharacter,
  onChatWithCharacter,
  onOpenWorkshopAiConsult,
  onOpenWorkshop,
  active = true,
  expressionCountsByChar,
  assetStudioInstalled = false,
  onAddCharacter,
  onDeleteCharacter,
  onEditCharacterInWorkshop,
  onOpenAssetStudio,
}) => {
  const [profileEditOpen, setProfileEditOpen] = useState(false);
  const [userAvatarUrl, setUserAvatarUrl] = useState<string>(readStoredUserAvatar);
  const [viewMode, setViewMode] = useState<PersonasViewMode>(readStoredViewMode);
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(readStoredFavoriteIds);

  const [focusedIndex, setFocusedIndex] = useState<number>(() => {
    const idx = characters.findIndex((c) => c.id === activeCharId);
    return idx >= 0 ? idx : 0;
  });
  const lastSyncedActiveCharIdRef = useRef<string>(activeCharId);
  const [dragOffset, setDragOffset] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const [actionSheetCharId, setActionSheetCharId] = useState<string | null>(null);
  const [confirmDeleteCharId, setConfirmDeleteCharId] = useState<string | null>(null);
  const [searchSheetOpen, setSearchSheetOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [quickFilter, setQuickFilter] = useState<PersonaQuickFilter>('all');
  const [addMenuOpen, setAddMenuOpen] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [highlightedCharId, setHighlightedCharId] = useState<string | null>(null);
  const [importingFile, setImportingFile] = useState<boolean>(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const fileImportInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const wheelAccumRef = useRef<number>(0);
  const wheelLastStepAtRef = useRef<number>(0);
  const prevOffsetsRef = useRef<Map<string, number>>(new Map());
  const suppressNextClickRef = useRef<boolean>(false);

  const dragStateRef = useRef<{
    pointerId: number | null;
    startX: number;
    startY: number;
    lastY: number;
    lastTime: number;
    velocityY: number;
    dragging: boolean;
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    lastY: 0,
    lastTime: 0,
    velocityY: 0,
    dragging: false,
  });

  const [stageSize, setStageSize] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 390,
    height: typeof window !== 'undefined' ? Math.max(480, window.innerHeight - 64) : 720,
  }));

  useOverlayBackHandler(profileEditOpen, () => setProfileEditOpen(false));
  useOverlayBackHandler(searchSheetOpen, () => setSearchSheetOpen(false));
  useOverlayBackHandler(Boolean(actionSheetCharId), () => {
    setActionSheetCharId(null);
    setConfirmDeleteCharId(null);
  });
  useOverlayBackHandler(addMenuOpen, () => setAddMenuOpen(false));

  const showToast = useCallback((message: string) => {
    setNotice(message);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!highlightedCharId) return;
    const timer = window.setTimeout(() => setHighlightedCharId(null), 1600);
    return () => window.clearTimeout(timer);
  }, [highlightedCharId]);

  useEffect(() => {
    if (!profileEditOpen) {
      setUserAvatarUrl(readStoredUserAvatar());
    }
  }, [profileEditOpen]);

  useEffect(() => {
    if (searchSheetOpen) {
      const timer = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 90);
      return () => window.clearTimeout(timer);
    }
  }, [searchSheetOpen]);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, viewMode);
    } catch {
      /* ignore */
    }
  }, [viewMode]);

  // Keep focusedIndex in range and follow external activeCharId changes
  useEffect(() => {
    if (characters.length === 0) {
      setFocusedIndex(0);
      return;
    }
    if (activeCharId && lastSyncedActiveCharIdRef.current !== activeCharId) {
      lastSyncedActiveCharIdRef.current = activeCharId;
      const idx = characters.findIndex((c) => c.id === activeCharId);
      if (idx >= 0) {
        setFocusedIndex(idx);
        return;
      }
    }
    setFocusedIndex((prev) => normalizeCircularIndex(prev, characters.length));
  }, [characters, activeCharId]);

  useEffect(() => {
    if (viewMode !== 'deck') {
      prevOffsetsRef.current.clear();
    }
  }, [viewMode]);

  // Observe deck stage size for golden-ratio card sizing
  useEffect(() => {
    const el = stageRef.current;
    if (!el || viewMode !== 'deck' || profileEditOpen) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize((prev) =>
          Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.height - rect.height) < 1
            ? prev
            : { width: rect.width, height: rect.height }
        );
      }
    };

    updateSize();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateSize);
      return () => window.removeEventListener('resize', updateSize);
    }
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode, profileEditOpen, active]);

  const cardDims = useMemo(
    () =>
      computeDeckCardDimensions(
        typeof window !== 'undefined' ? Math.min(window.innerWidth, stageSize.width || window.innerWidth) : stageSize.width,
        stageSize.height
      ),
    [stageSize.width, stageSize.height]
  );

  const safeFocusedIndex =
    characters.length > 0 ? normalizeCircularIndex(focusedIndex, characters.length) : 0;

  const stepDeck = useCallback(
    (delta: number) => {
      if (characters.length <= 1) return;
      setFocusedIndex((prev) => normalizeCircularIndex(prev + delta, characters.length));
    },
    [characters.length]
  );

  const toggleFavorite = useCallback((charId: string, e?: React.MouseEvent) => {
    if (e) {
      e.stopPropagation();
      e.preventDefault();
    }
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      if (next.has(charId)) {
        next.delete(charId);
      } else {
        next.add(charId);
      }
      persistFavoriteIds(next);
      return next;
    });
  }, []);

  const actionSheetChar = useMemo(
    () => (actionSheetCharId ? characters.find((c) => c.id === actionSheetCharId) || null : null),
    [actionSheetCharId, characters]
  );

  // Keyboard ↑/↓ navigation in deck view + quick search shortcut
  useEffect(() => {
    if (!active || profileEditOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInputFocused = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );

      if (e.key === 'Escape') {
        if (searchSheetOpen) {
          setSearchSheetOpen(false);
        } else if (actionSheetCharId) {
          setActionSheetCharId(null);
          setConfirmDeleteCharId(null);
        } else if (addMenuOpen) {
          setAddMenuOpen(false);
        }
        return;
      }

      if (isInputFocused || searchSheetOpen || actionSheetCharId || addMenuOpen) return;

      if (e.key === '/') {
        e.preventDefault();
        setSearchSheetOpen(true);
        return;
      }

      if (viewMode !== 'deck' || characters.length === 0) return;

      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        stepDeck(1);
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        stepDeck(-1);
      } else if (e.key === 'Enter') {
        if (e.isComposing || e.keyCode === 229) return;
        const current = characters[safeFocusedIndex];
        if (current) {
          e.preventDefault();
          setActionSheetCharId(current.id);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    active,
    profileEditOpen,
    searchSheetOpen,
    actionSheetCharId,
    addMenuOpen,
    viewMode,
    characters,
    safeFocusedIndex,
    stepDeck,
  ]);

  // Pointer swipe / drag on the circular vertical deck
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (characters.length <= 1) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-no-drag="true"]')) return;

    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastY: e.clientY,
      lastTime: performance.now(),
      velocityY: 0,
      dragging: false,
    };
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragStateRef.current;
    if (ds.pointerId !== e.pointerId) return;

    const dy = e.clientY - ds.startY;
    const dx = e.clientX - ds.startX;

    if (!ds.dragging) {
      if (Math.abs(dy) < 7) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.4) {
        ds.pointerId = null;
        return;
      }
      ds.dragging = true;
      suppressNextClickRef.current = true;
      setIsDragging(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }

    const now = performance.now();
    const dt = Math.max(8, now - ds.lastTime);
    ds.velocityY = (e.clientY - ds.lastY) / dt;
    ds.lastY = e.clientY;
    ds.lastTime = now;

    const dragUnit = Math.max(120, cardDims.stepY * 1.12);
    setDragOffset(-dy / dragUnit);
  };

  const finishStagePointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragStateRef.current;
    if (ds.pointerId !== e.pointerId) return;

    const wasDragging = ds.dragging;
    const dy = e.clientY - ds.startY;
    const velocityY = ds.velocityY;
    ds.pointerId = null;
    ds.dragging = false;

    if (wasDragging) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        /* ignore */
      }

      const dragUnit = Math.max(120, cardDims.stepY * 1.12);
      const rawOffset = -dy / dragUnit;
      let step = Math.round(rawOffset);
      if (step === 0) {
        if (rawOffset > 0.2 || velocityY < -0.35) step = 1;
        else if (rawOffset < -0.2 || velocityY > 0.35) step = -1;
      }

      setIsDragging(false);
      setDragOffset(0);
      if (step !== 0) {
        stepDeck(step);
      }

      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 60);
    }
  };

  const handleStageWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (characters.length <= 1) return;
    if (Math.abs(e.deltaY) < 4) return;

    const now = performance.now();
    if (now - wheelLastStepAtRef.current < 165) return;

    wheelAccumRef.current += e.deltaY;
    if (Math.abs(wheelAccumRef.current) >= 28) {
      const dir = wheelAccumRef.current > 0 ? 1 : -1;
      wheelAccumRef.current = 0;
      wheelLastStepAtRef.current = now;
      stepDeck(dir);
    }
  };

  // Create blank character
  const handleCreateBlankCharacter = () => {
    setAddMenuOpen(false);
    if (!onAddCharacter) {
      onOpenWorkshop();
      return;
    }
    const fresh = createBlankPersonaCard();
    onAddCharacter(fresh);
    setFocusedIndex(0);
    if (onEditCharacterInWorkshop) {
      onEditCharacterInWorkshop(fresh.id);
    } else {
      showToast('새 캐릭터를 만들었습니다.');
    }
  };

  // Import character card (.charx, .png, .json, .risum)
  const handleImportCardFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAddMenuOpen(false);
    if (!onAddCharacter) {
      onOpenWorkshop();
      return;
    }
    setImportingFile(true);
    try {
      const card = await parseCharacterFile(file);
      onAddCharacter(card);
      setFocusedIndex(0);
      setHighlightedCharId(card.id);
      showToast(`"${card.nickname?.trim() || card.name}" 캐릭터를 가져왔습니다.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '캐릭터 카드를 불러오지 못했습니다.');
    } finally {
      setImportingFile(false);
    }
  };

  // Duplicate character (including assets & expression images persisted in IDB)
  const handleDuplicateCharacter = async (source: CharacterCard) => {
    setActionSheetCharId(null);
    setConfirmDeleteCharId(null);
    if (!onAddCharacter) {
      onOpenWorkshop();
      return;
    }

    let hydratedAssets = source.assets || [];
    let hydratedAvatar = source.avatar || '';
    let hydratedExpressions = source.expressionImages;
    try {
      const stored = await loadSingleCharAssetsFromIdb(source.id);
      if (stored) {
        if (stored.assets && stored.assets.length > 0) hydratedAssets = stored.assets;
        if (stored.avatar) hydratedAvatar = stored.avatar;
        if (stored.expressionImages && Object.keys(stored.expressionImages).length > 0) {
          hydratedExpressions = stored.expressionImages;
        }
      }
    } catch {
      /* fallback to in-memory card fields */
    }

    const clonedId = `char-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const cloned: CharacterCard = {
      ...source,
      id: clonedId,
      name: `${source.name} (복사본)`,
      nickname: source.nickname?.trim() ? `${source.nickname.trim()} (복사본)` : undefined,
      avatar: hydratedAvatar,
      assets: hydratedAssets.map((a) => ({ ...a })),
      tags: Array.isArray(source.tags) ? [...source.tags] : [],
      alternateGreetings: Array.isArray(source.alternateGreetings)
        ? [...source.alternateGreetings]
        : [],
      lorebook: Array.isArray(source.lorebook) ? source.lorebook.map((l) => ({ ...l })) : [],
      regexScripts: Array.isArray(source.regexScripts)
        ? source.regexScripts.map((r) => ({ ...r }))
        : [],
      expressionImages: hydratedExpressions
        ? Object.fromEntries(
            Object.entries(hydratedExpressions).map(([k, v]) => [k, { ...v }])
          )
        : undefined,
      updatedAt: new Date().toISOString(),
    };

    onAddCharacter(cloned);
    setFocusedIndex(0);
    setHighlightedCharId(cloned.id);
    showToast(`"${source.nickname?.trim() || source.name}" 캐릭터를 복제했습니다.`);
  };

  const handleConfirmDelete = (char: CharacterCard) => {
    if (!onDeleteCharacter) return;
    const label = char.nickname?.trim() || char.name;
    onDeleteCharacter(char.id);
    setFavoriteIds((prev) => {
      if (!prev.has(char.id)) return prev;
      const next = new Set(prev);
      next.delete(char.id);
      persistFavoriteIds(next);
      return next;
    });
    setActionSheetCharId(null);
    setConfirmDeleteCharId(null);
    showToast(`"${label}" 캐릭터를 삭제했습니다.`);
  };

  // Jump immediately to selected character from bottom search sheet
  const handleSelectSearchResult = (charId: string) => {
    const idx = characters.findIndex((c) => c.id === charId);
    setSearchSheetOpen(false);
    if (idx < 0) return;

    setFocusedIndex(idx);
    setHighlightedCharId(charId);

    if (viewMode === 'grid') {
      window.setTimeout(() => {
        const el = document.querySelector(`[data-testid="persona-item-${charId}"]`);
        if (el instanceof HTMLElement) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 60);
    }
  };

  // Derived search/filter stats
  const expressionTotalCount = useMemo(
    () =>
      characters.filter((c) => resolveCharacterExpressionCount(c, expressionCountsByChar) > 0)
        .length,
    [characters, expressionCountsByChar]
  );

  const favoriteTotalCount = useMemo(
    () => characters.filter((c) => favoriteIds.has(c.id)).length,
    [characters, favoriteIds]
  );

  const searchResults = useMemo(
    () =>
      filterPersonaCharacters({
        characters,
        query: searchQuery,
        filter: quickFilter,
        favoriteIds,
        expressionCountsByChar,
        settings,
      }),
    [characters, searchQuery, quickFilter, favoriteIds, expressionCountsByChar, settings]
  );

  // Compute visible circular deck cards
  const virtualPosition = safeFocusedIndex + dragOffset;
  const visibleDeckItems = useMemo(() => {
    const count = characters.length;
    if (count === 0) return [];
    const items: Array<{
      char: CharacterCard;
      index: number;
      style: ReturnType<typeof computeDeckCardStyle>;
      suppressTransition: boolean;
    }> = [];

    for (let i = 0; i < count; i += 1) {
      const char = characters[i];
      const effOff = computeCircularOffset(i, virtualPosition, count);
      const computed = computeDeckCardStyle(effOff, cardDims.height);
      if (!computed.visible) continue;

      const prevOff = prevOffsetsRef.current.get(char.id);
      const wrappedAcrossBack = prevOff !== undefined && Math.abs(effOff - prevOff) > 1.5;

      items.push({
        char,
        index: i,
        style: computed,
        suppressTransition: isDragging || wrappedAcrossBack,
      });
    }

    items.sort((a, b) => a.style.zIndex - b.style.zIndex);
    return items;
  }, [characters, virtualPosition, cardDims.height, isDragging]);

  // Record previous offsets after commit so far-edge wrap-around cards never fly across the screen
  useLayoutEffect(() => {
    const nextMap = new Map<string, number>();
    for (const item of visibleDeckItems) {
      nextMap.set(item.char.id, item.style.effOff);
    }
    prevOffsetsRef.current = nextMap;
  }, [visibleDeckItems]);

  const railIndices = useMemo(
    () => computeIndicatorRailWindow(safeFocusedIndex, characters.length, 11),
    [safeFocusedIndex, characters.length]
  );

  const activeUserPersona =
    personas.find((p) => p.id === activePersonaId) || personas[0] || null;
  const userDisplayName =
    activeUserPersona?.name?.trim() || settings.userPersonaName?.trim() || '사용자';

  if (profileEditOpen) {
    return (
      <ProfileEditView
        settings={settings}
        personas={personas}
        activePersonaId={activePersonaId}
        onSelectPersona={onSelectPersona}
        onAddPersona={onAddPersona}
        onUpdatePersona={onUpdatePersona}
        onDeletePersona={onDeletePersona}
        onUpdateSettings={onUpdateSettings}
        onBack={() => setProfileEditOpen(false)}
      />
    );
  }

  return (
    <div
      data-testid="personas-screen"
      className="relative h-full w-full flex flex-col overflow-hidden"
    >
      {/* Hidden file input for character card import */}
      <input
        ref={fileImportInputRef}
        type="file"
        accept=".charx,.png,.json,.risum,image/png,application/json"
        className="hidden"
        onChange={(e) => void handleImportCardFile(e)}
      />

      {/* Sticky Aurora Glass Header */}
      <header className="sticky top-0 z-30 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div className="w-full h-13 px-2.5 sm:px-5 md:px-8 flex items-center justify-between gap-1 sm:gap-2">
          <div className="flex items-center gap-0.5 sm:gap-1 min-w-0 shrink-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="홈으로 돌아가기"
              className="w-8 h-8 -ml-1 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/10 flex items-center justify-center text-[var(--kora-text)] shrink-0 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <h1 className="text-[14px] sm:text-[15px] font-semibold text-[var(--kora-text)] whitespace-nowrap">
              페르소나
            </h1>
            {characters.length > 0 && (
              <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md text-[12px] font-semibold tabular-nums bg-[var(--kora-surface-subtle)] text-[var(--kora-text-muted)] shrink-0">
                {characters.length}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {/* View Mode 2-Step Segmented Toggle: 카드 보기 ↔ 모아보기 */}
            <div
              role="tablist"
              aria-label="보기 방식 전환"
              data-testid="personas-view-toggle"
              className="inline-flex items-center p-0.5 rounded-xl bg-black/[0.05] dark:bg-white/[0.07] border border-[var(--kora-border)]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'deck'}
                data-testid="personas-view-deck-btn"
                onClick={() => setViewMode('deck')}
                className={`min-h-[38px] px-1.5 sm:px-2.5 rounded-[9px] text-[12px] font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                  viewMode === 'deck'
                    ? 'bg-[var(--kora-surface-modal)] dark:bg-white/[0.15] text-[var(--kora-accent-text)] shadow-xs'
                    : 'text-[var(--kora-text-muted)] hover:text-[var(--kora-text)]'
                }`}
              >
                <Layers className="hidden sm:block w-3 h-3 shrink-0" />
                <span className="hidden min-[360px]:inline">카드 보기</span>
                <span className="min-[360px]:hidden">카드</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'grid'}
                data-testid="personas-view-grid-btn"
                onClick={() => setViewMode('grid')}
                className={`min-h-[38px] px-1.5 sm:px-2.5 rounded-[9px] text-[12px] font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-[var(--kora-surface-modal)] dark:bg-white/[0.15] text-[var(--kora-accent-text)] shadow-xs'
                    : 'text-[var(--kora-text-muted)] hover:text-[var(--kora-text)]'
                }`}
              >
                <LayoutGrid className="hidden sm:block w-3 h-3 shrink-0" />
                <span className="hidden min-[360px]:inline">모아보기</span>
                <span className="min-[360px]:hidden">모음</span>
              </button>
            </div>

            {/* AI Consult Creation CTA */}
            <button
              type="button"
              data-testid="personas-ai-consult-btn"
              onClick={onOpenWorkshopAiConsult}
              className="min-h-[38px] px-2 sm:px-2.5 rounded-lg text-[12px] sm:text-[12.5px] font-semibold bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] text-[var(--kora-accent-text)] hover:brightness-105 inline-flex items-center gap-1 shrink-0 whitespace-nowrap transition-all"
            >
              <Sparkles className="hidden min-[390px]:block w-3.5 h-3.5 shrink-0" />
              <span className="hidden min-[440px]:inline">AI 상담 제작</span>
              <span className="min-[440px]:hidden">AI 제작</span>
            </button>

            {/* Add / Import Menu Button */}
            <button
              type="button"
              data-testid="personas-add-menu-btn"
              aria-label="캐릭터 추가 및 가져오기"
              aria-expanded={addMenuOpen}
              onClick={() => setAddMenuOpen((prev) => !prev)}
              className="min-w-[38px] min-h-[38px] rounded-lg rona-glass-interactive flex items-center justify-center text-[var(--kora-text)] shrink-0"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      {characters.length === 0 ? (
        <div className="flex-1 flex items-center justify-center px-5 pb-24">
          <div className="w-full max-w-sm rona-glass-card rounded-3xl p-6 text-center space-y-4">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] text-[var(--kora-accent-text)] flex items-center justify-center">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-[16px] font-semibold text-[var(--kora-text)]">
                아직 등록된 캐릭터가 없어요
              </h2>
              <p className="text-[12.5px] leading-relaxed text-[var(--kora-text-muted)]">
                AI 상담으로 새 페르소나를 만들거나 기존 캐릭터 카드 파일을 가져와 시작해 보세요.
              </p>
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={onOpenWorkshopAiConsult}
                className="w-full h-10 rounded-xl text-[13px] font-semibold bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] inline-flex items-center justify-center gap-1.5"
              >
                <Sparkles className="w-4 h-4" />
                <span>AI 상담 제작 시작</span>
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleCreateBlankCharacter}
                  className="h-9 rounded-xl text-[12px] font-medium rona-glass-interactive text-[var(--kora-text)] inline-flex items-center justify-center gap-1.5"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>직접 만들기</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileImportInputRef.current?.click()}
                  className="h-9 rounded-xl text-[12px] font-medium rona-glass-interactive text-[var(--kora-text)] inline-flex items-center justify-center gap-1.5"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  <span>카드 가져오기</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : viewMode === 'deck' ? (
        /* ───────── 1. 원형 세로 카드 덱 (관람차 방식 — 회전 0° 수직 유지) ───────── */
        <div
          ref={stageRef}
          data-testid="personas-deck-stage"
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={finishStagePointer}
          onPointerCancel={finishStagePointer}
          onWheel={handleStageWheel}
          className="relative flex-1 w-full overflow-hidden select-none touch-none"
        >
          {/* Centered Deck Orbit Frame (expands gracefully on wide PC windows) */}
          <div className="relative max-w-2xl md:max-w-4xl lg:max-w-5xl mx-auto w-full h-full">
            {visibleDeckItems.map(({ char, index, style: cardStyle, suppressTransition }) => {
              const isCenter = cardStyle.absOff < 0.08;
              const isHomeActive = char.id === activeCharId;
              const isFav = favoriteIds.has(char.id);
              const displayName = char.nickname?.trim() || char.name;
              const exprCount = resolveCharacterExpressionCount(char, expressionCountsByChar);
              const voiceLabel = resolveCharacterVoiceLabel(char, settings);
              const introText = resolveCharacterIntro(char);
              const visibleTags = Array.isArray(char.tags) ? char.tags.filter(Boolean).slice(0, 3) : [];
              const extraTagCount = Math.max(
                0,
                (Array.isArray(char.tags) ? char.tags.filter(Boolean).length : 0) - visibleTags.length
              );

              return (
                <div
                  key={char.id}
                  data-testid={`persona-item-${char.id}`}
                  data-deck-offset={Math.round(cardStyle.effOff)}
                  data-deck-active={isCenter ? 'true' : 'false'}
                  role="button"
                  tabIndex={isCenter ? 0 : -1}
                  aria-label={
                    isCenter
                      ? `${displayName} 캐릭터 메뉴 열기`
                      : `${displayName} 카드로 이동`
                  }
                  onClick={() => {
                    if (suppressNextClickRef.current) return;
                    if (!isCenter) {
                      setFocusedIndex(index);
                    } else {
                      setActionSheetCharId(char.id);
                      setConfirmDeleteCharId(null);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (!isCenter) {
                        setFocusedIndex(index);
                      } else {
                        setActionSheetCharId(char.id);
                        setConfirmDeleteCharId(null);
                      }
                    }
                  }}
                  style={{
                    position: 'absolute',
                    left: '50%',
                    top: '50%',
                    width: `${cardDims.width}px`,
                    height: `${cardDims.height}px`,
                    marginLeft: `${-cardDims.width / 2}px`,
                    marginTop: `${-cardDims.height / 2}px`,
                    transform: cardStyle.transform,
                    filter: cardStyle.filter,
                    opacity: cardStyle.opacity,
                    zIndex: cardStyle.zIndex,
                    transition: suppressTransition
                      ? 'none'
                      : 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 280ms ease-out, filter 280ms ease-out',
                    willChange: isDragging ? 'transform, opacity' : 'auto',
                    border: isCenter
                      ? '1.5px solid var(--kora-accent-border)'
                      : '1px solid var(--rona-glass-border)',
                    boxShadow: isCenter
                      ? '0 22px 48px -14px rgba(2, 6, 23, 0.56), 0 0 0 1px var(--kora-accent-border), 0 0 28px -6px var(--rona-emblem-glow)'
                      : '0 12px 26px -10px rgba(2, 6, 23, 0.42)',
                  }}
                  className="rounded-[26px] overflow-hidden cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kora-accent)] bg-[#0f172a]"
                >
                  {/* Full-Bleed Portrait Artwork */}
                  {char.avatar ? (
                    <img
                      src={char.avatar}
                      alt={displayName}
                      draggable={false}
                      decoding="async"
                      style={getAvatarImageStyle(char.avatarPosition)}
                      className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                    />
                  ) : (
                    <div
                      className="absolute inset-0 flex items-center justify-center pointer-events-none"
                      style={{
                        background:
                          'linear-gradient(155deg, var(--rona-aurora-1) 0%, var(--rona-aurora-2) 52%, rgba(11, 14, 23, 0.92) 100%)',
                      }}
                    >
                      <div className="w-24 h-24 rounded-full border border-white/25 bg-white/10 backdrop-blur-md flex items-center justify-center shadow-inner">
                        <span className="text-4xl font-bold text-white/95">
                          {displayName.slice(0, 1)}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Top Subtle Legibility Gradient */}
                  <div
                    aria-hidden="true"
                    className="absolute inset-x-0 top-0 h-20 pointer-events-none"
                    style={{
                      background:
                        'linear-gradient(to bottom, rgba(6, 10, 20, 0.52) 0%, rgba(6, 10, 20, 0) 100%)',
                    }}
                  />

                  {/* Top Row: Expression Badge (Left) + Favorite Heart (Right) */}
                  <div className="absolute top-3 inset-x-3 z-10 flex items-center justify-between gap-2">
                    <span
                      data-testid={`persona-expr-badge-${char.id}`}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[12px] font-semibold tabular-nums backdrop-blur-md border ${
                        exprCount > 0
                          ? 'bg-black/48 border-white/22 text-white'
                          : 'bg-black/38 border-white/16 text-white/85'
                      }`}
                    >
                      {exprCount > 0 ? (
                        <>
                          <Sparkles className="w-3 h-3 text-[var(--kora-cyan)] shrink-0" />
                          <span>표정 {exprCount}컷</span>
                        </>
                      ) : (
                        <span>기본 프로필</span>
                      )}
                    </span>

                    <button
                      type="button"
                      data-no-drag="true"
                      data-testid={`persona-fav-btn-${char.id}`}
                      aria-label={isFav ? `${displayName} 즐겨찾기 해제` : `${displayName} 즐겨찾기`}
                      aria-pressed={isFav}
                      onClick={(e) => toggleFavorite(char.id, e)}
                      className={`w-8 h-8 rounded-full backdrop-blur-md border flex items-center justify-center transition-colors ${
                        isFav
                          ? 'bg-rose-500/30 border-rose-300/60 text-rose-300'
                          : 'bg-black/38 border-white/20 text-white/85 hover:bg-black/55'
                      }`}
                    >
                      <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
                    </button>
                  </div>

                  {/* Bottom Aurora Glass Dark Gradient Overlay + Character Info */}
                  <div
                    className="absolute inset-x-0 bottom-0 z-10 px-4 pt-16 pb-4 text-left pointer-events-none"
                    style={{
                      background:
                        'linear-gradient(to top, rgba(6, 10, 20, 0.95) 0%, rgba(6, 10, 20, 0.78) 42%, rgba(6, 10, 20, 0.24) 74%, rgba(6, 10, 20, 0) 100%)',
                    }}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <h2 className="text-[19px] font-bold tracking-[-0.02em] text-white truncate">
                        {displayName}
                      </h2>
                      {isHomeActive && (
                        <span className="px-1.5 py-0.5 rounded-md text-[12px] font-semibold bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] shrink-0">
                          대표
                        </span>
                      )}
                    </div>

                    <div className="mt-1 inline-flex items-center gap-1 max-w-full text-[12px] font-medium text-white/85">
                      <Volume2 className="w-3.5 h-3.5 text-[var(--kora-cyan)] shrink-0" />
                      <span className="truncate">{voiceLabel}</span>
                    </div>

                    <p className="mt-1.5 text-[12px] leading-[1.44] text-white/80 line-clamp-2">
                      {introText}
                    </p>

                    {visibleTags.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1">
                        {visibleTags.map((tag) => {
                          const cleanTag = String(tag).replace(/^#/, '');
                          return (
                            <span
                              key={cleanTag}
                              className="px-2 py-0.5 rounded-full text-[12px] font-medium bg-white/12 border border-white/18 text-white/90 max-w-[100px] truncate"
                            >
                              #{cleanTag}
                            </span>
                          );
                        })}
                        {extraTagCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full text-[12px] font-medium bg-white/10 text-white/75 tabular-nums">
                            +{extraTagCount}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Right-Edge Tappable Vertical Circular Indicator Rail */}
            {characters.length > 1 && (
              <nav
                aria-label="캐릭터 순서 이동"
                data-testid="personas-indicator-rail"
                data-no-drag="true"
                className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 z-30 flex flex-col items-center gap-0.5 py-2 px-1 rounded-full rona-glass-card shadow-sm"
              >
                {railIndices.map((idx) => {
                  const item = characters[idx];
                  if (!item) return null;
                  const isCurrent = idx === safeFocusedIndex;
                  const label = item.nickname?.trim() || item.name;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-no-drag="true"
                      aria-label={`${label} (${idx + 1}/${characters.length})`}
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        setFocusedIndex(idx);
                      }}
                      className="w-5 h-4 flex items-center justify-center group"
                    >
                      <span
                        className="block rounded-full transition-all duration-200"
                        style={{
                          width: isCurrent ? '6px' : '5px',
                          height: isCurrent ? '16px' : '5px',
                          backgroundColor: isCurrent
                            ? 'var(--kora-accent)'
                            : 'var(--kora-text-muted)',
                          opacity: isCurrent ? 1 : 0.42,
                          boxShadow: isCurrent ? '0 0 8px var(--rona-emblem-glow)' : 'none',
                        }}
                      />
                    </button>
                  );
                })}
              </nav>
            )}

            {/* Bottom-Left Minimal Counter Pill (safe from right-hand thumb cluster) */}
            {characters.length > 1 && (
              <div className="absolute left-3.5 sm:left-5 bottom-[max(1.25rem,calc(var(--safe-bottom)+0.9rem))] z-20 pointer-events-none">
                <div className="px-2.5 py-1 rounded-full rona-glass-card text-[12px] font-semibold tabular-nums text-[var(--kora-text-secondary)]">
                  {safeFocusedIndex + 1} / {characters.length}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* ───────── 2. 모아보기 그리드 (모바일 2열 / PC 3~4열 세로 2:3 카드) ───────── */
        <div
          data-testid="personas-grid-view"
          className="flex-1 overflow-y-auto overscroll-contain"
        >
          <div className="max-w-5xl md:max-w-6xl xl:max-w-7xl mx-auto px-3.5 sm:px-5 md:px-8 pt-4 pb-[max(6.5rem,calc(var(--safe-bottom)+5.5rem))]">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
              {characters.map((char, idx) => {
                const isHomeActive = char.id === activeCharId;
                const isFav = favoriteIds.has(char.id);
                const isHighlighted = highlightedCharId === char.id;
                const displayName = char.nickname?.trim() || char.name;
                const exprCount = resolveCharacterExpressionCount(char, expressionCountsByChar);
                const voiceLabel = resolveCharacterVoiceLabel(char, settings);
                const introText = resolveCharacterIntro(char);
                const visibleTags = Array.isArray(char.tags)
                  ? char.tags.filter(Boolean).slice(0, 2)
                  : [];

                return (
                  <div
                    key={char.id}
                    data-testid={`persona-item-${char.id}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setFocusedIndex(idx);
                      setActionSheetCharId(char.id);
                      setConfirmDeleteCharId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setFocusedIndex(idx);
                        setActionSheetCharId(char.id);
                        setConfirmDeleteCharId(null);
                      }
                    }}
                    style={{
                      border:
                        isHighlighted || isHomeActive
                          ? '1.5px solid var(--kora-accent-border)'
                          : '1px solid var(--rona-glass-border)',
                      boxShadow: isHighlighted
                        ? '0 0 0 2px var(--kora-accent), 0 12px 28px -8px var(--rona-emblem-glow)'
                        : isHomeActive
                          ? '0 10px 24px -10px var(--rona-emblem-glow)'
                          : '0 8px 20px -10px rgba(2, 6, 23, 0.35)',
                    }}
                    className="relative aspect-[2/3] rounded-2xl overflow-hidden cursor-pointer bg-[#0f172a] group transition-transform duration-150 active:scale-[0.985] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kora-accent)]"
                  >
                    {char.avatar ? (
                      <img
                        src={char.avatar}
                        alt={displayName}
                        loading="lazy"
                        decoding="async"
                        style={getAvatarImageStyle(char.avatarPosition)}
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                    ) : (
                      <div
                        className="absolute inset-0 flex items-center justify-center"
                        style={{
                          background:
                            'linear-gradient(155deg, var(--rona-aurora-1) 0%, var(--rona-aurora-2) 52%, rgba(11, 14, 23, 0.92) 100%)',
                        }}
                      >
                        <div className="w-16 h-16 rounded-full border border-white/25 bg-white/10 backdrop-blur-md flex items-center justify-center">
                          <span className="text-2xl font-bold text-white">
                            {displayName.slice(0, 1)}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Top veil */}
                    <div
                      aria-hidden="true"
                      className="absolute inset-x-0 top-0 h-16 pointer-events-none"
                      style={{
                        background:
                          'linear-gradient(to bottom, rgba(6, 10, 20, 0.5) 0%, rgba(6, 10, 20, 0) 100%)',
                      }}
                    />

                    {/* Top badges */}
                    <div className="absolute top-2 inset-x-2 z-10 flex items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[12px] font-semibold tabular-nums backdrop-blur-md bg-black/45 border border-white/18 text-white truncate max-w-[75%]">
                        {exprCount > 0 ? (
                          <>
                            <Sparkles className="w-2.5 h-2.5 text-[var(--kora-cyan)] shrink-0" />
                            <span>표정 {exprCount}컷</span>
                          </>
                        ) : (
                          <span>기본 프로필</span>
                        )}
                      </span>

                      <button
                        type="button"
                        data-testid={`persona-fav-btn-${char.id}`}
                        aria-label={isFav ? `${displayName} 즐겨찾기 해제` : `${displayName} 즐겨찾기`}
                        aria-pressed={isFav}
                        onClick={(e) => toggleFavorite(char.id, e)}
                        className={`w-7 h-7 rounded-full backdrop-blur-md border flex items-center justify-center shrink-0 transition-colors ${
                          isFav
                            ? 'bg-rose-500/30 border-rose-300/60 text-rose-300'
                            : 'bg-black/40 border-white/20 text-white/85 hover:bg-black/55'
                        }`}
                      >
                        <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                      </button>
                    </div>

                    {/* Bottom overlay */}
                    <div
                      className="absolute inset-x-0 bottom-0 z-10 px-2.5 pt-12 pb-2.5 text-left"
                      style={{
                        background:
                          'linear-gradient(to top, rgba(6, 10, 20, 0.95) 0%, rgba(6, 10, 20, 0.78) 46%, rgba(6, 10, 20, 0) 100%)',
                      }}
                    >
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="text-[13.5px] font-bold text-white truncate">
                          {displayName}
                        </span>
                        {isHomeActive && (
                          <span className="px-1.5 py-0.5 rounded text-[12px] font-semibold bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] shrink-0">
                            대표
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 inline-flex items-center gap-1 max-w-full text-[12px] text-white/80">
                        <Volume2 className="w-3 h-3 text-[var(--kora-cyan)] shrink-0" />
                        <span className="truncate">{voiceLabel}</span>
                      </div>
                      <p className="mt-1 text-[12px] leading-[1.35] text-white/75 line-clamp-2">
                        {introText}
                      </p>
                      {visibleTags.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {visibleTags.map((tag) => {
                            const cleanTag = String(tag).replace(/^#/, '');
                            return (
                              <span
                                key={cleanTag}
                                className="px-1.5 py-0.5 rounded-full text-[12px] bg-white/12 border border-white/16 text-white/90 max-w-[78px] truncate"
                              >
                                #{cleanTag}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ───────── 3. 우측 하단 한 손 엄지 영역: 내 프로필 + 플로팅 돋보기 검색 ───────── */}
      <div className="absolute right-3.5 sm:right-5 bottom-[max(1rem,calc(var(--safe-bottom)+0.75rem))] z-30 flex items-center gap-2">
        <button
          type="button"
          data-testid="personas-my-profile-btn"
          aria-label={`내 페르소나 · ${userDisplayName} 내 프로필 편집`}
          onClick={() => setProfileEditOpen(true)}
          className="h-11 pl-1.5 pr-3.5 rounded-full rona-glass-interactive shadow-lg inline-flex items-center gap-2 text-[var(--kora-text)]"
          style={{
            boxShadow: '0 8px 24px -8px rgba(2, 6, 23, 0.35)',
          }}
        >
          <span className="w-8 h-8 rounded-full overflow-hidden border border-[var(--kora-border-strong)] bg-[var(--kora-surface-2)] flex items-center justify-center shrink-0">
            {userAvatarUrl ? (
              <img
                src={userAvatarUrl}
                alt={userDisplayName}
                className="w-full h-full object-cover"
              />
            ) : (
              <User className="w-4 h-4 text-[var(--kora-accent-text)]" />
            )}
          </span>
          <span className="text-[12.5px] font-semibold tracking-[-0.01em] whitespace-nowrap">
            내 프로필
          </span>
        </button>

        <button
          type="button"
          data-testid="personas-search-fab"
          aria-label="캐릭터 검색"
          onClick={() => setSearchSheetOpen(true)}
          className="w-11 h-11 rounded-full flex items-center justify-center text-white transition-transform duration-150 active:scale-95"
          style={{
            background: 'linear-gradient(135deg, var(--rona-emblem-from), var(--rona-emblem-to))',
            boxShadow: '0 10px 24px -6px var(--rona-emblem-glow)',
          }}
        >
          <Search className="w-[18px] h-[18px]" />
        </button>
      </div>

      {/* Transient Notice Toast */}
      {notice && (
        <div
          role="status"
          className="pointer-events-none absolute top-[calc(var(--safe-top)+4rem)] inset-x-4 z-50 flex justify-center"
        >
          <div className="px-3.5 py-2 rounded-full text-[12px] font-medium bg-[var(--kora-surface-modal)] border border-[var(--kora-accent-border)] text-[var(--kora-text)] shadow-lg backdrop-blur-xl">
            {notice}
          </div>
        </div>
      )}

      {/* ───────── 4. 새 캐릭터 추가 / 가져오기 시트 ───────── */}
      {addMenuOpen && (
        <div
          data-testid="personas-add-sheet"
          className="absolute inset-0 z-40 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs"
          onClick={() => setAddMenuOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl bg-[var(--kora-surface-modal)] border border-[var(--kora-border-strong)] shadow-2xl overflow-hidden pb-[max(1rem,var(--safe-bottom))]"
          >
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
              <div className="w-9 h-1 rounded-full bg-[var(--kora-border-strong)]" />
            </div>
            <div className="px-4 py-3 flex items-center justify-between border-b border-[var(--kora-border)]">
              <h2 className="text-[14.5px] font-semibold text-[var(--kora-text)]">
                캐릭터 추가
              </h2>
              <button
                type="button"
                aria-label="닫기"
                onClick={() => setAddMenuOpen(false)}
                className="w-7 h-7 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/10 flex items-center justify-center text-[var(--kora-text-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-[var(--kora-border)]">
              <button
                type="button"
                onClick={() => {
                  setAddMenuOpen(false);
                  onOpenWorkshopAiConsult();
                }}
                className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-black/[0.03] dark:hover:bg-white/[0.05] transition-colors"
              >
                <div className="w-9 h-9 rounded-xl bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-semibold text-[var(--kora-text)]">
                    AI 상담으로 만들기
                  </div>
                  <div className="text-[12px] text-[var(--kora-text-muted)]">
                    대화로 성격·세계관·첫인사를 함께 구성
                  </div>
                </div>
              </button>

              <button
                type="button"
                data-testid="personas-create-blank-btn"
                onClick={handleCreateBlankCharacter}
                className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-black/[0.03] dark:hover:bg-white/[0.05] transition-colors"
              >
                <div className="w-9 h-9 rounded-xl bg-[var(--kora-surface-subtle)] text-[var(--kora-text)] flex items-center justify-center shrink-0">
                  <UserPlus className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-semibold text-[var(--kora-text)]">
                    새 캐릭터 직접 만들기
                  </div>
                  <div className="text-[12px] text-[var(--kora-text-muted)]">
                    빈 카드를 추가하고 공방에서 바로 편집
                  </div>
                </div>
              </button>

              <button
                type="button"
                data-testid="personas-import-card-btn"
                disabled={importingFile}
                onClick={() => fileImportInputRef.current?.click()}
                className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-black/[0.03] dark:hover:bg-white/[0.05] transition-colors disabled:opacity-50"
              >
                <div className="w-9 h-9 rounded-xl bg-[var(--kora-surface-subtle)] text-[var(--kora-text)] flex items-center justify-center shrink-0">
                  <FileUp className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-semibold text-[var(--kora-text)]">
                    {importingFile ? '캐릭터 카드 불러오는 중...' : '캐릭터 카드 파일 가져오기'}
                  </div>
                  <div className="text-[12px] text-[var(--kora-text-muted)]">
                    PNG, CharX, JSON, Risum 파일 지원
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAddMenuOpen(false);
                  onOpenWorkshop();
                }}
                className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-black/[0.03] dark:hover:bg-white/[0.05] transition-colors"
              >
                <div className="w-9 h-9 rounded-xl bg-[var(--kora-surface-subtle)] text-[var(--kora-text)] flex items-center justify-center shrink-0">
                  <Pencil className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-semibold text-[var(--kora-text)]">
                    공방에서 캐릭터 · 세계관 편집
                  </div>
                  <div className="text-[12px] text-[var(--kora-text-muted)]">
                    세부 프롬프트·로어북·보이스 관리
                  </div>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ───────── 5. 중앙 카드 빠른 액션 시트 ───────── */}
      {actionSheetChar && (() => {
        const displayName = actionSheetChar.nickname?.trim() || actionSheetChar.name;
        const isHomeActive = actionSheetChar.id === activeCharId;
        const isFav = favoriteIds.has(actionSheetChar.id);
        const exprCount = resolveCharacterExpressionCount(actionSheetChar, expressionCountsByChar);
        const voiceLabel = resolveCharacterVoiceLabel(actionSheetChar, settings);
        const confirmingDelete = confirmDeleteCharId === actionSheetChar.id;

        return (
          <div
            data-testid="personas-action-sheet"
            className="absolute inset-0 z-40 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs"
            onClick={() => {
              setActionSheetCharId(null);
              setConfirmDeleteCharId(null);
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-[var(--kora-surface-modal)] border border-[var(--kora-border-strong)] shadow-2xl overflow-hidden pb-[max(1rem,var(--safe-bottom))]"
            >
              <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
                <div className="w-9 h-1 rounded-full bg-[var(--kora-border-strong)]" />
              </div>

              {/* Character Mini Header */}
              <div className="px-4 pt-3 pb-3.5 flex items-center gap-3 border-b border-[var(--kora-border)]">
                <div className="w-12 h-16 rounded-xl overflow-hidden shrink-0 border border-[var(--kora-border-strong)] bg-[var(--kora-surface-2)] flex items-center justify-center">
                  {actionSheetChar.avatar ? (
                    <img
                      src={actionSheetChar.avatar}
                      alt={displayName}
                      style={getAvatarImageStyle(actionSheetChar.avatarPosition)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-lg font-bold text-[var(--kora-text)]">
                      {displayName.slice(0, 1)}
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h3 className="text-[16px] font-bold text-[var(--kora-text)] truncate">
                      {displayName}
                    </h3>
                    {isHomeActive && (
                      <span className="px-1.5 py-0.5 rounded-md text-[12px] font-semibold bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] shrink-0">
                        홈 대표
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-[12px] text-[var(--kora-text-muted)]">
                    <span className="inline-flex items-center gap-1 truncate">
                      <Volume2 className="w-3 h-3 text-[var(--kora-accent-text)] shrink-0" />
                      <span className="truncate">{voiceLabel}</span>
                    </span>
                    <span className="shrink-0">·</span>
                    <span className="shrink-0 tabular-nums">
                      {exprCount > 0 ? `표정 ${exprCount}컷` : '기본 프로필'}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={isFav ? '즐겨찾기 해제' : '즐겨찾기'}
                  onClick={() => toggleFavorite(actionSheetChar.id)}
                  className={`w-8 h-8 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                    isFav
                      ? 'bg-rose-500/15 border-rose-400/40 text-rose-500 dark:text-rose-300'
                      : 'border-[var(--kora-border)] text-[var(--kora-text-muted)] hover:text-[var(--kora-text)]'
                  }`}
                >
                  <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
                </button>
              </div>

              {/* Primary CTA: 대화 시작 */}
              <div className="px-4 pt-3 pb-2">
                <button
                  type="button"
                  data-testid="personas-action-chat-btn"
                  onClick={() => {
                    setActionSheetCharId(null);
                    onChatWithCharacter(actionSheetChar.id);
                  }}
                  className="w-full h-10 rounded-xl text-[13.5px] font-semibold text-white inline-flex items-center justify-center gap-1.5 transition-opacity hover:opacity-95"
                  style={{
                    background:
                      'linear-gradient(135deg, var(--rona-emblem-from), var(--rona-emblem-to))',
                    boxShadow: '0 8px 20px -6px var(--rona-emblem-glow)',
                  }}
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>대화 시작</span>
                </button>
              </div>

              {/* Secondary Hairline-Divided Actions */}
              <div className="divide-y divide-[var(--kora-border)] px-2">
                <button
                  type="button"
                  data-testid="personas-action-home-btn"
                  onClick={() => {
                    setActionSheetCharId(null);
                    onSelectCharacter(actionSheetChar.id);
                  }}
                  className="w-full px-3 py-3 flex items-center justify-between gap-3 text-left rounded-xl hover:bg-black/[0.03] dark:hover:bg-white/[0.05] transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5 text-[13.5px] font-medium text-[var(--kora-text)]">
                    <Home className="w-4 h-4 text-[var(--kora-accent-text)]" />
                    <span>홈 대표 캐릭터로 설정</span>
                  </span>
                  {isHomeActive && (
                    <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--kora-accent-text)]">
                      <Check className="w-3.5 h-3.5" />
                      현재 대표
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  data-testid="personas-action-workshop-btn"
                  onClick={() => {
                    setActionSheetCharId(null);
                    if (onEditCharacterInWorkshop) {
                      onEditCharacterInWorkshop(actionSheetChar.id);
                    } else {
                      onOpenWorkshop();
                    }
                  }}
                  className="w-full px-3 py-3 flex items-center gap-2.5 text-left rounded-xl hover:bg-black/[0.03] dark:hover:bg-white/[0.05] transition-colors text-[13.5px] font-medium text-[var(--kora-text)]"
                >
                  <Pencil className="w-4 h-4 text-[var(--kora-text-secondary)]" />
                  <span>공방에서 편집</span>
                </button>

                {assetStudioInstalled && onOpenAssetStudio && (
                  <button
                    type="button"
                    data-testid="personas-action-asset-studio-btn"
                    onClick={() => {
                      setActionSheetCharId(null);
                      onOpenAssetStudio(actionSheetChar.id);
                    }}
                    className="w-full px-3 py-3 flex items-center gap-2.5 text-left rounded-xl hover:bg-black/[0.03] dark:hover:bg-white/[0.05] transition-colors text-[13.5px] font-medium text-[var(--kora-text)]"
                  >
                    <Palette className="w-4 h-4 text-[var(--kora-accent-text)]" />
                    <span>에셋 스튜디오 바로가기</span>
                  </button>
                )}

                {onAddCharacter && (
                  <button
                    type="button"
                    data-testid="personas-action-duplicate-btn"
                    onClick={() => void handleDuplicateCharacter(actionSheetChar)}
                    className="w-full px-3 py-3 flex items-center gap-2.5 text-left rounded-xl hover:bg-black/[0.03] dark:hover:bg-white/[0.05] transition-colors text-[13.5px] font-medium text-[var(--kora-text)]"
                  >
                    <Copy className="w-4 h-4 text-[var(--kora-text-secondary)]" />
                    <span>캐릭터 복제</span>
                  </button>
                )}

                {onDeleteCharacter && (
                  <div className="py-1">
                    {!confirmingDelete ? (
                      <button
                        type="button"
                        data-testid="personas-action-delete-btn"
                        onClick={() => setConfirmDeleteCharId(actionSheetChar.id)}
                        className="w-full px-3 py-2.5 flex items-center gap-2.5 text-left rounded-xl hover:bg-rose-500/10 transition-colors text-[13.5px] font-medium text-[var(--kora-danger)]"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>캐릭터 삭제</span>
                      </button>
                    ) : (
                      <div className="px-3 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-[var(--kora-danger)]">
                          대화 기록과 함께 삭제할까요?
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCharId(null)}
                            className="h-7 px-2.5 rounded-lg text-[12px] font-medium bg-[var(--kora-surface-subtle)] text-[var(--kora-text)]"
                          >
                            취소
                          </button>
                          <button
                            type="button"
                            data-testid="personas-action-delete-confirm-btn"
                            onClick={() => handleConfirmDelete(actionSheetChar)}
                            className="h-7 px-2.5 rounded-lg text-[12px] font-semibold bg-rose-600 text-white"
                          >
                            삭제
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ───────── 6. 하단 바텀시트 실시간 검색 (min-h-[44px] + 빠른 필터 칩) ───────── */}
      {searchSheetOpen && (
        <div
          data-testid="personas-search-sheet"
          className="absolute inset-0 z-40 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs"
          onClick={() => setSearchSheetOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-[var(--kora-surface-modal)] border border-[var(--kora-border-strong)] shadow-2xl overflow-hidden flex flex-col max-h-[82vh] pb-[max(0.75rem,var(--safe-bottom))]"
          >
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
              <div className="w-9 h-1 rounded-full bg-[var(--kora-border-strong)]" />
            </div>

            <div className="px-4 pt-2.5 pb-3 space-y-3 border-b border-[var(--kora-border)] shrink-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-[15px] font-semibold text-[var(--kora-text)]">
                    캐릭터 검색
                  </h2>
                  <span className="text-[12px] font-semibold tabular-nums text-[var(--kora-text-muted)]">
                    {searchResults.length}명
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="검색 닫기"
                  onClick={() => setSearchSheetOpen(false)}
                  className="w-8 h-8 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/10 flex items-center justify-center text-[var(--kora-text-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* min-h-[44px] Search Input */}
              <div className="relative">
                <Search className="w-4 h-4 text-[var(--kora-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="search"
                  data-testid="personas-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="이름, 한 줄 소개, #태그, 목소리 검색..."
                  className="kora-input w-full min-h-[44px] pl-10 pr-10 rounded-xl text-[14px] text-[var(--kora-text)] placeholder:text-[var(--kora-text-muted)]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="검색어 지우기"
                    onClick={() => {
                      setSearchQuery('');
                      searchInputRef.current?.focus();
                    }}
                    className="w-8 h-8 rounded-lg absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center justify-center text-[var(--kora-text-muted)] hover:text-[var(--kora-text)]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Quick Filter Chips: 전체 / 즐겨찾기 / 표정 보유 */}
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'all', label: '전체', count: characters.length },
                    { id: 'favorites', label: '즐겨찾기', count: favoriteTotalCount },
                    { id: 'expressions', label: '표정 보유', count: expressionTotalCount },
                  ] as const
                ).map((chip) => {
                  const selected = quickFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      data-testid={`personas-filter-${chip.id}`}
                      aria-pressed={selected}
                      onClick={() => setQuickFilter(chip.id)}
                      className={`h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                        selected
                          ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent-border)] text-[var(--kora-accent-text)]'
                          : 'bg-[var(--kora-surface-subtle)] border-[var(--kora-border)] text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
                      }`}
                    >
                      <span>{chip.label}</span>
                      <span className="text-[12px] opacity-80 tabular-nums">{chip.count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Live Search Results List */}
            <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-[var(--kora-border)]">
              {searchResults.length === 0 ? (
                <div className="py-10 px-4 text-center text-[12.5px] text-[var(--kora-text-muted)]">
                  조건에 맞는 캐릭터가 없습니다.
                </div>
              ) : (
                searchResults.map((char) => {
                  const displayName = char.nickname?.trim() || char.name;
                  const exprCount = resolveCharacterExpressionCount(char, expressionCountsByChar);
                  const voiceLabel = resolveCharacterVoiceLabel(char, settings);
                  const isFav = favoriteIds.has(char.id);
                  const isHomeActive = char.id === activeCharId;

                  return (
                    <button
                      key={char.id}
                      type="button"
                      data-testid={`personas-search-result-${char.id}`}
                      onClick={() => handleSelectSearchResult(char.id)}
                      className="w-full px-4 py-2.5 flex items-center gap-3 text-left hover:bg-black/[0.03] dark:hover:bg-white/[0.05] transition-colors"
                    >
                      <div className="w-10 h-14 rounded-xl overflow-hidden shrink-0 border border-[var(--kora-border-strong)] bg-[var(--kora-surface-2)] flex items-center justify-center">
                        {char.avatar ? (
                          <img
                            src={char.avatar}
                            alt={displayName}
                            loading="lazy"
                            style={getAvatarImageStyle(char.avatarPosition)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-sm font-bold text-[var(--kora-text)]">
                            {displayName.slice(0, 1)}
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[14px] font-semibold text-[var(--kora-text)] truncate">
                            {displayName}
                          </span>
                          {isHomeActive && (
                            <span className="px-1.5 py-0.5 rounded text-[12px] font-semibold bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] shrink-0">
                              대표
                            </span>
                          )}
                          {isFav && (
                            <Heart className="w-3.5 h-3.5 text-rose-400 fill-current shrink-0" />
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-[var(--kora-text-muted)]">
                          <span className="truncate">{voiceLabel}</span>
                          <span>·</span>
                          <span className="shrink-0 tabular-nums">
                            {exprCount > 0 ? `표정 ${exprCount}컷` : '기본 프로필'}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[12px] text-[var(--kora-text-secondary)] truncate">
                          {resolveCharacterIntro(char)}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
