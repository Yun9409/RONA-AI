import React from 'react';
import type { CartridgeIconKey } from '../types/cartridge';

export type WorkspaceBrandVariant = 'risu' | 'lana';
export type WorkspaceBrandIconSize =
  | 'featured'
  | 'tile'
  | 'vault'
  | 'nav'
  | 'launcher4'
  | 'launcher5'
  | 'mini';

interface WorkspaceBrandIconProps {
  src: string;
  variant: WorkspaceBrandVariant;
  size?: WorkspaceBrandIconSize;
  alt?: string;
  className?: string;
}

const BRAND_ICON_SIZE: Record<WorkspaceBrandIconSize, string> = {
  launcher4: 'w-14 h-14',
  launcher5: 'w-12 h-12',
  featured: 'w-11 h-11 sm:w-12 sm:h-12',
  tile: 'w-10 h-10 sm:w-11 sm:h-11',
  vault: 'w-10 h-10',
  nav: 'w-9 h-9',
  mini: 'w-full h-full aspect-square max-w-full max-h-full',
};

const RISU_ACCENT = '#4285F4';

const RisuConeSymbol: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.85}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden={true}
  >
    <path d="M12 3.8 4.4 16.5c0 2 3.4 3.5 7.6 3.5s7.6-1.5 7.6-3.5L12 3.8Z" />
    <path d="M12 3.8 15 19.6" />
  </svg>
);

/**
 * Transparent brand icon container aligned with the Arona/Plana ribbon icon spec:
 * - Lana: renders the transparent pink-squircle ribbon PNG 1:1 with zero outer box/padding.
 * - RisuAI: renders a matching colored squircle outline + transparent interior + centered cone symbol.
 */
export const WorkspaceBrandIcon: React.FC<WorkspaceBrandIconProps> = ({
  src,
  variant,
  size = 'featured',
  alt = '',
  className = '',
}) => {
  if (variant === 'risu') {
    const layout = OUTLINE_ICON_LAYOUT[size];
    return (
      <span
        data-workspace-brand="risu"
        data-brand-size={size}
        aria-label={alt || undefined}
        className={`${layout.frame} inline-flex items-center justify-center shrink-0 box-border bg-transparent ${className}`.trim()}
        style={{
          background: `linear-gradient(145deg, color-mix(in srgb, ${RISU_ACCENT} 14%, transparent), color-mix(in srgb, ${RISU_ACCENT} 4%, transparent))`,
          border: `${layout.borderWidth} solid ${RISU_ACCENT}`,
          color: RISU_ACCENT,
          boxSizing: 'border-box',
        }}
      >
        <RisuConeSymbol className={layout.glyph} />
      </span>
    );
  }

  return (
    <span
      data-workspace-brand={variant}
      data-brand-size={size}
      className={`${BRAND_ICON_SIZE[size]} inline-flex items-center justify-center shrink-0 box-border bg-transparent ${className}`.trim()}
      style={{ backgroundColor: 'transparent' }}
    >
      <img
        src={src}
        alt={alt}
        draggable={false}
        decoding="async"
        className="w-full h-full object-contain select-none"
      />
    </span>
  );
};

export interface WorkspaceOutlineIconProps {
  accent: string;
  size?: WorkspaceBrandIconSize;
  icon?: CartridgeIconKey;
  customImageSrc?: string;
  iconClassName?: string;
  className?: string;
  children?: React.ReactNode;
}

const OUTLINE_ICON_LAYOUT: Record<
  WorkspaceBrandIconSize,
  {
    frame: string;
    borderWidth: string;
    glyph: string;
  }
