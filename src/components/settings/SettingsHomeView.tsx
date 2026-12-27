import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  HardDrive,
  Mic,
  Palette,
  RefreshCw,
  RotateCcw,
  Server,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Type,
  Upload,
  User,
  X,
  Zap,
} from 'lucide-react';
import type {
  AppColorPalette,
  ChatTextColorSettings,
  EngineSettings,
} from '../../types/studio';
import {
  CHAT_COLOR_PRESETS,
  ChatFormattedText,
  DEFAULT_CHAT_TEXT_COLORS,
  inferChatColorPresetId,
  resolveChatColorsForTheme,
} from '../ChatFormattedText';
import { getDesktopBridge, type DesktopUpdateCheckResult } from '../../utils/desktopBridgeAdapter';
import {
  DEFAULT_COMPONENT_MANIFEST_URL,
  getGlobalOtaDownloadSnapshot,
  GLOBAL_APP_APK_KEY,
  inspectInstalledComponents,
  runOneClickComponentUpdate,
  startGlobalApkDownload,
  subscribeGlobalOtaDownloads,
  type GlobalOtaDownloadSnapshot,
} from '../../utils/componentUpdater';
import { clearRuntimeHttpCache } from '../../utils/localBackends';
import { isDesktopApp, isNativeAndroidApp, KoraOnDevice } from '../../utils/nativeBridge';
import { resolveEffectiveTheme } from '../../utils/i18n';
import {
  getInstalledRonaModules,
  setRonaModuleEnabled,
  subscribeRonaModules,
} from '../../sdk/ronaExtensionStore';
import type { RonaInstalledModuleRecord } from '../../sdk/ronaSdkTypes';
import {
  loadMiniAppAllowAllOrigins,
  saveMiniAppAllowAllOrigins,
} from './MiniAppPermissionsView';

export type SettingsSubview =
  | 'home'
  | 'profile'
  | 'inference'
  | 'voice'
  | 'permissions'
  | 'advanced';

interface SettingsHomeViewProps {
  settings: EngineSettings;
  profileSummary: string;
  modelSummary: string;
  voiceSummary: string;
  installedMiniAppCount: number;
  messageCount?: number;
  onBack?: () => void;
  onNavigateSubview: (view: SettingsSubview) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onExportBackup: () => void | Promise<void>;
  onImportBackup: (jsonText: string) => { ok: boolean; error?: string } | void;
  onClearHistory?: (targets?: { solo?: boolean; group?: boolean; ltm?: boolean }) => void;
  onClearSavedTokens?: () => void;
  onOpenServerHub?: () => void;
  onOpenHwAccel?: () => void;
}

const START_TAB_OPTIONS: ReadonlyArray<{ id: 'home' | 'chat' | 'store'; label: string }> = [
  { id: 'home', label: '홈' },
  { id: 'chat', label: '대화' },
  { id: 'store', label: '스토어' },
];

