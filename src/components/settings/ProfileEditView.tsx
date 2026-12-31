import React, { useRef, useState } from 'react';
import { ArrowLeft, Check, Plus, Trash2, Upload, User } from 'lucide-react';
import type { EngineSettings, UserPersona } from '../../types/studio';
import { isUnhydratedOrInvalidAvatarSrc } from '../CharacterAvatar';

interface ProfileEditViewProps {
  settings: EngineSettings;
  personas: UserPersona[];
  activePersonaId: string;
  onSelectPersona: (id: string) => void;
  onAddPersona: (persona: UserPersona) => void;
  onUpdatePersona: (persona: UserPersona) => void;
  onDeletePersona: (id: string) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onBack: () => void;
}

const AVATAR_STORAGE_KEY = 'rona_user_profile_avatar_v1';

function loadUserAvatar(): string {
  try {
    return localStorage.getItem(AVATAR_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export const ProfileEditView: React.FC<ProfileEditViewProps> = ({
  settings,
  personas,
  activePersonaId,
  onSelectPersona,
  onAddPersona,
  onUpdatePersona,
  onDeletePersona,
  onUpdateSettings,
  onBack,
}) => {
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string>(loadUserAvatar);
  const [avatarLoadError, setAvatarLoadError] = useState<boolean>(false);
  const activePersona = personas.find((p) => p.id === activePersonaId) || personas[0] || null;

  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [memoDraft, setMemoDraft] = useState('');
  const [descDraft, setDescDraft] = useState('');

  const handleAvatarSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      setAvatarUrl(dataUrl);
      setAvatarLoadError(false);
      try {
        localStorage.setItem(AVATAR_STORAGE_KEY, dataUrl);
      } catch {
        /* ignore quota */
      }
    };
    reader.readAsDataURL(file);
  };

  const openCreate = () => {
    setEditingId(null);
    setNameDraft('');
    setMemoDraft('');
    setDescDraft('');
    setFormOpen(true);
  };

  const openEdit = (p: UserPersona) => {
    setEditingId(p.id);
    setNameDraft(p.name);
    setMemoDraft(p.memo || '');
    setDescDraft(p.description || '');
    setFormOpen(true);
  };

  const handleSaveForm = () => {
    const cleanName = nameDraft.trim();
    if (!cleanName) return;
    const now = new Date().toISOString();
    if (editingId) {
      const target = personas.find((p) => p.id === editingId);
      if (target) {
        onUpdatePersona({
          ...target,
          name: cleanName,
          memo: memoDraft.trim(),
          description: descDraft.trim(),
          updatedAt: now,
        });
        if (target.id === activePersonaId) {
          onUpdateSettings({ userPersonaName: cleanName });
        }
      }
    } else {
      const created: UserPersona = {
        id: `persona-${Date.now()}`,
        name: cleanName,
        memo: memoDraft.trim(),
        description: descDraft.trim(),
        updatedAt: now,
      };
      onAddPersona(created);
      onUpdateSettings({ userPersonaName: cleanName });
    }
    setFormOpen(false);
    setEditingId(null);
  };

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <header className="sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div className="max-w-2xl md:max-w-none w-full mx-auto h-13 px-4 md:px-8 flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="touch-target w-11 h-11 min-w-[44px] min-h-[44px] -ml-2 rounded-xl flex items-center justify-center text-[var(--kora-text)] hover:bg-black/[0.06] dark:hover:bg-white/10 shrink-0"
            aria-label="페르소나로 돌아가기"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-[17px] font-bold text-[var(--kora-text)] truncate">내 페르소나 · 프로필 편집</h1>
        </div>
      </header>
      <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="max-w-2xl md:max-w-[960px] mx-auto px-4 sm:px-6 md:px-8 pt-4 pb-28 space-y-5">

        {/* User Avatar & Display Name */}
        <section className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] p-5 space-y-4">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-2xl overflow-hidden bg-[var(--kora-surface-2)] border border-[var(--kora-border)] flex items-center justify-center shrink-0">
              {avatarUrl && !avatarLoadError && !isUnhydratedOrInvalidAvatarSrc(avatarUrl) ? (
                <img
                  src={avatarUrl}
                  alt="내 아바타"
                  onError={() => setAvatarLoadError(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <User className="w-7 h-7 text-[var(--kora-text-muted)]" />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                className="min-h-[40px] px-3.5 rounded-xl bg-[var(--kora-surface-2)] text-xs font-semibold text-[var(--kora-text)] inline-flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>아바타 변경</span>
              </button>
              {avatarUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setAvatarUrl('');
                    setAvatarLoadError(false);
                    try {
                      localStorage.removeItem(AVATAR_STORAGE_KEY);
                    } catch {}
                  }}
                  className="min-h-[40px] px-3 rounded-xl text-xs font-semibold text-rose-500 hover:bg-rose-500/10"
                >
                  기본으로
                </button>
              )}
            </div>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleAvatarSelected}
            />
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-[var(--kora-text-secondary)]">내 이름</span>
            <input
              type="text"
              value={settings.userPersonaName || activePersona?.name || ''}
              onChange={(e) => {
                const nextName = e.target.value;
                onUpdateSettings({ userPersonaName: nextName });
                if (activePersona) {
                  onUpdatePersona({
                    ...activePersona,
                    name: nextName.trim() || activePersona.name,
                    updatedAt: new Date().toISOString(),
                  });
                }
              }}
              placeholder="대화에서 사용할 이름"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-bg)] text-sm text-[var(--kora-text)] focus:outline-none focus:border-[var(--kora-accent)]"
            />
          </label>
        </section>

        {/* Conversation Personas */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-semibold text-[var(--kora-text-muted)]">대화 페르소나</h2>
            <button
              type="button"
              onClick={openCreate}
              className="min-h-[36px] px-3 rounded-xl bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-xs font-semibold inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>추가</span>
            </button>
          </div>

          <div className="rounded-2xl border border-[var(--kora-border)] bg-[var(--kora-surface-1)] divide-y divide-[var(--kora-border)] overflow-hidden">
            {personas.map((p) => {
              const isSelected = p.id === activePersona?.id;
              return (
                <div key={p.id} className="px-4 py-3.5 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectPersona(p.id);
                      onUpdateSettings({ userPersonaName: p.name });
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[var(--kora-text)] truncate">
                        {p.name}
                      </span>
                      {isSelected && (
                        <span className="px-2 py-0.5 rounded-md bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] text-[12px] font-semibold shrink-0">
                          사용 중
                        </span>
                      )}
                    </div>
                    {(p.memo || p.description) && (
                      <p className="text-xs text-[var(--kora-text-muted)] truncate mt-0.5">
                        {p.memo || p.description}
                      </p>
                    )}
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-[var(--kora-text-secondary)] hover:bg-[var(--kora-surface-2)]"
                    >
                      편집
                    </button>
                    {personas.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeletePersona(p.id)}
                        className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-rose-500 hover:bg-rose-500/10"
                        aria-label="페르소나 삭제"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {formOpen && (
          <section className="rounded-2xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-1)] p-4 space-y-3">
            <h3 className="text-sm font-semibold text-[var(--kora-text)]">
              {editingId ? '페르소나 수정' : '새 페르소나'}
            </h3>
            <input
              type="text"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="이름"
              className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-bg)] text-sm text-[var(--kora-text)]"
            />
            <input
              type="text"
              value={memoDraft}
              onChange={(e) => setMemoDraft(e.target.value)}
              placeholder="한 줄 메모"
              className="kora-input w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-bg)] text-sm text-[var(--kora-text)]"
            />
            <textarea
              rows={3}
              value={descDraft}
              onChange={(e) => setDescDraft(e.target.value)}
              placeholder="캐릭터에게 전달할 내 소개와 설정"
              className="kora-input w-full min-h-[88px] px-3.5 py-2.5 rounded-xl border border-[var(--kora-border)] bg-[var(--kora-bg)] text-sm text-[var(--kora-text)] resize-y"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="min-h-[40px] px-3.5 rounded-xl text-xs font-semibold text-[var(--kora-text-secondary)] hover:bg-[var(--kora-surface-2)]"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleSaveForm}
                className="min-h-[40px] px-4 rounded-xl bg-[var(--kora-accent)] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>저장</span>
              </button>
            </div>
          </section>
        )}
        </div>
      </div>
    </div>
  );
};
