import '../adapters/bootstrapCodecs';
import { RPACK_DECODE_MAP } from '@rona/core-codecs';
export * from '@rona/core-codecs';
import type { PresetToggle, RisuPreset } from '../types/studio';

function isInteractiveToggleKind(kind?: PresetToggle['kind']): boolean {
  return kind === 'boolean' || kind === 'select' || kind === 'text' || kind === 'number' || !kind;
}

/**
 * Folds consecutive `kind: 'caption'` entries immediately following an interactive toggle/select/input
 * into that control's `description` field while keeping section-top standalone captions intact.
 * Safe to call repeatedly on already-normalized or legacy persisted toggle lists.
 */
export function normalizeTogglesWithCaptions(toggles: PresetToggle[]): PresetToggle[] {
  const out: PresetToggle[] = [];
  let lastInteractiveIdx = -1;

  for (const item of toggles || []) {
    if (!item) continue;

    if (item.kind === 'group' || item.kind === 'divider') {
      out.push(item);
      lastInteractiveIdx = -1;
      continue;
    }

    if (item.kind === 'caption') {
      const captionText = (item.promptSnippet || item.label || '').trim();
      if (!captionText) continue;

      if (lastInteractiveIdx >= 0 && out[lastInteractiveIdx]) {
        const prev = out[lastInteractiveIdx];
        const merged = prev.description
          ? `${prev.description}\n${captionText}`
          : captionText;
        out[lastInteractiveIdx] = { ...prev, description: merged };
      } else {
        const prevStandalone = out[out.length - 1];
        if (prevStandalone && prevStandalone.kind === 'caption') {
          const base = (prevStandalone.label || prevStandalone.promptSnippet || '').trim();
          const merged = base ? `${base}\n${captionText}` : captionText;
          out[out.length - 1] = {
            ...prevStandalone,
            label: merged,
            promptSnippet: merged,
          };
        } else {
          out.push({
            ...item,
            label: captionText,
            promptSnippet: captionText,
          });
        }
      }
      continue;
    }

    out.push(item);
    lastInteractiveIdx = isInteractiveToggleKind(item.kind) ? out.length - 1 : -1;
  }

  return out;
}

/**
 * Caption-aware RisuAI `customPromptTemplateToggle` / `customModuleToggle` parser.
 * - Handles `=설명=caption`, `key=설명=caption`, and descriptions containing `=` characters (`=A = B=caption`).
 * - Attaches consecutive `caption` lines (and bare `=설명` continuation lines) right after a control to its `description`.
 * - Preserves standalone section-top `caption` lines as group intro notices.
 */
