#!/bin/sh
# 兼容旧名：一键启动已改名为 scripts/start-dev.command
cd "$(dirname "$0")/.." || exit 1
exec sh scripts/start-dev.sh "$@"
