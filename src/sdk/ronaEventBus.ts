import type { RonaServiceDescriptor } from './ronaSdkTypes';

export interface RonaBusEnvelope {
  topic: string;
  senderId: string;
  payload: unknown;
}

type BusSubscriber = {
  subscriberId: string;
  topic: string;
  listener: (event: RonaBusEnvelope) => void;
};

type IpcDeliverFn = (req: {
  callId: string;
  senderId: string;
  mode: 'ipc' | 'provider';
  target: string;
  params: unknown;
}) => void;

type RegisteredProviderRecord = {
  descriptor: RonaServiceDescriptor;
  extensionId: string;
};

const busSubscribers = new Map<string, BusSubscriber>();
const ipcEndpoints = new Map<string, IpcDeliverFn>();
const pendingIpcReplies = new Map<
  string,
  {
    resolve: (val: unknown) => void;
    reject: (err: Error) => void;
    timer: number;
  }
>();
const serviceRegistry = new Map<string, RegisteredProviderRecord>();
const pendingLaunchPayloads = new Map<string, unknown>();

let ipcSeq = 0;

export function normalizeExtensionRuntimeId(rawId: string): string {
  const clean = String(rawId || '').trim().toLowerCase();
  if (!clean) return '';
  return clean.startsWith('pack-rona-') ? clean.slice('pack-rona-'.length) : clean;
}

export function subscribeBus(
  subscriberId: string,
  topic: string,
  listener: (event: RonaBusEnvelope) => void
): () => void {
  const key = `${subscriberId}::${topic}::${++ipcSeq}`;
  busSubscribers.set(key, { subscriberId, topic, listener });
  return () => {
    busSubscribers.delete(key);
  };
}

export function emitBus(senderId: string, topic: string, payload?: unknown): void {
  const env: RonaBusEnvelope = { topic, senderId, payload: payload ?? null };
  for (const sub of busSubscribers.values()) {
    if (sub.topic === topic || sub.topic === '*') {
      try {
        sub.listener(env);
      } catch {
        // Isolate subscriber errors
      }
    }
  }
}

export function registerIpcEndpoint(extensionId: string, deliverFn: IpcDeliverFn): () => void {
  const key = normalizeExtensionRuntimeId(extensionId) || extensionId;
  ipcEndpoints.set(key, deliverFn);
  return () => {
    if (ipcEndpoints.get(key) === deliverFn) {
      ipcEndpoints.delete(key);
    }
  };
}

export function resolvePendingIpcReply(
  callId: string,
  ok: boolean,
  result?: unknown,
  error?: string
): void {
  const pending = pendingIpcReplies.get(callId);
  if (!pending) return;
  pendingIpcReplies.delete(callId);
  window.clearTimeout(pending.timer);
  if (ok) {
    pending.resolve(result);
  } else {
    pending.reject(new Error(error || 'IPC call failed'));
  }
}

