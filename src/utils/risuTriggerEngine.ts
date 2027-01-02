import { lauxlib, lua, lualib, to_luastring, type LuaState } from 'fengari';
import type {
  CharacterCard,
  CharxAsset,
  RisuTriggerCondition,
  RisuTriggerEffect,
  RisuTriggerMode,
  RisuTriggerScript,
} from '../types/studio';
import { evaluateRisuCbs } from './risuRenderer.ts';

export interface RisuTriggerChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt?: string;
  timestamp?: number;
  updatedAt?: number;
  disabled?: boolean;
  greetingIndex?: number;
}

export interface RisuTriggerAlert {
  type: 'normal' | 'error';
  message: string;
}

export interface RisuTriggerRunOptions {
  mode: RisuTriggerMode;
  triggers: RisuTriggerScript[];
  messages: RisuTriggerChatMessage[];
  vars: Record<string, string>;
  globalVars?: Record<string, string>;
  charName?: string;
  userName?: string;
  card?: CharacterCard;
  assets?: CharxAsset[];
  activeModuleNames?: string[];
  personaDesc?: string;
  authorNote?: string;
  /** Manual trigger name or `risu-btn` / `risu-trigger` button payload */
  buttonCode?: string;
  /** Max Lua execution wall-clock time in ms (default: 300ms) */
  luaTimeoutMs?: number;
  /** Max Lua VM instruction count (default: 200_000 steps) */
  luaMaxSteps?: number;
}

export interface RisuTriggerRunResult {
  vars: Record<string, string>;
  mutatedVars: Record<string, string>;
  globalVars: Record<string, string>;
  mutatedGlobalVars: Record<string, string>;
  messages: RisuTriggerChatMessage[];
  messagesMutated: boolean;
  alerts: RisuTriggerAlert[];
  systemPrompts: string[];
  stopped: boolean;
  stopPromptSending: boolean;
  executedCount: number;
  errors: string[];
  logs: string[];
}

const DEFAULT_LUA_TIMEOUT_MS = 300;
const DEFAULT_LUA_MAX_STEPS = 200_000;
const LUA_HOOK_CHECK_INTERVAL = 2_000;
const MAX_TRIGGER_RECURSION = 8;
const MAX_DECLARATIVE_LOOP_ITERATIONS = 500;

interface MutableRunContext {
  vars: Record<string, string>;
  initialVars: Record<string, string>;
  globalVars: Record<string, string>;
  initialGlobalVars: Record<string, string>;
  messages: RisuTriggerChatMessage[];
  messagesMutated: boolean;
  alerts: RisuTriggerAlert[];
  systemPrompts: string[];
  stopped: boolean;
  stopPromptSending: boolean;
  executedCount: number;
  errors: string[];
  logs: string[];
  charName: string;
  userName: string;
  card?: CharacterCard;
  assets: CharxAsset[];
  activeModuleNames?: string[];
  personaDesc?: string;
  authorNote?: string;
  triggers: RisuTriggerScript[];
  luaTimeoutMs: number;
  luaMaxSteps: number;
}

function evalTriggerCbs(text: string, ctx: MutableRunContext): string {
  if (!text || !text.includes('{{')) return text;
  const lastMsg = ctx.messages[ctx.messages.length - 1]?.content || '';
  const prevChar = [...ctx.messages].reverse().find((m) => m.role === 'assistant')?.content || '';
  const prevUser = [...ctx.messages].reverse().find((m) => m.role === 'user')?.content || '';
  return evaluateRisuCbs(text, {
    charName: ctx.charName,
    userName: ctx.userName,
    assets: ctx.assets,
    vars: ctx.vars,
    globalVars: ctx.globalVars,
    activeModuleNames: ctx.activeModuleNames,
    card: ctx.card,
    personaDesc: ctx.personaDesc,
    authorNote: ctx.authorNote,
    messageIndex: Math.max(0, ctx.messages.length - 1),
    lastMessageId: Math.max(0, ctx.messages.length - 1),
    lastMessageText: lastMsg,
    prevCharChat: prevChar,
    prevUserChat: prevUser,
  });
}

function resolveChatIndex(length: number, rawIdx: number): number {
  if (!Number.isFinite(rawIdx)) return -1;
  const i = Math.trunc(rawIdx);
  if (i < 0) return length + i;
  return i;
}

function compareValues(leftRaw: string, opRaw: string, rightRaw: string): boolean {
  const op = (opRaw || '=').trim().toLowerCase();
  const left = leftRaw ?? '';
  const right = rightRaw ?? '';

  if (op === 'null' || op === 'isnull') {
    return left === '' || left.toLowerCase() === 'null' || left.toLowerCase() === 'undefined';
  }
  if (op === 'notnull' || op === 'not_null') {
    return left !== '' && left.toLowerCase() !== 'null' && left.toLowerCase() !== 'undefined';
  }
  if (op === 'true' || op === 'truthy') {
    const l = left.trim().toLowerCase();
    return Boolean(l) && l !== '0' && l !== 'false' && l !== 'null';
  }
  if (op === 'false' || op === 'falsy') {
    const l = left.trim().toLowerCase();
    return !l || l === '0' || l === 'false' || l === 'null';
  }
  if (op === 'contains' || op === 'in') {
    return left.includes(right);
  }
  if (op === 'notcontains' || op === 'not_contains') {
    return !left.includes(right);
  }
  if (op === 'regex' || op === 'match') {
    try {
      return new RegExp(right, 'i').test(left);
    } catch {
      return false;
    }
  }

  const lNum = Number(left);
  const rNum = Number(right);
  const bothNum = left.trim() !== '' && right.trim() !== '' && Number.isFinite(lNum) && Number.isFinite(rNum);

  switch (op) {
    case '=':
    case '==':
    case '===':
    case 'equal':
      return bothNum ? lNum === rNum : left === right;
    case '!=':
    case '!==':
    case 'not_equal':
    case 'notequal':
      return bothNum ? lNum !== rNum : left !== right;
    case '>':
    case 'greater':
      return bothNum ? lNum > rNum : left > right;
    case '<':
    case 'less':
      return bothNum ? lNum < rNum : left < right;
    case '>=':
    case 'greater_equal':
      return bothNum ? lNum >= rNum : left >= right;
    case '<=':
    case 'less_equal':
      return bothNum ? lNum <= rNum : left <= right;
    default:
      return left === right;
  }
}

