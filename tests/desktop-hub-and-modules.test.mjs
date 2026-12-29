import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import {
  fetchCivitaiModelPageDetail,
  fetchCivitaiModelVersionDetail,
  fetchHuggingFaceModelPageDetail,
  fetchHuggingFaceRepoFiles,
  searchCivitaiModelsPage,
  searchHuggingFaceModelsPage,
  syncCivitaiBaseModelsFromEnums,
  verifyCivitaiApiKey,
  verifyHuggingFaceToken,
} from '../src/utils/modelHubAndComfy.ts';
import {
  clearRonaModuleUserRemoved,
  getInstalledRonaModules,
  getUserRemovedRonaModules,
  installRonaModuleFromOta,
  isRonaModuleUserRemoved,
  markRonaModuleUserRemoved,
  uninstallRonaModule,
} from '../src/sdk/ronaExtensionStore.ts';
import { syncDesktopBundledMiniApps } from '../src/utils/desktopBridgeAdapter.ts';
import { ALL_SYNC_NAMESPACES } from '../src/utils/ronaSyncClient.ts';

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
    clear() {
      map.clear();
    },
  };
}

function makeDummyModuleZip(id, name, version, slot) {
  const manifest = JSON.stringify({
    id,
    name,
    version,
    mode: 'slot-override',
    slot,
    entry: 'index.html',
  });
  return zipSync({
    'manifest.json': strToU8(manifest),
    'index.html': strToU8(`<!doctype html><html><body>${name} v${version}</body></html>`),
  });
}

