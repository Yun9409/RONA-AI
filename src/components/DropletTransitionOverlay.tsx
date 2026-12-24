import React from 'react';

export interface DropletLaunchEvent {
  id: number;
  x: number;
  y: number;
  accent: string;
}

interface DropletTransitionOverlayProps {
  event: DropletLaunchEvent | null;
}

export const DROPLET_RIPPLE_CLEANUP_MS = 960;

const RIPPLE_RINGS = [
  { delay: '0ms', dur: '640ms', end: 4.2, peak: 0.62 },
  { delay: '85ms', dur: '660ms', end: 3.35, peak: 0.44 },
  { delay: '170ms', dur: '680ms', end: 2.55, peak: 0.28 },
] as const;

/**
 * Home-only silky touch-triggered liquid ripple overlay.
 * Separates single-curve GPU scale expansion from opacity envelope so every ring
 * decelerates monotonically with zero mid-keyframe velocity kink or early cutoff.
 */
export const DropletTransitionOverlay: React.FC<DropletTransitionOverlayProps> = ({
  event,
}) => {
  if (!event) return null;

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
          background: `radial-gradient(circle 660px at ${event.x}px ${event.y}px, ${event.accent}22 0%, rgba(255,255,255,0.06) 48%, transparent 100%)`,
        }}
      />

      {/* Exact Finger Touch Anchor */}
      <div
        className="absolute"
        style={{
          transform: `translate3d(${event.x}px, ${event.y}px, 0)`,
        }}
      >
        {/* 1. Soft Water-Surface Touch Glow Bloom (separated scale + opacity tracks) */}
        <div className="kora-touch-shimmer-scale absolute -left-24 -top-24 w-48 h-48 rounded-full">
          <div
            className="kora-touch-shimmer-fade w-full h-full rounded-full"
            style={{
              background: `radial-gradient(circle, rgba(255,255,255,0.34) 0%, ${event.accent}28 38%, transparent 74%)`,
            }}
          />
        </div>

        {/* 2. Three Feathered Concentric Liquid Ripples (0ms start, GPU-composited) */}
        {RIPPLE_RINGS.map((ring, idx) => (
          <div
            key={idx}
            className="kora-ripple-ring-scale absolute -left-[140px] -top-[140px] w-[280px] h-[280px] rounded-full"
            style={
              {
                '--ring-delay': ring.delay,
                '--ring-dur': ring.dur,
                '--ring-end': ring.end,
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
                  background: `radial-gradient(circle, transparent 48%, ${event.accent}18 57%, rgba(255,255,255,0.44) 63.5%, ${event.accent}2C 67.5%, transparent 76%)`,
                } as React.CSSProperties
              }
            />
          </div>
        ))}
      </div>
    </div>
  );
};
