#!/bin/sh
# NexAdmin 开发态「重新初始化」：默认只恢复出厂数据，源码一律不动。
#
# 破坏性脚本，但自身只做「列清单 -> 备份(仅动代码时) -> 确认 -> 执行」：
#   - 默认只清数据：停服 -> 删库内所有表 -> 清缓存 nex:* -> 删 data/uploads -> 删初始化标记 -> 重启；
#   - 代码不动：改了代码也能直接重新初始化，不需要、也不该 git reset；
#   - --with-code 才额外丢弃已跟踪改动并清未跟踪文件（要“跟刚 clone 一样”时才用）；
#   - --all 隐含 --with-code，并连 ignored（node_modules/、bin/、config/config.yaml、data/）一起清；
#   - --code-only 只复位代码，不清数据库；
#   - --dry-run 只列清单，不改动；
#   - 数据部分复用 nexadmin-server reinit，它自己还会再问一次 y/N（生产还要输入库名）。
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
      sed -n '1,18p' "$0"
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

tracked_n=$(git diff --name-only HEAD | wc -l | tr -d ' ')
untracked_n=$(git ls-files --others --exclude-standard | wc -l | tr -d ' ')
ignored_n=$(git ls-files --others --ignored --exclude-standard | wc -l | tr -d ' ')

echo
echo "========== NexAdmin 重新初始化 =========="
echo "仓库：$ROOT"
echo "当前 HEAD：$(git rev-parse --short HEAD) $(git log -1 --format=%s)"
step=0
if [ "$DO_CODE" = 1 ]; then
  step=$((step + 1))
  echo "  $step. 备份代码改动到仓库外的 nexadmin-reset-backup/<时间>/"
fi
if [ "$DO_DATA" = 1 ]; then
  step=$((step + 1))
  echo "  $step. 恢复出厂数据：reinit（停服 -> 删库内所有表 -> 清缓存 nex:* -> 删 data/uploads -> 删初始化标记 -> 重启）"
fi
if [ "$DO_CODE" = 1 ]; then
  step=$((step + 1))
  echo "  $step. 丢弃已跟踪改动：git reset --hard HEAD（$tracked_n 个文件）"
  step=$((step + 1))
  if [ "$CLEAN_ALL" = 1 ]; then
    echo "  $step. 删除未跟踪 + ignored 文件：git clean -fdx（$untracked_n 个未跟踪 + $ignored_n 个 ignored；node_modules/、bin/、config/config.yaml、data/ 会没）"
  else
    echo "  $step. 删除未跟踪文件：git clean -fd（$untracked_n 个；ignored 文件保留）"
  fi
fi
if [ "$DO_CODE" = 0 ]; then
  echo "保留：源码与未跟踪文件全部保留（重新初始化不动代码）"
elif [ "$DO_DATA" = 0 ]; then
  echo "保留：数据库/缓存/上传（--code-only 不动数据）"
else
  echo "保留：ignored 依赖/构建产物（除非 --all）、本脚本自身、数据库备份、reinit 声明保留的 config/密钥/日志/远程对象存储文件"
fi
echo
if [ "$DO_CODE" = 1 ]; then
  echo "--- 代码改动清单（git status --short）---"
  if [ "$tracked_n" -eq 0 ] && [ "$untracked_n" -eq 0 ]; then
    echo "    （无）"
  else
    git status --short | sed 's/^/    /'
  fi
  echo
fi
if [ "$DO_DATA" = 1 ]; then
  echo "--- 数据清理清单（reinit --dry-run）---"
  if [ -f "$ROOT/config/config.yaml" ]; then
    server_cmd reinit --dry-run || echo "    （reinit 预览失败，见上方错误；实际执行时也会因此中止）"
  else
    echo "    config/config.yaml 不存在，跳过：系统还没初始化，没有可恢复出厂的数据。"
  fi
  echo
fi

if [ "$DRY" = 1 ]; then
  echo "（--dry-run：只列清单，未备份、未改动。）"
  exit 0
fi

echo "注意：前台 go run / npm run dev 不会被本脚本停止；reinit 只自动停由 start 启动的服务。"
printf '确认执行以上操作？[y/N] '
IFS= read -r answer || answer=""
if [ "$answer" != "y" ]; then
  echo "已取消，未做任何改动。"
  exit 0
fi

# 备份放在仓库外，git clean 不会碰到它；忽略文件不备份（--all 时尤其提醒）。
if [ "$DO_CODE" = 1 ]; then
  PARENT=$(cd "$ROOT/.." && pwd -P)
  STAMP=$(date '+%Y%m%d-%H%M%S')
  BACKUP_DIR="$PARENT/nexadmin-reset-backup/$STAMP"
  mkdir -p "$BACKUP_DIR"
  printf '%s\n' "$ROOT" > "$BACKUP_DIR/repo.txt"
  git status --short > "$BACKUP_DIR/status.txt"
  git diff --binary HEAD > "$BACKUP_DIR/tracked.patch" || true
  if [ "$untracked_n" -gt 0 ]; then
    git ls-files -z --others --exclude-standard | tar --null -T - -czf "$BACKUP_DIR/untracked.tar.gz"
  fi
  if [ "$CLEAN_ALL" = 1 ]; then
    echo "ignored 文件未备份（体积大且含依赖/本地配置）；--all 删除后需重新 npm install 并重新初始化。" > "$BACKUP_DIR/ignored-note.txt"
  fi
  echo "备份完成：$BACKUP_DIR"
  echo
fi

if [ "$DO_DATA" = 1 ]; then
  echo "--- 复位数据（reinit 自己还会问一次 y/N）---"
  if [ -f "$ROOT/config/config.yaml" ]; then
    # 缓冲输出只为识别 reinit 的「已取消」。
    if ! out=$(server_cmd reinit 2>&1); then
      printf '%s\n' "$out"
      if [ "$DO_CODE" = 1 ]; then
        echo "reinit 失败，已跳过代码复位。" >&2
      else
        echo "reinit 失败，未改动任何东西。" >&2
      fi
      exit 1
    fi
    printf '%s\n' "$out"
    case "$out" in
      *"已取消，未做任何改动"*)
        exit 0
        ;;
    esac
  else
    echo "config/config.yaml 不存在，跳过 reinit。"
  fi
  echo
fi

if [ "$DO_CODE" = 1 ]; then
  echo "--- 复位代码 ---"
  git reset --hard HEAD
  # 脚本自己还是 untracked 时不能被 clean 掉，否则执行到一半文件就没了。
  if [ "$CLEAN_ALL" = 1 ]; then
    git clean -fdx -e scripts/reset-fresh.sh
  else
    git clean -fd -e scripts/reset-fresh.sh
  fi
  echo
fi

if [ "$DO_DATA" = 1 ] && [ "$DO_CODE" = 1 ]; then
  echo "完成。回到未初始化向导后按旧数据库配置重新初始化；如用了 --all，先 cd web && npm install。"
elif [ "$DO_DATA" = 1 ]; then
  echo "完成。数据已恢复出厂，代码改动未动；重启后在初始化向导重新初始化。"
else
  echo "完成。代码已复位，数据库未动；还原备份用 git apply ../nexadmin-reset-backup/<时间>/tracked.patch。"
fi
