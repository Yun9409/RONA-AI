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

export const WAVEFRONT_REVEAL_MS = 440;
export const WAVEFRONT_EXIT_MS = 220;
export const DROPLET_RIPPLE_CLEANUP_MS = 720;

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

const TRAILING_RINGS = [
  { delay: '70ms', dur: '520ms', scaleRatio: 0.78, peak: 0.42 },
  { delay: '145ms', dur: '560ms', scaleRatio: 0.56, peak: 0.26 },
] as const;

/**
 * Touch-triggered wavefront liquid ripple overlay synchronized 1:1 with the incoming
 * `.kora-layer-app` circular clip-path wavefront reveal (440ms cubic-bezier(0.22, 1, 0.36, 1)).
 */
export const DropletTransitionOverlay: React.FC<DropletTransitionOverlayProps> = ({
  event,
}) => {
  if (!event) return null;

  const diameter = Math.max(280, Math.round(event.radius * 2));
  const half = Math.round(diameter / 2);

  return (
    <div
      key={event.id}
      aria-hidden="true"
      className="fixed inset-0 z-[70] pointer-events-none overflow-hidden contain-strict"
    >
      {/* Subtle luminous water-veil bridging outgoing Home & incoming screen */}
      <div
        className="kora-transition-veil absolute inset-0"
        style={{
          background: `radial-gradient(circle ${Math.round(event.radius * 0.72)}px at ${event.x}px ${event.y}px, ${event.accent}20 0%, rgba(255,255,255,0.06) 46%, transparent 100%)`,
        }}
      />

      {/* Exact Finger Touch Anchor */}
      <div
        className="absolute"
        style={{
          transform: `translate3d(${event.x}px, ${event.y}px, 0)`,
        }}
      >
        {/* 1. Soft Water-Surface Touch Glow Bloom */}
        <div className="kora-touch-shimmer-scale absolute -left-24 -top-24 w-48 h-48 rounded-full">
          <div
            className="kora-touch-shimmer-fade w-full h-full rounded-full"
            style={{
              background: `radial-gradient(circle, rgba(255,255,255,0.34) 0%, ${event.accent}28 38%, transparent 74%)`,
            }}
          />
        </div>

        {/* 2. Leading Wavefront Crest Ring — synced 1:1 with clip-path circle(0 -> R) in 440ms */}
        <div
          className="kora-wavefront-lead-scale absolute rounded-full"
          style={
            {
              left: -half,
              top: -half,
              width: diameter,
              height: diameter,
            } as React.CSSProperties
          }
        >
          <div
            className="kora-wavefront-lead-fade w-full h-full rounded-full"
            style={{
              background: `radial-gradient(circle, transparent 92.5%, ${event.accent}26 95.5%, rgba(255,255,255,0.62) 98.2%, ${event.accent}44 99.4%, transparent 100%)`,
            }}
          />
        </div>

        {/* 3. Two Feathered Trailing Concentric Liquid Ripples */}
        {TRAILING_RINGS.map((ring, idx) => (
          <div
            key={idx}
            className="kora-ripple-ring-scale absolute rounded-full"
            style={
              {
                left: -half,
                top: -half,
                width: diameter,
                height: diameter,
                '--ring-delay': ring.delay,
                '--ring-dur': ring.dur,
                '--ring-end': ring.scaleRatio,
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
                  background: `radial-gradient(circle, transparent 86%, ${event.accent}1A 91%, rgba(255,255,255,0.40) 95.5%, ${event.accent}28 98%, transparent 100%)`,
                } as React.CSSProperties
              }
            />
          </div>
        ))}
      </div>
    </div>
  );
};