> = {
  launcher4: {
    frame: 'w-14 h-14 rounded-[14px]',
    borderWidth: '2.25px',
    glyph: 'w-6 h-6',
  },
  launcher5: {
    frame: 'w-12 h-12 rounded-[12px]',
    borderWidth: '2px',
    glyph: 'w-5 h-5',
  },
  featured: {
    frame: 'w-11 h-11 sm:w-12 sm:h-12 rounded-[11px] sm:rounded-[12px]',
    borderWidth: '2px',
    glyph: 'w-5 h-5',
  },
  tile: {
    frame: 'w-10 h-10 sm:w-11 sm:h-11 rounded-[10px] sm:rounded-[11px]',
    borderWidth: '2px',
    glyph: 'w-5 h-5',
  },
  vault: {
    frame: 'w-10 h-10 rounded-[10px]',
    borderWidth: '2px',
    glyph: 'w-5 h-5',
  },
  nav: {
    frame: 'w-9 h-9 rounded-[9px]',
    borderWidth: '1.75px',
    glyph: 'w-4 h-4',
  },
  mini: {
    frame: 'w-full h-full aspect-square max-w-full max-h-full rounded-[5px]',
    borderWidth: '1.25px',
    glyph: 'w-3 h-3',
  },
};

/**
 * Shared outline frame matching the Lana icon proportions:
 * transparent background, rounded square accent border, and centered symbol.
 * Custom user images render directly on a transparent background without a border.
 */
export const WorkspaceOutlineIcon: React.FC<WorkspaceOutlineIconProps> = ({
  accent,
  size = 'tile',
  icon,
  customImageSrc,
  iconClassName,
  className = '',
  children,
}) => {
  const layout = OUTLINE_ICON_LAYOUT[size];

  if (customImageSrc) {
    return (
      <span
        data-workspace-outline={size}
        data-outline-custom-image="true"
        className={`${layout.frame} inline-flex items-center justify-center shrink-0 box-border bg-transparent overflow-hidden ${className}`.trim()}
        style={{ backgroundColor: 'transparent', boxSizing: 'border-box' }}
      >
        <img
          src={customImageSrc}
          alt=""
          draggable={false}
          decoding="async"
          className="w-full h-full object-contain select-none"
        />
      </span>
    );
  }

  return (
    <span
      data-workspace-outline={size}
      className={`${layout.frame} inline-flex items-center justify-center shrink-0 box-border bg-transparent ${className}`.trim()}
      style={{
        background: `linear-gradient(145deg, color-mix(in srgb, ${accent} 14%, transparent), color-mix(in srgb, ${accent} 4%, transparent))`,
        border: `${layout.borderWidth} solid ${accent}`,
        color: accent,
        boxSizing: 'border-box',
      }}
    >
      {children ?? (icon ? <CartridgeIcon icon={icon} className={iconClassName ?? layout.glyph} /> : null)}
    </span>
  );
};

interface CartridgeIconProps {
  icon: CartridgeIconKey;
  className?: string;
}

/**
 * Linear vector symbols rendered on transparent outline frames.
 */
