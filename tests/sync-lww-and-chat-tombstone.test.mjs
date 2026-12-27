import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ALL_SYNC_NAMESPACES,
  applyPulledRecordsToLocal,
  attachRonaSyncHost,
  buildLocalChangesFromSnapshot,
  isSyncTombstoned,
  isSyncTombstonedAt,
  isUnmodifiedInitialSoloSession,
  loadSyncTombstones,
  mergeMessagesWithTombstones,
  parseEntityTimestampMs,
  readEntityTimestampMs,
  recordSyncDeletion,
  runRonaSyncNow,
  saveRonaSyncPrefs,
  syncRisuDataWithHub,
} from '../src/utils/ronaSyncClient.ts';
import {
  buildRisuSyncRecordId,
  detectAndRecordRisuLocalChanges,
  flushMountedRisuIframe,
  isRisuRemoteDbPendingReload,
  loadRisuLocalMtimeMap,
  recordRisuLocalMtime,
  setRisuRemoteDbPendingReload,
} from '../src/utils/risuSyncStorage.ts';
import {
  DEFAULT_CUSTOM_AGENTS,
  DEFAULT_CUSTOM_SKILLS,
  loadCustomAgents,
  loadCustomSkills,
} from '../src/utils/agentHubStore.ts';
import { INITIAL_CHARACTERS } from '../src/data/defaults.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

function makeBaseSnapshot(overrides = {}) {
  return {
    characters: [],
    personas: [
      {
        id: 'persona-default',
        name: '사용자',
        memo: '기본 프로필',
        description: '',
        updatedAt: '기본값',
      },
    ],
    activePersonaId: 'persona-default',
    userPersonaName: '사용자',
    userProfileUpdatedAt: 0,
    groupWorldviews: [],
    sessionsByChar: {},
    groupSessions: [],
    ltmMemories: [],
    presets: [],
    customAgents: DEFAULT_CUSTOM_AGENTS.map((a) => ({ ...a })),
    customSkills: DEFAULT_CUSTOM_SKILLS.map((s) => ({ ...s })),
    activeChatAgentId: '',
    activeWorkshopAgentId: '',
    agentBindingsUpdatedAt: 0,
    ...overrides,
  };
}

const fullPrefs = {
  enabled: true,
  namespaces: [...ALL_SYNC_NAMESPACES],
  syncGalleryBlobs: true,
  syncMode: 'manual',
};

const dummySettings = {
  pcServerBaseUrl: 'http://127.0.0.1:8787',
  pcServerAccessToken: 'tok',
};

