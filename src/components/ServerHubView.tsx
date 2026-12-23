import React, { useState } from 'react';
import { ChevronsDownUp, ChevronsUpDown, Server } from 'lucide-react';
import type { EngineSettings } from '../types/studio';
import { isDesktopApp } from '../utils/desktopBridgeAdapter';
import { DesktopSettingsCard } from './DesktopSettingsCard';
import { MobileNodeSettingsCard } from './MobileNodeSettingsCard';
import { DataSyncSettingsCard } from './DataSyncSettingsCard';
import { PcServerRemoteUpdateCard } from './PcServerRemoteUpdateCard';
import { PcServerConnectionCard } from './PcServerSettingsPanel';
import { MobileNodeShareCard } from './MobileNodeShareCard';

interface ServerHubViewProps {
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
}

export const ServerHubView: React.FC<ServerHubViewProps> = ({
  settings,
  onUpdateSettings,
}) => {
  const isDesktop = isDesktopApp();
  const [openBlocks, setOpenBlocks] = useState({
    desktop: false,
    mobileNode: false,
    pcConn: false,
    sync: false,
    mobileShare: false,
    remoteUpdate: false,
  });

  const activeKeys: Array<keyof typeof openBlocks> = isDesktop
    ? ['desktop', 'mobileNode', 'sync', 'remoteUpdate']
    : ['pcConn', 'sync', 'mobileShare', 'remoteUpdate'];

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
                  ? '내장 CUDA · 모바일 노드 · 동기화'
                  : 'PC 서버 · 노드 공유 · 동기화'}
              </p>
            </div>
          </div>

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
        </div>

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
              <PcServerRemoteUpdateCard
                settings={settings}
                open={openBlocks.remoteUpdate}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, remoteUpdate: v }))}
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
              <PcServerRemoteUpdateCard
                settings={settings}
                open={openBlocks.remoteUpdate}
                onOpenChange={(v) => setOpenBlocks((p) => ({ ...p, remoteUpdate: v }))}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
};
