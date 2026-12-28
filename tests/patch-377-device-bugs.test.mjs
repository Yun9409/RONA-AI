import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import { buildPcServerLoraPayload } from '../src/utils/pcServerClient.ts';
import {
  applyPulledRecordsToLocal,
  buildLocalChangesFromSnapshot,
} from '../src/utils/ronaSyncClient.ts';
import {
  resolveEffectiveTtsRoute,
  runOnDeviceZonosCloneSegments,
  speakWithUnifiedTts,
} from '../src/utils/unifiedVoiceRouter.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeSyncSnap(overrides = {}) {
  return {
    characters: [],
    personas: [],
    activePersonaId: '',
    userPersonaName: '',
    groupWorldviews: [],
    sessionsByChar: {},
    groupSessions: [],
    ltmMemories: [],
    presets: [],
    risuModules: [],
    hypaPresets: [],
    sdPerModelSettings: {},
    customAgents: [],
    customSkills: [],
    apiSecrets: {},
    showSensitiveContent: false,
    displayPrefsUpdatedAt: 0,
    ...overrides,
  };
}

describe('Patch v1.0.377 Real-Device Bug Regressions (5 Issues)', () => {
  const origLocalStorage = globalThis.localStorage;
  const origWindow = globalThis.window;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    const map = new Map();
    globalThis.localStorage = {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(String(k), String(v)),
      removeItem: (k) => map.delete(k),
      clear: () => map.clear(),
    };
  });

  afterEach(() => {
    globalThis.localStorage = origLocalStorage;
    globalThis.window = origWindow;
    globalThis.fetch = origFetch;
  });

  it('1. Removes Voice Studio menu row and unused voice subview routing from main Settings Home & EngineSettingsView', () => {
    const settingsHomeSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'settings', 'SettingsHomeView.tsx'),
      'utf8'
    );
    const engineSettingsSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'EngineSettingsView.tsx'),
      'utf8'
    );

    assert.equal(settingsHomeSrc.includes('보이스 스튜디오'), false);
    assert.equal(settingsHomeSrc.includes('data-settings-row="voice"'), false);
    assert.equal(settingsHomeSrc.includes("onOpenVoiceStudio"), false);
    assert.equal(settingsHomeSrc.includes("voiceSummary"), false);
    assert.equal(settingsHomeSrc.includes("| 'voice'"), false);

    assert.equal(engineSettingsSrc.includes("VoiceSimpleSettingsView"), false);
    assert.equal(engineSettingsSrc.includes("targetView === 'voice'"), false);
    assert.equal(engineSettingsSrc.includes("onOpenVoiceStudio"), false);
    assert.equal(engineSettingsSrc.includes("voiceSummary"), false);
  });

  it('2. Clarifies image-generation-only scope on HwAccelHubView SageAttention card', () => {
    const hwSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'HwAccelHubView.tsx'),
      'utf8'
    );

    assert.ok(hwSrc.includes('이미지 생성 전용 · PC GPU 가속'));
    assert.ok(hwSrc.includes('이미지 생성 전용 어텐션 가속'));
    assert.ok(hwSrc.includes('이미지 생성 전용 가속 설정이며 LLM 대화 추론에는 적용되지 않습니다.'));
  });

  it('3. Prioritizes valid loras: server catalog ID over Android/Windows absolute filePath in PC image LoRA payload', () => {
    const payload = buildPcServerLoraPayload([
      {
        id: 'loras:aa11bb22cc33',
        name: 'Anime Style',
        filePath: '/storage/emulated/0/Download/RONA/loras/anime_style.safetensors',
        weight: 0.75,
        enabled: true,
      },
      {
        id: 'loras:dd44ee55ff66',
        name: 'Detail Boost',
        filePath: 'C:\\ComfyUI\\models\\loras\\detail_boost.safetensors',
        weight: 0.5,
        enabled: true,
      },
      {
        id: 'local-only-id',
        name: 'Local Fallback',
        filePath: '/storage/emulated/0/RONA/loras/local_only.safetensors',
        weight: 0.6,
        enabled: true,
      },
      {
        id: 'loras:',
        name: 'Malformed Prefix',
        filePath: 'sub/valid_rel.safetensors',
        weight: 0.4,
        enabled: true,
      },
      {
        id: 'loras:disabled1111',
        name: 'Disabled',
        filePath: 'disabled.safetensors',
        weight: 0.8,
        enabled: false,
      },
      {
        id: 'loras:zero11111111',
        name: 'Zero Weight',
        filePath: 'zero.safetensors',
        weight: 0,
        enabled: true,
      },
    ]);

    assert.equal(payload.length, 4);
    assert.deepEqual(payload[0], {
      id: 'loras:aa11bb22cc33',
      path: 'loras:aa11bb22cc33',
      name: 'Anime Style',
      weight: 0.75,
      enabled: true,
    });
    assert.deepEqual(payload[1], {
      id: 'loras:dd44ee55ff66',
      path: 'loras:dd44ee55ff66',
      name: 'Detail Boost',
      weight: 0.5,
      enabled: true,
    });
    assert.deepEqual(payload[2], {
      id: '/storage/emulated/0/RONA/loras/local_only.safetensors',
      path: '/storage/emulated/0/RONA/loras/local_only.safetensors',
      name: 'Local Fallback',
      weight: 0.6,
      enabled: true,
    });
    assert.deepEqual(payload[3], {
      id: 'sub/valid_rel.safetensors',
      path: 'sub/valid_rel.safetensors',
      name: 'Malformed Prefix',
      weight: 0.4,
      enabled: true,
    });
  });

  it('4a. Plays >160-char Korean ZONOS text on Capacitor Proxy without ever calling unimplemented synthesizeZonosCloneBuffer', async () => {
    const routerSrc = readFileSync(
      path.join(repoRoot, 'src', 'utils', 'unifiedVoiceRouter.ts'),
      'utf8'
    );
    assert.equal(routerSrc.includes('synthesizeZonosCloneBuffer('), false);
    assert.equal(routerSrc.includes('synthesizeSherpaTtsBuffer('), false);

    const invoked = [];
    // Mimic Capacitor Android registerPlugin Proxy: EVERY unknown property reports typeof === 'function' and rejects with UNIMPLEMENTED.
    const capacitorProxyBridge = new Proxy(
      {
        synthesizeZonosClone: async (opts) => {
          invoked.push({ method: 'synthesizeZonosClone', text: opts.text, requestId: opts.requestId });
          return { ok: true, cancelled: false };
        },
      },
      {
        get(target, prop) {
          if (prop in target) return target[prop];
          return async () => {
            const err = new Error(`"KoraOnDevice.${String(prop)}()" is not implemented on android`);
            err.code = 'UNIMPLEMENTED';
            throw err;
          };
        },
      }
    );

    assert.equal(typeof capacitorProxyBridge.synthesizeZonosCloneBuffer, 'function');

    const longKoreanText =
      '오늘 아침에 창문을 열었더니 선선한 바람이 불어오면서 하루를 상쾌하게 시작할 수 있었어. ' +
      '어제 밤늦게까지 같이 정리해 두었던 일정표를 다시 확인해 보니 오늘 오후에는 카페에 들러서 여유롭게 이야기를 나눌 시간도 충분하더라. ' +
      '혹시 네가 특별히 가 보고 싶었던 장소나 먹고 싶은 디저트가 있다면 지금 바로 말해 줘, 내가 미리 자리를 알아보고 준비해 둘게.';
    assert.ok(longKoreanText.length > 160);

    const ok = await runOnDeviceZonosCloneSegments({
      speakable: longKoreanText,
      pauseScale: 1.0,
      voiceId: 'voice-seoyeon',
      referenceWavBase64: 'UklGRg==',
      referenceWavPath: '',
      speed: 1.0,
      generation: 7,
      isCancelled: () => false,
      bridge: capacitorProxyBridge,
    });

    assert.equal(ok, true);
    assert.ok(invoked.length >= 2, `expected multi-segment playback (>160 chars), got ${invoked.length}`);
    assert.ok(invoked.every((c) => c.method === 'synthesizeZonosClone'));
  });

  it('4b. Prioritizes PC server TTS when PC is connected and PC voice is selected, and reports clear cause on PC failure', async () => {
    const pcSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'api',
      pcServerEnabled: true,
      pcServerLlmActive: true,
      pcServerBaseUrl: 'http://192.168.0.10:8787',
      voiceRouting: {
        ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
        enabled: true,
        ttsProvider: 'pc_zonos3_clone',
      },
    };
    const char = {
      id: 'char-1',
      name: '서연',
      voiceProfile: { mode: 'cloned_voice', voiceBankId: 'pc-v-1', sampleLabel: '서연 PC 목소리' },
    };

    // Even when pcAudioStatus transiently omits engines.tts.zonos3_clone, explicit pc_zonos3_clone stays on PC first
    const route = resolveEffectiveTtsRoute(pcSettings, char, {
      isNativeAndroid: true,
      pcAudioStatus: { ok: true, engines: { tts: { zonos3_clone: { available: false } } } },
      zonosStatus: { available: true, binaryReady: true, installed: true, ready: true },
    });
    assert.equal(route.route, 'pc_zonos3_clone');
    assert.equal(route.usesPcServer, true);

    // When PC synthesis fails with no local fallback, surface the real PC error clearly instead of crashing silently
    const calledUrls = [];
    globalThis.fetch = async (url) => {
      calledUrls.push(String(url));
      if (String(url).includes('/api/audio/status')) {
        return new Response(
          JSON.stringify({ ok: true, engines: { tts: { zonos3_clone: { available: true } } } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ error: { message: 'PC ZONOS3 모델 파일이 비어 있습니다' } }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    };

    await assert.rejects(
      () =>
        speakWithUnifiedTts({
          itemId: 'pc-tts-failure-check',
          text: '안녕하세요, PC 보이스 테스트입니다.',
          settings: pcSettings,
          character: char,
        }),
      /PC 목소리 합성에 실패했습니다.*PC ZONOS3 모델 파일이 비어 있습니다/
    );
    assert.ok(calledUrls.some((u) => u.includes('/api/audio/tts') || u.includes('/v1/audio/tts')));
  });

  it('5. Persists showSensitiveContent immediately in App.tsx and blocks unmodified default false from pushing or overwriting local true', async () => {
    const appSrc = readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');
    assert.ok(appSrc.includes("'showSensitiveContent' in patch"));
    assert.ok(appSrc.includes('touchDisplayPrefsUpdatedAt();'));
    assert.ok(appSrc.includes('scheduleAutoSyncPush(true);'));

    const prefs = {
      enabled: true,
      autoSync: true,
      namespaces: ['presets'],
      syncGalleryBlobs: false,
      lastSeq: 0,
      lastSyncAt: 0,
    };

    // Unmodified default showSensitiveContent: false (ts=0) must NOT be pushed to sync hub
    const defaultFalseChanges = buildLocalChangesFromSnapshot(
      makeSyncSnap({ showSensitiveContent: false, displayPrefsUpdatedAt: 0 }),
      prefs,
      Date.parse('2026-12-28T10:00:00.000Z'),
      {},
      {}
    );
    assert.equal(
      defaultFalseChanges.some((c) => c.change.id === 'display-prefs:active'),
      false,
      'unmodified default false must not push display-prefs:active'
    );

    // Explicit user toggle back to false (ts > LEGACY_ENTITY_BASELINE_TS) SHOULD be pushed
    const explicitFalseTs = Date.parse('2026-12-28T10:05:00.000Z');
    const explicitFalseChanges = buildLocalChangesFromSnapshot(
      makeSyncSnap({ showSensitiveContent: false, displayPrefsUpdatedAt: explicitFalseTs }),
      prefs,
      explicitFalseTs + 1000,
      {},
      {}
    );
    const pushedExplicitFalse = explicitFalseChanges.find((c) => c.change.id === 'display-prefs:active');
    assert.ok(pushedExplicitFalse, 'explicit user toggle to false must push');
    assert.equal(pushedExplicitFalse.change.payload.showSensitiveContent, false);
    assert.equal(pushedExplicitFalse.change.updatedAt, explicitFalseTs);

    // Pulling an unmodified default false record (updatedAt <= 1000) must NOT overwrite local showSensitiveContent: true
    const pullBlocked = await applyPulledRecordsToLocal(
      { pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: '', pcServerEnabled: true },
      [
        {
          namespace: 'presets',
          id: 'display-prefs:active',
          seq: 10,
          updatedAt: 1000,
          deleted: false,
          payload: { kind: 'displayPrefs', showSensitiveContent: false },
        },
      ],
      makeSyncSnap({ showSensitiveContent: true, displayPrefsUpdatedAt: 0 }),
      prefs,
      {},
      {}
    );
    assert.equal(pullBlocked.patch.showSensitiveContent, undefined);
    assert.ok(pullBlocked.localWonKeys.includes('presets:display-prefs:active'));

    // Pulling a newer explicit user toggle to false (updatedAt > 1000 and > localTs) SHOULD apply cleanly
    const pullExplicitFalse = await applyPulledRecordsToLocal(
      { pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: '', pcServerEnabled: true },
      [
        {
          namespace: 'presets',
          id: 'display-prefs:active',
          seq: 11,
          updatedAt: Date.parse('2026-12-28T11:00:00.000Z'),
          deleted: false,
          payload: { kind: 'displayPrefs', showSensitiveContent: false },
        },
      ],
      makeSyncSnap({
        showSensitiveContent: true,
        displayPrefsUpdatedAt: Date.parse('2026-12-28T10:00:00.000Z'),
      }),
      prefs,
      {},
      {}
    );
    assert.equal(pullExplicitFalse.patch.showSensitiveContent, false);
  });
});
