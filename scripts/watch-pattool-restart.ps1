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
    $procs = Get-CimInstance Win32_Process -Filter "Name = 'java.exe'" -ErrorAction SilentlyContinue
    foreach ($proc in $procs) {
        if ($proc.CommandLine -and $proc.CommandLine -match 'pattool-0\.0\.1-SNAPSHOT\.jar') {
            $found += $proc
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
    $procs = @(Get-PattoolProcesses)
    foreach ($proc in $procs) {
        Write-Log "Arret de PATTOOL, PID $($proc.ProcessId)"
        Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
    }
    $deadline = (Get-Date).AddSeconds(30)
    do {
        if (-not (Get-PattoolProcesses) -and (Test-JarUnlocked)) {
            Write-Log 'PATTOOL est arrete, le JAR est libre'
            Set-Status 'stopped'
            return
        }
        Start-Sleep -Seconds 1
    } while ((Get-Date) -lt $deadline)
    Write-Log 'PATTOOL n''a pas libere le JAR a temps'
    Set-Status 'stop-failed'
}

function Start-Pattool {
    if (Get-PattoolProcesses) {
        Write-Log 'PATTOOL est deja lance'
        Set-Status 'started'
        return
    }
    Write-Log 'Demarrage de PATTOOL'
    Start-Process -FilePath "$env:SystemRoot\System32\cmd.exe" `
        -WorkingDirectory $Dir `
        -ArgumentList '/c', 'pattoollaunch.bat' | Out-Null
    Set-Status 'started'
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

Write-Log 'Surveillant de redemarrage PATTOOL actif'

try {
    while ($true) {
        if (Test-Path -LiteralPath $CommandFile) {
            $command = ''
            try {
                $command = (Get-Content -LiteralPath $CommandFile -Raw -ErrorAction Stop).Trim().ToLowerInvariant()
            } catch {
                $command = ''
            }
            if ($command) {
                Remove-Item -LiteralPath $CommandFile -Force -ErrorAction SilentlyContinue
                Write-Log "Commande recue : $command"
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
