import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  sanitizeLightweightStatusHtml,
  sanitizeScopedStatusCss,
} from '../src/utils/chatFormatting.ts';
import { applyApiSecretsToSettings } from '../src/utils/secretSyncMerge.ts';
import {
  buildLocalChangesFromSnapshot,
  applyPulledRecordsToLocal,
  SYNC_LEGACY_BASELINE_TS,
} from '../src/utils/ronaSyncClient.ts';
import { planOnDeviceZonosChunks } from '../src/utils/voiceEmotionProsody.ts';
import { runOnDeviceZonosCloneSegments } from '../src/utils/unifiedVoiceRouter.ts';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => readFileSync(path.join(repoRoot, rel), 'utf8');

function createMockLocalStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      store.set(String(k), String(v));
    },
    removeItem: (k) => {
      store.delete(String(k));
    },
    clear: () => store.clear(),
  };
}

describe('Patch v1.0.379 Audit Batch 4 — Security, Sync LWW, Android/Voice Stability & UX', () => {
  it('1. Blocks slash-separated XSS, entity-encoded javascript URLs, and @media global CSS escape while preserving RisuAI status cards (P0-02)', () => {
    const xssPayload =
      '<div class="hud"><img/src=x/onerror=alert(1)><a/href="javascript:alert(2)">link</a><a href="&#106;avascript:alert(3)">ent</a><svg/onload=alert(4)></svg></div>';
    const res = sanitizeLightweightStatusHtml(xssPayload);
    assert.equal(/onerror/i.test(res.html), false, `onerror leaked: ${res.html}`);
    assert.equal(/onload/i.test(res.html), false, `onload leaked: ${res.html}`);
    assert.equal(/javascript:/i.test(res.html), false, `javascript: leaked: ${res.html}`);
    assert.equal(/<svg/i.test(res.html), false, `<svg leaked: ${res.html}`);

    const escapedCss = sanitizeScopedStatusCss(
      '@media all { body { display: none !important; } .hp { color: #22c55e; } } @supports (display: grid) { html { background: red; } }'
    );
    assert.equal(/\bbody\s*\{/i.test(escapedCss), false, `unscoped body leaked: ${escapedCss}`);
    assert.equal(/\bhtml\s*\{/i.test(escapedCss), false, `unscoped html leaked: ${escapedCss}`);
    assert.ok(escapedCss.includes('.rona-status-card-scope { display: none'));
    assert.ok(escapedCss.includes('.rona-status-card-scope .hp { color: #22c55e; }'));

    const validCard = sanitizeLightweightStatusHtml(
      '<style>.status-box { border: 1px solid #38bdf8; } @media (max-width: 600px) { .status-box { padding: 8px; } }</style>' +
        '<div class="status-box"><h3>서연 상태창</h3><table><tr><th>HP</th><td>100 / 100</td></tr></table><img src="https://example.com/avatar.png" alt="portrait" /></div>'
    );
    assert.equal(validCard.title, '서연 상태창');
    assert.ok(validCard.html.includes('<table>'));
    assert.ok(validCard.html.includes('https://example.com/avatar.png'));
    assert.ok(validCard.styleCss.includes('.rona-status-card-scope .status-box'));
  });

  it('2. Protects backup export/import secrets and enforces Non-Empty LWW for sdModel secrets (P0-12 · P0-04)', () => {
    const appSrc = readSrc('src/App.tsx');
    const stripFnStart = appSrc.indexOf('function stripSensitiveTokensFromSettings');
    const stripFnEnd = appSrc.indexOf('function collectApiSecretsFromSettings', stripFnStart);
    assert.ok(stripFnStart > 0 && stripFnEnd > stripFnStart);
    const stripFnBody = appSrc.slice(stripFnStart, stripFnEnd);
    assert.ok(stripFnBody.includes("pcServerAccessToken: ''"), 'pcServerAccessToken must be stripped from backups/mirror');

    const importStart = appSrc.indexOf('const migrated = migrateLegacyImageSettings(data.settings);');
    const importEnd = appSrc.indexOf('flushAllPendingPersistedWrites();', importStart);
    assert.ok(importStart > 0 && importEnd > importStart);
    const importBody = appSrc.slice(importStart, importEnd);
    assert.ok(importBody.includes('pcServerAccessToken: prev.pcServerAccessToken'));
    assert.ok(importBody.includes('providerApiKeys: { ...(prev.providerApiKeys || {}) }'));
    assert.ok(importBody.includes('elevenLabsApiKey: prev.voiceRouting?.elevenLabsApiKey'));
    assert.ok(importBody.includes('customApiKey: prev.embeddingRouting?.customApiKey'));
    assert.ok(importBody.includes('prevSdModelKeys'));

    // Stale vaultReady closure fix & clearedAt tombstone support in App.tsx
    assert.ok(appSrc.includes('vaultReadyRef.current'));
    assert.ok(appSrc.includes('loadLocalSecretClearedTimestamps'));
    assert.ok(appSrc.includes('SYNC_LEGACY_BASELINE_TS'));

    // Non-Empty LWW for sdModel: empty value without clearedAt must NOT wipe existing model apiKey
    const baseSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      sdStudio: {
        ...DEFAULT_ENGINE_SETTINGS.sdStudio,
        models: [
          {
            id: 'nai-v4',
            name: 'NAI V4',
            kind: 'checkpoint',
            apiKey: 'secret-nai-key',
          },
        ],
      },
    };
    const preserved = applyApiSecretsToSettings(baseSettings, {
      'sdModel:nai-v4': { value: '', updatedAt: 5000 },
    });
    assert.equal(preserved.sdStudio?.models?.[0]?.apiKey, 'secret-nai-key');

    const cleared = applyApiSecretsToSettings(baseSettings, {
      'sdModel:nai-v4': { value: '', updatedAt: 6000, clearedAt: 6000 },
    });
    assert.equal(cleared.sdStudio?.models?.[0]?.apiKey, '');
  });

  it('3. Enforces LWW & deletion tombstones across activeHypaPresetId, hypa-preset:, mergedSnap, Risu IDB & assetStore (P0-05 · P0-06 · P0-15 · P1-13 · P1-14 · P1-20)', async () => {
    const origLs = globalThis.localStorage;
    globalThis.localStorage = createMockLocalStorage();
    try {
      const prefs = {
        enabled: true,
        namespaces: ['characters', 'chats', 'ltm', 'presets', 'galleryMeta', 'risuData', 'secrets'],
        autoSync: true,
        syncGalleryBlobs: true,
        syncRisuData: false,
        syncApiTokens: true,
      };
      const baseSnap = {
        characters: [],
        personas: [],
        activePersonaId: '',
        userPersonaName: '사용자',
        groupWorldviews: [],
        sessionsByChar: {},
        groupSessions: [],
        ltmMemories: [],
        presets: [],
        hypaPresets: [
          {
            id: 'custom-hypa-1',
            name: '커스텀 하이파',
            summaryPrompt: '요약',
            summaryIntervalTurns: 8,
            maxInjectTokens: 1200,
            updatedAt: new Date(10_000).toISOString(),
          },
        ],
        activeHypaPresetId: 'hypa-balanced',
        activeHypaPresetUpdatedAt: 0,
        customAgents: [],
        customSkills: [],
        activeChatAgentId: '',
        activeWorkshopAgentId: '',
      };

      // Unmodified default activeHypaPresetId must NOT be pushed with `now`
      const unmodifiedChanges = buildLocalChangesFromSnapshot(baseSnap, prefs, 999_999, {}, {});
      const hypaActiveDefault = unmodifiedChanges.find((c) => c.change.id === 'hypa-settings:active');
      assert.equal(hypaActiveDefault, undefined, 'unmodified default hypa-balanced must not push with now');

      // Explicit user switch back to hypa-balanced MUST push with explicit: true and explicit timestamp
      const explicitChanges = buildLocalChangesFromSnapshot(
        { ...baseSnap, activeHypaPresetUpdatedAt: 50_000 },
        prefs,
        999_999,
        {},
        {}
      );
      const hypaActiveExplicit = explicitChanges.find((c) => c.change.id === 'hypa-settings:active');
      assert.ok(hypaActiveExplicit, 'explicit activeHypaPresetId revert should push');
      assert.equal(hypaActiveExplicit.change.updatedAt, 50_000);
      assert.equal(hypaActiveExplicit.change.payload.explicit, true);

      // Remote ltm deletion of hypa-preset:custom-hypa-1 must delete it locally (P0-06)
      const tombstones = {};
      const syncedHashes = {};
      const applied = await applyPulledRecordsToLocal(
        DEFAULT_ENGINE_SETTINGS,
        [
          {
            id: 'hypa-preset:custom-hypa-1',
            namespace: 'ltm',
            updatedAt: 20_000,
            deleted: true,
            deletedAt: 20_000,
            deviceId: 'remote-pc',
            cursor: 2,
            payload: null,
          },
        ],
        baseSnap,
        prefs,
        tombstones,
        syncedHashes
      );
      assert.ok(Array.isArray(applied.patch.hypaPresets), 'ltm hypa-preset deletion must mark hypaPresets dirty');
      assert.equal(applied.patch.hypaPresets.length, 0, 'deleted hypa-preset must be removed');
      assert.equal(tombstones['ltm:hypa-preset:custom-hypa-1']?.deleted, true);
    } finally {
      globalThis.localStorage = origLs;
    }

    assert.equal(SYNC_LEGACY_BASELINE_TS, 1_000);
    const syncSrc = readSrc('src/utils/ronaSyncClient.ts');
    assert.ok(syncSrc.includes('postPullMergedSnap = mergedSnap;'));
    assert.ok(syncSrc.includes('risuModules: patch.risuModules ?? snapForMerge.risuModules'));
    assert.ok(syncSrc.includes('apiSecrets: patch.apiSecrets ?? snapForMerge.apiSecrets'));
    assert.ok(syncSrc.includes('await enqueuePendingChanges(unsent.slice(0, 200));'));

    const risuStorageSrc = readSrc('src/utils/risuSyncStorage.ts');
    assert.ok(risuStorageSrc.includes('untrackedBaselineTs?: number;'));
    assert.ok(syncSrc.includes('untrackedBaselineTs:'));

    const assetSrc = readSrc('src/utils/assetStore.ts');
    assert.ok(assetSrc.includes('deletedAssetTombstones: existingAssetTombs'));
    assert.ok(assetSrc.includes('isExpressionTombstoned('));

    const v15Src = readSrc('src/sdk/ronaDomainRpcV15Handlers.ts');
    assert.ok(v15Src.includes("pushOnly: direction === 'push'"));
    assert.ok(v15Src.includes("pullOnly: direction === 'pull'"));
    assert.ok(v15Src.includes("prevPrefs.namespaces.includes('secrets')"));

    const idbSrc = readSrc('src/utils/studioPersistenceIdb.ts');
    assert.ok(idbSrc.includes('req.onblocked ='));
    assert.ok(idbSrc.includes('if (pendingWrites.has(key))'));
  });

  it('4. Fixes Android LiteRT JSON keys, KeepAlive stopSelf race, MainActivity workload guard & MobileNode NaN/SSE (P0-03 · P0-17)', () => {
    const pluginJava = readSrc('android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java');
    assert.equal(pluginJava.includes('"liteRtRuntime.'), false, 'corrupted LiteRT JSON keys must not remain');
    for (const key of [
      '"liteRtLoadedModel"',
      '"liteRtLoadedPath"',
      '"liteRtRequestedMaxTokens"',
      '"liteRtContextFallbackApplied"',
      '"liteRtContextFallbackReason"',
      '"liteRtHasVision"',
    ]) {
      assert.ok(pluginJava.includes(key), `missing restored LiteRT JSON key: ${key}`);
    }

    const keepAliveJava = readSrc('android/app/src/main/java/com/korastudio/app/KoraKeepAliveService.java');
    assert.ok(keepAliveJava.includes('svc.stopSelfResult(expectedStartId)'));
    assert.ok(keepAliveJava.includes('sLastStartId = startId;'));
    assert.ok(keepAliveJava.includes('Always release one-shot WifiLock'));

    const mainActJava = readSrc('android/app/src/main/java/com/korastudio/app/MainActivity.java');
    assert.ok(mainActJava.includes('!KoraKeepAliveService.hasRunningWorkload()'));

    const mobileNodeJava = readSrc('android/app/src/main/java/com/korastudio/app/RonaMobileNodeServer.java');
    assert.ok(mobileNodeJava.includes('class TrackingOutputStream'));
    assert.ok(mobileNodeJava.includes('!trackedOut.hasWritten()'));
    assert.ok(mobileNodeJava.includes('Double.isFinite(flowShift)'));
    assert.ok(mobileNodeJava.includes('Double.isFinite(dg)'));
  });

  it('5. Implements ZONOS3-Mini Phase A normalize-first sentence boundary chunking without touching protected voice engine files & stops TTS deadlocks/races (P0-07 · P1-11 · P1-12)', async () => {
    // Non-terminal [요다죠네까] syllables must NOT trigger mid-sentence false splits
    const nonTerminalText =
      '푸른 바다 위를 천천히 걸으면서 모두 다 함께 아까 말한 그 언덕보다 더 높은 곳까지 올라가기로 약속했다. 바람이 정말 시원하게 불어온다.';
    const chunksA = planOnDeviceZonosChunks(nonTerminalText, { softMaxChars: 135, hardMaxChars: 160 });
    assert.equal(chunksA.length, 1, `should stay 1 chunk within 160 chars, got: ${JSON.stringify(chunksA)}`);

    // Number/date expansion must be measured AFTER normalization so every chunk strictly obeys <= 160 chars
    const expandingLongText =
      '2026년 12월 29일 오후 3시 45분에 12345원짜리 티켓을 2장 예매했고, 98.5% 확률로 15분 안에 도착할 예정이야. ' +
      '바다 위를 건너서 모두 다 함께 아까 말한 카페보다 더 조용한 바닷가 전망대에서 따뜻한 커피를 마시면서 천천히 이야기를 나누자. ' +
      '돌아오는 길에는 저녁 7시 30분 기차를 타면 딱 맞을 거야!';
    const chunksB = planOnDeviceZonosChunks(expandingLongText, { softMaxChars: 135, hardMaxChars: 160 });
    assert.ok(chunksB.length >= 2);
    for (const c of chunksB) {
      assert.ok(c.length <= 160, `chunk exceeded 160 chars after normalization (${c.length}): ${c}`);
      assert.equal(/\.\.|…/.test(c), false, `ellipsis leaked into ZONOS chunk: ${c}`);
    }

    // Bridge test: omits redundant referenceWavBase64 on chunk index >= 1 when referenceWavPath exists
    const calls = [];
    await runOnDeviceZonosCloneSegments({
      speakable: expandingLongText,
      pauseScale: 1.0,
      voiceId: 'voice-test',
      referenceWavBase64: 'BASE64_WAV_DATA',
      referenceWavPath: '/data/user/0/com.korastudio.app/files/voices/voice-test.wav',
      speed: 1.0,
      generation: 7,
      isCancelled: () => false,
      bridge: {
        synthesizeZonosClone: async (opts) => {
          calls.push(opts);
          return { ok: true, cancelled: false };
        },
      },
    });
    assert.ok(calls.length >= 2);
    assert.equal(calls[0].referenceWavBase64, 'BASE64_WAV_DATA');
    assert.equal(calls[1].referenceWavBase64, '');

    const voiceSrc = readSrc('src/utils/unifiedVoiceRouter.ts');
    assert.ok(voiceSrc.includes('activeAudioCancelResolver'));
    assert.ok(voiceSrc.includes('activeMlKitCancelResolver'));
    assert.ok(voiceSrc.includes('const myGeneration = ++activePlaybackGeneration;'));
    assert.ok(voiceSrc.includes('MAX_RECORDING_SEC'));

    const chatSrc = readSrc('src/components/ChatWorkspace.tsx');
    assert.ok(chatSrc.includes('maxChunkChars: 135'));
    assert.ok((chatSrc.match(/resetStreamingTtsQueue\(\)/g) || []).length >= 4);

    const groupSrc = readSrc('src/components/GroupChatView.tsx');
    assert.ok(groupSrc.includes('maxChunkChars: 135'));
    assert.ok((groupSrc.match(/resetStreamingTtsQueue\(\)/g) || []).length >= 4);
  });

  it('6. Verifies video cancel, server.ts OTA guard, optical 1-line input centering, Korean IME guards, UI panels, memory leaks & v1.0.379 bump (P0-16 · P1-01 · P1-02 · P1-05 · P1-06 · P1-31)', () => {
    const pcClientSrc = readSrc('src/utils/pcServerClient.ts');
    assert.ok(pcClientSrc.includes('await cancelActivePcServerVideoJob().catch(() => undefined);'));
    const serverTsSrc = readSrc('server.ts');
    assert.ok(serverTsSrc.includes("app.use('/api/ota-module-zip', requireServerTokenIfConfigured);"));
    assert.ok(serverTsSrc.includes('upstream.body.getReader()'));

    const perfSrc = readSrc('src/components/ChatPerfPrimitives.tsx');
    assert.ok(perfSrc.includes('pt-[13px] pb-[11px] text-sm leading-[20px]'));
    assert.ok(perfSrc.includes('e.nativeEvent.isComposing || e.keyCode === 229'));
    assert.ok(perfSrc.includes('el.scrollHeight'));

    const cssSrc = readSrc('src/index.css');
    assert.ok(cssSrc.includes('@layer components {'));

    for (const rel of [
      'src/components/WorkshopCopilotTab.tsx',
      'src/components/CommaTokenInput.tsx',
      'src/components/WorkshopLorebookList.tsx',
      'src/components/ModelHubPanel.tsx',
      'src/components/NumericInput.tsx',
      'src/components/PcServerAdminCards.tsx',
      'src/components/settings/MiniAppPermissionsView.tsx',
    ]) {
      const src = readSrc(rel);
      assert.ok(src.includes('e.nativeEvent.isComposing || e.keyCode === 229'), `${rel} missing IME Enter guard`);
    }

    const pcPanelSrc = readSrc('src/components/PcServerSettingsPanel.tsx');
    const noticeIdx = pcPanelSrc.indexOf('{notice && (');
    const hideBlockIdx = pcPanelSrc.indexOf('{!hideConnectionBlock && (');
    assert.ok(noticeIdx > 0 && hideBlockIdx > noticeIdx, 'PcServerSettingsPanel notice must render outside !hideConnectionBlock');

    const vaultSrc = readSrc('src/components/CartridgeVaultModal.tsx');
    assert.ok((vaultSrc.match(/role="alert"/g) || []).length >= 3, 'CartridgeVaultModal must render error banner inside modal sheets');

    const risuSrc = readSrc('src/components/RisuFullMiniApp.tsx');
    assert.ok(risuSrc.includes("if (bundleStatus !== 'ready' || !supportsOnDemandRisu || !settings.risuAutoUpdate) return;"));

    const dlSrc = readSrc('src/utils/modelHubDownloader.ts');
    assert.ok(dlSrc.includes('PC_POLL_MAX_CONSECUTIVE_FAILURES'));
    assert.ok(dlSrc.includes("document.visibilityState === 'hidden'"));

    const buildGradle = readSrc('android/app/build.gradle');
    const vcMatch = buildGradle.match(/koraVersionCode'\)\s*\?:\s*'(\d+)'/);
    const vnMatch = buildGradle.match(/koraVersionName'\)\s*\?:\s*'1\.0\.(\d+)'/);
    assert.ok(vcMatch && Number(vcMatch[1]) >= 479);
    assert.ok(vnMatch && Number(vnMatch[1]) >= 379);
  });
});
