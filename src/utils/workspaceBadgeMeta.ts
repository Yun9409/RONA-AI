import type { KoraCartridge } from '../types/cartridge';

export interface WorkspaceBadgeMeta {
  bg: string;
  meta: string;
}

export function getWorkspaceBadgeMeta(
  kind: KoraCartridge['kind'],
  fallbackAccent?: string
): WorkspaceBadgeMeta {
  switch (kind) {
    case 'builtin_risu':
      return { bg: '#4285F4', meta: '캐릭터 채팅' };
    case 'builtin_aicore':
      return { bg: '#4F46E5', meta: '온디바이스 AI' };
    case 'builtin_model_hub':
      return { bg: '#DC2626', meta: 'HF · Civitai' };
    case 'builtin_presets':
      return { bg: '#D97706', meta: '프롬프트 · 샘플링' };
    case 'builtin_agents':
      return { bg: '#059669', meta: '에이전트 · 스킬' };
    case 'builtin_chat':
      return { bg: '#EA4335', meta: '1:1 대화' };
    case 'builtin_sd_studio':
      return { bg: '#EC4899', meta: '이미지 생성' };
    case 'builtin_image':
      return { bg: '#C026D3', meta: '보관함' };
    case 'builtin_webui':
      return { bg: '#EA580C', meta: '원격 WebUI' };
    case 'builtin_workshop':
      return { bg: '#0D9488', meta: '캐릭터 제작' };
    case 'builtin_group':
      return { bg: '#16A34A', meta: '다중 대화' };
    case 'builtin_ltm':
      return { bg: '#0284C7', meta: '기억 그래프' };
    case 'builtin_rpgmaker':
      return { bg: '#9333EA', meta: '플레이어' };
    case 'builtin_locale':
      return { bg: '#65A30D', meta: '인코딩 복구' };
    case 'builtin_media':
      return { bg: '#0891B2', meta: '미디어 · 자막' };
    case 'builtin_voice_studio':
      return { bg: '#7C3AED', meta: '음성 복제 · 모델' };
    case 'builtin_tag_dict':
      return { bg: '#CA8A04', meta: '태그 사전' };
    case 'builtin_asset_studio':
      return { bg: '#E11D48', meta: '표정 · 에셋 생성' };
    default:
      return { bg: fallbackAccent || '#4285F4', meta: '커스텀 앱' };
  }
}
