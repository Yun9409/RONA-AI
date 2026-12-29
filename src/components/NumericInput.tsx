import React, { useEffect, useRef, useState } from 'react';

export function stripLeadingZerosNumericDraft(raw: string): string {
  return raw.replace(/^(-?)0+(\d)/, '$1$2');
}

export function normalizeNumericDraftInput(raw: string, allowNegative = true): string {
  let normalized = raw
    .replace(/[−–—－]/g, '-')
    .replace(/．/g, '.')
    .replace(/^\+/, '');
  if (allowNegative) {
    // Allow tapping '-' after an existing number (e.g. "1-" -> "-1", "-1-" -> "1") on mobile keyboards
    if (/^\d*\.?\d*-$/.test(normalized) && normalized !== '-') {
      normalized = `-${normalized.slice(0, -1)}`;
    } else if (/^-\d*\.?\d*-$/.test(normalized)) {
      normalized = normalized.slice(1, -1);
    }
  }
  return stripLeadingZerosNumericDraft(normalized);
}

interface NumericInputProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  roundMultiple?: number;
  allowMinusOne?: boolean;
  allowNegative?: boolean;
  allowFloat?: boolean;
  fallbackOnEmpty?: number;
  commitOnBlurOnly?: boolean;
  commitRef?: React.MutableRefObject<(() => number) | null>;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

/**
 * Unrestricted controlled numeric input that lets users freely clear to "",
 * strips leading zeros when typing new digits (e.g. "" -> "20", never "020"),
 * and flushes valid pending edits on blur or unmount so values never revert.
 */
export const NumericInput: React.FC<NumericInputProps> = ({
  value,
  onChange,
  min,
  max,
  roundMultiple,
  allowMinusOne = false,
  allowNegative = false,
  allowFloat = false,
  fallbackOnEmpty = 0,
  commitOnBlurOnly = false,
  commitRef,
  placeholder,
  className = '',
  ariaLabel,
  disabled = false,
}) => {
  const canBeNegative = Boolean(allowNegative || allowMinusOne || (min !== undefined && min < 0));
  const [draft, setDraft] = useState<string>(() => String(value));
  const [focused, setFocused] = useState(false);

  const focusedRef = useRef(false);
  const draftRef = useRef(draft);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);

  draftRef.current = draft;
  valueRef.current = value;
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!focused) {
      const nextStr = String(value);
      setDraft(nextStr);
      draftRef.current = nextStr;
    }
  }, [value, focused]);

  const clampValue = (n: number): number => {
    if (allowMinusOne && n === -1) return -1;
    let res = allowFloat ? n : Math.trunc(n);
    if (!allowFloat && roundMultiple && roundMultiple > 1) {
      res = Math.round(res / roundMultiple) * roundMultiple;
    }
    if (min !== undefined && res < min) res = min;
    if (max !== undefined && res > max) res = max;
    return res;
  };

  const clampRef = useRef(clampValue);
  clampRef.current = clampValue;

  const commitDraft = (): number => {
    const trimmed = draftRef.current.trim();
    let next: number;
    if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
      next = allowMinusOne && fallbackOnEmpty === -1 ? -1 : clampRef.current(fallbackOnEmpty);
    } else {
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed)) {
        const prevStr = String(valueRef.current);
        setDraft(prevStr);
        draftRef.current = prevStr;
        return valueRef.current;
      }
      next = clampRef.current(Object.is(parsed, -0) ? 0 : parsed);
    }
    const nextStr = String(next);
    setDraft(nextStr);
    draftRef.current = nextStr;
    if (next !== valueRef.current) {
      onChangeRef.current(next);
    }
    return next;
  };

  if (commitRef) {
    commitRef.current = commitDraft;
  }

  useEffect(() => {
    return () => {
      if (commitRef) {
        commitRef.current = null;
      }
    };
  }, [commitRef]);

  useEffect(() => {
    return () => {
      if (!focusedRef.current) return;
      const trimmed = draftRef.current.trim();
      if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
        return;
      }
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed)) return;
      const clamped = clampRef.current(parsed);
      if (clamped !== valueRef.current) {
        onChangeRef.current(clamped);
      }
    };
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = normalizeNumericDraftInput(e.target.value, canBeNegative);
    if (!canBeNegative && raw.includes('-')) {
      return;
    }
    const isValidDraft = canBeNegative
      ? raw === '' ||
        raw === '-' ||
        (allowFloat && (raw === '.' || raw === '-.' || /^-?\d*\.?\d*$/.test(raw))) ||
        /^-?\d+$/.test(raw)
      : raw === '' ||
        (allowFloat && (raw === '.' || /^\d*\.?\d*$/.test(raw))) ||
        /^\d+$/.test(raw);
    if (isValidDraft) {
      setDraft(raw);
      draftRef.current = raw;
      if (!commitOnBlurOnly && raw !== '' && raw !== '-' && raw !== '.' && raw !== '-.') {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) {
          const cleanParsed = Object.is(parsed, -0) ? 0 : parsed;
          if (allowMinusOne && cleanParsed === -1) {
            onChange(-1);
          } else if (
            (min === undefined || cleanParsed >= min) &&
            (max === undefined || cleanParsed <= max)
          ) {
            const normalized = allowFloat
              ? cleanParsed
              : roundMultiple && roundMultiple > 1
                ? Math.round(cleanParsed / roundMultiple) * roundMultiple
                : Math.trunc(cleanParsed);
            onChange(Object.is(normalized, -0) ? 0 : normalized);
          }
        }
      }
    }
  };

  const handleBlur = () => {
    setFocused(false);
    focusedRef.current = false;
    commitDraft();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      commitDraft();
      e.currentTarget.blur();
    }
  };

  return (
    <input
      type="text"
      inputMode={canBeNegative ? 'text' : allowFloat ? 'decimal' : 'numeric'}
      value={draft}
      disabled={disabled}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={() => {
        setFocused(true);
        focusedRef.current = true;
      }}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
      className={className}
    />
  );
};

