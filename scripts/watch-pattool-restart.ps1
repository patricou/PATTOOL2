#Requires -Version 5.1
<#
.SYNOPSIS
    Sur PAT-DESKTOP, arrete ou relance PATTOOL quand le deploiement le demande.

.DESCRIPTION
    Le script de deploiement ecrit D:\pattool\restart-pattool.command
    avec stop ou start. Ce surveillant execute la commande puis ecrit
    le resultat dans restart-pattool.status.
#>

$ErrorActionPreference = 'Continue'

$Dir = 'D:\pattool'
$JarName = 'pattool-0.0.1-SNAPSHOT.jar'
$JarPath = Join-Path $Dir $JarName
$CommandFile = Join-Path $Dir 'restart-pattool.command'
$StatusFile = Join-Path $Dir 'restart-pattool.status'
$LogFile = Join-Path $Dir 'logs\pattool-restart.log'

function Write-Log {
    param([string]$Message)
    $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    try {
        $logDir = Split-Path -Parent $LogFile
        if (-not (Test-Path -LiteralPath $logDir)) {
            New-Item -ItemType Directory -Path $logDir -Force | Out-Null
        }
        $utf8 = New-Object System.Text.UTF8Encoding $false
        [System.IO.File]::AppendAllText($LogFile, $line + [Environment]::NewLine, $utf8)
    } catch {
    }
}

function Set-Status {
    param([string]$Value)
    Set-Content -LiteralPath $StatusFile -Value $Value -Encoding ASCII
}

function Get-PattoolProcesses {
    $found = @()
    foreach ($name in @('java.exe', 'javaw.exe')) {
        $procs = @(Get-CimInstance Win32_Process -Filter "Name = '$name'" -ErrorAction SilentlyContinue)
        foreach ($proc in $procs) {
            if ($proc.CommandLine -and $proc.CommandLine -match 'pattool-0\.0\.1-SNAPSHOT\.jar') {
                $found += $proc
            }
        }
    }
    return $found
}

function Test-JarUnlocked {
    try {
        $stream = [System.IO.File]::Open($JarPath, 'Open', 'ReadWrite', 'None')
        $stream.Close()
        return $true
    } catch {
        return $false
    }
}

function Stop-Pattool {
    $who = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $procs = @(Get-PattoolProcesses)
    if ($procs.Count -eq 0) {
        Write-Log "No PATTOOL java process is visible to $who"
    }
    foreach ($proc in $procs) {
        Write-Log "Stopping PATTOOL, PID $($proc.ProcessId)"
                & "$env:SystemRoot\System32\taskkill.exe" /F /T /PID $proc.ProcessId 1>$null 2>$null
    }
    $consoles = @(Get-CimInstance Win32_Process -Filter "Name = 'cmd.exe'" -ErrorAction SilentlyContinue)
    foreach ($proc in $consoles) {
        if ($proc.CommandLine -and $proc.CommandLine -match 'pattoollaunch\.bat') {
            Write-Log "Closing PATTOOL console, PID $($proc.ProcessId)"
            & "$env:SystemRoot\System32\taskkill.exe" /F /T /PID $proc.ProcessId 2>&1 | Out-Null
        }
    }
    $deadline = (Get-Date).AddSeconds(30)
    do {
        if (-not (Get-PattoolProcesses) -and (Test-JarUnlocked)) {
            Write-Log 'PATTOOL is stopped, the JAR is free'
            Set-Status 'stopped'
            return
        }
        Start-Sleep -Seconds 1
    } while ((Get-Date) -lt $deadline)
    Write-Log 'PATTOOL did not release the JAR in time'
    Set-Status 'stop-failed'
}

function Start-Pattool {
    if (Get-PattoolProcesses) {
        Write-Log 'PATTOOL is already running'
        Set-Status 'started'
        return
    }
    $handoff = Join-Path $Dir 'ensure-pattool-session.ps1'
    if (Test-Path -LiteralPath $handoff) {
        & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
            -NoProfile -ExecutionPolicy Bypass -File $handoff
        if ($LASTEXITCODE -eq 2) {
            Write-Log 'PATTOOL is starting in the logged-on session so the Photos share is visible'
            Set-Status 'started'
            return
        }
    }
    Write-Log 'Starting PATTOOL'
    Start-Process -FilePath "$env:SystemRoot\System32\cmd.exe" `
        -WorkingDirectory $Dir `
        -ArgumentList '/c', 'pattoollaunch.bat' | Out-Null
    Set-Status 'started'
}

function Get-InteractiveSessionId {
    $explorers = @(Get-CimInstance Win32_Process -Filter "Name = 'explorer.exe'" -ErrorAction SilentlyContinue)
    foreach ($proc in $explorers) {
        $session = 0
        try { $session = [int]$proc.SessionId } catch { $session = 0 }
        if ($session -gt 0) {
            return $session
        }
    }
    return $null
}

function Test-PattoolOutsideInteractiveSession {
    $sessionId = Get-InteractiveSessionId
    if ($null -eq $sessionId) {
        return $false
    }
    $procs = @(Get-PattoolProcesses)
    if ($procs.Count -eq 0) {
        return $false
    }
    foreach ($proc in $procs) {
        if ([int]$proc.SessionId -ne $sessionId) {
            return $true
        }
    }
    return $false
}

$mutex = New-Object System.Threading.Mutex($false, 'Global\PattoolRestartWatcher')
$acquired = $false
try {
    $acquired = $mutex.WaitOne(0, $false)
} catch [System.Threading.AbandonedMutexException] {
    $acquired = $true
}
if (-not $acquired) {
    exit 0
}

Write-Log 'PATTOOL restart watcher is active'
$script:LastPhotoRestart = [datetime]::MinValue

try {
    while ($true) {
        if (Test-PattoolOutsideInteractiveSession) {
            $elapsed = ((Get-Date) - $script:LastPhotoRestart).TotalSeconds
            if ($elapsed -gt 180) {
                $script:LastPhotoRestart = Get-Date
                Write-Log 'PATTOOL is outside the logged-on session. Restarting so Photos on X: is visible'
                Stop-Pattool
                Start-Pattool
            }
        }
        if (Test-Path -LiteralPath $CommandFile) {
            $command = ''
            try {
                $command = (Get-Content -LiteralPath $CommandFile -Raw -ErrorAction Stop).Trim().ToLowerInvariant()
            } catch {
                $command = ''
            }
            if ($command) {
                Remove-Item -LiteralPath $CommandFile -Force -ErrorAction SilentlyContinue
                Write-Log "Command received: $command"
                if ($command -eq 'stop') {
                    Stop-Pattool
                } elseif ($command -eq 'start') {
                    Start-Pattool
                }
            }
        }
        Start-Sleep -Seconds 2
    }
} finally {
    if ($acquired) {
        $mutex.ReleaseMutex() | Out-Null
    }
    $mutex.Dispose()
}
