#!/bin/sh
# 本地完整门禁：与 CI 的 build/vet/test、i18n、契约、迁移一致性与 lint 对齐。
# 用法：sh scripts/check.sh [--skip-lint]
# 注意：首次需已安装前端依赖（cd web && npm ci）；golangci-lint 优先用 PATH，
# 找不到时回退到 $(go env GOPATH)/bin。
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"

SKIP_LINT=0
case "${1:-}" in
  "") ;;
  --skip-lint) SKIP_LINT=1 ;;
  -h|--help)
    sed -n '1,7p' "$0"
    exit 0
    ;;
  *)
    echo "未知参数: $1（可用 --skip-lint）" >&2
    exit 2
    ;;
esac
if [ "$#" -gt 1 ]; then
  echo "只接受一个参数，收到: $*" >&2
  exit 2
fi

step() {
  printf '\n==> %s\n' "$1"
}

step "后端 build / vet / test"
go build ./...
go vet ./...
go test ./...

step "flowlite build / vet / test"
(cd flowlite && go build ./... && go vet ./... && go test ./...)

step "gofmt"
UNFMT=$(gofmt -l core modules plugins pkg cmd internal flowlite)
if [ -n "$UNFMT" ]; then
  echo "以下 Go 文件未格式化，先运行 gofmt -w：" >&2
  echo "$UNFMT" >&2
  exit 1
fi

step "i18n 严格检查"
go run ./cmd/nexadmin i18n check --strict

step "前后端契约静态检查"
go run ./scripts/contract_check

step "CI 助手单测、迁移三方言一致性与安全门禁单测"
PY=""
if command -v python3 >/dev/null 2>&1; then
  PY=python3
elif command -v python >/dev/null 2>&1; then
  PY=python
fi
if [ -z "$PY" ]; then
  echo "未找到 python3 / python：CI 助手单测、迁移一致性与安全门禁单测依赖 Python，请先安装" >&2
  exit 1
fi
"$PY" -m unittest discover -s scripts/ci -p 'test_*.py'
"$PY" scripts/ci/migration_parity.py
"$PY" -m unittest discover -s scripts/security -p 'test_*.py'

if [ "$SKIP_LINT" = 1 ]; then
  step "golangci-lint（已跳过）"
else
  step "golangci-lint"
  LINT=$(command -v golangci-lint 2>/dev/null || true)
  if [ -z "$LINT" ]; then
    GOBIN=$(go env GOPATH)/bin
    if [ -x "$GOBIN/golangci-lint" ]; then
      LINT=$GOBIN/golangci-lint
    fi
  fi
  if [ -z "$LINT" ]; then
    echo "缺少 golangci-lint，先执行: go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@v2.16.0" >&2
    exit 1
  fi
  "$LINT" run --timeout 5m ./...
  (cd flowlite && "$LINT" run --timeout 5m ./...)
fi

step "前端 typecheck / lint"
if [ ! -d web/node_modules ]; then
  echo "前端依赖未安装，先执行: cd web && npm ci" >&2
  exit 1
fi
(cd web && npm run typecheck && npm run lint)

printf '\n全部门禁通过。\n'
