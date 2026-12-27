import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  LayoutGrid,
  Pin,
  PinOff,
  Store,
  X,
} from 'lucide-react';
import type { KoraCartridge } from '../types/cartridge';
import type { RonaModuleSlot } from '../sdk/ronaSdkTypes';
import { getBuiltinCartridgeIconPath } from '../utils/cartridgeStore';
import { getWorkspaceBadgeMeta } from '../utils/workspaceBadgeMeta';
import { useOverlayBackHandler } from '../utils/backNavigation';
import {
  filterUserMiniAppPacks,
  getShortLauncherAppName,
  loadMiniAppLauncherState,
  mergeIntoFolder,
  reconcileLauncherItems,
  removeAppFromFolderItem,
  renameFolderItem,
  resolveHomePinnedPacks,
  saveMiniAppLauncherState,
  toggleHomePinnedApp,
  ungroupFolderItem,
  type LauncherGridCols,
  type MiniAppLauncherState,
} from '../utils/miniAppLauncherStore';
import { CartridgeIcon, WorkspaceBrandIcon } from './CartridgeIcon';
import { CartridgeVaultModal } from './CartridgeVaultModal';

interface MiniAppsLauncherViewProps {
  cartridges: KoraCartridge[];
  initialMode?: 'apps' | 'store';
  onBack: () => void;
  onLaunchCartridge: (pack: KoraCartridge) => void;
  onToggleMount: (id: string) => void;
  onAddCartridge: (pack: KoraCartridge) => void;
  onDeleteCartridge: (id: string) => void;
  onOpenSlot?: (slot: RonaModuleSlot) => void;
  onOpenRisu?: () => void;
  onOpenMiniApp?: (extensionId: string) => void;
}

function renderSquircleIcon(
  pack: KoraCartridge,
  size: 'normal' | 'compact' | 'mini'
): React.ReactNode {
  const badge = getWorkspaceBadgeMeta(pack.kind, pack.accent);
  const dedicatedIconSrc = getBuiltinCartridgeIconPath(pack);
  const useDedicatedIcon =
    Boolean(dedicatedIconSrc) &&
    (!pack.iconDataUrl || pack.iconDataUrl === dedicatedIconSrc);

  if (useDedicatedIcon && dedicatedIconSrc) {
    if (size === 'mini') {
      return (
        <img
          src={dedicatedIconSrc}
          alt={pack.name}
          draggable={false}
          className="w-3.5 h-3.5 object-contain select-none"
        />
      );
    }
    return (
      <WorkspaceBrandIcon
        src={dedicatedIconSrc}
        variant={
          pack.kind === 'builtin_sd_studio' || pack.id === 'pack-sd-studio' ? 'lana' : 'risu'
        }
        size={size === 'compact' ? 'nav' : 'tile'}
      />
    );
  }

  if (pack.iconDataUrl) {
    return (
      <img
        src={pack.iconDataUrl}
        alt={pack.name}
        draggable={false}
        className={
          size === 'mini'
            ? 'w-3.5 h-3.5 object-contain select-none'
            : size === 'compact'
              ? 'w-6 h-6 object-contain select-none'
              : 'w-7 h-7 object-contain select-none'
        }
      />
    );
  }

  const glyphClass =
    size === 'mini' ? 'w-3 h-3' : size === 'compact' ? 'w-5 h-5' : 'w-6 h-6';

  return (
    <span style={{ color: badge.bg }}>
      <CartridgeIcon icon={pack.icon} className={glyphClass} />
    </span>
  );
}

