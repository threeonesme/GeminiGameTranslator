@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
python -B -X utf8 tools\publish.py
if errorlevel 1 echo 未完成发布，请查看上方提示。
pause
