import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Cpu,
  HardDrive,
  Mic,
  Palette,
  Server,
  Shield,
  SlidersHorizontal,
  Type,
  Zap,
} from 'lucide-react';
import type { AppColorPalette, EngineSettings } from '../../types/studio';
import { getDesktopBridge } from '../../utils/desktopBridgeAdapter';
import { inspectInstalledComponents } from '../../utils/componentUpdater';
import { isDesktopApp } from '../../utils/nativeBridge';
import { resolveEffectiveTheme } from '../../utils/i18n';
import { loadMiniAppAllowAllOrigins } from './MiniAppPermissionsView';

export type SettingsSubview =
  | 'home'
  | 'inference'
  | 'voice'
  | 'advanced'
  | 'permissions'
  | 'theme_general'
  | 'chat_style'
  | 'data_backup';

interface SettingsHomeViewProps {
  settings: EngineSettings;
  modelSummary: string;
  voiceSummary: string;
  installedMiniAppCount: number;
  variant?: 'list' | 'sidebar';
  activeSubview?: SettingsSubview;
  onBack?: () => void;
  onNavigateSubview: (view: SettingsSubview) => void;
  onOpenServerHub?: () => void;
  onOpenHwAccel?: () => void;
  onOpenVoiceStudio?: () => void;
}

