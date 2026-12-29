#!/usr/bin/env bash
set -euo pipefail

OUT_DIR="${1:-android/app/src/main/jniLibs/arm64-v8a}"
AUDIO_REF="${AUDIO_REF:-v0.9.9}"
WORK_DIR="${AUDIO_BUILD_WORKDIR:-/tmp/native-build-qwen3-tts}"

if [ -z "${ANDROID_NDK_HOME:-}" ]; then
  SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
  ANDROID_NDK_HOME="$(find "$SDK_ROOT/ndk" -maxdepth 1 -mindepth 1 -type d 2>/dev/null | sort -V | tail -n 1 || true)"
fi

if [ -z "${ANDROID_NDK_HOME:-}" ] || [ ! -d "$ANDROID_NDK_HOME" ]; then
  echo "ERROR: ANDROID_NDK_HOME not found. Install Android NDK or set ANDROID_NDK_HOME." >&2
  exit 1
fi

mkdir -p "$WORK_DIR" "$OUT_DIR"
SRC_DIR="$WORK_DIR/audiocpp"
rm -rf "$SRC_DIR"

echo "Cloning 0xShug0/audio.cpp (${AUDIO_REF}) for Qwen3-TTS ARM64..."
git clone --depth 1 --branch "$AUDIO_REF" --recurse-submodules --shallow-submodules \
  https://github.com/0xShug0/audio.cpp.git "$SRC_DIR"

AUDIO_SHA="$(git -C "$SRC_DIR" rev-parse HEAD)"
AUDIO_SHORT="$(git -C "$SRC_DIR" rev-parse --short HEAD)"
echo "Checked out audio.cpp (${AUDIO_REF}): ${AUDIO_SHORT} (${AUDIO_SHA})"

# Patch CMakeLists.txt for Android NDK Clang compatibility and unbuffered CLI stdio
python3 - "$SRC_DIR" << 'PY_PATCH'
import sys
from pathlib import Path

src_root = Path(sys.argv[1])
cm = src_root / "CMakeLists.txt"
src = cm.read_text(encoding="utf-8")
if "-pedantic-errors" in src:
    src = src.replace("    $<$<COMPILE_LANG_AND_ID:CXX,GNU,Clang>:-pedantic-errors>\n", "")
    cm.write_text(src, encoding="utf-8")
    print("Patched CMakeLists.txt: removed -pedantic-errors for Android NDK Clang")

cli_main = src_root / "app/cli/main.cpp"
if cli_main.is_file():
    s = cli_main.read_text(encoding="utf-8")
    if "setvbuf(stderr" not in s:
        for sig in (
            "int main(int argc, char** argv) {",
            "int main(int argc, char ** argv) {",
            "int main(int argc, char* argv[]) {",
        ):
            if sig in s:
                s = "#include <cstdio>\n" + s.replace(
                    sig,
                    sig + "\n    std::setvbuf(stdout, nullptr, _IOLBF, 0);\n    std::setvbuf(stderr, nullptr, _IOLBF, 0);",
                    1,
                )
                cli_main.write_text(s, encoding="utf-8")
                print("Patched app/cli/main.cpp with line-buffered stdio")
                break
PY_PATCH

BUILD_DIR="$SRC_DIR/build-android-arm64-qwen3"
ENABLE_LLAMAFILE="${QWEN3_ENABLE_LLAMAFILE:-ON}"

