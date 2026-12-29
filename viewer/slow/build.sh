#!/bin/sh
# Makes viewer/assets/slow.wasm from the source code of the Rubber Band Library 3.3.0, which lies beside this script as Debian
# hands it out (sha256 ff6813185ff047abbc48e08ca76d88b22b92928a2ea17dce66f446bcb19a004d). Needs Emscripten, last used in version 3.1.6.
set -e
here=$(cd "$(dirname "$0")" && pwd)
source=$(mktemp -d)
trap 'rm -rf "$source"' EXIT
tar xf "$here/rubberband-3.3.0.tar.xz" -C "$source" --strip-components=1
emcc -O3 -ffast-math -msimd128 -std=c++17 -fno-rtti -I "$source" -o "$here/../assets/slow.wasm" "$here/slow.cpp" \
  --no-entry -sSTANDALONE_WASM -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=2147483648 -sEXPORTED_FUNCTIONS=_malloc,_free
chmod 644 "$here/../assets/slow.wasm"
