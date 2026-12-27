---
status: pointer
ssot: .agents/rules/rona-design-system.md
---

# RONA Design System (SSOT 안내)

> **단일 진실 공급원(SSOT): [`.agents/rules/rona-design-system.md`](./.agents/rules/rona-design-system.md)**

모든 신규 UI 구현, 수정, 리팩토링, 전체 검토는 반드시 `.agents/rules/rona-design-system.md`를 최우선 기준으로 따릅니다.

> [!NOTE]
> 구버전 Stitch 시안 규칙(Matte Obsidian / Warm Ivory, 32~40px 슬림 버튼, 11px 폰트, "무료로 사용" 문구 등)은 폐기되었습니다.

## 핵심 기준 요약 (상세 규격은 SSOT 참조)
- **테마 & 토큰**: 아로나 블루 / 프라나 핑크 4종 오로라 글래스 테마 — `src/index.css`의 `--kora-*` / `--rona-*` CSS 변수 사용 (라이트/다크 WCAG AA 4.5:1 대비, `#F8FAFC` 단독 하드코딩 금지)
- **컨트롤 규격**: `.kora-btn-*`, `.kora-input` 우선 사용, 버튼 `min-h-[42px]`~`min-h-[44px]` + `whitespace-nowrap`, 일반 입력창 `min-h-[44px]`, 2~3개 가로 배치 `justify-evenly`
- **타이포그래피 & 레이아웃**: 최소 `12px` 하한선(`text-[8px]`~`text-[11px]` 신규 작성 금지), 행 우선 CSS Grid(`columns-[2-9]` 금지)
- **UI 카피 & 보호 영역**: 내부 개발 용어 및 홍보성 금지어 노출 금지, `ZONOS3-Mini`·RisuAI 격리·16KB ELF 정렬 등 불변 영역 보호

## 자동 가드레일 검사
```bash
# 전체 검토 리포트 (종료 코드 0)
node tests/ui-design-guard.test.mjs

# 엄격 검증 (금지어 · columns-* · #F8FAFC 단독 하드코딩 잔존 시 종료 코드 1)
node tests/ui-design-guard.test.mjs --strict
```
