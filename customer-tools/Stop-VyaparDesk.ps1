$ErrorActionPreference = 'Stop'
$Program = Split-Path -Parent $PSScriptRoot
$Data = Join-Path $env:LOCALAPPDATA 'VyaparDesk'
$Run = Join-Path $Data 'run'
$PgData = Join-Path $Data 'postgresql'
$PgCtl = Join-Path $Program 'postgresql\bin\pg_ctl.exe'

foreach ($name in @('https','backend')) {
    $pidPath = Join-Path $Run ($name + '.pid')
    if (!(Test-Path -LiteralPath $pidPath)) { continue }
    $parts = [IO.File]::ReadAllText($pidPath).Split('|', 3)
    if ($parts.Count -ne 3 -or $parts[0] -notmatch '^\d+$' -or $parts[1] -notmatch '^\d+$') {
        throw "The $name process record is invalid; no process was stopped."
    }
    $process = Get-Process -Id ([int]$parts[0]) -ErrorAction SilentlyContinue
    if ($process) {
        $expectedPath = [IO.Path]::GetFullPath($parts[2])
        $actualPath = [IO.Path]::GetFullPath($process.Path)
        if ($actualPath -ine $expectedPath -or $process.StartTime.ToUniversalTime().Ticks -ne [long]$parts[1]) {
            throw "The saved $name process ID now belongs to a different process; nothing was stopped."
        }
        Stop-Process -Id $process.Id
        $process.WaitForExit(10000) | Out-Null
        if (!$process.HasExited) { throw "The $name process did not stop." }
    }
    Remove-Item -LiteralPath $pidPath
}

if (Test-Path -LiteralPath $PgData) {
    & $PgCtl -D $PgData -m fast -w -t 30 stop | Out-Null
    if ($LASTEXITCODE -ne 0) {
        & $PgCtl -D $PgData status | Out-Null
        if ($LASTEXITCODE -eq 0) { throw 'The VyaparDesk PostgreSQL instance did not stop.' }
    }
}
Write-Output 'VyaparDesk has stopped. Its database files were retained.'
