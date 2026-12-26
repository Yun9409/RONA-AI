import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  MessageCircle,
  Plus,
  Server,
  SlidersHorizontal,
  User,
  X,
  Zap,
} from 'lucide-react';
import type { KoraCartridge } from '../types/cartridge';
import type { AppTab, EngineSettings, LocalModel } from '../types/studio';
import { isDesktopApp } from '../utils/nativeBridge';
import {
  getHwAccelModuleState,
  subscribeHwAccelModule,
  type HwAccelModuleState,
} from '../utils/hwAccelModuleStore';
import { getInstalledRonaModules, subscribeRonaModules } from '../sdk/ronaExtensionStore';
import { getWorkspaceBadgeMeta } from '../utils/workspaceBadgeMeta';
import { getBuiltinCartridgeIconPath } from '../utils/cartridgeStore';
import type { ModelHubLaunchContext } from '../utils/modelHubAndComfy';
import { WorkspaceBrandIcon, WorkspaceOutlineIcon } from './CartridgeIcon';

export interface LaunchOrigin {
  x: number;
  y: number;
}

export interface LatestChatPreview {
  charName: string;
  charAvatar?: string;
  snippet: string;
  sessionName?: string;
}

interface HomeLauncherProps {
  models: LocalModel[];
  settings: EngineSettings;
  cartridges: KoraCartridge[];
  latestChat?: LatestChatPreview | null;
  activePresetName?: string;
  presetCount?: number;
  isLaunching?: boolean;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenApp: (app: AppTab, origin?: LaunchOrigin, accent?: string) => void;
  onLaunchCartridge: (pack: KoraCartridge, origin?: LaunchOrigin) => void;
  onEjectCartridge: (id: string) => void;
  onMoveCartridge: (id: string, direction: -1 | 1) => void;
  onOpenVault: () => void;
  onOpenModelHub?: (ctx?: ModelHubLaunchContext, origin?: LaunchOrigin) => void;
}

