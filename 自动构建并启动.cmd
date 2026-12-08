@echo off
chcp 65001 >nul
title 超级IP智能体 - 自动构建并启动

echo.
echo ════════════════════════════════════════════════════════
echo   超级IP智能体 - 自动构建并启动
echo   构建后打开日常工作区，已打开时唤起现有窗口
echo ════════════════════════════════════════════════════════
echo.

cd /d "%~dp0"

node scripts/auto-build.js --start
set "taskExit=%errorlevel%"

echo.
echo 按任意键关闭此窗口...
pause >nul
exit /b %taskExit%
