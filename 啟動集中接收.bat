@echo off
cd /d "%~dp0"
node receiver\receiver.cjs serve receiver.local.json
pause
