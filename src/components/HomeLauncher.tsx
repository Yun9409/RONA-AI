import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  Clock,
  Grid2x2,
  MessageSquarePlus,
  Settings,
  Users,
  X,
} from 'lucide-react';
import type { KoraCartridge } from '../types/cartridge';
import type {
  AppTab,
  CharacterCard,
  ChatSession,
  EngineSettings,
  LocalModel,
} from '../types/studio';
import { getBuiltinCartridgeIconPath } from '../utils/cartridgeStore';
import { getWorkspaceBadgeMeta } from '../utils/workspaceBadgeMeta';
import type { ModelHubLaunchContext } from '../utils/modelHubAndComfy';
import {
  filterUserMiniAppPacks,
  getShortLauncherAppName,
  loadMiniAppLauncherState,
  MAX_HOME_PINNED_APPS,
  resolveHomePinnedPacks,
} from '../utils/miniAppLauncherStore';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { getAvatarImageStyle } from './CharacterAvatar';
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
  sessionsByChar?: Record<string, ChatSession[]>;
  latestChat?: LatestChatPreview | null;
  activePresetName?: string;
  presetCount?: number;
  isLaunching?: boolean;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onOpenApp: (app: AppTab, origin?: LaunchOrigin, accent?: string) => void;
  onSelectCharacterAndChat?: (charId: string, origin?: LaunchOrigin) => void;
  onSelectSessionAndChat?: (charId: string, sessionId: string, origin?: LaunchOrigin) => void;
  onStartNewChat?: (origin?: LaunchOrigin) => void;
  onOpenWorkshop?: (origin?: LaunchOrigin) => void;
  onLaunchCartridge: (pack: KoraCartridge, origin?: LaunchOrigin) => void;
  onEjectCartridge?: (id: string) => void;
  onMoveCartridge?: (id: string, direction: -1 | 1) => void;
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

