import React from 'react';
import type { CartridgeIconKey } from '../types/cartridge';

export type WorkspaceBrandVariant = 'risu' | 'lana';
export type WorkspaceBrandIconSize = 'featured' | 'tile' | 'vault' | 'nav';

interface WorkspaceBrandIconProps {
  src: string;
  variant: WorkspaceBrandVariant;
  size?: WorkspaceBrandIconSize;
  alt?: string;
}

const BRAND_ICON_LAYOUT: Record<
  WorkspaceBrandIconSize,
  {
    outer: string;
    lanaPad: string;
    risuPad: string;
    risuInnerRadius: string;
  }
> = {
  // Featured cards (rounded-[22px], p-4): 44px mobile / 48px desktop with concentric 14px radius
  featured: {
    outer: 'w-11 h-11 sm:w-12 sm:h-12 rounded-[14px]',
    lanaPad: 'p-[3px]',
    risuPad: 'p-[4px]',
    risuInnerRadius: 'rounded-[10px]',
  },
  // Standard workspace grid tiles (rounded-[22px], p-3.5 sm:p-4): 40px mobile / 44px desktop
  tile: {
    outer: 'w-10 h-10 sm:w-11 sm:h-11 rounded-[12px] sm:rounded-[14px]',
    lanaPad: 'p-[2.5px] sm:p-[3px]',
    risuPad: 'p-[3.5px] sm:p-[4px]',
    risuInnerRadius: 'rounded-[8.5px] sm:rounded-[10px]',
  },
  // CartridgeVaultModal shelf items: 40px with 12px radius
  vault: {
    outer: 'w-10 h-10 rounded-[12px]',
    lanaPad: 'p-[2.5px]',
    risuPad: 'p-[3.5px]',
    risuInnerRadius: 'rounded-[8.5px]',
  },
  // AppShellNav drawer items: 36px with 10px radius
  nav: {
    outer: 'w-9 h-9 rounded-[10px]',
    lanaPad: 'p-[2px]',
    risuPad: 'p-[3px]',
    risuInnerRadius: 'rounded-[7px]',
  },
};

/**
 * Unified concentric medallion for dedicated raster brand icons (RisuAI & Lana).
 * - Identical outer geometry, 1px hairline border, and clean elevation shadow.
 * - Lana uses unclipped object-contain with balanced inner breathing room so its
 *   built-in pink rounded border is never sliced or double-curved.
 * - RisuAI uses a concentric inner inset to balance optical visual weight against
 *   Lana while preserving crisp 512x512 downsampling.
 */
export const WorkspaceBrandIcon: React.FC<WorkspaceBrandIconProps> = ({
  src,
  variant,
  size = 'featured',
  alt = '',
}) => {
  const layout = BRAND_ICON_LAYOUT[size];
  const isLana = variant === 'lana';

  return (
    <span
      data-workspace-brand={variant}
      data-brand-size={size}
      className={`${layout.outer} ${
        isLana ? layout.lanaPad : layout.risuPad
      } inline-flex items-center justify-center shrink-0 box-border bg-white/95 dark:bg-[#1C212E]/92 border border-slate-900/[0.09] dark:border-white/[0.14] shadow-[0_2px_8px_-2px_rgba(15,23,42,0.12),0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-[0_4px_12px_-3px_rgba(0,0,0,0.46),inset_0_1px_0_rgba(255,255,255,0.08)]`}
    >
      {isLana ? (
        <img
          src={src}
          alt={alt}
          draggable={false}
          decoding="async"
          className="w-full h-full object-contain select-none"
        />
      ) : (
        <span
          className={`w-full h-full ${layout.risuInnerRadius} overflow-hidden flex items-center justify-center`}
        >
          <img
            src={src}
            alt={alt}
            draggable={false}
            decoding="async"
            className="w-full h-full object-contain select-none"
          />
        </span>
      )}
    </span>
  );
};

interface CartridgeIconProps {
  icon: CartridgeIconKey;
  className?: string;
}

/**
 * Dual-tone optical vector glyphs crafted for translucent liquid-glass medallions.
 */