export function parseRisuCustomToggles(
  rawStr: string,
  savedValues: Record<string, string> = {},
  idPrefix = 'tgl'
): { toggles: PresetToggle[]; initialValues: Record<string, string> } {
  const toggles: PresetToggle[] = [];
  const initialValues: Record<string, string> = { ...savedValues };
  if (typeof rawStr !== 'string' || !rawStr.trim()) {
    return { toggles, initialValues };
  }

  let currentGroup = '기본 설정';
  let lastInteractiveIdx = -1;
  const lines = rawStr.split(/\r?\n/);

  const appendDescriptionOrStandalone = (text: string, lineIdx: number, keyHint = '') => {
    const clean = text.trim();
    if (!clean) return;
    if (lastInteractiveIdx >= 0 && toggles[lastInteractiveIdx]) {
      const prev = toggles[lastInteractiveIdx];
      toggles[lastInteractiveIdx] = {
        ...prev,
        description: prev.description ? `${prev.description}\n${clean}` : clean,
      };
      return;
    }
    const prevItem = toggles[toggles.length - 1];
    if (prevItem && prevItem.kind === 'caption') {
      const nextLabel = prevItem.label ? `${prevItem.label}\n${clean}` : clean;
      toggles[toggles.length - 1] = {
        ...prevItem,
        label: nextLabel,
        promptSnippet: nextLabel,
      };
      return;
    }
    toggles.push({
      id: `${idPrefix}-cap-${lineIdx}`,
      key: keyHint || `__cap_${lineIdx}`,
      label: clean,
      group: currentGroup,
      enabled: true,
      promptSnippet: clean,
      kind: 'caption',
    });
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();
    if (!line || line.startsWith('//') || line.startsWith('#')) continue;

    // Bare `=caption` with `=` inside text: check trailing `=caption` BEFORE splitting naively
    if (/=caption$/i.test(line)) {
      const withoutSuffix = line.slice(0, line.length - '=caption'.length);
      const firstEq = withoutSuffix.indexOf('=');
      if (firstEq === 0) {
        appendDescriptionOrStandalone(withoutSuffix.slice(1), i);
        continue;
      }
      if (firstEq > 0) {
        const keyPart = withoutSuffix.slice(0, firstEq).trim();
        const textPart = withoutSuffix.slice(firstEq + 1).trim();
        appendDescriptionOrStandalone(textPart || keyPart, i, keyPart);
        continue;
      }
    }

    const parts = line.split('=');
    const k = (parts[0] || '').trim();
    const label = (parts[1] || k).trim();
    const type = (parts[2] || '').trim().toLowerCase();
    const optRaw = parts.slice(3).join('=').trim();

    if (type === 'groupend' || k === 'groupend' || label.toLowerCase() === 'groupend') {
      currentGroup = '기본 설정';
      lastInteractiveIdx = -1;
      continue;
    }

    if (type === 'group' || type === 'divider') {
      const sectionLabel = label || k || '섹션';
      if (type === 'group') currentGroup = sectionLabel;
      toggles.push({
        id: `${idPrefix}-div-${i}`,
        key: k || `__div_${i}`,
        label: sectionLabel,
        group: sectionLabel,
        enabled: true,
        promptSnippet: '',
        kind: type === 'group' ? 'group' : 'divider',
      });
      lastInteractiveIdx = -1;
      continue;
    }

    if (type === 'caption') {
      const captionBody = parts.length > 3 ? `${label}${optRaw ? `=${optRaw}` : ''}` : label || optRaw;
      appendDescriptionOrStandalone(captionBody, i, k);
      continue;
    }

    // Bare continuation description line starting with `=` (e.g., `=설명 텍스트`)
    if (!k && parts.length === 2 && label) {
      appendDescriptionOrStandalone(label, i);
      continue;
    }

    if (!k) continue;

    if (
      type === 'select' ||
      type === 'dropdown' ||
      type === 'multiselect' ||
      type === 'multi' ||
      type === 'checkbox' ||
      type === 'check'
    ) {
      const opts = optRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const cur = savedValues[k] !== undefined ? String(savedValues[k]) : '0';
      const hasPlusOpt = opts.some((o) => o.startsWith('+') || o.startsWith('＋'));
      const isExplicitMulti =
        type === 'multiselect' ||
        type === 'multi' ||
        type === 'checkbox' ||
        type === 'check';

      initialValues[k] = cur;
      const selectedIdx = Number(cur.split(',')[0]);
      const selectedLabel =
        Number.isFinite(selectedIdx) && opts[selectedIdx] ? opts[selectedIdx] : cur;

      toggles.push({
        id: `${idPrefix}-${i}-${k}`,
        key: k,
        label,
        group: currentGroup,
        enabled: cur !== '0' && cur !== '' && cur !== 'false',
        promptSnippet: `${label}: ${selectedLabel}`,
        kind: 'select',
        options: opts,
        value: cur,
        multiSelect: isExplicitMulti || hasPlusOpt || cur.includes(','),
        hasPlusOption: hasPlusOpt,
      });
      lastInteractiveIdx = toggles.length - 1;
    } else if (type === 'text' || type === 'textarea') {
      const curT = savedValues[k] !== undefined ? String(savedValues[k]) : optRaw;
      initialValues[k] = curT;
      toggles.push({
        id: `${idPrefix}-${i}-${k}`,
        key: k,
        label,
        group: currentGroup,
        enabled: Boolean(curT.trim()),
        promptSnippet: curT,
        kind: 'text',
        value: curT,
      });
      lastInteractiveIdx = toggles.length - 1;
    } else if (type === 'number' || type === 'slider') {
      const curN = savedValues[k] !== undefined ? String(savedValues[k]) : optRaw || '0';
      initialValues[k] = curN;
      toggles.push({
        id: `${idPrefix}-${i}-${k}`,
        key: k,
        label,
        group: currentGroup,
        enabled: curN !== '0' && curN !== '',
        promptSnippet: `${label}: ${curN}`,
        kind: 'number',
        value: curN,
      });
      lastInteractiveIdx = toggles.length - 1;
    } else {
      const curB =
        savedValues[k] !== undefined
          ? savedValues[k] === '1' || savedValues[k] === 'true'
          : false;
      initialValues[k] = curB ? '1' : '0';
      toggles.push({
        id: `${idPrefix}-${i}-${k}`,
        key: k,
        label,
        group: currentGroup,
        enabled: curB,
        promptSnippet: `[${k}] ${label}`,
        kind: 'boolean',
        value: curB ? '1' : '0',
      });
      lastInteractiveIdx = toggles.length - 1;
    }
  }

  return { toggles, initialValues };
}

