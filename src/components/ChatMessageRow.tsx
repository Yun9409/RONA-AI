import React from 'react';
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
import type { ComfyPcWorkflowSchemaCache } from '../utils/modelHubAndComfy';
import type { EmotionDefinition } from '../utils/emotionEngine';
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
  isSending: boolean;
  effectiveUserName: string;
  effectiveCharName: string;
  activeChar: CharacterCard | undefined;
  avatarSrc: string | undefined;
  emotionDef: EmotionDefinition | null;
  enableEmotionFx: boolean;
  settings: EngineSettings;
  models: LocalModel[];
  comfySchemaCache: ComfyPcWorkflowSchemaCache | null;
  actionsRef: React.MutableRefObject<ChatMessageRowActions>;
}

const ACTION_BTN_CLS =
  'min-h-[36px] px-2 rounded-lg text-[12px] font-medium leading-none whitespace-nowrap shrink-0 text-slate-500 dark:text-slate-400 hover:text-[var(--kora-accent-text)] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors inline-flex items-center justify-center gap-1 disabled:opacity-40';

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
    isSending,
    effectiveUserName,
    effectiveCharName,
    activeChar,
    avatarSrc,
    emotionDef,
    enableEmotionFx,
    settings,
    models,
    comfySchemaCache,
    actionsRef,
  }) => {
    const isUser = msg.role === 'user';
    const isNovelView = settings.chatViewMode === 'novel';
    const useRisuFrame =
      !isUser && !isEditingThis && settings.renderRisuCustomUi && processed.hasRichUiOrAssets;
    const msgThinking = !isUser ? msg.thinking || extractThinkingAndContent(msg.content).thinking : '';

    return (
      <div
        className={
          isNovelView
            ? `py-4 first:pt-1 space-y-2 ${isContextDisabled ? 'opacity-60' : ''}`
            : `flex gap-3 ${isUser ? 'justify-end' : 'justify-start'} ${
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
                ? 'w-full max-w-[96%] sm:max-w-[92%]'
                : settings.chatBubbleWidth === 'compact'
                  ? 'max-w-[74%] sm:max-w-[66%]'
                  : settings.chatBubbleWidth === 'wide'
                    ? 'max-w-[96%] sm:max-w-[92%]'
                    : 'max-w-[86%] sm:max-w-[78%]'
          } space-y-1.5 ${!isNovelView && isUser ? 'items-end' : 'items-start'}`}
        >
          {((!isUser && activeChar) || isNovelView) && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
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
                  <span className="font-mono text-[12px] truncate max-w-[160px]">
                    {msg.modelUsed}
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
          )}

          {isEditingThis ? (
            <div className="kora-surface w-full p-3 rounded-2xl border-[#3B9EFF]/55 space-y-2.5">
              <textarea
                rows={Math.min(14, Math.max(4, editingDraft.split('\n').length + 1))}
                value={editingDraft}
                onChange={(e) => actionsRef.current.onEditingDraftChange(e.target.value)}
                className="kora-input w-full rounded-xl p-3 text-xs sm:text-sm font-mono text-slate-900 dark:text-slate-100 leading-relaxed"
              />
              <div className={`grid ${isUser ? 'grid-cols-3' : 'grid-cols-2'} gap-1.5 w-full`}>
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
                    className="min-h-[38px] w-full px-2 rounded-xl border border-[#3B9EFF]/55 bg-[#3B9EFF]/14 text-xs font-semibold text-[#1A7FE8] dark:text-[#7CC4FF] hover:bg-[#3B9EFF]/20 flex items-center justify-center whitespace-nowrap min-w-0"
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
              style={
                useRisuFrame
                  ? undefined
                  : {
                      fontSize: `${settings.chatFontSize ?? 15}px`,
                      lineHeight: settings.chatLineHeight ?? 1.65,
                    }
              }
              className={`overflow-hidden ${
                isNovelView
                  ? isUser
                    ? settings.chatTextColors?.enabled && settings.chatTextColors?.applyToUserMessages
                      ? 'rounded-xl pl-3.5 py-2 border-l-2 border-[var(--kora-accent)] bg-[var(--kora-accent-soft)]/35 text-[var(--kora-text)]'
                      : 'rounded-xl pl-3.5 py-2 border-l-2 border-[var(--kora-border-strong)] bg-black/[0.03] dark:bg-white/[0.04] text-[var(--kora-text)]'
                    : useRisuFrame
                      ? 'rounded-xl p-1 text-[var(--kora-text)]'
                      : 'py-0.5 text-[var(--kora-text)]'
                  : `rounded-2xl ${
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
                    className="inline-flex items-center justify-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-900/[0.06] dark:bg-white/[0.06] hover:bg-slate-900/[0.10] dark:hover:bg-white/[0.11] border border-slate-300/40 dark:border-white/[0.1] text-[12px] font-semibold text-slate-600 dark:text-slate-300 transition-colors whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#3B9EFF]" />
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
                      className="mt-2 p-2.5 rounded-xl bg-slate-900/[0.04] dark:bg-black/30 border border-slate-200/60 dark:border-white/[0.08] text-xs text-slate-600 dark:text-slate-300/90 whitespace-pre-wrap break-words leading-relaxed max-h-64 overflow-y-auto"
                    >
                      {msgThinking}
                    </div>
                  )}
                </div>
              )}

              {useRisuFrame ? (
                <div data-no-i18n="true" className="min-w-0 max-w-full">
                  <MemoizedRisuMessageView
                    html={processed.html}
                    backgroundHTML={processed.backgroundHtml}
                    theme={settings.theme}
                    chatTextColors={settings.chatTextColors}
                    isUser={isUser}
                    largePortrait={activeChar?.largePortrait}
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
                <div data-no-i18n="true" className="min-w-0 max-w-full break-words">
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
            </div>
          )}

          {/* Unified Single-Tone Message Action Bar */}
          {!isEditingThis && (
            <div
              data-testid="chat-message-action-bar"
              className={`flex flex-wrap items-center gap-1 px-0.5 ${
                !isNovelView && isUser ? 'justify-end' : 'justify-start'
              }`}
            >
              {!isUser && idx === 0 && totalGreetingsCount > 1 && (
                <div className="inline-flex items-center gap-0.5 text-[12px] text-slate-500 dark:text-slate-400 font-mono tabular-nums shrink-0 min-h-[36px]">
                  <button
                    type="button"
                    onClick={() => actionsRef.current.onSwipeGreeting(-1)}
                    className="min-h-[36px] min-w-[30px] flex items-center justify-center rounded-lg hover:bg-black/[0.04] dark:hover:bg-white/[0.06] shrink-0"
                    aria-label="이전 인사말"
                  >
                    <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
                  </button>
                  <span className="leading-none whitespace-nowrap px-0.5">
                    {(msg.greetingIndex ?? 0) + 1}/{totalGreetingsCount}
                  </span>
                  <button
                    type="button"
                    onClick={() => actionsRef.current.onSwipeGreeting(1)}
                    className="min-h-[36px] min-w-[30px] flex items-center justify-center rounded-lg hover:bg-black/[0.04] dark:hover:bg-white/[0.06] shrink-0"
                    aria-label="다음 인사말"
                  >
                    <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                  </button>
                </div>
              )}

              {!isUser && isLastMessage && idx > 0 && (
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => actionsRef.current.onRegenerateLast()}
                  className={ACTION_BTN_CLS}
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>재생성</span>
                </button>
              )}

              {!isUser && isLastMessage && (
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => actionsRef.current.onContinueLast()}
                  className={ACTION_BTN_CLS}
                >
                  <FastForward className="w-3.5 h-3.5 shrink-0" />
                  <span>이어서 작성</span>
                </button>
              )}

              {!isUser && (
                <button
                  type="button"
                  disabled={isSending || isAnyGeneratingScene}
                  onClick={() => actionsRef.current.onGenerateSceneImage(msg.id)}
                  className={ACTION_BTN_CLS}
                  title="이 대화 장면을 이미지로 생성"
                >
                  <Wand2
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isGeneratingThisScene ? 'animate-spin text-[#3B9EFF]' : ''
                    }`}
                  />
                  <span>{msg.attachedImage ? '이미지 다시 생성' : '장면 이미지'}</span>
                </button>
              )}

              {!isUser && (
                <MlKitTtsButton
                  text={stripEmotionTags(extractThinkingAndContent(processed.plainText).content)}
                  itemId={msg.id}
                  settings={settings}
                  character={activeChar || undefined}
                  emotion={msg.emotion}
                  models={models}
                  compact
                  variant="ghost"
                  onNotice={(m) => actionsRef.current.onMlKitNotice(m)}
                />
              )}

              {isUser && isLastMessage && (
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => actionsRef.current.onRerunLastUser()}
                  className={`${ACTION_BTN_CLS} text-[var(--kora-accent-text)]`}
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>답변 생성</span>
                </button>
              )}

              <button
                type="button"
                disabled={isSending}
                onClick={() => actionsRef.current.onStartEdit(msg.id, msg.content)}
                className={ACTION_BTN_CLS}
              >
                <Edit3 className="w-3.5 h-3.5 shrink-0" />
                <span>수정</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  actionsRef.current.onCopyMessage(
                    msg.id,
                    isUser ? msg.content : stripEmotionTags(processed.plainText || msg.content)
                  )
                }
                className={ACTION_BTN_CLS}
              >
                {isCopied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>복사됨</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                    <span>복사</span>
                  </>
                )}
              </button>

              {idx > 0 && (
                <button
                  type="button"
                  onClick={() => actionsRef.current.onToggleDisableMessage(msg.id)}
                  className={`${ACTION_BTN_CLS} hover:text-amber-500`}
                  title="삭제하지 않고 LLM 프롬프트 컨텍스트에서만 제외/포함"
                >
                  {msg.disabled ? (
                    <>
                      <Eye className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>포함</span>
                    </>
                  ) : (
                    <>
                      <EyeOff className="w-3.5 h-3.5 shrink-0" />
                      <span>제외</span>
                    </>
                  )}
                </button>
              )}

              {idx > 0 && (
                <button
                  type="button"
                  onClick={() => actionsRef.current.onBranchSessionAt(idx)}
                  className={ACTION_BTN_CLS}
                  title="이 지점까지의 대화를 새 채팅방으로 복제·분기"
                >
                  <GitBranch className="w-3.5 h-3.5 shrink-0" />
                  <span>분기</span>
                </button>
              )}

              {idx > 0 && (
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => actionsRef.current.onDeleteMessage(msg.id)}
                  className={`${ACTION_BTN_CLS} hover:text-rose-500`}
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>삭제</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
);
ChatMessageRow.displayName = 'ChatMessageRow';
