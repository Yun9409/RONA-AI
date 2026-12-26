import React, { useState } from 'react';
import { ArrowLeft, Globe, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { getInstalledRonaModules } from '../../sdk/ronaExtensionStore';

const ALLOWED_ORIGINS_KEY = 'rona_miniapp_allowed_origins_v1';

const DEFAULT_ALLOWED_ORIGINS: string[] = [
  'https://github.com',
  'https://raw.githubusercontent.com',
  'https://huggingface.co',
  'https://api.elevenlabs.io',
];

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

function saveMiniAppAllowedOrigins(list: string[]): void {
  try {
    localStorage.setItem(ALLOWED_ORIGINS_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

interface MiniAppPermissionsViewProps {
  onBack: () => void;
}

export const MiniAppPermissionsView: React.FC<MiniAppPermissionsViewProps> = ({ onBack }) => {
  const [origins, setOrigins] = useState<string[]>(loadMiniAppAllowedOrigins);
  const [draft, setDraft] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const installedModules = getInstalledRonaModules();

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
    setErrorMsg(null);
  };

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 pt-3 pb-28 space-y-5">
        <header className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] min-w-[44px] -ml-2 rounded-xl flex items-center justify-center text-[var(--kora-text)] hover:bg-[var(--kora-surface-2)]"
              aria-label="설정으로 돌아가기"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h1 className="text-[18px] font-bold text-[var(--kora-text)] truncate">
              미니앱 · 네트워크 권한
            </h1>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="min-h-[38px] px-3 rounded-xl bg-[var(--kora-surface-2)] text-xs font-semibold text-[var(--kora-text-secondary)] inline-flex items-center gap-1.5 shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>기본값 초기화</span>
          </button>
        </header>

        {/* Add Allowed Origin */}
        <section className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-4 space-y-3">
          <h2 className="text-xs font-semibold text-[var(--kora-text-muted)]">허용 네트워크 주소 추가</h2>
          <div className="flex gap-2">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAdd();
              }}
              placeholder="https://example.com"
              className="flex-1 min-w-0 min-h-[44px] px-3.5 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-bg)] text-sm text-[var(--kora-text)] focus:outline-none focus:border-[var(--kora-accent)]"
            />
            <button
              type="button"
              onClick={handleAdd}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--kora-accent)] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>추가</span>
            </button>
          </div>
          {errorMsg && <p className="text-xs text-rose-500">{errorMsg}</p>}
        </section>

        {/* Origin List */}
        <section className="space-y-2">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
            허용된 도메인 · {origins.length}개
          </h2>
          <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)] overflow-hidden">
            {origins.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--kora-text-muted)]">
                허용된 네트워크 주소가 없습니다.
              </div>
            ) : (
              origins.map((origin) => (
                <div
                  key={origin}
                  className="min-h-[50px] px-4 py-2.5 flex items-center justify-between gap-3"
                >
                  <span className="flex items-center gap-2.5 min-w-0 text-sm text-[var(--kora-text)]">
                    <Globe className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
                    <span className="truncate">{origin}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemove(origin)}
                    className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-rose-500 hover:bg-rose-500/10 shrink-0"
                    aria-label={`${origin} 삭제`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Installed Mini-apps Summary */}
        <section className="space-y-2">
          <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
            설치된 미니앱 · {installedModules.length}개
          </h2>
          <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)] overflow-hidden">
            {installedModules.length === 0 ? (
              <div className="p-5 text-center text-xs text-[var(--kora-text-muted)]">
                설치된 미니앱이 없습니다.
              </div>
            ) : (
              installedModules.map((m) => (
                <div
                  key={m.moduleId}
                  className="min-h-[48px] px-4 py-2.5 flex items-center justify-between gap-3"
                >
                  <span className="text-sm font-medium text-[var(--kora-text)] truncate">{m.name}</span>
                  <span className="text-xs text-[var(--kora-text-muted)] shrink-0">
                    {m.enabled ? '활성' : '비활성'}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
