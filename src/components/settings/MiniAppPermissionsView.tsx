import React, { useEffect, useState } from 'react';
import { ArrowLeft, Globe, Plus, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import {
  getInstalledRonaModules,
  setRonaModuleEnabled,
  subscribeRonaModules,
} from '../../sdk/ronaExtensionStore';
import type { RonaInstalledModuleRecord } from '../../sdk/ronaSdkTypes';

const ALLOWED_ORIGINS_KEY = 'rona_miniapp_allowed_origins_v1';
const ALLOW_ALL_ORIGINS_KEY = 'rona_miniapp_allow_all_origins_v1';

const DEFAULT_ALLOWED_ORIGINS: string[] = [
  'https://github.com',
  'https://raw.githubusercontent.com',
  'https://huggingface.co',
  'https://api.elevenlabs.io',
];

export function loadMiniAppAllowAllOrigins(): boolean {
  try {
    return localStorage.getItem(ALLOW_ALL_ORIGINS_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveMiniAppAllowAllOrigins(allowAll: boolean): void {
  try {
    localStorage.setItem(ALLOW_ALL_ORIGINS_KEY, allowAll ? 'true' : 'false');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('rona:miniapp-network-policy-changed'));
    }
  } catch {
    /* ignore */
  }
}

export function loadMiniAppAllowedOrigins(): string[] {
  try {
    const raw = localStorage.getItem(ALLOWED_ORIGINS_KEY);
    if (!raw) return [...DEFAULT_ALLOWED_ORIGINS];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const cleaned = parsed
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => x.trim());
      return cleaned.length > 0 ? cleaned : [...DEFAULT_ALLOWED_ORIGINS];
    }
  } catch {
    /* ignore storage error */
  }
  return [...DEFAULT_ALLOWED_ORIGINS];
}

export function isMiniAppOriginAllowed(url: string): boolean {
  if (loadMiniAppAllowAllOrigins()) return true;
  try {
    const origin = new URL(url).origin;
    return loadMiniAppAllowedOrigins().includes(origin);
  } catch {
    return false;
  }
}

function saveMiniAppAllowedOrigins(list: string[]): void {
  try {
    localStorage.setItem(ALLOWED_ORIGINS_KEY, JSON.stringify(list));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('rona:miniapp-network-policy-changed'));
    }
  } catch {
    /* ignore */
  }
}

import type { KoraCartridge } from '../../types/cartridge';
import { BUILTIN_CORE_MINIAPP_IDS } from '../../utils/cartridgeStore';

interface MiniAppPermissionsViewProps {
  onBack: () => void;
  cartridges?: KoraCartridge[];
  onSetCartridgeMounted?: (id: string, mounted: boolean) => void;
  embeddedInSplitLayout?: boolean;
}

