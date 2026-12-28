import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type {
  CharacterCard,
  EngineSettings,
  LocalModel,
  LtmSettings,
  RisuPreset,
  UserPersona,
} from '../types/studio';
import type { ModelHubLaunchContext } from '../utils/modelHubAndComfy';
import { getInstalledRonaModules, subscribeRonaModules } from '../sdk/ronaExtensionStore';
import { getEffectiveVoiceRouting } from '../utils/unifiedVoiceRouter';
import { isMmprojModelFile } from '../utils/onDeviceLifecycle';
import { isSdVaultModelPath } from '../utils/sdStudioHelpers';
import { useOverlayBackHandler } from '../utils/backNavigation';
import type { KoraCartridge } from '../types/cartridge';
import { BUILTIN_CORE_MINIAPP_IDS } from '../utils/cartridgeStore';
import { SettingsHomeView, type SettingsSubview } from './settings/SettingsHomeView';
import {
  ChatStyleSettingsView,
  DataBackupUpdateSettingsView,
  ThemeGeneralSettingsView,
} from './settings/SettingsSubViews';
import { InferenceEquipView, resolveCurrentRuntimeMode } from './settings/InferenceEquipView';
import { VoiceSimpleSettingsView } from './settings/VoiceSimpleSettingsView';
import { MiniAppPermissionsView } from './settings/MiniAppPermissionsView';
import { AdvancedCompactSettingsView } from './settings/AdvancedCompactSettingsView';

export type SettingsSectionTab =
  | 'general'
  | 'ai_engine'
  | 'image'
  | 'memory_rag'
  | 'data_backup';

interface EngineSettingsViewProps {
  settings: EngineSettings;
  models: LocalModel[];
  onAddModel: (model: LocalModel) => void;
  onUpdateModel: (model: LocalModel) => void;
  onDeleteModel: (id: string) => void;
  personas: UserPersona[];
  activePersonaId: string;
  onSelectPersona: (id: string) => void;
  onAddPersona: (persona: UserPersona) => void;
  onUpdatePersona: (persona: UserPersona) => void;
  onDeletePersona: (id: string) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onExportBackup: () => void | Promise<void>;
  onImportBackup: (jsonText: string) => { ok: boolean; error?: string } | void;
  onClearHistory: (targets?: { solo?: boolean; group?: boolean; ltm?: boolean }) => void;
  onClearSavedTokens: () => void;
  onOpenChat: () => void;
  onOpenImageStudio: () => void;
  onOpenSdStudio?: () => void;
  onOpenServerHub?: () => void;
  onOpenHwAccel?: () => void;
  onOpenModelHub?: (ctx: ModelHubLaunchContext) => void;
  onOpenQuickModelRouting?: () => void;
  onOpenVoiceStudio?: () => void;
  onOpenPresets?: () => void;
  onOpenPersonas?: () => void;
  cartridges?: KoraCartridge[];
  onSetCartridgeMounted?: (id: string, mounted: boolean) => void;
  presets?: RisuPreset[];
  activePresetId?: string;
  onSelectPreset?: (id: string) => void;
  onUpdateCharacter?: (card: CharacterCard) => void;
  focusHubTokens?: boolean;
  wallpaperDataUrl?: string;
  wallpaperDim?: number;
  onChangeWallpaper?: (dataUrl: string, dim?: number) => void;
  customFontName?: string;
  onChangeCustomFont?: (name: string, dataUrl: string) => void;
  initialSection?: SettingsSectionTab;
  ltmSettings?: LtmSettings;
  ltmMemoryCount?: number;
  onUpdateLtmSettings?: (patch: Partial<LtmSettings>) => void;
  onOpenLtmView?: () => void;
  messageCount: number;
  modelCount: number;
  activeCharacter?: CharacterCard | null;
  onBack?: () => void;
}

function mapInitialSection(section?: SettingsSectionTab): SettingsSubview {
  if (section === 'ai_engine' || section === 'image') return 'inference';
  if (section === 'data_backup') return 'data_backup';
  return 'home';
}

