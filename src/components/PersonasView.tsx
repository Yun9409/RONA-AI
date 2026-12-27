import React, { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, MessageCircle, Sparkles, User } from 'lucide-react';
import type { CharacterCard, EngineSettings, UserPersona } from '../types/studio';
import { useOverlayBackHandler } from '../utils/backNavigation';
import { getAvatarImageStyle } from './CharacterAvatar';
import { ProfileEditView } from './settings/ProfileEditView';

interface PersonasViewProps {
  characters: CharacterCard[];
  activeCharId: string;
  settings: EngineSettings;
  personas: UserPersona[];
  activePersonaId: string;
  onSelectPersona: (id: string) => void;
  onAddPersona: (persona: UserPersona) => void;
  onUpdatePersona: (persona: UserPersona) => void;
  onDeletePersona: (id: string) => void;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onBack: () => void;
  onSelectCharacter: (charId: string) => void;
  onChatWithCharacter: (charId: string) => void;
  onOpenWorkshopAiConsult: () => void;
  onOpenWorkshop: () => void;
}

const USER_AVATAR_STORAGE_KEY = 'rona_user_profile_avatar_v1';

function readStoredUserAvatar(): string {
  try {
    return localStorage.getItem(USER_AVATAR_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export const PersonasView: React.FC<PersonasViewProps> = ({
  characters,
  activeCharId,
  settings,
  personas,
  activePersonaId,
  onSelectPersona,
  onAddPersona,
  onUpdatePersona,
  onDeletePersona,
  onUpdateSettings,
  onBack,
  onSelectCharacter,
  onChatWithCharacter,
  onOpenWorkshopAiConsult,
  onOpenWorkshop,
}) => {
  const [profileEditOpen, setProfileEditOpen] = useState(false);
  const [userAvatarUrl, setUserAvatarUrl] = useState<string>(readStoredUserAvatar);

  useOverlayBackHandler(profileEditOpen, () => setProfileEditOpen(false));

  useEffect(() => {
    if (!profileEditOpen) {
      setUserAvatarUrl(readStoredUserAvatar());
    }
  }, [profileEditOpen]);

  const activeUserPersona =
    personas.find((p) => p.id === activePersonaId) || personas[0] || null;
  const userDisplayName =
    activeUserPersona?.name?.trim() || settings.userPersonaName?.trim() || '사용자';

  if (profileEditOpen) {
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
        onBack={() => setProfileEditOpen(false)}
      />
    );
  }
  return (
    <div data-testid="personas-screen" className="h-full flex flex-col overflow-hidden">
      {/* Sticky Translucent Glass Header */}
      <header className="sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div className="max-w-2xl mx-auto h-13 px-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="홈으로 돌아가기"
              className="w-8 h-8 -ml-1 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/10 flex items-center justify-center text-[var(--kora-text)] shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <h1 className="text-[15px] font-semibold text-[var(--kora-text)] truncate">
              페르소나
            </h1>
          </div>

          <button
            type="button"
            data-testid="personas-ai-consult-btn"
            onClick={onOpenWorkshopAiConsult}
            className="h-8 px-2.5 rounded-lg text-xs font-semibold bg-[var(--kora-accent-soft)] border border-[var(--kora-accent-border)] text-[var(--kora-accent-text)] inline-flex items-center gap-1.5 shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>AI 상담 제작</span>
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto overscroll-contain">
        <div className="max-w-2xl mx-auto px-4 pt-4 pb-[max(2rem,var(--safe-bottom))] space-y-4">
          {/* My User Persona (Profile Edit moved here from Settings) */}
          <section aria-label="내 페르소나" className="space-y-1.5">
            <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
              내 페르소나
            </h2>
            <button
              type="button"
              data-testid="personas-my-profile-btn"
              onClick={() => setProfileEditOpen(true)}
              className="w-full rona-glass-card rounded-2xl px-3.5 py-3 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-11 h-11 rounded-full overflow-hidden shrink-0 border border-[var(--kora-border-strong)] bg-[var(--kora-surface-2)] flex items-center justify-center">
                  {userAvatarUrl ? (
                    <img
                      src={userAvatarUrl}
                      alt={userDisplayName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <User className="w-5 h-5 text-[var(--kora-accent-text)]" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[14px] font-semibold text-[var(--kora-text)] truncate">
                      {userDisplayName}
                    </span>
                    <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] shrink-0">
                      프로필 편집
                    </span>
                  </div>
                  <p className="text-[11.5px] text-[var(--kora-text-muted)] truncate mt-0.5">
                    {activeUserPersona?.memo ||
                      activeUserPersona?.description ||
                      `대화용 내 페르소나 ${personas.length}개 관리`}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
            </button>
          </section>

          {/* Character Personas List */}
          <section aria-label="캐릭터 페르소나" className="space-y-1.5">
            <h2 className="px-1 text-xs font-semibold text-[var(--kora-text-muted)]">
              캐릭터
            </h2>
            <div className="rona-glass-card rounded-2xl divide-y divide-[var(--kora-border)] overflow-hidden">
            {characters.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--kora-text-muted)]">
                등록된 캐릭터가 없습니다. 상단의 AI 상담 제작으로 첫 캐릭터를 만들어 보세요.
              </div>
            ) : (
              characters.map((char) => {
                const selected = char.id === activeCharId;
                const displayName = char.nickname?.trim() || char.name;
                return (
                  <div
                    key={char.id}
                    data-testid={`persona-item-${char.id}`}
                    className={`px-3.5 py-3 flex items-center justify-between gap-3 transition-colors ${
                      selected
                        ? 'bg-[var(--kora-accent-soft)]/45'
                        : 'hover:bg-black/[0.025] dark:hover:bg-white/[0.03]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectCharacter(char.id)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <div
                        className={`w-11 h-11 rounded-full overflow-hidden shrink-0 flex items-center justify-center border-2 ${
                          selected
                            ? 'border-[var(--kora-accent)]'
                            : 'border-[var(--kora-border-strong)]'
                        } bg-[var(--kora-surface-2)]`}
                      >
                        {char.avatar ? (
                          <img
                            src={char.avatar}
                            alt={displayName}
                            style={getAvatarImageStyle(char.avatarPosition)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-sm font-bold text-[var(--kora-text)]">
                            {displayName.slice(0, 1)}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[14px] font-semibold text-[var(--kora-text)] truncate">
                            {displayName}
                          </span>
                          {selected && (
                            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] shrink-0">
                              선택됨
                            </span>
                          )}
                        </div>
                        <p className="text-[11.5px] text-[var(--kora-text-muted)] truncate mt-0.5">
                          {char.subtitle || '탭하여 홈 캐릭터로 선택'}
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onChatWithCharacter(char.id)}
                      aria-label={`${displayName}와 대화 시작`}
                      className="h-8 px-2.5 rounded-lg bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] text-xs font-medium text-[var(--kora-text)] inline-flex items-center gap-1 shrink-0"
                    >
                      <MessageCircle className="w-3.5 h-3.5 text-[var(--kora-accent-text)]" />
                      <span>대화</span>
                    </button>
                  </div>
                );
              })
            )}
            </div>
          </section>

          {/* Direct Entry to Character Workshop */}
          <button
            type="button"
            onClick={onOpenWorkshop}
            className="w-full h-12 rona-glass-interactive rounded-2xl px-4 flex items-center justify-between text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-7 h-7 rounded-full bg-amber-400/15 text-amber-500 dark:text-amber-300 flex items-center justify-center shrink-0">
                <Sparkles className="w-3.5 h-3.5" />
              </div>
              <span className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                공방에서 캐릭터 · 세계관 편집
              </span>
            </div>
            <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
          </button>
        </div>
      </div>
    </div>
  );
};
