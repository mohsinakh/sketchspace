@echo off
setlocal
cd /d "%~dp0"
set "NODE=node.exe"
if exist "runtime\node.exe" set "NODE=%~dp0runtime\node.exe"
echo Sketchspace: http://localhost:3000/
echo Keep this window open while using Sketchspace.
"%NODE%" "node_modules\vinext\dist\cli.js" dev --host localhost --port 3000 --strictPort
if errorlevel 1 pause
