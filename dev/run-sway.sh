#!/bin/sh
# usage: run-sway.sh  (コンテナ内) — headless sway を起動して待つ
export XDG_RUNTIME_DIR=/tmp/xdg; mkdir -p -m700 $XDG_RUNTIME_DIR
export WLR_BACKENDS=headless WLR_RENDERER=pixman WLR_LIBINPUT_NO_DEVICES=1
exec sway -c /work/dev/sway.conf >/tmp/sway.log 2>&1
