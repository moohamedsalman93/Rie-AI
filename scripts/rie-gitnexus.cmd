@echo off
setlocal
rem LadybugDB full-text search needs the OpenSSL DLLs shipped with Git for Windows.
for /f "delims=" %%G in ('git --exec-path') do set "GIT_BIN=%%G\..\..\bin"
set "GIT_BIN=%GIT_BIN:/=\%"
for %%B in ("%GIT_BIN%") do set "GIT_BIN=%%~fB"

if exist "%GIT_BIN%\libssl-3-x64.dll" set "PATH=%GIT_BIN%;%PATH%"
cd /d "%~dp0.."
node "%APPDATA%\npm\node_modules\gitnexus\dist\cli\index.js" %*
