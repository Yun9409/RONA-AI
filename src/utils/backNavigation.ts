import { useEffect, useRef } from 'react';

type CloseCallback = () => void;
type AsyncBackHandler = () => Promise<boolean>;

interface BackEntry {
  id: symbol;
  onClose: CloseCallback;
}

interface MiniAppBackEntry {
  id: symbol;
  handler: AsyncBackHandler;
}

const overlayStack: BackEntry[] = [];
const miniAppBackStack: MiniAppBackEntry[] = [];

export function pushOverlayBackHandler(onClose: CloseCallback): () => void {
  const id = Symbol('kora-overlay');
  overlayStack.push({ id, onClose });
  return () => {
    const idx = overlayStack.findIndex((item) => item.id === id);
    if (idx !== -1) {
      overlayStack.splice(idx, 1);
    }
  };
}

export function consumeTopOverlayBackHandler(): boolean {
  if (overlayStack.length === 0) return false;
  const top = overlayStack.pop();
  if (!top) return false;
  top.onClose();
  return true;
}

/**
 * Registers an open modal, drawer, lightbox, or inline editor on the LIFO Android Back stack.
 * When the user presses Android Back (or Escape), the topmost open overlay closes first.
 */
export function useOverlayBackHandler(isOpen: boolean, onClose: CloseCallback): void {
  const latestCloseRef = useRef<CloseCallback>(onClose);
  latestCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const remove = pushOverlayBackHandler(() => {
      latestCloseRef.current();
    });
    return remove;
  }, [isOpen]);
}

export function registerMiniAppBackHandler(handler: AsyncBackHandler): () => void {
  const id = Symbol('kora-miniapp-back');
  miniAppBackStack.push({ id, handler });
  return () => {
    const idx = miniAppBackStack.findIndex((item) => item.id === id);
    if (idx !== -1) {
      miniAppBackStack.splice(idx, 1);
    }
  };
}

export function hasActiveMiniAppBackHandler(): boolean {
  return miniAppBackStack.length > 0;
}

export async function dispatchActiveMiniAppBackHandler(): Promise<boolean> {
  if (miniAppBackStack.length === 0) return false;
  const top = miniAppBackStack[miniAppBackStack.length - 1];
  if (!top) return false;
  try {
    return Boolean(await top.handler());
  } catch {
    return false;
  }
}

export function useMiniAppBackHandler(isActive: boolean, handler: AsyncBackHandler): void {
  const latestRef = useRef<AsyncBackHandler>(handler);
  latestRef.current = handler;

  useEffect(() => {
    if (!isActive) return;
    return registerMiniAppBackHandler(() => latestRef.current());
  }, [isActive]);
}
