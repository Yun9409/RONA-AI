import '../adapters/bootstrapCodecs';
export * from '@rona/core-codecs';
import type { PresetToggle } from '../types/studio';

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
