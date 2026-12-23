import React, { useEffect, useMemo, useState } from 'react';
import { Zap } from 'lucide-react';
import type { EngineSettings } from '../types/studio';
import {
  isDesktopApp,
  isNativeAndroidApp,
  KoraOnDevice,
  type OnDeviceEngineStatus,
} from '../utils/nativeBridge';
import {
  getHwAccelModuleState,
  subscribeHwAccelModule,
  uninstallHwAccelModule,
  type HwAccelModuleState,
} from '../utils/hwAccelModuleStore';
import {
  getSelectedSdModelConfig,
  resolveSdStudioSettings,
  syncSdModelsRegistry,
} from '../utils/sdStudioHelpers';
import { HexagonMoeSettingsModule } from './HexagonMoeSettingsModule';

interface HwAccelHubViewProps {
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onUninstalled?: () => void;
}

export const HwAccelHubView: React.FC<HwAccelHubViewProps> = ({
  settings,
  onUpdateSettings,
  onUninstalled,
}) => {
  const isDesktop = isDesktopApp();
  const isNative = isNativeAndroidApp();
  const [hwAccelMod, setHwAccelMod] = useState<HwAccelModuleState>(() =>
    getHwAccelModuleState()
  );
  const [engineStatus, setEngineStatus] = useState<OnDeviceEngineStatus | null>(null);

  useEffect(() => subscribeHwAccelModule(setHwAccelMod), []);

  useEffect(() => {
    if (!isNative) return;
    let active = true;
    void KoraOnDevice.getEngineStatus()
      .then((s) => {
        if (active) setEngineStatus(s);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isNative]);

  const sdStudio = useMemo(() => resolveSdStudioSettings(settings.sdStudio), [settings.sdStudio]);
  const selectedSdModel = useMemo(
    () => getSelectedSdModelConfig(settings),
    [settings]
  );

  if (isDesktop || !hwAccelMod.installed) {
    return (
      <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-8 pb-12">
          <div className="kora-surface rounded-3xl p-6 text-center space-y-2">
            <Zap className="w-6 h-6 mx-auto text-[#3B9EFF]" />
            <p className="text-sm font-semibold text-[var(--kora-text)]">
              Hexagon · MoE 모듈이 설치되어 있지 않습니다
            </p>
            <p className="text-xs text-[var(--kora-text-muted)]">
              모바일 기기의 앱 관리 또는 AI 엔진 설정에서 모듈을 설치하면 사용할 수 있습니다.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="kora-studio-canvas flex-1 overflow-y-auto overscroll-contain">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-5 pb-12 sm:py-7 space-y-4">
        <div className="flex items-center gap-3 px-0.5">
          <div
            className="w-10 h-10 rounded-[13px] flex items-center justify-center shrink-0"
            style={{
              backgroundColor: 'color-mix(in srgb, #3B9EFF 14%, transparent)',
              border: '1px solid color-mix(in srgb, #3B9EFF 26%, transparent)',
              color: '#3B9EFF',
            }}
          >
            <Zap className="w-5 h-5" strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-semibold tracking-tight text-[var(--kora-text)] truncate">
              Hexagon · MoE
            </h1>
            <p className="text-xs text-[var(--kora-text-muted)] truncate">
              Hexagon NPU 가속 · MoE 전문가 오프로드
            </p>
          </div>
        </div>

        <HexagonMoeSettingsModule
          settings={settings}
          engineStatus={engineStatus}
          selectedSdModel={selectedSdModel}
          onUpdateSettings={onUpdateSettings}
          onSelectSdBackend={
            selectedSdModel
              ? (backend) => {
                  const nextModels = sdStudio.models.map((m) =>
                    m.id === selectedSdModel.id ? { ...m, backend } : m
                  );
                  onUpdateSettings({
                    sdStudio: {
                      ...sdStudio,
                      models: nextModels,
                    },
                  });
                  syncSdModelsRegistry(nextModels, settings.activeLoras || []);
                }
              : undefined
          }
          onUpdateSdDevices={
            selectedSdModel
              ? (devices) => {
                  const nextModels = sdStudio.models.map((m) =>
                    m.id === selectedSdModel.id ? { ...m, devices } : m
                  );
                  onUpdateSettings({
                    sdStudio: {
                      ...sdStudio,
                      models: nextModels,
                    },
                  });
                  syncSdModelsRegistry(nextModels, settings.activeLoras || []);
                }
              : undefined
          }
          onUninstallModule={() => {
            uninstallHwAccelModule();
            if (settings.llamaAccelerator === 'hexagon') {
              onUpdateSettings({ llamaAccelerator: 'auto' });
            }
            onUninstalled?.();
          }}
        />
      </div>
    </div>
  );
};
