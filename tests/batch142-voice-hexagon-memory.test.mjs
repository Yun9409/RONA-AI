import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import {
  assertOnDeviceCloneReferenceAvailable,
  getEffectiveVoiceRouting,
  resolveClonedVoiceReference,
  resolveEffectiveTtsRoute,
  resolveRecoveredLocalVoiceBlob,
} from '../src/utils/unifiedVoiceRouter.ts';
import {
  SERVER_VOICE_TOMBSTONE_CLOCK_SKEW_MS,
  SERVER_VOICE_TOMBSTONE_NEWLY_CREATED_GRACE_MS,
  findMatchingServerVoiceTombstone,
} from '../src/utils/elevenLabsAudioConditioner.ts';
import { buildRonaBootstrapScript } from '../src/sdk/ronaBridgeBootstrap.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function makeBaseSettings(voiceRoutingOverride = {}) {
  return {
    backend: 'pc_server',
    pcServerEnabled: true,
    pcServerBaseUrl: 'http://127.0.0.1:8787',
    pcServerAccessToken: 'tok',
    voiceRouting: {
      enabled: true,
      sttProvider: 'auto_korean_best',
      ttsProvider: 'pc_voxcpm2_tts',
      koreanLanguageLock: true,
      readNarrationByDefault: false,
      quoteFilter: 'none',
      previewSampleText: '안녕하세요',
      autoPlayAssistantReplies: false,
      supertonicSpeakerId: 0,
      supertonicSteps: 6,
      externalCloneApiUrl: '',
      externalCloneApiFormat: 'openai_speech',
      elevenLabsApiKey: '',
      elevenLabsVoiceId: '',
      elevenLabsModelId: 'eleven_flash_v2_5',
      ...voiceRoutingOverride,
    },
  };
}

function createBootstrapSandbox() {
  const listeners = new Map();
  const postedToParent = [];
  const createdUrls = [];
  const revokedUrls = [];
  let urlSeq = 0;

  const mockParent = {
    postMessage(msg) {
      postedToParent.push(msg);
    },
  };

  class MockBlob {
    constructor(parts, opts = {}) {
      this.parts = parts;
      this.type = opts.type || '';
    }
  }

  class MockDOMException extends Error {
    constructor(message, name = 'Error') {
      super(message);
      this.name = name;
    }
  }

  const mockWindow = {
    parent: mockParent,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      const set = listeners.get(ev?.type);
      if (set) {
        for (const fn of set) fn(ev);
      }
      return true;
    },
    fetch: async () => ({ ok: true, blob: async () => new MockBlob([]) }),
  };

  const sandbox = {
    window: mockWindow,
    document: {
      documentElement: {
        classList: { add() {}, remove() {} },
        dataset: {},
      },
    },
    URL: {
      createObjectURL(blob) {
        const url = `blob:mock-${++urlSeq}`;
        createdUrls.push({ url, type: blob?.type || '' });
        return url;
      },
      revokeObjectURL(url) {
        revokedUrls.push(url);
      },
    },
    Blob: MockBlob,
    DOMException: MockDOMException,
    ArrayBuffer,
    Uint8Array,
    Map,
    Set,
    Promise,
    Error,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Math,
    Date,
    RegExp,
    JSON,
    Symbol,
    isFinite,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  };

  const script = buildRonaBootstrapScript({
    extensionId: 'rona-mod-voice-studio',
    initialTheme: 'dark',
    initialPalette: 'arona',
  });
  vm.runInNewContext(script, sandbox);

  const emitParentMessage = (data) => {
    const msgListeners = listeners.get('message');
    if (!msgListeners) return;
    for (const fn of msgListeners) {
      fn({ source: mockParent, data });
    }
  };

  return {
    window: mockWindow,
    rona: mockWindow.rona,
    postedToParent,
    createdUrls,
    revokedUrls,
    emitParentMessage,
  };
}

