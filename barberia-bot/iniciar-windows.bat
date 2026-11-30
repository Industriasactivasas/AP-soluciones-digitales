@echo off
cd /d "%~dp0"
title Asistente WhatsApp Barberia
if not exist node_modules (
  echo Instalando por primera vez, espera unos minutos...
  call npm install
)
if not exist .env copy .env.example .env
start "" http://localhost:3000
npm start
pause
