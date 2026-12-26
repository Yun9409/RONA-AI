import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Cpu,
  Download,
  HardDrive,
  Mic,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import type { EngineSettings } from '../../types/studio';
import { getDesktopBridge, type DesktopUpdateCheckResult } from '../../utils/desktopBridgeAdapter';
import {
  DEFAULT_COMPONENT_MANIFEST_URL,
  inspectInstalledComponents,
  runOneClickComponentUpdate,
} from '../../utils/componentUpdater';
import { clearRuntimeHttpCache } from '../../utils/localBackends';
import { isDesktopApp, isNativeAndroidApp } from '../../utils/nativeBridge';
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
  onNavigateSubview: (view: SettingsSubview) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onExportBackup: () => void | Promise<void>;
  onImportBackup: (jsonText: string) => { ok: boolean; error?: string } | void;
}

const START_TAB_OPTIONS: ReadonlyArray<{ id: 'home' | 'chat' | 'store'; label: string }> = [
  { id: 'home', label: '내 앱' },
  { id: 'chat', label: '대화' },
  { id: 'store', label: '스토어' },
];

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
    className="w-full min-h-[50px] px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
  >
    <span className="text-[14px] font-medium text-[var(--kora-text)] leading-snug">{label}</span>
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
  onNavigateSubview,
  onUpdateSettings,
  onExportBackup,
  onImportBackup,
}) => {
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const isDesktop = isDesktopApp();
  const isNative = isNativeAndroidApp();
  const isDark = resolveEffectiveTheme(settings.theme) === 'dark';
  const startTab = settings.startTab || 'home';

  const [versionText, setVersionText] = useState('버전 확인 중');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [desktopUpdate, setDesktopUpdate] = useState<DesktopUpdateCheckResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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

  const handleClearCache = async () => {
    if (clearingCache) return;
    setClearingCache(true);
    try {
      clearRuntimeHttpCache();
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      showToast('임시 캐시를 정리했습니다. 대화와 앱 데이터는 그대로 유지됩니다.');
    } catch {
      showToast('캐시 정리에 실패했습니다.', true);
    } finally {
      setClearingCache(false);
    }
  };

  const entryRows: Array<{
    id: SettingsSubview;
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'profile',
      title: '프로필 편집',
      subtitle: profileSummary || '사용자',
      icon: User,
    },
    {
      id: 'inference',
      title: '추론 · 모델 장착',
      subtitle: modelSummary || '모델을 선택해 주세요',
      icon: Cpu,
    },
    {
      id: 'voice',
      title: '한국어 음성 설정',
      subtitle: voiceSummary || '오프라인 기본 음성',
      icon: Mic,
    },
    {
      id: 'permissions',
      title: '미니앱 · 네트워크 권한',
      subtitle: `설치된 미니앱 ${installedMiniAppCount}개`,
      icon: Shield,
    },
    {
      id: 'advanced',
      title: '고급 설정',
      subtitle: '샘플링 · 반복 제어 · 하드웨어 가속',
      icon: SlidersHorizontal,
    },
  ];

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 pt-4 pb-28 space-y-6">
        <header className="px-1">
          <h1 className="text-[22px] font-bold tracking-tight text-[var(--kora-text)]">설정</h1>
        </header>

        {/* 5 Clean Entry Rows */}
        <section
          aria-label="주요 설정"
          className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)] overflow-hidden"
        >
          {entryRows.map((row) => {
            const Icon = row.icon;
            return (
              <button
                key={row.id}
                type="button"
                data-settings-row={row.id}
                onClick={() => onNavigateSubview(row.id)}
                className="w-full min-h-[60px] px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <div className="w-9 h-9 rounded-xl bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)] flex items-center justify-center shrink-0">
                    <Icon className="w-[18px] h-[18px]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-semibold text-[var(--kora-text)] truncate">
                      {row.title}
                    </p>
                    <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5">
                      {row.subtitle}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
              </button>
            );
          })}
        </section>

        {/* Start Screen Pill Selector */}
        <section className="space-y-2">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">시작 화면</h2>
          <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-2">
            <div className="grid grid-cols-3 gap-1.5">
              {START_TAB_OPTIONS.map((opt) => {
                const active = startTab === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateSettings({ startTab: opt.id })}
                    className={`min-h-[42px] rounded-xl text-[13px] font-semibold transition-colors ${
                      active
                        ? 'bg-[var(--kora-accent)] text-white shadow-xs'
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
        <section className="space-y-2">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">일반</h2>
          <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)] overflow-hidden">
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

        {/* Backup, Restore & Updates */}
        <section className="space-y-2">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
            백업 · 복원 및 업데이트
          </h2>
          <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)] overflow-hidden">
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
              className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
            >
              <span className="flex items-center gap-3 text-[14px] font-medium text-[var(--kora-text)]">
                <Download className="w-4 h-4 text-[var(--kora-text-secondary)] shrink-0" />
                데이터 백업
              </span>
              <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
            >
              <span className="flex items-center gap-3 text-[14px] font-medium text-[var(--kora-text)]">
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
              className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.03] disabled:opacity-60"
            >
              <span className="flex items-center gap-3 text-[14px] font-medium text-[var(--kora-text)]">
                <RefreshCw
                  className={`w-4 h-4 text-[var(--kora-text-secondary)] shrink-0 ${
                    checkingUpdate ? 'animate-spin' : ''
                  }`}
                />
                앱 버전 · 업데이트 확인
              </span>
              <span className="text-xs font-medium text-[var(--kora-text-muted)] shrink-0">
                {versionText}
              </span>
            </button>

            {desktopUpdate?.hasUpdate && desktopUpdate.downloadUrl && (
              <div className="px-4 py-3 flex items-center justify-between gap-3 bg-[var(--kora-accent-soft)]">
                <span className="text-xs font-semibold text-[var(--kora-accent-text)]">
                  새 버전 v{desktopUpdate.latestVersion} 설치 가능
                </span>
                <button
                  type="button"
                  onClick={() => void handleInstallDesktopUpdate()}
                  className="min-h-[36px] px-3.5 rounded-xl bg-[var(--kora-accent)] text-white text-xs font-semibold shrink-0"
                >
                  지금 설치
                </button>
              </div>
            )}

            <button
              type="button"
              disabled={clearingCache}
              onClick={() => void handleClearCache()}
              className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.03] disabled:opacity-60"
            >
              <span className="flex items-center gap-3 text-[14px] font-medium text-[var(--kora-text)]">
                <Trash2 className="w-4 h-4 text-[var(--kora-text-secondary)] shrink-0" />
                캐시 정리
              </span>
              <HardDrive className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
            </button>
          </div>
        </section>

        {(notice || errorMsg) && (
          <div
            className={`rounded-2xl px-4 py-3 text-xs font-medium border ${
              errorMsg
                ? 'border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {errorMsg || notice}
          </div>
        )}
      </div>
    </div>
  );
};
