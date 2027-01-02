import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(repoRoot, '..');

function readNorm(absPath) {
  return readFileSync(absPath, 'utf8').replace(/\r\n/g, '\n');
}

if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      store.set(k, String(v));
    },
    removeItem: (k) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (i) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
}
if (!globalThis.window) {
  globalThis.window = {
    localStorage: globalThis.localStorage,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
}

const remixHelpers = await import('../src/utils/galleryRemixHelpers.ts');
const chatFormatting = await import('../src/utils/chatFormatting.ts');
const { processRisuDisplayContent } = await import('../src/utils/risuRenderer.ts');
const promptsChat = await import('../src/utils/promptsChatClient.ts');
const { handleDomainExtensionRpc } = await import('../src/sdk/ronaDomainRpcHandlers.ts');
const { DEFAULT_ENGINE_SETTINGS } = await import('../src/data/defaults.ts');
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const { ChatFormattedText } = await import('../src/components/ChatFormattedText.tsx');
const { GalleryRemixModal } = await import('../src/components/GalleryRemixModal.tsx');

describe('Batch 27 [1]: Gallery upscaled image remix 1MP aspect-ratio-preserving normalization (32px standard)', () => {
  it('normalizes upscaled 1:1, 2:3, 3:2, 3:4, 4:3, 9:16, 16:9 images to unified 32px 1MP buckets without distortion', () => {
    const upscaledCases = [
      { raw: [1728, 2304], expected: { width: 864, height: 1152 }, ratioLabel: '3:4 2x (1728x2304)' },
      { raw: [1536, 2048], expected: { width: 864, height: 1152 }, ratioLabel: '3:4 (1536x2048)' },
      { raw: [3456, 4608], expected: { width: 864, height: 1152 }, ratioLabel: '3:4 4x (3456x4608)' },
      { raw: [2304, 1728], expected: { width: 1152, height: 864 }, ratioLabel: '4:3 2x (2304x1728)' },
      { raw: [2048, 1536], expected: { width: 1152, height: 864 }, ratioLabel: '4:3 (2048x1536)' },
      { raw: [4608, 3456], expected: { width: 1152, height: 864 }, ratioLabel: '4:3 4x (4608x3456)' },
      { raw: [1664, 2496], expected: { width: 832, height: 1248 }, ratioLabel: '2:3 2x (1664x2496)' },
      { raw: [3328, 4992], expected: { width: 832, height: 1248 }, ratioLabel: '2:3 4x (3328x4992)' },
      { raw: [2000, 3000], expected: { width: 832, height: 1248 }, ratioLabel: '2:3 (2000x3000)' },
      { raw: [2496, 1664], expected: { width: 1248, height: 832 }, ratioLabel: '3:2 2x (2496x1664)' },
      { raw: [3000, 2000], expected: { width: 1248, height: 832 }, ratioLabel: '3:2 (3000x2000)' },
      { raw: [3072, 5376], expected: { width: 768, height: 1344 }, ratioLabel: '9:16 4x (3072x5376)' },
      { raw: [1536, 2688], expected: { width: 768, height: 1344 }, ratioLabel: '9:16 2x (1536x2688)' },
      { raw: [1080, 1920], expected: { width: 768, height: 1344 }, ratioLabel: '9:16 FHD (1080x1920)' },
      { raw: [2160, 3840], expected: { width: 768, height: 1344 }, ratioLabel: '9:16 4K (2160x3840)' },
      { raw: [2688, 1536], expected: { width: 1344, height: 768 }, ratioLabel: '16:9 2x (2688x1536)' },
      { raw: [1920, 1080], expected: { width: 1344, height: 768 }, ratioLabel: '16:9 FHD (1920x1080)' },
      { raw: [2048, 2048], expected: { width: 1024, height: 1024 }, ratioLabel: '1:1 2x (2048x2048)' },
      { raw: [4096, 4096], expected: { width: 1024, height: 1024 }, ratioLabel: '1:1 4x (4096x4096)' },
    ];

    for (const tc of upscaledCases) {
      const actual = remixHelpers.resolveRemixTargetDimensions('original', tc.raw[0], tc.raw[1]);
      assert.deepEqual(
        actual,
        tc.expected,
        `${tc.ratioLabel} (${tc.raw[0]}x${tc.raw[1]}) must normalize to ${tc.expected.width}x${tc.expected.height}`
      );
      assert.equal(actual.width % 32, 0);
      assert.equal(actual.height % 32, 0);
      assert.ok(actual.width >= remixHelpers.GALLERY_REMIX_MIN_DIM);
      assert.ok(actual.height >= remixHelpers.GALLERY_REMIX_MIN_DIM);
      assert.ok(actual.width * actual.height <= remixHelpers.GALLERY_REMIX_MAX_ORIGINAL_AREA);
    }
  });

  it('preserves <= 1MP original images without downscaling and enforces 512px minimum', () => {
    const standardCases = [
      [512, 768],
      [768, 512],
      [832, 1248],
      [1248, 832],
      [1024, 1024],
      [864, 1152],
      [1152, 864],
      [768, 1344],
      [1344, 768],
    ];
    for (const [w, h] of standardCases) {
      const res = remixHelpers.resolveRemixTargetDimensions('original', w, h);
      assert.deepEqual(res, { width: w, height: h }, `${w}x${h} must stay untouched`);
    }
    assert.deepEqual(remixHelpers.resolveRemixTargetDimensions('original', 256, 384), {
      width: 512,
      height: 512,
    });
  });

  it('detects normalized original aspect ratio consistently while keeping manual 512..2048 step-32 inputs intact', () => {
    assert.equal(remixHelpers.detectGalleryRemixAspectRatioId(832, 1248, 3328, 4992), 'original');
    assert.equal(remixHelpers.detectGalleryRemixAspectRatioId(864, 1152, 1728, 2304), 'original');
    assert.equal(remixHelpers.detectGalleryRemixAspectRatioId(1024, 1024, 4096, 4096), 'original');
    assert.equal(remixHelpers.detectGalleryRemixAspectRatioId(1152, 864, 2304, 1728), 'original');
    assert.equal(remixHelpers.detectGalleryRemixAspectRatioId(1024, 1024, 3328, 4992), '1:1');
    assert.equal(remixHelpers.detectGalleryRemixAspectRatioId(2048, 2048, 3328, 4992), null);
    assert.equal(remixHelpers.snapDimensionMultipleOf32(2048, 512, 2048), 2048);
    assert.equal(remixHelpers.snapDimensionMultipleOf32(256, 512, 2048), 512);
    assert.equal(remixHelpers.snapDimensionMultipleOf64(256, 256, 2048), 256);

    const html = renderToStaticMarkup(
      React.createElement(GalleryRemixModal, {
        open: true,
        mode: 'variation',
        activeEnvironmentLabel: 'PC 서버',
        isServerImage: true,
        sourceWidth: 3328,
        sourceHeight: 4992,
        fallbackWidth: 1024,
        fallbackHeight: 1024,
        modelOptions: [{ id: 'm1', label: 'Model 1', source: 'server' }],
        selectedModelId: 'm1',
        onSelectModelId: () => {},
        aspectRatio: 'original',
        onSelectAspectRatio: () => {},
        widthDraft: '832',
        heightDraft: '1248',
        onChangeWidthDraft: () => {},
        onChangeHeightDraft: () => {},
        positiveDraft: '1girl',
        negativeDraft: '',
        seedDraft: '',
        onChangePositiveDraft: () => {},
        onChangeNegativeDraft: () => {},
        onChangeSeedDraft: () => {},
        remixing: false,
        remixStatus: null,
        remixProgress: null,
        remixTargetDims: null,
        remixError: null,
        completedResult: null,
        onDismissError: () => {},
        onClose: () => {},
        onCancel: () => {},
        onSubmit: () => {},
      })
    );
    assert.ok(html.includes('832 × 1248'), 'variation modal must display 1MP normalized 832 × 1248');
    assert.equal(html.includes('2048 × 2048'), false, 'must never squash 3328x4992 into 2048 × 2048');

    const editHtml = renderToStaticMarkup(
      React.createElement(GalleryRemixModal, {
        open: true,
        mode: 'edit',
        activeEnvironmentLabel: 'PC 서버',
        isServerImage: true,
        sourceWidth: 1728,
        sourceHeight: 2304,
        fallbackWidth: 1024,
        fallbackHeight: 1024,
        modelOptions: [{ id: 'm1', label: 'Model 1', source: 'server' }],
        selectedModelId: 'm1',
        onSelectModelId: () => {},
        aspectRatio: '3:4',
        onSelectAspectRatio: () => {},
        widthDraft: '864',
        heightDraft: '1152',
        onChangeWidthDraft: () => {},
        onChangeHeightDraft: () => {},
        positiveDraft: '1girl',
        negativeDraft: '',
        seedDraft: '',
        onChangePositiveDraft: () => {},
        onChangeNegativeDraft: () => {},
        onChangeSeedDraft: () => {},
        remixing: false,
        remixStatus: null,
        remixProgress: null,
        remixTargetDims: null,
        remixError: null,
        completedResult: null,
        onDismissError: () => {},
        onClose: () => {},
        onCancel: () => {},
        onSubmit: () => {},
      })
    );
    assert.ok(editHtml.includes('min="512"'), 'edit modal dimension inputs must use min=512');
    assert.ok(editHtml.includes('step="32"'), 'edit modal dimension inputs must use step=32');
  });
});

describe('Batch 27 [2]: Chat safe inline HTML underline, mark, sub, sup & XSS safety', () => {
  it('tokenizes attribute-less <u>, <mark>, <sub>, <sup> and keeps attributed/script tags as plain text', () => {
    const tokens = chatFormatting.tokenizeChatText(
      '앞 <u>밑줄 강조</u> <mark>강조</mark> H<sub>2</sub>O x<sup>3</sup> 끝'
    );
    assert.ok(tokens.some((t) => t.kind === 'underline' && t.text === '밑줄 강조'));
    assert.ok(tokens.some((t) => t.kind === 'mark' && t.text === '강조'));
    assert.ok(tokens.some((t) => t.kind === 'sub' && t.text === '2'));
    assert.ok(tokens.some((t) => t.kind === 'sup' && t.text === '3'));

    const unsafeTokens = chatFormatting.tokenizeChatText(
      '<u onclick="alert(1)">위험</u> <mark style="color:red">속성</mark> <script>alert(1)</script>'
    );
    assert.equal(
      unsafeTokens.some((t) => t.kind === 'underline' || t.kind === 'mark'),
      false,
      'attributed safe tags must not be parsed as inline formatting tokens'
    );
    assert.ok(unsafeTokens.every((t) => t.kind === 'plain' || t.kind === 'doubleQuote'));
  });

  it('preserves safe inline HTML in processRisuDisplayContent plainText and renders safe React nodes in ChatFormattedText', () => {
    const raw =
      '첫째 줄<br><u>밑줄 강조</u>와 <mark>형광</mark>, H<sub>2</sub>O, x<sup>3</sup>';
    const processed = processRisuDisplayContent(raw, undefined, [], '사용자');
    assert.equal(processed.hasRichUiOrAssets, false);
    assert.ok(processed.plainText.includes('<u>밑줄 강조</u>'));
    assert.ok(processed.plainText.includes('<mark>형광</mark>'));
    assert.ok(processed.plainText.includes('<sub>2</sub>'));
    assert.ok(processed.plainText.includes('<sup>3</sup>'));

    const markup = renderToStaticMarkup(
      React.createElement(ChatFormattedText, {
        text: processed.plainText,
        theme: 'light',
      })
    );
    assert.ok(markup.includes('<u class="underline decoration-current underline-offset-2">밑줄 강조</u>'));
    assert.ok(markup.includes('<mark class="px-1 py-0.5 rounded bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]">형광</mark>'));
    assert.ok(markup.includes('<sub class="text-[0.82em] align-sub">2</sub>'));
    assert.ok(markup.includes('<sup class="text-[0.82em] align-super">3</sup>'));

    // Script / attributed tag stays escaped literal text in React output
    const unsafeMarkup = renderToStaticMarkup(
      React.createElement(ChatFormattedText, {
        text: '<script>alert(1)</script> <u onclick="x()">텍스트</u>',
        theme: 'dark',
      })
    );
    assert.equal(unsafeMarkup.includes('<script>'), false);
    assert.ok(unsafeMarkup.includes('&lt;script&gt;'));
    assert.equal(unsafeMarkup.includes('onclick="x()"'), false);

    // Existing Markdown parsing intact: H5/H6, escaped table pipe, checklist, tilde fence, double backticks, paren URL
    const mdSample = [
      '##### 다섯째 제목',
      '###### 여섯째 제목',
      '| 식 | 설명 |',
      '| --- | --- |',
      '| a \\| b | 파이프 |',
      '- [x] 완료',
      '- [ ] 미완료',
      '``inline `tick` code`` 및 [C 언어](https://en.wikipedia.org/wiki/C_(programming_language))',
      '~~~ts',
      'const box: Box<string> = { html: "<div>ok</div>" };',
      '~~~',
    ].join('\n');
    const blocks = chatFormatting.parseMarkdownBlocks(mdSample);
    assert.ok(blocks.some((b) => b.kind === 'heading' && b.level === 5));
    assert.ok(blocks.some((b) => b.kind === 'heading' && b.level === 6));
    assert.ok(blocks.some((b) => b.kind === 'table' && b.rows[0]?.[0] === 'a | b'));
    assert.ok(blocks.some((b) => b.kind === 'ul' && b.entries?.[0]?.checked === true && b.entries?.[1]?.checked === false));
    assert.ok(blocks.some((b) => b.kind === 'code' && b.lang === 'ts' && b.code.includes('Box<string>')));

    const inlineToks = chatFormatting.tokenizeChatText(
      '``inline `tick` code`` 및 [C 언어](https://en.wikipedia.org/wiki/C_(programming_language))'
    );
    assert.ok(inlineToks.some((t) => t.kind === 'code' && t.text === 'inline `tick` code'));
    assert.ok(
      inlineToks.some(
        (t) => t.kind === 'link' && t.href === 'https://en.wikipedia.org/wiki/C_(programming_language)'
      )
    );
  });
});

describe('Batch 27 [3]: prompts.chat MCP/SSE/CSV client, variable substitution, bot conversion & UI guards', () => {
  it('parses both application/json and text/event-stream (SSE) MCP responses safely', () => {
    const jsonRes = promptsChat.parsePromptsChatMcpResponse(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ count: 1, prompts: [{ id: 'p1', title: 'Code Reviewer' }] }),
            },
          ],
        },
      }),
      'application/json'
    );
    const jsonPayload = promptsChat.extractMcpToolPayload(jsonRes);
    assert.equal(jsonPayload.count, 1);

    const sseBody = [
      ': ping',
      '',
      'event: message',
      'data: {"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{\\"skills\\":[{\\"id\\":\\"s1\\",\\"title\\":\\"SQL Auditor\\"}]}"}]}}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');
    const sseRes = promptsChat.parsePromptsChatMcpResponse(sseBody, 'text/event-stream; charset=utf-8');
    const ssePayload = promptsChat.extractMcpToolPayload(sseRes);
    assert.equal(Array.isArray(ssePayload.skills), true);
    assert.equal(ssePayload.skills[0].id, 's1');
  });

  it('falls back to prompts.csv with 15-minute TTL cache when MCP fails and resolves CSV detail', async () => {
    promptsChat.clearPromptsChatCsvCache();
    let csvFetches = 0;
    let fakeNow = 1_700_000_000_000;
    const csvFixture = [
      'act,prompt,for_devs,type,contributor',
      '"TypeScript Mentor","Act as a senior TypeScript mentor for {{topic}} and explain ""strict"" mode.",TRUE,TEXT,dev1',
      '"Story Editor","Polish the following scene for [audience] using ${tone}.",FALSE,TEXT,writer1',
    ].join('\r\n');

    const mockFetch = async (url) => {
      if (String(url).includes('/api/mcp')) {
        throw new Error('ECONNRESET');
      }
      csvFetches += 1;
      return {
        status: 200,
        headers: new Headers({ 'content-type': 'text/csv; charset=utf-8' }),
        text: async () => csvFixture,
      };
    };

    const deps = {
      fetchImpl: mockFetch,
      isNativeAndroid: false,
      now: () => fakeNow,
    };

    const first = await promptsChat.searchPromptsChat({ kind: 'prompt', query: 'TypeScript' }, deps);
    assert.equal(first.ok, true);
    assert.equal(first.fallbackUsed, true);
    assert.equal(first.source, 'csv_fallback');
    assert.ok(first.fallbackNotice);
    assert.equal(first.items.length, 1);
    assert.equal(first.items[0].title, 'TypeScript Mentor');
    assert.equal(csvFetches, 1);

    // Second search within 15-minute TTL must reuse cache without another CSV request
    fakeNow += 5 * 60 * 1000;
    const second = await promptsChat.searchPromptsChat({ kind: 'prompt', query: 'Story' }, deps);
    assert.equal(second.ok, true);
    assert.equal(second.items.length, 1);
    assert.equal(csvFetches, 1, 'CSV cache must be reused within 15m TTL');

    // Detail lookup on CSV item resolves full prompt and detects variables
    const detail = await promptsChat.getPromptsChatDetail(
      { kind: 'prompt', id: second.items[0].id },
      deps
    );
    assert.equal(detail.ok, true);
    assert.equal(detail.source, 'csv_fallback');
    assert.deepEqual(
      detail.item.variables.map((v) => v.name),
      ['audience', 'tone']
    );

    // After 15-minute TTL expires, CSV is re-fetched
    fakeNow += 16 * 60 * 1000;
    await promptsChat.searchPromptsChat({ kind: 'prompt', query: '' }, deps);
    assert.equal(csvFetches, 2, 'CSV cache must refresh after 15m TTL');
    promptsChat.clearPromptsChatCsvCache();
  });

  it('uses CapacitorHttp.request on Android native and handles MCP search_skills/get_skill/get_bot', async () => {
    const capCalls = [];
    const mockCap = async (opts) => {
      capCalls.push(opts);
      const body = JSON.parse(String(opts.data || '{}'));
      if (body.params?.name === 'get_skill') {
        return {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
          data: {
            jsonrpc: '2.0',
            id: body.id,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    id: 'sk-1',
                    title: 'Release Checklist',
                    description: 'Audits release artifacts',
                    files: [
                      {
                        filename: 'SKILL.md',
                        content: '---\nname: release-checklist\ndescription: Audits release artifacts\n---\n\n# Release Checklist\n\nCheck hashes.',
                      },
                      {
                        filename: 'references/rules.md',
                        content: 'Verify SHA-256 checksums.',
                      },
                    ],
                  }),
                },
              ],
            },
          },
        };
      }
      return {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
        data: {
          jsonrpc: '2.0',
          id: body.id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  id: 'bot-1',
                  name: 'Schema Guard',
                  icon: 'shield',
                  description: 'Protects API schemas from regressions',
                  instructions: 'Always inspect GraphQL diffs before approval.',
                  routines: [
                    {
                      name: 'PR Review',
                      type: 'event',
                      triggerLabel: 'When a PR modifies schema',
                      prompt: 'Check breaking fields.',
                    },
                    {
                      name: 'Weekly Digest',
                      type: 'schedule',
                      triggerLabel: 'Every Monday 09:00',
                      prompt: 'Summarize slow queries.',
                    },
                  ],
                }),
              },
            ],
          },
        },
      };
    };

    const skillRes = await promptsChat.getPromptsChatDetail(
      { kind: 'skill', id: 'sk-1' },
      { isNativeAndroid: true, capacitorRequest: mockCap }
    );
    assert.equal(capCalls.length, 1);
    assert.equal(skillRes.ok, true);
    assert.ok(skillRes.item.mergedSkillMarkdown.includes('## 부속 참고 문서'));
    assert.ok(skillRes.item.mergedSkillMarkdown.includes('### references/rules.md'));

    const botRes = await promptsChat.getPromptsChatDetail(
      { kind: 'bot', id: 'bot-1' },
      { isNativeAndroid: true, capacitorRequest: mockCap }
    );
    assert.equal(capCalls.length, 2);
    assert.equal(botRes.ok, true);
    assert.equal(botRes.item.convertedAgentDraft.name, 'Schema Guard');
    assert.equal(botRes.item.convertedAgentDraft.description, 'Protects API schemas from regressions');
    assert.ok(botRes.item.convertedAgentDraft.systemPrompt.includes('Always inspect GraphQL diffs'));
    assert.ok(botRes.item.convertedAgentDraft.systemPrompt.includes('## 참고 작업 체크리스트'));
    assert.ok(botRes.item.convertedAgentDraft.systemPrompt.includes('이벤트 트리거'));
    assert.ok(botRes.item.convertedAgentDraft.systemPrompt.includes('정기 루틴'));
    assert.equal(
      botRes.item.limitationNotice,
      promptsChat.PROMPTS_CHAT_BOT_LIMITATION_NOTICE
    );
  });

  it('detects and substitutes {{var}}, ${var}, and [var] while ignoring markdown links and checkboxes', () => {
    const sample =
      'Write a {{genre:fantasy}} story about ${hero} for [target audience]. See [docs](https://example.com), - [x] done, ref [1].';
    const vars = promptsChat.detectPromptTemplateVariables(sample);
    assert.deepEqual(
      vars.map((v) => ({ name: v.name, syntax: v.syntax, defaultValue: v.defaultValue })),
      [
        { name: 'genre', syntax: 'mustache', defaultValue: 'fantasy' },
        { name: 'hero', syntax: 'dollar', defaultValue: undefined },
        { name: 'target audience', syntax: 'bracket', defaultValue: undefined },
      ]
    );

    const filled = promptsChat.applyPromptTemplateVariables(sample, {
      genre: 'SF',
      hero: '아로나',
      'target audience': '독자',
    });
    assert.equal(
      filled,
      'Write a SF story about 아로나 for 독자. See [docs](https://example.com), - [x] done, ref [1].'
    );

    const partial = promptsChat.applyPromptTemplateVariables(
      sample,
      { hero: '프라나' },
      { keepUnfilled: true }
    );
    assert.ok(partial.includes('{{genre:fantasy}}'));
    assert.ok(partial.includes('프라나'));
    assert.ok(partial.includes('[target audience]'));
  });

  it('returns clear error from promptsChatTranslate RPC when no active LLM is connected', async () => {
    const rpc = await handleDomainExtensionRpc(
      'agents.updateRouting',
      {
        action: 'promptsChatTranslate',
        kind: 'prompt',
        title: 'Code Reviewer',
        description: 'Reviews code diffs',
        content: 'Review {{code}} carefully.',
      },
      {
        getSettings: () => ({
          ...DEFAULT_ENGINE_SETTINGS,
          activeLlmRuntime: 'api',
          pcServerEnabled: false,
          pcServerLlmActive: false,
          llmBaseUrl: '',
        }),
        getModels: () => [],
        getCharacters: () => [],
        isNativeAndroidOverride: false,
      }
    );
    assert.equal(rpc.handled, true);
    assert.equal(rpc.result.ok, false);
    assert.ok(String(rpc.result.error || '').includes('연결된 언어 모델'));
  });

  it('verifies rona-mod-agent-hub UI design rules, 4-theme CSS, 3 tabs, and bot notice badge', () => {
    const hubApp = readNorm(path.join(workspaceRoot, 'rona-mod-agent-hub', 'src', 'App.tsx'));
    const hubCss = readNorm(path.join(workspaceRoot, 'rona-mod-agent-hub', 'src', 'styles.css'));
    const hubManifest = JSON.parse(
      readNorm(path.join(workspaceRoot, 'rona-mod-agent-hub', 'manifest.json'))
    );

    assert.equal(hubManifest.minBridgeVersion, '1.3.0');
    assert.equal(/\btext-white\b|#FFFFFF|#F8FAFC/i.test(hubApp), false);
    assert.equal(/\btext-\[(?:8|9|10|11)px\]/.test(hubApp), false);
    assert.equal(/(본체|내장|분리\s*모듈|백엔드|프론트엔드|백·프론트|카트리지|슬롯|훅|무료|0크레딧)/.test(hubApp), false);
    assert.ok(hubApp.includes("action: 'promptsChatSearch'"));
    assert.ok(hubApp.includes("action: 'promptsChatDetail'"));
    assert.ok(hubApp.includes("action: 'promptsChatTranslate'"));
    assert.ok(
      hubApp.includes(
        '핵심 지침은 로나 에이전트로 바로 사용할 수 있으며, 정기 스케줄과 외부 이벤트 자동 실행은 수동 대화 방식으로 동작합니다.'
      )
    );
    assert.ok(hubApp.includes('한국어로 다듬어 가져오기'));
    assert.ok(hubApp.includes('에이전트로 가져오기'));
    assert.ok(hubApp.includes('스킬로 가져오기'));
    assert.equal(hubApp.includes('https://prompts.chat'), false, 'miniapp must never call prompts.chat directly');

    assert.ok(hubCss.includes(':root:not(.dark)[data-palette="plana"]'));
    assert.ok(hubCss.includes('.dark[data-palette="plana"]'));
  });
});
