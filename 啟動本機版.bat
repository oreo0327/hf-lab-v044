@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto python
start "" "http://localhost:8040/"
node serve.cjs
goto end
:python
where py >nul 2>nul
if errorlevel 1 goto missing
start "" "http://localhost:8040/"
py -m http.server 8040 --bind 127.0.0.1 --directory website
goto end
:missing
echo Please install Node.js, or run Python http.server from the website folder.
:end
pause
