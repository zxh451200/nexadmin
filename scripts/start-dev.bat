@echo off
rem Windows 双击入口：一键构建并启动前后端；逻辑在 start-dev.mjs
cd /d "%~dp0.."
node "%~dp0start-dev.mjs" %*
