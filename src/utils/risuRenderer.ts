import '../adapters/bootstrapCodecs';
import {
  evaluateRisuCbs as coreEvaluateRisuCbs,
  processRisuDisplayContent as coreProcessRisuDisplayContent,
  sanitizeRisuHtml,
  type CbsEvalContext,
  type ProcessedRisuMessage,
} from '@rona/core-codecs';
export * from '@rona/core-codecs';
import type { CharacterCard, CharxAsset, RegexScript } from '../types/studio';

export interface ExtendedCbsEvalContext extends CbsEvalContext {
  hypaMemoryText?: string;
  activeModuleNames?: string[];
  globalVars?: Record<string, string>;
  slotContent?: string;
  slotMap?: Record<string, string>;
}

/**
 * Extended CBS evaluator wrapping `@rona/core-codecs`'s balanced AST evaluator with:
 * - `{{slot}}` and `{{slot::key}}` macro expansion
 * - `{{hypamemory}}`, `{{memory}}`, `{{slot::memory}}` mapping
 * - `{{module_enabled::name}}` checks
 * - `{{setglobalvar::k::v}}` / `{{getglobalvar::k}}` support
 * - Guaranteed `{{user}}`, `{{char}}`, `{{getvar::...}}`, `{{setvar::...}}`, `{{addvar::...}}`, `{{#if ...}}...{{/if}}`
 */
export function evaluateRisuCbs(input: string, opts: ExtendedCbsEvalContext): string {
  if (!input) return '';
  let text = input;

  // Support {{setglobalvar::k::v}} before core pass
  text = text.replace(/\{\{\s*setglobalvar::([^:{}]+)::([^{}]*)\s*\}\}/gi, (_m, k: string, v: string) => {
    const key = k.trim();
    if (key) {
      if (opts.globalVars) opts.globalVars[key] = v;
      opts.vars[key] = v;
      if (!key.startsWith('toggle_')) opts.vars[`toggle_${key}`] = v;
    }
    return '';
  });

  // Support {{getglobalvar::k}}
  if (/getglobalvar::/i.test(text)) {
    text = text.replace(/\{\{\s*getglobalvar::([^:{}]+)\s*\}\}/gi, (_m, k: string) => {
      const key = k.trim();
      return opts.globalVars?.[key] ?? opts.vars[key] ?? '';
    });
  }

  // Support {{module_enabled::name}}
  if (/module_enabled::/i.test(text)) {
    const activeSet = new Set(
      (opts.activeModuleNames || []).map((n) => n.trim().toLowerCase()).filter(Boolean)
    );
    text = text.replace(/\{\{\s*module_enabled::([^{}]+)\s*\}\}/gi, (_m, rawName: string) => {
      return activeSet.has(rawName.trim().toLowerCase()) ? '1' : '0';
    });
  }

  // Run core balanced AST CBS evaluator ({{user}}, {{char}}, {{getvar}}, {{setvar}}, {{addvar}}, {{#if}}, {{#when}})
  let out = coreEvaluateRisuCbs(text, opts);

  // Support {{slot::key}} (including memory) and bare {{slot}}
  if (/\{\{\s*slot(?:|::[^{}]+)\s*\}\}/i.test(out)) {
    out = out.replace(/\{\{\s*slot::([^{}]+)\s*\}\}/gi, (_m, rawKey: string) => {
      const key = rawKey.trim().toLowerCase();
      if (opts.slotMap && key in opts.slotMap) return opts.slotMap[key];
      if (key === 'memory' && opts.hypaMemoryText !== undefined) return opts.hypaMemoryText;
      return '';
    });
    if (opts.slotContent !== undefined) {
      out = out.replace(/\{\{\s*slot\s*\}\}/gi, () => opts.slotContent ?? '');
    }
  }

  // Inject HypaMemory at preset-specified position ({{hypamemory}}, {{memory}}, {{slot::memory}})
  if (opts.hypaMemoryText !== undefined) {
    out = out.replace(
      /\{\{\s*(?:hypamemory|memory|slot::memory)\s*\}\}/gi,
      () => opts.hypaMemoryText ?? ''
    );
  }

  return out;
}

/**
 * Converts any remaining markdown `**bold**` / `__bold__` spans that were left unconverted
 * (for example, around regex-wrapped inline HTML tags like `**<span class="x">"대사"</span>**`)
 * into `<strong>...</strong>`, strictly skipping `<style>`, `<pre>`, `<code>`, `<script>`,
 * `<textarea>`, HTML tag attributes, and cross-block boundaries.
 */
