---
name: "RONA — Matte Obsidian & Warm Ivory"
description: "Personal AI character companion and voice studio mobile design system with dual-mode parity, hairline-divided flat surfaces, slim 32–40px controls, and plain Korean copy."
stitch_project: "https://stitch.google.com/projects/7322954519046610623"
viewport: "360–412px mobile (canonical 390×844px)"
---

# RONA Mobile Design System (`DESIGN.md`)

> Stitch MCP로 생성한 RONA 핵심 화면 4종(홈 Dark/Light, 보이스 스튜디오, 프리셋, 설정)의 통합 디자인 시스템 규격입니다.
> Stitch 원본 프로젝트: https://stitch.google.com/projects/7322954519046610623

## 1. Overview & Aesthetic Direction

RONA는 한국어 사용자를 위한 개인용 AI 캐릭터·음성 동반자 모바일 앱입니다. 따뜻하고 친근한 캐릭터 존재감과 현대적인 한국 모바일 앱(iOS / One UI / 핀테크 앱 수준의 정돈감)의 선명한 실용성을 결합합니다.

- **듀얼 테마 패리티:** Matte Obsidian Dark (`#0D0E11`)와 Warm Ivory Light (`#F8F7F4`)에 선명한 Sky Accent (`#38BDF8` 다크 / `#0284C7` 라이트)를 적용합니다.
- **평면 헤어라인 정보 밀도:** 2~3겹 중첩 박스 카드 구조를 금지하고, `1px` 헤어라인 구분선(`outline-variant`)과 `12~14px` 컴팩트 패딩으로 시원하고 읽기 쉬운 정보 밀도를 확보합니다.
- **버튼 크기 다이어트:** 초창기 스마트폰식 대왕 버튼(`48px+` 두꺼운 블록)을 전면 금지하고, 현대적인 슬림 버튼(`36~40px` 기본 액션, `32~36px` 보조/아이콘 버튼)만 사용합니다.
- **쉬운 일반 한국어:** 개발자·엔지니어링 용어를 전면 배제하고 누구나 즉시 이해하는 자연스러운 일상 한국어만 사용합니다.

## 2. Color System & `--kora-*` CSS Token Mapping

순수 `#000000` 대신 눈부심(halation)을 줄인 Matte Obsidian 계열을 사용하고, 라이트 모드는 따뜻한 아이보리 바탕(`#F8F7F4`) 위에 깨끗한 화이트(`#FFFFFF`) 서피스를 올립니다. 보라색 네온 그라디언트나 장식용 글로우는 사용하지 않습니다.

```yaml
colors:
  sky-500: "#0EA5E9"
  light:
    background: "#F8F7F4"            # --kora-bg
    on-background: "#18181B"         # --kora-text
    surface: "#FFFFFF"               # --kora-surface-1
    surface-container-low: "#F8F7F4"
    surface-container: "#F1EFEA"     # --kora-surface-2
    surface-container-high: "#E6E3DC" # --kora-surface-3
    on-surface: "#18181B"            # --kora-text
    on-surface-variant: "#52525B"    # --kora-text-secondary
    muted: "#71717A"                 # --kora-text-muted
    primary: "#0284C7"               # --kora-accent
    on-primary: "#FFFFFF"            # --kora-accent-ink (WCAG AA 4.53:1)
    primary-container: "#E0F2FE"     # --kora-tonal-bg
    on-primary-container: "#0369A1"  # --kora-tonal-text
    outline: "#A1A1AA"
    outline-variant: "#E4E4E7"       # --kora-border (rgba(24,24,27,0.09))
    error: "#DC2626"                 # --kora-danger
    on-error: "#FFFFFF"
    error-container: "#FEE2E2"
    on-error-container: "#991B1B"
  dark:
    background: "#0D0E11"            # --kora-bg
    on-background: "#F4F4F5"         # --kora-text
    surface: "#16181D"               # --kora-surface-1
    surface-container-low: "#121418"
    surface-container: "#1E2128"     # --kora-surface-2
    surface-container-high: "#272B35" # --kora-surface-3
    on-surface: "#F4F4F5"            # --kora-text
    on-surface-variant: "#A1A1AA"    # --kora-text-secondary
    muted: "#71717A"                 # --kora-text-muted
    primary: "#38BDF8"               # --kora-cyan / --kora-accent-hover
    primary-solid: "#0EA5E9"         # --kora-accent
    on-primary: "#082F49"            # --kora-accent-ink
    primary-container: "#0C2A3D"     # --kora-tonal-bg
    on-primary-container: "#BAE6FD"  # --kora-tonal-text
    outline: "#52525B"
    outline-variant: "#27272A"       # --kora-border (rgba(244,244,245,0.09))
    error: "#F87171"                 # --kora-danger
    on-error: "#450A0A"
    error-container: "#7F1D1D"
    on-error-container: "#FECACA"
```

