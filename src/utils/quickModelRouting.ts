import {
  DEFAULT_AUXILIARY_MODEL_ROUTING,
  DEFAULT_MLKIT_GENAI_SETTINGS,
} from '../data/defaults';
import type {
  AuxiliaryEngineChoice,
  EngineSettings,
  LocalModel,
} from '../types/studio';

export interface QuickPresetResult {
  patch: Partial<EngineSettings>;
  needsServerSetup: boolean;
}

export function buildPcAllInOneSettingsPatch(settings: EngineSettings): QuickPresetResult {
  if (!settings.pcServerBaseUrl?.trim()) {
    return { patch: {}, needsServerSetup: true };
  }
  const prevRouting = settings.auxiliaryModelRouting ?? DEFAULT_AUXILIARY_MODEL_ROUTING;
  const prevMlKit = settings.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
  return {
    needsServerSetup: false,
    patch: {
      pcServerEnabled: true,
      pcServerLlmActive: true,
      activeLlmRuntime: 'api',
      desktopLlmTarget: 'pc_cuda',
      desktopAuxTarget: 'same_as_main',
      mlKitGenAi: {
        ...prevMlKit,
        enabled: false,
      },
      auxiliaryModelRouting: {
        ...prevRouting,
        autoRamGuard: false,
        ltm: { engine: 'main' },
        scenePrompt: { engine: 'main' },
        utility: { engine: 'main' },
      },
      autonomousToolsEnabled: true,
      autonomousWebSearchEnabled: true,
    },
  };
}

export function buildPcHybridSettingsPatch(settings: EngineSettings): QuickPresetResult {
  if (!settings.pcServerBaseUrl?.trim()) {
    return { patch: {}, needsServerSetup: true };
  }
  const prevRouting = settings.auxiliaryModelRouting ?? DEFAULT_AUXILIARY_MODEL_ROUTING;
  const prevMlKit = settings.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
  return {
    needsServerSetup: false,
    patch: {
      pcServerEnabled: true,
      pcServerLlmActive: true,
      activeLlmRuntime: 'api',
      desktopLlmTarget: 'pc_cuda',
      desktopAuxTarget: 'mobile_node',
      mlKitGenAi: {
        ...prevMlKit,
        enabled: true,
      },
      auxiliaryModelRouting: {
        ...prevRouting,
        ltm: { engine: 'aicore' },
        utility: { engine: 'aicore' },
      },
    },
  };
}

export function isLiteRtLocalModel(model: Pick<LocalModel, 'format' | 'fileName'>): boolean {
  return (
    (model.format || '').toUpperCase() === 'LITERT' ||
    /\.(litertlm|task)$/i.test(model.fileName || '')
  );
}

export function buildMobileOnlySettingsPatch(
  settings: EngineSettings,
  models: ReadonlyArray<LocalModel>
): Partial<EngineSettings> {
  const localLlms = (models || []).filter(
    (m) =>
      m &&
      m.category === 'llm' &&
      Boolean(m.filePath?.trim()) &&
      !/mmproj/i.test(m.fileName || '')
  );
  const picked =
    localLlms.find((m) => m.id === settings.activeLocalModelId) ||
    localLlms[0] ||
    null;

  if (picked) {
    return {
      pcServerLlmActive: false,
      pcServerImageActive: false,
      activeLlmRuntime: isLiteRtLocalModel(picked) ? 'litert_native' : 'llama_native',
      activeLocalModelId: picked.id,
      imageBackend: 'sd',
    };
  }

  return {
    pcServerLlmActive: false,
    pcServerImageActive: false,
    activeLlmRuntime: 'aicore',
    imageBackend: 'sd',
  };
}

export function buildUnifiedAuxRoutingPatch(
  settings: EngineSettings,
  engine: AuxiliaryEngineChoice,
  localModelId?: string
): Partial<EngineSettings> {
  const prevRouting = settings.auxiliaryModelRouting ?? DEFAULT_AUXILIARY_MODEL_ROUTING;
  const prevMlKit = settings.mlKitGenAi ?? DEFAULT_MLKIT_GENAI_SETTINGS;
  const slot =
    engine === 'local_model' ? { engine, localModelId: localModelId || '' } : { engine };
  const desktopAuxTarget: EngineSettings['desktopAuxTarget'] =
    engine === 'main'
      ? 'same_as_main'
      : engine === 'aicore'
        ? 'mobile_node'
        : 'local_cuda';
  return {
    desktopAuxTarget,
    ...(engine === 'aicore' ? { mlKitGenAi: { ...prevMlKit, enabled: true } } : {}),
    auxiliaryModelRouting: {
      ...prevRouting,
      ltm: { ...slot },
      scenePrompt: { ...slot },
      utility: { ...slot },
    },
  };
}
