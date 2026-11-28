#Requires -Version 5.1
<#
.SYNOPSIS
    Demarre Docker Desktop, le conteneur vibrant_napier, Keycloak et PATTOOL.

.DESCRIPTION
    Script prevu pour PAT-DESKTOP.
    Sur cette machine les programmes sont sur D:\.
    Depuis les autres PC, ce disque est le partage X: (\\Pat-desktop\d).

    Ordre :
      1. Docker Desktop
      2. Conteneur vibrant_napier (MongoDB)
      3. Keycloak
      4. PATTOOL, une fois MongoDB et Keycloak joignables

    Une application deja lancee n'est pas relancee.
    Journal : D:\pattool\logs\pat-desktop-startup.log

.PARAMETER NoDelay
    Saute l'attente initiale. Utilise pour un lancement manuel.
    Au demarrage de la session, l'attente laisse le bureau s'ouvrir.
#>
param(
    [switch]$NoDelay
)

$ErrorActionPreference = 'Continue'

$PattoolDir = 'D:\pattool'
$PattoolBat = Join-Path $PattoolDir 'pattoollaunch.bat'
$KeycloakDir = 'D:\keycloak-3.1.0.Final\bin'
$KeycloakBat = Join-Path $KeycloakDir 'standalone.bat'
$DockerDesktop = 'C:\Program Files\Docker\Docker\Docker Desktop.exe'
$ContainerName = 'vibrant_napier'
$MongoPort = 27018
$KeycloakPort = 8543
$LogFile = Join-Path $PattoolDir 'logs\pat-desktop-startup.log'

$script:DockerCli = 'C:\Program Files\Docker\Docker\resources\bin\docker.exe'

function Write-Log {
    param([string]$Message)
    $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    Write-Host $line
    try {
        $dir = Split-Path -Parent $LogFile
        if (-not (Test-Path -LiteralPath $dir)) {
            New-Item -ItemType Directory -Path $dir -Force | Out-Null
        }
        $utf8 = New-Object System.Text.UTF8Encoding $false
        [System.IO.File]::AppendAllText($LogFile, $line + [Environment]::NewLine, $utf8)
    } catch {
        Write-Host $_.Exception.Message
    }
}

function Test-TcpPort {
    param(
        [string]$HostName,
        [int]$Port,
        [int]$TimeoutMs = 800
    )
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $client.BeginConnect($HostName, $Port, $null, $null)
        if (-not $iar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)) {
            return $false
        }
        $client.EndConnect($iar) | Out-Null
        return $true
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Wait-TcpPort {
    param(
        [int]$Port,
        [int]$TimeoutSec,
        [string[]]$Hosts = @('127.0.0.1', '192.168.1.39')
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    do {
        foreach ($target in $Hosts) {
            if (Test-TcpPort -HostName $target -Port $Port) {
                Write-Log "Port $Port ouvert sur $target"
                return $true
            }
        }
        Start-Sleep -Seconds 3
    } while ((Get-Date) -lt $deadline)
    Write-Log "Port $Port toujours ferme apres ${TimeoutSec}s"
    return $false
}

function Test-JavaMatching {
    param([string]$Pattern)
    $procs = Get-CimInstance Win32_Process -Filter "Name = 'java.exe'" -ErrorAction SilentlyContinue
    foreach ($proc in $procs) {
        if ($proc.CommandLine -and $proc.CommandLine -match $Pattern) {
            return $true
        }
    }
    return $false
}

function Resolve-DockerCli {
    if (Test-Path -LiteralPath $script:DockerCli) {
        return $true
    }
    $cmd = Get-Command docker.exe -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) {
        $script:DockerCli = $cmd.Source
        return $true
    }
    return $false
}

function Test-DockerEngine {
    if (-not (Resolve-DockerCli)) {
        return $false
    }
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $script:DockerCli info --format '{{.ServerVersion}}' 1>$null 2>$null
        return ($LASTEXITCODE -eq 0)
    } catch {
        return $false
    } finally {
        $ErrorActionPreference = $previous
    }
}

function Start-DockerService {
    $svc = Get-Service -Name 'com.docker.service' -ErrorAction SilentlyContinue
    if (-not $svc) {
        Write-Log 'Service Windows com.docker.service introuvable'
        return
    }
    if ($svc.Status -eq 'Running') {
        Write-Log 'Service com.docker.service deja actif'
        return
    }
    Write-Log 'Demarrage du service com.docker.service'
    try {
        Start-Service -Name 'com.docker.service' -ErrorAction Stop
        $svc.WaitForStatus('Running', (New-TimeSpan -Seconds 60))
        Write-Log 'Service com.docker.service actif'
    } catch {
        Write-Log "Service Docker non demarre : $($_.Exception.Message)"
    }
}

function Start-DockerDesktop {
    Start-DockerService
    $running = Get-Process -Name 'Docker Desktop' -ErrorAction SilentlyContinue
    if ($running) {
        Write-Log 'Docker Desktop est deja lance'
        return
    }
    if (-not (Test-Path -LiteralPath $DockerDesktop)) {
        Write-Log "Docker Desktop introuvable : $DockerDesktop"
        return
    }
    Write-Log 'Demarrage de Docker Desktop'
    Start-Process -FilePath $DockerDesktop | Out-Null
}

