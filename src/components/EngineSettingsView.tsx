import React, { useEffect, useMemo, useState } from 'react';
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
import { SettingsHomeView, type SettingsSubview } from './settings/SettingsHomeView';
import { ProfileEditView } from './settings/ProfileEditView';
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
  return 'home';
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
  const [subview, setSubview] = useState<SettingsSubview>(() => mapInitialSection(initialSection));
  const [installedMiniAppCount, setInstalledMiniAppCount] = useState<number>(
    () => getInstalledRonaModules().length
  );

  useEffect(() => {
    setSubview(mapInitialSection(initialSection));
  }, [initialSection]);

  useEffect(() => {
    return subscribeRonaModules((mods) => {
      setInstalledMiniAppCount(mods.length);
    });
  }, []);

  useOverlayBackHandler(subview !== 'home', () => setSubview('home'));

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

  if (subview === 'profile') {
    return (
      <ProfileEditView
        settings={settings}
        personas={personas}
        activePersonaId={activePersonaId}
        onSelectPersona={onSelectPersona}
        onAddPersona={onAddPersona}
        onUpdatePersona={onUpdatePersona}
        onDeletePersona={onDeletePersona}
        onUpdateSettings={onUpdateSettings}
        onBack={() => setSubview('home')}
      />
    );
  }

  if (subview === 'inference') {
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
        onOpenProfile={() => setSubview('profile')}
        onBack={() => setSubview('home')}
      />
    );
  }

  if (subview === 'voice') {
    return (
      <VoiceSimpleSettingsView
        settings={settings}
        activeCharacter={activeCharacter}
        onUpdateSettings={onUpdateSettings}
        onUpdateCharacter={onUpdateCharacter}
        onOpenVoiceStudio={onOpenVoiceStudio}
        onBack={() => setSubview('home')}
      />
    );
  }

  if (subview === 'permissions') {
    return <MiniAppPermissionsView onBack={() => setSubview('home')} />;
  }

  if (subview === 'advanced') {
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
      />
    );
  }

  return (
    <SettingsHomeView
      settings={settings}
      profileSummary={profileSummary}
      modelSummary={modelSummary}
      voiceSummary={voiceSummary}
      installedMiniAppCount={installedMiniAppCount}
      messageCount={messageCount}
      onBack={onBack}
      onNavigateSubview={setSubview}
      onUpdateSettings={onUpdateSettings}
      onExportBackup={onExportBackup}
      onImportBackup={onImportBackup}
      onClearHistory={onClearHistory}
      onClearSavedTokens={onClearSavedTokens}
      onOpenServerHub={onOpenServerHub}
      onOpenHwAccel={onOpenHwAccel}
    />
  );
};
