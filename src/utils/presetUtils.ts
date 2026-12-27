import '../adapters/bootstrapCodecs.ts';
import {
  applyPresetSampling as coreApplyPresetSampling,
  resolveActivePreset as coreResolveActivePreset,
} from '@rona/core-codecs';
import type { EngineSettings, RisuPreset } from '../types/studio';
export * from '@rona/core-codecs';

export function resolveActivePreset(
  presets: RisuPreset[],
  activePresetId?: string | null
): RisuPreset | undefined {
  return coreResolveActivePreset(
    presets as unknown as Parameters<typeof coreResolveActivePreset>[0],
    activePresetId as Parameters<typeof coreResolveActivePreset>[1]
  ) as unknown as RisuPreset | undefined;
}

export function applyPresetSampling(
  settings: EngineSettings,
  preset?: RisuPreset | null
): EngineSettings {
  return coreApplyPresetSampling(
    settings as unknown as Parameters<typeof coreApplyPresetSampling>[0],
    (preset || undefined) as unknown as Parameters<typeof coreApplyPresetSampling>[1]
  ) as unknown as EngineSettings;
}
