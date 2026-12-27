export type CartridgeKind =
  | 'builtin_risu'
  | 'builtin_aicore'
  | 'builtin_model_hub'
  | 'builtin_presets'
  | 'builtin_agents'
  | 'builtin_sd_studio'
  | 'builtin_image'
  | 'builtin_chat'
  | 'builtin_group'
  | 'builtin_ltm'
  | 'builtin_webui'
  | 'builtin_workshop'
  | 'builtin_rpgmaker'
  | 'builtin_locale'
  | 'builtin_media'
  | 'builtin_voice_studio'
  | 'builtin_asset_studio'
  | 'builtin_tag_dict'
  | 'custom_endpoint'
  | 'custom_webapp';

export type CartridgeIconKey =
  | 'layers'
  | 'cpu'
  | 'hub'
  | 'sliders'
  | 'bot'
  | 'sparkles'
  | 'image'
  | 'message'
  | 'users'
  | 'constellation'
  | 'globe'
  | 'book'
  | 'box'
  | 'terminal'
  | 'wand'
  | 'gamepad'
  | 'languages'
  | 'film'
  | 'mic'
  | 'palette';

export interface KoraCartridge {
  id: string;
  name: string;
  subtitle: string;
  version: string;
  author?: string;
  kind: CartridgeKind;
  icon: CartridgeIconKey;
  accent: string;
  /** Whether this cartridge is currently mounted in the Home Deck */
  mounted: boolean;
  /** Built-in cartridges can be ejected to the vault and re-mounted anytime, never permanently deleted */
  builtin: boolean;
  /** Target endpoint URL for `custom_endpoint` packs (protocol-less allowed, e.g. 192.168.0.10:8188) */
  endpointUrl?: string;
  /** Prefer launching in native Android WebUiBrowserActivity (with lossless auto-save) for endpoint packs */
  openInNativeBrowser?: boolean;
  /** Desktop mode flag for native browser endpoint packs */
  desktopMode?: boolean;
  /** Entry HTML path inside a `.zip` web app bundle stored in IndexedDB */
  entryPath?: string;
  /** Distinguishes standard KORA packs from RONA SDK web mini-apps (`.zip` with `manifest.json` / `index.html`) */
  miniAppFormat?: 'kora' | 'rona';
  /** Associated universal RONA module ID (`rona_vault/modules/{moduleId}/{version}/`) when managed by OTA/module loader */
  ronaModuleId?: string;
  /** Optional square icon data URI */
  iconDataUrl?: string;
  /** Optional long-form description */
  description?: string;
  createdAt: string;
}

/**
 * Portable offline pack file format (`*.kpack.json` or `kora-pack.json` inside `.zip`)
 */
export interface KoraPackManifest {
  schema: 'kora-pack-v1';
  id?: string;
  name: string;
  subtitle?: string;
  version?: string;
  author?: string;
  kind: 'custom_endpoint' | 'custom_webapp';
  icon?: CartridgeIconKey;
  accent?: string;
  endpointUrl?: string;
  openInNativeBrowser?: boolean;
  desktopMode?: boolean;
  entry?: string;
  /** Optional single-file inline HTML for lightweight `.kpack.json` mini-apps */
  inlineHtml?: string;
}
