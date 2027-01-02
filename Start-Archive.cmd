@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>&1
if errorlevel 1 goto try_python
py -3 run_archive.py %*
goto finish
:try_python
where python >nul 2>&1
if errorlevel 1 (
  echo Python 3.10 or newer is required. Install it, then run this file again.
  pause
  exit /b 1
)
python run_archive.py %*
:finish
if errorlevel 1 (
  pause
  exit /b 1
)
