@echo off
chcp 65001 >nul
title 超级IP智能体 - 自动构建

echo.
echo ════════════════════════════════════════════════════════
echo   超级IP智能体 - 自动构建
echo ════════════════════════════════════════════════════════
echo.

cd /d "%~dp0"

node scripts/auto-build.js

echo.
echo 按任意键关闭此窗口...
pause >nul
