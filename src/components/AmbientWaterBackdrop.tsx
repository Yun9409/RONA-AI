import React from 'react';

/**
 * Generates a mathematically C1-continuous two-period wave path over x in [0, 2400]
 * (period P = 1200) so translating by -50% horizontally aligns start and end frames
 * down to the subpixel with constant linear velocity and zero loop seam.
 */
function buildSeamlessWavePath(
  baselineY: number,
  amplitude: number,
  bottomY: number,
  phaseFlip = false
): { fillPath: string; crestPath: string } {
  const a = phaseFlip ? -amplitude : amplitude;
  const s = a * 0.57;

  const buildPeriod = (x0: number): string =>
    [
      `C ${x0 + 110} ${(baselineY - s).toFixed(1)}, ${x0 + 190} ${(baselineY - a).toFixed(1)}, ${x0 + 300} ${(baselineY - a).toFixed(1)}`,
      `C ${x0 + 410} ${(baselineY - a).toFixed(1)}, ${x0 + 490} ${(baselineY - s).toFixed(1)}, ${x0 + 600} ${baselineY.toFixed(1)}`,
      `C ${x0 + 710} ${(baselineY + s).toFixed(1)}, ${x0 + 790} ${(baselineY + a).toFixed(1)}, ${x0 + 900} ${(baselineY + a).toFixed(1)}`,
      `C ${x0 + 1010} ${(baselineY + a).toFixed(1)}, ${x0 + 1090} ${(baselineY + s).toFixed(1)}, ${x0 + 1200} ${baselineY.toFixed(1)}`,
    ].join(' ');

  const crestPath = `M 0 ${baselineY.toFixed(1)} ${buildPeriod(0)} ${buildPeriod(1200)}`;
  const fillPath = `${crestPath} L 2400 ${bottomY} L 0 ${bottomY} Z`;
  return { fillPath, crestPath };
}

const WAVE_RIBBON_A = buildSeamlessWavePath(152, 46, 360, false);
const WAVE_RIBBON_B = buildSeamlessWavePath(168, 38, 360, true);
const WAVE_RIBBON_C = buildSeamlessWavePath(146, 32, 360, false);

/**
 * 60fps GPU-composited seamless ambient water-surface backdrop.
 * - Uses strictly compositor-only transform: translate3d/scale3d and opacity (no blur/box-shadow/background-position animations).
 * - Horizontal wave layers contain 2 identical periods at 200% width and scroll -50% linearly for zero seam.
 * - Caustic light swells pair orthogonal X/Y harmonic oscillators for smooth continuous elliptical drift.
 * - Respects prefers-reduced-motion, smoothMotionEnabled=false, and pauses during local SD generation.
 */
export const AmbientWaterBackdrop: React.FC = React.memo(() => {
  return (
    <div
      aria-hidden="true"
      data-testid="ambient-water-backdrop"
      className="kora-ambient-backdrop"
    >
      {/* Subtle Night-Sky Starfield Layer (visible in dark Arona/Plana modes) */}
      <div className="rona-stars-layer" />

      {/* Seamless Harmonic Caustic Light Pools (GPU translate3d only) */}
      <div className="kora-caustic-orbit kora-caustic-orbit-a">
        <div className="kora-caustic-swell kora-caustic-swell-a" />
      </div>
      <div className="kora-caustic-orbit kora-caustic-orbit-b">
        <div className="kora-caustic-swell kora-caustic-swell-b" />
      </div>

      {/* Seamless Periodic Water Wave Ribbons (2x identical period, linear -50% GPU loop) */}
      <div className="kora-water-band kora-water-band-top">
        <div className="kora-water-track kora-water-track-slow">
          <svg
            viewBox="0 0 2400 360"
            preserveAspectRatio="none"
            className="kora-water-svg"
          >
            <defs>
              <linearGradient id="rona-wave-grad-a" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--rona-wave-a)" stopOpacity="1" />
                <stop offset="72%" stopColor="var(--rona-wave-a)" stopOpacity="0.22" />
                <stop offset="100%" stopColor="var(--rona-wave-a)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={WAVE_RIBBON_A.fillPath} fill="url(#rona-wave-grad-a)" />
            <path
              d={WAVE_RIBBON_A.crestPath}
              fill="none"
              stroke="var(--rona-wave-crest)"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </div>
      </div>

      <div className="kora-water-band kora-water-band-mid">
        <div className="kora-water-track kora-water-track-mid">
          <svg
            viewBox="0 0 2400 360"
            preserveAspectRatio="none"
            className="kora-water-svg"
          >
            <defs>
              <linearGradient id="rona-wave-grad-b" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--rona-wave-b)" stopOpacity="1" />
                <stop offset="70%" stopColor="var(--rona-wave-b)" stopOpacity="0.24" />
                <stop offset="100%" stopColor="var(--rona-wave-b)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={WAVE_RIBBON_B.fillPath} fill="url(#rona-wave-grad-b)" />
            <path
              d={WAVE_RIBBON_B.crestPath}
              fill="none"
              stroke="var(--rona-wave-crest)"
              strokeWidth="1.6"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </div>
      </div>

      <div className="kora-water-band kora-water-band-low">
        <div className="kora-water-track kora-water-track-fast">
          <svg
            viewBox="0 0 2400 360"
            preserveAspectRatio="none"
            className="kora-water-svg"
          >
            <defs>
              <linearGradient id="rona-wave-grad-c" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--rona-wave-c)" stopOpacity="1" />
                <stop offset="76%" stopColor="var(--rona-wave-c)" stopOpacity="0.28" />
                <stop offset="100%" stopColor="var(--rona-wave-c)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={WAVE_RIBBON_C.fillPath} fill="url(#rona-wave-grad-c)" />
            <path
              d={WAVE_RIBBON_C.crestPath}
              fill="none"
              stroke="var(--rona-wave-crest)"
              strokeWidth="1.4"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </div>
      </div>
    </div>
  );
});

AmbientWaterBackdrop.displayName = 'AmbientWaterBackdrop';
