import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface ViewportSelectOption {
  value: string;
  label: string;
  subLabel?: string;
}

interface FloatingPositionOptions {
  align?: 'start' | 'end';
  gap?: number;
  margin?: number;
  matchTriggerWidth?: boolean;
  minWidth?: number;
  maxWidth?: number;
  maxHeight?: number;
  flipThreshold?: number;
  resolveAnchor?: (el: HTMLElement | null) => HTMLElement | null;
}

export interface ComputedFloatingStyle {
  style: React.CSSProperties;
  placedAbove: boolean;
  maxHeight: number;
}

export function useViewportFloatingPosition(
  anchorRef: React.RefObject<HTMLElement | null>,
  open: boolean,
  options: FloatingPositionOptions = {}
): ComputedFloatingStyle {
  const {
    align = 'start',
    gap = 6,
    margin = 8,
    matchTriggerWidth = true,
    minWidth = 140,
    maxWidth = 440,
    maxHeight = 280,
    flipThreshold = 170,
    resolveAnchor,
  } = options;

  const [computed, setComputed] = useState<ComputedFloatingStyle>(() => ({
    style: { position: 'fixed', top: -9999, left: -9999, opacity: 0 },
    placedAbove: false,
    maxHeight,
  }));

  const updatePosition = useCallback(() => {
    if (!open || typeof window === 'undefined') return;
    const rawEl = anchorRef.current;
    const anchorEl = resolveAnchor ? resolveAnchor(rawEl) : rawEl;
    if (!anchorEl) return;

    const rect = anchorEl.getBoundingClientRect();
    const vv = window.visualViewport;
    const vpLeft = vv ? vv.offsetLeft : 0;
    const vpTop = vv ? vv.offsetTop : 0;
    const vpWidth = vv ? vv.width : window.innerWidth;
    const vpHeight = vv ? vv.height : window.innerHeight;

    const availScreenWidth = Math.max(120, vpWidth - margin * 2);
    const effectiveMinWidth = Math.min(minWidth, availScreenWidth);
    const effectiveMaxWidth = Math.min(maxWidth, availScreenWidth);

    const popupWidth = matchTriggerWidth
      ? Math.min(availScreenWidth, Math.max(effectiveMinWidth, rect.width))
      : Math.min(effectiveMaxWidth, Math.max(effectiveMinWidth, rect.width));

    const desiredLeft = align === 'end' ? rect.right - popupWidth : rect.left;
    const clampedLeft = Math.max(
      vpLeft + margin,
      Math.min(desiredLeft, vpLeft + vpWidth - margin - popupWidth)
    );

    const spaceBelow = vpTop + vpHeight - margin - (rect.bottom + gap);
    const spaceAbove = rect.top - gap - (vpTop + margin);
    const placeAbove = spaceBelow < Math.min(flipThreshold, maxHeight) && spaceAbove > spaceBelow;

    const usableVertical = Math.max(108, Math.min(maxHeight, placeAbove ? spaceAbove : spaceBelow));

    const style: React.CSSProperties = placeAbove
      ? {
          position: 'fixed',
          left: Math.round(clampedLeft),
          top: Math.round(Math.min(vpTop + vpHeight - margin, rect.top - gap)),
          width: Math.round(popupWidth),
          maxHeight: Math.round(usableVertical),
          transform: 'translateY(-100%)',
          opacity: 1,
        }
      : {
          position: 'fixed',
          left: Math.round(clampedLeft),
          top: Math.round(Math.max(vpTop + margin, rect.bottom + gap)),
          width: Math.round(popupWidth),
          maxHeight: Math.round(usableVertical),
          opacity: 1,
        };

    setComputed({
      style,
      placedAbove: placeAbove,
      maxHeight: Math.round(usableVertical),
    });
  }, [
    align,
    anchorRef,
    flipThreshold,
    gap,
    margin,
    matchTriggerWidth,
    maxHeight,
    maxWidth,
    minWidth,
    open,
    resolveAnchor,
  ]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const handleUpdate = () => updatePosition();
    window.addEventListener('resize', handleUpdate, { passive: true });
    window.addEventListener('scroll', handleUpdate, { capture: true, passive: true });
    const vv = window.visualViewport;
    vv?.addEventListener('resize', handleUpdate, { passive: true });
    vv?.addEventListener('scroll', handleUpdate, { passive: true });
    return () => {
      window.removeEventListener('resize', handleUpdate);
      window.removeEventListener('scroll', handleUpdate, true);
      vv?.removeEventListener('resize', handleUpdate);
      vv?.removeEventListener('scroll', handleUpdate);
    };
  }, [open, updatePosition]);

  return computed;
}

