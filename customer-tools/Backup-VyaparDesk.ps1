$ErrorActionPreference = 'Stop'
$Program = Split-Path -Parent $PSScriptRoot
$Data = Join-Path $env:LOCALAPPDATA 'VyaparDesk'
$Config = Join-Path $Data 'settings.env'
$PgBin = Join-Path $Program 'postgresql\bin'
$env:PATH = $PgBin + ';' + (Join-Path $Program 'postgresql\lib') + ';' + $env:PATH
$BackupDir = Join-Path $Data 'backups'
if (!(Test-Path -LiteralPath $Config)) { throw 'VyaparDesk is not installed.' }
New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null

$settings = @{}
foreach ($line in [IO.File]::ReadAllLines($Config)) {
    if (!$line -or $line.TrimStart().StartsWith('#')) { continue }
    $split = $line.IndexOf('=')
    if ($split -gt 0) { $settings[$line.Substring(0,$split)] = $line.Substring($split+1) }
}
$database = [Uri]$settings['DATABASE_URL']
$password = [Uri]::UnescapeDataString($database.UserInfo.Substring($database.UserInfo.IndexOf(':')+1))
$env:PGPASSWORD = $password
$env:PGSSLMODE = 'verify-full'
$env:PGSSLROOTCERT = [Uri]::UnescapeDataString(($database.Query -replace '^.*sslrootcert=([^&]+).*$','$1'))
$env:PGCONNECT_TIMEOUT = '5'
$destination = Join-Path $BackupDir ('VyaparDesk-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.dump')
if (Test-Path -LiteralPath $destination) { throw 'Backup filename already exists; no file was overwritten.' }
try {
    & (Join-Path $PgBin 'pg_dump.exe') -X --no-owner -Fc -h localhost -p 55432 `
        -U vyapardesk_app -d vyapardesk_local -f $destination
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $destination) -or
        (Get-Item -LiteralPath $destination).Length -le 0) {
        throw 'PostgreSQL backup failed; see the protected local logs.'
    }
    & (Join-Path $PgBin 'pg_restore.exe') --list $destination *> $null
    if ($LASTEXITCODE -ne 0) { throw 'Backup archive verification failed.' }
    $hash = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash
    Write-Output "Verified backup created: $destination"
    Write-Output "SHA256: $hash"
} finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:PGSSLMODE -ErrorAction SilentlyContinue
    Remove-Item Env:PGSSLROOTCERT -ErrorAction SilentlyContinue
    Remove-Item Env:PGCONNECT_TIMEOUT -ErrorAction SilentlyContinue
}
