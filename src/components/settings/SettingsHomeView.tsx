import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  Cpu,
  Download,
  HardDrive,
  Mic,
  RefreshCw,
  Server,
  Shield,
  SlidersHorizontal,
  Trash2,
  Upload,
  User,
  X,
  Zap,
} from 'lucide-react';
import type { EngineSettings } from '../../types/studio';
import { getDesktopBridge, type DesktopUpdateCheckResult } from '../../utils/desktopBridgeAdapter';
import {
  DEFAULT_COMPONENT_MANIFEST_URL,
  inspectInstalledComponents,
  runOneClickComponentUpdate,
} from '../../utils/componentUpdater';
import { clearRuntimeHttpCache } from '../../utils/localBackends';
import { isDesktopApp, isNativeAndroidApp, KoraOnDevice } from '../../utils/nativeBridge';
import { resolveEffectiveTheme } from '../../utils/i18n';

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

const ToggleRow: React.FC<{
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className="w-full min-h-[46px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.025]"
  >
    <span className="text-[13.5px] font-medium text-[var(--kora-text)] leading-snug">{label}</span>
    <span
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
        checked ? 'bg-[var(--kora-accent)]' : 'bg-slate-300 dark:bg-zinc-700'
      }`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
          checked ? 'translate-x-[22px]' : 'translate-x-[2px]'
        }`}
      />
    </span>
  </button>
);

