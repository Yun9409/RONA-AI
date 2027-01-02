import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return readFileSync(path.join(repoRoot, relPath), 'utf8').replace(/\r\n/g, '\n');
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

const { processRisuDisplayContent } = await import('../src/utils/risuRenderer.ts');
const remixHelpers = await import('../src/utils/galleryRemixHelpers.ts');
const { applyLanaPrefixPresetToRequest } = await import('../src/utils/pcServerRouting.ts');
const { DEFAULT_ENGINE_SETTINGS } = await import('../src/data/defaults.ts');
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const { GalleryRemixModal } = await import('../src/components/GalleryRemixModal.tsx');

describe('Batch 26 [1]: risuRenderer.ts safe inline HTML & tilde fence routing', () => {
  it('keeps hasRichUiOrAssets === false for attribute-less safe inline HTML tags and tilde fences', () => {
    const safeInlineMsg =
      '첫째 줄<br>둘째 줄<br/> <b>굵게</b> <i>기울임</i> <u>밑줄</u> <s>취소선</s> <sub>아래</sub> <sup>위</sup> <mark>강조</mark>';
    const res1 = processRisuDisplayContent(safeInlineMsg, undefined, [], 'User');
    assert.equal(
      res1.hasRichUiOrAssets,
      false,
      'simple attribute-less safe inline HTML must stay routed to ChatFormattedText'
    );

    const tildeFenceMsg = [
      '코드 예시입니다.<br><u>중요</u>',
      '~~~ts',
      'type Box<T> = { html: "<div class=\\"card\\">hi</div>" };',
      'const arr: Array<string> = [];',
      '~~~',
      '끝입니다.',
    ].join('\n');
    const res2 = processRisuDisplayContent(tildeFenceMsg, undefined, [], 'User');
    assert.equal(
      res2.hasRichUiOrAssets,
      false,
      '~~~ts tilde code fence + <br>/<u> must stay hasRichUiOrAssets === false'
    );

    const fourTickFenceMsg = [
      '````html',
      '<div class="example"><style>.x{color:red}</style></div>',
      '````',
    ].join('\n');
    const res3 = processRisuDisplayContent(fourTickFenceMsg, undefined, [], 'User');
    assert.equal(
      res3.hasRichUiOrAssets,
      false,
      '4-backtick code fence with HTML inside must stay hasRichUiOrAssets === false'
    );
  });

  it('keeps hasRichUiOrAssets === true for real Risu rich HTML, attributes, and extraBackgroundHtml', () => {
    const richCases = [
      '<div class="status-box">HP 100</div>',
      '<style>.card{color:red}</style>텍스트',
      '<span>인라인 스팬</span>',
      '<table><tr><td>표</td></tr></table>',
      '<img src="https://example.com/a.png" alt="img">',
      '<details><summary>펼치기</summary>내용</details>',
      '<u style="color:red">속성 밑줄</u>',
      '<b class="accent">속성 굵게</b>',
      '<br class="break-line">',
    ];
    for (const sample of richCases) {
      const res = processRisuDisplayContent(sample, undefined, [], 'User');
      assert.equal(
        res.hasRichUiOrAssets,
        true,
        `expected hasRichUiOrAssets === true for: ${sample}`
      );
    }

    const bgOnly = processRisuDisplayContent('일반 텍스트<br><u>강조</u>', undefined, [], 'User', {
      extraBackgroundHtml: '<style>.bg { opacity: 0.9; }</style>',
    });
    assert.equal(
      bgOnly.hasRichUiOrAssets,
      true,
      'extraBackgroundHtml must keep hasRichUiOrAssets === true'
    );
  });
});

