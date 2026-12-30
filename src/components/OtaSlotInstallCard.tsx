import React, { useState } from 'react';
import { CloudDownload, Home, Loader2, Store } from 'lucide-react';
import {
  installRonaModuleFromOta,
  loadCachedOtaModuleCatalog,
  refreshOtaModuleCatalog,
} from '../sdk/ronaExtensionStore';
import type { RonaModuleSlot, RonaOtaModuleCatalogEntry } from '../sdk/ronaSdkTypes';
import { startGlobalModuleOtaInstall } from '../utils/componentUpdater';

function formatPackageSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export interface OtaSlotInstallCardProps {
  slot: RonaModuleSlot;
  title: string;
  description: string;
  isBuiltinFeature?: boolean;
  onInstallBuiltin?: () => void;
  onGoHome: () => void;
  onOpenStore: () => void;
}

export const OtaSlotInstallCard: React.FC<OtaSlotInstallCardProps> = ({
  slot,
  title,
  description,
  isBuiltinFeature = false,
  onInstallBuiltin,
  onGoHome,
  onOpenStore,
}) => {
  const matchesSlot = (candidate?: string | null) =>
    candidate === slot ||
    (slot === 'model_hub' && candidate === 'model-hub') ||
    (slot === 'model-hub' && candidate === 'model_hub');

  const [entry, setEntry] = useState<RonaOtaModuleCatalogEntry | null>(() => {
    const cached = loadCachedOtaModuleCatalog()?.modules || [];
    return cached.find((m) => matchesSlot(m.slot)) || null;
  });
  const [installing, setInstalling] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleOneTapInstall = async () => {
    if (isBuiltinFeature && onInstallBuiltin) {
      onInstallBuiltin();
      return;
    }
    if (installing) return;
    setInstalling(true);
    setErrorMsg(null);
    setStatusText('모듈 정보를 확인하는 중입니다...');
    try {
      let target = entry;
      if (!target) {
        const cat = await refreshOtaModuleCatalog();
        target = cat.modules.find((m) => matchesSlot(m.slot)) || null;
        if (target) setEntry(target);
      }
      if (!target) {
        throw new Error(`${title} 모듈 정보를 카탈로그에서 찾지 못했습니다.`);
      }
      await startGlobalModuleOtaInstall(
        target.id,
        target.name,
        () => installRonaModuleFromOta(target!, (msg) => setStatusText(msg)),
        (rec) => `${rec.name} 설치가 완료되었습니다.`
      );
      setStatusText(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '모듈 설치에 실패했습니다.');
      setStatusText(null);
    } finally {
      setInstalling(false);
    }
  };

  const sizeLabel = formatPackageSize(entry?.sizeBytes);

  return (
    <div className="kora-studio-canvas flex-1 flex items-center justify-center p-5">
      <div className="kora-surface max-w-sm w-full rounded-[22px] p-5 text-center space-y-4">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] flex items-center justify-center">
          <CloudDownload className="w-6 h-6" strokeWidth={1.75} />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-base font-bold text-[var(--kora-text)]">
            {title} 미니앱이 설치되어 있지 않습니다
          </h2>
          <p className="text-xs text-[var(--kora-text-secondary)] leading-relaxed">
            {description}
          </p>
          {!isBuiltinFeature && (sizeLabel || entry?.latestVersion) && (
            <p className="text-[12px] font-mono text-[var(--kora-text-muted)] tabular-nums">
              {entry?.latestVersion ? `최신 v${entry.latestVersion}` : ''}
              {entry?.latestVersion && sizeLabel ? ' · ' : ''}
              {sizeLabel}
            </p>
          )}
        </div>

        {statusText && (
          <p className="text-xs text-sky-600 dark:text-sky-300 font-medium">{statusText}</p>
        )}
        {errorMsg && (
          <p className="text-xs text-rose-600 dark:text-rose-300 font-medium">{errorMsg}</p>
        )}

        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={installing}
            onClick={() => void handleOneTapInstall()}
            className="kora-btn-primary kora-press w-full h-11 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-55"
          >
            {installing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CloudDownload className="w-4 h-4" />
            )}
            <span>{installing ? '설치하는 중...' : `${title} 바로 설치하고 열기`}</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onGoHome}
              className="kora-btn-glass h-9 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1"
            >
              <Home className="w-3.5 h-3.5" />
              <span>홈으로</span>
            </button>
            <button
              type="button"
              onClick={onOpenStore}
              className="kora-btn-glass h-9 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1"
            >
              <Store className="w-3.5 h-3.5" />
              <span>스토어</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
