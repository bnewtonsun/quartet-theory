@echo off
title Quartet Workshop
set "START=%~dp0start.ps1"
if not exist "%START%" set "START=%~dp0reader\windows\start.ps1"
if exist "%START%" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%START%"
) else (
  echo Some files are missing. If you opened this inside the ZIP file, choose Extract All first.
  cmd /c exit 1
)
if errorlevel 1 pause
