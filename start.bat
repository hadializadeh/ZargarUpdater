@echo off
chcp 65001 >nul
title Zargar Updater (dev server)
cd /d "%~dp0"
if not exist node_modules (
  echo Installing packages ^(first run only^)...
  call npm install
)
call npm start
