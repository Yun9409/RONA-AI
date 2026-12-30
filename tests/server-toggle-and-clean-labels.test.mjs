import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import {
  getEffectiveImageBackend,
  getEffectiveLlmRuntime,
  hasPcServerConfigured,
  isPcServerFeatureEnabled,
  isPcServerImage,
  isPcServerLlm,
  preloadPcServerLlm,
  resolvePcServerBase,
} from '../src/utils/pcServerClient.ts';
import {
  attachRonaSyncHost,
  getRonaSyncState,
  runRonaSyncNow,
  scheduleAutoSyncPush,
  stopRonaSyncRuntime,
} from '../src/utils/ronaSyncClient.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

function collectSourceFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      results.push(full);
    }
  }
  return results;
}

describe('서버 연동 마스터 토글 · 유휴 알림 제거 · UI 용어 회귀 검증', () => {
  const origLocalStorage = globalThis.localStorage;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.localStorage = createMemoryStorage();
    stopRonaSyncRuntime();
  });

  afterEach(() => {
    stopRonaSyncRuntime();
    globalThis.localStorage = origLocalStorage;
    globalThis.fetch = origFetch;
  });

  it('pcServerEnabled=false이면 서버 라우팅·설정이 비활성화되고 저장된 주소·모델 ID는 보존된다', async () => {
    let fetchCalled = 0;
    globalThis.fetch = async () => {
      fetchCalled += 1;
      throw new Error('fetch should not be called when pcServerEnabled is false');
    };

    const disabledSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: false,
      pcServerBaseUrl: 'http://192.168.0.77:8787',
      pcServerAccessToken: 'secret-token-123',
      pcServerLlmActive: true,
      pcServerImageActive: true,
      pcServerLlmModelId: 'llm:qwen3.gguf',
      pcServerSdModelId: 'checkpoints:illustrious.safetensors',
      activeLlmRuntime: 'llama_native',
      imageBackend: 'custom_api',
    };

    assert.equal(isPcServerFeatureEnabled(disabledSettings), false);
    assert.equal(hasPcServerConfigured(disabledSettings), false);
    assert.equal(isPcServerLlm(disabledSettings), false);
    assert.equal(isPcServerImage(disabledSettings), false);
    assert.equal(getEffectiveLlmRuntime(disabledSettings), 'llama_native');
    assert.equal(getEffectiveImageBackend(disabledSettings), 'sd');

    const preloadRes = await preloadPcServerLlm(disabledSettings);
    assert.equal(preloadRes.ok, false);
    assert.equal(preloadRes.skipped, 'disabled');
    assert.equal(fetchCalled, 0);

    // 저장 값은 지워지지 않고 다시 켜면 즉시 복구된다.
    assert.equal(disabledSettings.pcServerBaseUrl, 'http://192.168.0.77:8787');
    assert.equal(resolvePcServerBase(disabledSettings), 'http://192.168.0.77:8787');

    const reEnabled = { ...disabledSettings, pcServerEnabled: true };
    assert.equal(isPcServerFeatureEnabled(reEnabled), true);
    assert.equal(hasPcServerConfigured(reEnabled), true);
    assert.equal(isPcServerLlm(reEnabled), true);
    assert.equal(isPcServerImage(reEnabled), true);
    assert.equal(getEffectiveLlmRuntime(reEnabled), 'server');
    assert.equal(getEffectiveImageBackend(reEnabled), 'server');
  });

  it('pcServerEnabled=false일 때 ronaSyncClient는 네트워크 폴링·푸시를 수행하지 않고 오류도 남기지 않는다', async () => {
    let fetchCount = 0;
    globalThis.fetch = async () => {
      fetchCount += 1;
      return new Response('{}', { status: 200 });
    };

    const disabledConn = {
      pcServerEnabled: false,
      pcServerBaseUrl: 'http://192.168.0.88:8787',
      pcServerAccessToken: 'tok-abc',
    };

    const detach = attachRonaSyncHost({
      getSettings: () => disabledConn,
      getSnapshot: () => ({
        characters: [],
        personas: [],
        activePersonaId: '',
        userPersonaName: '사용자',
        groupWorldviews: [],
        sessionsByChar: {},
        groupSessions: [],
        ltmMemories: [],
        presets: [],
        customAgents: [],
        customSkills: [],
        activeChatAgentId: '',
        activeWorkshopAgentId: '',
      }),
      onApplyPulled: () => {},
    });

    try {
      const ok = await runRonaSyncNow(disabledConn);
      assert.equal(ok, false);
      scheduleAutoSyncPush(true);
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(fetchCount, 0, 'pcServerEnabled=false에서는 동기화 fetch가 0건이어야 함');
      const st = getRonaSyncState();
      assert.equal(st.connected, false);
      assert.equal(st.syncing, false);
      assert.equal(st.lastError, null);
    } finally {
      detach();
    }
  });

  it('MainActivity와 KoraKeepAliveService는 유휴 상단 알림을 제거하되 이미지 생성 백그라운드 실행 유지를 보존한다', () => {
    const mainActivity = readFileSync(
      path.join(repoRoot, 'android', 'app', 'src', 'main', 'java', 'com', 'korastudio', 'app', 'MainActivity.java'),
      'utf8'
    );
    assert.ok(
      mainActivity.includes('if (!KoraKeepAliveService.hasActiveTasks())'),
      'MainActivity.ensureKeepAliveServiceStarted must guard startForegroundService with hasActiveTasks()'
    );

    const keepAlive = readFileSync(
      path.join(repoRoot, 'android', 'app', 'src', 'main', 'java', 'com', 'korastudio', 'app', 'KoraKeepAliveService.java'),
      'utf8'
    );
    assert.ok(keepAlive.includes('STOP_WHEN_IDLE_DELAY_MS = 1500L'));
    assert.ok(keepAlive.includes('이미지 생성 진행 중 · 다른 앱을 사용해도 계속 생성됩니다'));
    assert.ok(keepAlive.includes('AI 작업 진행 중 · 완료되면 알림이 자동으로 닫힙니다'));
    assert.ok(keepAlive.includes('RonaMobileNodeServer.setPersistedEnabled(getApplicationContext(), false)'));
    assert.ok(keepAlive.includes('scheduleStopWhenIdleLocked'));

    const pluginJava = readFileSync(
      path.join(repoRoot, 'android', 'app', 'src', 'main', 'java', 'com', 'korastudio', 'app', 'KoraOnDevicePlugin.java'),
      'utf8'
    );
    assert.ok(pluginJava.includes('server_integration_enabled_v1'));
    assert.ok(pluginJava.includes('public void setServerIntegrationEnabled(PluginCall call)'));
    assert.ok(pluginJava.includes('if (!isServerIntegrationEnabled(appCtx))'));
  });

  it('src/components 및 src/sdk에 금지된 기계식 괄호 UI 문구가 0건이며 ServerHub/PcServerSettingsPanel 평탄화가 유지된다', () => {
    const bannedPhrases = [
      '이 폰 (로컬)',
      '이 폰 (로컬 SD)',
      '로컬 이미지 (SD)',
      '모바일 (폰)',
      'PC 서버 (CUDA)',
      'Server (PC GPU)',
      '로컬 온디바이스',
    ];

    const files = [
      ...collectSourceFiles(path.join(repoRoot, 'src', 'components')),
      ...collectSourceFiles(path.join(repoRoot, 'src', 'sdk')),
    ];

    const hits = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const phrase of bannedPhrases) {
        if (text.includes(phrase)) {
          hits.push(`${path.relative(repoRoot, file)} -> ${phrase}`);
        }
      }
    }
    assert.deepEqual(hits, [], `Unexpected banned UI phrases found:\n${hits.join('\n')}`);

    const serverHubSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'ServerHubView.tsx'), 'utf8');
    assert.ok(serverHubSrc.includes('data-testid="server-integration-mode-selector"'));
    assert.ok(serverHubSrc.includes("mode: 'off', label: '꺼짐'"));
    assert.ok(serverHubSrc.includes("mode: 'sync_only', label: '데이터 동기화만'"));
    assert.ok(serverHubSrc.includes("mode: 'full', label: '전체 연동'"));
    assert.ok(
      serverHubSrc.includes(
        'PC 서버 연결, 데이터 동기화, 모바일 노드 공유가 모두 꺼져 있습니다. 이미지 생성 시 백그라운드 실행 유지는 정상 작동합니다.'
      )
    );

    const panelSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'PcServerSettingsPanel.tsx'), 'utf8');
    assert.ok(panelSrc.includes('{!hideConnectionBlock && ('));
    assert.ok(panelSrc.includes('const activeEngineTab = hideConnectionBlock ? mode : engineTab;'));
  });
});
