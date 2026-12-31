import React, { useEffect, useRef, useState } from 'react';
import { User } from 'lucide-react';
import type { CharacterAvatarPosition } from '../types/studio';
import type { EmotionMotionVariant } from '../utils/emotionEngine';
import { loadSingleCharAssetsFromIdb } from '../utils/assetStore';
import {
  decodedImageUrls,
  isImageUrlDecoded,
  markImageUrlDecoded,
} from './MotionPrimitives';

const UNHYDRATED_AVATAR_MARKER_RE =
  /^(?:__rona_blob__:|__?idb(?:_avatar|_media|_asset)?__?|idb:\/\/|idb:|unhydrated|pending|null|undefined|\[object\s+object\]|about:blank)/i;
const VALID_AVATAR_SRC_PREFIX_RE =
  /^(?:data:image\/|blob:|https?:\/\/|\/|\.\.?\/|capacitor:\/\/|file:\/\/|asset:\/\/|app:\/\/|rona-desktop:\/\/)/i;

/**
 * Returns true if the provided avatar source is empty, an unhydrated IDB placeholder marker,
 * or not a valid renderable image URL/data URI.
 */
export function isUnhydratedOrInvalidAvatarSrc(src?: string | null): boolean {
  if (typeof src !== 'string') return true;
  const trimmed = src.trim();
  if (!trimmed) return true;
  if (UNHYDRATED_AVATAR_MARKER_RE.test(trimmed)) return true;
  return !VALID_AVATAR_SRC_PREFIX_RE.test(trimmed);
}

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

function getFallbackInitial(fallbackLabel?: string, alt?: string): string {
  const raw = (fallbackLabel || alt || '').trim();
  if (!raw || raw === '캐릭터') return '';
  return raw.slice(0, 1).toUpperCase();
}

