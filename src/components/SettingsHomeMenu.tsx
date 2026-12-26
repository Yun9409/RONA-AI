import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Brain,
  Check,
  ChevronRight,
  Cpu,
  Database,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Info,
  Layers,
  Loader2,
  MessageSquare,
  Palette,
  Search,
  Server,
  Sliders,
  Sparkles,
  Square,
  Users,
  X,
  Zap,
} from 'lucide-react';

export type SettingsDetailPage =
  | 'ai_api'
  | 'local_engine'
  | 'sampling_template'
  | 'aux_routing'
  | 'stream_diag'
  | 'image'
  | 'memory_rag'
  | 'appearance'
  | 'chat_display'
  | 'persona_colors'
  | 'data_backup'
  | 'updates';

export interface SettingsCategoryItem {
  id: SettingsDetailPage | 'server_hub' | 'hw_accel';
  title: string;
  summary: string;
  badge?: string;
  keywords: string[];
  icon: React.ComponentType<{ className?: string }>;
}

export interface SettingsCategoryGroup {
  id: string;
  label: string;
  items: SettingsCategoryItem[];
}

export interface SettingsStatusHeroProps {
  activeEngineTab: 'api' | 'server' | 'local' | 'aicore';
  isRemoteApiReady?: boolean;
  isDesktop: boolean;
  isNative: boolean;
  isAnyLocalLoadedInRam: boolean;
  activeHeadline: string;
  ramBadgeText?: string;
  aiCoreBadge?: { label: string; tone: 'ok' | 'info' | 'warn' } | null;
  localModelHint: string;
  hasLocalModel: boolean;
  switchingRuntime: 'api' | 'server' | 'local' | 'aicore' | null;
  unloadingRam: boolean;
  runtimeSwitchStatus: string | null;
  runtimeSwitchNotice: string | null;
  runtimeSwitchError: string | null;
  enginePulseRef: React.RefObject<HTMLSpanElement | null>;
  onDismissNotice: () => void;
  onDismissError: () => void;
  onActivateApi: () => void;
  onActivateServer: () => void;
  onActivateLocal: () => void;
  onActivateAiCore: () => void;
  onUnloadLocalRam: () => void;
  onOpenModelHub?: () => void;
  onOpenQuickModelRouting?: () => void;
}

interface SettingsHomeMenuProps {
  title: string;
  subtitle: string;
  versionBadge?: string;
  hero: SettingsStatusHeroProps;
  groups: SettingsCategoryGroup[];
  onSelectItem: (id: SettingsDetailPage | 'server_hub' | 'hw_accel') => void;
}

