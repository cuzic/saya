#!/bin/sh
# Saya の tawc fork を、saya-android-build コンテナで組む。
# usage: build-tawc.sh <tawc-fork-dir> [build-app.sh の引数...]
#   既定は emulator 用: --abi=x86_64 --graphics=cpu --no-xwayland
# Gradle・Cargo のキャッシュとデバッグ署名の鍵（~/.android）は Docker ボリュームに置く（鍵が変わると上書きインストールできない）。
set -eu
T=$(cd "$1" && pwd); shift
[ $# -gt 0 ] || set -- --abi=x86_64 --graphics=cpu --no-xwayland
docker run --rm -u "$(id -u):$(id -g)" -e HOME=/home/b \
  -v saya-gradle:/home/b/.gradle -v saya-cargo-reg:/opt/cargo/registry -v saya-avd:/home/b/.android \
  -v "$T:$T" -w "$T" saya-android-build \
  sh -c 'echo "sdk.dir=$ANDROID_HOME" > local.properties && scripts/build-app.sh "$@"' sh "$@"
