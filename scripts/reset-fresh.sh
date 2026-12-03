#!/bin/sh
# NexAdmin 开发态「重新初始化」：默认只恢复出厂数据，源码一律不动。
#
# 破坏性操作，但脚本只做一件事：把清单和确认摆出来，然后把活交给现成命令。
#   - 默认只清数据：停服 -> 删库内所有表 -> 清缓存 nex:* -> 删 data/uploads -> 删初始化标记 -> 重启；
#   - 代码不动：改了代码也能直接重新初始化，不需要、也不该 git reset；
#   - --with-code 才丢弃已跟踪改动并清未跟踪文件（要“跟刚 clone 一样”时才用）；
#   - --all 隐含 --with-code，并连 ignored（node_modules/、bin/、config/config.yaml、data/）一起清；
#   - --code-only 只复位代码，不动数据库；
#   - --dry-run 只列清单，不改动。
#
# 数据清单与二次确认由 nexadmin-server reinit 自己输出，这里不重复打印；
# 代码部分先确认再备份，取消则整趟什么都不做。
#
# 用法：
#   sh scripts/reset-fresh.sh --dry-run           # 先看会删什么
#   sh scripts/reset-fresh.sh                     # 只清数据，回到初始化向导
#   sh scripts/reset-fresh.sh --with-code         # 另外把代码复位到当前 HEAD
#   sh scripts/reset-fresh.sh --code-only         # 只复位代码，数据库不动
#   sh scripts/reset-fresh.sh --all               # 代码 + 数据 + ignored（危险）

set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"

DRY=0
CLEAN_ALL=0
DO_DATA=1
DO_CODE=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY=1 ;;
    --with-code) DO_CODE=1 ;;
    --all) CLEAN_ALL=1; DO_CODE=1 ;;
    --data-only) DO_DATA=1; DO_CODE=0 ;;
    --code-only) DO_DATA=0; DO_CODE=1 ;;
    -h|--help)
      sed -n '1,20p' "$0"
      exit 0
      ;;
    *)
      echo "未知参数: $arg" >&2
      echo "用法: sh scripts/reset-fresh.sh [--dry-run] [--with-code|--code-only|--data-only] [--all]" >&2
      exit 2
      ;;
  esac
done

if [ "$DO_DATA" = 0 ] && [ "$DO_CODE" = 0 ]; then
  echo "--code-only 与 --data-only 冲突" >&2
  exit 2
fi

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "当前目录不是 git 仓库：$ROOT" >&2
  exit 1
fi
TOP=$(cd "$(git rev-parse --show-toplevel)" && pwd -P)
if [ "$TOP" != "$(cd "$ROOT" && pwd -P)" ]; then
  echo "脚本必须在仓库根运行（当前 git 根是 $TOP）" >&2
  exit 1
fi

# reinit 的调用方式跟 deploy/*.sh 一致：优先二进制，开发态回退 go run。
SERVER=""
if [ -x "$ROOT/nexadmin-server" ]; then
  SERVER="$ROOT/nexadmin-server"
elif [ -x "$ROOT/bin/nexadmin-server" ]; then
  SERVER="$ROOT/bin/nexadmin-server"
elif command -v go >/dev/null 2>&1 && [ -f "$ROOT/go.mod" ]; then
  SERVER="go-run"
else
  echo "找不到 nexadmin-server，也没有 go；请先构建: go build -o nexadmin-server ./cmd/server" >&2
  exit 1
fi
server_cmd() {
  if [ "$SERVER" = "go-run" ]; then
    go run ./cmd/server "$@"
  else
    "$SERVER" "$@"
  fi
}

# reinit 的初始化标记（默认 DataDir 是 data）。
MARKER="$ROOT/data/.initialized"
HAS_CONFIG=0
if [ -f "$ROOT/config/config.yaml" ]; then HAS_CONFIG=1; fi

tracked_n=$(git diff --name-only HEAD | wc -l | tr -d ' ')
untracked_n=$(git ls-files --others --exclude-standard | wc -l | tr -d ' ')

if [ "$DO_CODE" = 0 ]; then
  SCOPE="只清数据（代码保持现状）"
elif [ "$DO_DATA" = 0 ]; then
  SCOPE="只复位代码（数据库不动）"
elif [ "$CLEAN_ALL" = 1 ]; then
  SCOPE="代码 + 数据，连 ignored 一起清"
else
  SCOPE="代码 + 数据"
fi

