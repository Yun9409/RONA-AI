export interface HwAccelModuleState {
  installed: boolean;
  enabled: boolean;
  version: string;
  installedAt?: string;
}

export const HW_ACCEL_MODULE_ID = 'rona-mod-hw-accel';
export const HW_ACCEL_MODULE_VERSION = '1.0.0';
const STORAGE_KEY = 'rona_hw_accel_module_v1';

const DEFAULT_STATE: HwAccelModuleState = {
  installed: false,
  enabled: false,
  version: HW_ACCEL_MODULE_VERSION,
};

type Listener = (state: HwAccelModuleState) => void;
const listeners = new Set<Listener>();

function emit(next: HwAccelModuleState): void {
  for (const fn of listeners) {
    try {
      fn(next);
    } catch {
      // ignore listener error
    }
  }
}

export function getHwAccelModuleState(): HwAccelModuleState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw) as Partial<HwAccelModuleState>;
    const installed = Boolean(parsed.installed);
    return {
      installed,
      enabled: installed && parsed.enabled !== false,
      version: typeof parsed.version === 'string' && parsed.version ? parsed.version : HW_ACCEL_MODULE_VERSION,
      installedAt: typeof parsed.installedAt === 'string' ? parsed.installedAt : undefined,
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

function saveState(next: HwAccelModuleState): HwAccelModuleState {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  emit(next);
  return next;
}

export function isHwAccelModuleActive(): boolean {
  const s = getHwAccelModuleState();
  return s.installed && s.enabled;
}

export function installHwAccelModule(): HwAccelModuleState {
  return saveState({
    installed: true,
    enabled: true,
    version: HW_ACCEL_MODULE_VERSION,
    installedAt: new Date().toISOString(),
  });
}

export function setHwAccelModuleEnabled(enabled: boolean): HwAccelModuleState {
  const cur = getHwAccelModuleState();
  if (!cur.installed) return cur;
  return saveState({
    ...cur,
    enabled: Boolean(enabled),
  });
}

export function uninstallHwAccelModule(): HwAccelModuleState {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  const next: HwAccelModuleState = { ...DEFAULT_STATE };
  emit(next);
  return next;
}

export function subscribeHwAccelModule(listener: Listener): () => void {
  listeners.add(listener);
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === STORAGE_KEY || ev.key === null) {
      try {
        listener(getHwAccelModuleState());
      } catch {
        // ignore listener error
      }
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
    }
  };
}
