#Requires -Version 5.1
<#
.SYNOPSIS
    Installe le demarrage de Docker, Keycloak et PATTOOL avec Windows.

.DESCRIPTION
    A lancer une fois sur PAT-DESKTOP par un administrateur.
    Cree une tache "Au demarrage" qui tourne meme si personne n'ouvre de session.
    Aucun mot de passe n'est demande. La tache s'execute avec le compte
    administrateur qui lance cet installateur. Son profil Windows est
    C:\Users\desch, la ou Docker est installe.
#>

$ErrorActionPreference = 'Stop'

$TaskName = 'PAT-DESKTOP-Startup'
$ScriptPath = 'D:\pattool\start-pat-desktop.ps1'
$InstallLog = 'D:\pattool\logs\install-pat-desktop-startup.log'

function Write-InstallLog {
    param([string]$Message)
    $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    Write-Host $line
    try {
        $dir = Split-Path -Parent $InstallLog
        if (-not (Test-Path -LiteralPath $dir)) {
            New-Item -ItemType Directory -Path $dir -Force | Out-Null
        }
        $utf8 = New-Object System.Text.UTF8Encoding $false
        [System.IO.File]::AppendAllText($InstallLog, $line + [Environment]::NewLine, $utf8)
    } catch {
        Write-Host $_.Exception.Message
    }
}

try {
    if ($env:COMPUTERNAME -ne 'PAT-DESKTOP') {
        throw "Cet installateur se lance sur PAT-DESKTOP. Cette machine est $env:COMPUTERNAME."
    }
    if (-not (Test-Path -LiteralPath $ScriptPath)) {
        throw "Introuvable : $ScriptPath"
    }

    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    $isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if (-not $isAdmin) {
        throw "Droits administrateur absents. Relance D:\pattool\install-pat-desktop-startup.bat"
    }

    Write-InstallLog 'Installation du demarrage PAT-DESKTOP'
    Write-InstallLog "Installe par : $env:USERDOMAIN\$env:USERNAME"
    Write-InstallLog 'La tache part environ 45 secondes apres le boot, meme sans ouverture de session.'
    $runAs = "$env:USERDOMAIN\$env:USERNAME"
    Write-InstallLog "Elle s'execute avec le compte $runAs, sans demander de mot de passe."
    Write-InstallLog 'Le profil de ce compte est C:\Users\desch, la ou Docker est installe.'

    $sid = $identity.User.Value
    $taskXml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Demarre Docker, vibrant_napier, Keycloak et PATTOOL au boot de PAT-DESKTOP.</Description>
  </RegistrationInfo>
  <Triggers>
    <BootTrigger>
      <Enabled>true</Enabled>
      <Delay>PT45S</Delay>
    </BootTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>$sid</UserId>
      <LogonType>S4U</LogonType>
      <RunLevel>HighestAvailable</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <Enabled>true</Enabled>
    <ExecutionTimeLimit>PT20M</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe</Command>
      <Arguments>-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$ScriptPath"</Arguments>
      <WorkingDirectory>D:\pattool</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
"@
    Unregister-ScheduledTask -TaskName 'PAT-DESKTOP Startup' -Confirm:$false -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Register-ScheduledTask -TaskName $TaskName -Xml $taskXml -Force | Out-Null
    Write-InstallLog "Tache enregistree pour $runAs ($sid)"

    $task = Get-ScheduledTask -TaskName $TaskName
    Write-InstallLog "Tache installee : $($task.TaskName)"
    Write-InstallLog "Compte d'execution : $($task.Principal.UserId)"
    Write-InstallLog "Etat : $($task.State)"
    Write-InstallLog 'Lancement de Docker, Keycloak et PATTOOL maintenant...'
    Start-ScheduledTask -TaskName $TaskName
    Write-InstallLog 'Tache lancee. Journal d''execution : D:\pattool\logs\pat-desktop-startup.log'
    exit 0
} catch {
    Write-InstallLog "ERREUR : $($_.Exception.Message)"
    exit 1
}
