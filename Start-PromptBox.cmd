@echo off
setlocal
cd /d "%~dp0"
call Start-Archive.cmd %*
