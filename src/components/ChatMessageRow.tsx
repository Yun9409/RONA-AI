import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FastForward,
  GitBranch,
  Loader2,
  MoreVertical,
  RotateCcw,
  Sparkles,
  Trash2,
  User,
  Wand2,
} from 'lucide-react';
import type {
  CharacterCard,
  ChatMessage,
  EngineSettings,
  ExtractedImageMeta,
  LocalModel,
  VisionReversePromptResult,
} from '../types/studio';
import type { ProcessedRisuMessage } from '../utils/risuRenderer';
import type { ImageGenerationProgress } from '../utils/imageBackends';
import type { ComfyPcWorkflowSchemaCache } from '../utils/modelHubAndComfy';
import type { EmotionDefinition } from '../utils/emotionEngine';
import { formatDisplayModelName } from '../utils/chatFormatting';
import { stripEmotionTags } from '../utils/emotionEngine';
import { extractThinkingAndContent } from '../utils/localBackends';
import { extractImageMetadataFromDataUrl } from '../utils/imageMetadataExtractor';
import { EmotionCharacterAvatar } from './CharacterAvatar';
import { ChatImageAnalysisCard } from './ChatImageAnalysisCard';
import { MemoizedChatFormattedText, MemoizedRisuMessageView } from './ChatPerfPrimitives';
import { MlKitTtsButton } from './MlKitAssistWidgets';
import type { RisuCardButtonEvent } from './RisuMessageView';

export interface ChatMessageRowActions {
  onEditingDraftChange: (draft: string) => void;
  onCancelEdit: () => void;
  onSaveEditedMessage: (msgId: string, resend: boolean) => void;
  onStartEdit: (msgId: string, content: string) => void;
  onToggleThinking: (msgId: string) => void;
  onCardButtonClick: (ev: RisuCardButtonEvent) => void;
  onGenerateCodePrompt: (code: string, targetMessageId: string) => void;
  onPreviewChatImage: (payload: { msgId: string; dataUrl: string; prompt: string }) => void;
  onOpenMetaGenerate: (meta: ExtractedImageMeta, imageDataUrl: string) => void;
  onGenerateFromVision: (analysis: VisionReversePromptResult) => void;
  onVisionAnalyzed: (msgId: string, analysis: VisionReversePromptResult) => void;
  onApplyToCharacter: (payload: { positivePrompt: string; meta?: ExtractedImageMeta }) => void;
  onOpenModelSheet: () => void;
  onSwipeGreeting: (delta: number) => void;
  onRegenerateLast: () => void;
  onContinueLast: () => void;
  onGenerateSceneImage: (msgId: string) => void;
  onRerunLastUser: () => void;
  onCopyMessage: (msgId: string, text: string) => void;
  onToggleDisableMessage: (msgId: string) => void;
  onBranchSessionAt: (idx: number) => void;
  onDeleteMessage: (msgId: string) => void;
  onMlKitNotice: (msg: string) => void;
}

export interface ChatMessageRowProps {
  msg: ChatMessage;
  idx: number;
  isLastMessage: boolean;
  totalGreetingsCount: number;
  processed: ProcessedRisuMessage;
  isContextDisabled: boolean;
  isEditingThis: boolean;
  editingDraft: string;
  isThinkingExpanded: boolean;
  isCopied: boolean;
  isGeneratingThisScene: boolean;
  isAnyGeneratingScene: boolean;
  activeSceneProgress?: ImageGenerationProgress | null;
  activeSceneStatus?: string | null;
  activeSceneDims?: { width: number; height: number } | null;
  isSending: boolean;
  effectiveUserName: string;
  effectiveCharName: string;
  activeChar: CharacterCard | undefined;
  allowCardScripts?: boolean;
  avatarSrc: string | undefined;
  emotionDef: EmotionDefinition | null;
  enableEmotionFx: boolean;
  settings: EngineSettings;
  settingsRef?: React.MutableRefObject<EngineSettings>;
  models: LocalModel[];
  comfySchemaCache: ComfyPcWorkflowSchemaCache | null;
  actionsRef: React.MutableRefObject<ChatMessageRowActions>;
}

export { formatDisplayModelName } from '../utils/chatFormatting';

