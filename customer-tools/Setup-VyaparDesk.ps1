param(
    [string]$ReleaseDirectory = '',
    [switch]$ResumeAfterInitdbPermissionFailure,
    [switch]$ConfirmConsoleReportedInitdbPermissionFailure
)
$ErrorActionPreference = 'Stop'

function Verify-Release([string]$Root) {
    $manifestPath = Join-Path $Root 'release-manifest.json'
    if (!(Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw 'Release manifest is missing.' }
    $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    if ($manifest.product -ne 'VyaparDesk' -or $manifest.kind -ne 'single-pc-local-release') {
        throw 'Release manifest does not describe a VyaparDesk local package.'
    }
    foreach ($entry in $manifest.files) {
        $relative = [string]$entry.path
        if (!$relative -or $relative.Contains('..') -or [IO.Path]::IsPathRooted($relative) -or $relative.Contains(':')) {
            throw 'Release manifest contains an unsafe file path.'
        }
        $path = Join-Path $Root $relative
        if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw 'A release file is missing.' }
        if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ine [string]$entry.sha256) {
            throw "Release integrity check failed: $relative"
        }
    }
    $actual = Get-ChildItem -LiteralPath $Root -Recurse -File | Where-Object {
        $_.Name -ne 'release-manifest.json' -and $_.Name -ne 'release-sha256.txt'
    } | ForEach-Object { $_.FullName.Substring($Root.TrimEnd('\').Length + 1).Replace('\','/') }
    $listed = @($manifest.files | ForEach-Object { [string]$_.path })
    if (@(Compare-Object ($actual | Sort-Object) ($listed | Sort-Object)).Count -ne 0) {
        throw 'Release has unmanifested or missing files.'
    }
}

function New-Password([int]$Bytes = 48) {
    $buffer = [byte[]]::new($Bytes)
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($buffer) } finally { $rng.Dispose() }
    return [Convert]::ToBase64String($buffer).TrimEnd('=').Replace('+','-').Replace('/','_')
}

function Protect-Folder([string]$Path, [string]$Sid) {
    & icacls.exe $Path /inheritance:r /grant:r "*$($Sid):(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' /T /C | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not protect local application data permissions.' }
}

function Set-ChildEnv([hashtable]$Values) {
    foreach ($key in $Values.Keys) { [Environment]::SetEnvironmentVariable($key, [string]$Values[$key], 'Process') }
}

if ([string]::IsNullOrWhiteSpace($ReleaseDirectory)) {
    $ReleaseDirectory = Split-Path -Parent $PSScriptRoot
}
$Release = [IO.Path]::GetFullPath($ReleaseDirectory)
$Program = Join-Path $env:LOCALAPPDATA 'Programs\VyaparDesk'
$Backend = Join-Path $Program 'backend'
$Data = Join-Path $env:LOCALAPPDATA 'VyaparDesk'
$Python = Join-Path $Program 'runtime\python\python.exe'
$PgBin = Join-Path $Program 'postgresql\bin'
$PgData = Join-Path $Data 'postgresql'
$Logs = Join-Path $Data 'logs'
$Run = Join-Path $Data 'run'
$Caddy = Join-Path $Program 'caddy.exe'
$Caddyfile = Join-Path $Program 'local-pc.Caddyfile'
$ServerCertificate = Join-Path $Data 'caddy\certificates\local\localhost\localhost.crt'
$ServerKey = Join-Path $Data 'caddy\certificates\local\localhost\localhost.key'
$RootPem = Join-Path $Data 'caddy\pki\authorities\local\root.crt'
$RootDer = Join-Path $Data 'caddy\pki\authorities\local\root.cer'
$StartedCaddy = $null
$StartedPostgres = $false

try {
    if (![Environment]::Is64BitOperatingSystem -or [Environment]::OSVersion.Version.Build -lt 22000) {
        throw 'This release requires 64-bit Windows 11.'
    }
    $currentIdentity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $currentPrincipal = New-Object Security.Principal.WindowsPrincipal($currentIdentity)
    if ($currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Run setup as the normal Windows user, not from an elevated Administrator window.'
    }
    Verify-Release $Release
    $shortcutPath = Join-Path ([Environment]::GetFolderPath('Desktop')) 'VyaparDesk.lnk'
    if ($ResumeAfterInitdbPermissionFailure) {
        if (!(Test-Path -LiteralPath $Program -PathType Container) -or !(Test-Path -LiteralPath $Data -PathType Container)) {
            throw 'The incomplete-install folders are not present; recovery mode cannot continue.'
        }
        $failedInitLog = Join-Path $Logs 'initdb.log'
        if (!(Test-Path -LiteralPath $failedInitLog -PathType Leaf)) { throw 'The expected failed database-initialization log is missing.' }
        $failureText = [IO.File]::ReadAllText($failedInitLog)
        $logConfirmsFailure = $failureText -match 'could not open file.*bootstrap-password\.txt.*Permission denied'
        if (!$logConfirmsFailure -and !$ConfirmConsoleReportedInitdbPermissionFailure) {
            throw 'Recovery mode is limited to the verified bootstrap-password permission failure.'
        }
        if (!(Test-Path -LiteralPath (Join-Path $Data 'secrets\bootstrap-password.txt') -PathType Leaf)) {
            throw 'The expected temporary bootstrap-password file is missing.'
        }
        if ((Test-Path -LiteralPath (Join-Path $PgData 'PG_VERSION')) -or
            (Test-Path -LiteralPath (Join-Path $Data 'settings.env')) -or
            (Test-Path -LiteralPath (Join-Path $Data 'maintenance.env'))) {
            throw 'Database initialization appears to have progressed; recovery mode will not overwrite it.'
        }
        if (Test-Path -LiteralPath $PgData -PathType Container) {
            if (@(Get-ChildItem -LiteralPath $PgData -Force).Count -gt 0) {
                throw 'The PostgreSQL data folder is not empty; recovery mode will not overwrite it.'
            }
        }
        if (Test-Path -LiteralPath $shortcutPath) { throw 'A desktop shortcut named VyaparDesk already exists; recovery will not overwrite it.' }
        $installedSetup = Join-Path $Program 'customer-tools\Setup-VyaparDesk.ps1'
        if (!(Test-Path -LiteralPath $installedSetup -PathType Leaf)) { throw 'The existing installation payload is incomplete.' }
        # The package has already been copied in the prior attempt. Update only its setup script.
        Copy-Item -LiteralPath (Join-Path $Release 'customer-tools\Setup-VyaparDesk.ps1') -Destination $installedSetup -Force
    } elseif ((Test-Path -LiteralPath $Program) -or (Test-Path -LiteralPath $Data)) {
        throw 'A VyaparDesk install or data folder already exists. Setup will not overwrite it.'
    }
    if (!$ResumeAfterInitdbPermissionFailure -and (Test-Path -LiteralPath $shortcutPath)) {
        throw 'A desktop shortcut named VyaparDesk already exists; setup will not overwrite it.'
    }
    foreach ($port in @(8443,18000,55432)) {
        if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
            throw "Port $port is already in use. Setup did not stop or reuse that process."
        }
    }
    Write-Output 'This installs one local VyaparDesk instance for the current Windows user.'
    Write-Output 'A new private PostgreSQL data directory will be created; existing PostgreSQL is not reused.'
    Write-Output 'Only this PC can reach the app. A VyaparDesk localhost certificate will be trusted for this Windows user.'
    if ((Read-Host 'Type INSTALL to continue') -cne 'INSTALL') { throw 'Setup was cancelled before changes.' }

    New-Item -ItemType Directory -Force -Path $Program, $Data, $Logs, $Run, (Join-Path $Data 'backups'),
        (Join-Path $Data 'secrets'), (Join-Path $Data 'caddy') | Out-Null
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    if (!$ResumeAfterInitdbPermissionFailure) {
        Protect-Folder $Program $sid
        Protect-Folder $Data $sid
        Get-ChildItem -LiteralPath $Release -Force | Copy-Item -Destination $Program -Recurse
    }

    $env:VYAPARDESK_CADDY_STORAGE = Join-Path $Data 'caddy'
    $env:VYAPARDESK_FRONTEND_ROOT = Join-Path $Program 'frontend'
    $env:PYTHONDONTWRITEBYTECODE = '1'
    $StartedCaddy = Start-Process -FilePath $Caddy `
        -ArgumentList ('run --config "' + $Caddyfile + '" --adapter caddyfile') `
        -WorkingDirectory $Program -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $Logs 'setup-caddy.out.log') `
        -RedirectStandardError (Join-Path $Logs 'setup-caddy.err.log')
    $certificateReady = $false
    for ($attempt=0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Milliseconds 500
        if ($StartedCaddy.HasExited) { throw 'Local HTTPS setup failed; review protected setup logs.' }
        if ((Test-Path $ServerCertificate) -and (Test-Path $ServerKey) -and (Test-Path $RootPem)) {
            $certificateReady = $true; break
        }
    }
    if (!$certificateReady) { throw 'Local HTTPS certificate was not created.' }
    $pem = [IO.File]::ReadAllText($RootPem)
    $match = [regex]::Match($pem, '-----BEGIN CERTIFICATE-----(.*?)-----END CERTIFICATE-----', 'Singleline')
    if (!$match.Success) { throw 'Local HTTPS CA certificate is invalid.' }
    $der = [Convert]::FromBase64String(($match.Groups[1].Value -replace '\s',''))
    [IO.File]::WriteAllBytes($RootDer, $der)
    $confirm = Read-Host 'Trust the VyaparDesk certificate for this Windows user only? Type TRUST'
    if ($confirm -cne 'TRUST') { throw 'Certificate trust was declined; setup stopped.' }
    & certutil.exe -user -addstore -f Root $RootDer *> (Join-Path $Logs 'certificate-trust.log')
    if ($LASTEXITCODE -ne 0) { throw 'Could not trust the local certificate for this Windows user.' }
    Stop-Process -Id $StartedCaddy.Id
    $StartedCaddy.WaitForExit(10000) | Out-Null
    if (!$StartedCaddy.HasExited) { throw 'Temporary setup HTTPS process did not stop.' }
    $StartedCaddy = $null

    $pgConfig = Join-Path $PgData 'postgresql.conf'
    $pgDataDir = Join-Path $Data 'postgresql'
    $env:PATH = $PgBin + ';' + (Join-Path $Program 'postgresql\lib') + ';' + $env:PATH
    $bootstrapPassword = New-Password
    $migratorPassword = New-Password
    $appPassword = New-Password
    $bootstrapFile = Join-Path $Data 'secrets\bootstrap-password.txt'
    if (!(Test-Path -LiteralPath $bootstrapFile -PathType Leaf)) {
        $bootstrapStream = [IO.File]::Open($bootstrapFile, [IO.FileMode]::CreateNew,
            [IO.FileAccess]::Write, [IO.FileShare]::None)
        $bootstrapStream.Dispose()
    }
    # Grant direct file access. Directory-only (OI)(CI) ACEs are not valid for initdb's pwfile.
    & icacls.exe $bootstrapFile /inheritance:r /grant:r "*$($sid):F" '*S-1-5-18:F' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not protect the temporary PostgreSQL bootstrap password file.' }
    [IO.File]::WriteAllText($bootstrapFile, $bootstrapPassword + [Environment]::NewLine, [Text.Encoding]::ASCII)
    & (Join-Path $PgBin 'initdb.exe') -D $pgDataDir --username=vyapardesk_setup `
        --auth-local=scram-sha-256 --auth-host=scram-sha-256 --pwfile=$bootstrapFile `
        --encoding=UTF8 --no-locale --no-instructions *> (Join-Path $Logs 'initdb.log')
    if ($LASTEXITCODE -ne 0) { throw 'The private PostgreSQL database could not be initialized; see protected setup log.' }
    $quotePg = { param([string]$p) $p.Replace('\','/').Replace("'","''") }
    $certPath = & $quotePg $ServerCertificate
    $keyPath = & $quotePg $ServerKey
    $conf = "`nlisten_addresses='localhost'`nport=55432`nssl=on`nssl_min_protocol_version='TLSv1.2'`nssl_cert_file='$certPath'`nssl_key_file='$keyPath'`n"
    [IO.File]::AppendAllText($pgConfig, $conf, [Text.Encoding]::ASCII)
    & (Join-Path $PgBin 'pg_ctl.exe') -D $pgDataDir -l (Join-Path $Logs 'postgres.log') -w -t 30 start *> (Join-Path $Logs 'pg-start.log')
    if ($LASTEXITCODE -ne 0) { throw 'The private PostgreSQL database could not be started.' }
    $StartedPostgres = $true

    $rootUrl = [uri]::EscapeDataString($RootPem)
    $query = "sslmode=verify-full&sslrootcert=$rootUrl"
    $bootstrapDsn = "postgresql://vyapardesk_setup:$bootstrapPassword@localhost:55432/postgres?$query"
    $databaseAdminDsn = "postgresql://vyapardesk_setup:$bootstrapPassword@localhost:55432/vyapardesk_local?$query"
    $migratorDsn = "postgresql://vyapardesk_migrator:$migratorPassword@localhost:55432/vyapardesk_local?$query"
    $appDsn = "postgresql://vyapardesk_app:$appPassword@localhost:55432/vyapardesk_local?$query"
    $env:VD_BOOTSTRAP_DSN = $bootstrapDsn
    $env:VD_DATABASE_ADMIN_DSN = $databaseAdminDsn
    $env:VD_MIGRATOR_PASSWORD = $migratorPassword
    $env:VD_APP_PASSWORD = $appPassword
    & $Python (Join-Path $Program 'customer-tools\provision_local_database.py') create *> (Join-Path $Logs 'database-create.log')
    if ($LASTEXITCODE -ne 0) { throw 'The private application database could not be created.' }

    $secretKey = New-Password 64
    $settings = @(
        "DJANGO_ENVIRONMENT=production", "DJANGO_DEBUG=false", "DJANGO_SECRET_KEY=$secretKey",
        'DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1', 'FRONTEND_ORIGIN=https://localhost:8443',
        'DJANGO_SECURE_SSL_REDIRECT=true', 'DJANGO_SECURE_PROXY_SSL_HEADER=HTTP_X_FORWARDED_PROTO,https',
        'DJANGO_SECURE_HSTS_SECONDS=3600', 'DJANGO_DATABASE_CONNECT_TIMEOUT=5',
        'DATABASE_URL=' + $migratorDsn
    )
    [IO.File]::WriteAllLines((Join-Path $Data 'maintenance.env'), $settings, [Text.Encoding]::ASCII)
    [IO.File]::WriteAllText((Join-Path $Data 'settings.env'),
        ($settings[0..8] + @('DATABASE_URL=' + $appDsn) -join [Environment]::NewLine) + [Environment]::NewLine,
        [Text.Encoding]::ASCII)
    Protect-Folder $Data $sid
    $env:DATABASE_URL = $migratorDsn
    $env:DJANGO_ENVIRONMENT = 'production'; $env:DJANGO_DEBUG = 'false'
    $env:DJANGO_SECRET_KEY = $secretKey
    $env:DJANGO_ALLOWED_HOSTS = 'localhost,127.0.0.1'; $env:FRONTEND_ORIGIN = 'https://localhost:8443'
    $env:DJANGO_SECURE_SSL_REDIRECT = 'true'; $env:DJANGO_SECURE_PROXY_SSL_HEADER = 'HTTP_X_FORWARDED_PROTO,https'
    $env:DJANGO_SECURE_HSTS_SECONDS = '3600'; $env:DJANGO_DATABASE_CONNECT_TIMEOUT = '5'
    $env:DJANGO_SETTINGS_MODULE = 'config.settings'; $env:PYTHON_DOTENV_DISABLED = '1'
    Push-Location $Backend
    try {
        & $Python manage.py migrate --noinput *> (Join-Path $Logs 'migrate.log')
        if ($LASTEXITCODE -ne 0) { throw 'Database migrations failed; see protected setup log.' }
        & $Python manage.py check *> (Join-Path $Logs 'django-check.log')
        if ($LASTEXITCODE -ne 0) { throw 'Django startup checks failed; see protected setup log.' }
        & $Python manage.py collectstatic --noinput *> (Join-Path $Logs 'collectstatic.log')
        if ($LASTEXITCODE -ne 0) { throw 'Static assets could not be prepared.' }
    } finally { Pop-Location }
    & $Python (Join-Path $Program 'customer-tools\provision_local_database.py') grant *> (Join-Path $Logs 'database-grants.log')
    if ($LASTEXITCODE -ne 0) { throw 'Runtime database permissions could not be configured.' }
    & $Python (Join-Path $Program 'customer-tools\provision_local_database.py') disable-bootstrap *> (Join-Path $Logs 'bootstrap-disable.log')
    if ($LASTEXITCODE -ne 0) { throw 'Temporary database bootstrap login could not be disabled.' }

    $env:DATABASE_URL = $appDsn
    $env:VD_BACKEND_ROOT = $Backend
    do {
        $ownerUsername = (Read-Host 'Choose the shop-owner login name').Trim()
        $ownerEmail = (Read-Host 'Email address (optional)').Trim()
        $securePassword = Read-Host 'Choose a strong shop-owner password (minimum 12 characters)' -AsSecureString
        $secureConfirm = Read-Host 'Enter the password again' -AsSecureString
        $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
        $confirmPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureConfirm)
        try {
            $ownerPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
            $confirmPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($confirmPointer)
        } finally {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($confirmPointer)
        }
        if ($ownerPassword -cne $confirmPassword) {
            Write-Output 'Passwords did not match. Please try again.'
            $validOwner = $false
        } else {
            $env:VD_OWNER_USERNAME = $ownerUsername
            $env:VD_OWNER_EMAIL = $ownerEmail
            $env:VD_OWNER_PASSWORD = $ownerPassword
            & $Python (Join-Path $Program 'customer-tools\provision_local_database.py') validate-owner *> (Join-Path $Logs 'owner-validation.log')
            $validOwner = $LASTEXITCODE -eq 0
            if (!$validOwner) { Write-Output 'The account details or password do not meet requirements. Please try again.' }
        }
        $confirmPassword = $null
        $securePassword.Dispose()
        $secureConfirm.Dispose()
        if (!$validOwner) {
            $ownerPassword = $null
            Remove-Item Env:\VD_OWNER_PASSWORD -ErrorAction SilentlyContinue
        }
    } while (!$validOwner)
    & $Python (Join-Path $Program 'customer-tools\provision_local_database.py') owner *> (Join-Path $Logs 'owner-create.log')
    if ($LASTEXITCODE -ne 0) { throw 'The shop-owner account could not be created; see protected setup log.' }
    Remove-Item Env:\VD_OWNER_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:\VD_OWNER_USERNAME -ErrorAction SilentlyContinue
    Remove-Item Env:\VD_OWNER_EMAIL -ErrorAction SilentlyContinue
    $ownerPassword = $null
    $bootstrapPassword = $null
    $migratorPassword = $null
    $appPassword = $null
    $secretKey = $null
    Remove-Item Env:\VD_BOOTSTRAP_DSN -ErrorAction SilentlyContinue
    Remove-Item Env:\VD_DATABASE_ADMIN_DSN -ErrorAction SilentlyContinue
    Remove-Item Env:\VD_MIGRATOR_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:\VD_APP_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:\DATABASE_URL -ErrorAction SilentlyContinue
    Remove-Item Env:\DJANGO_SECRET_KEY -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $bootstrapFile
    & (Join-Path $PgBin 'pg_ctl.exe') -D $pgDataDir -m fast -w -t 30 stop *> (Join-Path $Logs 'pg-stop.log')
    if ($LASTEXITCODE -ne 0) { throw 'Private PostgreSQL did not stop after setup.' }
    $StartedPostgres = $false

    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $shortcut.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $Program 'customer-tools\Start-VyaparDesk.ps1') + '"'
    $shortcut.WorkingDirectory = $Program
    $shortcut.Save()
    Write-Output 'Setup finished. Starting the application for its first health check.'
    $startScript = Join-Path $Program 'customer-tools\Start-VyaparDesk.ps1'
    $starter = Start-Process -FilePath (Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe') `
        -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File "' + $startScript + '"') `
        -PassThru -Wait -WindowStyle Hidden
    if ($starter.ExitCode -ne 0) { throw 'Installation completed but startup verification failed.' }
} catch {
    if ($StartedCaddy -and !$StartedCaddy.HasExited) { Stop-Process -Id $StartedCaddy.Id -ErrorAction SilentlyContinue }
    if ($StartedPostgres) {
        & (Join-Path $PgBin 'pg_ctl.exe') -D $PgData -m fast -w -t 20 stop *> $null
    }
    Write-Output $_.Exception.Message
    Write-Output 'Installation files and local data were retained for diagnosis; no existing PostgreSQL instance was changed.'
    Write-Output 'Do not rerun setup over this folder. Contact support with the protected log file names only.'
    exit 1
}
