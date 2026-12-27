import React, { useEffect, useMemo, useRef, useState } from 'react';
import { sanitizeRisuHtml } from '../utils/risuRenderer';
import type { AppThemeMode, ChatTextColorSettings } from '../types/studio';
import { resolveEffectiveTheme } from '../utils/i18n';
import { getLoadedFontMeta, KORA_FONT_META_CHANGED_EVENT } from '../utils/fontUtils';
import {
  DEFAULT_CHAT_TEXT_COLORS,
  resolveChatColorsForTheme,
} from '../utils/chatFormatting';

export interface RisuCardButtonEvent {
  trigger: string;
  label: string;
  btnAttr: string;
}

interface RisuMessageViewProps {
  html: string;
  backgroundHTML?: string;
  theme: AppThemeMode;
  chatTextColors?: ChatTextColorSettings;
  isUser?: boolean;
  largePortrait?: boolean;
  chatFontSize?: number;
  chatLineHeight?: number;
  onCardButtonClick?: (ev: RisuCardButtonEvent) => void;
  onGenerateCodePrompt?: (code: string) => void;
}

/**
 * Renders RisuAI custom card UI (HTML + CSS + embedded CharX/PNG/risum assets)
 * inside a script-disabled sandboxed iframe (`allow-same-origin` ONLY, zero JS execution).
 * Uses `display: flow-root` + exact `root.getBoundingClientRect().height` measurement
 * so iframe height never inflates or leaves trailing blank space below scoreboards.
 */