function getClickOrigin(e: React.MouseEvent<HTMLElement>): LaunchOrigin {
  if (e.clientX > 0 || e.clientY > 0) {
    return { x: e.clientX, y: e.clientY };
  }
  const rect = e.currentTarget.getBoundingClientRect();
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

export const HomeLauncher: React.FC<HomeLauncherProps> = ({
  settings,
  cartridges,
  latestChat,
  isLaunching = false,
  onOpenApp,
  onLaunchCartridge,
  onEjectCartridge,
  onMoveCartridge,
  onOpenVault,
}) => {
  const isDesktop = isDesktopApp();
  const compact = Boolean(settings.compactAppIcons);
  const [editMode, setEditMode] = useState(false);
  const [hwAccelMod, setHwAccelMod] = useState<HwAccelModuleState>(() => getHwAccelModuleState());
  const [installedIds, setInstalledIds] = useState<Set<string>>(
    () => new Set(getInstalledRonaModules().map((m) => m.moduleId))
  );

  useEffect(() => {
    const unsubHw = subscribeHwAccelModule(setHwAccelMod);
    const unsubMod = subscribeRonaModules((mods) => {
      setInstalledIds(new Set(mods.map((m) => m.moduleId)));
    });
    return () => {
      unsubHw();
      unsubMod();
    };
  }, []);

  const installedApps = useMemo(
    () => cartridges.filter((c) => c.mounted && c.kind !== 'builtin_chat'),
    [cartridges]
  );

  useEffect(() => {
    if (installedApps.length === 0 && editMode) {
      setEditMode(false);
    }
  }, [installedApps.length, editMode]);

  const showHwAccelTile = !isDesktop && hwAccelMod.installed;

  return (
    <div
      className="h-full overflow-y-auto overflow-x-hidden overscroll-contain"
      data-launching={isLaunching ? 'true' : undefined}
    >
      <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-4 pb-10 space-y-6">
        {/* Top Continue Recent Conversation Card */}
        <section aria-label="최근 대화">
          <button
            type="button"
            data-testid="home-continue-chat"
            onClick={(e) => onOpenApp('chat', getClickOrigin(e), '#0284C7')}
            className="w-full rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] hover:border-[var(--kora-accent)] p-4 flex items-center justify-between gap-3.5 text-left transition-colors"
          >
            <div className="flex items-center gap-3.5 min-w-0 flex-1">
              <div className="w-12 h-12 rounded-2xl overflow-hidden bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] flex items-center justify-center shrink-0 border border-[var(--kora-border)]">
                {latestChat?.charAvatar ? (
                  <img
                    src={latestChat.charAvatar}
                    alt={latestChat.charName}
                    className="w-full h-full object-cover"
                  />
                ) : latestChat ? (
                  <User className="w-5 h-5" />
                ) : (
                  <MessageCircle className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold text-[var(--kora-accent-text)]">
                  최근 대화 바로 이어하기
                </p>
                <p className="text-[15px] font-bold text-[var(--kora-text)] truncate mt-0.5">
                  {latestChat?.charName || '새 대화 시작'}
                </p>
                <p className="text-xs text-[var(--kora-text-muted)] truncate mt-0.5">
                  {latestChat?.snippet || '탭해서 바로 1:1 대화를 이어가세요'}
                </p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
          </button>
        </section>

        {/* Installed Mini-Apps Grid */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-[16px] font-bold text-[var(--kora-text)] truncate">내 앱</h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 text-[11px] font-semibold shrink-0">
                <Check className="w-3 h-3" strokeWidth={2.5} />
                <span>{installedApps.length + 1 + (showHwAccelTile ? 1 : 0)}</span>
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {installedApps.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEditMode((v) => !v)}
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                    editMode
                      ? 'bg-[var(--kora-accent)] text-white'
                      : 'bg-[var(--kora-surface-1)] border border-[var(--kora-border)] text-[var(--kora-text-secondary)]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{editMode ? '완료' : '편집'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenVault}
                className="min-h-[38px] px-3 rounded-xl bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-xs font-semibold inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>앱 추가</span>
              </button>
            </div>
          </div>

          <div
            className={
              compact
                ? 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5'
                : 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3'
            }
          >
            {/* Built-in Server & Device Sync Launcher */}
            <div
              data-testid="home-tile-server-hub"
              className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] hover:border-[var(--kora-border-strong)] transition-colors flex flex-col"
            >
              <button
                type="button"
                onClick={(e) => onOpenApp('server_hub', getClickOrigin(e), '#0284C7')}
                className={`flex-1 flex flex-col items-center text-center ${
                  compact ? 'p-3 gap-2' : 'p-4 gap-3 items-start text-left'
                }`}
              >
                <WorkspaceOutlineIcon accent="#0284C7" size={compact ? 'nav' : 'tile'}>
                  <Server className={compact ? 'w-4 h-4' : 'w-5 h-5'} strokeWidth={1.85} />
                </WorkspaceOutlineIcon>
                <div className="min-w-0 w-full">
                  <p className="text-[13.5px] font-semibold text-[var(--kora-text)] truncate">
                    서버 · 기기 연동
                  </p>
                  {!compact && (
                    <p className="text-[11.5px] text-[var(--kora-text-muted)] truncate mt-0.5">
                      기기 연결 · 동기화
                    </p>
                  )}
                </div>
              </button>
            </div>

            {showHwAccelTile && (
              <div
                data-testid="home-tile-hw-accel"
                className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] hover:border-[var(--kora-border-strong)] transition-colors flex flex-col"
              >
                <button
                  type="button"
                  onClick={(e) => onOpenApp('hw_accel', getClickOrigin(e), '#3B9EFF')}
                  className={`flex-1 flex flex-col items-center text-center ${
                    compact ? 'p-3 gap-2' : 'p-4 gap-3 items-start text-left'
                  }`}
                >
                  <WorkspaceOutlineIcon accent="#3B9EFF" size={compact ? 'nav' : 'tile'}>
                    <Zap className={compact ? 'w-4 h-4' : 'w-5 h-5'} strokeWidth={1.85} />
                  </WorkspaceOutlineIcon>
                  <div className="min-w-0 w-full">
                    <p className="text-[13.5px] font-semibold text-[var(--kora-text)] truncate">
                      하드웨어 가속
                    </p>
                    {!compact && (
                      <p className="text-[11.5px] text-[var(--kora-text-muted)] truncate mt-0.5">
                        NPU 가속 설정
                      </p>
                    )}
                  </div>
                </button>
              </div>
            )}

            {installedApps.map((pack, idx) => {
              const badge = getWorkspaceBadgeMeta(pack.kind, pack.accent);
              const dedicatedIconSrc = getBuiltinCartridgeIconPath(pack);
              const useDedicatedIcon =
                Boolean(dedicatedIconSrc) &&
                (!pack.iconDataUrl || pack.iconDataUrl === dedicatedIconSrc);
              const isInstalledModule = Boolean(pack.ronaModuleId && installedIds.has(pack.ronaModuleId));

              return (
                <div
                  key={pack.id}
                  data-testid={`home-tile-${pack.id}`}
                  className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] hover:border-[var(--kora-border-strong)] transition-colors flex flex-col overflow-hidden"
                >
                  <button
                    type="button"
                    disabled={editMode}
                    onClick={(e) => onLaunchCartridge(pack, getClickOrigin(e))}
                    className={`relative flex-1 flex flex-col ${
                      compact
                        ? 'p-3 gap-2 items-center text-center'
                        : 'p-4 gap-3 items-start text-left'
                    } disabled:cursor-default`}
                  >
                    {isInstalledModule && (
                      <span
                        aria-label="설치됨"
                        className="absolute top-2.5 right-2.5 w-5 h-5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center"
                      >
                        <Check className="w-3 h-3" strokeWidth={2.5} />
                      </span>
                    )}
                    {useDedicatedIcon && dedicatedIconSrc ? (
                      <WorkspaceBrandIcon
                        src={dedicatedIconSrc}
                        variant={
                          pack.kind === 'builtin_sd_studio' || pack.id === 'pack-sd-studio'
                            ? 'lana'
                            : 'risu'
                        }
                        size={compact ? 'nav' : 'tile'}
                      />
                    ) : (
                      <WorkspaceOutlineIcon
                        accent={badge.bg}
                        size={compact ? 'nav' : 'tile'}
                        icon={pack.icon}
                        customImageSrc={pack.iconDataUrl}
                      />
                    )}
                    <div className="min-w-0 w-full">
                      <p className="text-[13.5px] font-semibold text-[var(--kora-text)] truncate">
                        {pack.name}
                      </p>
                      {!compact && (
                        <p className="text-[11.5px] text-[var(--kora-text-muted)] truncate mt-0.5">
                          {pack.subtitle}
                        </p>
                      )}
                    </div>
                  </button>

                  {editMode && (
                    <div className="px-2.5 py-2 border-t border-[var(--kora-border)] flex items-center justify-between gap-1 bg-[var(--kora-surface-2)]/50">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onMoveCartridge(pack.id, -1)}
                          aria-label="앞으로 이동"
                          className="w-7 h-7 rounded-lg bg-[var(--kora-surface-1)] border border-[var(--kora-border)] flex items-center justify-center text-[var(--kora-text-secondary)] disabled:opacity-30"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === installedApps.length - 1}
                          onClick={() => onMoveCartridge(pack.id, 1)}
                          aria-label="뒤로 이동"
                          className="w-7 h-7 rounded-lg bg-[var(--kora-surface-1)] border border-[var(--kora-border)] flex items-center justify-center text-[var(--kora-text-secondary)] disabled:opacity-30"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => onEjectCartridge(pack.id)}
                        aria-label={`${pack.name} 홈에서 제거`}
                        className="h-7 px-2 rounded-lg bg-rose-500/12 text-rose-600 dark:text-rose-400 text-[11px] font-semibold inline-flex items-center gap-0.5"
                      >
                        <X className="w-3 h-3" />
                        <span>제거</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
