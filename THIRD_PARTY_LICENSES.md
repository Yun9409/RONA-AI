# Third-Party Licenses & Attributions

본 문서는 **Kora Studio (Rona AI)** 저장소 및 빌드 과정에서 직접 포함·링크·빌드·참조하는 주요 외부 오픈소스 소프트웨어, SDK, 네이티브 엔진, 데이터 에셋 및 호환 브릿지의 저작권과 라이선스를 고지합니다.

> **프로젝트 자체 라이선스 안내**: 본 저장소 루트에는 별도의 오픈소스 `LICENSE` 파일이 없으며, 아래에 명시된 서드파티 구성요소를 제외한 Kora Studio 고유 소스 코드 및 자산의 모든 권리는 저작권자에게 유보됩니다(All Rights Reserved). 각 서드파티 구성요소는 해당 원저작자의 라이선스 조건을 따릅니다.

---

## 1. 웹 프론트엔드·서버 프레임워크 및 라이브러리 (`package.json`)

### 1-1. 런타임 의존성 (`dependencies`)

| 프로젝트명 | 공식 저장소 URL | 라이선스 종류 | 사용 위치 |
| --- | --- | --- | --- |
| React & React DOM (`react`, `react-dom`) | https://github.com/facebook/react | MIT | `package.json`, `src/` 전체 UI |
| Vite (`vite`) | https://github.com/vitejs/vite | MIT | `package.json`, `vite.config.ts`, `server.ts` |
| `@vitejs/plugin-react` | https://github.com/vitejs/vite-plugin-react | MIT | `package.json`, `vite.config.ts` |
| Tailwind CSS (`tailwindcss`, `@tailwindcss/vite`) | https://github.com/tailwindlabs/tailwindcss | MIT | `package.json`, `vite.config.ts`, `src/index.css` |
| Capacitor (`@capacitor/core`, `@capacitor/android`, `@capacitor/cli`) | https://github.com/ionic-team/capacitor | MIT | `package.json`, `capacitor.config.ts`, `android/` |
| Google Gen AI JS SDK (`@google/genai`) | https://github.com/googleapis/js-genai | Apache-2.0 | `package.json`, `server.ts` |
| Anime.js (`animejs`) | https://github.com/juliangarnier/anime | MIT | `package.json`, `src/utils/animeMotion.ts` |
| Motion (`motion`) | https://github.com/motiondivision/motion | MIT | `package.json`, `src/components/` |
| Lucide React (`lucide-react`) | https://github.com/lucide-icons/lucide | ISC | `package.json`, `src/components/` 아이콘 |
| fflate (`fflate`) | https://github.com/101arrowz/fflate | MIT | `package.json`, `src/utils/risupCodec.ts`, `src/utils/fileParsers.ts`, `src/utils/cartridgeStore.ts` |
| Express (`express`) | https://github.com/expressjs/express | MIT | `package.json`, `server.ts` |
| dotenv (`dotenv`) | https://github.com/motdotla/dotenv | BSD-2-Clause | `package.json`, `server.ts` |

### 1-2. 개발·빌드·테스트 의존성 (`devDependencies`)

| 프로젝트명 | 공식 저장소 URL | 라이선스 종류 | 사용 위치 |
| --- | --- | --- | --- |
| TypeScript (`typescript`) | https://github.com/microsoft/TypeScript | Apache-2.0 | `package.json`, `tsconfig.json` |
| esbuild (`esbuild`) | https://github.com/evanw/esbuild | MIT | `package.json` (번들링/트랜스파일 도구) |
| tsx (`tsx`) | https://github.com/privatenumber/tsx | MIT | `package.json` (`npm run dev` 실행기) |
| Autoprefixer (`autoprefixer`) | https://github.com/postcss/autoprefixer | MIT | `package.json` (CSS 벤더 프리픽스) |
| Playwright (`playwright`) | https://github.com/microsoft/playwright | Apache-2.0 | `package.json` (브라우저 테스트 도구) |
| DefinitelyTyped (`@types/express`, `@types/node`, `@types/react`, `@types/react-dom`) | https://github.com/DefinitelyTyped/DefinitelyTyped | MIT | `package.json` (TypeScript 타입 선언) |

---

## 2. Android / Native SDK 및 Gradle 의존성 (`android/app/build.gradle`, `android/build.gradle`)

