import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { isUnhydratedOrInvalidAvatarSrc } from '../src/components/CharacterAvatar.tsx';
import {
  computeWavefrontRadius,
  DROPLET_BASE_RING_PX,
  WAVEFRONT_EXIT_MS,
  WAVEFRONT_REVEAL_MS,
  WAVEFRONT_SAFETY_FALLBACK_MS,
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

describe('Batch 20 & 20-Fix: GPU 120fps aurora glass transitions, parallel local scan, QA accessibility fixes & RisuAI ghost update guard', () => {
  it('1) Bumps RONA-AI to v1.0.406/506, preserves protected artifacts & keeps Batch 19 switch/copy guards', () => {
    const pkg = JSON.parse(readNorm('package.json'));
    const lockPkg = JSON.parse(readNorm('package-lock.json'));
    assert.equal(pkg.version, '1.0.406');
    assert.equal(lockPkg.version, '1.0.406');
    assert.equal(lockPkg.packages[''].version, '1.0.406');

    const gradle = readNorm('android/app/build.gradle');
    assert.match(gradle, /koraVersionCode'\)\s*\?:\s*'506'/);
    assert.match(gradle, /koraVersionName'\)\s*\?:\s*'1\.0\.406'/);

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

  it('3) GPU 120fps aurora glass transition removes clip-path & opaque layer bg, uses double-rAF + onAnimationEnd & fixed <=512px scale3d rings', () => {
    assert.equal(WAVEFRONT_REVEAL_MS, 360);
    assert.equal(WAVEFRONT_EXIT_MS, 260);
    assert.equal(WAVEFRONT_SAFETY_FALLBACK_MS, 650);
    assert.ok(DROPLET_BASE_RING_PX <= 512 && DROPLET_BASE_RING_PX > 0);

    // Top-left tap on 400x800 viewport -> farthest corner is (400, 800)
    const rCorner = computeWavefrontRadius(0, 0, 400, 800);
    assert.equal(rCorner, Math.ceil(Math.hypot(400, 800)));

    // Center tap on 400x800 viewport -> farthest corner distance is hypot(200, 400)
    const rCenter = computeWavefrontRadius(200, 400, 400, 800);
    assert.equal(rCenter, Math.ceil(Math.hypot(200, 400)));

    const overlaySrc = readNorm('src/components/DropletTransitionOverlay.tsx');
    assert.ok(overlaySrc.includes('DROPLET_BASE_RING_PX = 512'));
    assert.ok(overlaySrc.includes('GPU_RIPPLE_RINGS'));
    assert.ok(overlaySrc.includes('--ring-target-scale'));
    assert.equal(overlaySrc.includes('Math.round(event.radius * 2)'), false);

    const css = readNorm('src/index.css');
    assert.equal(css.includes('@keyframes koraWavefrontReveal'), false);
    assert.equal(css.includes('clip-path: circle('), false);

    // Extract .kora-layer-app base rule and verify zero clip-path / opaque background-color
    const layerAppMatch = css.match(/\.kora-layer-app\s*\{[^}]*\}/);
    assert.ok(layerAppMatch, '.kora-layer-app rule must exist');
    assert.equal(layerAppMatch[0].includes('background-color'), false);
    assert.equal(layerAppMatch[0].includes('clip-path'), false);
    assert.ok(layerAppMatch[0].includes('contain: layout style'));

    // Verify transform/opacity GPU transitions, spring linear() curve & reduced-motion guard
    assert.ok(css.includes('@supports (animation-timing-function: linear(0, 1))'));
    assert.ok(css.includes('@keyframes koraAuroraGlassEnter'));
    assert.ok(css.includes('scale3d(0.86, 0.86, 1)'));
    assert.ok(css.includes('koraAuroraGlassEnter 360ms'));
    assert.ok(css.includes('@keyframes koraAuroraGlassExit'));
    assert.ok(css.includes('scale3d(0.92, 0.92, 1)'));
    assert.ok(css.includes('koraAuroraGlassExit 260ms'));
    assert.ok(css.includes('scale3d(0.94, 0.94, 1)'));
    assert.ok(css.includes('opacity: 0.45'));
    assert.ok(css.includes('@keyframes koraHomeReturnSpring'));
    assert.ok(css.includes('@keyframes koraModalSpringIn'));
    assert.ok(css.includes('@keyframes koraSheetSpringIn'));
    assert.ok(css.includes('scale3d(0.1, 0.1, 1)'));
    assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));

    const appSrc = readNorm('src/App.tsx');
    assert.ok(appSrc.includes("'--ripple-x'"));
    assert.ok(appSrc.includes("'--ripple-y'"));
    assert.ok(appSrc.includes("phase: 'preparing'"));
    assert.ok(appSrc.includes("phase: 'entering'"));
    assert.ok(appSrc.includes("phase: 'settled'"));
    assert.ok(appSrc.includes("phase: 'exiting'"));
    assert.ok(appSrc.includes('onAnimationEnd={handleAnimationEnd}'));
    assert.ok(appSrc.includes('WAVEFRONT_SAFETY_FALLBACK_MS'));
    assert.ok(appSrc.includes('window.requestAnimationFrame'));
    assert.ok(appSrc.includes('kora-layer-home-receding'));
    assert.ok(appSrc.includes('kora-layer-home-returning'));
    assert.equal(appSrc.includes("clipPath: 'none'"), false);
  });

  it('4) ModelHubManageTab separates localRefreshing & pcRescanning with Promise.allSettled parallel scan, and pcServerClient removes timeout parentheses', () => {
    const manageTab = readNorm('src/components/ModelHubManageTab.tsx');
    assert.ok(manageTab.includes('const [localRefreshing, setLocalRefreshing] = useState(false);'));
    assert.ok(manageTab.includes('const refreshLocalVault = useCallback('));
    assert.ok(manageTab.includes('await Promise.allSettled(tasks);'));
    assert.ok(manageTab.includes('data-testid="model-size-skeleton"'));
    assert.ok(manageTab.includes("item.isolation === 'pc_server' ? pcRescanning : localRefreshing"));
    assert.ok(manageTab.includes("'용량 미상'"));

    // refreshAll must NOT serially await refreshPcModels(false) before local vault scan
    const refreshAllStart = manageTab.indexOf('const refreshAll = useCallback(');
    const refreshAllEnd = manageTab.indexOf('useEffect(() => {', refreshAllStart);
    assert.ok(refreshAllStart > 0 && refreshAllEnd > refreshAllStart);
    const refreshAllBody = manageTab.slice(refreshAllStart, refreshAllEnd);
    assert.equal(refreshAllBody.includes('await refreshPcModels(false)'), false);
    assert.ok(refreshAllBody.includes('Promise.allSettled'));

    // refreshPcModels must NEVER touch localRefreshing
    const refreshPcStart = manageTab.indexOf('const refreshPcModels = useCallback(');
    const refreshPcEnd = manageTab.indexOf('const refreshLocalVault = useCallback(', refreshPcStart);
    assert.ok(refreshPcStart > 0 && refreshPcEnd > refreshPcStart);
    const refreshPcBody = manageTab.slice(refreshPcStart, refreshPcEnd);
    assert.equal(refreshPcBody.includes('setLocalRefreshing'), false);

    // pcServerClient timeout copy has no parenthetical explanation
    const pcClient = readNorm('src/utils/pcServerClient.ts');
    assert.ok(
      pcClient.includes(
        'PC 서버 응답 시간이 초과되었습니다. 네트워크 상태나 방화벽 설정을 확인한 뒤 잠시 후 다시 시도해 주세요.'
      )
    );
    assert.equal(
      pcClient.includes('PC 서버 응답 시간이 초과되었습니다(서버 처리 지연 또는 방화벽·네트워크 지연)'),
      false
    );
  });

  it('5) Resolves Batch 20 QA warnings: settings a11y labels, zero nested-interactive, gallery WCAG AA buttons & removes unused fetchUpstreamHead', () => {
    // AdvancedCompactSettingsView & SettingsSubViews a11y labels
    const advSettings = readNorm('src/components/settings/AdvancedCompactSettingsView.tsx');
    assert.ok(advSettings.includes('aria-label={label}'));
    assert.ok(advSettings.includes('id={inputId}'));
    assert.ok(advSettings.includes('aria-label="컨텍스트 초과 정리"'));
    assert.ok(advSettings.includes('aria-label="대화 템플릿"'));

    const subViews = readNorm('src/components/settings/SettingsSubViews.tsx');
    assert.ok(subViews.includes('aria-label={label}'));
    assert.ok(subViews.includes('aria-label="채팅 글자 크기"'));
    assert.ok(subViews.includes('aria-label="채팅 줄 간격"'));

    // Zero role="button" containers nesting <button> across PersonasView, ChatWorkspace, WorkshopLorebookList & LtmConstellationView
    for (const rel of [
      'src/components/PersonasView.tsx',
      'src/components/ChatWorkspace.tsx',
      'src/components/CharacterWorkshopView.tsx',
      'src/components/WorkshopLorebookList.tsx',
      'src/components/LtmConstellationView.tsx',
    ]) {
      const src = readNorm(rel);
      assert.equal(
        src.includes('role="button"'),
        false,
        `${rel} must not contain nested role="button" containers`
      );
    }

    // UnifiedGalleryView replaces low-contrast bg-[#3B9EFF] text-white buttons with .kora-btn-primary
    const gallery = readNorm('src/components/UnifiedGalleryView.tsx');
    assert.equal(gallery.includes('bg-[#3B9EFF] hover:bg-[#2a8ff0] text-white'), false);
    assert.equal(gallery.includes('bg-[#3B9EFF] hover:bg-[#2a8ff0]'), false);
    const webUiIdx = gallery.indexOf('WebUI 열기');
    assert.ok(webUiIdx > 0);
    const webUiWindow = gallery.slice(Math.max(0, webUiIdx - 260), webUiIdx + 40);
    assert.ok(webUiWindow.includes('kora-btn-primary'));

    // Unused fetchUpstreamHead removed from componentUpdater.ts
    const updater = readNorm('src/utils/componentUpdater.ts');
    assert.equal(updater.includes('fetchUpstreamHead'), false);
  });

  it('6) Global 12-motion CSS tokens, MotionPrimitives exports, reduced-motion guards, haptics & loading skeletons remain wired', () => {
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

  it('7) RisuAI ghost update guard blocks c39132e -> c39132e updates when only builtAt changes without bundle hash diff', () => {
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
