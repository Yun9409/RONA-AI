#!/usr/bin/env node
/**
 * Headless Playwright verification for RONA-AI finalized UI/UX:
 * - Mobile (390x844) & Desktop (1280x800) x Dark & Light themes
 * - Asserts 0 pageerror & 0 runtime console.error
 * - Asserts Arona & Plana aurora glass backdrops & palette switching
 * - Asserts finalized 4-element Home (no bottom dock, recent history sheet, 168px hero profile, centered pinned apps, 3 slim bars)
 * - Asserts Personas view & Mini-Apps smartphone launcher (4열/5열 persistence, folder create/rename/ungroup, Store hides server/NPU)
 * - Asserts Settings Home (AI 모델·연결, 네트워크·권한 allow-all toggle, 데이터·업데이트 modals, 0 English parentheticals) & all 5 subviews
 * - Asserts 0 horizontal scroll overflow (scrollWidth <= clientWidth) on every screen
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/_kora_system_font') {
        res.writeHead(404);
        res.end();
        return;
      }
      let filePath = path.join(DIST_DIR, urlPath === '/' ? 'index.html' : urlPath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(DIST_DIR, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }));
  if (metrics.scrollWidth > metrics.clientWidth + 1 || metrics.bodyScrollWidth > metrics.clientWidth + 1) {
    throw new Error(
      `Horizontal overflow on [${label}]: doc=${metrics.scrollWidth}px body=${metrics.bodyScrollWidth}px viewport=${metrics.clientWidth}px`
    );
  }
}

async function verifyMatrixCase(browser, baseUrl, config) {
  const { name, viewport, theme } = config;
  const context = await browser.newContext({
    viewport,
    colorScheme: theme,
  });
  const page = await context.newPage();

  // Stub external network calls; include rona-mod-device-sync in ota-modules.json to assert Store filters it out
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, async (route) => {
    const reqUrl = route.request().url();
    if (reqUrl.includes('ota-modules.json')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          schemaVersion: '1.0',
          modules: [
            {
              id: 'rona-mod-device-sync',
              name: '서버 · 기기 연동',
              tagline: 'PC 서버 제어 · 모바일 노드',
              description: '시스템 항목 테스트',
              icon: 'layers',
              accent: '#0284C7',
              category: 'tools',
              installKind: 'miniapp',
              slot: 'device_sync',
              mode: 'slot-override',
              repo: 'Yun9409/rona-mod-device-sync',
              latestVersion: '1.0.0',
              downloadUrl: 'https://example.invalid/device-sync.zip',
              sizeBytes: 1024,
              sha256: '0000',
              minBridgeVersion: '1.5.0',
            },
            {
              id: 'rona-mod-lana',
              name: 'Lana',
              tagline: '로컬 · PC 이미지 스튜디오',
              description: '이미지 생성 스튜디오',
              icon: 'sparkles',
              accent: '#29B6F6',
              category: 'creative',
              installKind: 'miniapp',
              slot: 'lana',
              mode: 'slot-override',
              repo: 'Yun9409/rona-mod-lana',
              latestVersion: '1.1.39',
              downloadUrl: 'https://example.invalid/lana.zip',
              sizeBytes: 209759,
              sha256: '1111',
              minBridgeVersion: '1.2.0',
            },
            {
              id: 'rona-mod-presets',
              name: '프리셋',
              tagline: '드롭다운 프리셋 전환',
              description: '프리셋 편집',
              icon: 'sliders',
              accent: '#10B981',
              category: 'tools',
              installKind: 'miniapp',
              slot: 'presets',
              mode: 'slot-override',
              repo: 'Yun9409/rona-mod-presets',
              latestVersion: '1.2.2',
              downloadUrl: 'https://example.invalid/presets.zip',
              sizeBytes: 87323,
              sha256: '0000',
              minBridgeVersion: '1.5.0',
            },
          ],
        }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message || String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (txt.includes('_kora_system_font') || txt.includes('Failed to load resource: the server responded with a status of 404')) {
        return;
      }
      consoleErrors.push(txt);
    }
  });

  await page.addInitScript((targetTheme) => {
    try {
      localStorage.setItem(
        'kora_studio_state_v1',
        JSON.stringify({ settings: { theme: targetTheme, themePalette: 'arona', startTab: 'home' } })
      );
      localStorage.setItem(
        'rona_installed_modules_registry_v1',
        JSON.stringify([
          {
            moduleId: 'rona-mod-lana',
            packId: 'pack-sd-studio',
            name: 'Lana',
            tagline: '이미지 스튜디오',
            icon: 'sparkles',
            accent: '#29B6F6',
            mode: 'slot-override',
            slot: 'lana',
            enabled: true,
            activeVersion: '1.1.38',
            installedAt: '2026-12-27T00:00:00Z',
            updatedAt: '2026-12-27T00:00:00Z',
            versions: [],
          },
          {
            moduleId: 'rona-mod-voice-studio',
            packId: 'pack-voice-studio',
            name: '보이스 스튜디오',
            tagline: '내 목소리',
            icon: 'mic',
            accent: '#0EA5E9',
            mode: 'slot-override',
            slot: 'voice-studio',
            enabled: true,
            activeVersion: '1.4.0',
            installedAt: '2026-12-27T00:00:00Z',
            updatedAt: '2026-12-27T00:00:00Z',
            versions: [],
          },
          {
            moduleId: 'rona-mod-presets',
            packId: 'pack-presets',
            name: '프리셋',
            tagline: '프롬프트 · 샘플링',
            icon: 'sliders',
            accent: '#10B981',
            mode: 'slot-override',
            slot: 'presets',
            enabled: true,
            activeVersion: '1.2.0',
            installedAt: '2026-12-27T00:00:00Z',
            updatedAt: '2026-12-27T00:00:00Z',
            versions: [],
          },
          {
            moduleId: 'rona-mod-workshop',
            packId: 'pack-workshop',
            name: '공방',
            tagline: '캐릭터 · 세계관 제작',
            icon: 'book',
            accent: '#F59E0B',
            mode: 'slot-override',
            slot: 'workshop',
            enabled: true,
            activeVersion: '1.2.0',
            installedAt: '2026-12-27T00:00:00Z',
            updatedAt: '2026-12-27T00:00:00Z',
            versions: [],
          },
          {
            moduleId: 'rona-mod-gallery',
            packId: 'pack-image',
            name: '갤러리',
            tagline: '이미지 보관함',
            icon: 'image',
            accent: '#38BDF8',
            mode: 'slot-override',
            slot: 'gallery',
            enabled: true,
            activeVersion: '1.0.0',
            installedAt: '2026-12-27T00:00:00Z',
            updatedAt: '2026-12-27T00:00:00Z',
            versions: [],
          },
          {
            moduleId: 'rona-mod-media',
            packId: 'pack-media',
            name: '미디어',
            tagline: '오프라인 재생',
            icon: 'film',
            accent: '#F43F5E',
            mode: 'slot-override',
            slot: 'media-player',
            enabled: true,
            activeVersion: '1.0.17',
            installedAt: '2026-12-27T00:00:00Z',
            updatedAt: '2026-12-27T00:00:00Z',
            versions: [],
          },
          {
            moduleId: 'rona-mod-device-sync',
            packId: 'pack-server-hub',
            name: '서버 · 기기 연동',
            tagline: 'PC 서버 제어',
            icon: 'layers',
            accent: '#0284C7',
            mode: 'slot-override',
            slot: 'device_sync',
            enabled: true,
            activeVersion: '1.0.0',
            installedAt: '2026-12-27T00:00:00Z',
            updatedAt: '2026-12-27T00:00:00Z',
            versions: [],
          },
        ])
      );
      localStorage.setItem(
        'kora_cartridges_registry_v1',
        JSON.stringify([
          { id: 'pack-sd-studio', mounted: true },
          { id: 'pack-voice-studio', mounted: true },
          { id: 'pack-presets', mounted: true },
          { id: 'pack-workshop', mounted: true },
          { id: 'pack-image', mounted: true },
          { id: 'pack-media', mounted: true },
        ])
      );
    } catch {}
  }, theme);

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="home-screen"]', { timeout: 15000 });

  // Verify theme, Arona aurora backdrop, and absence of old bottom dock
  const envCheck = await page.evaluate(() => ({
    isDark: document.documentElement.classList.contains('dark'),
    palette: document.documentElement.getAttribute('data-palette'),
    hasBackdrop: Boolean(document.querySelector('.kora-ambient-backdrop')),
    hasStars: Boolean(document.querySelector('.rona-stars-layer')),
    hasBottomDock: Boolean(document.querySelector('[data-testid="bottom-tab-dock"]')),
  }));
  if (theme === 'dark' && !envCheck.isDark) throw new Error(`[${name}] Expected .dark class on <html>`);
  if (theme === 'light' && envCheck.isDark) throw new Error(`[${name}] Expected light theme without .dark class`);
  if (envCheck.palette !== 'arona') throw new Error(`[${name}] Expected initial arona palette, got ${envCheck.palette}`);
  if (!envCheck.hasBackdrop || !envCheck.hasStars) throw new Error(`[${name}] Missing Arona/Plana aurora backdrop or stars layer`);
  if (envCheck.hasBottomDock) throw new Error(`[${name}] Legacy bottom-tab-dock must not render`);

  // 1. Verify Finalized 4-Element Home
  await page.waitForSelector('[data-testid="home-history-btn"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="home-hero-profile"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="home-pinned-apps"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="home-nav-personas"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="home-nav-apps"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="home-nav-settings"]', { timeout: 8000 });
  const heroBox = await page.locator('[data-testid="home-hero-profile"]').boundingBox();
  if (!heroBox || heroBox.width < 175 || heroBox.height < 175) {
    throw new Error(`[${name}] Expected enlarged home-hero-profile >= 176px, got ${JSON.stringify(heroBox)}`);
  }
  await assertNoHorizontalOverflow(page, `${name}/home`);

  // Recent history modal opens and closes cleanly
  await page.click('[data-testid="home-history-btn"]');
  await page.waitForSelector('[role="dialog"][aria-label="최근 대화 기록"]', { timeout: 5000 });
  await page.click('[aria-label="닫기"]');
  await page.waitForTimeout(150);

  // 2. Tap Center Hero Profile -> enters Chat immediately
  await page.click('[data-testid="home-hero-profile"]');
  await page.waitForTimeout(300);
  await assertNoHorizontalOverflow(page, `${name}/chat`);
  // Return to Home via Chat back button
  await page.locator('[aria-label="뒤로 가기"]').locator('visible=true').first().click();
  await page.waitForSelector('[data-testid="home-screen"]', { timeout: 8000 });

  // 3. Open Personas view
  await page.click('[data-testid="home-nav-personas"]');
  await page.waitForSelector('[data-testid="personas-screen"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="personas-ai-consult-btn"]', { timeout: 5000 });
  await assertNoHorizontalOverflow(page, `${name}/personas`);
  await page.click('[aria-label="홈으로 돌아가기"]');
  await page.waitForSelector('[data-testid="home-screen"]', { timeout: 8000 });

  // 4. Open Mini-Apps Smartphone Launcher -> test 4열/5열 persistence + folder create/rename/ungroup + Store exclusion
  await page.click('[data-testid="home-nav-apps"]');
  await page.waitForSelector('[data-testid="miniapps-screen"]', { timeout: 8000 });
  await page.waitForSelector('[data-testid="miniapps-icon-grid"]', { timeout: 8000 });
  await assertNoHorizontalOverflow(page, `${name}/miniapps-4col`);

  // Verify updateCount > 0 update sheet icons & text layout
  await page.waitForSelector('[data-testid="miniapps-update-all-btn"]', { timeout: 8000 });
  await page.click('[data-testid="miniapps-update-all-btn"]');
  await page.waitForSelector('[data-testid="miniapps-update-sheet"]', { timeout: 5000 });
  const updateSheetMetrics = await page.evaluate(() => {
    const sheet = document.querySelector('[data-testid="miniapps-update-sheet"]');
    if (!sheet) return [];
    const rows = Array.from(sheet.querySelectorAll('button[data-testid^="miniapps-sheet-update-"]'));
    return rows.map((btn) => {
      const row = btn.closest('div');
      const iconWrap = row?.querySelector('div.w-9.h-9');
      const textWrap = row?.querySelector('div.flex-1.min-w-0');
      const ir = iconWrap?.getBoundingClientRect();
      const tr = textWrap?.getBoundingClientRect();
      const iconChild = iconWrap?.firstElementChild?.getBoundingClientRect();
      return {
        id: btn.getAttribute('data-testid'),
        iconW: ir?.width || 0,
        iconH: ir?.height || 0,
        childW: iconChild?.width || 0,
        childH: iconChild?.height || 0,
        textW: tr?.width || 0,
      };
    });
  });
  if (updateSheetMetrics.length < 2) {
    throw new Error(`[${name}] Expected >= 2 rows in update sheet, got ${JSON.stringify(updateSheetMetrics)}`);
  }
  for (const m of updateSheetMetrics) {
    if (m.iconW < 32 || m.iconH < 32 || Math.abs(m.iconW - m.iconH) > 2) {
      throw new Error(`[${name}] Update icon wrapper collapsed/non-square: ${JSON.stringify(m)}`);
    }
    if (m.childW > 40 || m.childH > 40) {
      throw new Error(`[${name}] Update icon overflowed 40px: ${JSON.stringify(m)}`);
    }
    if (m.textW < 40) {
      throw new Error(`[${name}] Update row text collapsed: ${JSON.stringify(m)}`);
    }
  }
  await page.click('[data-testid="miniapps-update-sheet"] button[aria-label="업데이트 목록 닫기"]');
  await page.waitForTimeout(150);

  // Toggle 4열 -> 5열
  await page.click('[data-testid="miniapps-grid-settings-btn"]');
  await page.waitForSelector('[data-testid="miniapps-cols-5"]', { timeout: 5000 });
  await page.click('[data-testid="miniapps-cols-5"]');
  const colsAfter = await page.getAttribute('[data-testid="miniapps-icon-grid"]', 'data-grid-cols');
  if (colsAfter !== '5') throw new Error(`[${name}] Expected 5-col grid, got ${colsAfter}`);
  await assertNoHorizontalOverflow(page, `${name}/miniapps-5col`);

  // Drag pack-presets onto pack-voice-studio to create a folder, rename, and ungroup
  await page.dragAndDrop(
    '[data-testid="launcher-app-pack-presets"]',
    '[data-testid="launcher-app-pack-voice-studio"]'
  );
  await page.waitForSelector('[data-testid="launcher-folder-modal"]', { timeout: 5000 });
  // Check folder 2x2 preview square slots behind the modal
  const folderPreviewCheck = await page.evaluate(() => {
    const folder = document.querySelector('[data-testid^="launcher-folder-"]');
    const slots = folder ? Array.from(folder.querySelectorAll('.grid-rows-2 > .aspect-square')) : [];
    return slots.map((el) => {
      const r = el.getBoundingClientRect();
      return { w: r.width, h: r.height };
    });
  });
  if (folderPreviewCheck.length !== 4) {
    throw new Error(`[${name}] Expected 4 folder 2x2 preview slots, got ${JSON.stringify(folderPreviewCheck)}`);
  }
  for (const s of folderPreviewCheck) {
    if (s.w < 6 || s.h < 6 || Math.abs(s.w - s.h) > 2) {
      throw new Error(`[${name}] Folder preview slot not 1:1 square: ${JSON.stringify(s)}`);
    }
  }
  await page.fill('[data-testid="folder-name-input"]', '작업 도구');
  await page.click('[data-testid="folder-ungroup-btn"]');
  await page.waitForTimeout(150);

  // Switch to Store and confirm server/device-sync & Hexagon NPU are completely hidden
  await page.click('[data-testid="miniapps-store-toggle-btn"]');
  await page.waitForTimeout(300);
  await assertNoHorizontalOverflow(page, `${name}/store`);
  const storeText = await page.evaluate(() => document.body.innerText);
  if (storeText.includes('서버 · 기기 연동') || storeText.includes('하드웨어 가속')) {
    throw new Error(`[${name}] System items must be excluded from Store`);
  }
  // Back to apps then Home
  await page.locator('[aria-label="뒤로 가기"]').locator('visible=true').first().click();
  await page.waitForSelector('[data-testid="miniapps-icon-grid"]', { timeout: 8000 });
  await page.locator('[aria-label="뒤로 가기"]').locator('visible=true').first().click();
  await page.waitForSelector('[data-testid="home-screen"]', { timeout: 8000 });

  // 5. Open Settings -> verify submenu rows, 0 English parens, 0 dev clutter, and subviews
  await page.click('[data-testid="home-nav-settings"]');
  await page.waitForSelector('[data-testid="settings-screen"]', { timeout: 10000 });
  await page.waitForSelector('[data-testid="settings-home-menu"]', { timeout: 8000 });
  for (const rowKey of [
    'inference',
    'pc_connect',
    'perf_accel',
    'voice',
    'advanced',
    'permissions',
    'theme_general',
    'chat_style',
    'data_backup',
  ]) {
    await page.waitForSelector(`[data-settings-row="${rowKey}"]`, { timeout: 5000 });
  }
  await assertNoHorizontalOverflow(page, `${name}/settings-home`);

  // Check Settings Home has 0 English parentheticals and 0 developer numeric clutter
  const settingsHomeText = await page.evaluate(() => document.body.innerText);
  const englishParenMatches = settingsHomeText.match(/\([A-Za-z][^)]*\)/g) || [];
  if (englishParenMatches.length > 0) {
    throw new Error(
      `[${name}] Found English parentheticals on Settings Home: ${englishParenMatches.join(', ')}`
    );
  }
  const devNumericPatterns = [/\bctx\s+\d+/i, /\bKV\s+f16/i, /\bQ4_K_M\b/i, /\bnGpuLayers\b/i];
  for (const pat of devNumericPatterns) {
    if (pat.test(settingsHomeText)) {
      throw new Error(`[${name}] Found developer numeric clutter on Settings Home matching ${pat}`);
    }
  }

  // theme_general -> Switch Arona -> Plana -> Arona
  await page.click('[data-settings-row="theme_general"]');
  await page.waitForSelector('[data-testid="settings-theme-general-view"]', { timeout: 8000 });
  await assertNoHorizontalOverflow(page, `${name}/settings-theme-general`);
  await page.click('[data-testid="theme-palette-plana"]');
  const planaPalette = await page.evaluate(() => document.documentElement.getAttribute('data-palette'));
  if (planaPalette !== 'plana') throw new Error(`[${name}] Expected plana palette after click`);
  await page.click('[data-testid="theme-palette-arona"]');
  await page.click('[aria-label="설정으로 돌아가기"]');
  await page.waitForSelector('[data-testid="settings-home-menu"]', { timeout: 8000 });

  // permissions -> Toggle allow-all origins ON & per-mini-app switch
  await page.click('[data-settings-row="permissions"]');
  await page.waitForSelector('[data-testid="miniapp-allow-all-origins-toggle"]', { timeout: 8000 });
  await assertNoHorizontalOverflow(page, `${name}/settings-permissions`);
  await page.click('[data-testid="miniapp-allow-all-origins-toggle"]');
  const allowAllSaved = await page.evaluate(() => localStorage.getItem('rona_miniapp_allow_all_origins_v1'));
  if (allowAllSaved !== 'true') throw new Error(`[${name}] Expected allow-all origins toggle to persist true`);
  await page.waitForSelector('[data-testid="miniapp-switch-rona-mod-presets"]', { timeout: 5000 });
  await page.click('[data-testid="miniapp-switch-rona-mod-presets"]');
  const presetSwitchAfterOff = await page.getAttribute('[data-testid="miniapp-switch-rona-mod-presets"]', 'aria-checked');
  if (presetSwitchAfterOff !== 'false') throw new Error(`[${name}] Expected presets mini-app switch to toggle off`);
  await page.click('[data-testid="miniapp-switch-rona-mod-presets"]');
  await page.click('[aria-label="설정으로 돌아가기"]');
  await page.waitForSelector('[data-testid="settings-home-menu"]', { timeout: 8000 });

  // data_backup -> Open & close Temp Files Delete and Delete All History confirm modals
  await page.click('[data-settings-row="data_backup"]');
  await page.waitForSelector('[data-testid="settings-data-backup-view"]', { timeout: 8000 });
  await assertNoHorizontalOverflow(page, `${name}/settings-data-backup`);
  await page.click('[data-testid="settings-delete-temp-files"]');
  await page.waitForSelector('[role="dialog"][aria-label="임시 파일 삭제 확인"]', { timeout: 5000 });
  await page.click('[aria-label="닫기"]');
  await page.click('[data-testid="settings-delete-all-history"]');
  await page.waitForSelector('[role="dialog"][aria-label="전체 대화 내용 삭제 확인"]', { timeout: 5000 });
  await page.click('[aria-label="닫기"]');
  await page.click('[aria-label="설정으로 돌아가기"]');
  await page.waitForSelector('[data-testid="settings-home-menu"]', { timeout: 8000 });

  // inference -> verify 0 range & 0 number inputs
  await page.click('[data-settings-row="inference"]');
  await page.waitForSelector('h1:has-text("AI 모델")', { timeout: 8000 });
  await page.waitForTimeout(150);
  await assertNoHorizontalOverflow(page, `${name}/settings-inference`);
  const forbiddenInputs = await page.evaluate(() => ({
    ranges: document.querySelectorAll('input[type="range"]').length,
    numbers: document.querySelectorAll('input[type="number"]').length,
  }));
  if (forbiddenInputs.ranges > 0 || forbiddenInputs.numbers > 0) {
    throw new Error(
      `[${name}] InferenceEquipView must have 0 sliders & 0 numeric inputs, found ${JSON.stringify(forbiddenInputs)}`
    );
  }
  await page.click('[aria-label="설정으로 돌아가기"]');
  await page.waitForSelector('[data-testid="settings-home-menu"]', { timeout: 8000 });

  // voice
  await page.click('[data-settings-row="voice"]');
  await page.waitForSelector('h1:has-text("음성 설정")', { timeout: 8000 });
  await page.waitForTimeout(150);
  await assertNoHorizontalOverflow(page, `${name}/settings-voice`);
  await page.click('[aria-label="설정으로 돌아가기"]');
  await page.waitForSelector('[data-testid="settings-home-menu"]', { timeout: 8000 });

  // chat_style
  await page.click('[data-settings-row="chat_style"]');
  await page.waitForSelector('[data-testid="settings-chat-style-preview"]', { timeout: 8000 });
  await page.waitForTimeout(150);
  await assertNoHorizontalOverflow(page, `${name}/settings-chat-style`);
  await page.click('[aria-label="설정으로 돌아가기"]');
  await page.waitForSelector('[data-testid="settings-home-menu"]', { timeout: 8000 });

  // advanced
  await page.click('[data-settings-row="advanced"]');
  await page.waitForSelector('[data-testid="advanced-settings-screen"]', { timeout: 8000 });
  await page.waitForTimeout(150);
  await assertNoHorizontalOverflow(page, `${name}/settings-advanced`);
  await page.click('[aria-label="설정으로 돌아가기"]');
  await page.waitForSelector('[data-testid="settings-home-menu"]', { timeout: 8000 });

  if (pageErrors.length > 0) {
    throw new Error(`[${name}] Page errors (${pageErrors.length}): ${pageErrors.join(' | ')}`);
  }
  if (consoleErrors.length > 0) {
    throw new Error(`[${name}] Console errors (${consoleErrors.length}): ${consoleErrors.join(' | ')}`);
  }

  await context.close();
  console.log(`PASS [${name}]: 0 pageerror, 0 console.error, Arona/Plana + Home + Personas + MiniApps(update+4/5col+folder) + Settings(subviews) OK`);
}

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    for (const channel of ['chrome', 'msedge']) {
      try {
        return await chromium.launch({ headless: true, channel });
      } catch {
        // try next channel
      }
    }
    throw new Error('No headless Chromium/Chrome/Edge browser found for Playwright');
  }
}

async function verifyQaSpecificFlows(browser, baseUrl) {
  // A) Desktop mode: 2-tab InferenceEquipView & Settings Home label
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message || String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        if (!txt.includes('_kora_system_font') && !txt.includes('status of 404')) errors.push(txt);
      }
    });
    await page.route(/^http:\/\/127\.0\.0\.1:8787\//, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, models: [] }) });
    });
    await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    await page.addInitScript(() => {
      localStorage.setItem(
        'kora_studio_state_v1',
        JSON.stringify({ settings: { theme: 'dark', themePalette: 'arona', startTab: 'home', pcServerBaseUrl: 'http://192.168.0.99:8787' } })
      );
      window.ronaDesktop = {
        isDesktop: true,
        platform: 'win32',
        getDesktopSettings: async () => ({
          autoStartServer: true,
          minimizeToTray: true,
          startWithWindows: false,
          serverPort: 8787,
        }),
        updateDesktopSettings: async (p) => ({
          autoStartServer: true,
          minimizeToTray: true,
          startWithWindows: false,
          serverPort: 8787,
          ...p,
        }),
        onDesktopSettingsChanged: () => () => {},
        hideToTray: async () => {},
        showWindow: async () => {},
        quitApp: async () => {},
        pickFile: async () => ({ canceled: true, paths: [] }),
        pickDirectory: async () => ({ canceled: true, path: '' }),
        getServerInfo: async () => ({
          running: true,
          baseUrl: 'http://127.0.0.1:8787',
          port: 8787,
          authToken: 'qa-desktop-tok',
          lanUrls: [],
          models: { llm: [], sd: [], vae: [], loras: [], upscalers: [] },
        }),
        restartServer: async () => ({
          running: true,
          baseUrl: 'http://127.0.0.1:8787',
          port: 8787,
          authToken: 'qa-desktop-tok',
          lanUrls: [],
          models: { llm: [], sd: [], vae: [], loras: [], upscalers: [] },
        }),
        onServerRestarted: () => () => {},
        rescanModels: async () => ({ llm: [], sd: [], vae: [], loras: [], upscalers: [] }),
        copyServerAddress: async () => ({ ok: true, url: 'http://127.0.0.1:8787' }),
        openExternal: async () => ({ ok: true }),
      };
    });
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="home-nav-settings"]', { timeout: 10000 });
    await page.click('[data-testid="home-nav-settings"]');
    await page.waitForSelector('[data-settings-row="pc_connect"]', { timeout: 8000 });
    const pcRowText = await page.locator('[data-settings-row="pc_connect"]').innerText();
    if (!pcRowText.includes('로컬 엔진 · 기기 연동')) {
      throw new Error(`[desktop-qa] Expected 로컬 엔진 · 기기 연동, got: ${pcRowText}`);
    }
    await page.click('[data-settings-row="inference"]');
    await page.waitForSelector('[data-testid="inference-runtime-tabs"]', { timeout: 8000 });
    const tabButtons = await page.locator('[data-testid="inference-runtime-tabs"] button').allInnerTexts();
    if (tabButtons.length !== 2 || !tabButtons[0].includes('이 PC에서 사용') || !tabButtons[1].includes('외부 API')) {
      throw new Error(`[desktop-qa] Expected 2 desktop tabs [이 PC에서 사용, 외부 API], got: ${JSON.stringify(tabButtons)}`);
    }
    const infText = await page.evaluate(() => document.body.innerText);
    if (infText.includes('기기에서 사용') || infText.includes('PC 연결 정보')) {
      throw new Error(`[desktop-qa] Desktop InferenceEquipView must hide mobile tab and remote URL form`);
    }
    await assertNoHorizontalOverflow(page, 'desktop-qa/inference');
    await page.click('[aria-label="설정으로 돌아가기"]');
    await page.waitForSelector('[data-settings-row="pc_connect"]', { timeout: 8000 });
    // Verify entering 로컬 엔진 · 기기 연동 does not crash even when status payload omits config/stt/tts
    await page.click('[data-settings-row="pc_connect"]');
    await page.waitForSelector('button:has-text("모바일 노드 연결")', { timeout: 8000 });
    await page.waitForTimeout(250);
    await assertNoHorizontalOverflow(page, 'desktop-qa/pc-connect');
    await page.locator('button:has-text("모바일 노드 연결")').first().click();
    await page.waitForTimeout(250);
    await assertNoHorizontalOverflow(page, 'desktop-qa/pc-connect-expanded');
    if (errors.length > 0) throw new Error(`[desktop-qa] Errors: ${errors.join(' | ')}`);
    await context.close();
    console.log('PASS [desktop-qa]: 2-tab InferenceEquipView & 로컬 엔진 · 기기 연동 OK');
  }

  // B) Mobile 360x800 & 390x844: ChatFormattedText + RisuMessageView bold weight >= 700, plus PresetManagerView 6-tab bar with 205 regex
  for (const mobileVp of [
    { label: 'mobile-qa-360', width: 360, height: 800 },
    { label: 'mobile-qa-390', width: 390, height: 844 },
  ]) {
    const context = await browser.newContext({ viewport: { width: mobileVp.width, height: mobileVp.height }, colorScheme: 'dark' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message || String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        if (!txt.includes('_kora_system_font') && !txt.includes('status of 404')) errors.push(txt);
      }
    });
    await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    await page.addInitScript(() => {
      const regexScripts = Array.from({ length: 205 }, (_, i) => ({
        id: `rx-${i}`,
        name: `규칙 ${i + 1}`,
        enabled: true,
        type: 'editdisplay',
        in: `foo${i}`,
        out: `bar${i}`,
      }));
      localStorage.setItem(
        'kora_studio_state_v1',
        JSON.stringify({
          settings: { theme: 'dark', themePalette: 'arona', startTab: 'home', renderRisuCustomUi: true },
          activePresetId: 'qa-preset-205',
          presets: [
            {
              id: 'qa-preset-205',
              name: 'QA 205 프리셋',
              description: '정규식 205개 검증용',
              systemPrompt: 'test',
              postHistoryInstructions: '',
              samplingOverrides: {},
              promptBlocks: [],
              toggles: [],
              regexScripts,
            },
          ],
          sessionsByChar: {
            'char-aria-01': [
              {
                id: 'sess-qa-bold',
                name: '볼드 검증',
                updatedAt: '2026-12-27T12:00:00.000Z',
                authorNote: '',
                authorNoteDepth: 2,
                memorySummary: '',
                messages: [
                  {
                    id: 'm-plain-bold',
                    role: 'assistant',
                    content: '**중요한 약속**과 **"꼭 지켜줘"**',
                    createdAt: '12:00',
                    timestamp: Date.now() - 2000,
                  },
                  {
                    id: 'm-risu-bold',
                    role: 'assistant',
                    content: '<div class="qa-rich" style="padding:8px;">**중요한 약속**과 **"꼭 지켜줘"**</div>',
                    createdAt: '12:01',
                    timestamp: Date.now() - 1000,
                  },
                ],
              },
            ],
          },
        })
      );
      localStorage.setItem(
        'kora_cartridges_registry_v1',
        JSON.stringify([{ id: 'pack-presets', mounted: true }])
      );
    });
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="home-hero-profile"]', { timeout: 10000 });
    await page.click('[data-testid="home-hero-profile"]');
    await page.waitForSelector('strong:has-text("중요한 약속")', { timeout: 8000 });
    await page.waitForTimeout(300);

    const plainBoldWeights = await page.evaluate(() => {
      const strongs = Array.from(document.querySelectorAll('strong')).filter((el) =>
        el.textContent?.includes('꼭 지켜줘') || el.textContent?.includes('중요한 약속')
      );
      return strongs.map((s) => {
        const innerSpan = s.querySelector('span');
        return {
          text: s.textContent,
          strongWeight: Number(getComputedStyle(s).fontWeight),
          spanWeight: innerSpan ? Number(getComputedStyle(innerSpan).fontWeight) : null,
        };
      });
    });
    if (plainBoldWeights.length === 0) {
      throw new Error('[mobile-qa] No bold elements found in ChatFormattedText');
    }
    for (const item of plainBoldWeights) {
      if (item.strongWeight < 700 || (item.spanWeight !== null && item.spanWeight < 700)) {
        throw new Error(`[mobile-qa] ChatFormattedText bold weight < 700: ${JSON.stringify(item)}`);
      }
    }

    // Check RisuMessageView iframe bold weights
    await page.waitForSelector('iframe', { timeout: 8000 });
    const risuFrame = page.frameLocator('iframe').first();
    await risuFrame.locator('strong:has-text("중요한 약속")').waitFor({ timeout: 5000 });
    const iframeBoldWeights = await page.evaluate(() => {
      const iframe = document.querySelector('iframe');
      const doc = iframe?.contentDocument;
      if (!doc) return [];
      return Array.from(doc.querySelectorAll('strong')).map((s) => {
        const dq = s.querySelector('.kora-dq');
        return {
          text: s.textContent,
          strongWeight: Number(getComputedStyle(s).fontWeight),
          dqWeight: dq ? Number(getComputedStyle(dq).fontWeight) : null,
        };
      });
    });
    if (iframeBoldWeights.length < 2) {
      throw new Error(`[mobile-qa] Expected >= 2 <strong> inside RisuMessageView iframe, got ${JSON.stringify(iframeBoldWeights)}`);
    }
    for (const item of iframeBoldWeights) {
      if (item.strongWeight < 700 || (item.dqWeight !== null && item.dqWeight < 700)) {
        throw new Error(`[mobile-qa] RisuMessageView iframe bold weight < 700: ${JSON.stringify(item)}`);
      }
    }

    // Return to Home -> MiniApps -> built-in PresetManagerView 6-tab bar with 205 regex
    await page.locator('[aria-label="뒤로 가기"]').locator('visible=true').first().click();
    await page.waitForSelector('[data-testid="home-nav-apps"]', { timeout: 8000 });
    await page.click('[data-testid="home-nav-apps"]');
    await page.waitForSelector('[data-testid="launcher-app-pack-presets"]', { timeout: 8000 });
    await page.click('[data-testid="launcher-app-pack-presets"]');
    await page.waitForSelector('button:has-text("정규식")', { timeout: 8000 });
    await page.waitForTimeout(200);
    await assertNoHorizontalOverflow(page, `${mobileVp.label}/preset-manager-205`);
    const presetPageText = await page.evaluate(() => document.body.innerText);
    if (presetPageText.includes('· undefined')) {
      throw new Error(`[${mobileVp.label}] PresetManagerView rendered literal "· undefined"`);
    }
    if (presetPageText.includes('프리셋 세부 설정 (샘플링)')) {
      throw new Error(`[${mobileVp.label}] PresetSamplingEditor still contains parenthetical label "(샘플링)"`);
    }
    const tabMetrics = await page.evaluate(() => {
      const labels = ['샘플링', '토글', '블록', '정규식', '출력 규칙', '모듈'];
      const buttons = Array.from(document.querySelectorAll('button')).filter((b) =>
        labels.some((l) => b.textContent?.includes(l)) && b.getAttribute('role') === 'tab'
      );
      const list = buttons.length >= 6
        ? buttons
        : Array.from(document.querySelectorAll('button')).filter((b) =>
            labels.some((l) => (b.innerText || '').trim().startsWith(l))
          ).slice(0, 6);
      return list.map((b) => {
        const spans = Array.from(b.querySelectorAll('span')).map((s) => ({
          text: (s.textContent || '').trim(),
          scrollW: s.scrollWidth,
          clientW: s.clientWidth,
        }));
        return {
          text: (b.innerText || '').replace(/\s+/g, ' ').trim(),
          scrollW: b.scrollWidth,
          clientW: b.clientWidth,
          h: b.getBoundingClientRect().height,
          spans,
        };
      });
    });
    if (tabMetrics.length < 6) {
      throw new Error(`[${mobileVp.label}] Expected 6 preset tabs, got ${JSON.stringify(tabMetrics)}`);
    }
    const regexTab = tabMetrics.find((t) => t.text.includes('정규식'));
    if (!regexTab || !regexTab.text.includes('205')) {
      throw new Error(`[${mobileVp.label}] Expected regex tab to display 205 without clipping, got ${JSON.stringify(tabMetrics)}`);
    }
    for (const t of tabMetrics) {
      if (t.scrollW > t.clientW + 1) {
        throw new Error(`[${mobileVp.label}] Preset tab clipped horizontally: ${JSON.stringify(t)}`);
      }
      for (const s of t.spans) {
        if (s.clientW > 0 && s.scrollW > s.clientW + 1) {
          throw new Error(`[${mobileVp.label}] Preset tab span clipped horizontally: ${JSON.stringify({ tab: t.text, span: s })}`);
        }
      }
    }
    const globalSummaryMetrics = await page.evaluate(() => {
      const spans = Array.from(document.querySelectorAll('span')).filter(
        (s) => (s.textContent || '').trim() === '전역 설정 사용'
      );
      return spans.map((s) => ({
        text: (s.textContent || '').trim(),
        scrollW: s.scrollWidth,
        clientW: s.clientWidth,
      }));
    });
    for (const m of globalSummaryMetrics) {
      if (m.clientW > 0 && m.scrollW > m.clientW + 1) {
        throw new Error(`[${mobileVp.label}] "전역 설정 사용" badge clipped horizontally: ${JSON.stringify(m)}`);
      }
    }

    if (errors.length > 0) throw new Error(`[${mobileVp.label}] Errors: ${errors.join(' | ')}`);
    await context.close();
    console.log(`PASS [${mobileVp.label}]: ChatFormattedText + RisuMessageView bold >= 700 & PresetManagerView 6-tab (205) OK`);
  }
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('dist/index.html not found — run npm run build first');
  }
  const { server, url } = await startStaticServer();
  const browser = await launchBrowser();
  try {
    const matrix = [
      { name: 'mobile-360-dark', viewport: { width: 360, height: 800 }, theme: 'dark' },
      { name: 'mobile-360-light', viewport: { width: 360, height: 800 }, theme: 'light' },
      { name: 'mobile-dark', viewport: { width: 390, height: 844 }, theme: 'dark' },
      { name: 'mobile-light', viewport: { width: 390, height: 844 }, theme: 'light' },
      { name: 'desktop-dark', viewport: { width: 1280, height: 800 }, theme: 'dark' },
      { name: 'desktop-light', viewport: { width: 1280, height: 800 }, theme: 'light' },
    ];
    for (const cfg of matrix) {
      await verifyMatrixCase(browser, url, cfg);
    }
    await verifyQaSpecificFlows(browser, url);
    console.log('\nALL PLAYWRIGHT UI VERIFICATION PASSES SUCCEEDED!');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('PLAYWRIGHT VERIFICATION FAILED:', err);
  process.exit(1);
});
