import React, { useEffect, useState } from 'react';
import { ChevronsDownUp, ChevronsUpDown, Power, Server } from 'lucide-react';
import type { EngineSettings } from '../types/studio';
import { isDesktopApp } from '../utils/desktopBridgeAdapter';
import { hasPcServerConfigured, isPcServerFeatureEnabled } from '../utils/pcServerClient';
import { CollapsibleBlock } from './CollapsibleBlock';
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
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
}

export const ServerHubView: React.FC<ServerHubViewProps> = ({
  settings,
  onUpdateSettings,
}) => {
  const isDesktop = isDesktopApp();
  const serverEnabled = isPcServerFeatureEnabled(settings);
  const serverConfigured = hasPcServerConfigured(settings);
  const showEmbeddedServerSettings = isDesktop || (serverEnabled && serverConfigured);
  const [openBlocks, setOpenBlocks] = useState({
    desktop: false,
    mobileNode: false,
    pcConn: !isDesktop && serverEnabled && !serverConfigured,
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
    if (!isDesktop && serverEnabled && !serverConfigured) {
      setOpenBlocks((prev) => (prev.pcConn ? prev : { ...prev, pcConn: true }));
    }
  }, [isDesktop, serverEnabled, serverConfigured]);

  const activeKeys: Array<keyof typeof openBlocks> = !isDesktop && !serverEnabled
    ? []
    : [
        ...(isDesktop ? (['desktop', 'mobileNode', 'sync'] as const) : (['pcConn', 'sync', 'mobileShare'] as const)),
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

  return (
    <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-5 pb-12 sm:py-7 space-y-4">
        <div className="flex items-center justify-between gap-3 px-0.5">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-10 h-10 rounded-[13px] flex items-center justify-center shrink-0"
              style={{
                backgroundColor: 'color-mix(in srgb, #0284C7 14%, transparent)',
                border: '1px solid color-mix(in srgb, #0284C7 26%, transparent)',
                color: '#0284C7',
              }}
            >
              <Server className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-semibold tracking-tight text-[var(--kora-text)] truncate">
                서버 · 기기 연동
              </h1>
              <p className="text-xs text-[var(--kora-text-muted)] truncate">
                {isDesktop
                  ? '내장 CUDA · 모바일 노드 · 동기화 · 서버 전체 설정'
                  : 'PC 서버 · 노드 공유 · 동기화 · 원격 서버 관리'}
              </p>
            </div>
          </div>

          {activeKeys.length > 0 && (
          <button
            type="button"
            onClick={toggleAll}
            className="kora-btn-glass min-h-[38px] px-3 rounded-xl text-xs font-semibold leading-none text-slate-700 dark:text-slate-100 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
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
            className="kora-glass-card rounded-2xl p-4 space-y-3"
            data-testid="server-integration-master-card"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    serverEnabled
                      ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
                      : 'bg-slate-500/12 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Power className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[var(--kora-text)]">서버 연동</p>
                  <p className="text-xs text-[var(--kora-text-muted)] truncate">
                    {serverEnabled
                      ? serverConfigured
                        ? '켜짐 · PC 서버 연결 및 동기화 사용 가능'
                        : '켜짐 · 아래에서 PC 서버 주소를 입력하세요'
                      : '꺼짐 · 기기 온디바이스 기능만 사용'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={serverEnabled}
                aria-label="서버 연동 전환"
                data-testid="server-integration-master-toggle"
                onClick={() => onUpdateSettings({ pcServerEnabled: !serverEnabled })}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                  serverEnabled ? 'bg-sky-500' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                    serverEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
            {!serverEnabled && (
              <p className="text-xs leading-relaxed text-[var(--kora-text-muted)] rounded-xl bg-slate-900/[0.03] dark:bg-white/[0.04] px-3 py-2.5">
                PC 서버 연결, 데이터 동기화, 모바일 노드 대기 및 서버 알림이 모두 꺼져 있습니다. 이미지 생성 시 백그라운드 실행 유지는 정상 작동합니다.
              </p>
            )}
          </div>
        )}

        {(isDesktop || serverEnabled) && (
        <div className="space-y-3" data-testid="server-hub-accordions">
          {isDesktop ? (
            <>
              <DesktopSettingsCard
                settings={settings}
                open={openBlocks.desktop}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, desktop: v }))}
              />
              <MobileNodeSettingsCard
                settings={settings}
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
              <MobileNodeShareCard
                open={openBlocks.mobileShare}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, mobileShare: v }))}
              />
            </>
          )}

          {/* 내장 PC 서버 전체 설정 (기존 Web UI 설정 통합) */}
          {showEmbeddedServerSettings && (
            <div className="pt-2 space-y-3" data-testid="server-hub-admin-section">
              <div className="px-1 flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold tracking-wide text-[var(--kora-text-muted)]">
                  PC 서버 상세 설정
                </p>
                <span className="text-[11px] text-[var(--kora-text-muted)]">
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
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-500/12 text-slate-600 dark:text-slate-300 whitespace-nowrap">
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
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-500/12 text-slate-600 dark:text-slate-300 whitespace-nowrap">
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

          <PcServerRemoteUpdateCard
            settings={settings}
            open={openBlocks.remoteUpdate}
            onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, remoteUpdate: v }))}
          />
        </div>
        )}
      </div>
    </div>
  );
};
