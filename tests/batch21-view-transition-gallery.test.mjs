import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  computeWavefrontRadius,
  computeWavefrontRingTargetScale,
  DROPLET_BASE_RING_PX,
  WAVEFRONT_EASING,
  WAVEFRONT_EXIT_MS,
  WAVEFRONT_FALLBACK_HOME_FADE_MS,
  WAVEFRONT_REVEAL_MS,
} from '../src/components/DropletTransitionOverlay.tsx';
import {
  decodedImageUrls,
  isImageUrlDecoded,
  markImageUrlDecoded,
} from '../src/components/MotionPrimitives.tsx';
import { hapticMedium, hapticSelection } from '../src/utils/haptics.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Batch 21: GPU Snapshot 3-Layer Wavefront Peel Transitions & Unified Gallery Pinch Zoom / Drag Multi-Select', () => {
  it('1) Bumps RONA-AI to v1.0.407 / versionCode 507 and keeps protected engine artifacts untouched', () => {
    const pkg = JSON.parse(readNorm('package.json'));
    const lockPkg = JSON.parse(readNorm('package-lock.json'));
    assert.equal(pkg.version, '1.0.407');
    assert.equal(lockPkg.version, '1.0.407');
    assert.equal(lockPkg.packages[''].version, '1.0.407');

    const gradle = readNorm('android/app/build.gradle');
    assert.match(gradle, /koraVersionCode'\)\s*\?:\s*'507'/);
    assert.match(gradle, /koraVersionName'\)\s*\?:\s*'1\.0\.407'/);

    const lock = JSON.parse(readNorm('rona-artifacts.lock.json'));
    assert.equal(lock.artifacts['rona-engine-sdcpp']?.version, '1.0.6');
    assert.equal(lock.artifacts['rona-core-image-hub']?.version, '1.0.22');
    assert.ok(gradle.includes('com.rona:rona-engine-mlkit-genai:1.0.1'));
  });

  it('2) Implements document.startViewTransition 3-layer wavefront peel (480ms enter / 420ms exit), kora-wavefront-ring sync & safe fallbacks', () => {
    assert.equal(WAVEFRONT_REVEAL_MS, 480);
    assert.equal(WAVEFRONT_EXIT_MS, 420);
    assert.equal(WAVEFRONT_EASING, 'cubic-bezier(0.22, 1, 0.36, 1)');
    assert.equal(WAVEFRONT_FALLBACK_HOME_FADE_MS, 140);
    assert.equal(DROPLET_BASE_RING_PX, 512);

    const radius = computeWavefrontRadius(120, 240, 400, 800);
    assert.equal(radius, Math.ceil(Math.hypot(280, 560)));
    const scale = computeWavefrontRingTargetScale(radius);
    assert.ok(scale > 2.4 && scale < 2.7, `expected wavefront crest target scale ~2.5, got ${scale}`);

    const appSrc = readNorm('src/App.tsx');
    assert.ok(appSrc.includes("import { flushSync } from 'react-dom'"));
    assert.ok(appSrc.includes('startViewTransition'));
    assert.ok(appSrc.includes('flushSync('));
    assert.ok(appSrc.includes("pseudoElement: '::view-transition-new(root)'"));
    assert.ok(appSrc.includes("pseudoElement: '::view-transition-old(root)'"));
    assert.ok(appSrc.includes('WAVEFRONT_REVEAL_MS'));
    assert.ok(appSrc.includes('WAVEFRONT_EXIT_MS'));
    assert.ok(appSrc.includes('WAVEFRONT_EASING'));
    assert.ok(appSrc.includes('WAVEFRONT_FALLBACK_HOME_FADE_MS'));
    assert.ok(appSrc.includes('animateWavefrontSyncRings'));
    assert.ok(appSrc.includes("document.documentElement.dataset.viewTransition = 'enter'"));
    assert.ok(appSrc.includes("document.documentElement.dataset.viewTransition = 'exit'"));

    const css = readNorm('src/index.css');
    assert.ok(css.includes('::view-transition-old(root),'));
    assert.ok(css.includes('::view-transition-new(root)'));
    assert.ok(css.includes('animation: none;'));
    assert.ok(css.includes('mix-blend-mode: normal;'));
    assert.ok(css.includes(':root[data-view-transition="enter"]::view-transition-old(root)'));
    assert.ok(css.includes(':root[data-view-transition="enter"]::view-transition-new(root)'));
    assert.ok(css.includes(':root[data-view-transition="exit"]::view-transition-new(root)'));
    assert.ok(css.includes(':root[data-view-transition="exit"]::view-transition-old(root)'));
    assert.ok(css.includes('view-transition-name: kora-wavefront-ring;'));
    assert.ok(css.includes('::view-transition-group(kora-wavefront-ring)'));
    assert.ok(css.includes('z-index: 100;'));
    assert.ok(css.includes('pointer-events: none;'));
    assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));
    assert.ok(css.includes('::view-transition-group(*)'));

    // Safe fallback when startViewTransition is unsupported: home recedes cleanly to opacity 0 (140ms)
    const recedingBlock = css.match(/\.kora-layer-home-receding\s*\{[^}]*\}/);
    assert.ok(recedingBlock, '.kora-layer-home-receding rule must exist');
    assert.ok(recedingBlock[0].includes('opacity: 0;'));
    assert.ok(recedingBlock[0].includes('140ms'));

    const overlaySrc = readNorm('src/components/DropletTransitionOverlay.tsx');
    assert.ok(overlaySrc.includes('kora-wavefront-ring-layer'));
    assert.ok(overlaySrc.includes('data-wavefront-sync-ring="primary"'));
  });

  it('3) Removes initial rona-stagger-item delay hiding in MiniAppsLauncherView and caches decoded image URLs in CharacterAvatar & BlurUpImage', () => {
    const launcherSrc = readNorm('src/components/MiniAppsLauncherView.tsx');
    assert.equal(
      launcherSrc.includes('rona-stagger-item'),
      false,
      'MiniAppsLauncherView must not delay-hide initial launcher icons with rona-stagger-item'
    );

    const motionSrc = readNorm('src/components/MotionPrimitives.tsx');
    assert.ok(motionSrc.includes('export const decodedImageUrls = new Set<string>()'));
    assert.ok(motionSrc.includes('isImageUrlDecoded(src)'));
    assert.ok(motionSrc.includes('markImageUrlDecoded(src)'));

    const avatarSrc = readNorm('src/components/CharacterAvatar.tsx');
    assert.ok(avatarSrc.includes('decodedImageUrls'));
    assert.ok(avatarSrc.includes('isImageUrlDecoded'));
    assert.ok(avatarSrc.includes('markImageUrlDecoded'));

    // Runtime verification of decoded URL cache helper
    const sampleUrl = 'https://example.test/rona-batch21-avatar.webp';
    decodedImageUrls.delete(sampleUrl);
    assert.equal(isImageUrlDecoded(sampleUrl), false);
    markImageUrlDecoded(sampleUrl);
    assert.equal(isImageUrlDecoded(sampleUrl), true);
    decodedImageUrls.delete(sampleUrl);
  });

  it('4) UnifiedGalleryView supports 1~5 column pinch zoom, localStorage persistence, 4~5 compact mode, long-press drag multi-select & zero multi-column CSS', () => {
    const gallerySrc = readNorm('src/components/UnifiedGalleryView.tsx');

    // Persistence & 1~5 column range
    assert.ok(gallerySrc.includes("const GALLERY_COLUMNS_STORAGE_KEY = 'kora_gallery_columns_v1'"));
    assert.ok(gallerySrc.includes('const MIN_GALLERY_COLUMNS = 1'));
    assert.ok(gallerySrc.includes('const MAX_GALLERY_COLUMNS = 5'));
    assert.ok(gallerySrc.includes('userColumnCountRef.current !== null'));

    // Two-finger pinch zoom thresholds, elastic scale & Ctrl+Wheel + accessible stepper
    assert.ok(gallerySrc.includes('const PINCH_ZOOM_IN_RATIO = 1.22'));
    assert.ok(gallerySrc.includes('const PINCH_ZOOM_OUT_RATIO = 0.82'));
    assert.ok(gallerySrc.includes('Math.max(0.95, Math.min(1.05'));
    assert.ok(gallerySrc.includes('hapticSelection()'));
    assert.ok(gallerySrc.includes('hapticMedium()'));
    assert.ok(gallerySrc.includes('e.ctrlKey'));
    assert.ok(gallerySrc.includes('data-testid="gallery-column-stepper"'));
    assert.ok(gallerySrc.includes('data-testid="gallery-column-hud"'));
    assert.ok(gallerySrc.includes('aria-label="갤러리 열 수 줄이기"'));
    assert.ok(gallerySrc.includes('aria-label="갤러리 열 수 늘리기"'));
    assert.ok(gallerySrc.includes('min-h-[44px]'));
    assert.ok(gallerySrc.includes('}, 900);'));

    // Density optimization: 1-col focus, 2~3 standard, 4~5 compact square grid
    assert.ok(gallerySrc.includes('aspect-square rounded-lg'));
    assert.ok(gallerySrc.includes('rounded-2xl'));
    assert.ok(gallerySrc.includes('rounded-[16px]'));
    assert.ok(gallerySrc.includes('grid gap-1'));
    assert.equal(/\bcolumns-[2-9]\b/.test(gallerySrc), false, 'Must never use CSS multi-column columns-[2-9]');

    // Long-press (380ms) drag multi-select + elementFromPoint + 64px rAF edge auto-scroll + drag handle
    assert.ok(gallerySrc.includes('const LONG_PRESS_SELECT_MS = 380'));
    assert.ok(gallerySrc.includes('const DRAG_AUTO_SCROLL_EDGE_PX = 64'));
    assert.ok(gallerySrc.includes('data-gallery-item-id={item.id}'));
    assert.ok(gallerySrc.includes('data-gallery-item-index={flatIndex}'));
    assert.ok(gallerySrc.includes('data-gallery-drag-handle="true"'));
    assert.ok(gallerySrc.includes('dragSelectActive'));
    assert.ok(gallerySrc.includes('document.elementFromPoint('));
    assert.ok(gallerySrc.includes('window.requestAnimationFrame'));

    // Haptics safely no-op in Node
    assert.equal(hapticSelection(), false);
    assert.equal(hapticMedium(), false);
  });

  it('5) Removes unused catch (err) binding in pcServerClient.ts fetch wrapper', () => {
    const pcClientSrc = readNorm('src/utils/pcServerClient.ts');
    const fetchIdx = pcClientSrc.indexOf('return await doFetch(`${base}${path}`');
    assert.ok(fetchIdx > 0);
    const windowSlice = pcClientSrc.slice(fetchIdx, fetchIdx + 140);
    assert.ok(windowSlice.includes('} catch {'));
    assert.equal(windowSlice.includes('} catch (err) {'), false);
  });
});