function applyVarMutation(
  store: Record<string, string>,
  key: string,
  opRaw: string,
  valRaw: string
): void {
  const k = key.trim();
  if (!k) return;
  const op = (opRaw || '=').trim().toLowerCase();
  if (op === 'null' || op === 'delete' || op === 'unset') {
    delete store[k];
    return;
  }
  const curNum = Number(store[k] ?? 0);
  const deltaNum = Number(valRaw);
  if (op === '+=' || op === 'add') {
    if (Number.isFinite(curNum) && Number.isFinite(deltaNum)) {
      store[k] = String(curNum + deltaNum);
    } else {
      store[k] = `${store[k] ?? ''}${valRaw}`;
    }
    return;
  }
  if (op === '-=' || op === 'sub') {
    store[k] = String((Number.isFinite(curNum) ? curNum : 0) - (Number.isFinite(deltaNum) ? deltaNum : 0));
    return;
  }
  if (op === '*=' || op === 'mul') {
    store[k] = String((Number.isFinite(curNum) ? curNum : 0) * (Number.isFinite(deltaNum) ? deltaNum : 0));
    return;
  }
  if (op === '/=' || op === 'div') {
    const denom = Number.isFinite(deltaNum) && deltaNum !== 0 ? deltaNum : 1;
    store[k] = String((Number.isFinite(curNum) ? curNum : 0) / denom);
    return;
  }
  if (op === '%=' || op === 'mod') {
    const denom = Number.isFinite(deltaNum) && deltaNum !== 0 ? deltaNum : 1;
    store[k] = String((Number.isFinite(curNum) ? curNum : 0) % denom);
    return;
  }
  store[k] = valRaw;
}

function evaluateConditions(
  conditions: RisuTriggerCondition[],
  ctx: MutableRunContext
): boolean {
  if (!Array.isArray(conditions) || conditions.length === 0) return true;
  for (const cond of conditions) {
    if (!cond || typeof cond !== 'object') continue;
    const type = String(cond.type || '').toLowerCase();
    if (type === 'var' || type === 'value') {
      const varName = evalTriggerCbs(String(cond.var || ''), ctx).trim();
      const left = varName ? (ctx.vars[varName] ?? ctx.globalVars[varName] ?? '') : '';
      const right = evalTriggerCbs(String(cond.value ?? ''), ctx);
      if (!compareValues(left, String(cond.operator || '='), right)) {
        return false;
      }
    } else if (type === 'chatindex') {
      const target = evalTriggerCbs(String(cond.value ?? '0'), ctx);
      if (!compareValues(String(ctx.messages.length), String(cond.operator || '='), target)) {
        return false;
      }
    } else if (type === 'exists') {
      const needle = evalTriggerCbs(String(cond.value ?? ''), ctx);
      const depth = Math.max(1, Math.min(50, Number(cond.depth ?? 4) || 4));
      const slice = ctx.messages.slice(-depth);
      const matchMode = String(cond.type2 || cond.match_type || 'loose').toLowerCase();
      const matched = slice.some((m) => {
        const text = m.content || '';
        if (matchMode === 'regex') {
          try {
            return new RegExp(needle, 'i').test(text);
          } catch {
            return false;
          }
        }
        if (matchMode === 'strict') {
          return text.includes(needle);
        }
        return text.toLowerCase().includes(needle.toLowerCase());
      });
      const invert = String(cond.operator || '').toLowerCase() === '!=';
      if (invert ? matched : !matched) return false;
    }
  }
  return true;
}

// ───────────────────── Isolated Fengari Lua 5.3 Runtime ─────────────────────

const LUA_BLOCKED_GLOBALS = [
  'os',
  'io',
  'package',
  'debug',
  'coroutine',
  'js',
  'dofile',
  'loadfile',
  'load',
  'loadstring',
  'require',
  'collectgarbage',
  'module',
  'getfenv',
  'setfenv',
  'newproxy',
] as const;

function pushJsValueToLua(L: LuaState, value: unknown, depth = 0): void {
  if (depth > 12 || value === null || value === undefined) {
    lua.lua_pushnil(L);
    return;
  }
  if (typeof value === 'boolean') {
    lua.lua_pushboolean(L, value);
    return;
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value) && value >= -2147483648 && value <= 2147483647) {
      lua.lua_pushinteger(L, value);
    } else {
      lua.lua_pushnumber(L, value);
    }
    return;
  }
  if (typeof value === 'string') {
    lua.lua_pushstring(L, to_luastring(value));
    return;
  }
  if (Array.isArray(value)) {
    lua.lua_newtable(L);
    for (let i = 0; i < value.length; i += 1) {
      pushJsValueToLua(L, value[i], depth + 1);
      lua.lua_rawseti(L, -2, i + 1);
    }
    return;
  }
  if (typeof value === 'object') {
    lua.lua_newtable(L);
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      lua.lua_pushstring(L, to_luastring(k));
      pushJsValueToLua(L, v, depth + 1);
      lua.lua_settable(L, -3);
    }
    return;
  }
  lua.lua_pushstring(L, to_luastring(String(value)));
}

