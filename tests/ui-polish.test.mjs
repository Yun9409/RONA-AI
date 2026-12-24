import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  applyHomeTileOpacityCssVars,
  clampHomeTileOpacity,
  computeHomeTileOpacityCssValues,
  DEFAULT_HOME_TILE_OPACITY,
  HOME_TILE_OPACITY_STORAGE_KEY,
  loadPersistedHomeTileOpacity,
  MAX_HOME_TILE_OPACITY,
  MIN_HOME_TILE_OPACITY,
  savePersistedHomeTileOpacity,
} from '../src/utils/tileOpacity.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(String(k)) ? map.get(String(k)) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
  };
}

describe('타일 투명도(0~100%) 클램프 · 기본값 · CSS 변수 · 영속화 검증', () => {
  it('기본값은 80%이며 0~100 정수 범위로 안전하게 클램프된다', () => {
    assert.equal(DEFAULT_HOME_TILE_OPACITY, 80);
    assert.equal(MIN_HOME_TILE_OPACITY, 0);
    assert.equal(MAX_HOME_TILE_OPACITY, 100);

    assert.equal(clampHomeTileOpacity(0), 0);
    assert.equal(clampHomeTileOpacity(100), 100);
    assert.equal(clampHomeTileOpacity(80), 80);
    assert.equal(clampHomeTileOpacity(-35), 0);
    assert.equal(clampHomeTileOpacity(250), 100);
    assert.equal(clampHomeTileOpacity(42.6), 43);
    assert.equal(clampHomeTileOpacity(42.4), 42);
    assert.equal(clampHomeTileOpacity('64'), 64);
    assert.equal(clampHomeTileOpacity(undefined), 80);
    assert.equal(clampHomeTileOpacity(null), 80);
    assert.equal(clampHomeTileOpacity(''), 80);
    assert.equal(clampHomeTileOpacity(Number.NaN), 80);
    assert.equal(clampHomeTileOpacity('not-a-number'), 80);
  });

  it('0%·80%·100%에 맞는 CSS 변수와 투명 상태 플래그를 계산·주입한다', () => {
    const zero = computeHomeTileOpacityCssValues(0);
    assert.equal(zero.percent, 0);
    assert.equal(zero.opacityVar, '0%');
    assert.equal(zero.alphaVar, '0');
    assert.equal(zero.sheenAlphaVar, '0');
    assert.equal(zero.blurPxVar, '0px');
    assert.equal(zero.isTransparent, true);

    const def = computeHomeTileOpacityCssValues(80);
    assert.equal(def.percent, 80);
    assert.equal(def.opacityVar, '80%');
    assert.equal(def.alphaVar, '0.8');
    assert.equal(def.isTransparent, false);

    const solid = computeHomeTileOpacityCssValues(100);
    assert.equal(solid.percent, 100);
    assert.equal(solid.opacityVar, '100%');
    assert.equal(solid.alphaVar, '1');
    assert.equal(solid.blurPxVar, '0px');
    assert.equal(solid.isTransparent, false);

    const props = new Map();
    const fakeRoot = {
      style: {
        setProperty(name, val) {
          props.set(name, val);
        },
      },
      dataset: {},
    };

    applyHomeTileOpacityCssVars(0, fakeRoot);
    assert.equal(props.get('--rona-tile-opacity'), '0%');
    assert.equal(props.get('--rona-tile-bg-alpha'), '0');
    assert.equal(props.get('--rona-tile-sheen-alpha'), '0');
    assert.equal(props.get('--rona-tile-blur-px'), '0px');
    assert.equal(fakeRoot.dataset.tileTransparent, 'true');

    applyHomeTileOpacityCssVars(75, fakeRoot);
    assert.equal(props.get('--rona-tile-opacity'), '75%');
    assert.equal(props.get('--rona-tile-bg-alpha'), '0.75');
    assert.equal(fakeRoot.dataset.tileTransparent, 'false');
  });

  it('localStorage에 영속 저장되고 재시작 로드 시 클램프 복원된다', () => {
    const storage = createMemoryStorage();
    assert.equal(loadPersistedHomeTileOpacity(storage), 80);

    assert.equal(savePersistedHomeTileOpacity(35, storage), 35);
    assert.equal(storage.getItem(HOME_TILE_OPACITY_STORAGE_KEY), '35');
    assert.equal(loadPersistedHomeTileOpacity(storage), 35);

    assert.equal(savePersistedHomeTileOpacity(0, storage), 0);
    assert.equal(loadPersistedHomeTileOpacity(storage), 0);

    assert.equal(savePersistedHomeTileOpacity(150, storage), 100);
    assert.equal(loadPersistedHomeTileOpacity(storage), 100);

    storage.setItem(HOME_TILE_OPACITY_STORAGE_KEY, '-12');
    assert.equal(loadPersistedHomeTileOpacity(storage), 0);

    storage.setItem(HOME_TILE_OPACITY_STORAGE_KEY, 'corrupt');
    assert.equal(loadPersistedHomeTileOpacity(storage), 80);
  });
});

