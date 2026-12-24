#!/bin/sh
# NexAdmin 开发态复位：清库、清缓存、删上传，回到初始化向导。
# 注意：本脚本不会代填数据库和管理员，只把环境恢复到“未初始化”。
#
# 要恢复成“没初始化过”其实就三件事：删掉库里的表、清掉 nex:* 缓存、删掉
# data/uploads；再抹掉 data/.initialized，重启即进初始化向导。
# 源码、config/config.yaml、data 下其他文件一律不动，所以这里没有任何 git 操作。
#
# 实际清理由 nexadmin-server reinit 完成（--quiet 只打两行摘要），
# 每个数字都是它现读库/目录得到的，不是猜的。reinit 收尾会把服务自动拉起来
# 占住 8080，而开发态的向导走 Vite（5173），所以本脚本随后把它停掉，
# 8080 留给 start-dev.sh。
#
# 跑之前先 Ctrl-C 停掉 start-dev.sh：它拉起的后端没有 pid 文件，reinit 不去动它，
# 连 --dry-run 都会直接拒绝。
#
# 用法：
#   sh scripts/reset-dev.sh --dry-run   # 只看会清什么
#   sh scripts/reset-dev.sh             # 执行（还会问一次 y/N）
#   sh scripts/reset-dev.sh -h          # 看这段说明

set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"

DRY=0
case "${1:-}" in
  "") ;;
  --dry-run) DRY=1 ;;
  -h|--help)
    sed -n '1,20p' "$0"
    exit 0
    ;;
  *)
    echo "未知参数: $1" >&2
    echo "用法: sh scripts/reset-dev.sh [--dry-run]" >&2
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

server_cmd() {
  if [ "$SERVER" = "go-run" ]; then
    go run ./cmd/server "$@"
  else
    "$SERVER" "$@"
  fi
}

if [ "$DRY" = 1 ]; then
  server_cmd reinit --quiet --dry-run
else
  server_cmd reinit --quiet
  # reinit 收尾会把服务拉起来占住 8080；开发态的向导走 Vite（5173），停掉它给 start-dev.sh 让路。
  server_cmd stop
  echo "下一步：sh scripts/start-dev.sh，向导在 http://localhost:5173/admin/setup"
fi
