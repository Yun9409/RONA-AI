import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CloudDownload,
  Download,
  Edit3,
  FolderPlus,
  Globe,
  MoreHorizontal,
  Package,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  cleanSemver,
  clearRonaModuleUserRemoved,
  compareSemver,
  getInstalledRonaModules,
  installRonaModuleFromOta,
  loadCachedOtaModuleCatalog,
  markRonaModuleUserRemoved,
  refreshOtaModuleCatalog,
  setRonaModuleEnabled,
  subscribeRonaModules,
  uninstallRonaModule,
} from '../sdk/ronaExtensionStore';
import type {
  RonaInstalledModuleRecord,
  RonaModuleSlot,
  RonaOtaModuleCatalogEntry,
} from '../sdk/ronaSdkTypes';
import type { CartridgeIconKey, KoraCartridge } from '../types/cartridge';
import { useOverlayBackHandler } from '../utils/backNavigation';
import {
  BUILTIN_CORE_MINIAPP_IDS,
  BUILTIN_CORE_MINIAPP_MODULE_IDS,
  buildCartridgeFromRonaModule,
  exportCartridgeToFile,
  importCartridgeFile,
  LANA_ICON_PATH,
  RISU_ICON_PATH,
} from '../utils/cartridgeStore';
import {
  applyWebBundleOtaUpdate,
  checkUnifiedPlatformOtaUpdates,
  clearGlobalOtaDownloadTerminalState,
  fetchLatestTagDataRelease,
  getAllGlobalOtaDownloadSnapshots,
  getInstalledTagDataPackage,
  hasTagDataPackageUpdate,
  installOrUpdateTagDataPackage,
  startGlobalModuleOtaInstall,
  subscribeGlobalOtaDownloads,
  type GlobalOtaDownloadSnapshot,
  type RonaTagDataPackageMeta,
  type RonaTagDataRemoteRelease,
  type UnifiedPlatformOtaState,
} from '../utils/componentUpdater';
import { normalizeUrl } from '../utils/localBackends';
import { isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';
import { CartridgeIcon, WorkspaceBrandIcon, WorkspaceOutlineIcon } from './CartridgeIcon';
import { getWorkspaceBadgeMeta } from '../utils/workspaceBadgeMeta';
import { TactileSwitch } from './ui/RonaPrimitives';

interface CartridgeVaultModalProps {
  open: boolean;
  inline?: boolean;
  hideHeader?: boolean;
  cartridges: KoraCartridge[];
  onClose: () => void;
  onToggleMount: (id: string) => void;
  onSetCartridgeMounted?: (id: string, mounted: boolean) => void;
  onAddCartridge: (pack: KoraCartridge) => void;
  onDeleteCartridge: (id: string) => void;
  onLaunchCartridge?: (pack: KoraCartridge) => void;
  onOpenSlot?: (slot: RonaModuleSlot) => void;
  onOpenRisu?: () => void;
  onOpenMiniApp?: (extensionId: string) => void;
}

const RISU_OTA_MANIFEST_URL =
  'https://github.com/Yun9409/rona-mod-risu-bridge/releases/download/risu-latest/risu-version.json';
const BUNDLE_PACK_SIZE_THRESHOLD = 1048576;

const ACCENT_SWATCHES = [
  '#388BFF',
  '#10DFA0',
  '#FACC15',
  '#FF4757',
  '#F238EC',
  '#7268FF',
  '#78E028',
  '#0CD4F0',
  '#FF7024',
  '#F448A4',
];

const ICON_OPTIONS: Array<{ key: CartridgeIconKey; label: string }> = [
  { key: 'globe', label: '웹' },
  { key: 'sparkles', label: '생성' },
  { key: 'layers', label: '채팅' },
  { key: 'image', label: '이미지' },
  { key: 'book', label: '공방' },
  { key: 'wand', label: '도구' },
  { key: 'terminal', label: '터미널' },
  { key: 'box', label: '팩' },
];

const SLOT_LABELS: Record<RonaModuleSlot, string> = {
  'encoding-fix': '언어 복구',
  'game-player': '게임',
  lana: 'Lana',
  'media-player': '미디어',
  'voice-studio': '보이스 스튜디오',
  'aicore-lab': 'AI Core 실험실',
  'agent-hub': '에이전트',
  'webui-studio': '웹 스튜디오',
  'memory-docs': '장기 기억 · 문서',
  memory_docs: '장기 기억 · 문서',
  tag_dict: '한국어 태그 사전',
  gallery: '갤러리',
  'model-hub': '모델 허브',
  model_hub: '모델 허브',
  workshop: '공방',
  group_chat: '그룹 대화',
  presets: '프리셋',
  asset_studio: '에셋 스튜디오',
  device_sync: '서버 · 기기 연동',
};

const SLOT_DEFAULT_ICON: Record<RonaModuleSlot, CartridgeIconKey> = {
  'encoding-fix': 'languages',
  'game-player': 'gamepad',
  lana: 'sparkles',
  'media-player': 'film',
  'voice-studio': 'mic',
  'aicore-lab': 'cpu',
  'agent-hub': 'bot',
  'webui-studio': 'globe',
  'memory-docs': 'constellation',
  memory_docs: 'constellation',
  tag_dict: 'wand',
  gallery: 'image',
  'model-hub': 'hub',
  model_hub: 'hub',
  workshop: 'book',
  group_chat: 'users',
  presets: 'sliders',
  asset_studio: 'palette',
  device_sync: 'layers',
};

const SLOT_DEFAULT_ACCENT: Record<RonaModuleSlot, string> = {
  'encoding-fix': '#F97316',
  'game-player': '#22C55E',
  lana: '#29B6F6',
  'media-player': '#F43F5E',
  'voice-studio': '#0EA5E9',
  'aicore-lab': '#0284C7',
  'agent-hub': '#7C3AED',
  'webui-studio': '#3B9EFF',
  'memory-docs': '#8B5CF6',
  memory_docs: '#8B5CF6',
  tag_dict: '#14B8A6',
  gallery: '#38BDF8',
  'model-hub': '#EC4899',
  model_hub: '#EC4899',
  workshop: '#F59E0B',
  group_chat: '#10B981',
  presets: '#0D9488',
  asset_studio: '#D946EF',
  device_sync: '#0284C7',
};

const BUILTIN_CORE_ORDER = [
  'pack-workshop',
  'pack-presets',
  'pack-model-hub',
  'pack-ltm',
  'pack-image',
  'pack-group',
  'pack-asset-studio',
];

const BUILTIN_CORE_DISPLAY_NAMES: Record<string, string> = {
  'pack-workshop': '공방',
  'pack-presets': '프리셋',
  'pack-model-hub': '모델 허브',
  'pack-ltm': '장기 기억 · 문서',
  'pack-image': '갤러리',
  'pack-group': '그룹 대화',
  'pack-asset-studio': '에셋 스튜디오',
};

const VALID_CARTRIDGE_ICON_KEYS = new Set<CartridgeIconKey>([
  'sparkles',
  'image',
  'globe',
  'message',
  'users',
  'constellation',
  'book',
  'layers',
  'terminal',
  'wand',
  'box',
  'gamepad',
  'languages',
  'film',
  'cpu',
  'hub',
  'sliders',
  'bot',
  'mic',
  'palette',
]);

function resolveModuleIconKey(raw?: string, slot?: RonaModuleSlot): CartridgeIconKey {
  if (raw && VALID_CARTRIDGE_ICON_KEYS.has(raw as CartridgeIconKey)) {
    return raw as CartridgeIconKey;
  }
  if (slot && SLOT_DEFAULT_ICON[slot]) {
    return SLOT_DEFAULT_ICON[slot];
  }
  return 'box';
}

function formatModuleSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const CartridgeVaultModal: React.FC<CartridgeVaultModalProps> = ({
  open,
  inline = false,
  hideHeader = false,
  cartridges,
  onClose,
  onToggleMount,
  onSetCartridgeMounted,
  onAddCartridge,
  onDeleteCartridge,
  onLaunchCartridge,
  onOpenSlot,
  onOpenRisu,
  onOpenMiniApp,
}) => {
  const [storeQuery, setStoreQuery] = useState('');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [activeSheet, setActiveSheet] = useState<'none' | 'create' | 'import'>('none');

  const [moduleInstallProgress, setModuleInstallProgress] = useState<Record<string, string>>({});
  const [moduleInstallPercent, setModuleInstallPercent] = useState<Record<string, number>>({});
  const [risuInstalled, setRisuInstalled] = useState<boolean>(false);
  const [risuVersionShort, setRisuVersionShort] = useState<string>('');
  const [risuBusy, setRisuBusy] = useState<boolean>(false);
  const [risuPercent, setRisuPercent] = useState<number>(0);
  const [risuStatusText, setRisuStatusText] = useState<string>('');
  const [webBundleBusy, setWebBundleBusy] = useState<boolean>(false);
  const [updatingAll, setUpdatingAll] = useState<boolean>(false);

  const [platformOta, setPlatformOta] = useState<UnifiedPlatformOtaState | null>(null);

  // Web Add / Edit state
  const [editingPackId, setEditingPackId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [icon, setIcon] = useState<CartridgeIconKey>('globe');
  const [accent, setAccent] = useState('#0CD4F0');
  const [openInNativeBrowser, setOpenInNativeBrowser] = useState(true);
  const [desktopMode, setDesktopMode] = useState(true);
  const [importing, setImporting] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // OTA modules & companion tag data state
  const [installedModules, setInstalledModules] = useState<RonaInstalledModuleRecord[]>(() =>
    getInstalledRonaModules()
  );
  const [otaCatalog, setOtaCatalog] = useState<RonaOtaModuleCatalogEntry[]>(
    () => loadCachedOtaModuleCatalog()?.modules || []
  );
  const [otaCheckedAt, setOtaCheckedAt] = useState<string>('');
  const [otaLoading, setOtaLoading] = useState(false);
  const [busyModuleId, setBusyModuleId] = useState<string | null>(() => {
    const all = getAllGlobalOtaDownloadSnapshots();
    const activeMod = Object.values(all).find((s) => s.kind === 'module_ota' && s.active);
    return activeMod ? activeMod.key.replace(/^module:/, '') : null;
  });

  const [installedTagData, setInstalledTagData] = useState<RonaTagDataPackageMeta | null>(() =>
    getInstalledTagDataPackage()
  );
  const [remoteTagData, setRemoteTagData] = useState<RonaTagDataRemoteRelease | null>(null);

  useOverlayBackHandler(activeSheet !== 'none', () => {
    setActiveSheet('none');
    setEditingPackId(null);
  });
  useOverlayBackHandler(moreMenuOpen && activeSheet === 'none', () => setMoreMenuOpen(false));
  useOverlayBackHandler(open && !inline && activeSheet === 'none' && !moreMenuOpen, onClose);

  useEffect(() => {
    return subscribeRonaModules(setInstalledModules);
  }, []);

  const refreshRisuOtaState = useCallback(async () => {
    if (!isNativeAndroidApp()) {
      setRisuInstalled(false);
      return;
    }
    try {
      const st = await KoraOnDevice.getRisuOtaStatus();
      setRisuInstalled(Boolean(st?.hasOtaOverride));
      setRisuVersionShort(st?.shortSha || '');
    } catch {
      setRisuInstalled(false);
    }
  }, []);

  const handleRefreshAll = useCallback(async (silent = false) => {
    setOtaLoading(true);
    if (!silent) {
      setErrorMsg(null);
      setNotice(null);
    }
    try {
      const [cat, tagRel, platOta] = await Promise.all([
        refreshOtaModuleCatalog().catch(() => loadCachedOtaModuleCatalog()),
        fetchLatestTagDataRelease().catch(() => null),
        checkUnifiedPlatformOtaUpdates().catch(() => null),
      ]);
      if (cat?.modules) setOtaCatalog(cat.modules);
      if (tagRel) setRemoteTagData(tagRel);
      if (platOta) {
        setPlatformOta(platOta);
        setRisuInstalled(platOta.risu.installed);
        if (platOta.risu.currentShortSha) setRisuVersionShort(platOta.risu.currentShortSha);
      }
      setInstalledTagData(getInstalledTagDataPackage());
      setOtaCheckedAt(
        new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
      );
      if (!silent) {
        setNotice('미니앱 목록과 최신 업데이트 상태를 확인했습니다.');
      }
    } catch (err) {
      if (!silent) {
        setErrorMsg(err instanceof Error ? err.message : '목록을 불러오지 못했습니다.');
      }
    } finally {
      setOtaLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void handleRefreshAll(true);
      void refreshRisuOtaState();
    }
  }, [open, handleRefreshAll, refreshRisuOtaState]);

  useEffect(() => {
    const onRisuChanged = () => {
      void refreshRisuOtaState();
    };
    window.addEventListener('rona:risu-ota-changed', onRisuChanged);
    return () => window.removeEventListener('rona:risu-ota-changed', onRisuChanged);
  }, [refreshRisuOtaState]);

  const applyGlobalDownloadSnapshots = useCallback(
    (snapshots: Record<string, GlobalOtaDownloadSnapshot>) => {
      const modSnaps = Object.values(snapshots).filter((s) => s.kind === 'module_ota');
      const activeMod = modSnaps.find((s) => s.active);
      if (activeMod) {
        setBusyModuleId(activeMod.key.replace(/^module:/, ''));
      } else {
        for (const finishedMod of modSnaps) {
          if (finishedMod.status === 'completed' && finishedMod.notice) {
            setNotice(finishedMod.notice);
            clearGlobalOtaDownloadTerminalState(finishedMod.key);
          } else if (finishedMod.status === 'error' && finishedMod.error) {
            setErrorMsg(finishedMod.error);
            clearGlobalOtaDownloadTerminalState(finishedMod.key);
          }
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    applyGlobalDownloadSnapshots(getAllGlobalOtaDownloadSnapshots());
    return subscribeGlobalOtaDownloads(applyGlobalDownloadSnapshots);
  }, [open, applyGlobalDownloadSnapshots]);

  // Built-in core mini-apps (present in main bundle, strictly gated by Store install state)
  const builtinCorePacks = useMemo(() => {
    const q = storeQuery.trim().toLowerCase();
    const list = cartridges
      .filter((c) => BUILTIN_CORE_MINIAPP_IDS.has(c.id))
      .sort((a, b) => BUILTIN_CORE_ORDER.indexOf(a.id) - BUILTIN_CORE_ORDER.indexOf(b.id));
    if (!q) return list;
    return list.filter((p) => {
      const displayName = BUILTIN_CORE_DISPLAY_NAMES[p.id] || p.name;
      return `${p.id} ${displayName} ${p.name} ${p.subtitle || ''}`.toLowerCase().includes(q);
    });
  }, [cartridges, storeQuery]);

  // User custom packs (Web endpoints / imported local packs not managed by OTA module registry)
  const customUserPacks = useMemo(() => {
    const q = storeQuery.trim().toLowerCase();
    const list = cartridges.filter((c) => !c.builtin && !c.ronaModuleId);
    if (!q) return list;
    return list.filter((p) =>
      `${p.id} ${p.name} ${p.subtitle || ''} ${p.endpointUrl || ''}`.toLowerCase().includes(q)
    );
  }, [cartridges, storeQuery]);

  // Separated OTA modules (excluding system settings modules and the 6 built-in core mini-apps)
  const mergedOtaRows = useMemo(() => {
    const excludedIds = new Set<string>([
      'rona-mod-device-sync',
      'rona-mod-hw-accel',
      ...Array.from(BUILTIN_CORE_MINIAPP_MODULE_IDS),
    ]);
    const excludedSlots = new Set<string>([
      'device_sync',
      'workshop',
      'presets',
      'model_hub',
      'model-hub',
      'gallery',
      'group_chat',
      'memory_docs',
      'memory-docs',
    ]);
    const map = new Map<
      string,
      {
        id: string;
        catalog?: RonaOtaModuleCatalogEntry;
        installed?: RonaInstalledModuleRecord;
      }
    >();
    for (const c of otaCatalog) {
      if (excludedIds.has(c.id) || (c.slot && excludedSlots.has(c.slot))) continue;
      map.set(c.id, { id: c.id, catalog: c });
    }
    for (const inst of installedModules) {
      if (excludedIds.has(inst.moduleId) || (inst.slot && excludedSlots.has(inst.slot))) continue;
      const cur = map.get(inst.moduleId);
      map.set(inst.moduleId, { id: inst.moduleId, catalog: cur?.catalog, installed: inst });
    }
    return Array.from(map.values());
  }, [otaCatalog, installedModules]);

  const filteredOtaRows = useMemo(() => {
    const q = storeQuery.trim().toLowerCase();
    if (!q) return mergedOtaRows;
    return mergedOtaRows.filter(({ id, catalog, installed }) => {
      const slot = installed?.slot || catalog?.slot;
      const hay = [
        id,
        installed?.name,
        catalog?.name,
        installed?.tagline,
        catalog?.tagline,
        installed?.description,
        catalog?.description,
        slot ? SLOT_LABELS[slot] : '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [mergedOtaRows, storeQuery]);

  const showRisuInStore = useMemo(() => {
    const q = storeQuery.trim().toLowerCase();
    if (!q) return true;
    return 'risuai 리수 캐릭터 롤플레이 채팅 번들'.includes(q);
  }, [storeQuery]);

  const showWebBundleUpdate = useMemo(() => {
    if (!platformOta?.webBundle.available) return false;
    const q = storeQuery.trim().toLowerCase();
    if (!q) return true;
    return 'rona 앱 화면 업데이트 기본 기능'.includes(q);
  }, [platformOta, storeQuery]);

  const hasModuleUpdate = useCallback(
    (row: {
      id: string;
      catalog?: RonaOtaModuleCatalogEntry;
      installed?: RonaInstalledModuleRecord;
    }): boolean => {
      if (!row.installed) return false;
      const latestVer = row.catalog ? cleanSemver(row.catalog.latestVersion) : '';
      if (latestVer && compareSemver(latestVer, row.installed.activeVersion) > 0) {
        return true;
      }
      if (
        (row.id === 'rona-mod-tag-dict' || row.installed.slot === 'tag_dict') &&
        hasTagDataPackageUpdate(installedTagData, remoteTagData)
      ) {
        return true;
      }
      return false;
    },
    [installedTagData, remoteTagData]
  );

  const updatableOtaRows = useMemo(
    () => mergedOtaRows.filter((row) => hasModuleUpdate(row)),
    [mergedOtaRows, hasModuleUpdate]
  );

  const risuHasUpdate = Boolean(risuInstalled && platformOta?.risu.available);
  const webBundleHasUpdate = Boolean(platformOta?.webBundle.available);
  const totalUpdateCount =
    updatableOtaRows.length + (risuHasUpdate ? 1 : 0) + (webBundleHasUpdate ? 1 : 0);

  // Built-in core mini-app install/uninstall handlers
  const handleInstallBuiltin = (pack: KoraCartridge) => {
    clearRonaModuleUserRemoved(pack.id);
    if (onSetCartridgeMounted) {
      onSetCartridgeMounted(pack.id, true);
    } else if (!pack.mounted) {
      onToggleMount(pack.id);
    }
    const label = BUILTIN_CORE_DISPLAY_NAMES[pack.id] || pack.name;
    setErrorMsg(null);
    setNotice(`${label} 미니앱을 설치했습니다.`);
  };

  const handleRemoveBuiltin = (pack: KoraCartridge) => {
    markRonaModuleUserRemoved(pack.id);
    if (onSetCartridgeMounted) {
      onSetCartridgeMounted(pack.id, false);
    } else if (pack.mounted) {
      onToggleMount(pack.id);
    }
    const label = BUILTIN_CORE_DISPLAY_NAMES[pack.id] || pack.name;
    setErrorMsg(null);
    setNotice(`${label} 미니앱을 제거했습니다.`);
  };

  const handleOpenBuiltin = (pack: KoraCartridge) => {
    if (onLaunchCartridge) {
      onLaunchCartridge(pack);
      if (!inline) onClose();
      return;
    }
    const slotMap: Record<string, RonaModuleSlot> = {
      'pack-workshop': 'workshop',
      'pack-presets': 'presets',
      'pack-model-hub': 'model_hub',
      'pack-ltm': 'memory_docs',
      'pack-image': 'gallery',
      'pack-group': 'group_chat',
      'pack-asset-studio': 'asset_studio',
    };
    const slot = slotMap[pack.id];
    if (slot && onOpenSlot) {
      onOpenSlot(slot);
    }
  };

  // RisuAI unified install / update / remove
  const handleInstallOrUpdateRisuOta = async () => {
    if (!isNativeAndroidApp()) {
      setErrorMsg('안드로이드 앱에서 RisuAI 설치를 지원합니다.');
      return;
    }
    if (risuBusy) return;
    const isUpdate = risuInstalled;
    setRisuBusy(true);
    setRisuPercent(0);
    setRisuStatusText(isUpdate ? 'RisuAI 최신 버전 업데이트 중...' : 'RisuAI 다운로드 및 설치 중...');
    setErrorMsg(null);
    setNotice(null);

    const pollTimer = window.setInterval(() => {
      void KoraOnDevice.getComponentUpdateProgress()
        .then((p) => {
          if (!p?.active) return;
          if (typeof p.percent === 'number' && p.percent >= 0) {
            setRisuPercent(Math.min(99, Math.round(p.percent)));
          }
          if (p.message) setRisuStatusText(p.message);
        })
        .catch(() => undefined);
    }, 350);

    try {
      const res = await KoraOnDevice.installRisuOtaFromUrl({
        manifestUrl: platformOta?.risu.manifestUrl || RISU_OTA_MANIFEST_URL,
        force: true,
      });
      if (!res?.ok) throw new Error(res?.message || 'RisuAI 설치에 실패했습니다.');
      clearRonaModuleUserRemoved('pack-risu');
      clearRonaModuleUserRemoved('rona-mod-risu-bridge');
      setRisuInstalled(true);
      setRisuVersionShort(res.shortSha || '');
      setRisuPercent(100);
      setPlatformOta((prev) =>
        prev
          ? {
              ...prev,
              risu: {
                ...prev.risu,
                installed: true,
                available: false,
                currentSha: res.sha || prev.risu.latestSha,
                currentShortSha: res.shortSha || prev.risu.latestShortSha,
              },
            }
          : prev
      );
      setNotice(isUpdate ? 'RisuAI를 최신 버전으로 업데이트했습니다.' : 'RisuAI 설치를 완료했습니다.');
      window.dispatchEvent(new CustomEvent('rona:risu-ota-changed', { detail: { installed: true } }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'RisuAI 설치에 실패했습니다.');
    } finally {
      window.clearInterval(pollTimer);
      setRisuBusy(false);
      setRisuStatusText('');
    }
  };

  const handleRemoveRisuOta = async () => {
    if (!isNativeAndroidApp() || risuBusy) return;
    setRisuBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      await KoraOnDevice.resetRisuOta();
      markRonaModuleUserRemoved('pack-risu');
      markRonaModuleUserRemoved('rona-mod-risu-bridge');
      setRisuInstalled(false);
      setRisuVersionShort('');
      setPlatformOta((prev) =>
        prev ? { ...prev, risu: { ...prev.risu, installed: false, available: false } } : prev
      );
      setNotice('RisuAI를 제거해 저장 공간을 회수했습니다. 대화 데이터는 보존됩니다.');
      window.dispatchEvent(new CustomEvent('rona:risu-ota-changed', { detail: { installed: false } }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'RisuAI 삭제에 실패했습니다.');
    } finally {
      setRisuBusy(false);
    }
  };

  // Unified separated module OTA install/update (frontend UI + backend/data package in one click)
  const handleInstallOrUpdateOtaModule = async (
    entry: RonaOtaModuleCatalogEntry,
    isUpdate = false
  ) => {
    setBusyModuleId(entry.id);
    setModuleInstallProgress((prev) => ({
      ...prev,
      [entry.id]: isUpdate ? '업데이트 준비 중...' : '통합 패키지 다운로드 준비 중...',
    }));
    setModuleInstallPercent((prev) => ({ ...prev, [entry.id]: 6 }));
    setErrorMsg(null);
    setNotice(null);

    const pollTimer = isNativeAndroidApp()
      ? window.setInterval(() => {
          void KoraOnDevice.getComponentUpdateProgress()
            .then((p) => {
              if (!p?.active) return;
              if (typeof p.percent === 'number' && p.percent >= 0) {
                setModuleInstallPercent((prev) => ({
                  ...prev,
                  [entry.id]: Math.min(98, Math.round(p.percent)),
                }));
              }
            })
            .catch(() => undefined);
        }, 350)
      : null;

    try {
      const rec = await startGlobalModuleOtaInstall(
        entry.id,
        entry.name,
        async () => {
          const installedRec = await installRonaModuleFromOta(entry, (stepMsg) => {
            setModuleInstallProgress((prev) => ({ ...prev, [entry.id]: stepMsg }));
          });
          // Ensure companion tag dataset is also updated when updating tag-dict
          if (
            (entry.id === 'rona-mod-tag-dict' || entry.slot === 'tag_dict') &&
            hasTagDataPackageUpdate(getInstalledTagDataPackage(), remoteTagData)
          ) {
            setModuleInstallProgress((prev) => ({
              ...prev,
              [entry.id]: '한국어 태그 사전 데이터 패키지 업데이트 중...',
            }));
            await installOrUpdateTagDataPackage(remoteTagData || undefined).catch(() => undefined);
          }
          return installedRec;
        },
        (installedRec) =>
          `${installedRec.name} v${installedRec.activeVersion} ${
            isUpdate ? '업데이트' : '통합 설치'
          }가 완료되었습니다.`
      );
      setModuleInstallPercent((prev) => ({ ...prev, [entry.id]: 100 }));
      setInstalledTagData(getInstalledTagDataPackage());
      if (rec.mode === 'workspace-tile') {
        onAddCartridge(buildCartridgeFromRonaModule(rec));
      }
      setNotice(
        `${rec.name} v${rec.activeVersion} ${isUpdate ? '업데이트' : '설치'}가 완료되었습니다.`
      );
      clearGlobalOtaDownloadTerminalState(`module:${entry.id}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '모듈 설치에 실패했습니다.');
    } finally {
      if (pollTimer !== null) window.clearInterval(pollTimer);
      setModuleInstallProgress((prev) => {
        const next = { ...prev };
        delete next[entry.id];
        return next;
      });
      setModuleInstallPercent((prev) => {
        const next = { ...prev };
        delete next[entry.id];
        return next;
      });
      const all = getAllGlobalOtaDownloadSnapshots();
      const activeMod = Object.values(all).find((s) => s.kind === 'module_ota' && s.active);
      setBusyModuleId(activeMod ? activeMod.key.replace(/^module:/, '') : null);
    }
  };

  // Web Core Bundle OTA update (unified mini-app update format)
  const handleUpdateWebBundle = async (autoReload = true): Promise<boolean> => {
    if (!platformOta?.webBundle.available || webBundleBusy) return false;
    setWebBundleBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await applyWebBundleOtaUpdate({
        manifestUrl: platformOta.webBundle.manifestUrl,
        currentSha: platformOta.webBundle.currentSha,
      });
      if (!res.ok) {
        throw new Error(res.message || '앱 업데이트에 실패했습니다.');
      }
      setPlatformOta((prev) =>
        prev ? { ...prev, webBundle: { ...prev.webBundle, available: false } } : prev
      );
      setNotice('RONA 앱 화면을 최신 버전으로 업데이트했습니다. 잠시 후 적용됩니다.');
      if (autoReload) {
        window.setTimeout(() => window.location.reload(), 900);
      }
      return true;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '앱 업데이트에 실패했습니다.');
      return false;
    } finally {
      setWebBundleBusy(false);
    }
  };

  // Unified Update All (all outdated mini-apps + RisuAI + Web Core Bundle)
  const handleUpdateAll = async () => {
    if (updatingAll || totalUpdateCount === 0) return;
    setUpdatingAll(true);
    setErrorMsg(null);
    setNotice(null);
    let updatedCount = 0;
    let shouldReload = false;
    try {
      for (const row of updatableOtaRows) {
        if (row.catalog && (row.catalog.downloadUrl || row.catalog.repo)) {
          await handleInstallOrUpdateOtaModule(row.catalog, true);
          updatedCount += 1;
        } else if (
          (row.id === 'rona-mod-tag-dict' || row.installed?.slot === 'tag_dict') &&
          hasTagDataPackageUpdate(installedTagData, remoteTagData)
        ) {
          const meta = await installOrUpdateTagDataPackage(remoteTagData || undefined);
          setInstalledTagData(meta);
          updatedCount += 1;
        }
      }
      if (risuHasUpdate) {
        await handleInstallOrUpdateRisuOta();
        updatedCount += 1;
      }
      if (webBundleHasUpdate) {
        const ok = await handleUpdateWebBundle(false);
        if (ok) {
          updatedCount += 1;
          shouldReload = true;
        }
      }
      if (updatedCount > 0) {
        setNotice(
          shouldReload
            ? `${updatedCount}개 항목을 모두 업데이트했습니다. 적용을 위해 앱을 다시 불러옵니다.`
            : `${updatedCount}개 미니앱 업데이트를 모두 완료했습니다.`
        );
        if (shouldReload) {
          window.setTimeout(() => window.location.reload(), 1000);
        }
      }
    } finally {
      setUpdatingAll(false);
    }
  };

  const handleOpenInstalledModule = (rec: RonaInstalledModuleRecord) => {
    if (!rec.enabled) {
      setRonaModuleEnabled(rec.moduleId, true);
    }
    if (rec.mode === 'slot-override' && rec.slot && onOpenSlot) {
      onOpenSlot(rec.slot);
      if (!inline) onClose();
      return;
    }
    if (onOpenMiniApp) {
      onOpenMiniApp(rec.packId);
      if (!inline) onClose();
      return;
    }
    onClose();
  };

  const handleRemoveModule = async (rec: RonaInstalledModuleRecord) => {
    setBusyModuleId(rec.moduleId);
    setErrorMsg(null);
    setNotice(null);
    try {
      await uninstallRonaModule(rec.moduleId);
      setInstalledTagData(getInstalledTagDataPackage());
      if (rec.mode === 'workspace-tile') {
        onDeleteCartridge(rec.packId);
      }
      setNotice(`"${rec.name}" 미니앱을 삭제했습니다.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '미니앱 삭제에 실패했습니다.');
    } finally {
      setBusyModuleId(null);
    }
  };

  const handleCreateEndpointPack = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);

    const cleanName = name.trim();
    const normalized = normalizeUrl(endpointUrl);
    if (!cleanName) {
      setErrorMsg('미니앱 이름을 입력해 주세요.');
      return;
    }
    if (!normalized) {
      setErrorMsg('http:// 또는 https:// 형식의 올바른 웹 주소를 입력해 주세요.');
      return;
    }
    try {
      if (typeof window !== 'undefined' && new URL(normalized).origin === window.location.origin) {
        setErrorMsg('앱 내부 주소는 외부 웹 미니앱으로 등록할 수 없습니다.');
        return;
      }
    } catch {
      setErrorMsg('올바른 웹 주소를 입력해 주세요.');
      return;
    }

    const hostLabel = normalized.replace(/^https?:\/\//, '').split('/')[0];
    const existingPack = editingPackId
      ? cartridges.find((c) => c.id === editingPackId && !c.builtin)
      : undefined;
    const pack: KoraCartridge = {
      id: existingPack ? existingPack.id : `pack-ep-${Date.now()}`,
      name: cleanName,
      subtitle: subtitle.trim() || hostLabel,
      version: existingPack?.version || '1.0',
      author: existingPack?.author || '사용자',
      kind: 'custom_endpoint',
      icon,
      accent,
      mounted: existingPack ? existingPack.mounted : true,
      builtin: false,
      endpointUrl: normalized,
      openInNativeBrowser,
      desktopMode,
      createdAt: existingPack?.createdAt || new Date().toISOString().slice(0, 10),
    };

    onAddCartridge(pack);
    setEditingPackId(null);
    setName('');
    setSubtitle('');
    setEndpointUrl('');
    setActiveSheet('none');
    setNotice(
      existingPack
        ? `"${pack.name}" 웹 미니앱 설정을 수정했습니다.`
        : `"${pack.name}" 웹 미니앱을 추가했습니다.`
    );
  };

  const handleStartEditPack = (pack: KoraCartridge) => {
    if (pack.builtin) return;
    setEditingPackId(pack.id);
    setName(pack.name);
    setSubtitle(pack.subtitle || '');
    setEndpointUrl(pack.endpointUrl || '');
    setIcon(pack.icon);
    setAccent(pack.accent);
    setOpenInNativeBrowser(pack.openInNativeBrowser ?? true);
    setDesktopMode(pack.desktopMode ?? true);
    setErrorMsg(null);
    setNotice(null);
    setActiveSheet('create');
  };

  const handlePickPackFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await importCartridgeFile(file);
      if (res.cartridge) {
        onAddCartridge(res.cartridge);
      }
      setNotice(res.notice);
      setActiveSheet('none');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '파일을 불러오지 못했습니다.');
    } finally {
      setImporting(false);
    }
  };

  const totalVisibleItems =
    (showWebBundleUpdate ? 1 : 0) +
    builtinCorePacks.length +
    (showRisuInStore ? 1 : 0) +
    filteredOtaRows.length +
    customUserPacks.length;

  const contentInner = (
    <div className="h-full flex flex-col overflow-hidden relative">
      {!inline && (
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-white/20" />
        </div>
      )}

      {/* Simplified Single Store Header: ← 스토어 | [전체 업데이트] [새로고침] [⋯] */}
      {!hideHeader && (
        <header
          data-testid="store-header"
          className={`sticky top-0 z-20 shrink-0 bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)] ${
            inline ? 'pt-[var(--safe-top)]' : ''
          }`}
        >
          <div className="max-w-2xl mx-auto h-13 px-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={onClose}
                aria-label="뒤로 가기"
                className="w-8 h-8 -ml-1 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/10 flex items-center justify-center text-[var(--kora-text)] shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <h1 className="text-[15px] font-semibold text-[var(--kora-text)] truncate">
                스토어
              </h1>
            </div>

            <div className="flex items-center gap-1.5 shrink-0 relative">
              {totalUpdateCount > 0 && (
                <button
                  type="button"
                  data-testid="store-update-all-btn"
                  disabled={updatingAll || Boolean(busyModuleId) || risuBusy || webBundleBusy}
                  onClick={() => void handleUpdateAll()}
                  className="h-8 px-2.5 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-55"
                >
                  {updatingAll ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <CloudDownload className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="tabular-nums">
                    {updatingAll ? '업데이트 중...' : `전체 업데이트 ${totalUpdateCount}`}
                  </span>
                </button>
              )}

              <button
                type="button"
                data-testid="store-refresh-btn"
                disabled={otaLoading || updatingAll}
                onClick={() => void handleRefreshAll(false)}
                title={otaCheckedAt ? `최근 확인 ${otaCheckedAt}` : '목록 새로고침'}
                aria-label="새로고침"
                className="w-8 h-8 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/10 flex items-center justify-center text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)] disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${otaLoading ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                data-testid="store-more-menu-btn"
                aria-label="더보기 메뉴"
                aria-expanded={moreMenuOpen}
                onClick={() => setMoreMenuOpen((v) => !v)}
                className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                  moreMenuOpen
                    ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                    : 'text-[var(--kora-text-secondary)] hover:bg-black/[0.06] dark:hover:bg-white/10 hover:text-[var(--kora-text)]'
                }`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {/* Overflow Menu: 웹 추가 · 가져오기 */}
              {moreMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setMoreMenuOpen(false)}
                  />
                  <div
                    role="menu"
                    data-testid="store-more-menu"
                    className="absolute right-0 top-10 z-40 w-44 rounded-2xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] backdrop-blur-xl shadow-2xl py-1.5 overflow-hidden"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="store-menu-web-add"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setEditingPackId(null);
                        setName('');
                        setSubtitle('');
                        setEndpointUrl('');
                        setErrorMsg(null);
                        setActiveSheet('create');
                      }}
                      className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[var(--kora-text)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] flex items-center gap-2.5"
                    >
                      <Globe className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" />
                      <span>웹 미니앱 추가</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="store-menu-import"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setErrorMsg(null);
                        setActiveSheet('import');
                      }}
                      className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[var(--kora-text)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] flex items-center gap-2.5"
                    >
                      <Upload className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>파일에서 가져오기</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>
      )}

      {/* Body: Search Bar + Single Unified Mini-App List */}
      <div className="flex-1 overflow-y-auto overscroll-contain">
        <div className="max-w-2xl mx-auto px-4 pt-3.5 pb-[max(2rem,var(--safe-bottom))] space-y-3">
          {/* Search Input */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--kora-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              data-testid="store-search-input"
              value={storeQuery}
              onChange={(e) => setStoreQuery(e.target.value)}
              placeholder="미니앱 이름 또는 기능 검색"
              aria-label="미니앱 검색"
              className="kora-input w-full h-10 pl-9 pr-3.5 rounded-xl text-xs text-[var(--kora-text)]"
            />
          </div>

          {notice && (
            <p
              role="status"
              className="rounded-xl px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 font-medium"
            >
              {notice}
            </p>
          )}
          {errorMsg && (
            <p
              role="alert"
              className="rounded-xl px-3 py-2 text-xs text-rose-700 dark:text-rose-300 bg-rose-500/10 border border-rose-500/25 font-medium"
            >
              {errorMsg}
            </p>
          )}

          {totalVisibleItems === 0 ? (
            <div className="kora-glass-tile rounded-2xl p-6 text-center space-y-1.5">
              <p className="text-xs font-semibold text-[var(--kora-text)]">
                검색 결과가 없습니다.
              </p>
              <p className="text-[11px] text-[var(--kora-text-muted)]">
                다른 검색어를 입력하거나 우측 상단 새로고침을 눌러 보세요.
              </p>
            </div>
          ) : (
            <div data-testid="store-unified-list" className="space-y-2">
              {/* 1. Unified Web Core Bundle Update Row (only shown when update available) */}
              {showWebBundleUpdate && platformOta && (
                <div
                  data-testid="store-module-web-bundle"
                  className="kora-glass-tile rounded-2xl p-3 border border-[var(--kora-accent-border)]"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <WorkspaceOutlineIcon accent="#38BDF8" size="vault">
                        <Sparkles className="w-5 h-5" strokeWidth={1.85} />
                      </WorkspaceOutlineIcon>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-semibold text-[var(--kora-text)] truncate">
                            RONA 앱 업데이트
                          </span>
                          <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] shrink-0">
                            업데이트
                          </span>
                        </div>
                        <p className="text-xs text-[var(--kora-text-secondary)] truncate">
                          앱 화면 및 기본 기능 최신 업데이트
                        </p>
                        <p className="text-[11px] font-mono text-[var(--kora-text-muted)] truncate tabular-nums">
                          {platformOta.webBundle.currentShortSha || '현재'} →{' '}
                          {platformOta.webBundle.latestShortSha || '최신'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={webBundleBusy || updatingAll}
                      onClick={() => void handleUpdateWebBundle(true)}
                      className="kora-btn-primary kora-press h-9 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-55"
                    >
                      {webBundleBusy ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <CloudDownload className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{webBundleBusy ? '적용 중' : '업데이트'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* 2. Built-in Code Mini-Apps (Strictly install/uninstall gated) */}
              {builtinCorePacks.map((pack) => {
                const badge = getWorkspaceBadgeMeta(pack.kind, pack.accent);
                const displayName = BUILTIN_CORE_DISPLAY_NAMES[pack.id] || pack.name;
                const installed = Boolean(pack.mounted);
                return (
                  <div
                    key={pack.id}
                    data-testid={`store-module-${pack.id}`}
                    className="kora-glass-tile rounded-2xl p-3"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          installed ? handleOpenBuiltin(pack) : handleInstallBuiltin(pack)
                        }
                        className="flex items-center gap-3 min-w-0 flex-1 text-left"
                      >
                        <WorkspaceOutlineIcon
                          accent={badge.bg}
                          size="vault"
                          icon={pack.icon}
                          customImageSrc={pack.iconDataUrl}
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-sm font-semibold text-[var(--kora-text)] truncate">
                              {displayName}
                            </span>
                            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-black/[0.05] dark:bg-white/[0.08] text-[var(--kora-text-secondary)] shrink-0">
                              기본
                            </span>
                          </div>
                          <p className="text-xs text-[var(--kora-text-secondary)] truncate">
                            {pack.subtitle || 'RONA 핵심 미니앱'}
                          </p>
                          <p className="text-[11px] text-[var(--kora-text-muted)] truncate">
                            {installed ? '설치됨 · 탭하여 열기' : '미설치'}
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {installed ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleOpenBuiltin(pack)}
                              aria-label={`${displayName} 열기`}
                              className="w-9 h-9 rounded-full bg-emerald-500 text-white shadow-sm flex items-center justify-center shrink-0"
                            >
                              <Check className="w-4 h-4" strokeWidth={2.75} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveBuiltin(pack)}
                              aria-label={`${displayName} 삭제`}
                              className="kora-btn-glass kora-press h-9 w-9 rounded-xl text-rose-500 flex items-center justify-center shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleInstallBuiltin(pack)}
                            aria-label={`${displayName} 설치`}
                            className="w-9 h-9 rounded-full bg-[#29B6F6] hover:bg-[#38BDF8] text-white shadow-sm flex items-center justify-center shrink-0 transition-transform active:scale-95"
                          >
                            <Plus className="w-4 h-4" strokeWidth={2.75} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* 3. RisuAI On-Demand Bundle Row (Unified Update Format) */}
              {showRisuInStore && (
                <div
                  data-testid="store-module-risu"
                  className="kora-glass-tile rounded-2xl p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (risuInstalled) {
                          onOpenRisu?.();
                          if (!inline) onClose();
                        } else {
                          void handleInstallOrUpdateRisuOta();
                        }
                      }}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <WorkspaceBrandIcon
                        src={RISU_ICON_PATH}
                        variant="risu"
                        size="vault"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-semibold text-[var(--kora-text)] truncate">
                            RisuAI
                          </span>
                          <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium tabular-nums bg-black/[0.05] dark:bg-white/[0.08] text-[var(--kora-text-secondary)] shrink-0">
                            54.6 MB
                          </span>
                          {risuHasUpdate && (
                            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] shrink-0">
                              업데이트
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[var(--kora-text-secondary)] truncate">
                          캐릭터 롤플레이 · 세이브 데이터 보존
                        </p>
                        <p className="text-[11px] text-[var(--kora-text-muted)] truncate tabular-nums">
                          {risuBusy
                            ? `${risuStatusText || '설치 중...'} · ${risuPercent}%`
                            : risuHasUpdate && platformOta
                              ? `${risuVersionShort || '현재'} → ${platformOta.risu.latestShortSha || '최신'}`
                              : risuInstalled
                                ? `설치됨${risuVersionShort ? ` · ${risuVersionShort}` : ''} · 탭하여 열기`
                                : '미설치'}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {risuHasUpdate && (
                        <button
                          type="button"
                          disabled={risuBusy || updatingAll}
                          onClick={() => void handleInstallOrUpdateRisuOta()}
                          className="kora-btn-primary kora-press h-9 px-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-55"
                        >
                          {risuBusy ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                          ) : (
                            <CloudDownload className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>업데이트</span>
                        </button>
                      )}
                      {risuInstalled ? (
                        <>
                          <button
                            type="button"
                            disabled={risuBusy}
                            onClick={() => {
                              onOpenRisu?.();
                              if (!inline) onClose();
                            }}
                            aria-label="RisuAI 열기"
                            className="w-9 h-9 rounded-full bg-emerald-500 text-white shadow-sm flex items-center justify-center shrink-0"
                          >
                            <Check className="w-4 h-4" strokeWidth={2.75} />
                          </button>
                          <button
                            type="button"
                            disabled={risuBusy}
                            onClick={() => void handleRemoveRisuOta()}
                            aria-label="RisuAI 번들 삭제"
                            className="kora-btn-glass kora-press h-9 w-9 rounded-xl text-rose-500 flex items-center justify-center shrink-0 disabled:opacity-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={risuBusy || updatingAll}
                          onClick={() => void handleInstallOrUpdateRisuOta()}
                          className="kora-btn-primary kora-press h-9 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                        >
                          {risuBusy ? (
                            <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                          ) : (
                            <CloudDownload className="w-4 h-4 shrink-0" />
                          )}
                          <span className="tabular-nums">
                            {risuBusy ? `${risuPercent}%` : '설치'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {risuBusy && (
                    <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#29B6F6] transition-all duration-200"
                        style={{ width: `${Math.max(4, risuPercent)}%` }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* 4. Separated OTA Modules (Unified Frontend + Backend/Data Install & Update) */}
              {filteredOtaRows.map((row) => {
                const { id, catalog, installed } = row;
                const title = installed?.name || catalog?.name || id;
                const oneLineDesc =
                  catalog?.tagline?.trim() ||
                  installed?.tagline?.trim() ||
                  catalog?.description?.trim() ||
                  installed?.description?.trim() ||
                  '필요할 때 설치해 사용하는 독립 미니앱';
                const slot = (installed?.slot || catalog?.slot || undefined) as
                  | RonaModuleSlot
                  | undefined;
                const latestVer = catalog ? cleanSemver(catalog.latestVersion) : '';
                const activeVer = installed?.activeVersion || '';
                const hasUpdate = hasModuleUpdate(row);
                const isBusy = busyModuleId === id;
                const progressText = moduleInstallProgress[id];
                const progressPct = moduleInstallPercent[id] ?? 0;
                const rawSizeBytes = catalog?.sizeBytes ?? installed?.sizeBytes ?? 0;
                const isBundlePack =
                  catalog?.installKind === 'bundle_pack' ||
                  rawSizeBytes >= BUNDLE_PACK_SIZE_THRESHOLD;
                const sizeText =
                  id === 'rona-mod-tag-dict' ? '27.5 MB' : formatModuleSize(rawSizeBytes);
                const iconKey = resolveModuleIconKey(catalog?.icon || installed?.icon, slot);
                const accentColor =
                  catalog?.accent ||
                  installed?.accent ||
                  (slot ? SLOT_DEFAULT_ACCENT[slot] : '#3B9EFF');
                const isLana = slot === 'lana' || id === 'rona-mod-lana';

                const versionLineParts: string[] = [];
                if (installed) {
                  versionLineParts.push(
                    hasUpdate && latestVer && latestVer !== activeVer
                      ? `v${activeVer} → v${latestVer}`
                      : hasUpdate
                        ? `v${activeVer} · 데이터 업데이트 있음`
                        : `v${activeVer}`
                  );
                  versionLineParts.push(installed.enabled ? '설치됨 · 탭하여 열기' : '일시 중지');
                } else {
                  if (latestVer) versionLineParts.push(`v${latestVer}`);
                  versionLineParts.push('미설치');
                }

                return (
                  <div
                    key={id}
                    data-testid={`store-module-${id}`}
                    className="kora-glass-tile rounded-2xl p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          if (installed) {
                            handleOpenInstalledModule(installed);
                          } else if (catalog && (catalog.downloadUrl || catalog.repo)) {
                            void handleInstallOrUpdateOtaModule(catalog, false);
                          }
                        }}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left"
                      >
                        {isLana ? (
                          <WorkspaceBrandIcon
                            src={LANA_ICON_PATH}
                            variant="lana"
                            size="vault"
                          />
                        ) : (
                          <WorkspaceOutlineIcon
                            accent={accentColor}
                            size="vault"
                            icon={iconKey}
                            customImageSrc={installed?.iconDataUrl}
                          />
                        )}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-sm font-semibold text-[var(--kora-text)] truncate">
                              {title}
                            </span>
                            {sizeText && (
                              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium tabular-nums bg-black/[0.05] dark:bg-white/[0.08] text-[var(--kora-text-secondary)] shrink-0">
                                {sizeText}
                              </span>
                            )}
                            {hasUpdate && (
                              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] shrink-0">
                                업데이트
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[var(--kora-text-secondary)] truncate">
                            {oneLineDesc}
                          </p>
                          <p className="text-[11px] text-[var(--kora-text-muted)] truncate tabular-nums">
                            {isBusy && progressText
                              ? `${progressText}${progressPct > 0 ? ` · ${progressPct}%` : ''}`
                              : versionLineParts.join(' · ')}
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!installed && catalog && (catalog.downloadUrl || catalog.repo) && (
                          isBundlePack ? (
                            <button
                              type="button"
                              disabled={isBusy || updatingAll}
                              onClick={() => void handleInstallOrUpdateOtaModule(catalog, false)}
                              className="kora-btn-primary kora-press h-9 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                            >
                              {isBusy ? (
                                <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                              ) : (
                                <CloudDownload className="w-4 h-4 shrink-0" />
                              )}
                              <span className="tabular-nums">
                                {isBusy ? `${progressPct}%` : '설치'}
                              </span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy || updatingAll}
                              onClick={() => void handleInstallOrUpdateOtaModule(catalog, false)}
                              aria-label={`${title} 설치`}
                              className="w-9 h-9 rounded-full bg-[#29B6F6] hover:bg-[#38BDF8] text-white shadow-sm flex items-center justify-center shrink-0 transition-transform active:scale-95 disabled:opacity-60"
                            >
                              {isBusy ? (
                                <RefreshCw className="w-4 h-4 animate-spin" />
                              ) : (
                                <Plus className="w-4 h-4" strokeWidth={2.75} />
                              )}
                            </button>
                          )
                        )}

                        {installed && hasUpdate && catalog && (catalog.downloadUrl || catalog.repo) && (
                          <button
                            type="button"
                            disabled={isBusy || updatingAll}
                            onClick={() => void handleInstallOrUpdateOtaModule(catalog, true)}
                            className="kora-btn-primary kora-press h-9 px-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-55"
                          >
                            {isBusy ? (
                              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                            ) : (
                              <CloudDownload className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>업데이트</span>
                          </button>
                        )}

                        {installed && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleOpenInstalledModule(installed)}
                              aria-label={`${title} 열기`}
                              className="w-9 h-9 rounded-full bg-emerald-500 text-white shadow-sm flex items-center justify-center shrink-0 disabled:opacity-55"
                            >
                              <Check className="w-4 h-4" strokeWidth={2.75} />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy || updatingAll}
                              onClick={() => void handleRemoveModule(installed)}
                              aria-label={`${title} 삭제`}
                              className="kora-btn-glass kora-press h-9 w-9 rounded-xl text-rose-500 flex items-center justify-center shrink-0 disabled:opacity-55"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {isBusy && (
                      <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#29B6F6] transition-all duration-200"
                          style={{ width: `${Math.max(8, progressPct)}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}

              {/* 5. User Custom Web / Local ZIP Mini-Apps */}
              {customUserPacks.map((pack) => {
                const badge = getWorkspaceBadgeMeta(pack.kind, pack.accent);
                return (
                  <div
                    key={pack.id}
                    data-testid={`store-custom-${pack.id}`}
                    className="kora-glass-tile rounded-2xl p-3"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          onLaunchCartridge?.(pack);
                          if (!inline) onClose();
                        }}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left"
                      >
                        <WorkspaceOutlineIcon
                          accent={badge.bg}
                          size="vault"
                          icon={pack.icon}
                          customImageSrc={pack.iconDataUrl}
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-sm font-semibold text-[var(--kora-text)] truncate">
                              {pack.name}
                            </span>
                            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-black/[0.05] dark:bg-white/[0.08] text-[var(--kora-text-secondary)] shrink-0">
                              사용자
                            </span>
                          </div>
                          <p className="text-xs text-[var(--kora-text-secondary)] truncate">
                            {pack.subtitle || pack.endpointUrl || '사용자 추가 미니앱'}
                          </p>
                        </div>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        {pack.kind === 'custom_endpoint' && (
                          <button
                            type="button"
                            onClick={() => handleStartEditPack(pack)}
                            aria-label={`${pack.name} 수정`}
                            className="kora-btn-glass kora-press h-9 w-9 rounded-xl text-[var(--kora-text-secondary)] flex items-center justify-center"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void exportCartridgeToFile(pack).catch((err) =>
                              setErrorMsg(
                                err instanceof Error ? err.message : '내보내기에 실패했습니다.'
                              )
                            )
                          }
                          aria-label={`${pack.name} 내보내기`}
                          className="kora-btn-glass kora-press h-9 w-9 rounded-xl text-[var(--kora-text-secondary)] flex items-center justify-center"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteCartridge(pack.id)}
                          aria-label={`${pack.name} 삭제`}
                          className="kora-btn-glass kora-press h-9 w-9 rounded-xl text-rose-500 flex items-center justify-center"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Modal Overlay: 웹 미니앱 추가 / 수정 (from ⋯ menu) */}
      {activeSheet === 'create' && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => {
            setActiveSheet('none');
            setEditingPackId(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={editingPackId ? '웹 미니앱 수정' : '웹 미니앱 추가'}
            className="w-full sm:max-w-md max-h-[85dvh] rounded-t-3xl sm:rounded-3xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 border-b border-[var(--kora-border)] flex items-center justify-between gap-2 shrink-0">
              <h2 className="text-[15px] font-semibold text-[var(--kora-text)]">
                {editingPackId ? '웹 미니앱 수정' : '웹 미니앱 추가'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setActiveSheet('none');
                  setEditingPackId(null);
                }}
                aria-label="닫기"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--kora-text-muted)] hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleCreateEndpointPack}
              className="flex-1 overflow-y-auto p-4 pb-[max(1.25rem,var(--safe-bottom))] space-y-3.5"
            >
              <p className="text-xs text-[var(--kora-text-muted)]">
                외부 WebUI 주소를 미니앱으로 등록합니다. IP:포트만 입력해도 연결됩니다.
              </p>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[var(--kora-text-secondary)]">
                  이름
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="예: 내 PC ComfyUI"
                  className="kora-input w-full h-10 px-3 rounded-xl text-sm text-[var(--kora-text)]"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[var(--kora-text-secondary)]">
                  웹 주소
                </label>
                <input
                  type="text"
                  inputMode="url"
                  value={endpointUrl}
                  onChange={(e) => setEndpointUrl(e.target.value)}
                  placeholder="192.168.0.10:8188 또는 comfy.example.com"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="kora-input w-full h-10 px-3 rounded-xl text-sm font-mono text-[var(--kora-text)]"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[var(--kora-text-secondary)]">
                  간단한 설명
                </label>
                <input
                  type="text"
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  placeholder="예: 집 PC 워크플로우 생성기"
                  className="kora-input w-full h-10 px-3 rounded-xl text-sm text-[var(--kora-text)]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-[var(--kora-text-secondary)]">
                    아이콘
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {ICON_OPTIONS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setIcon(opt.key)}
                        className={`kora-press h-9 w-full rounded-xl border flex items-center justify-center ${
                          icon === opt.key
                            ? 'border-[#3B9EFF] bg-[#3B9EFF]/15 text-[#3B9EFF]'
                            : 'border-[var(--kora-border)] text-[var(--kora-text-muted)]'
                        }`}
                        title={opt.label}
                        aria-label={opt.label}
                      >
                        <CartridgeIcon icon={opt.key} className="w-4 h-4" />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-[var(--kora-text-secondary)]">
                    색상
                  </span>
                  <div className="grid grid-cols-5 gap-2 pt-1 place-items-center">
                    {ACCENT_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setAccent(hex)}
                        className={`kora-press w-6 h-6 rounded-full ${
                          accent === hex
                            ? 'ring-2 ring-offset-2 ring-offset-white dark:ring-offset-[#131620] ring-slate-900 dark:ring-white scale-105'
                            : 'opacity-80 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: hex }}
                        aria-label={`색상 ${hex}`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[var(--kora-text-secondary)]">
                <div className="flex items-center gap-2.5 min-h-[34px]">
                  <TactileSwitch
                    size="sm"
                    checked={openInNativeBrowser}
                    onChange={setOpenInNativeBrowser}
                    ariaLabel="전용 브라우저로 열기"
                  />
                  <span>전용 브라우저로 열기</span>
                </div>
                <div className="flex items-center gap-2.5 min-h-[34px]">
                  <TactileSwitch
                    size="sm"
                    checked={desktopMode}
                    onChange={setDesktopMode}
                    ariaLabel="PC 화면 비율"
                  />
                  <span>PC 화면 비율</span>
                </div>
              </div>

              <button
                type="submit"
                className="kora-btn-primary w-full h-11 rounded-xl text-sm font-semibold flex items-center justify-center gap-2"
              >
                <Globe className="w-4 h-4" />
                {editingPackId ? '수정 저장' : '추가하기'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal Overlay: 파일에서 가져오기 (from ⋯ menu) */}
      {activeSheet === 'import' && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setActiveSheet('none')}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="파일에서 미니앱 가져오기"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] backdrop-blur-xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 border-b border-[var(--kora-border)] flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-[var(--kora-text)]">
                파일에서 가져오기
              </h2>
              <button
                type="button"
                onClick={() => setActiveSheet('none')}
                aria-label="닫기"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--kora-text-muted)] hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 pb-[max(1.5rem,var(--safe-bottom))] space-y-4 text-center">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] flex items-center justify-center">
                <Package className="w-5 h-5" strokeWidth={1.75} />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[var(--kora-text)]">
                  미니앱 파일 선택
                </p>
                <p className="text-xs text-[var(--kora-text-muted)]">
                  미니앱 압축 파일(.zip)이나 설정 파일(.json)을 바로 설치합니다.
                </p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".zip,.json,.kpack.json"
                onChange={(e) => void handlePickPackFile(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
                className="kora-btn-primary w-full h-11 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {importing ? (
                  <FolderPlus className="w-4 h-4 animate-pulse" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                <span>{importing ? '설치 중...' : '파일 선택'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (inline) {
    return <div className="h-full w-full flex flex-col overflow-hidden">{contentInner}</div>;
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="vault-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-md p-0 sm:p-4"
          onClick={onClose}
        >
          <motion.div
            key="vault-sheet"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="kora-glass-modal w-full sm:max-w-xl max-h-[88dvh] flex flex-col rounded-t-[24px] sm:rounded-[24px] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {contentInner}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