| 프로젝트명 | 공식 저장소 URL | 라이선스 종류 | 사용 위치 |
| --- | --- | --- | --- |
| AndroidX Libraries (`appcompat`, `coordinatorlayout`, `core-splashscreen`, `activity`, `core`, `fragment`, `webkit`, `test.ext:junit`, `espresso-core`) | https://github.com/androidx/androidx | Apache-2.0 | `android/app/build.gradle`, `android/variables.gradle`, `android/app/src/main/java/com/korastudio/app/` |
| Capacitor Android (`:capacitor-android`) | https://github.com/ionic-team/capacitor | MIT | `android/app/build.gradle`, `android/capacitor.settings.gradle`, `MainActivity.java`, `KoraOnDevicePlugin.java` |
| Google AI Edge LiteRT-LM (`com.google.ai.edge.litertlm:litertlm-android`) | https://github.com/google-ai-edge/LiteRT-LM | Apache-2.0 | `android/app/build.gradle`, `.github/workflows/build-android-apk.yml`, `KoraOnDevicePlugin.java` |
| Google ML Kit GenAI APIs (`genai-prompt`, `genai-agent`, `genai-speech-recognition`, `genai-speech-translation`, `genai-text-to-speech`, `genai-image-description`, `genai-summarization`, `genai-proofreading`, `genai-rewriting`, `genai-embedding`) | https://developers.google.com/ml-kit/genai-terms | Google ML Kit Terms of Service & GenAI API Additional Terms (Proprietary SDK) | `android/app/build.gradle`, `KoraAiCoreBridge.java`, `KoraMlKitGenAiBridge.kt` |
| Guava `ListenableFuture` (ML Kit / AndroidX 전이 의존성) | https://github.com/google/guava | Apache-2.0 | `KoraAiCoreBridge.java` (`com.google.common.util.concurrent.ListenableFuture`) |
| Android Gradle Plugin (`com.android.tools.build:gradle`) | https://android.googlesource.com/platform/tools/base/ | Apache-2.0 | `android/build.gradle` |
| Gradle Wrapper (`gradle-9.8.2`) | https://github.com/gradle/gradle | Apache-2.0 | `android/gradlew`, `android/gradlew.bat`, `android/gradle/wrapper/` |
| Kotlin Gradle Plugin & Compose Compiler (`org.jetbrains.kotlin:*`) | https://github.com/JetBrains/kotlin | Apache-2.0 | `android/build.gradle`, `KoraMlKitGenAiBridge.kt` |
| Google Services Gradle Plugin (`com.google.gms:google-services`) | https://github.com/google/play-services-plugins | Apache-2.0 | `android/build.gradle`, `android/app/build.gradle` (선택 적용) |
| JUnit 4 (`junit:junit`) | https://github.com/junit-team/junit4 | EPL-1.0 | `android/app/build.gradle`, `android/app/src/test/` |

---

## 3. CI 네이티브 엔진, SDK 헤더, 툴체인 및 내장 미니앱 (`.github/workflows/build-android-apk.yml`)

GitHub Actions CI 빌드 시 업스트림 저장소에서 클론·패치·크로스 컴파일되어 APK에 포함되거나 빌드 환경에 사용되는 프로젝트입니다.

