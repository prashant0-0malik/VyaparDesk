$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$envFile = Join-Path $projectRoot '.env.docker'

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw 'Docker CLI was not found. Install/start Docker Desktop, then open a new PowerShell window.'
}

docker compose version | Out-Host
if ($LASTEXITCODE -ne 0) {
    throw 'Docker Compose is unavailable. Install/update Docker Desktop with Compose v2, then retry.'
}

docker info --format '{{.ServerVersion}}' | Out-Host
if ($LASTEXITCODE -ne 0) {
    throw 'Docker Engine is not running. Start Docker Desktop, wait for it to say Engine running, then retry.'
}

$portInUse = Get-NetTCPConnection -State Listen -LocalPort 8443 -ErrorAction SilentlyContinue
if ($portInUse) {
    throw 'Local port 8443 is already in use. Nothing was stopped; resolve the port conflict before setup.'
}

if (-not (Test-Path -LiteralPath $envFile)) {
    function New-HexSecret {
        param([int]$ByteCount = 32)
        $bytes = New-Object byte[] $ByteCount
        $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
    }

    $content = @(
        "DJANGO_SECRET_KEY=$(New-HexSecret 64)"
        "POSTGRES_PASSWORD=$(New-HexSecret 32)"
        ''
    ) -join "`n"
    [System.IO.File]::WriteAllText($envFile, $content, [System.Text.UTF8Encoding]::new($false))
    Write-Host 'Created ignored local Docker secrets file; secret values were not displayed.'
}
else {
    Write-Host 'Using the existing ignored local Docker secrets file without displaying its contents.'
}

Push-Location $projectRoot
try {
    docker compose --env-file $envFile up --detach --build
    if ($LASTEXITCODE -ne 0) {
        throw 'Docker Compose did not start cleanly. Inspect status with: docker compose --env-file .env.docker ps'
    }

    Write-Host 'Waiting for the local application health endpoint...'
    $ready = $false
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        $status = & curl.exe --insecure --silent --output NUL --write-out '%{http_code}' --max-time 3 'https://localhost:8443/ready/' 2>$null
        if ($LASTEXITCODE -eq 0 -and $status -eq '200') { $ready = $true; break }
        Start-Sleep -Seconds 2
    }
    if (-not $ready) {
        docker compose --env-file $envFile ps | Out-Host
        throw 'The app did not become ready within two minutes. Preserve volumes; inspect container logs before retrying.'
    }

    Write-Host 'VyaparDesk is responding at https://localhost:8443'
    Write-Host 'Create the first owner account with: docker compose --env-file .env.docker exec backend python manage.py createsuperuser'
    Write-Host 'The first browser visit may show an untrusted local certificate until the local Caddy certificate is trusted.'
}
finally {
    Pop-Location
}