function Wait-DockerEngine {
    $ready = $false
    for ($i = 0; $i -lt 48; $i++) {
        if (Test-DockerEngine) {
            $ready = $true
            break
        }
        if ($i -eq 0 -or (($i % 6) -eq 0)) {
            Write-Log 'Attente du moteur Docker...'
        }
        Start-Sleep -Seconds 5
    }
    if ($ready) {
        Write-Log 'Moteur Docker pret'
    } else {
        Write-Log 'Moteur Docker indisponible apres 4 minutes'
    }
    return $ready
}

function Start-VibrantNapier {
    Write-Log "Demarrage du conteneur $ContainerName"
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $startOut = & $script:DockerCli start $ContainerName 2>&1 | Out-String
        Write-Log ("docker start {0} (code {1}) : {2}" -f $ContainerName, $LASTEXITCODE, $startOut.Trim())
        if ($LASTEXITCODE -ne 0) {
            $names = & $script:DockerCli ps -a --format '{{.Names}}' 2>&1 | Out-String
            Write-Log ("Conteneurs presents : {0}" -f $names.Trim())
            return $false
        }
        & $script:DockerCli update --restart unless-stopped $ContainerName 1>$null 2>$null
        if ($LASTEXITCODE -eq 0) {
            Write-Log "$ContainerName redemarrera avec Docker"
        }
    } finally {
        $ErrorActionPreference = $previous
    }

    $deadline = (Get-Date).AddSeconds(60)
    do {
        $state = & $script:DockerCli inspect -f '{{.State.Running}}' $ContainerName 2>$null
        if ($state -eq 'true') {
            Write-Log "$ContainerName est en cours d'execution"
            return $true
        }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)

    Write-Log "$ContainerName n'est pas passe a l'etat running"
    return $false
}

function Start-Keycloak {
    if (-not (Test-Path -LiteralPath $KeycloakBat)) {
        Write-Log "Keycloak introuvable : $KeycloakBat"
        return
    }
    if (Test-JavaMatching 'keycloak-3\.1\.0\.Final|jboss-modules\.jar') {
        Write-Log 'Keycloak est deja lance'
        return
    }
    Write-Log 'Demarrage de Keycloak'
    Start-Process -FilePath "$env:SystemRoot\System32\cmd.exe" `
        -WorkingDirectory $KeycloakDir `
        -ArgumentList '/c', 'standalone.bat' | Out-Null
}

function Start-Pattool {
    if (-not (Test-Path -LiteralPath $PattoolBat)) {
        Write-Log "PATTOOL introuvable : $PattoolBat"
        return
    }
    if (Test-JavaMatching 'pattool-0\.0\.1-SNAPSHOT\.jar') {
        Write-Log 'PATTOOL est deja lance'
        return
    }
    Write-Log 'Demarrage de PATTOOL'
    Start-Process -FilePath "$env:SystemRoot\System32\cmd.exe" `
        -WorkingDirectory $PattoolDir `
        -ArgumentList '/c', 'pattoollaunch.bat' | Out-Null
}

if (-not (Test-Path -LiteralPath $PattoolBat)) {
    Write-Host "Introuvable : $PattoolBat"
    Write-Host "Ce script s'execute sur PAT-DESKTOP (disque D:, partage X:)."
    exit 1
}

$mutex = New-Object System.Threading.Mutex($false, 'Global\PatDesktopStartup')
$acquired = $false
try {
    $acquired = $mutex.WaitOne(0, $false)
} catch [System.Threading.AbandonedMutexException] {
    $acquired = $true
}
if (-not $acquired) {
    Write-Log 'Demarrage deja en cours, abandon de cette execution.'
    exit 0
}

try {
    Write-Log '--- Demarrage PAT-DESKTOP ---'
    $watcherRunning = $false
    $powershellProcs = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue
    foreach ($proc in $powershellProcs) {
        if ($proc.CommandLine -and $proc.CommandLine -match 'watch-pattool-restart\.ps1') {
            $watcherRunning = $true
        }
    }
    if (-not $watcherRunning) {
        Write-Log 'Demarrage du surveillant de redemarrage PATTOOL'
        Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
            -WindowStyle Hidden `
            -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'D:\pattool\watch-pattool-restart.ps1' | Out-Null
    }
    if (-not $NoDelay) {
        Write-Log 'Attente de 15 s avant de lancer les programmes'
        Start-Sleep -Seconds 15
    }

    Start-Keycloak
    Start-DockerDesktop
    $dockerReady = Wait-DockerEngine
    $mongoReady = $false
    if ($dockerReady) {
        $mongoReady = Start-VibrantNapier
        if ($mongoReady) {
            $portOpen = Wait-TcpPort -Port $MongoPort -TimeoutSec 30
            if (-not $portOpen) {
                Write-Log "Port $MongoPort ferme. Redemarrage du conteneur $ContainerName"
                & $script:DockerCli restart $ContainerName 2>&1 | Out-Null
                $portOpen = Wait-TcpPort -Port $MongoPort -TimeoutSec 60
            }
            $mongoReady = [bool]$portOpen
        }
    } else {
        Write-Log 'MongoDB non demarre : le moteur Docker ne repond pas'
    }

    $keycloakReady = Wait-TcpPort -Port $KeycloakPort -TimeoutSec 150
    if (-not $keycloakReady) {
        Write-Log 'Keycloak ne repond pas encore sur le port 8543. PATTOOL est lance quand meme.'
    }
    if (-not $mongoReady) {
        Write-Log 'MongoDB ne repond pas encore. PATTOOL est lance quand meme.'
    }
    Start-Pattool
    Write-Log '--- Sequence de demarrage terminee ---'
} finally {
    if ($acquired) {
        $mutex.ReleaseMutex() | Out-Null
    }
    $mutex.Dispose()
}

exit 0
