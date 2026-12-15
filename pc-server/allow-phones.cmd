@echo off
rem Lets phones on the office network reach the Atlin app server (port 3000). Click Yes when Windows asks.
net session >nul 2>&1 || (powershell -Command "Start-Process '%~f0' -Verb RunAs" & exit /b)
netsh advfirewall firewall delete rule name="Atlin app server" >nul 2>&1
netsh advfirewall firewall add rule name="Atlin app server" dir=in action=allow protocol=TCP localport=3000 profile=private remoteip=localsubnet
echo.
echo Done. Phones on the office Wi-Fi can now open http://10.0.0.40:3000
pause