function useIsDesktopSplitLayout(): boolean {
  const [isSplit, setIsSplit] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(min-width: 1024px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsSplit(e.matches);
    setIsSplit(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  return isSplit;
}

export const EngineSettingsView: React.FC<EngineSettingsViewProps> = ({
  settings,
  models,
  personas,
  activePersonaId,
  onSelectPersona,
  onAddPersona,
  onUpdatePersona,
  onDeletePersona,
  onUpdateSettings,
  onExportBackup,
  onImportBackup,
  onClearHistory,
  onClearSavedTokens,
  onOpenServerHub,
  onOpenHwAccel,
  onOpenModelHub,
  onOpenVoiceStudio,
  onOpenPresets,
  onOpenPersonas,
  cartridges = [],
  onSetCartridgeMounted,
  presets = [],
  activePresetId = '',
  onSelectPreset,
  onUpdateCharacter,
  initialSection,
  ltmSettings,
  ltmMemoryCount = 0,
  onUpdateLtmSettings,
  onOpenLtmView,
  onOpenSdStudio,
  messageCount,
  modelCount,
  activeCharacter,
  onBack,
}) => {
  const isDesktopSplit = useIsDesktopSplitLayout();
  const [subview, setSubview] = useState<SettingsSubview>(() => mapInitialSection(initialSection));
  const [installedOtaCount, setInstalledOtaCount] = useState<number>(
    () =>
      getInstalledRonaModules().filter(
        (m) => m.moduleId !== 'rona-mod-device-sync' && m.slot !== 'device_sync'
      ).length
  );

  useEffect(() => {
    setSubview(mapInitialSection(initialSection));
  }, [initialSection]);

  useEffect(() => {
    return subscribeRonaModules((mods) => {
      setInstalledOtaCount(
        mods.filter((m) => m.moduleId !== 'rona-mod-device-sync' && m.slot !== 'device_sync')
          .length
      );
    });
  }, []);

  const installedBuiltinCount = useMemo(
    () => cartridges.filter((c) => BUILTIN_CORE_MINIAPP_IDS.has(c.id) && c.mounted).length,
    [cartridges]
  );
  const installedMiniAppCount = installedOtaCount + installedBuiltinCount;

  useOverlayBackHandler(!isDesktopSplit && subview !== 'home', () => setSubview('home'));

  const activePersona = useMemo(
    () => personas.find((p) => p.id === activePersonaId) || personas[0] || null,
    [personas, activePersonaId]
  );

  const profileSummary = useMemo(
    () => activePersona?.name?.trim() || settings.userPersonaName?.trim() || '사용자',
    [activePersona, settings.userPersonaName]
  );

  const modelSummary = useMemo(() => {
    const mode = resolveCurrentRuntimeMode(settings);
    if (mode === 'pc') {
      return settings.pcServerLlmModelLabel || settings.pcServerLlmModelId || 'PC 연결 모델';
    }
    if (mode === 'cloud') {
      return settings.llmModelName.trim() || '클라우드 모델 미선택';
    }
    const localLlms = models.filter(
      (m) =>
        m.category === 'llm' &&
        Boolean(m.filePath) &&
        !isSdVaultModelPath(m.filePath) &&
        !isMmprojModelFile(m.fileName)
    );
    const active = localLlms.find((m) => m.id === settings.activeLocalModelId);
    if (active) {
      return active.name || active.fileName;
    }
    if (settings.activeLlmRuntime === 'aicore') {
      return '기기 기본 AI';
    }
    return '모델을 선택해 주세요';
  }, [settings, models]);

  const voiceSummary = useMemo(() => {
    const vr = getEffectiveVoiceRouting(settings);
    if (vr.ttsProvider === 'ondevice_zonos3_clone' || vr.ttsProvider === 'pc_zonos3_clone') {
      return '내 목소리';
    }
    if (vr.ttsProvider === 'elevenlabs_direct') {
      return '일레븐랩스';
    }
    const spk = Number.isFinite(vr.supertonicSpeakerId)
      ? Math.max(0, Math.min(9, Math.round(vr.supertonicSpeakerId)))
      : 0;
    return `기본 한국어 목소리 ${spk + 1}`;
  }, [settings]);

  const renderDetailSubview = (targetView: SettingsSubview, embedded: boolean) => {
    if (targetView === 'inference') {
      return (
        <InferenceEquipView
          settings={settings}
          models={models}
          presets={presets}
          activePresetId={activePresetId}
          personas={personas}
          activePersonaId={activePersonaId}
          onUpdateSettings={onUpdateSettings}
          onSelectPreset={onSelectPreset}
          onSelectPersona={onSelectPersona}
          onOpenModelHub={onOpenModelHub}
          onOpenServerHub={onOpenServerHub}
          onOpenPresets={onOpenPresets}
          onOpenProfile={onOpenPersonas}
          onBack={() => setSubview('home')}
          embeddedInSplitLayout={embedded}
        />
      );
    }

    if (targetView === 'voice') {
      return (
        <VoiceSimpleSettingsView
          settings={settings}
          activeCharacter={activeCharacter}
          onUpdateSettings={onUpdateSettings}
          onUpdateCharacter={onUpdateCharacter}
          onOpenVoiceStudio={onOpenVoiceStudio}
          onBack={() => setSubview('home')}
          embeddedInSplitLayout={embedded}
        />
      );
    }

    if (targetView === 'permissions') {
      return (
        <MiniAppPermissionsView
          cartridges={cartridges}
          onSetCartridgeMounted={onSetCartridgeMounted}
          onBack={() => setSubview('home')}
          embeddedInSplitLayout={embedded}
        />
      );
    }

    if (targetView === 'theme_general') {
      return (
        <ThemeGeneralSettingsView
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onBack={() => setSubview('home')}
          embeddedInSplitLayout={embedded}
        />
      );
    }

    if (targetView === 'chat_style') {
      return (
        <ChatStyleSettingsView
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onBack={() => setSubview('home')}
          embeddedInSplitLayout={embedded}
        />
      );
    }

    if (targetView === 'data_backup') {
      return (
        <DataBackupUpdateSettingsView
          settings={settings}
          messageCount={messageCount}
          onExportBackup={onExportBackup}
          onImportBackup={onImportBackup}
          onClearHistory={onClearHistory}
          onBack={() => setSubview('home')}
          embeddedInSplitLayout={embedded}
        />
      );
    }

    if (targetView === 'advanced') {
      return (
        <AdvancedCompactSettingsView
          settings={settings}
          models={models}
          modelCount={modelCount}
          messageCount={messageCount}
          ltmSettings={ltmSettings}
          ltmMemoryCount={ltmMemoryCount}
          onUpdateSettings={onUpdateSettings}
          onUpdateLtmSettings={onUpdateLtmSettings}
          onOpenLtmView={onOpenLtmView}
          onOpenModelHub={onOpenModelHub}
          onOpenSdStudio={onOpenSdStudio}
          onOpenHwAccel={onOpenHwAccel}
          onBack={() => setSubview('home')}
          embeddedInSplitLayout={embedded}
        />
      );
    }

    return null;
  };

  if (isDesktopSplit) {
    const activeSplitView: SettingsSubview = subview === 'home' ? 'inference' : subview;
    return (
      <div
        data-testid="settings-split-layout"
        className="h-full flex flex-col overflow-hidden"
      >
        <header className="sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
          <div className="w-full h-13 px-6 flex items-center justify-between gap-2">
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
          </div>
        </header>

        <div className="flex-1 min-h-0 flex overflow-hidden">
          <aside className="w-[290px] xl:w-[320px] shrink-0 border-r border-[var(--kora-border)] bg-[var(--kora-surface-1)]/35 overflow-hidden">
            <SettingsHomeView
              variant="sidebar"
              activeSubview={activeSplitView}
              settings={settings}
              modelSummary={modelSummary}
              voiceSummary={voiceSummary}
              installedMiniAppCount={installedMiniAppCount}
              onBack={onBack}
              onNavigateSubview={setSubview}
              onOpenServerHub={onOpenServerHub}
              onOpenHwAccel={onOpenHwAccel}
            />
          </aside>
          <main className="flex-1 min-w-0 min-h-0 overflow-hidden">
            {renderDetailSubview(activeSplitView, true)}
          </main>
        </div>
      </div>
    );
  }

  if (subview !== 'home') {
    return <>{renderDetailSubview(subview, false)}</>;
  }

  return (
    <SettingsHomeView
      settings={settings}
      modelSummary={modelSummary}
      voiceSummary={voiceSummary}
      installedMiniAppCount={installedMiniAppCount}
      onBack={onBack}
      onNavigateSubview={setSubview}
      onOpenServerHub={onOpenServerHub}
      onOpenHwAccel={onOpenHwAccel}
    />
  );
};