## 3. Typography

- **기본 서체:** 기기 시스템 한글 폰트(`KoraCustomFont`, `KoraSystemFont`, `One UI Sans`, `Pretendard`, `Noto Sans KR`, `sans-serif`)
- **수치/시간/용량 표기:** `tabular-nums` (고정폭 숫자 정렬) 적용
- **금지:** 불필요한 영문 대문자 아이브로우(ALL-CAPS eyebrow), `구역 1 / 구역 2` 같은 번호 배지

```yaml
typography:
  headline-lg-mobile: { fontSize: 20px, fontWeight: 700, lineHeight: 28px, letterSpacing: -0.3px }
  headline-md:        { fontSize: 17px, fontWeight: 600, lineHeight: 24px, letterSpacing: -0.2px }
  title-md:           { fontSize: 15px, fontWeight: 600, lineHeight: 22px, letterSpacing: -0.1px }
  body-md:            { fontSize: 14px, fontWeight: 400, lineHeight: 21px }
  body-sm:            { fontSize: 13px, fontWeight: 400, lineHeight: 19px }
  label-lg:           { fontSize: 13px, fontWeight: 600, lineHeight: 18px }
  label-md:           { fontSize: 12px, fontWeight: 500, lineHeight: 16px }
  label-sm:           { fontSize: 11px, fontWeight: 500, lineHeight: 14px }
```

## 4. Layout, Spacing & Anti-Clutter Rules

- **기준 뷰포트:** `360px ~ 412px` 모바일 화면, 좌우 페이지 여백 `16px`(`px-4`).
- **컴팩트 패딩:** 카드·리스트 행·폼 영역 내부 패딩 `12px ~ 14px` (`p-3` / `px-3.5 py-3`).
- **중첩 박스 금지:** 카드 안에 테두리 카드를 2~3겹 넣지 않고, 하나의 서피스 컨테이너 안에서 `1px` 헤어라인 구분선(`divide-y`, `border-b`)으로 항목을 나눕니다.
- **하단 독 (4탭 고정):** `홈` · `대화` · `스토어` · `설정` (높이 `56~64px` + safe-area). `홈` 화면 상단에 중복 `대화 바로가기` 배너를 두지 않습니다.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-compact: 12px
  gutter-md: 16px
  section-gap: 20px
  page-margin: 16px
rounded:
  button: 8px–10px
  card: 12px–14px
  sheet: 16px–20px
  pill: 9999px
