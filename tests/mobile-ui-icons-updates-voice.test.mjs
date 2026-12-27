import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_HOME_PINNED_APPS } from '../src/utils/miniAppLauncherStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(repoRoot, '..');

describe('모바일 홈 6칸 고정·스퀘어클 아이콘 통일·런처 직접 업데이트·보이스 스튜디오 정상화 검증', () => {
  it('1) 홈 고정앱은 6칸(6/6)으로 확장되고 편집 칸이 제거되며 미니앱 편집 모달로 일원화된다', () => {
    assert.equal(MAX_HOME_PINNED_APPS, 6);
    const homeSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'HomeLauncher.tsx'), 'utf8');
    const launcherSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'MiniAppsLauncherView.tsx'),
      'utf8'
    );

    assert.equal(homeSrc.includes('home-pin-edit-btn'), false, '홈 화면에서 편집 칸은 제거되어야 합니다.');
    assert.equal(homeSrc.includes('home-pin-editor-modal'), false, '홈 고정앱 편집 모달은 미니앱 화면으로 일원화되어야 합니다.');
    assert.ok(launcherSrc.includes('data-testid="home-pin-editor-modal"'));
    assert.ok(launcherSrc.includes('moveHomePinnedApp'));
    assert.ok(launcherSrc.includes('MAX_HOME_PINNED_APPS'));
  });

  it('2) 홈·미니앱 아이콘은 외부 흰 배경/이중 테두리 없이 아로나·프라나 투명 스퀘어클 규격으로 통일된다', () => {
    const iconSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'CartridgeIcon.tsx'), 'utf8');
    const homeSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'HomeLauncher.tsx'), 'utf8');
    const launcherSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'MiniAppsLauncherView.tsx'),
      'utf8'
    );

    // RisuAI는 꽉 찬 사각 그라데이션 PNG 대신 투명 스퀘어클 테두리 + 원뿔 심볼로 렌더링
    assert.ok(iconSrc.includes('RisuConeSymbol'));
    assert.ok(iconSrc.includes("if (variant === 'risu')"));
    assert.ok(iconSrc.includes('launcher4'));
    assert.ok(iconSrc.includes('launcher5'));

    // 홈 화면 고정앱 아이콘 바깥에 불투명 rona-glass-interactive 사각 박스 금지
    const homePinnedSection = homeSrc.slice(
      homeSrc.indexOf('data-testid="home-pinned-apps"'),
      homeSrc.indexOf('aria-label="홈 메뉴"')
    );
    assert.equal(
      homePinnedSection.includes('rona-glass-interactive'),
      false,
      '홈 고정앱 아이콘 바깥에 흰 배경(rona-glass-interactive) 박스가 남아 있으면 안 됩니다.'
    );
    assert.ok(homePinnedSection.includes('WorkspaceOutlineIcon'));
    assert.ok(homePinnedSection.includes('WorkspaceBrandIcon'));

    // 미니앱 목록 아이콘 바깥에 이중 테두리/그라데이션 래퍼 금지
    assert.equal(
      launcherSrc.includes('${pack.accent}2e'),
      false,
      '미니앱 아이콘 바깥 이중 테두리/그라데이션 래퍼가 남아 있으면 안 됩니다.'
    );
    assert.equal(
      launcherSrc.includes('${sub.accent}2e'),
      false,
      '폴더 내 미니앱 아이콘 바깥 이중 테두리 래퍼가 남아 있으면 안 됩니다.'
    );
    assert.ok(launcherSrc.includes('WorkspaceOutlineIcon'));
    assert.ok(launcherSrc.includes('WorkspaceBrandIcon'));
  });

  it('3) 미니앱 목록에서 스토어 진입 없이 업데이트 배지·헤더 원탭 업데이트·길게 누르기 개별 업데이트를 지원한다', () => {
    const launcherSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'MiniAppsLauncherView.tsx'),
      'utf8'
    );
    assert.ok(launcherSrc.includes('resolveInstalledMiniAppUpdates'));
    assert.ok(launcherSrc.includes('data-testid="miniapps-update-all-btn"'));
    assert.ok(launcherSrc.includes('data-testid="miniapps-refresh-updates-btn"'));
    assert.ok(launcherSrc.includes('data-testid="miniapps-single-update-btn"'));
    assert.ok(launcherSrc.includes('launcher-update-badge-'));
    assert.ok(launcherSrc.includes('업데이트 (${updateCount})'));
  });

  it('4) 모바일 보이스 스튜디오는 실행 위치 선택·기기별 모델 분리·데스크톱 전용 경로·접이식 모델 관리·중복 제거를 충족한다', () => {
    const voiceAppPath = path.join(workspaceRoot, 'rona-mod-voice-studio', 'src', 'App.tsx');
    const voiceSrc = readFileSync(voiceAppPath, 'utf8');

    // 실행 위치 선택 UI 및 1줄 쉬운 설명
    assert.ok(voiceSrc.includes('data-testid="voice-studio-execution-target"'));
    assert.ok(voiceSrc.includes('목소리 생성 위치'));
    assert.ok(voiceSrc.includes('이 폰에서 생성'));
    assert.ok(voiceSrc.includes('폰 자체 기능으로 오프라인에서도 바로 목소리를 만듭니다.'));
    assert.ok(voiceSrc.includes('연결된 PC에서 생성'));
    assert.ok(voiceSrc.includes('연결된 PC의 성능으로 더 빠르게 목소리를 만듭니다.'));

    // 모바일 온디바이스 전용 카드 및 접이식 모델 관리 + 1줄 역할 설명
    assert.ok(voiceSrc.includes('data-testid="voice-studio-device-env-card"'));
    assert.ok(voiceSrc.includes('data-testid="voice-studio-engine-models-accordion"'));
    assert.ok(voiceSrc.includes('음성 엔진 · 모델 관리'));
    assert.ok(voiceSrc.includes('describeVoiceModelRole'));
    assert.ok(voiceSrc.includes('audio.cpp'));
    assert.ok(voiceSrc.includes('sherpa'));
    assert.ok(voiceSrc.includes('silero'));

    // Windows 경로 및 폴더 열기 버튼은 PC 데스크톱 앱(isDesktopApp)에서만 노출
    assert.ok(voiceSrc.includes('isDesktopApp && pcBankFolderPath'));
    assert.ok(voiceSrc.includes('isDesktopApp && model.path'));

    // 중복 '문장 읽어보기' 카드 제거 확인 (버튼 UI에 1회만 존재)
    const speakBtnMatches = voiceSrc.match(/<span>문장 읽어보기<\/span>/g) || [];
    assert.equal(
      speakBtnMatches.length,
      1,
      `문장 읽어보기 버튼이 중복 렌더링되면 안 됩니다 (현재 ${speakBtnMatches.length}개)`
    );
  });

  it('5) 수정된 UI 파일에 내부·개발 용어 및 금지 문구가 노출되지 않는다', () => {
    const forbiddenRe = /무료|0크레딧|본체|내장|분리 모듈|백·프론트|\bOTA\b|카트리지|슬롯|훅/;
    const targets = [
      path.join(repoRoot, 'src', 'components', 'HomeLauncher.tsx'),
      path.join(repoRoot, 'src', 'components', 'MiniAppsLauncherView.tsx'),
      path.join(repoRoot, 'src', 'components', 'CartridgeIcon.tsx'),
      path.join(workspaceRoot, 'rona-mod-voice-studio', 'src', 'App.tsx'),
      path.join(workspaceRoot, 'rona-mod-voice-studio', 'manifest.json'),
    ];
    for (const filePath of targets) {
      const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
      for (const [idx, line] of lines.entries()) {
        const trimmed = line.trim();
        if (
          trimmed.startsWith('//') ||
          trimmed.startsWith('*') ||
          trimmed.startsWith('{/*') ||
          trimmed.startsWith('import ') ||
          trimmed.startsWith('"slot"')
        ) {
          continue;
        }
        assert.equal(
          forbiddenRe.test(trimmed),
          false,
          `${path.basename(filePath)}:${idx + 1} 에 금지 문구가 남아 있습니다: ${trimmed}`
        );
      }
    }
  });
});
