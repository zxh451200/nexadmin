#!/bin/sh
# 兼容旧名：复位脚本已改名为 scripts/reset-dev.sh
cd "$(dirname "$0")/.." || exit 1
exec sh scripts/reset-dev.sh "$@"
