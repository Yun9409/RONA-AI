# RONA 독립 모듈 아키텍처 & OTA 배포 규격 (`MODULE_ARCHITECTURE.md`)

본 문서는 RONA 본체 APK 재빌드 없이 기존 주요 기능(`언어 복구`, `게임`, `Lana`)과 향후 추가되는 모든 신규 기능 모듈을 **모듈별 개별 GitHub 저장소 + `.zip` Release 빌드 + 원탭 OTA 업데이트 + 원클릭 버전 롤백**으로 운영하는 표준 아키텍처를 정의합니다.

---

## 1. 영구 개발 규칙 (Mandatory Architecture Rules)

1. **"향후 RONA에 새로 추가되는 모든 독립 기능·도구 모듈은 본체 `src/`에 직접 코드를 넣지 말고, 반드시 `Yun9409/RONA-SDK`의 `template/` 규격으로 모듈별 개별 GitHub 저장소(`Yun9409/rona-mod-<name>`)를 개설해 개발·`.zip` Release 배포하며, 배포 후 반드시 `Yun9409/RONA-SDK`의 `ota-modules.json` OTA 목록을 갱신해야 한다."**
2. **"기존 `언어 복구`, `게임`, `Lana` UI 수정 역시 본체가 아닌 각 개별 저장소(`../rona-mod-*`)에서만 수행하고 GitHub Release OTA로 배포한다."**
3. **본체 코드 직접 import 금지:** 모든 독립 모듈은 RONA 본체(`src/**`) 코드를 직접 import하지 않고 오직 `window.rona` 호스트 브릿지(`window.rona.bridgeVersion >= "1.2.0"`)만 사용한다.
4. **내장 폴백 보호:** RONA 본체의 기존 내장 화면(`LocaleEmulatorView`, `RpgMakerPlayerView`, `SdStudioView`)은 삭제하지 않고, 모듈 미설치·비활성화·로드 실패 시 즉시 복귀하는 안전 폴백(Fallback)으로 유지한다.

---

## 2. 5개 저장소 분리 구조

| 구분 | 로컬 경로 | GitHub 저장소 | 역할 |
| --- | --- | --- | --- |
| RONA 본체 | `./` (`KORA`) | `Yun9409/RONA-AI` | 네이티브 엔진(llama.cpp, LiteRT-LM, AI Core, SD OpenCL/Vulkan, GameNative/IME), 범용 모듈 로더, OTA 업데이터, `window.rona` 호스트 브릿지, 내장 폴백 화면 |
| 공식 SDK & 카탈로그 | `../rona-sdk` | `Yun9409/RONA-SDK` | `rona-sdk.d.ts`, `manifest.schema.json`, 스타터 `template/`, 중앙 OTA 카탈로그 `ota-modules.json` |
| 언어 복구 모듈 | `../rona-mod-encoding` | `Yun9409/rona-mod-encoding` | `"mode": "slot-override"`, `"slot": "encoding-fix"` (`window.rona.fs` · `window.rona.encoding`) |
| 게임 모듈 | `../rona-mod-game` | `Yun9409/rona-mod-game` | `"mode": "slot-override"`, `"slot": "game-player"` (`window.rona.games`) |
| Lana 모듈 | `../rona-mod-lana` | `Yun9409/rona-mod-lana` | `"mode": "slot-override"`, `"slot": "lana"` (`window.rona.images` · `window.rona.models` · `window.rona.gallery`) |

---

## 3. `manifest.json` 표준 스키마 & 3가지 실행 모드

```json
{
  "schemaVersion": "1.0",
  "id": "rona-mod-example",
  "name": "모듈 표시 이름",
  "version": "1.0.0",
  "description": "모듈 기능 요약 설명",
  "icon": "sparkles",
  "accent": "#29B6F6",
  "entry": "index.html",
  "mode": "workspace-tile",
  "repo": "Yun9409/rona-mod-example",
  "minBridgeVersion": "1.2.0",
  "permissions": ["llm", "images", "gallery", "ui"]
}
```

- **`"mode": "slot-override"` (`"slot": "encoding-fix" | "game-player" | "lana"`):** 홈 화면의 해당 슬롯 타일 실행 시 설치·활성화된 모듈이 열리며, 미설치·비활성화·로드 오류 발생 시 즉시 본체 내장 화면으로 폴백된다.
- **`"mode": "workspace-tile"`:** 향후 신규 기능 모듈용 기본 모드. 본체 APK 수정 없이 OTA 설치만으로 홈 화면 워크스페이스 타일에 자동 추가·장착된다.
- **`"mode": "background"`:** UI 타일 없이 백그라운드 샌드박스 프레임에서 실행되어 `window.rona.bus` · `window.rona.ipc` · `window.rona.registry` 서비스 프로바이더로 동작한다.

---

## 4. 앱 내부 보관함 버전 보관 & 원클릭 롤백

- 설치된 모든 모듈은 Android 앱 내부 보관함 `rona_vault/modules/{moduleId}/{version}/`(모든 계층 `.nomedia` 자동 생성) 및 IndexedDB 버전 스토어에 압축 해제되어 보관된다.
- OTA 업데이트 시 최소 직전 2개 이상의 버전이 자동 유지되며, `앱 관리 → OTA 모듈`에서 **[이전 버전으로 되돌리기]** 및 **[내장 기본 화면 사용]**을 1탭으로 즉시 실행할 수 있다.
