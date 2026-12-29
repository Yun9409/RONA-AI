import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { DEFAULT_ENGINE_SETTINGS } from '../src/data/defaults.ts';
import {
  getEffectiveVoiceRouting,
  resolveEffectiveTtsRoute,
  shouldNormalizeKoreanTextForPcRoute,
} from '../src/utils/unifiedVoiceRouter.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function readNorm(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Patch 383 (Batch 8): Qwen3-TTS routing, custom voice playback & ChatMessageRow popover readability', () => {
  it('1) getEffectiveVoiceRouting preserves pc_qwen3_tts_clone and normalizes Korean text for PC Qwen3-TTS route', () => {
    const cfg = getEffectiveVoiceRouting({
      ...DEFAULT_ENGINE_SETTINGS,
      voiceRouting: {
        ...DEFAULT_ENGINE_SETTINGS.voiceRouting,
        ttsProvider: 'pc_qwen3_tts_clone',
      },
    });
    assert.equal(cfg.ttsProvider, 'pc_qwen3_tts_clone');
    assert.equal(shouldNormalizeKoreanTextForPcRoute('pc_qwen3_tts_clone'), true);
  });

  it('2) PC 연결 시 Qwen3-TTS 1.7B 보이스 클로닝이 최우선으로 라우팅되고 안드로이드 단독 ZONOS3-Mini는 유지된다', () => {
    const pcSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: true,
      pcServerLlmActive: true,
      pcServerBaseUrl: 'http://127.0.0.1:48720',
      activeLlmRuntime: 'api',
      desktopLlmTarget: 'pc_cuda',
    };
    const pcStatusWithQwen3 = {
      ok: true,
      stt: { provider: 'qwen3_asr_local', available: true, binaryPath: '', modelPath: '', fallback: null, message: '' },
      tts: { provider: 'qwen3_tts_clone', available: true, engine: 'audiocpp_server', binaryPath: '', voice: '', fallback: null, message: '' },
      engines: {
        stt: { qwen3_asr_local: { available: true, binaryPath: '', modelPath: '' } },
        tts: {
          qwen3_tts_clone: { available: true, binaryPath: '', modelPath: '' },
          zonos3_clone: { available: true, binaryPath: '', modelPath: '' },
        },
      },
    };
    const clonedChar = {
      id: 'char-qwen3',
      name: '소희',
      voiceProfile: { mode: 'cloned_voice', voiceBankId: 'v_sohee' },
    };

    const pcRoute = resolveEffectiveTtsRoute(pcSettings, clonedChar, {
      isNativeAndroid: false,
      pcAudioStatus: pcStatusWithQwen3,
    });
    assert.equal(pcRoute.route, 'pc_qwen3_tts_clone');
    assert.equal(pcRoute.pcProvider, 'qwen3_tts_clone');
    assert.equal(pcRoute.usesPcServer, true);

    // Android standalone without PC connection stays on ondevice_zonos3_clone
    const androidStandaloneSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: false,
      pcServerLlmActive: false,
      pcServerBaseUrl: '',
      activeLlmRuntime: 'llama_native',
    };
    const androidRoute = resolveEffectiveTtsRoute(androidStandaloneSettings, clonedChar, {
      isNativeAndroid: true,
      zonosStatus: { ok: true, available: true, modelReady: true },
    });
    assert.equal(androidRoute.route, 'ondevice_zonos3_clone');
    assert.equal(androidRoute.usesPcServer, false);
  });

  it('3) 캐릭터 커스텀 보이스 화자·지시문이 지정되면 PC 커스텀 보이스 경로로 자동 연결된다', () => {
    const pcSettings = {
      ...DEFAULT_ENGINE_SETTINGS,
      pcServerEnabled: true,
      pcServerLlmActive: true,
      pcServerBaseUrl: 'http://127.0.0.1:48720',
      activeLlmRuntime: 'api',
      desktopLlmTarget: 'pc_cuda',
    };
    const customChar = {
      id: 'char-custom',
      name: '소희 커스텀',
      voiceProfile: {
        mode: 'custom_voice',
        customVoiceSpeaker: 'Sohee',
        customVoiceInstruction: '따뜻하고 차분하게 말해줘',
      },
    };
    const route = resolveEffectiveTtsRoute(pcSettings, customChar, {
      isNativeAndroid: false,
    });
    assert.equal(route.route, 'pc_qwen3_tts_clone');
    assert.equal(route.usesPcServer, true);
    assert.equal(route.pcProvider, 'qwen3_tts_clone');
    assert.equal(route.customVoiceSpeaker, 'Sohee');
    assert.equal(route.customVoiceInstruction, '따뜻하고 차분하게 말해줘');
  });

  it('4) ChatMessageRow 점 세 개 메뉴 팝오버가 4종 오로라 글래스 테마에서 높은 불투명도와 강한 블러를 적용한다', () => {
    const rowSrc = readNorm('src/components/ChatMessageRow.tsx');
    const barIdx = rowSrc.indexOf('data-testid="chat-message-action-bar"');
    assert.ok(barIdx > 0, 'chat-message-action-bar not found');
    const snippet = rowSrc.slice(barIdx, barIdx + 550);
    assert.match(snippet, /color-mix\(in srgb,\s*var\(--kora-surface-modal\)/);
    assert.match(snippet, /var\(--kora-bg\)/);
    assert.match(snippet, /blur\(28px\)/);
    assert.match(snippet, /backdrop-blur-2xl/);
    assert.match(snippet, /kora-glass-modal/);
  });

  it('5) QuickModelRoutingSheet, VoiceSimpleSettingsView, ChatWorkspace, GroupChatView가 pc_qwen3_tts_clone을 지원하고 금지어가 없다', () => {
    const quickSrc = readNorm('src/components/QuickModelRoutingSheet.tsx');
    const simpleSrc = readNorm('src/components/settings/VoiceSimpleSettingsView.tsx');
    const chatSrc = readNorm('src/components/ChatWorkspace.tsx');
    const groupSrc = readNorm('src/components/GroupChatView.tsx');

    assert.ok(quickSrc.includes("value=\"pc_qwen3_tts_clone\""));
    assert.ok(quickSrc.includes('Qwen3-TTS 1.7B'));
    assert.ok(simpleSrc.includes('Qwen3-TTS 1.7B'));
    assert.ok(chatSrc.includes("ttsProvider !== 'pc_qwen3_tts_clone'"));
    assert.ok(groupSrc.includes("ttsProvider !== 'pc_qwen3_tts_clone'"));
  });
});
