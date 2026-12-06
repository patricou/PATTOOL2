#Requires -Version 5.1
<#
.SYNOPSIS
    Donne a PATTOOL le lecteur X: des photos avant le demarrage de Java.

.DESCRIPTION
    Sur PAT-DESKTOP, X: est \\PAT-NAS-DS923\homes\patricou.
    La tache de demarrage tourne hors session (S4U) et ne voit pas
    les lecteurs reseau ouverts dans la session du bureau.
    Si X: manque ici, ce script relance pattoollaunch.bat dans la
    session ouverte, puis s'arrete avec le code 2.
    Appele avec -AlreadyInteractive, il connecte seulement le partage.
#>
param(
    [switch]$AlreadyInteractive
)

$ErrorActionPreference = 'Continue'

$Share = '\\PAT-NAS-DS923\homes\patricou'
$Drive = 'X:'
$LogFile = 'D:\pattool\logs\pattool-restart.log'
$TaskName = 'PATTOOL-Launch'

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

function Test-PhotosShare {
    $ps = [PowerShell]::Create()
    $null = $ps.AddScript({
        try {
            Get-ChildItem -LiteralPath 'X:\' -Force -ErrorAction Stop | Out-Null
            $true
        } catch {
            $false
        }
    })
    $handle = $ps.BeginInvoke()
    if (-not $handle.AsyncWaitHandle.WaitOne(5000)) {
        $ps.Stop()
        $ps.Dispose()
        return $false
    }
    $result = $false
    try { $result = [bool]$ps.EndInvoke($handle) } catch { $result = $false }
    $ps.Dispose()
    return $result
}

function Connect-PhotosShare {
    if (Test-PhotosShare) {
        Write-Log "Photos share $Drive is already connected"
        return $true
    }
    Write-Log "Connecting $Share as $Drive"
    & "$env:SystemRoot\System32\net.exe" use $Drive /delete /y 1>$null 2>$null
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "$env:SystemRoot\System32\cmd.exe"
    $psi.Arguments = "/c net use $Drive $Share /persistent:yes < nul"
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi
    $null = $proc.Start()
    $finished = $proc.WaitForExit(20000)
    if (-not $finished) {
        try { $proc.Kill() } catch {}
        Write-Log "Connecting $Share timed out"
        return $false
    }
    $text = (($proc.StandardOutput.ReadToEnd() + ' ' + $proc.StandardError.ReadToEnd()) -replace "[\s`0]+", ' ').Trim()
    if ($text) {
        Write-Log $text
    }
    if (Test-PhotosShare) {
        Write-Log "Photos share $Drive is connected"
        return $true
    }
    Write-Log "Photos share $Drive is not available"
    return $false
}

function Get-LoggedOnUser {
    $explorers = @(Get-CimInstance Win32_Process -Filter "Name = 'explorer.exe'" -ErrorAction SilentlyContinue)
    foreach ($proc in $explorers) {
        try {
            $owner = Invoke-CimMethod -InputObject $proc -MethodName GetOwner
            if ($owner.ReturnValue -eq 0 -and $owner.User -and $owner.User -notin @('SYSTEM', 'LOCAL SERVICE', 'NETWORK SERVICE')) {
                if ($owner.Domain) { return "$($owner.Domain)\$($owner.User)" }
                return $owner.User
            }
        } catch {
        }
    }
    try {
        $name = (Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction Stop).UserName
        if ($name) { return $name }
    } catch {
    }
    $raw = @(& "$env:SystemRoot\System32\query.exe" user 2>&1 | ForEach-Object { "$_" })
    foreach ($line in $raw) {
        if ($line -match '^\s*>?\s*([^>\s]\S*)\s+\S+\s+\d+\s+\S+') {
            $user = $Matches[1]
            if ($user -match '^(USERNAME|UTILISATEUR)$') { continue }
            if ($user -notmatch '\\') { $user = "$env:COMPUTERNAME\$user" }
            return $user
        }
    }
    return $null
}

function Stop-KeycloakProcess {
    foreach ($name in @('java.exe', 'javaw.exe')) {
        $procs = @(Get-CimInstance Win32_Process -Filter "Name = '$name'" -ErrorAction SilentlyContinue)
        foreach ($proc in $procs) {
            if ($proc.CommandLine -and $proc.CommandLine -match 'jboss-modules\.jar|keycloak-3\.1\.0\.Final') {
                Write-Log "Stopping Keycloak, PID $($proc.ProcessId)"
                & "$env:SystemRoot\System32\taskkill.exe" /F /T /PID $proc.ProcessId 1>$null 2>$null
            }
        }
    }
    $consoles = @(Get-CimInstance Win32_Process -Filter "Name = 'cmd.exe'" -ErrorAction SilentlyContinue)
    foreach ($proc in $consoles) {
        if ($proc.CommandLine -and $proc.CommandLine -match 'standalone\.bat') {
            Write-Log "Closing Keycloak console, PID $($proc.ProcessId)"
            & "$env:SystemRoot\System32\taskkill.exe" /F /T /PID $proc.ProcessId 1>$null 2>$null
        }
    }
}