echo
echo "本次操作"
echo "  仓库  $ROOT"
echo "  当前  $(git rev-parse --short HEAD) $(git log -1 --format=%s)"
echo "  范围  $SCOPE"

if [ "$DO_CODE" = 1 ]; then
  echo
  echo "将丢弃 $tracked_n 个已跟踪改动、删除 $untracked_n 个未跟踪文件"
  if [ "$CLEAN_ALL" = 1 ]; then
    echo "  （--all：ignored 也删，node_modules/、bin/、config/config.yaml、data/ 会一起没）"
  fi
  git status --short -uall | sed 's/^/    /'
  echo "  备份到仓库外 ../nexadmin-reset-backup/<时间>/，可 git apply 还原"
fi

if [ "$DRY" = 1 ]; then
  if [ "$DO_DATA" = 1 ]; then
    if [ "$HAS_CONFIG" = 1 ]; then
      server_cmd reinit --dry-run
    else
      echo "系统还没初始化（没有 config/config.yaml），没有数据要清。"
    fi
  else
    echo
    echo "（--dry-run：只列清单，未做任何改动）"
  fi
  exit 0
fi

# 代码先确认：这样“不想动代码”时整趟都不会执行，不会出现数据清了才发现后悔。
if [ "$DO_CODE" = 1 ]; then
  printf '丢弃以上代码改动？[y/N] '
  IFS= read -r answer || answer=""
  if [ "$answer" != "y" ]; then
    echo "已取消，未做任何改动。"
    exit 0
  fi

  PARENT=$(cd "$ROOT/.." && pwd -P)
  BACKUP_DIR="$PARENT/nexadmin-reset-backup/$(date '+%Y%m%d-%H%M%S')"
  mkdir -p "$BACKUP_DIR"
  printf '%s\n' "$ROOT" > "$BACKUP_DIR/repo.txt"
  git status --short > "$BACKUP_DIR/status.txt"
  git diff --binary HEAD > "$BACKUP_DIR/tracked.patch" || true
  if [ "$untracked_n" -gt 0 ]; then
    git ls-files -z --others --exclude-standard | tar --null -T - -czf "$BACKUP_DIR/untracked.tar.gz"
  fi
  if [ "$CLEAN_ALL" = 1 ]; then
    echo "ignored 文件未备份（含依赖与本地配置），--all 之后需重新 npm install" > "$BACKUP_DIR/ignored-note.txt"
  fi
  echo "备份完成：$BACKUP_DIR"
  echo
fi

# 数据交给 reinit：它自己列清单、自己问 y/N，这里只透传，不复制一份文案。
if [ "$DO_DATA" = 1 ]; then
  if [ "$HAS_CONFIG" = 1 ]; then
    had_marker=0
    if [ -f "$MARKER" ]; then had_marker=1; fi
    if ! server_cmd reinit; then
      echo "reinit 失败，代码未复位；代码改动仍在，备份见上方路径。" >&2
      exit 1
    fi
    # reinit 取消时退出码仍是 0，只能用初始化标记是否还在判断。
    if [ "$had_marker" = 1 ] && [ -f "$MARKER" ]; then
      if [ "$DO_CODE" = 1 ]; then
        echo
        echo "数据未清（在 reinit 那步取消了），代码也未复位。"
      fi
      exit 0
    fi
  else
    echo "系统还没初始化（没有 config/config.yaml），跳过数据清理。"
  fi
  echo
fi

if [ "$DO_CODE" = 1 ]; then
  echo "复位代码到 $(git rev-parse --short HEAD)"
  git reset --hard HEAD
  # 脚本自己若是 untracked，不能被 clean 掉，否则执行到一半文件就没了。
  if [ "$CLEAN_ALL" = 1 ]; then
    git clean -fdx -e scripts/reset-fresh.sh
  else
    git clean -fd -e scripts/reset-fresh.sh
  fi
  echo
fi

if [ "$DO_DATA" = 1 ] && [ "$DO_CODE" = 1 ]; then
  echo "完成。代码已回到 HEAD，向导已就绪。"
  if [ "$CLEAN_ALL" = 1 ]; then
    echo "（用了 --all：先 cd web && npm install；config/config.yaml 也没了，按向导重新配置。）"
  fi
elif [ "$DO_DATA" = 1 ]; then
  echo "完成。向导已就绪，浏览器打开站点即可重新初始化。"
else
  echo "完成。代码已复位到 HEAD，数据库未动。"
fi