export const RisuMessageView: React.FC<RisuMessageViewProps> = React.memo(({
  html,
  backgroundHTML,
  theme,
  chatTextColors,
  isUser = false,
  largePortrait = false,
  chatFontSize = 15,
  chatLineHeight = 1.65,
  onCardButtonClick,
  onGenerateCodePrompt,
}) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const onCardButtonClickRef = useRef(onCardButtonClick);
  onCardButtonClickRef.current = onCardButtonClick;
  const onGenerateCodePromptRef = useRef(onGenerateCodePrompt);
  onGenerateCodePromptRef.current = onGenerateCodePrompt;
  const [height, setHeight] = useState<number>(48);
  const [sysDarkTick, setSysDarkTick] = useState(0);
  const [fontMetaTick, setFontMetaTick] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const bumpFont = () => setFontMetaTick((n) => n + 1);
    window.addEventListener(KORA_FONT_META_CHANGED_EVENT, bumpFont);
    return () => window.removeEventListener(KORA_FONT_META_CHANGED_EVENT, bumpFont);
  }, []);

  useEffect(() => {
    if (theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const bump = () => setSysDarkTick((n) => n + 1);
    mq.addEventListener?.('change', bump);
    return () => mq.removeEventListener?.('change', bump);
  }, [theme]);

  // Extract sanitized <style> blocks from card backgroundHTML and neutralize viewport-filling `100vh` rules
  const cardStyles = useMemo(() => {
    if (!backgroundHTML?.trim()) return '';
    const sanitizedBg = sanitizeRisuHtml(backgroundHTML).replace(
      /<\s*template\b[^>]*>[\s\S]*?<\s*\/\s*template\s*>/gi,
      ''
    );
    const styleMatches = sanitizedBg.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi);
    if (!styleMatches) return '';
    return styleMatches
      .join('\n')
      .replace(/min-height\s*:\s*\d+(?:\.\d+)?(?:d|s|l)?vh\b/gi, 'min-height: 0')
      .replace(/\bheight\s*:\s*100(?:d|s|l)?vh\b/gi, 'height: auto');
  }, [backgroundHTML]);

  // Also neutralize viewport-filling rules in inline <style> tags inside message HTML
  const normalizedHtml = useMemo(() => {
    if (!html || !/<style\b/i.test(html)) return html;
    return html.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (_m, attrs: string, css: string) => {
      const safeCss = css
        .replace(/min-height\s*:\s*\d+(?:\.\d+)?(?:d|s|l)?vh\b/gi, 'min-height: 0')
        .replace(/\bheight\s*:\s*100(?:d|s|l)?vh\b/gi, 'height: auto')
        .replace(/position\s*:\s*fixed\b/gi, 'position: relative');
      return `<style${attrs}>${safeCss}</style>`;
    });
  }, [html]);

  const hasCardStyles = Boolean(cardStyles.trim());

  const srcDoc = useMemo(() => {
    void sysDarkTick;
    void fontMetaTick;
    const fontMeta = getLoadedFontMeta();
    const isDark = resolveEffectiveTheme(theme) === 'dark';
    const cfg = chatTextColors || DEFAULT_CHAT_TEXT_COLORS;
    const colorActive = cfg.enabled && (!isUser || cfg.applyToUserMessages);
    const resolvedPalette = resolveChatColorsForTheme(cfg, !isDark, isUser);
    const textColor =
      (colorActive && resolvedPalette.plainColor) || (isDark ? '#ECEFF4' : '#1E293B');
    const boldColor =
      colorActive && resolvedPalette.boldColor
        ? resolvedPalette.boldColor
        : isDark
          ? '#F8FAFC'
          : '#0F172A';
    const asteriskColor =
      colorActive && resolvedPalette.asteriskColor ? resolvedPalette.asteriskColor : '';
    const doubleQuoteColor =
      colorActive && resolvedPalette.doubleQuoteColor ? resolvedPalette.doubleQuoteColor : '';
    const singleQuoteColor =
      colorActive && resolvedPalette.singleQuoteColor ? resolvedPalette.singleQuoteColor : '';
    const mutedColor = isDark ? '#94A3B8' : '#64748B';
    const surfaceBg = isDark ? '#1A1E28' : '#F1F5F9';
    const borderColor = isDark ? '#2B3242' : '#CBD5E1';
    const portraitMaxWidth = largePortrait ? '460px' : '300px';
    const portraitMaxHeight = largePortrait ? '540px' : '360px';
    const originPrefix =
      typeof window !== 'undefined' &&
      window.location?.origin &&
      window.location.origin !== 'null'
        ? window.location.origin
        : '';

    const fontFaceRules: string[] = [];
    if (fontMeta.customFontDataUrl) {
      fontFaceRules.push(`@font-face {
    font-family: "KoraCustomFont";
    src: url("${fontMeta.customFontDataUrl}");
    font-weight: ${fontMeta.customFontIsVariableWght ? '100 900' : '400'};
    font-style: normal;
    font-display: swap;
  }`);
    }
    if (originPrefix && fontMeta.systemLoaded) {
      if (fontMeta.systemIsVariableWght) {
        fontFaceRules.push(`@font-face {
    font-family: "KoraSystemFont";
    src: url("${originPrefix}/_kora_system_font");
    font-weight: 100 900;
    font-style: normal;
    font-display: swap;
  }`);
      } else {
        fontFaceRules.push(`@font-face {
    font-family: "KoraSystemFont";
    src: url("${originPrefix}/_kora_system_font");
    font-weight: 400;
    font-style: normal;
    font-display: swap;
  }`);
        if (fontMeta.systemHasBoldCompanion) {
          fontFaceRules.push(`@font-face {
    font-family: "KoraSystemFont";
    src: url("${originPrefix}/_kora_system_font_bold");
    font-weight: 700;
    font-style: normal;
    font-display: swap;
  }`);
        }
      }
    }

    return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; img-src data: blob: https: http:; media-src data: blob: https: http:; font-src data: https: http:;" />
<style>
  ${fontFaceRules.join('\n  ')}
  *, *::before, *::after { box-sizing: border-box; }
  :root {
    color-scheme: ${isDark ? 'dark' : 'light'};
  }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    width: 100%;
    height: auto !important;
    min-height: 0 !important;
    background: transparent;
    color: ${textColor};
    font-family: "KoraCustomFont", "KoraSystemFont", "One UI Sans APP VF", "SamsungOne", -apple-system, BlinkMacSystemFont, "Pretendard", "Noto Sans KR", system-ui, sans-serif;
    font-synthesis: weight style;
    font-size: ${chatFontSize}px;
    line-height: ${chatLineHeight};
    word-break: keep-all;
    overflow-wrap: break-word;
    overflow: hidden !important;
  }
  strong, b {
    font-weight: 700;
    font-synthesis: weight style;${boldColor ? `\n    color: ${boldColor};` : ''}
  }
  em, i {
    font-style: ${colorActive && !resolvedPalette.asteriskItalic ? 'normal' : 'italic'};
    font-synthesis: weight style;${asteriskColor ? `\n    color: ${asteriskColor};` : ''}
  }
  .kora-dq {
    font-weight: 500;${doubleQuoteColor ? `\n    color: ${doubleQuoteColor};` : ''}
  }
  .kora-sq {${singleQuoteColor ? `\n    color: ${singleQuoteColor};` : ''}
  }
  strong .kora-dq, .kora-dq strong, b .kora-dq, .kora-dq b,
  strong .kora-sq, .kora-sq strong, b .kora-sq, .kora-sq b {
    font-weight: 700;
    font-synthesis: weight style;
  }
  img, video {
    max-width: 100%;
    height: auto;
    border-radius: 10px;
    display: block;
  }
  p { margin: 0 0 0.7em 0; }
  p:last-child { margin-bottom: 0; }
  .kora-md-pre-wrap {
    margin: 8px 0;
    border-radius: 10px;
    overflow: hidden;
    border: 1px solid ${borderColor};
    background: #111622;
    color: #E2E8F0;
    max-width: 100%;
  }
  .kora-md-pre-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 10px;
    background: rgba(255,255,255,0.06);
    border-bottom: 1px solid rgba(255,255,255,0.08);
  }
  .kora-md-pre-lang {
    font-size: 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    text-transform: uppercase;
    color: #94A3B8;
  }
  .kora-md-pre-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .kora-md-gen-btn {
    appearance: none;
    border: 0;
    border-radius: 6px;
    padding: 2px 8px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    background: rgba(59, 158, 255, 0.22);
    color: #7CC4FF;
    display: ${onGenerateCodePrompt ? 'inline-flex' : 'none'};
    align-items: center;
  }
  .kora-md-copy-btn {
    appearance: none;
    border: 0;
    border-radius: 6px;
    padding: 2px 8px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    background: rgba(255,255,255,0.1);
    color: #E2E8F0;
  }
  .kora-md-copy-btn.copied {
    background: rgba(16, 185, 129, 0.22);
    color: #6EE7B7;
  }
  .kora-md-pre,
  #kora-risu-root pre {
    margin: 0;
    padding: 10px 12px;
    font-size: 12.5px;
    line-height: 1.5;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
    max-width: 100%;
  }
  #kora-risu-root pre code {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  .kora-md-code {
    padding: 1px 5px;
    border-radius: 5px;
    background: ${surfaceBg};
    border: 1px solid ${borderColor};
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.88em;
  }
  .kora-md-quote {
    margin: 6px 0;
    padding-left: 10px;
    border-left: 3px solid #3B9EFF;
    color: ${mutedColor};
  }
  .kora-md-list {
    margin: 6px 0;
    padding-left: 20px;
  }
  .kora-md-hr {
    margin: 10px 0;
    border: 0;
    border-top: 1px solid ${borderColor};
  }
  .kora-md-h1, .kora-md-h2, .kora-md-h3, .kora-md-h4 {
    margin: 8px 0 4px 0;
    font-weight: 700;
    line-height: 1.35;
  }
  .kora-md-h1 { font-size: 1.18em; }
  .kora-md-h2 { font-size: 1.1em; }
  .kora-md-h3, .kora-md-h4 { font-size: 1.03em; }
  .kora-asset-card {
    margin: 8px 0 12px 0;
    padding: 0;
    border-radius: 14px;
    overflow: hidden;
    border: 1px solid ${borderColor};
    background: ${surfaceBg};
    max-width: 100%;
  }
  .kora-asset-portrait {
    max-width: ${portraitMaxWidth};
  }
  .kora-asset-bg img {
    width: 100%;
    max-height: 280px;
    object-fit: cover;
    border-radius: 0;
  }
  .kora-asset-portrait img {
    width: 100%;
    max-height: ${portraitMaxHeight};
    object-fit: cover;
    border-radius: 0;
  }
  .kora-asset-card figcaption {
    font-size: 12px;
    color: ${mutedColor};
    padding: 6px 10px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .kora-asset-img {
    margin: 8px 0;
    max-height: ${portraitMaxHeight};
    object-fit: contain;
  }
  .kora-asset-audio {
    width: 100%;
    margin: 6px 0;
    height: 36px;
  }
  .kora-sfx-wrap {
    margin: 6px 0;
  }
  .kora-sfx {
    display: inline-block;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.02em;
    color: #3B9EFF;
    background: rgba(59, 158, 255, 0.12);
    border: 1px solid rgba(59, 158, 255, 0.28);
    border-radius: 8px;
    padding: 2px 9px;
  }
  .kora-cue-wrap {
    margin: 6px 0;
  }
  .kora-cue {
    display: inline-block;
    font-size: 12px;
    font-weight: 600;
    color: ${mutedColor};
    background: ${surfaceBg};
    border: 1px solid ${borderColor};
    border-radius: 8px;
    padding: 2px 8px;
  }
  .kora-table-scroll {
    width: 100%;
    max-width: 100%;
    overflow-x: auto;
    margin: 8px 0;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 8px 0;
    font-size: 13px;
    display: block;
    overflow-x: auto;
    max-width: 100%;
  }
  th, td {
    border: 1px solid ${borderColor};
    padding: 6px 8px;
    text-align: left;
  }
  details {
    border: 1px solid ${borderColor};
    border-radius: 10px;
    padding: 6px 10px;
    margin: 8px 0;
    background: ${surfaceBg};
  }
  summary {
    cursor: pointer;
    font-weight: 600;
    font-size: 13px;
  }
</style>
${cardStyles}
<style>
  /* Post-card layout guard: contain child margins via flow-root and prevent 100vh inflation */
  html, body {
    height: auto !important;
    min-height: 0 !important;
    overflow: hidden !important;
    max-width: 100%;
  }
  #kora-risu-root {
    display: flow-root;
    position: relative;
    z-index: 1;
    width: 100%;
    max-width: 100%;
    height: auto !important;
    min-height: 0 !important;
    padding: ${hasCardStyles ? '18px 20px' : '2px 4px'};
    overflow-x: hidden;
    word-break: keep-all;
    overflow-wrap: anywhere;
  }
  #kora-risu-root > *:last-child {
    margin-bottom: 0 !important;
  }
  #kora-risu-root > * {
    max-width: 100%;
  }
  @media (max-width: 520px) {
    #kora-risu-root {
      padding: ${hasCardStyles ? '14px 14px' : '2px 2px'};
    }
  }