function readLuaValueToJs(L: LuaState, rawIdx: number, depth = 0): unknown {
  if (depth > 12) return null;
  const idx = rawIdx < 0 ? lua.lua_gettop(L) + rawIdx + 1 : rawIdx;
  const t = lua.lua_type(L, idx);
  if (t === lua.LUA_TNIL) return null;
  if (t === lua.LUA_TBOOLEAN) return lua.lua_toboolean(L, idx);
  if (t === lua.LUA_TNUMBER) {
    return lua.lua_isinteger(L, idx) ? lua.lua_tointeger(L, idx) : lua.lua_tonumber(L, idx);
  }
  if (t === lua.LUA_TSTRING) {
    return lua.lua_tojsstring(L, idx) ?? '';
  }
  if (t === lua.LUA_TTABLE) {
    const entries: Array<[string | number, unknown]> = [];
    let isSequentialArray = true;
    let maxIntKey = 0;
    lua.lua_pushnil(L);
    while (lua.lua_next(L, idx) !== 0) {
      const kType = lua.lua_type(L, -2);
      let key: string | number;
      if (kType === lua.LUA_TNUMBER) {
        const n = lua.lua_tonumber(L, -2);
        key = n;
        if (Number.isInteger(n) && n >= 1) {
          if (n > maxIntKey) maxIntKey = n;
        } else {
          isSequentialArray = false;
        }
      } else {
        key = lua.lua_tojsstring(L, -2) ?? String(readLuaValueToJs(L, -2, depth + 1));
        isSequentialArray = false;
      }
      const val = readLuaValueToJs(L, -1, depth + 1);
      entries.push([key, val]);
      lua.lua_pop(L, 1);
    }
    if (isSequentialArray && entries.length > 0 && maxIntKey === entries.length) {
      const arr = new Array<unknown>(entries.length);
      for (const [k, v] of entries) {
        arr[(k as number) - 1] = v;
      }
      return arr;
    }
    const obj: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      obj[String(k)] = v;
    }
    return obj;
  }
  return null;
}

function readLuaArgs(L: LuaState, triggerId: string, minArgsWithoutTid: number): unknown[] {
  const top = lua.lua_gettop(L);
  const raw: unknown[] = [];
  for (let i = 1; i <= top; i += 1) {
    raw.push(readLuaValueToJs(L, i));
  }
  if (raw.length > 0 && raw[0] === triggerId) {
    return raw.slice(1);
  }
  if (raw.length > minArgsWithoutTid && typeof raw[0] === 'string' && raw[0].startsWith('__rona_tid')) {
    return raw.slice(1);
  }
  return raw;
}

function encodeStateValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

function decodeStateValue(raw: string | undefined): unknown {
  if (raw === undefined || raw === '') return null;
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return raw;
    }
  }
  return raw;
}

