import '../adapters/bootstrapCodecs';
import {
  parseCharacterFile as coreParseCharacterFile,
  parseRisuPresetFile as coreParseRisuPresetFile,
} from '@rona/core-codecs';
export * from '@rona/core-codecs';
import type { CharacterCard, RisuPreset } from '../types/studio';
import { normalizeTogglesWithCaptions, parseRisuCustomToggles } from './risupCodec';

export async function parseRisuPresetFile(file: File): Promise<RisuPreset> {
  const preset = await coreParseRisuPresetFile(file);
  if (preset.customToggleSpec && preset.customToggleSpec.trim()) {
    const parsed = parseRisuCustomToggles(
      preset.customToggleSpec,
      preset.toggleValues || {},
      `tgl-${preset.id.slice(-6)}`
    );
    return {
      ...preset,
      toggles: parsed.toggles,
      toggleValues: { ...parsed.initialValues, ...(preset.toggleValues || {}) },
    };
  }
  if (Array.isArray(preset.toggles) && preset.toggles.length > 0) {
    return {
      ...preset,
      toggles: normalizeTogglesWithCaptions(preset.toggles),
    };
  }
  return preset;
}

export async function parseCharacterFile(file: File): Promise<CharacterCard> {
  const card = await coreParseCharacterFile(file);
  const spec = card.customModuleToggleSpec || card.customModuleToggle || '';
  if (spec.trim()) {
    const parsed = parseRisuCustomToggles(
      spec,
      card.moduleToggleValues || {},
      `mod-${card.id.slice(-6)}`
    );
    return {
      ...card,
      moduleToggles: parsed.toggles,
      moduleToggleValues: { ...parsed.initialValues, ...(card.moduleToggleValues || {}) },
    };
  }
  if (Array.isArray(card.moduleToggles) && card.moduleToggles.length > 0) {
    return {
      ...card,
      moduleToggles: normalizeTogglesWithCaptions(card.moduleToggles),
    };
  }
  return card;
}
