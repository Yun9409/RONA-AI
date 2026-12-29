import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

describe('RONA-AI KV prefix preservation, chat preload, BMoE UI, and mobile GGUF boot optimization', () => {
  it('isKvPrefixCachedRuntime and applyDynamicTurnContextForKvPrefix split tail context for PC server & LAN/Tailscale', async () => {
    const mod = await import('../src/utils/kvPrefixPolicy.ts');
    assert.equal(mod.isKvPrefixCachedRuntime({ activeLlmRuntime: 'llama_native', pcServerLlmActive: false, llmBaseUrl: '' }), true);
    assert.equal(mod.isKvPrefixCachedRuntime({ activeLlmRuntime: 'litert_native', pcServerLlmActive: false, llmBaseUrl: '' }), true);
    assert.equal(mod.isKvPrefixCachedRuntime({ activeLlmRuntime: 'aicore', pcServerLlmActive: false, llmBaseUrl: '' }), true);
    assert.equal(
      mod.isKvPrefixCachedRuntime({
        activeLlmRuntime: 'api',
        pcServerLlmActive: true,
        llmBaseUrl: 'https://my-pc.tail1234.ts.net:8787/v1',
      }),
      true
    );
    assert.equal(
      mod.isKvPrefixCachedRuntime({
        activeLlmRuntime: 'api',
        pcServerLlmActive: false,
        llmBaseUrl: 'https://laptop.tail9999.ts.net:8787/v1',
      }),
      true
    );
    assert.equal(
      mod.isKvPrefixCachedRuntime({
        activeLlmRuntime: 'api',
        pcServerLlmActive: false,
        llmBaseUrl: 'https://api.openai.com/v1',
      }),
      false
    );

    const anchor = { date: '2026-12-25', time: '18:00' };
    assert.equal(
      mod.stabilizeStaticPrefixMacros('now={{time}} today={{date}} idx={{lastmessageid}}', anchor, true),
      'now=18:00 today=2026-12-25 idx='
    );
    assert.equal(
      mod.stabilizeStaticPrefixMacros('now={{time}}', anchor, false),
      'now={{time}}'
    );

    const baseMessages = [
      { role: 'assistant', content: 'hi' },
      { role: 'user', content: 'what is the weather?' },
    ];
    const pcApplied = mod.applyDynamicTurnContextForKvPrefix({
      isKvPrefixCached: true,
      staticSystemPrompt: 'STATIC_SYS',
      dynamicTurnContext: '<turn_context>\nLTM_NOTE\n</turn_context>',
      apiMessages: baseMessages,
    });
    assert.equal(pcApplied.systemPromptForRun, 'STATIC_SYS');
    assert.equal(
      pcApplied.apiMessages[1].content,
      '<turn_context>\nLTM_NOTE\n</turn_context>\n\nwhat is the weather?'
    );

    const remoteApplied = mod.applyDynamicTurnContextForKvPrefix({
      isKvPrefixCached: false,
      staticSystemPrompt: 'STATIC_SYS',
      dynamicTurnContext: '<turn_context>\nLTM_NOTE\n</turn_context>',
      apiMessages: baseMessages,
    });
    assert.equal(
      remoteApplied.systemPromptForRun,
      'STATIC_SYS\n\n<turn_context>\nLTM_NOTE\n</turn_context>'
    );
    assert.equal(remoteApplied.apiMessages[1].content, 'what is the weather?');
  });

  it('preloadPcServerLlm calls POST /api/llm/preload and silently ignores 404 or network errors', async () => {
    const client = await import('../src/utils/pcServerClient.ts');
    const origFetch = globalThis.fetch;
    const calls = [];
    try {
      globalThis.fetch = async (url, init) => {
        calls.push({ url: String(url), method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null });
        return new Response(JSON.stringify({ ok: true, alreadyReady: true, modelId: 'qwen3-moe', engineKind: 'bmoe' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      };
      const okRes = await client.preloadPcServerLlm({
        pcServerBaseUrl: 'http://127.0.0.1:8787',
        pcServerAccessToken: 'tok',
        pcServerLlmModelId: 'qwen3-moe',
      });
      assert.equal(okRes.ok, true);
      assert.equal(okRes.alreadyReady, true);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'http://127.0.0.1:8787/api/llm/preload');
      assert.equal(calls[0].method, 'POST');
      assert.deepEqual(calls[0].body, { model: 'qwen3-moe' });

      // Older server 404 -> quiet skip
      globalThis.fetch = async () => new Response('Not Found', { status: 404 });
      const res404 = await client.preloadPcServerLlm({
        pcServerBaseUrl: 'http://127.0.0.1:8787',
        pcServerAccessToken: '',
      });
      assert.equal(res404.ok, false);
      assert.equal(res404.skipped, 'unsupported');

      // Network failure -> quiet skip
      globalThis.fetch = async () => {
        throw new Error('ECONNREFUSED');
      };
      const resNet = await client.preloadPcServerLlm({
        pcServerBaseUrl: 'http://127.0.0.1:8787',
        pcServerAccessToken: '',
      });
      assert.equal(resNet.ok, false);

      // Unconfigured -> immediate skip
      const resUnconf = await client.preloadPcServerLlm({
        pcServerBaseUrl: '',
        pcServerAccessToken: '',
      });
      assert.equal(resUnconf.ok, false);
      assert.equal(resUnconf.skipped, 'unconfigured');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('ChatWorkspace and GroupChatView wire KV prefix separation, 250ms debounced preload, and preserve compact style for mobile only', () => {
    const chatSrc = readFileSync(path.join(repoRoot, 'src/components/ChatWorkspace.tsx'), 'utf8');
    assert.ok(chatSrc.includes('isKvPrefixCachedRuntime'));
    assert.ok(chatSrc.includes('applyDynamicTurnContextForKvPrefix'));
    assert.ok(chatSrc.includes('buildChatStyleRuleBlocks(settings, { compact: isLocalRuntime })'));
    assert.ok(chatSrc.includes('preloadActiveLlm'));
    assert.ok(chatSrc.includes('hasActiveLocalImageSlot()'));
    assert.ok(chatSrc.includes('scheduleLocalLlmIdleUnload(0)'));

    const groupSrc = readFileSync(path.join(repoRoot, 'src/components/GroupChatView.tsx'), 'utf8');
    assert.ok(groupSrc.includes('isKvPrefixCachedRuntime'));
    assert.ok(groupSrc.includes('groupKvAnchorRef'));
    assert.ok(groupSrc.includes('preloadActiveLlm'));
    assert.ok(groupSrc.includes('buildChatStyleRuleBlocks(settings, { compact: isLocalRuntime })'));
    assert.ok(groupSrc.includes('scheduleLocalLlmIdleUnload(0)'));

    const routingSrc = readFileSync(path.join(repoRoot, 'src/utils/pcServerRouting.ts'), 'utf8');
    assert.ok(routingSrc.includes('export async function preloadActiveLlm'));
    assert.equal(routingSrc.includes('lastAppliedEngineSignature'), false, 'redundant MTP stopLlamaServer workaround should be removed');

    const lifecycleSrc = readFileSync(path.join(repoRoot, 'src/utils/onDeviceLifecycle.ts'), 'utf8');
    assert.ok(lifecycleSrc.includes('preloadLocalLlm'));
    assert.ok(lifecycleSrc.includes('preloadActiveLlm'));
  });

  it('PcServerSettingsPanel exposes auto/cpu prefill device without gpu literal and adds bmoe_ctx_checkpoints', () => {
    const panelSrc = readFileSync(path.join(repoRoot, 'src/components/PcServerSettingsPanel.tsx'), 'utf8');
    assert.ok(panelSrc.includes("['auto', '자동 · 메인 CUDA GPU 우선']"));
    assert.ok(panelSrc.includes("['cpu', 'CPU / 기본 장치 고정']"));
    assert.equal(panelSrc.includes("['gpu',"), false, 'unsupported gpu option literal must not be offered');
    assert.ok(panelSrc.includes("key: 'bmoe_ctx_checkpoints'"));
    assert.ok(panelSrc.includes("p.bmoe_prefill_device === 'gpu'"));
  });

  it('KoraOnDevicePlugin persists 55-token smoke probes, OpenCL kernel cache, proactive CPU mmap --no-repack, and preserves stability guards', () => {
    const javaSrc = readFileSync(
      path.join(repoRoot, 'android/app/src/main/java/com/korastudio/app/KoraOnDevicePlugin.java'),
      'utf8'
    );
    assert.ok(javaSrc.includes('kora_llama_verified_probes_v1'));
    assert.ok(javaSrc.includes('MAX_LLAMA_VERIFIED_PROBES = 64'));
    assert.ok(javaSrc.includes('buildLlamaProbeCacheKey('));
    assert.ok(javaSrc.includes('isLlamaProbeVerified('));
    assert.ok(javaSrc.includes('recordLlamaProbeVerified('));
    assert.ok(javaSrc.includes('new File(getContext().getFilesDir(), "opencl_cache")'));
    assert.ok(javaSrc.includes('env.put("GGML_OPENCL_KERNEL_CACHE_DIR", openClCacheDir.getAbsolutePath())'));
    assert.ok(javaSrc.includes('weightRamPressure > 0.58'));
    // Guard rails preserved
    assert.ok(javaSrc.includes('KORA_OPENCL_DISABLE'));
    assert.ok(javaSrc.includes('HTP0'));
    assert.ok(javaSrc.includes('SafetensorsInt8Dequantizer'));
    assert.ok(javaSrc.includes('ModelFileIntegrityValidator'));
  });

  it('lockfile and android/app/build.gradle pin rona-core-ai v1.0.9 and rona-engine-litertlm v1.1.1 without altering sibling locks', () => {
    const lock = JSON.parse(readFileSync(path.join(repoRoot, 'rona-artifacts.lock.json'), 'utf8'));
    assert.equal(lock.artifacts['rona-core-ai'].version, '1.0.11');
    assert.equal(lock.artifacts['rona-engine-litertlm'].version, '1.1.1');
    assert.equal(lock.artifacts['rona-engine-litertlm'].liteRtLmVersion, '0.21.0');
    // Guard rail sibling versions preserved
    assert.equal(lock.artifacts['rona-engine-sdcpp'].version, '1.0.5');
    assert.equal(lock.artifacts['rona-engine-llamacpp'].version, '1.0.3');
    assert.equal(lock.artifacts['rona-engine-ime'].version, '1.0.0');
    assert.equal(lock.artifacts['rona-core-image-hub'].version, '1.0.17');
    assert.equal(lock.artifacts['rona-mod-risu-bridge'].version, '1.0.0');

    const gradle = readFileSync(path.join(repoRoot, 'android/app/build.gradle'), 'utf8');
    assert.ok(gradle.includes('implementation "com.rona:rona-engine-litertlm:1.1.1"'));
  });
});