export const MiniAppsLauncherView: React.FC<MiniAppsLauncherViewProps> = ({
  cartridges,
  initialMode = 'apps',
  onBack,
  onLaunchCartridge,
  onToggleMount,
  onAddCartridge,
  onDeleteCartridge,
  onOpenSlot,
  onOpenRisu,
  onOpenMiniApp,
}) => {
  const [viewMode, setViewMode] = useState<'apps' | 'store'>(initialMode);
  const [gridSettingsOpen, setGridSettingsOpen] = useState(false);
  const [launcherState, setLauncherState] = useState<MiniAppLauncherState>(() =>
    loadMiniAppLauncherState()
  );
  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  const [mergeSourceAppId, setMergeSourceAppId] = useState<string | null>(null);
  const [hoverDropTargetId, setHoverDropTargetId] = useState<string | null>(null);
  const [pinEditMode, setPinEditMode] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);
  const pointerDragAppIdRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setViewMode(initialMode);
  }, [initialMode]);

  useOverlayBackHandler(Boolean(openFolderId), () => setOpenFolderId(null));
  useOverlayBackHandler(Boolean(mergeSourceAppId) && !openFolderId, () => {
    setMergeSourceAppId(null);
    setHoverDropTargetId(null);
  });
  useOverlayBackHandler(pinEditMode && !openFolderId && !mergeSourceAppId, () => {
    setPinEditMode(false);
  });

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastMsg(null);
    }, 2200);
  }, []);

  const installedPacks = useMemo(() => filterUserMiniAppPacks(cartridges), [cartridges]);
  const packMap = useMemo(() => new Map(installedPacks.map((p) => [p.id, p])), [installedPacks]);

  const reconciledItems = useMemo(
    () => reconcileLauncherItems(launcherState.items, installedPacks),
    [launcherState.items, installedPacks]
  );

  const pinnedIdSet = useMemo(
    () => new Set(resolveHomePinnedPacks(launcherState, installedPacks).map((p) => p.id)),
    [launcherState, installedPacks]
  );

  const persistState = useCallback((updater: (prev: MiniAppLauncherState) => MiniAppLauncherState) => {
    setLauncherState((prev) => {
      const next = updater(prev);
      saveMiniAppLauncherState(next);
      window.dispatchEvent(new Event('rona:launcher-layout-changed'));
      return next;
    });
  }, []);

  const handleSetGridCols = (cols: LauncherGridCols) => {
    persistState((prev) => ({ ...prev, gridCols: cols }));
    showToast(`${cols}열 배열로 변경했습니다.`);
  };

  const handleMerge = useCallback(
    (sourceAppId: string, targetId: string) => {
      if (!sourceAppId || !targetId || sourceAppId === targetId) return;
      const targetItem = reconciledItems.find((x) => x.id === targetId);
      const { items: nextItems, createdOrUpdatedFolderId } = mergeIntoFolder(
        reconciledItems,
        sourceAppId,
        targetId
      );
      if (!createdOrUpdatedFolderId) return;
      persistState((prev) => ({ ...prev, items: nextItems }));
      setMergeSourceAppId(null);
      setHoverDropTargetId(null);
      if (targetItem?.type === 'folder') {
        showToast(`"${targetItem.name}" 폴더에 추가했습니다.`);
      } else {
        setOpenFolderId(createdOrUpdatedFolderId);
        showToast('새 폴더를 생성했습니다.');
      }
    },
    [reconciledItems, persistState, showToast]
  );

  const handleRenameFolder = (folderId: string, nextName: string) => {
    persistState((prev) => ({
      ...prev,
      items: renameFolderItem(reconcileLauncherItems(prev.items, installedPacks), folderId, nextName),
    }));
  };

  const handleUngroupFolder = (folderId: string) => {
    persistState((prev) => ({
      ...prev,
      items: ungroupFolderItem(reconcileLauncherItems(prev.items, installedPacks), folderId),
    }));
    setOpenFolderId(null);
    showToast('폴더를 풀었습니다.');
  };

  const handleRemoveFromFolder = (folderId: string, appId: string) => {
    const res = removeAppFromFolderItem(reconciledItems, folderId, appId);
    persistState((prev) => ({ ...prev, items: res.items }));
    if (!res.folderStillExists) {
      setOpenFolderId(null);
    }
    showToast('앱을 폴더 밖으로 꺼냈습니다.');
  };

  const handleTogglePin = (appId: string) => {
    const res = toggleHomePinnedApp(launcherState, appId, installedPacks);
    if (res.limitReached) {
      showToast('홈 고정앱은 최대 5개까지 등록할 수 있습니다.');
      return;
    }
    persistState(() => res.state);
    const pack = packMap.get(appId);
    const label = pack ? getShortLauncherAppName(pack) : '앱';
    showToast(res.pinned ? `${label}을(를) 홈에 고정했습니다.` : `${label} 홈 고정을 해제했습니다.`);
  };

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const resolveDropIdAtPoint = (clientX: number, clientY: number): string | null => {
    if (typeof document.elementsFromPoint !== 'function') return null;
    const els = document.elementsFromPoint(clientX, clientY);
    for (const el of els) {
      const target = el instanceof HTMLElement ? el.closest<HTMLElement>('[data-launcher-drop-id]') : null;
      if (target?.dataset.launcherDropId) {
        return target.dataset.launcherDropId;
      }
    }
    return null;
  };

  const openFolder = useMemo(
    () =>
      openFolderId
        ? reconciledItems.find(
            (x): x is Extract<typeof x, { type: 'folder' }> =>
              x.type === 'folder' && x.id === openFolderId
          ) || null
        : null,
    [openFolderId, reconciledItems]
  );

  const gridCols = launcherState.gridCols;
  const gridClass =
    gridCols === 5 ? 'grid-cols-5 gap-y-4 gap-x-2' : 'grid-cols-4 gap-y-5 gap-x-3';
  const iconBoxSize =
    gridCols === 5 ? 'w-12 h-12 rounded-[15px]' : 'w-14 h-14 rounded-[18px]';
  const selectedSourcePack = mergeSourceAppId ? packMap.get(mergeSourceAppId) || null : null;
  const selectedSourcePinned = mergeSourceAppId ? pinnedIdSet.has(mergeSourceAppId) : false;

  return (
    <div data-testid="miniapps-screen" className="h-full flex flex-col overflow-hidden relative">
      {/* Sticky Translucent Glass Header */}
      <header className="sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div className="max-w-2xl mx-auto h-13 px-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (viewMode === 'store' && initialMode === 'apps') {
                  setViewMode('apps');
                  return;
                }
                onBack();
              }}
              aria-label="뒤로 가기"
              className="w-8 h-8 -ml-1 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/10 flex items-center justify-center text-[var(--kora-text)] shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <h1 className="text-[15px] font-semibold text-[var(--kora-text)] truncate">
              {viewMode === 'store' ? '스토어' : '미니앱'}
            </h1>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {viewMode === 'apps' && (
              <>
                <button
                  type="button"
                  data-testid="miniapps-pin-edit-btn"
                  aria-label={pinEditMode ? '홈 고정 편집 완료' : '홈 고정 편집'}
                  title="홈 화면 고정앱 편집 (최대 5개)"
                  onClick={() => {
                    setMergeSourceAppId(null);
                    setHoverDropTargetId(null);
                    setPinEditMode((v) => !v);
                  }}
                  className={`h-8 px-2 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1 transition-colors ${
                    pinEditMode
                      ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                      : 'text-[var(--kora-text-secondary)] hover:bg-black/[0.06] dark:hover:bg-white/10'
                  }`}
                >
                  <Pin className="w-3.5 h-3.5 shrink-0" />
                  <span className="tabular-nums">
                    {pinEditMode ? `완료 (${pinnedIdSet.size}/5)` : `고정 ${pinnedIdSet.size}/5`}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="miniapps-grid-settings-btn"
                  aria-label="배열 설정"
                  title="배열 설정"
                  onClick={() => setGridSettingsOpen((v) => !v)}
                  className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                    gridSettingsOpen
                      ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                      : 'text-[var(--kora-text-secondary)] hover:bg-black/[0.06] dark:hover:bg-white/10'
                  }`}
                >
                  <LayoutGrid className="w-4 h-4" />
                </button>
              </>
            )}
            <button
              type="button"
              data-testid="miniapps-store-toggle-btn"
              onClick={() => {
                setMergeSourceAppId(null);
                setHoverDropTargetId(null);
                setGridSettingsOpen(false);
                setPinEditMode(false);
                setViewMode((m) => (m === 'store' ? 'apps' : 'store'));
              }}
              className={`h-8 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                viewMode === 'store'
                  ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                  : 'bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] text-[var(--kora-accent-text)]'
              }`}
            >
              <Store className="w-3.5 h-3.5" />
              <span>{viewMode === 'store' ? '내 앱 보기' : '스토어'}</span>
            </button>
          </div>
        </div>
      </header>

      {viewMode === 'store' ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <CartridgeVaultModal
            open
            inline
            hideHeader
            cartridges={cartridges}
            onClose={() => setViewMode('apps')}
            onToggleMount={onToggleMount}
            onAddCartridge={onAddCartridge}
            onDeleteCartridge={onDeleteCartridge}
            onOpenSlot={onOpenSlot}
            onOpenRisu={onOpenRisu}
            onOpenMiniApp={onOpenMiniApp}
          />
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto overscroll-contain">
          <div className="max-w-2xl mx-auto px-4 pt-3.5 pb-[max(2.5rem,var(--safe-bottom))] space-y-4">
            {/* Grid Column Layout Bar (4열 / 5열 Persistent Setting) */}
            {gridSettingsOpen && (
              <div
                data-testid="miniapps-grid-settings-panel"
                className="rona-glass-card rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2"
              >
                <span className="text-xs font-medium text-[var(--kora-text-secondary)]">
                  아이콘 배열
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="miniapps-cols-4"
                    onClick={() => handleSetGridCols(4)}
                    className={`h-7 px-3 rounded-lg text-xs font-semibold transition-colors ${
                      gridCols === 4
                        ? 'bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] text-[var(--kora-accent-text)]'
                        : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-muted)]'
                    }`}
                  >
                    4열
                  </button>
                  <button
                    type="button"
                    data-testid="miniapps-cols-5"
                    onClick={() => handleSetGridCols(5)}
                    className={`h-7 px-3 rounded-lg text-xs font-semibold transition-colors ${
                      gridCols === 5
                        ? 'bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] text-[var(--kora-accent-text)]'
                        : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-muted)]'
                    }`}
                  >
                    5열
                  </button>
                </div>
              </div>
            )}

            {/* Helper / Selection Context Bar */}
            {reconciledItems.length > 0 && (
              <div className="flex items-center justify-between gap-2 px-1 min-h-[28px]">
                <span className="text-[11px] text-[var(--kora-text-muted)] truncate">
                  {pinEditMode
                    ? `홈 고정 편집 중 (${pinnedIdSet.size}/5) · 아이콘을 탭해 고정/해제`
                    : mergeSourceAppId
                      ? `"${selectedSourcePack ? getShortLauncherAppName(selectedSourcePack) : '앱'}" 선택됨 · 겹칠 앱을 탭하거나 홈에 고정`
                      : '아이콘을 길게 눌러 홈에 고정하거나 드래그해 폴더 생성'}
                </span>
                {mergeSourceAppId && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      data-testid="miniapps-pin-toggle-btn"
                      onClick={() => handleTogglePin(mergeSourceAppId)}
                      className="h-8 px-2.5 rounded-lg bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] text-[var(--kora-accent-text)] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      {selectedSourcePinned ? (
                        <>
                          <PinOff className="w-3 h-3 shrink-0" />
                          <span>홈 고정 해제</span>
                        </>
                      ) : (
                        <>
                          <Pin className="w-3 h-3 shrink-0" />
                          <span>홈에 고정</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMergeSourceAppId(null);
                        setHoverDropTargetId(null);
                      }}
                      className="h-8 px-2.5 rounded-lg bg-rose-500/15 text-rose-500 dark:text-rose-400 text-[11px] font-semibold"
                    >
                      취소
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Smartphone Icon + Name Grid (Zero Description Cards) */}
            {reconciledItems.length === 0 ? (
              <div className="rona-glass-card rounded-2xl p-6 text-center space-y-3 mt-4">
                <p className="text-xs text-[var(--kora-text-secondary)]">
                  설치된 미니앱이 없습니다. 스토어에서 보이스, 프리셋, 공방 등을 설치해 보세요.
                </p>
                <button
                  type="button"
                  onClick={() => setViewMode('store')}
                  className="h-9 px-4 rounded-xl bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Store className="w-3.5 h-3.5" />
                  <span>스토어 열기</span>
                </button>
              </div>
            ) : (
              <div
                data-testid="miniapps-icon-grid"
                data-grid-cols={gridCols}
                className={`grid ${gridClass} pt-1`}
              >
                {reconciledItems.map((item) => {
                  if (item.type === 'folder') {
                    const folderPacks = item.appIds
                      .map((id) => packMap.get(id))
                      .filter((p): p is KoraCartridge => Boolean(p));
                    const isHoverTarget = hoverDropTargetId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`launcher-folder-${item.id}`}
                        data-launcher-drop-id={item.id}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setHoverDropTargetId(item.id);
                        }}
                        onDragLeave={() => {
                          setHoverDropTargetId((cur) => (cur === item.id ? null : cur));
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const fromId =
                            e.dataTransfer.getData('text/plain') || mergeSourceAppId || '';
                          handleMerge(fromId, item.id);
                        }}
                        onClick={() => {
                          if (mergeSourceAppId) {
                            handleMerge(mergeSourceAppId, item.id);
                          } else {
                            setOpenFolderId(item.id);
                          }
                        }}
                        className="flex flex-col items-center gap-1.5 group focus:outline-none select-none"
                      >
                        <div
                          className={`${iconBoxSize} bg-black/[0.06] dark:bg-white/[0.08] border border-[var(--kora-border-strong)] backdrop-blur-md p-1.5 grid grid-cols-2 gap-1 transition-all group-active:scale-95 ${
                            isHoverTarget || mergeSourceAppId
                              ? 'ring-2 ring-[var(--kora-accent)] scale-105'
                              : ''
                          }`}
                        >
                          {folderPacks.slice(0, 4).map((sub) => (
                            <div
                              key={sub.id}
                              className="rounded-md flex items-center justify-center overflow-hidden"
                              style={{
                                background: `linear-gradient(135deg, ${sub.accent}33, ${sub.accent}18)`,
                              }}
                            >
                              {renderSquircleIcon(sub, 'mini')}
                            </div>
                          ))}
                        </div>
                        <span className="text-[11.5px] font-medium text-[var(--kora-text)] truncate w-full text-center leading-tight">
                          {item.name}
                        </span>
                      </button>
                    );
                  }

                  const pack = packMap.get(item.id);
                  if (!pack) return null;
                  const label = getShortLauncherAppName(pack);
                  const isSource = mergeSourceAppId === item.id;
                  const isHoverTarget =
                    hoverDropTargetId === item.id && mergeSourceAppId !== item.id;
                  const isPinned = pinnedIdSet.has(item.id);

                  return (
                    <button
                      key={item.id}
                      type="button"
                      draggable
                      data-testid={`launcher-app-${item.id}`}
                      data-launcher-drop-id={item.id}
                      onContextMenu={(e) => e.preventDefault()}
                      onPointerDown={(e) => {
                        if (e.button === 2) return;
                        longPressTriggeredRef.current = false;
                        clearLongPressTimer();
                        longPressTimerRef.current = window.setTimeout(() => {
                          longPressTriggeredRef.current = true;
                          pointerDragAppIdRef.current = item.id;
                          setMergeSourceAppId(item.id);
                        }, 420);
                      }}
                      onPointerMove={(e) => {
                        if (pointerDragAppIdRef.current !== item.id) return;
                        const dropId = resolveDropIdAtPoint(e.clientX, e.clientY);
                        setHoverDropTargetId(dropId && dropId !== item.id ? dropId : null);
                      }}
                      onPointerUp={(e) => {
                        clearLongPressTimer();
                        if (pointerDragAppIdRef.current === item.id) {
                          const dropId = resolveDropIdAtPoint(e.clientX, e.clientY);
                          pointerDragAppIdRef.current = null;
                          setHoverDropTargetId(null);
                          if (dropId && dropId !== item.id) {
                            handleMerge(item.id, dropId);
                          }
                        }
                      }}
                      onPointerCancel={() => {
                        clearLongPressTimer();
                        pointerDragAppIdRef.current = null;
                        setHoverDropTargetId(null);
                      }}
                      onDragStart={(e) => {
                        clearLongPressTimer();
                        setMergeSourceAppId(item.id);
                        e.dataTransfer.setData('text/plain', item.id);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (mergeSourceAppId && mergeSourceAppId !== item.id) {
                          setHoverDropTargetId(item.id);
                        }
                      }}
                      onDragLeave={() => {
                        setHoverDropTargetId((cur) => (cur === item.id ? null : cur));
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const fromId =
                          e.dataTransfer.getData('text/plain') || mergeSourceAppId || '';
                        handleMerge(fromId, item.id);
                      }}
                      onDragEnd={() => {
                        setHoverDropTargetId(null);
                      }}
                      onClick={() => {
                        if (longPressTriggeredRef.current) {
                          longPressTriggeredRef.current = false;
                          return;
                        }
                        if (pinEditMode) {
                          handleTogglePin(item.id);
                          return;
                        }
                        if (mergeSourceAppId) {
                          if (mergeSourceAppId === item.id) {
                            setMergeSourceAppId(null);
                            setHoverDropTargetId(null);
                          } else {
                            handleMerge(mergeSourceAppId, item.id);
                          }
                          return;
                        }
                        onLaunchCartridge(pack);
                      }}
                      className="flex flex-col items-center gap-1.5 group focus:outline-none select-none"
                    >
                      <div
                        className={`relative ${iconBoxSize} border backdrop-blur-md flex items-center justify-center shadow-md transition-all group-active:scale-95 ${
                          isSource
                            ? 'ring-2 ring-white scale-105'
                            : isHoverTarget
                              ? 'ring-2 ring-[var(--kora-accent)] scale-105'
                              : pinEditMode && isPinned
                                ? 'ring-2 ring-[var(--kora-accent)]'
                                : mergeSourceAppId
                                  ? 'ring-1 ring-white/25'
                                  : ''
                        }`}
                        style={{
                          background: `linear-gradient(145deg, ${pack.accent}2e, ${pack.accent}14)`,
                          borderColor: `${pack.accent}44`,
                        }}
                      >
                        {renderSquircleIcon(pack, gridCols === 5 ? 'compact' : 'normal')}
                        {isPinned ? (
                          <span
                            data-testid={`launcher-pin-badge-${item.id}`}
                            title="홈에 고정됨"
                            className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] ring-2 ring-[var(--kora-bg)] flex items-center justify-center shadow-sm"
                          >
                            <Pin className="w-2.5 h-2.5" strokeWidth={2.4} />
                          </span>
                        ) : pinEditMode ? (
                          <span
                            title="탭하여 홈에 고정"
                            className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-black/35 dark:bg-white/20 text-white ring-2 ring-[var(--kora-bg)] flex items-center justify-center"
                          >
                            <Pin className="w-2.5 h-2.5 opacity-80" strokeWidth={2.2} />
                          </span>
                        ) : null}
                      </div>
                      <span className="text-[11.5px] font-medium text-[var(--kora-text)] truncate w-full text-center leading-tight">
                        {label}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Translucent Glass Folder Popup */}
      {openFolder && (
        <div
          data-testid="launcher-folder-modal"
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-md flex items-center justify-center p-5"
          onClick={() => setOpenFolderId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${openFolder.name} 폴더`}
            className="w-full max-w-[320px] rounded-3xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] backdrop-blur-xl p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <input
                type="text"
                data-testid="folder-name-input"
                aria-label="폴더 이름"
                value={openFolder.name}
                onChange={(e) => handleRenameFolder(openFolder.id, e.target.value)}
                className="flex-1 min-w-0 bg-transparent text-[15px] font-semibold text-[var(--kora-text)] focus:outline-none border-b border-transparent focus:border-[var(--kora-accent)] pb-0.5"
              />
              <button
                type="button"
                aria-label="폴더 닫기"
                onClick={() => setOpenFolderId(null)}
                className="w-7 h-7 rounded-full bg-black/[0.06] dark:bg-white/10 text-[var(--kora-text-secondary)] flex items-center justify-center shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-4 py-1">
              {openFolder.appIds.map((subId) => {
                const sub = packMap.get(subId);
                if (!sub) return null;
                const subLabel = getShortLauncherAppName(sub);
                const subPinned = pinnedIdSet.has(sub.id);
                return (
                  <div key={sub.id} className="relative flex flex-col items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setOpenFolderId(null);
                        onLaunchCartridge(sub);
                      }}
                      className="flex flex-col items-center gap-1.5 w-full focus:outline-none group"
                    >
                      <div
                        className="w-12 h-12 rounded-2xl border flex items-center justify-center transition-transform group-active:scale-95"
                        style={{
                          background: `linear-gradient(145deg, ${sub.accent}2e, ${sub.accent}14)`,
                          borderColor: `${sub.accent}44`,
                        }}
                      >
                        {renderSquircleIcon(sub, 'compact')}
                      </div>
                      <span className="text-[11px] font-medium text-[var(--kora-text)] truncate w-full text-center">
                        {subLabel}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={subPinned ? `${subLabel} 홈 고정 해제` : `${subLabel} 홈에 고정`}
                      title={subPinned ? '홈 고정 해제' : '홈에 고정'}
                      onClick={() => handleTogglePin(sub.id)}
                      className={`absolute -top-1 left-1 w-5 h-5 rounded-full flex items-center justify-center transition-colors ${
                        subPinned
                          ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                          : 'bg-black/45 dark:bg-white/15 text-white hover:bg-[var(--kora-accent)]'
                      }`}
                    >
                      <Pin className="w-2.5 h-2.5" strokeWidth={2.4} />
                    </button>
                    <button
                      type="button"
                      aria-label={`${subLabel} 폴더에서 꺼내기`}
                      title="폴더에서 꺼내기"
                      onClick={() => handleRemoveFromFolder(openFolder.id, sub.id)}
                      className="absolute -top-1 right-1 w-5 h-5 rounded-full bg-black/50 dark:bg-white/15 text-white flex items-center justify-center hover:bg-rose-500 transition-colors"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              data-testid="folder-ungroup-btn"
              onClick={() => handleUngroupFolder(openFolder.id)}
              className="w-full h-9 rounded-xl text-xs font-medium bg-black/[0.05] dark:bg-white/[0.08] text-[var(--kora-text-secondary)] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] transition-colors"
            >
              폴더 풀기
            </button>
          </div>
        </div>
      )}

      {/* Subtle Toast */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed bottom-6 inset-x-4 z-50 flex justify-center"
        >
          <div className="px-3.5 py-2 rounded-xl text-xs font-medium bg-slate-900/95 border border-white/15 text-slate-100 shadow-xl backdrop-blur-md">
            {toastMsg}
          </div>
        </div>
      )}
    </div>
  );
};