describe('Electron Desktop 모델 허브 desktop:http-fetch IPC 통일 검증', () => {
  it('HuggingFace·Civitai 검색/상세/파일/버전/열거형 API가 모두 bridge.httpFetch IPC를 우선 사용한다', async () => {
    const ipcCalls = [];
    const origWindow = globalThis.window;
    const origLocalStorage = globalThis.localStorage;
    const origFetch = globalThis.fetch;

    const memStorage = createMemoryStorage();
    globalThis.localStorage = memStorage;

    const mockHttpFetch = async (req) => {
      ipcCalls.push({ url: req.url, method: req.method || 'GET', headers: req.headers || {} });
      if (req.url.includes('huggingface.co/api/whoami-v2')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          contentType: 'application/json',
          headers: { 'content-type': 'application/json' },
          text: JSON.stringify({ name: 'hf_tester', fullname: 'HF Tester' }),
          isBinary: false,
        };
      }
      if (req.url.includes('civitai.com/api/v1/me')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          contentType: 'application/json',
          headers: { 'content-type': 'application/json' },
          text: JSON.stringify({ id: 77, username: 'civit_tester' }),
          isBinary: false,
        };
      }
      if (req.url.includes('huggingface.co/api/models?')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          contentType: 'application/json',
          headers: {
            'content-type': 'application/json',
            link: '<https://huggingface.co/api/models?cursor=next_abc>; rel="next"',
          },
          text: JSON.stringify([
            {
              id: 'unsloth/Qwen3-8B-GGUF',
              downloads: 50000,
              likes: 420,
              tags: ['gguf', 'text-generation'],
              pipeline_tag: 'text-generation',
              lastModified: '2026-12-20T00:00:00Z',
            },
          ]),
          isBinary: false,
        };
      }
      if (req.url.includes('huggingface.co/api/models/unsloth/Qwen3-8B-GGUF?blobs=true')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          contentType: 'application/json',
          headers: { 'content-type': 'application/json' },
          text: JSON.stringify({
            tags: ['gguf'],
            siblings: [{ rfilename: 'Qwen3-8B-Q4_K_M.gguf', size: 4_800_000_000 }],
          }),
          isBinary: false,
        };
      }
      if (req.url.includes('huggingface.co/api/models/unsloth/Qwen3-8B-GGUF')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          contentType: 'application/json',
          headers: { 'content-type': 'application/json' },
          text: JSON.stringify({
            author: 'unsloth',
            pipeline_tag: 'text-generation',
            tags: ['gguf'],
            lastModified: '2026-12-20T00:00:00Z',
          }),
          isBinary: false,
        };
      }
      if (req.url.includes('huggingface.co/unsloth/Qwen3-8B-GGUF/raw/main/README.md')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          contentType: 'text/plain',
          headers: { 'content-type': 'text/plain' },
          text: '---\nlicense: apache-2.0\n---\n# Qwen3 GGUF\n테스트 모델 카드',
          isBinary: false,
        };
      }
      if (req.url.includes('civitai.com/api/v1/models?')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          contentType: 'application/json',
          headers: { 'content-type': 'application/json' },
          text: JSON.stringify({
            metadata: { nextCursor: 'c_next_1' },
            items: [
              {
                id: 9001,
                name: 'Illustrious Sample',
                type: 'Checkpoint',
                nsfw: false,
                tags: ['anime'],
                creator: { username: 'maker1' },
                stats: { downloadCount: 12345, thumbsUpCount: 321 },
                modelVersions: [
                  {
                    id: 90011,
                    name: 'v1.0',
                    baseModel: 'Illustrious',
                    publishedAt: '2026-12-01T00:00:00Z',
                    files: [
                      {
                        id: 1,
                        name: 'illustrious_sample.safetensors',
                        sizeKB: 6500000,
                        downloadUrl: 'https://civitai.com/api/download/models/90011',
                        primary: true,
                      },
                    ],
                  },
                ],
              },
            ],
          }),
          isBinary: false,
        };
      }
      if (req.url.includes('civitai.com/api/v1/models/9001')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          contentType: 'application/json',
          headers: { 'content-type': 'application/json' },
          text: JSON.stringify({
            id: 9001,
            name: 'Illustrious Sample',
            type: 'Checkpoint',
            creator: { username: 'maker1' },
            description: '<p>모델 설명</p>',
            modelVersions: [
              {
                id: 90011,
                name: 'v1.0',
                baseModel: 'Illustrious',
                publishedAt: '2026-12-01T00:00:00Z',
                description: '<p>버전 설명</p>',
              },
            ],
          }),
          isBinary: false,
        };
      }
      if (req.url.includes('civitai.com/api/v1/model-versions/90012')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          contentType: 'application/json',
          headers: { 'content-type': 'application/json' },
          text: JSON.stringify({
            id: 90012,
            name: 'v2.0',
            baseModel: 'Illustrious',
            publishedAt: '2026-12-10T00:00:00Z',
            description: '<p>v2 설명</p>',
            trainedWords: ['anime_style'],
          }),
          isBinary: false,
        };
      }
      if (req.url.includes('civitai.com/api/v1/enums')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          contentType: 'application/json',
          headers: { 'content-type': 'application/json' },
          text: JSON.stringify({ ActiveBaseModel: ['Illustrious', 'NoobAI'] }),
          isBinary: false,
        };
      }
      return {
        ok: false,
        status: 404,
        statusText: 'Not Found',
        contentType: 'application/json',
        headers: {},
        text: '',
        isBinary: false,
      };
    };

    globalThis.window = {
      location: { href: 'rona-desktop://app/' },
      localStorage: memStorage,
      dispatchEvent: () => true,
      ronaDesktop: {
        isDesktop: true,
        platform: 'win32',
        httpFetch: mockHttpFetch,
      },
    };

    try {
      const hfTok = await verifyHuggingFaceToken('hf_test_123');
      assert.equal(hfTok.ok, true);
      const civTok = await verifyCivitaiApiKey('civ_test_123');
      assert.equal(civTok.ok, true);

      const hfPage = await searchHuggingFaceModelsPage({
        query: 'qwen3',
        filter: 'gguf',
        hfToken: 'hf_test_123',
      });
      assert.equal(hfPage.items.length, 1);
      assert.equal(hfPage.items[0].repoId, 'unsloth/Qwen3-8B-GGUF');
      assert.equal(hfPage.nextCursor, 'next_abc');

      const hfFiles = await fetchHuggingFaceRepoFiles('unsloth/Qwen3-8B-GGUF', 'hf_test_123', 'gguf');
      assert.equal(hfFiles.length, 1);
      assert.equal(hfFiles[0].path, 'Qwen3-8B-Q4_K_M.gguf');

      const hfDetail = await fetchHuggingFaceModelPageDetail('unsloth/Qwen3-8B-GGUF', 'hf_test_123');
      assert.equal(hfDetail.author, 'unsloth');
      assert.equal(hfDetail.license, 'apache-2.0');

      const civPage = await searchCivitaiModelsPage({
        query: 'illustrious',
        type: 'Checkpoint',
        civitaiToken: 'civ_test_123',
      });
      assert.equal(civPage.items.length, 1);
      assert.equal(civPage.items[0].id, 9001);
      assert.equal(civPage.nextCursor, 'c_next_1');

      const civDetail = await fetchCivitaiModelPageDetail(9001, 'civ_test_123');
      assert.equal(civDetail.name, 'Illustrious Sample');

      const civVer = await fetchCivitaiModelVersionDetail(90012, 'civ_test_123');
      assert.equal(civVer?.id, 90012);
      assert.deepEqual(civVer?.trainedWords, ['anime_style']);

      const enums = await syncCivitaiBaseModelsFromEnums('civ_test_123', true);
      assert.ok(enums.includes('Illustrious'));

      // 모든 모델 허브 외부 API가 bridge.httpFetch IPC를 통과했는지 검증
      assert.ok(ipcCalls.some((c) => c.url.includes('huggingface.co/api/models?')));
      assert.ok(ipcCalls.some((c) => c.url.includes('huggingface.co/api/models/unsloth/Qwen3-8B-GGUF?blobs=true')));
      assert.ok(ipcCalls.some((c) => c.url.includes('huggingface.co/unsloth/Qwen3-8B-GGUF/raw/main/README.md')));
      assert.ok(ipcCalls.some((c) => c.url.includes('civitai.com/api/v1/models?')));
      assert.ok(ipcCalls.some((c) => c.url.includes('civitai.com/api/v1/models/9001')));
      assert.ok(ipcCalls.some((c) => c.url.includes('civitai.com/api/v1/model-versions/90012')));
      assert.ok(ipcCalls.some((c) => c.url.includes('civitai.com/api/v1/enums')));
    } finally {
      globalThis.window = origWindow;
      globalThis.localStorage = origLocalStorage;
      globalThis.fetch = origFetch;
    }
  });
});