function formatBytesLabel(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return '계산 중...';
  if (bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const ToggleSwitch: React.FC<{ checked: boolean }> = ({ checked }) => (
  <span
    className={`relative inline-flex h-[22px] w-10 shrink-0 items-center rounded-full transition-colors ${
      checked ? 'bg-[var(--kora-accent)]' : 'bg-black/15 dark:bg-white/15'
    }`}
  >
    <span
      className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow-sm transition-transform ${
        checked ? 'translate-x-[20px]' : 'translate-x-[2px]'
      }`}
    />
  </span>
);

const ToggleRow: React.FC<{
  label: string;
  description?: string;
  checked: boolean;
  testId?: string;
  onChange: (next: boolean) => void;
}> = ({ label, description, checked, testId, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    data-testid={testId}
    onClick={() => onChange(!checked)}
    className="w-full min-h-[46px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
  >
    <div className="min-w-0 flex-1">
      <span className="block text-[13.5px] font-medium text-[var(--kora-text)] leading-snug">
        {label}
      </span>
      {description && (
        <span className="block text-[11px] text-[var(--kora-text-muted)] mt-0.5 leading-snug">
          {description}
        </span>
      )}
    </div>
    <ToggleSwitch checked={checked} />
  </button>
);

export const SettingsHomeView: React.FC<SettingsHomeViewProps> = ({
  settings,
  profileSummary,
  modelSummary,
  voiceSummary,
  installedMiniAppCount,
  messageCount = 0,
  onBack,
  onNavigateSubview,
  onUpdateSettings,
  onExportBackup,
  onImportBackup,
  onClearHistory,
  onOpenServerHub,
  onOpenHwAccel,
}) => {
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const isDesktop = isDesktopApp();
  const isNative = isNativeAndroidApp();
  const isDark = resolveEffectiveTheme(settings.theme) === 'dark';
  const activePalette: AppColorPalette = settings.themePalette === 'plana' ? 'plana' : 'arona';
  const startTab = settings.startTab || 'home';

  const [versionText, setVersionText] = useState('버전 확인 중');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [cacheBytes, setCacheBytes] = useState<number | null>(null);
  const [desktopUpdate, setDesktopUpdate] = useState<DesktopUpdateCheckResult | null>(null);
  const [androidUpdate, setAndroidUpdate] = useState<{
    version: string;
    apkUrl: string;
  } | null>(null);
  const [apkDownloadSnap, setApkDownloadSnap] = useState<GlobalOtaDownloadSnapshot | null>(() =>
    getGlobalOtaDownloadSnapshot(GLOBAL_APP_APK_KEY)
  );
  const [allowAllOrigins, setAllowAllOrigins] = useState<boolean>(loadMiniAppAllowAllOrigins);
  const [installedModules, setInstalledModules] = useState<RonaInstalledModuleRecord[]>(() =>
    getInstalledRonaModules().filter(
      (m) => m.moduleId !== 'rona-mod-device-sync' && m.slot !== 'device_sync'
    )
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Confirmation dialogs for Data Management
  const [clearCacheConfirmOpen, setClearCacheConfirmOpen] = useState(false);
  const [clearHistoryConfirmOpen, setClearHistoryConfirmOpen] = useState(false);
  const [clearSoloChecked, setClearSoloChecked] = useState(true);
  const [clearGroupChecked, setClearGroupChecked] = useState(true);
  const [clearLtmChecked, setClearLtmChecked] = useState(false);
  const [chatColorDetailOpen, setChatColorDetailOpen] = useState(false);

  const chatColors: ChatTextColorSettings = useMemo(
    () => ({
      ...DEFAULT_CHAT_TEXT_COLORS,
      ...(settings.chatTextColors || {}),
    }),
    [settings.chatTextColors]
  );

  const updateChatColors = useCallback(
    (patch: Partial<ChatTextColorSettings>) => {
      onUpdateSettings({
        chatTextColors: {
          ...chatColors,
          ...patch,
        },
      });
    },
    [chatColors, onUpdateSettings]
  );

  const activeChatPresetId = useMemo(() => inferChatColorPresetId(chatColors), [chatColors]);
  const resolvedChatPreview = useMemo(
    () => resolveChatColorsForTheme(chatColors, !isDark, false),
    [chatColors, isDark]
  );
  const preventUserImpersonation = settings.preventUserImpersonation !== false;
  const chatViewMode = settings.chatViewMode === 'novel' ? 'novel' : 'bubble';

  const showToast = useCallback((msg: string, isErr = false) => {
    if (isErr) {
      setErrorMsg(msg);
      setNotice(null);
    } else {
      setNotice(msg);
      setErrorMsg(null);
    }
  }, []);

  useEffect(() => {
    const syncPolicy = () => setAllowAllOrigins(loadMiniAppAllowAllOrigins());
    window.addEventListener('rona:miniapp-network-policy-changed', syncPolicy);
    return () => {
      window.removeEventListener('rona:miniapp-network-policy-changed', syncPolicy);
    };
  }, []);

  useEffect(() => {
    return subscribeRonaModules((mods) => {
      setInstalledModules(
        mods.filter((m) => m.moduleId !== 'rona-mod-device-sync' && m.slot !== 'device_sync')
      );
    });
  }, []);

  useEffect(() => {
    return subscribeGlobalOtaDownloads((snaps) => {
      setApkDownloadSnap(snaps[GLOBAL_APP_APK_KEY] || null);
    });
  }, []);

  const measureTempFilesSize = useCallback(async () => {
    try {
      let totalBytes = 0;
      if (isNative && typeof KoraOnDevice.getAppCacheSize === 'function') {
        const res = await KoraOnDevice.getAppCacheSize();
        if (res && typeof res.totalBytes === 'number' && Number.isFinite(res.totalBytes)) {
          totalBytes += Math.max(0, res.totalBytes);
        }
      }
      if (typeof caches !== 'undefined') {
        try {
          const keys = await caches.keys();
          for (const key of keys) {
            const cache = await caches.open(key);
            const requests = await cache.keys();
            for (const req of requests.slice(0, 120)) {
              const resp = await cache.match(req);
              if (!resp) continue;
              const cl = Number(resp.headers.get('content-length') || 0);
              if (Number.isFinite(cl) && cl > 0) {
                totalBytes += cl;
              } else {
                const blob = await resp.clone().blob().catch(() => null);
                if (blob) totalBytes += blob.size;
              }
            }
          }
        } catch {
          /* ignore CacheStorage estimation error */
        }
      }
      setCacheBytes(totalBytes);
    } catch {
      setCacheBytes(0);
    }
  }, [isNative]);

  useEffect(() => {
    void measureTempFilesSize();
  }, [measureTempFilesSize]);

  useEffect(() => {
    let alive = true;
    if (isDesktop) {
      const bridge = getDesktopBridge();
      void bridge
        ?.getServerInfo?.()
        .then((info) => {
          if (alive && info?.version) {
            setVersionText(`v${info.version.replace(/^v/i, '')}`);
          }
        })
        .catch(() => {
          if (alive) setVersionText('데스크톱');
        });
      if (settings.autoCheckUpdates !== false && bridge?.checkDesktopUpdate) {
        void bridge
          .checkDesktopUpdate()
          .then((res) => {
            if (alive && res?.ok && res.hasUpdate) {
              setDesktopUpdate(res);
            }
          })
          .catch(() => undefined);
      }
    } else {
      void inspectInstalledComponents()
        .then((info) => {
          if (!alive) return;
          const ver = (
            info.installedInfo?.versionName ||
            info.localManifest?.appVersion ||
            '1.0'
          ).replace(/^v/i, '');
          setVersionText(`v${ver}`);
        })
        .catch(() => {
          if (alive) setVersionText('최신');
        });
      if (isNative && settings.autoCheckUpdates !== false) {
        void runOneClickComponentUpdate({
          manifestUrl: settings.componentManifestUrl || DEFAULT_COMPONENT_MANIFEST_URL,
          autoInstallApk: false,
        })
          .then((summary) => {
            if (alive && summary.apkUpdateAvailable && summary.apkUrl) {
              setAndroidUpdate({
                version: (summary.apkVersion || '').replace(/^v/i, '') || '최신',
                apkUrl: summary.apkUrl,
              });
            }
          })
          .catch(() => undefined);
      }
    }
    return () => {
      alive = false;
    };
  }, [isDesktop, isNative, settings.autoCheckUpdates, settings.componentManifestUrl]);

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      if (isDesktop) {
        const bridge = getDesktopBridge();
        if (!bridge?.checkDesktopUpdate) {
          showToast('현재 환경에서는 자동 업데이트 확인을 지원하지 않습니다.', true);
          return;
        }
        const res = await bridge.checkDesktopUpdate();
        setDesktopUpdate(res);
        if (!res.ok) {
          showToast(res.error || '업데이트 정보를 불러오지 못했습니다.', true);
        } else if (res.hasUpdate) {
          showToast(`새 버전 v${res.latestVersion}이 준비되었습니다. 지금 설치를 눌러 진행하세요.`);
        } else {
          showToast(`현재 최신 버전 v${res.currentVersion}을 사용 중입니다.`);
        }
        return;
      }
      if (!isNative) {
        showToast('웹 환경은 항상 최신 버전으로 실행됩니다.');
        return;
      }
      const summary = await runOneClickComponentUpdate({
        manifestUrl: settings.componentManifestUrl || DEFAULT_COMPONENT_MANIFEST_URL,
        autoInstallApk: false,
      });
      if (summary.apkUpdateAvailable && summary.apkUrl) {
        const cleanVer = (summary.apkVersion || '').replace(/^v/i, '') || '최신';
        setAndroidUpdate({
          version: cleanVer,
          apkUrl: summary.apkUrl,
        });
        showToast(`새 버전 v${cleanVer}이 감지되었습니다. [지금 설치] 버튼을 눌러 바로 설치하세요.`);
      } else if (summary.hasWebOtaApplied || summary.hasRisuOtaApplied || summary.hasTagsUpdated) {
        setAndroidUpdate(null);
        showToast(summary.notice || '최신 구성 요소로 업데이트를 마쳤습니다.');
      } else {
        setAndroidUpdate(null);
        showToast(summary.notice || '현재 최신 버전을 사용 중입니다.');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '업데이트 확인에 실패했습니다.', true);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallUpdateNow = async () => {
    if (installingUpdate || apkDownloadSnap?.active) return;
    if (isDesktop && desktopUpdate?.hasUpdate && desktopUpdate.downloadUrl) {
      const bridge = getDesktopBridge();
      if (!bridge?.downloadAndInstallUpdate) return;
      setInstallingUpdate(true);
      try {
        const res = await bridge.downloadAndInstallUpdate({
          downloadUrl: desktopUpdate.downloadUrl,
          assetName: desktopUpdate.assetName,
          expectedSha256: desktopUpdate.expectedSha256,
        });
        if (!res.ok) {
          showToast(res.error || '업데이트 설치를 시작하지 못했습니다.', true);
        } else {
          showToast('설치 파일 다운로드 및 자동 재실행을 시작합니다.');
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '업데이트 설치에 실패했습니다.', true);
      } finally {
        setInstallingUpdate(false);
      }
      return;
    }

    if (isNative && androidUpdate?.apkUrl) {
      setInstallingUpdate(true);
      try {
        const res = await startGlobalApkDownload({
          key: GLOBAL_APP_APK_KEY,
          apkUrl: androidUpdate.apkUrl,
          fileName: `RonaAI-${androidUpdate.version || 'latest'}.apk`,
          componentName: 'Rona AI 앱',
          successNotice: `v${androidUpdate.version} 설치 화면이 열렸습니다.`,
        });
        if (res.needsInstallPermission) {
          showToast('알 수 없는 앱 설치 권한을 허용한 뒤 [지금 설치]를 다시 눌러 주세요.');
        } else {
          showToast(`v${androidUpdate.version} 설치를 시작했습니다.`);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'APK 다운로드에 실패했습니다.', true);
      } finally {
        setInstallingUpdate(false);
      }
    }
  };

  const handleToggleAllowAllOrigins = (next: boolean) => {
    setAllowAllOrigins(next);
    saveMiniAppAllowAllOrigins(next);
    showToast(
      next
        ? '미니앱 네트워크 전체 허용을 켰습니다.'
        : '지정된 허용 도메인만 연결하도록 제한합니다.'
    );
  };

  const handleToggleMiniApp = (mod: RonaInstalledModuleRecord) => {
    const nextEnabled = !mod.enabled;
    setRonaModuleEnabled(mod.moduleId, nextEnabled);
    setInstalledModules(
      getInstalledRonaModules().filter(
        (m) => m.moduleId !== 'rona-mod-device-sync' && m.slot !== 'device_sync'
      )
    );
  };

  const handleConfirmClearTempFiles = async () => {
    if (clearingCache) return;
    setClearingCache(true);
    setClearCacheConfirmOpen(false);
    try {
      let freedBytes = 0;
      if (isNative && typeof KoraOnDevice.clearAppCache === 'function') {
        const nativeRes = await KoraOnDevice.clearAppCache();
        if (nativeRes && typeof nativeRes.freedBytes === 'number') {
          freedBytes += Math.max(0, nativeRes.freedBytes);
        }
      }
      clearRuntimeHttpCache();
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      await measureTempFilesSize();
      const freedLabel = freedBytes > 0 ? ` (${formatBytesLabel(freedBytes)} 확보)` : '';
      showToast(`임시 파일을 삭제했습니다${freedLabel}. 대화와 캐릭터는 그대로 유지됩니다.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '임시 파일 삭제에 실패했습니다.', true);
    } finally {
      setClearingCache(false);
    }
  };

  const handleConfirmClearAllHistory = () => {
    if (!onClearHistory) return;
    if (!clearSoloChecked && !clearGroupChecked && !clearLtmChecked) {
      showToast('삭제할 항목을 하나 이상 선택해 주세요.', true);
      return;
    }
    onClearHistory({
      solo: clearSoloChecked,
      group: clearGroupChecked,
      ltm: clearLtmChecked,
    });
    setClearHistoryConfirmOpen(false);
    showToast('선택한 대화 내용을 모두 삭제했습니다.');
  };

  const hasDirectUpdate = Boolean(
    (desktopUpdate?.hasUpdate && desktopUpdate.downloadUrl) ||
      (androidUpdate && androidUpdate.apkUrl)
  );
  const directUpdateVersion = desktopUpdate?.hasUpdate
    ? desktopUpdate.latestVersion
    : androidUpdate?.version || '';

  return (
    <div data-testid="settings-screen" className="h-full flex flex-col overflow-hidden">
      {/* Sticky Translucent Glass Header */}
      <header className="sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div className="max-w-2xl mx-auto h-13 px-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="홈으로 돌아가기"
                className="w-8 h-8 -ml-1 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/10 flex items-center justify-center text-[var(--kora-text)] shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h1 className="text-[15px] font-semibold text-[var(--kora-text)] truncate">설정</h1>
          </div>
          <span className="text-[11px] font-medium text-[var(--kora-text-muted)] tabular-nums shrink-0">
            {versionText}
          </span>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="max-w-2xl mx-auto px-4 pt-4 pb-[max(2.5rem,var(--safe-bottom))] space-y-5">
          {/* Group 1: AI 모델 · 연결 (Moved PC Server & Hexagon NPU here!) */}
          <section aria-label="AI 모델과 연결" className="space-y-1.5">
            <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
              AI 모델 · 연결
            </h2>
            <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
              <button
                type="button"
                data-settings-row="inference"
                onClick={() => onNavigateSubview('inference')}
                className="w-full min-h-[50px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <Cpu className="w-4 h-4 text-sky-400 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                      AI 모델 설정
                    </p>
                    <p className="text-[11px] text-[var(--kora-text-muted)] truncate mt-0.5">
                      {modelSummary || '모델을 선택해 주세요'}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
              </button>

              {onOpenServerHub && (
                <button
                  type="button"
                  data-settings-row="pc_connect"
                  onClick={onOpenServerHub}
                  className="w-full min-h-[50px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <Server className="w-4 h-4 text-indigo-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                        PC 연결 · 서버
                      </p>
                      <p className="text-[11px] text-[var(--kora-text-muted)] truncate mt-0.5">
                        {settings.pcServerBaseUrl && settings.pcServerEnabled !== false
                          ? 'PC 서버 연결됨 · 동기화 관리'
                          : 'PC 서버 연결 · 기기 동기화'}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
                </button>
              )}

              {onOpenHwAccel && (
                <button
                  type="button"
                  data-settings-row="perf_accel"
                  onClick={onOpenHwAccel}
                  className="w-full min-h-[50px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <Zap className="w-4 h-4 text-amber-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                        기기 성능 · 하드웨어 가속
                      </p>
                      <p className="text-[11px] text-[var(--kora-text-muted)] truncate mt-0.5">
                        Hexagon NPU · 기기 가속 설정
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
                </button>
              )}
            </div>
          </section>

          {/* Group 2: 네트워크 · 권한 */}
          <section aria-label="네트워크와 권한" className="space-y-1.5">
            <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
              네트워크 · 권한
            </h2>
            <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
              {/* Top Master Toggle: Mini-app Network Allow All */}
              <button
                type="button"
                role="switch"
                aria-checked={allowAllOrigins}
                data-testid="settings-allow-all-network-toggle"
                onClick={() => handleToggleAllowAllOrigins(!allowAllOrigins)}
                className="w-full min-h-[52px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <ShieldCheck
                    className={`w-4 h-4 shrink-0 ${
                      allowAllOrigins
                        ? 'text-[var(--kora-accent-text)]'
                        : 'text-[var(--kora-text-muted)]'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                      미니앱 네트워크 전체 허용
                    </p>
                    <p className="text-[11px] text-[var(--kora-text-muted)] truncate mt-0.5">
                      {allowAllOrigins
                        ? '켜짐 · 도메인 제한 없이 모든 주소 허용'
                        : '꺼짐 · 지정한 도메인만 연결 허용'}
                    </p>
                  </div>
                </div>
                <ToggleSwitch checked={allowAllOrigins} />
              </button>

              <button
                type="button"
                data-settings-row="permissions"
                onClick={() => onNavigateSubview('permissions')}
                className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <Shield className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                      허용 도메인 · 미니앱 권한
                    </p>
                    <p className="text-[11px] text-[var(--kora-text-muted)] truncate mt-0.5">
                      설치된 미니앱 {installedMiniAppCount}개 관리
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
              </button>

              {/* Inline per-mini-app enable/disable switches */}
              {installedModules.map((mod) => (
                <button
                  key={mod.moduleId}
                  type="button"
                  role="switch"
                  aria-checked={Boolean(mod.enabled)}
                  data-testid={`settings-miniapp-switch-${mod.moduleId}`}
                  onClick={() => handleToggleMiniApp(mod)}
                  className="w-full min-h-[44px] px-3.5 py-2 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
                >
                  <div className="min-w-0 flex-1 pl-7">
                    <p className="text-[13px] font-medium text-[var(--kora-text)] truncate">
                      {mod.name}
                    </p>
                    <p className="text-[10.5px] text-[var(--kora-text-muted)] tabular-nums">
                      v{mod.activeVersion} · {mod.enabled ? '사용 중' : '꺼짐'}
                    </p>
                  </div>
                  <ToggleSwitch checked={Boolean(mod.enabled)} />
                </button>
              ))}
            </div>
          </section>

          {/* Group 3: 개인화 · 음성 · 고급 */}
          <section aria-label="개인과 음성 설정" className="space-y-1.5">
            <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
              프로필 · 음성 · 세부
            </h2>
            <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
              <button
                type="button"
                data-settings-row="profile"
                onClick={() => onNavigateSubview('profile')}
                className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <User className="w-4 h-4 text-sky-400 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                      프로필 편집
                    </p>
                    <p className="text-[11px] text-[var(--kora-text-muted)] truncate mt-0.5">
                      {profileSummary || '사용자'}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
              </button>

              <button
                type="button"
                data-settings-row="voice"
                onClick={() => onNavigateSubview('voice')}
                className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <Mic className="w-4 h-4 text-pink-400 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                      보이스 설정
                    </p>
                    <p className="text-[11px] text-[var(--kora-text-muted)] truncate mt-0.5">
                      {voiceSummary || '기본 한국어 목소리'}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
              </button>

              <button
                type="button"
                data-settings-row="advanced"
                onClick={() => onNavigateSubview('advanced')}
                className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <SlidersHorizontal className="w-4 h-4 text-[var(--kora-text-secondary)] shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                      고급 설정
                    </p>
                    <p className="text-[11px] text-[var(--kora-text-muted)] truncate mt-0.5">
                      샘플링 · 반복 제어 · 세부 조정
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
              </button>
            </div>
          </section>

          {/* Group 4: 테마 · 기본 설정 */}
          <section aria-label="테마와 기본 설정" className="space-y-1.5">
            <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
              테마 · 기본 설정
            </h2>
            <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
              {/* Signature Aurora Color Palette Selector: Arona Blue / Plana Pink */}
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Palette className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                  <span className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                    컬러 테마
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    data-testid="theme-palette-arona"
                    onClick={() => onUpdateSettings({ themePalette: 'arona' })}
                    className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors ${
                      activePalette === 'arona'
                        ? 'bg-sky-400/20 border border-sky-400/50 text-sky-600 dark:text-sky-200'
                        : 'bg-black/[0.04] dark:bg-white/[0.06] border border-transparent text-[var(--kora-text-muted)]'
                    }`}
                  >
                    아로나 블루
                  </button>
                  <button
                    type="button"
                    data-testid="theme-palette-plana"
                    onClick={() => onUpdateSettings({ themePalette: 'plana' })}
                    className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors ${
                      activePalette === 'plana'
                        ? 'bg-pink-400/20 border border-pink-400/50 text-pink-600 dark:text-pink-200'
                        : 'bg-black/[0.04] dark:bg-white/[0.06] border border-transparent text-[var(--kora-text-muted)]'
                    }`}
                  >
                    프라나 핑크
                  </button>
                </div>
              </div>

              <ToggleRow
                label="다크 모드"
                checked={isDark}
                onChange={(v) => onUpdateSettings({ theme: v ? 'dark' : 'light' })}
              />

              <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <span className="text-[13.5px] font-medium text-[var(--kora-text)] shrink-0">
                  시작 화면
                </span>
                <div className="flex items-center gap-1">
                  {START_TAB_OPTIONS.map((opt) => {
                    const active = startTab === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateSettings({ startTab: opt.id })}
                        className={`h-7 px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                            : 'text-[var(--kora-text-muted)] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <ToggleRow
                label="Enter 키로 메시지 전송"
                checked={settings.enterToSend !== false}
                onChange={(v) => onUpdateSettings({ enterToSend: v })}
              />
              <ToggleRow
                label="채팅 중 항상 맨 아래로 스크롤"
                checked={settings.autoScrollOnStream !== false}
                onChange={(v) => onUpdateSettings({ autoScrollOnStream: v })}
              />
              <ToggleRow
                label="채팅 중 햅틱 반응"
                checked={settings.hapticsEnabled !== false}
                onChange={(v) => onUpdateSettings({ hapticsEnabled: v })}
              />
              <ToggleRow
                label="민감 콘텐츠 표시"
                checked={Boolean(settings.showSensitiveContent)}
                onChange={(v) => onUpdateSettings({ showSensitiveContent: v })}
              />
              <ToggleRow
                label="업데이트 자동 확인"
                checked={settings.autoCheckUpdates !== false}
                onChange={(v) => onUpdateSettings({ autoCheckUpdates: v })}
              />
            </div>
          </section>

          {/* Group 4.5: 채팅 출력 스타일 (듀얼 테마 색상 · 볼드 · 이탤릭 · 라이브 미리보기) */}
          <section
            aria-label="채팅 출력 스타일"
            data-testid="settings-chat-output-style"
            className="space-y-1.5"
          >
            <div className="px-1 flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[var(--kora-text-muted)]">
                채팅 출력 스타일
              </h2>
              <button
                type="button"
                onClick={() =>
                  updateChatColors({ ...DEFAULT_CHAT_TEXT_COLORS, presetId: 'risu_classic' })
                }
                className="h-7 px-2 rounded-lg text-[11px] font-semibold text-[var(--kora-accent-text)] hover:bg-[var(--kora-accent-soft)] inline-flex items-center gap-1 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>기본값</span>
              </button>
            </div>

            <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
              <ToggleRow
                label="대사 · 지문 색상 구분 적용"
                description="따옴표 대사 · 별표 지문 · 굵은 강조를 테마에 맞춰 실시간 색칠"
                checked={chatColors.enabled}
                testId="settings-chat-colors-toggle"
                onChange={(v) => updateChatColors({ enabled: v })}
              />

              <ToggleRow
                label="*별표* 기울임 (*이탤릭*) 렌더링"
                description="별표로 감싼 행동·지문을 기울임체로 표시"
                checked={chatColors.asteriskItalic}
                testId="settings-chat-italic-toggle"
                onChange={(v) => updateChatColors({ asteriskItalic: v })}
              />

              <ToggleRow
                label="내 입력 말풍선에도 적용"
                checked={chatColors.applyToUserMessages}
                onChange={(v) => updateChatColors({ applyToUserMessages: v })}
              />

              <ToggleRow
                label="USER 사칭 방지"
                description="AI가 사용자의 행동·대사·속마음을 대신 쓰지 않도록 제한"
                checked={preventUserImpersonation}
                onChange={(v) => onUpdateSettings({ preventUserImpersonation: v })}
              />

              {/* Dual-Theme Chat Color Presets (4 presets) */}
              <div className="px-3.5 py-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--kora-text-secondary)]">
                    듀얼 테마 색상 프리셋
                  </span>
                  <span className="text-[11px] text-[var(--kora-text-muted)]">
                    {isDark ? '다크 팔레트 적용 중' : '라이트 팔레트 적용 중'}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {CHAT_COLOR_PRESETS.map((preset) => {
                    const swatch = isDark ? preset.darkColors : preset.lightColors;
                    const selected = activeChatPresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`chat-color-preset-${preset.id}`}
                        aria-pressed={selected}
                        onClick={() =>
                          updateChatColors({
                            enabled: true,
                            presetId: preset.id,
                            ...preset.darkColors,
                          })
                        }
                        className={`h-9 px-2.5 rounded-lg text-left flex items-center gap-1.5 transition-colors border ${
                          selected
                            ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent)] text-[var(--kora-text)]'
                            : 'bg-black/[0.03] dark:bg-white/[0.04] border-[var(--kora-border)] text-[var(--kora-text-secondary)]'
                        }`}
                      >
                        <span className="flex items-center gap-0.5 shrink-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={{ backgroundColor: swatch.doubleQuoteColor }}
                          />
                          <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={{ backgroundColor: swatch.asteriskColor }}
                          />
                          <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={{ backgroundColor: swatch.boldColor }}
                          />
                        </span>
                        <span className="text-xs font-semibold truncate">{preset.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Per-Token Color Pickers (Dialogue / Narration / Bold / Inner Thought / Plain) */}
              <div>
                <button
                  type="button"
                  data-testid="settings-chat-colors-expand"
                  onClick={() => setChatColorDetailOpen((v) => !v)}
                  className="w-full min-h-[44px] px-3.5 py-2 flex items-center justify-between gap-2 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
                >
                  <span className="text-[13px] font-medium text-[var(--kora-text)]">
                    대사 · 지문 · 볼드 색상 세부 조정
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-[var(--kora-text-muted)] transition-transform ${
                      chatColorDetailOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {chatColorDetailOpen && (
                  <div className="divide-y divide-[var(--kora-border)] border-t border-[var(--kora-border)]">
                    {(
                      [
                        {
                          key: 'doubleQuoteColor',
                          label: '"큰따옴표" · 대사 색상',
                          hint: '예: "이제 바로 시작하자."',
                          effectiveHex: resolvedChatPreview.doubleQuoteColor,
                        },
                        {
                          key: 'asteriskColor',
                          label: '*별표* · 지문 / 서술 색상',
                          hint: '예: *고개를 끄덕인다*',
                          effectiveHex: resolvedChatPreview.asteriskColor,
                        },
                        {
                          key: 'boldColor',
                          label: '**볼드** · 굵은 강조 색상',
                          hint: '예: **중요한 약속**',
                          effectiveHex:
                            resolvedChatPreview.boldColor || (isDark ? '#F8FAFC' : '#0F172A'),
                        },
                        {
                          key: 'singleQuoteColor',
                          label: "'작은따옴표' · 속마음 색상",
                          hint: "예: '조금 긴장되는데...'",
                          effectiveHex: resolvedChatPreview.singleQuoteColor,
                        },
                        {
                          key: 'plainColor',
                          label: '일반 서술 텍스트 색상',
                          hint: '비우면 테마 기본색',
                          effectiveHex:
                            resolvedChatPreview.plainColor || (isDark ? '#ECEFF4' : '#1E293B'),
                        },
                      ] as const
                    ).map((item) => {
                      const rawVal = chatColors[item.key] || '';
                      const displayedVal =
                        activeChatPresetId === 'custom'
                          ? rawVal
                          : item.key === 'plainColor' && !resolvedChatPreview.plainColor
                            ? ''
                            : item.effectiveHex;
                      const pickerHex = /^#[0-9a-fA-F]{6}$/.test(displayedVal)
                        ? displayedVal
                        : item.effectiveHex;
                      return (
                        <div
                          key={item.key}
                          className="px-3.5 py-2 flex items-center justify-between gap-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-[var(--kora-text)] truncate">
                              {item.label}
                            </p>
                            <p className="text-[10.5px] text-[var(--kora-text-muted)] truncate">
                              {item.hint}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <input
                              type="color"
                              value={pickerHex}
                              onChange={(e) =>
                                updateChatColors({
                                  presetId: 'custom',
                                  [item.key]: e.target.value,
                                })
                              }
                              aria-label={`${item.label} 선택`}
                              className="w-8 h-8 rounded-lg border border-[var(--kora-border-strong)] bg-transparent cursor-pointer p-0.5"
                            />
                            <input
                              type="text"
                              value={displayedVal}
                              onChange={(e) =>
                                updateChatColors({
                                  presetId: 'custom',
                                  [item.key]: e.target.value,
                                })
                              }
                              placeholder="자동"
                              aria-label={`${item.label} HEX`}
                              spellCheck={false}
                              className="kora-input w-[76px] h-8 px-2 rounded-lg text-[11px] font-mono tabular-nums"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Chat View Mode (Bubble vs Novel) + Font Size & Line Height */}
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Type className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                  <span className="text-[13px] font-medium text-[var(--kora-text)] truncate">
                    대화 보기 방식
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {(
                    [
                      { id: 'bubble', label: '말풍선 뷰' },
                      { id: 'novel', label: '소설 몰입 뷰' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`settings-chat-view-${opt.id}`}
                      onClick={() => onUpdateSettings({ chatViewMode: opt.id })}
                      className={`h-8 px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                        chatViewMode === opt.id
                          ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                          : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-muted)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="px-3.5 py-2.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--kora-text-secondary)] font-medium">글자 크기</span>
                    <span className="font-mono font-semibold text-[var(--kora-accent-text)] tabular-nums">
                      {settings.chatFontSize ?? 15}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={12}
                    max={22}
                    step={1}
                    value={settings.chatFontSize ?? 15}
                    onChange={(e) => onUpdateSettings({ chatFontSize: Number(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--kora-text-secondary)] font-medium">줄 간격</span>
                    <span className="font-mono font-semibold text-[var(--kora-accent-text)] tabular-nums">
                      {(settings.chatLineHeight ?? 1.65).toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1.3}
                    max={2.1}
                    step={0.05}
                    value={settings.chatLineHeight ?? 1.65}
                    onChange={(e) => onUpdateSettings({ chatLineHeight: Number(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </div>
              </div>

              <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <span className="text-[13px] font-medium text-[var(--kora-text)] shrink-0">
                  말풍선 너비
                </span>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'compact', label: '좁게' },
                      { id: 'normal', label: '보통' },
                      { id: 'wide', label: '넓게' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateSettings({ chatBubbleWidth: opt.id })}
                      className={`h-7 px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                        (settings.chatBubbleWidth || 'normal') === opt.id
                          ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                          : 'text-[var(--kora-text-muted)] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Live Preview (1:1 & Group Chat Parity) */}
              <div
                data-testid="settings-chat-style-preview"
                className="px-3.5 py-3 space-y-2 bg-black/[0.02] dark:bg-white/[0.02]"
              >
                <div className="flex items-center justify-between text-[11px] text-[var(--kora-text-muted)]">
                  <span className="font-semibold">실시간 미리보기</span>
                  <span>1:1 · 그룹 대화 공통 적용</span>
                </div>
                <div
                  style={{
                    fontSize: `${settings.chatFontSize ?? 15}px`,
                    lineHeight: settings.chatLineHeight ?? 1.65,
                  }}
                  className="space-y-2"
                >
                  <ChatFormattedText
                    text={
                      '창밖으로 빗방울이 잔잔하게 떨어졌다. *그녀는 천천히 고개를 들어 미소 지었다.* "오래 기다렸지? 이제 바로 시작하자." \'오늘 대화는 꼭 기억해 두어야겠어.\' **중요한 약속**이었다.'
                    }
                    colors={chatColors}
                    theme={settings.theme}
                  />
                  {chatColors.applyToUserMessages && (
                    <div className="flex justify-end">
                      <div className="max-w-[90%] rounded-xl px-3 py-1.5 kora-bubble-user-tinted text-xs sm:text-sm">
                        <ChatFormattedText
                          text={
                            '*우산을 접어두며* "괜찮아, 나도 방금 도착했어." \'생각보다 일찍 만났네.\''
                          }
                          colors={chatColors}
                          theme={settings.theme}
                          isUser
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Group 5: 데이터 · 업데이트 */}
          <section aria-label="데이터와 업데이트" className="space-y-1.5">
            <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
              데이터 · 업데이트
            </h2>
            <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await onExportBackup();
                    showToast('백업 파일을 내보냈습니다.');
                  } catch (err) {
                    showToast(
                      err instanceof Error ? err.message : '데이터 백업에 실패했습니다.',
                      true
                    );
                  }
                }}
                className="w-full min-h-[46px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
              >
                <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-[var(--kora-text)]">
                  <Download className="w-4 h-4 text-[var(--kora-text-secondary)] shrink-0" />
                  데이터 백업
                </span>
                <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => backupInputRef.current?.click()}
                className="w-full min-h-[46px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
              >
                <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-[var(--kora-text)]">
                  <Upload className="w-4 h-4 text-[var(--kora-text-secondary)] shrink-0" />
                  백업에서 복원
                </span>
                <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
              </button>
              <input
                ref={backupInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  void file.text().then((text) => {
                    const res = onImportBackup(text);
                    if (res && !res.ok) {
                      showToast(res.error || '백업 복원에 실패했습니다.', true);
                    } else {
                      showToast('백업 데이터를 복원했습니다.');
                    }
                  });
                }}
              />

              {/* App Update Check + Direct [지금 설치] Button when update available */}
              <div className="px-3.5 py-2.5 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                      앱 업데이트
                    </p>
                    <p className="text-[11px] text-[var(--kora-text-muted)] tabular-nums truncate mt-0.5">
                      현재 {versionText}
                      {hasDirectUpdate ? ` · 새 버전 v${directUpdateVersion} 있음` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {hasDirectUpdate && (
                      <button
                        type="button"
                        data-testid="settings-install-update-now"
                        disabled={installingUpdate || Boolean(apkDownloadSnap?.active)}
                        onClick={() => void handleInstallUpdateNow()}
                        className="h-8 px-3 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold shrink-0 disabled:opacity-55"
                      >
                        {apkDownloadSnap?.active
                          ? `설치 중 ${Math.max(0, apkDownloadSnap.percent)}%`
                          : installingUpdate
                            ? '준비 중...'
                            : '지금 설치'}
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="settings-check-update-btn"
                      disabled={checkingUpdate}
                      onClick={() => void handleCheckUpdate()}
                      className="h-8 px-2.5 rounded-lg border border-[var(--kora-border-strong)] bg-black/[0.04] dark:bg-white/[0.06] text-xs font-medium text-[var(--kora-text)] inline-flex items-center gap-1 shrink-0 disabled:opacity-55"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`}
                      />
                      <span>확인</span>
                    </button>
                  </div>
                </div>

                {apkDownloadSnap?.active && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-[var(--kora-text-muted)] tabular-nums">
                      <span className="truncate">{apkDownloadSnap.message}</span>
                      <span>{Math.max(0, apkDownloadSnap.percent)}%</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--kora-accent)] transition-all duration-200"
                        style={{ width: `${Math.max(4, Math.min(100, apkDownloadSnap.percent || 4))}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Temp Files Delete (actual measured size + confirm dialog) */}
              <button
                type="button"
                data-testid="settings-delete-temp-files"
                disabled={clearingCache}
                onClick={() => setClearCacheConfirmOpen(true)}
                className="w-full min-h-[46px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.035] disabled:opacity-60"
              >
                <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-[var(--kora-text)]">
                  <HardDrive className="w-4 h-4 text-[var(--kora-text-secondary)] shrink-0" />
                  임시 파일 삭제
                </span>
                <span className="text-xs font-medium text-[var(--kora-text-muted)] tabular-nums shrink-0">
                  {clearingCache ? '삭제 중...' : formatBytesLabel(cacheBytes)}
                </span>
              </button>

              {/* Clear All Conversations (confirm dialog) */}
              {onClearHistory && (
                <button
                  type="button"
                  data-testid="settings-delete-all-history"
                  onClick={() => {
                    setClearSoloChecked(true);
                    setClearGroupChecked(true);
                    setClearLtmChecked(false);
                    setClearHistoryConfirmOpen(true);
                  }}
                  className="w-full min-h-[46px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-rose-500/[0.08]"
                >
                  <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-rose-500 dark:text-rose-400">
                    <Trash2 className="w-4 h-4 shrink-0" />
                    전체 대화 내용 삭제
                  </span>
                  <span className="text-xs font-medium text-[var(--kora-text-muted)] tabular-nums shrink-0">
                    {messageCount > 0 ? `${messageCount.toLocaleString()}개 메시지` : '비어 있음'}
                  </span>
                </button>
              )}
            </div>
          </section>

          {(notice || errorMsg) && (
            <div
              role="status"
              className={`rounded-xl px-3.5 py-2.5 text-xs font-medium border ${
                errorMsg
                  ? 'border-rose-500/35 bg-rose-500/12 text-rose-600 dark:text-rose-300'
                  : 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {errorMsg || notice}
            </div>
          )}
        </div>
      </div>

      {/* Confirm Modal: Delete Temp Files */}
      {clearCacheConfirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setClearCacheConfirmOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="임시 파일 삭제 확인"
            className="w-full max-w-sm rounded-2xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] p-4 space-y-3.5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                <h3 className="text-[15px] font-bold text-[var(--kora-text)]">임시 파일 삭제</h3>
              </div>
              <button
                type="button"
                onClick={() => setClearCacheConfirmOpen(false)}
                className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--kora-text-muted)] hover:bg-white/10"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--kora-text-secondary)] leading-relaxed">
              현재 임시 파일 용량은{' '}
              <strong className="text-[var(--kora-text)] tabular-nums">
                {formatBytesLabel(cacheBytes)}
              </strong>
              입니다. 임시 파일만 삭제되며 대화 기록, 캐릭터, 내려받은 모델 파일은 그대로 유지됩니다.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setClearCacheConfirmOpen(false)}
                className="h-8 px-3 rounded-lg bg-black/[0.06] dark:bg-white/[0.08] text-xs font-medium text-[var(--kora-text-secondary)]"
              >
                취소
              </button>
              <button
                type="button"
                data-testid="confirm-delete-temp-files"
                onClick={() => void handleConfirmClearTempFiles()}
                className="h-8 px-3.5 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold"
              >
                삭제하기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Modal: Delete All Conversations */}
      {clearHistoryConfirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setClearHistoryConfirmOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="전체 대화 내용 삭제 확인"
            className="w-full max-w-sm rounded-2xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] p-4 space-y-3.5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                <h3 className="text-[15px] font-bold text-[var(--kora-text)]">전체 대화 내용 삭제</h3>
              </div>
              <button
                type="button"
                onClick={() => setClearHistoryConfirmOpen(false)}
                className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--kora-text-muted)] hover:bg-white/10"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--kora-text-secondary)] leading-relaxed">
              선택한 대화 기록을 모두 삭제합니다. 캐릭터와 설정은 유지되지만 삭제된 대화 내용은 복구할 수 없습니다.
            </p>
            <div className="rounded-xl border border-[var(--kora-border)] bg-black/[0.03] dark:bg-white/[0.03] divide-y divide-[var(--kora-border)] overflow-hidden">
              <label className="px-3 py-2.5 flex items-center gap-2.5 text-xs font-medium text-[var(--kora-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearSoloChecked}
                  onChange={(e) => setClearSoloChecked(e.target.checked)}
                  className="rounded"
                />
                <span>1:1 대화 내용 전체 삭제</span>
              </label>
              <label className="px-3 py-2.5 flex items-center gap-2.5 text-xs font-medium text-[var(--kora-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearGroupChecked}
                  onChange={(e) => setClearGroupChecked(e.target.checked)}
                  className="rounded"
                />
                <span>그룹 대화 내용 전체 삭제</span>
              </label>
              <label className="px-3 py-2.5 flex items-center gap-2.5 text-xs font-medium text-[var(--kora-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearLtmChecked}
                  onChange={(e) => setClearLtmChecked(e.target.checked)}
                  className="rounded"
                />
                <span>장기 기억도 함께 초기화</span>
              </label>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setClearHistoryConfirmOpen(false)}
                className="h-8 px-3 rounded-lg bg-black/[0.06] dark:bg-white/[0.08] text-xs font-medium text-[var(--kora-text-secondary)]"
              >
                취소
              </button>
              <button
                type="button"
                data-testid="confirm-delete-all-history"
                disabled={!clearSoloChecked && !clearGroupChecked && !clearLtmChecked}
                onClick={handleConfirmClearAllHistory}
                className="h-8 px-3.5 rounded-lg bg-rose-500 text-white text-xs font-semibold disabled:opacity-45"
              >
                전체 삭제
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