describe('Batch 26 [2~4]: Gallery cleanup protection, mobile scroll, and remix model popup', () => {
  const gallerySrc = readNorm('src/components/UnifiedGalleryView.tsx');
  const modalSrc = readNorm('src/components/GalleryRemixModal.tsx');

  it('guards kora:memory-cleanup with remixingRef and keeps top progress/error banners outside detail modal', () => {
    assert.match(gallerySrc, /const\s+remixingRef\s*=\s*useRef\(false\)/);
    assert.match(gallerySrc, /remixingRef\.current\s*=\s*remixing/);
    assert.match(
      gallerySrc,
      /const\s+onMemoryCleanup\s*=\s*\(\)\s*=>\s*\{[\s\S]*?setZoomLightboxOpen\(false\)[\s\S]*?exitSelectionMode\(\)[\s\S]*?if\s*\(!remixingRef\.current\)\s*\{[\s\S]*?setSelectedId\(null\)[\s\S]*?setRemixModalMode\(null\)[\s\S]*?\}/
    );
    assert.match(gallerySrc, /data-testid="gallery-remix-top-banner"/);
    assert.match(gallerySrc, /data-testid="gallery-remix-error-banner"/);
    assert.match(gallerySrc, /data-testid="gallery-remix-top-cancel-btn"/);
  });

  it('uses mobile single-scroll md:overflow-y-auto and overscroll-y-auto on prompt boxes, preserving raw prompt metadata', () => {
    assert.ok(
      gallerySrc.includes('className="flex-1 md:overflow-y-auto p-4 space-y-3.5 text-xs"'),
      'detail pane wrapper must use flex-1 md:overflow-y-auto'
    );
    assert.equal(
      gallerySrc.includes('className="flex-1 overflow-y-auto p-4 space-y-3.5 text-xs"'),
      false,
      'legacy mobile nested overflow-y-auto on detail pane wrapper must be removed'
    );
    const overscrollMatches = gallerySrc.match(/max-h-(?:28|20)\s+overflow-y-auto\s+overscroll-y-auto/g) || [];
    assert.equal(
      overscrollMatches.length,
      2,
      'both positive and negative prompt boxes must include overscroll-y-auto'
    );
    // Raw prompt saved to gallery metadata without prefix, while generateStudioImage allows model prefix application
    assert.match(gallerySrc, /prompt:\s*trimmedPrompt,\s*\n\s*negativePrompt:/);
    assert.match(gallerySrc, /generateStudioImage\(remixSettings,\s*\{[\s\S]*?promptOnly:\s*false/);
  });

  it('replaces inline aspect ratio box with dedicated remix modal featuring 1:1 Arona/Plana idle preview, target ratio switch, and edit controls', () => {
    assert.equal(
      gallerySrc.includes('data-testid="gallery-remix-aspect-ratio-box"'),
      false,
      'inline aspect ratio block must be removed from detail pane'
    );
    assert.match(gallerySrc, /data-testid="gallery-open-variation-remix-btn"/);
    assert.match(gallerySrc, /data-testid="gallery-open-edit-remix-btn"/);

    // Idle 1:1 box with Arona (light) & Plana (dark) icons
    assert.ok(existsSync(path.join(repoRoot, 'public', 'icons', 'lana-ribbon-arona.png')));
    assert.ok(existsSync(path.join(repoRoot, 'public', 'icons', 'lana-ribbon-plana.png')));
    assert.match(modalSrc, /data-testid="gallery-remix-preview-idle"/);
    assert.match(modalSrc, /aspect-square/);
    assert.match(modalSrc, /lana-ribbon-arona\.png/);
    assert.match(modalSrc, /lana-ribbon-plana\.png/);
    assert.match(modalSrc, /block\s+dark:hidden/);
    assert.match(modalSrc, /hidden\s+dark:block/);

    // Generating / completed preview switches to actual target aspect ratio
    assert.match(modalSrc, /data-testid=\{[\s\S]*?'gallery-remix-preview-active'[\s\S]*?'gallery-remix-preview-completed'/);
    assert.match(modalSrc, /aspectRatio:\s*`\$\{activePreviewDims\.width\}\s*\/\s*\$\{activePreviewDims\.height\}`/);

    // Common model select dropdown right below preview
    assert.match(modalSrc, /data-testid="gallery-remix-model-select"/);

    // Edit-mode-only ratio buttons & direct width/height inputs
    assert.match(modalSrc, /\{mode === 'edit' && \(/);
    assert.match(modalSrc, /data-testid="gallery-remix-aspect-ratios"/);
    assert.match(modalSrc, /data-testid="gallery-remix-width-input"/);
    assert.match(modalSrc, /data-testid="gallery-remix-height-input"/);
    assert.match(modalSrc, /data-testid="gallery-remix-positive-input"/);
    assert.match(modalSrc, /data-testid="gallery-remix-negative-input"/);

    // 4-theme compliance: zero legacy hardcoded blue/white hexes
    for (const [name, src] of [
      ['UnifiedGalleryView.tsx', gallerySrc],
      ['GalleryRemixModal.tsx', modalSrc],
    ]) {
      assert.equal(/#3B9EFF|#1A7FE8|#7CC4FF|#F8FAFC|#FFFFFF/i.test(src), false, `${name} must not contain hardcoded legacy hex colors`);
    }
    assert.equal(/\btext-white\b/.test(modalSrc), false, 'GalleryRemixModal.tsx must not hardcode text-white');
  });

  it('links aspect ratios, 32px width/height snapping (min 512), model dropdown options, and per-model settings & prefixes', () => {
    const labels = remixHelpers.GALLERY_REMIX_ASPECT_RATIOS.map((r) => r.label);
    assert.deepEqual(labels, ['원본 비율', '1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9']);

    assert.equal(remixHelpers.GALLERY_REMIX_MIN_DIM, 512);
    assert.equal(remixHelpers.snapDimensionMultipleOf32(850, 512, 2048), 864);
    assert.equal(remixHelpers.snapDimensionMultipleOf32(1240, 512, 2048), 1248);
    assert.equal(remixHelpers.snapDimensionMultipleOf32(256, 512, 2048), 512);
    assert.equal(remixHelpers.snapDimensionMultipleOf64(850, 256, 2048), 832);
    assert.equal(remixHelpers.detectGalleryRemixAspectRatioId(832, 1248, 1024, 1024), '2:3');
    assert.equal(remixHelpers.detectGalleryRemixAspectRatioId(864, 1152, 1024, 1024), '3:4');
    assert.equal(remixHelpers.detectGalleryRemixAspectRatioId(768, 1344, 1024, 1024), '9:16');
    assert.equal(remixHelpers.detectGalleryRemixAspectRatioId(832, 1216, 830, 1210), 'original');
    assert.equal(remixHelpers.detectGalleryRemixAspectRatioId(768, 1024, 1024, 1024), null);

    // PC server model options filter checkpoints/diffusion_models
    const serverOpts = remixHelpers.buildGalleryRemixModelOptions({
      settings: {
        ...DEFAULT_ENGINE_SETTINGS,
        pcServerSdModelId: 'model-a',
        pcServerSdModelLabel: 'Model A',
      },
      isServerImage: true,
      serverModels: [
        { id: 'llm-1', displayName: 'LLM', category: 'llm' },
        { id: 'model-a', displayName: 'Model A', category: 'checkpoints' },
        { id: 'model-b', displayName: 'Model B', category: 'diffusion_models' },
      ],
    });
    assert.deepEqual(
      serverOpts.options.map((o) => o.id),
      ['model-a', 'model-b']
    );
    assert.equal(serverOpts.defaultModelId, 'model-a');

    // On-device model options reflect vault models
    const localOpts = remixHelpers.buildGalleryRemixModelOptions({
      settings: { ...DEFAULT_ENGINE_SETTINGS, imageBackend: 'sd' },
      isServerImage: false,
      onDeviceModels: [
        { id: 'local-1', name: 'SDXL Local' },
        { id: 'local-2', name: 'Z-Image Local' },
      ],
      selectedOnDeviceModelId: 'local-2',
    });
    assert.deepEqual(
      localOpts.options.map((o) => o.id),
      ['local-1', 'local-2']
    );
    assert.equal(localOpts.defaultModelId, 'local-2');

    // Per-model saved settings & prefix resolution on PC server model switch
    const baseSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: true,
      pcServerImageActive: true,
      pcServerSdModelId: 'model-a',
      pcServerSdModelLabel: 'Model A',
      imgPromptPrefix: 'old_model_prefix',
      imgNegativePromptPrefix: 'old_neg_prefix',
      imgSteps: 28,
      imgCfgScale: 7.5,
      imgSampler: 'euler_a',
      imgPromptPrefixPresets: [
        {
          id: 'preset-b',
          name: 'Preset B',
          prefix: 'best quality, masterpiece',
          negativePrefix: 'lowres, blurry',
        },
      ],
      sdStudio: {
        ...DEFAULT_ENGINE_SETTINGS.sdStudio,
        selectedModelId: 'local-1',
        models: [
          { id: 'local-1', name: 'SDXL Local' },
          { id: 'local-2', name: 'Z-Image Local' },
        ],
        sdPerModelSettings: {
          'server:model-b': {
            prompt: '',
            negativePrompt: 'saved_b_neg',
            promptPrefixId: 'preset-b',
            promptPrefixText: '',
            promptNegativePrefixText: '',
            width: 1024,
            height: 1024,
            steps: 8,
            cfgScale: 1.0,
            distilledCfg: 3.5,
            denoisingStrength: 0.5,
            sampler: 'euler',
            scheduler: 'simple',
            seed: -1,
            autoUpscale: false,
            autoUpscaleScale: 2,
            hiresFix: { enabled: 'off', scale: 1.5, denoisingStrength: 0.35, steps: 0, upscaler: 'Latent (bicubic antialiased)', upscalerModel: '' },
            generationOptions: {},
            advancedSampling: {},
            slg: {},
            controlNet: {},
            photoMaker: {},
            pulid: {},
            vaeTiling: {},
            stepCache: {},
            loras: [{ name: 'detail_b', strength: 0.7, enabled: true }],
          },
          'local:local-2': {
            prompt: '',
            negativePrompt: 'local_2_neg',
            promptPrefixId: '',
            promptPrefixText: 'ultra detailed, anime style',
            promptNegativePrefixText: 'bad anatomy',
            width: 832,
            height: 1216,
            steps: 12,
            cfgScale: 4.5,
            distilledCfg: 3.5,
            denoisingStrength: 0.5,
            sampler: 'dpmpp2m',
            scheduler: 'karras',
            seed: -1,
            autoUpscale: false,
            autoUpscaleScale: 2,
            hiresFix: { enabled: 'off', scale: 1.5, denoisingStrength: 0.35, steps: 0, upscaler: 'Latent (bicubic antialiased)', upscalerModel: '' },
            generationOptions: {},
            advancedSampling: {},
            slg: {},
            controlNet: {},
            photoMaker: {},
            pulid: {},
            vaeTiling: {},
            stepCache: {},
            loras: [],
          },
        },
      },
    };

    const switchedServer = remixHelpers.resolveGalleryRemixExecutionSettings(baseSettings, {
      isServerImage: true,
      selectedModelId: 'model-b',
      selectedModelLabel: 'Model B',
      targetWidth: 896,
      targetHeight: 1152,
      seed: 424242,
      negativePrompt: '',
    });
    assert.equal(switchedServer.settings.pcServerSdModelId, 'model-b');
    assert.equal(switchedServer.settings.imgSteps, 8);
    assert.equal(switchedServer.settings.imgCfgScale, 1.0);
    assert.equal(switchedServer.settings.imgSampler, 'euler');
    assert.equal(switchedServer.settings.imgWidth, 896);
    assert.equal(switchedServer.settings.imgHeight, 1152);
    assert.equal(switchedServer.settings.imgSeed, 424242);
    assert.equal(switchedServer.resolvedPrefix, 'best quality, masterpiece');
    assert.equal(switchedServer.resolvedNegativePrefix, 'lowres, blurry');
    assert.equal(switchedServer.effectiveNegativePrompt, 'saved_b_neg');
    assert.equal(switchedServer.settings.activeLoras?.length, 1);

    // Switching to an unsaved server model must NOT leak previous model's prefix
    const unsavedServer = remixHelpers.resolveGalleryRemixExecutionSettings(baseSettings, {
      isServerImage: true,
      selectedModelId: 'model-brand-new',
      selectedModelLabel: 'Brand New',
      targetWidth: 1024,
      targetHeight: 1024,
      seed: 777,
      negativePrompt: 'user_neg',
    });
    assert.equal(unsavedServer.settings.pcServerSdModelId, 'model-brand-new');
    assert.equal(unsavedServer.resolvedPrefix, '');
    assert.equal(unsavedServer.settings.imgPromptPrefix, '');
    assert.equal(unsavedServer.effectiveNegativePrompt, 'user_neg');
    assert.deepEqual(unsavedServer.settings.activeLoras, []);

    // Switching on-device model applies saved local per-model settings & prefix
    const switchedLocal = remixHelpers.resolveGalleryRemixExecutionSettings(
      { ...baseSettings, pcServerImageActive: false, imageBackend: 'sd' },
      {
        isServerImage: false,
        selectedModelId: 'local-2',
        selectedModelLabel: 'Z-Image Local',
        targetWidth: 832,
        targetHeight: 1216,
        seed: 999,
        negativePrompt: '',
      }
    );
    assert.equal(switchedLocal.settings.sdStudio?.selectedModelId, 'local-2');
    assert.equal(switchedLocal.settings.imgSteps, 12);
    assert.equal(switchedLocal.settings.imgCfgScale, 4.5);
    assert.equal(switchedLocal.resolvedPrefix, 'ultra detailed, anime style');
    assert.equal(switchedLocal.resolvedNegativePrefix, 'bad anatomy');
    assert.equal(switchedLocal.effectiveNegativePrompt, 'local_2_neg');

    // End-to-end prefix application when calling applyLanaPrefixPresetToRequest with promptOnly: false
    const rawUserPrompt = '1girl, blue sky, smile';
    const appliedReq = applyLanaPrefixPresetToRequest(switchedServer.settings, {
      prompt: rawUserPrompt,
      negativePrompt: switchedServer.effectiveNegativePrompt,
      promptOnly: false,
    });
    assert.equal(
      appliedReq.params.prompt,
      'best quality, masterpiece, 1girl, blue sky, smile',
      'model prefix must be prepended at generation boundary'
    );
    assert.equal(
      appliedReq.params.negativePrompt,
      'lowres, blurry, saved_b_neg',
      'model negative prefix must be prepended at generation boundary'
    );
    // Raw prompt remains untouched for gallery metadata storage
    assert.equal(rawUserPrompt, '1girl, blue sky, smile');
  });

  it('renders GalleryRemixModal across idle 1:1 -> active target aspect -> completed states and variation vs edit modes', () => {
    const baseProps = {
      open: true,
      mode: 'variation',
      activeEnvironmentLabel: 'PC 서버',
      isServerImage: true,
      sourceWidth: 832,
      sourceHeight: 1216,
      fallbackWidth: 1024,
      fallbackHeight: 1024,
      sourceSeed: 12345,
      modelOptions: [
        { id: 'model-a', label: 'Model A', source: 'server' },
        { id: 'model-b', label: 'Model B', source: 'server' },
      ],
      selectedModelId: 'model-b',
      onSelectModelId: () => {},
      modelPreviewMeta: { steps: 20, cfgScale: 6.5, hasPrefix: true },
      aspectRatio: 'original',
      onSelectAspectRatio: () => {},
      widthDraft: '832',
      heightDraft: '1216',
      onChangeWidthDraft: () => {},
      onChangeHeightDraft: () => {},
      positiveDraft: '1girl, blue sky',
      negativeDraft: 'lowres',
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
    };

    // 1. Variation mode Idle: 1:1 square Arona/Plana icons, model dropdown, NO size/prompt controls
    const varIdleHtml = renderToStaticMarkup(React.createElement(GalleryRemixModal, baseProps));
    assert.ok(varIdleHtml.includes('data-testid="gallery-remix-preview-idle"'));
    assert.ok(varIdleHtml.includes('aspect-square'));
    assert.ok(varIdleHtml.includes('/icons/lana-ribbon-arona.png'));
    assert.ok(varIdleHtml.includes('/icons/lana-ribbon-plana.png'));
    assert.ok(varIdleHtml.includes('data-testid="gallery-remix-model-select"'));
    assert.ok(varIdleHtml.includes('Model B'));
    assert.equal(varIdleHtml.includes('data-testid="gallery-remix-aspect-ratios"'), false);
    assert.equal(varIdleHtml.includes('data-testid="gallery-remix-width-input"'), false);
    assert.equal(varIdleHtml.includes('data-testid="gallery-remix-positive-input"'), false);

    // 2. Variation mode Generating: switches from 1:1 to original target aspect 832 / 1216 + live preview
    const varActiveHtml = renderToStaticMarkup(
      React.createElement(GalleryRemixModal, {
        ...baseProps,
        remixing: true,
        remixStatus: 'PC 서버 · 생성 중',
        remixTargetDims: { width: 832, height: 1216 },
        remixProgress: {
          percent: 55,
          step: 11,
          totalSteps: 20,
          previewDataUrl: 'data:image/png;base64,AA==',
        },
      })
    );
    assert.equal(varActiveHtml.includes('data-testid="gallery-remix-preview-idle"'), false);
    assert.ok(varActiveHtml.includes('data-testid="gallery-remix-preview-active"'));
    assert.ok(varActiveHtml.includes('aspect-ratio:832 / 1216'));
    assert.ok(varActiveHtml.includes('data:image/png;base64,AA=='));
    assert.ok(varActiveHtml.includes('55%'));

    // 3. Completed state: shows finished image at generated aspect ratio
    const varDoneHtml = renderToStaticMarkup(
      React.createElement(GalleryRemixModal, {
        ...baseProps,
        completedResult: {
          id: 'remix-1',
          dataUrl: 'data:image/png;base64,BB==',
          width: 832,
          height: 1216,
          seed: 77777,
          model: 'Model B',
        },
      })
    );
    assert.ok(varDoneHtml.includes('data-testid="gallery-remix-preview-completed"'));
    assert.ok(varDoneHtml.includes('data:image/png;base64,BB=='));
    assert.ok(varDoneHtml.includes('77777'));

    // 4. Edit mode Idle: shows all 8 ratio buttons, direct width/height inputs, and prompt editors
    const editIdleHtml = renderToStaticMarkup(
      React.createElement(GalleryRemixModal, {
        ...baseProps,
        mode: 'edit',
        aspectRatio: '16:9',
        widthDraft: '1344',
        heightDraft: '768',
      })
    );
    assert.ok(editIdleHtml.includes('data-testid="gallery-remix-preview-idle"'));
    assert.ok(editIdleHtml.includes('data-testid="gallery-remix-model-select"'));
    assert.ok(editIdleHtml.includes('data-testid="gallery-remix-aspect-ratios"'));
    for (const label of ['원본 비율', '1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9']) {
      assert.ok(editIdleHtml.includes(label), `edit modal missing ratio button: ${label}`);
    }
    assert.ok(editIdleHtml.includes('data-testid="gallery-remix-width-input"'));
    assert.ok(editIdleHtml.includes('value="1344"'));
    assert.ok(editIdleHtml.includes('data-testid="gallery-remix-height-input"'));
    assert.ok(editIdleHtml.includes('value="768"'));
    assert.ok(editIdleHtml.includes('data-testid="gallery-remix-positive-input"'));
    assert.ok(editIdleHtml.includes('data-testid="gallery-remix-negative-input"'));
  });
});