</style>
</head>
<body>
  <div id="kora-risu-root" class="chattext risu-chat">${normalizedHtml}</div>
</body>
</html>`;
  }, [normalizedHtml, cardStyles, hasCardStyles, theme, sysDarkTick, fontMetaTick, chatTextColors, isUser, largePortrait, chatFontSize, chatLineHeight, Boolean(onGenerateCodePrompt)]);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    let resizeObserver: ResizeObserver | null = null;
    let mutationObserver: MutationObserver | null = null;
    let rafId: number | null = null;
    let disposed = false;

    const measureNow = () => {
      if (disposed) return;
      try {
        const doc = iframe.contentDocument;
        const root = doc?.getElementById('kora-risu-root');
        if (!doc || !root) return;
        // Measure ONLY #kora-risu-root (never doc.body.scrollHeight which equals iframe viewport height!)
        const rectHeight = root.getBoundingClientRect().height;
        const measured = Math.ceil(rectHeight > 0 ? rectHeight : root.offsetHeight);
        if (measured > 8) {
          const clamped = Math.min(Math.max(24, measured + 2), 24000);
          setHeight((prev) => (Math.abs(clamped - prev) >= 2 ? clamped : prev));
        }
      } catch {
        // Ignore cross-frame timing edge cases
      }
    };

    const scheduleSync = () => {
      if (disposed) return;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measureNow();
      });
    };

    const attach = () => {
      if (disposed) return;
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      resizeObserver = null;
      mutationObserver = null;

      scheduleSync();
      try {
        const doc = iframe.contentDocument;
        const root = doc?.getElementById('kora-risu-root');
        if (!doc || !root) return;

        const imgs = Array.from(doc.querySelectorAll('img'));
        imgs.forEach((img) => {
          img.addEventListener('load', scheduleSync, { once: true });
          img.addEventListener('error', scheduleSync, { once: true });
          if (typeof img.decode === 'function') {
            img.decode().then(() => scheduleSync()).catch(() => {});
          }
        });
        if (doc.fonts?.ready) {
          doc.fonts.ready.then(() => scheduleSync()).catch(() => {});
        }
        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => scheduleSync());
          // Observe ONLY root — NEVER doc.body (observing body creates a +padding feedback loop!)
          resizeObserver.observe(root);
        }
        if (typeof MutationObserver !== 'undefined') {
          mutationObserver = new MutationObserver(() => scheduleSync());
          mutationObserver.observe(root, {
            attributes: true,
            childList: true,
            subtree: true,
          });
        }
        const rootWithClick = root as HTMLElement & {
          __koraClick?: (e: MouseEvent) => void;
        };
        if (rootWithClick.__koraClick) {
          root.removeEventListener('click', rootWithClick.__koraClick);
        }
        const handleClick = (e: MouseEvent) => {
          const target = e.target as HTMLElement | null;
          if (!target) return;
          const genBtn = target.closest('[data-kora-gen-code]') as HTMLElement | null;
          if (genBtn) {
            e.preventDefault();
            e.stopPropagation();
            const wrap = genBtn.closest('.kora-md-pre-wrap');
            const codeEl = wrap?.querySelector('pre code') || wrap?.querySelector('pre');
            const codeText = codeEl?.textContent || '';
            if (codeText.trim()) {
              onGenerateCodePromptRef.current?.(codeText);
            }
            return;
          }
          const copyBtn = target.closest('[data-kora-copy-code]') as HTMLElement | null;
          if (copyBtn) {
            e.preventDefault();
            e.stopPropagation();
            const wrap = copyBtn.closest('.kora-md-pre-wrap');
            const codeEl = wrap?.querySelector('pre code') || wrap?.querySelector('pre');
            const codeText = codeEl?.textContent || '';
            const finishCopy = (ok: boolean) => {
              if (!ok) return;
              copyBtn.textContent = '복사됨 ✓';
              copyBtn.classList.add('copied');
              window.setTimeout(() => {
                copyBtn.textContent = '복사';
                copyBtn.classList.remove('copied');
              }, 1800);
            };
            const fallbackCopy = () => {
              try {
                const ta = document.createElement('textarea');
                ta.value = codeText;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.top = '-9999px';
                document.body.appendChild(ta);
                ta.select();
                const ok = document.execCommand('copy');
                document.body.removeChild(ta);
                finishCopy(ok);
              } catch {
                // Ignore
              }
            };
            if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
              navigator.clipboard.writeText(codeText).then(
                () => finishCopy(true),
                () => fallbackCopy()
              );
            } else {
              fallbackCopy();
            }
            return;
          }
          const btn = target.closest(
            '[risu-btn], [risu-trigger], [data-risu-trigger], button, [role="button"]'
          ) as HTMLElement | null;
          if (!btn) return;
          const btnAttr = btn.getAttribute('risu-btn') || '';
          const trigger =
            btn.getAttribute('risu-trigger') ||
            btn.getAttribute('data-risu-trigger') ||
            btnAttr ||
            '';
          const label = (btn.textContent || '').trim();
          if (trigger || label) {
            onCardButtonClickRef.current?.({ trigger, label, btnAttr });
          }
          scheduleSync();
        };
        root.addEventListener('click', handleClick);
        rootWithClick.__koraClick = handleClick;
      } catch {
        // Ignore
      }
    };

    iframe.addEventListener('load', attach);
    const t1 = window.setTimeout(attach, 90);
    const t2 = window.setTimeout(scheduleSync, 350);
    const t3 = window.setTimeout(scheduleSync, 900);

    return () => {
      disposed = true;
      iframe.removeEventListener('load', attach);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      try {
        const root = iframe.contentDocument?.getElementById('kora-risu-root') as
          | (HTMLElement & { __koraClick?: (e: MouseEvent) => void })
          | null
          | undefined;
        if (root?.__koraClick) {
          root.removeEventListener('click', root.__koraClick);
          delete root.__koraClick;
        }
      } catch {
        // Ignore
      }
    };
  }, [srcDoc]);

  return (
    <iframe
      ref={iframeRef}
      title="RisuAI 카드 메시지 뷰"
      sandbox="allow-same-origin"
      scrolling="no"
      srcDoc={srcDoc}
      style={{ height: `${height}px` }}
      className="w-full border-0 bg-transparent block overflow-hidden"
    />
  );
});
