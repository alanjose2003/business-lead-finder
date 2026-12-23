@echo off
rem Opens the Business Lead Finder desktop app (starts the 5173 dev server if it is not running).
cd /d "%~dp0desktop"
if not exist node_modules call npm install
call npm run dev
