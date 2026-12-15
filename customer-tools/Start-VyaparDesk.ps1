$ErrorActionPreference = 'Stop'
$Program = Split-Path -Parent $PSScriptRoot
$Data = Join-Path $env:LOCALAPPDATA 'VyaparDesk'
$Config = Join-Path $Data 'settings.env'
$Run = Join-Path $Data 'run'
$Logs = Join-Path $Data 'logs'
$PgData = Join-Path $Data 'postgresql'
$PgBin = Join-Path $Program 'postgresql\bin'
$Python = Join-Path $Program 'runtime\python\python.exe'
$Backend = Join-Path $Program 'backend'
$Server = Join-Path $Program 'customer-tools\serve_local.py'
$Caddy = Join-Path $Program 'caddy.exe'
$Caddyfile = Join-Path $Program 'local-pc.Caddyfile'
$Frontend = Join-Path $Program 'frontend'
$CaddyStorage = Join-Path $Data 'caddy'

function Read-LocalSettings([string]$Path) {
    $values = @{}
    foreach ($line in [IO.File]::ReadAllLines($Path)) {
        if (!$line -or $line.TrimStart().StartsWith('#')) { continue }
        $split = $line.IndexOf('=')
        if ($split -le 0) { throw 'Protected local settings are malformed.' }
        $values[$line.Substring(0, $split)] = $line.Substring($split + 1)
    }
    return $values
}

function Assert-PortFree([int]$Port) {
    if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) {
        throw "Local port $Port is occupied. VyaparDesk did not stop or reuse that process."
    }
}

function Start-TrackedProcess([string]$Name, [string]$Path, [string]$Arguments,
                              [string]$WorkingDirectory) {
    $pidPath = Join-Path $Run ($Name + '.pid')
    if (Test-Path -LiteralPath $pidPath) {
        throw "A prior $Name process record exists. Run Stop-VyaparDesk.ps1 and retry."
    }
    $logSuffix = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
    $process = Start-Process -FilePath $Path -ArgumentList $Arguments -WorkingDirectory $WorkingDirectory `
        -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $Logs ($Name + '-' + $logSuffix + '.out.log')) `
        -RedirectStandardError (Join-Path $Logs ($Name + '-' + $logSuffix + '.err.log'))
    Start-Sleep -Milliseconds 400
    if ($process.HasExited) { throw "$Name failed to start; see its protected local log." }
    $record = '{0}|{1}|{2}' -f $process.Id, $process.StartTime.ToUniversalTime().Ticks, $Path
    [IO.File]::WriteAllText($pidPath, $record, [Text.Encoding]::ASCII)
    return $process.Id
}

try {
    foreach ($path in @($Config, $Caddyfile, $Caddy, $Python, $Server,
                        (Join-Path $PgBin 'pg_ctl.exe'), (Join-Path $PgBin 'pg_isready.exe'))) {
        if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Installation files are incomplete.' }
    }
    if (!(Test-Path -LiteralPath $PgData -PathType Container)) { throw 'Local database is not initialized.' }
    New-Item -ItemType Directory -Path $Run, $Logs -Force | Out-Null
    $settings = Read-LocalSettings $Config
    foreach ($name in @('DJANGO_SECRET_KEY','DATABASE_URL','DJANGO_ENVIRONMENT','DJANGO_DEBUG',
                        'DJANGO_ALLOWED_HOSTS','FRONTEND_ORIGIN','DJANGO_SECURE_SSL_REDIRECT',
                        'DJANGO_SECURE_PROXY_SSL_HEADER','DJANGO_SECURE_HSTS_SECONDS')) {
        if (!$settings.ContainsKey($name)) { throw 'Required protected settings are missing.' }
        [Environment]::SetEnvironmentVariable($name, $settings[$name], 'Process')
    }
    $env:DJANGO_SETTINGS_MODULE = 'config.settings'
    $env:PYTHONDONTWRITEBYTECODE = '1'
    $env:PATH = $PgBin + ';' + (Join-Path $Program 'postgresql\lib') + ';' + $env:PATH
    $env:VYAPARDESK_CADDY_STORAGE = $CaddyStorage
    $env:VYAPARDESK_FRONTEND_ROOT = $Frontend
    # Setup recovery may leave the app's private PostgreSQL instance running.
    # Reuse it only when pg_ctl confirms it belongs to this exact data directory.
    & (Join-Path $PgBin 'pg_isready.exe') -h 127.0.0.1 -p 55432 | Out-Null
    $databaseReady = $LASTEXITCODE -eq 0
    if ($databaseReady) {
        & (Join-Path $PgBin 'pg_ctl.exe') -D $PgData status | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Port 55432 is occupied by a database other than this VyaparDesk instance.' }
    } else {
        Assert-PortFree 55432
    }
    Assert-PortFree 18000
    Assert-PortFree 8443

    $caddyId = Start-TrackedProcess 'https' $Caddy `
        ('run --config "' + $Caddyfile + '" --adapter caddyfile') $Program
    $certificate = Join-Path $CaddyStorage 'certificates\local\localhost\localhost.crt'
    $rootCertificate = Join-Path $CaddyStorage 'pki\authorities\local\root.crt'
    $certReady = $false
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Milliseconds 300
        if ((Test-Path $certificate) -and (Test-Path $rootCertificate)) { $certReady=$true; break }
    }
    if (!$certReady) { throw 'Local HTTPS certificate could not be loaded.' }
    if (!$databaseReady) {
        & (Join-Path $PgBin 'pg_ctl.exe') -D $PgData -l (Join-Path $Logs 'postgres.log') -w -t 30 start | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'The VyaparDesk PostgreSQL instance failed to start.' }
    }
    $pythonId = Start-TrackedProcess 'backend' $Python ('"' + $Server + '"') $Backend

    $ready = $false
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Milliseconds 500
        try {
            $response = Invoke-WebRequest -Uri 'https://localhost:8443/ready/' `
                -UseBasicParsing -TimeoutSec 3
            $body = $response.Content | ConvertFrom-Json
            if ($response.StatusCode -eq 200 -and $body.status -eq 'ready') {
                $ready = $true
                break
            }
        } catch { }
    }
    if (!$ready) { throw 'VyaparDesk readiness check failed; see protected local logs.' }
    Start-Process 'https://localhost:8443/'
    Write-Output 'VyaparDesk is running on this PC: https://localhost:8443/'
} catch {
    Write-Output $_.Exception.Message
    Write-Output 'If a component started, run Stop-VyaparDesk.ps1 before retrying.'
    exit 1
}
