import React, { memo } from 'react';
import {
  Cpu,
  Home,
  MessageCircle,
  Monitor,
  Moon,
  PackagePlus,
  Settings,
  Store,
  Sun,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { KoraCartridge } from '../types/cartridge';
import type { AppTab, AppThemeMode, MlKitGenAiSettings } from '../types/studio';
import { isDesktopApp } from '../utils/nativeBridge';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { useI18n } from '../utils/i18n';
import { WorkspaceBrandIcon, WorkspaceOutlineIcon } from './CartridgeIcon';
import { getBuiltinCartridgeIconPath } from '../utils/cartridgeStore';
import { type SettingsSectionTab } from './EngineSettingsView';
import { KoraLogo } from './KoraLogo';
import { triggerLightHaptic } from '../utils/haptics';
import { getWorkspaceBadgeMeta, type WorkspaceBadgeMeta } from '../utils/workspaceBadgeMeta';

export { getWorkspaceBadgeMeta, type WorkspaceBadgeMeta };

export function isCartridgeTabActive(
  pack: KoraCartridge,
  activeTab: AppTab,
  activePackId: string | null
): boolean {
  switch (pack.kind) {
    case 'builtin_risu':
      return activeTab === 'risu';
    case 'builtin_aicore':
      return activeTab === 'aicore';
    case 'builtin_model_hub':
      return activeTab === 'model_hub';
    case 'builtin_presets':
      return activeTab === 'presets';
    case 'builtin_agents':
      return activeTab === 'agents';
    case 'builtin_chat':
      return activeTab === 'chat';
    case 'builtin_image':
      return activeTab === 'image';
    case 'builtin_sd_studio':
      return activeTab === 'sd_studio';
    case 'builtin_webui':
      return activeTab === 'webui';
    case 'builtin_workshop':
      return activeTab === 'workshop';
    case 'builtin_group':
      return activeTab === 'group';
    case 'builtin_ltm':
      return activeTab === 'ltm';
    case 'builtin_rpgmaker':
      return activeTab === 'rpgmaker';
    case 'builtin_locale':
      return activeTab === 'locale';
    case 'builtin_media':
      return activeTab === 'media';
    case 'custom_endpoint':
    case 'custom_webapp':
      return activeTab === 'pack' && activePackId === pack.id;
    default:
      return false;
  }
}

interface NavigationDrawerProps {
  open: boolean;
  activeTab: AppTab;
  activePackId: string | null;
  cartridges: KoraCartridge[];
  theme: AppThemeMode;
  mlKitGenAi?: MlKitGenAiSettings;
  presetSummary?: string;
  onClose: () => void;
  onSelectHome: () => void;
  onLaunchCartridge: (pack: KoraCartridge) => void;
  onOpenSettings: (section: SettingsSectionTab) => void;
  onOpenServerHub?: () => void;
  onOpenHwAccel?: () => void;
  onOpenVault: () => void;
  onCycleTheme: () => void;
}

/**
 * Google AI Edge Gallery inspired Material 3 slide-over navigation drawer.
 */
export const NavigationDrawer: React.FC<NavigationDrawerProps> = memo(
  ({
    open,
    activeTab,
    activePackId,
    cartridges,
    theme,
    mlKitGenAi: _mlKitGenAi,
    presetSummary,
    onClose,
    onSelectHome,
    onLaunchCartridge,
    onOpenSettings,
    onOpenVault,
    onCycleTheme,
  }) => {
    const { t } = useI18n();
    useOverlayBackHandler(open, onClose);

    const themeLabel =
      theme === 'system'
        ? t('theme.system')
        : theme === 'light'
          ? t('theme.light')
          : t('theme.dark');

    return (
      <AnimatePresence>
        {open && (
          <motion.div
            key="kora-nav-drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-black/55 flex"
          >
            <motion.aside
              key="kora-nav-drawer"
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              aria-label="전체 메뉴"
              className="kora-drawer w-[312px] max-w-[86vw] h-full flex flex-col pt-[var(--safe-top)] pb-[max(1.25rem,var(--safe-bottom))]"
            >
              {/* Drawer Header */}
              <div className="h-14 px-4 border-b border-[var(--kora-border)] flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <KoraLogo size={26} variant="badge" className="shrink-0" />
                  <span className="text-[15px] font-semibold tracking-tight text-[var(--kora-text)]">
                    {t('brand')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="메뉴 닫기"
                  className="kora-press h-11 w-11 min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)] hover:bg-black/5 dark:hover:bg-white/[0.06]"
                >
                  <X className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </div>

              {/* Scrollable Content */}
              <div className="no-scrollbar flex-1 overflow-y-auto overscroll-contain px-4 pt-3 pb-4 space-y-5">
                {/* 2-Column Utility Tiles */}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettings('general');
                    }}
                    className="kora-press kora-glass-tile rounded-[18px] p-3 text-left flex flex-col gap-2.5 transition-colors hover:border-[var(--kora-border-strong)]"
                  >
                    <WorkspaceOutlineIcon accent="#4285F4" size="nav">
                      <Settings className="w-4 h-4" strokeWidth={1.85} />
                    </WorkspaceOutlineIcon>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[13px] font-semibold text-[var(--kora-text)] truncate">
                        {t('nav.settings')}
                      </p>
                      <p className="text-[12px] text-[var(--kora-text-muted)] line-clamp-2 leading-snug">
                        기본 설정 및 연결
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettings('ai_engine');
                    }}
                    className="kora-press kora-glass-tile rounded-[18px] p-3 text-left flex flex-col gap-2.5 transition-colors hover:border-[var(--kora-border-strong)]"
                  >
                    <WorkspaceOutlineIcon accent="#1E8E3E" size="nav">
                      <Cpu className="w-4 h-4" strokeWidth={1.85} />
                    </WorkspaceOutlineIcon>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[13px] font-semibold text-[var(--kora-text)] truncate">
                        AI 모델
                      </p>
                      <p className="text-[12px] text-[var(--kora-text-muted)] line-clamp-2 leading-snug">
                        기기 모델 및 외부 연결
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenVault();
                    }}
                    className="kora-press kora-glass-tile rounded-[18px] p-3 text-left flex flex-col gap-2.5 transition-colors hover:border-[var(--kora-border-strong)]"
                  >
                    <WorkspaceOutlineIcon accent="#EA4335" size="nav">
                      <PackagePlus className="w-4 h-4" strokeWidth={1.85} />
                    </WorkspaceOutlineIcon>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[13px] font-semibold text-[var(--kora-text)] truncate">
                        {t('nav.apps')}
                      </p>
                      <p className="text-[12px] text-[var(--kora-text-muted)] line-clamp-2 leading-snug">
                        미니앱 추가·관리
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={onCycleTheme}
                    className="kora-press kora-glass-tile rounded-[18px] p-3 text-left flex flex-col gap-2.5 transition-colors hover:border-[var(--kora-border-strong)]"
                  >
                    <WorkspaceOutlineIcon accent="#E5A00D" size="nav">
                      {theme === 'system' ? (
                        <Monitor className="w-4 h-4" strokeWidth={1.85} />
                      ) : theme === 'light' ? (
                        <Sun className="w-4 h-4" strokeWidth={1.85} />
                      ) : (
                        <Moon className="w-4 h-4" strokeWidth={1.85} />
                      )}
                    </WorkspaceOutlineIcon>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[13px] font-semibold text-[var(--kora-text)] truncate">
                        테마
                      </p>
                      <p className="text-[12px] text-[var(--kora-text-muted)] truncate">
                        {themeLabel}
                      </p>
                    </div>
                  </button>
                </div>

                {/* All Workspaces */}
                <div className="space-y-1">
                  <p className="px-2 pb-1 text-xs font-medium text-[var(--kora-text-muted)]">
                    {t('nav.workspace')}
                  </p>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectHome();
                    }}
                    aria-current={activeTab === 'home' ? 'page' : undefined}
                    className={`kora-press w-full min-h-[48px] px-2.5 py-2 rounded-[14px] flex items-center gap-3 text-left transition-colors ${
                      activeTab === 'home'
                        ? 'kora-glass-pill text-[var(--kora-accent-text)] font-semibold'
                        : 'text-[var(--kora-text)] hover:bg-[var(--kora-surface-2)]'
                    }`}
                  >
                    <WorkspaceOutlineIcon accent="#64748B" size="nav">
                      <Home className="w-4 h-4" strokeWidth={1.85} />
                    </WorkspaceOutlineIcon>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-semibold truncate">{t('nav.home')}</p>
                      <p className="text-[12px] text-[var(--kora-text-muted)] truncate">
                        최근 대화 · 캐릭터 · 내 앱
                      </p>
                    </div>
                  </button>

                  {cartridges.map((pack) => {
                    const active = isCartridgeTabActive(pack, activeTab, activePackId);
                    const badge = getWorkspaceBadgeMeta(pack.kind, pack.accent);
                    const dedicatedIconSrc = getBuiltinCartridgeIconPath(pack);
                    const useDedicatedRoundedIcon =
                      Boolean(dedicatedIconSrc) &&
                      (!pack.iconDataUrl || pack.iconDataUrl === dedicatedIconSrc);
                    return (
                      <button
                        key={pack.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          onLaunchCartridge(pack);
                        }}
                        aria-current={active ? 'page' : undefined}
                        className={`kora-press w-full min-h-[48px] px-2.5 py-2 rounded-[14px] flex items-center gap-3 text-left transition-colors ${
                          active
                            ? 'kora-glass-pill text-[var(--kora-accent-text)] font-semibold'
                            : 'text-[var(--kora-text)] hover:bg-[var(--kora-surface-2)]'
                        }`}
                      >
                        {useDedicatedRoundedIcon && dedicatedIconSrc ? (
                          <WorkspaceBrandIcon
                            src={dedicatedIconSrc}
                            variant={
                              pack.kind === 'builtin_sd_studio' || pack.id === 'pack-sd-studio'
                                ? 'lana'
                                : 'risu'
                            }
                            size="nav"
                          />
                        ) : (
                          <WorkspaceOutlineIcon
                            accent={badge.bg}
                            size="nav"
                            icon={pack.icon}
                            customImageSrc={pack.iconDataUrl}
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-semibold truncate">{pack.name}</p>
                          <p className="text-[12px] text-[var(--kora-text-muted)] truncate tabular-nums">
                            {pack.kind === 'builtin_presets' && presetSummary
                              ? presetSummary
                              : pack.subtitle}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }
);

export type BottomDockTab = 'chat' | 'home' | 'store' | 'settings';

interface BottomTabDockProps {
  activeTab: AppTab;
  onSelectTab: (tab: BottomDockTab) => void;
}

const BOTTOM_DOCK_ITEMS: ReadonlyArray<{
  id: BottomDockTab;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'home', label: '홈', icon: Home },
  { id: 'chat', label: '대화', icon: MessageCircle },
  { id: 'store', label: '스토어', icon: Store },
  { id: 'settings', label: '설정', icon: Settings },
];

export const BottomTabDock: React.FC<BottomTabDockProps> = memo(({ activeTab, onSelectTab }) => {
  const effectiveActive: BottomDockTab =
    activeTab === 'chat'
      ? 'chat'
      : activeTab === 'store'
        ? 'store'
        : activeTab === 'settings' || activeTab === 'models'
          ? 'settings'
          : 'home';

  return (
    <nav
      aria-label="하단 주 메뉴"
      data-testid="bottom-tab-dock"
      className="relative z-30 shrink-0 border-t border-[var(--kora-border)] bg-[var(--kora-surface-1)] pb-[var(--safe-bottom)]"
    >
      <div className="max-w-2xl mx-auto grid grid-cols-4 h-[58px] px-1">
        {BOTTOM_DOCK_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = effectiveActive === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-dock-tab={item.id}
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                triggerLightHaptic(8);
                onSelectTab(item.id);
              }}
              className={`rona-spring-press min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition-colors ${
                active
                  ? 'text-[var(--kora-accent-text)]'
                  : 'text-[var(--kora-text-muted)] hover:text-[var(--kora-text)]'
              }`}
            >
              <span
                className={`w-12 h-7 rounded-full flex items-center justify-center transition-colors ${
                  active ? 'bg-[var(--kora-accent-soft)]' : ''
                }`}
              >
                <Icon className="w-[19px] h-[19px]" strokeWidth={active ? 2.1 : 1.75} />
              </span>
              <span className={`text-[12px] leading-none ${active ? 'font-bold' : 'font-medium'}`}>
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
});
