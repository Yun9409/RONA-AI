import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  CloudDownload,
  LayoutGrid,
  Pin,
  PinOff,
  RefreshCw,
  Store,
  X,
} from 'lucide-react';
import type { KoraCartridge } from '../types/cartridge';
import type {
  RonaInstalledModuleRecord,
  RonaModuleSlot,
  RonaOtaModuleCatalogEntry,
} from '../sdk/ronaSdkTypes';
import {
  clearRonaModuleUserRemoved,
  getInstalledRonaModules,
  installRonaModuleFromOta,
  loadCachedOtaModuleCatalog,
  refreshOtaModuleCatalog,
  subscribeRonaModules,
} from '../sdk/ronaExtensionStore';
import {
  buildCartridgeFromRonaModule,
  getBuiltinCartridgeIconPath,
} from '../utils/cartridgeStore';
import {
  checkUnifiedPlatformOtaUpdates,
  clearGlobalOtaDownloadTerminalState,
  fetchLatestTagDataRelease,
  getInstalledTagDataPackage,
  hasTagDataPackageUpdate,
  installOrUpdateTagDataPackage,
  startGlobalModuleOtaInstall,
  type RonaTagDataPackageMeta,
  type RonaTagDataRemoteRelease,
  type UnifiedPlatformOtaState,
} from '../utils/componentUpdater';
import { isDesktopApp, isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';
import { getWorkspaceBadgeMeta } from '../utils/workspaceBadgeMeta';
import { useOverlayBackHandler } from '../utils/backNavigation';
import {
  filterUserMiniAppPacks,
  getShortLauncherAppName,
  loadMiniAppLauncherState,
  MAX_HOME_PINNED_APPS,
  mergeIntoFolder,
  moveHomePinnedApp,
  reconcileLauncherItems,
  removeAppFromFolderItem,
  renameFolderItem,
  reorderLauncherItem,
  resolveHomePinnedPacks,
  resolveInstalledMiniAppUpdates,
  saveMiniAppLauncherState,
  toggleHomePinnedApp,
  ungroupFolderItem,
  type LauncherGridCols,
  type MiniAppLauncherState,
  type MiniAppUpdateDescriptor,
} from '../utils/miniAppLauncherStore';
import {
  WorkspaceBrandIcon,
  WorkspaceOutlineIcon,
  type WorkspaceBrandIconSize,
} from './CartridgeIcon';
import { CartridgeVaultModal } from './CartridgeVaultModal';
import { CountUpNumber } from './MotionPrimitives';

const RISU_MANIFEST_URL =
  'https://github.com/Yun9409/rona-mod-risu-bridge/releases/download/risu-latest/risu-version.json';

interface MiniAppsLauncherViewProps {
  active?: boolean;
  cartridges: KoraCartridge[];
  allCartridges?: KoraCartridge[];
  initialMode?: 'apps' | 'store';
  onBack: () => void;
  onLaunchCartridge: (pack: KoraCartridge) => void;
  onToggleMount: (id: string) => void;
  onSetCartridgeMounted?: (id: string, mounted: boolean) => void;
  onAddCartridge: (pack: KoraCartridge) => void;
  onDeleteCartridge: (id: string) => void;
  onOpenSlot?: (slot: RonaModuleSlot) => void;
  onOpenRisu?: () => void;
  onOpenMiniApp?: (extensionId: string) => void;
}

function renderUnifiedAppIcon(
  pack: KoraCartridge,
  size: WorkspaceBrandIconSize,
  className = ''
): React.ReactNode {
  const badge = getWorkspaceBadgeMeta(pack.kind, pack.accent);
  const dedicatedIconSrc = getBuiltinCartridgeIconPath(pack);
  const useDedicatedIcon =
    Boolean(dedicatedIconSrc) &&
    (!pack.iconDataUrl || pack.iconDataUrl === dedicatedIconSrc);

  if (useDedicatedIcon && dedicatedIconSrc) {
    return (
      <WorkspaceBrandIcon
        src={dedicatedIconSrc}
        variant={
          pack.kind === 'builtin_sd_studio' || pack.id === 'pack-sd-studio' ? 'lana' : 'risu'
        }
        size={size}
        alt={pack.name}
        className={className}
      />
    );
  }

  return (
    <WorkspaceOutlineIcon
      accent={badge.bg}
      size={size}
      icon={pack.icon}
      customImageSrc={pack.iconDataUrl}
      className={className}
    />
  );
}

export const MiniAppsLauncherView: React.FC<MiniAppsLauncherViewProps> = ({
  active = true,
  cartridges,
  allCartridges,
  initialMode = 'apps',
  onBack,
  onLaunchCartridge,
  onToggleMount,
  onSetCartridgeMounted,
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
  const [hoverDropZone, setHoverDropZone] = useState<{
    targetId: string;
    mode: 'before' | 'merge' | 'after';
  } | null>(null);
  const setHoverDropTargetId = useCallback((next: string | null | ((cur: string | null) => string | null)) => {
    setHoverDropZone((prev) => {
      const resolved = typeof next === 'function' ? next(prev?.targetId ?? null) : next;
      return resolved ? { targetId: resolved, mode: 'merge' } : null;
    });
  }, []);
  const [pinEditorOpen, setPinEditorOpen] = useState(false);
  const [pinLimitHint, setPinLimitHint] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Direct mini-app update state (no need to enter Store for updates)
  const [installedModules, setInstalledModules] = useState<RonaInstalledModuleRecord[]>(() =>
    getInstalledRonaModules()
  );
  const [moduleCatalog, setModuleCatalog] = useState<RonaOtaModuleCatalogEntry[]>(
    () => loadCachedOtaModuleCatalog()?.modules || []
  );
  const [installedTagData, setInstalledTagData] = useState<RonaTagDataPackageMeta | null>(() =>
    getInstalledTagDataPackage()
  );
  const [remoteTagData, setRemoteTagData] = useState<RonaTagDataRemoteRelease | null>(null);
  const [platformUpdateState, setPlatformUpdateState] = useState<UnifiedPlatformOtaState | null>(
    null
  );
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updatingPackId, setUpdatingPackId] = useState<string | null>(null);
  const [updatingAll, setUpdatingAll] = useState(false);
  const [updateSheetOpen, setUpdateSheetOpen] = useState(false);

  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);
  const pointerDragAppIdRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setViewMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    return subscribeRonaModules(setInstalledModules);
  }, []);

  useOverlayBackHandler(updateSheetOpen && !pinEditorOpen && !openFolderId, () =>
    setUpdateSheetOpen(false)
  );
  useOverlayBackHandler(pinEditorOpen, () => {
    setPinEditorOpen(false);
    setPinLimitHint(null);
  });
  useOverlayBackHandler(Boolean(openFolderId) && !pinEditorOpen, () => setOpenFolderId(null));
  useOverlayBackHandler(Boolean(mergeSourceAppId) && !openFolderId && !pinEditorOpen, () => {
    setMergeSourceAppId(null);
    setHoverDropTargetId(null);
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
    }, 2400);
  }, []);

  const handleCheckUpdates = useCallback(
    async (silent = false) => {
      setCheckingUpdates(true);
      try {
        const [cat, tagRel, platState] = await Promise.all([
          refreshOtaModuleCatalog().catch(() => loadCachedOtaModuleCatalog()),
          fetchLatestTagDataRelease().catch(() => null),
          checkUnifiedPlatformOtaUpdates().catch(() => null),
        ]);
        if (cat?.modules) setModuleCatalog(cat.modules);
        if (tagRel) setRemoteTagData(tagRel);
        if (platState) setPlatformUpdateState(platState);
        setInstalledTagData(getInstalledTagDataPackage());
        setInstalledModules(getInstalledRonaModules());
        if (!silent) {
          showToast('설치된 미니앱 업데이트를 확인했습니다.');
        }
      } catch {
        if (!silent) {
          showToast('업데이트 확인에 실패했습니다. 네트워크를 확인해 주세요.');
        }
      } finally {
        setCheckingUpdates(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (active && viewMode === 'apps') {
      void handleCheckUpdates(true);
    }
  }, [active, viewMode, handleCheckUpdates]);

  useEffect(() => {
    const onInstalledChange = () => {
      if (active && viewMode === 'apps') {
        void handleCheckUpdates(true);
      }
    };
    window.addEventListener('rona:modules-changed', onInstalledChange);
    window.addEventListener('rona:risu-ota-changed', onInstalledChange);
    return () => {
      window.removeEventListener('rona:modules-changed', onInstalledChange);
      window.removeEventListener('rona:risu-ota-changed', onInstalledChange);
    };
  }, [active, viewMode, handleCheckUpdates]);

  const installedPacks = useMemo(() => filterUserMiniAppPacks(cartridges), [cartridges]);
  const packMap = useMemo(() => new Map(installedPacks.map((p) => [p.id, p])), [installedPacks]);

  const reconciledItems = useMemo(
    () => reconcileLauncherItems(launcherState.items, installedPacks),
    [launcherState.items, installedPacks]
  );

  const pinnedApps = useMemo(
    () => resolveHomePinnedPacks(launcherState, installedPacks, MAX_HOME_PINNED_APPS),
    [launcherState, installedPacks]
  );

  const pinnedIdSet = useMemo(() => new Set(pinnedApps.map((p) => p.id)), [pinnedApps]);

  const updatesByPackId = useMemo<Record<string, MiniAppUpdateDescriptor>>(
    () =>
      resolveInstalledMiniAppUpdates({
        installedPacks,
        installedModules,
        catalogEntries: moduleCatalog,
        tagDataHasUpdate: hasTagDataPackageUpdate(installedTagData, remoteTagData),
        tagDataLatestVersion: remoteTagData?.version,
        risuHasUpdate: Boolean(
          platformUpdateState?.risu.installed && platformUpdateState?.risu.available
        ),
        risuCurrentShortSha: platformUpdateState?.risu.currentShortSha,
        risuLatestShortSha: platformUpdateState?.risu.latestShortSha,
      }),
    [installedPacks, installedModules, moduleCatalog, installedTagData, remoteTagData, platformUpdateState]
  );

  const updatablePackIds = useMemo(() => Object.keys(updatesByPackId), [updatesByPackId]);
  const updateCount = updatablePackIds.length;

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

  const handleReorder = useCallback(
    (sourceId: string, targetId: string, position: 'before' | 'after') => {
      if (!sourceId || !targetId || sourceId === targetId) return;
      const nextItems = reorderLauncherItem(reconciledItems, sourceId, targetId, position);
      if (nextItems === reconciledItems) return;
      persistState((prev) => ({ ...prev, items: nextItems }));
      setMergeSourceAppId(null);
      setHoverDropZone(null);
      showToast('미니앱 순서를 변경했습니다.');
    },
    [reconciledItems, persistState, showToast]
  );

  const computeDropMode = useCallback(
    (
      clientX: number,
      rect: DOMRect,
      sourceId: string,
      targetType: 'app' | 'folder'
    ): 'before' | 'merge' | 'after' => {
      const ratio = rect.width > 0 ? (clientX - rect.left) / rect.width : 0.5;
      const sourceIsFolder = reconciledItems.some((x) => x.type === 'folder' && x.id === sourceId);
      if (sourceIsFolder) {
        return ratio < 0.5 ? 'before' : 'after';
      }
      if (ratio < 0.28) return 'before';
      if (ratio > 0.72) return 'after';
      return targetType === 'app' || targetType === 'folder' ? 'merge' : 'after';
    },
    [reconciledItems]
  );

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

  const handleTogglePin = (appId: string, showHintInModal = false) => {
    const res = toggleHomePinnedApp(launcherState, appId, installedPacks);
    if (res.limitReached) {
      const msg = `최대 ${MAX_HOME_PINNED_APPS}개까지 고정할 수 있습니다. 기존 고정앱을 먼저 해제해 주세요.`;
      if (showHintInModal) {
        setPinLimitHint(msg);
      } else {
        showToast(msg);
      }
      return;
    }
    setPinLimitHint(null);
    persistState(() => res.state);
    const pack = packMap.get(appId);
    const label = pack ? getShortLauncherAppName(pack) : '앱';
    if (!showHintInModal) {
      showToast(res.pinned ? `${label}을(를) 홈에 고정했습니다.` : `${label} 홈 고정을 해제했습니다.`);
    }
  };

  const handleMovePinnedOrder = (appId: string, direction: -1 | 1) => {
    setPinLimitHint(null);
    persistState((prev) => moveHomePinnedApp(prev, appId, direction, installedPacks));
  };

  const applySingleMiniAppUpdate = useCallback(
    async (
      packId: string,
      silentToast = false
    ): Promise<{ ok: boolean; label: string; error?: string }> => {
      const desc = updatesByPackId[packId];
      const pack = packMap.get(packId);
      const label = pack ? getShortLauncherAppName(pack) : '미니앱';
      if (!desc) return { ok: false, label, error: '업데이트 대상을 찾을 수 없습니다.' };
      setUpdatingPackId(packId);
      try {
        if (desc.kind === 'risu') {
          if (!isNativeAndroidApp() && !isDesktopApp()) {
            const msg = 'RONA 모바일 또는 PC 데스크톱 앱에서 RisuAI 업데이트를 지원합니다.';
            if (!silentToast) showToast(msg);
            return { ok: false, label, error: msg };
          }
          const res = await KoraOnDevice.installRisuOtaFromUrl({
            manifestUrl: platformUpdateState?.risu.manifestUrl || RISU_MANIFEST_URL,
            currentSha: platformUpdateState?.risu.currentSha || undefined,
            currentBuiltAt: platformUpdateState?.risu.currentBuiltAt || undefined,
            force: true,
          });
          if (!res?.ok) throw new Error(res?.message || 'RisuAI 업데이트에 실패했습니다.');
          clearRonaModuleUserRemoved('pack-risu');
          clearRonaModuleUserRemoved('rona-mod-risu-bridge');
          setPlatformUpdateState((prev) =>
            prev
              ? {
                  ...prev,
                  risu: {
                    ...prev.risu,
                    installed: true,
                    available: false,
                    currentSha: res.sha || prev.risu.latestSha,
                    currentShortSha: res.shortSha || prev.risu.latestShortSha,
                    currentBuiltAt: res.builtAt || prev.risu.latestBuiltAt || prev.risu.currentBuiltAt,
                  },
                }
              : prev
          );
          window.dispatchEvent(
            new CustomEvent('rona:risu-ota-changed', {
              detail: { installed: true, sha: res.sha, builtAt: res.builtAt },
            })
          );
          if (!silentToast) showToast('RisuAI를 최신 버전으로 업데이트했습니다.');
          return { ok: true, label };
        }

        if (desc.kind === 'tag_data') {
          const meta = await installOrUpdateTagDataPackage(remoteTagData || undefined);
          setInstalledTagData(meta);
          if (!silentToast) showToast(`${label} 데이터를 최신 버전으로 업데이트했습니다.`);
          return { ok: true, label };
        }

        const entry =
          typeof desc.catalogIndex === 'number'
            ? moduleCatalog[desc.catalogIndex]
            : moduleCatalog.find((c) => c.id === desc.moduleId);
        if (!entry) throw new Error('업데이트 정보를 찾을 수 없습니다.');

        const rec = await startGlobalModuleOtaInstall(
          entry.id,
          entry.name,
          async () => {
            const installedRec = await installRonaModuleFromOta(entry);
            if (
              (entry.id === 'rona-mod-tag-dict' || entry.slot === 'tag_dict') &&
              hasTagDataPackageUpdate(getInstalledTagDataPackage(), remoteTagData)
            ) {
              await installOrUpdateTagDataPackage(remoteTagData || undefined).catch(() => undefined);
            }
            return installedRec;
          },
          (installedRec) => `${installedRec.name} v${installedRec.activeVersion} 업데이트 완료`
        );
        clearGlobalOtaDownloadTerminalState(`module:${entry.id}`);
        setInstalledModules(getInstalledRonaModules());
        setInstalledTagData(getInstalledTagDataPackage());
        if (rec.mode === 'workspace-tile') {
          onAddCartridge(buildCartridgeFromRonaModule(rec));
        }
        if (!silentToast) {
          showToast(`${label} v${rec.activeVersion} 업데이트를 완료했습니다.`);
        }
        return { ok: true, label };
      } catch (err) {
        const reason = err instanceof Error && err.message ? err.message : `${label} 업데이트에 실패했습니다.`;
        if (!silentToast) {
          showToast(reason);
        }
        return { ok: false, label, error: reason };
      } finally {
        setUpdatingPackId((cur) => (cur === packId ? null : cur));
      }
    },
    [updatesByPackId, packMap, platformUpdateState, remoteTagData, moduleCatalog, onAddCartridge, showToast]
  );

  const handleUpdateAllMiniApps = async () => {
    if (updatingAll || Boolean(updatingPackId) || updatablePackIds.length === 0) return;
    setUpdatingAll(true);
    let doneCount = 0;
    const failedItems: Array<{ label: string; reason: string }> = [];
    try {
      for (const packId of updatablePackIds) {
        const res = await applySingleMiniAppUpdate(packId, true);
        if (res.ok) {
          doneCount += 1;
        } else {
          failedItems.push({
            label: res.label,
            reason: res.error || '업데이트에 실패했습니다.',
          });
        }
      }
      if (failedItems.length > 0) {
        const firstFailure = failedItems[0];
        const detail =
          failedItems.length === 1
            ? `${firstFailure.label}: ${firstFailure.reason}`
            : `${firstFailure.label} 외 ${failedItems.length - 1}건 실패 · ${firstFailure.reason}`;
        if (doneCount > 0) {
          showToast(`${doneCount}개 완료, 일부 실패 · ${detail}`);
        } else {
          showToast(`업데이트 실패 · ${detail}`);
        }
      } else if (doneCount > 0) {
        showToast(`${doneCount}개 미니앱 업데이트를 완료했습니다.`);
      } else {
        showToast('업데이트할 미니앱이 없습니다.');
      }
    } finally {
      setUpdatingAll(false);
    }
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
    gridCols === 5
      ? 'grid-cols-5 md:grid-cols-6 lg:grid-cols-7 xl:grid-cols-8 gap-y-4 gap-x-2 md:gap-y-6 md:gap-x-5'
      : 'grid-cols-4 md:grid-cols-6 lg:grid-cols-7 xl:grid-cols-8 gap-y-5 gap-x-3 md:gap-y-6 md:gap-x-5';
  const folderBoxSize =
    gridCols === 5 ? 'w-12 h-12 rounded-[12px]' : 'w-14 h-14 rounded-[14px]';
  const iconRenderSize: WorkspaceBrandIconSize = gridCols === 5 ? 'launcher5' : 'launcher4';
  const iconRingRadius = gridCols === 5 ? 'rounded-[12px]' : 'rounded-[14px]';
  const selectedSourcePack = mergeSourceAppId ? packMap.get(mergeSourceAppId) || null : null;
  const selectedSourcePinned = mergeSourceAppId ? pinnedIdSet.has(mergeSourceAppId) : false;
  const selectedSourceUpdate = mergeSourceAppId ? updatesByPackId[mergeSourceAppId] || null : null;

  return (
    <div data-testid="miniapps-screen" className="h-full flex flex-col overflow-hidden relative">
      {viewMode === 'store' ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <CartridgeVaultModal
            open
            inline
            cartridges={allCartridges || cartridges}
            onClose={() => {
              if (initialMode === 'apps') {
                setViewMode('apps');
              } else {
                onBack();
              }
            }}
            onToggleMount={onToggleMount}
            onSetCartridgeMounted={onSetCartridgeMounted}
            onAddCartridge={onAddCartridge}
            onDeleteCartridge={onDeleteCartridge}
            onLaunchCartridge={onLaunchCartridge}
            onOpenSlot={onOpenSlot}
            onOpenRisu={onOpenRisu}
            onOpenMiniApp={onOpenMiniApp}
          />
        </div>
      ) : (
      <>
      {/* Sticky Translucent Glass Header (Apps Grid) */}
      <header className="rona-sticky-header sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div className="max-w-2xl md:max-w-none w-full mx-auto h-13 px-3 sm:px-4 md:px-8 flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="뒤로 가기"
              className="w-8 h-8 -ml-1 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/10 flex items-center justify-center text-[var(--kora-text)] shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <h1 className="text-[15px] font-semibold text-[var(--kora-text)] truncate">
              미니앱
            </h1>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {updateCount > 0 && (
              <button
                type="button"
                data-testid="miniapps-update-all-btn"
                aria-label={updatingAll ? '업데이트 중' : `업데이트 (${updateCount})`}
                title={updatingAll ? '업데이트 중' : `업데이트 (${updateCount})`}
                disabled={updatingAll}
                onClick={() => setUpdateSheetOpen((v) => !v)}
                className="h-8 px-2 sm:px-2.5 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-[12px] font-semibold inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-55"
              >
                {updatingAll ? (
                  <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                ) : (
                  <CloudDownload className="w-3 h-3 shrink-0" />
                )}
                <span className="tabular-nums hidden min-[400px]:inline">
                  {updatingAll ? (
                    '업데이트 중'
                  ) : (
                    <>
                      업데이트 <CountUpNumber value={updateCount} />
                    </>
                  )}
                </span>
                <span className="tabular-nums min-[400px]:hidden">
                  {updatingAll ? '중' : <CountUpNumber value={updateCount} />}
                </span>
              </button>
            )}
            <button
              type="button"
              data-testid="miniapps-pin-edit-btn"
              aria-label="홈 고정앱 편집"
              title={`홈 화면 고정앱 편집 (최대 ${MAX_HOME_PINNED_APPS}개)`}
              onClick={() => {
                setMergeSourceAppId(null);
                setHoverDropTargetId(null);
                setPinLimitHint(null);
                setPinEditorOpen(true);
              }}
              className="h-8 px-1.5 sm:px-2 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1 transition-colors text-[var(--kora-text-secondary)] hover:bg-black/[0.06] dark:hover:bg-white/10 whitespace-nowrap"
            >
              <Pin className="w-3 h-3 shrink-0" />
              <span className="tabular-nums">
                <span className="hidden min-[420px]:inline">고정 </span>
                <CountUpNumber value={pinnedApps.length} />/{MAX_HOME_PINNED_APPS}
              </span>
            </button>
            <button
              type="button"
              data-testid="miniapps-refresh-updates-btn"
              disabled={checkingUpdates || updatingAll}
              onClick={() => void handleCheckUpdates(false)}
              aria-label="업데이트 확인"
              title="업데이트 확인"
              className="w-7 h-7 sm:w-7.5 sm:h-7.5 rounded-lg flex items-center justify-center text-[var(--kora-text-secondary)] hover:bg-black/[0.06] dark:hover:bg-white/10 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdates ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              data-testid="miniapps-grid-settings-btn"
              aria-label="배열 설정"
              title="배열 설정"
              onClick={() => setGridSettingsOpen((v) => !v)}
              className={`w-7 h-7 sm:w-7.5 sm:h-7.5 rounded-lg flex items-center justify-center transition-colors ${
                gridSettingsOpen
                  ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                  : 'text-[var(--kora-text-secondary)] hover:bg-black/[0.06] dark:hover:bg-white/10'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid="miniapps-store-toggle-btn"
              onClick={() => {
                setMergeSourceAppId(null);
                setHoverDropTargetId(null);
                setGridSettingsOpen(false);
                setPinEditorOpen(false);
                setViewMode('store');
              }}
              className="h-8 px-1.5 sm:px-2 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1 transition-colors bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] text-[var(--kora-accent-text)] whitespace-nowrap"
            >
              <Store className="w-3.5 h-3.5 shrink-0" />
              <span>스토어</span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto overscroll-contain">
          <div className="max-w-2xl md:max-w-[1160px] xl:max-w-[1280px] mx-auto px-4 md:px-8 pt-3.5 md:pt-5 pb-[max(2.5rem,var(--safe-bottom))] space-y-4">
            {/* Inline One-Tap Batch & Individual Update Panel (No Store Redirect) */}
            {updateSheetOpen && updateCount > 0 && (
              <div
                data-testid="miniapps-update-sheet"
                className="rona-glass-card rounded-2xl p-3.5 space-y-2.5 border border-[var(--kora-accent-border)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[var(--kora-text)]">
                      설치된 미니앱 업데이트 ({updateCount})
                    </p>
                    <p className="text-[12px] text-[var(--kora-text-muted)]">
                      스토어 이동 없이 원하는 앱만 개별 업데이트하거나 한 번에 모두 업데이트할 수 있습니다.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      data-testid="miniapps-update-all-confirm-btn"
                      disabled={updatingAll || Boolean(updatingPackId)}
                      onClick={() => void handleUpdateAllMiniApps()}
                      className="h-8 px-2.5 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-[12px] font-semibold inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-55"
                    >
                      {updatingAll ? (
                        <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                      ) : (
                        <CloudDownload className="w-3 h-3 shrink-0" />
                      )}
                      <span>{updatingAll ? '진행 중' : '모두 업데이트'}</span>
                    </button>
                    <button
                      type="button"
                      aria-label="업데이트 목록 닫기"
                      onClick={() => setUpdateSheetOpen(false)}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--kora-text-muted)] hover:bg-black/[0.06] dark:hover:bg-white/10"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="space-y-1.5">
                  {Object.entries(updatesByPackId).map(([packId, desc]) => {
                    const pack = packMap.get(packId);
                    if (!pack) return null;
                    const busyThis = updatingPackId === packId || updatingAll;
                    return (
                      <div
                        key={packId}
                        className="kora-glass-tile rounded-xl px-2.5 py-2 flex items-center justify-between gap-2.5"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className="w-9 h-9 shrink-0 flex items-center justify-center">
                            {renderUnifiedAppIcon(pack, 'mini')}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-semibold text-[var(--kora-text)] truncate">
                              {getShortLauncherAppName(pack)}
                            </p>
                            <p className="text-[12px] font-mono text-[var(--kora-text-muted)] truncate tabular-nums">
                              {desc.currentVersion} → {desc.latestVersion}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          data-testid={`miniapps-sheet-update-${packId}`}
                          disabled={busyThis}
                          onClick={() => void applySingleMiniAppUpdate(packId)}
                          className="h-8 px-2.5 rounded-lg bg-emerald-500 text-white text-[12px] font-semibold inline-flex items-center gap-1 shrink-0 disabled:opacity-55"
                        >
                          {updatingPackId === packId ? (
                            <RefreshCw className="w-3 h-3 animate-spin" />
                          ) : (
                            <ArrowUp className="w-3 h-3" />
                          )}
                          <span>{updatingPackId === packId ? '적용 중' : '업데이트'}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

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
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 min-h-[28px]">
                <span className="text-[12px] text-[var(--kora-text-muted)] truncate flex-1 min-w-[140px]">
                  {mergeSourceAppId
                    ? `"${selectedSourcePack ? getShortLauncherAppName(selectedSourcePack) : '앱'}" 선택됨${
                        selectedSourceUpdate
                          ? ` · v${selectedSourceUpdate.currentVersion} → v${selectedSourceUpdate.latestVersion}`
                          : ' · 겹칠 앱을 탭하거나 홈에 고정'
                      }`
                    : updateCount > 0
                      ? `업데이트 가능한 미니앱 ${updateCount}개 · 상단 버튼이나 길게 누르기로 바로 업데이트`
                      : '아이콘을 길게 눌러 홈에 고정하거나 드래그해 폴더 생성'}
                </span>
                {mergeSourceAppId && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {selectedSourceUpdate && (
                      <button
                        type="button"
                        data-testid="miniapps-single-update-btn"
                        disabled={updatingAll || updatingPackId === mergeSourceAppId}
                        onClick={() => {
                          const targetId = mergeSourceAppId;
                          void applySingleMiniAppUpdate(targetId).then((res) => {
                            if (res.ok) setMergeSourceAppId(null);
                          });
                        }}
                        className="h-8 px-2.5 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-[12px] font-semibold inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-55"
                      >
                        {updatingPackId === mergeSourceAppId ? (
                          <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                        ) : (
                          <CloudDownload className="w-3 h-3 shrink-0" />
                        )}
                        <span>
                          {updatingPackId === mergeSourceAppId ? '업데이트 중' : '업데이트'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="miniapps-pin-toggle-btn"
                      onClick={() => handleTogglePin(mergeSourceAppId)}
                      className="h-8 px-2.5 rounded-lg bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] text-[var(--kora-accent-text)] text-[12px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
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
                      className="h-8 px-2.5 rounded-lg bg-rose-500/15 text-rose-500 dark:text-rose-400 text-[12px] font-semibold"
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
                  설치된 미니앱이 없습니다. 스토어에서 프리셋, 공방, Lana 등을 설치해 보세요.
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
                {reconciledItems.map((item, itemIdx) => {
                  if (item.type === 'folder') {
                    const folderPacks = item.appIds
                      .map((id) => packMap.get(id))
                      .filter((p): p is KoraCartridge => Boolean(p));
                    const folderUpdateCount = item.appIds.filter((id) =>
                      Boolean(updatesByPackId[id])
                    ).length;
                    const isHoverMerge =
                      hoverDropZone?.targetId === item.id && hoverDropZone.mode === 'merge';
                    const isHoverBefore =
                      hoverDropZone?.targetId === item.id && hoverDropZone.mode === 'before';
                    const isHoverAfter =
                      hoverDropZone?.targetId === item.id && hoverDropZone.mode === 'after';
                    return (
                      <button
                        key={item.id}
                        type="button"
                        draggable
                        data-testid={`launcher-folder-${item.id}`}
                        data-launcher-drop-id={item.id}
                        onDragStart={(e) => {
                          clearLongPressTimer();
                          setMergeSourceAppId(item.id);
                          e.dataTransfer.setData('text/plain', item.id);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          const fromId = mergeSourceAppId || e.dataTransfer.getData('text/plain') || '';
                          if (!fromId || fromId === item.id) return;
                          const mode = computeDropMode(
                            e.clientX,
                            e.currentTarget.getBoundingClientRect(),
                            fromId,
                            'folder'
                          );
                          setHoverDropZone({ targetId: item.id, mode });
                        }}
                        onDragLeave={() => {
                          setHoverDropZone((cur) => (cur?.targetId === item.id ? null : cur));
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const fromId =
                            e.dataTransfer.getData('text/plain') || mergeSourceAppId || '';
                          const mode = computeDropMode(
                            e.clientX,
                            e.currentTarget.getBoundingClientRect(),
                            fromId,
                            'folder'
                          );
                          if (mode === 'before' || mode === 'after') {
                            handleReorder(fromId, item.id, mode);
                          } else {
                            handleMerge(fromId, item.id);
                          }
                        }}
                        onDragEnd={() => {
                          setHoverDropZone(null);
                        }}
                        onClick={() => {
                          if (mergeSourceAppId) {
                            handleMerge(mergeSourceAppId, item.id);
                          } else {
                            setOpenFolderId(item.id);
                          }
                        }}
                        style={{ '--rona-stagger-idx': itemIdx } as React.CSSProperties}
                        className="rona-stagger-item rona-spring-press relative flex flex-col items-center gap-1.5 group focus:outline-none select-none"
                      >
                        {isHoverBefore && (
                          <span
                            aria-hidden="true"
                            className="absolute left-0 top-1 bottom-6 w-1 rounded-full bg-[var(--kora-accent)] pointer-events-none"
                          />
                        )}
                        {isHoverAfter && (
                          <span
                            aria-hidden="true"
                            className="absolute right-0 top-1 bottom-6 w-1 rounded-full bg-[var(--kora-accent)] pointer-events-none"
                          />
                        )}
                        <div
                          className={`relative ${folderBoxSize} bg-black/[0.04] dark:bg-white/[0.06] border border-[var(--kora-border-strong)] p-1.5 grid grid-cols-2 grid-rows-2 gap-1 transition-all group-active:scale-95 ${
                            isHoverMerge
                              ? 'ring-2 ring-[var(--kora-accent)] scale-105'
                              : ''
                          }`}
                        >
                          {Array.from({ length: 4 }).map((_, slotIdx) => {
                            const sub = folderPacks[slotIdx];
                            return (
                              <div
                                key={sub ? sub.id : `empty-${slotIdx}`}
                                className="w-full h-full aspect-square min-w-0 min-h-0 flex items-center justify-center bg-transparent overflow-hidden"
                              >
                                {sub ? renderUnifiedAppIcon(sub, 'mini') : null}
                              </div>
                            );
                          })}
                          {folderUpdateCount > 0 && (
                            <span
                              title={`업데이트 가능 ${folderUpdateCount}개`}
                              className="absolute -top-1.5 -left-1.5 w-4 h-4 rounded-full bg-emerald-500 text-white ring-2 ring-[var(--kora-bg)] flex items-center justify-center shadow-sm"
                            >
                              <ArrowUp className="w-2.5 h-2.5" strokeWidth={2.6} />
                            </span>
                          )}
                        </div>
                        <span className="text-[12px] font-medium text-[var(--kora-text)] truncate w-full text-center leading-tight">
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
                    hoverDropZone?.targetId === item.id &&
                    hoverDropZone.mode === 'merge' &&
                    mergeSourceAppId !== item.id;
                  const isHoverBefore =
                    hoverDropZone?.targetId === item.id &&
                    hoverDropZone.mode === 'before' &&
                    mergeSourceAppId !== item.id;
                  const isHoverAfter =
                    hoverDropZone?.targetId === item.id &&
                    hoverDropZone.mode === 'after' &&
                    mergeSourceAppId !== item.id;
                  const isPinned = pinnedIdSet.has(item.id);
                  const updateInfo = updatesByPackId[item.id] || null;
                  const isUpdatingThis = updatingPackId === item.id;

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
                        if (!dropId || dropId === item.id) {
                          setHoverDropZone(null);
                          return;
                        }
                        const el = document.querySelector<HTMLElement>(
                          `[data-launcher-drop-id="${dropId}"]`
                        );
                        const targetItem = reconciledItems.find((x) => x.id === dropId);
                        const mode = el
                          ? computeDropMode(
                              e.clientX,
                              el.getBoundingClientRect(),
                              item.id,
                              targetItem?.type === 'folder' ? 'folder' : 'app'
                            )
                          : 'merge';
                        setHoverDropZone({ targetId: dropId, mode });
                      }}
                      onPointerUp={(e) => {
                        clearLongPressTimer();
                        if (pointerDragAppIdRef.current === item.id) {
                          const dropId = resolveDropIdAtPoint(e.clientX, e.clientY);
                          const currentZone = hoverDropZone;
                          pointerDragAppIdRef.current = null;
                          setHoverDropZone(null);
                          if (dropId && dropId !== item.id) {
                            const el = document.querySelector<HTMLElement>(
                              `[data-launcher-drop-id="${dropId}"]`
                            );
                            const targetItem = reconciledItems.find((x) => x.id === dropId);
                            const mode =
                              currentZone?.targetId === dropId
                                ? currentZone.mode
                                : el
                                  ? computeDropMode(
                                      e.clientX,
                                      el.getBoundingClientRect(),
                                      item.id,
                                      targetItem?.type === 'folder' ? 'folder' : 'app'
                                    )
                                  : 'merge';
                            if (mode === 'before' || mode === 'after') {
                              handleReorder(item.id, dropId, mode);
                            } else {
                              handleMerge(item.id, dropId);
                            }
                          }
                        }
                      }}
                      onPointerCancel={() => {
                        clearLongPressTimer();
                        pointerDragAppIdRef.current = null;
                        setHoverDropZone(null);
                      }}
                      onDragStart={(e) => {
                        clearLongPressTimer();
                        setMergeSourceAppId(item.id);
                        e.dataTransfer.setData('text/plain', item.id);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (mergeSourceAppId && mergeSourceAppId !== item.id) {
                          const mode = computeDropMode(
                            e.clientX,
                            e.currentTarget.getBoundingClientRect(),
                            mergeSourceAppId,
                            'app'
                          );
                          setHoverDropZone({ targetId: item.id, mode });
                        }
                      }}
                      onDragLeave={() => {
                        setHoverDropZone((cur) => (cur?.targetId === item.id ? null : cur));
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const fromId =
                          e.dataTransfer.getData('text/plain') || mergeSourceAppId || '';
                        const mode = computeDropMode(
                          e.clientX,
                          e.currentTarget.getBoundingClientRect(),
                          fromId,
                          'app'
                        );
                        if (mode === 'before' || mode === 'after') {
                          handleReorder(fromId, item.id, mode);
                        } else {
                          handleMerge(fromId, item.id);
                        }
                      }}
                      onDragEnd={() => {
                        setHoverDropZone(null);
                      }}
                      onClick={() => {
                        if (longPressTriggeredRef.current) {
                          longPressTriggeredRef.current = false;
                          return;
                        }
                        if (mergeSourceAppId) {
                          if (mergeSourceAppId === item.id) {
                            setMergeSourceAppId(null);
                            setHoverDropZone(null);
                          } else {
                            handleMerge(mergeSourceAppId, item.id);
                          }
                          return;
                        }
                        onLaunchCartridge(pack);
                      }}
                      style={{ '--rona-stagger-idx': itemIdx } as React.CSSProperties}
                      className="rona-stagger-item rona-spring-press relative flex flex-col items-center gap-1.5 group focus:outline-none select-none"
                    >
                      {isHoverBefore && (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-1 bottom-6 w-1 rounded-full bg-[var(--kora-accent)] pointer-events-none"
                        />
                      )}
                      {isHoverAfter && (
                        <span
                          aria-hidden="true"
                          className="absolute right-0 top-1 bottom-6 w-1 rounded-full bg-[var(--kora-accent)] pointer-events-none"
                        />
                      )}
                      <div className="relative inline-flex items-center justify-center bg-transparent">
                        {renderUnifiedAppIcon(
                          pack,
                          iconRenderSize,
                          `transition-transform duration-150 group-active:scale-95 ${
                            isSource
                              ? `ring-2 ring-white scale-105 ${iconRingRadius}`
                              : isHoverTarget
                                ? `ring-2 ring-[var(--kora-accent)] scale-105 ${iconRingRadius}`
                                : ''
                          }`.trim()
                        )}
                        {updateInfo && (
                          <span
                            data-testid={`launcher-update-badge-${item.id}`}
                            title={`업데이트 가능 (${updateInfo.currentVersion} → ${updateInfo.latestVersion})`}
                            className="absolute -top-1.5 -left-1.5 w-4 h-4 rounded-full bg-emerald-500 text-white ring-2 ring-[var(--kora-bg)] flex items-center justify-center shadow-sm"
                          >
                            {isUpdatingThis ? (
                              <RefreshCw className="w-2.5 h-2.5 animate-spin" strokeWidth={2.4} />
                            ) : (
                              <ArrowUp className="w-2.5 h-2.5" strokeWidth={2.6} />
                            )}
                          </span>
                        )}
                        {isPinned && (
                          <span
                            data-testid={`launcher-pin-badge-${item.id}`}
                            title="홈에 고정됨"
                            className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] ring-2 ring-[var(--kora-bg)] flex items-center justify-center shadow-sm"
                          >
                            <Pin className="w-2.5 h-2.5" strokeWidth={2.4} />
                          </span>
                        )}
                      </div>
                      <span className="text-[12px] font-medium text-[var(--kora-text)] truncate w-full text-center leading-tight">
                        {label}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </>
      )}

      {/* Translucent Glass Folder Popup */}
      {openFolder && (
        <div
          data-testid="launcher-folder-modal"
          className="fixed inset-0 z-40 bg-black/60 flex items-center justify-center p-5"
          onClick={() => setOpenFolderId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${openFolder.name} 폴더`}
            className="w-full max-w-[320px] rounded-3xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] backdrop-blur-md p-5 shadow-2xl space-y-4"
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
                const subUpdate = updatesByPackId[sub.id] || null;
                const subUpdating = updatingPackId === sub.id;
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
                      <div className="relative inline-flex items-center justify-center bg-transparent">
                        {renderUnifiedAppIcon(
                          sub,
                          'launcher5',
                          'transition-transform duration-150 group-active:scale-95'
                        )}
                      </div>
                      <span className="text-[12px] font-medium text-[var(--kora-text)] truncate w-full text-center">
                        {subLabel}
                      </span>
                    </button>
                    {subUpdate && (
                      <button
                        type="button"
                        disabled={updatingAll || subUpdating}
                        onClick={() => void applySingleMiniAppUpdate(sub.id)}
                        className="h-5 px-2 rounded-full bg-emerald-500 text-white text-[12px] font-semibold inline-flex items-center gap-0.5 disabled:opacity-55"
                      >
                        {subUpdating ? (
                          <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                        ) : (
                          <ArrowUp className="w-2.5 h-2.5" strokeWidth={2.6} />
                        )}
                        <span>{subUpdating ? '중' : '업데이트'}</span>
                      </button>
                    )}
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

      {/* Unified Home Pinned Apps Editor Modal (Add / Replace / Reorder up to 6) */}
      {pinEditorOpen && (
        <div
          data-testid="home-pin-editor-modal"
          className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => {
            setPinEditorOpen(false);
            setPinLimitHint(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="홈 고정앱 편집"
            className="w-full sm:max-w-md max-h-[82dvh] rounded-t-3xl sm:rounded-3xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] backdrop-blur-md shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 border-b border-[var(--kora-border)] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Pin className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                <h2 className="text-[15px] font-semibold text-[var(--kora-text)] truncate">
                  홈 고정앱 편집
                </h2>
                <span className="text-xs font-semibold text-[var(--kora-accent-text)] tabular-nums shrink-0">
                  {pinnedApps.length}/{MAX_HOME_PINNED_APPS}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPinEditorOpen(false);
                  setPinLimitHint(null);
                }}
                className="h-8 px-3 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold shrink-0"
              >
                완료
              </button>
            </div>

            {pinLimitHint && (
              <div className="px-4 pt-3">
                <p className="rounded-xl px-3 py-2 text-xs text-amber-700 dark:text-amber-300 bg-amber-500/12 border border-amber-500/30 font-medium">
                  {pinLimitHint}
                </p>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 pb-[max(1.25rem,var(--safe-bottom))] space-y-4">
              {pinnedApps.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[12px] font-semibold text-[var(--kora-text-secondary)] px-0.5">
                    홈 화면 표시 순서 (최대 {MAX_HOME_PINNED_APPS}개)
                  </p>
                  {pinnedApps.map((pack, idx) => (
                    <div
                      key={pack.id}
                      data-testid={`home-pin-order-${pack.id}`}
                      className="w-full px-3 py-2 rounded-2xl border border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)]/50 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <span className="w-4 text-[12px] font-bold text-[var(--kora-accent-text)] tabular-nums text-center shrink-0">
                          {idx + 1}
                        </span>
                        {renderUnifiedAppIcon(pack, 'vault')}
                        <span className="text-[13px] font-semibold text-[var(--kora-text)] truncate">
                          {getShortLauncherAppName(pack)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          aria-label={`${pack.name} 위로 이동`}
                          onClick={() => handleMovePinnedOrder(pack.id, -1)}
                          className="w-7 h-7 rounded-lg bg-black/[0.06] dark:bg-white/[0.08] text-[var(--kora-text-secondary)] flex items-center justify-center disabled:opacity-35"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === pinnedApps.length - 1}
                          aria-label={`${pack.name} 아래로 이동`}
                          onClick={() => handleMovePinnedOrder(pack.id, 1)}
                          className="w-7 h-7 rounded-lg bg-black/[0.06] dark:bg-white/[0.08] text-[var(--kora-text-secondary)] flex items-center justify-center disabled:opacity-35"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`${pack.name} 고정 해제`}
                          onClick={() => handleTogglePin(pack.id, true)}
                          className="h-7 px-2 rounded-lg bg-rose-500/12 text-rose-500 text-[12px] font-semibold"
                        >
                          해제
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                <p className="text-[12px] text-[var(--kora-text-muted)] px-0.5">
                  설치된 미니앱을 탭해 홈 화면 고정앱(최대 {MAX_HOME_PINNED_APPS}개)을 추가하거나 교체하세요.
                </p>
                {installedPacks.map((pack) => {
                  const isPinned = pinnedIdSet.has(pack.id);
                  return (
                    <button
                      key={pack.id}
                      type="button"
                      data-testid={`home-pin-option-${pack.id}`}
                      aria-pressed={isPinned}
                      onClick={() => handleTogglePin(pack.id, true)}
                      className={`w-full px-3 py-2.5 rounded-2xl border flex items-center justify-between gap-3 text-left transition-colors ${
                        isPinned
                          ? 'bg-[var(--kora-accent-soft)]/60 border-[var(--kora-accent-border)]'
                          : 'bg-black/[0.02] dark:bg-white/[0.03] border-[var(--kora-border)] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        {renderUnifiedAppIcon(pack, 'vault')}
                        <div className="min-w-0 flex-1">
                          <p className="text-[13.5px] font-semibold text-[var(--kora-text)] truncate">
                            {pack.name}
                          </p>
                          {pack.subtitle && (
                            <p className="text-[12px] text-[var(--kora-text-muted)] truncate">
                              {pack.subtitle}
                            </p>
                          )}
                        </div>
                      </div>
                      <span
                        className={`h-7 px-2.5 rounded-full text-[12px] font-semibold inline-flex items-center gap-1 shrink-0 ${
                          isPinned
                            ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                            : 'bg-black/[0.06] dark:bg-white/[0.08] text-[var(--kora-text-secondary)]'
                        }`}
                      >
                        {isPinned ? (
                          <>
                            <Check className="w-3 h-3" strokeWidth={2.5} />
                            <span>고정됨</span>
                          </>
                        ) : (
                          <>
                            <Pin className="w-3 h-3" />
                            <span>고정</span>
                          </>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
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