export function executeSandboxedRisuLua(
  code: string,
  mode: RisuTriggerMode,
  ctx: MutableRunContext,
  buttonCode?: string
): { ok: boolean; error?: string; calledHook: boolean } {
  if (!code || !code.trim()) return { ok: true, calledHook: false };

  const triggerId = `__rona_tid_${Date.now().toString(36)}`;
  const L = lauxlib.luaL_newstate();
  const startedAt = Date.now();
  let executedSteps = 0;

  const checkExecutionGuard = (state: LuaState) => {
    executedSteps += LUA_HOOK_CHECK_INTERVAL;
    if (executedSteps > ctx.luaMaxSteps) {
      lauxlib.luaL_error(
        state,
        to_luastring(`Lua 실행 스텝 제한(${ctx.luaMaxSteps})을 초과하여 중단되었습니다.`)
      );
    }
    if (Date.now() - startedAt > ctx.luaTimeoutMs) {
      lauxlib.luaL_error(
        state,
        to_luastring(`Lua 실행 시간 제한(${ctx.luaTimeoutMs}ms)을 초과하여 중단되었습니다.`)
      );
    }
  };

  try {
    // Open ONLY safe standard libraries (NEVER os, io, package, debug, coroutine, js)
    lauxlib.luaL_requiref(L, to_luastring('_G'), lualib.luaopen_base, 1);
    lua.lua_pop(L, 1);
    lauxlib.luaL_requiref(L, to_luastring('string'), lualib.luaopen_string, 1);
    lua.lua_pop(L, 1);
    lauxlib.luaL_requiref(L, to_luastring('table'), lualib.luaopen_table, 1);
    lua.lua_pop(L, 1);
    lauxlib.luaL_requiref(L, to_luastring('math'), lualib.luaopen_math, 1);
    lua.lua_pop(L, 1);
    lauxlib.luaL_requiref(L, to_luastring('utf8'), lualib.luaopen_utf8, 1);
    lua.lua_pop(L, 1);

    // Strip all dangerous globals unconditionally
    for (const blocked of LUA_BLOCKED_GLOBALS) {
      lua.lua_pushnil(L);
      lua.lua_setglobal(L, to_luastring(blocked));
    }

    // Install instruction-count watchdog hook so infinite loops abort deterministically
    lua.lua_sethook(L, checkExecutionGuard, lua.LUA_MASKCOUNT, LUA_HOOK_CHECK_INTERVAL);

    const registerFn = (name: string, fn: (state: LuaState) => number) => {
      lua.lua_pushjsfunction(L, fn);
      lua.lua_setglobal(L, to_luastring(name));
    };

    // Safe print / log capture
    const logFn = (state: LuaState): number => {
      const top = lua.lua_gettop(state);
      const parts: string[] = [];
      for (let i = 1; i <= top; i += 1) {
        const v = readLuaValueToJs(state, i);
        parts.push(typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? 'nil'));
      }
      ctx.logs.push(parts.join('\t'));
      return 0;
    };
    registerFn('print', logFn);
    registerFn('log', logFn);

    // RisuAI Lua Bridge API
    registerFn('getChatVar', (state) => {
      const args = readLuaArgs(state, triggerId, 1);
      const key = String(args[0] ?? '').trim();
      const val = key ? (ctx.vars[key] ?? '') : '';
      lua.lua_pushstring(state, to_luastring(val));
      return 1;
    });

    registerFn('setChatVar', (state) => {
      const args = readLuaArgs(state, triggerId, 2);
      const key = String(args[0] ?? '').trim();
      if (key) {
        const v = args[1] === null || args[1] === undefined ? '' : String(args[1]);
        ctx.vars[key] = v;
      }
      return 0;
    });

    registerFn('getGlobalVar', (state) => {
      const args = readLuaArgs(state, triggerId, 1);
      const key = String(args[0] ?? '').trim();
      const val = key ? (ctx.globalVars[key] ?? ctx.vars[key] ?? '') : '';
      lua.lua_pushstring(state, to_luastring(val));
      return 1;
    });

    registerFn('setGlobalVar', (state) => {
      const args = readLuaArgs(state, triggerId, 2);
      const key = String(args[0] ?? '').trim();
      if (key) {
        const v = args[1] === null || args[1] === undefined ? '' : String(args[1]);
        ctx.globalVars[key] = v;
      }
      return 0;
    });

    registerFn('getState', (state) => {
      const args = readLuaArgs(state, triggerId, 1);
      const key = String(args[0] ?? '').trim();
      const raw = key ? ctx.vars[key] : undefined;
      pushJsValueToLua(state, decodeStateValue(raw));
      return 1;
    });

    registerFn('setState', (state) => {
      const args = readLuaArgs(state, triggerId, 2);
      const key = String(args[0] ?? '').trim();
      if (key) {
        ctx.vars[key] = encodeStateValue(args[1]);
      }
      return 0;
    });

    registerFn('getChat', (state) => {
      const args = readLuaArgs(state, triggerId, 1);
      const idx = resolveChatIndex(ctx.messages.length, Number(args[0] ?? -1));
      const msg = ctx.messages[idx];
      if (!msg) {
        lua.lua_pushnil(state);
        return 1;
      }
      pushJsValueToLua(state, {
        role: msg.role === 'user' ? 'user' : msg.role === 'system' ? 'system' : 'char',
        data: msg.content,
        time: msg.timestamp ?? 0,
      });
      return 1;
    });

    registerFn('getFullChat', (state) => {
      const list = ctx.messages.map((m) => ({
        role: m.role === 'user' ? 'user' : m.role === 'system' ? 'system' : 'char',
        data: m.content,
        time: m.timestamp ?? 0,
      }));
      pushJsValueToLua(state, list);
      return 1;
    });

    registerFn('setChat', (state) => {
      const args = readLuaArgs(state, triggerId, 2);
      const idx = resolveChatIndex(ctx.messages.length, Number(args[0] ?? -1));
      if (idx >= 0 && idx < ctx.messages.length) {
        const incoming = args[1];
        const prev = ctx.messages[idx];
        if (incoming && typeof incoming === 'object' && !Array.isArray(incoming)) {
          const rec = incoming as Record<string, unknown>;
          const nextRoleRaw = typeof rec.role === 'string' ? rec.role.toLowerCase() : '';
          const nextRole: RisuTriggerChatMessage['role'] =
            nextRoleRaw === 'user'
              ? 'user'
              : nextRoleRaw === 'system'
                ? 'system'
                : nextRoleRaw === 'char' || nextRoleRaw === 'assistant'
                  ? 'assistant'
                  : prev.role;
          ctx.messages[idx] = {
            ...prev,
            role: nextRole,
            content: typeof rec.data === 'string' ? rec.data : prev.content,
            updatedAt: Date.now(),
          };
        } else {
          ctx.messages[idx] = {
            ...prev,
            content: String(incoming ?? ''),
            updatedAt: Date.now(),
          };
        }
        ctx.messagesMutated = true;
      }
      return 0;
    });

    registerFn('getChatLength', (state) => {
      lua.lua_pushinteger(state, ctx.messages.length);
      return 1;
    });

    registerFn('getChatLastIndex', (state) => {
      lua.lua_pushinteger(state, Math.max(0, ctx.messages.length - 1));
      return 1;
    });

    registerFn('addChat', (state) => {
      const args = readLuaArgs(state, triggerId, 2);
      const roleRaw = String(args[0] ?? 'char').trim().toLowerCase();
      const content = String(args[1] ?? '');
      const role: RisuTriggerChatMessage['role'] =
        roleRaw === 'user' ? 'user' : roleRaw === 'system' ? 'system' : 'assistant';
      const nowMs = Date.now();
      ctx.messages.push({
        id: `msg-${nowMs}-trig-${ctx.messages.length}`,
        role,
        content,
        createdAt: new Date(nowMs).toLocaleTimeString('ko-KR', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        timestamp: nowMs,
        updatedAt: nowMs,
      });
      ctx.messagesMutated = true;
      return 0;
    });

    registerFn('removeChat', (state) => {
      const args = readLuaArgs(state, triggerId, 1);
      const idx = resolveChatIndex(ctx.messages.length, Number(args[0] ?? -1));
      if (idx >= 0 && idx < ctx.messages.length) {
        ctx.messages.splice(idx, 1);
        ctx.messagesMutated = true;
      }
      return 0;
    });

    registerFn('alertNormal', (state) => {
      const args = readLuaArgs(state, triggerId, 1);
      const msg = String(args[0] ?? '').trim();
      if (msg) ctx.alerts.push({ type: 'normal', message: msg });
      return 0;
    });

    registerFn('alertError', (state) => {
      const args = readLuaArgs(state, triggerId, 1);
      const msg = String(args[0] ?? '').trim();
      if (msg) ctx.alerts.push({ type: 'error', message: msg });
      return 0;
    });

    registerFn('cbs', (state) => {
      const args = readLuaArgs(state, triggerId, 1);
      const evaluated = evalTriggerCbs(String(args[0] ?? ''), ctx);
      lua.lua_pushstring(state, to_luastring(evaluated));
      return 1;
    });

    registerFn('getName', (state) => {
      lua.lua_pushstring(state, to_luastring(ctx.charName));
      return 1;
    });

    registerFn('stopChat', () => {
      ctx.stopped = true;
      ctx.stopPromptSending = true;
      return 0;
    });

    // Compile & execute chunk top-level
    const loadStatus = lauxlib.luaL_loadstring(L, to_luastring(code));
    if (loadStatus !== lua.LUA_OK) {
      const errMsg = lua.lua_tojsstring(L, -1) || 'Lua 문법 오류';
      return { ok: false, error: errMsg, calledHook: false };
    }
    const execStatus = lua.lua_pcall(L, 0, 0, 0);
    if (execStatus !== lua.LUA_OK) {
      const errMsg = lua.lua_tojsstring(L, -1) || 'Lua 실행 오류';
      return { ok: false, error: errMsg, calledHook: false };
    }

    // Dispatch lifecycle callback matching trigger mode
    const lifecycleName =
      mode === 'start'
        ? 'onStart'
        : mode === 'input'
          ? 'onInput'
          : mode === 'output'
            ? 'onOutput'
            : mode === 'manual'
              ? 'onButtonClick'
              : mode === 'display'
                ? 'onDisplay'
                : 'onRequest';

    let fnNameToCall: string | null = null;
    lua.lua_getglobal(L, to_luastring(lifecycleName));
    if (lua.lua_type(L, -1) === lua.LUA_TFUNCTION) {
      fnNameToCall = lifecycleName;
    } else {
      lua.lua_pop(L, 1);
      if (mode === 'manual' && buttonCode && /^[A-Za-z_][A-Za-z0-9_]*$/.test(buttonCode)) {
        lua.lua_getglobal(L, to_luastring(buttonCode));
        if (lua.lua_type(L, -1) === lua.LUA_TFUNCTION) {
          fnNameToCall = buttonCode;
        } else {
          lua.lua_pop(L, 1);
        }
      }
    }

    if (fnNameToCall) {
      lua.lua_pushstring(L, to_luastring(triggerId));
      let argc = 1;
      if (mode === 'manual' && buttonCode !== undefined) {
        lua.lua_pushstring(L, to_luastring(buttonCode));
        argc = 2;
      }
      const callStatus = lua.lua_pcall(L, argc, 0, 0);
      if (callStatus !== lua.LUA_OK) {
        const errMsg = lua.lua_tojsstring(L, -1) || `Lua ${fnNameToCall} 실행 오류`;
        return { ok: false, error: errMsg, calledHook: true };
      }
      return { ok: true, calledHook: true };
    }

    return { ok: true, calledHook: false };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      calledHook: false,
    };
  } finally {
    try {
      lua.lua_sethook(L, null, 0, 0);
      lua.lua_close(L);
    } catch {
      // Ignore cleanup failure
    }
  }
}

