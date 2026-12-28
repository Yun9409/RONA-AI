import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface AnchoredPortalPopoverProps {
  open: boolean;
  anchorEl: HTMLElement | null;
  onClose: () => void;
  align?: 'start' | 'end';
  side?: 'bottom' | 'top';
  gap?: number;
  margin?: number;
  matchAnchorWidth?: boolean;
  closeOnScroll?: boolean;
  closeOnResize?: boolean;
  className?: string;
  role?: string;
  ariaLabel?: string;
  dataTestId?: string;
  zIndexClass?: string;
  children: React.ReactNode;
}

export const AnchoredPortalPopover: React.FC<AnchoredPortalPopoverProps> = ({
  open,
  anchorEl,
  onClose,
  align = 'end',
  side = 'bottom',
  gap = 6,
  margin = 8,
  matchAnchorWidth = false,
  closeOnScroll = true,
  closeOnResize = true,
  className = '',
  role,
  ariaLabel,
  dataTestId,
  zIndexClass = 'z-[160]',
  children,
}) => {
  const popRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [posStyle, setPosStyle] = useState<React.CSSProperties>({
    position: 'fixed',
    top: -9999,
    left: -9999,
    visibility: 'hidden',
  });

  useLayoutEffect(() => {
    if (!open || !anchorEl || typeof window === 'undefined') return;
    const popEl = popRef.current;
    if (!popEl) return;

    const place = () => {
      const aRect = anchorEl.getBoundingClientRect();
      const vv = window.visualViewport;
      const vpLeft = vv ? vv.offsetLeft : 0;
      const vpTop = vv ? vv.offsetTop : 0;
      const vpWidth = vv ? vv.width : window.innerWidth;
      const vpHeight = vv ? vv.height : window.innerHeight;
      const maxAvailWidth = Math.max(120, vpWidth - margin * 2);
      const maxAvailHeight = Math.max(80, vpHeight - margin * 2);

      if (matchAnchorWidth) {
        popEl.style.width = `${Math.round(Math.min(maxAvailWidth, Math.max(120, aRect.width)))}px`;
      }

      const pRect = popEl.getBoundingClientRect();
      const popWidth = Math.min(maxAvailWidth, Math.max(1, pRect.width));
      const popHeight = Math.min(maxAvailHeight, Math.max(1, pRect.height));

      const spaceBelow = vpTop + vpHeight - margin - (aRect.bottom + gap);
      const spaceAbove = aRect.top - gap - (vpTop + margin);

      let placedSide = side;
      if (side === 'bottom' && spaceBelow < popHeight && spaceAbove > spaceBelow) {
        placedSide = 'top';
      } else if (side === 'top' && spaceAbove < popHeight && spaceBelow > spaceAbove) {
        placedSide = 'bottom';
      }

      const rawTop = placedSide === 'top' ? aRect.top - gap - popHeight : aRect.bottom + gap;
      const clampedTop = Math.max(
        vpTop + margin,
        Math.min(rawTop, vpTop + vpHeight - margin - popHeight)
      );

      let rawLeft = align === 'end' ? aRect.right - popWidth : aRect.left;
      if (align === 'end' && rawLeft < vpLeft + margin && aRect.left + popWidth <= vpLeft + vpWidth - margin) {
        rawLeft = aRect.left;
      } else if (
        align === 'start' &&
        rawLeft + popWidth > vpLeft + vpWidth - margin &&
        aRect.right - popWidth >= vpLeft + margin
      ) {
        rawLeft = aRect.right - popWidth;
      }
      const clampedLeft = Math.max(
        vpLeft + margin,
        Math.min(rawLeft, vpLeft + vpWidth - margin - popWidth)
      );

      setPosStyle({
        position: 'fixed',
        top: Math.round(clampedTop),
        left: Math.round(clampedLeft),
        maxWidth: Math.round(maxAvailWidth),
        maxHeight: Math.round(maxAvailHeight),
        ...(matchAnchorWidth
          ? { width: Math.round(Math.min(maxAvailWidth, Math.max(120, aRect.width))) }
          : {}),
        visibility: 'visible',
      });
    };

    place();
    const raf = window.requestAnimationFrame(place);

    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (popEl.contains(target) || anchorEl.contains(target)) return;
      onCloseRef.current();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        onCloseRef.current();
      }
    };
    const onScroll = (ev: Event) => {
      const target = ev.target as Node | null;
      if (target && target !== document && target !== document.documentElement && popEl.contains(target)) {
        return;
      }
      onCloseRef.current();
    };
    const onResize = () => {
      onCloseRef.current();
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    if (closeOnScroll) {
      window.addEventListener('scroll', onScroll, true);
    }
    if (closeOnResize) {
      window.addEventListener('resize', onResize, { passive: true });
    }

    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      if (closeOnScroll) {
        window.removeEventListener('scroll', onScroll, true);
      }
      if (closeOnResize) {
        window.removeEventListener('resize', onResize);
      }
    };
  }, [open, anchorEl, align, side, gap, margin, matchAnchorWidth, closeOnScroll, closeOnResize]);

  if (!open || !anchorEl || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      ref={popRef}
      role={role}
      aria-label={ariaLabel}
      data-testid={dataTestId}
      style={posStyle}
      onClick={(e) => e.stopPropagation()}
      className={`${zIndexClass} ${className}`}
    >
      {children}
    </div>,
    document.body
  );
};
