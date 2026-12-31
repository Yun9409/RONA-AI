import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SkeletonPill } from '../MotionPrimitives';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  HardDrive,
  Palette,
  RefreshCw,
  RotateCcw,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import type {
  AppColorPalette,
  ChatTextColorSettings,
  EngineSettings,
} from '../../types/studio';
import {
  CHAT_COLOR_PRESETS,
  ChatFormattedText,
  DEFAULT_CHAT_TEXT_COLORS,
  getEffectivePaletteForMode,
  inferChatColorPresetId,
  resolveChatColorsForTheme,
  type ChatColorPalette,
} from '../ChatFormattedText';
import { getDesktopBridge, type DesktopUpdateCheckResult } from '../../utils/desktopBridgeAdapter';
import {
  DEFAULT_COMPONENT_MANIFEST_URL,
  getGlobalOtaDownloadSnapshot,
  GLOBAL_APP_APK_KEY,
  inspectInstalledComponents,
  runOneClickComponentUpdate,
  startGlobalApkDownload,
  subscribeGlobalOtaDownloads,
  type GlobalOtaDownloadSnapshot,
} from '../../utils/componentUpdater';
import { clearRuntimeHttpCache } from '../../utils/localBackends';
import { isDesktopApp, isNativeAndroidApp, KoraOnDevice } from '../../utils/nativeBridge';
import {
  applyHomeTileOpacityCssVars,
  clampTileTransparency,
  homeTileOpacityToTransparency,
  transparencyToHomeTileOpacity,
  transparencyToLegacyGlassMode,
} from '../../utils/tileOpacity';
import { resolveEffectiveTheme } from '../../utils/i18n';