function useResilientAvatarSource(src?: string | null, charId?: string) {
  const cleanDirectSrc = isUnhydratedOrInvalidAvatarSrc(src) ? '' : (src || '').trim();
  const [recoveredSrc, setRecoveredSrc] = useState<string>('');
  const [recovering, setRecovering] = useState<boolean>(false);
  const [failed, setFailed] = useState<boolean>(false);
  const [loaded, setLoaded] = useState<boolean>(() => isImageUrlDecoded(cleanDirectSrc));
  const attemptedKeyRef = useRef<string>('');
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Reset per source/charId change (preserve instant clarity if already decoded)
  useEffect(() => {
    setRecoveredSrc('');
    setFailed(false);
    setLoaded(isImageUrlDecoded(cleanDirectSrc));
    setRecovering(false);
    attemptedKeyRef.current = '';
  }, [cleanDirectSrc, charId]);

  const attemptIdbRecovery = () => {
    const id = (charId || '').trim();
    if (!id) {
      setFailed(true);
      return;
    }
    const key = `${id}::${cleanDirectSrc}`;
    if (attemptedKeyRef.current === key) {
      setFailed(true);
      return;
    }
    attemptedKeyRef.current = key;
    setRecovering(true);
    setFailed(false);
    void loadSingleCharAssetsFromIdb(id)
      .then((media) => {
        if (!mountedRef.current) return;
        const candidate = media?.avatar && !isUnhydratedOrInvalidAvatarSrc(media.avatar)
          ? media.avatar.trim()
          : '';
        if (candidate && candidate !== cleanDirectSrc) {
          setRecoveredSrc(candidate);
          setFailed(false);
        } else {
          setFailed(true);
        }
      })
      .catch(() => {
        if (!mountedRef.current) return;
        setFailed(true);
      })
      .finally(() => {
        if (!mountedRef.current) return;
        setRecovering(false);
      });
  };

  // Auto-attempt 1-time IDB recovery if direct src is missing/unhydrated and charId is provided
  useEffect(() => {
    if (!cleanDirectSrc && charId) {
      attemptIdbRecovery();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleanDirectSrc, charId]);

  const activeSrc = recoveredSrc || (failed ? '' : cleanDirectSrc);
  const isLoaded = loaded || isImageUrlDecoded(activeSrc);

  return {
    activeSrc,
    recovering,
    failed: failed || (!activeSrc && !recovering),
    loaded: isLoaded,
    handleLoad: () => {
      markImageUrlDecoded(activeSrc);
      setLoaded(true);
    },
    handleError: () => {
      if (activeSrc) {
        decodedImageUrls.delete(activeSrc);
      }
      setLoaded(false);
      if (!recoveredSrc && charId) {
        attemptIdbRecovery();
      } else {
        setFailed(true);
      }
    },
  };
}

const AvatarFallbackVisual: React.FC<{ fallbackLabel?: string; alt?: string }> = ({
  fallbackLabel,
  alt,
}) => {
  const initial = getFallbackInitial(fallbackLabel, alt);
  return (
    <div
      data-avatar-fallback="true"
      className="w-full h-full flex items-center justify-center bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] select-none"
    >
      {initial ? (
        <span className="font-bold text-[0.92em] leading-none">{initial}</span>
      ) : (
        <User className="w-[46%] h-[46%] max-w-8 max-h-8 opacity-85" />
      )}
    </div>
  );
};

export interface CharacterAvatarProps {
  src?: string | null;
  alt: string;
  charId?: string;
  fallbackLabel?: string;
  position?: CharacterAvatarPosition | null;
  className?: string;
  imgClassName?: string;
  referrerPolicy?: React.HTMLAttributeReferrerPolicy;
  draggable?: boolean;
}

/**
 * Overflow-clipped 1:1 character avatar container applying focal object-position,
 * 1-time IndexedDB async recovery on broken/unhydrated src, shimmer loading,
 * 0.35s blur-up reveal, and Aurora Glass fallback (never renders a broken image icon).
 */
export const CharacterAvatar: React.FC<CharacterAvatarProps> = ({
  src,
  alt,
  charId,
  fallbackLabel,
  position,
  className = '',
  imgClassName = '',
  referrerPolicy = 'no-referrer',
  draggable,
}) => {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const { activeSrc, recovering, failed, loaded, handleLoad, handleError } =
    useResilientAvatarSource(src, charId);

  useEffect(() => {
    const el = imgRef.current;
    if (el && activeSrc && el.complete && el.naturalWidth > 0) {
      handleLoad();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSrc]);

  const showSkeleton = recovering || (Boolean(activeSrc) && !loaded && !failed);

  return (
    <div className={`relative overflow-hidden ${className}`}>
      {showSkeleton && (
        <div
          aria-hidden="true"
          className="kora-skeleton absolute inset-0 z-10 pointer-events-none"
        />
      )}
      {activeSrc && !failed ? (
        <img
          ref={imgRef}
          src={activeSrc}
          alt={alt}
          draggable={draggable}
          referrerPolicy={referrerPolicy}
          onLoad={handleLoad}
          onError={handleError}
          style={getAvatarImageStyle(position)}
          className={`w-full h-full object-cover rona-blur-up-img ${
            loaded ? 'rona-blur-up-img-loaded' : ''
          } ${imgClassName}`}
        />
      ) : !recovering ? (
        <AvatarFallbackVisual fallbackLabel={fallbackLabel} alt={alt} />
      ) : null}
    </div>
  );
};

export interface EmotionCharacterAvatarProps extends CharacterAvatarProps {
  emotionKey?: string;
  emotionMotion?: EmotionMotionVariant;
  emotionGlowColor?: string;
  enableEmotionFx?: boolean;
}

/**
 * Smooth 320ms crossfade character portrait avatar with subtle emotion glow, CSS motion,
 * 1-time IDB recovery, blur-up reveal, and Aurora Glass fallback.
 */
export const EmotionCharacterAvatar: React.FC<EmotionCharacterAvatarProps> = ({
  src,
  alt,
  charId,
  fallbackLabel,
  position,
  className = '',
  imgClassName = '',
  referrerPolicy = 'no-referrer',
  emotionKey,
  emotionMotion = 'calm',
  emotionGlowColor,
  enableEmotionFx = false,
}) => {
  const { activeSrc: resolvedSrc, recovering, failed, loaded, handleLoad, handleError } =
    useResilientAvatarSource(src, charId);

  const [displaySrc, setDisplaySrc] = useState(resolvedSrc);
  const [prevSrc, setPrevSrc] = useState<string | null>(null);
  const [fadingIn, setFadingIn] = useState(false);
  const timerRef = useRef<number | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (resolvedSrc === displaySrc) return;
    if (timerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setPrevSrc(displaySrc || null);
    setDisplaySrc(resolvedSrc);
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
  }, [resolvedSrc, displaySrc]);

  useEffect(() => {
    const el = imgRef.current;
    if (el && displaySrc && el.complete && el.naturalWidth > 0) {
      handleLoad();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displaySrc]);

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
  const showSkeleton = recovering || (Boolean(displaySrc) && !loaded && !failed && !prevSrc);

  return (
    <div
      className={`relative overflow-hidden ${motionCls} ${className}`}
      style={containerStyle}
      data-emotion={showFx ? emotionKey : undefined}
    >
      {showSkeleton && (
        <div
          aria-hidden="true"
          className="kora-skeleton absolute inset-0 z-10 pointer-events-none"
        />
      )}
      {prevSrc && !isUnhydratedOrInvalidAvatarSrc(prevSrc) && (
        <img
          src={prevSrc}
          alt=""
          aria-hidden="true"
          referrerPolicy={referrerPolicy}
          style={imgStyle}
          onError={() => setPrevSrc(null)}
          className={`absolute inset-0 w-full h-full object-cover pointer-events-none ${imgClassName}`}
        />
      )}
      {displaySrc && !failed ? (
        <img
          ref={imgRef}
          src={displaySrc}
          alt={alt}
          referrerPolicy={referrerPolicy}
          onLoad={handleLoad}
          onError={handleError}
          style={imgStyle}
          className={`relative w-full h-full object-cover rona-emo-crossfade-img rona-blur-up-img ${
            loaded ? 'rona-blur-up-img-loaded' : ''
          } ${prevSrc ? (fadingIn ? 'opacity-100' : 'opacity-0') : 'opacity-100'} ${imgClassName}`}
        />
      ) : !recovering ? (
        <AvatarFallbackVisual fallbackLabel={fallbackLabel} alt={alt} />
      ) : null}
    </div>
  );
};
