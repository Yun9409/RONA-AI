declare module 'fengari' {
  export type LuaState = unknown;
  export type LuaString = Uint8Array;
  export type LuaHookFn = (L: LuaState, ar: unknown) => void;
  export type LuaJsFn = (L: LuaState) => number;

  export const lua: {
    LUA_OK: number;
    LUA_TNIL: number;
    LUA_TBOOLEAN: number;
    LUA_TNUMBER: number;
    LUA_TSTRING: number;
    LUA_TTABLE: number;
    LUA_TFUNCTION: number;
    LUA_MASKCOUNT: number;
    LUA_MULTRET: number;
    lua_type(L: LuaState, idx: number): number;
    lua_gettop(L: LuaState): number;
    lua_settop(L: LuaState, idx: number): void;
    lua_pop(L: LuaState, n: number): void;
    lua_pushnil(L: LuaState): void;
    lua_pushboolean(L: LuaState, b: boolean | number): void;
    lua_pushnumber(L: LuaState, n: number): void;
    lua_pushinteger(L: LuaState, n: number): void;
    lua_pushstring(L: LuaState, s: LuaString): void;
    lua_pushjsfunction(L: LuaState, fn: LuaJsFn): void;
    lua_newtable(L: LuaState): void;
    lua_settable(L: LuaState, idx: number): void;
    lua_rawseti(L: LuaState, idx: number, n: number): void;
    lua_setfield(L: LuaState, idx: number, k: LuaString): void;
    lua_getfield(L: LuaState, idx: number, k: LuaString): number;
    lua_getglobal(L: LuaState, name: LuaString): number;
    lua_setglobal(L: LuaState, name: LuaString): void;
    lua_toboolean(L: LuaState, idx: number): boolean;
    lua_tonumber(L: LuaState, idx: number): number;
    lua_tointeger(L: LuaState, idx: number): number;
    lua_tojsstring(L: LuaState, idx: number): string | null;
    lua_next(L: LuaState, idx: number): number;
    lua_isinteger(L: LuaState, idx: number): boolean;
    lua_pcall(L: LuaState, nargs: number, nresults: number, msgh: number): number;
    lua_sethook(L: LuaState, f: LuaHookFn | null, mask: number, count: number): void;
    lua_close(L: LuaState): void;
  };

  export const lauxlib: {
    luaL_newstate(): LuaState;
    luaL_requiref(L: LuaState, modname: LuaString, openf: LuaJsFn, glb: number): void;
    luaL_loadstring(L: LuaState, s: LuaString): number;
    luaL_error(L: LuaState, fmt: LuaString, ...args: unknown[]): never;
  };

  export const lualib: {
    luaopen_base: LuaJsFn;
    luaopen_string: LuaJsFn;
    luaopen_table: LuaJsFn;
    luaopen_math: LuaJsFn;
    luaopen_utf8: LuaJsFn;
  };

  export function to_luastring(str: string): LuaString;
  export function to_jsstring(str: LuaString): string;
}
