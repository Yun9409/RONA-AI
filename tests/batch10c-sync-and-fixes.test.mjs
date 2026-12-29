import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ALL_SYNC_NAMESPACES,
  applyPulledRecordsToLocal,
  buildLocalChangesFromSnapshot,
  loadSyncTombstones,
  mergeSecretsEntriesNonEmptyLww,
  recordSyncDeletion,
} from '../src/utils/ronaSyncClient.ts';
import {
  inspectAndValidateWavBase64Audibility,
  normalizeMixedScriptForOnDeviceQwen3,
} from '../src/utils/unifiedVoiceRouter.ts';
import { buildRonaBootstrapScript } from '../src/sdk/ronaBridgeBootstrap.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

function makeBaseSnapshot(overrides = {}) {
  return {
    characters: [],
    personas: [
      {
        id: 'persona-default',
        name: '사용자',
        memo: '기본 프로필',
        description: '',
        updatedAt: '기본값',
      },
    ],
    activePersonaId: 'persona-default',
    userPersonaName: '사용자',
    userProfileUpdatedAt: 0,
    groupWorldviews: [],
    sessionsByChar: {},
    groupSessions: [],
    ltmMemories: [],
    hypaPresets: [],
    activeHypaPresetId: 'hypa-balanced',
    activeHypaPresetUpdatedAt: 0,
    presets: [],
    customAgents: [],
    customSkills: [],
    activeChatAgentId: '',
    activeWorkshopAgentId: '',
    agentBindingsUpdatedAt: 0,
    apiSecrets: {},
    ...overrides,
  };
}

function makePcm16WavBase64({ sampleRate = 24000, durationSec = 0.5, amplitude = 0.25 } = {}) {
  const frameCount = Math.max(1, Math.round(sampleRate * durationSec));
  const dataBytes = frameCount * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < frameCount; i += 1) {
    const s = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * amplitude;
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), 44 + i * 2);
  }
  return buf.toString('base64');
}

const fullPrefs = {
  enabled: true,
  namespaces: [...ALL_SYNC_NAMESPACES],
  syncGalleryBlobs: false,
  syncMode: 'manual',
  syncApiTokens: true,
};

const dummySettings = {
  pcServerBaseUrl: 'http://127.0.0.1:8787',
  pcServerAccessToken: 'tok',
};

