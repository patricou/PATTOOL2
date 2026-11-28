@echo off
cd /d "%~dp0"
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Demande des droits administrateur...
    echo Accepte la fenetre Windows qui demande l'autorisation.
    powershell.exe -NoProfile -Command "Start-Process -Verb RunAs -FilePath '%~f0'"
    echo.
    echo L'installation continue dans la fenetre Administrateur.
    pause
    exit /b
)
echo Fenetre administrateur ouverte. Ne pas fermer.
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-pat-desktop-startup.ps1"
echo.
echo Code de sortie : %ERRORLEVEL%
echo Journal : D:\pattool\logs\install-pat-desktop-startup.log
pause