const RPACK_ENCODE_MAP = (() => {
  const inv = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) {
    inv[RPACK_DECODE_MAP[i]] = i;
  }
  return inv;
})();

export function encodeRPack(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    out[i] = RPACK_ENCODE_MAP[bytes[i]];
  }
  return out;
}

export function encodeMsgpack(value: unknown): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: number[] = [];

  const pushUint16 = (n: number) => {
    chunks.push((n >>> 8) & 0xff, n & 0xff);
  };
  const pushUint32 = (n: number) => {
    chunks.push((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
  };
  const pushFloat64 = (n: number) => {
    const buf = new ArrayBuffer(8);
    new DataView(buf).setFloat64(0, n, false);
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < 8; i += 1) chunks.push(bytes[i]);
  };

  const write = (v: unknown) => {
    if (v === null || v === undefined) {
      chunks.push(0xc0);
      return;
    }
    if (typeof v === 'boolean') {
      chunks.push(v ? 0xc3 : 0xc2);
      return;
    }
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) {
        chunks.push(0xc0);
        return;
      }
      if (Number.isInteger(v)) {
        if (v >= 0 && v <= 0x7f) {
          chunks.push(v);
        } else if (v >= -32 && v < 0) {
          chunks.push(v & 0xff);
        } else if (v >= 0 && v <= 0xff) {
          chunks.push(0xcc, v);
        } else if (v >= 0 && v <= 0xffff) {
          chunks.push(0xcd);
          pushUint16(v);
        } else if (v >= 0 && v <= 0xffffffff) {
          chunks.push(0xce);
          pushUint32(v);
        } else if (v >= -128 && v < 0) {
          chunks.push(0xd0, v & 0xff);
        } else if (v >= -32768 && v < 0) {
          chunks.push(0xd1);
          pushUint16(v & 0xffff);
        } else if (v >= -2147483648 && v < 0) {
          chunks.push(0xd2);
          pushUint32(v >>> 0);
        } else {
          chunks.push(0xcb);
          pushFloat64(v);
        }
        return;
      }
      chunks.push(0xcb);
      pushFloat64(v);
      return;
    }
    if (typeof v === 'string') {
      const bytes = encoder.encode(v);
      const len = bytes.length;
      if (len <= 31) {
        chunks.push(0xa0 | len);
      } else if (len <= 0xff) {
        chunks.push(0xd9, len);
      } else if (len <= 0xffff) {
        chunks.push(0xda);
        pushUint16(len);
      } else {
        chunks.push(0xdb);
        pushUint32(len);
      }
      for (let i = 0; i < len; i += 1) chunks.push(bytes[i]);
      return;
    }
    if (v instanceof Uint8Array) {
      const len = v.length;
      if (len <= 0xff) {
        chunks.push(0xc4, len);
      } else if (len <= 0xffff) {
        chunks.push(0xc5);
        pushUint16(len);
      } else {
        chunks.push(0xc6);
        pushUint32(len);
      }
      for (let i = 0; i < len; i += 1) chunks.push(v[i]);
      return;
    }
    if (Array.isArray(v)) {
      const len = v.length;
      if (len <= 15) {
        chunks.push(0x90 | len);
      } else if (len <= 0xffff) {
        chunks.push(0xdc);
        pushUint16(len);
      } else {
        chunks.push(0xdd);
        pushUint32(len);
      }
      for (let i = 0; i < len; i += 1) write(v[i]);
      return;
    }
    if (typeof v === 'object') {
      const entries = Object.entries(v as Record<string, unknown>).filter(([, val]) => val !== undefined);
      const len = entries.length;
      if (len <= 15) {
        chunks.push(0x80 | len);
      } else if (len <= 0xffff) {
        chunks.push(0xde);
        pushUint16(len);
      } else {
        chunks.push(0xdf);
        pushUint32(len);
      }
      for (const [k, val] of entries) {
        write(k);
        write(val);
      }
      return;
    }
    chunks.push(0xc0);
  };

  write(value);
  return new Uint8Array(chunks);
}