export const SettingsHomeView: React.FC<SettingsHomeViewProps> = ({
  settings,
  profileSummary,
  modelSummary,
  voiceSummary,
  installedMiniAppCount,
  messageCount = 0,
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
  const startTab = settings.startTab || 'home';

  const [versionText, setVersionText] = useState('버전 확인 중');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [cacheBytes, setCacheBytes] = useState<number | null>(null);
  const [desktopUpdate, setDesktopUpdate] = useState<DesktopUpdateCheckResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Confirmation dialogs for Data Management
  const [clearCacheConfirmOpen, setClearCacheConfirmOpen] = useState(false);
  const [clearHistoryConfirmOpen, setClearHistoryConfirmOpen] = useState(false);
  const [clearSoloChecked, setClearSoloChecked] = useState(true);
  const [clearGroupChecked, setClearGroupChecked] = useState(true);
  const [clearLtmChecked, setClearLtmChecked] = useState(false);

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
      void bridge?.getServerInfo?.().then((info) => {
        if (alive && info?.version) {
          setVersionText(`v${info.version.replace(/^v/i, '')}`);
        }
      }).catch(() => {
        if (alive) setVersionText('데스크톱');
      });
    } else {
      void inspectInstalledComponents()
        .then((info) => {
          if (!alive) return;
          const ver = (info.installedInfo?.versionName || info.localManifest?.appVersion || '1.0').replace(/^v/i, '');
          setVersionText(`v${ver}`);
        })
        .catch(() => {
          if (alive) setVersionText('최신');
        });
    }
    return () => {
      alive = false;
    };
  }, [isDesktop]);

  const showToast = (msg: string, isErr = false) => {
    if (isErr) {
      setErrorMsg(msg);
      setNotice(null);
    } else {
      setNotice(msg);
      setErrorMsg(null);
    }
  };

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
          showToast(`새 버전 v${res.latestVersion} 업데이트가 준비되었습니다.`);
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
      });
      if (summary.hasWebOtaApplied || summary.hasRisuOtaApplied || summary.hasTagsUpdated) {
        showToast(summary.notice || '최신 구성 요소로 업데이트를 마쳤습니다.');
      } else if (summary.apkUpdateAvailable) {
        showToast(`새 앱 버전 v${summary.apkVersion || ''} 설치가 준비되었습니다.`);
      } else {
        showToast(summary.notice || '현재 최신 버전을 사용 중입니다.');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '업데이트 확인에 실패했습니다.', true);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallDesktopUpdate = async () => {
    const bridge = getDesktopBridge();
    if (!bridge?.downloadAndInstallUpdate || !desktopUpdate?.downloadUrl) return;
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
    }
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

  const entryRows: Array<{
    key: string;
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
    onClick: () => void;
  }> = [
    {
      key: 'profile',
      title: '프로필 편집',
      subtitle: profileSummary || '사용자',
      icon: User,
      onClick: () => onNavigateSubview('profile'),
    },
    {
      key: 'inference',
      title: 'AI 모델',
      subtitle: modelSummary || '모델을 선택해 주세요',
      icon: Cpu,
      onClick: () => onNavigateSubview('inference'),
    },
    {
      key: 'voice',
      title: '음성 설정',
      subtitle: voiceSummary || '기본 한국어 목소리',
      icon: Mic,
      onClick: () => onNavigateSubview('voice'),
    },
    ...(onOpenServerHub
      ? [
          {
            key: 'pc_connect',
            title: 'PC 연결',
            subtitle:
              settings.pcServerBaseUrl && settings.pcServerEnabled !== false
                ? 'PC 연결됨 · 동기화 관리'
                : 'PC 연결 · 기기 동기화',
            icon: Server,
            onClick: onOpenServerHub,
          },
        ]
      : []),
    ...(!isDesktop && onOpenHwAccel
      ? [
          {
            key: 'perf_accel',
            title: '성능 · 하드웨어 가속',
            subtitle: 'Hexagon NPU · 기기 가속 설정',
            icon: Zap,
            onClick: onOpenHwAccel,
          },
        ]
      : []),
    {
      key: 'permissions',
      title: '미니앱 · 네트워크 권한',
      subtitle: `설치된 미니앱 ${installedMiniAppCount}개`,
      icon: Shield,
      onClick: () => onNavigateSubview('permissions'),
    },
    {
      key: 'advanced',
      title: '고급 설정',
      subtitle: '샘플링 · 반복 제어 · 성능 세부 조정',
      icon: SlidersHorizontal,
      onClick: () => onNavigateSubview('advanced'),
    },
  ];

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden">
      <div className="max-w-2xl mx-auto px-4 pt-3.5 pb-24 space-y-5">
        <header className="px-0.5">
          <h1 className="text-[20px] font-bold tracking-tight text-[var(--kora-text)]">설정</h1>
        </header>

        {/* Core Entry Rows */}
        <section
          aria-label="주요 설정"
          className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)] overflow-hidden"
        >
          {entryRows.map((row) => {
            const Icon = row.icon;
            return (
              <button
                key={row.key}
                type="button"
                data-settings-row={row.key}
                onClick={row.onClick}
                className="w-full min-h-[54px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.025]"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="w-8 h-8 rounded-lg bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)] flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-semibold text-[var(--kora-text)] truncate">
                      {row.title}
                    </p>
                    <p className="text-[11.5px] text-[var(--kora-text-muted)] truncate mt-0.5">
                      {row.subtitle}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
              </button>
            );
          })}
        </section>

        {/* Start Screen Selector */}
        <section className="space-y-1.5">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">시작 화면</h2>
          <div className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-1.5">
            <div className="grid grid-cols-3 gap-1">
              {START_TAB_OPTIONS.map((opt) => {
                const active = startTab === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateSettings({ startTab: opt.id })}
                    className={`h-9 rounded-lg text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                        : 'text-[var(--kora-text-secondary)] hover:bg-[var(--kora-surface-2)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* General Toggles */}
        <section className="space-y-1.5">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">기본 설정</h2>
          <div className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)] overflow-hidden">
            <ToggleRow
              label="작은 앱 아이콘 사용"
              checked={Boolean(settings.compactAppIcons)}
              onChange={(v) => onUpdateSettings({ compactAppIcons: v })}
            />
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
            <ToggleRow
              label="다크 모드"
              checked={isDark}
              onChange={(v) => onUpdateSettings({ theme: v ? 'dark' : 'light' })}
            />
          </div>
        </section>

        {/* Data Management (Backup, Restore, Temp Files Delete, Clear All Conversations) */}
        <section className="space-y-1.5">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
            데이터 관리 · 업데이트
          </h2>
          <div className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)] overflow-hidden">
            <button
              type="button"
              onClick={async () => {
                try {
                  await onExportBackup();
                  showToast('백업 파일을 내보냈습니다.');
                } catch (err) {
                  showToast(err instanceof Error ? err.message : '데이터 백업에 실패했습니다.', true);
                }
              }}
              className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-black/[0.02] dark:hover:bg-white/[0.025]"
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
              className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-black/[0.02] dark:hover:bg-white/[0.025]"
            >
              <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-[var(--kora-text)]">
                <Upload className="w-4 h-4 text-[var(--kora-text-secondary)] shrink-0" />
                백업에서 가져오기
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

            <button
              type="button"
              disabled={checkingUpdate}
              onClick={() => void handleCheckUpdate()}
              className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-black/[0.02] dark:hover:bg-white/[0.025] disabled:opacity-60"
            >
              <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-[var(--kora-text)]">
                <RefreshCw
                  className={`w-4 h-4 text-[var(--kora-text-secondary)] shrink-0 ${
                    checkingUpdate ? 'animate-spin' : ''
                  }`}
                />
                앱 버전 · 업데이트 확인
              </span>
              <span className="text-xs font-medium text-[var(--kora-text-muted)] tabular-nums shrink-0">
                {versionText}
              </span>
            </button>

            {desktopUpdate?.hasUpdate && desktopUpdate.downloadUrl && (
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-[var(--kora-accent-soft)]">
                <span className="text-xs font-semibold text-[var(--kora-accent-text)]">
                  새 버전 v{desktopUpdate.latestVersion} 설치 가능
                </span>
                <button
                  type="button"
                  onClick={() => void handleInstallDesktopUpdate()}
                  className="h-8 px-3 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold shrink-0"
                >
                  지금 설치
                </button>
              </div>
            )}

            {/* Temp Files Delete (actual measured size + confirm dialog) */}
            <button
              type="button"
              data-testid="settings-delete-temp-files"
              disabled={clearingCache}
              onClick={() => setClearCacheConfirmOpen(true)}
              className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-black/[0.02] dark:hover:bg-white/[0.025] disabled:opacity-60"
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
                className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-rose-500/[0.06]"
              >
                <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-rose-600 dark:text-rose-400">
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
            className={`rounded-xl px-3.5 py-2.5 text-xs font-medium border ${
              errorMsg
                ? 'border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {errorMsg || notice}
          </div>
        )}
      </div>

      {/* Confirm Modal: Delete Temp Files */}
      {clearCacheConfirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4"
          onClick={() => setClearCacheConfirmOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="임시 파일 삭제 확인"
            className="w-full max-w-sm rounded-2xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] p-4 space-y-3.5 shadow-xl"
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
                className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--kora-text-muted)] hover:bg-[var(--kora-surface-2)]"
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
                className="h-9 px-3.5 rounded-lg border border-[var(--kora-border)] bg-[var(--kora-surface-1)] text-xs font-medium text-[var(--kora-text-secondary)]"
              >
                취소
              </button>
              <button
                type="button"
                data-testid="confirm-delete-temp-files"
                onClick={() => void handleConfirmClearTempFiles()}
                className="h-9 px-3.5 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold"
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
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4"
          onClick={() => setClearHistoryConfirmOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="전체 대화 내용 삭제 확인"
            className="w-full max-w-sm rounded-2xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] p-4 space-y-3.5 shadow-xl"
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
                className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--kora-text-muted)] hover:bg-[var(--kora-surface-2)]"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--kora-text-secondary)] leading-relaxed">
              선택한 대화 기록을 모두 삭제합니다. 캐릭터와 설정은 유지되지만 삭제된 대화 내용은 복구할 수 없습니다.
            </p>
            <div className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)] overflow-hidden">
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
                className="h-9 px-3.5 rounded-lg border border-[var(--kora-border)] bg-[var(--kora-surface-1)] text-xs font-medium text-[var(--kora-text-secondary)]"
              >
                취소
              </button>
              <button
                type="button"
                data-testid="confirm-delete-all-history"
                disabled={!clearSoloChecked && !clearGroupChecked && !clearLtmChecked}
                onClick={handleConfirmClearAllHistory}
                className="h-9 px-3.5 rounded-lg bg-rose-600 text-white text-xs font-semibold disabled:opacity-45"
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