describe('PC 번들 모듈 사용자 [제거] 영구 제외 및 RONA Sync 분리 검증', () => {
  it('제거된 모듈 ID는 로컬 제외 목록에 기록되고, 재시작·업데이트 자동 번들 설치에서 절대 재설치되지 않는다', async () => {
    const origWindow = globalThis.window;
    const origLocalStorage = globalThis.localStorage;
    const origFetch = globalThis.fetch;
    const memStorage = createMemoryStorage();
    globalThis.localStorage = memStorage;

    const fetchedZipPaths = [];
    const gameZip = makeDummyModuleZip('rona-mod-game', '게임', '1.0.8', 'game-player');
    const lanaZip = makeDummyModuleZip('rona-mod-lana', 'Lana', '1.1.26', 'lana');

    globalThis.window = {
      location: { href: 'rona-desktop://app/' },
      localStorage: memStorage,
      dispatchEvent: () => true,
      ronaDesktop: { isDesktop: true, platform: 'win32' },
    };

    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s === '/desktop-modules/catalog.json') {
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            modules: [
              { id: 'rona-mod-game', name: '게임', version: '1.0.8', slot: 'game-player', zipPath: '/desktop-modules/rona-mod-game.zip' },
              { id: 'rona-mod-lana', name: 'Lana', version: '1.1.26', slot: 'lana', zipPath: '/desktop-modules/rona-mod-lana.zip' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      fetchedZipPaths.push(s);
      if (s.includes('rona-mod-game.zip')) return new Response(gameZip, { status: 200 });
      if (s.includes('rona-mod-lana.zip')) return new Response(lanaZip, { status: 200 });
      return new Response('', { status: 404 });
    };

    try {
      // 사용자가 게임 모듈을 제거했다고 표시
      markRonaModuleUserRemoved('rona-mod-game');
      assert.equal(isRonaModuleUserRemoved('rona-mod-game'), true);
      assert.deepEqual(getUserRemovedRonaModules(), ['rona-mod-game']);

      // 앱 재시작/업데이트 시 번들 동기화 실행 -> rona-mod-game.zip은 fetch조차 하지 않음
      await syncDesktopBundledMiniApps();
      assert.equal(
        fetchedZipPaths.some((p) => p.includes('rona-mod-game.zip')),
        false,
        '사용자가 제거한 번들 모듈은 자동 설치를 시도하면 안 됨'
      );
      assert.equal(
        fetchedZipPaths.some((p) => p.includes('rona-mod-lana.zip')),
        true,
        '제거하지 않은 번들 모듈은 정상 동기화되어야 함'
      );

      // 사용자가 직접 [설치]로 제외 목록 해제 확인
      clearRonaModuleUserRemoved('rona-mod-game');
      assert.equal(isRonaModuleUserRemoved('rona-mod-game'), false);

      // RONA Sync 네임스페이스에 모듈 레지스트리가 포함되지 않음을 검증
      assert.equal(ALL_SYNC_NAMESPACES.includes('modules'), false);
      assert.equal(typeof uninstallRonaModule, 'function');
      assert.equal(typeof installRonaModuleFromOta, 'function');
      assert.equal(typeof getInstalledRonaModules, 'function');
    } finally {
      globalThis.window = origWindow;
      globalThis.localStorage = origLocalStorage;
      globalThis.fetch = origFetch;
    }
  });
});

describe('Android 모바일 노드 공유 영구 유지 · 자동 복원 및 절대 수칙 검증', () => {
  it('RonaMobileNodeServer·KoraOnDevicePlugin·KoraKeepAliveService·MainActivity 영구 ON 복원 및 AndroidManifest RECEIVE_BOOT_COMPLETED 미추가 검증', () => {
    const mobileNodeSrc = readFileSync(
      path.join(repoRoot, 'android', 'app', 'src', 'main', 'java', 'com', 'korastudio', 'app', 'RonaMobileNodeServer.java'),
      'utf8'
    );
    const pluginSrc = readFileSync(
      path.join(repoRoot, 'android', 'app', 'src', 'main', 'java', 'com', 'korastudio', 'app', 'KoraOnDevicePlugin.java'),
      'utf8'
    );
    const keepAliveSrc = readFileSync(
      path.join(repoRoot, 'android', 'app', 'src', 'main', 'java', 'com', 'korastudio', 'app', 'KoraKeepAliveService.java'),
      'utf8'
    );
    const manifestSrc = readFileSync(
      path.join(repoRoot, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
      'utf8'
    );

    assert.ok(mobileNodeSrc.includes('mobile_node_enabled_v1'));
    assert.ok(mobileNodeSrc.includes('mobile_node_port_v1'));
    assert.ok(mobileNodeSrc.includes('isPersistedEnabled'));
    assert.ok(mobileNodeSrc.includes('setPersistedEnabled'));
    assert.ok(pluginSrc.includes('restoreMobileNodeIfPersistedEnabled'));
    assert.ok(pluginSrc.includes('handleOnResume'));
    assert.ok(keepAliveSrc.includes('RonaMobileNodeServer.setPersistedEnabled(getApplicationContext(), false)'));
    assert.equal(
      manifestSrc.includes('RECEIVE_BOOT_COMPLETED'),
      false,
      'AndroidManifest.xml에 RECEIVE_BOOT_COMPLETED 권한을 추가하면 안 됨'
    );
  });
});

describe('RisuAI 데스크톱 /risu/ 로드 · 원본 아이콘 · Hexagon 프리필 기본값 검증', () => {
  it('RisuAI 원본 로컬 아이콘(public/icons/risuai-logo.png)이 존재하고 cartridgeStore/HomeLauncher/AppShellNav/CartridgeVaultModal에 연결된다', () => {
    const iconPath = path.join(repoRoot, 'public', 'icons', 'risuai-logo.png');
    const iconBytes = readFileSync(iconPath);
    assert.ok(iconBytes.length > 1000, 'risuai-logo.png 파일이 비어 있으면 안 됨');
    assert.deepEqual(
      Array.from(iconBytes.subarray(0, 8)),
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      'risuai-logo.png는 유효한 PNG여야 함'
    );

    const cartridgeSrc = readFileSync(path.join(repoRoot, 'src', 'utils', 'cartridgeStore.ts'), 'utf8');
    const homeSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'HomeLauncher.tsx'), 'utf8');
    const navSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'AppShellNav.tsx'), 'utf8');
    const vaultSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'CartridgeVaultModal.tsx'), 'utf8');

    assert.ok(cartridgeSrc.includes("RISU_ICON_PATH = '/icons/risuai-logo.png'"));
    assert.ok(cartridgeSrc.includes('iconDataUrl: RISU_ICON_PATH'));
    assert.ok(homeSrc.includes('getBuiltinCartridgeIconPath'));
    assert.ok(navSrc.includes('getBuiltinCartridgeIconPath'));
    assert.ok(vaultSrc.includes('WorkspaceBrandIcon') || vaultSrc.includes('getBuiltinCartridgeIconPath'));
  });

  it('RisuFullMiniApp.tsx는 데스크톱 앱에서 Android 전용 누락 문구로 빠지지 않고 /risu/를 no-store로 탐지한다', () => {
    const risuSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'RisuFullMiniApp.tsx'), 'utf8');
    assert.ok(risuSrc.includes('isDesktopApp'));
    assert.ok(risuSrc.includes("cache: 'no-store'"));
    assert.ok(risuSrc.includes('supportsOnDemandRisu') || risuSrc.includes('isDesktop ? ('));
    assert.equal(
      risuSrc.includes('RisuAI 번들은 Android APK 빌드 시'),
      false,
      'Android 전용 누락 안내 문구가 데스크톱에 노출되면 안 됨'
    );
  });

  it('모바일 BigMoeOnEdge는 제거되고 Hexagon NPU·models_fast 고아 복구·PC BigMoeOnEdge CUDA UI가 유지되며 금지어가 없다', () => {
    const defaultsSrc = readFileSync(path.join(repoRoot, 'src', 'data', 'defaults.ts'), 'utf8');
    const hexSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'HexagonMoeSettingsModule.tsx'), 'utf8');
    const hwHubSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'HwAccelHubView.tsx'), 'utf8');
    const bridgeSrc = readFileSync(path.join(repoRoot, 'src', 'utils', 'nativeBridge.ts'), 'utf8');
    const routingSrc = readFileSync(path.join(repoRoot, 'src', 'utils', 'pcServerRouting.ts'), 'utf8');
    const javaSrc = readFileSync(
      path.join(repoRoot, 'android', 'app', 'src', 'main', 'java', 'com', 'korastudio', 'app', 'KoraOnDevicePlugin.java'),
      'utf8'
    );
    const workflowSrc = readFileSync(path.join(repoRoot, '.github', 'workflows', 'build-android-apk.yml'), 'utf8');
    const adminCardsSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'PcServerAdminCards.tsx'), 'utf8');
    const pcPanelSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'PcServerSettingsPanel.tsx'), 'utf8');
    const serverHubSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'ServerHubView.tsx'), 'utf8');

    // 모바일 BigMoeOnEdge 제거 확인
    assert.equal(/bmoePrefillDevice|bmoeCacheMb|localLlmEngine/.test(defaultsSrc), false);
    assert.equal(/bmoe|models_fast|o_direct|moe-stream|moe-cache|drop-cold-experts|prefill-device/i.test(hexSrc), false);
    assert.equal(/startBmoe|probeBmoe|migrateModelToFastStorage|clearBmoeCachedPlan/.test(bridgeSrc), false);
    assert.equal(/ensureBmoeLoadedWithLiveStatus|activeExternalBmoeRoute/.test(routingSrc), false);
    assert.equal(/libbmoe_server\.so|BmoeCorsProxy|probeBmoeServer|migrateModelToFastStorage/.test(javaSrc), false);
    assert.equal(/libbmoe_server\.so|bmoe-android-arm64/.test(workflowSrc), false);

    // 고아 models_fast 안전 복구 및 Hexagon SD 안정성 가드 보존 확인
    assert.ok(javaSrc.includes('reconcileLegacyFastModelsInternal'));
    assert.ok(javaSrc.includes('remove("GGML_HEXAGON_POWER_MODE")'));
    assert.ok(javaSrc.includes('auto(htp-safe)'));

    // PC 서버 BigMoeOnEdge CUDA UI 연동 확인
    assert.ok(adminCardsSrc.includes('PC LLM 엔진'));
    assert.ok(adminCardsSrc.includes('BigMoeOnEdge CUDA'));
    assert.ok(adminCardsSrc.includes('플랜 재측정'));
    assert.ok(adminCardsSrc.includes('실시간 엔진 로그'));
    assert.ok(pcPanelSrc.includes('BigMoeOnEdge CUDA'));

    // UI 금지어 검사
    const forbiddenRe = /(공식|호환판|호환|완전판|최종|완전|완벽|초고도|원본\s*기준)/;
    for (const [label, src] of [
      ['HexagonMoeSettingsModule.tsx', hexSrc],
      ['HwAccelHubView.tsx', hwHubSrc],
      ['PcServerAdminCards.tsx', adminCardsSrc],
      ['PcServerSettingsPanel.tsx', pcPanelSrc],
      ['ServerHubView.tsx', serverHubSrc],
    ]) {
      assert.equal(forbiddenRe.test(src), false, `${label}에 금지어가 포함되어 있습니다.`);
    }
  });
});