export const MiniAppPermissionsView: React.FC<MiniAppPermissionsViewProps> = ({
  onBack,
  cartridges = [],
  onSetCartridgeMounted,
  embeddedInSplitLayout = false,
}) => {
  const [allowAllOrigins, setAllowAllOrigins] = useState<boolean>(loadMiniAppAllowAllOrigins);
  const [origins, setOrigins] = useState<string[]>(loadMiniAppAllowedOrigins);
  const [draft, setDraft] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [installedModules, setInstalledModules] = useState<RonaInstalledModuleRecord[]>(() =>
    getInstalledRonaModules().filter(
      (m) => m.moduleId !== 'rona-mod-device-sync' && m.slot !== 'device_sync'
    )
  );

  useEffect(() => {
    return subscribeRonaModules((mods) => {
      setInstalledModules(
        mods.filter((m) => m.moduleId !== 'rona-mod-device-sync' && m.slot !== 'device_sync')
      );
    });
  }, []);

  const builtinCoreMiniApps = cartridges.filter((c) => BUILTIN_CORE_MINIAPP_IDS.has(c.id));
  const totalMiniAppSwitchCount = installedModules.length + builtinCoreMiniApps.length;

  const handleToggleAllowAll = () => {
    const next = !allowAllOrigins;
    setAllowAllOrigins(next);
    saveMiniAppAllowAllOrigins(next);
  };

  const handleAdd = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    try {
      const parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        setErrorMsg('올바른 웹 주소를 입력해 주세요.');
        return;
      }
      const normalized = parsed.origin;
      if (origins.includes(normalized)) {
        setErrorMsg('이미 등록된 허용 주소입니다.');
        return;
      }
      const next = [...origins, normalized];
      setOrigins(next);
      saveMiniAppAllowedOrigins(next);
      setDraft('');
      setErrorMsg(null);
    } catch {
      setErrorMsg('올바른 도메인 또는 주소를 입력해 주세요.');
    }
  };

  const handleRemove = (origin: string) => {
    const next = origins.filter((item) => item !== origin);
    setOrigins(next);
    saveMiniAppAllowedOrigins(next);
  };

  const handleReset = () => {
    const next = [...DEFAULT_ALLOWED_ORIGINS];
    setOrigins(next);
    saveMiniAppAllowedOrigins(next);
    setAllowAllOrigins(false);
    saveMiniAppAllowAllOrigins(false);
    setErrorMsg(null);
  };

  const handleToggleModule = (mod: RonaInstalledModuleRecord) => {
    const nextEnabled = !mod.enabled;
    setRonaModuleEnabled(mod.moduleId, nextEnabled);
    setInstalledModules(
      getInstalledRonaModules().filter(
        (m) => m.moduleId !== 'rona-mod-device-sync' && m.slot !== 'device_sync'
      )
    );
  };

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <header className="sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div className={`${embeddedInSplitLayout ? 'w-full px-6' : 'max-w-2xl md:max-w-none w-full mx-auto px-4 md:px-8'} h-13 flex items-center justify-between gap-2`}>
          <div className="flex items-center gap-2 min-w-0">
            {!embeddedInSplitLayout && (
            <button
              type="button"
              onClick={onBack}
              className="h-9 w-9 -ml-1.5 rounded-lg flex items-center justify-center text-[var(--kora-text)] hover:bg-[var(--kora-surface-2)]"
              aria-label="설정으로 돌아가기"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            )}
            <h1 className="text-[17px] font-bold text-[var(--kora-text)] truncate">
              미니앱 · 네트워크 권한
            </h1>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="h-8 px-2.5 rounded-lg border border-[var(--kora-border)] bg-[var(--kora-surface-1)] text-xs font-medium text-[var(--kora-text-secondary)] inline-flex items-center gap-1 shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>초기화</span>
          </button>
        </div>
      </header>
      <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="max-w-2xl md:max-w-[960px] mx-auto px-4 md:px-6 lg:px-8 pt-4 pb-24 space-y-5">

        {/* Top Master Toggle: Allow All Network Origins */}
        <section
          aria-label="전체 네트워크 허용"
          className="rona-glass-card rounded-xl overflow-hidden"
        >
          <button
            type="button"
            role="switch"
            aria-checked={allowAllOrigins}
            data-testid="miniapp-allow-all-origins-toggle"
            onClick={handleToggleAllowAll}
            className="w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.025]"
          >
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <ShieldCheck
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  allowAllOrigins ? 'text-[var(--kora-accent-text)]' : 'text-[var(--kora-text-muted)]'
                }`}
              />
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-semibold text-[var(--kora-text)]">
                  전체 허용 (모든 네트워크 주소 허용)
                </p>
                <p className="text-[12px] text-[var(--kora-text-muted)] mt-0.5 leading-snug">
                  {allowAllOrigins
                    ? '켜짐: 도메인 제한 없이 모든 네트워크 주소를 허용합니다.'
                    : '꺼짐: 아래 허용 목록에 등록된 주소만 접근할 수 있습니다.'}
                </p>
              </div>
            </div>
            <span
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                allowAllOrigins ? 'bg-[var(--kora-accent)]' : 'bg-slate-300 dark:bg-zinc-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                  allowAllOrigins ? 'translate-x-[22px]' : 'translate-x-[2px]'
                }`}
              />
            </span>
          </button>
        </section>

        {/* Allowed Origin Management (Dimmed when Allow All is ON) */}
        <section
          className={`space-y-2.5 transition-opacity ${
            allowAllOrigins ? 'opacity-55' : 'opacity-100'
          }`}
        >
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-semibold text-[var(--kora-text-muted)]">
              허용된 도메인 · {origins.length}개
            </h2>
            {allowAllOrigins && (
              <span className="text-[12px] font-medium text-[var(--kora-accent-text)]">
                전체 허용 적용 중
              </span>
            )}
          </div>

          <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
            <div className="p-3 space-y-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={draft}
                  disabled={allowAllOrigins}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Enter') handleAdd();
                  }}
                  placeholder="https://example.com"
                  className="kora-input flex-1 min-w-0 min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-bg)] text-xs text-[var(--kora-text)] focus:outline-none focus:border-[var(--kora-accent)] disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={allowAllOrigins}
                  onClick={handleAdd}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>추가</span>
                </button>
              </div>
              {errorMsg && <p className="text-xs text-rose-500">{errorMsg}</p>}
            </div>

            {origins.length === 0 ? (
              <div className="p-5 text-center text-xs text-[var(--kora-text-muted)]">
                허용된 네트워크 주소가 없습니다.
              </div>
            ) : (
              origins.map((origin) => (
                <div
                  key={origin}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                >
                  <span className="flex items-center gap-2 min-w-0 text-[13px] text-[var(--kora-text)]">
                    <Globe className="w-3.5 h-3.5 text-[var(--kora-text-muted)] shrink-0" />
                    <span className="truncate">{origin}</span>
                  </span>
                  <button
                    type="button"
                    disabled={allowAllOrigins}
                    onClick={() => handleRemove(origin)}
                    className="h-8 w-8 rounded-lg flex items-center justify-center text-rose-500 hover:bg-rose-500/10 shrink-0 disabled:opacity-40"
                    aria-label={`${origin} 삭제`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Installed Mini-apps with Real Enable/Disable Switches */}
        <section className="space-y-2">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
            미니앱별 스위치 · {totalMiniAppSwitchCount}개
          </h2>
          <div className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
            {totalMiniAppSwitchCount === 0 ? (
              <div className="p-5 text-center text-xs text-[var(--kora-text-muted)]">
                설치된 미니앱이 없습니다.
              </div>
            ) : (
              <>
                {builtinCoreMiniApps.map((pack) => (
                  <button
                    key={pack.id}
                    type="button"
                    role="switch"
                    aria-checked={Boolean(pack.mounted)}
                    data-testid={`miniapp-switch-${pack.id}`}
                    onClick={() => onSetCartridgeMounted?.(pack.id, !pack.mounted)}
                    className="w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.025]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                        {pack.name}
                      </p>
                      <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5">
                        기본 · {pack.mounted ? '사용 중' : '꺼짐'}
                      </p>
                    </div>
                    <span
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                        pack.mounted ? 'bg-[var(--kora-accent)]' : 'bg-slate-300 dark:bg-zinc-700'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                          pack.mounted ? 'translate-x-[22px]' : 'translate-x-[2px]'
                        }`}
                      />
                    </span>
                  </button>
                ))}
                {installedModules.map((m) => (
                  <button
                    key={m.moduleId}
                    type="button"
                    role="switch"
                    aria-checked={Boolean(m.enabled)}
                    data-testid={`miniapp-switch-${m.moduleId}`}
                    onClick={() => handleToggleModule(m)}
                    className="w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.025]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                        {m.name}
                      </p>
                      <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5 tabular-nums">
                        v{m.activeVersion} · {m.enabled ? '사용 중' : '꺼짐'}
                      </p>
                    </div>
                    <span
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                        m.enabled ? 'bg-[var(--kora-accent)]' : 'bg-slate-300 dark:bg-zinc-700'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                          m.enabled ? 'translate-x-[22px]' : 'translate-x-[2px]'
                        }`}
                      />
                    </span>
                  </button>
                ))}
              </>
            )}
          </div>
        </section>
        </div>
      </div>
    </div>
  );
};