function formatBytesLabel(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return '계산 중...';
  if (bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const ToggleSwitch: React.FC<{ checked: boolean }> = ({ checked }) => (
  <span
    className={`relative inline-flex h-[22px] w-10 shrink-0 items-center rounded-full transition-colors ${
      checked ? 'bg-[var(--kora-accent)]' : 'bg-black/15 dark:bg-white/15'
    }`}
  >
    <span
      className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow-sm transition-transform ${
        checked ? 'translate-x-[20px]' : 'translate-x-[2px]'
      }`}
    />
  </span>
);

const ToggleRow: React.FC<{
  label: string;
  description?: string;
  checked: boolean;
  testId?: string;
  onChange: (next: boolean) => void;
}> = ({ label, description, checked, testId, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    data-testid={testId}
    onClick={() => onChange(!checked)}
    className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
  >
    <div className="min-w-0 flex-1">
      <span className="block text-[13.5px] font-medium text-[var(--kora-text)] leading-snug">
        {label}
      </span>
      {description && (
        <span className="block text-[12px] text-[var(--kora-text-muted)] mt-0.5 leading-snug">
          {description}
        </span>
      )}
    </div>
    <ToggleSwitch checked={checked} />
  </button>
);

/* =========================================================================
 * Subview A: 테마 · 기본 설정
 * ========================================================================= */
export const ThemeGeneralSettingsView: React.FC<{
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  wallpaperDataUrl?: string;
  wallpaperDim?: number;
  onChangeWallpaper?: (dataUrl: string, dim?: number) => void;
  onBack: () => void;
  embeddedInSplitLayout?: boolean;
}> = ({
  settings,
  onUpdateSettings,
  wallpaperDataUrl = '',
  wallpaperDim = 35,
  onChangeWallpaper,
  onBack,
  embeddedInSplitLayout = false,
}) => {
  const isDark = resolveEffectiveTheme(settings.theme) === 'dark';
  const activePalette: AppColorPalette = settings.themePalette === 'plana' ? 'plana' : 'arona';
  const tileTransparency = homeTileOpacityToTransparency(
    settings.homeTileOpacity,
    settings.uiGlassOpacity
  );
  const clampedWallpaperDim = Math.max(0, Math.min(85, Math.round(Number(wallpaperDim) || 0)));
  const [wallpaperDeleteConfirm, setWallpaperDeleteConfirm] = useState(false);

  useEffect(() => {
    if (!wallpaperDataUrl) {
      setWallpaperDeleteConfirm(false);
    }
  }, [wallpaperDataUrl]);

  const handleTileTransparencyChange = (rawTransparency: number) => {
    const nextTransparency = clampTileTransparency(rawTransparency);
    const nextOpacity = transparencyToHomeTileOpacity(nextTransparency);
    applyHomeTileOpacityCssVars(nextOpacity);
    onUpdateSettings({
      homeTileOpacity: nextOpacity,
      uiGlassOpacity: transparencyToLegacyGlassMode(nextTransparency),
    });
  };

  return (
    <div data-testid="settings-theme-general-view" className="h-full flex flex-col overflow-hidden">
      <header className="sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div className={`${embeddedInSplitLayout ? 'w-full px-6' : 'max-w-2xl md:max-w-none w-full mx-auto px-4 md:px-8'} h-13 flex items-center gap-2`}>
          {!embeddedInSplitLayout && (
          <button
            type="button"
            onClick={onBack}
            aria-label="설정으로 돌아가기"
            className="touch-target w-11 h-11 min-w-[44px] min-h-[44px] -ml-2 rounded-xl hover:bg-black/[0.06] dark:hover:bg-white/10 flex items-center justify-center text-[var(--kora-text)] shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          )}
          <h1 className="text-[15px] font-semibold text-[var(--kora-text)] truncate">
            테마 · 기본 설정
          </h1>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="max-w-2xl md:max-w-[960px] mx-auto px-4 md:px-6 lg:px-8 pt-4 pb-[max(2.5rem,var(--safe-bottom))] space-y-4">
          <section className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
            {/* Signature Aurora Color Palette Selector: Arona Blue / Plana Pink */}
            <div className="px-3.5 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Palette className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                <span className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                  컬러 테마
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-testid="theme-palette-arona"
                  onClick={() => onUpdateSettings({ themePalette: 'arona' })}
                  className={`min-h-[38px] px-3 rounded-lg text-[12px] font-semibold whitespace-nowrap transition-colors ${
                    activePalette === 'arona'
                      ? 'bg-sky-400/20 border border-sky-400/50 text-sky-600 dark:text-sky-200'
                      : 'bg-black/[0.04] dark:bg-white/[0.06] border border-transparent text-[var(--kora-text-muted)]'
                  }`}
                >
                  아로나 블루
                </button>
                <button
                  type="button"
                  data-testid="theme-palette-plana"
                  onClick={() => onUpdateSettings({ themePalette: 'plana' })}
                  className={`min-h-[38px] px-3 rounded-lg text-[12px] font-semibold whitespace-nowrap transition-colors ${
                    activePalette === 'plana'
                      ? 'bg-pink-400/20 border border-pink-400/50 text-pink-600 dark:text-pink-200'
                      : 'bg-black/[0.04] dark:bg-white/[0.06] border border-transparent text-[var(--kora-text-muted)]'
                  }`}
                >
                  프라나 핑크
                </button>
              </div>
            </div>

            <ToggleRow
              label="다크 모드"
              checked={isDark}
              onChange={(v) => onUpdateSettings({ theme: v ? 'dark' : 'light' })}
            />

            {/* Tile Transparency Continuous Slider: 0% (Opaque) ~ 100% (Max Frosted Glass) */}
            <div data-testid="theme-glass-opacity-row" className="px-3.5 py-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="theme-tile-transparency-slider"
                  className="text-[13.5px] font-medium text-[var(--kora-text)]"
                >
                  타일 투명도
                </label>
                <span
                  data-testid="theme-tile-transparency-value"
                  className="px-2 py-0.5 rounded-md text-[12px] font-mono font-semibold tabular-nums bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]"
                >
                  {tileTransparency}%
                </span>
              </div>
              <input
                id="theme-tile-transparency-slider"
                data-testid="theme-tile-transparency-slider"
                type="range"
                min={0}
                max={100}
                step={1}
                value={tileTransparency}
                aria-label="타일 투명도"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={tileTransparency}
                aria-valuetext={`${tileTransparency}%`}
                onChange={(e) => handleTileTransparencyChange(Number(e.target.value))}
                style={
                  {
                    '--lana-slider-progress': `${tileTransparency}%`,
                  } as React.CSSProperties
                }
                className="lana-range-slider w-full accent-[var(--kora-accent)]"
              />
              <div className="grid grid-cols-3 text-[12px] text-[var(--kora-text-muted)] tabular-nums">
                <span className="text-left">0% 선명</span>
                <span className="text-center">50% 균형</span>
                <span className="text-right">100% 투명</span>
              </div>
            </div>

            {/* Custom Wallpaper Delete (2-step) & Dim Slider */}
            <div data-testid="theme-wallpaper-row" className="px-3.5 py-3 space-y-3">
              <div className="flex items-center justify-between gap-3 min-w-0">
                <span className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                  배경화면
                </span>
                {!wallpaperDataUrl ? (
                  <span
                    data-testid="theme-wallpaper-empty"
                    className="text-[12px] text-[var(--kora-text-muted)] shrink-0"
                  >
                    적용된 배경화면 없음
                  </span>
                ) : !wallpaperDeleteConfirm ? (
                  <button
                    type="button"
                    data-testid="theme-wallpaper-delete-btn"
                    onClick={() => setWallpaperDeleteConfirm(true)}
                    className="min-h-[42px] px-3.5 rounded-xl border border-[var(--kora-danger)]/40 bg-[var(--kora-danger)]/10 hover:bg-[var(--kora-danger)]/18 text-[var(--kora-danger)] text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap transition-colors kora-press"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>배경화면 삭제</span>
                  </button>
                ) : null}
              </div>

              {wallpaperDataUrl && wallpaperDeleteConfirm && (
                <div
                  data-testid="theme-wallpaper-delete-confirm"
                  className="rounded-xl border border-[var(--kora-danger)]/40 bg-[var(--kora-danger)]/10 p-3 space-y-2.5"
                >
                  <p className="text-[12px] font-semibold text-[var(--kora-danger)]">
                    배경화면을 삭제할까요?
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      data-testid="theme-wallpaper-delete-cancel"
                      onClick={() => setWallpaperDeleteConfirm(false)}
                      className="min-h-[42px] px-3 rounded-xl kora-btn-glass text-[13px] font-semibold whitespace-nowrap kora-press"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      data-testid="theme-wallpaper-delete-confirm-btn"
                      onClick={() => {
                        onChangeWallpaper?.('', wallpaperDim);
                        setWallpaperDeleteConfirm(false);
                      }}
                      className="min-h-[42px] px-3 rounded-xl border border-[var(--kora-danger)]/50 bg-[var(--kora-danger)]/18 hover:bg-[var(--kora-danger)]/26 text-[var(--kora-danger)] text-[13px] font-semibold whitespace-nowrap transition-colors kora-press"
                    >
                      삭제 확인
                    </button>
                  </div>
                </div>
              )}

              {wallpaperDataUrl && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="theme-wallpaper-dim-slider"
                      className="text-[12px] font-medium text-[var(--kora-text-secondary)]"
                    >
                      배경 어둡기
                    </label>
                    <span
                      data-testid="theme-wallpaper-dim-value"
                      className="text-[12px] font-semibold tabular-nums text-[var(--kora-text)]"
                    >
                      {clampedWallpaperDim}%
                    </span>
                  </div>
                  <input
                    id="theme-wallpaper-dim-slider"
                    data-testid="theme-wallpaper-dim-slider"
                    aria-label="배경 어둡기"
                    type="range"
                    min={0}
                    max={85}
                    step={1}
                    value={clampedWallpaperDim}
                    onChange={(e) => onChangeWallpaper?.(wallpaperDataUrl, Number(e.target.value))}
                    className="w-full accent-[var(--kora-accent)] cursor-pointer"
                  />
                </div>
              )}
            </div>
            <ToggleRow
              label="Enter 키로 메시지 전송"
              checked={settings.enterToSend !== false}
              onChange={(v) => onUpdateSettings({ enterToSend: v })}
            />
            <ToggleRow
              label="채팅 중 항상 맨 아래로 스크롤"
              checked={settings.autoScrollOnStream !== false}
              onChange={(v) => onUpdateSettings({ autoScrollOnStream: v })}
            />
            <ToggleRow
              label="채팅 중 햅틱 반응"
              checked={settings.hapticsEnabled !== false}
              onChange={(v) => onUpdateSettings({ hapticsEnabled: v })}
            />
            <ToggleRow
              label="민감 콘텐츠 표시"
              checked={Boolean(settings.showSensitiveContent)}
              onChange={(v) => onUpdateSettings({ showSensitiveContent: v })}
            />
            <ToggleRow
              label="업데이트 자동 확인"
              checked={settings.autoCheckUpdates !== false}
              onChange={(v) => onUpdateSettings({ autoCheckUpdates: v })}
            />
          </section>
        </div>
      </div>
    </div>
  );
};

/* =========================================================================
 * Subview B: 채팅 출력 스타일
 * ========================================================================= */
export const ChatStyleSettingsView: React.FC<{
  settings: EngineSettings;
  onUpdateSettings: (patch: Partial<EngineSettings>) => void;
  onBack: () => void;
  embeddedInSplitLayout?: boolean;
}> = ({ settings, onUpdateSettings, onBack, embeddedInSplitLayout = false }) => {
  const isDark = resolveEffectiveTheme(settings.theme) === 'dark';
  const [chatColorDetailOpen, setChatColorDetailOpen] = useState(false);
  const [editingPaletteMode, setEditingPaletteMode] = useState<'light' | 'dark'>(
    isDark ? 'dark' : 'light'
  );

  useEffect(() => {
    setEditingPaletteMode(isDark ? 'dark' : 'light');
  }, [isDark]);

  const chatColors: ChatTextColorSettings = useMemo(
    () => ({
      ...DEFAULT_CHAT_TEXT_COLORS,
      ...settings.chatTextColors,
    }),
    [settings.chatTextColors]
  );

  const updateChatColors = useCallback(
    (patch: Partial<ChatTextColorSettings>) => {
      onUpdateSettings({
        chatTextColors: {
          ...chatColors,
          ...patch,
        },
      });
    },
    [chatColors, onUpdateSettings]
  );

  const activeChatPresetId = useMemo(() => inferChatColorPresetId(chatColors), [chatColors]);
  const editingIsLight = editingPaletteMode === 'light';
  const editingPalette: ChatColorPalette = useMemo(
    () => getEffectivePaletteForMode(chatColors, editingPaletteMode),
    [chatColors, editingPaletteMode]
  );
  const resolvedChatPreview = useMemo(
    () =>
      resolveChatColorsForTheme(
        chatColors,
        editingIsLight,
        false,
        settings.chatViewMode === 'novel'
      ),
    [chatColors, editingIsLight, settings.chatViewMode]
  );
  const updatePaletteToken = useCallback(
    (key: keyof ChatColorPalette, value: string) => {
      const nextLight = getEffectivePaletteForMode(chatColors, 'light');
      const nextDark = getEffectivePaletteForMode(chatColors, 'dark');
      const target = editingPaletteMode === 'light' ? nextLight : nextDark;
      const updatedTarget: ChatColorPalette = { ...target, [key]: value };
      const finalLight = editingPaletteMode === 'light' ? updatedTarget : nextLight;
      const finalDark = editingPaletteMode === 'dark' ? updatedTarget : nextDark;
      const activeMirror = isDark ? finalDark : finalLight;
      updateChatColors({
        presetId: 'custom',
        ...activeMirror,
        lightColors: finalLight,
        darkColors: finalDark,
      });
    },
    [chatColors, editingPaletteMode, isDark, updateChatColors]
  );
  const preventUserImpersonation = settings.preventUserImpersonation !== false;
  const chatViewMode = settings.chatViewMode === 'novel' ? 'novel' : 'bubble';
  const previewMaxWidthClass =
    (settings.chatBubbleWidth || 'normal') === 'compact'
      ? 'max-w-[74%]'
      : (settings.chatBubbleWidth || 'normal') === 'wide'
        ? 'max-w-[96%]'
        : 'max-w-[86%]';

  return (
    <div data-testid="settings-chat-output-style" className="h-full flex flex-col overflow-hidden">
      <header className="sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div className={`${embeddedInSplitLayout ? 'w-full px-6' : 'max-w-2xl md:max-w-none w-full mx-auto px-4 md:px-8'} h-13 flex items-center justify-between gap-2`}>
          <div className="flex items-center gap-2 min-w-0">
            {!embeddedInSplitLayout && (
            <button
              type="button"
              onClick={onBack}
              aria-label="설정으로 돌아가기"
              className="touch-target w-11 h-11 min-w-[44px] min-h-[44px] -ml-2 rounded-xl hover:bg-black/[0.06] dark:hover:bg-white/10 flex items-center justify-center text-[var(--kora-text)] shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            )}
            <h1 className="text-[15px] font-semibold text-[var(--kora-text)] truncate">
              채팅 출력 스타일
            </h1>
          </div>

          <button
            type="button"
            onClick={() =>
              updateChatColors({ ...DEFAULT_CHAT_TEXT_COLORS, presetId: 'risu_classic' })
            }
            className="min-h-[38px] px-3 rounded-lg text-[12px] font-semibold text-[var(--kora-accent-text)] hover:bg-[var(--kora-accent-soft)] inline-flex items-center gap-1 whitespace-nowrap transition-colors shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>기본값</span>
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="max-w-2xl md:max-w-[960px] mx-auto px-4 md:px-6 lg:px-8 pt-4 pb-[max(2.5rem,var(--safe-bottom))] space-y-4">
          <section className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
            <ToggleRow
              label="대사 · 지문 색상 구분 적용"
              description="따옴표 대사 · 별표 지문 · 굵은 강조를 테마에 맞춰 실시간 색칠"
              checked={chatColors.enabled}
              testId="settings-chat-colors-toggle"
              onChange={(v) => updateChatColors({ enabled: v })}
            />

            <ToggleRow
              label="*별표* 기울임 (*이탤릭*) 렌더링"
              description="별표로 감싼 행동·지문을 기울임체로 표시"
              checked={editingPalette.asteriskItalic}
              testId="settings-chat-italic-toggle"
              onChange={(v) => {
                const nextLight = getEffectivePaletteForMode(chatColors, 'light');
                const nextDark = getEffectivePaletteForMode(chatColors, 'dark');
                updateChatColors({
                  asteriskItalic: v,
                  lightColors: { ...nextLight, asteriskItalic: v },
                  darkColors: { ...nextDark, asteriskItalic: v },
                });
              }}
            />

            <ToggleRow
              label="내 입력 말풍선에도 적용"
              checked={chatColors.applyToUserMessages}
              onChange={(v) => updateChatColors({ applyToUserMessages: v })}
            />

            <ToggleRow
              label="USER 사칭 방지"
              description="AI가 사용자의 행동·대사·속마음을 대신 쓰지 않도록 제한"
              checked={preventUserImpersonation}
              onChange={(v) => onUpdateSettings({ preventUserImpersonation: v })}
            />

            <ToggleRow
              label="감정 표현 엔진"
              description="대화 감정에 맞춰 배경 색감·표정 전환·목소리 호흡과 말투를 자연스럽게 반영"
              checked={settings.emotionEngineEnabled !== false}
              testId="settings-emotion-engine-toggle"
              onChange={(v) => onUpdateSettings({ emotionEngineEnabled: v })}
            />

            <ToggleRow
              label="채팅 감정 상태 배지 표시"
              description="채팅 상단 캐릭터 이름 옆에 감지된 감정과 강도를 배지로 표시"
              checked={settings.showEmotionStatusBadge !== false}
              testId="settings-emotion-badge-toggle"
              onChange={(v) => onUpdateSettings({ showEmotionStatusBadge: v })}
            />

            <ToggleRow
              label="말줄임표(...) 타이핑 호흡 연출"
              description="답변에 말줄임표 구간이 나올 때 은은한 호흡 리듬을 표시"
              checked={settings.emotionTypingBreathEnabled !== false}
              testId="settings-emotion-typing-breath-toggle"
              onChange={(v) => onUpdateSettings({ emotionTypingBreathEnabled: v })}
            />

            {/* Dual-Theme Palette Mode Switcher (Light | Dark) + Presets */}
            <div className="px-3.5 py-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--kora-text)]">
                  라이트 · 다크 팔레트 편집
                </span>
                <span className="text-[12px] text-[var(--kora-text-muted)] whitespace-nowrap">
                  현재 화면: {isDark ? '다크' : '라이트'}
                </span>
              </div>

              <div
                role="tablist"
                aria-label="팔레트 모드 선택"
                className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-black/[0.04] dark:bg-white/[0.06]"
              >
                {(
                  [
                    { id: 'light', label: '라이트 팔레트' },
                    { id: 'dark', label: '다크 팔레트' },
                  ] as const
                ).map((modeOpt) => {
                  const active = editingPaletteMode === modeOpt.id;
                  return (
                    <button
                      key={modeOpt.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-testid={`chat-palette-tab-${modeOpt.id}`}
                      onClick={() => setEditingPaletteMode(modeOpt.id)}
                      className={`min-h-[42px] min-w-0 overflow-hidden px-3 rounded-lg text-[13px] font-semibold transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                          : 'text-[var(--kora-text-secondary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      {modeOpt.label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {CHAT_COLOR_PRESETS.map((preset) => {
                  const swatch = editingIsLight ? preset.lightColors : preset.darkColors;
                  const selected = activeChatPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`chat-color-preset-${preset.id}`}
                      aria-pressed={selected}
                      onClick={() => {
                        const mirror = isDark ? preset.darkColors : preset.lightColors;
                        updateChatColors({
                          enabled: true,
                          presetId: preset.id,
                          ...mirror,
                          lightColors: { ...preset.lightColors },
                          darkColors: { ...preset.darkColors },
                        });
                      }}
                      className={`min-h-[42px] px-2.5 rounded-xl text-left flex items-center gap-1.5 transition-colors border whitespace-nowrap ${
                        selected
                          ? 'bg-[var(--kora-accent-soft)] border-[var(--kora-accent)] text-[var(--kora-text)]'
                          : 'bg-black/[0.03] dark:bg-white/[0.04] border-[var(--kora-border)] text-[var(--kora-text-secondary)]'
                      }`}
                    >
                      <span className="flex items-center gap-0.5 shrink-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full ring-1 ring-black/15 dark:ring-white/20"
                          style={{ backgroundColor: swatch.doubleQuoteColor }}
                        />
                        <span
                          className="w-2.5 h-2.5 rounded-full ring-1 ring-black/15 dark:ring-white/20"
                          style={{ backgroundColor: swatch.asteriskColor }}
                        />
                        <span
                          className="w-2.5 h-2.5 rounded-full ring-1 ring-black/15 dark:ring-white/20"
                          style={{ backgroundColor: swatch.boldColor }}
                        />
                      </span>
                      <span className="text-[12.5px] font-semibold truncate">{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Per-Token Color Pickers (Dialogue / Narration / Bold / Inner Thought / Plain) */}
            <div>
              <button
                type="button"
                data-testid="settings-chat-colors-expand"
                onClick={() => setChatColorDetailOpen((v) => !v)}
                className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
              >
                <span className="text-[14px] font-medium text-[var(--kora-text)]">
                  {editingIsLight ? '라이트 팔레트' : '다크 팔레트'} 색상 세부 조정
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-[var(--kora-text-muted)] transition-transform ${
                    chatColorDetailOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {chatColorDetailOpen && (
                <div className="divide-y divide-[var(--kora-border)] border-t border-[var(--kora-border)]">
                  {(
                    [
                      {
                        key: 'doubleQuoteColor',
                        label: '"큰따옴표" · 대사 색상',
                        hint: '예: "이제 바로 시작하자."',
                        effectiveHex: resolvedChatPreview.doubleQuoteColor,
                      },
                      {
                        key: 'asteriskColor',
                        label: '*별표* · 지문 / 서술 색상',
                        hint: '예: *고개를 끄덕인다*',
                        effectiveHex: resolvedChatPreview.asteriskColor,
                      },
                      {
                        key: 'boldColor',
                        label: '**볼드** · 굵은 강조 색상',
                        hint: editingIsLight ? '라이트 기본 #0F172A' : '다크 기본 #F8FAFC',
                        effectiveHex: resolvedChatPreview.boldColor,
                      },
                      {
                        key: 'singleQuoteColor',
                        label: "'작은따옴표' · 속마음 색상",
                        hint: "예: '조금 긴장되는데...'",
                        effectiveHex: resolvedChatPreview.singleQuoteColor,
                      },
                      {
                        key: 'plainColor',
                        label: '일반 서술 텍스트 색상',
                        hint: '비우면 테마 기본색',
                        effectiveHex:
                          resolvedChatPreview.plainColor || (editingIsLight ? '#1E293B' : '#ECEFF4'),
                      },
                    ] as const
                  ).map((item) => {
                    const rawVal = (editingPalette[item.key] as string) || '';
                    const displayedVal =
                      activeChatPresetId === 'custom'
                        ? rawVal
                        : item.key === 'plainColor' && !resolvedChatPreview.plainColor
                          ? ''
                          : item.effectiveHex;
                    const pickerHex = /^#[0-9a-fA-F]{6}$/.test(displayedVal)
                      ? displayedVal
                      : item.effectiveHex;
                    const wasAdjusted = resolvedChatPreview.autoAdjustedKeys?.includes(item.key);
                    return (
                      <div
                        key={item.key}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-[13px] font-semibold text-[var(--kora-text)] truncate">
                              {item.label}
                            </p>
                            {wasAdjusted && (
                              <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[12px] font-medium whitespace-nowrap">
                                가독성 자동 보정됨
                              </span>
                            )}
                          </div>
                          <p className="text-[12px] text-[var(--kora-text-muted)] truncate">
                            {item.hint}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <input
                            type="color"
                            value={pickerHex}
                            onChange={(e) => updatePaletteToken(item.key, e.target.value)}
                            aria-label={`${item.label} 선택`}
                            className="w-10 h-11 rounded-lg border border-[var(--kora-border-strong)] bg-transparent cursor-pointer p-0.5"
                          />
                          <input
                            type="text"
                            value={displayedVal}
                            onChange={(e) => updatePaletteToken(item.key, e.target.value)}
                            placeholder="자동"
                            aria-label={`${item.label} HEX`}
                            spellCheck={false}
                            className="kora-input w-[92px] min-h-[44px] px-3 py-2 rounded-xl text-[13px] font-mono tabular-nums"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Chat View Mode (Bubble vs Novel) + Font Size & Line Height */}
            <div className="px-3.5 py-3 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 shrink-0">
                <Type className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                <span className="text-[14px] font-medium text-[var(--kora-text)] whitespace-nowrap">
                  대화 보기 방식
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 shrink-0">
                {(
                  [
                    { id: 'bubble', label: '말풍선 뷰' },
                    { id: 'novel', label: '소설 몰입 뷰' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`settings-chat-view-${opt.id}`}
                    onClick={() => onUpdateSettings({ chatViewMode: opt.id })}
                    className={`min-h-[42px] min-w-0 overflow-hidden px-2.5 sm:px-3 rounded-xl text-[12.5px] sm:text-[13px] font-semibold transition-colors whitespace-nowrap ${
                      chatViewMode === opt.id
                        ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                        : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-muted)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="px-3.5 py-3 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[var(--kora-text-secondary)] font-medium">글자 크기</span>
                  <span className="font-mono font-semibold text-[var(--kora-accent-text)] tabular-nums">
                    {settings.chatFontSize ?? 15}px
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="채팅 글자 크기"
                  min={12}
                  max={22}
                  step={1}
                  value={settings.chatFontSize ?? 15}
                  onChange={(e) => onUpdateSettings({ chatFontSize: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[var(--kora-text-secondary)] font-medium">줄 간격</span>
                  <span className="font-mono font-semibold text-[var(--kora-accent-text)] tabular-nums">
                    {(settings.chatLineHeight ?? 1.65).toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="채팅 줄 간격"
                  min={1.3}
                  max={2.1}
                  step={0.05}
                  value={settings.chatLineHeight ?? 1.65}
                  onChange={(e) => onUpdateSettings({ chatLineHeight: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
            </div>

            <div className="px-3.5 py-3 flex items-center justify-between gap-3">
              <span className="text-[14px] font-medium text-[var(--kora-text)] shrink-0">
                말풍선 너비
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'compact', label: '좁게' },
                    { id: 'normal', label: '보통' },
                    { id: 'wide', label: '넓게' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateSettings({ chatBubbleWidth: opt.id })}
                    className={`min-h-[42px] min-w-0 overflow-hidden px-3 rounded-xl text-[13px] font-semibold transition-colors whitespace-nowrap ${
                      (settings.chatBubbleWidth || 'normal') === opt.id
                        ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                        : 'bg-black/[0.04] dark:bg-white/[0.06] text-[var(--kora-text-muted)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Live Preview in selected Light/Dark Palette Mode */}
            <div
              data-testid="settings-chat-style-preview"
              data-preview-theme={editingPaletteMode}
              className={`px-3.5 py-3.5 space-y-2.5 transition-colors ${
                editingIsLight
                  ? 'bg-[#EFF7FD] text-[#0F172A]'
                  : 'bg-[#0B0E17] text-[#F1F5F9]'
              }`}
            >
              <div
                className={`flex items-center justify-between text-[12px] ${
                  editingIsLight ? 'text-slate-600' : 'text-slate-400'
                }`}
              >
                <span className="font-semibold">
                  실시간 미리보기 ({editingIsLight ? '라이트' : '다크'} ·{' '}
                  {chatViewMode === 'novel' ? '소설 몰입 뷰' : '말풍선 뷰'})
                </span>
                <span>1:1 · 그룹 대화 공통</span>
              </div>
              <div
                style={{
                  fontSize: `${settings.chatFontSize ?? 15}px`,
                  lineHeight: settings.chatLineHeight ?? 1.65,
                }}
                className="space-y-2.5"
              >
                <div
                  className={
                    chatViewMode === 'novel'
                      ? 'py-0.5'
                      : `${previewMaxWidthClass} rounded-2xl px-3.5 py-2.5 border ${
                          editingIsLight
                            ? 'bg-[#F8FAFC] border-slate-200 text-slate-900'
                            : 'bg-[#161B26] border-white/10 text-slate-100'
                        }`
                  }
                >
                  <ChatFormattedText
                    text={
                      '창밖으로 빗방울이 잔잔하게 떨어졌다. *그녀는 천천히 고개를 들어 미소 지었다.* "오래 기다렸지? 이제 바로 시작하자." \'오늘 대화는 꼭 기억해 두어야겠어.\' **중요한 약속**이었다.\n\n```status\n장소: 조용한 카페\n기분: 설렘 (78%)\n```\n\n| 항목 | 상태 |\n|---|---|\n| 호감도 | 높음 |\n| 시간 | 오후 4:20 |'
                    }
                    colors={chatColors}
                    theme={editingPaletteMode}
                    isNovel={chatViewMode === 'novel'}
                  />
                </div>
                <div className="flex justify-end">
                  <div
                    className={`${previewMaxWidthClass} rounded-2xl px-3.5 py-2 text-sm border ${
                      chatColors.enabled && chatColors.applyToUserMessages
                        ? editingIsLight
                          ? 'bg-[#DBEAFE] border-sky-300/70 text-slate-900'
                          : 'bg-[#25182B] border-pink-400/35 text-slate-100'
                        : editingIsLight
                          ? 'bg-[#0284C7] border-[#0284C7] text-white'
                          : 'bg-[#38BDF8] border-[#38BDF8] text-[#090D16]'
                    }`}
                  >
                    <ChatFormattedText
                      text={
                        '*우산을 접어두며* "괜찮아, 나도 방금 도착했어." \'생각보다 일찍 만났네.\''
                      }
                      colors={chatColors}
                      theme={editingPaletteMode}
                      isUser
                      isNovel={chatViewMode === 'novel'}
                    />
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

/* =========================================================================
 * Subview C: 데이터 · 백업 · 업데이트
 * ========================================================================= */
export const DataBackupUpdateSettingsView: React.FC<{
  settings: EngineSettings;
  messageCount?: number;
  onExportBackup: () => void | Promise<void>;
  onImportBackup: (jsonText: string) => { ok: boolean; error?: string } | void | Promise<{ ok: boolean; error?: string } | void>;
  onClearHistory?: (targets?: { solo?: boolean; group?: boolean; ltm?: boolean }) => void | Promise<void>;
  onBack: () => void;
  embeddedInSplitLayout?: boolean;
}> = ({
  settings,
  messageCount = 0,
  onExportBackup,
  onImportBackup,
  onClearHistory,
  onBack,
  embeddedInSplitLayout = false,
}) => {
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const isDesktop = isDesktopApp();
  const isNative = isNativeAndroidApp();

  const [versionText, setVersionText] = useState('');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [clearingWebCache, setClearingWebCache] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [clearingHistory, setClearingHistory] = useState(false);
  const [cacheBytes, setCacheBytes] = useState<number | null>(null);
  const [webCacheBytes, setWebCacheBytes] = useState<number | null>(null);
  const [desktopUpdate, setDesktopUpdate] = useState<DesktopUpdateCheckResult | null>(null);
  const [androidUpdate, setAndroidUpdate] = useState<{
    version: string;
    apkUrl: string;
  } | null>(null);
  const [apkDownloadSnap, setApkDownloadSnap] = useState<GlobalOtaDownloadSnapshot | null>(() =>
    getGlobalOtaDownloadSnapshot(GLOBAL_APP_APK_KEY)
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [clearCacheConfirmOpen, setClearCacheConfirmOpen] = useState(false);
  const [clearWebCacheConfirmOpen, setClearWebCacheConfirmOpen] = useState(false);
  const [clearHistoryConfirmOpen, setClearHistoryConfirmOpen] = useState(false);
  const [clearSoloChecked, setClearSoloChecked] = useState(true);
  const [clearGroupChecked, setClearGroupChecked] = useState(true);
  const [clearLtmChecked, setClearLtmChecked] = useState(false);

  const showToast = useCallback((msg: string, isErr = false) => {
    if (isErr) {
      setErrorMsg(msg);
      setNotice(null);
    } else {
      setNotice(msg);
      setErrorMsg(null);
    }
  }, []);

  useEffect(() => {
    return subscribeGlobalOtaDownloads((snaps) => {
      setApkDownloadSnap(snaps[GLOBAL_APP_APK_KEY] || null);
    });
  }, []);

  const measureTempFilesSize = useCallback(async () => {
    try {
      let nativeBytes = 0;
      let browserCacheBytes = 0;
      if (isNative && typeof KoraOnDevice.getAppCacheSize === 'function') {
        const res = await KoraOnDevice.getAppCacheSize();
        if (res && typeof res.totalBytes === 'number' && Number.isFinite(res.totalBytes)) {
          nativeBytes += Math.max(0, res.totalBytes);
        }
      }
      if (typeof caches !== 'undefined') {
        try {
          const keys = await caches.keys();
          for (const key of keys) {
            const cache = await caches.open(key);
            const requests = await cache.keys();
            for (const req of requests.slice(0, 120)) {
              const resp = await cache.match(req);
              if (!resp) continue;
              const cl = Number(resp.headers.get('content-length') || 0);
              if (Number.isFinite(cl) && cl > 0) {
                browserCacheBytes += cl;
              } else {
                const blob = await resp.clone().blob().catch(() => null);
                if (blob) browserCacheBytes += blob.size;
              }
            }
          }
        } catch {
          /* ignore CacheStorage estimation error */
        }
      }
      setCacheBytes(nativeBytes);
      setWebCacheBytes(browserCacheBytes);
    } catch {
      setCacheBytes(0);
      setWebCacheBytes(0);
    }
  }, [isNative]);

  useEffect(() => {
    void measureTempFilesSize();
  }, [measureTempFilesSize]);

  useEffect(() => {
    let alive = true;
    if (isDesktop) {
      const bridge = getDesktopBridge();
      void bridge
        ?.getServerInfo?.()
        .then((info) => {
          if (alive && info?.version) {
            setVersionText(`v${info.version.replace(/^v/i, '')}`);
          }
        })
        .catch(() => {
          if (alive) setVersionText('데스크톱');
        });
      if (settings.autoCheckUpdates !== false && bridge?.checkDesktopUpdate) {
        void bridge
          .checkDesktopUpdate()
          .then((res) => {
            if (alive && res?.ok && res.hasUpdate) {
              setDesktopUpdate(res);
            }
          })
          .catch(() => undefined);
      }
    } else {
      void inspectInstalledComponents()
        .then((info) => {
          if (!alive) return;
          const ver = (
            info.installedInfo?.versionName ||
            info.localManifest?.appVersion ||
            '1.0'
          ).replace(/^v/i, '');
          setVersionText(`v${ver}`);
        })
        .catch(() => {
          if (alive) setVersionText('최신');
        });
      if (isNative && settings.autoCheckUpdates !== false) {
        void runOneClickComponentUpdate({
          manifestUrl: settings.componentManifestUrl || DEFAULT_COMPONENT_MANIFEST_URL,
          autoInstallApk: false,
        })
          .then((summary) => {
            if (alive && summary.apkUpdateAvailable && summary.apkUrl) {
              setAndroidUpdate({
                version: (summary.apkVersion || '').replace(/^v/i, '') || '최신',
                apkUrl: summary.apkUrl,
              });
            }
          })
          .catch(() => undefined);
      }
    }
    return () => {
      alive = false;
    };
  }, [isDesktop, isNative, settings.autoCheckUpdates, settings.componentManifestUrl]);

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      if (isDesktop) {
        const bridge = getDesktopBridge();
        if (!bridge?.checkDesktopUpdate) {
          showToast('현재 환경에서는 자동 업데이트 확인을 지원하지 않습니다.', true);
          return;
        }
        const res = await bridge.checkDesktopUpdate();
        setDesktopUpdate(res);
        if (!res.ok) {
          showToast(res.error || '업데이트 정보를 불러오지 못했습니다.', true);
        } else if (res.hasUpdate) {
          showToast(`새 버전 v${res.latestVersion}이 준비되었습니다. 지금 설치를 눌러 진행하세요.`);
        } else {
          showToast(`현재 최신 버전 v${res.currentVersion}을 사용 중입니다.`);
        }
        return;
      }
      if (!isNative) {
        showToast('웹 환경은 항상 최신 버전으로 실행됩니다.');
        return;
      }
      const summary = await runOneClickComponentUpdate({
        manifestUrl: settings.componentManifestUrl || DEFAULT_COMPONENT_MANIFEST_URL,
        autoInstallApk: false,
      });
      if (summary.apkUpdateAvailable && summary.apkUrl) {
        const cleanVer = (summary.apkVersion || '').replace(/^v/i, '') || '최신';
        setAndroidUpdate({
          version: cleanVer,
          apkUrl: summary.apkUrl,
        });
        showToast(`새 버전 v${cleanVer}이 감지되었습니다. [지금 설치] 버튼을 눌러 바로 설치하세요.`);
      } else {
        setAndroidUpdate(null);
        showToast(summary.notice || '현재 최신 버전을 사용 중입니다.');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '업데이트 확인에 실패했습니다.', true);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallUpdateNow = async () => {
    if (installingUpdate || apkDownloadSnap?.active) return;
    if (isDesktop && desktopUpdate?.hasUpdate && desktopUpdate.downloadUrl) {
      const bridge = getDesktopBridge();
      if (!bridge?.downloadAndInstallUpdate) return;
      setInstallingUpdate(true);
      try {
        const res = await bridge.downloadAndInstallUpdate({
          downloadUrl: desktopUpdate.downloadUrl,
          assetName: desktopUpdate.assetName,
          expectedSha256: desktopUpdate.expectedSha256,
        });
        if (!res.ok) {
          showToast(res.error || '업데이트 설치를 시작하지 못했습니다.', true);
        } else {
          showToast('설치 파일 다운로드 및 자동 재실행을 시작합니다.');
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '업데이트 설치에 실패했습니다.', true);
      } finally {
        setInstallingUpdate(false);
      }
      return;
    }

    if (isNative && androidUpdate?.apkUrl) {
      setInstallingUpdate(true);
      try {
        const res = await startGlobalApkDownload({
          key: GLOBAL_APP_APK_KEY,
          apkUrl: androidUpdate.apkUrl,
          fileName: `RonaAI-${androidUpdate.version || 'latest'}.apk`,
          componentName: 'Rona AI 앱',
          successNotice: `v${androidUpdate.version} 설치 화면이 열렸습니다.`,
        });
        if (res.needsInstallPermission) {
          showToast('알 수 없는 앱 설치 권한을 허용한 뒤 [지금 설치]를 다시 눌러 주세요.');
        } else {
          showToast(`v${androidUpdate.version} 설치를 시작했습니다.`);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'APK 다운로드에 실패했습니다.', true);
      } finally {
        setInstallingUpdate(false);
      }
    }
  };

  const handleConfirmClearTempFiles = async () => {
    if (clearingCache) return;
    setClearingCache(true);
    setClearCacheConfirmOpen(false);
    try {
      let freedBytes = 0;
      if (isNative && typeof KoraOnDevice.clearAppCache === 'function') {
        const nativeRes = await KoraOnDevice.clearAppCache();
        if (nativeRes && typeof nativeRes.freedBytes === 'number') {
          freedBytes += Math.max(0, nativeRes.freedBytes);
        }
      }
      await measureTempFilesSize();
      showToast(
        freedBytes > 0
          ? `임시 파일 ${formatBytesLabel(freedBytes)}를 삭제했습니다. 대화와 캐릭터는 그대로 유지됩니다.`
          : '임시 파일을 삭제했습니다. 대화와 캐릭터는 그대로 유지됩니다.'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '임시 파일 삭제에 실패했습니다.', true);
    } finally {
      setClearingCache(false);
    }
  };

  const handleConfirmClearWebCache = async () => {
    if (clearingWebCache) return;
    setClearingWebCache(true);
    setClearWebCacheConfirmOpen(false);
    try {
      const beforeBytes = webCacheBytes ?? 0;
      let freedBytes = 0;
      clearRuntimeHttpCache();
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if (typeof window !== 'undefined' && window.sessionStorage) {
        try {
          const cacheKeys: string[] = [];
          for (let i = 0; i < window.sessionStorage.length; i += 1) {
            const key = window.sessionStorage.key(i);
            if (key && /(?:^|[:_-])cache(?:$|[:_-])/i.test(key)) {
              cacheKeys.push(key);
            }
          }
          for (const key of cacheKeys) {
            window.sessionStorage.removeItem(key);
          }
        } catch {
          /* ignore sessionStorage cache key cleanup error */
        }
      }
      if (beforeBytes > 0) {
        freedBytes = beforeBytes;
      }
      await measureTempFilesSize();
      showToast(
        freedBytes > 0
          ? `앱 · 웹뷰 캐시를 삭제했습니다. ${formatBytesLabel(freedBytes)} 정리 완료. 대화와 캐릭터, 모델은 그대로 유지됩니다.`
          : '앱 · 웹뷰 캐시를 삭제했습니다. 대화와 캐릭터, 모델은 그대로 유지됩니다.'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '캐시 삭제에 실패했습니다.', true);
    } finally {
      setClearingWebCache(false);
    }
  };

  const handleConfirmClearAllHistory = async () => {
    if (!onClearHistory || clearingHistory) return;
    if (!clearSoloChecked && !clearGroupChecked && !clearLtmChecked) {
      showToast('삭제할 항목을 하나 이상 선택해 주세요.', true);
      return;
    }
    setClearingHistory(true);
    try {
      await Promise.resolve(
        onClearHistory({
          solo: clearSoloChecked,
          group: clearGroupChecked,
          ltm: clearLtmChecked,
        })
      );
      setClearHistoryConfirmOpen(false);
      showToast('선택한 대화 내용을 모두 삭제했습니다.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '대화 내용 삭제에 실패했습니다.', true);
    } finally {
      setClearingHistory(false);
    }
  };

  const hasDirectUpdate = Boolean(
    (desktopUpdate?.hasUpdate && desktopUpdate.downloadUrl) ||
      (androidUpdate && androidUpdate.apkUrl)
  );
  const directUpdateVersion = desktopUpdate?.hasUpdate
    ? desktopUpdate.latestVersion
    : androidUpdate?.version || '';

  return (
    <div data-testid="settings-data-backup-view" className="h-full flex flex-col overflow-hidden">
      <header className="sticky top-0 z-20 shrink-0 pt-[var(--safe-top)] bg-[var(--kora-header)] backdrop-blur-md border-b border-[var(--kora-border)]">
        <div className={`${embeddedInSplitLayout ? 'w-full px-6' : 'max-w-2xl md:max-w-none w-full mx-auto px-4 md:px-8'} h-13 flex items-center justify-between gap-2`}>
          <div className="flex items-center gap-2 min-w-0">
            {!embeddedInSplitLayout && (
            <button
              type="button"
              onClick={onBack}
              aria-label="설정으로 돌아가기"
              className="touch-target w-11 h-11 min-w-[44px] min-h-[44px] -ml-2 rounded-xl hover:bg-black/[0.06] dark:hover:bg-white/10 flex items-center justify-center text-[var(--kora-text)] shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            )}
            <h1 className="text-[15px] font-semibold text-[var(--kora-text)] truncate">
              데이터 · 백업 · 업데이트
            </h1>
          </div>
          <span className="text-[12px] font-medium text-[var(--kora-text-muted)] tabular-nums shrink-0">
            {versionText ? versionText : <SkeletonPill className="h-4 w-14" label="버전 확인 중" />}
          </span>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="max-w-2xl md:max-w-[960px] mx-auto px-4 md:px-6 lg:px-8 pt-4 pb-[max(2.5rem,var(--safe-bottom))] space-y-4">
          <section className="rona-glass-card rounded-xl divide-y divide-[var(--kora-border)] overflow-hidden">
            <button
              type="button"
              disabled={exportingBackup}
              onClick={async () => {
                if (exportingBackup) return;
                setExportingBackup(true);
                try {
                  await onExportBackup();
                  showToast('백업 파일을 내보냈습니다.');
                } catch (err) {
                  showToast(
                    err instanceof Error ? err.message : '데이터 백업에 실패했습니다.',
                    true
                  );
                } finally {
                  setExportingBackup(false);
                }
              }}
              className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.035] disabled:opacity-60"
            >
              <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-[var(--kora-text)]">
                <Download className="w-4 h-4 text-[var(--kora-text-secondary)] shrink-0" />
                {exportingBackup ? '백업 파일 생성 중...' : '데이터 백업'}
              </span>
              <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
            >
              <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-[var(--kora-text)]">
                <Upload className="w-4 h-4 text-[var(--kora-text-secondary)] shrink-0" />
                백업에서 복원
              </span>
              <ChevronRight className="w-4 h-4 text-[var(--kora-text-muted)] shrink-0" />
            </button>
            <input
              ref={backupInputRef}
              type="file"
              aria-label="백업 파일 선택"
              accept=".json,application/json"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  const text = await file.text();
                  const res = await Promise.resolve(onImportBackup(text));
                  if (res && !res.ok) {
                    showToast(res.error || '백업 복원에 실패했습니다.', true);
                  } else {
                    showToast('백업 데이터를 복원했습니다.');
                  }
                } catch (err) {
                  showToast(
                    err instanceof Error ? err.message : '백업 파일을 읽지 못했습니다.',
                    true
                  );
                }
              }}
            />

            {/* App Update Check + Direct Install */}
            <div className="px-3.5 py-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[13.5px] font-medium text-[var(--kora-text)] truncate">
                    앱 업데이트
                  </p>
                  <p className="text-[12px] text-[var(--kora-text-muted)] tabular-nums truncate mt-0.5 flex items-center gap-1">
                    <span>현재</span>
                    {versionText ? (
                      <span>{versionText}</span>
                    ) : (
                      <SkeletonPill className="h-3.5 w-14" label="버전 확인 중" />
                    )}
                    {hasDirectUpdate ? ` · 새 버전 v${directUpdateVersion} 있음` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {hasDirectUpdate && (
                    <button
                      type="button"
                      data-testid="settings-install-update-now"
                      disabled={installingUpdate || Boolean(apkDownloadSnap?.active)}
                      onClick={() => void handleInstallUpdateNow()}
                      className="min-h-[38px] px-3 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-[12px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-55"
                    >
                      {apkDownloadSnap?.active
                        ? `설치 중 ${Math.max(0, apkDownloadSnap.percent)}%`
                        : installingUpdate
                          ? '준비 중...'
                          : '지금 설치'}
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="settings-check-update-btn"
                    disabled={checkingUpdate}
                    onClick={() => void handleCheckUpdate()}
                    className="min-h-[38px] px-3 rounded-lg border border-[var(--kora-border-strong)] bg-black/[0.04] dark:bg-white/[0.06] text-[12px] font-medium text-[var(--kora-text)] inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-55"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`}
                    />
                    <span>확인</span>
                  </button>
                </div>
              </div>

              {apkDownloadSnap?.active && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[12px] text-[var(--kora-text-muted)] tabular-nums">
                    <span className="truncate">{apkDownloadSnap.message}</span>
                    <span>{Math.max(0, apkDownloadSnap.percent)}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--kora-accent)] transition-all duration-200"
                      style={{
                        width: `${Math.max(4, Math.min(100, apkDownloadSnap.percent || 4))}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Temp Files Delete */}
            <button
              type="button"
              data-testid="settings-delete-temp-files"
              disabled={clearingCache}
              onClick={() => setClearCacheConfirmOpen(true)}
              className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.035] disabled:opacity-60"
            >
              <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-[var(--kora-text)]">
                <HardDrive className="w-4 h-4 text-[var(--kora-text-secondary)] shrink-0" />
                임시 파일 삭제
              </span>
              <span className="text-xs font-medium text-[var(--kora-text-muted)] tabular-nums shrink-0">
                {clearingCache ? '삭제 중...' : formatBytesLabel(cacheBytes)}
              </span>
            </button>

            {/* App & WebView Cache Delete */}
            <button
              type="button"
              data-testid="settings-clear-cache"
              disabled={clearingWebCache}
              onClick={() => setClearWebCacheConfirmOpen(true)}
              className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.035] disabled:opacity-60"
            >
              <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-[var(--kora-text)]">
                <Database className="w-4 h-4 text-[var(--kora-text-secondary)] shrink-0" />
                캐시 삭제
              </span>
              <span className="text-xs font-medium text-[var(--kora-text-muted)] tabular-nums shrink-0">
                {clearingWebCache ? '정리 중...' : formatBytesLabel(webCacheBytes)}
              </span>
            </button>

            {/* Clear All Conversations */}
            {onClearHistory && (
              <button
                type="button"
                data-testid="settings-delete-all-history"
                onClick={() => {
                  setClearSoloChecked(true);
                  setClearGroupChecked(true);
                  setClearLtmChecked(false);
                  setClearHistoryConfirmOpen(true);
                }}
                className="w-full min-h-[48px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-rose-500/[0.08]"
              >
                <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-rose-500 dark:text-rose-400">
                  <Trash2 className="w-4 h-4 shrink-0" />
                  전체 대화 내용 삭제
                </span>
                <span className="text-xs font-medium text-[var(--kora-text-muted)] tabular-nums shrink-0">
                  {messageCount > 0 ? `${messageCount.toLocaleString()}개 메시지` : '비어 있음'}
                </span>
              </button>
            )}
          </section>

          {(notice || errorMsg) && (
            <div
              role="status"
              className={`rounded-xl px-3.5 py-2.5 text-xs font-medium border ${
                errorMsg
                  ? 'border-rose-500/35 bg-rose-500/12 text-rose-600 dark:text-rose-300'
                  : 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {errorMsg || notice}
            </div>
          )}
        </div>
      </div>

      {/* Confirm Modal: Delete Temp Files */}
      {clearCacheConfirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setClearCacheConfirmOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="임시 파일 삭제 확인"
            className="w-full max-w-sm rounded-2xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] p-4 space-y-3.5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                <h3 className="text-[15px] font-bold text-[var(--kora-text)]">임시 파일 삭제</h3>
              </div>
              <button
                type="button"
                onClick={() => setClearCacheConfirmOpen(false)}
                className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--kora-text-muted)] hover:bg-white/10"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--kora-text-secondary)] leading-relaxed">
              현재 임시 파일 용량은{' '}
              <strong className="text-[var(--kora-text)] tabular-nums">
                {formatBytesLabel(cacheBytes)}
              </strong>
              입니다. 임시 파일만 삭제되며 대화 기록, 캐릭터, 내려받은 모델 파일은 그대로 유지됩니다.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setClearCacheConfirmOpen(false)}
                className="h-8 px-3 rounded-lg bg-black/[0.06] dark:bg-white/[0.08] text-xs font-medium text-[var(--kora-text-secondary)]"
              >
                취소
              </button>
              <button
                type="button"
                data-testid="confirm-delete-temp-files"
                onClick={() => void handleConfirmClearTempFiles()}
                className="h-8 px-3.5 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold"
              >
                삭제하기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Modal: Clear App & WebView Cache */}
      {clearWebCacheConfirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setClearWebCacheConfirmOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="캐시 삭제 확인"
            className="w-full max-w-sm rounded-2xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] p-4 space-y-3.5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-[var(--kora-accent-text)] shrink-0" />
                <h3 className="text-[15px] font-bold text-[var(--kora-text)]">캐시 삭제</h3>
              </div>
              <button
                type="button"
                onClick={() => setClearWebCacheConfirmOpen(false)}
                className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--kora-text-muted)] hover:bg-white/10"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--kora-text-secondary)] leading-relaxed">
              현재 캐시 용량은{' '}
              <strong className="text-[var(--kora-text)] tabular-nums">
                {formatBytesLabel(webCacheBytes)}
              </strong>
              입니다. 앱과 웹뷰 캐시만 정리되며 대화 기록, 캐릭터, 내려받은 모델은 그대로 유지됩니다.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setClearWebCacheConfirmOpen(false)}
                className="h-8 px-3 rounded-lg bg-black/[0.06] dark:bg-white/[0.08] text-xs font-medium text-[var(--kora-text-secondary)]"
              >
                취소
              </button>
              <button
                type="button"
                data-testid="confirm-clear-cache"
                onClick={() => void handleConfirmClearWebCache()}
                className="h-8 px-3.5 rounded-lg bg-[var(--kora-accent)] text-[var(--kora-accent-ink)] text-xs font-semibold"
              >
                캐시 삭제
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Modal: Delete All Conversations */}
      {clearHistoryConfirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setClearHistoryConfirmOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="전체 대화 내용 삭제 확인"
            className="w-full max-w-sm rounded-2xl border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] p-4 space-y-3.5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                <h3 className="text-[15px] font-bold text-[var(--kora-text)]">전체 대화 내용 삭제</h3>
              </div>
              <button
                type="button"
                onClick={() => setClearHistoryConfirmOpen(false)}
                className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--kora-text-muted)] hover:bg-white/10"
                aria-label="닫기"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--kora-text-secondary)] leading-relaxed">
              선택한 대화 기록을 모두 삭제합니다. 캐릭터와 설정은 유지되지만 삭제된 대화 내용은 복구할 수 없습니다.
            </p>
            <div className="rounded-xl border border-[var(--kora-border)] bg-black/[0.03] dark:bg-white/[0.03] divide-y divide-[var(--kora-border)] overflow-hidden">
              <label className="px-3 py-2.5 flex items-center gap-2.5 text-xs font-medium text-[var(--kora-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearSoloChecked}
                  onChange={(e) => setClearSoloChecked(e.target.checked)}
                  className="rounded"
                />
                <span>1:1 대화 내용 전체 삭제</span>
              </label>
              <label className="px-3 py-2.5 flex items-center gap-2.5 text-xs font-medium text-[var(--kora-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearGroupChecked}
                  onChange={(e) => setClearGroupChecked(e.target.checked)}
                  className="rounded"
                />
                <span>그룹 대화 내용 전체 삭제</span>
              </label>
              <label className="px-3 py-2.5 flex items-center gap-2.5 text-xs font-medium text-[var(--kora-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearLtmChecked}
                  onChange={(e) => setClearLtmChecked(e.target.checked)}
                  className="rounded"
                />
                <span>장기 기억도 함께 초기화</span>
              </label>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setClearHistoryConfirmOpen(false)}
                className="h-8 px-3 rounded-lg bg-black/[0.06] dark:bg-white/[0.08] text-xs font-medium text-[var(--kora-text-secondary)]"
              >
                취소
              </button>
              <button
                type="button"
                data-testid="confirm-delete-all-history"
                disabled={clearingHistory || (!clearSoloChecked && !clearGroupChecked && !clearLtmChecked)}
                onClick={() => void handleConfirmClearAllHistory()}
                className="h-8 px-3.5 rounded-lg bg-rose-500 text-white text-xs font-semibold disabled:opacity-45"
              >
                {clearingHistory ? '삭제 중...' : '전체 삭제'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
