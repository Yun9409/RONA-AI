import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import { handleDomainExtensionRpc } from '../src/sdk/ronaDomainRpcHandlers.ts';
import { shouldNormalizeKoreanTextForPcRoute } from '../src/utils/unifiedVoiceRouter.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

describe('RONA v1.0.371 patch regressions', () => {
  it('enables Korean TTS normalization for pc_supertonic3_ko, pc_zonos3_clone, and pc_external_clone', () => {
    assert.equal(shouldNormalizeKoreanTextForPcRoute('pc_supertonic3_ko'), true);
    assert.equal(shouldNormalizeKoreanTextForPcRoute('pc_zonos3_clone'), true);
    assert.equal(shouldNormalizeKoreanTextForPcRoute('pc_external_clone'), true);
    assert.equal(shouldNormalizeKoreanTextForPcRoute('elevenlabs_direct'), false);

    const routerSrc = readFileSync(path.join(repoRoot, 'src/utils/unifiedVoiceRouter.ts'), 'utf8');
    assert.match(routerSrc, /shouldNormalizeKoreanTextForPcRoute\(resolved\.route\)/);
  });

  it('returns an explicit error when deleting a PC voice while PC server is disconnected', async () => {
    const res = await handleDomainExtensionRpc(
      'voice.deleteVoice',
      { voiceId: 'voice-pc-test-1', target: 'pc' },
      {
        getSettings: () => ({
          ...DEFAULT_ENGINE_SETTINGS,
          pcServerEnabled: false,
          pcServerBaseUrl: '',
        }),
        getModels: () => [],
        getCharacters: () => [],
      }
    );
    assert.equal(res.handled, true);
    assert.equal(res.result.ok, false);
    assert.match(String(res.result.error || ''), /PC 서버에 연결되어 있지 않아 삭제할 수 없습니다/);
  });

  it('returns an explicit error when target=both and PC delete fails', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    try {
      const res = await handleDomainExtensionRpc(
        'voice.deleteVoice',
        { voiceId: 'voice-pc-test-2', target: 'both' },
        {
          getSettings: () => ({
            ...DEFAULT_ENGINE_SETTINGS,
            pcServerEnabled: true,
            pcServerBaseUrl: 'http://127.0.0.1:48799',
          }),
          getModels: () => [],
          getCharacters: () => [],
        }
      );
      assert.equal(res.handled, true);
      assert.equal(res.result.ok, false);
      assert.match(String(res.result.error || ''), /PC 서버에 연결되어 있지 않아 삭제할 수 없습니다/);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('does not leave silent catch blocks on RisuAI meta writing or silent OTA check', () => {
    const javaSrc = readFileSync(
      path.join(repoRoot, 'android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java'),
      'utf8'
    );
    assert.ok(!javaSrc.includes('if (!stagedMeta.isFile())'), 'if (!stagedMeta.isFile()) must be removed');
    assert.ok(javaSrc.includes('kora-risu-meta.json.tmp'), 'atomic tmp write expected');

    const risuSrc = readFileSync(path.join(repoRoot, 'src/components/RisuFullMiniApp.tsx'), 'utf8');
    assert.ok(!risuSrc.includes('Ignore silent OTA fetch errors'), 'silent catch must be removed');
    assert.ok(risuSrc.includes('useMiniAppBackHandler'), 'RisuFullMiniApp must register mini-app back handler');
    assert.ok(risuSrc.includes('한 번 더 뒤로가면 RisuAI를 닫습니다'), 'double-back toast text must exist');
  });

  it('uses AnchoredPortalPopover in key overflow/dropdown menus and removes lg:grid-cols-6 on Home pinned apps', () => {
    for (const rel of [
      'src/components/CartridgeVaultModal.tsx',
      'src/components/WorkshopLorebookList.tsx',
      'src/components/CharComfyWorkflowEditor.tsx',
      'src/components/MlKitAssistWidgets.tsx',
      'src/components/settings/AdvancedCompactSettingsView.tsx',
    ]) {
      const src = readFileSync(path.join(repoRoot, rel), 'utf8');
      assert.ok(src.includes('AnchoredPortalPopover'), `${rel} should use AnchoredPortalPopover`);
    }
    const homeSrc = readFileSync(path.join(repoRoot, 'src/components/HomeLauncher.tsx'), 'utf8');
    assert.ok(!homeSrc.includes('lg:grid-cols-6'), 'HomeLauncher should not force fixed 6 columns');
  });
});
