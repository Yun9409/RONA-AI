import React, { useEffect, useState } from 'react';
import { ChevronsDownUp, ChevronsUpDown, Power, Server } from 'lucide-react';
import type { CharacterCard, EngineSettings } from '../types/studio';
import { isDesktopApp } from '../utils/desktopBridgeAdapter';
import { isNativeAndroidApp, stopMobileNode } from '../utils/nativeBridge';
import {
  buildMobileServerIntegrationPatch,
  getMobileServerIntegrationMode,
  hasPcServerConfigured,
  hasPcServerSyncConfigured,
  isPcServerFeatureEnabled,
  type MobileServerIntegrationMode,
} from '../utils/pcServerClient';
import { CollapsibleBlock } from './CollapsibleBlock';
import { WorkspaceOutlineIcon } from './CartridgeIcon';
import { DesktopSettingsCard } from './DesktopSettingsCard';
import { MobileNodeSettingsCard } from './MobileNodeSettingsCard';
import { DataSyncSettingsCard } from './DataSyncSettingsCard';
import { PcServerRemoteUpdateCard } from './PcServerRemoteUpdateCard';
import { PcServerConnectionCard, PcServerSettingsPanel } from './PcServerSettingsPanel';
import { MobileNodeShareCard } from './MobileNodeShareCard';
import {
  PcServerModelDirsCard,
  PcServerNetworkCard,
  PcServerRuntimeCard,
} from './PcServerAdminCards';

interface ServerHubViewProps {
  active?: boolean;
  settings: EngineSettings;
  activeCharacter?: Pick<CharacterCard, 'id' | 'name' | 'voiceProfile' | 'emotionVoiceSamples'> | null;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
}

const MOBILE_MODE_OPTIONS: ReadonlyArray<{
  mode: MobileServerIntegrationMode;
  label: string;
}> = [
  { mode: 'off', label: '꺼짐' },
  { mode: 'sync_only', label: '데이터 동기화만' },
  { mode: 'full', label: '전체 연동' },
];

