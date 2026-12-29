@echo off
rem 本地完整门禁（Windows）：与 scripts/check.sh 对齐。用法: scripts\check.bat [--skip-lint]
setlocal
cd /d "%~dp0\.."

set SKIP_LINT=0
if "%1"=="--skip-lint" set SKIP_LINT=1
if "%1"=="-h" goto :usage
if "%1"=="--help" goto :usage
if not "%1"=="" if "%1" neq "--skip-lint" (
  echo 未知参数: %1（可用 --skip-lint） 1>&2
  exit /b 2
)

echo.
echo ==^> 后端 build / vet / test
go build ./... || exit /b 1
go vet ./... || exit /b 1
go test ./... || exit /b 1

echo.
echo ==^> flowlite build / vet / test
pushd flowlite
go build ./... || (popd & exit /b 1)
go vet ./... || (popd & exit /b 1)
go test ./... || (popd & exit /b 1)
popd

echo.
echo ==^> gofmt
set UNFMT=
for /f "delims=" %%f in ('gofmt -l core modules plugins pkg cmd internal flowlite') do (
  echo 未格式化: %%f 1>&2
  set UNFMT=1
)
if defined UNFMT (
  echo 先运行 gofmt -w 处理以上文件 1>&2
  exit /b 1
)

echo.
echo ==^> i18n 严格检查
go run ./cmd/nexadmin i18n check --strict || exit /b 1

echo.
echo ==^> 前后端契约静态检查
go run ./scripts/contract_check || exit /b 1

echo.
echo ==^> CI 助手单测、迁移三方言一致性与安全门禁单测
where python >nul 2>nul
if errorlevel 1 (
  echo 未找到 python：CI 助手单测、迁移一致性与安全门禁单测依赖 Python，请先安装 1>&2
  exit /b 1
)
python -m unittest discover -s scripts/ci -p "test_*.py" || exit /b 1
python scripts/ci/migration_parity.py || exit /b 1
python -m unittest discover -s scripts/security -p "test_*.py" || exit /b 1

echo.
if "%SKIP_LINT%"=="1" (
  echo ==^> golangci-lint（已跳过）
) else (
  echo ==^> golangci-lint
  where golangci-lint >nul 2>nul
  if errorlevel 1 (
    echo 缺少 golangci-lint，先执行: go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@v2.16.0 1>&2
    exit /b 1
  )
  golangci-lint run --timeout 5m ./... || exit /b 1
  pushd flowlite
  golangci-lint run --timeout 5m ./... || (popd & exit /b 1)
  popd
)

echo.
echo ==^> 前端 typecheck / lint
if not exist web\node_modules (
  echo 前端依赖未安装，先执行: cd web ^&^& npm ci 1>&2
  exit /b 1
)
pushd web
call npm run typecheck || (popd & exit /b 1)
call npm run lint || (popd & exit /b 1)
popd

echo.
echo 全部门禁通过。
exit /b 0

:usage
echo 本地完整门禁：与 CI 的 build/vet/test、i18n、契约、迁移一致性与 lint 对齐。
echo 用法: scripts\check.bat [--skip-lint]
exit /b 0
