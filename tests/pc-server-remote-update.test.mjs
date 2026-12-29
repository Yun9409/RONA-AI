import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it } from 'node:test';
import {
  checkPcServerUpdate,
  PcServerUpdateError,
  startPcServerRemoteUpdate,
  waitForPcServerReconnect,
} from '../src/utils/pcServerClient.ts';
import {
  describeRemoteUpdatePhase,
  shouldShowPcServerRemoteUpdateCard,
} from '../src/components/PcServerRemoteUpdateCard.tsx';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

describe('RONA-AI PC 서버 원격 업데이트 조건부 노출 및 흐름', () => {
  const origFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it('PC 서버 미연결 시 카드를 숨기고 원격 연결 또는 업데이트 진행 중에만 노출한다', () => {
    assert.equal(
      shouldShowPcServerRemoteUpdateCard({ configured: false, connected: false, flowActive: false }),
      false
    );
    assert.equal(
      shouldShowPcServerRemoteUpdateCard({ configured: true, connected: false, flowActive: false }),
      false
    );
    assert.equal(
      shouldShowPcServerRemoteUpdateCard({ configured: true, connected: true, flowActive: false }),
      true
    );
    assert.equal(
      shouldShowPcServerRemoteUpdateCard({ configured: true, connected: false, flowActive: true }),
      true
    );
    assert.equal(describeRemoteUpdatePhase('reconnecting', null), '서버 재접속 대기 중...');
    assert.equal(describeRemoteUpdatePhase('applying', null), '업데이트 적용 및 서버 재시작 중...');
  });

  it('APK 업데이트 카드가 설정에 존재하고 PC 서버 원격 업데이트 카드는 ServerHubView에 배치되며 PC 서버 설정 패널에는 중복 버튼이 없다', () => {
    const settingsSrc =
      readFileSync(path.join(repoRoot, 'src', 'components', 'EngineSettingsView.tsx'), 'utf8') +
      '\n' +
      readFileSync(path.join(repoRoot, 'src', 'components', 'settings', 'SettingsSubViews.tsx'), 'utf8');
    const apkIdx = settingsSrc.indexOf('앱 업데이트');
    assert.ok(apkIdx > 0, 'APK 업데이트 카드가 설정 화면에 존재해야 함');

    const serverHubSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'ServerHubView.tsx'), 'utf8');
    const networkCardIdx = serverHubSrc.indexOf('<PcServerNetworkCard');
    const remoteCardIdx = serverHubSrc.indexOf('<PcServerRemoteUpdateCard');
    assert.ok(networkCardIdx > 0, 'ServerHubView에 PC 서버 네트워크 카드가 존재해야 함');
    assert.ok(
      remoteCardIdx > networkCardIdx,
      'PC 서버 원격 업데이트 카드는 ServerHubView의 네트워크 카드 아래에 배치되어야 함'
    );

    const pcPanelSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'PcServerSettingsPanel.tsx'), 'utf8');
    assert.equal(pcPanelSrc.includes('PcServerRemoteUpdateCard'), false);
    assert.equal(pcPanelSrc.includes('/api/update/'), false);
  });

  it('인증 실패(401), 작업 진행 중(409), 재시작 후 자동 재접속 버전 검증을 처리한다', async () => {
    const settings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerBaseUrl: 'http://192.168.0.50:8787',
      pcServerAccessToken: 'tok-abc',
    };

    // 1) 401 인증 실패
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { message: '인증 필요' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    await assert.rejects(
      () => checkPcServerUpdate(settings),
      (err) => err instanceof PcServerUpdateError && err.code === 'AUTH'
    );

    // 2) 409 작업 진행 중 차단
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          ok: false,
          busy: true,
          error: { message: '현재 이미지 생성 작업이 진행 중입니다.', code: 'ENGINE_BUSY' },
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      );
    await assert.rejects(
      () => startPcServerRemoteUpdate(settings, { autoApply: true }),
      (err) => err instanceof PcServerUpdateError && err.code === 'BUSY' && err.message.includes('이미지 생성')
    );

    // 3) 재시작 후 일시 끊김 → 새 버전으로 재접속 검증
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      if (calls <= 2) throw new Error('ECONNREFUSED');
      return new Response(
        JSON.stringify({
          ok: true,
          version: '1.0.8',
          state: 'IDLE',
          stateLabel: '대기 중',
          gpu: {
            backend: 'cuda',
            deviceName: 'NVIDIA GeForce GPU 8GB',
            vramTotalMb: 8192,
            vramFreeMb: 7800,
            vramUsedMb: 388,
            driverVersion: '560',
            smArch: 'sm_89',
          },
          cuda: { source: 'bundled', path: '', version: '12.4' },
          runtime: { llamaReady: true, sdReady: true },
          engine: {
            llm: { running: false, modelName: '', idleRemainingSec: null },
            sd: { running: false, modelName: '' },
          },
          models: { counts: {} },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const reconnected = await waitForPcServerReconnect(settings, {
      previousVersion: '1.0.7',
      targetVersion: '1.0.8',
      intervalMs: 15,
      timeoutMs: 3000,
    });
    assert.equal(reconnected.versionChanged, true);
    assert.equal(reconnected.status.version, '1.0.8');
  });
});