configure_and_build_qwen3() {
  local llamafile_flag="$1"
  rm -rf "$BUILD_DIR"
  echo "Configuring audio.cpp Qwen3-TTS ARM64 (GGML_LLAMAFILE=${llamafile_flag})..."
  cmake -S "$SRC_DIR" -B "$BUILD_DIR" -G Ninja \
    -DCMAKE_TOOLCHAIN_FILE="$ANDROID_NDK_HOME/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI=arm64-v8a \
    -DANDROID_PLATFORM=android-31 \
    -DANDROID_STL=c++_static \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_C_FLAGS="-O3 -march=armv8.2-a+fp16+dotprod -D_GNU_SOURCE" \
    -DCMAKE_CXX_FLAGS="-O3 -march=armv8.2-a+fp16+dotprod -D_GNU_SOURCE" \
    -DCMAKE_EXE_LINKER_FLAGS="-Wl,-z,max-page-size=16384 -Wl,-z,common-page-size=16384" \
    -DCMAKE_SHARED_LINKER_FLAGS="-Wl,-z,max-page-size=16384 -Wl,-z,common-page-size=16384" \
    -DBUILD_SHARED_LIBS=OFF \
    -DGGML_STATIC=ON \
    -DGGML_BACKEND_DL=OFF \
    -DGGML_NATIVE=OFF \
    -DGGML_OPENMP=OFF \
    -DGGML_LLAMAFILE="${llamafile_flag}" \
    -DENGINE_ENABLE_NATIVE_CPU=OFF \
    -DENGINE_ENABLE_OPENMP=OFF \
    -DENGINE_ENABLE_LLAMAFILE="${llamafile_flag}" \
    -DENGINE_ENABLE_NEON=ON \
    -DENGINE_ENABLE_CUDA=OFF \
    -DENGINE_ENABLE_HIP=OFF \
    -DENGINE_ENABLE_VULKAN=OFF \
    -DENGINE_ENABLE_WEBGPU=OFF \
    -DENGINE_ENABLE_SYCL=OFF \
    -DENGINE_ENABLE_METAL=OFF \
    -DENGINE_ENABLE_RKNN=OFF \
    -DENGINE_ENABLE_CPU_ALL_VARIANTS=OFF \
    -DENGINE_BUILD_TESTS=OFF \
    -DENGINE_BUILD_EXTENDED_TESTS=OFF \
    -DENGINE_BUILD_MODEL_TESTS=OFF \
    -DENGINE_BUILD_EXAMPLES=OFF \
    -DAUDIOCPP_DEPLOYMENT_BUILD=ON \
    -DAUDIOCPP_MODEL_SET=custom \
    -DAUDIOCPP_MODELS=qwen3_tts,voxcpm2 \
    -DAUDIOCPP_STATIC_ESPEAK=OFF \
    -DAUDIOCPP_BUILD_NATIVE_MODEL_MANAGER=OFF \
    -DAUDIOCPP_BUILD_C_API=OFF \
    -DAUDIOCPP_VERSION="${AUDIO_REF}" && \
  cmake --build "$BUILD_DIR" --target audiocpp_cli -j"$(nproc)"
}

if ! configure_and_build_qwen3 "$ENABLE_LLAMAFILE"; then
  if [ "$ENABLE_LLAMAFILE" = "ON" ]; then
    echo "WARN: Build with GGML_LLAMAFILE=ON failed; falling back to GGML_LLAMAFILE=OFF" >&2
    configure_and_build_qwen3 "OFF"
  else
    exit 1
  fi
fi

CLI_BIN="$(find "$BUILD_DIR/bin" -maxdepth 2 -type f -name "audiocpp_cli" | head -n 1 || true)"
if [ -z "$CLI_BIN" ] || [ ! -f "$CLI_BIN" ]; then
  echo "ERROR: audiocpp_cli binary not produced" >&2
  exit 1
fi

OUT_SO="$OUT_DIR/libaudiocpp_cli.so"
cp -f "$CLI_BIN" "$OUT_SO"

STRIP_BIN="$(find "$ANDROID_NDK_HOME/toolchains/llvm/prebuilt" -name llvm-strip 2>/dev/null | head -n 1 || true)"
if [ -n "$STRIP_BIN" ]; then
  "$STRIP_BIN" "$OUT_SO" || true
fi

chmod 755 "$OUT_SO"
ls -lh "$OUT_SO"

# Verify ELF64 AArch64 PT_LOAD >= 16KB (0x4000) alignment
python3 - "$OUT_SO" << 'PY_VERIFY'
import struct, sys

path = sys.argv[1]
data = open(path, "rb").read()
assert data[:4] == b"\x7fELF" and data[4] == 2, f"{path} is not ELF64"
e_machine = struct.unpack_from("<H", data, 18)[0]
assert e_machine == 183, f"{path} is not AArch64 (e_machine={e_machine})"
off, = struct.unpack_from("<Q", data, 32)
sz, n = struct.unpack_from("<HH", data, 54)
aligns = [
    struct.unpack_from("<Q", data, off + i * sz + 48)[0]
    for i in range(n)
    if struct.unpack_from("<I", data, off + i * sz)[0] == 1
]
bad = [hex(a) for a in aligns if a < 0x4000]
assert aligns and not bad, f"{path} PT_LOAD align < 16KB: {bad}"
assert b"qwen3_tts" in data, f"{path} missing qwen3_tts model symbols"
assert b"voxcpm2" in data, f"{path} missing voxcpm2 model symbols"
print(f"OK {path} ELF64 AArch64 PT_LOAD aligns={[hex(a) for a in aligns]}")
PY_VERIFY