export function ensureMarkdownBoldInHtml(html: string): string {
  if (!html || (!html.includes('**') && !html.includes('__'))) return html;
  const BLOCK_SPLIT_RE =
    /(<\/?(?:div|p|section|article|header|footer|main|nav|aside|table|thead|tbody|tr|td|th|ul|ol|li|blockquote|pre|code|h[1-6]|hr|br|style|script|textarea)\b[^>]*>)/gi;
  const chunks = html.split(BLOCK_SPLIT_RE);
  let skipDepth = 0;

  const convertInlineSegment = (seg: string): string => {
    if (!seg || (!seg.includes('**') && !seg.includes('__'))) return seg;
    // Mask remaining inline tags while scanning `**...**` / `__...__` so attributes are untouched
    const tags: string[] = [];
    const masked = seg.replace(/<[^>]+>/g, (tag) => {
      const idx = tags.length;
      tags.push(tag);
      return `\u0001KTAG_${idx}\u0001`;
    });
    const replaced = masked
      .replace(/\*\*((?:[^*\n]|\*(?!\*)|\*(?=\*\*(?!\*)))+?)\*\*(?!\*)/g, (m, inner: string) => {
        if (!inner.trim() || inner.startsWith(' ') || inner.endsWith(' ')) return m;
        return `<strong>${inner}</strong>`;
      })
      .replace(/__((?:[^_\n]|_(?!_)|_(?=__(?!_)))+?)__(?!_)/g, (m, inner: string) => {
        if (!inner.trim() || inner.startsWith(' ') || inner.endsWith(' ')) return m;
        return `<strong>${inner}</strong>`;
      });
    // oxlint-disable-next-line no-control-regex
    return replaced.replace(/\u0001KTAG_(\d+)\u0001/g, (_m, i: string) => tags[Number(i)] || '');
  };

  return chunks
    .map((chunk) => {
      if (!chunk) return chunk;
      if (chunk.startsWith('<')) {
        const openSkip = /^<\s*(style|pre|code|script|textarea)\b/i.test(chunk);
        const closeSkip = /^<\s*\/\s*(style|pre|code|script|textarea)\b/i.test(chunk);
        if (closeSkip && skipDepth > 0) skipDepth -= 1;
        else if (openSkip && !chunk.endsWith('/>')) skipDepth += 1;
        return chunk;
      }
      if (skipDepth > 0) return chunk;
      return convertInlineSegment(chunk);
    })
    .join('');
}

/**
 * Wraps plain-text dialogue (`"..."`, `“...”`, `「...」`) and inner thoughts (`'...'`, `‘...’`, `『...』`)
 * in `.kora-dq` / `.kora-sq` spans ONLY inside HTML text nodes outside `<style>`, `<pre>`, `<code>`, `<script>`.
 * Ensures RisuMessageView applies user `doubleQuoteColor` & `singleQuoteColor` 100%!
 */
export function wrapQuoteMarkupInHtml(html: string): string {
  if (!html) return html;
  const parts = html.split(/(<[^>]+>)/g);
  let skipDepth = 0;
  const out: string[] = [];

  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('<')) {
      const openMatch = part.match(/^<\s*(style|pre|code|script|textarea)\b[^>]*>/i);
      const closeMatch = part.match(/^<\s*\/\s*(style|pre|code|script|textarea)\s*>/i);
      if (openMatch && !part.endsWith('/>')) skipDepth += 1;
      else if (closeMatch && skipDepth > 0) skipDepth -= 1;
      out.push(part);
      continue;
    }
    if (skipDepth > 0) {
      out.push(part);
      continue;
    }
    // Avoid touching HTML entities like &quot; or &#39;
    let seg = part;
    seg = seg.replace(/(&quot;|“|「)([^&\n<]{1,400}?)(&quot;|”|」)/g, (m, o, inner, c) => {
      if ((o === '&quot;' && c !== '&quot;') || (o === '“' && c !== '”') || (o === '「' && c !== '」')) {
        return m;
      }
      return `<span class="kora-dq">${o}${inner}${c}</span>`;
    });
    seg = seg.replace(/(^|[\s(>])(&#39;|‘|『)([^&\n<]{1,300}?)(&#39;|’|』)(?=$|[\s.,!?<):])/g, (m, pre, o, inner, c) => {
      if ((o === '&#39;' && c !== '&#39;') || (o === '‘' && c !== '’') || (o === '『' && c !== '』')) {
        return m;
      }
      return `${pre}<span class="kora-sq">${o}${inner}${c}</span>`;
    });
    out.push(seg);
  }
  return out.join('');
}

