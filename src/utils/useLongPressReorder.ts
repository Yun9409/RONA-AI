import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

export function reorderList<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length
  ) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return (
    target.closest(
      'input, textarea, select, button, a, label, [role="switch"], [contenteditable="true"], [data-no-drag="true"]'
    ) !== null
  );
}

export interface UseLongPressReorderOptions {
  delayMs?: number;
  moveThresholdPx?: number;
}

export function useLongPressReorder<T>(
  items: T[],
  onReorder: (next: T[]) => void,
  options?: UseLongPressReorderOptions
) {
  const delayMs = options?.delayMs ?? 280;
  const moveThresholdPx = options?.moveThresholdPx ?? 8;

  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState<number>(0);

  const itemsRef = useRef<T[]>(items);
  itemsRef.current = items;

  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;

  const itemElsRef = useRef<Map<number, HTMLElement>>(new Map());
  const pendingTimerRef = useRef<number | null>(null);
  const isDraggingRef = useRef<boolean>(false);
  const overIndexRef = useRef<number | null>(null);
  const justDraggedUntilRef = useRef<number>(0);
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  const clearPendingTimer = useCallback(() => {
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
  }, []);

  const resetDragState = useCallback(() => {
    clearPendingTimer();
    if (cleanupListenersRef.current) {
      cleanupListenersRef.current();
      cleanupListenersRef.current = null;
    }
    isDraggingRef.current = false;
    overIndexRef.current = null;
    setDraggingIndex(null);
    setOverIndex(null);
    setDragOffsetY(0);
  }, [clearPendingTimer]);

  useEffect(() => {
    return () => {
      clearPendingTimer();
      if (cleanupListenersRef.current) {
        cleanupListenersRef.current();
        cleanupListenersRef.current = null;
      }
    };
  }, [clearPendingTimer]);

  const registerItemRef = useCallback((index: number, el: HTMLElement | null) => {
    if (el) {
      itemElsRef.current.set(index, el);
    } else {
      itemElsRef.current.delete(index);
    }
  }, []);

  const computeTargetIndex = useCallback((fromIndex: number, clientY: number): number => {
    const total = itemsRef.current.length;
    if (total < 2) return fromIndex;

    let target = fromIndex;
    for (let i = 0; i < fromIndex; i++) {
      const el = itemElsRef.current.get(i);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      const mid = (rect.top + rect.bottom) / 2;
      if (clientY < mid) {
        target = i;
        break;
      }
    }
    if (target === fromIndex) {
      for (let i = fromIndex + 1; i < total; i++) {
        const el = itemElsRef.current.get(i);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const mid = (rect.top + rect.bottom) / 2;
        if (clientY > mid) {
          target = i;
        }
      }
    }
    return target;
  }, []);

  const handlePointerDown = useCallback(
    (index: number, e: React.PointerEvent<HTMLElement>) => {
      if (itemsRef.current.length < 2) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (isInteractiveTarget(e.target)) return;

      resetDragState();

      const activePointerId = e.pointerId;
      const dragEl = e.currentTarget;
      const startX = e.clientX;
      const startY = e.clientY;
      const fromIndex = index;

      const onTouchMove = (ev: TouchEvent) => {
        if (isDraggingRef.current && ev.cancelable) {
          ev.preventDefault();
        }
      };

      const onPointerMove = (ev: PointerEvent) => {
        if (ev.pointerId !== activePointerId) return;
        if (!isDraggingRef.current) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > moveThresholdPx) {
            resetDragState();
          }
          return;
        }
        setDragOffsetY(ev.clientY - startY);
        const nextOver = computeTargetIndex(fromIndex, ev.clientY);
        if (overIndexRef.current !== nextOver) {
          overIndexRef.current = nextOver;
          setOverIndex(nextOver);
        }
      };

      const onPointerUp = (ev: PointerEvent) => {
        if (ev.pointerId !== activePointerId) return;
        const wasDragging = isDraggingRef.current;
        const finalTarget = overIndexRef.current;
        resetDragState();
        if (wasDragging) {
          justDraggedUntilRef.current = Date.now() + 250;
          if (finalTarget !== null && finalTarget !== fromIndex) {
            onReorderRef.current(reorderList(itemsRef.current, fromIndex, finalTarget));
          }
        }
      };

      const onPointerCancel = (ev: PointerEvent) => {
        if (ev.pointerId !== activePointerId) return;
        resetDragState();
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('touchmove', onTouchMove, { passive: false });

      cleanupListenersRef.current = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('touchmove', onTouchMove);
        try {
          if (dragEl.hasPointerCapture?.(activePointerId)) {
            dragEl.releasePointerCapture(activePointerId);
          }
        } catch {
          // Ignore pointer capture release errors
        }
      };

      pendingTimerRef.current = window.setTimeout(() => {
        pendingTimerRef.current = null;
        isDraggingRef.current = true;
        overIndexRef.current = fromIndex;
        try {
          dragEl.setPointerCapture?.(activePointerId);
        } catch {
          // Ignore pointer capture errors
        }
        setDraggingIndex(fromIndex);
        setOverIndex(fromIndex);
        setDragOffsetY(0);
        try {
          navigator.vibrate?.(15);
        } catch {
          // Ignore vibration permission/support errors
        }
      }, delayMs);
    },
    [computeTargetIndex, delayMs, moveThresholdPx, resetDragState]
  );

  const handleContextMenu = useCallback((e: React.MouseEvent<HTMLElement>) => {
    if (
      isDraggingRef.current ||
      pendingTimerRef.current !== null ||
      Date.now() < justDraggedUntilRef.current
    ) {
      e.preventDefault();
    }
  }, []);

  const handleClickCapture = useCallback((e: React.MouseEvent<HTMLElement>) => {
    if (isDraggingRef.current || Date.now() < justDraggedUntilRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  const getItemDragProps = useCallback(
    (index: number) => ({
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => handlePointerDown(index, e),
      onContextMenu: handleContextMenu,
      onClickCapture: handleClickCapture,
      style: draggingIndex === index ? ({ touchAction: 'none' } as React.CSSProperties) : undefined,
    }),
    [draggingIndex, handleClickCapture, handleContextMenu, handlePointerDown]
  );

  const getDropIndicatorPosition = useCallback(
    (index: number): 'top' | 'bottom' | null => {
      if (draggingIndex === null || overIndex === null || overIndex !== index) {
        return null;
      }
      if (overIndex < draggingIndex) return 'top';
      if (overIndex > draggingIndex) return 'bottom';
      return null;
    },
    [draggingIndex, overIndex]
  );

  return {
    draggingIndex,
    overIndex,
    dragOffsetY,
    registerItemRef,
    getItemDragProps,
    getDropIndicatorPosition,
  };
}