| 프로젝트명 | 공식 저장소 URL | 라이선스 종류 | 사용 위치 및 빌드 방식 |
| --- | --- | --- | --- |
| `llama.cpp` (포함: `ggml` 및 Adreno OpenCL QK-Norm/RoPE 퓨전 PR `#28446`) | https://github.com/ggml-org/llama.cpp | MIT | `.github/workflows/build-android-apk.yml` (ARM64 정적 빌드 `libllama_server.so`, Hexagon DSP `libggml-htp*.so`, FastRPC 폴백·크래시 로거 패치 및 `stable-diffusion.cpp` 내장 `ggml-opencl` 커널 패치 참고) |
| `stable-diffusion.cpp` (서브모듈 `ggml` 포함) | https://github.com/leejet/stable-diffusion.cpp | MIT | `.github/workflows/build-android-apk.yml` (ARM64 정적 빌드 `libsd_server.so`, `libsd_cli.so`; Adreno OpenCL·DiT LoRA·크래시 로거 패치 적용) |
| Khronos `SPIRV-Headers` | https://github.com/KhronosGroup/SPIRV-Headers | MIT (Khronos Modified MIT) | `.github/workflows/build-android-apk.yml` (Vulkan 셰이더 빌드용 헤더) |
| Khronos `Vulkan-Headers` | https://github.com/KhronosGroup/Vulkan-Headers | Apache-2.0 OR MIT | `.github/workflows/build-android-apk.yml` (Vulkan 백엔드 빌드용 헤더) |
| Khronos `OpenCL-Headers` | https://github.com/KhronosGroup/OpenCL-Headers | Apache-2.0 | `.github/workflows/build-android-apk.yml` (OpenCL 백엔드 및 Android 직접 `dlopen` 래퍼 컴파일용 헤더) |
| Khronos `OpenCL-ICD-Loader` | https://github.com/KhronosGroup/OpenCL-ICD-Loader | Apache-2.0 | `.github/workflows/build-android-apk.yml` (`llama.cpp` Adreno OpenCL 정적 링크 `libOpenCL.a`) |
| Snapdragon Toolchain Container (`ghcr.io/snapdragon-toolchain/arm64-android:v0.8`) | https://github.com/snapdragon-toolchain/docker | 빌드 컨테이너 (내부 Android NDK Apache-2.0 및 Qualcomm Hexagon SDK 라이선스 적용) | `.github/workflows/build-android-apk.yml` (`llama.cpp` Hexagon NPU 크로스 컴파일 환경) |
| RisuAI | https://github.com/kwaroran/RisuAI | GPL-3.0 | `.github/workflows/build-android-apk.yml`, `scripts/patch-risuai-for-kora.mjs`, `public/kora-risu-bridge.js` (CI에서 클론·패치·빌드 후 APK `/risu/` 내장 및 `risu-bundle.zip` OTA 배포) |
| MinGW-w64 (`gcc-mingw-w64-x86-64`, `gcc-mingw-w64-i686`) | https://github.com/mingw-w64/mingw-w64 | ZPL-2.1 / Public Domain (+ GCC Runtime Library Exception 3.1) | `.github/workflows/build-android-apk.yml` (`scripts/kora-ime-bridge/kora_ime_bridge.c`를 `kora_ime_bridge64.exe` / `kora_ime_bridge.exe`로 크로스 컴파일) |
| pnpm & GitHub Actions (`actions/checkout`, `actions/setup-node`, `actions/setup-java`, `actions/upload-artifact`) | https://github.com/pnpm/pnpm / https://github.com/actions | MIT | `.github/workflows/build-android-apk.yml` (CI 빌드 자동화 전용, 앱 미포함) |

---

## 4. 공개 데이터 에셋, 외부 브릿지·패치 및 참조 연동 (`public/`, `scripts/`, `src/`)

| 프로젝트 / 데이터셋명 | 공식 저장소 / 출처 URL | 라이선스 종류 | 사용 위치 및 비고 |
| --- | --- | --- | --- |
| `mengod-hf/danbooru-tags-kr` (한국어 Danbooru 태그 사전) | https://huggingface.co/datasets/mengod-hf/danbooru-tags-kr | CC BY-SA 4.0 (`LICENSE` 파일 기준, README 메타데이터 MIT 병기) | `public/tags/danbooru-tags-kr-2026-11-10.csv` (152,801행 전체), `public/tags/betterwaifu_tags_kr.csv` 한국어 설명 컬럼(7,734행 병합), `src/data/koreanTagCsv.ts` |
| ↳ `nyantong` (초기 한국어 번역 기여) | https://github.com/nyantong | 원저작자 수정·재배포 허가 (`danbooru-tags-kr` 고지 승계) | `public/tags/*.csv` 상위 출처 |
| ↳ `PYU224/tagdb-updater` (원본 태그 CSV 프로젝트) | https://github.com/PYU224/tagdb-updater | MIT | `public/tags/*.csv` 상위 출처 |
| ↳ `boorutan/booru-japanese-tag` (일본어 번역 데이터) | https://github.com/boorutan/booru-japanese-tag | MIT | `public/tags/*.csv` 상위 출처 |
| ↳ `patvessel/danbooru-wiki-2606` (Danbooru 위키 아카이브) | https://huggingface.co/datasets/patvessel/danbooru-wiki-2606 | Danbooru 위키 기여자 (아카이브 표기 CC BY-SA 4.0) | `public/tags/*.csv` 상위 출처 |
| ↳ `supercatdoing/booru_artists_merged` (작가 참조 데이터) | https://huggingface.co/datasets/supercatdoing/booru_artists_merged | CC0 1.0 | `public/tags/*.csv` 상위 출처 |
| BetterWaifu 큐레이션 Danbooru 태그 목록 | https://betterwaifu.com/blog/danbooru-tags-ai | 별도 오픈소스 라이선스 미명시 (Danbooru 태그 통계 기반 목록 + 한국어 설명부 CC BY-SA 4.0 병합) | `public/tags/betterwaifu_tags_kr.csv` (9,212행), `src/data/koreanTagCsv.ts` |
| PocketRisu / RisuAI RPack 치환 테이블 (`rpack_map.bin`) | https://github.com/PocketRisu/PocketRisu / https://github.com/kwaroran/RisuAI | GPL-3.0 | `src/utils/risupCodec.ts` (`RPACK_DECODE_MAP` 256바이트 테이블 참조) |
| GameNative (선택 연동 외부 Android 앱) | https://github.com/utkarshdalal/GameNative | GPL-3.0 | `KoraOnDevicePlugin.java`, `src/components/RpgMakerPlayerView.tsx`, `src/components/CartridgeVaultModal.tsx` (APK 미포함, 사용자 별도 설치 후 Intent 실행 및 릴리스 URL 안내) |

