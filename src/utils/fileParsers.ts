import '../adapters/bootstrapCodecs';
import {
  parseCharacterFile as coreParseCharacterFile,
  parseRisuPresetFile as coreParseRisuPresetFile,
} from '@rona/core-codecs';
export * from '@rona/core-codecs';
import type { CharacterCard, RisuPreset, RisuPromptBlock } from '../types/studio';
import {
  decodeRPack,
  decodeRisupContainer,
  normalizeTogglesWithCaptions,
  parseRisuCustomToggles,
} from './risupCodec';

const STRUCTURAL_PROMPT_BLOCK_TYPES = new Set([
  'chat',
  'description',
  'persona',
  'lorebook',
  'memory',
  'globalnote',
  'jailbreak',
  'authornote',
  'prefill',
  'posteverything',
  'main',
  'plain',
]);

async function decodeRawPresetObject(
  rawBytes: Uint8Array,
  preferRPack: boolean
): Promise<Record<string, unknown> | null> {
  try {
    const decoded = await decodeRisupContainer(rawBytes, preferRPack);
    if (decoded) return decoded;
  } catch {
    // Fall through to plain JSON
  }
  const tryJson = (u8: Uint8Array): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(new TextDecoder('utf-8').decode(u8));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };
  return tryJson(rawBytes) || tryJson(decodeRPack(rawBytes));
}

function buildOrderedPromptBlocksFromRaw(
  parsed: Record<string, unknown>,
  presetId: string
): RisuPromptBlock[] | undefined {
  const rawPromptList = Array.isArray(parsed.promptTemplate)
    ? (parsed.promptTemplate as Array<Record<string, unknown>>)
    : Array.isArray(parsed.prompts)
      ? (parsed.prompts as Array<Record<string, unknown>>)
      : [];
  if (rawPromptList.length === 0) return undefined;

  const out: RisuPromptBlock[] = [];
  rawPromptList.forEach((blk, idx) => {
    if (!blk || typeof blk !== 'object') return;
    const rawType = String(blk.type || blk.type2 || 'plain').trim();
    const typeLower = rawType.toLowerCase();
    const content = String(blk.text ?? blk.content ?? blk.innerFormat ?? '');
    const role = String(blk.role || 'system');
    const name = String(blk.name || blk.identifier || rawType || `프롬프트 블록 ${idx + 1}`);
    if (content.trim() || STRUCTURAL_PROMPT_BLOCK_TYPES.has(typeLower)) {
      out.push({
        id: `pblk-${presetId.slice(-6)}-${idx}`,
        name,
        role,
        type: rawType,
        content,
        enabled: blk.enabled !== false,
      });
    }
  });
  return out.length > 0 ? out : undefined;
}

