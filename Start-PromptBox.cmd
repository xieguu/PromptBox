@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Please install Node.js 24 LTS, then run this file again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Installing PromptBox dependencies...
  call npm ci
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
echo Building PromptBox...
call npm run build
if errorlevel 1 (
  pause
  exit /b 1
)
echo Opening http://127.0.0.1:5173/
echo Keep this window open while using PromptBox. Press Ctrl+C to stop.
call npm run preview -- --open
if errorlevel 1 pause
