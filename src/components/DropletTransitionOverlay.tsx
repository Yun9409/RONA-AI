import React from 'react';

export interface DropletLaunchEvent {
  id: number;
  x: number;
  y: number;
  radius: number;
  accent: string;
}

interface DropletTransitionOverlayProps {
  event: DropletLaunchEvent | null;
}

export const WAVEFRONT_REVEAL_MS = 360;
export const WAVEFRONT_EXIT_MS = 260;
export const WAVEFRONT_SAFETY_FALLBACK_MS = 650;
export const DROPLET_RIPPLE_CLEANUP_MS = 680;
/** GPU-friendly fixed base texture size (<= 512px) expanded exclusively via transform: scale3d() */
export const DROPLET_BASE_RING_PX = 512;

/**
 * Computes exact wavefront radius from touch coordinates (x, y) to the farthest viewport corner.
 */
export function computeWavefrontRadius(
  x: number,
  y: number,
  viewportWidth: number,
  viewportHeight: number
): number {
  const safeW = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1024;
  const safeH = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 768;
  const safeX = Number.isFinite(x) ? Math.min(safeW, Math.max(0, x)) : safeW / 2;
  const safeY = Number.isFinite(y) ? Math.min(safeH, Math.max(0, y)) : safeH / 2;
  return Math.ceil(Math.hypot(Math.max(safeX, safeW - safeX), Math.max(safeY, safeH - safeY)));
}

const GPU_RIPPLE_RINGS = [
  {
    id: 'crest',
    delay: '0ms',
    dur: '380ms',
    scaleMultiplier: 1.04,
    peak: 0.72,
    gradient: (accent: string) =>
      `radial-gradient(circle, transparent 88.5%, ${accent}2E 93%, rgba(255,255,255,0.68) 97%, ${accent}4C 99%, transparent 100%)`,
  },
  {
    id: 'mid',
    delay: '55ms',
    dur: '460ms',
    scaleMultiplier: 0.84,
    peak: 0.44,
    gradient: (accent: string) =>
      `radial-gradient(circle, transparent 84%, ${accent}22 90%, rgba(255,255,255,0.44) 95.5%, ${accent}30 98.2%, transparent 100%)`,
  },
  {
    id: 'trail',
    delay: '115ms',
    dur: '540ms',
    scaleMultiplier: 0.62,
    peak: 0.28,
    gradient: (accent: string) =>
      `radial-gradient(circle, transparent 80%, ${accent}18 88%, rgba(255,255,255,0.32) 94.5%, ${accent}24 98%, transparent 100%)`,
  },
] as const;

/**
 * 100% GPU-composited touch aurora-glass ripple overlay.
 * Uses fixed 512px base rings scaled exclusively via transform: scale3d() + opacity
 * to keep 120fps fluid without giant offscreen texture allocations.
 */
export const DropletTransitionOverlay: React.FC<DropletTransitionOverlayProps> = ({
  event,
}) => {
  if (!event) return null;

  const baseSize = DROPLET_BASE_RING_PX;
  const half = baseSize / 2;
  const baseTargetScale = Math.max(1, (event.radius * 2) / baseSize);

  return (
    <div
      key={event.id}
      aria-hidden="true"
      className="fixed inset-0 z-[70] pointer-events-none overflow-hidden contain-strict"
    >
      {/* Subtle luminous aurora glass veil bridging outgoing Home & incoming screen */}
      <div
        className="kora-transition-veil absolute inset-0"
        style={{
          background: `radial-gradient(circle ${Math.min(640, Math.round(event.radius * 0.68))}px at ${event.x}px ${event.y}px, ${event.accent}1E 0%, rgba(255,255,255,0.06) 46%, transparent 100%)`,
        }}
      />

      {/* Exact Finger Touch Anchor */}
      <div
        className="absolute"
        style={{
          transform: `translate3d(${event.x}px, ${event.y}px, 0)`,
        }}
      >
        {/* 1. Compact Touch Glow Bloom (192px fixed texture -> scale3d) */}
        <div className="kora-touch-shimmer-scale absolute -left-24 -top-24 w-48 h-48 rounded-full">
          <div
            className="kora-touch-shimmer-fade w-full h-full rounded-full"
            style={{
              background: `radial-gradient(circle, rgba(255,255,255,0.36) 0%, ${event.accent}2A 38%, transparent 74%)`,
            }}
          />
        </div>

        {/* 2. Three High-Definition Fixed 512px GPU Radial Rings scaled via scale3d(0.1 -> targetScale) */}
        {GPU_RIPPLE_RINGS.map((ring) => {
          const targetScale = Number((baseTargetScale * ring.scaleMultiplier).toFixed(3));
          return (
            <div
              key={ring.id}
              data-gpu-ring={ring.id}
              className="kora-ripple-ring-scale absolute rounded-full"
              style={
                {
                  left: -half,
                  top: -half,
                  width: baseSize,
                  height: baseSize,
                  '--ring-delay': ring.delay,
                  '--ring-dur': ring.dur,
                  '--ring-target-scale': targetScale,
                } as React.CSSProperties
              }
            >
              <div
                className="kora-ripple-ring-fade w-full h-full rounded-full"
                style={
                  {
                    '--ring-delay': ring.delay,
                    '--ring-dur': ring.dur,
                    '--ring-peak': ring.peak,
                    background: ring.gradient(event.accent),
                  } as React.CSSProperties
                }
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};
