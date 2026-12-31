import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { prefersReducedMotion, triggerLightHaptic } from '../utils/haptics';

/* =========================================================================
 * 1. MarqueeText — Auto ping-pong horizontal marquee only when overflowing
 * ========================================================================= */
export interface MarqueeTextProps {
  text?: string;
  children?: React.ReactNode;
  className?: string;
  innerClassName?: string;
  /** Scroll speed in pixels per second (default: 28 px/s) */
  speedPxPerSec?: number;
}

export const MarqueeText: React.FC<MarqueeTextProps> = ({
  text,
  children,
  className = '',
  innerClassName = '',
  speedPxPerSec = 28,
}) => {
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const contentRef = useRef<HTMLSpanElement | null>(null);
  const [overflowPx, setOverflowPx] = useState(0);

  const measure = useCallback(() => {
    const container = containerRef.current;
    const content = contentRef.current;
    if (!container || !content) return;
    if (prefersReducedMotion()) {
      setOverflowPx(0);
      return;
    }
    const diff = Math.ceil(content.scrollWidth - container.clientWidth);
    setOverflowPx(diff > 2 ? diff : 0);
  }, []);

  useLayoutEffect(() => {
    measure();
  }, [measure, text, children]);

  useEffect(() => {
    const container = containerRef.current;
    const content = contentRef.current;
    if (!container || !content || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(container);
    ro.observe(content);
    return () => ro.disconnect();
  }, [measure]);

  const active = overflowPx > 0;
  const durationSec = active ? Math.max(3.6, Math.min(18, (overflowPx / Math.max(12, speedPxPerSec)) * 2 + 2.2)) : 0;

  return (
    <span
      ref={containerRef}
      data-marquee-active={active ? 'true' : 'false'}
      className={`rona-marquee-container inline-block align-bottom overflow-hidden whitespace-nowrap max-w-full ${
        active ? 'rona-marquee-fade' : ''
      } ${className}`}
    >
      <span
        ref={contentRef}
        className={`rona-marquee-track inline-block whitespace-nowrap ${innerClassName}`}
        style={
          active
            ? ({
                '--rona-marquee-dist': `${overflowPx + 8}px`,
                '--rona-marquee-dur': `${durationSec.toFixed(2)}s`,
              } as React.CSSProperties)
            : undefined
        }
      >
        {children ?? text}
      </span>
    </span>
  );
};

/* =========================================================================
 * 2. CountUpNumber — rAF eased numeric interpolation with tabular-nums
 * ========================================================================= */
export interface CountUpNumberProps {
  value: number;
  decimals?: number;
  durationMs?: number;
  prefix?: string;
  suffix?: string;
  format?: (val: number) => string;
  className?: string;
}

export const CountUpNumber: React.FC<CountUpNumberProps> = ({
  value,
  decimals = 0,
  durationMs = 380,
  prefix = '',
  suffix = '',
  format,
  className = '',
}) => {
  const safeTarget = Number.isFinite(value) ? value : 0;
  const [displayValue, setDisplayValue] = useState<number>(safeTarget);
  const currentValueRef = useRef<number>(safeTarget);

  useEffect(() => {
    const from = currentValueRef.current;
    const to = safeTarget;
    if (Math.abs(to - from) < 1e-6) {
      currentValueRef.current = to;
      setDisplayValue(to);
      return;
    }
    if (
      prefersReducedMotion() ||
      typeof requestAnimationFrame !== 'function' ||
      durationMs <= 0
    ) {
      currentValueRef.current = to;
      setDisplayValue(to);
      return;
    }

    let rafId = 0;
    const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tick = (now: number) => {
      const elapsed = Math.max(0, now - startTime);
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = from + (to - from) * eased;
      currentValueRef.current = next;
      setDisplayValue(next);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        currentValueRef.current = to;
        setDisplayValue(to);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [safeTarget, durationMs]);

  const formatted = format
    ? format(displayValue)
    : decimals > 0
      ? displayValue.toFixed(decimals)
      : Math.round(displayValue).toLocaleString();

  return (
    <span className={`tabular-nums ${className}`}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
};

/* =========================================================================
 * 3. TypewriterText — Crisp status phrase reveal with reduced-motion bypass
 * ========================================================================= */
export interface TypewriterTextProps {
  text: string;
  speedMs?: number;
  className?: string;
}

export const TypewriterText: React.FC<TypewriterTextProps> = ({
  text,
  speedMs = 18,
  className = '',
}) => {
  const safeText = text || '';
  const [visibleLen, setVisibleLen] = useState<number>(() =>
    prefersReducedMotion() ? safeText.length : safeText.length
  );
  const prevTextRef = useRef<string>(safeText);

  useEffect(() => {
    if (prevTextRef.current === safeText) return;
    prevTextRef.current = safeText;
    if (!safeText || prefersReducedMotion() || typeof window === 'undefined') {
      setVisibleLen(safeText.length);
      return;
    }

    const total = safeText.length;
    const stepSize = total > 42 ? 2 : 1;
    let idx = Math.min(total, stepSize);
    setVisibleLen(idx);

    const timer = window.setInterval(() => {
      idx = Math.min(total, idx + stepSize);
      setVisibleLen(idx);
      if (idx >= total) {
        window.clearInterval(timer);
      }
    }, Math.max(10, speedMs));

    return () => window.clearInterval(timer);
  }, [safeText, speedMs]);

  return (
    <span className={className} aria-label={safeText}>
      {safeText.slice(0, visibleLen)}
    </span>
  );
};

/* =========================================================================
 * 4. SlidingSegmentedTrack — Spring-eased GPU transform pill segmented tabs
 * ========================================================================= */
export interface SlidingSegmentOption<T extends string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  count?: number;
  disabled?: boolean;
  testId?: string;
}

export interface SlidingSegmentedTrackProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<SlidingSegmentOption<T>>;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  className?: string;
  buttonClassName?: string;
  testId?: string;
  haptic?: boolean;
}

export function SlidingSegmentedTrack<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  size = 'md',
  fullWidth = true,
  className = '',
  buttonClassName = '',
  testId,
  haptic = true,
}: SlidingSegmentedTrackProps<T>) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [pill, setPill] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const activeIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  );

  const measurePill = useCallback(() => {
    const activeBtn = btnRefs.current[activeIndex];
    if (!activeBtn) return;
    setPill({
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
      ready: activeBtn.offsetWidth > 0,
    });
  }, [activeIndex]);

  useLayoutEffect(() => {
    measurePill();
  }, [measurePill, options.length, value]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measurePill());
    ro.observe(track);
    return () => ro.disconnect();
  }, [measurePill]);

  const heightCls = size === 'sm' ? 'min-h-[36px] text-[12px] px-2' : 'min-h-[42px] text-xs px-2.5';

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={ariaLabel}
      data-testid={testId}
      style={
        fullWidth
          ? { gridTemplateColumns: `repeat(${Math.max(1, options.length)}, minmax(0, 1fr))` }
          : undefined
      }
      className={`kora-segmented-track relative ${
        fullWidth ? 'grid w-full overflow-hidden' : 'inline-flex overflow-x-auto no-scrollbar'
      } items-center gap-1 p-1 rounded-xl max-w-full ${className}`}
    >
      {pill.ready && (
        <span
          aria-hidden="true"
          data-spring="true"
          className="kora-segmented-thumb rona-sliding-pill pointer-events-none absolute top-1 bottom-1 left-0 rounded-[8px]"
          style={{
            width: `${pill.width}px`,
            transform: `translate3d(${pill.left}px, 0, 0)`,
          }}
        />
      )}
      {options.map((opt, idx) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            data-testid={opt.testId}
            aria-selected={active}
            disabled={opt.disabled}
            onClick={() => {
              if (opt.disabled || opt.value === value) return;
              if (haptic) triggerLightHaptic(9);
              onChange(opt.value);
            }}
            className={`relative z-10 ${heightCls} rounded-[8px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kora-accent)] disabled:opacity-45 ${
              fullWidth ? 'min-w-0 w-full' : 'shrink-0'
            } ${
              active
                ? `${!pill.ready ? 'kora-segmented-thumb ' : ''}text-[var(--kora-text)] font-semibold`
                : 'text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
            } ${buttonClassName}`}
          >
            {opt.icon && <span className="shrink-0 flex items-center">{opt.icon}</span>}
            <span className={fullWidth ? 'truncate' : undefined}>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span
                className={`px-1.5 py-0.5 text-[12px] rounded-md font-mono tabular-nums leading-none shrink-0 ${
                  active
                    ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                    : 'bg-black/[0.06] dark:bg-white/[0.07] text-[var(--kora-text-muted)]'
                }`}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* =========================================================================
 * 5. BlurUpImage — Skeleton shimmer + 350ms blur(8px) scale(1.02) reveal
 *    with module-level decoded URL cache so revisited avatars/images never re-blur
 * ========================================================================= */
const MAX_DECODED_IMAGE_CACHE = 600;
export const decodedImageUrls = new Set<string>();

export function isImageUrlDecoded(src?: string | null): boolean {
  const key = typeof src === 'string' ? src.trim() : '';
  return Boolean(key && decodedImageUrls.has(key));
}

export function markImageUrlDecoded(src?: string | null): void {
  const key = typeof src === 'string' ? src.trim() : '';
  if (!key || decodedImageUrls.has(key)) return;
  if (decodedImageUrls.size >= MAX_DECODED_IMAGE_CACHE) {
    const oldest = decodedImageUrls.values().next().value;
    if (typeof oldest === 'string') decodedImageUrls.delete(oldest);
  }
  decodedImageUrls.add(key);
}

export interface BlurUpImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  containerClassName?: string;
  fallback?: React.ReactNode;
}

export const BlurUpImage: React.FC<BlurUpImageProps> = ({
  src,
  alt = '',
  className = '',
  containerClassName = '',
  fallback,
  onLoad,
  onError,
  ...rest
}) => {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [loaded, setLoaded] = useState<boolean>(() => isImageUrlDecoded(src));
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    setErrored(false);
    if (isImageUrlDecoded(src)) {
      setLoaded(true);
      return;
    }
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      markImageUrlDecoded(src);
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [src]);

  if (!src || errored) {
    return fallback ? <>{fallback}</> : null;
  }

  const isLoaded = loaded || isImageUrlDecoded(src);

  return (
    <span className={`relative block overflow-hidden ${containerClassName}`}>
      {!isLoaded && (
        <span
          aria-hidden="true"
          className="kora-skeleton absolute inset-0 block pointer-events-none"
        />
      )}
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        onLoad={(e) => {
          markImageUrlDecoded(src);
          setLoaded(true);
          onLoad?.(e);
        }}
        onError={(e) => {
          if (typeof src === 'string' && src.trim()) {
            decodedImageUrls.delete(src.trim());
          }
          setErrored(true);
          onError?.(e);
        }}
        className={`rona-blur-up-img ${isLoaded ? 'rona-blur-up-img-loaded' : ''} ${className}`}
        {...rest}
      />
    </span>
  );
};

