import React, { memo, useEffect, useState } from 'react';
import {
  Cpu,
  Home,
  Monitor,
  Moon,
  PackagePlus,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { KoraCartridge } from '../types/cartridge';
import type { AppTab, AppThemeMode, MlKitGenAiSettings } from '../types/studio';
import { DEFAULT_MLKIT_GENAI_SETTINGS } from '../data/defaults';
import {
  subscribeMlKitCapabilities,
  type MlKitCapabilitiesSnapshot,
} from '../utils/mlKitGenAiService';
import { isNativeAndroidApp } from '../utils/nativeBridge';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { useI18n } from '../utils/i18n';
import { CartridgeIcon } from './CartridgeIcon';
import { getBuiltinCartridgeIconPath } from '../utils/cartridgeStore';
import { type SettingsSectionTab } from './EngineSettingsView';
import { KoraLogo } from './KoraLogo';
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
    mlKitGenAi,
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
    const [mlKitSnap, setMlKitSnap] = useState<MlKitCapabilitiesSnapshot | null>(null);
    useEffect(() => subscribeMlKitCapabilities(setMlKitSnap), []);

    const aiCoreCfg = mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
    const aiCoreEnabledCount =
      aiCoreCfg.enabled === false ? 0 : Math.max(0, 10 - (aiCoreCfg.disabledFeatures || []).length);
    const aiCoreReadyCount = mlKitSnap?.checked
      ? Object.values(mlKitSnap.features).filter((f) => f.status === 'available').length
      : 0;
    const aiCoreDrawerSubtitle =
      aiCoreCfg.enabled === false
        ? '온디바이스 AI · 꺼짐'
        : isNativeAndroidApp() && mlKitSnap?.checked
          ? `활성 ${aiCoreEnabledCount}/10 · 준비 ${aiCoreReadyCount}개`
          : `활성 ${aiCoreEnabledCount}/10 · 온디바이스`;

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
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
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
                  className="kora-press h-9 w-9 rounded-xl flex items-center justify-center text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)] hover:bg-black/5 dark:hover:bg-white/[0.06]"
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
                    <span
                      className="w-9 h-9 rounded-[11px] flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: 'color-mix(in srgb, #4285F4 13%, transparent)',
                        border: '1px solid color-mix(in srgb, #4285F4 24%, transparent)',
                        color: '#4285F4',
                      }}
                    >
                      <Settings className="w-4 h-4" strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[13px] font-semibold text-[var(--kora-text)] truncate">
                        {t('nav.settings')}
                      </p>
                      <p className="text-[11px] text-[var(--kora-text-muted)] line-clamp-2 leading-snug">
                        앱 환경 및 API 관리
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
                    <span
                      className="w-9 h-9 rounded-[11px] flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: 'color-mix(in srgb, #1E8E3E 13%, transparent)',
                        border: '1px solid color-mix(in srgb, #1E8E3E 24%, transparent)',
                        color: '#1E8E3E',
                      }}
                    >
                      <Cpu className="w-4 h-4" strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[13px] font-semibold text-[var(--kora-text)] truncate">
                        모델
                      </p>
                      <p className="text-[11px] text-[var(--kora-text-muted)] line-clamp-2 leading-snug">
                        로컬 모델 및 허브 관리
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
                    <span
                      className="w-9 h-9 rounded-[11px] flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: 'color-mix(in srgb, #EA4335 13%, transparent)',
                        border: '1px solid color-mix(in srgb, #EA4335 24%, transparent)',
                        color: '#EA4335',
                      }}
                    >
                      <PackagePlus className="w-4 h-4" strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[13px] font-semibold text-[var(--kora-text)] truncate">
                        {t('nav.apps')}
                      </p>
                      <p className="text-[11px] text-[var(--kora-text-muted)] line-clamp-2 leading-snug">
                        워크스페이스 추가·관리
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={onCycleTheme}
                    className="kora-press kora-glass-tile rounded-[18px] p-3 text-left flex flex-col gap-2.5 transition-colors hover:border-[var(--kora-border-strong)]"
                  >
                    <span
                      className="w-9 h-9 rounded-[11px] flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: 'color-mix(in srgb, #E5A00D 13%, transparent)',
                        border: '1px solid color-mix(in srgb, #E5A00D 24%, transparent)',
                        color: '#E5A00D',
                      }}
                    >
                      {theme === 'system' ? (
                        <Monitor className="w-4 h-4" strokeWidth={1.75} />
                      ) : theme === 'light' ? (
                        <Sun className="w-4 h-4" strokeWidth={1.75} />
                      ) : (
                        <Moon className="w-4 h-4" strokeWidth={1.75} />
                      )}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[13px] font-semibold text-[var(--kora-text)] truncate">
                        테마
                      </p>
                      <p className="text-[11px] text-[var(--kora-text-muted)] truncate">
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
                    <span
                      className="w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: 'color-mix(in srgb, #64748B 13%, transparent)',
                        border: '1px solid color-mix(in srgb, #64748B 24%, transparent)',
                        color: '#64748B',
                      }}
                    >
                      <Home className="w-4 h-4" strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-semibold truncate">{t('nav.home')}</p>
                      <p className="text-[11px] text-[var(--kora-text-muted)] truncate">
                        전체 워크스페이스 보기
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
                          <span className="w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 bg-transparent overflow-hidden">
                            <img
                              src={dedicatedIconSrc}
                              alt=""
                              draggable={false}
                              className="w-full h-full object-contain select-none"
                            />
                          </span>
                        ) : (
                          <span
                            className="w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 overflow-hidden"
                            style={{
                              backgroundColor: `color-mix(in srgb, ${badge.bg} 13%, transparent)`,
                              border: `1px solid color-mix(in srgb, ${badge.bg} 24%, transparent)`,
                              color: badge.bg,
                            }}
                          >
                            {pack.iconDataUrl ? (
                              <img
                                src={pack.iconDataUrl}
                                alt=""
                                draggable={false}
                                className="w-full h-full object-cover select-none"
                              />
                            ) : (
                              <CartridgeIcon icon={pack.icon} className="w-4 h-4" />
                            )}
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-semibold truncate">{pack.name}</p>
                          <p className="text-[11px] text-[var(--kora-text-muted)] truncate tabular-nums">
                            {pack.kind === 'builtin_aicore'
                              ? aiCoreDrawerSubtitle
                              : pack.kind === 'builtin_presets' && presetSummary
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