function areChatRenderSettingsEqual(
  prev: EngineSettings,
  next: EngineSettings,
  hasAttachedImage: boolean,
  isGeneratingScene: boolean
): boolean {
  if (prev === next) return true;
  if (
    prev.theme !== next.theme ||
    prev.chatViewMode !== next.chatViewMode ||
    prev.renderRisuCustomUi !== next.renderRisuCustomUi ||
    prev.chatBubbleWidth !== next.chatBubbleWidth ||
    prev.showMessageTimestamps !== next.showMessageTimestamps ||
    prev.showModelBadge !== next.showModelBadge ||
    prev.chatFontSize !== next.chatFontSize ||
    prev.chatLineHeight !== next.chatLineHeight ||
    prev.chatTextColors !== next.chatTextColors
  ) {
    return false;
  }
  if (isGeneratingScene && (prev.imgWidth !== next.imgWidth || prev.imgHeight !== next.imgHeight)) {
    return false;
  }
  if (hasAttachedImage) {
    if (
      prev.imgPositivePrompt !== next.imgPositivePrompt ||
      prev.pcServerBaseUrl !== next.pcServerBaseUrl ||
      prev.pcServerEnabled !== next.pcServerEnabled ||
      prev.activeLlmRuntime !== next.activeLlmRuntime ||
      prev.llmModelName !== next.llmModelName ||
      prev.imageBackend !== next.imageBackend ||
      prev.mlKitGenAi !== next.mlKitGenAi
    ) {
      return false;
    }
  }
  return true;
}

export function areChatMessageRowPropsEqual(
  prev: ChatMessageRowProps,
  next: ChatMessageRowProps
): boolean {
  if (
    prev.msg !== next.msg ||
    prev.idx !== next.idx ||
    prev.isLastMessage !== next.isLastMessage ||
    prev.totalGreetingsCount !== next.totalGreetingsCount ||
    prev.processed !== next.processed ||
    prev.isContextDisabled !== next.isContextDisabled ||
    prev.isEditingThis !== next.isEditingThis ||
    prev.editingDraft !== next.editingDraft ||
    prev.isThinkingExpanded !== next.isThinkingExpanded ||
    prev.isCopied !== next.isCopied ||
    prev.isGeneratingThisScene !== next.isGeneratingThisScene ||
    prev.isAnyGeneratingScene !== next.isAnyGeneratingScene ||
    prev.activeSceneProgress !== next.activeSceneProgress ||
    prev.activeSceneStatus !== next.activeSceneStatus ||
    prev.activeSceneDims !== next.activeSceneDims ||
    prev.isSending !== next.isSending ||
    prev.effectiveUserName !== next.effectiveUserName ||
    prev.effectiveCharName !== next.effectiveCharName ||
    prev.activeChar !== next.activeChar ||
    Boolean(prev.allowCardScripts) !== Boolean(next.allowCardScripts) ||
    prev.avatarSrc !== next.avatarSrc ||
    prev.emotionDef !== next.emotionDef ||
    prev.enableEmotionFx !== next.enableEmotionFx ||
    prev.actionsRef !== next.actionsRef ||
    prev.settingsRef !== next.settingsRef
  ) {
    return false;
  }
  const hasAttachedImage = Boolean(prev.msg.attachedImage || next.msg.attachedImage);
  if (hasAttachedImage && (prev.models !== next.models || prev.comfySchemaCache !== next.comfySchemaCache)) {
    return false;
  }
  return areChatRenderSettingsEqual(
    prev.settings,
    next.settings,
    hasAttachedImage,
    prev.isGeneratingThisScene || next.isGeneratingThisScene
  );
}

const MENU_ITEM_BASE_CLS =
  'w-full min-h-[42px] px-3 py-2 rounded-xl text-[13px] font-medium leading-none whitespace-nowrap transition-colors inline-flex items-center justify-start gap-2.5 disabled:opacity-40';

const MENU_ITEM_CLS = `${MENU_ITEM_BASE_CLS} text-[var(--kora-text)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:bg-black/[0.08] dark:active:bg-white/[0.12]`;

