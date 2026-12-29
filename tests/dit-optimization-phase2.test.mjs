import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const FORBIDDEN_RE = /(공식|호환판|호환|완전판|최종|완전|완벽|초고도|원본\s*기준)/;

describe('RONA-AI DiT optimization phase 2 regressions', () => {
  it('keeps Chat LLM Stop completely isolated from SD Studio image generation cancel', () => {
    const chatSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'ChatWorkspace.tsx'), 'utf8');
    const stopIdx = chatSrc.indexOf('const handleStopGeneration = () => {');
    assert.ok(stopIdx > 0, 'handleStopGeneration must exist in ChatWorkspace.tsx');
    const stopBody = chatSrc.slice(stopIdx, stopIdx + 3500);
    assert.equal(
      /cancelSdStudioGeneration|cancelHostBridgeImageGeneration/.test(stopBody),
      false,
      'Chat LLM Stop must never cancel SD Studio / Lana background image generation'
    );

    const groupSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'GroupChatView.tsx'), 'utf8');
    const groupStopIdx = groupSrc.indexOf('const handleStop = () => {');
    assert.ok(groupStopIdx > 0, 'handleStop must exist in GroupChatView.tsx');
    const groupStopBody = groupSrc.slice(groupStopIdx, groupStopIdx + 1200);
    assert.equal(
      /cancelSdStudioGeneration|cancelHostBridgeImageGeneration/.test(groupStopBody),
      false,
      'Group Chat LLM Stop must never cancel SD Studio image generation'
    );
  });

  it('exposes TAE decode mode UI, HF mirror UI, flat-decode warning toast, and clean Korean copy without forbidden words', () => {
    const modalSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'SdModelConfigModal.tsx'), 'utf8');
    assert.ok(modalSrc.includes('TAE 디코드 모드'));
    assert.ok(modalSrc.includes('프리뷰만 가속 · 원본 VAE 화질'));
    assert.ok(modalSrc.includes('고속 디코드 · TAE 출력'));
    const taeBlock = modalSrc.slice(modalSrc.indexOf('TAE 디코드 모드'), modalSrc.indexOf('TAE 디코드 모드') + 1800);
    assert.equal(FORBIDDEN_RE.test(taeBlock), false);

    const tokenCardSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'ModelHubTokenCard.tsx'), 'utf8');
    assert.ok(tokenCardSrc.includes('HuggingFace Access Token'));
    assert.equal(tokenCardSrc.includes('hfMirrorBaseUrl'), false, '미사용 hfMirrorBaseUrl은 제거되어야 함');
    assert.equal(FORBIDDEN_RE.test(tokenCardSrc), false);

    const appSrc = readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');
    assert.ok(appSrc.includes('kora:sd-flat-decode-warning'));
    assert.ok(appSrc.includes('단색(빈 화면) 출력이 감지되었습니다'));

    const validatorSrc = readFileSync(
      path.join(repoRoot, 'android', 'app', 'src', 'main', 'java', 'com', 'korastudio', 'app', 'ModelFileIntegrityValidator.java'),
      'utf8'
    );
    assert.equal(FORBIDDEN_RE.test(validatorSrc), false);
  });

  it('preserves all 4 locked native engines in rona-artifacts.lock.json and syncs package-lock.json integrity for all .rona-packages/*.tgz', () => {
    const lock = JSON.parse(readFileSync(path.join(repoRoot, 'rona-artifacts.lock.json'), 'utf8'));
    assert.equal(lock.artifacts['rona-engine-sdcpp'].version, '1.0.5');
    assert.equal(lock.artifacts['rona-engine-llamacpp'].version, '1.0.3');
    assert.equal(lock.artifacts['rona-engine-ime'].version, '1.0.0');
    assert.equal(lock.artifacts['rona-engine-litertlm'].version, '1.1.1');
    assert.equal(lock.artifacts['rona-core-image-hub'].version, '1.0.19');

    const pkgLock = JSON.parse(readFileSync(path.join(repoRoot, 'package-lock.json'), 'utf8'));
    const packages = pkgLock.packages || {};
    let checked = 0;
    for (const [k, v] of Object.entries(packages)) {
      if (!v || typeof v.resolved !== 'string' || !v.resolved.startsWith('file:.rona-packages/')) continue;
      const relFile = v.resolved.replace(/^file:/, '');
      const buf = readFileSync(path.join(repoRoot, relFile));
      const expectedIntegrity = `sha512-${crypto.createHash('sha512').update(buf).digest('base64')}`;
      assert.equal(v.integrity, expectedIntegrity, `integrity mismatch for ${k} (${relFile})`);
      checked += 1;
    }
    assert.ok(checked >= 6, `expected >= 6 local .rona-packages tarballs verified, checked ${checked}`);
  });
});