export const SettingsHomeMenu: React.FC<SettingsHomeMenuProps> = ({
  title,
  subtitle,
  versionBadge,
  hero,
  groups,
  onSelectItem,
}) => {
  const [query, setQuery] = useState('');

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return groups;
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            item.summary.toLowerCase().includes(q) ||
            item.keywords.some((kw) => kw.toLowerCase().includes(q))
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [groups, query]);

  const activeEngineLabel =
    hero.activeEngineTab === 'local'
      ? '이 기기 엔진 활성'
      : hero.activeEngineTab === 'server'
        ? 'PC 서버 활성'
        : hero.activeEngineTab === 'aicore'
          ? 'AI Core 활성'
          : hero.isRemoteApiReady === false
            ? '외부 API 미설정'
            : '외부 API 활성';

  return (
    <div className="space-y-5">
      {/* Compact Store-App Header */}
      <header className="flex items-end justify-between gap-3 px-1">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--kora-text)]">
            {title}
          </h1>
          <p className="text-xs text-[var(--kora-text-muted)] mt-0.5 truncate">{subtitle}</p>
        </div>
        {versionBadge && (
          <span className="px-2.5 py-1 rounded-lg text-[11px] font-mono tabular-nums bg-[var(--kora-surface-1)] border border-[var(--kora-border)] text-[var(--kora-text-secondary)] shrink-0">
            {versionBadge}
          </span>
        )}
      </header>

      {/* Compact Top Status & 1-Tap Runtime Switcher Card */}
      <section className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-medium bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]">
                <span
                  ref={hero.enginePulseRef}
                  className="w-1.5 h-1.5 rounded-full bg-current shrink-0"
                />
                {activeEngineLabel}
              </span>
              {hero.ramBadgeText && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)]">
                  {hero.ramBadgeText}
                </span>
              )}
              {hero.aiCoreBadge && (
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium ${
                    hero.aiCoreBadge.tone === 'ok'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : hero.aiCoreBadge.tone === 'info'
                        ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                        : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                  }`}
                >
                  {hero.aiCoreBadge.label}
                </span>
              )}
            </div>
            <p className="text-sm font-semibold text-[var(--kora-text)] truncate">
              {hero.activeHeadline}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {hero.onOpenQuickModelRouting && (
              <button
                type="button"
                onClick={hero.onOpenQuickModelRouting}
                className="kora-press min-h-[38px] px-3 rounded-xl text-xs font-semibold bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] hover:opacity-90 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-opacity"
              >
                <Sliders className="w-3.5 h-3.5 shrink-0" />
                <span>모델 · 기능 빠른 전환</span>
              </button>
            )}
            {hero.isNative && hero.isAnyLocalLoadedInRam && (
              <button
                type="button"
                disabled={hero.unloadingRam || Boolean(hero.switchingRuntime)}
                onClick={hero.onUnloadLocalRam}
                className="h-8 px-2.5 rounded-lg text-[11px] font-medium border border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-300 hover:bg-rose-500/15 inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
              >
                <Square className="w-3 h-3 shrink-0" />
                {hero.unloadingRam ? '해제 중' : 'RAM 해제'}
              </button>
            )}
          </div>
        </div>

        {/* 1-Tap Segmented Runtime Switcher */}
        <div
          className={`grid ${hero.isDesktop ? 'grid-cols-3' : 'grid-cols-4'} gap-1 p-1 rounded-xl bg-[var(--kora-surface-2)] border border-[var(--kora-border)]`}
        >
          <button
            type="button"
            disabled={Boolean(hero.switchingRuntime)}
            onClick={hero.onActivateApi}
            className={`h-9 px-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-60 ${
              hero.activeEngineTab === 'api'
                ? 'bg-[var(--kora-bg)] text-[var(--kora-text)] font-semibold shadow-xs border border-[var(--kora-border)]'
                : 'text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
            }`}
          >
            {hero.switchingRuntime === 'api' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Globe className="w-3.5 h-3.5 shrink-0 hidden sm:block" />
            )}
            <span className="truncate">외부 API</span>
          </button>

          <button
            type="button"
            disabled={Boolean(hero.switchingRuntime)}
            onClick={hero.onActivateServer}
            className={`h-9 px-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-60 ${
              hero.activeEngineTab === 'server'
                ? 'bg-[var(--kora-bg)] text-[var(--kora-text)] font-semibold shadow-xs border border-[var(--kora-border)]'
                : 'text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
            }`}
          >
            {hero.switchingRuntime === 'server' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Server className="w-3.5 h-3.5 shrink-0 hidden sm:block" />
            )}
            <span className="truncate">PC 서버</span>
          </button>

          <button
            type="button"
            disabled={Boolean(hero.switchingRuntime)}
            onClick={hero.onActivateLocal}
            className={`h-9 px-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-60 ${
              hero.activeEngineTab === 'local'
                ? 'bg-[var(--kora-bg)] text-[var(--kora-text)] font-semibold shadow-xs border border-[var(--kora-border)]'
                : 'text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
            }`}
          >
            {hero.switchingRuntime === 'local' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Cpu className="w-3.5 h-3.5 shrink-0 hidden sm:block" />
            )}
            <span className="truncate">이 기기</span>
          </button>

          {!hero.isDesktop && (
            <button
              type="button"
              disabled={Boolean(hero.switchingRuntime)}
              onClick={hero.onActivateAiCore}
              className={`h-9 px-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-60 ${
                hero.activeEngineTab === 'aicore'
                  ? 'bg-[var(--kora-bg)] text-[var(--kora-text)] font-semibold shadow-xs border border-[var(--kora-border)]'
                  : 'text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
              }`}
            >
              {hero.switchingRuntime === 'aicore' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 shrink-0 hidden sm:block" />
              )}
              <span className="truncate">AI Core</span>
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--kora-text-muted)]">
          <span className="truncate">{hero.localModelHint}</span>
          {hero.onOpenModelHub && (
            <button
              type="button"
              onClick={hero.onOpenModelHub}
              className="font-medium text-[var(--kora-accent-text)] hover:underline whitespace-nowrap shrink-0"
            >
              {hero.hasLocalModel ? '모델 변경' : '모델 등록'}
            </button>
          )}
        </div>

        {hero.runtimeSwitchStatus && (
          <div className="rounded-xl bg-[var(--kora-accent-soft)] border border-[var(--kora-border)] px-3 py-2 text-[11.5px] text-[var(--kora-accent-text)] flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span className="truncate">{hero.runtimeSwitchStatus}</span>
          </div>
        )}
        {hero.runtimeSwitchNotice && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-[11.5px] text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span className="break-words">{hero.runtimeSwitchNotice}</span>
            </div>
            <button
              type="button"
              onClick={hero.onDismissNotice}
              className="text-[11px] shrink-0 text-[var(--kora-text-muted)] hover:text-[var(--kora-text)]"
            >
              닫기
            </button>
          </div>
        )}
        {hero.runtimeSwitchError && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[11.5px] text-rose-600 dark:text-rose-300 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span className="break-words">{hero.runtimeSwitchError}</span>
            </div>
            <button
              type="button"
              onClick={hero.onDismissError}
              className="text-[11px] shrink-0 text-[var(--kora-text-muted)] hover:text-[var(--kora-text)]"
            >
              닫기
            </button>
          </div>
        )}
      </section>

      {/* Compact Settings Search Bar */}
      <div className="relative">
        <Search className="w-4 h-4 text-[var(--kora-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="설정 검색 (예: Hexagon, KV 캐시, MTP, 이미지, LTM, 백업)"
          aria-label="설정 검색"
          className="w-full h-10 pl-10 pr-9 rounded-xl bg-[var(--kora-surface-1)] border border-[var(--kora-border)] text-xs text-[var(--kora-text)] placeholder:text-[var(--kora-text-muted)] focus:outline-none focus:border-[var(--kora-accent)] transition-colors"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="검색어 지우기"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--kora-text-muted)] hover:text-[var(--kora-text)] absolute right-1.5 top-1/2 -translate-y-1/2"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Grouped Inset Settings Rows (iOS / One UI Style) */}
      {filteredGroups.length === 0 ? (
        <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] px-4 py-8 text-center">
          <p className="text-xs font-medium text-[var(--kora-text-secondary)]">
            일치하는 설정 항목이 없습니다
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {filteredGroups.map((group) => (
            <section key={group.id} className="space-y-2">
              <h2 className="px-2 text-xs font-medium text-[var(--kora-text-muted)]">
                {group.label}
              </h2>
              <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] overflow-hidden divide-y divide-[var(--kora-border)]">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectItem(item.id)}
                      className="w-full min-h-[56px] px-4 py-3 flex items-center gap-3 text-left hover:bg-[var(--kora-surface-2)]/70 active:bg-[var(--kora-surface-2)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--kora-accent)]"
                    >
                      <span className="w-8 h-8 rounded-lg bg-[var(--kora-surface-2)] border border-[var(--kora-border)] flex items-center justify-center shrink-0">
                        <Icon className="w-4 h-4 text-[var(--kora-text-secondary)]" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                            {item.title}
                          </span>
                          {item.badge && (
                            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] shrink-0">
                              {item.badge}
                            </span>
                          )}
                        </div>
                        <p className="text-[11.5px] text-[var(--kora-text-muted)] truncate mt-0.5 tabular-nums">
                          {item.summary}
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};

interface SettingsDetailHeaderProps {
  title: string;
  subtitle?: string;
  onBack: () => void;
  rightSlot?: React.ReactNode;
}

export const SettingsDetailHeader: React.FC<SettingsDetailHeaderProps> = ({
  title,
  subtitle,
  onBack,
  rightSlot,
}) => {
  return (
    <div className="sticky top-0 z-20 -mx-4 sm:-mx-6 px-4 sm:px-6 py-2.5 bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)] flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onBack}
          aria-label="설정 목록으로 돌아가기"
          className="h-9 px-2.5 rounded-xl bg-[var(--kora-surface-1)] border border-[var(--kora-border)] hover:bg-[var(--kora-surface-2)] text-xs font-medium text-[var(--kora-text)] inline-flex items-center gap-1 shrink-0 transition-colors"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          <span>설정</span>
        </button>
        <div className="min-w-0">
          <h1 className="text-sm sm:text-base font-semibold text-[var(--kora-text)] truncate">
            {title}
          </h1>
          {subtitle && (
            <p className="text-[11px] text-[var(--kora-text-muted)] truncate">{subtitle}</p>
          )}
        </div>
      </div>
      {rightSlot && <div className="shrink-0">{rightSlot}</div>}
    </div>
  );
};

export const SETTINGS_DETAIL_ICONS = {
  Globe,
  Cpu,
  Sliders,
  Layers,
  Activity,
  ImageIcon,
  Brain,
  Server,
  Palette,
  MessageSquare,
  Users,
  Database,
  Info,
  HardDrive,
  Zap,
};