export async function parseRisuPresetFile(file: File): Promise<RisuPreset> {
  const lower = file.name.toLowerCase();
  const preferRPack = lower.endsWith('.risup');
  const rawBytes = new Uint8Array(await file.arrayBuffer());
  const rawObj = await decodeRawPresetObject(rawBytes, preferRPack);

  const preset = await coreParseRisuPresetFile(file);
  const jailbreakRaw = rawObj && typeof rawObj.jailbreak === 'string' ? rawObj.jailbreak : '';
  const globalNoteRaw = rawObj && typeof rawObj.globalNote === 'string' ? rawObj.globalNote : '';
  const prefillRaw =
    rawObj && typeof rawObj.assistantPrefill === 'string'
      ? rawObj.assistantPrefill
      : rawObj && typeof rawObj.prefill === 'string'
        ? rawObj.prefill
        : '';
  const maxContextRaw = rawObj
    ? Number(rawObj.maxContext ?? rawObj.max_context ?? rawObj.context_length)
    : NaN;
  const hasMaxContext = Number.isFinite(maxContextRaw) && maxContextRaw >= 512;

  const rawOrderedBlocks = rawObj ? buildOrderedPromptBlocksFromRaw(rawObj, preset.id) : undefined;
  const rawToggleValues =
    rawObj?.toggleValues && typeof rawObj.toggleValues === 'object' && !Array.isArray(rawObj.toggleValues)
      ? (rawObj.toggleValues as Record<string, string>)
      : {};

  const basePreset: RisuPreset = {
    ...preset,
    postHistory: globalNoteRaw || preset.postHistory || (jailbreakRaw ? '' : ''),
    ...(jailbreakRaw ? { jailbreakPrompt: jailbreakRaw } : {}),
    ...(prefillRaw ? { prefill: prefillRaw } : {}),
    ...(rawOrderedBlocks ? { promptBlocks: rawOrderedBlocks } : {}),
    ...(hasMaxContext
      ? {
          samplingOverrides: {
            ...(preset.samplingOverrides || {}),
            maxContext: Math.round(maxContextRaw),
          },
          originalSamplingOverrides: {
            ...(preset.originalSamplingOverrides || {}),
            maxContext: Math.round(maxContextRaw),
          },
        }
      : {}),
  };

  // Preserve compatibility when only `jailbreak` exists and `globalNote` is empty
  if (!globalNoteRaw && jailbreakRaw && !basePreset.postHistory) {
    basePreset.postHistory = jailbreakRaw;
  }

  // Merge regenerate-phase regex scripts if present in raw payload
  if (rawObj && Array.isArray(rawObj.regex)) {
    const mergedRegex = rawObj.regex.map((r, idx) => {
      const rec = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
      const t = String(rec.type || 'editdisplay').toLowerCase();
      const phase = (
        t === 'editinput' || t === 'editoutput' || t === 'editprocess' || t === 'regenerate'
          ? t
          : 'editdisplay'
      ) as RisuPreset['regexScripts'][number]['phase'];
      return {
        id: `prx-${preset.id.slice(-6)}-${idx}`,
        name: String(rec.comment || rec.name || `정규식 ${idx + 1}`),
        phase,
        pattern: String(rec.in || rec.pattern || ''),
        flags: String(rec.flag || rec.flags || 'g'),
        replacement: String(rec.out || rec.replacement || ''),
        enabled: rec.disabled !== true && rec.enabled !== false,
      };
    });
    if (mergedRegex.length > 0) {
      basePreset.regexScripts = mergedRegex;
    }
  }

  if (basePreset.customToggleSpec && basePreset.customToggleSpec.trim()) {
    const parsed = parseRisuCustomToggles(
      basePreset.customToggleSpec,
      { ...rawToggleValues, ...(basePreset.toggleValues || {}) },
      `tgl-${basePreset.id.slice(-6)}`
    );
    return {
      ...basePreset,
      toggles: parsed.toggles,
      toggleValues: { ...parsed.initialValues, ...rawToggleValues, ...(basePreset.toggleValues || {}) },
    };
  }
  if (Array.isArray(basePreset.toggles) && basePreset.toggles.length > 0) {
    return {
      ...basePreset,
      toggles: normalizeTogglesWithCaptions(basePreset.toggles),
    };
  }
  return basePreset;
}

export async function parseRisuPresetBytes(
  bytes: Uint8Array,
  fileName: string
): Promise<RisuPreset> {
  const safeName = fileName || 'preset.json';
  const mime = safeName.toLowerCase().endsWith('.json')
    ? 'application/json'
    : 'application/octet-stream';
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const file = new File([copy.buffer as ArrayBuffer], safeName, { type: mime });
  return parseRisuPresetFile(file);
}

export async function parseCharacterFile(file: File): Promise<CharacterCard> {
  const card = await coreParseCharacterFile(file);
  const spec = card.customModuleToggleSpec || card.customModuleToggle || '';
  if (spec.trim()) {
    const parsed = parseRisuCustomToggles(
      spec,
      card.moduleToggleValues || {},
      `mod-${card.id.slice(-6)}`
    );
    return {
      ...card,
      moduleToggles: parsed.toggles,
      moduleToggleValues: { ...parsed.initialValues, ...(card.moduleToggleValues || {}) },
    };
  }
  if (Array.isArray(card.moduleToggles) && card.moduleToggles.length > 0) {
    return {
      ...card,
      moduleToggles: normalizeTogglesWithCaptions(card.moduleToggles),
    };
  }
  return card;
}