export const ServerHubView: React.FC<ServerHubViewProps> = ({
  active = true,
  settings,
  activeCharacter,
  onUpdateSettings,
}) => {
  const isDesktop = isDesktopApp();
  const mobileMode = getMobileServerIntegrationMode(settings);
  const serverEnabled = isPcServerFeatureEnabled(settings);
  const syncOnlyMode = !isDesktop && mobileMode === 'sync_only';
  const serverConfigured = hasPcServerConfigured(settings);
  const syncConfigured = hasPcServerSyncConfigured(settings);
  const showMobileCards = isDesktop || mobileMode !== 'off';
  const showEmbeddedServerSettings = isDesktop || (serverEnabled && serverConfigured);
  const [openBlocks, setOpenBlocks] = useState({
    desktop: false,
    mobileNode: false,
    pcConn: !isDesktop && mobileMode !== 'off' && !syncConfigured,
    sync: false,
    mobileShare: false,
    modelDirs: false,
    runtime: false,
    llmEngine: false,
    sdEngine: false,
    network: false,
    remoteUpdate: false,
  });

  useEffect(() => {
    if (!isDesktop && mobileMode !== 'off' && !syncConfigured) {
      setOpenBlocks((prev) => (prev.pcConn ? prev : { ...prev, pcConn: true }));
    }
  }, [isDesktop, mobileMode, syncConfigured]);

  const handleSelectMobileMode = (nextMode: MobileServerIntegrationMode) => {
    if (nextMode === mobileMode) return;
    onUpdateSettings(buildMobileServerIntegrationPatch(nextMode));
    if (isNativeAndroidApp() && nextMode !== 'full') {
      void stopMobileNode().catch(() => undefined);
    }
  };

  const activeKeys: Array<keyof typeof openBlocks> = !showMobileCards
    ? []
    : syncOnlyMode
      ? (['pcConn', 'sync'] as const)
      : [
          ...(isDesktop
            ? (['desktop', 'mobileNode', 'sync'] as const)
            : (['pcConn', 'sync', 'mobileShare'] as const)),
          ...(showEmbeddedServerSettings
            ? (['modelDirs', 'runtime', 'llmEngine', 'sdEngine', 'network'] as const)
            : []),
          'remoteUpdate',
        ];

  const allOpen = activeKeys.every((k) => openBlocks[k]);

  const toggleAll = () => {
    const next = !allOpen;
    setOpenBlocks((prev) => {
      const updated = { ...prev };
      for (const k of activeKeys) {
        updated[k] = next;
      }
      return updated;
    });
  };

  const llmModelSummary =
    settings.pcServerLlmModelLabel || settings.pcServerLlmModelId || '기본 LLM · MoE · 컨텍스트 · 프리셋';
  const sdModelSummary = [
    settings.pcServerSdModelLabel || settings.pcServerSdModelId || '기본 SD 체크포인트',
    settings.pcServerSdUpscalerModel ? `업스케일러 ${settings.pcServerSdUpscalerModel}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const mobileStatusSummary =
    mobileMode === 'full'
      ? serverConfigured
        ? '전체 연동 · PC AI 추론, 모바일 노드 공유, 데이터 동기화 사용 가능'
        : '전체 연동 · 아래에서 PC 서버 주소를 입력하세요'
      : mobileMode === 'sync_only'
        ? syncConfigured
          ? '데이터 동기화만 · PC AI 추론과 모바일 노드 공유는 끄고 저장 데이터만 동기화'
          : '데이터 동기화만 · 아래에서 PC 서버 주소를 입력하세요'
        : '꺼짐 · 기기 온디바이스 기능만 사용';

  return (
    <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      <div className="max-w-3xl lg:max-w-[1040px] xl:max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-8 pt-5 pb-12 sm:py-7 space-y-4">
        <div className="flex items-center justify-between gap-3 px-0.5">
          <div className="flex items-center gap-3 min-w-0">
            <WorkspaceOutlineIcon accent="var(--kora-accent)" size="vault">
              <Server className="w-5 h-5" strokeWidth={1.85} />
            </WorkspaceOutlineIcon>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-semibold tracking-tight text-[var(--kora-text)] truncate">
                서버 · 기기 연동
              </h1>
              <p className="text-xs text-[var(--kora-text-muted)] leading-snug">
                {isDesktop
                  ? '로컬 CUDA · 모바일 노드 · 동기화 · 서버 전체 설정'
                  : 'PC 서버 · 노드 공유 · 동기화 · 원격 서버 관리'}
              </p>
            </div>
          </div>

          {activeKeys.length > 0 && (
          <button
            type="button"
            onClick={toggleAll}
            className="kora-btn-glass h-9 px-3 rounded-xl text-xs font-semibold leading-none text-[var(--kora-text)] flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {allOpen ? (
              <>
                <ChevronsDownUp className="w-3.5 h-3.5 shrink-0" />
                모두 접기
              </>
            ) : (
              <>
                <ChevronsUpDown className="w-3.5 h-3.5 shrink-0" />
                모두 펼치기
              </>
            )}
          </button>
          )}
        </div>

        {!isDesktop && (
          <div
            className="rona-glass-card rounded-2xl p-4 space-y-3"
            data-testid="server-integration-master-card"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  mobileMode !== 'off'
                    ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                    : 'bg-slate-500/12 text-[var(--kora-text-muted)]'
                }`}
              >
                <Power className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--kora-text)]">서버 연동 모드</p>
                <p className="text-xs text-[var(--kora-text-muted)] leading-snug">
                  {mobileStatusSummary}
                </p>
              </div>
            </div>

            <div
              role="radiogroup"
              aria-label="모바일 서버 연동 모드"
              data-testid="server-integration-mode-selector"
              className="grid grid-cols-3 gap-1.5"
            >
              {MOBILE_MODE_OPTIONS.map((opt) => {
                const selected = mobileMode === opt.mode;
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-testid={`server-integration-mode-${opt.mode}`}
                    onClick={() => handleSelectMobileMode(opt.mode)}
                    className={`kora-press min-h-[42px] px-2.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors flex items-center justify-center ${
                      selected
                        ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] shadow-sm'
                        : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {mobileMode === 'off' && (
              <p className="text-xs leading-relaxed text-[var(--kora-text-muted)] border-t border-[var(--kora-border)] pt-2.5">
                PC 서버 연결, 데이터 동기화, 모바일 노드 공유가 모두 꺼져 있습니다. 이미지 생성 시 백그라운드 실행 유지는 정상 작동합니다.
              </p>
            )}
            {mobileMode === 'sync_only' && (
              <p className="text-xs leading-relaxed text-[var(--kora-text-muted)] border-t border-[var(--kora-border)] pt-2.5">
                PC LLM · 이미지 · 음성 · 임베딩 추론과 모바일 노드 공유는 중지되고, 캐릭터·채팅·장기기억·프리셋·갤러리 등 저장 데이터 동기화만 연결됩니다.
              </p>
            )}
          </div>
        )}

        {showMobileCards && (
        <div className="space-y-3" data-testid="server-hub-accordions">
          {isDesktop ? (
            <>
              <DesktopSettingsCard
                settings={settings}
                active={active}
                open={openBlocks.desktop}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, desktop: v }))}
              />
              <MobileNodeSettingsCard
                settings={settings}
                activeCharacter={activeCharacter}
                onUpdateSettings={onUpdateSettings}
                open={openBlocks.mobileNode}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, mobileNode: v }))}
              />
              <DataSyncSettingsCard
                settings={settings}
                open={openBlocks.sync}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, sync: v }))}
              />
            </>
          ) : (
            <>
              <PcServerConnectionCard
                settings={settings}
                onUpdateSettings={onUpdateSettings}
                open={openBlocks.pcConn}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, pcConn: v }))}
              />
              <DataSyncSettingsCard
                settings={settings}
                open={openBlocks.sync}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, sync: v }))}
              />
              {!syncOnlyMode && (
                <MobileNodeShareCard
                  open={openBlocks.mobileShare}
                  onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, mobileShare: v }))}
                />
              )}
            </>
          )}

          {/* PC 서버 전체 설정 (기존 Web UI 설정 통합) */}
          {showEmbeddedServerSettings && (
            <div className="pt-2 space-y-3" data-testid="server-hub-admin-section">
              <div className="px-1 flex items-center justify-between gap-2">
                <p className="text-[12px] font-semibold tracking-wide text-[var(--kora-text-muted)]">
                  PC 서버 상세 설정
                </p>
                <span className="text-[12px] text-[var(--kora-text-muted)]">
                  경로 · 런타임 · LLM/MoE · SD · 보안
                </span>
              </div>

              <PcServerModelDirsCard
                settings={settings}
                open={openBlocks.modelDirs}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, modelDirs: v }))}
              />

              <PcServerRuntimeCard
                settings={settings}
                active={active}
                open={openBlocks.runtime}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, runtime: v }))}
              />

              <CollapsibleBlock
                title="PC LLM · MoE 엔진 설정"
                subtitle={llmModelSummary}
                defaultOpen={false}
                open={openBlocks.llmEngine}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, llmEngine: v }))}
                headerRight={
                  <span className="px-2.5 py-0.5 rounded-full text-[12px] font-semibold bg-slate-500/12 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    LLM · MoE
                  </span>
                }
              >
                <div className="pt-2" data-testid="pc-server-llm-moe-card">
                  <PcServerSettingsPanel
                    mode="llm"
                    settings={settings}
                    onUpdateSettings={onUpdateSettings}
                    hideConnectionBlock
                    hideServerHubShortcut
                  />
                </div>
              </CollapsibleBlock>

              <CollapsibleBlock
                title="PC 이미지 · 업스케일러 설정"
                subtitle={sdModelSummary}
                defaultOpen={false}
                open={openBlocks.sdEngine}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, sdEngine: v }))}
                headerRight={
                  <span className="px-2.5 py-0.5 rounded-full text-[12px] font-semibold bg-slate-500/12 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    SD · 업스케일러
                  </span>
                }
              >
                <div className="pt-2" data-testid="pc-server-sd-upscaler-card">
                  <PcServerSettingsPanel
                    mode="image"
                    settings={settings}
                    onUpdateSettings={onUpdateSettings}
                    hideConnectionBlock
                    hideServerHubShortcut
                  />
                </div>
              </CollapsibleBlock>

              <PcServerNetworkCard
                settings={settings}
                onUpdateSettings={onUpdateSettings}
                open={openBlocks.network}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, network: v }))}
              />
            </div>
          )}

          {!syncOnlyMode && (
            <PcServerRemoteUpdateCard
              settings={settings}
              open={openBlocks.remoteUpdate}
              onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, remoteUpdate: v }))}
            />
          )}
        </div>
        )}
      </div>
    </div>
  );
};
