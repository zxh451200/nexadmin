@echo off
rem Windows 双击入口；逻辑在 dev.mjs
cd /d "%~dp0.."
node "%~dp0dev.mjs" %*
