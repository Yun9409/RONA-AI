import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import { handleDomainExtensionRpc } from '../src/sdk/ronaDomainRpcHandlers.ts';
import {
  DEFAULT_RISU_OTA_MANIFEST_URL,
  normalizeRisuOtaManifestUrl,
} from '../src/utils/componentUpdater.ts';
import {
  deleteLocalVoiceBlob,
  listLocalVoiceBlobs,
  saveLocalVoiceBlob,
} from '../src/utils/elevenLabsAudioConditioner.ts';
import { resolveEffectiveTtsRoute } from '../src/utils/unifiedVoiceRouter.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

describe('RONA v1.0.374 real-device QA defect regressions', () => {
  it('Task 1: normalizeRisuOtaManifestUrl migrates legacy repo URLs to rona-mod-risu-bridge', () => {
    assert.equal(normalizeRisuOtaManifestUrl(undefined), DEFAULT_RISU_OTA_MANIFEST_URL);
    assert.equal(normalizeRisuOtaManifestUrl(''), DEFAULT_RISU_OTA_MANIFEST_URL);
    assert.equal(normalizeRisuOtaManifestUrl('   '), DEFAULT_RISU_OTA_MANIFEST_URL);

    const legacyUrls = [
      'https://github.com/Yun9409/RONA-AI/releases/download/risu-latest/risu-version.json',
      'https://github.com/Yun9409/Kora-Studio/releases/download/risu-latest/risu-version.json',
      'https://github.com/Yun9409/KoraStudio/releases/download/risu-latest/risu-version.json',
    ];
    for (const url of legacyUrls) {
      assert.equal(normalizeRisuOtaManifestUrl(url), DEFAULT_RISU_OTA_MANIFEST_URL);
    }

    assert.equal(
      normalizeRisuOtaManifestUrl(DEFAULT_RISU_OTA_MANIFEST_URL),
      DEFAULT_RISU_OTA_MANIFEST_URL
    );
    const customUrl = 'https://github.com/example/custom-risu/releases/download/v1/risu-version.json';
    assert.equal(normalizeRisuOtaManifestUrl(customUrl), customUrl);

    const updaterSrc = readFileSync(path.join(repoRoot, 'src/utils/componentUpdater.ts'), 'utf8');
    assert.match(updaterSrc, /normalizeRisuOtaManifestUrl\(options\?\.risuManifestUrl\)/);

    const risuSrc = readFileSync(path.join(repoRoot, 'src/components/RisuFullMiniApp.tsx'), 'utf8');
    const calls = risuSrc.match(/normalizeRisuOtaManifestUrl\(/g) || [];
    assert.ok(calls.length >= 2, 'RisuFullMiniApp must call normalizeRisuOtaManifestUrl in both OTA paths');
  });

  it('Task 2: resolveEffectiveTtsRoute respects preset_voice and avoids hijacking PC-only voiceBankId', () => {
    const baseVoiceRouting = {
      ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
      enabled: true,
      ttsProvider: 'ondevice_zonos3_clone',
    };

    // Case A1: preset_voice on Android without PC -> ondevice_supertonic3_ko
    const androidPresetRoute = resolveEffectiveTtsRoute(
      {
        ...DEFAULT_ENGINE_SETTINGS,
        activeLlmRuntime: 'llama_native',
        pcServerEnabled: false,
        pcServerBaseUrl: '',
        voiceRouting: baseVoiceRouting,
      },
      {
        id: 'char-preset-1',
        name: '프리셋 캐릭터',
        voiceProfile: { mode: 'preset_voice', supertonicSpeakerId: 2 },
      },
      { isNativeAndroid: true, pcAudioStatus: null }
    );
    assert.equal(androidPresetRoute.route, 'ondevice_supertonic3_ko');
    assert.equal(androidPresetRoute.usesPcServer, false);
    assert.equal(androidPresetRoute.supertonicSpeakerId, 2);

    // Case A2: preset_voice with PC server connected -> pc_supertonic3_ko
    const pcSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      activeLlmRuntime: 'api',
      pcServerEnabled: true,
      pcServerLlmActive: true,
      pcServerBaseUrl: 'http://192.168.0.10:8787',
      voiceRouting: baseVoiceRouting,
    };
    const pcPresetRoute = resolveEffectiveTtsRoute(
      pcSettings,
      {
        id: 'char-preset-2',
        name: 'PC 프리셋 캐릭터',
        voiceProfile: { mode: 'preset_voice', supertonicSpeakerId: 2 },
      },
      {
        isNativeAndroid: true,
        pcAudioStatus: {
          ok: true,
          engines: { tts: { zonos3_clone: { available: true } } },
        },
      }
    );
    assert.equal(pcPresetRoute.route, 'pc_supertonic3_ko');
    assert.equal(pcPresetRoute.usesPcServer, true);

    // Case B: PC-only voiceBankId (no localVoiceBlobId) -> pc_zonos3_clone even if global is ondevice_zonos3_clone
    const pcOnlyCloneRoute = resolveEffectiveTtsRoute(
      pcSettings,
      {
        id: 'char-pc-clone',
        name: 'PC 복제 캐릭터',
        voiceProfile: { mode: 'cloned_voice', voiceBankId: 'pc-voice-only-1' },
      },
      {
        isNativeAndroid: true,
        pcAudioStatus: {
          ok: true,
          engines: { tts: { zonos3_clone: { available: true } } },
        },
      }
    );
    assert.equal(pcOnlyCloneRoute.route, 'pc_zonos3_clone');
    assert.equal(pcOnlyCloneRoute.usesPcServer, true);

    // Case C: localVoiceBlobId present -> stays on ondevice_zonos3_clone
    const localCloneRoute = resolveEffectiveTtsRoute(
      pcSettings,
      {
        id: 'char-local-clone',
        name: '로컬 복제 캐릭터',
        voiceProfile: {
          mode: 'cloned_voice',
          voiceBankId: 'pc-voice-1',
          localVoiceBlobId: 'local-blob-1',
        },
      },
      {
        isNativeAndroid: true,
        pcAudioStatus: {
          ok: true,
          engines: { tts: { zonos3_clone: { available: true } } },
        },
      }
    );
    assert.equal(localCloneRoute.route, 'ondevice_zonos3_clone');
    assert.equal(localCloneRoute.usesPcServer, false);
  });

  it('Task 3: voice.deleteVoice cleans up linked local IDB voice blobs on target=pc and target=both', async () => {
    const origFetch = globalThis.fetch;
    const now = Date.now();
    const makeRecord = (id, pcVoiceBankId) => ({
      id,
      name: id,
      fileName: `${id}.wav`,
      promptText: '',
      language: 'ko',
      durationSec: 2,
      sampleRate: 44100,
      wavBase64: 'UklGRg==',
      waveformPeaks: [0.1, 0.2],
      pcVoiceBankId,
      createdAt: now,
      updatedAt: now,
    });

    await saveLocalVoiceBlob(makeRecord('lv_linked_374', 'pc_target_374'));
    await saveLocalVoiceBlob(makeRecord('lv_linked_both_374', 'pc_target_both_374'));
    await saveLocalVoiceBlob(makeRecord('lv_other_374', 'pc_keep_374'));

    const deps = {
      getSettings: () => ({
        ...DEFAULT_ENGINE_SETTINGS,
        activeLlmRuntime: 'api',
        pcServerEnabled: true,
        pcServerLlmActive: true,
        pcServerBaseUrl: 'http://127.0.0.1:48799',
      }),
      getModels: () => [],
      getCharacters: () => [],
    };

    try {
      globalThis.fetch = async (url) => {
        const deletedId = String(url).includes('pc_target_both_374')
          ? 'pc_target_both_374'
          : 'pc_target_374';
        const body = JSON.stringify({ ok: true, id: deletedId });
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () => body,
          json: async () => ({ ok: true, id: deletedId }),
        };
      };

      const pcRes = await handleDomainExtensionRpc(
        'voice.deleteVoice',
        { voiceId: 'pc_target_374', target: 'pc' },
        deps
      );
      assert.equal(pcRes.handled, true);
      assert.equal(pcRes.result.ok, true);

      let ids = (await listLocalVoiceBlobs()).map((v) => v.id);
      assert.equal(ids.includes('lv_linked_374'), false);
      assert.equal(ids.includes('lv_other_374'), true);

      const bothRes = await handleDomainExtensionRpc(
        'voice.deleteVoice',
        { voiceId: 'pc_target_both_374', target: 'both' },
        deps
      );
      assert.equal(bothRes.handled, true);
      assert.equal(bothRes.result.ok, true);

      ids = (await listLocalVoiceBlobs()).map((v) => v.id);
      assert.equal(ids.includes('lv_linked_both_374'), false);
      assert.equal(ids.includes('lv_other_374'), true);
    } finally {
      globalThis.fetch = origFetch;
      await deleteLocalVoiceBlob('lv_linked_374').catch(() => undefined);
      await deleteLocalVoiceBlob('lv_linked_both_374').catch(() => undefined);
      await deleteLocalVoiceBlob('lv_other_374').catch(() => undefined);
    }
  });

  it('Task 4: ChatWorkspace tools menu uses 2-column scrollable grid without text-[11px]', () => {
    const src = readFileSync(path.join(repoRoot, 'src/components/ChatWorkspace.tsx'), 'utf8');
    const startIdx = src.indexOf('toolsMenuOpen && (');
    assert.ok(startIdx >= 0, 'toolsMenuOpen modal block must exist');
    const endIdx = src.indexOf('</AnimatePresence>', startIdx);
    assert.ok(endIdx > startIdx, 'toolsMenuOpen modal closing </AnimatePresence> must exist');
    const block = src.slice(startIdx, endIdx);

    assert.match(block, /sm:max-w-md/);
    assert.match(block, /max-h-\[85dvh\]/);
    assert.match(block, /overflow-y-auto/);
    assert.match(block, /overscroll-contain/);
    assert.match(block, /grid grid-cols-2 gap-2/);
    assert.match(block, /col-span-2/);
    assert.ok(!block.includes('text-[11px]'), 'toolsMenuOpen modal must not contain text-[11px]');
  });
});