describe('Batch 10-C Sync Regressions (activeHypaPresetId, hypaPresets delete namespace, activeChatAgentId clear, apiSecrets delete)', () => {
  const origLocalStorage = globalThis.localStorage;
  const origWindow = globalThis.window;

  beforeEach(() => {
    globalThis.localStorage = createMemoryStorage();
    globalThis.window = {
      setTimeout,
      clearTimeout,
      dispatchEvent: () => true,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

  afterEach(() => {
    globalThis.localStorage = origLocalStorage;
    globalThis.window = origWindow;
  });

  it('1) activeHypaPresetId: unmodified default hypa-balanced never overwrites user selection, while explicit newer switch propagates', async () => {
    const tUser = Date.parse('2026-12-28T10:00:00.000Z');
    const localSnap = makeBaseSnapshot({
      activeHypaPresetId: 'hypa-custom-rp',
      activeHypaPresetUpdatedAt: tUser,
    });

    // Unmodified remote default with legacy baseline timestamp must NOT overwrite local selection
    const resUnmodified = await applyPulledRecordsToLocal(
      dummySettings,
      [
        {
          id: 'hypa-settings:active',
          namespace: 'ltm',
          updatedAt: 1000,
          deviceId: 'fresh-dev',
          cursor: 1,
          payload: { kind: 'hypaActive', activeHypaPresetId: 'hypa-balanced' },
        },
      ],
      localSnap,
      fullPrefs,
      {},
      {}
    );
    assert.equal(resUnmodified.patch.activeHypaPresetId, undefined);

    // Explicit user switch back to hypa-balanced with newer timestamp MUST propagate
    const tExplicit = tUser + 5000;
    const resExplicit = await applyPulledRecordsToLocal(
      dummySettings,
      [
        {
          id: 'hypa-settings:active',
          namespace: 'ltm',
          updatedAt: tExplicit,
          deviceId: 'other-dev',
          cursor: 2,
          payload: { kind: 'hypaActive', activeHypaPresetId: 'hypa-balanced', explicit: true },
        },
      ],
      localSnap,
      fullPrefs,
      {},
      {}
    );
    assert.equal(resExplicit.patch.activeHypaPresetId, 'hypa-balanced');
  });

  it('2) hypaPresets deletion namespace consistency: ltm tombstone suppresses resurrection from both ltm and legacy presets namespaces', async () => {
    const tCreated = Date.parse('2026-12-28T10:00:00.000Z');
    const tDeleted = Date.parse('2026-12-28T10:05:00.000Z');
    const presetA = {
      id: 'hp-del-1',
      name: '삭제 대상 하이파',
      updatedAt: new Date(tCreated).toISOString(),
    };
    const presetKeep = {
      id: 'hp-keep-1',
      name: '유지 하이파',
      updatedAt: new Date(tCreated).toISOString(),
    };

    // Push puts hypa-preset under canonical 'ltm' namespace
    const built = buildLocalChangesFromSnapshot(
      makeBaseSnapshot({ hypaPresets: [presetA, presetKeep] }),
      fullPrefs,
      tCreated,
      {},
      {}
    );
    const pushedHp = built.find((c) => c.change.id === 'hypa-preset:hp-del-1');
    assert.ok(pushedHp);
    assert.equal(pushedHp.change.namespace, 'ltm');

    // Local deletion recorded in 'ltm' must block resurrection from BOTH 'ltm' and legacy 'presets'
    recordSyncDeletion('ltm', 'hypa-preset:hp-del-1');
    const tombs = loadSyncTombstones();
    tombs['ltm:hypa-preset:hp-del-1'] = { deleted: true, deletedAt: tDeleted };

    const resBlocked = await applyPulledRecordsToLocal(
      dummySettings,
      [
        {
          id: 'hypa-preset:hp-del-1',
          namespace: 'ltm',
          updatedAt: tCreated,
          deviceId: 'stale-a',
          cursor: 1,
          payload: { kind: 'hypaPreset', data: presetA },
        },
        {
          id: 'hypa-preset:hp-del-1',
          namespace: 'presets',
          updatedAt: tCreated,
          deviceId: 'stale-b',
          cursor: 2,
          payload: { kind: 'hypaPreset', data: presetA },
        },
      ],
      makeBaseSnapshot({ hypaPresets: [presetKeep] }),
      fullPrefs,
      tombs,
      {}
    );
    assert.equal(resBlocked.patch.hypaPresets, undefined, 'deleted hypaPreset must not resurrect from ltm or legacy presets');
    assert.equal(resBlocked.reassertTombstones.length, 2);

    // Remote deletion in 'ltm' deletes local preset and tombstones both namespaces
    const remoteTombs = {};
    const resDel = await applyPulledRecordsToLocal(
      dummySettings,
      [
        {
          id: 'hypa-preset:hp-del-1',
          namespace: 'ltm',
          updatedAt: tDeleted,
          deleted: true,
          deletedAt: tDeleted,
          deviceId: 'dev-a',
          cursor: 3,
          payload: null,
        },
      ],
      makeBaseSnapshot({ hypaPresets: [presetA, presetKeep] }),
      fullPrefs,
      remoteTombs,
      {}
    );
    assert.deepEqual(
      (resDel.patch.hypaPresets || []).map((p) => p.id),
      ['hp-keep-1']
    );
    assert.equal(remoteTombs['ltm:hypa-preset:hp-del-1']?.deleted, true);
    assert.equal(remoteTombs['presets:hypa-preset:hp-del-1']?.deleted, true);
  });

  it('3) activeChatAgentId clearing propagates explicitly while unmodified empty fresh device never overwrites active binding', async () => {
    const tBind = Date.parse('2026-12-28T11:00:00.000Z');
    const tClear = Date.parse('2026-12-28T11:05:00.000Z');

    // Fresh device with empty bindings & baseline ts must NOT push an empty agent-bindings overwrite
    const freshChanges = buildLocalChangesFromSnapshot(
      makeBaseSnapshot({ activeChatAgentId: '', agentBindingsUpdatedAt: 0 }),
      fullPrefs,
      tBind,
      {},
      {}
    );
    assert.equal(
      freshChanges.some((c) => c.change.id === 'agent-bindings:active'),
      false
    );

    // Explicit clear with newer timestamp MUST push explicit: true and clear remote activeChatAgentId
    const clearChanges = buildLocalChangesFromSnapshot(
      makeBaseSnapshot({ activeChatAgentId: '', agentBindingsUpdatedAt: tClear }),
      fullPrefs,
      tClear,
      {},
      {}
    );
    const clearRec = clearChanges.find((c) => c.change.id === 'agent-bindings:active');
    assert.ok(clearRec);
    assert.equal(clearRec.change.payload.activeChatAgentId, '');
    assert.equal(clearRec.change.payload.explicit, true);

    const remoteSnap = makeBaseSnapshot({
      activeChatAgentId: 'agent-translator',
      agentBindingsUpdatedAt: tBind,
    });

    // Unmodified legacy empty record must NOT clear active agent
    const resLegacyEmpty = await applyPulledRecordsToLocal(
      dummySettings,
      [
        {
          id: 'agent-bindings:active',
          namespace: 'presets',
          updatedAt: 1000,
          deviceId: 'fresh',
          cursor: 1,
          payload: { kind: 'agentBindings', activeChatAgentId: '', activeWorkshopAgentId: '' },
        },
      ],
      remoteSnap,
      fullPrefs,
      {},
      {}
    );
    assert.equal(resLegacyEmpty.patch.activeChatAgentId, undefined);

    // Explicit newer clear MUST propagate empty string
    const resExplicitClear = await applyPulledRecordsToLocal(
      dummySettings,
      [
        {
          id: 'agent-bindings:active',
          namespace: 'presets',
          updatedAt: tClear,
          deviceId: 'dev-a',
          cursor: 2,
          payload: clearRec.change.payload,
        },
      ],
      remoteSnap,
      fullPrefs,
      {},
      {}
    );
    assert.equal(resExplicitClear.patch.activeChatAgentId, '');
  });

  it('4) apiSecrets key deletion propagates via clearedAt without resurrection, while fresh empty value never wipes active key', async () => {
    const tSet = Date.parse('2026-12-28T12:00:00.000Z');
    const tClear = Date.parse('2026-12-28T12:05:00.000Z');
    const tReAdd = Date.parse('2026-12-28T12:10:00.000Z');

    // Fresh empty value without clearedAt must NOT wipe existing secret
    const kept = mergeSecretsEntriesNonEmptyLww(
      { llmAccessToken: { value: 'sk-active', updatedAt: tSet } },
      { llmAccessToken: { value: '', updatedAt: tClear } }
    );
    assert.equal(kept.llmAccessToken.value, 'sk-active');

    // Explicit clearedAt >= updatedAt deletes secret on remote device
    const deletedRes = await applyPulledRecordsToLocal(
      dummySettings,
      [
        {
          id: 'api-keys',
          namespace: 'secrets',
          updatedAt: tClear,
          deviceId: 'dev-a',
          cursor: 1,
          payload: {
            kind: 'api_secrets_v1',
            entries: {
              llmAccessToken: { value: '', updatedAt: tClear, clearedAt: tClear },
            },
          },
        },
      ],
      makeBaseSnapshot({
        apiSecrets: {
          llmAccessToken: { value: 'sk-active', updatedAt: tSet },
        },
      }),
      fullPrefs,
      {},
      {}
    );
    assert.equal(deletedRes.patch.apiSecrets?.llmAccessToken?.value, '');
    assert.equal(deletedRes.patch.apiSecrets?.llmAccessToken?.clearedAt, tClear);

    // Stale remote key cannot resurrect cleared key
    const noResurrect = mergeSecretsEntriesNonEmptyLww(
      { llmAccessToken: { value: '', updatedAt: tClear, clearedAt: tClear } },
      { llmAccessToken: { value: 'sk-old', updatedAt: tSet } }
    );
    assert.equal(noResurrect.llmAccessToken.value, '');
    assert.equal(noResurrect.llmAccessToken.clearedAt, tClear);

    // Newer re-entered key overrides older clearedAt
    const reAdded = mergeSecretsEntriesNonEmptyLww(
      { llmAccessToken: { value: '', updatedAt: tClear, clearedAt: tClear } },
      { llmAccessToken: { value: 'sk-new', updatedAt: tReAdd } }
    );
    assert.equal(reAdded.llmAccessToken.value, 'sk-new');
  });
});

describe('Batch 10-C RONA-AI Audio, Splash, Bridge & Hardware Accel Regressions', () => {
  it('5) WAV audibility validator rejects silent WAV and accepts audible WAV; mixed-script normalizer cleans boundaries', () => {
    const silentWav = makePcm16WavBase64({ durationSec: 0.5, amplitude: 0.0001 });
    assert.throws(() => inspectAndValidateWavBase64Audibility(silentWav, 'audio/wav'));

    const audibleWav = makePcm16WavBase64({ durationSec: 0.5, amplitude: 0.25 });
    const info = inspectAndValidateWavBase64Audibility(audibleWav, 'audio/wav');
    assert.equal(info.isWav, true);
    assert.ok(info.durationMs >= 450);
    assert.ok(info.peak > 0.2);

    const normalized = normalizeMixedScriptForOnDeviceQwen3('안녕😀GPT4o테스트！！！\u200B');
    assert.equal(normalized.includes('😀'), false);
    assert.equal(normalized.includes('\u200B'), false);
    assert.ok(normalized.includes('안녕 GPT4o 테스트!'));
  });

  it('6) Bootstrap script syncs data-glass-mode & data-liquid-glass; index.html prevents light-mode flash', () => {
    const script = buildRonaBootstrapScript({
      extensionId: 'rona-mod-voice-studio',
      initialTheme: 'light',
      initialPalette: 'plana',
      initialGlassMode: 'balanced',
      initialLiquidGlass: 'on',
    });
    assert.ok(script.includes('document.documentElement.dataset.glassMode = INITIAL_GLASS_MODE'));
    assert.ok(script.includes('document.documentElement.dataset.liquidGlass = INITIAL_LIQUID_GLASS'));
    assert.ok(script.includes("d.glassMode === 'balanced'"));
    assert.ok(script.includes("d.liquidGlass === 'on'"));

    const indexHtml = readNorm('index.html');
    assert.ok(indexHtml.includes("localStorage.getItem('kora_studio_settings_fast_v1')"));
    assert.ok(indexHtml.includes(':root:not(.dark) #kora-boot-splash'));
  });

  it('7) HwAccelHubView, App, SettingsHomeView, ronaHostBridge & Android Qwen3-TTS structural guards', () => {
    const hwSrc = readNorm('src/components/HwAccelHubView.tsx');
    assert.ok(hwSrc.includes('selectedSdModel || isDesktop || pcConfigured'));
    assert.ok(hwSrc.includes('tae_decode_mode: nextMode'));
    assert.ok(hwSrc.includes('cache_type_k: q, cache_type_v: q'));
    assert.ok(hwSrc.includes('buildPcMoePresetPatch'));
    assert.ok(hwSrc.includes("opt.enabled === 'on' ? { autoUpscale: false }"));
    assert.ok(hwSrc.includes("enabled: 'off'"));

    const appSrc = readNorm('src/App.tsx');
    assert.ok(appSrc.includes("hw_accel: isDesktopApp() ? '기기 성능 · 하드웨어 가속' : 'Hexagon NPU'"));
    assert.ok(appSrc.includes('hypa-preset:${id}'));

    const settingsHomeSrc = readNorm('src/components/settings/SettingsHomeView.tsx');
    assert.ok(settingsHomeSrc.includes("isDesktop ? 'PC GPU · 이미지 · LLM 엔진 가속 설정'"));

    const bridgeSrc = readNorm('src/sdk/ronaHostBridge.ts');
    assert.ok(bridgeSrc.includes('자동 업스케일 ×${targetScale}에 실패했습니다'));
    assert.ok(bridgeSrc.includes("params[k] === 'default'"));

    const engineKt = readNorm('android/app/src/main/java/com/korastudio/app/KoraQwen3TtsEngine.kt');
    assert.ok(engineKt.includes('ActivityManager.MemoryInfo'));
    assert.ok(engineKt.includes('unloadHeavyEnginesForVoiceStatic'));
    assert.ok(engineKt.includes('validateAudibleSamples'));
    assert.ok(engineKt.includes('normalizeSynthesisText'));

    const pluginKt = readNorm('android/app/src/main/java/com/korastudio/app/KoraQwen3TtsPlugin.kt');
    assert.ok(pluginKt.includes('fun playAudioBase64'));
    assert.ok(pluginKt.includes('fun stopAudio'));
  });
});
