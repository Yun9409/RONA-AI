import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CloudDownload,
  Download,
  Edit3,
  ExternalLink,
  FolderPlus,
  Gamepad2,
  Globe,
  Package,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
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
  rollbackRonaModuleVersion,
  setRonaModuleEnabled,
  subscribeRonaModules,
  uninstallRonaModule,
} from '../sdk/ronaExtensionStore';
import type {
  RonaInstalledModuleRecord,
  RonaModuleCategory,
  RonaModuleSlot,
  RonaOtaModuleCatalogEntry,
} from '../sdk/ronaSdkTypes';
import type { CartridgeIconKey, KoraCartridge } from '../types/cartridge';
import { useOverlayBackHandler } from '../utils/backNavigation';
import {
  buildCartridgeFromRonaModule,
  exportCartridgeToFile,
  getBuiltinCartridgeIconPath,
  importCartridgeFile,
  LANA_ICON_PATH,
  RISU_ICON_PATH,
} from '../utils/cartridgeStore';
import {
  clearGlobalOtaDownloadTerminalState,
  fetchLatestTagDataRelease,
  getAllGlobalOtaDownloadSnapshots,
  getGlobalOtaDownloadSnapshot,
  getInstalledTagDataPackage,
  GLOBAL_GAMENATIVE_APK_KEY,
  GLOBAL_TAG_DATA_KEY,
  hasTagDataPackageUpdate,
  installOrUpdateTagDataPackage,
  reconcileGlobalApkDownloadFromNative,
  startGlobalApkDownload,
  startGlobalModuleOtaInstall,
  subscribeGlobalOtaDownloads,
  type GlobalOtaDownloadSnapshot,
  type RonaTagDataPackageMeta,
  type RonaTagDataRemoteRelease,
} from '../utils/componentUpdater';
import { normalizeUrl } from '../utils/localBackends';
import {
  isDesktopApp,
  isNativeAndroidApp,
  KoraOnDevice,
  type ComponentUpdateProgress,
  type PcRuntimeStatus,
} from '../utils/nativeBridge';
import { CartridgeIcon, WorkspaceBrandIcon, WorkspaceOutlineIcon } from './CartridgeIcon';
import { getWorkspaceBadgeMeta } from '../utils/workspaceBadgeMeta';
import { SegmentedControl, TactileSwitch } from './ui/RonaPrimitives';
import {
  getHwAccelModuleState,
  installHwAccelModule,
  setHwAccelModuleEnabled,
  subscribeHwAccelModule,
  uninstallHwAccelModule,
  type HwAccelModuleState,
} from '../utils/hwAccelModuleStore';

interface CartridgeVaultModalProps {
  open: boolean;
  inline?: boolean;
  cartridges: KoraCartridge[];
  onClose: () => void;
  onToggleMount: (id: string) => void;
  onAddCartridge: (pack: KoraCartridge) => void;
  onDeleteCartridge: (id: string) => void;
  onOpenSlot?: (slot: RonaModuleSlot) => void;
  onOpenRisu?: () => void;
  onOpenMiniApp?: (extensionId: string) => void;
}

type VaultTab = 'ota' | 'shelf' | 'updates' | 'create' | 'import';

type StoreCategoryFilter =
  | 'explore'
  | 'installed'
  | 'engine_voice'
  | 'creative_rp'
  | 'tools';

const STORE_CATEGORY_CHIPS: Array<{ id: StoreCategoryFilter; label: string }> = [
  { id: 'explore', label: '탐색' },
  { id: 'installed', label: '설치됨' },
  { id: 'engine_voice', label: '엔진·음성' },
  { id: 'creative_rp', label: '창작·롤플레이' },
  { id: 'tools', label: '도구' },
];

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
  group_chat: '#EC4899',
  presets: '#10B981',
  device_sync: '#0284C7',
};