export const CartridgeIcon: React.FC<CartridgeIconProps> = ({
  icon,
  className = 'w-5 h-5',
}) => {
  const shared = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.85,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className,
    'aria-hidden': true as const,
  };

  switch (icon) {
    case 'layers':
      return (
        <svg {...shared}>
          <rect x="4" y="8" width="13" height="12" rx="3" fill="currentColor" fillOpacity="0.14" />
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
      return (
        <svg {...shared}>
          <rect x="6" y="6" width="12" height="12" rx="3" fill="currentColor" fillOpacity="0.14" />
          <path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />
          <path
            d="M12 8.4l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9Z"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      );

    case 'hub':
      return (
        <svg {...shared}>
          <path d="M6.8 17.5H5.9a3.4 3.4 0 0 1-.4-6.77A5.2 5.2 0 0 1 15.6 9.3a3.9 3.9 0 0 1 1.9 7.3h-.5" />
          <path d="M12 11.2v7.6M9.2 16l2.8 2.8 2.8-2.8" />
        </svg>
      );

    case 'sliders':
      return (
        <svg {...shared}>
          <path d="M4 7.5h10M18 7.5h2M4 12h3M11 12h9M4 16.5h9M17 16.5h3" />
          <circle cx="16" cy="7.5" r="2" />
          <circle cx="9" cy="12" r="2" />
          <circle cx="15" cy="16.5" r="2" />
        </svg>
      );

    case 'bot':
      return (
        <svg {...shared}>
          <path d="M12 3.2v2.6" />
          <circle cx="12" cy="2.8" r="1.1" fill="currentColor" stroke="none" />
          <rect x="4.5" y="6.5" width="15" height="12" rx="4" fill="currentColor" fillOpacity="0.14" />
          <circle cx="9.2" cy="12" r="1.25" fill="currentColor" stroke="none" />
          <circle cx="14.8" cy="12" r="1.25" fill="currentColor" stroke="none" />
          <path d="M9.5 15.6h5" />
          <path d="M2.5 11.5v2M21.5 11.5v2" />
        </svg>
      );

    case 'sparkles':
      return (
        <svg {...shared}>
          <path d="M11 3.2L13.1 8.9 18.8 11 13.1 13.1 11 18.8 8.9 13.1 3.2 11 8.9 8.9Z" />
          <path
            d="M18.5 15.2l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8Z"
            fill="currentColor"
            stroke="none"
          />
          <circle cx="18.2" cy="5.5" r="1.35" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'globe':
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="7.5" />
          <path d="M4.8 12h14.4" />
          <ellipse cx="12" cy="12" rx="3.5" ry="7.5" />
          <path d="M3.2 15.5c2.2 1.8 12.4-2.8 17.6-7" />
          <circle cx="18.6" cy="7.2" r="1.5" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'image':
      return (
        <svg {...shared}>
          <rect x="3.5" y="5" width="15" height="13.5" rx="3" fill="currentColor" fillOpacity="0.14" />
          <path d="M7.5 18.5h10a3 3 0 0 0 3-3V8.5" />
          <path d="M4 15.5l4.2-4.2a1.2 1.2 0 0 1 1.7 0l2.6 2.6 2-2a1.2 1.2 0 0 1 1.7 0l2.3 2.4" />
          <circle cx="13.8" cy="9.2" r="1.45" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'book':
      return (
        <svg {...shared}>
          <path d="M3.5 6.5a2.5 2.5 0 0 1 2.5-2.5h4.2c1 0 1.8.8 1.8 1.8V19c-.7-.8-1.7-1.2-2.8-1.2H5A1.5 1.5 0 0 1 3.5 16.3Z" />
          <path d="M20.5 6.5A2.5 2.5 0 0 0 18 4h-4.2c-1 0-1.8.8-1.8 1.8V19c.7-.8 1.7-1.2 2.8-1.2H19a1.5 1.5 0 0 0 1.5-1.5Z" />
          <path
            d="M12 2.2l.45 1.15 1.15.45-1.15.45L12 5.4l-.45-1.15L10.4 3.8l1.15-.45Z"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      );

    case 'users':
      return (
        <svg {...shared}>
          <circle cx="9.2" cy="8.2" r="2.7" />
          <path d="M4.2 18.2c.5-2.7 2.4-4.2 5-4.2s4.5 1.5 5 4.2" />
          <circle cx="16.4" cy="9.2" r="2.2" />
          <path d="M15.8 14.3c2 .3 3.4 1.6 3.9 3.7" />
          <circle cx="13.1" cy="4.4" r="1.15" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'constellation':
      return (
        <svg {...shared}>
          <path d="M4.8 17.2 10.2 9.4 16 13.8 19.6 5.8" />
          <path d="M10.2 9.4 14 4.8" />
          <circle cx="4.8" cy="17.2" r="1.9" fill="currentColor" stroke="none" />
          <circle cx="10.2" cy="9.4" r="2.1" fill="currentColor" stroke="none" />
          <circle cx="16" cy="13.8" r="1.75" fill="currentColor" stroke="none" />
          <circle cx="19.6" cy="5.8" r="2" fill="currentColor" stroke="none" />
          <circle cx="14" cy="4.8" r="1.35" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'gamepad':
      return (
        <svg {...shared}>
          <path d="M6.8 8.2h10.4a4.2 4.2 0 0 1 4.1 5.1l-.9 3.6a2.3 2.3 0 0 1-3.9 1.1l-2.1-2.1H9.6L7.5 18a2.3 2.3 0 0 1-3.9-1.1l-.9-3.6A4.2 4.2 0 0 1 6.8 8.2Z" fill="currentColor" fillOpacity="0.14" />
          <path d="M7.5 12h3M9 10.5v3" />
          <circle cx="15.8" cy="11.2" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="17.6" cy="13" r="1.1" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'languages':
      return (
        <svg {...shared}>
          <rect x="3" y="3.5" width="8.5" height="8.5" rx="2.2" />
          <path d="M5.4 7.7h3.7M7.25 6v1.7c0 1.2-.65 2-1.65 2.6" />
          <rect x="12.5" y="12" width="8.5" height="8.5" rx="2.2" />
          <path d="M15.1 18.2l1.65-4.1 1.65 4.1M15.7 16.9h2.1" />
          <path d="M14.8 4.8c2.2.4 3.7 1.9 4.1 4.1" />
        </svg>
      );

    case 'film':
      return (
        <svg {...shared}>
          <rect x="3.2" y="4.8" width="17.6" height="14.4" rx="3" fill="currentColor" fillOpacity="0.14" />
          <path d="M10.2 9.4l5.2 2.6-5.2 2.6V9.4Z" fill="currentColor" stroke="none" />
          <path d="M7 5.2v13.6M17 5.2v13.6" />
        </svg>
      );

    case 'mic':
      return (
        <svg {...shared}>
          <rect x="9" y="3.5" width="6" height="10" rx="3" fill="currentColor" fillOpacity="0.16" />
          <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
          <path d="M12 18v2.8M9 20.8h6" />
        </svg>
      );

    case 'message':
      return (
        <svg {...shared}>
          <path d="M4.5 6.5A2.8 2.8 0 0 1 7.3 3.7h9.4a2.8 2.8 0 0 1 2.8 2.8v6.8a2.8 2.8 0 0 1-2.8 2.8H10l-4.2 3.4a.6.6 0 0 1-1-.47V6.5Z" />
          <circle cx="9.2" cy="10" r="1.15" fill="currentColor" stroke="none" />
          <circle cx="12" cy="10" r="1.15" fill="currentColor" stroke="none" />
          <circle cx="14.8" cy="10" r="1.15" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'wand':
      return (
        <svg {...shared}>
          <path d="M4.5 19.5l11-11a1.4 1.4 0 0 1 2 2l-11 11a1.4 1.4 0 0 1-2-2Z" />
          <path
            d="M14 4.2l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6Z"
            fill="currentColor"
            stroke="none"
          />
          <path
            d="M18.8 11.2l.5 1.2 1.2.5-1.2.5-.5 1.2-.5-1.2-1.2-.5 1.2-.5Z"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      );

    case 'palette':
      return (
        <svg {...shared}>
          <path d="M12 3.5a8.5 8.5 0 1 0 0 17h1.4a2.2 2.2 0 0 0 2.2-2.2c0-.56-.22-1.08-.6-1.46a2.1 2.1 0 0 1 1.48-3.58h1.52A2.5 2.5 0 0 0 20.5 10.76 7.5 7.5 0 0 0 12 3.5Z" fill="currentColor" fillOpacity="0.14" />
          <circle cx="8.2" cy="10.2" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="11.4" cy="7.6" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="15.2" cy="8.8" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="7.8" cy="14" r="1.1" fill="currentColor" stroke="none" />
        </svg>
      );

    case 'terminal':
      return (
        <svg {...shared}>
          <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
          <path d="M7.5 10l3 2.5-3 2.5M12.5 15h4" />
        </svg>
      );

    case 'box':
    default:
      return (
        <svg {...shared}>
          <path d="M12 3.2L19.5 7.4v9.2L12 20.8l-7.5-4.2V7.4L12 3.2Z" />
          <path d="M4.5 7.4L12 11.6l7.5-4.2M12 11.6v9.2" />
        </svg>
      );
  }
};