describe('RisuAI·Lana 아이콘 동심원 교정 및 60fps 심리스 배경 물결 정적 검증', () => {
  it('WorkspaceBrandIcon이 동심원 곡률·균일 1px 보더·Lana 무클리핑·RisuAI 시각 균형을 통일 적용한다', () => {
    const iconSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'CartridgeIcon.tsx'), 'utf8');
    const homeSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'HomeLauncher.tsx'), 'utf8');
    const navSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'AppShellNav.tsx'), 'utf8');
    const vaultSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'CartridgeVaultModal.tsx'), 'utf8');

    assert.ok(iconSrc.includes('export const WorkspaceBrandIcon'));
    assert.ok(iconSrc.includes('w-11 h-11 sm:w-12 sm:h-12 rounded-[14px]'));
    assert.ok(iconSrc.includes('object-contain'));
    assert.ok(iconSrc.includes('border border-slate-900/[0.09]'));
    assert.ok(homeSrc.includes('WorkspaceBrandIcon'));
    assert.ok(navSrc.includes('WorkspaceBrandIcon'));
    assert.ok(vaultSrc.includes('WorkspaceBrandIcon'));
    assert.ok(homeSrc.includes('kora-home-tile'));
    assert.ok(homeSrc.includes('kora-home-featured-tile'));
    assert.ok(homeSrc.includes('HomeTileOpacityControl'));
  });

  it('배경 물결이 GPU 합성 전용(translate3d/scale3d/opacity) 심리스 루프와 prefers-reduced-motion 존중을 충족한다', () => {
    const backdropSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'AmbientWaterBackdrop.tsx'),
      'utf8'
    );
    const rippleSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'DropletTransitionOverlay.tsx'),
      'utf8'
    );
    const cssSrc = readFileSync(path.join(repoRoot, 'src', 'index.css'), 'utf8');
    const appSrc = readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');

    assert.ok(backdropSrc.includes('buildSeamlessWavePath'));
    assert.ok(backdropSrc.includes('viewBox="0 0 2400 360"'));
    assert.ok(appSrc.includes('<AmbientWaterBackdrop />'));
    assert.ok(appSrc.includes('DROPLET_RIPPLE_CLEANUP_MS'));
    assert.equal(
      /lazy\(\(\)\s*=>\s*import\(['"]\.\/components\/DropletTransitionOverlay['"]\)/.test(appSrc),
      false,
      'DropletTransitionOverlay는 첫 탭 지연을 없애기 위해 즉시 임포트되어야 함'
    );

    // 심리스 -50% 루프 및 분리된 리플 스케일/페이드 키프레임 검증
    assert.ok(cssSrc.includes('@keyframes koraWaterDriftForward'));
    assert.ok(cssSrc.includes('translate3d(-50%, 0, 0)'));
    assert.ok(cssSrc.includes('@keyframes koraRippleScale'));
    assert.ok(cssSrc.includes('@keyframes koraRippleFade'));
    assert.ok(cssSrc.includes('will-change: transform'));
    assert.ok(cssSrc.includes('prefers-reduced-motion: reduce'));
    assert.ok(cssSrc.includes('animation-play-state: paused !important;'));
    assert.ok(cssSrc.includes('--rona-tile-bg-alpha'));
    assert.ok(rippleSrc.includes('DROPLET_RIPPLE_CLEANUP_MS = 960'));

    // @keyframes 블록 내부에 리페인트 유발 속성(background-position / filter / box-shadow)이 없음을 확인
    const keyframeBlocks = cssSrc.match(/@keyframes[\s\S]*?\n\}/g) || [];
    assert.ok(keyframeBlocks.length >= 6);
    for (const block of keyframeBlocks) {
      assert.equal(
        /background-position|box-shadow|filter\s*:/.test(block),
        false,
        `고비용 리페인트 속성이 @keyframes에 포함되면 안 됨:\n${block}`
      );
    }
  });

  it('수정·신규 UI 파일 및 외관 타일 설정 문구에 금지어가 포함되지 않는다', () => {
    const forbiddenRe = /(공식|호환판|호환|완전판|최종|완전|완벽|초고도|원본\s*기준)/;
    const filesToCheck = [
      'src/utils/tileOpacity.ts',
      'src/components/HomeTileOpacityControl.tsx',
      'src/components/AmbientWaterBackdrop.tsx',
      'src/components/DropletTransitionOverlay.tsx',
      'src/components/CartridgeIcon.tsx',
      'src/components/HomeLauncher.tsx',
      'src/components/AppShellNav.tsx',
    ];
    for (const rel of filesToCheck) {
      const content = readFileSync(path.join(repoRoot, rel), 'utf8');
      assert.equal(
        forbiddenRe.test(content),
        false,
        `${rel}에 금지어가 포함되어 있습니다.`
      );
    }
  });
});