export interface ExtendedDisplayExtraCtx {
  messageIndex?: number;
  lastMessageId?: number;
  firstMsgIndex?: number;
  role?: string;
  charxEnabled?: boolean;
  toggleValues?: Record<string, string>;
  scriptState?: Record<string, string>;
  personaDesc?: string;
  authorNote?: string;
  lastMessageText?: string;
  prevCharChat?: string;
  prevUserChat?: string;
  extraBackgroundHtml?: string;
  extraAssets?: CharxAsset[];
  activeModuleNames?: string[];
  hypaMemoryText?: string;
  enableQuoteMarkup?: boolean;
  allowCardScripts?: boolean;
}

export function processRisuDisplayContent(
  rawText: string,
  card: CharacterCard | undefined,
  regexScripts: RegexScript[],
  userName: string,
  extraCtx?: ExtendedDisplayExtraCtx
): ProcessedRisuMessage {
  const effectiveCard =
    card || extraCtx?.extraBackgroundHtml || extraCtx?.extraAssets?.length
      ? ({
          ...(card || {
            id: 'mod-virtual',
            spec: 'risum',
            name: '캐릭터',
            subtitle: '',
            creator: '',
            version: '1.0',
            avatar: '',
            description: '',
            personality: '',
            scenario: '',
            firstMessage: '',
            alternateGreetings: [],
            mesExample: '',
            systemPrompt: '',
            postHistoryInstructions: '',
            tags: [],
            lorebook: [],
            regexScripts: [],
            assets: [],
            responseLang: '한국어',
            auxStatusMode: 'off',
          }),
          assets: [...(card?.assets || []), ...(extraCtx?.extraAssets || [])],
          backgroundHTML: [card?.backgroundHTML || '', extraCtx?.extraBackgroundHtml || '']
            .filter((s) => s.trim().length > 0)
            .join('\n'),
        } as CharacterCard)
      : undefined;

  // Shield fenced code blocks (e.g. ```html ... ``` or ~~~ts ... ~~~) so code examples do NOT break fence detection
  const fenceHolders: string[] = [];
  const textWithoutFences = (rawText || '').replace(/(`{3,}|~{3,})[\s\S]*?\1/g, (block) => {
    const idx = fenceHolders.length;
    fenceHolders.push(block);
    return `__RONA_FENCE_${idx}__`;
  });

  // Pre-evaluate module_enabled / hypamemory on un-fenced text if present
  let prepped = textWithoutFences;
  if (extraCtx?.activeModuleNames?.length && /module_enabled::/i.test(prepped)) {
    const activeSet = new Set(extraCtx.activeModuleNames.map((n) => n.trim().toLowerCase()));
    prepped = prepped.replace(/\{\{\s*module_enabled::([^{}]+)\s*\}\}/gi, (_m, n: string) =>
      activeSet.has(n.trim().toLowerCase()) ? '1' : '0'
    );
  }
  // Restore fences before running full core pipeline
  let restoredInput = prepped.replace(/__RONA_FENCE_(\d+)__/g, (_m, i: string) => fenceHolders[Number(i)] || '');

  // Strip attribute-less simple safe inline HTML tags before checking for rich HTML outside fences
  const safeInlineTagRe = /<(?:br\s*\/?|\/?(?:b|strong|i|em|u|s|del|sub|sup|mark))>/gi;
  const preppedWithoutSafeInlineHtml = prepped.replace(safeInlineTagRe, '');
  // Detect whether HTML exists ONLY outside fenced code blocks
  const hasRealHtmlOutsideFences = /<[a-z][\s\S]*>/i.test(preppedWithoutSafeInlineHtml);

  // When there is no real rich HTML outside code fences, shield both code fences and
  // attribute-less safe inline HTML tags so coreProcessRisuDisplayContent does not strip
  // `<u>`, `<mark>`, `<sub>`, `<sup>`, `<b>`, `<i>`, `<s>`, `<br>`, or generic `<T>` inside fences from `plainText`.
  const safeInlineHolders: string[] = [];
  const coreInput = hasRealHtmlOutsideFences
    ? restoredInput
    : prepped.replace(safeInlineTagRe, (tag) => {
        const idx = safeInlineHolders.length;
        safeInlineHolders.push(tag);
        return `__RONA_SAFE_INLINE_${idx}__`;
      });

  const res = coreProcessRisuDisplayContent(coreInput, effectiveCard, regexScripts, userName, extraCtx);

  const restorePlainHolders = (text: string): string =>
    text
      .replace(/__RONA_SAFE_INLINE_(\d+)__/g, (_m, i: string) => safeInlineHolders[Number(i)] || '')
      .replace(/__RONA_FENCE_(\d+)__/g, (_m, i: string) => fenceHolders[Number(i)] || '');

  const restoreHtmlHolders = (htmlText: string): string =>
    htmlText
      .replace(/__RONA_SAFE_INLINE_(\d+)__/g, (_m, i: string) => safeInlineHolders[Number(i)] || '')
      .replace(/__RONA_FENCE_(\d+)__/g, (_m, i: string) => {
        const raw = fenceHolders[Number(i)] || '';
        return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      });

  // If the only `<...>` tags were inside fenced code blocks or safe inline HTML tags, keep plainText mode!
  const hasModuleBg = Boolean(extraCtx?.extraBackgroundHtml?.trim());
  const finalHasRichUi = hasRealHtmlOutsideFences || hasModuleBg ? res.hasRichUiOrAssets : false;
  const restoredHtml = hasRealHtmlOutsideFences ? res.html : restoreHtmlHolders(res.html);
  const restoredPlainText = hasRealHtmlOutsideFences ? res.plainText : restorePlainHolders(res.plainText);
  const boldEnsuredHtml = ensureMarkdownBoldInHtml(restoredHtml);
  const finalHtml =
    extraCtx?.enableQuoteMarkup !== false ? wrapQuoteMarkupInHtml(boldEnsuredHtml) : boldEnsuredHtml;

  return {
    ...res,
    html: finalHtml,
    plainText: restoredPlainText,
    backgroundHtml: res.backgroundHtml
      ? sanitizeRisuHtml(res.backgroundHtml, { allowScripts: Boolean(extraCtx?.allowCardScripts) })
      : '',
    hasRichUiOrAssets: finalHasRichUi,
  };
}

export interface RisuStreamingContext {
  charName?: string;
  userName?: string;
  regexScripts?: RegexScript[];
  toggleValues?: Record<string, string>;
  scriptState?: Record<string, string>;
  activeModuleNames?: string[];
  personaDesc?: string;
  authorNote?: string;
  card?: CharacterCard;
  extraAssets?: CharxAsset[];
}

/**
 * Lightweight streaming display transformer for assistant bubbles.
 * Applies safe CBS macros (read-only vars clone) and editdisplay/editoutput regex scripts
 * while shielding fenced code blocks and holding back incomplete trailing tags/macros
 * to avoid layout flicker when streaming completes.
 */
export function processRisuStreamingText(
  rawText: string,
  opts?: RisuStreamingContext
): string {
  if (!rawText) return '';
  let text = rawText;

  // Hold back incomplete trailing CBS macro (`{{...`) or HTML tag (`<tag...`) to prevent flicker
  const tailMacroMatch = text.match(/\{\{[^{}]*$/);
  if (tailMacroMatch && tailMacroMatch.index !== undefined) {
    text = text.slice(0, tailMacroMatch.index);
  }
  const tailTagMatch = text.match(/<[a-zA-Z/!?][^>\n]*$/);
  if (tailTagMatch && tailTagMatch.index !== undefined) {
    text = text.slice(0, tailTagMatch.index);
  }
  if (!text) return '';

  // Shield complete fenced code blocks
  const fences: string[] = [];
  let work = text.replace(/```[\s\S]*?```/g, (block) => {
    const idx = fences.length;
    fences.push(block);
    return `__RONA_STREAM_FENCE_${idx}__`;
  });

  if (opts) {
    const varsClone: Record<string, string> = {
      ...opts.toggleValues,
      ...opts.scriptState,
    };
    const mergedAssets: CharxAsset[] = [
      ...(opts.card?.assets || []),
      ...(opts.extraAssets || []),
    ];
    try {
      work = evaluateRisuCbs(work, {
        charName: opts.charName || opts.card?.name || '캐릭터',
        userName: opts.userName || '사용자',
        assets: mergedAssets,
        vars: varsClone,
        role: 'char',
        card: opts.card,
        personaDesc: opts.personaDesc,
        authorNote: opts.authorNote,
        activeModuleNames: opts.activeModuleNames,
      });
    } catch {
      // Keep raw shielded text on CBS error during streaming
    }

    const scripts = opts.regexScripts || [];
    for (const rx of scripts) {
      if (!rx || !rx.enabled) continue;
      if (rx.phase !== 'editdisplay' && rx.phase !== 'editoutput') continue;
      if (!rx.pattern) continue;
      try {
        const flags = typeof rx.flags === 'string' && rx.flags ? rx.flags : 'g';
        const safeFlags = flags.includes('g') ? flags : `${flags}g`;
        const re = new RegExp(rx.pattern, safeFlags);
        work = work.replace(re, rx.replacement ?? '');
      } catch {
        // Ignore invalid user regex during streaming
      }
    }
  }

  return work.replace(/__RONA_STREAM_FENCE_(\d+)__/g, (_m, i: string) => fences[Number(i)] || '');
}