---

## 5. 개발 보조용 에이전트 스킬 (`.agents/skills/` — 앱 빌드 미포함)

저장소에 포함된 `.agents/skills/` 디렉터리는 개발 시 AI 코딩 에이전트 보조용 문서·스크립트이며, 웹 번들(`dist/`) 및 Android APK에는 포함되지 않습니다.

| 스킬 / 출처 | 라이선스 확인 현황 | 저장소 내 위치 |
| --- | --- | --- |
| `frontend-design` | Apache-2.0 (`LICENSE.txt` 동봉) | `.agents/skills/frontend-design/` |
| `ponytail` (`ponytail-*`) | MIT (`https://github.com/DietrichGebert/ponytail`) | `.agents/skills/ponytail*/` |
| `vercel-react-best-practices` | MIT (Vercel Engineering) | `.agents/skills/vercel-react-best-practices/` |
| 기타 워크스페이스 스킬 (`animate`, `animation-performance`, `design-taste-frontend`, `emil-design-eng`, `fix-layout-shift`, `graphify`, `impeccable`, `mobile-native`, `tailwind-capacitor`, `ui-ux-pro-max`) | 각 원저작자 조건 따름 (개발 보조 전용) | `.agents/skills/` |

---

## 6. 주요 라이선스 고지 문구 및 전문 링크

각 서드파티 프로젝트의 전체 라이선스 원문은 위 표의 공식 저장소 `LICENSE` 파일 또는 아래 SPDX 표준 링크에서 확인할 수 있습니다.

### MIT License
- **적용 대상**: React, Vite, Tailwind CSS, Capacitor, Express, fflate, Anime.js, Motion, esbuild, tsx, Autoprefixer, `llama.cpp`, `stable-diffusion.cpp`, Khronos `SPIRV-Headers`(Khronos 수정 MIT), `Vulkan-Headers`(Apache-2.0 OR MIT), `PYU224/tagdb-updater`, `boorutan/booru-japanese-tag` 등
- **고지 요약**: 원저작자의 저작권 표시 및 허가 고지를 유지하는 조건으로 상업적 이용, 수정, 배포 및 서브라이선스가 허용됩니다. 소프트웨어는 "있는 그대로(AS IS)" 제공되며, 어떠한 명시적·묵시적 보증도 하지 않습니다.
- **전문 링크**: https://opensource.org/licenses/MIT

### Apache License 2.0
- **적용 대상**: `@google/genai`, TypeScript, Playwright, AndroidX, Google AI Edge LiteRT-LM, Guava `ListenableFuture`, Gradle / Android Gradle Plugin, Kotlin, Google Services Plugin, Khronos `OpenCL-Headers`, `OpenCL-ICD-Loader`, `Vulkan-Headers`(선택 적용), `.agents/skills/frontend-design`
- **고지 요약**: 저작권·특허·상표·출처 고지 및 라이선스 사본(및 `NOTICE` 파일이 있는 경우 해당 고지)을 유지하고 수정 파일에 변경 사실을 표시하는 조건으로 사용·수정·배포가 허용됩니다. 소프트웨어는 보증 없이 "AS IS" 조건으로 제공됩니다.
- **전문 링크**: https://www.apache.org/licenses/LICENSE-2.0

### BSD 2-Clause License
- **적용 대상**: `dotenv`
- **고지 요약**: 소스 또는 바이너리 재배포 시 저작권 표시, 조건 목록 및 면책 조항을 유지해야 하며 보증 없이 제공됩니다.
- **전문 링크**: https://opensource.org/licenses/BSD-2-Clause

