@echo off
cd /d D:\pattool
powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File D:\pattool\watch-pattool-restart.ps1
echo Surveillant de redemarrage lance.
echo Les deploiements peuvent arreter et relancer PATTOOL.
pause
