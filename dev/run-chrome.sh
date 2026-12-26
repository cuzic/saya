#!/bin/sh
# usage: run-chrome.sh [extra chrome flags...]   （コンテナ内。製品と同じ config/chrome-flags.conf で起動する）
# 環境変数: WAYLAND_DISPLAY と XDG_RUNTIME_DIR（コンポジタ）、BRIDGE_SOCK、CDP_PORT、PROFILE
exec google-chrome $(sed 's/#.*//' /work/config/chrome-flags.conf) \
  --user-data-dir=${PROFILE:-/tmp/prof} --remote-debugging-port=${CDP_PORT:-9230} "$@" >/tmp/chrome.log 2>&1
