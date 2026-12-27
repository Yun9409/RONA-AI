import React from 'react';
import { Check, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useOverlayBackHandler } from '../../utils/backNavigation';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  icon?: React.ReactNode;
  disabled?: boolean;
}

interface SegmentedControlProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<SegmentedOption<T>>;
  layoutId: string;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  className?: string;
  fullWidth?: boolean;
  responsiveGridClass?: string;
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  layoutId,
  ariaLabel,
  size = 'md',
  className = '',
  fullWidth = false,
  responsiveGridClass,
}: SegmentedControlProps<T>) {
  const denseFullWidth = fullWidth && options.length >= 4 && !responsiveGridClass;
  const heightCls = responsiveGridClass
    ? 'min-h-[42px] text-xs px-1.5 md:px-2'
    : fullWidth
      ? size === 'sm'
        ? `h-8 ${denseFullWidth ? 'text-[12px] px-1 sm:px-2' : 'text-[12px] px-1.5 sm:px-2.5'}`
        : `h-9 ${denseFullWidth ? 'text-xs px-1 sm:px-2' : 'text-xs px-1.5 sm:px-2.5'}`
      : size === 'sm'
        ? 'h-8 text-[12px] px-2.5'
        : 'h-9 text-xs px-3';

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      style={
        fullWidth && !responsiveGridClass
          ? {
              gridTemplateColumns: `repeat(${Math.max(1, options.length)}, minmax(0, 1fr))`,
            }
          : undefined
      }
      className={`kora-segmented-track ${
        responsiveGridClass
          ? `grid w-full ${responsiveGridClass}`
          : fullWidth
            ? 'grid w-full overflow-hidden'
            : 'inline-flex overflow-x-auto no-scrollbar'
      } items-center gap-1 p-1 rounded-xl max-w-full ${className}`}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
            className={`relative z-0 ${heightCls} rounded-[8px] font-medium inline-flex items-center justify-center ${
              responsiveGridClass
                ? 'gap-1 md:gap-1.5'
                : denseFullWidth
                  ? 'gap-0.5 sm:gap-1.5'
                  : 'gap-1.5'
            } whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kora-accent)] disabled:opacity-45 ${
              fullWidth ? 'min-w-0 w-full' : 'shrink-0'
            } ${
              active
                ? 'text-[var(--kora-text)] font-semibold'
                : 'text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)]'
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="kora-segmented-thumb absolute inset-0 rounded-[8px] -z-10"
              />
            )}
            {opt.icon && (
              <span
                className={`shrink-0 items-center ${
                  responsiveGridClass
                    ? 'hidden lg:flex'
                    : denseFullWidth
                      ? 'hidden sm:flex'
                      : 'flex'
                }`}
              >
                {opt.icon}
              </span>
            )}
            <span className={fullWidth ? 'truncate' : undefined}>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span
                className={`${
                  responsiveGridClass
                    ? 'px-1 md:px-1.5 py-0.5 text-[12px]'
                    : denseFullWidth
                      ? 'px-1 py-0.5 text-[12px] sm:text-[12px]'
                      : 'px-1.5 py-0.5 text-[12px]'
                } rounded-md font-mono tabular-nums leading-none shrink-0 ${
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

interface TactileSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

export const TactileSwitch: React.FC<TactileSwitchProps> = ({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
  size = 'md',
  className = '',
}) => {
  const trackCls = size === 'sm' ? 'w-9 h-5' : 'w-11 h-6';
  const thumbCls = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const translateCls =
    size === 'sm'
      ? checked
        ? 'translate-x-[18px]'
        : 'translate-x-[2px]'
      : checked
        ? 'translate-x-[22px]'
        : 'translate-x-[3px]';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      data-checked={checked ? 'true' : 'false'}
      onClick={() => onChange(!checked)}
      className={`kora-toggle ${trackCls} shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kora-accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--kora-bg)] disabled:opacity-45 disabled:cursor-not-allowed ${className}`}
    >
      <span
        aria-hidden="true"
        className={`${thumbCls} rounded-full bg-white shadow-xs transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${translateCls}`}
      />
    </button>
  );
};

export interface BottomSheetOption<T extends string> {
  value: T;
  label: string;
  description?: string;
  meta?: string;
}

interface BottomSheetSelectProps<T extends string> {
  open: boolean;
  title: string;
  subtitle?: string;
  value: T;
  options: ReadonlyArray<BottomSheetOption<T>>;
  onSelect: (value: T) => void;
  onClose: () => void;
}

export function BottomSheetSelect<T extends string>({
  open,
  title,
  subtitle,
  value,
  options,
  onSelect,
  onClose,
}: BottomSheetSelectProps<T>) {
  useOverlayBackHandler(open, onClose);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="kora-sheet w-full sm:max-w-md max-h-[80dvh] flex flex-col rounded-t-[24px] sm:rounded-[24px] overflow-hidden"
          >
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
              <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-white/20" />
            </div>
            <div className="px-5 py-3.5 border-b border-[var(--kora-border)] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[var(--kora-text)] truncate">{title}</h3>
                {subtitle && (
                  <p className="text-xs text-[var(--kora-text-muted)] mt-0.5 truncate">
                    {subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="닫기"
                className="kora-btn-glass kora-press h-9 w-9 rounded-xl flex items-center justify-center text-[var(--kora-text-secondary)] shrink-0"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 pb-[max(1rem,var(--safe-bottom))] space-y-1">
              {options.map((opt) => {
                const selected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      onSelect(opt.value);
                      onClose();
                    }}
                    className={`w-full px-3.5 py-2.5 rounded-xl text-left flex items-center justify-between gap-3 transition-colors ${
                      selected
                        ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                        : 'text-[var(--kora-text)] hover:bg-[var(--kora-surface-2)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate">{opt.label}</p>
                      {opt.description && (
                        <p className="text-[12px] text-[var(--kora-text-muted)] truncate mt-0.5">
                          {opt.description}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {opt.meta && (
                        <span className="text-[12px] font-mono tabular-nums text-[var(--kora-text-muted)]">
                          {opt.meta}
                        </span>
                      )}
                      {selected && <Check className="w-4 h-4 shrink-0" strokeWidth={2} />}
                    </div>
                  </button>
                );
              })}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

interface MetricBadgeProps {
  children: React.ReactNode;
  tone?: 'neutral' | 'accent' | 'positive' | 'warning' | 'danger';
  className?: string;
}

export const MetricBadge: React.FC<MetricBadgeProps> = ({
  children,
  tone = 'neutral',
  className = '',
}) => {
  const toneCls =
    tone === 'accent'
      ? 'bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] border-[color-mix(in_srgb,var(--kora-accent)_24%,transparent)]'
      : tone === 'positive'
        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/20'
        : tone === 'warning'
          ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/20'
          : tone === 'danger'
            ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/20'
            : 'bg-[var(--kora-surface-2)] text-[var(--kora-text-secondary)] border-[var(--kora-border)]';

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[12px] font-medium font-mono tabular-nums leading-tight whitespace-nowrap ${toneCls} ${className}`}
    >
      {children}
    </span>
  );
};

interface SkeletonTileProps {
  lines?: number;
  className?: string;
}

export const SkeletonTile: React.FC<SkeletonTileProps> = ({ lines = 2, className = '' }) => (
  <div
    aria-hidden="true"
    className={`kora-surface rounded-[22px] p-4 space-y-3 ${className}`}
  >
    <div className="w-10 h-10 rounded-[12px] bg-[var(--kora-surface-2)]" />
    <div className="space-y-2">
      <div className="h-3.5 w-2/3 rounded-md bg-[var(--kora-surface-2)]" />
      {lines >= 2 && <div className="h-3 w-full rounded-md bg-[var(--kora-surface-2)] opacity-75" />}
      {lines >= 3 && <div className="h-3 w-4/5 rounded-md bg-[var(--kora-surface-2)] opacity-60" />}
    </div>
  </div>
);
