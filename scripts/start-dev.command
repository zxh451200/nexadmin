#!/bin/sh
# macOS 双击入口：一键构建并启动前后端；逻辑在 start-dev.mjs
cd "$(dirname "$0")/.." || exit 1
node scripts/start-dev.mjs "$@"