interface ViewportSelectProps {
  value: string;
  options: ViewportSelectOption[];
  onChange: (value: string) => void;
  align?: 'start' | 'end';
  matchTriggerWidth?: boolean;
  minMenuWidth?: number;
  maxMenuWidth?: number;
  maxMenuHeight?: number;
  disabled?: boolean;
  ariaLabel?: string;
  title?: string;
  className?: string;
  menuClassName?: string;
  onInteract?: () => void;
}

export const ViewportSelect: React.FC<ViewportSelectProps> = ({
  value,
  options,
  onChange,
  align = 'start',
  matchTriggerWidth = true,
  minMenuWidth = 160,
  maxMenuWidth = 360,
  maxMenuHeight = 260,
  disabled = false,
  ariaLabel,
  title,
  className = '',
  menuClassName = '',
  onInteract,
}) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || options[0],
    [options, value]
  );

  const { style } = useViewportFloatingPosition(triggerRef, open, {
    align,
    matchTriggerWidth,
    minWidth: minMenuWidth,
    maxWidth: maxMenuWidth,
    maxHeight: maxMenuHeight,
  });

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        title={title}
        aria-label={ariaLabel || title}
        aria-haspopup="listbox"
        aria-expanded={open}
        onMouseDown={(e) => {
          if (onInteract) {
            e.preventDefault();
            onInteract();
          }
        }}
        onClick={() => {
          onInteract?.();
          if (!disabled) setOpen((prev) => !prev);
        }}
        className={`inline-flex items-center justify-between gap-1.5 text-left ${className}`}
      >
        <span className="truncate">{selectedOption?.label ?? value}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 opacity-70 transition-transform duration-200 ease-[var(--rona-ease-spring)] ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={style}
            onMouseDown={(e) => {
              if (onInteract) {
                e.preventDefault();
                onInteract();
              }
            }}
            className={`rona-dropdown-pop z-[150] overflow-y-auto overscroll-contain rounded-xl border border-zinc-700/90 bg-zinc-900/98 p-1 shadow-2xl shadow-black/70 backdrop-blur-md ${menuClassName}`}
          >
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onInteract?.();
                  }}
                  onClick={() => {
                    onInteract?.();
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                    active
                      ? 'bg-violet-600/25 text-violet-100 font-medium'
                      : 'text-zinc-200 hover:bg-zinc-800/90'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{opt.label}</div>
                    {opt.subLabel && (
                      <div className="truncate text-[12px] text-zinc-400">{opt.subLabel}</div>
                    )}
                  </div>
                  {active && <Check className="w-3.5 h-3.5 shrink-0 text-violet-300" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
};

interface ViewportComboInputProps {
  value: string;
  onChange: (value: string) => void;
  suggestions: string[];
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}

export const ViewportComboInput: React.FC<ViewportComboInputProps> = ({
  value,
  onChange,
  suggestions,
  placeholder,
  className = '',
  ariaLabel,
  disabled = false,
  onKeyDown,
}) => {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const filtered = useMemo(() => {
    const uniq = Array.from(new Set(suggestions.map((s) => s.trim()).filter(Boolean)));
    const q = value.trim().toLowerCase();
    if (!q) return uniq.slice(0, 40);
    const matches = uniq.filter((item) => item.toLowerCase().includes(q));
    return (matches.length > 0 ? matches : uniq).slice(0, 40);
  }, [suggestions, value]);

  const showMenu = open && !disabled && filtered.length > 0;

  const { style } = useViewportFloatingPosition(inputRef, showMenu, {
    align: 'start',
    matchTriggerWidth: true,
    minWidth: 180,
    maxWidth: 520,
    maxHeight: 220,
  });

  useEffect(() => {
    if (!showMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (inputRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [showMenu]);

  return (
    <>
      <input
        ref={inputRef}
        type="text"
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onBlur={() => {
          window.setTimeout(() => {
            if (
              document.activeElement !== inputRef.current &&
              !menuRef.current?.contains(document.activeElement)
            ) {
              setOpen(false);
            }
          }, 120);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && showMenu) {
            e.stopPropagation();
            setOpen(false);
            return;
          }
          onKeyDown?.(e);
        }}
        className={className}
      />

      {showMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={style}
            className="rona-dropdown-pop z-[145] overflow-y-auto overscroll-contain rounded-xl border border-zinc-700/90 bg-zinc-900/98 p-1 shadow-2xl shadow-black/70 backdrop-blur-md"
          >
            {filtered.map((item) => (
              <button
                key={item}
                type="button"
                role="option"
                aria-selected={item === value}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(item);
                  setOpen(false);
                }}
                className={`w-full truncate rounded-lg px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                  item === value
                    ? 'bg-violet-600/25 text-violet-100 font-medium'
                    : 'text-zinc-200 hover:bg-zinc-800/90'
                }`}
              >
                {item}
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  );
};
