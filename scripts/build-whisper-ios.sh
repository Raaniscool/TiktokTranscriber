#!/usr/bin/env bash
set -euo pipefail

WHISPER_VERSION="v1.7.5"
BUILD_ROOT="$TMPDIR/transcribely-whisper"
SOURCE_DIR="$BUILD_ROOT/whisper.cpp"
FRAMEWORK_OUT="$GITHUB_WORKSPACE/ios/App/Frameworks/whisper.framework"

if ! command -v cmake >/dev/null 2>&1; then
  brew install cmake
fi

rm -rf "$BUILD_ROOT"
mkdir -p "$BUILD_ROOT"
git clone --depth 1 --branch "$WHISPER_VERSION" https://github.com/ggml-org/whisper.cpp.git "$SOURCE_DIR"

cmake -S "$SOURCE_DIR" -B "$SOURCE_DIR/build-ios-device" -G Xcode \
  -DCMAKE_SYSTEM_NAME=iOS \
  -DCMAKE_OSX_SYSROOT=iphoneos \
  -DCMAKE_OSX_ARCHITECTURES=arm64 \
  -DCMAKE_OSX_DEPLOYMENT_TARGET=16.4 \
  -DCMAKE_XCODE_ATTRIBUTE_SUPPORTED_PLATFORMS=iphoneos \
  -DCMAKE_XCODE_ATTRIBUTE_CODE_SIGNING_ALLOWED=NO \
  -DBUILD_SHARED_LIBS=OFF \
  -DWHISPER_BUILD_EXAMPLES=OFF \
  -DWHISPER_BUILD_TESTS=OFF \
  -DWHISPER_BUILD_SERVER=OFF \
  -DGGML_METAL=ON \
  -DGGML_METAL_EMBED_LIBRARY=ON \
  -DGGML_NATIVE=OFF \
  -DGGML_OPENMP=OFF \
  -DGGML_BLAS_DEFAULT=OFF \
  -DWHISPER_COREML=OFF \
  -DCMAKE_C_FLAGS="-Wno-macro-redefined -Wno-shorten-64-to-32 -Wno-unused-command-line-argument" \
  -DCMAKE_CXX_FLAGS="-Wno-macro-redefined -Wno-shorten-64-to-32 -Wno-unused-command-line-argument"

cmake --build "$SOURCE_DIR/build-ios-device" --config Release --parallel 3

find_library() {
  local name="$1"
  local found
  found="$(find "$SOURCE_DIR/build-ios-device" -type f -name "$name" -print -quit)"
  if [[ -z "$found" ]]; then
    echo "Required Whisper library was not produced: $name" >&2
    exit 1
  fi
  printf '%s' "$found"
}

LIBWHISPER="$(find_library libwhisper.a)"
LIBGGML="$(find_library libggml.a)"
LIBGGML_BASE="$(find_library libggml-base.a)"
LIBGGML_CPU="$(find_library libggml-cpu.a)"
LIBGGML_METAL="$(find_library libggml-metal.a)"
LIBPARAKEET="$(find "$SOURCE_DIR/build-ios-device" -type f -name libparakeet.a -print -quit)"

rm -rf "$FRAMEWORK_OUT"
mkdir -p "$FRAMEWORK_OUT/Headers" "$FRAMEWORK_OUT/Modules"
if [[ -n "$LIBPARAKEET" ]]; then
  libtool -static -o "$FRAMEWORK_OUT/whisper" "$LIBWHISPER" "$LIBPARAKEET" "$LIBGGML" "$LIBGGML_BASE" "$LIBGGML_CPU" "$LIBGGML_METAL"
else
  libtool -static -o "$FRAMEWORK_OUT/whisper" "$LIBWHISPER" "$LIBGGML" "$LIBGGML_BASE" "$LIBGGML_CPU" "$LIBGGML_METAL"
fi

for header in whisper.h parakeet.h; do
  if [[ -f "$SOURCE_DIR/include/$header" ]]; then cp "$SOURCE_DIR/include/$header" "$FRAMEWORK_OUT/Headers/"; fi
done
for header in ggml.h ggml-alloc.h ggml-backend.h ggml-metal.h ggml-cpu.h ggml-blas.h gguf.h; do
  if [[ -f "$SOURCE_DIR/ggml/include/$header" ]]; then cp "$SOURCE_DIR/ggml/include/$header" "$FRAMEWORK_OUT/Headers/"; fi
done

{
  echo 'framework module whisper {'
  for header in whisper.h parakeet.h ggml.h ggml-alloc.h ggml-backend.h ggml-metal.h ggml-cpu.h ggml-blas.h gguf.h; do
    if [[ -f "$FRAMEWORK_OUT/Headers/$header" ]]; then
      echo "  header \"$header\""
    fi
  done
  echo '  link "c++"'
  echo '  link framework "Accelerate"'
  echo '  link framework "Metal"'
  echo '  link framework "Foundation"'
  echo '  export *'
  echo '}'
} > "$FRAMEWORK_OUT/Modules/module.modulemap"

cat > "$FRAMEWORK_OUT/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleExecutable</key><string>whisper</string>
  <key>CFBundleIdentifier</key><string>org.ggml.transcribely.whisper</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>whisper</string>
  <key>CFBundlePackageType</key><string>FMWK</string>
  <key>CFBundleShortVersionString</key><string>1.7.5</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>MinimumOSVersion</key><string>16.4</string>
  <key>CFBundleSupportedPlatforms</key><array><string>iPhoneOS</string></array>
  <key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
</dict>
</plist>
PLIST

test -s "$FRAMEWORK_OUT/whisper"
echo "Built static Whisper framework:"
file "$FRAMEWORK_OUT/whisper"
