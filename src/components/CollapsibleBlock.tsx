import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { triggerLightHaptic } from '../utils/haptics';

interface CollapsibleBlockProps {
  title: string;
  subtitle?: string;
  defaultOpen?: boolean;
  /** Optional controlled open state (overrides internal state when provided) */
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  compact?: boolean;
}

export const CollapsibleBlock: React.FC<CollapsibleBlockProps> = ({
  title,
  subtitle,
  defaultOpen = true,
  open,
  onOpenChange,
  headerRight,
  children,
  className = '',
  compact = false,
}) => {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isOpen = open !== undefined ? open : internalOpen;

  const toggle = () => {
    triggerLightHaptic(8);
    const next = !isOpen;
    if (open === undefined) {
      setInternalOpen(next);
    }
    onOpenChange?.(next);
  };

  return (
    <section
      className={`kora-surface ${compact ? 'rounded-2xl' : 'rounded-3xl'} ${
        isOpen ? 'overflow-visible' : 'overflow-hidden'
      } ${className}`}
    >
      <div
        className={`flex items-center justify-between gap-2.5 transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02] ${
          compact ? 'px-3.5 py-2.5 min-h-[48px]' : 'px-5 py-3.5 min-h-[56px]'
        }`}
      >
        <button
          type="button"
          onClick={toggle}
          aria-expanded={isOpen}
          className="flex-1 min-w-0 flex items-center justify-between gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kora-accent)] rounded-xl"
        >
          <div className="min-w-0">
            <h3
              className={`${
                compact ? 'text-xs' : 'text-sm'
              } font-semibold text-slate-900 dark:text-[#E3E3E3] truncate`}
            >
              {title}
            </h3>
            {subtitle && (
              <p
                className={`${
                  compact ? 'text-[12px]' : 'text-xs'
                } text-slate-500 dark:text-[#9AA0A6] leading-snug break-words mt-0.5`}
              >
                {subtitle}
              </p>
            )}
          </div>
          <ChevronDown
            className={`w-4 h-4 text-slate-500 dark:text-[#9AA0A6] shrink-0 transition-transform duration-200 ease-[var(--rona-ease-spring)] ${
              isOpen ? 'rotate-180 text-[var(--kora-accent-text)]' : ''
            }`}
          />
        </button>
        {headerRight && <div className="shrink-0">{headerRight}</div>}
      </div>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            key="content"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className={compact ? 'px-3.5 pb-3.5 pt-1' : 'px-5 pb-5 pt-1'}
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
};
