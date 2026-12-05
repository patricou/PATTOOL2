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
                Write-Log "Port $Port is open on $target"
                return $true
            }
        }
        Start-Sleep -Seconds 3
    } while ((Get-Date) -lt $deadline)
    Write-Log "Port $Port is still closed after ${TimeoutSec}s"
    return $false
}

function Test-JavaMatching {
    param([string]$Pattern)
    foreach ($name in @('java.exe', 'javaw.exe')) {
        $procs = @(Get-CimInstance Win32_Process -Filter "Name = '$name'" -ErrorAction SilentlyContinue)
        foreach ($proc in $procs) {
            if ($proc.CommandLine -and $proc.CommandLine -match $Pattern) {
                return $true
            }
        }
    }
    return $false
}

function Stop-PattoolProcess {
    foreach ($name in @('java.exe', 'javaw.exe')) {
        $procs = @(Get-CimInstance Win32_Process -Filter "Name = '$name'" -ErrorAction SilentlyContinue)
        foreach ($proc in $procs) {
            if ($proc.CommandLine -and $proc.CommandLine -match 'pattool-0\.0\.1-SNAPSHOT\.jar') {
                Write-Log "Stopping PATTOOL, PID $($proc.ProcessId)"
                & "$env:SystemRoot\System32\taskkill.exe" /F /T /PID $proc.ProcessId 1>$null 2>$null
            }
        }
    }
    $consoles = @(Get-CimInstance Win32_Process -Filter "Name = 'cmd.exe'" -ErrorAction SilentlyContinue)
    foreach ($proc in $consoles) {
        if ($proc.CommandLine -and $proc.CommandLine -match 'pattoollaunch\.bat') {
            Write-Log "Closing PATTOOL console, PID $($proc.ProcessId)"
            & "$env:SystemRoot\System32\taskkill.exe" /F /T /PID $proc.ProcessId 2>&1 | Out-Null
        }
    }
}

function Test-JarUnlocked {
    $jar = Join-Path $PattoolDir 'pattool-0.0.1-SNAPSHOT.jar'
    try {
        $stream = [System.IO.File]::Open($jar, 'Open', 'ReadWrite', 'None')
        $stream.Close()
        return $true
    } catch {
        return $false
    }
}

