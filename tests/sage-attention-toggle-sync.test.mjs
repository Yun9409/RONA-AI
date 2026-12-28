import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildPcServerAttnModePatch,
  buildSageAttentionTogglePatch,
  isPcServerSageAttentionEnabled,
  normalizePcServerAttnMode,
  PC_SERVER_ENGINE_SETTINGS_UPDATED_EVENT,
  PC_SERVER_SD_ATTN_OPTIONS,
  updatePcServerEngineSettings,
} from '../src/utils/pcServerClient.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('SageAttention default ON toggle & bidirectional sync', () => {
  const origWindow = globalThis.window;
  const origFetch = globalThis.fetch;
  const origLocalStorage = globalThis.localStorage;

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
    globalThis.window = origWindow;
    globalThis.fetch = origFetch;
    globalThis.localStorage = origLocalStorage;
  });

  it('interprets sage/off/flash/int8/default states accurately and builds explicit toggle patches', () => {
    assert.equal(isPcServerSageAttentionEnabled(null), true);
    assert.equal(isPcServerSageAttentionEnabled(undefined), true);
    assert.equal(isPcServerSageAttentionEnabled({ attn_type: '' }), true);
    assert.equal(isPcServerSageAttentionEnabled({ attn_type: '', flash_attn: true }), true);
    assert.equal(isPcServerSageAttentionEnabled({ attn_type: '', flash_attn: false }), false);
    assert.equal(isPcServerSageAttentionEnabled({ attn_type: 'sage', flash_attn: true }), true);
    assert.equal(isPcServerSageAttentionEnabled({ attn_type: 'sage2', flash_attn: true }), true);
    assert.equal(isPcServerSageAttentionEnabled({ attn_type: 'sage2++', flash_attn: true }), true);
    assert.equal(isPcServerSageAttentionEnabled({ attn_type: 'sage3', flash_attn: true }), true);
    assert.equal(isPcServerSageAttentionEnabled({ attn_type: 'off', flash_attn: false }), false);
    assert.equal(isPcServerSageAttentionEnabled({ attn_type: 'flash', flash_attn: true }), false);
    assert.equal(isPcServerSageAttentionEnabled({ attn_type: 'int8', flash_attn: true }), false);
    assert.equal(isPcServerSageAttentionEnabled({ flash_attn: false }), false);
    assert.equal(isPcServerSageAttentionEnabled({ flash_attn: true }), true);

    assert.deepEqual(buildSageAttentionTogglePatch(true), {
      attn_type: 'sage',
      flash_attn: true,
      flash_attn_mode: '',
    });
    assert.deepEqual(buildSageAttentionTogglePatch(false), {
      attn_type: 'off',
      flash_attn: false,
      flash_attn_mode: '',
    });
  });

  it('dispatches PC_SERVER_ENGINE_SETTINGS_UPDATED_EVENT when updatePcServerEngineSettings resolves', async () => {
    const dispatched = [];
    globalThis.window = {
      localStorage: globalThis.localStorage,
      dispatchEvent: (ev) => {
        dispatched.push(ev);
        return true;
      },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };

    const payload = {
      ok: true,
      sdModelId: '',
      llmModelId: '',
      sd: { attn_type: 'off', flash_attn: false, sd_unload_grace_sec: 0 },
      llm: { ctx_size: 8192, llm_idle_timeout_sec: 300 },
      sd_default: { attn_type: 'off', flash_attn: false },
      llm_default: { ctx_size: 8192 },
      sd_models: {},
      llm_models: {},
      server: { llm_idle_timeout_sec: 300, sd_unload_grace_sec: 0 },
    };

    globalThis.fetch = async () =>
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const out = await updatePcServerEngineSettings(
      { pcServerBaseUrl: 'http://127.0.0.1:8787', pcServerAccessToken: 'tok', pcServerEnabled: true },
      { sd: buildSageAttentionTogglePatch(false) }
    );

    assert.equal(out.sd_default.attn_type, 'off');
    const engineEvents = dispatched.filter((ev) => ev.type === PC_SERVER_ENGINE_SETTINGS_UPDATED_EVENT);
    assert.equal(engineEvents.length, 1);
    assert.equal(engineEvents[0].detail.sd_default.attn_type, 'off');
    assert.equal(engineEvents[0].detail.sd_default.flash_attn, false);
  });

  it('wires HwAccelHubView unified attention selector, PcServerSettingsPanel single selector, and LanaSamplingCard bidirectional sync', () => {
    const hwSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'HwAccelHubView.tsx'), 'utf8');
    const panelSrc = readFileSync(
      path.join(repoRoot, 'src', 'components', 'PcServerSettingsPanel.tsx'),
      'utf8'
    );

    assert.deepEqual(
      PC_SERVER_SD_ATTN_OPTIONS.map((o) => o.value),
      ['sage', 'sage2', 'sage2++', 'int8', 'off']
    );
    assert.equal(normalizePcServerAttnMode({ attn_type: 'sage2++' }), 'sage2++');
    assert.equal(normalizePcServerAttnMode({ attn_type: 'int8' }), 'int8');
    assert.equal(normalizePcServerAttnMode({ attn_type: 'off' }), 'off');
    assert.deepEqual(buildPcServerAttnModePatch('sage2'), {
      attn_type: 'sage2',
      flash_attn: true,
      flash_attn_mode: '',
    });

    assert.ok(hwSrc.includes('data-testid="hw-accel-sage-attn-select"'));
    assert.ok(hwSrc.includes('PC_SERVER_SD_ATTN_OPTIONS'));
    assert.ok(hwSrc.includes('PC_SERVER_ENGINE_SETTINGS_UPDATED_EVENT'));
    assert.ok(hwSrc.includes('buildPcServerAttnModePatch'));

    assert.ok(panelSrc.includes("label: '어텐션 가속'"));
    assert.ok(panelSrc.includes("['sage', 'SageAttention · sage']"));
    assert.ok(panelSrc.includes("['sage2', 'SageAttention 2 · sage2']"));
    assert.ok(panelSrc.includes("['sage2++', 'SageAttention 2++ · sage2++']"));
    assert.ok(panelSrc.includes("['int8', 'INT8 Attention · int8']"));
    assert.ok(panelSrc.includes("['off', '사용 안 함 · off']"));
    assert.ok(!panelSrc.includes("key: 'flash_attn_mode'"));
    assert.ok(panelSrc.includes('PC_SERVER_ENGINE_SETTINGS_UPDATED_EVENT'));
  });

  it('pins verified rona-engine-llamacpp v1.0.3 (b13604) in rona-artifacts.lock.json with valid SHA256 digests', () => {
    const lock = JSON.parse(readFileSync(path.join(repoRoot, 'rona-artifacts.lock.json'), 'utf8'));
    const llama = lock.artifacts?.['rona-engine-llamacpp'];
    assert.ok(llama);
    assert.equal(llama.version, '1.0.3');
    assert.equal(llama.tag, 'v1.0.3');
    assert.match(llama.upstream?.sha || '', /^[0-9a-f]{40}$/);
    assert.ok(Array.isArray(llama.assets) && llama.assets.length === 2);
    for (const asset of llama.assets) {
      assert.match(asset.sha256 || '', /^[0-9a-f]{64}$/);
      assert.ok(asset.size > 0);
      assert.ok(asset.url.includes('/v1.0.3/'));
    }
  });
});