interface OptionalNumericInputProps {
  value: number | undefined;
  onChange: (next: number | undefined) => void;
  min?: number;
  max?: number;
  allowNegative?: boolean;
  allowFloat?: boolean;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

/**
 * Controlled optional numeric input (`number | undefined`) that preserves empty state as `undefined`
 * and prevents leading zeros when typing new values.
 */
export const OptionalNumericInput: React.FC<OptionalNumericInputProps> = ({
  value,
  onChange,
  min,
  max,
  allowNegative = false,
  allowFloat = false,
  placeholder,
  className = '',
  ariaLabel,
  disabled = false,
}) => {
  const canBeNegative = Boolean(allowNegative || (min !== undefined && min < 0));
  const formatVal = (v: number | undefined) =>
    typeof v === 'number' && Number.isFinite(v) ? String(v) : '';

  const [draft, setDraft] = useState<string>(() => formatVal(value));
  const [focused, setFocused] = useState(false);

  const focusedRef = useRef(false);
  const draftRef = useRef(draft);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);

  draftRef.current = draft;
  valueRef.current = value;
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!focused) {
      const nextStr = formatVal(value);
      setDraft(nextStr);
      draftRef.current = nextStr;
    }
  }, [value, focused]);

  const clampValue = (n: number): number => {
    let res = allowFloat ? n : Math.trunc(n);
    if (min !== undefined && res < min) res = min;
    if (max !== undefined && res > max) res = max;
    return res;
  };

  const clampRef = useRef(clampValue);
  clampRef.current = clampValue;

  useEffect(() => {
    return () => {
      if (!focusedRef.current) return;
      const trimmed = draftRef.current.trim();
      if (trimmed === '') {
        if (valueRef.current !== undefined) {
          onChangeRef.current(undefined);
        }
        return;
      }
      if (trimmed === '-' || trimmed === '.' || trimmed === '-.') return;
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed)) return;
      const clamped = clampRef.current(parsed);
      if (clamped !== valueRef.current) {
        onChangeRef.current(clamped);
      }
    };
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = normalizeNumericDraftInput(e.target.value, canBeNegative);
    if (!canBeNegative && raw.includes('-')) {
      return;
    }
    const isValidDraft = canBeNegative
      ? raw === '' ||
        raw === '-' ||
        (allowFloat && (raw === '.' || raw === '-.' || /^-?\d*\.?\d*$/.test(raw))) ||
        /^-?\d+$/.test(raw)
      : raw === '' ||
        (allowFloat && (raw === '.' || /^\d*\.?\d*$/.test(raw))) ||
        /^\d+$/.test(raw);
    if (isValidDraft) {
      setDraft(raw);
      draftRef.current = raw;
      if (raw === '') {
        onChange(undefined);
        return;
      }
      if (raw !== '-' && raw !== '.' && raw !== '-.') {
        const parsed = Number(raw);
        const cleanParsed = Object.is(parsed, -0) ? 0 : parsed;
        if (
          Number.isFinite(cleanParsed) &&
          (min === undefined || cleanParsed >= min) &&
          (max === undefined || cleanParsed <= max)
        ) {
          onChange(allowFloat ? cleanParsed : Math.trunc(cleanParsed));
        }
      }
    }
  };

  const handleBlur = () => {
    setFocused(false);
    focusedRef.current = false;
    const trimmed = draft.trim();
    if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
      onChange(undefined);
      setDraft('');
      draftRef.current = '';
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      const prevStr = formatVal(value);
      setDraft(prevStr);
      draftRef.current = prevStr;
      return;
    }
    const clamped = clampValue(parsed);
    onChange(clamped);
    const clampedStr = String(clamped);
    setDraft(clampedStr);
    draftRef.current = clampedStr;
  };

  return (
    <input
      type="text"
      inputMode={canBeNegative ? 'text' : allowFloat ? 'decimal' : 'numeric'}
      value={draft}
      disabled={disabled}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={() => {
        setFocused(true);
        focusedRef.current = true;
      }}
      onChange={handleChange}
      onBlur={handleBlur}
      className={className}
    />
  );
};
