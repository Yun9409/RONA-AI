import React, { useEffect, useRef, useState } from 'react';
import type { CharacterAvatarPosition } from '../types/studio';
import type { EmotionMotionVariant } from '../utils/emotionEngine';

export function normalizeAvatarPosition(
  pos?: CharacterAvatarPosition | null
): { x: number; y: number; scale: number } {
  const clamp = (v: number, min: number, max: number) =>
    Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
  return {
    x: typeof pos?.x === 'number' ? clamp(pos.x, 0, 100) : 50,
    y: typeof pos?.y === 'number' ? clamp(pos.y, 0, 100) : 50,
    scale: typeof pos?.scale === 'number' ? clamp(pos.scale, 1, 2.5) : 1,
  };
}

export function getAvatarImageStyle(
  pos?: CharacterAvatarPosition | null
): React.CSSProperties {
  const { x, y, scale } = normalizeAvatarPosition(pos);
  const style: React.CSSProperties = {
    objectPosition: `${x}% ${y}%`,
  };
  if (scale > 1.001) {
    style.transform = `scale(${scale})`;
    style.transformOrigin = `${x}% ${y}%`;
  }
  return style;
}

interface CharacterAvatarProps {
  src: string;
  alt: string;
  position?: CharacterAvatarPosition | null;
  className?: string;
  imgClassName?: string;
  referrerPolicy?: React.HTMLAttributeReferrerPolicy;
}

/**
 * Overflow-clipped 1:1 character avatar container applying focal object-position and zoom.
 */
export const CharacterAvatar: React.FC<CharacterAvatarProps> = ({
  src,
  alt,
  position,
  className = '',
  imgClassName = '',
  referrerPolicy = 'no-referrer',
}) => {
  return (
    <div className={`overflow-hidden ${className}`}>
      <img
        src={src}
        alt={alt}
        referrerPolicy={referrerPolicy}
        style={getAvatarImageStyle(position)}
        className={`w-full h-full object-cover ${imgClassName}`}
      />
    </div>
  );
};

interface EmotionCharacterAvatarProps extends CharacterAvatarProps {
  emotionKey?: string;
  emotionMotion?: EmotionMotionVariant;
  emotionGlowColor?: string;
  enableEmotionFx?: boolean;
}

/**
 * Smooth 320ms crossfade character portrait avatar with subtle emotion glow & CSS motion.
 * Works seamlessly both with multi-expression bundles and with a single default avatar.
 */
export const EmotionCharacterAvatar: React.FC<EmotionCharacterAvatarProps> = ({
  src,
  alt,
  position,
  className = '',
  imgClassName = '',
  referrerPolicy = 'no-referrer',
  emotionKey,
  emotionMotion = 'calm',
  emotionGlowColor,
  enableEmotionFx = false,
}) => {
  const [activeSrc, setActiveSrc] = useState(src);
  const [prevSrc, setPrevSrc] = useState<string | null>(null);
  const [fadingIn, setFadingIn] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (src === activeSrc) return;
    if (timerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setPrevSrc(activeSrc);
    setActiveSrc(src);
    setFadingIn(false);

    const rafId =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(() => setFadingIn(true))
        : null;
    if (rafId === null) {
      setFadingIn(true);
    }

    if (typeof window !== 'undefined') {
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setPrevSrc(null);
      }, 360);
    }

    return () => {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      if (timerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [src, activeSrc]);

  const showFx = Boolean(enableEmotionFx && emotionKey && emotionKey !== 'neutral');
  const motionCls =
    showFx && emotionMotion && emotionMotion !== 'calm'
      ? `rona-emo-motion-${emotionMotion}`
      : '';
  const containerStyle: React.CSSProperties | undefined =
    showFx && emotionGlowColor
      ? {
          boxShadow: `0 0 0 1.5px ${emotionGlowColor}, 0 0 14px -2px ${emotionGlowColor}`,
          transition: 'box-shadow 480ms ease',
        }
      : { transition: 'box-shadow 480ms ease' };

  const imgStyle = getAvatarImageStyle(position);

  return (
    <div
      className={`relative overflow-hidden ${motionCls} ${className}`}
      style={containerStyle}
      data-emotion={showFx ? emotionKey : undefined}
    >
      {prevSrc && (
        <img
          src={prevSrc}
          alt=""
          aria-hidden="true"
          referrerPolicy={referrerPolicy}
          style={imgStyle}
          className={`absolute inset-0 w-full h-full object-cover pointer-events-none ${imgClassName}`}
        />
      )}
      <img
        src={activeSrc}
        alt={alt}
        referrerPolicy={referrerPolicy}
        style={imgStyle}
        className={`relative w-full h-full object-cover rona-emo-crossfade-img ${
          prevSrc ? (fadingIn ? 'opacity-100' : 'opacity-0') : 'opacity-100'
        } ${imgClassName}`}
      />
    </div>
  );
};
