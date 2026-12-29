import React, { useEffect, useRef, useState } from 'react';

interface CommaTokenInputProps {
  values: string[];
  onCommit: (next: string[]) => void;
  placeholder?: string;
  className?: string;
}

/**
 * Controlled-at-blur comma-separated list input so typing trailing commas/spaces
 * is not stripped mid-edit by immediate `.split(',').filter(Boolean)`.
 */
export const CommaTokenInput: React.FC<CommaTokenInputProps> = ({
  values,
  onCommit,
  placeholder,
  className,
}) => {
  const joined = values.join(', ');
  const [draft, setDraft] = useState(joined);
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(joined);
    }
  }, [joined]);

  const commitDraft = (raw: string) => {
    const parsed = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    onCommit(parsed);
    setDraft(parsed.join(', '));
  };

  return (
    <input
      type="text"
      value={draft}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => {
        focusedRef.current = false;
        commitDraft(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          commitDraft((e.target as HTMLInputElement).value);
          (e.target as HTMLInputElement).blur();
        }
      }}
      placeholder={placeholder}
      className={className}
    />
  );
};
