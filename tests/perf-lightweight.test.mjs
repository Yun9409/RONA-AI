import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

describe('RONA-AI 경량화 설정 및 유틸리티 정적 검증', () => {
  it('vite.config.ts가 프로덕션 sourcemap을 비활성화하고 주요 벤더 manualChunks를 분리한다', () => {
    const src = readFileSync(path.join(repoRoot, 'vite.config.ts'), 'utf8');
    assert.match(src, /sourcemap\s*:\s*false/);
    assert.ok(src.includes("'react-vendor'"));
    assert.ok(src.includes("'lucide-vendor'"));
    assert.ok(src.includes("'markdown-vendor'"));
    assert.ok(src.includes("'rona-core-i18n'"));
  });

  it('android/app/build.gradle이 ko/en 리소스만 유지하고 arm64-v8a 및 안전 기본값을 보존한다', () => {
    const gradle = readFileSync(path.join(repoRoot, 'android', 'app', 'build.gradle'), 'utf8');
    assert.match(gradle, /resourceConfigurations\s*\+=\s*\[\s*['"]ko['"]\s*,\s*['"]en['"]\s*\]/);
    assert.match(gradle, /abiFilters\s+['"]arm64-v8a['"]/);
    assert.ok(gradle.includes("minifyEnabled (project.findProperty('koraMinifyEnabled')?.toBoolean() ?: false)"));
  });

  it('갤러리 그리드가 24개 단위 점진 렌더와 360px 썸네일 + loading="lazy" decoding="async"를 사용한다', () => {
    const thumbUtil = readFileSync(path.join(repoRoot, 'src', 'utils', 'galleryThumbnail.ts'), 'utf8');
    assert.match(thumbUtil, /GALLERY_PAGE_SIZE\s*=\s*24/);
    assert.match(thumbUtil, /GALLERY_THUMBNAIL_MAX_SIDE\s*=\s*360/);

    const viewSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'UnifiedGalleryView.tsx'), 'utf8');
    assert.ok(viewSrc.includes('loading="lazy"'));
    assert.ok(viewSrc.includes('decoding="async"'));
    assert.ok(viewSrc.includes('GALLERY_PAGE_SIZE'));

    const pickerSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'UnifiedGalleryPickerModal.tsx'),
      'utf8'
    );
    assert.ok(pickerSrc.includes('loading="lazy"'));
    assert.ok(pickerSrc.includes('decoding="async"'));
    assert.ok(pickerSrc.includes('GALLERY_PAGE_SIZE'));
  });

  it('visibilityPolling 유틸이 visibilityState === hidden 시 타이머를 일시 중지하고 복귀 시 재개한다', () => {
    const pollSrc = readFileSync(path.join(repoRoot, 'src', 'utils', 'visibilityPolling.ts'), 'utf8');
    assert.ok(pollSrc.includes("document.visibilityState === 'hidden'"));
    assert.ok(pollSrc.includes("addEventListener('visibilitychange'"));
    assert.ok(pollSrc.includes('clearInterval'));
  });

  it('DesktopSettingsCard가 releaseWindowOnTrayMinimize 토글과 visibilityPolling을 사용한다', () => {
    const cardSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'DesktopSettingsCard.tsx'), 'utf8');
    assert.ok(cardSrc.includes('createVisibilityAwareInterval'));
    assert.ok(cardSrc.includes('releaseWindowOnTrayMinimize'));
  });
});
