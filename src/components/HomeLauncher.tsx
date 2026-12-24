import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Download,
  Layers,
  PackagePlus,
  Server,
  SlidersHorizontal,
  X,
  Zap,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { animate, stagger } from 'animejs';
import { shouldRunSmoothMotion, stopAnime } from '../utils/animeMotion';
import type { KoraCartridge } from '../types/cartridge';
import type { AppTab, EngineSettings, LocalModel } from '../types/studio';
import {
  isDesktopApp,
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';
import {
  getHwAccelModuleState,
  subscribeHwAccelModule,
  type HwAccelModuleState,
} from '../utils/hwAccelModuleStore';
import {
  getRonaSyncState,
  loadRonaSyncPrefs,
  subscribeRonaSyncPrefs,
  subscribeRonaSyncState,
  type RonaSyncPrefs,
  type RonaSyncRuntimeState,
} from '../utils/ronaSyncClient';
import { hasPcServerConfigured } from '../utils/pcServerClient';
import { isMmprojModelFile } from '../utils/onDeviceLifecycle';
import { isSdVaultModelPath } from '../utils/sdStudioHelpers';
import {
  ensureMlKitCapabilitiesChecked,
  subscribeMlKitCapabilities,
  type MlKitCapabilitiesSnapshot,
} from '../utils/mlKitGenAiService';
import { DEFAULT_MLKIT_GENAI_SETTINGS } from '../data/defaults';
import { useI18n } from '../utils/i18n';
import type { ModelHubLaunchContext } from '../utils/modelHubAndComfy';
import { useHubDownloadManager } from '../utils/modelHubDownloader';
import { getWorkspaceBadgeMeta } from '../utils/workspaceBadgeMeta';
import { getBuiltinCartridgeIconPath } from '../utils/cartridgeStore';
import { clampHomeTileOpacity } from '../utils/tileOpacity';
import { CartridgeIcon, WorkspaceBrandIcon } from './CartridgeIcon';
import { HomeTileOpacityControl } from './HomeTileOpacityControl';

export interface LaunchOrigin {
  x: number;
  y: number;
}

interface HomeLauncherProps {
  models: LocalModel[];
  settings: EngineSettings;
  cartridges: KoraCartridge[];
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
  models,
  settings,
  cartridges,
  activePresetName,
  presetCount = 0,
  isLaunching = false,
  onUpdateSettings,
  onOpenApp,
  onLaunchCartridge,
  onEjectCartridge,
  onMoveCartridge,
  onOpenVault,
  onOpenModelHub,
}) => {
  const { t } = useI18n();
  const hubDl = useHubDownloadManager();
  const isNative = isNativeAndroidApp();
  const isDesktop = isDesktopApp();
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);
  const [mlKitSnap, setMlKitSnap] = useState<MlKitCapabilitiesSnapshot | null>(null);
  const [hwAccelMod, setHwAccelMod] = useState<HwAccelModuleState>(() =>
    getHwAccelModuleState()
  );
  const [syncState, setSyncState] = useState<RonaSyncRuntimeState>(() =>
    getRonaSyncState()
  );
  const [syncPrefs, setSyncPrefs] = useState<RonaSyncPrefs>(() =>
    loadRonaSyncPrefs()
  );
  const [editMode, setEditMode] = useState(false);
  const [opacityBarOpen, setOpacityBarOpen] = useState(false);
  const tileOpacityPct = clampHomeTileOpacity(settings.homeTileOpacity);

  useEffect(() => {
    ensureMlKitCapabilitiesChecked();
    const unsubMl = subscribeMlKitCapabilities(setMlKitSnap);
    const unsubHw = subscribeHwAccelModule(setHwAccelMod);
    const unsubSync = subscribeRonaSyncState(setSyncState);
    const unsubPrefs = subscribeRonaSyncPrefs(setSyncPrefs);
    return () => {
      unsubMl();
      unsubHw();
      unsubSync();
      unsubPrefs();
    };
  }, []);

  const showHwAccelTile = !isDesktop && hwAccelMod.installed;
  const pcConfigured = hasPcServerConfigured(settings);

  const serverHubTagline = isDesktop
    ? '내장 CUDA · 모바일 노드 · 동기화'
    : 'PC 서버 · 노드 공유 · 동기화';

  const serverHubBadge = useMemo(() => {
    if (syncState.syncing) {
      return {
        label: '동기화 중',
        tone: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
      };
    }
    if (isDesktop) {
      return syncPrefs.enabled && syncState.connected
        ? {
            label: 'CUDA · 동기화',
            tone: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
          }
        : {
            label: 'CUDA 실행',
            tone: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
          };
    }
    if (syncPrefs.enabled && syncState.connected) {
      return {
        label: '연결 · 동기화',
        tone: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      };
    }
    if (pcConfigured) {
      return {
        label: 'PC 설정됨',
        tone: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
      };
    }
    return {
      label: '미연결',
      tone: 'bg-slate-500/12 text-slate-600 dark:text-[#9AA0A6]',
    };
  }, [isDesktop, pcConfigured, syncPrefs.enabled, syncState.connected, syncState.syncing]);

  const hwAccelBadge = useMemo(() => {
    if (!hwAccelMod.enabled) {
      return {
        label: '일시 중지',
        tone: 'bg-slate-500/12 text-slate-600 dark:text-[#9AA0A6]',
      };
    }
    if (settings.llamaAccelerator === 'hexagon') {
      return {
        label: 'NPU 우선',
        tone: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
      };
    }
    return {
      label: '활성',
      tone: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    };
  }, [hwAccelMod.enabled, settings.llamaAccelerator]);

  const mountedCartridges = useMemo(
    () => cartridges.filter((c) => c.mounted),
    [cartridges]
  );

  useEffect(() => {
    if (mountedCartridges.length === 0 && editMode) {
      setEditMode(false);
    }
  }, [mountedCartridges.length, editMode]);

  const realLocalLlms = useMemo(
    () =>
      models.filter(
        (m) =>
          m.category === 'llm' &&
          Boolean(m.filePath) &&
          !isSdVaultModelPath(m.filePath) &&
          !isMmprojModelFile(m.fileName) &&
          (m.format === 'GGUF' ||
            m.format === 'LITERT' ||
            /\.(gguf|litertlm|task)$/i.test(m.fileName))
      ),
    [models]
  );

  const activeLocalModel = useMemo(
    () => realLocalLlms.find((m) => m.id === settings.activeLocalModelId) || null,
    [realLocalLlms, settings.activeLocalModelId]
  );

  useEffect(() => {
    if (!isNative) return;
    KoraOnDevice.getEngineStatus()
      .then(setEngineStatus)
      .catch(() => undefined);
  }, [isNative]);

  const currentModelLabel = useMemo(() => {
    if (settings.pcServerLlmActive && hasPcServerConfigured(settings)) {
      return (
        settings.pcServerLlmModelLabel ||
        settings.pcServerLlmModelId ||
        (isDesktop ? '내장 CUDA 서버' : 'PC 서버')
      );
    }
    if (!isDesktop && settings.activeLlmRuntime === 'aicore') {
      return mlKitSnap?.baseModelName
        ? `Gemini Nano (${mlKitSnap.baseModelName})`
        : 'Gemini Nano (AICore)';
    }
    if (settings.activeLlmRuntime === 'litert_native') {
      if (engineStatus?.liteRtLoaded && engineStatus.liteRtLoadedModel) {
        return engineStatus.liteRtLoadedModel;
      }
      return activeLocalModel ? activeLocalModel.name || activeLocalModel.fileName : '모델 연결하기';
    }
    if (settings.activeLlmRuntime === 'llama_native') {
      if (engineStatus?.llamaRunning && engineStatus.llamaLoadedModel) {
        return engineStatus.llamaLoadedModel;
      }
      return activeLocalModel ? activeLocalModel.name || activeLocalModel.fileName : '모델 연결하기';
    }
    if (settings.llmBaseUrl.trim() && settings.llmModelName.trim()) {
      return settings.llmModelName;
    }
    if (settings.llmBaseUrl.trim()) {
      return settings.llmBaseUrl.replace(/^https?:\/\//, '').split('/')[0];
    }
    return '모델 연결하기';
  }, [settings, engineStatus, activeLocalModel, mlKitSnap]);

  const aiCoreMetaText = useMemo(() => {
    const cfg = settings.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
    if (cfg.enabled === false) {
      return '꺼짐';
    }
    const disabledCount = (cfg.disabledFeatures || []).length;
    const enabledCount = Math.max(0, 10 - disabledCount);
    return `활성 ${enabledCount}/10`;
  }, [settings.mlKitGenAi]);

  const featuredCards = useMemo(() => {
    const risu = cartridges.find((c) => c.id === 'pack-risu') || null;
    const lana = cartridges.find((c) => c.id === 'pack-sd-studio') || null;
    return [
      risu ? { pack: risu, badgeText: '추천' } : null,
      lana ? { pack: lana, badgeText: '이미지' } : null,
    ].filter((x): x is { pack: KoraCartridge; badgeText: string } => Boolean(x));
  }, [cartridges]);

  const otherMountedCartridges = useMemo(
    () =>
      mountedCartridges.filter(
        (c) => c.id !== 'pack-risu' && c.id !== 'pack-sd-studio'
      ),
    [mountedCartridges]
  );

  const canvasRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = canvasRef.current;
    if (!root || !shouldRunSmoothMotion(settings.smoothMotionEnabled)) return;
    const cards = root.querySelectorAll<HTMLElement>('.kora-home-stagger-card');
    const staggerAnim =
      cards.length > 0
        ? animate(cards, {
            opacity: [0, 1],
            translateY: [10, 0],
            duration: 320,
            delay: stagger(36),
            ease: 'outCubic',
          })
        : null;
    return () => {
      stopAnime(staggerAnim);
    };
  }, [otherMountedCartridges.length, settings.smoothMotionEnabled]);

  return (
    <div
      ref={canvasRef}
      className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain"
      data-launching={isLaunching ? 'true' : undefined}
    >
      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-5 pb-12 sm:py-7 space-y-6">
        {/* Hero Intro */}
        <section className="px-0.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[28px] sm:text-[32px] font-semibold tracking-tight leading-tight text-[var(--kora-text)]">
              Rona{' '}
              <span className="text-[var(--kora-accent)]">AI</span>
            </h1>
            <button
              type="button"
              data-testid="home-tile-opacity-toggle"
              aria-expanded={opacityBarOpen || editMode}
              aria-label="타일 불투명도 조절"
              onClick={() => setOpacityBarOpen((v) => !v)}
              className={`kora-press h-8 px-2.5 rounded-xl text-[11.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 tabular-nums ${
                opacityBarOpen || editMode
                  ? 'kora-glass-pill text-[var(--kora-accent-text)]'
                  : 'kora-btn-glass text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              <span>타일 {tileOpacityPct}%</span>
            </button>
          </div>

          <AnimatePresence initial={false}>
            {(opacityBarOpen || editMode) && (
              <motion.div
                key="home-tile-opacity-drawer"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              >
                <HomeTileOpacityControl
                  variant="compact"
                  value={tileOpacityPct}
                  onCommit={(nextOpacity) =>
                    onUpdateSettings({ homeTileOpacity: nextOpacity })
                  }
                />
              </motion.div>
            )}
          </AnimatePresence>
          <div className={`grid ${onOpenModelHub ? 'grid-cols-2' : 'grid-cols-1'} sm:inline-grid gap-2 w-full sm:w-auto`}>
            <button
              type="button"
              onClick={(e) =>
                onOpenApp(
                  'models',
                  getClickOrigin(e),
                  typeof document !== 'undefined' &&
                    document.documentElement.classList.contains('dark')
                    ? '#F472B6'
                    : '#29B6F6'
                )
              }
              className="kora-glass-pill kora-press h-9 w-full inline-flex items-center justify-center gap-1.5 min-w-0 px-2.5 rounded-xl text-xs font-medium text-[var(--kora-accent-text)] whitespace-nowrap"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-current shrink-0 opacity-85" />
              <span className="truncate">현재 모델: {currentModelLabel}</span>
            </button>
            {onOpenModelHub && (
              <button
                type="button"
                onClick={(e) =>
                  onOpenModelHub(
                    { tab: 'huggingface', mode: 'llm', hfFilter: 'gguf' },
                    getClickOrigin(e)
                  )
                }
                className="kora-btn-glass kora-press h-9 w-full inline-flex items-center justify-center gap-1.5 min-w-0 px-2.5 rounded-xl text-xs font-medium text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)] whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[var(--kora-accent-text)] shrink-0" strokeWidth={1.75} />
                <span className="truncate">모델 허브에서 찾기</span>
              </button>
            )}
          </div>
        </section>

        {/* Section 1: Featured 2 Wide Horizontal Cards */}
        {featuredCards.length > 0 && (
          <section className="space-y-3">
            <div className="px-0.5 space-y-1">
              <h2 className="text-base sm:text-[17px] font-semibold tracking-tight text-[var(--kora-text)]">
                주요 워크스페이스
              </h2>
              <p className="text-xs text-[var(--kora-text-muted)]">
                자주 사용하는 핵심 워크스페이스를 바로 엽니다.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {featuredCards.map(({ pack, badgeText }) => {
                const badge = getWorkspaceBadgeMeta(pack.kind, pack.accent);
                const dedicatedIconSrc = getBuiltinCartridgeIconPath(pack);
                const useDedicatedRoundedIcon =
                  Boolean(dedicatedIconSrc) &&
                  (!pack.iconDataUrl || pack.iconDataUrl === dedicatedIconSrc);
                return (
                  <motion.button
                    key={pack.id}
                    type="button"
                    data-testid={`home-featured-${pack.id}`}
                    whileTap={{ scale: 0.985 }}
                    transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                    onClick={(e) => onLaunchCartridge(pack, getClickOrigin(e))}
                    className="kora-surface-interactive kora-liquid-t1 kora-home-tile kora-home-featured-tile rounded-[22px] p-3.5 sm:p-4 flex items-center gap-3.5 sm:gap-4 text-left"
                  >
                    {useDedicatedRoundedIcon && dedicatedIconSrc ? (
                      <WorkspaceBrandIcon
                        src={dedicatedIconSrc}
                        variant={
                          pack.kind === 'builtin_sd_studio' || pack.id === 'pack-sd-studio'
                            ? 'lana'
                            : 'risu'
                        }
                        size="featured"
                      />
                    ) : (
                      <div
                        className="w-11 h-11 sm:w-12 sm:h-12 rounded-[14px] flex items-center justify-center shrink-0 overflow-hidden"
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
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <CartridgeIcon icon={pack.icon} className="w-5 h-5" />
                        )}
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <h3 className="text-[15px] font-semibold tracking-tight text-[var(--kora-text)] truncate">
                        {pack.name}
                      </h3>
                      <p className="text-xs text-[var(--kora-text-muted)] truncate">
                        {pack.subtitle}
                      </p>
                    </div>

                    <span className="px-2.5 py-1 rounded-lg text-[11px] font-medium tabular-nums bg-[var(--kora-badge-new-bg)] text-[var(--kora-badge-new-text)] shrink-0">
                      {badgeText}
                    </span>
                  </motion.button>
                );
              })}
            </div>
          </section>
        )}

        {/* Section 2: 2-Column Workspace Grid */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <h2 className="text-base sm:text-[17px] font-semibold tracking-tight text-[var(--kora-text)]">
              다른 워크스페이스
            </h2>

            <div className="flex items-center gap-2 shrink-0">
              {otherMountedCartridges.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEditMode((v) => !v)}
                  className={`kora-press h-9 px-3 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap ${
                    editMode
                      ? 'kora-btn-primary'
                      : 'kora-btn-glass text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
                  }`}
                >
                  <SlidersHorizontal className="w-4 h-4" strokeWidth={1.75} />
                  {editMode ? t('home.done') : t('home.edit')}
                </button>
              )}
              <button
                type="button"
                onClick={onOpenVault}
                className="kora-btn-tonal kora-press h-9 px-3.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <PackagePlus className="w-4 h-4" strokeWidth={1.75} />
                {t('home.packVault')}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            {/* Dedicated Module Tile: 서버 · 기기 연동 */}
            <motion.div
              layout
              transition={{
                layout: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
              }}
              data-testid="home-tile-server-hub"
              className="kora-cartridge kora-home-tile rounded-[22px] flex flex-col"
            >
              <button
                type="button"
                onClick={(e) => onOpenApp('server_hub', getClickOrigin(e), '#0284C7')}
                className="flex-1 text-left p-3.5 sm:p-4 flex flex-col justify-between min-h-[148px] sm:min-h-[160px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--kora-accent)]"
              >
                <div className="flex items-start justify-between gap-2 w-full">
                  <div
                    className="w-10 h-10 sm:w-11 sm:h-11 rounded-[12px] sm:rounded-[14px] flex items-center justify-center shrink-0"
                    style={{
                      backgroundColor: 'color-mix(in srgb, #0284C7 13%, transparent)',
                      border: '1px solid color-mix(in srgb, #0284C7 24%, transparent)',
                      color: '#0284C7',
                    }}
                  >
                    <Server className="w-5 h-5" strokeWidth={1.75} />
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold leading-tight whitespace-nowrap shrink-0 max-w-[96px] truncate ${serverHubBadge.tone}`}
                  >
                    {serverHubBadge.label}
                  </span>
                </div>

                <div className="mt-4 space-y-1 min-w-0 w-full">
                  <p className="text-[11px] font-medium text-[var(--kora-text-muted)] truncate">
                    {isDesktop ? '데스크톱 허브' : '기기 연동'}
                  </p>
                  <h3 className="text-[14.5px] sm:text-[15px] font-semibold tracking-tight text-[var(--kora-text)] truncate">
                    서버 · 기기 연동
                  </h3>
                  <p className="text-[11px] sm:text-xs tracking-[-0.02em] text-[var(--kora-text-secondary)] leading-snug truncate">
                    {serverHubTagline}
                  </p>
                </div>
              </button>
            </motion.div>

            {/* Dedicated Module Tile: Hexagon NPU (Android installed only) */}
            {showHwAccelTile && (
              <motion.div
                layout
                transition={{
                  layout: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
                }}
                data-testid="home-tile-hw-accel"
                className="kora-cartridge kora-home-tile rounded-[22px] flex flex-col"
              >
                <button
                  type="button"
                  onClick={(e) => onOpenApp('hw_accel', getClickOrigin(e), '#3B9EFF')}
                  className="flex-1 text-left p-3.5 sm:p-4 flex flex-col justify-between min-h-[148px] sm:min-h-[160px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--kora-accent)]"
                >
                  <div className="flex items-start justify-between gap-2 w-full">
                    <div
                      className="w-10 h-10 sm:w-11 sm:h-11 rounded-[12px] sm:rounded-[14px] flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: 'color-mix(in srgb, #3B9EFF 13%, transparent)',
                        border: '1px solid color-mix(in srgb, #3B9EFF 24%, transparent)',
                        color: '#3B9EFF',
                      }}
                    >
                      <Zap className="w-5 h-5" strokeWidth={1.75} />
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold leading-tight whitespace-nowrap shrink-0 max-w-[96px] truncate ${hwAccelBadge.tone}`}
                    >
                      {hwAccelBadge.label}
                    </span>
                  </div>

                  <div className="mt-4 space-y-1 min-w-0 w-full">
                    <p className="text-[11px] font-medium text-[var(--kora-text-muted)] truncate">
                      하드웨어 가속
                    </p>
                    <h3 className="text-[14.5px] sm:text-[15px] font-semibold tracking-tight text-[var(--kora-text)] truncate">
                      Hexagon NPU
                    </h3>
                    <p className="text-[11px] sm:text-xs tracking-[-0.02em] text-[var(--kora-text-secondary)] leading-snug truncate">
                      이미지 NPU 가속 · 온디바이스 설정
                    </p>
                  </div>
                </button>
              </motion.div>
            )}

            {otherMountedCartridges.map((pack, idx) => {
                const badge = getWorkspaceBadgeMeta(pack.kind, pack.accent);
                const dedicatedIconSrc = getBuiltinCartridgeIconPath(pack);
                const useDedicatedRoundedIcon =
                  Boolean(dedicatedIconSrc) &&
                  (!pack.iconDataUrl || pack.iconDataUrl === dedicatedIconSrc);
                const metaLabel =
                  pack.kind === 'builtin_aicore'
                    ? aiCoreMetaText
                    : pack.kind === 'builtin_model_hub'
                      ? hubDl.nativeStatus?.active
                        ? `다운로드 중 ${hubDl.nativeStatus.percent}%`
                        : badge.meta
                      : pack.kind === 'builtin_presets'
                        ? activePresetName
                          ? `사용 중 · ${presetCount}개`
                          : `미사용 · ${presetCount}개`
                        : badge.meta;
                return (
                  <motion.div
                    key={pack.id}
                    layout
                    transition={{
                      layout: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
                    }}
                    data-testid={`home-tile-${pack.id}`}
                    className="kora-cartridge kora-home-tile rounded-[22px] flex flex-col"
                  >
                    <div className="kora-home-stagger-card flex-1 flex flex-col">
                    <button
                      type="button"
                      disabled={editMode}
                      onClick={(e) => onLaunchCartridge(pack, getClickOrigin(e))}
                      className="flex-1 text-left p-3.5 sm:p-4 flex flex-col justify-between min-h-[148px] sm:min-h-[160px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--kora-accent)] disabled:cursor-default"
                    >
                      {useDedicatedRoundedIcon && dedicatedIconSrc ? (
                        <WorkspaceBrandIcon
                          src={dedicatedIconSrc}
                          variant={
                            pack.kind === 'builtin_sd_studio' || pack.id === 'pack-sd-studio'
                              ? 'lana'
                              : 'risu'
                          }
                          size="tile"
                        />
                      ) : (
                        <div
                          className="w-10 h-10 sm:w-11 sm:h-11 rounded-[12px] sm:rounded-[14px] flex items-center justify-center shrink-0 overflow-hidden"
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
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <CartridgeIcon icon={pack.icon} className="w-5 h-5" />
                          )}
                        </div>
                      )}

                      <div className="mt-4 space-y-1 min-w-0 w-full">
                        <p className="text-[11px] font-medium text-[var(--kora-text-muted)] truncate tabular-nums">
                          {metaLabel}
                        </p>
                        <h3 className="text-[14.5px] sm:text-[15px] font-semibold tracking-tight text-[var(--kora-text)] truncate">
                          {pack.name}
                        </h3>
                        <p className="text-[11px] sm:text-xs tracking-[-0.02em] text-[var(--kora-text-secondary)] leading-snug truncate">
                          {pack.subtitle}
                        </p>
                      </div>
                    </button>

                    <AnimatePresence initial={false}>
                      {editMode && (
                        <motion.div
                          key="edit-bar"
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
                          className="px-4 pb-4 pt-2 border-t border-[var(--kora-border)] flex items-center justify-between gap-1"
                        >
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => onMoveCartridge(pack.id, -1)}
                              className="kora-btn-glass h-8 w-8 rounded-lg text-[var(--kora-text-secondary)] flex items-center justify-center disabled:opacity-30"
                              aria-label="앞으로 이동"
                            >
                              <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
                            </button>
                            <button
                              type="button"
                              disabled={idx === otherMountedCartridges.length - 1}
                              onClick={() => onMoveCartridge(pack.id, 1)}
                              className="kora-btn-glass h-8 w-8 rounded-lg text-[var(--kora-text-secondary)] flex items-center justify-center disabled:opacity-30"
                              aria-label="뒤로 이동"
                            >
                              <ArrowRight className="w-4 h-4" strokeWidth={1.75} />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => onEjectCartridge(pack.id)}
                            className="kora-press h-8 px-2.5 rounded-lg bg-rose-500/12 border border-rose-500/20 text-rose-600 dark:text-rose-300 text-[11px] font-medium flex items-center justify-center gap-1 whitespace-nowrap"
                          >
                            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                            해제
                          </button>
                        </motion.div>
                      )}
                    </AnimatePresence>
                    </div>
                  </motion.div>
                );
              })}
          </div>
        </section>
      </div>
    </div>
  );
};