describe('채팅 삭제 비부활 · 전 도메인 엄격 LWW · KST 타임스탬프 · RisuAI mtime/iframe 가드', () => {
  const origLocalStorage = globalThis.localStorage;
  const origFetch = globalThis.fetch;
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;

  beforeEach(() => {
    setRisuRemoteDbPendingReload(false);
    globalThis.localStorage = createMemoryStorage();
    const listeners = new Map();
    globalThis.window = {
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener: (type, fn) => {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent: (ev) => {
        const set = listeners.get(ev?.type);
        if (set) {
          for (const fn of Array.from(set)) fn(ev);
        }
        return true;
      },
    };
  });

  afterEach(() => {
    setRisuRemoteDbPendingReload(false);
    globalThis.localStorage = origLocalStorage;
    globalThis.fetch = origFetch;
    globalThis.window = origWindow;
    globalThis.document = origDocument;
  });

  it('1) 채팅 메시지 삭제·재생성·초기화 시 삭제된 메시지가 부활하지 않고 동시 신규 메시지는 정상 병합된다', async () => {
    const t0 = Date.parse('2026-12-25T10:00:00.000Z');
    const tDel = Date.parse('2026-12-25T10:05:00.000Z');
    const tNewB = Date.parse('2026-12-25T10:06:00.000Z');

    // 기기 A: m2 삭제 + m3 재생성(m3_old 제거 후 m3_regen 추가)
    const deviceASession = {
      id: 'sess-chat-1',
      name: '대화방',
      updatedAt: new Date(tDel).toISOString(),
      authorNote: '',
      authorNoteDepth: 2,
      memorySummary: '',
      deletedMessages: { m2: tDel, m3_old: tDel },
      messages: [
        { id: 'init-c1', role: 'assistant', content: '안녕', createdAt: '시작', greetingIndex: 0 },
        { id: 'm1', role: 'user', content: '질문 1', createdAt: '10:00', timestamp: t0 },
        { id: 'm3_regen', role: 'assistant', content: '재생성 응답', createdAt: '10:05', timestamp: tDel + 10 },
      ],
    };

    // 기기 B: 아직 m2, m3_old를 가진 상태에서 m4 신규 메시지 추가
    const deviceBSession = {
      id: 'sess-chat-1',
      name: '대화방',
      updatedAt: new Date(tNewB).toISOString(),
      authorNote: '',
      authorNoteDepth: 2,
      memorySummary: '',
      messages: [
        { id: 'init-c1', role: 'assistant', content: '안녕', createdAt: '시작', greetingIndex: 0 },
        { id: 'm1', role: 'user', content: '질문 1', createdAt: '10:00', timestamp: t0 },
        { id: 'm2', role: 'assistant', content: '삭제된 응답', createdAt: '10:01', timestamp: t0 + 1000 },
        { id: 'm3_old', role: 'assistant', content: '이전 응답', createdAt: '10:02', timestamp: t0 + 2000 },
        { id: 'm4', role: 'user', content: '기기 B 신규 메시지', createdAt: '10:06', timestamp: tNewB },
      ],
    };

    const builtA = buildLocalChangesFromSnapshot(
      makeBaseSnapshot({ sessionsByChar: { 'char-1': [deviceASession] } }),
      fullPrefs,
      tDel,
      {},
      {}
    );
    const chatChangeA = builtA.find((x) => x.change.id === 'solo:char-1:sess-chat-1');
    assert.ok(chatChangeA);
    assert.deepEqual(chatChangeA.change.payload.deletedMessages, { m2: tDel, m3_old: tDel });

    // 기기 B가 기기 A 레코드를 Pull 병합
    const pulledB = await applyPulledRecordsToLocal(
      dummySettings,
      [
        {
          id: 'solo:char-1:sess-chat-1',
          namespace: 'chats',
          updatedAt: tDel,
          deviceId: 'device-a',
          cursor: 1,
          payload: chatChangeA.change.payload,
        },
      ],
      makeBaseSnapshot({ sessionsByChar: { 'char-1': [deviceBSession] } }),
      fullPrefs,
      {},
      {}
    );
    const mergedB = pulledB.patch.sessionsByChar['char-1'][0];
    assert.deepEqual(
      mergedB.messages.map((m) => m.id),
      ['init-c1', 'm1', 'm3_regen', 'm4'],
      '삭제된 m2·m3_old는 부활하지 않고 기기 B의 신규 메시지 m4는 보존되어야 함'
    );
    assert.equal(mergedB.deletedMessages.m2, tDel);
    assert.equal(mergedB.deletedMessages.m3_old, tDel);

    // 그룹 채팅도 동일하게 deletedMessages 병합 동작 검증
    const groupPull = await applyPulledRecordsToLocal(
      dummySettings,
      [
        {
          id: 'group:grp-1',
          namespace: 'chats',
          updatedAt: tDel,
          deviceId: 'device-a',
          cursor: 2,
          payload: {
            kind: 'group',
            session: {
              id: 'grp-1',
              name: '그룹방',
              memberCharIds: ['char-1'],
              customScenario: '',
              authorNote: '',
              turnMode: 'auto',
              autoChainReplies: 1,
              ltmLastSummarizedCount: 0,
              updatedAt: new Date(tDel).toISOString(),
              deletedMessages: { gm2: tDel },
            },
            deletedMessages: { gm2: tDel },
            messages: [
              { id: 'gm1', role: 'user', speakerName: '나', content: '안녕', createdAt: '10:00', timestamp: t0 },
            ],
          },
        },
      ],
      makeBaseSnapshot({
        groupSessions: [
          {
            id: 'grp-1',
            name: '그룹방',
            memberCharIds: ['char-1'],
            customScenario: '',
            authorNote: '',
            turnMode: 'auto',
            autoChainReplies: 1,
            ltmLastSummarizedCount: 0,
            updatedAt: new Date(tNewB).toISOString(),
            messages: [
              { id: 'gm1', role: 'user', speakerName: '나', content: '안녕', createdAt: '10:00', timestamp: t0 },
              { id: 'gm2', role: 'assistant', speakerName: 'A', content: '삭제 대상', createdAt: '10:01', timestamp: t0 + 1000 },
              { id: 'gm3', role: 'user', speakerName: '나', content: '새 말풍선', createdAt: '10:06', timestamp: tNewB },
            ],
          },
        ],
      }),
      fullPrefs,
      {},
      {}
    );
    assert.deepEqual(
      groupPull.patch.groupSessions[0].messages.map((m) => m.id),
      ['gm1', 'gm3']
    );

    // clearedBeforeTs: 인사말은 유지, 기준 시각 이전 일반 메시지는 제외, 이후 메시지는 유지
    const cleared = mergeMessagesWithTombstones(
      [
        { id: 'init-c1', role: 'assistant', content: '인사', createdAt: '시작', greetingIndex: 0 },
        { id: 'old-1', role: 'user', content: '과거', createdAt: '10:00', timestamp: t0 },
      ],
      [
        { id: 'after-1', role: 'user', content: '이후', createdAt: '10:06', timestamp: tNewB },
      ],
      undefined,
      undefined,
      tDel,
      0
    );
    assert.deepEqual(
      cleared.messages.map((m) => m.id),
      ['init-c1', 'after-1']
    );
    assert.equal(cleared.clearedBeforeTs, tDel);
  });

  it('2) 단일 채팅방 삭제 시 툼스톤이 기록되고 초기 빈 세션은 미전송되며 원격 삭제 시 개수 차이로 전체 대조 Pull이 동작한다', async () => {
    const charId = 'char-solo-test';
    const oldSessionId = `session-${charId}-1`;
    const oldTs = Date.parse('2026-12-25T10:00:00.000Z');
    const delTs = Date.parse('2026-12-25T10:10:00.000Z');

    // 유일한 1개 채팅방 삭제 시 recordSyncDeletion으로 solo:... 툼스톤 기록
    recordSyncDeletion('chats', `solo:${charId}:${oldSessionId}`);
    assert.equal(isSyncTombstoned('chats', `solo:${charId}:${oldSessionId}`), true);
    assert.equal(isSyncTombstonedAt('chats', `solo:${charId}:${oldSessionId}`, oldTs), true);

    // 새로 열리는 빈 초기 세션은 다른 고유 ID + updatedAt=1000ms 이며, 순수 빈 세션으로 판별되어 허브 PUSH 대상에서 제외됨
    const freshEmpty = {
      id: `session-${charId}-${Date.now()}-ab12`,
      name: '기본 채팅 #1',
      updatedAt: new Date(1000).toISOString(),
      messages: [
        { id: `init-${charId}`, role: 'assistant', content: '첫인사', createdAt: '시작', greetingIndex: 0 },
      ],
      authorNote: '',
      authorNoteDepth: 2,
      memorySummary: '',
      firstMessageDisabled: false,
    };
    assert.notEqual(freshEmpty.id, oldSessionId);
    assert.equal(isUnmodifiedInitialSoloSession(freshEmpty), true);

    const built = buildLocalChangesFromSnapshot(
      makeBaseSnapshot({
        sessionsByChar: { [charId]: [freshEmpty] },
      }),
      fullPrefs,
      delTs,
      {},
      loadSyncTombstones()
    );
    assert.equal(built.length, 0, '순수 자동 생성 초기 빈 세션은 허브로 PUSH되면 안 됨');

    // ChatWorkspace.tsx에 단일 채팅방 삭제 허용(charSessions.length <= 1 가드 제거) 및 고유 ID 생성 확인
    const chatWsSrc = readFileSync(path.join(repoRoot, 'src', 'components', 'ChatWorkspace.tsx'), 'utf8');
    assert.equal(chatWsSrc.includes('charSessions.length <= 1'), false);
    assert.equal(chatWsSrc.includes('charSessions.length > 1 &&'), false);

    // 원격에서 채팅방이 삭제되어 srvCount(0) !== localCounts.chats(1)일 때 sinceCursor: 0 전체 대조 Pull 실행 확인
    let pullSinceCursor = -1;
    let appliedPatch = null;
    globalThis.localStorage.setItem('rona_sync_cursor_v1', '50');
    saveRonaSyncPrefs({ enabled: true, syncMode: 'manual', namespaces: ['characters', 'chats', 'ltm', 'presets'] });
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.endsWith('/api/sync/status')) {
        return new Response(
          JSON.stringify({
            ok: true,
            cursor: 51,
            lastUpdatedAt: delTs,
            counts: { characters: 0, chats: 0, ltm: 0, presets: 0, galleryMeta: 0, risuData: 0, blobs: 0 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.endsWith('/api/sync/pull')) {
        const body = JSON.parse(String(init.body || '{}'));
        pullSinceCursor = body.sinceCursor;
        return new Response(
          JSON.stringify({
            ok: true,
            cursor: 51,
            sinceCursor: body.sinceCursor,
            records: [
              {
                id: `solo:${charId}:sess-active-1`,
                namespace: 'chats',
                updatedAt: delTs,
                deleted: true,
                deletedAt: delTs,
                deviceId: 'peer-device',
                cursor: 51,
                payload: null,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.endsWith('/api/sync/push')) {
        return new Response(JSON.stringify({ ok: true, cursor: 52, applied: 0, merged: 0, skipped: 0, records: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('', { status: 404 });
    };

    const peerSnapWithOldChat = makeBaseSnapshot({
      sessionsByChar: {
        [charId]: [
          {
            id: 'sess-active-1',
            name: '삭제될 방',
            updatedAt: new Date(oldTs).toISOString(),
            messages: [{ id: 'u1', role: 'user', content: '안녕', createdAt: '10:00', timestamp: oldTs }],
            authorNote: '',
            authorNoteDepth: 2,
            memorySummary: '',
          },
        ],
      },
    });
    const detach = attachRonaSyncHost({
      getSettings: () => dummySettings,
      getSnapshot: () => peerSnapWithOldChat,
      onApplyPulled: (patch) => {
        appliedPatch = patch;
      },
    });
    await runRonaSyncNow(dummySettings, { pullOnly: true });
    detach();

    assert.equal(pullSinceCursor, 0, '허브 활성 개수가 로컬보다 줄어든 경우 sinceCursor: 0 전체 대조 Pull이 실행되어야 함');
    assert.deepEqual(appliedPatch.sessionsByChar[charId], [], '원격 삭제된 채팅방이 즉시 제거되어야 함');
  });

  it('3) 전 도메인 엄격 LWW: deletedAt >= updatedAt은 삭제 승리, updatedAt > deletedAt은 최신 수정본 승리', async () => {
    const tOld = Date.parse('2026-12-25T10:00:00.000Z');
    const tDel = Date.parse('2026-12-25T11:00:00.000Z');
    const tNew = Date.parse('2026-12-25T12:00:00.000Z');

    // (A) 원격 삭제(tDel) vs 로컬 구버전(tOld): 전 도메인 삭제 승리
    const oldSnap = makeBaseSnapshot({
      characters: [{ ...INITIAL_CHARACTERS[0], id: 'c1', name: '커스텀캐릭', updatedAt: new Date(tOld).toISOString() }],
      personas: [{ id: 'p1', name: '윤', memo: '메모', description: '설명', updatedAt: new Date(tOld).toISOString() }],
      groupWorldviews: [{ id: 'w1', name: '세계관', description: 'd', scenario: 's', lorebook: [], updatedAt: new Date(tOld).toISOString() }],
      sessionsByChar: {
        c1: [{ id: 's1', name: '방1', updatedAt: new Date(tOld).toISOString(), messages: [{ id: 'u1', role: 'user', content: 'hi', createdAt: '10:00', timestamp: tOld }], authorNote: '', authorNoteDepth: 2, memorySummary: '' }],
      },
      groupSessions: [{ id: 'g1', name: '그룹1', memberCharIds: ['c1'], customScenario: '', authorNote: '', turnMode: 'auto', autoChainReplies: 1, messages: [], ltmLastSummarizedCount: 0, updatedAt: new Date(tOld).toISOString() }],
      ltmMemories: [{ id: 'ltm-1', scope: 'solo', sessionId: 's1', sessionName: '방1', turnRange: [1, 2], title: '기억', summary: '요약', detail: '상세', keywords: [], emotion: '평온', importance: 3, participants: [], interactions: [], sourceExcerpt: '', createdAt: new Date(tOld).toISOString(), updatedAt: new Date(tOld).toISOString() }],
      presets: [{ id: 'pr1', name: '프리셋1', sourceFormat: 'json', description: '', systemTemplate: '', postHistory: '', toggles: [], regexScripts: [], updatedAt: new Date(tOld).toISOString() }],
      customAgents: [{ ...DEFAULT_CUSTOM_AGENTS[0], id: 'ag1', name: '커스텀에이전트', updatedAt: new Date(tOld).toISOString() }],
      customSkills: [{ ...DEFAULT_CUSTOM_SKILLS[0], id: 'sk1', name: '커스텀스킬', updatedAt: new Date(tOld).toISOString() }],
    });

    const deleteRecords = [
      { id: 'char:c1', namespace: 'characters', updatedAt: tDel, deleted: true, deletedAt: tDel, deviceId: 'peer', cursor: 1, payload: null },
      { id: 'persona:p1', namespace: 'characters', updatedAt: tDel, deleted: true, deletedAt: tDel, deviceId: 'peer', cursor: 2, payload: null },
      { id: 'worldview:w1', namespace: 'characters', updatedAt: tDel, deleted: true, deletedAt: tDel, deviceId: 'peer', cursor: 3, payload: null },
      { id: 'solo:c1:s1', namespace: 'chats', updatedAt: tDel, deleted: true, deletedAt: tDel, deviceId: 'peer', cursor: 4, payload: null },
      { id: 'group:g1', namespace: 'chats', updatedAt: tDel, deleted: true, deletedAt: tDel, deviceId: 'peer', cursor: 5, payload: null },
      { id: 'ltm-1', namespace: 'ltm', updatedAt: tDel, deleted: true, deletedAt: tDel, deviceId: 'peer', cursor: 6, payload: null },
      { id: 'pr1', namespace: 'presets', updatedAt: tDel, deleted: true, deletedAt: tDel, deviceId: 'peer', cursor: 7, payload: null },
      { id: 'agent:ag1', namespace: 'presets', updatedAt: tDel, deleted: true, deletedAt: tDel, deviceId: 'peer', cursor: 8, payload: null },
      { id: 'skill:sk1', namespace: 'presets', updatedAt: tDel, deleted: true, deletedAt: tDel, deviceId: 'peer', cursor: 9, payload: null },
    ];

    const tombsA = {};
    const hashesA = {};
    const resDelWins = await applyPulledRecordsToLocal(dummySettings, deleteRecords, oldSnap, fullPrefs, tombsA, hashesA);
    assert.equal(resDelWins.patch.characters.length, 0);
    assert.equal(resDelWins.patch.personas.length, 0);
    assert.equal(resDelWins.patch.groupWorldviews.length, 0);
    assert.equal(resDelWins.patch.sessionsByChar.c1, undefined);
    assert.equal(resDelWins.patch.groupSessions.length, 0);
    assert.equal(resDelWins.patch.ltmMemories.length, 0);
    assert.equal(resDelWins.patch.presets.length, 0);
    assert.equal(resDelWins.patch.customAgents.length, 0);
    assert.equal(resDelWins.patch.customSkills.length, 0);

    // (B) 원격 삭제(tDel) vs 로컬 최신 수정본(tNew > tDel): 전 도메인 로컬 생존 + localWonKeys 기록
    const newerSnap = makeBaseSnapshot({
      characters: [{ ...INITIAL_CHARACTERS[0], id: 'c1', name: '최신캐릭', updatedAt: new Date(tNew).toISOString() }],
      personas: [{ id: 'p1', name: '최신윤', memo: '메모', description: '설명', updatedAt: new Date(tNew).toISOString() }],
      groupWorldviews: [{ id: 'w1', name: '최신세계관', description: 'd', scenario: 's', lorebook: [], updatedAt: new Date(tNew).toISOString() }],
      sessionsByChar: {
        c1: [{ id: 's1', name: '최신방1', updatedAt: new Date(tNew).toISOString(), messages: [{ id: 'u2', role: 'user', content: 'new', createdAt: '12:00', timestamp: tNew }], authorNote: '', authorNoteDepth: 2, memorySummary: '' }],
      },
      groupSessions: [{ id: 'g1', name: '최신그룹1', memberCharIds: ['c1'], customScenario: '', authorNote: '', turnMode: 'auto', autoChainReplies: 1, messages: [], ltmLastSummarizedCount: 0, updatedAt: new Date(tNew).toISOString() }],
      ltmMemories: [{ id: 'ltm-1', scope: 'solo', sessionId: 's1', sessionName: '최신방1', turnRange: [1, 2], title: '최신기억', summary: '요약', detail: '상세', keywords: [], emotion: '평온', importance: 3, participants: [], interactions: [], sourceExcerpt: '', createdAt: new Date(tOld).toISOString(), updatedAt: new Date(tNew).toISOString() }],
      presets: [{ id: 'pr1', name: '최신프리셋1', sourceFormat: 'json', description: '', systemTemplate: '', postHistory: '', toggles: [], regexScripts: [], updatedAt: new Date(tNew).toISOString() }],
      customAgents: [{ ...DEFAULT_CUSTOM_AGENTS[0], id: 'ag1', name: '최신에이전트', updatedAt: new Date(tNew).toISOString() }],
      customSkills: [{ ...DEFAULT_CUSTOM_SKILLS[0], id: 'sk1', name: '최신스킬', updatedAt: new Date(tNew).toISOString() }],
    });

    const tombsB = {};
    const hashesB = {};
    const resNewWins = await applyPulledRecordsToLocal(dummySettings, deleteRecords, newerSnap, fullPrefs, tombsB, hashesB);
    assert.equal(resNewWins.patch.characters, undefined);
    assert.equal(resNewWins.patch.personas, undefined);
    assert.equal(resNewWins.patch.groupWorldviews, undefined);
    assert.equal(resNewWins.patch.sessionsByChar, undefined);
    assert.equal(resNewWins.patch.groupSessions, undefined);
    assert.equal(resNewWins.patch.ltmMemories, undefined);
    assert.equal(resNewWins.patch.presets, undefined);
    assert.equal(resNewWins.patch.customAgents, undefined);
    assert.equal(resNewWins.patch.customSkills, undefined);
    assert.equal(resNewWins.localWonKeys.length, 9, '9개 전 도메인 최신 수정본이 삭제를 이기고 localWonKeys에 기록되어야 함');

    // (C) 로컬 툼스톤(tDel) 이후 원격에서 더 최신 수정본(tNew > tDel) 수신 시 구형 툼스톤 해제 및 반영
    const tombsC = {
      'characters:char:c1': { deleted: true, deletedAt: tDel },
      'presets:agent:ag1': { deleted: true, deletedAt: tDel },
    };
    const resRevive = await applyPulledRecordsToLocal(
      dummySettings,
      [
        {
          id: 'char:c1',
          namespace: 'characters',
          updatedAt: tNew,
          deviceId: 'peer',
          cursor: 20,
          payload: { kind: 'character', data: newerSnap.characters[0] },
        },
        {
          id: 'agent:ag1',
          namespace: 'presets',
          updatedAt: tNew,
          deviceId: 'peer',
          cursor: 21,
          payload: { kind: 'customAgent', data: newerSnap.customAgents[0] },
        },
      ],
      makeBaseSnapshot(),
      fullPrefs,
      tombsC,
      {}
    );
    assert.equal(resRevive.patch.characters.length, 1);
    assert.equal(resRevive.patch.customAgents.some((a) => a.id === 'ag1'), true);
    assert.equal(tombsC['characters:char:c1'], undefined, '더 최신 원격 수정본 수신 시 구형 툼스톤이 해제되어야 함');
    assert.equal(tombsC['presets:agent:ag1'], undefined);

    // (D) agentHubStore 부팅 필터 LWW: tDel >= updatedAt은 필터링되고, updatedAt > tDel은 통과
    globalThis.localStorage.setItem(
      'rona_sync_tombstones_v1',
      JSON.stringify({
        'presets:agent:ag-old': { deleted: true, deletedAt: tDel },
        'presets:agent:ag-new': { deleted: true, deletedAt: tDel },
        'presets:skill:sk-old': { deleted: true, deletedAt: tDel },
        'presets:skill:sk-new': { deleted: true, deletedAt: tDel },
      })
    );
    globalThis.localStorage.setItem(
      'kora_custom_agents_v1',
      JSON.stringify([
        { ...DEFAULT_CUSTOM_AGENTS[0], id: 'ag-old', name: '옛에이전트', updatedAt: new Date(tOld).toISOString() },
        { ...DEFAULT_CUSTOM_AGENTS[0], id: 'ag-new', name: '최신에이전트', updatedAt: new Date(tNew).toISOString() },
      ])
    );
    globalThis.localStorage.setItem(
      'kora_custom_skills_v1',
      JSON.stringify([
        { ...DEFAULT_CUSTOM_SKILLS[0], id: 'sk-old', name: '옛스킬', updatedAt: new Date(tOld).toISOString() },
        { ...DEFAULT_CUSTOM_SKILLS[0], id: 'sk-new', name: '최신스킬', updatedAt: new Date(tNew).toISOString() },
      ])
    );
    assert.deepEqual(loadCustomAgents().map((a) => a.id), ['ag-new']);
    assert.deepEqual(loadCustomSkills().map((s) => s.id), ['sk-new']);

    // (E) buildLocalChangesFromSnapshot 툼스톤 LWW: deletedAt >= updatedAt은 제외, updatedAt > deletedAt은 구형 툼스톤 자동 해제 후 PUSH
    const tombsE = {
      'characters:char:c-old': { deleted: true, deletedAt: tDel },
      'characters:char:c-new': { deleted: true, deletedAt: tDel },
    };
    globalThis.localStorage.setItem('rona_sync_tombstones_v1', JSON.stringify(tombsE));
    const builtE = buildLocalChangesFromSnapshot(
      makeBaseSnapshot({
        characters: [
          { ...INITIAL_CHARACTERS[0], id: 'c-old', name: '과거캐릭', updatedAt: new Date(tOld).toISOString() },
          { ...INITIAL_CHARACTERS[0], id: 'c-new', name: '최신수정캐릭', updatedAt: new Date(tNew).toISOString() },
        ],
      }),
      fullPrefs,
      tNew,
      {},
      tombsE
    );
    const builtIdsE = builtE.map((b) => b.change.id);
    assert.equal(builtIdsE.includes('char:c-old'), false, 'deletedAt >= updatedAt 항목은 PUSH에서 제외되어야 함');
    assert.equal(builtIdsE.includes('char:c-new'), true, 'updatedAt > deletedAt 항목은 구형 툼스톤을 해제하고 PUSH되어야 함');
    assert.equal(tombsE['characters:char:c-new'], undefined);
  });

  it('4) KST 시간대 안전성: 모든 수정 시각 생성부가 정식 ISO-8601 UTC를 사용하고 레거시 문자열도 9시간 오차 없이 파싱한다', () => {
    const targetFiles = [
      'src/App.tsx',
      'src/components/GroupChatView.tsx',
      'src/components/CharacterWorkshopView.tsx',
      'src/components/EngineSettingsView.tsx',
      'src/components/LtmConstellationView.tsx',
    ];
    for (const rel of targetFiles) {
      const content = readFileSync(path.join(repoRoot, rel), 'utf8');
      assert.equal(
        content.includes(".toISOString().slice(0, 16).replace('T', ' ')"),
        false,
        `${rel}에 타임존이 잘린 .toISOString().slice(0, 16) 문자열이 남아있으면 안 됨`
      );
    }

    // 정식 ISO-8601 UTC 문자열과 레거시 "YYYY-MM-DD HH:mm" 문자열이 UTC 기준으로 일치하게 파싱됨
    const expectedUtc = Date.parse('2026-12-25T14:30:00.000Z');
    assert.equal(parseEntityTimestampMs('2026-12-25T14:30:00.000Z'), expectedUtc);
    assert.equal(parseEntityTimestampMs('2026-12-25 14:30'), expectedUtc);
    assert.equal(readEntityTimestampMs({ updatedAt: '2026-12-25 14:30' }, 0), expectedUtc);
  });

  it('5) RisuAI(risuData) 구버전 부활 차단, 최신 로컬 승리 및 dbUpdated 수신 후 스테일 iframe 플러시 차단', async () => {
    const hubBlobs = new Map();
    const hubRecords = new Map();
    let hubCursor = 0;

    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      const method = (init.method || 'GET').toUpperCase();
      const blobMatch = u.match(/\/api\/sync\/blobs\/([a-f0-9]{64})$/i);
      if (blobMatch) {
        const sha = blobMatch[1].toLowerCase();
        if (method === 'HEAD') return new Response('', { status: hubBlobs.has(sha) ? 200 : 404 });
        if (method === 'PUT') {
          const bytes = init.body instanceof Uint8Array ? new Uint8Array(init.body) : new Uint8Array(await new Response(init.body).arrayBuffer());
          hubBlobs.set(sha, { bytes, mimeType: 'application/octet-stream' });
          return new Response(JSON.stringify({ ok: true, sha256: sha, deduplicated: false, sizeBytes: bytes.byteLength }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (method === 'GET') {
          const found = hubBlobs.get(sha);
          if (!found) return new Response('', { status: 404 });
          return new Response(found.bytes, { status: 200, headers: { 'Content-Type': found.mimeType } });
        }
      }
      if (u.endsWith('/api/sync/push') && method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'));
        for (const ch of body.changes || []) {
          hubCursor += 1;
          hubRecords.set(ch.id, { ...ch, deviceId: body.deviceId || 'dev', cursor: hubCursor });
        }
        return new Response(JSON.stringify({ ok: true, cursor: hubCursor, applied: (body.changes || []).length, merged: 0, skipped: 0, records: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.endsWith('/api/sync/pull') && method === 'POST') {
        return new Response(JSON.stringify({ ok: true, cursor: hubCursor, sinceCursor: 0, records: Array.from(hubRecords.values()) }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('', { status: 404 });
    };

    const makeAdapter = (entries) => {
      const map = new Map(Object.entries(entries));
      const backups = [];
      return {
        map,
        backups,
        async listKeys(store) {
          const p = `${store}::`;
          return Array.from(map.keys()).filter((k) => k.startsWith(p)).map((k) => k.slice(p.length));
        },
        async readEntry(store, key) {
          return map.get(`${store}::${key}`) ?? null;
        },
        async writeEntry(store, key, bytes, valueType) {
          map.set(`${store}::${key}`, { bytes: new Uint8Array(bytes), valueType, mimeType: 'application/octet-stream' });
        },
        async deleteEntry(store, key) {
          map.delete(`${store}::${key}`);
        },
        async saveSafetyBackup(bak) {
          backups.push(bak);
        },
      };
    };

    const dbRecordId = buildRisuSyncRecordId('main', 'database/database.bin');
    const dbDeviceADeleted = new TextEncoder().encode('RISUSAVE-DEVICE-A-CHAT-DELETED-AT-200K');
    const dbDeviceBStale = new TextEncoder().encode('RISUSAVE-DEVICE-B-STALE-LOCAL-AT-105K');
    const dbDeviceBNewer = new TextEncoder().encode('RISUSAVE-DEVICE-B-NEWER-LOCAL-AT-220K');

    // 기기 A가 t=200_000에 채팅 삭제본 database.bin Push
    const adapterA = makeAdapter({
      'main::database/database.bin': { bytes: dbDeviceADeleted, valueType: 'binary', mimeType: 'application/octet-stream', lastModified: 200_000 },
    });
    const pushA = await syncRisuDataWithHub(dummySettings, 'device-a', [], {}, {}, { now: 200_000, adapter: adapterA });
    assert.equal(pushA.pushed, 1);
    const hubRecA = hubRecords.get(dbRecordId);
    assert.equal(hubRecA.updatedAt, 200_000);

    // (A) 기기 B에 t=105_000 과거 미동기화 로컬 수정이 있을 때 now=250_000에 Pull -> 가짜 now로 승격되지 않고 t=200_000 삭제본 승리!
    globalThis.localStorage = createMemoryStorage();
    const adapterBStale = makeAdapter({
      'main::database/database.bin': { bytes: dbDeviceBStale, valueType: 'binary', mimeType: 'application/octet-stream' },
    });
    const detectedStale = await detectAndRecordRisuLocalChanges({ adapter: adapterBStale, now: 105_000 });
    assert.equal(detectedStale.changed, true);
    assert.equal(loadRisuLocalMtimeMap()[dbRecordId].modifiedAt, 105_000);

    const syncBStale = await syncRisuDataWithHub(dummySettings, 'device-b', [hubRecA], {}, {}, {
      now: 250_000,
      adapter: adapterBStale,
    });
    assert.equal(syncBStale.pulled, 1);
    assert.equal(syncBStale.pushed, 0, '과거 미동기화 로컬 DB가 허브 최신 삭제본을 덮어쓰면 안 됨');
    assert.equal(syncBStale.dbUpdated, true);
    assert.deepEqual(
      Array.from(adapterBStale.map.get('main::database/database.bin').bytes),
      Array.from(dbDeviceADeleted)
    );

    // (B) 반대로 기기 B의 실제 수정 시각(t=220_000)이 허브(t=200_000)보다 더 최신이면 기기 B가 승리해 Step 2에서 Push!
    globalThis.localStorage = createMemoryStorage();
    const adapterBNewer = makeAdapter({
      'main::database/database.bin': { bytes: dbDeviceBNewer, valueType: 'binary', mimeType: 'application/octet-stream', lastModified: 220_000 },
    });
    recordRisuLocalMtime(dbRecordId, 'dummy-overridden-by-opfs', 220_000);
    const syncBNewer = await syncRisuDataWithHub(dummySettings, 'device-b', [hubRecA], {}, {}, {
      now: 250_000,
      adapter: adapterBNewer,
    });
    assert.equal(syncBNewer.pulled, 0);
    assert.equal(syncBNewer.pushed, 1, '더 최신(t=220_000) 로컬 DB가 승리하여 허브에 Push되어야 함');
    assert.equal(hubRecords.get(dbRecordId).updatedAt, 220_000);
    assert.deepEqual(
      Array.from(adapterBNewer.map.get('main::database/database.bin').bytes),
      Array.from(dbDeviceBNewer)
    );

    // (C) dbUpdated 수신 후 리로드 전 스테일 iframe 플러시 차단 검증
    let flushCalled = 0;
    globalThis.document = {
      querySelector: () => ({
        contentWindow: {
          __koraFlushRisuDb: () => {
            flushCalled += 1;
          },
        },
      }),
    };
    setRisuRemoteDbPendingReload(true);
    assert.equal(isRisuRemoteDbPendingReload(), true);
    await flushMountedRisuIframe();
    assert.equal(flushCalled, 0, '원격 DB 리로드 대기 중에는 스테일 iframe 플러시가 즉시 no-op으로 차단되어야 함');

    setRisuRemoteDbPendingReload(false);
    await flushMountedRisuIframe();
    assert.equal(flushCalled, 1, 'iframe 리로드 완료 후에는 정상 플러시되어야 함');
  });

  it('7) RisuAI 툼스톤 재전송·삭제 Push 실패 재시도·빈 ledger 원격 삭제·flush 직후 mtime 감지 및 img-prefix-presets:active LWW 동기화', async () => {
    const assetKey = 'assets/char-bg.png';
    const assetRecordId = buildRisuSyncRecordId('main', assetKey);
    const assetBytes = new TextEncoder().encode('PNG-MOCK-ASSET-DATA');
    const mainDbBytes = new TextEncoder().encode('MAIN-DB-V1');
    const pushedBodies = [];
    let failPushStatus = 0;

    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      const method = (init.method || 'GET').toUpperCase();
      if (u.match(/\/api\/sync\/blobs\/[a-f0-9]{64}$/i)) {
        if (method === 'HEAD') return new Response('', { status: 200 });
        if (method === 'PUT') {
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(assetBytes, { status: 200 });
      }
      if (u.endsWith('/api/sync/push') && method === 'POST') {
        if (failPushStatus > 0) {
          return new Response('server error', { status: failPushStatus });
        }
        const parsed = JSON.parse(String(init.body || '{}'));
        pushedBodies.push(...(parsed.changes || []));
        return new Response(
          JSON.stringify({ ok: true, cursor: 99, applied: (parsed.changes || []).length, merged: 0, skipped: 0, records: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.endsWith('/api/sync/pull') && method === 'POST') {
        return new Response(JSON.stringify({ ok: true, cursor: 99, records: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('', { status: 404 });
    };

    const makeAdapter = (entries, onFlush) => {
      const map = new Map(Object.entries(entries));
      const deleted = [];
      const callOrder = [];
      return {
        map,
        deleted,
        callOrder,
        async flushLiveIframe() {
          callOrder.push('flush');
          if (onFlush) onFlush(map);
        },
        async listKeys(store) {
          callOrder.push(`listKeys:${store}`);
          const p = `${store}::`;
          return Array.from(map.keys()).filter((k) => k.startsWith(p)).map((k) => k.slice(p.length));
        },
        async readEntry(store, key) {
          return map.get(`${store}::${key}`) ?? null;
        },
        async writeEntry(store, key, bytes, valueType) {
          map.set(`${store}::${key}`, { bytes: new Uint8Array(bytes), valueType, mimeType: 'application/octet-stream' });
        },
        async deleteEntry(store, key) {
          deleted.push(`${store}::${key}`);
          map.delete(`${store}::${key}`);
        },
      };
    };

    // (1) 로컬 툼스톤이 구버전 원격 좀비 레코드를 이기면 reassertRisuTombstones로 삭제를 재전송
    globalThis.localStorage = createMemoryStorage();
    const zombieSha = 'a'.repeat(64);
    const tombMap = { [`risuData:${assetRecordId}`]: { deleted: true, deletedAt: 300_000 } };
    const staleHubRec = {
      id: assetRecordId,
      namespace: 'risuData',
      updatedAt: 200_000,
      cursor: 10,
      deviceId: 'other',
      payload: {
        kind: 'risuEntry',
        store: 'main',
        storageKey: assetKey,
        blobSha256: zombieSha,
        sizeBytes: 12,
        valueType: 'binary',
        mimeType: 'image/png',
      },
    };
    const adapter1 = makeAdapter({
      'main::database/database.bin': { bytes: mainDbBytes, valueType: 'binary', mimeType: 'application/octet-stream', lastModified: 100_000 },
    });
    pushedBodies.length = 0;
    const res1 = await syncRisuDataWithHub(dummySettings, 'dev-1', [staleHubRec], tombMap, {}, {
      now: 310_000,
      adapter: adapter1,
    });
    assert.ok(
      pushedBodies.some((ch) => ch.id === assetRecordId && ch.deleted === true && ch.deletedAt === 300_000),
      '로컬 툼스톤이 구버전 원격 레코드를 이길 때 허브로 삭제를 재전송해야 함'
    );
    assert.ok(res1.pushed >= 1);

    // (2) 삭제 Push가 HTTP 500으로 실패하면 ledger.deletedAt이 확정되지 않고 재시도 시 삭제가 전송됨
    globalThis.localStorage = createMemoryStorage();
    localStorage.setItem(
      'rona_sync_risu_ledger_v1',
      JSON.stringify({
        [assetRecordId]: {
          store: 'main',
          storageKey: assetKey,
          sha256: 'b'.repeat(64),
          sizeBytes: assetBytes.byteLength,
          updatedAt: 100_000,
        },
      })
    );
    const adapter2 = makeAdapter({
      'main::database/database.bin': { bytes: mainDbBytes, valueType: 'binary', mimeType: 'application/octet-stream', lastModified: 100_000 },
    });
    const tombs2 = {};
    failPushStatus = 500;
    const resFail = await syncRisuDataWithHub(dummySettings, 'dev-1', [], tombs2, {}, {
      now: 400_000,
      adapter: adapter2,
    });
    assert.ok(resFail.failedPush >= 1);
    const ledgerAfterFail = JSON.parse(localStorage.getItem('rona_sync_risu_ledger_v1') || '{}');
    assert.equal(ledgerAfterFail[assetRecordId]?.deletedAt, undefined, '실패한 삭제는 ledger.deletedAt에 기록되면 안 됨');

    failPushStatus = 0;
    pushedBodies.length = 0;
    await syncRisuDataWithHub(dummySettings, 'dev-1', [], tombs2, {}, {
      now: 410_000,
      adapter: adapter2,
    });
    assert.ok(
      pushedBodies.some((ch) => ch.id === assetRecordId && ch.deleted === true && ch.deletedAt === 400_000),
      '다음 동기화에서 이전 삭제 시각(400_000)으로 재전송되어야 함'
    );
    const ledgerAfterOk = JSON.parse(localStorage.getItem('rona_sync_risu_ledger_v1') || '{}');
    assert.equal(ledgerAfterOk[assetRecordId]?.deletedAt, 400_000);

    // (3) ledger가 비어 있는 새 기기에서 원격 삭제 수신 시 initialLocalList / parseRisuSyncRecordId 폴백으로 deleteEntry 호출
    globalThis.localStorage = createMemoryStorage();
    const adapter3 = makeAdapter({
      'main::database/database.bin': { bytes: mainDbBytes, valueType: 'binary', mimeType: 'application/octet-stream', lastModified: 100_000 },
      [`main::${assetKey}`]: { bytes: assetBytes, valueType: 'binary', mimeType: 'image/png', lastModified: 150_000 },
    });
    const remoteDelRec = {
      id: assetRecordId,
      namespace: 'risuData',
      updatedAt: 500_000,
      deleted: true,
      deletedAt: 500_000,
      cursor: 20,
      deviceId: 'other',
    };
    await syncRisuDataWithHub(dummySettings, 'dev-fresh', [remoteDelRec], {}, {}, {
      now: 510_000,
      adapter: adapter3,
    });
    assert.ok(adapter3.deleted.includes(`main::${assetKey}`), '빈 ledger에서도 원격 삭제 시 로컬 파일이 제거되어야 함');

    // (4) syncRisuDataWithHub 시작 시 flushLiveIframe 직후 detectAndRecordRisuLocalChanges 실행 -> 최신 변경 mtime 확보
    globalThis.localStorage = createMemoryStorage();
    const flushedDbBytes = new TextEncoder().encode('FLUSHED-DB-V2');
    const adapter4 = makeAdapter(
      { 'main::database/database.bin': { bytes: mainDbBytes, valueType: 'binary', mimeType: 'application/octet-stream' } },
      (m) => {
        m.set('main::database/database.bin', { bytes: flushedDbBytes, valueType: 'binary', mimeType: 'application/octet-stream' });
      }
    );
    await syncRisuDataWithHub(dummySettings, 'dev-1', [], {}, {}, {
      now: 600_000,
      adapter: adapter4,
    });
    assert.equal(adapter4.callOrder[0], 'flush');
    const dbRecId = buildRisuSyncRecordId('main', 'database/database.bin');
    assert.equal(loadRisuLocalMtimeMap()[dbRecId]?.modifiedAt, 600_000);

    // (5) imgPromptPrefixPresets / imgPromptPrefix -> presets:img-prefix-presets:active 양방향 LWW 동기화
    globalThis.localStorage = createMemoryStorage();
    const prefixPresets = [{ id: 'p1', label: '고화질', prefix: 'masterpiece, best quality' }];
    const builtPrefix = buildLocalChangesFromSnapshot(
      makeBaseSnapshot({
        imgPromptPrefixPresets: prefixPresets,
        imgPromptPrefix: 'masterpiece, best quality',
        imgPromptPrefixUpdatedAt: 700_000,
      }),
      fullPrefs,
      700_000,
      {},
      {}
    );
    const prefixChange = builtPrefix.find((x) => x.change.id === 'img-prefix-presets:active');
    assert.ok(prefixChange, 'img-prefix-presets:active 레코드가 생성되어야 함');
    assert.equal(prefixChange.change.namespace, 'presets');
    assert.equal(prefixChange.change.updatedAt, 700_000);
    assert.equal(prefixChange.change.payload.imgPromptPrefix, 'masterpiece, best quality');

    const pulledPrefixNewer = await applyPulledRecordsToLocal(
      dummySettings,
      [
        {
          id: 'img-prefix-presets:active',
          namespace: 'presets',
          updatedAt: 800_000,
          deviceId: 'other',
          cursor: 30,
          payload: {
            kind: 'imgPrefixPresets',
            presets: [{ id: 'p2', label: '애니', prefix: 'anime style, vibrant' }],
            imgPromptPrefix: 'anime style, vibrant',
          },
        },
      ],
      makeBaseSnapshot({
        imgPromptPrefixPresets: prefixPresets,
        imgPromptPrefix: 'masterpiece, best quality',
        imgPromptPrefixUpdatedAt: 700_000,
      }),
      fullPrefs,
      {},
      {}
    );
    assert.equal(pulledPrefixNewer.patch.imgPromptPrefix, 'anime style, vibrant');
    assert.deepEqual(pulledPrefixNewer.patch.imgPromptPrefixPresets, [
      { id: 'p2', label: '애니', prefix: 'anime style, vibrant' },
    ]);

    const pulledPrefixStale = await applyPulledRecordsToLocal(
      dummySettings,
      [
        {
          id: 'img-prefix-presets:active',
          namespace: 'presets',
          updatedAt: 650_000,
          deviceId: 'other',
          cursor: 31,
          payload: {
            kind: 'imgPrefixPresets',
            presets: [{ id: 'old', label: '구형', prefix: 'old' }],
            imgPromptPrefix: 'old',
          },
        },
      ],
      makeBaseSnapshot({
        imgPromptPrefixPresets: [{ id: 'p2', label: '애니', prefix: 'anime style, vibrant' }],
        imgPromptPrefix: 'anime style, vibrant',
        imgPromptPrefixUpdatedAt: 800_000,
      }),
      fullPrefs,
      {},
      {}
    );
    assert.equal(pulledPrefixStale.patch.imgPromptPrefix, undefined, '오래된 원격 접두사 프리셋은 무시되어야 함');
  });
});
