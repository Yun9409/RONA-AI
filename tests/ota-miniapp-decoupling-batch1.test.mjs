import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BUILTIN_CARTRIDGES,
  OTA_SLOT_BY_BUILTIN_PACK_ID,
  filterVisibleOtaSlotCartridges,
} from '../src/utils/cartridgeStore.ts';
import {
  clearRonaModuleUserRemoved,
  isRonaModuleUserRemoved,
  markRonaModuleUserRemoved,
} from '../src/sdk/ronaExtensionStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function installMockLocalStorage() {
  const backing = new Map();
  globalThis.localStorage = {
    getItem(k) {
      return backing.has(String(k)) ? backing.get(String(k)) : null;
    },
    setItem(k, v) {
      backing.set(String(k), String(v));
    },
    removeItem(k) {
      backing.delete(String(k));
    },
    clear() {
      backing.clear();
    },
    key(i) {
      return Array.from(backing.keys())[i] ?? null;
    },
    get length() {
      return backing.size;
    },
  };
  return backing;
}

describe('Batch 1 OTA 미니앱 및 음성 엔진 분리 검증', () => {
  it('1) 이관된 본체 뷰(AiCoreHubView, AgentHubView, VoiceModelInstallCard)와 KoraSherpaVoiceEngine.java가 물리적으로 삭제되었다', () => {
    const removedPaths = [
      'src/components/AiCoreHubView.tsx',
      'src/components/AgentHubView.tsx',
      'src/components/VoiceModelInstallCard.tsx',
      'android/app/src/main/java/com/korastudio/app/KoraSherpaVoiceEngine.java',
    ];
    for (const rel of removedPaths) {
      assert.equal(
        existsSync(path.join(repoRoot, rel)),
        false,
        `이관된 파일은 본체에서 물리적으로 삭제되어야 합니다: ${rel}`
      );
    }

    const appGradle = readFileSync(path.join(repoRoot, 'android', 'app', 'build.gradle'), 'utf8');
    assert.ok(
      appGradle.includes('implementation "com.rona:rona-engine-asr:1.1.0"'),
      'android/app/build.gradle은 rona-engine-asr:1.1.0을 사용해야 합니다.'
    );
    assert.equal(
      appGradle.includes('compileOnly "com.github.k2-fsa.sherpa-onnx:sherpa-onnx:v2.0.3"'),
      false,
      '불필요한 sherpa-onnx compileOnly 의존성은 제거되어야 합니다.'
    );
  });

  it('2) 8개 OTA 슬롯은 미설치 시 홈에 노출되지 않고, 삭제 기록(rona_user_removed_modules_v1) 후 자동 재설치되지 않으며, 설치·활성화 시에만 노출된다', () => {
    installMockLocalStorage();

    const expectedOtaPackSlots = [
      ['pack-sd-studio', 'lana', 'rona-mod-lana'],
      ['pack-rpgmaker', 'game-player', 'rona-mod-game'],
      ['pack-locale', 'encoding-fix', 'rona-mod-encoding'],
      ['pack-media', 'media-player', 'rona-mod-media'],
      ['pack-voice-studio', 'voice-studio', 'rona-mod-voice-studio'],
      ['pack-aicore', 'aicore-lab', 'rona-mod-aicore-lab'],
      ['pack-agents', 'agent-hub', 'rona-mod-agent-hub'],
      ['pack-webui', 'webui-studio', 'rona-mod-webui-studio'],
    ];

    for (const [packId, slot] of expectedOtaPackSlots) {
      assert.equal(
        OTA_SLOT_BY_BUILTIN_PACK_ID[packId],
        slot,
        `${packId}는 OTA 슬롯 ${slot}에 매핑되어야 합니다.`
      );
      const builtinDef = BUILTIN_CARTRIDGES.find((c) => c.id === packId);
      assert.ok(builtinDef, `${packId}가 BUILTIN_CARTRIDGES에 정의되어 있어야 합니다.`);
      assert.equal(
        builtinDef.mounted,
        false,
        `${packId}의 기본 mounted 값은 false여야 합니다.`
      );
    }

    // 기존 프로필에 mounted: true가 남아 있더라도 OTA 모듈 미설치 상태면 홈 visibleCartridges에서 완전히 제외된다
    const legacyMountedAll = BUILTIN_CARTRIDGES.map((c) => ({ ...c, mounted: true }));
    const visibleWhenNoneInstalled = filterVisibleOtaSlotCartridges(legacyMountedAll, {});
    for (const [packId] of expectedOtaPackSlots) {
      assert.equal(
        visibleWhenNoneInstalled.some((c) => c.id === packId),
        false,
        `미설치 OTA 슬롯 ${packId}는 홈 visibleCartridges에 노출되면 안 됩니다.`
      );
    }

    // 개별 OTA 모듈이 설치·활성화되었을 때만 해당 슬롯 타일이 노출된다
    for (const [packId, slot, moduleId] of expectedOtaPackSlots) {
      const fakeInstalledRecord = {
        moduleId,
        packId: `pack-rona-${moduleId}`,
        name: `Test ${slot}`,
        tagline: `${slot} 태그라인`,
        mode: 'slot-override',
        slot,
        activeVersion: '1.0.0',
        enabled: true,
        versions: [],
        updatedAt: '2026-12-27T00:00:00Z',
      };
      const visibleWithOne = filterVisibleOtaSlotCartridges(BUILTIN_CARTRIDGES, {
        [slot]: fakeInstalledRecord,
      });
      assert.equal(
        visibleWithOne.some((c) => c.id === packId && c.mounted === true),
        true,
        `설치된 OTA 슬롯 ${slot}(${packId})은 홈에 노출되어야 합니다.`
      );
      for (const [otherPackId] of expectedOtaPackSlots) {
        if (otherPackId === packId) continue;
        assert.equal(
          visibleWithOne.some((c) => c.id === otherPackId),
          false,
          `설치되지 않은 다른 OTA 슬롯 ${otherPackId}는 노출되면 안 됩니다.`
        );
      }

      // 사용자가 삭제하면 rona_user_removed_modules_v1에 기록되어 자동 재설치 대상에서 차단된다
      assert.equal(isRonaModuleUserRemoved(moduleId), false);
      markRonaModuleUserRemoved(moduleId);
      assert.equal(isRonaModuleUserRemoved(moduleId), true);
      const rawRemoved = JSON.parse(
        globalThis.localStorage.getItem('rona_user_removed_modules_v1') || '[]'
      );
      assert.ok(rawRemoved.includes(moduleId));
      clearRonaModuleUserRemoved(moduleId);
      assert.equal(isRonaModuleUserRemoved(moduleId), false);
    }

    // 모듈 스토어 UI(CartridgeVaultModal) 및 ronaExtensionStore의 삭제 차단 연동 확인
    const storeSrc = readFileSync(
      path.join(repoRoot, 'src', 'sdk', 'ronaExtensionStore.ts'),
      'utf8'
    );
    assert.ok(storeSrc.includes('markRonaModuleUserRemoved(cleanId)'));
    assert.ok(storeSrc.includes('if (isRonaModuleUserRemoved(moduleId))'));

    const modalSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'CartridgeVaultModal.tsx'),
      'utf8'
    );
    for (const label of [
      '모듈 스토어',
      '전체',
      '설치됨',
      '크리에이티브',
      '음성',
      '엔진',
      '기억 · 도구',
      '엔터테인먼트',
    ]) {
      assert.ok(modalSrc.includes(label), `모듈 스토어에 '${label}' UI 요소가 있어야 합니다.`);
    }

    const appSrc = readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');
    assert.equal(appSrc.includes('AiCoreHubView'), false);
    assert.equal(appSrc.includes('AgentHubView'), false);
    assert.equal(appSrc.includes('WebUiBrowserPanel'), false);
    assert.ok(appSrc.includes('OtaSlotInstallCard'));
    assert.ok(appSrc.includes('filterVisibleOtaSlotCartridges'));
  });

  it('3) rona-artifacts.lock.json에서 rona-engine-asr만 1.1.0으로 갱신되고 다른 네이티브 엔진 핀·매니페스트 가드레일은 불변이다', () => {
    const lock = JSON.parse(
      readFileSync(path.join(repoRoot, 'rona-artifacts.lock.json'), 'utf8')
    );
    const artifacts = lock.artifacts || {};

    const asr = artifacts['rona-engine-asr'];
    assert.ok(asr, 'rona-engine-asr 항목이 존재해야 합니다.');
    assert.equal(asr.version, '1.1.0');
    const asrAar = (asr.assets || []).find((a) => a.name === 'rona-engine-asr-1.1.0.aar');
    const asrPom = (asr.assets || []).find((a) => a.name === 'rona-engine-asr-1.1.0.pom');
    assert.ok(asrAar, 'rona-engine-asr-1.1.0.aar 자산이 존재해야 합니다.');
    assert.equal(asrAar.size, 52901);
    assert.equal(
      asrAar.sha256,
      '136fcf7fca569920ba7342c5ba3679ded44a4521879fbf1a75cd930c585e739d'
    );
    assert.ok(asrPom, 'rona-engine-asr-1.1.0.pom 자산이 존재해야 합니다.');
    assert.equal(asrPom.size, 1226);
    assert.equal(
      asrPom.sha256,
      'df9043c9bf74f4fa1a090d8d96e9d6ec8dba64aa06addff4f26d39be22eb791a'
    );

    const immutablePins = {
      'rona-engine-sdcpp': '1.0.5',
      'rona-engine-llamacpp': '1.0.3',
      'rona-engine-litertlm': '1.1.1',
      'rona-engine-ime': '1.0.0',
      'rona-engine-mlkit-genai': '1.0.1',
      'rona-core-media': '1.0.10',
      'rona-mod-risu-bridge': '1.0.0',
      'rona-data-tags-kr': '1.0.0',
    };
    for (const [id, expectedVersion] of Object.entries(immutablePins)) {
      const entry = artifacts[id];
      assert.ok(entry, `${id} 핀이 유지되어야 합니다.`);
      assert.equal(
        entry.version,
        expectedVersion,
        `${id} 핀 버전(${expectedVersion})은 변경되면 안 됩니다.`
      );
    }

    const manifestXml = readFileSync(
      path.join(repoRoot, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
      'utf8'
    );
    assert.equal(
      manifestXml.includes('RECEIVE_BOOT_COMPLETED'),
      false,
      'AndroidManifest.xml에 RECEIVE_BOOT_COMPLETED 권한이 추가되면 안 됩니다.'
    );
  });
});
