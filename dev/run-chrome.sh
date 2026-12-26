#!/bin/sh
# usage: run-chrome.sh [extra chrome flags...]
export XDG_RUNTIME_DIR=/tmp/xdg WAYLAND_DISPLAY=wayland-1
exec google-chrome --ozone-platform=wayland --no-sandbox --no-first-run --password-store=basic \
  --user-data-dir=${PROFILE:-/tmp/prof} --remote-debugging-port=${CDP_PORT:-9230} "$@" >/tmp/chrome.log 2>&1