export const ChatMessageRow: React.FC<ChatMessageRowProps> = React.memo(
  ({
    msg,
    idx,
    isLastMessage,
    totalGreetingsCount,
    processed,
    isContextDisabled,
    isEditingThis,
    editingDraft,
    isThinkingExpanded,
    isCopied,
    isGeneratingThisScene,
    isAnyGeneratingScene,
    activeSceneProgress,
    activeSceneStatus,
    activeSceneDims,
    isSending,
    effectiveUserName,
    effectiveCharName,
    activeChar,
    allowCardScripts = false,
    avatarSrc,
    emotionDef,
    enableEmotionFx,
    settings,
    settingsRef,
    models,
    comfySchemaCache,
    actionsRef,
  }) => {
    const liveSettings = settingsRef?.current ?? settings;
    const isUser = msg.role === 'user';
    const isNovelView = settings.chatViewMode === 'novel';
    const useRisuFrame =
      !isUser && !isEditingThis && settings.renderRisuCustomUi && processed.hasRichUiOrAssets;
    const msgThinking = !isUser ? msg.thinking || extractThinkingAndContent(msg.content).thinking : '';

    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const triggerBtnRef = useRef<HTMLButtonElement | null>(null);
    const menuPopoverRef = useRef<HTMLDivElement | null>(null);
    const [menuPosStyle, setMenuPosStyle] = useState<React.CSSProperties>({
      position: 'fixed',
      top: -9999,
      left: -9999,
      visibility: 'hidden',
    });

    const closeMenu = useCallback(() => {
      setIsMenuOpen(false);
    }, []);

    const runMenuAction = (fn: () => void) => {
      setIsMenuOpen(false);
      fn();
    };

    useEffect(() => {
      if (isEditingThis && isMenuOpen) {
        setIsMenuOpen(false);
      }
    }, [isEditingThis, isMenuOpen]);

    useLayoutEffect(() => {
      if (!isMenuOpen || typeof window === 'undefined') return;
      const anchorEl = triggerBtnRef.current;
      const popEl = menuPopoverRef.current;
      if (!anchorEl || !popEl) return;

      const preferredAlign: 'start' | 'end' = isNovelView ? 'end' : isUser ? 'start' : 'end';
      const gap = 6;
      const margin = 8;

      const placePopover = () => {
        const aRect = anchorEl.getBoundingClientRect();
        const vv = window.visualViewport;
        const vpLeft = vv ? vv.offsetLeft : 0;
        const vpTop = vv ? vv.offsetTop : 0;
        const vpWidth = vv ? vv.width : window.innerWidth;
        const vpHeight = vv ? vv.height : window.innerHeight;
        const maxAvailWidth = Math.max(160, vpWidth - margin * 2);
        const maxAvailHeight = Math.max(120, vpHeight - margin * 2);

        const pRect = popEl.getBoundingClientRect();
        const popWidth = Math.min(maxAvailWidth, Math.max(188, pRect.width));
        const popHeight = Math.min(maxAvailHeight, Math.max(1, pRect.height));

        const spaceBelow = vpTop + vpHeight - margin - (aRect.bottom + gap);
        const spaceAbove = aRect.top - gap - (vpTop + margin);
        const openUpward = spaceBelow < popHeight && spaceAbove > spaceBelow;
        const rawTop = openUpward ? aRect.top - gap - popHeight : aRect.bottom + gap;
        const clampedTop = Math.max(
          vpTop + margin,
          Math.min(rawTop, vpTop + vpHeight - margin - popHeight)
        );

        let rawLeft = preferredAlign === 'end' ? aRect.right - popWidth : aRect.left;
        if (
          preferredAlign === 'end' &&
          rawLeft < vpLeft + margin &&
          aRect.left + popWidth <= vpLeft + vpWidth - margin
        ) {
          rawLeft = aRect.left;
        } else if (
          preferredAlign === 'start' &&
          rawLeft + popWidth > vpLeft + vpWidth - margin &&
          aRect.right - popWidth >= vpLeft + margin
        ) {
          rawLeft = aRect.right - popWidth;
        }
        const clampedLeft = Math.max(
          vpLeft + margin,
          Math.min(rawLeft, vpLeft + vpWidth - margin - popWidth)
        );

        setMenuPosStyle({
          position: 'fixed',
          top: Math.round(clampedTop),
          left: Math.round(clampedLeft),
          maxWidth: Math.round(maxAvailWidth),
          maxHeight: Math.round(maxAvailHeight),
          visibility: 'visible',
        });
      };

      placePopover();
      const raf = window.requestAnimationFrame(placePopover);

      const handlePointerDown = (ev: PointerEvent) => {
        const target = ev.target as Node | null;
        if (!target) return;
        if (popEl.contains(target) || anchorEl.contains(target)) return;
        setIsMenuOpen(false);
      };

      const handleKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          ev.stopPropagation();
          setIsMenuOpen(false);
          anchorEl.focus();
        }
      };

      const handleScroll = (ev: Event) => {
        const target = ev.target as Node | null;
        if (target && target !== document && target !== document.documentElement && popEl.contains(target)) {
          return;
        }
        setIsMenuOpen(false);
      };

      const handleResize = () => {
        setIsMenuOpen(false);
      };

      document.addEventListener('pointerdown', handlePointerDown, true);
      document.addEventListener('keydown', handleKeyDown, true);
      window.addEventListener('scroll', handleScroll, true);
      window.addEventListener('resize', handleResize, { passive: true });

      return () => {
        window.cancelAnimationFrame(raf);
        document.removeEventListener('pointerdown', handlePointerDown, true);
        document.removeEventListener('keydown', handleKeyDown, true);
        window.removeEventListener('scroll', handleScroll, true);
        window.removeEventListener('resize', handleResize);
      };
    }, [isMenuOpen, isNovelView, isUser]);

    const menuTriggerNode = !isEditingThis ? (
      <button
        ref={triggerBtnRef}
        type="button"
        aria-label="메시지 메뉴"
        aria-haspopup="menu"
        aria-expanded={isMenuOpen}
        data-testid="chat-message-menu-trigger"
        title={isGeneratingThisScene ? '장면 이미지 생성 중' : '메시지 메뉴'}
        onClick={() => setIsMenuOpen((prev) => !prev)}
        className={`relative inline-flex items-center justify-center min-w-[44px] min-h-[44px] shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kora-accent)] ${
          isNovelView ? 'ml-auto -my-2 -mr-2' : ''
        } ${
          isGeneratingThisScene || isMenuOpen
            ? 'text-[var(--kora-accent-text)]'
            : 'text-slate-500 dark:text-slate-400 hover:text-[var(--kora-accent-text)]'
        }`}
      >
        <span
          className={`inline-flex items-center justify-center w-[38px] h-[38px] rounded-full transition-colors ${
            isGeneratingThisScene
              ? 'bg-[var(--kora-accent-soft)] ring-1 ring-[var(--kora-accent-border)]'
              : isMenuOpen
                ? 'bg-[var(--kora-accent-soft)]'
                : 'hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
          }`}
        >
          <MoreVertical className="w-4 h-4 shrink-0" />
        </span>
        {isGeneratingThisScene && (
          <span
            aria-hidden="true"
            className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[var(--kora-accent)] animate-pulse"
          />
        )}
      </button>
    ) : null;

    const menuPopoverNode =
      isMenuOpen && !isEditingThis ? (
        <div
          ref={menuPopoverRef}
          role="menu"
          aria-label="메시지 메뉴"
          data-testid="chat-message-action-bar"
          style={{
            ...menuPosStyle,
            backgroundColor: 'color-mix(in srgb, var(--kora-surface-modal) 68%, var(--kora-bg) 32%)',
            backdropFilter: 'blur(28px) saturate(185%)',
            WebkitBackdropFilter: 'blur(28px) saturate(185%)',
          }}
          onClick={(e) => e.stopPropagation()}
          className="kora-glass-modal backdrop-blur-2xl border border-[var(--kora-border-strong)] shadow-2xl z-[120] min-w-[188px] rounded-2xl p-1.5 flex flex-col gap-0.5 overflow-y-auto text-[var(--kora-text)]"
        >
          {!isUser && idx === 0 && totalGreetingsCount > 1 && (
            <div className="flex items-center justify-between gap-1 pb-1 mb-1 border-b border-[var(--kora-border)]">
              <button
                type="button"
                onClick={() => actionsRef.current.onSwipeGreeting(-1)}
                className="min-h-[42px] min-w-[42px] rounded-xl text-[var(--kora-text)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] inline-flex items-center justify-center shrink-0 transition-colors"
                aria-label="이전 인사말"
              >
                <ChevronLeft className="w-4 h-4 shrink-0" />
              </button>
              <span className="text-[13px] font-mono font-semibold tabular-nums whitespace-nowrap text-[var(--kora-text)] px-1">
                {(msg.greetingIndex ?? 0) + 1}/{totalGreetingsCount}
              </span>
              <button
                type="button"
                onClick={() => actionsRef.current.onSwipeGreeting(1)}
                className="min-h-[42px] min-w-[42px] rounded-xl text-[var(--kora-text)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] inline-flex items-center justify-center shrink-0 transition-colors"
                aria-label="다음 인사말"
              >
                <ChevronRight className="w-4 h-4 shrink-0" />
              </button>
            </div>
          )}

          {!isUser && isLastMessage && idx > 0 && (
            <button
              type="button"
              role="menuitem"
              disabled={isSending}
              onClick={() => runMenuAction(() => actionsRef.current.onRegenerateLast())}
              className={MENU_ITEM_CLS}
            >
              <RotateCcw className="w-4 h-4 shrink-0" />
              <span>재생성</span>
            </button>
          )}

          {!isUser && isLastMessage && (
            <button
              type="button"
              role="menuitem"
              disabled={isSending}
              onClick={() => runMenuAction(() => actionsRef.current.onContinueLast())}
              className={MENU_ITEM_CLS}
            >
              <FastForward className="w-4 h-4 shrink-0" />
              <span>이어서 작성</span>
            </button>
          )}

          {!isUser && (
            <button
              type="button"
              role="menuitem"
              disabled={isSending || isAnyGeneratingScene}
              onClick={() => runMenuAction(() => actionsRef.current.onGenerateSceneImage(msg.id))}
              className={MENU_ITEM_CLS}
              title="이 대화 장면을 이미지로 생성"
            >
              <Wand2
                className={`w-4 h-4 shrink-0 ${
                  isGeneratingThisScene ? 'animate-spin text-[var(--kora-accent)]' : ''
                }`}
              />
              <span>{msg.attachedImage ? '이미지 다시 생성' : '장면 이미지'}</span>
            </button>
          )}

          {!isUser && (
            <MlKitTtsButton
              text={stripEmotionTags(extractThinkingAndContent(processed.plainText).content)}
              itemId={msg.id}
              settings={liveSettings}
              character={activeChar || undefined}
              emotion={msg.emotion}
              models={models}
              variant="menu"
              onAfterToggle={closeMenu}
              onNotice={(m) => actionsRef.current.onMlKitNotice(m)}
            />
          )}

          {isUser && isLastMessage && (
            <button
              type="button"
              role="menuitem"
              disabled={isSending}
              onClick={() => runMenuAction(() => actionsRef.current.onRerunLastUser())}
              className={`${MENU_ITEM_BASE_CLS} text-[var(--kora-accent-text)] hover:bg-[var(--kora-accent-soft)]`}
            >
              <RotateCcw className="w-4 h-4 shrink-0" />
              <span>답변 생성</span>
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            disabled={isSending}
            onClick={() => runMenuAction(() => actionsRef.current.onStartEdit(msg.id, msg.content))}
            className={MENU_ITEM_CLS}
          >
            <Edit3 className="w-4 h-4 shrink-0" />
            <span>수정</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() =>
              runMenuAction(() =>
                actionsRef.current.onCopyMessage(
                  msg.id,
                  isUser ? msg.content : stripEmotionTags(processed.plainText || msg.content)
                )
              )
            }
            className={MENU_ITEM_CLS}
          >
            {isCopied ? (
              <>
                <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>복사됨</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 shrink-0" />
                <span>복사</span>
              </>
            )}
          </button>

          {idx > 0 && (
            <button
              type="button"
              role="menuitem"
              onClick={() => runMenuAction(() => actionsRef.current.onToggleDisableMessage(msg.id))}
              className={MENU_ITEM_CLS}
              title="삭제하지 않고 LLM 프롬프트 컨텍스트에서만 제외/포함"
            >
              {msg.disabled ? (
                <>
                  <Eye className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>포함</span>
                </>
              ) : (
                <>
                  <EyeOff className="w-4 h-4 shrink-0" />
                  <span>제외</span>
                </>
              )}
            </button>
          )}

          {idx > 0 && (
            <button
              type="button"
              role="menuitem"
              onClick={() => runMenuAction(() => actionsRef.current.onBranchSessionAt(idx))}
              className={MENU_ITEM_CLS}
              title="이 지점까지의 대화를 새 채팅방으로 복제·분기"
            >
              <GitBranch className="w-4 h-4 shrink-0" />
              <span>분기</span>
            </button>
          )}

          {idx > 0 && (
            <>
              <div className="my-1 border-t border-[var(--kora-border)]" role="separator" />
              <button
                type="button"
                role="menuitem"
                disabled={isSending}
                onClick={() => runMenuAction(() => actionsRef.current.onDeleteMessage(msg.id))}
                className={`${MENU_ITEM_BASE_CLS} text-[var(--kora-danger)] hover:bg-rose-500/10`}
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>삭제</span>
              </button>
            </>
          )}
        </div>
      ) : null;

    return (
      <div
        className={
          isNovelView
            ? `relative py-4 first:pt-1 space-y-2 ${isContextDisabled ? 'opacity-60' : ''}`
            : `relative flex gap-3 ${isUser ? 'justify-end' : 'justify-start'} ${
                isContextDisabled ? 'opacity-60' : ''
              }`
        }
      >
        {!isNovelView &&
          !isUser &&
          activeChar &&
          (avatarSrc ? (
            <EmotionCharacterAvatar
              src={avatarSrc}
              alt={activeChar.name}
              position={activeChar.avatarPosition}
              emotionKey={emotionDef?.key}
              emotionMotion={emotionDef?.motion}
              emotionGlowColor={emotionDef?.glowColor}
              enableEmotionFx={enableEmotionFx}
              className="w-9 h-9 rounded-xl shrink-0 mt-0.5 border border-white/25 dark:border-white/10"
            />
          ) : (
            <div className="kora-glass-tile w-9 h-9 rounded-xl shrink-0 mt-0.5 flex items-center justify-center">
              <User className="w-4 h-4 text-slate-400" />
            </div>
          ))}

        <div
          className={`${
            isNovelView
              ? 'w-full'
              : useRisuFrame || isEditingThis
                ? 'w-full min-w-0 max-w-[96%] sm:max-w-[92%]'
                : settings.chatBubbleWidth === 'compact'
                  ? 'min-w-0 max-w-[74%] sm:max-w-[66%]'
                  : settings.chatBubbleWidth === 'wide'
                    ? 'min-w-0 max-w-[96%] sm:max-w-[92%]'
                    : 'min-w-0 max-w-[86%] sm:max-w-[78%]'
          } space-y-1.5 ${!isNovelView && isUser ? 'flex flex-col items-end' : 'items-start'}`}
        >
          {((!isUser && activeChar) || isNovelView) && (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                {isNovelView && !isUser && avatarSrc && activeChar && (
                  <EmotionCharacterAvatar
                    src={avatarSrc}
                    alt={activeChar.name}
                    position={activeChar.avatarPosition}
                    emotionKey={emotionDef?.key}
                    emotionMotion={emotionDef?.motion}
                    emotionGlowColor={emotionDef?.glowColor}
                    enableEmotionFx={enableEmotionFx}
                    className="w-6 h-6 rounded-full shrink-0 border border-white/25 dark:border-white/10"
                  />
                )}
                <span
                  className={`font-semibold ${
                    isUser ? 'text-[var(--kora-accent-text)]' : 'text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {isUser ? effectiveUserName : effectiveCharName}
                </span>
                {settings.showMessageTimestamps !== false && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-[12px] tabular-nums">{msg.createdAt}</span>
                  </>
                )}
                {!isUser && settings.showModelBadge !== false && msg.modelUsed && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className="font-mono text-[12px] truncate max-w-[160px] sm:max-w-[240px]"
                      title={msg.modelUsed}
                    >
                      {formatDisplayModelName(msg.modelUsed)}
                    </span>
                  </>
                )}
                {isContextDisabled && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[12px] text-amber-600 dark:text-amber-400">
                      컨텍스트 제외됨
                    </span>
                  </>
                )}
              </div>
              {isNovelView && menuTriggerNode}
            </div>
          )}

          {isEditingThis ? (
            <div className="kora-surface w-full p-3 rounded-2xl border-[var(--kora-accent-border)] space-y-2.5">
              <textarea
                rows={Math.min(14, Math.max(4, editingDraft.split('\n').length + 1))}
                value={editingDraft}
                onChange={(e) => actionsRef.current.onEditingDraftChange(e.target.value)}
                className="kora-input w-full rounded-xl p-3 text-xs sm:text-sm font-mono text-slate-900 dark:text-slate-100 leading-relaxed"
              />
              <div className={`grid ${isUser ? 'grid-cols-3' : 'grid-cols-2'} gap-2 w-full`}>
                <button
                  type="button"
                  onClick={() => actionsRef.current.onCancelEdit()}
                  className="kora-btn-glass min-h-[38px] w-full px-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center whitespace-nowrap min-w-0"
                >
                  <span className="truncate">취소</span>
                </button>
                {isUser && (
                  <button
                    type="button"
                    onClick={() => actionsRef.current.onSaveEditedMessage(msg.id, true)}
                    className="min-h-[38px] w-full px-2 rounded-xl border border-[var(--kora-accent-border)] bg-[var(--kora-accent-soft)] text-xs font-semibold text-[var(--kora-accent-text)] hover:bg-[var(--kora-accent)]/20 flex items-center justify-center whitespace-nowrap min-w-0"
                  >
                    <span className="truncate">저장 후 재응답</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => actionsRef.current.onSaveEditedMessage(msg.id, false)}
                  className="kora-btn-primary min-h-[38px] w-full px-2 rounded-xl text-xs font-semibold flex items-center justify-center whitespace-nowrap min-w-0"
                >
                  <span className="truncate">수정 저장</span>
                </button>
              </div>
            </div>
          ) : (
            <div
              className={
                isNovelView
                  ? 'w-full'
                  : `flex items-end gap-0.5 max-w-full ${isUser ? 'justify-end' : 'justify-start'}`
              }
            >
              {!isNovelView && isUser && menuTriggerNode}
              <div
                style={
                  useRisuFrame
                    ? undefined
                    : {
                        fontSize: `${settings.chatFontSize ?? 15}px`,
                        lineHeight: settings.chatLineHeight ?? 1.65,
                      }
                }
                className={`min-w-0 overflow-hidden ${
                  isNovelView
                    ? isUser
                      ? settings.chatTextColors?.enabled && settings.chatTextColors?.applyToUserMessages
                        ? 'rounded-xl pl-3.5 py-2 border-l-2 border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]/35 text-[var(--kora-text)]'
                        : 'rounded-xl pl-3.5 py-2 border-l-2 border-[var(--kora-border-strong)] bg-black/[0.03] dark:bg-white/[0.04] text-[var(--kora-text)]'
                      : useRisuFrame
                        ? 'rounded-xl p-1 text-[var(--kora-text)]'
                        : 'py-0.5 text-[var(--kora-text)]'
                    : `${useRisuFrame ? 'flex-1 ' : ''}rounded-2xl ${
                        isUser
                          ? settings.chatTextColors?.enabled &&
                            settings.chatTextColors?.applyToUserMessages
                            ? 'kora-bubble-user-tinted px-4 py-3 text-slate-900 dark:text-white'
                            : 'kora-bubble-user-solid px-4 py-3'
                          : useRisuFrame
                            ? 'kora-surface p-1.5 sm:p-2 text-slate-800 dark:text-slate-100'
                            : 'kora-surface px-4 py-3 text-slate-800 dark:text-slate-100'
                      }`
                }`}
              >
                {!isUser && msgThinking && (
                  <div className="mb-2.5">
                    <button
                      type="button"
                      onClick={() => actionsRef.current.onToggleThinking(msg.id)}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-2 rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.06] hover:bg-slate-900/[0.10] dark:hover:bg-white/[0.11] border border-slate-300/40 dark:border-white/[0.1] text-[12px] font-semibold text-slate-600 dark:text-slate-300 transition-colors whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[var(--kora-accent)]" />
                      <span>{isThinkingExpanded ? '추론 과정 숨기기' : '추론 과정 보기'}</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          isThinkingExpanded ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isThinkingExpanded && (
                      <div
                        data-no-i18n="true"
                        className="kora-selectable select-text mt-2 p-2.5 rounded-xl bg-slate-900/[0.04] dark:bg-black/30 border border-slate-200/60 dark:border-white/[0.08] text-xs text-slate-600 dark:text-slate-300/90 whitespace-pre-wrap break-words leading-relaxed max-h-64 overflow-y-auto"
                      >
                        {msgThinking}
                      </div>
                    )}
                  </div>
                )}

                {useRisuFrame ? (
                  <div data-no-i18n="true" className="kora-selectable select-text min-w-0 max-w-full">
                    <MemoizedRisuMessageView
                      html={processed.html}
                      backgroundHTML={processed.backgroundHtml}
                      theme={settings.theme}
                      chatTextColors={settings.chatTextColors}
                      isUser={isUser}
                      largePortrait={activeChar?.largePortrait}
                      allowCardScripts={Boolean(allowCardScripts)}
                      chatFontSize={settings.chatFontSize ?? 15}
                      chatLineHeight={settings.chatLineHeight ?? 1.65}
                      onCardButtonClick={(ev) => actionsRef.current.onCardButtonClick(ev)}
                      onGenerateCodePrompt={
                        !isUser
                          ? (code) => actionsRef.current.onGenerateCodePrompt(code, msg.id)
                          : undefined
                      }
                    />
                  </div>
                ) : (
                  <div data-no-i18n="true" className="kora-selectable select-text min-w-0 max-w-full break-words">
                    <MemoizedChatFormattedText
                      text={
                        isUser
                          ? msg.content
                          : extractThinkingAndContent(processed.plainText).content
                      }
                      colors={settings.chatTextColors}
                      theme={settings.theme}
                      isUser={isUser}
                      isNovel={isNovelView}
                      onGeneratePrompt={
                        !isUser
                          ? (code) => actionsRef.current.onGenerateCodePrompt(code, msg.id)
                          : undefined
                      }
                    />
                  </div>
                )}

                {msg.attachedImage && (
                  <div className="mt-3 pt-2.5 border-t border-slate-200/60 dark:border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() =>
                        actionsRef.current.onPreviewChatImage({
                          msgId: msg.id,
                          dataUrl: msg.attachedImage!,
                          prompt: msg.imageMeta?.positivePrompt || settings.imgPositivePrompt,
                        })
                      }
                      className="block w-full overflow-hidden rounded-xl border border-slate-200/60 dark:border-white/[0.1] bg-black/5 dark:bg-black/30 hover:opacity-95 transition-opacity"
                    >
                      <img
                        src={msg.attachedImage}
                        alt="대화 장면 이미지"
                        referrerPolicy="no-referrer"
                        className="w-full max-h-[420px] object-contain mx-auto"
                      />
                    </button>
                    {(isUser || Boolean(msg.imageMeta) || Boolean(msg.visionAnalysis)) && (
                      <ChatImageAnalysisCard
                        imageDataUrl={msg.attachedImage}
                        meta={
                          msg.imageMeta ||
                          extractImageMetadataFromDataUrl(msg.attachedImage) || {
                            hasMetadata: false,
                            sourceFormat: 'unknown',
                            positivePrompt: '',
                            negativePrompt: '',
                            models: [],
                            loras: [],
                          }
                        }
                        visionAnalysis={msg.visionAnalysis}
                        userContextText={isUser ? msg.content : ''}
                        settings={settings}
                        models={models}
                        comfySchemaCache={comfySchemaCache}
                        isGeneratingImage={isAnyGeneratingScene}
                        onOpenMetaGenerate={(targetMeta) =>
                          actionsRef.current.onOpenMetaGenerate(targetMeta, msg.attachedImage!)
                        }
                        onGenerateFromVision={(analysis) =>
                          actionsRef.current.onGenerateFromVision(analysis)
                        }
                        onVisionAnalyzed={(analysis) =>
                          actionsRef.current.onVisionAnalyzed(msg.id, analysis)
                        }
                        onApplyToCharacter={(payload) =>
                          actionsRef.current.onApplyToCharacter(payload)
                        }
                        onOpenModelSheet={() => actionsRef.current.onOpenModelSheet()}
                      />
                    )}
                  </div>
                )}

                {isGeneratingThisScene && (
                  <div
                    data-testid="chat-message-live-scene-preview"
                    className="mt-3 pt-2.5 border-t border-slate-200/60 dark:border-white/[0.08]"
                  >
                    <div
                      className="relative w-full max-w-[420px] max-h-[420px] mx-auto overflow-hidden rounded-xl border border-[var(--kora-accent)]/40 bg-black/[0.06] dark:bg-black/35 flex items-center justify-center"
                      style={{
                        aspectRatio: `${Math.max(256, activeSceneDims?.width || settings.imgWidth || 832)} / ${Math.max(256, activeSceneDims?.height || settings.imgHeight || 1216)}`,
                      }}
                    >
                      {activeSceneProgress?.previewDataUrl ? (
                        <img
                          src={activeSceneProgress.previewDataUrl}
                          alt="대화 장면 실시간 미리보기"
                          decoding="async"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <div className="flex flex-col items-center justify-center gap-2 px-4 py-6 text-center text-[var(--kora-text-secondary)]">
                          <Loader2 className="w-6 h-6 text-[var(--kora-accent)] animate-spin" />
                          <span className="text-xs font-medium">
                            {activeSceneProgress?.phase || activeSceneStatus || '장면 이미지 생성 중...'}
                          </span>
                        </div>
                      )}
                      <div className="absolute inset-x-0 bottom-0 px-3 py-1.5 bg-black/65 text-white flex items-center justify-between gap-2 text-[12px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span className="truncate font-medium">
                            {activeSceneProgress?.phase || activeSceneStatus || '장면 이미지 생성 중...'}
                          </span>
                        </div>
                        {typeof activeSceneProgress?.percent === 'number' && (
                          <span className="font-mono font-semibold tabular-nums shrink-0">
                            {Math.min(100, Math.max(0, Math.round(activeSceneProgress.percent)))}%
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
              {!isNovelView && !isUser && menuTriggerNode}
            </div>
          )}

          {menuPopoverNode && typeof document !== 'undefined'
            ? createPortal(menuPopoverNode, document.body)
            : null}
        </div>
      </div>
    );
  },
  areChatMessageRowPropsEqual
);
ChatMessageRow.displayName = 'ChatMessageRow';