describe('Batch 14.2 (RONA-AI): PC voice fallback, mobile VoxCPM2 recovery, Hexagon floor guard & memory cleanup', () => {
  it('1. Global default cloned voice fallback applies to inherit/empty chat characters without hijacking preset/elevenlabs', () => {
    const settings = makeBaseSettings({
      ttsProvider: 'auto_korean_best',
      defaultClonedVoiceBankId: 'pc_voice_arona',
      defaultClonedLocalVoiceBlobId: 'lv_voice_arona',
      defaultClonedVoiceName: '아로나 기본 복제',
      defaultClonedPromptText: '안녕하세요 선생님!',
    });

    const eff = getEffectiveVoiceRouting(settings);
    assert.equal(eff.defaultClonedVoiceBankId, 'pc_voice_arona');
    assert.equal(eff.defaultClonedLocalVoiceBlobId, 'lv_voice_arona');
    assert.equal(eff.defaultClonedVoiceName, '아로나 기본 복제');
    assert.equal(eff.defaultClonedPromptText, '안녕하세요 선생님!');

    const pcStatus = {
      ok: true,
      engines: {
        tts: {
          voxcpm2_tts: { available: true },
          qwen3_tts_clone: { available: true },
          supertonic3_ko: { available: true },
        },
      },
    };

    // Character with mode='inherit' and no per-character voice IDs -> auto-uses global default cloned voice
    const inheritRoute = resolveEffectiveTtsRoute(
      settings,
      { id: 'c1', name: '아로나', voiceProfile: { mode: 'inherit' } },
      { isNativeAndroid: false, pcAudioStatus: pcStatus }
    );
    assert.equal(inheritRoute.route, 'pc_voxcpm2_tts');
    assert.equal(inheritRoute.hasClonedVoice, true);
    assert.equal(inheritRoute.voiceBankId, 'pc_voice_arona');
    assert.equal(inheritRoute.localVoiceBlobId, 'lv_voice_arona');
    assert.equal(inheritRoute.promptText, '안녕하세요 선생님!');

    // Character with NO voiceProfile at all -> identical fallback priority
    const emptyProfileRoute = resolveEffectiveTtsRoute(
      settings,
      { id: 'c2', name: '프라나' },
      { isNativeAndroid: false, pcAudioStatus: pcStatus }
    );
    assert.equal(emptyProfileRoute.voiceBankId, 'pc_voice_arona');
    assert.equal(emptyProfileRoute.localVoiceBlobId, 'lv_voice_arona');

    // Character with explicit per-character cloned voice -> keeps its own voice over global default
    const customCharRoute = resolveEffectiveTtsRoute(
      settings,
      {
        id: 'c3',
        name: '히나',
        voiceProfile: {
          mode: 'cloned_voice',
          voiceBankId: 'pc_voice_hina',
          localVoiceBlobId: 'lv_voice_hina',
        },
      },
      { isNativeAndroid: false, pcAudioStatus: pcStatus }
    );
    assert.equal(customCharRoute.voiceBankId, 'pc_voice_hina');
    assert.equal(customCharRoute.localVoiceBlobId, 'lv_voice_hina');

    // Character locked to preset_voice MUST NOT be hijacked by global cloned voice
    const presetRoute = resolveEffectiveTtsRoute(
      settings,
      { id: 'c4', name: '유우카', voiceProfile: { mode: 'preset_voice', supertonicSpeakerId: 2 } },
      { isNativeAndroid: false, pcAudioStatus: pcStatus }
    );
    assert.equal(presetRoute.route, 'pc_supertonic3_ko');
    assert.equal(presetRoute.voiceBankId, undefined);
    assert.equal(presetRoute.localVoiceBlobId, undefined);

    // Character locked to elevenlabs_direct MUST NOT be hijacked by global cloned voice
    const elRef = resolveClonedVoiceReference(eff, {
      mode: 'elevenlabs_direct',
      elevenLabsVoiceId: 'el_999',
    });
    assert.equal(elRef.hasClonedVoice, false);
    assert.equal(elRef.voiceBankId, undefined);
    assert.equal(elRef.localVoiceBlobId, undefined);
  });

  it('2. Mobile VoxCPM2 local voice recovery matches by pcVoiceBankId or falls back to latest valid local voice', async () => {
    const mockBlobs = [
      {
        id: 'lv_older',
        name: '구 음성',
        fileName: 'old.wav',
        promptText: '오래된 문장',
        language: 'ko',
        durationSec: 6,
        sampleRate: 24000,
        wavBase64: 'UklGRg==',
        waveformPeaks: [],
        pcVoiceBankId: 'pc_old_1',
        vaultPath: '/data/user/0/com.korastudio.app/files/voices/old.wav',
        createdAt: 1000,
        updatedAt: 1000,
      },
      {
        id: 'lv_latest',
        name: '최신 보이스',
        fileName: 'latest.wav',
        promptText: '최신 문장',
        language: 'ko',
        durationSec: 8,
        sampleRate: 24000,
        wavBase64: 'UklGRkY=',
        waveformPeaks: [],
        pcVoiceBankId: 'pc_latest_2',
        savedFilePath: '/data/user/0/com.korastudio.app/files/voices/latest.wav',
        createdAt: 5000,
        updatedAt: 5000,
      },
      {
        id: 'lv_empty',
        name: '빈 레코드',
        fileName: 'empty.wav',
        promptText: '',
        language: 'ko',
        durationSec: 0,
        sampleRate: 24000,
        wavBase64: '',
        waveformPeaks: [],
        createdAt: 9000,
        updatedAt: 9000,
      },
    ];

    // (a) Single getLocalVoiceBlob misses (stale localVoiceBlobId), recovers via pcVoiceBankId
    const byPc = await resolveRecoveredLocalVoiceBlob({
      localVoiceBlobId: 'lv_missing_stale',
      voiceBankId: 'pc_old_1',
      getBlob: async () => null,
      listBlobs: async () => mockBlobs,
    });
    assert.ok(byPc);
    assert.equal(byPc.id, 'lv_older');
    assert.doesNotThrow(() =>
      assertOnDeviceCloneReferenceAvailable({
        isVoxCpm2: true,
        refBase64: byPc.wavBase64,
        cachedRefPath: byPc.vaultPath || byPc.savedFilePath,
      })
    );

    // (b) No localVoiceBlobId and no voiceBankId -> recovers newest blob with valid audio (skips empty record)
    const latest = await resolveRecoveredLocalVoiceBlob({
      localVoiceBlobId: undefined,
      voiceBankId: undefined,
      getBlob: async () => null,
      listBlobs: async () => mockBlobs,
    });
    assert.ok(latest);
    assert.equal(latest.id, 'lv_latest');
    assert.doesNotThrow(() =>
      assertOnDeviceCloneReferenceAvailable({
        isVoxCpm2: true,
        refBase64: latest.wavBase64,
        cachedRefPath: latest.vaultPath || latest.savedFilePath,
      })
    );
  });

  it('3. findMatchingServerVoiceTombstone protects newly registered local voices and tolerates cross-device clock skew', () => {
    const now = 1_780_000_000_000;

    // (a) Newly registered local voice (15s ago) vs PC deletion with clock 45s ahead -> MUST NOT delete
    const skewedTombstone = [{ id: 'pc_old_same_name', name: '내 목소리', deletedAt: now + 45_000 }];
    assert.equal(
      findMatchingServerVoiceTombstone(
        {
          id: 'lv_brand_new',
          name: '내 목소리',
          createdAt: now - 15_000,
          updatedAt: now - 15_000,
        },
        skewedTombstone,
        { nowMs: now }
      ),
      null
    );

    // (b) Voice created 10 minutes ago, PC tombstone only 60s later (< clockSkewGraceMs) -> MUST NOT delete by name alone
    const minorSkewTombstone = [
      { id: 'pc_old_same_name', name: '내 목소리', deletedAt: now - 540_000 },
    ];
    assert.equal(
      findMatchingServerVoiceTombstone(
        {
          id: 'lv_recent_10m',
          name: '내 목소리',
          createdAt: now - 600_000,
          updatedAt: now - 600_000,
        },
        minorSkewTombstone,
        { nowMs: now }
      ),
      null
    );

    // (c) Stale voice created 1 hour ago, PC deleted 10 minutes ago (> clockSkewGraceMs & outside newlyCreatedGraceMs) -> matches
    const staleTombstone = [{ id: 'pc_old_same_name', name: '내 목소리', deletedAt: now - 600_000 }];
    assert.ok(
      findMatchingServerVoiceTombstone(
        {
          id: 'lv_stale_1h',
          name: '내 목소리',
          createdAt: now - 3_600_000,
          updatedAt: now - 3_600_000,
        },
        staleTombstone,
        { nowMs: now }
      )
    );

    // (d) Exact localId / pcVoiceBankId match still blocks resurrection
    assert.ok(
      findMatchingServerVoiceTombstone(
        {
          id: 'lv_exact_id',
          name: '새이름',
          createdAt: now - 10_000,
          updatedAt: now - 10_000,
        },
        [{ id: 'pc_any', localId: 'lv_exact_id', name: '구이름', deletedAt: now }],
        { nowMs: now }
      )
    );
    assert.ok(SERVER_VOICE_TOMBSTONE_CLOCK_SKEW_MS >= 60_000);
    assert.ok(SERVER_VOICE_TOMBSTONE_NEWLY_CREATED_GRACE_MS >= 60_000);
  });

  it('4. voice.importVoice passes preassignedVoiceId into registerConditionedVoice and routing RPC preserves global defaults', () => {
    const rpcSrc = readNorm('src/sdk/ronaDomainRpcHandlers.ts');
    assert.match(rpcSrc, /localId:\s*preassignedVoiceId/);
    assert.match(rpcSrc, /defaultClonedVoiceBankId/);
    assert.match(rpcSrc, /defaultClonedLocalVoiceBlobId/);
  });

  it('5. KoraOnDevicePlugin & MainActivity wire SD lookahead, TE CPU promotion, floor-loop guard, and KoraQwen3Tts cleanup', () => {
    const javaSrc = readNorm('android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java');
    const mainActSrc = readNorm('android/app/src/main/java/com/korastudio/app/MainActivity.java');

    // Lookahead non-consuming delimiter in SD_WEIGHT_TYPE_FILENAME_PAT
    assert.match(javaSrc, /\(\?=\$\|\[\^a-z0-9\]\)/);

    // TE=CPU auto-promotion & floor condition blocking
    assert.match(javaSrc, /shouldOffloadHexagonTextEncoderToCpu\(/);
    assert.match(javaSrc, /isHexagonAtSingleHtpDiskUnbatchedFloor\(/);
    assert.match(javaSrc, /HexagonRecoveryAction\.PROMOTE_TE_TO_CPU/);
    assert.match(javaSrc, /HexagonRecoveryAction\.FALLBACK_NON_HEXAGON/);

    // KoraQwen3Tts public cleanup wiring in MainActivity & KoraOnDevicePlugin
    assert.match(mainActSrc, /stopKoraQwen3TtsIfRegistered\(/);
    assert.match(mainActSrc, /bridge\.getPlugin\("KoraQwen3Tts"\)/);
    assert.match(javaSrc, /releaseQwen3TtsEngineInternal\(/);
    assert.match(javaSrc, /shouldSkipQwen3TtsCleanupForReason\(/);
  });

  it('6. App.tsx lowers MAX_KEEP_ALIVE_STACK by platform and prunes dormant tabStack tabs on kora:memory-cleanup', () => {
    const appSrc = readNorm('src/App.tsx');
    assert.match(appSrc, /const\s+MAX_KEEP_ALIVE_STACK\s*=\s*isDesktopApp\(\)\s*\?\s*[56]\s*:\s*[34]\s*;/);
    assert.doesNotMatch(appSrc, /const\s+MAX_KEEP_ALIVE_STACK\s*=\s*10\s*;/);
    assert.match(appSrc, /const\s+trimmedTabStack:\s*AppTab\[\]\s*=\s*curActiveTab\s*===\s*'home'\s*\?\s*\['home'\]\s*:\s*\['home',\s*curActiveTab\]/);
    assert.match(appSrc, /setTabStack\(trimmedTabStack\)/);
  });

  it('7. ronaBridgeBootstrap revokes generatedBlobCache ObjectURLs on kora:memory-cleanup and memory_cleanup host event', async () => {
    const sb = createBootstrapSandbox();

    // Generate two cached Blob URLs via RPC responses
    const req1 = sb.rona.images.generate({ prompt: 'a' });
    const rpc1 = sb.postedToParent.find((m) => m.__ronaRpc && m.method === 'images.generate');
    sb.emitParentMessage({
      __ronaRpcRes: true,
      requestId: rpc1.requestId,
      ok: true,
      result: { __ronaDataBuffer: new Uint8Array([1, 2, 3, 4]).buffer, __ronaDataMime: 'image/png' },
    });
    const res1 = await req1;
    assert.ok(res1.dataUrl.startsWith('blob:mock-'));

    // Dispatch kora:memory-cleanup -> MUST revoke cached generated Blob URL
    sb.window.dispatchEvent({ type: 'kora:memory-cleanup' });
    assert.ok(
      sb.revokedUrls.includes(res1.dataUrl),
      `expected ${res1.dataUrl} to be revoked on kora:memory-cleanup`
    );

    // Second generated Blob URL -> cleared via parent host __ronaEvent memory_cleanup signal
    const req2 = sb.rona.images.generate({ prompt: 'b' });
    const rpc2 = sb.postedToParent.filter((m) => m.__ronaRpc && m.method === 'images.generate')[1];
    sb.emitParentMessage({
      __ronaRpcRes: true,
      requestId: rpc2.requestId,
      ok: true,
      result: { __ronaDataBuffer: new Uint8Array([5, 6, 7, 8]).buffer, __ronaDataMime: 'image/png' },
    });
    const res2 = await req2;
    assert.ok(res2.dataUrl.startsWith('blob:mock-'));

    sb.emitParentMessage({ __ronaEvent: true, kind: 'memory_cleanup' });
    assert.ok(
      sb.revokedUrls.includes(res2.dataUrl),
      `expected ${res2.dataUrl} to be revoked on host memory_cleanup event`
    );
  });

  it('8. Android build.gradle version bumped to 1.0.398 / versionCode 498', () => {
    const gradle = readNorm('android/app/build.gradle');
    assert.match(gradle, /koraVersionCode'\)\s*\?:\s*'498'/);
    assert.match(gradle, /koraVersionName'\)\s*\?:\s*'1\.0\.398'/);
  });
});