/* =========================================================================
 * 6. AnimatedCheckmark — 0.3s SVG stroke draw + 1x emerald glow pulse
 * ========================================================================= */
export interface AnimatedCheckmarkProps {
  size?: number;
  className?: string;
}

export const AnimatedCheckmark: React.FC<AnimatedCheckmarkProps> = ({
  size = 16,
  className = '',
}) => (
  <span
    aria-hidden="true"
    className={`rona-checkmark-ring inline-flex items-center justify-center rounded-full shrink-0 ${className}`}
    style={{ width: size, height: size }}
  >
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <circle
        cx="10"
        cy="10"
        r="8.5"
        stroke="currentColor"
        strokeWidth="1.6"
        className="text-emerald-500/35"
      />
      <path
        d="M6.2 10.3L8.8 12.9L14 7.4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="rona-checkmark-path text-emerald-500 dark:text-emerald-400"
      />
    </svg>
  </span>
);

/* =========================================================================
 * 7. Structural Skeleton Helpers built on .kora-skeleton
 * ========================================================================= */
export const SkeletonPill: React.FC<{ className?: string; label?: string }> = ({
  className = 'h-4 w-14',
  label = '불러오는 중',
}) => (
  <span
    role="status"
    aria-label={label}
    className={`kora-skeleton inline-block rounded-full align-middle ${className}`}
  />
);

export const SkeletonRowList: React.FC<{ rows?: number; className?: string }> = ({
  rows = 3,
  className = '',
}) => (
  <div role="status" aria-label="목록 불러오는 중" className={`space-y-2 ${className}`}>
    {Array.from({ length: rows }).map((_, i) => (
      <div
        key={i}
        className="kora-glass-tile rounded-xl p-3 flex items-center justify-between gap-3"
      >
        <div className="flex-1 min-w-0 space-y-2">
          <div className="kora-skeleton h-3.5 rounded-md w-3/4" />
          <div className="kora-skeleton h-3 rounded-md w-1/2 opacity-80" />
        </div>
        <div className="kora-skeleton h-8 w-16 rounded-lg shrink-0" />
      </div>
    ))}
  </div>
);

export const SkeletonThumbnailGrid: React.FC<{ count?: number; className?: string }> = ({
  count = 8,
  className = '',
}) => (
  <div
    role="status"
    aria-label="이미지 목록 불러오는 중"
    className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 sm:gap-3 ${className}`}
  >
    {Array.from({ length: count }).map((_, i) => (
      <div
        key={i}
        className="kora-skeleton aspect-square w-full rounded-[16px]"
      />
    ))}
  </div>
);