function Start-VisibleKeycloak {
    $loggedOn = Get-LoggedOnUser
    if (-not $loggedOn) {
        return
    }
    $taskName = 'KEYCLOAK-Launch'
    $existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if (-not $existing) {
        try {
            $action = New-ScheduledTaskAction `
                -Execute "$env:SystemRoot\System32\cmd.exe" `
                -Argument '/c standalone.bat' `
                -WorkingDirectory 'D:\keycloak-3.1.0.Final\bin'
            $principal = New-ScheduledTaskPrincipal -UserId $loggedOn -LogonType Interactive -RunLevel Limited
            $settings = New-ScheduledTaskSettingsSet `
                -AllowStartIfOnBatteries `
                -DontStopIfGoingOnBatteries `
                -MultipleInstances IgnoreNew `
                -ExecutionTimeLimit ([TimeSpan]::Zero)
            Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Settings $settings -ErrorAction Stop | Out-Null
            Write-Log 'Keycloak window task registered'
        } catch {
            Write-Log "Could not register the Keycloak window task: $($_.Exception.Message)"
            return
        }
    }
    Stop-KeycloakProcess
    Start-Sleep -Seconds 2
    & "$env:SystemRoot\System32\schtasks.exe" /End /TN $taskName 1>$null 2>$null
    try {
        Start-ScheduledTask -TaskName $taskName -ErrorAction Stop
        Write-Log 'Keycloak window is opening on the desktop'
    } catch {
        Write-Log "Keycloak window did not open: $($_.Exception.Message)"
    }
}

if (-not $AlreadyInteractive) {
    Start-VisibleKeycloak
}

if ($AlreadyInteractive) {
    $deadline = (Get-Date).AddSeconds(15)
    do {
        if (Test-PhotosShare) {
            Write-Log "Photos share $Drive is already connected"
            exit 0
        }
        Start-Sleep -Seconds 3
    } while ((Get-Date) -lt $deadline)
    Connect-PhotosShare | Out-Null
    exit 0
}

if (Test-PhotosShare) {
    Write-Log "Photos share $Drive is visible in this session"
    exit 0
}

$loggedOn = Get-LoggedOnUser

if ($loggedOn) {
    Write-Log "Photos share is missing in this session. Starting PATTOOL in the session of $loggedOn"
    $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $existing) {
        try {
            $action = New-ScheduledTaskAction `
                -Execute "$env:SystemRoot\System32\cmd.exe" `
                -Argument '/c D:\pattool\pattoollaunch.bat interactive' `
                -WorkingDirectory 'D:\pattool'
            $principal = New-ScheduledTaskPrincipal -UserId $loggedOn -LogonType Interactive -RunLevel Limited
            $settings = New-ScheduledTaskSettingsSet `
                -AllowStartIfOnBatteries `
                -DontStopIfGoingOnBatteries `
                -MultipleInstances IgnoreNew `
                -ExecutionTimeLimit ([TimeSpan]::Zero)
            Register-ScheduledTask -TaskName $TaskName -Action $action -Principal $principal -Settings $settings -ErrorAction Stop | Out-Null
            Write-Log 'Interactive launch task registered'
        } catch {
            Write-Log "Could not register the launch task: $($_.Exception.Message)"
        }
    }
    $started = $false
    & "$env:SystemRoot\System32\schtasks.exe" /End /TN $TaskName 1>$null 2>$null
    Start-Sleep -Seconds 1
    try {
        Start-ScheduledTask -TaskName $TaskName -ErrorAction Stop
        $started = $true
        Write-Log 'Interactive launch task started'
    } catch {
        Write-Log "Start-ScheduledTask failed: $($_.Exception.Message)"
        $runOut = @(& "$env:SystemRoot\System32\schtasks.exe" /Run /TN $TaskName 2>&1 | ForEach-Object { "$_" })
        $runText = (($runOut -join ' ') -replace "[\s`0]+", ' ').Trim()
        Write-Log "schtasks /Run: $runText (code $LASTEXITCODE)"
        if ($LASTEXITCODE -eq 0) { $started = $true }
    }
    if ($started) { exit 2 }
} else {
    Write-Log 'No one is logged on PAT-DESKTOP. Connecting Photos in this session.'
}

Connect-PhotosShare | Out-Null
exit 0
