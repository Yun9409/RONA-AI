import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { formatDisplayModelName } from '../src/utils/chatFormatting.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function readNormalized(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8').replace(/\r\n/g, '\n');
}

test('1. formatDisplayModelName strips Windows/POSIX paths and .gguf extension while preserving API model IDs', () => {
  // Windows full path with .gguf
  assert.equal(
    formatDisplayModelName(
      'C:\\Users\\trace\\OneDrive\\Documents\\Models\\Wicked-Stuff-26B-A4B-v3.0-Final.i1-Q5_K_M.gguf'
    ),
    'Wicked-Stuff-26B-A4B-v3.0-Final.i1-Q5_K_M'
  );
  assert.equal(
    formatDisplayModelName('D:/LLM/Local/Qwen3-30B-A3B-Q4_K_M.GGUF'),
    'Qwen3-30B-A3B-Q4_K_M'
  );
  assert.equal(
    formatDisplayModelName('C:\\models\\subfolder\\custom-local-model'),
    'custom-local-model'
  );

  // POSIX full/relative path with .gguf
  assert.equal(
    formatDisplayModelName('/home/user/models/Llama-3.3-70B-Instruct-Q4_K_M.gguf'),
    'Llama-3.3-70B-Instruct-Q4_K_M'
  );
  assert.equal(
    formatDisplayModelName('~/models/gemma-3-27b-it.gguf'),
    'gemma-3-27b-it'
  );
  assert.equal(
    formatDisplayModelName('./models/local-chat.gguf'),
    'local-chat'
  );
  assert.equal(
    formatDisplayModelName('/data/local/tmp/my-model'),
    'my-model'
  );

  // Bare .gguf filename without directory
  assert.equal(
    formatDisplayModelName('Wicked-Stuff-26B-A4B-v3.0-Final.i1-Q5_K_M.gguf'),
    'Wicked-Stuff-26B-A4B-v3.0-Final.i1-Q5_K_M'
  );

  // General API model IDs (plain and provider/model format) stay intact
  assert.equal(formatDisplayModelName('gpt-4o'), 'gpt-4o');
  assert.equal(formatDisplayModelName('gemini-2.5-pro'), 'gemini-2.5-pro');
  assert.equal(formatDisplayModelName('anthropic/claude-3.7-sonnet'), 'anthropic/claude-3.7-sonnet');
  assert.equal(formatDisplayModelName('openai/gpt-4.1-mini'), 'openai/gpt-4.1-mini');
  assert.equal(formatDisplayModelName('중단됨'), '중단됨');

  // Empty / whitespace / undefined inputs
  assert.equal(formatDisplayModelName(undefined), '');
  assert.equal(formatDisplayModelName(''), '');
  assert.equal(formatDisplayModelName('   '), '');
});

test('2. ChatMessageRow integrates all message actions into side three-dot popover menu and formats header model name', () => {
  const rowSrc = readNormalized('src/components/ChatMessageRow.tsx');
  const widgetSrc = readNormalized('src/components/MlKitAssistWidgets.tsx');

  // Legacy bottom action bar constant removed
  assert.equal(rowSrc.includes('ACTION_BTN_CLS'), false, 'Legacy bottom ACTION_BTN_CLS bar must be removed');

  // Trigger button icon, testid, ARIA attributes, 44x44 touch target, novel ml-auto, scene highlight
  assert.match(rowSrc, /\bMoreVertical\b/);
  assert.match(rowSrc, /data-testid="chat-message-menu-trigger"/);
  assert.match(rowSrc, /aria-label="메시지 메뉴"/);
  assert.match(rowSrc, /aria-haspopup="menu"/);
  assert.match(rowSrc, /aria-expanded=\{isMenuOpen\}/);
  assert.match(rowSrc, /min-w-\[44px\]\s+min-h-\[44px\]/);
  assert.match(rowSrc, /isNovelView\s*\?\s*'ml-auto[^']*'/);
  assert.match(rowSrc, /isGeneratingThisScene[\s\S]*?animate-pulse/);

  // Side placement: left of user bubble, right of character bubble, header ml-auto in novel view
  assert.match(rowSrc, /\{!isNovelView\s*&&\s*isUser\s*&&\s*menuTriggerNode\}/);
  assert.match(rowSrc, /\{!isNovelView\s*&&\s*!isUser\s*&&\s*menuTriggerNode\}/);
  assert.match(rowSrc, /\{isNovelView\s*&&\s*menuTriggerNode\}/);

  // Popover container keeps data-testid="chat-message-action-bar", aurora glass style, high z-index, outside pointerdown & Escape close
  assert.match(rowSrc, /data-testid="chat-message-action-bar"/);
  assert.match(rowSrc, /\bkora-glass-(?:modal|card)\b/);
  assert.match(rowSrc, /\bz-\[\d+\]/);
  assert.match(rowSrc, /addEventListener\(\s*'pointerdown'/);
  assert.match(rowSrc, /ev\.key\s*===\s*'Escape'/);

  // Menu item rules: min-h-[42px], text-[13px], whitespace-nowrap, w-full, justify-start
  assert.match(rowSrc, /w-full\s+min-h-\[42px\][^'"]*text-\[13px\][^'"]*whitespace-nowrap[^'"]*justify-start/);

  // Greeting switcher row with tabular-nums
  assert.match(rowSrc, /aria-label="이전 인사말"/);
  assert.match(rowSrc, /aria-label="다음 인사말"/);
  assert.match(rowSrc, /tabular-nums[\s\S]*?\(msg\.greetingIndex\s*\?\?\s*0\)\s*\+\s*1\}\/\{totalGreetingsCount\}/);

  // All integrated character & user actions
  for (const label of [
    '재생성',
    '이어서 작성',
    '이미지 다시 생성',
    '장면 이미지',
    '답변 생성',
    '수정',
    '복사됨',
    '복사',
    '포함',
    '제외',
    '분기',
    '삭제',
  ]) {
    assert.ok(rowSrc.includes(label), `ChatMessageRow popover menu must include "${label}"`);
  }

  // Danger color token on delete action
  assert.match(rowSrc, /text-\[var\(--kora-danger\)\][\s\S]*?<span>삭제<\/span>/);

  // Model name formatting + full path tooltip in header
  assert.match(rowSrc, /export\s*\{\s*formatDisplayModelName\s*\}/);
  assert.match(rowSrc, /title=\{msg\.modelUsed\}/);
  assert.match(rowSrc, /\{formatDisplayModelName\(msg\.modelUsed\)\}/);

  // MlKitTtsButton menu variant & onAfterToggle integration
  assert.match(rowSrc, /<MlKitTtsButton[\s\S]*?variant="menu"[\s\S]*?onAfterToggle=\{closeMenu\}/);
  assert.match(widgetSrc, /variant\?:\s*'pill'\s*\|\s*'ghost'\s*\|\s*'menu'/);
  assert.match(widgetSrc, /onAfterToggle\?:\s*\(\)\s*=>\s*void/);
  assert.match(widgetSrc, /onAfterToggle\?\.\(\)/);
  assert.match(widgetSrc, /min-h-\[42px\][^`]*text-\[13px\][^`]*whitespace-nowrap[^`]*justify-start/);
  assert.ok(widgetSrc.includes("'음성 읽기'"), 'MlKitTtsButton menu variant must display "음성 읽기"');
});
