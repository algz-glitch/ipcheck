@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "RUNTIME="
for %%I in (node.exe) do set "RUNTIME=%%~$PATH:I"
if not defined RUNTIME if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "RUNTIME=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined RUNTIME if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" set "RUNTIME=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not defined RUNTIME (
  echo Node.js 22.15+ required. https://nodejs.org/
  pause
  exit /b 1
)
"%RUNTIME%" --use-system-ca "%~dp0verify.cjs" --open
pause