### ISC License
- **적용 대상**: `lucide-react`
- **고지 요약**: 저작권 표시 및 허가 고지를 모든 사본에 포함하는 조건으로 자유롭게 사용·복사·수정·배포할 수 있으며 보증 없이 제공됩니다.
- **전문 링크**: https://opensource.org/licenses/ISC

### Eclipse Public License 1.0 (EPL-1.0)
- **적용 대상**: `junit:junit` (테스트 의존성 전용, 릴리스 APK 미포함)
- **고지 요약**: 테스트 실행 환경에서만 사용되며 원문 조건을 따릅니다.
- **전문 링크**: https://www.eclipse.org/legal/epl-v10.html

### GNU General Public License v3.0 (GPL-3.0)
- **적용 대상**:
  - **RisuAI (`kwaroran/RisuAI`)**:
    - CI 빌드 시 원본 저장소(`https://github.com/kwaroran/RisuAI`)에서 클론·패치·빌드되어 배포되는 RisuAI 내장 번들(`/risu/` 및 OTA 패키지 `risu-bundle.zip`)은 **GNU General Public License v3.0 (GPL-3.0)** 라이선스를 따릅니다.
    - 빌드 시 적용되는 모든 수정·패치 및 런타임 브릿지 소스는 본 저장소의 [scripts/patch-risuai-for-kora.mjs](scripts/patch-risuai-for-kora.mjs) 및 [public/kora-risu-bridge.js](public/kora-risu-bridge.js)에 공개되어 있습니다.
  - **PocketRisu / RisuAI RPack 테이블**: [src/utils/risupCodec.ts](src/utils/risupCodec.ts)에서 참조하는 RPack 치환 테이블의 출처로 고지합니다.
  - **GameNative (`utkarshdalal/GameNative`)**: 본 APK나 저장소에 번들링되지 않은 독립 외부 앱이며, 사용자가 직접 설치한 경우에만 Android Intent로 실행됩니다.
- **고지 요약**: GPL-3.0 저작물의 수정·재배포 시 동일한 GPL-3.0 조건 및 대응 소스 코드 제공 의무가 적용되며, 보증 없이 제공됩니다.
- **공식 라이선스 전문 URL**: https://www.gnu.org/licenses/gpl-3.0.txt (HTML: https://www.gnu.org/licenses/gpl-3.0.html)

### Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)
- **적용 대상**: `public/tags/danbooru-tags-kr-2026-11-10.csv` 및 `public/tags/betterwaifu_tags_kr.csv`(한국어 설명·분류·키워드 컬럼)
- **출처 및 변경 사항 고지**:
  - 원본 한국어 태그 사전: `mengod-hf/danbooru-tags-kr` (https://huggingface.co/datasets/mengod-hf/danbooru-tags-kr)
  - 상위 기여자 고지: `nyantong` (초기 한국어 번역), `PYU224/tagdb-updater` (MIT), `boorutan/booru-japanese-tag` (MIT), Danbooru 위키 기여자 / `patvessel/danbooru-wiki-2606`, `supercatdoing/booru_artists_merged` (CC0 1.0)
  - 변경 사항: `public/tags/betterwaifu_tags_kr.csv`는 BetterWaifu 큐레이션 영문 태그 목록(9,212개)에 `mengod-hf/danbooru-tags-kr`의 한국어 분류·설명·키워드 컬럼을 병합하여 생성한 2차 저작물이며, 한국어 로컬라이징 기여분에는 동일한 CC BY-SA 4.0 조건이 적용됩니다.
- **전문 링크**: https://creativecommons.org/licenses/by-sa/4.0/legalcode.en

### Google ML Kit GenAI API & Qualcomm Snapdragon Toolchain 안내
- **Google ML Kit GenAI APIs**: Android 기기 내 AICore / Gemini Nano 연동에 사용되며, Google ML Kit 이용약관 및 ML Kit GenAI API 추가 약관(https://developers.google.com/ml-kit/genai-terms)을 따릅니다.
- **Qualcomm Snapdragon Toolchain / Hexagon SDK**: GitHub Actions CI에서 `llama.cpp` Hexagon NPU 백엔드(`libggml-htp*.so`)를 크로스 컴파일하기 위한 공식 컨테이너(`ghcr.io/snapdragon-toolchain/arm64-android:v0.8`)로 사용되며, 포함된 각 SDK의 라이선스 조건이 적용됩니다.