export const SettingsHomeView: React.FC<SettingsHomeViewProps> = ({
  settings,
  modelSummary,
  voiceSummary,
  installedMiniAppCount,
  variant = 'list',
  activeSubview,
  onBack,
  onNavigateSubview,
  onOpenServerHub,
  onOpenHwAccel,
  onOpenVoiceStudio,
}) => {
  const isSidebar = variant === 'sidebar';
  const rowCls = (key: SettingsSubview) =>
    `w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors ${
      isSidebar && activeSubview === key
        ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
        : 'hover:bg-black/[0.025] dark:hover:bg-white/[0.035]'
    }`;
  const isDesktop = isDesktopApp();
  const isDark = resolveEffectiveTheme(settings.theme) === 'dark';
  const activePalette: AppColorPalette = settings.themePalette === 'plana' ? 'plana' : 'arona';
  const chatViewMode = settings.chatViewMode === 'novel' ? 'novel' : 'bubble';

  const [versionText, setVersionText] = useState('버전 확인 중');
  const [allowAllOrigins, setAllowAllOrigins] = useState<boolean>(loadMiniAppAllowAllOrigins);

  useEffect(() => {
    const syncPolicy = () => setAllowAllOrigins(loadMiniAppAllowAllOrigins());
    window.addEventListener('rona:miniapp-network-policy-changed', syncPolicy);
    return () => {
      window.removeEventListener('rona:miniapp-network-policy-changed', syncPolicy);
    };
  }, []);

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
    }
    return () => {
      alive = false;
    };
  }, [isDesktop]);

  return (
    <div data-testid="settings-screen" className={isSidebar ? 'h-full flex flex-col overflow-hidden' : 'h-full flex flex-col overflow-hidden'}>
      {/* Sticky Translucent Glass Header (omitted in split sidebar because outer shell owns full-width header) */}
      {!isSidebar && (
      <header className="sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div className="max-w-2xl md:max-w-none w-full mx-auto h-13 px-4 md:px-8 flex items-center justify-between gap-2">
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
          <span className="text-[12px] font-medium text-[var(--kora-text-muted)] tabular-nums shrink-0">
            {versionText}
          </span>
        </div>
      </header>
      )}

      {/* Clean Unified Submenu List (9 Top-Level Navigation Rows Only) */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className={isSidebar ? 'p-3' : 'max-w-2xl md:max-w-[960px] mx-auto px-4 md:px-8 pt-4 pb-[max(2.5rem,var(--safe-bottom))]'}>
          <nav
            aria-label="설정 메뉴"
            data-testid="settings-home-menu"
            className={
              isSidebar
                ? 'rounded-2xl space-y-1 overflow-hidden'
                : 'rona-glass-card rounded-2xl divide-y divide-[var(--kora-border)] overflow-hidden'
            }
          >
            {/* 1. AI 모델 설정 > */}
            <button
              type="button"
              data-settings-row="inference"
              onClick={() => onNavigateSubview('inference')}
              className={`${rowCls('inference')} ${isSidebar ? 'rounded-xl' : ''}`}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <Cpu className="w-4 h-4 text-sky-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-[var(--kora-text)] truncate">
                    AI 모델 설정
                  </p>
                  <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5">
                    {modelSummary || '모델을 선택해 주세요'}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
            </button>

            {/* 2. PC 연결 · 서버 > */}
            {onOpenServerHub && (
              <button
                type="button"
                data-settings-row="pc_connect"
                onClick={onOpenServerHub}
                className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <Server className="w-4 h-4 text-indigo-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-[var(--kora-text)] truncate">
                    {isDesktop ? '로컬 엔진 · 기기 연동' : 'PC 연결 · 서버'}
                  </p>
                  <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5">
                    {isDesktop
                      ? '이 PC 로컬 엔진 · 모바일 기기 동기화'
                      : settings.pcServerBaseUrl && settings.pcServerEnabled !== false
                        ? 'PC 서버 연결됨 · 동기화 관리'
                        : 'PC 서버 연결 · 기기 동기화'}
                  </p>
                </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
              </button>
            )}

            {/* 3. 기기 성능 · 하드웨어 가속 > */}
            {onOpenHwAccel && (
              <button
                type="button"
                data-settings-row="perf_accel"
                onClick={onOpenHwAccel}
                className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <Zap className="w-4 h-4 text-amber-400 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-medium text-[var(--kora-text)] truncate">
                      기기 성능 · 하드웨어 가속
                    </p>
                    <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5">
                      Hexagon NPU · 기기 가속 설정
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
              </button>
            )}

            {/* 4. 보이스 스튜디오 > */}
            <button
              type="button"
              data-settings-row="voice"
              onClick={() => {
                if (onOpenVoiceStudio) {
                  onOpenVoiceStudio();
                } else {
                  onNavigateSubview('voice');
                }
              }}
              className={`${rowCls('voice')} ${isSidebar ? 'rounded-xl' : ''}`}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <Mic className="w-4 h-4 text-pink-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-[var(--kora-text)] truncate">
                    보이스 스튜디오
                  </p>
                  <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5">
                    {voiceSummary ? `${voiceSummary} · 보이스 스튜디오에서 관리` : '보이스 스튜디오 열기'}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
            </button>

            {/* 5. 고급 설정 > */}
            <button
              type="button"
              data-settings-row="advanced"
              onClick={() => onNavigateSubview('advanced')}
              className={`${rowCls('advanced')} ${isSidebar ? 'rounded-xl' : ''}`}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <SlidersHorizontal className="w-4 h-4 text-[var(--kora-text-secondary)] shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-[var(--kora-text)] truncate">
                    고급 설정
                  </p>
                  <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5">
                    샘플링 · 반복 제어 · 세부 조정
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
            </button>

            {/* 6. 네트워크 · 권한 > */}
            <button
              type="button"
              data-settings-row="permissions"
              onClick={() => onNavigateSubview('permissions')}
              className={`${rowCls('permissions')} ${isSidebar ? 'rounded-xl' : ''}`}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <Shield className="w-4 h-4 text-emerald-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-[var(--kora-text)] truncate">
                    네트워크 · 권한
                  </p>
                  <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5">
                    {allowAllOrigins ? '전체 허용' : '허용 도메인 제한'} · 미니앱{' '}
                    {installedMiniAppCount}개
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
            </button>

            {/* 7. 테마 · 기본 설정 > */}
            <button
              type="button"
              data-settings-row="theme_general"
              onClick={() => onNavigateSubview('theme_general')}
              className={`${rowCls('theme_general')} ${isSidebar ? 'rounded-xl' : ''}`}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <Palette className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-[var(--kora-text)] truncate">
                    테마 · 기본 설정
                  </p>
                  <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5">
                    {activePalette === 'plana' ? '프라나 핑크' : '아로나 블루'} ·{' '}
                    {isDark ? '다크 모드' : '라이트 모드'}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
            </button>

            {/* 8. 채팅 출력 스타일 > */}
            <button
              type="button"
              data-settings-row="chat_style"
              onClick={() => onNavigateSubview('chat_style')}
              className={`${rowCls('chat_style')} ${isSidebar ? 'rounded-xl' : ''}`}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <Type className="w-4 h-4 text-violet-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-[var(--kora-text)] truncate">
                    채팅 출력 스타일
                  </p>
                  <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5">
                    대사 · 지문 색상 · {chatViewMode === 'novel' ? '소설 몰입 뷰' : '말풍선 뷰'}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
            </button>

            {/* 9. 데이터 · 백업 · 업데이트 > */}
            <button
              type="button"
              data-settings-row="data_backup"
              onClick={() => onNavigateSubview('data_backup')}
              className={`${rowCls('data_backup')} ${isSidebar ? 'rounded-xl' : ''}`}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <HardDrive className="w-4 h-4 text-teal-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-[var(--kora-text)] truncate">
                    데이터 · 백업 · 업데이트
                  </p>
                  <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5">
                    백업 · 복원 · 업데이트 · {versionText}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
            </button>
          </nav>
        </div>
      </div>
    </div>
  );
};