function formatRecentTime(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts) || ts <= 10_000) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return '방금 전';
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}시간 전`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export const HomeLauncher: React.FC<HomeLauncherProps> = ({
  cartridges,
  characters = [],
  activeCharId = '',
  sessionsByChar = {},
  isLaunching = false,
  onOpenApp,
  onSelectCharacterAndChat,
  onSelectSessionAndChat,
  onStartNewChat,
  onLaunchCartridge,
}) => {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [launcherState, setLauncherState] = useState(() => loadMiniAppLauncherState());

  useOverlayBackHandler(historyOpen, () => setHistoryOpen(false));

  useEffect(() => {
    const syncLauncher = () => setLauncherState(loadMiniAppLauncherState());
    window.addEventListener('rona:launcher-layout-changed', syncLauncher);
    window.addEventListener('storage', syncLauncher);
    return () => {
      window.removeEventListener('rona:launcher-layout-changed', syncLauncher);
      window.removeEventListener('storage', syncLauncher);
    };
  }, []);

  const activeChar = useMemo(
    () => characters.find((c) => c.id === activeCharId) || characters[0] || null,
    [characters, activeCharId]
  );

  const installedUserApps = useMemo(() => filterUserMiniAppPacks(cartridges), [cartridges]);

  const pinnedApps = useMemo(
    () => resolveHomePinnedPacks(launcherState, installedUserApps, MAX_HOME_PINNED_APPS),
    [launcherState, installedUserApps]
  );

  const recentConversations = useMemo(() => {
    const charMap = new Map(characters.map((c) => [c.id, c]));
    const rows: Array<{
      charId: string;
      charName: string;
      charAvatar?: string;
      avatarPosition?: CharacterCard['avatarPosition'];
      sessionId: string;
      sessionName: string;
      snippet: string;
      updatedAt: string;
      sortMs: number;
      messageCount: number;
    }> = [];

    for (const [charId, list] of Object.entries(sessionsByChar)) {
      const char = charMap.get(charId);
      if (!char || !Array.isArray(list)) continue;
      for (const sess of list) {
        if (!sess) continue;
        const msgs = Array.isArray(sess.messages) ? sess.messages : [];
        const lastMsg = msgs[msgs.length - 1];
        const rawSnippet = (lastMsg?.content || char.firstMessage || '')
          .replace(/\s+/g, ' ')
          .trim();
        const ts = Date.parse(sess.updatedAt || '');
        rows.push({
          charId,
          charName: char.nickname?.trim() || char.name,
          charAvatar: char.avatar || undefined,
          avatarPosition: char.avatarPosition,
          sessionId: sess.id,
          sessionName: sess.name || '대화',
          snippet: rawSnippet ? rawSnippet.slice(0, 84) : '대화를 시작해 보세요',
          updatedAt: sess.updatedAt || '',
          sortMs: Number.isFinite(ts) ? ts : 0,
          messageCount: msgs.length,
        });
      }
    }

    rows.sort((a, b) => b.sortMs - a.sortMs);
    return rows.slice(0, 30);
  }, [characters, sessionsByChar]);

  const activeDisplayName = activeChar?.nickname?.trim() || activeChar?.name || '아로나';
  const activeInitial = activeDisplayName.slice(0, 1);

  return (
    <div
      data-testid="home-screen"
      data-launching={isLaunching ? 'true' : undefined}
      className="h-full w-full overflow-y-auto overflow-x-hidden flex flex-col"
    >
      <div className="min-h-full w-full flex flex-col pt-[max(1rem,var(--safe-top))] pb-[max(1.5rem,var(--safe-bottom))]">
        {/* 1. Top Right: Full-width Bar on Desktop so Clock Button sits at Top-Right Corner */}
        <div className="w-full max-w-md md:max-w-none mx-auto px-5 md:px-8 lg:px-10 flex items-center justify-end shrink-0">
          <button
            type="button"
            data-testid="home-history-btn"
            aria-label="최근 대화 기록"
            title="최근 대화 기록"
            onClick={() => setHistoryOpen(true)}
            className="touch-target w-11 h-11 min-w-[44px] min-h-[44px] rounded-full rona-glass-interactive flex items-center justify-center text-[var(--kora-text)]"
          >
            <Clock className="w-4.5 h-4.5" strokeWidth={1.85} />
          </button>
        </div>

        {/* Mobile 1-column balanced layout / Desktop 2-column wide layout */}
        <div
          data-testid="home-wide-layout"
          className="flex-1 min-h-0 w-full max-w-md md:max-w-[1180px] xl:max-w-[1260px] mx-auto px-5 md:px-8 lg:px-10 flex flex-col justify-between gap-4 py-1 md:grid md:grid-cols-[minmax(300px,400px)_minmax(0,1fr)] lg:grid-cols-[minmax(340px,440px)_minmax(0,1fr)] md:items-center md:gap-12 lg:gap-16 md:py-6"
        >
          {/* 2. Left Column: Enlarged Circular Character Profile — Tap to Start Chat */}
          <div
            data-testid="home-left-col"
            className="flex-1 md:flex-none flex flex-col items-center justify-center text-center py-1 md:py-6 shrink-0"
          >
            <button
              type="button"
              data-testid="home-hero-profile"
              aria-label={`${activeDisplayName} 프로필을 탭하여 대화 시작`}
              onClick={(e) => {
                const origin = getClickOrigin(e);
                if (activeChar && onSelectCharacterAndChat) {
                  onSelectCharacterAndChat(activeChar.id, origin);
                } else {
                  onOpenApp('chat', origin, '#38BDF8');
                }
              }}
              className="rona-hero-ring relative w-[clamp(224px,62vw,264px)] h-[clamp(224px,62vw,264px)] md:w-[clamp(260px,24vw,320px)] md:h-[clamp(260px,24vw,320px)] rounded-full p-[3px] focus:outline-none group shrink-0"
            >
              <div className="w-full h-full rounded-full overflow-hidden bg-[#0e1322] relative flex items-center justify-center transition-transform duration-200 group-active:scale-95">
                {activeChar?.avatar ? (
                  <img
                    src={activeChar.avatar}
                    alt={activeDisplayName}
                    style={getAvatarImageStyle(activeChar.avatarPosition)}
                    className="w-full h-full object-cover select-none"
                  />
                ) : (
                  <>
                    <div
                      className="absolute inset-0 opacity-30"
                      style={{
                        background:
                          'linear-gradient(135deg, var(--rona-emblem-from), var(--rona-emblem-to))',
                      }}
                    />
                    <span className="relative text-[56px] md:text-[64px] font-bold tracking-tight text-white drop-shadow">
                      {activeInitial}
                    </span>
                  </>
                )}
              </div>
            </button>

            <h1 className="mt-3.5 md:mt-5 text-[21px] md:text-[22px] font-bold tracking-tight text-[var(--kora-text)] max-w-[280px] truncate">
              {activeDisplayName}
            </h1>
            <p className="mt-1 text-[13px] text-[var(--kora-text-muted)]">
              프로필을 탭하여 대화 시작
            </p>
          </div>

          {/* 3 & 4. Right Column: Pinned Apps Grid + 3 Balanced Glass Menu Cards */}
          <div data-testid="home-right-col" className="space-y-4 md:space-y-6 shrink-0">
            {pinnedApps.length > 0 && (
              <div
                data-testid="home-pinned-apps"
                aria-label="고정된 미니앱"
                className="w-full flex items-start flex-nowrap justify-evenly gap-1 md:flex-wrap md:items-center md:justify-evenly md:gap-4 lg:gap-6 md:px-6 md:py-5 md:rounded-2xl md:border md:border-[var(--kora-border)] md:bg-[var(--kora-surface-1)]/60"
              >
                {pinnedApps.map((pack) => {
                  const badge = getWorkspaceBadgeMeta(pack.kind, pack.accent);
                  const dedicatedIconSrc = getBuiltinCartridgeIconPath(pack);
                  const useDedicatedIcon =
                    Boolean(dedicatedIconSrc) &&
                    (!pack.iconDataUrl || pack.iconDataUrl === dedicatedIconSrc);
                  const shortLabel = getShortLauncherAppName(pack);

                  return (
                    <button
                      key={pack.id}
                      type="button"
                      data-testid={`home-pinned-${pack.id}`}
                      onClick={(e) => onLaunchCartridge(pack, getClickOrigin(e))}
                      className="flex flex-col items-center gap-1.5 group w-[48px] min-[390px]:w-[52px] sm:w-[56px] md:w-[88px] lg:w-[96px] shrink-0 focus:outline-none"
                    >
                      {useDedicatedIcon && dedicatedIconSrc ? (
                        <WorkspaceBrandIcon
                          src={dedicatedIconSrc}
                          variant={
                            pack.kind === 'builtin_sd_studio' || pack.id === 'pack-sd-studio'
                              ? 'lana'
                              : 'risu'
                          }
                          size="featured"
                          alt={shortLabel}
                          className="transition-transform duration-150 group-active:scale-95"
                        />
                      ) : (
                        <WorkspaceOutlineIcon
                          accent={badge.bg}
                          size="featured"
                          icon={pack.icon}
                          customImageSrc={pack.iconDataUrl}
                          className="transition-transform duration-150 group-active:scale-95"
                        />
                      )}
                      <span className="text-[12px] font-medium text-[var(--kora-text-secondary)] group-hover:text-[var(--kora-text)] truncate w-full text-center leading-tight">
                        {shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* 3 Balanced Single-Row Glass Navigation Bars */}
            <nav aria-label="홈 메뉴" className="space-y-2.5 md:space-y-3">
              <button
                type="button"
                data-testid="home-nav-personas"
                onClick={(e) => onOpenApp('personas', getClickOrigin(e), '#38BDF8')}
                className="w-full h-14 rona-glass-interactive rounded-2xl px-4.5 flex items-center justify-between text-left"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-sky-400/15 text-sky-400 dark:text-sky-300 flex items-center justify-center shrink-0">
                    <Users className="w-4 h-4" strokeWidth={2} />
                  </div>
                  <span className="text-[15px] font-medium text-[var(--kora-text)] truncate">
                    페르소나
                  </span>
                </div>
                <ChevronRight className="w-4.5 h-4.5 text-[var(--kora-text-muted)] shrink-0" />
              </button>

              <button
                type="button"
                data-testid="home-nav-apps"
                onClick={(e) => onOpenApp('apps', getClickOrigin(e), '#10B981')}
                className="w-full h-14 rona-glass-interactive rounded-2xl px-4.5 flex items-center justify-between text-left"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-emerald-400/15 text-emerald-500 dark:text-emerald-300 flex items-center justify-center shrink-0">
                    <Grid2x2 className="w-4 h-4" strokeWidth={2} />
                  </div>
                  <span className="text-[15px] font-medium text-[var(--kora-text)] truncate">
                    미니앱
                  </span>
                </div>
                <ChevronRight className="w-4.5 h-4.5 text-[var(--kora-text-muted)] shrink-0" />
              </button>

              <button
                type="button"
                data-testid="home-nav-settings"
                onClick={(e) => onOpenApp('settings', getClickOrigin(e), '#94A3B8')}
                className="w-full h-14 rona-glass-interactive rounded-2xl px-4.5 flex items-center justify-between text-left"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-black/[0.06] dark:bg-white/10 text-[var(--kora-text-secondary)] flex items-center justify-center shrink-0">
                    <Settings className="w-4 h-4" strokeWidth={2} />
                  </div>
                  <span className="text-[15px] font-medium text-[var(--kora-text)] truncate">
                    설정
                  </span>
                </div>
                <ChevronRight className="w-4.5 h-4.5 text-[var(--kora-text-muted)] shrink-0" />
              </button>
            </nav>
          </div>
        </div>
      </div>

      {/* Recent Chat History Glass Modal */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setHistoryOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="최근 대화 기록"
            className="w-full sm:max-w-md max-h-[78dvh] rounded-t-3xl sm:rounded-3xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] backdrop-blur-md shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 border-b border-[var(--kora-border)] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Clock className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                <h2 className="text-[15px] font-semibold text-[var(--kora-text)] truncate">
                  최근 대화 기록
                </h2>
                <span className="text-[12px] text-[var(--kora-text-muted)] tabular-nums shrink-0">
                  {recentConversations.length}건
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {onStartNewChat && (
                  <button
                    type="button"
                    onClick={(e) => {
                      setHistoryOpen(false);
                      onStartNewChat(getClickOrigin(e));
                    }}
                    className="h-8 px-2.5 rounded-lg bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <MessageSquarePlus className="w-3.5 h-3.5" />
                    <span>새 대화</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setHistoryOpen(false)}
                  aria-label="닫기"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--kora-text-muted)] hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[var(--kora-border)] pb-[max(0.75rem,var(--safe-bottom))]">
              {recentConversations.length === 0 ? (
                <div className="p-8 text-center text-xs text-[var(--kora-text-muted)]">
                  저장된 최근 대화가 없습니다.
                </div>
              ) : (
                recentConversations.map((row) => {
                  const timeLabel = formatRecentTime(row.updatedAt);
                  return (
                    <button
                      key={`${row.charId}:${row.sessionId}`}
                      type="button"
                      onClick={(e) => {
                        const origin = getClickOrigin(e);
                        setHistoryOpen(false);
                        if (onSelectSessionAndChat) {
                          onSelectSessionAndChat(row.charId, row.sessionId, origin);
                        } else if (onSelectCharacterAndChat) {
                          onSelectCharacterAndChat(row.charId, origin);
                        } else {
                          onOpenApp('chat', origin, '#38BDF8');
                        }
                      }}
                      className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors"
                    >
                      <div className="w-10 h-10 rounded-full overflow-hidden border border-[var(--kora-border)] bg-[var(--kora-accent-soft)] flex items-center justify-center shrink-0">
                        {row.charAvatar ? (
                          <img
                            src={row.charAvatar}
                            alt={row.charName}
                            style={getAvatarImageStyle(row.avatarPosition)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-xs font-bold text-[var(--kora-accent-text)]">
                            {row.charName.slice(0, 1)}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13.5px] font-semibold text-[var(--kora-text)] truncate">
                            {row.charName}
                          </span>
                          {timeLabel && (
                            <span className="text-[12px] text-[var(--kora-text-muted)] shrink-0 tabular-nums">
                              {timeLabel}
                            </span>
                          )}
                        </div>
                        <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5">
                          {row.snippet}
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