```

## 5. Mandatory Component Rules

### 5.1 Button Size Diet (버튼 크기 다이어트)
- **기본 액션 버튼 (Primary CTA):** 높이 `36px ~ 40px` (`h-9` / `h-10`), `text-xs`~`text-sm` (`12~14px`, `font-semibold`), 얇은 가로 패딩(`px-3`~`px-3.5`).
- **보조 / 아웃라인 / 고스트 버튼:** 높이 `32px ~ 36px` (`h-8` / `h-9`), `text-xs` (`12~13px`, `font-medium`), 가벼운 `1px` 아웃라인 또는 고스트 배경.
- **아이콘 전용 버튼 (`⋯`, 듣기 등):** `32px × 32px` ~ `36px × 36px`, 모노크롬 라인 아이콘(`16~20px`).

### 5.2 Long Lists & Pickers (가로 스크롤 잘림 금지)
- 프리셋 목록, 모델 목록 등 이름이 긴 항목을 양쪽이 잘리는 가로 스크롤 칩 버튼으로 나열하지 않습니다.
- 전체 너비 **드롭다운(Select) 또는 바텀시트 피커**(`38~40px` 높이, 우측 쉐브론 아이콘, 선택 항목 전체 이름 표시)를 사용합니다.

### 5.3 Core 4 Screen Blueprints (Stitch 시안 반영)
1. **홈 (`HomeDark` / `HomeLight`):**
   - 최상단 `최근 대화 이어하기` 카드 (캐릭터 아바타, 마지막 대화 요약, 슬림 `[대화 이어하기]` / `[새 대화]` 버튼).
   - `캐릭터 바로가기` 가로 아바타 스트립 (원탭 대화 진입 + `+ 새 캐릭터`).
   - `내 앱` 컴팩트 그리드 (`서버`, `가속`, 중복 `대화 바로가기` 제거).
2. **보이스 스튜디오 (`VoiceStudio`):**
   - 상단 슬림 현재 목소리 바 (`사용 중: 목소리명` + `[문장 읽어보기]` / 진행 시 `"목소리 만드는 중..."` + `[취소]` + 접이식 테스트 문장).
   - `내 목소리` | `일레븐랩스` 2-탭 구조.
   - `내 목소리` 행: 목소리명 + 길이 + `사용 중` 배지 + 한 줄 3버튼 (`[이 목소리 쓰기]` / `[원본 듣기]` / `[⋯]` 더보기 메뉴에 파일 저장·PC 보내기·이름 변경·삭제 수납).
   - `일레븐랩스` 행: `[내 목소리로 저장]` / `[바로 쓰기]` 2버튼.
3. **프리셋 (`Presets`):**
   - 상단 풀-폭 프리셋 드롭다운/바텀시트 선택기.
   - 슬림 1줄 액션 바 (`[적용]` / `[변경 저장]` / `[⋯]` 메뉴에 복제·내보내기·삭제 수납).
   - 헤어라인으로 구분된 파라미터·프롬프트 편집 섹션.
4. **설정 (`Settings`):**
   - 헤어라인 그룹 리스트: `AI 모델`, `PC 연결`, `성능 설정`, `음성 설정`, `미니앱 · 네트워크 권한`(최상단 `전체 허용` 토글 + 미니앱별 켜기/끄기 스위치), `데이터 관리`(`임시 파일 삭제` 용량 표시 + 확인창, `전체 대화 내용 삭제` 확인창).

## 6. Copywriting & Plain Korean Glossary (개발자 용어 전면 금지)

| 금지 용어 (개발자 용어) | 권장 일반 한국어 |
| :--- | :--- |
| `구역 1`, `구역 2`, `구역 3` | *(구획 번호 삭제)* |
| `온디바이스` | `기기에서 바로 사용`, `기기 저장` |
| `복제 발화`, `오프라인 복제 발화` | `내 목소리`, `무료로 사용` |
| `레퍼런스 WAV`, `WAV 보관함` | `목소리 보관함`, `내 목소리` |
| `스피커 임베딩` | *(내부 처리 문구 노출 금지)* |
| `44.1kHz 모노 WAV로 자동 정제` | *(기술 오디오 스펙 삭제)* |
| `추론 엔진`, `런타임` | `AI 모델`, `사용 방식` |
| `로컬 브릿지` | `PC 연결` |

## 7. Motion & Iconography

- **아이콘:** 모노크롬 라인 아이콘(`lucide-react` / Material Symbols Outlined) 사용. UI 라벨에 장식용 이모지 사용 금지.
- **모션:** 상태 전환 `120ms ease-out`, 바텀시트/접이식 패널 `220ms cubic-bezier(0.2, 0, 0, 1)`.
