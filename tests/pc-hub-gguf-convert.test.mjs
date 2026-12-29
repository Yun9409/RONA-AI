import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  loadPcHubAutoGgufPreference,
  loadPcHubDeleteSourcePreference,
  loadPcHubGgufGradePreference,
  savePcHubAutoGgufPreference,
  savePcHubDeleteSourcePreference,
  savePcHubGgufGradePreference,
  shouldTriggerPcHubGgufConversion,
} from '../src/utils/modelHubQ4Convert.ts';
import {
  PC_SD_CONVERT_GRADE_OPTIONS,
  cancelPcServerModelDownload,
  cancelPcServerSdConvert,
  fetchPcServerModelDownloadStatus,
  fetchPcServerSdConvertStatus,
  startPcServerModelDownload,
  startPcServerSdConvert,
} from '../src/utils/pcServerClient.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(repoRoot, '..');

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

describe('PC 모델 허브 · Lana GGUF 양자화 변환 설정 및 클라이언트 연동 검증', () => {
  const origStorage = globalThis.localStorage;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.localStorage = createMemoryStorage();
  });

  afterEach(() => {
    globalThis.localStorage = origStorage;
    globalThis.fetch = origFetch;
  });

  it('PC 4대 양자화 등급(Q8_0/Q6_K/Q4_K_M/Q4_0) 저장·복원·자동변환 트리거 조건이 정확하다', () => {
    assert.deepEqual(
      PC_SD_CONVERT_GRADE_OPTIONS.map((o) => o.id),
      ['q8_0', 'q6_K', 'q4_K_M', 'q4_0']
    );

    // Defaults
    assert.equal(loadPcHubAutoGgufPreference(), true);
    assert.equal(loadPcHubGgufGradePreference(), 'q8_0');
    assert.equal(loadPcHubDeleteSourcePreference(), false);

    savePcHubAutoGgufPreference(false);
    savePcHubGgufGradePreference('q4_0');
    savePcHubDeleteSourcePreference(true);
    assert.equal(loadPcHubAutoGgufPreference(), false);
    assert.equal(loadPcHubGgufGradePreference(), 'q4_0');
    assert.equal(loadPcHubDeleteSourcePreference(), true);

    assert.equal(
      shouldTriggerPcHubGgufConversion({
        pcServerReady: true,
        autoConvertEnabled: true,
        role: 'sd_dit',
        fileName: 'CONVROT8.safetensors',
      }),
      true
    );
    assert.equal(
      shouldTriggerPcHubGgufConversion({
        pcServerReady: true,
        autoConvertEnabled: true,
        role: 'sd_checkpoint',
        fileName: 'illustrious.ckpt',
      }),
      true
    );
    assert.equal(
      shouldTriggerPcHubGgufConversion({
        pcServerReady: true,
        autoConvertEnabled: true,
        role: 'sd_checkpoint',
        fileName: 'already-q8_0.gguf',
      }),
      false
    );
    assert.equal(
      shouldTriggerPcHubGgufConversion({
        pcServerReady: true,
        autoConvertEnabled: true,
        role: 'sd_lora',
        fileName: 'style.safetensors',
      }),
      false
    );
    assert.equal(
      shouldTriggerPcHubGgufConversion({
        pcServerReady: true,
        autoConvertEnabled: false,
        role: 'sd_dit',
        fileName: 'CONVROT8.safetensors',
      }),
      false
    );
    assert.equal(
      shouldTriggerPcHubGgufConversion({
        pcServerReady: false,
        autoConvertEnabled: true,
        role: 'sd_dit',
        fileName: 'CONVROT8.safetensors',
      }),
      false
    );
  });

  it('pcServerClient의 /api/sd/convert* 및 /api/models/download* 호출이 올바른 경로와 페이로드를 전송한다', async () => {
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({
        url: String(url),
        method: init?.method || 'GET',
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(JSON.stringify({ ok: true, id: 'job-1', job: { id: 'job-1', status: 'running' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const conn = {
      pcServerEnabled: true,
      pcServerBaseUrl: 'http://127.0.0.1:48720',
      pcServerAccessToken: 'tok-1',
    };

    await startPcServerSdConvert(conn, {
      modelId: 'checkpoints:CONVROT8.safetensors',
      weightType: 'q4_K_M',
      deleteSource: true,
    });
    await fetchPcServerSdConvertStatus(conn, 'job-1');
    await cancelPcServerSdConvert(conn, 'job-1');
    await startPcServerModelDownload(conn, {
      url: 'https://huggingface.co/test/repo/resolve/main/CONVROT8.safetensors',
      fileName: 'CONVROT8.safetensors',
      category: 'checkpoints',
      autoConvertGguf: true,
      convertWeightType: 'q8_0',
      deleteSourceAfterConvert: false,
    });
    await fetchPcServerModelDownloadStatus(conn);
    await cancelPcServerModelDownload(conn);

    assert.equal(calls.length, 6);
    assert.equal(calls[0].url, 'http://127.0.0.1:48720/api/sd/convert');
    assert.equal(calls[0].body.weightType, 'q4_K_M');
    assert.equal(calls[0].body.deleteSource, true);
    assert.equal(calls[1].url, 'http://127.0.0.1:48720/api/sd/convert/status?id=job-1');
    assert.equal(calls[2].url, 'http://127.0.0.1:48720/api/sd/convert/cancel');
    assert.equal(calls[3].url, 'http://127.0.0.1:48720/api/models/download');
    assert.equal(calls[3].body.autoConvertGguf, true);
    assert.equal(calls[3].body.convertWeightType, 'q8_0');
    assert.equal(calls[4].url, 'http://127.0.0.1:48720/api/models/download/status');
    assert.equal(calls[5].url, 'http://127.0.0.1:48720/api/models/download/cancel');
  });

  it('ModelHubPanel · ModelHubManageTab · ronaHostBridge · Lana UI가 PC 양자화 변환을 연동하고 구형 INT8 경고 및 금지어가 0건이다', () => {
    const hubPanelSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'ModelHubPanel.tsx'), 'utf8');
    const manageTabSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'ModelHubManageTab.tsx'), 'utf8');
    const downloaderSrc = readFileSync(path.join(repoRoot, 'src', 'utils', 'modelHubDownloader.ts'), 'utf8');
    const q4UtilSrc = readFileSync(path.join(repoRoot, 'src', 'utils', 'modelHubQ4Convert.ts'), 'utf8');
    const hostBridgeSrc = readFileSync(path.join(repoRoot, 'src', 'sdk', 'ronaHostBridge.ts'), 'utf8');

    // Entry path 1: ModelHub download auto-convert options & progress stages
    assert.ok(hubPanelSrc.includes('다운로드 후 GGUF 자동 변환 (PC)'));
    assert.ok(hubPanelSrc.includes('PC_SD_CONVERT_GRADE_OPTIONS'));
    assert.ok(hubPanelSrc.includes('역양자화 전처리'));
    assert.ok(hubPanelSrc.includes('GGUF 양자화'));
    assert.ok(hubPanelSrc.includes('cancelPcServerSdConversion'));

    // Entry path 2: ModelHubManageTab one-click local PC vault conversion + keep/delete option
    assert.ok(manageTabSrc.includes('GGUF 변환'));
    assert.ok(manageTabSrc.includes('startPcServerManualSdConversion'));
    assert.ok(manageTabSrc.includes('변환 검증 완료 후 원본 파일 삭제'));
    assert.ok(manageTabSrc.includes('PC_SD_CONVERT_GRADE_OPTIONS'));

    // Host bridge supports PC convert / status / cancel
    assert.ok(hostBridgeSrc.includes('startPcServerSdConvert'));
    assert.ok(hostBridgeSrc.includes('fetchPcServerSdConvertStatus'));
    assert.ok(hostBridgeSrc.includes('cancelPcServerSdConvert'));
    assert.ok(hostBridgeSrc.includes("'models.getSdConvertStatus'"));
    assert.ok(hostBridgeSrc.includes("'models.cancelSdConvert'"));

    // Legacy INT8 deprecation warnings must not exist anywhere in modified UI files
    const legacyInt8WarnRe = /(INT8\s*비권장|INT8\s*모델\s*주의|INT8\s*미지원)/;
    const forbiddenUiRe = /(무료|0크레딧|본체|내장|분리\s*모듈|OTA|카트리지|슬롯|훅)/;
    const forbiddenQualityRe = /(공식|호환판|호환|완전판|최종|완전(?!히\s*삭제)|완벽|초고도|원본\s*기준)/;

    const checkedFiles = [
      ['ModelHubPanel.tsx', hubPanelSrc],
      ['ModelHubManageTab.tsx', manageTabSrc],
      ['modelHubDownloader.ts', downloaderSrc],
      ['modelHubQ4Convert.ts', q4UtilSrc],
    ];

    const lanaAppPath = path.join(workspaceRoot, 'rona-mod-lana', 'src', 'App.tsx');
    if (existsSync(lanaAppPath)) {
      const lanaSrc = readFileSync(lanaAppPath, 'utf8');
      assert.ok(lanaSrc.includes('handleStartPcServerModelConvert'));
      assert.ok(lanaSrc.includes('handleCancelPcServerModelConvert'));
      assert.ok(lanaSrc.includes('역양자화 전처리'));
      assert.ok(lanaSrc.includes('변환 완료 후 원본 파일 삭제'));
      checkedFiles.push(['rona-mod-lana/src/App.tsx', lanaSrc]);
    }

    for (const [name, src] of checkedFiles) {
      assert.equal(legacyInt8WarnRe.test(src), false, `${name}에 구형 INT8 경고 문구가 남아 있습니다.`);
      assert.equal(forbiddenUiRe.test(src), false, `${name}에 금지된 내부/UI 용어가 포함되어 있습니다.`);
      assert.equal(forbiddenQualityRe.test(src), false, `${name}에 금지된 품질/비교 용어가 포함되어 있습니다.`);
    }
  });
});
