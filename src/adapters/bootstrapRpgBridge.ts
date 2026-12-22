import { isMmprojModelFile, resolveMmprojPathForModel } from '@rona/core-ai';
import { configureRpgMakerBridgeAdapters } from '@rona/engine-rpgmaker-bridge';
import {
  runWithLocalLlmLifecycle,
  sendLocalLlmChat,
  sendVisionLlmPrompt,
} from '../utils/pcServerRouting';
import { isNativeAndroidApp, KoraOnDevice } from '../utils/nativeBridge';
import {
  idbGetValue,
  PERSIST_KEYS,
  schedulePersistedWrite,
} from '../utils/studioPersistenceIdb';

let rpgBridgeInitialized = false;

export function ensureRpgBridgeBootstrapped(): void {
  if (rpgBridgeInitialized) return;
  rpgBridgeInitialized = true;
  configureRpgMakerBridgeAdapters({
    idbGetValue,
    schedulePersistedWrite,
    persistKeys: {
      RPGMAKER_LIBRARY: PERSIST_KEYS.RPGMAKER_LIBRARY,
      RPGMAKER_PREFS: PERSIST_KEYS.RPGMAKER_PREFS,
      RPGMAKER_TR_CACHE: PERSIST_KEYS.RPGMAKER_TR_CACHE,
      LOCALE_EMULATOR: PERSIST_KEYS.LOCALE_EMULATOR,
    },
    isNativeAndroidApp,
    saveLocaleConfigNative: async (configJson: string) => {
      await KoraOnDevice.saveLocaleConfig({ configJson });
    },
    sendLocalLlmChat,
    sendVisionLlmPrompt,
    isMmprojModelFile,
    resolveMmprojPathForModel,
    runWithLocalLlmLifecycle,
  });
}

ensureRpgBridgeBootstrapped();