export function callIpc(
  senderId: string,
  targetExtensionId: string,
  method: string,
  params?: unknown,
  timeoutMs = 15000
): Promise<unknown> {
  const key = normalizeExtensionRuntimeId(targetExtensionId) || targetExtensionId;
  const deliver = ipcEndpoints.get(key) ?? ipcEndpoints.get(targetExtensionId);
  if (!deliver) {
    return Promise.reject(
      new Error(`Target extension "${targetExtensionId}" is not active in RONA runtime.`)
    );
  }
  const callId = `ipc-${Date.now()}-${++ipcSeq}`;
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      if (pendingIpcReplies.delete(callId)) {
        reject(new Error(`IPC call timeout (${targetExtensionId}.${method})`));
      }
    }, Math.max(500, timeoutMs));
    pendingIpcReplies.set(callId, { resolve, reject, timer });
    try {
      deliver({
        callId,
        senderId,
        mode: 'ipc',
        target: method,
        params: params ?? null,
      });
    } catch (err) {
      pendingIpcReplies.delete(callId);
      window.clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export function registerServiceProvider(
  extensionId: string,
  service: Omit<RonaServiceDescriptor, 'extensionId'>
): RonaServiceDescriptor {
  const key = normalizeExtensionRuntimeId(extensionId) || extensionId;
  const descriptor: RonaServiceDescriptor = {
    ...service,
    extensionId: key,
  };
  serviceRegistry.set(service.id, { descriptor, extensionId: key });
  return descriptor;
}

export function unregisterServiceProvider(extensionId: string, providerId: string): void {
  const key = normalizeExtensionRuntimeId(extensionId) || extensionId;
  const existing = serviceRegistry.get(providerId);
  if (existing && (existing.extensionId === key || existing.extensionId === extensionId)) {
    serviceRegistry.delete(providerId);
  }
}

export function listServiceProviders(capability?: string): RonaServiceDescriptor[] {
  const out: RonaServiceDescriptor[] = [];
  for (const rec of serviceRegistry.values()) {
    if (!capability || rec.descriptor.capability === capability) {
      out.push(rec.descriptor);
    }
  }
  return out;
}

export function invokeServiceProvider(
  senderId: string,
  providerId: string,
  params?: unknown,
  timeoutMs = 15000
): Promise<unknown> {
  const rec = serviceRegistry.get(providerId);
  if (!rec) {
    return Promise.reject(new Error(`Service provider "${providerId}" is not registered.`));
  }
  const ownerKey = normalizeExtensionRuntimeId(rec.extensionId) || rec.extensionId;
  const deliver = ipcEndpoints.get(ownerKey) ?? ipcEndpoints.get(rec.extensionId);
  if (!deliver) {
    return Promise.reject(
      new Error(`Provider owner "${rec.extensionId}" is not currently mounted.`)
    );
  }
  const callId = `prov-${Date.now()}-${++ipcSeq}`;
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      if (pendingIpcReplies.delete(callId)) {
        reject(new Error(`Provider call timeout (${providerId})`));
      }
    }, Math.max(500, timeoutMs));
    pendingIpcReplies.set(callId, { resolve, reject, timer });
    try {
      deliver({
        callId,
        senderId,
        mode: 'provider',
        target: providerId,
        params: params ?? null,
      });
    } catch (err) {
      pendingIpcReplies.delete(callId);
      window.clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export function unregisterExtensionEndpoints(extensionId: string): void {
  const key = normalizeExtensionRuntimeId(extensionId) || extensionId;
  ipcEndpoints.delete(key);
  ipcEndpoints.delete(extensionId);
  for (const [subKey, sub] of busSubscribers.entries()) {
    if (sub.subscriberId === extensionId || normalizeExtensionRuntimeId(sub.subscriberId) === key) {
      busSubscribers.delete(subKey);
    }
  }
  for (const [pid, rec] of serviceRegistry.entries()) {
    if (rec.extensionId === key || rec.extensionId === extensionId) {
      serviceRegistry.delete(pid);
    }
  }
}

export function setPendingMiniAppLaunchPayload(extensionId: string, payload: unknown): void {
  const key = normalizeExtensionRuntimeId(extensionId) || extensionId;
  if (payload === undefined) {
    pendingLaunchPayloads.delete(key);
    pendingLaunchPayloads.delete(extensionId);
  } else {
    pendingLaunchPayloads.set(key, payload);
  }
}

export function consumePendingMiniAppLaunchPayload(extensionId: string): unknown {
  const key = normalizeExtensionRuntimeId(extensionId) || extensionId;
  if (pendingLaunchPayloads.has(key)) {
    const val = pendingLaunchPayloads.get(key);
    pendingLaunchPayloads.delete(key);
    pendingLaunchPayloads.delete(extensionId);
    return val;
  }
  if (!pendingLaunchPayloads.has(extensionId)) return undefined;
  const val = pendingLaunchPayloads.get(extensionId);
  pendingLaunchPayloads.delete(extensionId);
  return val;
}
