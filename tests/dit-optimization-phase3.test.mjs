import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  computeAdaptiveDitFlowShift,
  MOSS_RECOMMENDED_SLG,
  parseCustomSigmasList,
  sanitizeSdCppPromptAttention,
} from '../src/utils/sdStudioHelpers.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const FORBIDDEN_RE = /(공식|호환판|호환|완전판|최종|완전|완벽|초고도|원본\s*기준)/;

describe('RONA-AI DiT optimization phase 3 UI & surface error cleanup', () => {
  it('re-exports v1.0.12 DiT helpers cleanly via sdStudioHelpers', () => {
    assert.equal(
      sanitizeSdCppPromptAttention('(smile:1.25), (clock showing 10:30), (ISO: 400)'),
      '(smile:1.25), \\(clock showing 10:30\\), \\(ISO: 400\\)'
    );
    assert.equal(parseCustomSigmasList('qwen-image-2.1-turbo')?.length, 9);
    assert.equal(computeAdaptiveDitFlowShift(1024, 1024, 'flux'), 1.15);
    assert.deepEqual(MOSS_RECOMMENDED_SLG, {
      scale: 2.5,
      skipLayers: '22, 24, 26',
      layerStart: 0.01,
      layerEnd: 0.2,
    });
  });

  it('exposes autoFlowShift toggle and MOSS SLG quick-apply button in EngineSettingsView without forbidden words', () => {
    const settingsSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'EngineSettingsView.tsx'),
      'utf8'
    );
    const startIdx = settingsSrc.indexOf('data-testid="dit-advanced-sampling-helpers"');
    assert.ok(startIdx > 0, 'DiT advanced sampling helper block must exist');
    const endIdx = settingsSrc.indexOf('기본 Negative 프롬프트', startIdx);
    const block = settingsSrc.slice(startIdx, endIdx > startIdx ? endIdx : startIdx + 6000);
    assert.ok(block.includes('data-testid="dit-auto-flow-shift-toggle"'));
    assert.ok(block.includes('data-testid="dit-moss-slg-apply-btn"'));
    assert.ok(block.includes('MOSS 권장 SLG (scale 2.5 · layers 22, 24, 26)'));
    assert.equal(FORBIDDEN_RE.test(block), false);
  });

  it('removes raw HTTP XXX and /api/sync/ surface noise from sync, gallery, mobile node, pc server, and model hub wrappers', () => {
    const targets = [
      path.join(repoRoot, 'src', 'utils', 'ronaSyncClient.ts'),
      path.join(repoRoot, 'src', 'components', 'UnifiedGalleryView.tsx'),
      path.join(repoRoot, 'src', 'utils', 'mobileNodeClient.ts'),
      path.join(repoRoot, 'src', 'utils', 'pcServerClient.ts'),
      path.join(repoRoot, 'src', 'utils', 'modelHubAndComfy.ts'),
    ];
    for (const filePath of targets) {
      const src = readFileSync(filePath, 'utf8');
      assert.equal(
        /HTTP \$\{/.test(src),
        false,
        `raw template "HTTP \${...}" still found in ${path.basename(filePath)}`
      );
    }

    const syncSrc = readFileSync(path.join(repoRoot, 'src', 'utils', 'ronaSyncClient.ts'), 'utf8');
    assert.ok(syncSrc.includes('원격 미디어 파일을 찾을 수 없습니다'));
    assert.ok(syncSrc.includes('동기화 데이터 전송에 실패했습니다'));
    assert.ok(syncSrc.includes('갤러리 메타데이터 저장 중 서버 오류가 발생했습니다'));
    assert.ok(syncSrc.includes('원격\\s*미디어\\s*파일을\\s*찾을\\s*수\\s*없'));

    const gallerySrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'UnifiedGalleryView.tsx'),
      'utf8'
    );
    assert.ok(gallerySrc.includes("throw new Error('미디어 파일을 불러오지 못했습니다.');"));
  });
});
