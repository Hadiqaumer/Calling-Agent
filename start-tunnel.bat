@echo off
title LeadGuard Tunnel
:loop
echo Starting tunnel...
cloudflared.exe tunnel --url http://127.0.0.1:8765 --logfile cloudflared-live.log
echo Tunnel stopped, restarting in 3 seconds...
timeout /t 3
goto loop
