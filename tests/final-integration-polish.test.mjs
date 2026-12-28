import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BUILTIN_CARTRIDGES,
  BUILTIN_CORE_MINIAPP_IDS,
  filterVisibleOtaSlotCartridges,
  isBuiltinMiniAppInstalled,
} from '../src/utils/cartridgeStore.ts';
import {
  clearRonaModuleUserRemoved,
  markRonaModuleUserRemoved,
} from '../src/sdk/ronaExtensionStore.ts';
import {
  buildCopilotApplyFeedback,
  buildCopilotSystemPrompt,
  parseCopilotResponseSafe,
} from '../src/utils/workshopCopilot.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function installMockLocalStorage() {
  const backing = new Map();
  globalThis.localStorage = {
    getItem: (k) => (backing.has(String(k)) ? backing.get(String(k)) : null),
    setItem: (k, v) => {
      backing.set(String(k), String(v));
    },
    removeItem: (k) => {
      backing.delete(String(k));
    },
    clear: () => {
      backing.clear();
    },
    key: (i) => Array.from(backing.keys())[i] ?? null,
    get length() {
      return backing.size;
    },
  };
  return backing;
}

describe('RONA 최종 통합 작업(구조·UI·모델허브·공방 코파일럿·일상 한국어) 검증', () => {
  it('1) 본체 포함 6종 기능도 미설치/삭제 상태에서는 런처·홈 고정에서 완전히 제외된다', () => {
    installMockLocalStorage();
    for (const packId of BUILTIN_CORE_MINIAPP_IDS) {
      const def = BUILTIN_CARTRIDGES.find((c) => c.id === packId);
      assert.ok(def, `${packId}가 정의되어 있어야 합니다.`);
      assert.equal(def.mounted, false, `${packId}는 기본 미설치(false) 상태여야 합니다.`);
    }

    const visibleInitial = filterVisibleOtaSlotCartridges(BUILTIN_CARTRIDGES, {});
    for (const packId of BUILTIN_CORE_MINIAPP_IDS) {
      assert.equal(
        visibleInitial.some((c) => c.id === packId),
        false,
        `미설치 기능 ${packId}는 visibleCartridges에 노출되면 안 됩니다.`
      );
      assert.equal(isBuiltinMiniAppInstalled(BUILTIN_CARTRIDGES, packId), false);
    }

    const withWorkshopInstalled = BUILTIN_CARTRIDGES.map((c) =>
      c.id === 'pack-workshop' ? { ...c, mounted: true } : c
    );
    assert.equal(isBuiltinMiniAppInstalled(withWorkshopInstalled, 'pack-workshop'), true);
    assert.equal(
      filterVisibleOtaSlotCartridges(withWorkshopInstalled, {}).some(
        (c) => c.id === 'pack-workshop'
      ),
      true
    );

    // 사용자 삭제 마킹 시 mounted=true가 남아 있어도 즉시 차단된다
    markRonaModuleUserRemoved('pack-workshop');
    assert.equal(isBuiltinMiniAppInstalled(withWorkshopInstalled, 'pack-workshop'), false);
    assert.equal(
      filterVisibleOtaSlotCartridges(withWorkshopInstalled, {}).some(
        (c) => c.id === 'pack-workshop'
      ),
      false
    );
    clearRonaModuleUserRemoved('pack-workshop');
  });

  it('2) 스토어는 5개 서브 탭과 업데이트 동선 없이 단일 설치/제거 목록 + 새로고침/더보기 메뉴로 구성된다', () => {
    const storeSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'CartridgeVaultModal.tsx'),
      'utf8'
    );
    assert.equal(storeSrc.includes("label: '홈 배치'"), false);
    assert.equal(storeSrc.includes("value: 'shelf'"), false);
    assert.ok(storeSrc.includes('data-testid="store-unified-list"'));
    assert.equal(storeSrc.includes('data-testid="store-update-all-btn"'), false);
    assert.equal(storeSrc.includes('data-testid="store-module-web-bundle"'), false);
    assert.ok(storeSrc.includes('data-testid="store-refresh-btn"'));
    assert.ok(storeSrc.includes('data-testid="store-more-menu-btn"'));
    assert.ok(storeSrc.includes('data-testid="store-menu-web-add"'));
    assert.ok(storeSrc.includes('data-testid="store-menu-import"'));
  });

  it('3) 홈 화면은 편집 칸 없이 3개 메뉴 바(h-14, text-[15px])와 6칸 고정앱을 표시하며, 편집 모달은 미니앱 화면으로 일원화된다', () => {
    const homeSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'HomeLauncher.tsx'),
      'utf8'
    );
    const launcherSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'MiniAppsLauncherView.tsx'),
      'utf8'
    );
    assert.ok(homeSrc.includes('h-14'));
    assert.ok(homeSrc.includes('text-[15px]'));
    assert.equal(homeSrc.includes('data-testid="home-pin-edit-btn"'), false);
    assert.equal(homeSrc.includes('data-testid="home-pin-editor-modal"'), false);
    assert.ok(launcherSrc.includes('data-testid="miniapps-pin-edit-btn"'));
    assert.ok(launcherSrc.includes('data-testid="home-pin-editor-modal"'));
  });

  it('4) 설정 첫 화면은 보이스 스튜디오를 제외한 8개 하위 메뉴 행으로 통일되고, 시작 화면 설정은 삭제되었으며, 프로필 편집은 페르소나 화면에 위치한다', () => {
    const settingsHomeSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'settings', 'SettingsHomeView.tsx'),
      'utf8'
    );
    const settingsSubSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'settings', 'SettingsSubViews.tsx'),
      'utf8'
    );
    const personasSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'PersonasView.tsx'),
      'utf8'
    );
    const appSrc = readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');

    for (const label of [
      'AI 모델 설정',
      'PC 연결 · 서버',
      '기기 성능 · 하드웨어 가속',
      '고급 설정',
      '네트워크 · 권한',
      '테마 · 기본 설정',
      '채팅 출력 스타일',
      '데이터 · 백업 · 업데이트',
    ]) {
      assert.ok(settingsHomeSrc.includes(label), `설정 첫 화면에 '${label}' 메뉴가 있어야 합니다.`);
    }
    assert.equal(settingsHomeSrc.includes('보이스 스튜디오'), false);
    assert.equal(settingsHomeSrc.includes('보이스 설정'), false);
    assert.equal(settingsHomeSrc.includes('data-settings-row="voice"'), false);
    assert.equal(settingsHomeSrc.includes('프로필 편집'), false);
    assert.equal(settingsHomeSrc.includes('시작 화면'), false);
    assert.equal(settingsSubSrc.includes('시작 화면'), false);
    assert.equal(settingsHomeSrc.includes('role="switch"'), false);
    assert.ok(appSrc.includes("useState<AppTab>('home')"));
    assert.ok(personasSrc.includes('내 페르소나'));
    assert.ok(personasSrc.includes('ProfileEditView'));
  });

  it('5) 프리셋 탭 순서가 샘플링 | 토글 | 블록 | 정규식 | 출력 규칙 순이다', () => {
    const presetSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'PresetManagerView.tsx'),
      'utf8'
    );
    const idxSampling = presetSrc.indexOf("label: '샘플링'");
    const idxToggles = presetSrc.indexOf("label: '토글'");
    const idxBlocks = presetSrc.indexOf("label: '블록'");
    const idxRegex = presetSrc.indexOf("label: '정규식'");
    const idxRules = presetSrc.indexOf("label: '출력 규칙'");
    assert.ok(
      idxSampling > 0 &&
        idxSampling < idxToggles &&
        idxToggles < idxBlocks &&
        idxBlocks < idxRegex &&
        idxRegex < idxRules,
      '프리셋 탭 순서가 샘플링 -> 토글 -> 블록 -> 정규식 -> 출력 규칙이어야 합니다.'
    );
  });

  it('6) 모델 허브 이미지는 원본 비율(w-full h-auto block)을 사용하고 구형 INT8 경고가 완전히 삭제되었다', () => {
    const hubSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'ModelHubPanel.tsx'),
      'utf8'
    );
    assert.ok(hubSrc.includes('w-full h-auto block'));
    assert.equal(hubSrc.includes('INT8 모델 주의'), false);
    assert.equal(hubSrc.includes('INT8 비권장'), false);
    assert.equal(hubSrc.includes('isInt8CivitaiFile'), false);
  });

  it('7) 공방 AI 상담 프롬프트·파서가 fixedPrompt/lorebook 및 모든 별칭 키를 정규화하고 요약 피드백을 생성한다', () => {
    const sys = buildCopilotSystemPrompt({
      mode: 'create',
      outputLanguage: '한국어',
      hasActiveProposal: false,
    });
    assert.ok(sys.includes('fixedPrompt'));
    assert.ok(sys.includes('"lorebook"'));
    assert.ok(sys.includes('"enabled":true'));

    // Case A: flat JSON with authorNote + loreEntries
    const flatParsed = parseCopilotResponseSafe(
      JSON.stringify({
        name: '세라',
        description: '별빛 도서관의 사서',
        personality: '차분하고 다정함',
        firstMessage: '어서 오세요, {{user}}님.',
        scenario: '밤늦은 도서관',
        authorNote: '항상 존댓말을 유지하며 고대 서적에 대한 지식을 자연스럽게 언급한다.',
        loreEntries: [
          {
            title: '별빛 도서관',
            keywords: ['도서관', '별빛'],
            description: '시간이 멈춘 고대 마법 도서관',
            enabled: true,
          },
          {
            name: '금서 구역',
            keys: '금서, 지하',
            content: '허가된 사서만 출입 가능',
          },
        ],
      }),
      'create'
    );
    assert.equal(flatParsed.proposal?.character?.name, '세라');
    assert.equal(
      flatParsed.proposal?.character?.fixedPrompt,
      '항상 존댓말을 유지하며 고대 서적에 대한 지식을 자연스럽게 언급한다.'
    );
    assert.equal(
      flatParsed.proposal?.character?.systemPrompt,
      flatParsed.proposal?.character?.fixedPrompt
    );
    assert.equal(flatParsed.proposal?.lorebooks?.length, 2);
    assert.deepEqual(flatParsed.proposal?.lorebooks?.[0].keys, ['도서관', '별빛']);
    assert.equal(flatParsed.proposal?.lorebooks?.[0].enabled, true);

    // Case B: nested proposal.character.characterPrompt + worldInfo.entries object
    const nestedParsed = parseCopilotResponseSafe(
      JSON.stringify({
        reply: '초안을 준비했습니다.',
        proposal: {
          summary: '노아 설정안',
          character: {
            mode: 'update',
            name: '노아',
            characterPrompt: '냉정하지만 {{user}}에게는 은근히 약한 태도를 보인다.',
            worldInfo: {
              entries: {
                '0': {
                  comment: '아카데미 중앙탑',
                  key: ['중앙탑', '시계탑'],
                  entry: '매 정각마다 마력 종이 울린다.',
                },
              },
            },
          },
        },
      }),
      'update'
    );
    assert.equal(
      nestedParsed.proposal?.character?.systemPrompt,
      '냉정하지만 {{user}}에게는 은근히 약한 태도를 보인다.'
    );
    assert.equal(nestedParsed.proposal?.lorebooks?.length, 1);
    assert.equal(nestedParsed.proposal?.lorebooks?.[0].name, '아카데미 중앙탑');

    assert.equal(
      buildCopilotApplyFeedback({ hasFixedPrompt: true, loreCount: 3 }),
      '고정 프롬프트 반영됨 · 로어북 3개 반영됨'
    );
  });

  it('8) 사용자 UI 컴포넌트에 내부 개발 용어가 노출되지 않는다', () => {
    const uiFiles = [
      'src/components/CartridgeVaultModal.tsx',
      'src/components/HomeLauncher.tsx',
      'src/components/MiniAppsLauncherView.tsx',
      'src/components/PersonasView.tsx',
      'src/components/OtaSlotInstallCard.tsx',
      'src/components/settings/SettingsHomeView.tsx',
      'src/components/settings/SettingsSubViews.tsx',
      'src/components/settings/MiniAppPermissionsView.tsx',
      'src/components/settings/InferenceEquipView.tsx',
      'src/components/settings/AdvancedCompactSettingsView.tsx',
    ];
    const forbiddenRe = /본체|내장|분리 모듈|백엔드|프론트엔드|백·프론트|\bOTA\b|카트리지|슬롯|훅/;
    for (const rel of uiFiles) {
      const lines = readFileSync(path.join(repoRoot, rel), 'utf8').split(/\r?\n/);
      for (const [idx, line] of lines.entries()) {
        const trimmed = line.trim();
        if (
          trimmed.startsWith('//') ||
          trimmed.startsWith('*') ||
          trimmed.startsWith('{/*') ||
          trimmed.startsWith('import ')
        ) {
          continue;
        }
        assert.equal(
          forbiddenRe.test(trimmed),
          false,
          `${rel}:${idx + 1} 에 내부 용어가 남아 있습니다: ${trimmed}`
        );
      }
    }
  });
});
