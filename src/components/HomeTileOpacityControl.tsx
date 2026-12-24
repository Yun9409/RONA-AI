import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  applyHomeTileOpacityCssVars,
  clampHomeTileOpacity,
  DEFAULT_HOME_TILE_OPACITY,
  MAX_HOME_TILE_OPACITY,
  MIN_HOME_TILE_OPACITY,
  savePersistedHomeTileOpacity,
} from '../utils/tileOpacity';

interface HomeTileOpacityControlProps {
  value?: number;
  onCommit: (nextOpacity: number) => void;
  variant?: 'settings' | 'compact';
  className?: string;
}

/**
 * 60fps home tile background opacity slider (0~100%, default 80%).
 * Mutates CSS custom properties directly on drag for zero-jank live preview,
 * then commits persisted settings cleanly on release / debounced keyboard input.
 */
export const HomeTileOpacityControl: React.FC<HomeTileOpacityControlProps> = ({
  value,
  onCommit,
  variant = 'settings',
  className = '',
}) => {
  const committed = clampHomeTileOpacity(value);
  const [draft, setDraft] = useState<number>(committed);
  const draftRef = useRef<number>(committed);
  const commitTimerRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);

  useEffect(() => {
    if (!isDraggingRef.current) {
      setDraft(committed);
      draftRef.current = committed;
    }
  }, [committed]);

  useEffect(() => {
    return () => {
      if (commitTimerRef.current !== null) {
        window.clearTimeout(commitTimerRef.current);
      }
      if (typeof document !== 'undefined') {
        delete document.documentElement.dataset.tileOpacityDragging;
      }
    };
  }, []);

  const flushCommit = useCallback(
    (nextVal: number) => {
      if (commitTimerRef.current !== null) {
        window.clearTimeout(commitTimerRef.current);
        commitTimerRef.current = null;
      }
      const clamped = savePersistedHomeTileOpacity(nextVal);
      applyHomeTileOpacityCssVars(clamped);
      onCommit(clamped);
    },
    [onCommit]
  );

  const handleSliderChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = clampHomeTileOpacity(Number(e.target.value));
      draftRef.current = nextVal;
      setDraft(nextVal);
      applyHomeTileOpacityCssVars(nextVal);

      if (commitTimerRef.current !== null) {
        window.clearTimeout(commitTimerRef.current);
      }
      commitTimerRef.current = window.setTimeout(() => {
        commitTimerRef.current = null;
        const latest = savePersistedHomeTileOpacity(draftRef.current);
        onCommit(latest);
      }, 140);
    },
    [onCommit]
  );

  const handleDragStart = useCallback(() => {
    isDraggingRef.current = true;
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.tileOpacityDragging = 'true';
    }
  }, []);

  const handleDragEnd = useCallback(() => {
    isDraggingRef.current = false;
    if (typeof document !== 'undefined') {
      delete document.documentElement.dataset.tileOpacityDragging;
    }
    flushCommit(draftRef.current);
  }, [flushCommit]);

  const handleReset = useCallback(() => {
    draftRef.current = DEFAULT_HOME_TILE_OPACITY;
    setDraft(DEFAULT_HOME_TILE_OPACITY);
    flushCommit(DEFAULT_HOME_TILE_OPACITY);
  }, [flushCommit]);

  const isDefault = draft === DEFAULT_HOME_TILE_OPACITY;

  if (variant === 'compact') {
    return (
      <div
        data-testid="home-tile-opacity-panel"
        className={`kora-surface rounded-2xl px-3.5 py-3 space-y-2 ${className}`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-semibold text-[var(--kora-text)] truncate">
              타일 불투명도
            </span>
            <span
              data-testid="home-tile-opacity-value"
              className="px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold tabular-nums bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]"
            >
              {draft}%
            </span>
          </div>
          <button
            type="button"
            disabled={isDefault}
            onClick={handleReset}
            className="kora-btn-glass kora-press h-7 px-2.5 rounded-lg text-[11px] font-medium text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)] inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
          >
            <RotateCcw className="w-3 h-3 shrink-0" strokeWidth={1.75} />
            기본값 ({DEFAULT_HOME_TILE_OPACITY}%)
          </button>
        </div>

        <input
          type="range"
          min={MIN_HOME_TILE_OPACITY}
          max={MAX_HOME_TILE_OPACITY}
          step={1}
          value={draft}
          aria-label="홈 타일 불투명도"
          aria-valuemin={MIN_HOME_TILE_OPACITY}
          aria-valuemax={MAX_HOME_TILE_OPACITY}
          aria-valuenow={draft}
          aria-valuetext={`${draft}%`}
          onPointerDown={handleDragStart}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          onBlur={handleDragEnd}
          onChange={handleSliderChange}
          style={
            {
              '--lana-slider-progress': `${draft}%`,
            } as React.CSSProperties
          }
          className="lana-range-slider w-full"
        />

        <div className="flex items-center justify-between text-[10.5px] text-[var(--kora-text-muted)] tabular-nums">
          <span>투명 0%</span>
          <span>기본 {DEFAULT_HOME_TILE_OPACITY}%</span>
          <span>불투명 100%</span>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="settings-tile-opacity-control"
      className={`kora-glass-tile rounded-xl p-3 space-y-2.5 ${className}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <label
              htmlFor="rona-tile-opacity-slider"
              className="text-xs font-semibold text-slate-800 dark:text-slate-100"
            >
              홈 타일 불투명도
            </label>
            <span
              data-testid="settings-tile-opacity-value"
              className="px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold tabular-nums bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]"
            >
              {draft}%
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            홈 주요 카드와 워크스페이스 타일 배경의 투명도를 0~100%로 조절합니다.
          </p>
        </div>

        <button
          type="button"
          disabled={isDefault}
          onClick={handleReset}
          className="kora-btn-glass kora-press h-8 px-2.5 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-40"
        >
          <RotateCcw className="w-3 h-3 shrink-0" strokeWidth={1.75} />
          기본값 복원
        </button>
      </div>

      <input
        id="rona-tile-opacity-slider"
        type="range"
        min={MIN_HOME_TILE_OPACITY}
        max={MAX_HOME_TILE_OPACITY}
        step={1}
        value={draft}
        aria-label="홈 타일 불투명도"
        aria-valuemin={MIN_HOME_TILE_OPACITY}
        aria-valuemax={MAX_HOME_TILE_OPACITY}
        aria-valuenow={draft}
        aria-valuetext={`${draft}%`}
        onPointerDown={handleDragStart}
        onPointerUp={handleDragEnd}
        onPointerCancel={handleDragEnd}
        onBlur={handleDragEnd}
        onChange={handleSliderChange}
        style={
          {
            '--lana-slider-progress': `${draft}%`,
          } as React.CSSProperties
        }
        className="lana-range-slider w-full"
      />

      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
        <span>0% 투명 (배경 물결 투과)</span>
        <span>100% 불투명</span>
      </div>
    </div>
  );
};
