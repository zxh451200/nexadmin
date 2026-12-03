#!/bin/sh
# macOS 双击入口；逻辑在 dev.mjs
cd "$(dirname "$0")/.." || exit 1
node scripts/dev.mjs "$@"