// ───────────────────── Declarative v1 & v2 Trigger Executor ─────────────────────

function readEffectValue(
  effect: RisuTriggerEffect,
  valKey: string,
  typeKey: string,
  localVars: Record<string, string>,
  ctx: MutableRunContext
): string {
  const raw = String(effect[valKey] ?? '');
  const valType = String(effect[typeKey] ?? 'value').toLowerCase();
  if (valType === 'var') {
    const varName = evalTriggerCbs(raw, ctx).trim();
    return localVars[varName] ?? ctx.vars[varName] ?? ctx.globalVars[varName] ?? '';
  }
  return evalTriggerCbs(raw, ctx);
}

function findNextIndexAtOrBelowIndent(effects: RisuTriggerEffect[], fromIdx: number, baseIndent: number): number {
  let j = fromIdx + 1;
  while (j < effects.length) {
    const ind = Number(effects[j]?.indent ?? 0);
    if (ind <= baseIndent) break;
    j += 1;
  }
  return j;
}

function runDeclarativeEffects(
  effects: RisuTriggerEffect[],
  mode: RisuTriggerMode,
  ctx: MutableRunContext,
  buttonCode: string | undefined,
  recursionDepth: number,
  localVars: Record<string, string> = {}
): void {
  let i = 0;
  while (i < effects.length) {
    if (ctx.stopped) return;
    const eff = effects[i];
    if (!eff || typeof eff !== 'object') {
      i += 1;
      continue;
    }
    const type = String(eff.type || '').trim();
    const indent = Number(eff.indent ?? 0);

    // Lua script block inside trigger
    if (type === 'triggerlua' || type === 'triggercode') {
      const code = String(eff.code ?? eff.value ?? '');
      const res = executeSandboxedRisuLua(code, mode, ctx, buttonCode);
      if (!res.ok && res.error) {
        ctx.errors.push(res.error);
      }
      i += 1;
      continue;
    }

    // v2 Header / Comment / No-op
    if (type === 'v2Header' || type === 'v2Comment' || type === 'v2UpdateGUI' || type === 'v2Wait') {
      i += 1;
      continue;
    }

    if (type === 'v2ConsoleLog') {
      const msg = readEffectValue(eff, 'source', 'sourceType', localVars, ctx) || evalTriggerCbs(String(eff.value ?? ''), ctx);
      ctx.logs.push(msg);
      i += 1;
      continue;
    }

    // v1 & v2 variable mutations
    if (type === 'setvar' || type === 'v2SetVar') {
      const varName = evalTriggerCbs(String(eff.var ?? ''), ctx).trim();
      const val =
        type === 'v2SetVar'
          ? readEffectValue(eff, 'value', 'valueType', localVars, ctx)
          : evalTriggerCbs(String(eff.value ?? ''), ctx);
      const op = String(eff.operator || '=');
      if (varName) {
        if (Object.prototype.hasOwnProperty.call(localVars, varName)) {
          applyVarMutation(localVars, varName, op, val);
        } else {
          applyVarMutation(ctx.vars, varName, op, val);
        }
      }
      i += 1;
      continue;
    }

    if (type === 'v2DeclareLocalVar') {
      const varName = evalTriggerCbs(String(eff.var ?? ''), ctx).trim();
      const val = readEffectValue(eff, 'value', 'valueType', localVars, ctx);
      if (varName) localVars[varName] = val;
      i += 1;
      continue;
    }

    if (type === 'v2Calculate') {
      const expr = evalTriggerCbs(String(eff.expression ?? eff.value ?? ''), ctx);
      const evaluated = evalTriggerCbs(`{{? ${expr}}}`, ctx);
      const outVar = String(eff.outputVar ?? eff.var ?? '').trim();
      if (outVar) ctx.vars[outVar] = evaluated;
      i += 1;
      continue;
    }

    // v2 Conditional blocks (`v2If`, `v2IfAdvanced`, `v2IfVar`)
    if (type === 'v2If' || type === 'v2IfAdvanced' || type === 'v2IfVar') {
      const left =
        type === 'v2IfVar'
          ? (localVars[String(eff.var ?? '').trim()] ?? ctx.vars[String(eff.var ?? '').trim()] ?? '')
          : readEffectValue(eff, 'source', 'sourceType', localVars, ctx);
      const right =
        type === 'v2IfVar'
          ? readEffectValue(eff, 'value', 'valueType', localVars, ctx)
          : readEffectValue(eff, 'target', 'targetType', localVars, ctx);
      const op = String(eff.condition ?? eff.operator ?? '=');
      let ok = compareValues(left, op, right);
      if (eff.negate === true) ok = !ok;
      if (!ok) {
        i = findNextIndexAtOrBelowIndent(effects, i, indent);
        continue;
      }
      i += 1;
      continue;
    }

    // v2 Loop blocks (`v2LoopNTimes`, `v2Loop`)
    if (type === 'v2LoopNTimes' || type === 'v2Loop') {
      const blockEnd = findNextIndexAtOrBelowIndent(effects, i, indent);
      const body = effects.slice(i + 1, blockEnd);
      const countRaw =
        type === 'v2LoopNTimes'
          ? Number(readEffectValue(eff, 'value', 'valueType', localVars, ctx))
          : MAX_DECLARATIVE_LOOP_ITERATIONS;
      const maxIter = Math.max(
        0,
        Math.min(MAX_DECLARATIVE_LOOP_ITERATIONS, Number.isFinite(countRaw) ? Math.floor(countRaw) : 1)
      );
      for (let iter = 0; iter < maxIter; iter += 1) {
        let broke = false;
        const innerBody = body.filter((step) => {
          if (step.type === 'v2BreakLoop') {
            broke = true;
            return false;
          }
          return true;
        });
        runDeclarativeEffects(innerBody, mode, ctx, buttonCode, recursionDepth, localVars);
        if (ctx.stopped || broke) break;
      }
      i = blockEnd;
      continue;
    }

    // Chat inspection & mutation (v1 + v2)
    if (type === 'modifychat' || type === 'v2ModifyChat' || type === 'v2UpdateChatAt') {
      const rawIdx =
        type === 'modifychat'
          ? Number(evalTriggerCbs(String(eff.index ?? -1), ctx))
          : Number(readEffectValue(eff, 'index', 'indexType', localVars, ctx) || '-1');
      const idx = resolveChatIndex(ctx.messages.length, rawIdx);
      const nextText =
        type === 'modifychat'
          ? evalTriggerCbs(String(eff.value ?? ''), ctx)
          : readEffectValue(eff, 'value', 'valueType', localVars, ctx);
      if (idx >= 0 && idx < ctx.messages.length) {
        ctx.messages[idx] = {
          ...ctx.messages[idx],
          content: nextText,
          updatedAt: Date.now(),
        };
        ctx.messagesMutated = true;
      }
      i += 1;
      continue;
    }

    if (type === 'impersonate' || type === 'v2Impersonate') {
      const roleRaw = String(eff.role || 'char').toLowerCase();
      const role: RisuTriggerChatMessage['role'] =
        roleRaw === 'user' ? 'user' : roleRaw === 'system' ? 'system' : 'assistant';
      const content =
        type === 'impersonate'
          ? evalTriggerCbs(String(eff.value ?? ''), ctx)
          : readEffectValue(eff, 'value', 'valueType', localVars, ctx);
      const nowMs = Date.now();
      ctx.messages.push({
        id: `msg-${nowMs}-imp-${ctx.messages.length}`,
        role,
        content,
        createdAt: new Date(nowMs).toLocaleTimeString('ko-KR', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        timestamp: nowMs,
        updatedAt: nowMs,
      });
      ctx.messagesMutated = true;
      i += 1;
      continue;
    }

    if (type === 'cutchat' || type === 'v2CutChat') {
      const start = Math.max(0, Number(evalTriggerCbs(String(eff.start ?? '0'), ctx)) || 0);
      const endRaw = Number(evalTriggerCbs(String(eff.end ?? ctx.messages.length), ctx));
      const end = Number.isFinite(endRaw) ? Math.min(ctx.messages.length, endRaw) : ctx.messages.length;
      if (end > start) {
        ctx.messages.splice(start, end - start);
        ctx.messagesMutated = true;
      }
      i += 1;
      continue;
    }

    if (type === 'v2GetLastMessage' || type === 'v2GetLastUserMessage' || type === 'v2GetLastCharMessage' || type === 'v2GetFirstMessage' || type === 'v2GetMessageAtIndex' || type === 'v2GetMessageCount') {
      const outVar = String(eff.outputVar ?? eff.var ?? '').trim();
      if (outVar) {
        if (type === 'v2GetMessageCount') {
          ctx.vars[outVar] = String(ctx.messages.length);
        } else if (type === 'v2GetFirstMessage') {
          ctx.vars[outVar] = ctx.messages[0]?.content ?? '';
        } else if (type === 'v2GetLastUserMessage') {
          ctx.vars[outVar] = [...ctx.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
        } else if (type === 'v2GetLastCharMessage') {
          ctx.vars[outVar] = [...ctx.messages].reverse().find((m) => m.role === 'assistant')?.content ?? '';
        } else if (type === 'v2GetMessageAtIndex') {
          const idx = resolveChatIndex(ctx.messages.length, Number(readEffectValue(eff, 'index', 'indexType', localVars, ctx)));
          ctx.vars[outVar] = ctx.messages[idx]?.content ?? '';
        } else {
          ctx.vars[outVar] = ctx.messages[ctx.messages.length - 1]?.content ?? '';
        }
      }
      i += 1;
      continue;
    }

    // String & Regex v1/v2 operations
    if (type === 'extractRegex' || type === 'v2ExtractRegex') {
      const inputStr =
        type === 'extractRegex'
          ? evalTriggerCbs(String(eff.value ?? ''), ctx)
          : readEffectValue(eff, 'value', 'valueType', localVars, ctx);
      const pattern = String(eff.regex ?? '');
      const flags = String(eff.flags ?? '');
      const outVar = String(eff.outputVar ?? eff.result ?? eff.var ?? '').trim();
      if (pattern && outVar) {
        try {
          const m = new RegExp(pattern, flags).exec(inputStr);
          ctx.vars[outVar] = m ? (m[1] ?? m[0] ?? '') : '';
        } catch {
          ctx.vars[outVar] = '';
        }
      }
      i += 1;
      continue;
    }

    if (type === 'v2ConcatString') {
      const a = readEffectValue(eff, 'source1', 'source1Type', localVars, ctx);
      const b = readEffectValue(eff, 'source2', 'source2Type', localVars, ctx);
      const outVar = String(eff.outputVar ?? '').trim();
      if (outVar) ctx.vars[outVar] = `${a}${b}`;
      i += 1;
      continue;
    }

    if (type === 'v2ReplaceString') {
      const src = readEffectValue(eff, 'source', 'sourceType', localVars, ctx);
      const from = readEffectValue(eff, 'regex', 'regexType', localVars, ctx);
      const to = readEffectValue(eff, 'replacement', 'replacementType', localVars, ctx);
      const outVar = String(eff.outputVar ?? '').trim();
      if (outVar) ctx.vars[outVar] = from ? src.split(from).join(to) : src;
      i += 1;
      continue;
    }

    if (type === 'v2ToLowerCase' || type === 'v2ToUpperCase') {
      const src = readEffectValue(eff, 'source', 'sourceType', localVars, ctx);
      const outVar = String(eff.outputVar ?? '').trim();
      if (outVar) ctx.vars[outVar] = type === 'v2ToLowerCase' ? src.toLowerCase() : src.toUpperCase();
      i += 1;
      continue;
    }

    if (type === 'v2Random') {
      const min = Number(readEffectValue(eff, 'min', 'minType', localVars, ctx)) || 0;
      const max = Number(readEffectValue(eff, 'max', 'maxType', localVars, ctx)) || 100;
      const outVar = String(eff.outputVar ?? '').trim();
      if (outVar) {
        const lo = Math.min(min, max);
        const hi = Math.max(min, max);
        ctx.vars[outVar] = String(Math.floor(Math.random() * (hi - lo + 1)) + lo);
      }
      i += 1;
      continue;
    }

    // System Prompt injection
    if (type === 'systemprompt' || type === 'v2SystemPrompt') {
      const text =
        type === 'systemprompt'
          ? evalTriggerCbs(String(eff.value ?? ''), ctx)
          : readEffectValue(eff, 'value', 'valueType', localVars, ctx);
      if (text.trim()) ctx.systemPrompts.push(text.trim());
      i += 1;
      continue;
    }

    // Alerts
    if (type === 'showAlert' || type === 'v2ShowAlert') {
      const msg =
        type === 'showAlert'
          ? evalTriggerCbs(String(eff.value ?? ''), ctx)
          : readEffectValue(eff, 'content', 'contentType', localVars, ctx) ||
            readEffectValue(eff, 'value', 'valueType', localVars, ctx);
      if (msg.trim()) {
        ctx.alerts.push({
          type: String(eff.alertType || 'normal').toLowerCase() === 'error' ? 'error' : 'normal',
          message: msg.trim(),
        });
      }
      i += 1;
      continue;
    }

    // Nested trigger call
    if ((type === 'runtrigger' || type === 'v2RunTrigger') && recursionDepth < MAX_TRIGGER_RECURSION) {
      const targetName = evalTriggerCbs(String(eff.trigger ?? eff.value ?? ''), ctx).trim();
      if (targetName) {
        const found = ctx.triggers.find((t) => t.comment.trim() === targetName);
        if (found && evaluateConditions(found.conditions, ctx)) {
          ctx.executedCount += 1;
          runDeclarativeEffects(found.effect, mode, ctx, buttonCode, recursionDepth + 1);
        }
      }
      i += 1;
      continue;
    }

    // Stop triggers
    if (type === 'stop' || type === 'v2StopTrigger') {
      ctx.stopped = true;
      return;
    }

    if (type === 'v2StopPromptSending') {
      ctx.stopPromptSending = true;
      ctx.stopped = true;
      return;
    }

    i += 1;
  }
}

function triggerContainsLua(trigger: RisuTriggerScript): boolean {
  return Array.isArray(trigger.effect) && trigger.effect.some((e) => e.type === 'triggerlua' || e.type === 'triggercode');
}

/**
 * Executes all matching RisuAI declarative (v1/v2) and isolated Lua triggers for a given lifecycle mode.
 */
export function runRisuTriggers(opts: RisuTriggerRunOptions): RisuTriggerRunResult {
  const vars: Record<string, string> = { ...(opts.vars || {}) };
  const initialVars: Record<string, string> = { ...vars };
  const globalVars: Record<string, string> = { ...(opts.globalVars || {}) };
  const initialGlobalVars: Record<string, string> = { ...globalVars };
  const messages: RisuTriggerChatMessage[] = (opts.messages || []).map((m) => ({ ...m }));

  const ctx: MutableRunContext = {
    vars,
    initialVars,
    globalVars,
    initialGlobalVars,
    messages,
    messagesMutated: false,
    alerts: [],
    systemPrompts: [],
    stopped: false,
    stopPromptSending: false,
    executedCount: 0,
    errors: [],
    logs: [],
    charName: opts.charName || opts.card?.nickname || opts.card?.name || '캐릭터',
    userName: opts.userName || '사용자',
    card: opts.card,
    assets: opts.assets || opts.card?.assets || [],
    activeModuleNames: opts.activeModuleNames,
    personaDesc: opts.personaDesc,
    authorNote: opts.authorNote,
    triggers: opts.triggers || [],
    luaTimeoutMs: opts.luaTimeoutMs ?? DEFAULT_LUA_TIMEOUT_MS,
    luaMaxSteps: opts.luaMaxSteps ?? DEFAULT_LUA_MAX_STEPS,
  };

  for (const trig of ctx.triggers) {
    if (ctx.stopped) break;
    if (!trig || !Array.isArray(trig.effect) || trig.effect.length === 0) continue;

    const isLua = triggerContainsLua(trig);
    // In RisuAI, Lua triggers often have type='start' (or 'manual') while defining onStart/onInput/onOutput/onButtonClick in one script!
    const matchesMode =
      trig.type === opts.mode ||
      (isLua && (trig.type === 'start' || trig.type === 'manual'));

    if (!matchesMode) continue;

    if (opts.mode === 'manual' && !isLua && opts.buttonCode) {
      const codeTrim = opts.buttonCode.trim();
      const commentTrim = (trig.comment || '').trim();
      if (commentTrim && codeTrim && commentTrim !== codeTrim && trig.id !== codeTrim) {
        continue;
      }
    }

    if (!evaluateConditions(trig.conditions, ctx)) continue;

    ctx.executedCount += 1;
    runDeclarativeEffects(trig.effect, opts.mode, ctx, opts.buttonCode, 0);
  }

  const mutatedVars: Record<string, string> = {};
  for (const [k, v] of Object.entries(ctx.vars)) {
    if (!k.startsWith('toggle_') && ctx.initialVars[k] !== v) {
      mutatedVars[k] = v;
    }
  }
  const mutatedGlobalVars: Record<string, string> = {};
  for (const [k, v] of Object.entries(ctx.globalVars)) {
    if (ctx.initialGlobalVars[k] !== v) {
      mutatedGlobalVars[k] = v;
    }
  }

  return {
    vars: ctx.vars,
    mutatedVars,
    globalVars: ctx.globalVars,
    mutatedGlobalVars,
    messages: ctx.messages,
    messagesMutated: ctx.messagesMutated,
    alerts: ctx.alerts,
    systemPrompts: ctx.systemPrompts,
    stopped: ctx.stopped,
    stopPromptSending: ctx.stopPromptSending,
    executedCount: ctx.executedCount,
    errors: ctx.errors,
    logs: ctx.logs,
  };
}
