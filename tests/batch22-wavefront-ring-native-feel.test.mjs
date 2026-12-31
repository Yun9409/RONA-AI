import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  computeWavefrontRingTargetScale,
  DROPLET_BASE_RING_PX,
  WAVEFRONT_EASING,
  WAVEFRONT_EXIT_MS,
  WAVEFRONT_REVEAL_MS,
  WAVEFRONT_TRAIL_DELAY_MS,
  WAVEFRONT_TRAIL_SCALE_RATIO,
} from '../src/components/DropletTransitionOverlay.tsx';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Batch 22: Wavefront 2-Layer GPU Ring Restoration, Native Feel & Gallery QA Fixes', () => {
  it('1) Bumps RONA-AI to v1.0.408 / versionCode 508 and preserves protected engine versions', () => {
    const pkg = JSON.parse(readNorm('package.json'));
    const lockPkg = JSON.parse(readNorm('package-lock.json'));
    assert.equal(pkg.version, '1.0.408');
    assert.equal(lockPkg.version, '1.0.408');
    assert.equal(lockPkg.packages[''].version, '1.0.408');

    const gradle = readNorm('android/app/build.gradle');
    assert.match(gradle, /koraVersionCode'\)\s*\?:\s*'508'/);
    assert.match(gradle, /koraVersionName'\)\s*\?:\s*'1\.0\.408'/);

    const lock = JSON.parse(readNorm('rona-artifacts.lock.json'));
    assert.equal(lock.artifacts['rona-engine-sdcpp']?.version, '1.0.6');
    assert.equal(lock.artifacts['rona-core-image-hub']?.version, '1.0.22');
    assert.ok(gradle.includes('com.rona:rona-engine-mlkit-genai:1.0.1'));
  });

  it('2) Captures primary & trail wavefront rings at opacity: 1 and animates ::view-transition-new pseudos directly without altering root clipPath', () => {
    assert.equal(DROPLET_BASE_RING_PX, 512);
    assert.equal(WAVEFRONT_REVEAL_MS, 480);
    assert.equal(WAVEFRONT_EXIT_MS, 420);
    assert.equal(WAVEFRONT_EASING, 'cubic-bezier(0.22, 1, 0.36, 1)');
    assert.equal(WAVEFRONT_TRAIL_DELAY_MS, 55);
    assert.equal(WAVEFRONT_TRAIL_SCALE_RATIO, 0.86);
    assert.ok(computeWavefrontRingTargetScale(600) > 2.3);

    const overlaySrc = readNorm('src/components/DropletTransitionOverlay.tsx');
    const vtBlockStart = overlaySrc.indexOf("if (event.mode === 'view-transition')");
    const vtBlockEnd = overlaySrc.indexOf('const baseTargetScale', vtBlockStart);
    assert.ok(vtBlockStart > 0 && vtBlockEnd > vtBlockStart);
    const vtBlock = overlaySrc.slice(vtBlockStart, vtBlockEnd);

    assert.ok(vtBlock.includes('kora-wavefront-ring-layer'));
    assert.ok(vtBlock.includes('kora-wavefront-trail-layer'));
    assert.ok(vtBlock.includes('const left = event.x - half;'));
    assert.ok(vtBlock.includes('const top = event.y - half;'));
    assert.ok(vtBlock.includes('opacity: 1,'));
    assert.equal(vtBlock.includes('opacity: 0'), false, 'view-transition rings must capture at opacity: 1');

    const css = readNorm('src/index.css');
    assert.ok(css.includes('view-transition-name: kora-wavefront-ring;'));
    assert.ok(css.includes('view-transition-name: kora-wavefront-trail;'));
    assert.match(css, /::view-transition-group\(kora-wavefront-ring\)\s*\{[^}]*z-index:\s*100;[^}]*overflow:\s*visible;[^}]*animation:\s*none;/s);
    assert.match(css, /::view-transition-group\(kora-wavefront-trail\)\s*\{[^}]*z-index:\s*99;[^}]*overflow:\s*visible;[^}]*animation:\s*none;/s);
    assert.match(css, /::view-transition-image-pair\(kora-wavefront-ring\),\s*::view-transition-image-pair\(kora-wavefront-trail\)\s*\{[^}]*isolation:\s*auto;[^}]*overflow:\s*visible;/s);
    assert.match(css, /::view-transition-old\(kora-wavefront-ring\),\s*::view-transition-old\(kora-wavefront-trail\)\s*\{[^}]*display:\s*none;/s);
    assert.match(css, /::view-transition-new\(kora-wavefront-ring\),\s*::view-transition-new\(kora-wavefront-trail\)\s*\{[^}]*animation:\s*none;[^}]*mix-blend-mode:\s*normal;[^}]*transform-origin:\s*center center;/s);

    // Root clipPath transition & reduced-motion guard preserved
    assert.ok(css.includes('::view-transition-old(root),'));
    assert.ok(css.includes('::view-transition-new(root)'));
    assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));

    const appSrc = readNorm('src/App.tsx');
    assert.ok(appSrc.includes("pseudoElement: '::view-transition-new(root)'"));
    assert.ok(appSrc.includes("pseudoElement: '::view-transition-old(root)'"));
    assert.ok(appSrc.includes("pseudoElement: '::view-transition-new(kora-wavefront-ring)'"));
    assert.ok(appSrc.includes("pseudoElement: '::view-transition-new(kora-wavefront-trail)'"));
    assert.ok(appSrc.includes("scale3d(0.04, 0.04, 1)"));
    assert.ok(appSrc.includes('opacity: [0.96, 0.72, 0]'));
    assert.ok(appSrc.includes('offset: [0, 0.65, 1]'));
    assert.ok(appSrc.includes('delay: 55'));
    assert.ok(appSrc.includes('targetScale * 0.86'));
    assert.ok(appSrc.includes('opacity: [0, 0.56, 0]'));
    assert.ok(appSrc.includes('opacity: [0.85, 0.6, 0]'));
  });

  it('3) Applies native feel CSS (global user-select: none, whitelist text selection, ghost drag block, overscroll-behavior: contain) & selectable chat/prompt/error regions', () => {
    const css = readNorm('src/index.css');
    assert.match(css, /html,\s*body,\s*#root\s*\{[^}]*user-select:\s*none;[^}]*-webkit-user-select:\s*none;[^}]*-webkit-touch-callout:\s*none;/s);
    assert.match(
      css,
      /input,\s*textarea,\s*\[contenteditable="true"\],\s*pre,\s*code,\s*\.select-text,\s*\.kora-selectable\s*\{[^}]*user-select:\s*text;[^}]*-webkit-user-select:\s*text;[^}]*-webkit-touch-callout:\s*default;/s
    );
    assert.match(css, /img,\s*svg,\s*a\s*\{[^}]*-webkit-user-drag:\s*none;[^}]*user-drag:\s*none;/s);
    assert.match(css, /\.kora-glass-modal,\s*\.kora-sheet\s*\{[^}]*overscroll-behavior:\s*contain;/s);
    assert.match(css, /\.kora-drawer\s*\{[^}]*overscroll-behavior:\s*contain;/s);
    assert.match(css, /\.kora-glass-sidebar\s*\{[^}]*overscroll-behavior:\s*contain;/s);
    assert.match(css, /\.overflow-y-auto,\s*\.overflow-auto\s*\{[^}]*overscroll-behavior:\s*contain;/s);

    for (const relPath of [
      'src/components/ChatFormattedText.tsx',
      'src/components/ChatMessageRow.tsx',
      'src/components/StreamingAssistantBubble.tsx',
      'src/components/GroupChatView.tsx',
      'src/components/ChatWorkspace.tsx',
      'src/components/UnifiedGalleryView.tsx',
      'src/components/ChatImageAnalysisCard.tsx',
      'src/components/ModelHubManageTab.tsx',
      'src/components/DataSyncSettingsCard.tsx',
      'src/components/PcServerSettingsPanel.tsx',
    ]) {
      const src = readNorm(relPath);
      assert.ok(
        src.includes('kora-selectable') || src.includes('select-text'),
        `${relPath} must preserve selectable text regions`
      );
    }
  });

  it('4) Resolves all 3 Batch 21 QA warnings in UnifiedGalleryView (unused symbols, 44x44 stepper, 3-col badge truncation)', () => {
    const gallerySrc = readNorm('src/components/UnifiedGalleryView.tsx');
    assert.equal(gallerySrc.includes('isMlKitFeatureUsable'), false, 'isMlKitFeatureUsable must be removed');
    assert.equal(gallerySrc.includes('generateRandomSeed'), false, 'generateRandomSeed must be removed');

    // Stepper buttons meet 44x44px touch target on both axes
    const decIdx = gallerySrc.indexOf('data-testid="gallery-cols-dec"');
    const incIdx = gallerySrc.indexOf('data-testid="gallery-cols-inc"');
    assert.ok(decIdx > 0 && incIdx > decIdx);
    const decSlice = gallerySrc.slice(decIdx, decIdx + 320);
    const incSlice = gallerySrc.slice(incIdx, incIdx + 320);
    assert.ok(decSlice.includes('min-w-[44px] min-h-[44px]'), 'decrease stepper must be min-w-[44px] min-h-[44px]');
    assert.ok(incSlice.includes('min-w-[44px] min-h-[44px]'), 'increase stepper must be min-w-[44px] min-h-[44px]');

    // 3-column layout hides competing resolution badge so source badge does not truncate
    assert.ok(gallerySrc.includes('const isThreeColumnDensity = columnCount === 3;'));
    assert.ok(gallerySrc.includes('!isThreeColumnDensity &&'));
  });
});