export const CartridgeIcon: React.FC<CartridgeIconProps> = ({
  icon,
  className = 'w-5 h-5',
}) => {
  const shared = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className,
    'aria-hidden': true as const,
  };

  switch (icon) {
    case 'layers':
      // RisuAI: Layered holographic dialogue cards with luminous AI spark
      return (
        <svg {...shared}>
          <rect x="4" y="8" width="13" height="12" rx="3" fill="currentColor" fillOpacity="0.16" />
          <path d="M8 8V6a2.5 2.5 0 0 1 2.5-2.5H17A2.5 2.5 0 0 1 19.5 6v8.5A2.5 2.5 0 0 1 17 17h-2" />
          <path d="M8 12.5h5M8 15.5h3.5" />
          <path
            d="M17.8 2.4l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6Z"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      );

    case 'cpu':
      // AI Core: Precision NPU core die with radiant Gemini Nano star
      return (
        <svg {...shared}>
          <rect x="6" y="6" width="12" height="12" rx="3" fill="currentColor" fillOpacity="0.18" />
          <path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />
          <path
            d="M12 8.4l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9Z"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      );

    case 'hub':
      // Model Hub: Cloud vault & downward model stream arrow
      return (
        <svg {...shared}>
          <path
            d="M6.8 17.5H5.9a3.4 3.4 0 0 1-.4-6.77A5.2 5.2 0 0 1 15.6 9.3a3.9 3.9 0 0 1 1.9 7.3h-.5"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <path d="M12 11.2v7.6M9.2 16l2.8 2.8 2.8-2.8" />
        </svg>
      );

    case 'sliders':
      // Presets: Precision tuning sliders
      return (
        <svg {...shared}>
          <rect x="3.5" y="4.5" width="17" height="15" rx="4" fill="currentColor" fillOpacity="0.16" stroke="none" />
          <path d="M4 7.5h10M18 7.5h2M4 12h4M12 12h8M4 16.5h12M20 16.5h0" />
          <circle cx="16" cy="7.5" r="2" fill="currentColor" fillOpacity="0.22" />
          <circle cx="10" cy="12" r="2" fill="currentColor" fillOpacity="0.22" />
          <circle cx="18" cy="16.5" r="2" fill="currentColor" fillOpacity="0.22" />
        </svg>
      );

    case 'bot':
      // Custom Agents & Skills Hub: Modular agent emblem with neural nodes
      return (
        <svg {...shared}>
          <path d="M12 3.2v2.6" />
          <circle cx="12" cy="2.8" r="1.1" fill="currentColor" stroke="none" />
          <rect x="4.5" y="6.5" width="15" height="12" rx="4" fill="currentColor" fillOpacity="0.18" />
          <circle cx="9.2" cy="12" r="1.25" fill="currentColor" stroke="none" />
          <circle cx="14.8" cy="12" r="1.25" fill="currentColor" stroke="none" />
          <path d="M9.5 15.6h5" />
          <path d="M2.5 11.5v2M21.5 11.5v2" />
        </svg>
      );

    case 'sparkles':
      // SD Studio: Crystalline image-generation prism radiating starlight
      return (
        <svg {...shared}>
          <path
            d="M11 3.2L13.1 8.9 18.8 11 13.1 13.1 11 18.8 8.9 13.1 3.2 11 8.9 8.9Z"
            fill="currentColor"
            fillOpacity="0.22"
          />
          <path
            d="M18.5 15.2l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8Z"
            fill="currentColor"
            stroke="none"
          />
          <circle cx="18.2" cy="5.5" r="1.35" fill="currentColor" stroke="none" opacity="0.85" />
        </svg>
      );

    case 'globe':
      // WebUI Browser: Orbital network sphere with satellite ring
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="7.5" fill="currentColor" fillOpacity="0.14" />
          <path d="M4.8 12h14.4" opacity="0.7" />
          <ellipse cx="12" cy="12" rx="3.5" ry="7.5" />
          <path d="M3.2 15.5c2.2 1.8 12.4-2.8 17.6-7" opacity="0.9" />
          <circle cx="18.6" cy="7.2" r="1.5" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'image':
      // Unified Gallery: Layered rounded gallery frame with horizon & sun orb
      return (
        <svg {...shared}>
          <rect x="3.5" y="5" width="15" height="13.5" rx="3" fill="currentColor" fillOpacity="0.16" />
          <path d="M7.5 18.5h10a3 3 0 0 0 3-3V8.5" opacity="0.75" />
          <path d="M4 15.5l4.2-4.2a1.2 1.2 0 0 1 1.7 0l2.6 2.6 2-2a1.2 1.2 0 0 1 1.7 0l2.3 2.4" />
          <circle cx="13.8" cy="9.2" r="1.45" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'book':
      // Character Workshop: Illuminated open codex with spark over spine
      return (
        <svg {...shared}>
          <path
            d="M3.5 6.5a2.5 2.5 0 0 1 2.5-2.5h4.2c1 0 1.8.8 1.8 1.8V19c-.7-.8-1.7-1.2-2.8-1.2H5A1.5 1.5 0 0 1 3.5 16.3Z"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <path
            d="M20.5 6.5A2.5 2.5 0 0 0 18 4h-4.2c-1 0-1.8.8-1.8 1.8V19c.7-.8 1.7-1.2 2.8-1.2H19a1.5 1.5 0 0 0 1.5-1.5Z"
            fill="currentColor"
            fillOpacity="0.12"
          />
          <path d="M12 2.2l.45 1.15 1.15.45-1.15.45L12 5.4l-.45-1.15L10.4 3.8l1.15-.45Z" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'users':
      // Group Chat: Dual glass dialogue silhouettes with active nexus arc
      return (
        <svg {...shared}>
          <circle cx="9.2" cy="8.2" r="2.7" fill="currentColor" fillOpacity="0.22" />
          <path
            d="M4.2 18.2c.5-2.7 2.4-4.2 5-4.2s4.5 1.5 5 4.2"
            fill="currentColor"
            fillOpacity="0.16"
          />
          <circle cx="16.4" cy="9.2" r="2.2" fill="currentColor" fillOpacity="0.14" />
          <path d="M15.8 14.3c2 .3 3.4 1.6 3.9 3.7" />
          <circle cx="13.1" cy="4.4" r="1.15" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'constellation':
      // LTM Constellation: Glowing star nodes connected along memory lines
      return (
        <svg {...shared}>
          <path d="M4.8 17.2 10.2 9.4 16 13.8 19.6 5.8" />
          <path d="M10.2 9.4 14 4.8" opacity="0.6" />
          <circle cx="10.2" cy="9.4" r="3.6" fill="currentColor" fillOpacity="0.18" stroke="none" />
          <circle cx="4.8" cy="17.2" r="1.9" fill="currentColor" stroke="none" />
          <circle cx="10.2" cy="9.4" r="2.1" fill="currentColor" stroke="none" />
          <circle cx="16" cy="13.8" r="1.75" fill="currentColor" stroke="none" />
          <circle cx="19.6" cy="5.8" r="2" fill="currentColor" stroke="none" />
          <circle cx="14" cy="4.8" r="1.3" fill="currentColor" stroke="none" opacity="0.85" />
        </svg>
      );

    case 'gamepad':
      // Game Player: Sculpted retro-modern arcade controller with lit action buttons
      return (
        <svg {...shared}>
          <path
            d="M6.8 8.2h10.4a4.2 4.2 0 0 1 4.1 5.1l-.9 3.6a2.3 2.3 0 0 1-3.9 1.1l-2.1-2.1H9.6L7.5 18a2.3 2.3 0 0 1-3.9-1.1l-.9-3.6A4.2 4.2 0 0 1 6.8 8.2Z"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <path d="M7.5 12h3M9 10.5v3" />
          <circle cx="15.8" cy="11.2" r="1.05" fill="currentColor" stroke="none" />
          <circle cx="17.6" cy="13" r="1.05" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'languages':
      // Locale Emulator: Dual character plates bridged by restoration arc
      return (
        <svg {...shared}>
          <rect x="3.5" y="4.5" width="9" height="9" rx="2.4" fill="currentColor" fillOpacity="0.18" />
          <path d="M6.2 9h3.6M8 7.2V9c0 1.3-.7 2.2-1.8 2.8" />
          <rect x="11.5" y="10.5" width="9" height="9" rx="2.4" fill="currentColor" fillOpacity="0.12" />
          <path d="M14.3 17l1.7-4.4L17.7 17M14.9 15.6h2.2" />
          <path d="M15.5 4.8c2 .4 3.4 1.8 3.7 3.7" opacity="0.8" />
        </svg>
      );

    case 'film':
      // Media Player: Cinema frame with sculpted play prism and sprocket accents
      return (
        <svg {...shared}>
          <rect x="3.2" y="4.8" width="17.6" height="14.4" rx="3" fill="currentColor" fillOpacity="0.18" />
          <path d="M10.2 9.4l5.2 2.6-5.2 2.6V9.4Z" fill="currentColor" stroke="none" />
          <path d="M7 5.2v13.6M17 5.2v13.6" opacity="0.55" />
        </svg>
      );

    case 'message':
      // Lite Chat: Sculpted glass bubble with 3 glowing reply nodes
      return (
        <svg {...shared}>
          <path
            d="M4.5 6.5A2.8 2.8 0 0 1 7.3 3.7h9.4a2.8 2.8 0 0 1 2.8 2.8v6.8a2.8 2.8 0 0 1-2.8 2.8H10l-4.2 3.4a.6.6 0 0 1-1-.47V6.5Z"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <circle cx="9.2" cy="10" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="12" cy="10" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="14.8" cy="10" r="1.1" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'wand':
      return (
        <svg {...shared}>
          <path
            d="M4.5 19.5l11-11a1.4 1.4 0 0 1 2 2l-11 11a1.4 1.4 0 0 1-2-2Z"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <path d="M14 4.2l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6Z" fill="currentColor" stroke="none" />
          <path d="M18.8 11.2l.5 1.2 1.2.5-1.2.5-.5 1.2-.5-1.2-1.2-.5 1.2-.5Z" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'terminal':
      return (
        <svg {...shared}>
          <rect x="3.5" y="4.5" width="17" height="15" rx="3" fill="currentColor" fillOpacity="0.16" />
          <path d="M7.5 10l3 2.5-3 2.5M12.5 15h4" />
        </svg>
      );

    case 'box':
    default:
      return (
        <svg {...shared}>
          <path
            d="M12 3.2L19.5 7.4v9.2L12 20.8l-7.5-4.2V7.4L12 3.2Z"
            fill="currentColor"
            fillOpacity="0.16"
          />
          <path d="M4.5 7.4L12 11.6l7.5-4.2M12 11.6v9.2" />
        </svg>
      );
  }
};
