import type {
  CharacterCard,
  EngineSettings,
  GroupChatMessage,
  GroupChatSession,
  GroupWorldview,
  LtmMemoryNode,
  LtmSettings,
  RisuPreset,
} from '../types/studio';
import { sendLocalLlmChat, type LlmChatMessage } from '../utils/localBackends';
import {
  deleteKnowledgeDocument,
  ingestKnowledgeDocument,
  listKnowledgeDocuments,
} from '../utils/koreanDocumentStore';
import {
  checkPcServerUpdate,
  fetchPcServerModels,
  fetchPcServerUpdateStatus,
  getPcServerStatusSnapshot,
  hasPcServerConfigured,
  normalizePcServerSettingsPatch,
  startPcServerRemoteUpdate,
  testPcServerConnection,
  unloadPcServerEngine,
} from '../utils/pcServerClient';
import {
  fetchMobileNodeStatus,
  saveMobileNodeConfig,
} from '../utils/mobileNodeClient';
import {
  getRonaSyncState,
  loadRonaSyncPrefs,
  recordSyncDeletion,
  runRonaSyncNow,
  saveRonaSyncPrefs,
  type SyncNamespace,
} from '../utils/ronaSyncClient';
import { getDesktopBridge, isDesktopApp } from '../utils/desktopBridgeAdapter';
import { isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';
import { getEffectiveEmbeddingRouting } from '../utils/unifiedEmbeddingRouter';
import {
  getEffectiveVoiceRouting,
  getUnifiedTtsState,
  speakWithUnifiedTts,
  stopUnifiedTts,
} from '../utils/unifiedVoiceRouter';
import { base64ToArrayBuffer } from '../utils/elevenLabsAudioConditioner';
import { parseRisuPresetBytes, parseRisuPresetFile } from '../utils/fileParsers';
import { encodeRisupContainer } from '../utils/risupCodec';
import { summarizeTurnsWithLtmRouting, type LtmTurnInput } from '../utils/ltmEngine';

export interface DomainRpcV15Deps {
  getSettings: () => EngineSettings;
  getCharacters: () => CharacterCard[];
  getGroupSessions?: () => GroupChatSession[];
  onSaveGroupSession?: (session: GroupChatSession) => void;
  onDeleteGroupSession?: (id: string) => void;
  getWorldviews?: () => GroupWorldview[];
  onSaveWorldview?: (wv: GroupWorldview) => void;
  onDeleteWorldview?: (id: string) => void;
  getLtmMemories?: () => LtmMemoryNode[];
  onUpsertLtmMemories?: (nodes: LtmMemoryNode[]) => void;
  onDeleteLtmMemories?: (ids: string[]) => void;
  getLtmSettings?: () => LtmSettings;
  onUpdateLtmSettings?: (patch: Partial<LtmSettings>) => void;
  getPresets?: () => RisuPreset[];
  getActivePresetId?: () => string;
  onSelectPreset?: (id: string) => void;
  onAddPreset?: (preset: RisuPreset) => void;
  onUpdatePreset?: (preset: RisuPreset) => void;
  onDeletePreset?: (id: string) => void;
  onUpdateSettings?: (patch: Partial<EngineSettings>) => void;
}

const DEFAULT_LTM_SETTINGS: LtmSettings = {
  enabled: true,
  autoSummarize: true,
  turnInterval: 4,
  maxInjectedMemories: 6,
  includeCharToCharInSolo: true,
  summarizerEngine: 'auto',
};

let activeGroupTurnAbort: AbortController | null = null;

function pickNextSpeaker(
  session: GroupChatSession,
  members: CharacterCard[],
  explicitCharId?: string,
  turnIndex = 0
): CharacterCard | null {
  if (members.length === 0) return null;
  if (explicitCharId) {
    const found = members.find((c) => c.id === explicitCharId);
    if (found) return found;
  }
  const lastAssistant = [...session.messages].reverse().find((m) => m.role === 'assistant');
  if (session.turnMode === 'round_robin') {
    if (!lastAssistant?.speakerCharId) return members[turnIndex % members.length];
    const idx = members.findIndex((c) => c.id === lastAssistant.speakerCharId);
    return members[(idx + 1) % members.length];
  }
  // auto: avoid repeating the exact same speaker back-to-back when >= 2 members exist
  const lastUser = [...session.messages].reverse().find((m) => m.role === 'user');
  if (turnIndex === 0 && lastUser?.content) {
    const mentioned = members.find((c) => lastUser.content.includes(c.name));
    if (mentioned) return mentioned;
  }
  if (members.length > 1 && lastAssistant?.speakerCharId) {
    const pool = members.filter((c) => c.id !== lastAssistant.speakerCharId);
    return pool[turnIndex % pool.length] || members[0];
  }
  return members[turnIndex % members.length];
}

export async function handleDomainV15ExtensionRpc(
  method: string,
  params: Record<string, unknown>,
  deps: DomainRpcV15Deps
): Promise<{ handled: boolean; result?: unknown }> {
  const settings = deps.getSettings();

  // ==================== GROUP CHAT RPCs (v1.5.0) ====================
  if (method.startsWith('groupChat.')) {
    const sessions = deps.getGroupSessions?.() || [];
    const worldviews = deps.getWorldviews?.() || [];
    const characters = deps.getCharacters();

    switch (method) {
      case 'groupChat.getState': {
        const tts = getUnifiedTtsState();
        const voiceRouting = getEffectiveVoiceRouting(settings);
        return {
          handled: true,
          result: {
            sessions,
            worldviews,
            characters: characters.map((c) => ({
              id: c.id,
              name: c.name,
              subtitle: c.subtitle,
              avatar: c.avatar,
              avatarPosition: c.avatarPosition,
              description: c.description,
              personality: c.personality,
              scenario: c.scenario,
              voiceProfile: c.voiceProfile,
            })),
            userPersonaName: settings.userPersonaName || '사용자',
            autoPlayVoice: Boolean(voiceRouting.autoPlayAssistantReplies),
            activeLlmSummary: {
              mode: settings.activeLlmRuntime || 'api',
              label: settings.pcServerLlmActive
                ? settings.pcServerLlmModelLabel || 'PC 서버 LLM'
                : settings.llmModelName || settings.activeLlmRuntime || '기본 모델',
            },
            speakingMessageId: tts.speaking ? tts.activeItemId : null,
          },
        };
      }

      case 'groupChat.listSessions':
        return { handled: true, result: sessions };

      case 'groupChat.saveSession': {
        const raw = (params.session || params) as Partial<GroupChatSession>;
        const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `group-${Date.now()}`;
        const existing = sessions.find((s) => s.id === id);
        const next: GroupChatSession = {
          id,
          name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : existing?.name || '그룹 대화방',
          memberCharIds: Array.isArray(raw.memberCharIds)
            ? raw.memberCharIds.map((x) => String(x))
            : existing?.memberCharIds || [],
          worldviewId: raw.worldviewId !== undefined ? (raw.worldviewId ? String(raw.worldviewId) : undefined) : existing?.worldviewId,
          customScenario: typeof raw.customScenario === 'string' ? raw.customScenario : existing?.customScenario || '',
          authorNote: typeof raw.authorNote === 'string' ? raw.authorNote : existing?.authorNote || '',
          turnMode:
            raw.turnMode === 'round_robin' || raw.turnMode === 'manual' || raw.turnMode === 'auto'
              ? raw.turnMode
              : existing?.turnMode || 'auto',
          autoChainReplies:
            typeof raw.autoChainReplies === 'number' && Number.isFinite(raw.autoChainReplies)
              ? Math.max(1, Math.min(4, Math.round(raw.autoChainReplies)))
              : existing?.autoChainReplies || 2,
          messages: Array.isArray(raw.messages) ? (raw.messages as GroupChatMessage[]) : existing?.messages || [],
          ltmLastSummarizedCount:
            typeof raw.ltmLastSummarizedCount === 'number'
              ? raw.ltmLastSummarizedCount
              : existing?.ltmLastSummarizedCount || 0,
          updatedAt: new Date().toISOString(),
        };
        deps.onSaveGroupSession?.(next);
        return { handled: true, result: { ok: true, session: next } };
      }

      case 'groupChat.deleteSession': {
        const id = String(params.id || '');
        if (!id) return { handled: true, result: { ok: false, deletedId: '' } };
        deps.onDeleteGroupSession?.(id);
        return { handled: true, result: { ok: true, deletedId: id } };
      }

      case 'groupChat.listWorldviews':
        return { handled: true, result: worldviews };

      case 'groupChat.saveWorldview': {
        const raw = (params.worldview || params.wv || params) as Partial<GroupWorldview>;
        const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `wv-${Date.now()}`;
        const existing = worldviews.find((w) => w.id === id);
        const next: GroupWorldview = {
          id,
          name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : existing?.name || '새 세계관',
          description: typeof raw.description === 'string' ? raw.description : existing?.description || '',
          scenario: typeof raw.scenario === 'string' ? raw.scenario : existing?.scenario || '',
          lorebook: Array.isArray(raw.lorebook) ? (raw.lorebook as GroupWorldview['lorebook']) : existing?.lorebook || [],
          loreSettings: raw.loreSettings ?? existing?.loreSettings,
          updatedAt: new Date().toISOString(),
        };
        deps.onSaveWorldview?.(next);
        return { handled: true, result: { ok: true, worldview: next } };
      }

      case 'groupChat.deleteWorldview': {
        const id = String(params.id || '');
        if (!id) return { handled: true, result: { ok: false, deletedId: '' } };
        deps.onDeleteWorldview?.(id);
        return { handled: true, result: { ok: true, deletedId: id } };
      }

      case 'groupChat.stopTurn': {
        if (activeGroupTurnAbort) {
          activeGroupTurnAbort.abort();
          activeGroupTurnAbort = null;
        }
        return { handled: true, result: { ok: true } };
      }

      case 'groupChat.speakMessage': {
        if (params.stop === true) {
          await stopUnifiedTts();
          return { handled: true, result: { ok: true } };
        }
        const text = String(params.text || '').trim();
        if (!text) return { handled: true, result: { ok: false, error: '낭독할 대사가 비어 있습니다.' } };
        const speakerCharId = typeof params.speakerCharId === 'string' ? params.speakerCharId : '';
        const speaker = speakerCharId ? characters.find((c) => c.id === speakerCharId) : undefined;
        try {
          await speakWithUnifiedTts({
            itemId: String(params.messageId || `group-tts-${Date.now()}`),
            text,
            settings,
            character: speaker,
          });
          return { handled: true, result: { ok: true, engineLabel: getUnifiedTtsState().engineLabel } };
        } catch (err) {
          return {
            handled: true,
            result: { ok: false, error: err instanceof Error ? err.message : '음성 낭독에 실패했습니다.' },
          };
        }
      }

      case 'groupChat.runTurn': {
        const sessionId = String(params.sessionId || '');
        const session = sessions.find((s) => s.id === sessionId);
        if (!session) {
          return { handled: true, result: { ok: false, error: '그룹 대화방을 찾지 못했습니다.' } };
        }
        const members = session.memberCharIds
          .map((cid) => characters.find((c) => c.id === cid))
          .filter((c): c is CharacterCard => Boolean(c));
        if (members.length === 0) {
          return { handled: true, result: { ok: false, error: '참여 캐릭터를 1명 이상 선택해 주세요.' } };
        }

        if (activeGroupTurnAbort) {
          activeGroupTurnAbort.abort();
        }
        const controller = new AbortController();
        activeGroupTurnAbort = controller;

        const nextMessages: GroupChatMessage[] = [...session.messages];
        const appendedMessages: GroupChatMessage[] = [];
        const userMessageText = typeof params.userMessage === 'string' ? params.userMessage.trim() : '';
        const nowIso = new Date().toISOString();
        const userName = settings.userPersonaName || '사용자';

        if (userMessageText) {
          const userMsg: GroupChatMessage = {
            id: `gm-u-${Date.now()}`,
            role: 'user',
            speakerName: userName,
            content: userMessageText,
            createdAt: nowIso,
            timestamp: Date.now(),
          };
          nextMessages.push(userMsg);
          appendedMessages.push(userMsg);
        }

        const wv = session.worldviewId ? worldviews.find((w) => w.id === session.worldviewId) : undefined;
        const targetSpeakerCharId =
          typeof params.targetSpeakerCharId === 'string' && params.targetSpeakerCharId.trim()
            ? params.targetSpeakerCharId.trim()
            : undefined;
        const maxReplies = targetSpeakerCharId
          ? 1
          : Math.max(
              1,
              Math.min(
                4,
                typeof params.maxReplies === 'number' ? Math.round(params.maxReplies) : session.autoChainReplies || 1
              )
            );

        try {
          for (let step = 0; step < maxReplies; step += 1) {
            if (controller.signal.aborted) break;
            const workingSession: GroupChatSession = { ...session, messages: nextMessages };
            const speaker = pickNextSpeaker(
              workingSession,
              members,
              step === 0 ? targetSpeakerCharId : undefined,
              step
            );
            if (!speaker) break;

            const loreText = (wv?.lorebook || [])
              .filter((e) => e.enabled !== false && (e.alwaysActive || nextMessages.slice(-6).some((m) => (e.keys || []).some((k) => k && m.content.includes(k)))))
              .map((e) => `[${e.name || '세계관'}] ${e.content}`)
              .join('\n');

            const memberListText = members
              .map((m) => `- ${m.name}: ${(m.subtitle || m.personality || m.description || '').slice(0, 120)}`)
              .join('\n');

            const systemLines = [
              `당신은 그룹 대화의 참여 캐릭터 "${speaker.name}"입니다. 반드시 "${speaker.name}"의 시점과 말투로만 자연스럽게 한국어로 대답하세요.`,
              `다른 캐릭터의 대사나 "${userName}"의 행동을 대신 쓰지 마세요.`,
              speaker.description ? `[캐릭터 설명]\n${speaker.description}` : '',
              speaker.personality ? `[성격]\n${speaker.personality}` : '',
              wv ? `[공유 세계관: ${wv.name}]\n${wv.description}\n${wv.scenario}` : '',
              loreText ? `[활성 로어북]\n${loreText}` : '',
              session.customScenario ? `[대화방 시나리오]\n${session.customScenario}` : '',
              `[참여 캐릭터]\n${memberListText}`,
              session.authorNote ? `[연출 지침]\n${session.authorNote}` : '',
            ]
              .filter(Boolean)
              .join('\n\n');

            const llmMessages: LlmChatMessage[] = [
              ...nextMessages.slice(-24).map((m): LlmChatMessage => ({
                role: m.role === 'user' ? 'user' : 'assistant',
                content: `${m.speakerName}: ${m.content}`,
              })),
              {
                role: 'user',
                content: `지금 차례는 "${speaker.name}"입니다. 앞선 대화에 이어 자연스럽게 답해 주세요.`,
              },
            ];

            const llmRes = await sendLocalLlmChat(
              settings,
              systemLines,
              llmMessages,
              controller.signal,
              userName
            );
            const cleaned = (llmRes.text || '')
              .replace(/<think>[\s\S]*?<\/think>/gi, '')
              .replace(new RegExp(`^${speaker.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[:：]\\s*`), '')
              .trim();
            if (!cleaned) continue;

            const aiMsg: GroupChatMessage = {
              id: `gm-a-${Date.now()}-${step}`,
              role: 'assistant',
              speakerCharId: speaker.id,
              speakerName: speaker.name,
              content: cleaned,
              createdAt: new Date().toISOString(),
              timestamp: Date.now(),
            };
            nextMessages.push(aiMsg);
            appendedMessages.push(aiMsg);
          }

          const updatedSession: GroupChatSession = {
            ...session,
            messages: nextMessages,
            updatedAt: new Date().toISOString(),
          };
          deps.onSaveGroupSession?.(updatedSession);
          return {
            handled: true,
            result: {
              ok: true,
              session: updatedSession,
              appendedMessages,
              aborted: controller.signal.aborted,
            },
          };
        } catch (err) {
          if (controller.signal.aborted) {
            const updatedSession: GroupChatSession = {
              ...session,
              messages: nextMessages,
              updatedAt: new Date().toISOString(),
            };
            deps.onSaveGroupSession?.(updatedSession);
            return { handled: true, result: { ok: true, session: updatedSession, appendedMessages, aborted: true } };
          }
          return {
            handled: true,
            result: { ok: false, error: err instanceof Error ? err.message : '그룹 대화 생성에 실패했습니다.' },
          };
        } finally {
          if (activeGroupTurnAbort === controller) {
            activeGroupTurnAbort = null;
          }
        }
      }
    }
  }

  // ==================== MEMORY & KNOWLEDGE DOCS RPCs (v1.5.0) ====================
  if (method.startsWith('memoryDocs.')) {
    const memories = deps.getLtmMemories?.() || [];
    const ltmSettings = deps.getLtmSettings?.() || DEFAULT_LTM_SETTINGS;
    const characters = deps.getCharacters();

    switch (method) {
      case 'memoryDocs.getMemoryState': {
        const docs = await listKnowledgeDocuments().catch(() => []);
        const emb = getEffectiveEmbeddingRouting(settings);
        return {
          handled: true,
          result: {
            memories,
            settings: ltmSettings,
            characters: characters.map((c) => ({ id: c.id, name: c.name, avatar: c.avatar })),
            documentsCount: docs.length,
            embeddingProvider: emb.provider,
          },
        };
      }

      case 'memoryDocs.upsertMemories': {
        const nodes = Array.isArray(params.nodes) ? (params.nodes as LtmMemoryNode[]) : [];
        if (nodes.length > 0) {
          deps.onUpsertLtmMemories?.(nodes);
        }
        const mergedMap = new Map(memories.map((m) => [m.id, m]));
        for (const n of nodes) mergedMap.set(n.id, n);
        return {
          handled: true,
          result: { ok: true, count: nodes.length, memories: Array.from(mergedMap.values()) },
        };
      }

      case 'memoryDocs.deleteMemories': {
        const ids = Array.isArray(params.ids) ? params.ids.map((x) => String(x)).filter(Boolean) : [];
        if (ids.length > 0) {
          deps.onDeleteLtmMemories?.(ids);
        }
        const idSet = new Set(ids);
        return {
          handled: true,
          result: {
            ok: true,
            deletedCount: ids.length,
            memories: memories.filter((m) => !idSet.has(m.id)),
          },
        };
      }

      case 'memoryDocs.updateMemorySettings': {
        const patch = (params || {}) as Partial<LtmSettings>;
        deps.onUpdateLtmSettings?.(patch);
        return {
          handled: true,
          result: { ok: true, settings: { ...ltmSettings, ...patch } },
        };
      }

      case 'memoryDocs.consolidateNow': {
        const groupSessions = deps.getGroupSessions?.() || [];
        const targetGroup =
          typeof params.sessionId === 'string' && params.sessionId
            ? groupSessions.find((g) => g.id === params.sessionId)
            : groupSessions.find((g) => g.messages.length >= 2);
        if (!targetGroup || targetGroup.messages.length < 2) {
          return {
            handled: true,
            result: {
              ok: true,
              createdCount: 0,
              message: '새로 요약할 대화 기록이 충분하지 않습니다.',
              memories,
            },
          };
        }
        const recent = targetGroup.messages.slice(-12);
        const turns: LtmTurnInput[] = recent.map((m) => ({
          role: m.role === 'user' ? 'user' : 'assistant',
          speakerId: m.speakerCharId || (m.role === 'user' ? 'user' : 'char'),
          speakerName: m.speakerName || (m.role === 'user' ? '사용자' : '캐릭터'),
          speakerKind: m.role === 'user' ? 'user' : 'char',
          content: m.content,
        }));
        const participants: Array<{ id: string; name: string; kind: 'user' | 'char' }> = [
          { id: 'user', name: settings.userPersonaName || '사용자', kind: 'user' },
          ...targetGroup.memberCharIds
            .map((cid) => characters.find((c) => c.id === cid))
            .filter((c): c is CharacterCard => Boolean(c))
            .map((c) => ({ id: c.id, name: c.name, kind: 'char' as const })),
        ];

        const node = await summarizeTurnsWithLtmRouting({
          settings,
          ltmSettings,
          scope: 'group',
          sessionId: targetGroup.id,
          sessionName: targetGroup.name,
          userName: settings.userPersonaName || '사용자',
          turnRange: [Math.max(1, targetGroup.messages.length - recent.length + 1), targetGroup.messages.length],
          participants,
          turns,
        });
        if (node) {
          deps.onUpsertLtmMemories?.([node]);
          return {
            handled: true,
            result: {
              ok: true,
              createdCount: 1,
              message: `"${node.title}" 장기 기억을 정리했습니다.`,
              memories: [node, ...memories],
            },
          };
        }
        return {
          handled: true,
          result: { ok: true, createdCount: 0, message: '정리할 핵심 기억이 감지되지 않았습니다.', memories },
        };
      }

      case 'memoryDocs.listDocuments': {
        const docs = await listKnowledgeDocuments().catch(() => []);
        return {
          handled: true,
          result: docs.map((d) => ({
            id: d.docId,
            title: d.docTitle,
            fileName: d.fileName,
            mimeType: d.format === 'pdf' ? 'application/pdf' : 'text/plain',
            sizeBytes: d.totalChars * 2,
            chunkCount: d.chunks.length,
            charCount: d.totalChars,
            scope: d.scope,
            targetId: d.targetId,
            embeddingReady: true,
            createdAt: new Date(d.createdAt).toISOString(),
          })),
        };
      }

      case 'memoryDocs.importDocument': {
        const fileName = String(params.fileName || 'document.txt').trim();
        const mimeType = String(params.mimeType || 'text/plain');
        const base64Data = String(params.base64Data || '');
        if (!base64Data) {
          return { handled: true, result: { ok: false, error: '문서 파일 데이터가 비어 있습니다.' } };
        }
        const buf = base64ToArrayBuffer(base64Data);
        const bytes = new Uint8Array(buf);
        const scope =
          params.scope === 'character' || params.scope === 'worldview' ? params.scope : 'global';
        const ingested = await ingestKnowledgeDocument({
          fileName,
          mimeType,
          bytes,
          docTitle: typeof params.title === 'string' ? params.title : undefined,
          scope,
          targetId: typeof params.targetId === 'string' ? params.targetId : undefined,
          settings,
        });
        if (!ingested.ok) {
          return { handled: true, result: { ok: false, error: ingested.warning } };
        }
        const d = ingested.document;
        return {
          handled: true,
          result: {
            ok: true,
            document: {
              id: d.docId,
              title: d.docTitle,
              fileName: d.fileName,
              mimeType,
              sizeBytes: bytes.byteLength,
              chunkCount: d.chunks.length,
              charCount: d.totalChars,
              scope: d.scope,
              targetId: d.targetId,
              embeddingReady: true,
              createdAt: new Date(d.createdAt).toISOString(),
            },
          },
        };
      }

      case 'memoryDocs.deleteDocument': {
        const docId = String(params.docId || '');
        if (docId) await deleteKnowledgeDocument(docId);
        return { handled: true, result: { ok: true, deletedId: docId } };
      }

      case 'memoryDocs.searchKnowledge': {
        const query = String(params.query || '').trim();
        const topK = Math.max(1, Math.min(20, Number(params.topK) || 6));
        const targetDocId = typeof params.docId === 'string' ? params.docId : '';
        if (!query) return { handled: true, result: { ok: true, hits: [] } };
        const docs = await listKnowledgeDocuments().catch(() => []);
        const tokens = query
          .toLowerCase()
          .split(/\s+/)
          .filter((t) => t.length >= 1);
        const scored: Array<{
          docId: string;
          docTitle: string;
          chunkIndex: number;
          text: string;
          score: number;
          page?: number;
        }> = [];
        for (const doc of docs) {
          if (targetDocId && doc.docId !== targetDocId) continue;
          doc.chunks.forEach((chunk, idx) => {
            const hay = chunk.content.toLowerCase();
            let hits = 0;
            for (const tk of tokens) {
              if (hay.includes(tk)) hits += 1;
            }
            if (hits > 0) {
              const score = Math.min(1, hits / Math.max(1, tokens.length));
              scored.push({
                docId: doc.docId,
                docTitle: doc.docTitle,
                chunkIndex: idx,
                text: chunk.content,
                score,
                page: chunk.pageStart,
              });
            }
          });
        }
        scored.sort((a, b) => b.score - a.score);
        return {
          handled: true,
          result: {
            ok: true,
            hits: scored.slice(0, topK),
            usedEmbedding: false,
          },
        };
      }
    }
  }

  // ==================== PRESETS RPCs (v1.5.0) ====================
  if (method.startsWith('presets.')) {
    const presets = deps.getPresets?.() || [];
    const activePresetId = deps.getActivePresetId?.() || null;

    switch (method) {
      case 'presets.listPresets':
        return { handled: true, result: presets };

      case 'presets.getActivePresetId':
        return { handled: true, result: activePresetId };

      case 'presets.setActivePresetId': {
        const id = typeof params.id === 'string' ? params.id : '';
        deps.onSelectPreset?.(id);
        return { handled: true, result: { ok: true, activePresetId: id || null } };
      }

      case 'presets.savePreset': {
        const raw = (params.preset || params) as Partial<RisuPreset>;
        const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `preset-${Date.now()}`;
        const existing = presets.find((p) => p.id === id);
        const next: RisuPreset = {
          id,
          name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : existing?.name || '새 프리셋',
          sourceFormat: raw.sourceFormat || existing?.sourceFormat || 'json',
          description: typeof raw.description === 'string' ? raw.description : existing?.description || '',
          systemTemplate: typeof raw.systemTemplate === 'string' ? raw.systemTemplate : existing?.systemTemplate || '',
          postHistory: typeof raw.postHistory === 'string' ? raw.postHistory : existing?.postHistory || '',
          toggles: Array.isArray(raw.toggles) ? raw.toggles : existing?.toggles || [],
          customToggleSpec: raw.customToggleSpec ?? existing?.customToggleSpec,
          toggleValues: raw.toggleValues ?? existing?.toggleValues,
          promptBlocks: Array.isArray(raw.promptBlocks) ? raw.promptBlocks : existing?.promptBlocks || [],
          regexScripts: Array.isArray(raw.regexScripts) ? raw.regexScripts : existing?.regexScripts || [],
          samplingOverrides: raw.samplingOverrides ?? existing?.samplingOverrides,
          originalSamplingOverrides: raw.originalSamplingOverrides ?? existing?.originalSamplingOverrides,
          updatedAt: new Date().toISOString(),
        };
        if (existing) deps.onUpdatePreset?.(next);
        else deps.onAddPreset?.(next);
        return { handled: true, result: { ok: true, preset: next, isNew: !existing } };
      }

      case 'presets.deletePreset': {
        const id = String(params.id || '');
        if (!id) return { handled: true, result: { ok: false, deletedId: '' } };
        recordSyncDeletion('presets', id);
        deps.onDeletePreset?.(id);
        const remaining = presets.filter((p) => p.id !== id);
        const nextActive = activePresetId === id ? remaining[0]?.id || null : activePresetId;
        return { handled: true, result: { ok: true, deletedId: id, activePresetId: nextActive } };
      }

      case 'presets.importPresetJson': {
        const jsonText = String(params.jsonText || '').trim();
        if (!jsonText) {
          return { handled: true, result: { ok: false, error: '가져올 JSON 내용이 비어 있습니다.' } };
        }
        try {
          const file = new File([jsonText], 'imported-preset.json', { type: 'application/json' });
          const parsed = await parseRisuPresetFile(file);
          deps.onAddPreset?.(parsed);
          return { handled: true, result: { ok: true, preset: parsed } };
        } catch (err) {
          try {
            const raw = JSON.parse(jsonText) as Partial<RisuPreset>;
            const next: RisuPreset = {
              id: `preset-${Date.now()}`,
              name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '가져온 프리셋',
              sourceFormat: 'json',
              description: typeof raw.description === 'string' ? raw.description : '',
              systemTemplate: typeof raw.systemTemplate === 'string' ? raw.systemTemplate : '',
              postHistory: typeof raw.postHistory === 'string' ? raw.postHistory : '',
              toggles: Array.isArray(raw.toggles) ? raw.toggles : [],
              promptBlocks: Array.isArray(raw.promptBlocks) ? raw.promptBlocks : [],
              regexScripts: Array.isArray(raw.regexScripts) ? raw.regexScripts : [],
              samplingOverrides: raw.samplingOverrides,
              updatedAt: new Date().toISOString(),
            };
            deps.onAddPreset?.(next);
            return { handled: true, result: { ok: true, preset: next } };
          } catch {
            return {
              handled: true,
              result: { ok: false, error: err instanceof Error ? err.message : '프리셋 JSON 해석에 실패했습니다.' },
            };
          }
        }
      }

      case 'presets.exportPresetJson': {
        const id = String(params.id || '');
        const found = presets.find((p) => p.id === id);
        if (!found) {
          return { handled: true, result: { ok: false, error: '내보낼 프리셋을 찾지 못했습니다.' } };
        }
        const safeName = found.name.replace(/[^\w\uAC00-\uD7A3.-]+/g, '_') || 'preset';
        return {
          handled: true,
          result: {
            ok: true,
            fileName: `${safeName}.json`,
            jsonText: JSON.stringify(found, null, 2),
          },
        };
      }

      case 'presets.importPresetFile': {
        const fileName = String(params.fileName || 'preset.risup');
        const base64 = String(params.base64 || '').trim();
        if (!base64) {
          return { handled: true, result: { ok: false, error: '가져올 파일 데이터가 비어 있습니다.' } };
        }
        try {
          const cleanB64 = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
          const rawStr = atob(cleanB64);
          const bytes = new Uint8Array(rawStr.length);
          for (let i = 0; i < rawStr.length; i += 1) bytes[i] = rawStr.charCodeAt(i);
          const parsed = await parseRisuPresetBytes(bytes, fileName);
          deps.onAddPreset?.(parsed);
          return { handled: true, result: { ok: true, preset: parsed } };
        } catch (err) {
          return {
            handled: true,
            result: { ok: false, error: err instanceof Error ? err.message : '프리셋 파일을 읽지 못했습니다.' },
          };
        }
      }

      case 'presets.exportPresetRisup': {
        const id = String(params.id || '');
        const found = presets.find((p) => p.id === id);
        if (!found) {
          return { handled: true, result: { ok: false, error: '내보낼 프리셋을 찾지 못했습니다.' } };
        }
        try {
          const encoded = await encodeRisupContainer(found);
          let binary = '';
          const step = 0x8000;
          for (let i = 0; i < encoded.length; i += step) {
            binary += String.fromCharCode(...encoded.subarray(i, i + step));
          }
          const safeName = found.name.replace(/[^\w\uAC00-\uD7A3.-]+/g, '_') || 'preset';
          return {
            handled: true,
            result: {
              ok: true,
              fileName: `${safeName}.risup`,
              base64: btoa(binary),
            },
          };
        } catch (err) {
          return {
            handled: true,
            result: { ok: false, error: err instanceof Error ? err.message : '프리셋 내보내기에 실패했습니다.' },
          };
        }
      }
    }
  }

  // ==================== DEVICE SYNC & PC SERVER RPCs (v1.5.0) ====================
  if (method.startsWith('deviceSync.')) {
    const isAndroid = isNativeAndroidApp();
    const isDesktop = isDesktopApp();
    const pcConfigured = hasPcServerConfigured(settings);

    const buildPcConfig = () => ({
      pcServerEnabled: settings.pcServerEnabled !== false,
      pcServerBaseUrl: settings.pcServerBaseUrl || '',
      pcServerAccessToken: settings.pcServerAccessToken || '',
      pcServerLlmActive: Boolean(settings.pcServerLlmActive),
      pcServerImageActive: Boolean(settings.pcServerImageActive),
      pcServerLlmModelId: settings.pcServerLlmModelId,
      pcServerLlmModelLabel: settings.pcServerLlmModelLabel,
      pcServerSdModelId: settings.pcServerSdModelId,
      pcServerSdModelLabel: settings.pcServerSdModelLabel,
      desktopLlmTarget: settings.desktopLlmTarget,
      desktopImageTarget: settings.desktopImageTarget,
      desktopAuxTarget: settings.desktopAuxTarget,
    });

    const buildSyncStatus = () => {
      const st = getRonaSyncState();
      const prefs = loadRonaSyncPrefs();
      return {
        ok: !st.lastError,
        enabled: prefs.enabled,
        syncing: st.syncing,
        lastSyncedAt: st.lastSyncedAt ? new Date(st.lastSyncedAt).toLocaleString('ko-KR') : null,
        lastError: st.lastError || null,
        pcReachable: pcConfigured && !st.lastError,
        pendingChanges: st.pendingCount ?? 0,
      };
    };

    const buildMobileNodeState = async () => {
      if (isDesktop && pcConfigured) {
        const mn = await fetchMobileNodeStatus(settings).catch(() => null);
        return {
          enabled: Boolean(mn?.config?.enabled),
          running: Boolean(mn?.ping?.reachable),
          peerUrl: mn?.config?.baseUrl || '',
          peerToken: '',
          peerStatus: mn as unknown as Record<string, unknown> | null,
        };
      }
      if (isAndroid && typeof KoraOnDevice.getMobileNodeStatus === 'function') {
        const st = await KoraOnDevice.getMobileNodeStatus().catch(() => null);
        return {
          enabled: Boolean(st?.running),
          running: Boolean(st?.running),
          port: st?.port || 18790,
          hostUrl: st?.urls?.[0] || '',
          localIp: st?.urls?.[0] || '',
          accessToken: st?.token || '',
          allowLlm: true,
          allowImage: true,
          allowAux: true,
        };
      }
      return { enabled: false, running: false, port: 18790, allowLlm: true, allowImage: true, allowAux: true };
    };

    switch (method) {
      case 'deviceSync.getState': {
        const [mobileNode, adminSnap] = await Promise.all([
          buildMobileNodeState(),
          pcConfigured ? getPcServerStatusSnapshot(settings).catch(() => null) : Promise.resolve(null),
        ]);
        return {
          handled: true,
          result: {
            isAndroid,
            isDesktop,
            pcConfig: buildPcConfig(),
            mobileNode,
            syncStatus: buildSyncStatus(),
            pcAdminSnapshot: adminSnap as unknown as Record<string, unknown> | null,
          },
        };
      }

      case 'deviceSync.updatePcServerConfig': {
        const normalized = normalizePcServerSettingsPatch(params as Partial<EngineSettings>);
        deps.onUpdateSettings?.(normalized);
        return {
          handled: true,
          result: { ok: true, pcConfig: { ...buildPcConfig(), ...normalized } },
        };
      }

      case 'deviceSync.testPcConnection': {
        const started = Date.now();
        const probe = await testPcServerConnection(settings);
        const latencyMs = Date.now() - started;
        return {
          handled: true,
          result: {
            ok: probe.ok,
            reachable: probe.ok,
            latencyMs,
            version: probe.status?.version,
            gpuName: probe.status?.gpu?.deviceName,
            state: probe.status?.state,
            message: probe.message,
            error: probe.ok ? undefined : probe.message,
          },
        };
      }

      case 'deviceSync.getPcAdminSnapshot': {
        if (!pcConfigured) {
          return { handled: true, result: { ok: false, reachable: false, error: 'PC 서버 주소가 설정되지 않았습니다.' } };
        }
        const snap = await getPcServerStatusSnapshot(settings);
        return {
          handled: true,
          result: {
            ok: snap.ok,
            reachable: snap.reachable,
            snapshot: snap as unknown as Record<string, unknown>,
            error: snap.error,
          },
        };
      }

      case 'deviceSync.triggerPcRuntimeAction': {
        if (!pcConfigured) {
          return { handled: true, result: { ok: false, error: 'PC 서버가 연결되어 있지 않습니다.' } };
        }
        const action = String(params.action || '');
        if (action === 'unload_all') {
          await unloadPcServerEngine(settings);
          return { handled: true, result: { ok: true, message: 'PC 서버의 모든 모델 메모리를 해제했습니다.' } };
        }
        if (action === 'rescan_models') {
          const cat = await fetchPcServerModels(settings, true);
          return {
            handled: true,
            result: {
              ok: true,
              message: `PC 모델 폴더를 다시 읽었습니다. (총 ${cat.models?.length || 0}개)`,
              data: cat,
            },
          };
        }
        if (action === 'restart_server') {
          const bridge = getDesktopBridge() as unknown as { restartServer?: () => Promise<unknown> } | null;
          if (bridge && typeof bridge.restartServer === 'function') {
            await bridge.restartServer();
            return { handled: true, result: { ok: true, message: 'PC 서버를 재시작했습니다.' } };
          }
          return { handled: true, result: { ok: false, error: '원격 재시작은 PC 데스크톱 환경에서만 지원됩니다.' } };
        }
        return { handled: true, result: { ok: false, error: `지원하지 않는 런타임 명령입니다: ${action}` } };
      }

      case 'deviceSync.triggerPcRemoteUpdate': {
        if (!pcConfigured) {
          return { handled: true, result: { ok: false, error: 'PC 서버가 연결되어 있지 않습니다.' } };
        }
        const action = params.action === 'start' || params.action === 'status' ? params.action : 'check';
        if (action === 'check') {
          const res = await checkPcServerUpdate(settings);
          const u = res.update;
          return {
            handled: true,
            result: {
              ok: Boolean(res.ok),
              status: u as unknown as Record<string, unknown>,
              message: u?.updateAvailable
                ? `새 버전 v${u.latestVersion || ''} 업데이트가 준비되었습니다.`
                : `현재 최신 버전(v${u?.currentVersion || ''})을 사용 중입니다.`,
            },
          };
        }
        if (action === 'start') {
          const res = await startPcServerRemoteUpdate(settings);
          return {
            handled: true,
            result: {
              ok: Boolean(res.ok),
              status: res.update as unknown as Record<string, unknown>,
              message: res.update?.message || res.error?.message || 'PC 서버 원격 업데이트를 시작했습니다.',
            },
          };
        }
        const st = await fetchPcServerUpdateStatus(settings);
        return { handled: true, result: { ok: Boolean(st.ok), status: st.update as unknown as Record<string, unknown> } };
      }

      case 'deviceSync.getMobileNodeState':
        return { handled: true, result: await buildMobileNodeState() };

      case 'deviceSync.updateMobileNodeConfig': {
        if (isDesktop && pcConfigured) {
          const peerUrl = typeof params.peerUrl === 'string' ? params.peerUrl.trim() : undefined;
          const peerToken = typeof params.peerToken === 'string' ? params.peerToken.trim() : undefined;
          await saveMobileNodeConfig(settings, {
            enabled: Boolean(params.enabled),
            ...(peerUrl !== undefined ? { baseUrl: peerUrl } : {}),
            ...(peerToken ? { token: peerToken } : {}),
          });
          return { handled: true, result: { ok: true, mobileNode: await buildMobileNodeState() } };
        }
        if (isAndroid) {
          const enable = Boolean(params.enabled);
          if (enable && typeof KoraOnDevice.startMobileNode === 'function') {
            await KoraOnDevice.startMobileNode({
              port: typeof params.port === 'number' ? params.port : 18790,
            });
          } else if (!enable && typeof KoraOnDevice.stopMobileNode === 'function') {
            await KoraOnDevice.stopMobileNode();
          }
          return { handled: true, result: { ok: true, mobileNode: await buildMobileNodeState() } };
        }
        return { handled: true, result: { ok: true, mobileNode: await buildMobileNodeState() } };
      }

      case 'deviceSync.getSyncStatus':
        return { handled: true, result: buildSyncStatus() };

      case 'deviceSync.runManualSync': {
        const categories = Array.isArray(params.categories)
          ? (params.categories.map((c) => String(c)) as SyncNamespace[])
          : undefined;
        if (categories && categories.length > 0) {
          const prevPrefs = loadRonaSyncPrefs();
          const mergedNs = Array.from(
            new Set([
              ...categories,
              ...(prevPrefs.namespaces.includes('secrets') && !categories.includes('secrets')
                ? (['secrets'] as SyncNamespace[])
                : []),
            ])
          );
          saveRonaSyncPrefs({ namespaces: mergedNs });
        }
        const direction = params.direction === 'push' || params.direction === 'pull' ? params.direction : 'both';
        const ranOk = await runRonaSyncNow(settings, {
          pushOnly: direction === 'push',
          pullOnly: direction === 'pull',
          forceFullPull: direction !== 'push',
          retryFailed: true,
        });
        const status = buildSyncStatus();
        const effectiveOk = Boolean(ranOk && status.ok);
        return {
          handled: true,
          result: {
            ok: effectiveOk,
            status,
            message: effectiveOk
              ? '기기 간 데이터 동기화를 완료했습니다.'
              : status.lastError || '동기화가 비활성화되었거나 실행에 실패했습니다.',
            error: effectiveOk ? undefined : status.lastError || '동기화 실행에 실패했습니다.',
          },
        };
      }
    }
  }

  return { handled: false };
}