function Restart-PattoolWatcher {
    $procs = @(Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue)
    foreach ($proc in $procs) {
        if ($proc.CommandLine -and $proc.CommandLine -match 'watch-pattool-restart\.ps1') {
            Write-Log "Stopping the previous watcher, PID $($proc.ProcessId)"
            & "$env:SystemRoot\System32\taskkill.exe" /F /T /PID $proc.ProcessId 2>&1 | Out-Null
        }
    }
    Start-Sleep -Seconds 3
    Write-Log 'Starting the PATTOOL restart watcher'
    Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
        -WindowStyle Hidden `
        -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'D:\pattool\watch-pattool-restart.ps1' | Out-Null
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
        Write-Log 'Windows service com.docker.service was not found'
        return
    }
    if ($svc.Status -eq 'Running') {
        Write-Log 'Service com.docker.service is already running'
        return
    }
    Write-Log 'Starting service com.docker.service'
    try {
        Start-Service -Name 'com.docker.service' -ErrorAction Stop
        $svc.WaitForStatus('Running', (New-TimeSpan -Seconds 60))
        Write-Log 'Service com.docker.service is running'
    } catch {
        Write-Log "Docker service did not start: $($_.Exception.Message)"
    }
}

function Start-DockerDesktop {
    Start-DockerService
    $running = Get-Process -Name 'Docker Desktop' -ErrorAction SilentlyContinue
    if ($running) {
        Write-Log 'Docker Desktop is already running'
        return
    }
    if (-not (Test-Path -LiteralPath $DockerDesktop)) {
        Write-Log "Docker Desktop was not found: $DockerDesktop"
        return
    }
    Write-Log 'Starting Docker Desktop'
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
            Write-Log 'Waiting for the Docker engine...'
        }
        Start-Sleep -Seconds 5
    }
    if ($ready) {
        Write-Log 'Docker engine is ready'
    } else {
        Write-Log 'Docker engine is still unavailable after 4 minutes'
    }
    return $ready
}

function Get-NativeText {
    param($Output)
    $parts = @()
    foreach ($item in @($Output)) {
        if ($null -eq $item) { continue }
        if ($item -is [System.Management.Automation.ErrorRecord]) {
            $message = $item.Exception.Message
            if (-not $message) { $message = "$item" }
            $parts += $message
        } else {
            $parts += "$item"
        }
    }
    return (($parts -join ' ') -replace '\s+', ' ').Trim()
}

function Start-VibrantNapier {
    Write-Log "Starting container $ContainerName"
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $startOut = Get-NativeText (& $script:DockerCli start $ContainerName 2>&1)
        Write-Log ("docker start {0} (code {1}): {2}" -f $ContainerName, $LASTEXITCODE, $startOut)
        if ($LASTEXITCODE -ne 0) {
            $names = Get-NativeText (& $script:DockerCli ps -a --format '{{.Names}}' 2>&1)
            Write-Log ("Containers present: {0}" -f $names)
            return $false
        }
        & $script:DockerCli update --restart unless-stopped $ContainerName 1>$null 2>$null
        if ($LASTEXITCODE -eq 0) {
            Write-Log "$ContainerName will restart with Docker"
        }
    } finally {
        $ErrorActionPreference = $previous
    }

    $deadline = (Get-Date).AddSeconds(60)
    do {
        $state = & $script:DockerCli inspect -f '{{.State.Running}}' $ContainerName 2>$null
        if ($state -eq 'true') {
            Write-Log "$ContainerName is running"
            return $true
        }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)

    Write-Log "$ContainerName did not reach the running state"
    return $false
}

function Start-Keycloak {
    if (-not (Test-Path -LiteralPath $KeycloakBat)) {
        Write-Log "Keycloak was not found: $KeycloakBat"
        return
    }
    if (Test-JavaMatching 'keycloak-3\.1\.0\.Final|jboss-modules\.jar') {
        Write-Log 'Keycloak is already running'
        return
    }
    Write-Log 'Starting Keycloak'
    Start-Process -FilePath "$env:SystemRoot\System32\cmd.exe" `
        -WorkingDirectory $KeycloakDir `
        -ArgumentList '/c', 'standalone.bat' | Out-Null
}

function Start-Pattool {
    if (-not (Test-Path -LiteralPath $PattoolBat)) {
        Write-Log "PATTOOL was not found: $PattoolBat"
        return
    }
    if (Test-JavaMatching 'pattool-0\.0\.1-SNAPSHOT\.jar') {
        Write-Log 'PATTOOL is already running'
        return
    }
    $handoff = Join-Path $PattoolDir 'ensure-pattool-session.ps1'
    if (Test-Path -LiteralPath $handoff) {
        & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
            -NoProfile -ExecutionPolicy Bypass -File $handoff
        if ($LASTEXITCODE -eq 2) {
            Write-Log 'PATTOOL is starting in the logged-on session so the Photos share is visible'
            return
        }
    }
    Write-Log 'Starting PATTOOL'
    Start-Process -FilePath "$env:SystemRoot\System32\cmd.exe" `
        -WorkingDirectory $PattoolDir `
        -ArgumentList '/c', 'pattoollaunch.bat' | Out-Null
}

if (-not (Test-Path -LiteralPath $PattoolBat)) {
    Write-Host "Not found: $PattoolBat"
    Write-Host "This script runs on PAT-DESKTOP (drive D:, shared as X:)."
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
    Write-Log 'Startup is already running. This run is skipped.'
    exit 0
}

try {
    Write-Log '--- PAT-DESKTOP startup ---'
    $deployFlag = Join-Path $PattoolDir 'deploy-restart.flag'
    if (Test-Path -LiteralPath $deployFlag) {
        Remove-Item -LiteralPath $deployFlag -Force
        Write-Log 'Releasing the JAR for deployment'
        Stop-PattoolProcess
        $deadline = (Get-Date).AddSeconds(45)
        do {
            if (Test-JarUnlocked) { break }
            Start-Sleep -Seconds 1
        } while ((Get-Date) -lt $deadline)
        Restart-PattoolWatcher
        $done = Join-Path $PattoolDir 'deploy-restart.done'
        if (Test-JarUnlocked) {
            Set-Content -LiteralPath $done -Value 'stopped' -Encoding ASCII
            Write-Log 'JAR is free, watcher restarted'
        } else {
            Set-Content -LiteralPath $done -Value 'stop-failed' -Encoding ASCII
            Write-Log 'The JAR is still locked'
        }
        exit 0
    }
    Restart-PattoolWatcher
    if (-not $NoDelay) {
        Write-Log 'Waiting 15 s before starting the programs'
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
                Write-Log "Port $MongoPort is closed. Restarting container $ContainerName"
                & $script:DockerCli restart $ContainerName 2>&1 | Out-Null
                $portOpen = Wait-TcpPort -Port $MongoPort -TimeoutSec 60
            }
            $mongoReady = [bool]$portOpen
        }
    } else {
        Write-Log 'MongoDB was not started: the Docker engine is not responding'
    }

    $keycloakReady = Wait-TcpPort -Port $KeycloakPort -TimeoutSec 150
    if (-not $keycloakReady) {
        Write-Log 'Keycloak is not responding yet on port 8543. PATTOOL is started anyway.'
    }
    if (-not $mongoReady) {
        Write-Log 'MongoDB is not responding yet. PATTOOL is started anyway.'
    }
    Start-Pattool
    Write-Log '--- Startup sequence finished ---'
} finally {
    if ($acquired) {
        $mutex.ReleaseMutex() | Out-Null
    }
    $mutex.Dispose()
}

exit 0
