import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getDesktopKoraOnDeviceMethod } from '../src/utils/desktopNativeShim.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

describe('PC 데스크톱 RisuAI 온디맨드 설치·실행·제거 지원 및 안드로이드 전용 차단 해제 검증', () => {
  it('1) 스토어·런처·RisuFullMiniApp에서 안드로이드 전용 차단 분기가 제거되고 PC 데스크톱 경로가 연결된다', () => {
    const vaultSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'CartridgeVaultModal.tsx'),
      'utf8'
    );
    const launcherSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'MiniAppsLauncherView.tsx'),
      'utf8'
    );
    const risuViewSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'RisuFullMiniApp.tsx'),
      'utf8'
    );
    const appSrc = readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');
    const updaterSrc = readFileSync(
      path.join(repoRoot, 'src', 'utils', 'componentUpdater.ts'),
      'utf8'
    );

    assert.equal(
      vaultSrc.includes('안드로이드 앱에서 RisuAI 설치를 지원합니다.'),
      false,
      '스토어에 안드로이드 전용 RisuAI 설치 차단 문구가 남아 있으면 안 됩니다.'
    );
    assert.equal(
      launcherSrc.includes('안드로이드 앱에서 RisuAI 업데이트를 지원합니다.'),
      false,
      '런처에 안드로이드 전용 RisuAI 업데이트 차단 문구가 남아 있으면 안 됩니다.'
    );
    assert.ok(vaultSrc.includes('isDesktopApp()'));
    assert.ok(launcherSrc.includes('isDesktopApp()'));
    assert.ok(risuViewSrc.includes('supportsOnDemandRisu'));
    assert.ok(appSrc.includes('isNativeAndroidApp() || isDesktopApp()'));
    assert.ok(updaterSrc.includes('const supportsRisuOta = isNative || isDesktopApp();'));
  });

  it('2) desktopNativeShim이 RisuAI 상태·설치·제거·진행률 메서드를 PC 서버 API로 정확히 매핑한다', async () => {
    const getStatus = getDesktopKoraOnDeviceMethod('getRisuOtaStatus');
    const installFromUrl = getDesktopKoraOnDeviceMethod('installRisuOtaFromUrl');
    const resetRisu = getDesktopKoraOnDeviceMethod('resetRisuOta');
    const getProgress = getDesktopKoraOnDeviceMethod('getComponentUpdateProgress');

    assert.equal(typeof getStatus, 'function');
    assert.equal(typeof installFromUrl, 'function');
    assert.equal(typeof resetRisu, 'function');
    assert.equal(typeof getProgress, 'function');

    const calls = [];
    const origWindow = globalThis.window;
    const origFetch = globalThis.fetch;

    globalThis.window = {
      ronaDesktop: {
        isDesktop: true,
        platform: 'win32',
        getServerInfo: async () => ({
          ok: true,
          baseUrl: 'http://127.0.0.1:48720',
          authEnabled: true,
          authToken: 'secret-token',
        }),
      },
    };
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), method: init?.method || 'GET', headers: init?.headers || {}, body: init?.body });
      if (String(url).endsWith('/api/miniapps/risu/status')) {
        return new Response(
          JSON.stringify({ installed: true, hasOtaOverride: true, sha: '1234567890', shortSha: '1234567' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (String(url).endsWith('/api/miniapps/risu/install')) {
        return new Response(
          JSON.stringify({ ok: true, updated: true, sha: '1234567890', shortSha: '1234567' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (String(url).endsWith('/api/miniapps/risu/progress')) {
        return new Response(
          JSON.stringify({ active: true, stage: 'downloading', percent: 42, message: 'RisuAI 다운로드 중...' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (String(url).endsWith('/api/miniapps/risu/uninstall')) {
        return new Response(
          JSON.stringify({ ok: true, removed: true, preservedSaveData: true }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    };

    try {
      const st = await getStatus();
      assert.equal(st.hasOtaOverride, true);
      assert.equal(st.shortSha, '1234567');

      const prog = await getProgress();
      assert.equal(prog.active, true);
      assert.equal(prog.percent, 42);

      const inst = await installFromUrl({ manifestUrl: 'https://github.com/test/risu-version.json', force: true });
      assert.equal(inst.ok, true);
      assert.equal(inst.updated, true);

      const rem = await resetRisu();
      assert.equal(rem.ok, true);

      assert.equal(calls.length, 4);
      assert.equal(calls[0].headers.Authorization, 'Bearer secret-token');
      assert.equal(calls[2].method, 'POST');
      assert.equal(calls[3].method, 'POST');
    } finally {
      globalThis.window = origWindow;
      globalThis.fetch = origFetch;
    }
  });
});
