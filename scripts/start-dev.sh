#!/bin/sh
# Linux / macOS 命令行入口：一键构建并启动前后端；逻辑在 start-dev.mjs
cd "$(dirname "$0")/.." || exit 1
exec node scripts/start-dev.mjs "$@"
