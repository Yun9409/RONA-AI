import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { isUnhydratedOrInvalidAvatarSrc } from '../src/components/CharacterAvatar.tsx';
import {
  computeWavefrontRadius,
  WAVEFRONT_EXIT_MS,
  WAVEFRONT_REVEAL_MS,
} from '../src/components/DropletTransitionOverlay.tsx';
import { shouldMarkRisuOtaUpdateAvailable } from '../src/utils/componentUpdater.ts';
import {
  prefersReducedMotion,
  triggerLightHaptic,
  triggerSuccessHaptic,
} from '../src/utils/haptics.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Batch 20: RONA 12-motion system, wavefront reveal, resilient avatars, RisuAI ghost update guard & Batch 19 QA fixes', () => {
  it('1) Batch 19 QA fixes: bumps RONA-AI to v1.0.405/505, raises switch buttons to min-h-[44px], and removes remaining parentheses', () => {
    const pkg = JSON.parse(readNorm('package.json'));
    assert.equal(pkg.version, '1.0.405');

    const gradle = readNorm('android/app/build.gradle');
    assert.match(gradle, /koraVersionCode'\)\s*\?:\s*'505'/);
    assert.match(gradle, /koraVersionName'\)\s*\?:\s*'1\.0\.405'/);

    // Protected artifacts unchanged
    const lock = JSON.parse(readNorm('rona-artifacts.lock.json'));
    assert.equal(lock.artifacts['rona-engine-sdcpp']?.version, '1.0.6');
    assert.equal(lock.artifacts['rona-core-image-hub']?.version, '1.0.22');
    assert.ok(gradle.includes('com.rona:rona-engine-mlkit-genai:1.0.1'));

    const hub = readNorm('src/components/ModelHubPanel.tsx');
    const mobileSwitchIdx = hub.indexOf('aria-checked={dlSnap.autoConvertQ4}');
    const pcSwitchIdx = hub.indexOf('aria-checked={dlSnap.pcAutoConvertGguf}');
    assert.ok(mobileSwitchIdx > 0 && pcSwitchIdx > mobileSwitchIdx);
    const mobileSwitchBlock = hub.slice(mobileSwitchIdx, mobileSwitchIdx + 360);
    const pcSwitchBlock = hub.slice(pcSwitchIdx, pcSwitchIdx + 360);
    assert.ok(mobileSwitchBlock.includes('min-h-[44px]'));
    assert.ok(pcSwitchBlock.includes('min-h-[44px]'));
    assert.equal(mobileSwitchBlock.includes('min-h-[42px]'), false);
    assert.equal(pcSwitchBlock.includes('min-h-[42px]'), false);

    assert.ok(hub.includes('변환 완료 후 원본 safetensors 파일 자동 삭제 · 해제 시 원본 유지'));
    assert.equal(
      hub.includes('변환 완료 후 원본 .safetensors 파일 자동 삭제 (해제 시 원본 보관)'),
      false
    );
  });

  it('2) CharacterAvatar detects empty/unhydrated/malformed src, recovers via IDB once, and all 6 views unify on CharacterAvatar with charId', () => {
    assert.equal(isUnhydratedOrInvalidAvatarSrc(''), true);
    assert.equal(isUnhydratedOrInvalidAvatarSrc('   '), true);
    assert.equal(isUnhydratedOrInvalidAvatarSrc(null), true);
    assert.equal(isUnhydratedOrInvalidAvatarSrc(undefined), true);
    assert.equal(isUnhydratedOrInvalidAvatarSrc('idb://char-1/avatar'), true);
    assert.equal(isUnhydratedOrInvalidAvatarSrc('__IDB_AVATAR__'), true);
    assert.equal(isUnhydratedOrInvalidAvatarSrc('unhydrated'), true);
    assert.equal(isUnhydratedOrInvalidAvatarSrc('undefined'), true);
    assert.equal(isUnhydratedOrInvalidAvatarSrc('broken-raw-token'), true);

    assert.equal(isUnhydratedOrInvalidAvatarSrc('data:image/png;base64,iVBOR'), false);
    assert.equal(isUnhydratedOrInvalidAvatarSrc('blob:http://localhost/abc'), false);
    assert.equal(isUnhydratedOrInvalidAvatarSrc('/assets/defaults/char-seoyeon/avatar.webp'), false);
    assert.equal(isUnhydratedOrInvalidAvatarSrc('https://example.com/a.webp'), false);

    const avatarSrc = readNorm('src/components/CharacterAvatar.tsx');
    assert.ok(avatarSrc.includes('charId?: string'));
    assert.ok(avatarSrc.includes('fallbackLabel?: string'));
    assert.ok(avatarSrc.includes('loadSingleCharAssetsFromIdb('));
    assert.ok(avatarSrc.includes('kora-skeleton'));
    assert.ok(avatarSrc.includes('rona-blur-up-img'));
    assert.ok(avatarSrc.includes('data-avatar-fallback="true"'));

    const assetStudio = readNorm('src/components/AssetStudioView.tsx');
    assert.ok(assetStudio.includes('loadCharAvatarsOnlyFromIdb()'));
    assert.ok(assetStudio.includes('charId={c.id}'));

    const chatWs = readNorm('src/components/ChatWorkspace.tsx');
    assert.ok(chatWs.includes('charId={card.id}'));
    assert.ok(chatWs.includes('charId={activeChar?.id}'));

    const workshop = readNorm('src/components/CharacterWorkshopView.tsx');
    assert.ok(workshop.includes('charId={activeChar.id}'));

    const configModal = readNorm('src/components/CharacterConfigModal.tsx');
    assert.ok(configModal.includes('charId={card.id}'));

    const groupChat = readNorm('src/components/GroupChatView.tsx');
    assert.ok(groupChat.includes('charId={char.id}'));
    assert.ok(groupChat.includes('charId={speakerCard?.id || msg.speakerCharId}'));

    const home = readNorm('src/components/HomeLauncher.tsx');
    assert.ok(home.includes('charId={activeChar?.id}'));
    assert.ok(home.includes('charId={row.charId}'));
  });

  it('3) Touch wavefront screen transition computes farthest-corner radius, syncs 440ms clip-path reveal & clears clip-path on settle', () => {
    assert.equal(WAVEFRONT_REVEAL_MS, 440);
    assert.equal(WAVEFRONT_EXIT_MS, 220);

    // Top-left tap on 400x800 viewport -> farthest corner is (400, 800)
    const rCorner = computeWavefrontRadius(0, 0, 400, 800);
    assert.equal(rCorner, Math.ceil(Math.hypot(400, 800)));

    // Center tap on 400x800 viewport -> farthest corner distance is hypot(200, 400)
    const rCenter = computeWavefrontRadius(200, 400, 400, 800);
    assert.equal(rCenter, Math.ceil(Math.hypot(200, 400)));

    const css = readNorm('src/index.css');
    assert.ok(css.includes('@keyframes koraWavefrontReveal'));
    assert.ok(css.includes('clip-path: circle(0px at var(--ripple-x, 50%) var(--ripple-y, 50%))'));
    assert.ok(css.includes('clip-path: circle(var(--ripple-r, 140vmax) at var(--ripple-x, 50%) var(--ripple-y, 50%))'));
    assert.ok(css.includes('440ms cubic-bezier(0.22, 1, 0.36, 1)'));
    assert.ok(css.includes('scale3d(0.975, 0.975, 1)'));
    assert.ok(css.includes('.kora-layer-app[data-wavefront="settled"]'));
    assert.ok(css.includes('clip-path: none !important;'));
    assert.ok(css.includes('koraWavefrontExit 220ms cubic-bezier(0.22, 1, 0.36, 1)'));

    const appSrc = readNorm('src/App.tsx');
    assert.ok(appSrc.includes("'--ripple-x'"));
    assert.ok(appSrc.includes("'--ripple-y'"));
    assert.ok(appSrc.includes("'--ripple-r'"));
    assert.ok(appSrc.includes("phase: 'settled'"));
    assert.ok(appSrc.includes("phase: 'exiting'"));
    assert.ok(appSrc.includes('kora-layer-home-receding'));
  });

  it('4) Global 12-motion CSS tokens, MotionPrimitives exports, reduced-motion guards, haptics & scanning skeletons are wired', () => {
    const css = readNorm('src/index.css');
    assert.ok(css.includes('--rona-ease-out: cubic-bezier(0.22, 1, 0.36, 1)'));
    assert.ok(css.includes('--rona-ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1)'));
    assert.ok(css.includes('.kora-skeleton'));
    assert.ok(css.includes('.rona-blur-up-img'));
    assert.ok(css.includes('.rona-stagger-item'));
    assert.ok(css.includes('.rona-scroll-fade-x'));
    assert.ok(css.includes('.rona-spring-press'));
    assert.ok(css.includes('.rona-checkmark-path'));
    assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));

    const primitives = readNorm('src/components/MotionPrimitives.tsx');
    for (const symbol of [
      'export const MarqueeText',
      'export const CountUpNumber',
      'export const TypewriterText',
      'export function SlidingSegmentedTrack',
      'export const BlurUpImage',
      'export const AnimatedCheckmark',
    ]) {
      assert.ok(primitives.includes(symbol), `Missing primitive export: ${symbol}`);
    }

    // Haptics safely no-ops in Node / non-Android environments
    assert.equal(prefersReducedMotion(), false);
    assert.equal(triggerLightHaptic(10), false);
    assert.equal(triggerSuccessHaptic(14), false);

    // ModelHubManageTab shows shimmer skeleton while scanning sizeBytes === 0, falling back to 용량 미상 only after scan
    const manageTab = readNorm('src/components/ModelHubManageTab.tsx');
    assert.ok(manageTab.includes('refreshing || pcRescanning'));
    assert.ok(manageTab.includes('data-testid="model-size-skeleton"'));
    assert.ok(manageTab.includes("'용량 미상'"));

    // ModelHubPanel removes raw /api/models/ path and plain README/Civitai loading strings
    const hub = readNorm('src/components/ModelHubPanel.tsx');
    assert.equal(hub.includes('/api/models/{repo.repoId} 파일 목록 및 용량 조회 중'), false);
    assert.equal(hub.includes('모델 카드(README.md) 및 메타데이터 불러오는 중'), false);
    assert.equal(hub.includes('Civitai 모델 페이지 설명 및 트리거워드 불러오는 중'), false);
    assert.ok(hub.includes('SlidingSegmentedTrack'));
    assert.ok(hub.includes('BlurUpImage'));
    assert.ok(hub.includes('AnimatedCheckmark'));

    // Settings / Gallery / Server plain loading texts replaced with skeletons
    assert.equal(readNorm('src/components/settings/SettingsHomeView.tsx').includes("useState('버전 확인 중')"), false);
    assert.equal(readNorm('src/components/settings/SettingsSubViews.tsx').includes("useState('버전 확인 중')"), false);
    assert.equal(readNorm('src/components/PcServerRemoteUpdateCard.tsx').includes("현재 v{currentVersion || '확인 중'}"), false);
    assert.equal(readNorm('src/components/UnifiedGalleryView.tsx').includes('불러오는 중...'), false);
    assert.equal(readNorm('src/components/UnifiedGalleryPickerModal.tsx').includes('통합 갤러리를 불러오는 중...'), false);
  });

  it('5) RisuAI ghost update guard blocks c39132e -> c39132e updates when only builtAt changes without bundle hash diff', () => {
    // Same commit SHA, newer CI builtAt, no bundle hashes -> MUST NOT report update available
    assert.equal(
      shouldMarkRisuOtaUpdateAvailable({
        supportsRisuOta: true,
        risuInstalled: true,
        currentRisuSha: 'c39132e1234567890abcdef',
        latestRisuSha: 'c39132e',
        currentRisuBuiltAt: '2026-12-30T10:00:00Z',
        latestRisuBuiltAt: '2026-12-31T10:00:00Z',
      }),
      false
    );

    // Same commit SHA, identical bundle hash, newer builtAt -> MUST NOT report update available
    assert.equal(
      shouldMarkRisuOtaUpdateAvailable({
        supportsRisuOta: true,
        risuInstalled: true,
        currentRisuSha: 'c39132e',
        latestRisuSha: 'c39132e',
        currentRisuBuiltAt: '2026-12-30T10:00:00Z',
        latestRisuBuiltAt: '2026-12-31T10:00:00Z',
        currentBundleHash: 'aabbcc112233',
        latestBundleHash: 'AABBCC112233',
      }),
      false
    );

    // Same commit SHA, ONLY remote bundle hash present (local missing) -> MUST NOT report ghost update
    assert.equal(
      shouldMarkRisuOtaUpdateAvailable({
        supportsRisuOta: true,
        risuInstalled: true,
        currentRisuSha: 'c39132e',
        latestRisuSha: 'c39132e',
        currentRisuBuiltAt: '2026-12-30T10:00:00Z',
        latestRisuBuiltAt: '2026-12-31T10:00:00Z',
        currentBundleHash: '',
        latestBundleHash: 'deadbeef0011',
      }),
      false
    );

    // Same commit SHA, BOTH bundle hashes present and DIFFERENT -> genuine rebuild update
    assert.equal(
      shouldMarkRisuOtaUpdateAvailable({
        supportsRisuOta: true,
        risuInstalled: true,
        currentRisuSha: 'c39132e',
        latestRisuSha: 'c39132e',
        currentRisuBuiltAt: '2026-12-30T10:00:00Z',
        latestRisuBuiltAt: '2026-12-31T10:00:00Z',
        currentBundleHash: 'aaaa1111',
        latestBundleHash: 'bbbb2222',
      }),
      true
    );

    // Different commit SHA, newer builtAt -> genuine update available
    assert.equal(
      shouldMarkRisuOtaUpdateAvailable({
        supportsRisuOta: true,
        risuInstalled: true,
        currentRisuSha: 'c39132e',
        latestRisuSha: 'f8899aa',
        currentRisuBuiltAt: '2026-12-30T10:00:00Z',
        latestRisuBuiltAt: '2026-12-31T10:00:00Z',
      }),
      true
    );

    // Different commit SHA, older remote builtAt -> blocked by downgrade guard
    assert.equal(
      shouldMarkRisuOtaUpdateAvailable({
        supportsRisuOta: true,
        risuInstalled: true,
        currentRisuSha: 'f8899aa',
        latestRisuSha: 'c39132e',
        currentRisuBuiltAt: '2026-12-31T10:00:00Z',
        latestRisuBuiltAt: '2026-12-30T10:00:00Z',
      }),
      false
    );
  });
});