const BUILTIN_ID_TO_SLOT: Record<string, RonaModuleSlot> = {
  'pack-locale': 'encoding-fix',
  'pack-rpgmaker': 'game-player',
  'pack-sd-studio': 'lana',
  'pack-media': 'media-player',
  'pack-voice-studio': 'voice-studio',
  'pack-aicore': 'aicore-lab',
  'pack-agents': 'agent-hub',
  'pack-webui': 'webui-studio',
  'pack-tag-dict': 'tag_dict',
  'pack-workshop': 'workshop',
  'pack-model-hub': 'model_hub',
  'pack-image': 'gallery',
  'pack-group': 'group_chat',
  'pack-ltm': 'memory_docs',
  'pack-presets': 'presets',
  'pack-server-hub': 'device_sync',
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

function resolveModuleCategory(
  catalog?: RonaOtaModuleCatalogEntry,
  installed?: RonaInstalledModuleRecord
): RonaModuleCategory {
  if (catalog?.category) return catalog.category;
  if (installed?.category) return installed.category;
  const slot = installed?.slot || catalog?.slot;
  switch (slot) {
    case 'lana':
    case 'webui-studio':
    case 'gallery':
    case 'workshop':
    case 'group_chat':
      return 'creative';
    case 'voice-studio':
      return 'voice';
    case 'aicore-lab':
    case 'model-hub':
    case 'model_hub':
    case 'memory_docs':
      return 'engine';
    case 'memory-docs':
      return 'memory';
    case 'game-player':
    case 'media-player':
      return 'entertainment';
    case 'tag_dict':
    case 'agent-hub':
    case 'encoding-fix':
    case 'presets':
    case 'device_sync':
    default:
      return 'tools';
  }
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
  cartridges,
  onClose,
  onToggleMount,
  onAddCartridge,
  onDeleteCartridge,
  onOpenSlot,
  onOpenRisu,
  onOpenMiniApp,
}) => {
  const [tab, setTab] = useState<VaultTab>('ota');
  const [storeQuery, setStoreQuery] = useState('');
  const [storeCategory, setStoreCategory] = useState<StoreCategoryFilter>('explore');
  const [moduleInstallProgress, setModuleInstallProgress] = useState<Record<string, string>>({});
  const [moduleInstallPercent, setModuleInstallPercent] = useState<Record<string, number>>({});
  const [risuInstalled, setRisuInstalled] = useState<boolean>(false);
  const [risuVersionShort, setRisuVersionShort] = useState<string>('');
  const [risuBusy, setRisuBusy] = useState<boolean>(false);
  const [risuPercent, setRisuPercent] = useState<number>(0);
  const [risuStatusText, setRisuStatusText] = useState<string>('');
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

  // Universal OTA Modules & Multi-Version Vault State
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

  // Tag Data Package (`rona-data-tags-kr`) State
  const [installedTagData, setInstalledTagData] = useState<RonaTagDataPackageMeta | null>(() =>
    getInstalledTagDataPackage()
  );
  const [hwAccelMod, setHwAccelMod] = useState<HwAccelModuleState>(() => getHwAccelModuleState());
  const [remoteTagData, setRemoteTagData] = useState<RonaTagDataRemoteRelease | null>(null);
  const [tagDataBusy, setTagDataBusy] = useState<boolean>(
    () => Boolean(getGlobalOtaDownloadSnapshot(GLOBAL_TAG_DATA_KEY)?.active)
  );

  useEffect(() => {
    const unsubOta = subscribeRonaModules(setInstalledModules);
    const unsubHw = subscribeHwAccelModule(setHwAccelMod);
    return () => {
      unsubOta();
      unsubHw();
    };
  }, []);

  const handleRefreshOtaCatalog = useCallback(async (silent = false) => {
    setOtaLoading(true);
    if (!silent) {
      setErrorMsg(null);
      setNotice(null);
    }
    try {
      const [cat, tagRel] = await Promise.all([
        refreshOtaModuleCatalog(),
        fetchLatestTagDataRelease().catch(() => null),
      ]);
      setOtaCatalog(cat.modules);
      if (tagRel) setRemoteTagData(tagRel);
      setInstalledTagData(getInstalledTagDataPackage());
      setOtaCheckedAt(
        new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
      );
      if (!silent) {
        setNotice(`모듈 및 데이터 최신 목록을 확인했습니다.`);
      }
    } catch (err) {
      if (!silent) {
        setErrorMsg(
          err instanceof Error ? err.message : '모듈 목록을 불러오지 못했습니다.'
        );
      }
    } finally {
      setOtaLoading(false);
    }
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

  useEffect(() => {
    if (open) {
      void handleRefreshOtaCatalog(true);
      void refreshRisuOtaState();
    }
  }, [open, handleRefreshOtaCatalog, refreshRisuOtaState]);

  useEffect(() => {
    const onRisuChanged = () => {
      void refreshRisuOtaState();
    };
    window.addEventListener('rona:risu-ota-changed', onRisuChanged);
    return () => window.removeEventListener('rona:risu-ota-changed', onRisuChanged);
  }, [refreshRisuOtaState]);

  const handleInstallRisuOta = async () => {
    if (!isNativeAndroidApp()) {
      setErrorMsg('안드로이드 앱에서 RisuAI 온디맨드 설치를 지원합니다.');
      return;
    }
    if (risuBusy) return;
    setRisuBusy(true);
    setRisuPercent(0);
    setRisuStatusText('RisuAI 패키지 다운로드 준비 중...');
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
        manifestUrl: RISU_OTA_MANIFEST_URL,
        force: true,
      });
      if (!res?.ok) throw new Error(res?.message || 'RisuAI 설치에 실패했습니다.');
      clearRonaModuleUserRemoved('pack-risu');
      clearRonaModuleUserRemoved('rona-mod-risu-bridge');
      setRisuInstalled(true);
      setRisuVersionShort(res.shortSha || '');
      setRisuPercent(100);
      setNotice('RisuAI 설치를 완료했습니다.');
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
      setNotice('RisuAI 번들을 삭제해 저장 공간을 회수했습니다. 대화 데이터는 보존됩니다.');
      window.dispatchEvent(new CustomEvent('rona:risu-ota-changed', { detail: { installed: false } }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'RisuAI 삭제에 실패했습니다.');
    } finally {
      setRisuBusy(false);
    }
  };

  const mergedOtaRows = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        catalog?: RonaOtaModuleCatalogEntry;
        installed?: RonaInstalledModuleRecord;
      }
    >();
    for (const c of otaCatalog) {
      map.set(c.id, { id: c.id, catalog: c });
    }
    for (const inst of installedModules) {
      const cur = map.get(inst.moduleId);
      map.set(inst.moduleId, { id: inst.moduleId, catalog: cur?.catalog, installed: inst });
    }
    return Array.from(map.values());
  }, [otaCatalog, installedModules]);

  const showRisuInStore = useMemo(() => {
    const q = storeQuery.trim().toLowerCase();
    if (storeCategory === 'installed' && !risuInstalled) return false;
    if (storeCategory === 'engine_voice' || storeCategory === 'tools') return false;
    if (!q) return true;
    return 'risuai 리수 캐릭터 롤플레이 채팅 번들'.includes(q);
  }, [risuInstalled, storeCategory, storeQuery]);

  const filteredStoreRows = useMemo(() => {
    const q = storeQuery.trim().toLowerCase();
    return mergedOtaRows.filter(({ id, catalog, installed }) => {
      const cat = resolveModuleCategory(catalog, installed);
      if (storeCategory === 'installed' && !installed) return false;
      if (storeCategory === 'engine_voice' && cat !== 'engine' && cat !== 'voice') return false;
      if (storeCategory === 'creative_rp' && cat !== 'creative' && cat !== 'entertainment') return false;
      if (storeCategory === 'tools' && cat !== 'tools' && cat !== 'memory') return false;
      if (!q) return true;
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
  }, [mergedOtaRows, storeQuery, storeCategory]);

  const handleInstallOrUpdateTagData = async () => {
    setTagDataBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const meta = await installOrUpdateTagDataPackage(remoteTagData || undefined);
      setInstalledTagData(meta);
      setNotice(`한국어 태그 사전 v${meta.version} · ${meta.count.toLocaleString()}개를 적용했습니다.`);
      clearGlobalOtaDownloadTerminalState(GLOBAL_TAG_DATA_KEY);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '한국어 태그 사전 설치에 실패했습니다.');
    } finally {
      setTagDataBusy(Boolean(getGlobalOtaDownloadSnapshot(GLOBAL_TAG_DATA_KEY)?.active));
    }
  };

  const installedUpdateRows = useMemo(() => {
    return mergedOtaRows.filter((row) => Boolean(row.installed));
  }, [mergedOtaRows]);

  const availableUpdateCount = useMemo(() => {
    let count = 0;
    for (const row of installedUpdateRows) {
      if (
        row.installed &&
        row.catalog &&
        compareSemver(cleanSemver(row.catalog.latestVersion), row.installed.activeVersion) > 0
      ) {
        count += 1;
      }
    }
    if (hasTagDataPackageUpdate(installedTagData, remoteTagData)) {
      count += 1;
    }
    return count;
  }, [installedUpdateRows, installedTagData, remoteTagData]);

  const handleInstallOrUpdateOtaModule = async (entry: RonaOtaModuleCatalogEntry) => {
    setBusyModuleId(entry.id);
    setModuleInstallProgress((prev) => ({ ...prev, [entry.id]: '다운로드 준비 중...' }));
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
        () =>
          installRonaModuleFromOta(entry, (stepMsg) => {
            setModuleInstallProgress((prev) => ({ ...prev, [entry.id]: stepMsg }));
          }),
        (installedRec) => `${installedRec.name} v${installedRec.activeVersion} 설치가 완료되었습니다.`
      );
      setModuleInstallPercent((prev) => ({ ...prev, [entry.id]: 100 }));
      if (rec.mode === 'workspace-tile') {
        onAddCartridge(buildCartridgeFromRonaModule(rec));
      }
      setNotice(`${rec.name} v${rec.activeVersion} 설치가 완료되었습니다.`);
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

  const handleOpenInstalledModule = (rec: RonaInstalledModuleRecord) => {
    if (!rec.enabled) {
      setRonaModuleEnabled(rec.moduleId, true);
    }
    if (rec.mode === 'slot-override' && rec.slot && onOpenSlot) {
      onOpenSlot(rec.slot);
      return;
    }
    if (onOpenMiniApp) {
      onOpenMiniApp(rec.packId);
      return;
    }
    onClose();
  };

  const handleRollbackModule = async (rec: RonaInstalledModuleRecord, targetVer?: string) => {
    setBusyModuleId(rec.moduleId);
    setErrorMsg(null);
    setNotice(null);
    try {
      const rolled = await rollbackRonaModuleVersion(rec.moduleId, targetVer);
      if (rolled.mode === 'workspace-tile') {
        onAddCartridge(buildCartridgeFromRonaModule(rolled));
      }
      setNotice(`${rolled.name} 모듈을 이전 버전 v${rolled.activeVersion}으로 복원했습니다.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '이전 버전 복원에 실패했습니다.');
    } finally {
      setBusyModuleId(null);
    }
  };

  const handleRemoveModule = async (rec: RonaInstalledModuleRecord) => {
    setBusyModuleId(rec.moduleId);
    setErrorMsg(null);
    setNotice(null);
    try {
      await uninstallRonaModule(rec.moduleId);
      if (rec.mode === 'workspace-tile') {
        onDeleteCartridge(rec.packId);
      }
      setNotice(`"${rec.name}" 모듈을 제거했습니다.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '모듈 제거에 실패했습니다.');
    } finally {
      setBusyModuleId(null);
    }
  };

  const isAndroid = isNativeAndroidApp();
  const [pcRuntime, setPcRuntime] = useState<PcRuntimeStatus | null>(null);
  const [pcRuntimeLoading, setPcRuntimeLoading] = useState(false);
  const [pcDownloading, setPcDownloading] = useState<boolean>(
    () => Boolean(getGlobalOtaDownloadSnapshot(GLOBAL_GAMENATIVE_APK_KEY)?.active)
  );
  const [pcProgress, setPcProgress] = useState<ComponentUpdateProgress | null>(() => {
    const snap = getGlobalOtaDownloadSnapshot(GLOBAL_GAMENATIVE_APK_KEY);
    if (!snap || !snap.active) return null;
    return {
      active: snap.active,
      stage: snap.status === 'installing' ? 'installing' : 'downloading',
      component: snap.label,
      percent: snap.percent,
      downloadedBytes: snap.downloadedBytes,
      totalBytes: snap.totalBytes,
      message: snap.message,
    };
  });

  const refreshPcRuntime = useCallback(async () => {
    if (!isAndroid) return;
    setPcRuntimeLoading(true);
    try {
      const res = await KoraOnDevice.getPcRuntimeStatus();
      setPcRuntime(res);
    } catch {
      // ignore on unsupported WebView
    } finally {
      setPcRuntimeLoading(false);
    }
  }, [isAndroid]);

  // Reconcile host-global OTA/APK download state across modal close/reopen & tab switches
  const applyGlobalDownloadSnapshots = useCallback(
    (snapshots: Record<string, GlobalOtaDownloadSnapshot>) => {
      const apkSnap = snapshots[GLOBAL_GAMENATIVE_APK_KEY];
      if (apkSnap) {
        setPcDownloading(apkSnap.active);
        if (apkSnap.active) {
          setPcProgress({
            active: true,
            stage: apkSnap.status === 'installing' ? 'installing' : 'downloading',
            component: apkSnap.label,
            percent: apkSnap.percent,
            downloadedBytes: apkSnap.downloadedBytes,
            totalBytes: apkSnap.totalBytes,
            message: apkSnap.message,
          });
        } else {
          setPcProgress(null);
          if (apkSnap.status === 'completed' && apkSnap.notice) {
            setNotice(apkSnap.notice);
            clearGlobalOtaDownloadTerminalState(GLOBAL_GAMENATIVE_APK_KEY);
            void refreshPcRuntime();
          } else if (apkSnap.status === 'error' && apkSnap.error) {
            setErrorMsg(apkSnap.error);
            clearGlobalOtaDownloadTerminalState(GLOBAL_GAMENATIVE_APK_KEY);
          }
        }
      } else {
        setPcDownloading(false);
        setPcProgress(null);
      }

      const tagSnap = snapshots[GLOBAL_TAG_DATA_KEY];
      if (tagSnap) {
        setTagDataBusy(tagSnap.active);
        if (!tagSnap.active) {
          if (tagSnap.status === 'completed') {
            if (tagSnap.tagDataMeta) setInstalledTagData(tagSnap.tagDataMeta);
            if (tagSnap.notice) setNotice(tagSnap.notice);
            clearGlobalOtaDownloadTerminalState(GLOBAL_TAG_DATA_KEY);
          } else if (tagSnap.status === 'error' && tagSnap.error) {
            setErrorMsg(tagSnap.error);
            clearGlobalOtaDownloadTerminalState(GLOBAL_TAG_DATA_KEY);
          }
        }
      } else {
        setTagDataBusy(false);
      }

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
    [refreshPcRuntime]
  );

  useEffect(() => {
    if (!open) return;
    applyGlobalDownloadSnapshots(getAllGlobalOtaDownloadSnapshots());
    if (isAndroid) {
      void refreshPcRuntime();
      void reconcileGlobalApkDownloadFromNative(
        GLOBAL_GAMENATIVE_APK_KEY,
        'GameNative PC 런타임',
        (pcRuntime?.approxSizeMb || 120) * 1024 * 1024
      ).then(() => {
        applyGlobalDownloadSnapshots(getAllGlobalOtaDownloadSnapshots());
      });
    }
    return subscribeGlobalOtaDownloads(applyGlobalDownloadSnapshots);
  }, [open, isAndroid, refreshPcRuntime, applyGlobalDownloadSnapshots]);

  const handleInstallPcRuntime = async () => {
    if (!isAndroid) return;
    const releasesUrl =
      pcRuntime?.releasesUrl || 'https://github.com/utkarshdalal/GameNative/releases';
    const downloadUrl = pcRuntime?.downloadUrl || '';
    if (!downloadUrl.toLowerCase().endsWith('.apk')) {
      window.open(releasesUrl, '_blank', 'noopener,noreferrer');
      setNotice(
        'GameNative GitHub 릴리스 페이지를 열었습니다. 최신 APK를 설치한 뒤 [상태 새로고침]을 눌러 주세요.'
      );
      return;
    }
    setErrorMsg(null);
    setNotice(null);
    try {
      const apkFileName =
        downloadUrl.split('/').pop()?.split('?')[0]?.trim() || 'gamenative-latest.apk';
      const res = await startGlobalApkDownload({
        key: GLOBAL_GAMENATIVE_APK_KEY,
        apkUrl: downloadUrl,
        fileName: apkFileName.endsWith('.apk') ? apkFileName : 'gamenative-latest.apk',
        componentName: pcRuntime?.recommendedVersion || 'GameNative',
        approxTotalBytes: (pcRuntime?.approxSizeMb || 120) * 1024 * 1024,
        successNotice:
          'GameNative 설치 화면이 열렸습니다. 설치 완료 후 [상태 새로고침]을 눌러 주세요.',
      });
      if (res.needsInstallPermission) {
        setNotice('알 수 없는 앱 설치 권한을 허용한 뒤 다시 눌러 주세요.');
      } else {
        setNotice('GameNative 설치 화면이 열렸습니다. 설치 완료 후 [상태 새로고침]을 눌러 주세요.');
      }
      clearGlobalOtaDownloadTerminalState(GLOBAL_GAMENATIVE_APK_KEY);
      window.setTimeout(() => void refreshPcRuntime(), 2500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'GameNative APK 다운로드에 실패했습니다.');
    }
  };

  useOverlayBackHandler(open && !inline, onClose);

  const mountedCount = cartridges.filter((c) => c.mounted).length;

  const handleCreateEndpointPack = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);

    const cleanName = name.trim();
    const normalized = normalizeUrl(endpointUrl);
    if (!cleanName) {
      setErrorMsg('팩 이름을 입력해 주세요.');
      return;
    }
    if (!normalized) {
      setErrorMsg('http:// 또는 https:// 형식의 올바른 엔드포인트 주소를 입력해 주세요.');
      return;
    }
    try {
      if (typeof window !== 'undefined' && new URL(normalized).origin === window.location.origin) {
        setErrorMsg('앱 내부 오리진은 외부 엔드포인트 팩으로 등록할 수 없습니다.');
        return;
      }
    } catch {
      setErrorMsg('올바른 엔드포인트 주소를 입력해 주세요.');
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
    setNotice(
      existingPack
        ? `"${pack.name}" 팩 설정을 수정했습니다.`
        : `"${pack.name}" 팩을 데크에 장착했습니다.`
    );
    setTab('shelf');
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
    setTab('create');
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
      setTab(res.moduleRecord ? 'ota' : 'shelf');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '팩 파일을 불러오지 못했습니다.');
    } finally {
      setImporting(false);
    }
  };

  const contentInner = (
    <>
      {!inline && (
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-white/20" />
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--kora-border)] shrink-0">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-[var(--kora-text)]">
            스토어
          </h2>
          <p className="text-xs text-[var(--kora-text-muted)] mt-0.5 tabular-nums">
            설치된 미니앱 {installedModules.length + (risuInstalled ? 1 : 0)}개 · 내 앱 {mountedCount}개
          </p>
        </div>
        {!inline && (
          <button
            type="button"
            onClick={onClose}
            className="kora-btn-glass kora-press h-9 w-9 rounded-xl flex items-center justify-center text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]"
            aria-label="닫기"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        )}
      </div>

            {/* Sliding Segmented Control Tab Strip */}
            <div className="px-4 sm:px-5 py-2.5 border-b border-[var(--kora-border)] shrink-0">
              <SegmentedControl<VaultTab>
                value={tab}
                layoutId="vault-tab-indicator"
                ariaLabel="모듈 스토어 탭"
                fullWidth
                onChange={(nextTab) => {
                  setTab(nextTab);
                  if (nextTab !== 'create') setEditingPackId(null);
                  setErrorMsg(null);
                }}
                options={[
                  { value: 'ota', label: '스토어' },
                  { value: 'shelf', label: '홈 배치' },
                  {
                    value: 'updates',
                    label: '업데이트',
                    count: availableUpdateCount > 0 ? availableUpdateCount : undefined,
                  },
                  {
                    value: 'create',
                    label: editingPackId ? '팩 수정' : '웹 추가',
                  },
                  { value: 'import', label: '가져오기' },
                ]}
              />
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-5 pt-4 pb-[max(1.25rem,var(--safe-bottom))] space-y-3">
              {notice && (
                <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                  {notice}
                </p>
              )}
              {errorMsg && (
                <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                  {errorMsg}
                </p>
              )}

              {tab === 'ota' && (
                <div className="space-y-3">
                  {/* Search + Refresh Row */}
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-3.5 h-3.5 text-[var(--kora-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="search"
                        value={storeQuery}
                        onChange={(e) => setStoreQuery(e.target.value)}
                        placeholder="모듈 이름 또는 기능 검색"
                        aria-label="모듈 검색"
                        className="kora-input w-full h-9 pl-8.5 pr-3 rounded-xl text-xs text-[var(--kora-text)]"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={otaLoading}
                      onClick={() => void handleRefreshOtaCatalog(false)}
                      className="kora-btn-tonal kora-press h-9 px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                      title={otaCheckedAt ? `최근 확인 ${otaCheckedAt}` : '목록 새로고침'}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${otaLoading ? 'animate-spin' : ''}`} />
                      <span>새로고침</span>
                    </button>
                  </div>

                  {/* Horizontal Category Filter Chips */}
                  <div
                    role="tablist"
                    aria-label="모듈 카테고리 필터"
                    className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 -mx-1 px-1"
                  >
                    {STORE_CATEGORY_CHIPS.map((chip) => {
                      const active = storeCategory === chip.id;
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setStoreCategory(chip.id)}
                          className={`kora-press h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                            active
                              ? 'kora-btn-primary'
                              : 'kora-btn-glass text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
                          }`}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>

                  {filteredStoreRows.length === 0 && !showRisuInStore ? (
                    <div className="kora-glass-tile rounded-2xl p-6 text-center space-y-2">
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        {mergedOtaRows.length === 0
                          ? '표시할 미니앱이 없습니다.'
                          : '조건에 맞는 미니앱이 없습니다.'}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {mergedOtaRows.length === 0
                          ? '새로고침을 누르거나 가져오기에서 모듈을 직접 추가해 주세요.'
                          : '검색어를 지우거나 탐색 필터를 선택해 주세요.'}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {/* RisuAI On-Demand Bundle Row */}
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
                                } else {
                                  void handleInstallRisuOta();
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
                                  <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                                    RisuAI
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium tabular-nums bg-black/[0.05] dark:bg-white/[0.08] text-[var(--kora-text-secondary)] shrink-0">
                                    54.6 MB
                                  </span>
                                </div>
                                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                  캐릭터 롤플레이 · 세이브 데이터 보존
                                </p>
                                <p className="text-[11px] text-[var(--kora-text-muted)] truncate tabular-nums">
                                  {risuBusy
                                    ? `${risuStatusText || '설치 중...'} · ${risuPercent}%`
                                    : risuInstalled
                                      ? `설치됨${risuVersionShort ? ` · ${risuVersionShort}` : ''} · 탭하여 열기`
                                      : '미설치 · 온디맨드 번들'}
                                </p>
                              </div>
                            </button>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {risuInstalled ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={risuBusy}
                                    onClick={() => onOpenRisu?.()}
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
                                  disabled={risuBusy}
                                  onClick={() => void handleInstallRisuOta()}
                                  className="kora-btn-primary kora-press h-9 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                                >
                                  {risuBusy ? (
                                    <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                                  ) : (
                                    <CloudDownload className="w-4 h-4 shrink-0" />
                                  )}
                                  <span className="tabular-nums">
                                    {risuBusy ? `${risuPercent}%` : '54.6 MB'}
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

                      {filteredStoreRows.map(({ id, catalog, installed }) => {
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
                        const hasUpdate =
                          Boolean(installed && latestVer) && compareSemver(latestVer, activeVer) > 0;
                        const isBusy = busyModuleId === id;
                        const progressText = moduleInstallProgress[id];
                        const progressPct = moduleInstallPercent[id] ?? 0;
                        const rawSizeBytes = catalog?.sizeBytes ?? installed?.sizeBytes ?? 0;
                        const isBundlePack =
                          catalog?.installKind === 'bundle_pack' ||
                          rawSizeBytes >= BUNDLE_PACK_SIZE_THRESHOLD;
                        const sizeText =
                          id === 'rona-mod-tag-dict'
                            ? '27.5 MB'
                            : formatModuleSize(rawSizeBytes);
                        const iconKey = resolveModuleIconKey(
                          catalog?.icon || installed?.icon,
                          slot
                        );
                        const accentColor =
                          catalog?.accent ||
                          installed?.accent ||
                          (slot ? SLOT_DEFAULT_ACCENT[slot] : '#3B9EFF');
                        const isLana = slot === 'lana' || id === 'rona-mod-lana';

                        const versionLineParts: string[] = [];
                        if (installed) {
                          versionLineParts.push(
                            hasUpdate ? `v${activeVer} → v${latestVer}` : `v${activeVer}`
                          );
                          versionLineParts.push(installed.enabled ? '설치됨 · 탭하여 열기' : '일시 중지');
                        } else {
                          if (latestVer) versionLineParts.push(`v${latestVer}`);
                          if (sizeText) versionLineParts.push(sizeText);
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
                                    void handleInstallOrUpdateOtaModule(catalog);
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
                                    <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                                      {title}
                                    </span>
                                    {sizeText && (
                                      <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium tabular-nums bg-black/[0.05] dark:bg-white/[0.08] text-[var(--kora-text-secondary)] shrink-0">
                                        {sizeText}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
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
                                      disabled={isBusy}
                                      onClick={() => void handleInstallOrUpdateOtaModule(catalog)}
                                      className="kora-btn-primary kora-press h-9 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                                    >
                                      {isBusy ? (
                                        <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                                      ) : (
                                        <CloudDownload className="w-4 h-4 shrink-0" />
                                      )}
                                      <span className="tabular-nums">
                                        {isBusy ? `${progressPct}%` : sizeText || '설치'}
                                      </span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleInstallOrUpdateOtaModule(catalog)}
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
                                    disabled={isBusy}
                                    onClick={() => void handleInstallOrUpdateOtaModule(catalog)}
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
                                      disabled={isBusy}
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
                    </div>
                  )}

                  {/* Optional Hexagon NPU Settings Module (Mobile only) */}
                  {!isDesktopApp() && !storeQuery.trim() && (storeCategory === 'explore' || storeCategory === 'engine_voice' || (storeCategory === 'installed' && hwAccelMod.installed)) && (
                  <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.07] space-y-2">
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      하드웨어 가속
                    </p>
                    <div className="kora-glass-tile rounded-2xl p-3 flex items-center justify-between gap-3">
                      <div className="min-w-0 space-y-0.5 flex-1">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white block truncate">
                          Hexagon NPU
                        </span>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          이미지 NPU 가속 · 온디바이스 설정
                        </p>
                        <p className="text-[11px] text-[var(--kora-text-muted)] tabular-nums">
                          {hwAccelMod.installed
                            ? hwAccelMod.enabled
                              ? `v${hwAccelMod.version} · 설치됨`
                              : `v${hwAccelMod.version} · 일시 중지`
                            : '미설치'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {!hwAccelMod.installed ? (
                          <button
                            type="button"
                            onClick={() => {
                              setErrorMsg(null);
                              setHwAccelMod(installHwAccelModule());
                              setNotice('Hexagon NPU 설정 모듈을 설치했습니다.');
                            }}
                            className="kora-btn-primary kora-press h-8 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <CloudDownload className="w-3.5 h-3.5 shrink-0" />
                            <span>설치</span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setErrorMsg(null);
                                const next = setHwAccelModuleEnabled(!hwAccelMod.enabled);
                                setHwAccelMod(next);
                                setNotice(
                                  next.enabled
                                    ? 'Hexagon NPU 설정 모듈을 사용하도록 전환했습니다.'
                                    : 'Hexagon NPU 설정 모듈을 일시 중지했습니다.'
                                );
                              }}
                              className="kora-btn-tonal kora-press h-8 px-3 rounded-xl text-xs font-semibold"
                            >
                              {hwAccelMod.enabled ? '사용 중' : '켜기'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setErrorMsg(null);
                                setHwAccelMod(uninstallHwAccelModule());
                                setNotice('Hexagon NPU 설정 모듈을 삭제했습니다.');
                              }}
                              className="kora-btn-glass kora-press h-8 px-2.5 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-300 inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3.5 h-3.5 shrink-0" />
                              <span>삭제</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  )}
                </div>
              )}

              {tab === 'updates' && (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                        설치된 모듈 · 데이터 업데이트
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {availableUpdateCount > 0
                          ? `업데이트 가능한 항목 ${availableUpdateCount}개`
                          : '설치된 항목을 최신 버전으로 유지합니다'}
                        {otaCheckedAt ? ` · ${otaCheckedAt}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={otaLoading}
                      onClick={() => void handleRefreshOtaCatalog(false)}
                      className="kora-btn-primary kora-press min-h-[36px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${otaLoading ? 'animate-spin' : ''}`} />
                      <span>업데이트 확인</span>
                    </button>
                  </div>

                  {installedUpdateRows.length === 0 && !installedTagData ? (
                    <div className="kora-glass-tile rounded-2xl p-6 text-center space-y-2.5">
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        설치된 모듈이나 데이터가 없습니다.
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        스토어 탭에서 필요한 기능을 먼저 설치해 주세요.
                      </p>
                      <button
                        type="button"
                        onClick={() => setTab('ota')}
                        className="kora-btn-tonal kora-press min-h-[36px] px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center"
                      >
                        스토어 보러 가기
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {installedUpdateRows.map(({ id, catalog, installed }) => {
                        if (!installed) return null;
                        const latestVer = catalog ? cleanSemver(catalog.latestVersion) : '';
                        const hasUpdate =
                          Boolean(latestVer) && compareSemver(latestVer, installed.activeVersion) > 0;
                        const prevVersion = installed.versions.find(
                          (v) => v.version !== installed.activeVersion
                        )?.version;
                        const isBusy = busyModuleId === id;
                        return (
                          <div
                            key={id}
                            className="kora-glass-tile rounded-2xl p-3.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                                {installed.name}
                              </p>
                              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                                현재 v{installed.activeVersion}
                                {latestVer ? ` → 최신 v${latestVer}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {prevVersion && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleRollbackModule(installed, prevVersion)}
                                  className="kora-btn-glass kora-press min-h-[36px] px-2.5 rounded-xl text-xs font-semibold text-sky-700 dark:text-sky-300 flex items-center gap-1 disabled:opacity-50"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>v{prevVersion} 복원</span>
                                </button>
                              )}
                              {hasUpdate && (catalog?.downloadUrl || catalog?.repo) ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleInstallOrUpdateOtaModule(catalog)}
                                  className="kora-btn-primary kora-press min-h-[36px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                                >
                                  {isBusy ? (
                                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <CloudDownload className="w-3.5 h-3.5" />
                                  )}
                                  <span>업데이트</span>
                                </button>
                              ) : (
                                <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                  최신
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {installedTagData && (
                        <div className="kora-glass-tile rounded-2xl p-3.5 flex items-center justify-between gap-3">
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                              한국어 태그 사전
                            </p>
                            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                              현재 v{installedTagData.version}
                              {remoteTagData ? ` → 최신 v${remoteTagData.version}` : ''}
                            </p>
                          </div>
                          <div className="shrink-0">
                            {hasTagDataPackageUpdate(installedTagData, remoteTagData) ? (
                              <button
                                type="button"
                                disabled={tagDataBusy}
                                onClick={() => void handleInstallOrUpdateTagData()}
                                className="kora-btn-primary kora-press min-h-[36px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                              >
                                {tagDataBusy ? (
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <CloudDownload className="w-3.5 h-3.5" />
                                )}
                                <span>업데이트</span>
                              </button>
                            ) : (
                              <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                최신
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {tab === 'shelf' && (
                <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                  {cartridges.map((pack) => {
                    const badge = getWorkspaceBadgeMeta(pack.kind, pack.accent);
                    const mappedSlot = BUILTIN_ID_TO_SLOT[pack.id];
                    const activeSlotMod = mappedSlot
                      ? installedModules.find(
                          (m) => m.mode === 'slot-override' && m.slot === mappedSlot && m.enabled
                        )
                      : undefined;
                    const dedicatedIconSrc = getBuiltinCartridgeIconPath(pack);
                    const useDedicatedRoundedIcon =
                      Boolean(dedicatedIconSrc) &&
                      (!pack.iconDataUrl || pack.iconDataUrl === dedicatedIconSrc);
                    return (
                      <div
                        key={pack.id}
                        className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {useDedicatedRoundedIcon && dedicatedIconSrc ? (
                            <WorkspaceBrandIcon
                              src={dedicatedIconSrc}
                              variant={
                                pack.kind === 'builtin_sd_studio' || pack.id === 'pack-sd-studio'
                                  ? 'lana'
                                  : 'risu'
                              }
                              size="vault"
                            />
                          ) : (
                            <WorkspaceOutlineIcon
                              accent={badge.bg}
                              size="vault"
                              icon={pack.icon}
                              customImageSrc={pack.iconDataUrl}
                            />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                                {pack.name}
                              </p>
                              {activeSlotMod && (
                                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                  v{activeSlotMod.activeVersion}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {pack.subtitle}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {!pack.builtin && (
                            <>
                              {pack.kind === 'custom_endpoint' && (
                                <button
                                  type="button"
                                  onClick={() => handleStartEditPack(pack)}
                                  className="kora-btn-glass kora-press min-h-[38px] min-w-[38px] rounded-xl text-slate-500 dark:text-slate-300 hover:text-[#3B9EFF] flex items-center justify-center"
                                  title="팩 설정 수정"
                                  aria-label={`${pack.name} 수정`}
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  void exportCartridgeToFile(pack).catch((err) =>
                                    setErrorMsg(
                                      err instanceof Error
                                        ? err.message
                                        : '팩 내보내기에 실패했습니다.'
                                    )
                                  )
                                }
                                className="kora-btn-glass kora-press min-h-[38px] min-w-[38px] rounded-xl text-slate-500 dark:text-slate-300 hover:text-[#3B9EFF] flex items-center justify-center"
                                title="팩 내보내기"
                                aria-label={`${pack.name} 내보내기`}
                              >
                                <Download className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (pack.ronaModuleId) {
                                    void uninstallRonaModule(pack.ronaModuleId).catch(() => undefined);
                                  }
                                  onDeleteCartridge(pack.id);
                                }}
                                className="kora-btn-glass kora-press min-h-[38px] min-w-[38px] rounded-xl text-slate-500 dark:text-slate-300 hover:text-rose-500 flex items-center justify-center"
                                title="팩 삭제"
                                aria-label={`${pack.name} 삭제`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              if (pack.ronaModuleId) {
                                setRonaModuleEnabled(pack.ronaModuleId, !pack.mounted);
                              }
                              onToggleMount(pack.id);
                            }}
                            className={`kora-press min-h-[38px] px-3.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap ${
                              pack.mounted
                                ? 'kora-btn-glass text-slate-700 dark:text-slate-200 hover:!border-rose-400 hover:text-rose-500'
                                : 'kora-btn-primary'
                            }`}
                          >
                            {pack.mounted ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                                장착됨
                              </>
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5" />
                                장착
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {/* Optional Native Runtime Modules (Zero Bloat Unless Explicitly Installed) */}
                  <div className="pt-4 mt-2 border-t border-slate-200/80 dark:border-white/[0.08] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                        추가 런타임
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        미설치 시 용량 0 MB
                      </span>
                    </div>

                    <div className="kora-glass-tile rounded-2xl p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <WorkspaceOutlineIcon accent="#F59E0B" size="vault">
                            <Gamepad2 className="w-5 h-5" strokeWidth={1.85} />
                          </WorkspaceOutlineIcon>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                              GameNative PC 런타임
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              PC 게임 실행 · 실시간 치트 및 한글 입력 지원
                            </p>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            pcRuntime?.installed
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                              : 'bg-slate-200/80 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {pcRuntime?.installed
                            ? `설치됨${pcRuntime.versionName ? ` · ${pcRuntime.versionName}` : ''}`
                            : '미설치 · 0 MB'}
                        </span>
                      </div>

                      {pcDownloading && pcProgress && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                            <span className="truncate">{pcProgress.message || '다운로드 중...'}</span>
                            <span>
                              {pcProgress.percent}% ·{' '}
                              {Math.round((pcProgress.downloadedBytes || 0) / (1024 * 1024))} /{' '}
                              {Math.round((pcProgress.totalBytes || 0) / (1024 * 1024)) ||
                                pcRuntime?.approxSizeMb ||
                                120}{' '}
                              MB
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                            <div
                              className="h-full bg-[var(--kora-accent)] transition-[width] duration-300"
                              style={{ width: `${Math.min(100, Math.max(2, pcProgress.percent || 0))}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {isAndroid ? (
                        <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                          {!pcRuntime?.installed ? (
                            <>
                              <button
                                type="button"
                                disabled={pcDownloading}
                                onClick={() => void handleInstallPcRuntime()}
                                className="kora-btn-primary kora-press h-9 w-full px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0 disabled:opacity-50"
                              >
                                <Download className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">
                                  {pcDownloading ? '다운로드 중' : '설치'}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  window.open(
                                    pcRuntime?.releasesUrl ||
                                      'https://github.com/utkarshdalal/GameNative/releases',
                                    '_blank',
                                    'noopener,noreferrer'
                                  )
                                }
                                className="kora-btn-glass kora-press h-9 w-full px-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                              >
                                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">릴리스</span>
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  void KoraOnDevice.openPcRuntimeApp({
                                    packageName: pcRuntime.packageName,
                                    startOverlay: true,
                                  }).catch((e) =>
                                    setErrorMsg(e instanceof Error ? e.message : String(e))
                                  )
                                }
                                className="kora-btn-primary kora-press h-9 w-full px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                              >
                                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">열기</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void KoraOnDevice.uninstallPcRuntime({
                                    packageName: pcRuntime.packageName,
                                  })
                                    .then(() => {
                                      setNotice('제거 확인 후 상태 새로고침을 눌러 주세요.');
                                      window.setTimeout(() => void refreshPcRuntime(), 2500);
                                    })
                                    .catch((e) =>
                                      setErrorMsg(e instanceof Error ? e.message : String(e))
                                    )
                                }
                                className="kora-btn-glass kora-press h-9 w-full px-2 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-300 flex items-center justify-center gap-1 whitespace-nowrap min-w-0"
                              >
                                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">제거</span>
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={pcRuntimeLoading}
                            onClick={() => void refreshPcRuntime()}
                            className="kora-btn-glass kora-press h-9 w-full px-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap min-w-0 disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${pcRuntimeLoading ? 'animate-spin' : ''}`} />
                            <span className="truncate">새로고침</span>
                          </button>
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Android 기기에서 선택 설치 및 제거가 가능합니다.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'create' && (
                <form onSubmit={handleCreateEndpointPack} className="space-y-4">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    외부 WebUI 주소를 모듈로 등록합니다. 프로토콜 없이 IP:포트만 입력해도 연결됩니다.
                  </p>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      모듈 이름
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="예: 내 PC ComfyUI"
                      className="kora-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      엔드포인트 주소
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
                      className="kora-input w-full h-11 px-3 rounded-xl text-sm font-mono text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      간단한 설명
                    </label>
                    <input
                      type="text"
                      value={subtitle}
                      onChange={(e) => setSubtitle(e.target.value)}
                      placeholder="예: 집 PC 워크플로우 생성기"
                      className="kora-input w-full h-11 px-3 rounded-xl text-sm text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        아이콘
                      </span>
                      <div className="grid grid-cols-4 gap-1.5">
                        {ICON_OPTIONS.map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => setIcon(opt.key)}
                            className={`kora-press h-10 w-full rounded-xl border flex items-center justify-center ${
                              icon === opt.key
                                ? 'border-[#3B9EFF] bg-[#3B9EFF]/15 text-[#3B9EFF]'
                                : 'border-slate-200 dark:border-white/[0.09] text-slate-500 dark:text-slate-400'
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
                      <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        슬롯 색상
                      </span>
                      <div className="grid grid-cols-5 gap-2 pt-1 place-items-center">
                        {ACCENT_SWATCHES.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => setAccent(hex)}
                            className={`kora-press w-7 h-7 rounded-full ${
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
                    <div className="flex items-center gap-2.5 min-h-[36px]">
                      <TactileSwitch
                        size="sm"
                        checked={openInNativeBrowser}
                        onChange={setOpenInNativeBrowser}
                        ariaLabel="전용 브라우저로 열기"
                      />
                      <span>전용 브라우저로 열기</span>
                    </div>
                    <div className="flex items-center gap-2.5 min-h-[36px]">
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
                    className="kora-btn-primary w-full h-12 rounded-xl text-sm font-semibold flex items-center justify-center gap-2"
                  >
                    <Globe className="w-4 h-4" />
                    {editingPackId ? '팩 수정 저장' : '팩 만들고 장착하기'}
                  </button>
                </form>
              )}

              {tab === 'import' && (
                <div className="space-y-4">
                  <div className="kora-glass-tile rounded-[18px] !border-dashed p-6 text-center space-y-3">
                    <div className="w-12 h-12 mx-auto rounded-[14px] bg-[var(--kora-accent-soft)] border border-[color-mix(in_srgb,var(--kora-accent)_24%,transparent)] text-[var(--kora-accent-text)] flex items-center justify-center">
                      <Package className="w-5 h-5" strokeWidth={1.75} />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        모듈 파일 가져오기
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        로컬 모듈 압축 파일이나 팩 설정 파일을 선택해 바로 추가합니다.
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
                      className="kora-btn-primary min-h-[44px] px-5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {importing ? (
                        <FolderPlus className="w-4 h-4 animate-pulse" />
                      ) : (
                        <Upload className="w-4 h-4" />
                      )}
                      {importing ? '모듈 설치 중...' : '파일 선택'}
                    </button>
                  </div>

                  <div className="kora-glass-tile rounded-xl p-3.5 space-y-2 text-xs text-slate-600 dark:text-slate-300">
                    <p className="font-semibold text-slate-800 dark:text-slate-100">
                      지원 형식: RONA 표준 모듈 ZIP · RONA 팩 JSON
                    </p>
                    <pre className="text-[11px] font-mono overflow-x-auto text-slate-600 dark:text-slate-400 leading-relaxed">{`{
  "id": "rona-mod-example",
  "name": "모듈 이름",
  "version": "1.0.0",
  "mode": "workspace-tile",
  "entry": "index.html",
  "repo": "Yun9409/rona-mod-example",
  "permissions": ["llm", "images", "gallery"],
  "minBridgeVersion": "1.2.0"
}`}</pre>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      설치된 모듈은 버전별로 안전하게 보관되며 이전 버전으로 바로 되돌릴 수 있습니다.
                    </p>
                  </div>
                </div>
              )}
            </div>
    </>
  );

  if (inline) {
    return (
      <div className="h-full w-full flex flex-col max-w-3xl mx-auto overflow-hidden">
        {contentInner}
      </div>
    );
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
