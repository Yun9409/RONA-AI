import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  MessageCircle,
  MessageSquarePlus,
  Plus,
  SlidersHorizontal,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import type { KoraCartridge } from '../types/cartridge';
import type { AppTab, CharacterCard, EngineSettings, LocalModel } from '../types/studio';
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
  characters?: CharacterCard[];
  activeCharId?: string;
  latestChat?: LatestChatPreview | null;
  activePresetName?: string;
  presetCount?: number;
  isLaunching?: boolean;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenApp: (app: AppTab, origin?: LaunchOrigin, accent?: string) => void;
  onSelectCharacterAndChat?: (charId: string, origin?: LaunchOrigin) => void;
  onStartNewChat?: (origin?: LaunchOrigin) => void;
  onOpenWorkshop?: (origin?: LaunchOrigin) => void;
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
  characters = [],
  activeCharId = '',
  latestChat,
  isLaunching = false,
  onOpenApp,
  onSelectCharacterAndChat,
  onStartNewChat,
  onOpenWorkshop,
  onLaunchCartridge,
  onEjectCartridge,
  onMoveCartridge,
  onOpenVault,
}) => {
  const compact = Boolean(settings.compactAppIcons);
  const [editMode, setEditMode] = useState(false);
  const [installedIds, setInstalledIds] = useState<Set<string>>(
    () => new Set(getInstalledRonaModules().map((m) => m.moduleId))
  );

  useEffect(() => {
    return subscribeRonaModules((mods) => {
      setInstalledIds(new Set(mods.map((m) => m.moduleId)));
    });
  }, []);

  // Exclude builtin_chat (already in bottom dock) and server/device-sync (moved to Settings)
  const installedApps = useMemo(
    () =>
      cartridges.filter(
        (c) =>
          c.mounted &&
          c.kind !== 'builtin_chat' &&
          c.id !== 'pack-server-hub' &&
          c.ronaModuleId !== 'rona-mod-device-sync'
      ),
    [cartridges]
  );

  useEffect(() => {
    if (installedApps.length === 0 && editMode) {
      setEditMode(false);
    }
  }, [installedApps.length, editMode]);

  const activeChar = useMemo(
    () => characters.find((c) => c.id === activeCharId) || characters[0] || null,
    [characters, activeCharId]
  );

  return (
    <div
      className="h-full overflow-y-auto overflow-x-hidden overscroll-contain"
      data-launching={isLaunching ? 'true' : undefined}
    >
      <div className="max-w-3xl mx-auto px-4 pt-3.5 pb-10 space-y-5">
        {/* 1. Primary Hero Card: Recent Conversation Continue + New Chat */}
        <section
          aria-label="최근 대화"
          className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-3.5 space-y-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-full overflow-hidden bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] flex items-center justify-center shrink-0 border border-[var(--kora-border)]">
              {latestChat?.charAvatar || activeChar?.avatar ? (
                <img
                  src={latestChat?.charAvatar || activeChar?.avatar}
                  alt={latestChat?.charName || activeChar?.name || '캐릭터'}
                  className="w-full h-full object-cover"
                />
              ) : (
                <User className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <p className="text-[15px] font-bold text-[var(--kora-text)] truncate">
                  {latestChat?.charName || activeChar?.name || '대화 시작하기'}
                </p>
                {latestChat?.sessionName && (
                  <span className="px-1.5 py-0.5 rounded-md bg-[var(--kora-surface-2)] text-[10px] font-medium text-[var(--kora-text-muted)] truncate max-w-[110px]">
                    {latestChat.sessionName}
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--kora-text-muted)] truncate mt-0.5">
                {latestChat?.snippet || activeChar?.subtitle || '대화를 이어가거나 새 대화를 시작해 보세요.'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="home-continue-chat"
              onClick={(e) => onOpenApp('chat', getClickOrigin(e), '#0284C7')}
              className="h-9 px-3 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-opacity hover:opacity-95"
            >
              <MessageCircle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">최근 대화 이어하기</span>
            </button>
            <button
              type="button"
              data-testid="home-new-chat"
              onClick={(e) => {
                const origin = getClickOrigin(e);
                if (onStartNewChat) {
                  onStartNewChat(origin);
                } else {
                  onOpenApp('chat', origin, '#0284C7');
                }
              }}
              className="h-9 px-3 rounded-lg border border-[var(--kora-border-strong)] bg-[var(--kora-surface-2)] text-[var(--kora-text)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors hover:border-[var(--kora-accent)]"
            >
              <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">새 대화</span>
            </button>
          </div>
        </section>

        {/* 2. Character Shortcuts Strip */}
        <section aria-label="캐릭터 바로가기" className="space-y-2.5">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="text-[14px] font-bold text-[var(--kora-text)]">캐릭터 바로가기</h2>
            <button
              type="button"
              onClick={(e) => {
                const origin = getClickOrigin(e);
                if (onOpenWorkshop) {
                  onOpenWorkshop(origin);
                } else {
                  onOpenApp('workshop', origin, '#0284C7');
                }
              }}
              className="h-8 px-2.5 rounded-lg text-xs font-medium text-[var(--kora-accent-text)] hover:bg-[var(--kora-accent-soft)] inline-flex items-center gap-1 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>새 캐릭터</span>
            </button>
          </div>

          <div className="no-scrollbar flex items-start gap-3 overflow-x-auto pb-1 -mx-1 px-1">
            {characters.map((char) => {
              const isCurrent = char.id === activeChar?.id;
              return (
                <button
                  key={char.id}
                  type="button"
                  data-testid={`home-char-${char.id}`}
                  onClick={(e) => {
                    const origin = getClickOrigin(e);
                    if (onSelectCharacterAndChat) {
                      onSelectCharacterAndChat(char.id, origin);
                    } else {
                      onOpenApp('chat', origin, '#0284C7');
                    }
                  }}
                  className="flex flex-col items-center gap-1.5 w-[64px] shrink-0 group"
                >
                  <div
                    className={`w-13 h-13 rounded-full overflow-hidden flex items-center justify-center border-2 transition-colors ${
                      isCurrent
                        ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]'
                        : 'border-[var(--kora-border)] bg-[var(--kora-surface-1)] group-hover:border-[var(--kora-border-strong)]'
                    }`}
                  >
                    {char.avatar ? (
                      <img
                        src={char.avatar}
                        alt={char.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-sm font-bold text-[var(--kora-text-secondary)]">
                        {char.name.slice(0, 1)}
                      </span>
                    )}
                  </div>
                  <span
                    className={`text-[11.5px] leading-tight truncate w-full text-center ${
                      isCurrent
                        ? 'font-semibold text-[var(--kora-accent-text)]'
                        : 'font-medium text-[var(--kora-text-secondary)]'
                    }`}
                  >
                    {char.name}
                  </span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={(e) => {
                const origin = getClickOrigin(e);
                if (onOpenWorkshop) {
                  onOpenWorkshop(origin);
                } else {
                  onOpenApp('workshop', origin, '#0284C7');
                }
              }}
              className="flex flex-col items-center gap-1.5 w-[64px] shrink-0"
              aria-label="새 캐릭터 만들기"
            >
              <div className="w-13 h-13 rounded-full border border-dashed border-[var(--kora-border-strong)] bg-[var(--kora-surface-1)] flex items-center justify-center text-[var(--kora-text-muted)] hover:border-[var(--kora-accent)] hover:text-[var(--kora-accent-text)] transition-colors">
                <Plus className="w-5 h-5" />
              </div>
              <span className="text-[11.5px] leading-tight font-medium text-[var(--kora-text-muted)] truncate w-full text-center">
                만들기
              </span>
            </button>
          </div>
        </section>

        {/* 3. Installed Mini-Apps Grid (Server & Hardware Accel moved to Settings) */}
        <section aria-label="내 앱" className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-[14px] font-bold text-[var(--kora-text)] truncate">내 앱</h2>
              <span className="px-1.5 py-0.5 rounded-full bg-[var(--kora-surface-2)] text-[var(--kora-text-muted)] text-[11px] font-semibold tabular-nums shrink-0">
                {installedApps.length}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {installedApps.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEditMode((v) => !v)}
                  className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                    editMode
                      ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                      : 'border border-[var(--kora-border)] bg-[var(--kora-surface-1)] text-[var(--kora-text-secondary)]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{editMode ? '완료' : '편집'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenVault}
                className="h-8 px-2.5 rounded-lg bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-xs font-semibold inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>앱 추가</span>
              </button>
            </div>
          </div>

          {installedApps.length === 0 ? (
            <div className="rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-5 text-center space-y-2">
              <p className="text-xs text-[var(--kora-text-muted)]">
                설치된 미니앱이 없습니다. 스토어에서 보이스 스튜디오, 공방, 프리셋 등을 추가해 보세요.
              </p>
              <button
                type="button"
                onClick={onOpenVault}
                className="h-9 px-3.5 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>스토어 열기</span>
              </button>
            </div>
          ) : (
            <div
              className={
                compact
                  ? 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2'
                  : 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5'
              }
            >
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
                    className="kora-home-tile rounded-xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] hover:border-[var(--kora-border-strong)] transition-colors flex flex-col overflow-hidden"
                  >
                    <button
                      type="button"
                      disabled={editMode}
                      onClick={(e) => onLaunchCartridge(pack, getClickOrigin(e))}
                      className={`relative flex-1 flex flex-col ${
                        compact
                          ? 'p-2.5 gap-1.5 items-center text-center'
                          : 'p-3 gap-2.5 items-start text-left'
                      } disabled:cursor-default`}
                    >
                      {isInstalledModule && (
                        <span
                          aria-label="설치됨"
                          className="absolute top-2 right-2 w-4 h-4 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center"
                        >
                          <Check className="w-2.5 h-2.5" strokeWidth={2.5} />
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
                        <p className="text-[13px] font-semibold text-[var(--kora-text)] truncate">
                          {pack.name}
                        </p>
                        {!compact && (
                          <p className="text-[11px] text-[var(--kora-text-muted)] truncate mt-0.5">
                            {pack.subtitle}
                          </p>
                        )}
                      </div>
                    </button>

                    {editMode && (
                      <div className="px-2 py-1.5 border-t border-[var(--kora-border)] flex items-center justify-between gap-1 bg-[var(--kora-surface-2)]/50">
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
          )}
        </section>
      </div>
    </div>
  );
};
