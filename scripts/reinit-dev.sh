#!/bin/sh
# NexAdmin 开发态重新初始化：清库、清缓存、删上传，回到初始化向导。
#
# 要恢复成“没初始化过”其实就三件事：删掉库里的表、清掉 nex:* 缓存、删掉
# data/uploads；再抹掉 data/.initialized，重启即进初始化向导。
# 源码、config/config.yaml、data 下其他文件一律不动，所以这里没有任何 git 操作。
#
# 实际清理由 nexadmin-server reinit 完成（--quiet 只打两行摘要），
# 每个数字都是它现读库/目录得到的，不是猜的。
#
# 用法：
#   sh scripts/reinit-dev.sh --dry-run   # 只看会清什么
#   sh scripts/reinit-dev.sh             # 执行（还会问一次 y/N）
#   sh scripts/reinit-dev.sh -h          # 看这段说明

set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"

DRY=0
case "${1:-}" in
  "") ;;
  --dry-run) DRY=1 ;;
  -h|--help)
    sed -n '1,14p' "$0"
    exit 0
    ;;
  *)
    echo "未知参数: $1" >&2
    echo "用法: sh scripts/reinit-dev.sh [--dry-run]" >&2
    exit 2
    ;;
esac
if [ "$#" -gt 1 ]; then
  echo "只接受一个参数，收到: $*" >&2
  exit 2
fi

# 跟 deploy/reinit.sh 一致：优先用已构建的二进制，开发态回退 go run。
if [ -x "$ROOT/nexadmin-server" ]; then
  SERVER="$ROOT/nexadmin-server"
elif [ -x "$ROOT/bin/nexadmin-server" ]; then
  SERVER="$ROOT/bin/nexadmin-server"
elif command -v go >/dev/null 2>&1 && [ -f "$ROOT/go.mod" ]; then
  SERVER="go-run"
else
  echo "找不到 nexadmin-server，也没有 go；先构建: go build -o nexadmin-server ./cmd/server" >&2
  exit 1
fi

if [ "$SERVER" = "go-run" ]; then
  if [ "$DRY" = 1 ]; then
    go run ./cmd/server reinit --quiet --dry-run
  else
    go run ./cmd/server reinit --quiet
  fi
else
  if [ "$DRY" = 1 ]; then
    "$SERVER" reinit --quiet --dry-run
  else
    "$SERVER" reinit --quiet
  fi
fi
