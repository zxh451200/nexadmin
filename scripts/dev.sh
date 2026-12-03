#!/bin/sh
# Linux 入口；逻辑在 dev.mjs
cd "$(dirname "$0")/.." || exit 1
exec node scripts/dev.mjs "$@"