export async function encryptRisuAesGcm(plainBytes: Uint8Array): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto SubtleCrypto를 사용할 수 없는 환경입니다.');
  }
  const keyBytes = await subtle.digest(
    'SHA-256',
    new TextEncoder().encode('risupreset')
  );
  const cryptoKey = await subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const iv = new Uint8Array(12);
  const copy = new Uint8Array(plainBytes.byteLength);
  copy.set(plainBytes);
  const cipher = await subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, copy);
  return new Uint8Array(cipher);
}

export function buildRisuPresetExportObject(preset: RisuPreset): Record<string, unknown> {
  const ov = preset.samplingOverrides || {};
  return {
    name: preset.name,
    mainPrompt: preset.systemTemplate || '',
    globalNote: preset.postHistory || '',
    jailbreak: preset.jailbreakPrompt || '',
    assistantPrefill: preset.prefill || '',
    customPromptTemplateToggle: preset.customToggleSpec || '',
    ...(ov.temperature !== undefined ? { temperature: Math.round(ov.temperature * 100) } : {}),
    ...(ov.topP !== undefined ? { top_p: ov.topP } : {}),
    ...(ov.topK !== undefined ? { top_k: ov.topK } : {}),
    ...(ov.minP !== undefined ? { min_p: ov.minP } : {}),
    ...(ov.repeatPenalty !== undefined ? { repetitionPenalty: ov.repeatPenalty } : {}),
    ...(ov.frequencyPenalty !== undefined ? { frequencyPenalty: Math.round(ov.frequencyPenalty * 100) } : {}),
    ...(ov.presencePenalty !== undefined ? { PresencePenalty: Math.round(ov.presencePenalty * 100) } : {}),
    ...(ov.maxTokens !== undefined ? { maxResponse: ov.maxTokens } : {}),
    ...(ov.maxContext !== undefined ? { maxContext: ov.maxContext } : {}),
    promptTemplate: (preset.promptBlocks || []).map((b) => ({
      name: b.name,
      role: b.role || 'system',
      type: b.type || 'plain',
      text: b.content || '',
      enabled: b.enabled !== false,
    })),
    regex: (preset.regexScripts || []).map((r) => ({
      comment: r.name,
      type: r.phase,
      in: r.pattern,
      flag: r.flags || 'g',
      out: r.replacement,
      disabled: !r.enabled,
    })),
    toggleValues: preset.toggleValues || {},
  };
}

/**
 * Encodes a RisuPreset into an authentic `.risup` binary container
 * (MsgPack -> AES-GCM('risupreset') -> outer MsgPack -> RPack) compatible with `decodeRisupContainer`.
 */
export async function encodeRisupContainer(preset: RisuPreset): Promise<Uint8Array> {
  const innerObj = buildRisuPresetExportObject(preset);
  const innerBytes = encodeMsgpack(innerObj);
  const cipherBytes = await encryptRisuAesGcm(innerBytes);
  const outerBytes = encodeMsgpack({
    presetVersion: 2,
    type: 'preset',
    preset: cipherBytes,
  });
  return encodeRPack(outerBytes);
}
