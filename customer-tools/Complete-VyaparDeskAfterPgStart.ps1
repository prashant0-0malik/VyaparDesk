$ErrorActionPreference = 'Stop'

function New-Password([int]$Bytes = 48) {
    $buffer = [byte[]]::new($Bytes)
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($buffer) } finally { $rng.Dispose() }
    return [Convert]::ToBase64String($buffer).TrimEnd('=').Replace('+','-').Replace('/','_')
}

function Invoke-LoggedPython([string]$Mode, [string]$LogPath) {
    & $Python (Join-Path $Program 'customer-tools\provision_local_database.py') $Mode *> $LogPath
    if ($LASTEXITCODE -ne 0) { throw "Database setup step '$Mode' failed; see its protected log." }
}

$Program = Join-Path $env:LOCALAPPDATA 'Programs\VyaparDesk'
$Data = Join-Path $env:LOCALAPPDATA 'VyaparDesk'
$Logs = Join-Path $Data 'logs'
$PgData = Join-Path $Data 'postgresql'
$PgBin = Join-Path $Program 'postgresql\bin'
$Backend = Join-Path $Program 'backend'
$Python = Join-Path $Program 'runtime\python\python.exe'
$BootstrapFile = Join-Path $Data 'secrets\bootstrap-password.txt'
$RootPem = Join-Path $Data 'caddy\pki\authorities\local\root.crt'
$SetupScript = Join-Path $Program 'customer-tools\Setup-VyaparDesk.ps1'
$StartScript = Join-Path $Program 'customer-tools\Start-VyaparDesk.ps1'
$StartedOwner = $null

try {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Run recovery as the same normal Windows user that started installation, not as Administrator.'
    }
    foreach ($path in @($Program, $Data, $PgData, $BootstrapFile, $RootPem, $Python, $SetupScript, $StartScript)) {
        if (!(Test-Path -LiteralPath $path)) { throw 'The existing local VyaparDesk installation is incomplete; no recovery changes were made.' }
    }
    if ((Test-Path -LiteralPath (Join-Path $Data 'settings.env')) -or
        (Test-Path -LiteralPath (Join-Path $Data 'maintenance.env'))) {
        throw 'Setup has already written application settings. This recovery path will not overwrite them.'
    }
    if (!(Test-Path -LiteralPath (Join-Path $PgData 'PG_VERSION'))) {
        throw 'The private PostgreSQL cluster is not initialized; this recovery path cannot continue.'
    }
    $initLog = [IO.File]::ReadAllText((Join-Path $Logs 'initdb.log'))
    $startLog = [IO.File]::ReadAllText((Join-Path $Logs 'pg-start.log'))
    if ($initLog -notmatch 'syncing data to disk.*ok' -or $startLog -notmatch 'server started') {
        throw 'The logs do not confirm that the private PostgreSQL cluster completed initialization and startup.'
    }
    $shells = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe' OR Name = 'pwsh.exe'"
    foreach ($shell in $shells) {
        if ($shell.ProcessId -ne $PID -and $shell.CommandLine -and
            $shell.CommandLine.Contains('Setup-VyaparDesk.ps1')) {
            throw 'The original setup window is still active. Press Ctrl+C once in that window, wait for it to return to a prompt, then start recovery again.'
        }
    }
    foreach ($port in @(18000, 8443)) {
        if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
            throw "Port $port is occupied; recovery made no database changes."
        }
    }
    $shortcutPath = Join-Path ([Environment]::GetFolderPath('Desktop')) 'VyaparDesk.lnk'
    if (Test-Path -LiteralPath $shortcutPath) { throw 'A desktop shortcut named VyaparDesk already exists; recovery made no database changes.' }

    & (Join-Path $PgBin 'pg_isready.exe') -h 127.0.0.1 -p 55432 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'The private PostgreSQL server is not accepting connections. No database changes were made.' }
    & (Join-Path $PgBin 'pg_ctl.exe') -D $PgData status | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Port 55432 is not confirmed as this VyaparDesk data directory.' }

    $bootstrapPassword = [IO.File]::ReadAllText($BootstrapFile).Trim()
    if (!$bootstrapPassword) { throw 'The temporary bootstrap credential is empty; no database changes were made.' }
    $env:PGPASSWORD = $bootstrapPassword
    $env:PGSSLMODE = 'verify-full'
    $env:PGSSLROOTCERT = $RootPem
    $preflightSql = "SELECT (SELECT count(*) FROM pg_roles WHERE rolname IN ('vyapardesk_migrator','vyapardesk_app'))::text || ':' || (SELECT count(*) FROM pg_database WHERE datname='vyapardesk_local')::text;"
    $preflight = & (Join-Path $PgBin 'psql.exe') -X -qAt -h localhost -p 55432 -U vyapardesk_setup -d postgres -c $preflightSql
    if ($LASTEXITCODE -ne 0 -or ($preflight -join '').Trim() -ne '0:0') {
        throw 'The application roles or database already exist, or the private database preflight failed. No existing database was overwritten.'
    }

    $sid = $identity.User.Value
    $env:PATH = $PgBin + ';' + (Join-Path $Program 'postgresql\lib') + ';' + $env:PATH
    $bootstrapPassword = [IO.File]::ReadAllText($BootstrapFile).Trim()
    $migratorPassword = New-Password
    $appPassword = New-Password
    $secretKey = New-Password 64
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
    Invoke-LoggedPython 'create' (Join-Path $Logs 'database-create-recovery.log')

    $settings = @(
        'DJANGO_ENVIRONMENT=production', 'DJANGO_DEBUG=false', "DJANGO_SECRET_KEY=$secretKey",
        'DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1', 'FRONTEND_ORIGIN=https://localhost:8443',
        'DJANGO_SECURE_SSL_REDIRECT=true', 'DJANGO_SECURE_PROXY_SSL_HEADER=HTTP_X_FORWARDED_PROTO,https',
        'DJANGO_SECURE_HSTS_SECONDS=3600', 'DJANGO_DATABASE_CONNECT_TIMEOUT=5',
        'DATABASE_URL=' + $migratorDsn
    )
    [IO.File]::WriteAllLines((Join-Path $Data 'maintenance.env'), $settings, [Text.Encoding]::ASCII)
    [IO.File]::WriteAllText((Join-Path $Data 'settings.env'),
        ($settings[0..8] + @('DATABASE_URL=' + $appDsn) -join [Environment]::NewLine) + [Environment]::NewLine,
        [Text.Encoding]::ASCII)

    $env:DATABASE_URL = $migratorDsn
    $env:DJANGO_ENVIRONMENT = 'production'; $env:DJANGO_DEBUG = 'false'
    $env:DJANGO_SECRET_KEY = $secretKey
    $env:DJANGO_ALLOWED_HOSTS = 'localhost,127.0.0.1'; $env:FRONTEND_ORIGIN = 'https://localhost:8443'
    $env:DJANGO_SECURE_SSL_REDIRECT = 'true'; $env:DJANGO_SECURE_PROXY_SSL_HEADER = 'HTTP_X_FORWARDED_PROTO,https'
    $env:DJANGO_SECURE_HSTS_SECONDS = '3600'; $env:DJANGO_DATABASE_CONNECT_TIMEOUT = '5'
    $env:DJANGO_SETTINGS_MODULE = 'config.settings'; $env:PYTHON_DOTENV_DISABLED = '1'
    Push-Location $Backend
    try {
        & $Python manage.py migrate --noinput *> (Join-Path $Logs 'migrate-recovery.log')
        if ($LASTEXITCODE -ne 0) { throw 'Database migrations failed; see the protected recovery log.' }
        & $Python manage.py check *> (Join-Path $Logs 'django-check-recovery.log')
        if ($LASTEXITCODE -ne 0) { throw 'Django checks failed; see the protected recovery log.' }
        & $Python manage.py collectstatic --noinput *> (Join-Path $Logs 'collectstatic-recovery.log')
        if ($LASTEXITCODE -ne 0) { throw 'Static assets could not be prepared; see the protected recovery log.' }
    } finally { Pop-Location }
    Invoke-LoggedPython 'grant' (Join-Path $Logs 'database-grants-recovery.log')
    Invoke-LoggedPython 'disable-bootstrap' (Join-Path $Logs 'bootstrap-disable-recovery.log')

    $env:DATABASE_URL = $appDsn
    $env:VD_BACKEND_ROOT = $Backend
    $validOwner = $false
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
        } else {
            $env:VD_OWNER_USERNAME = $ownerUsername
            $env:VD_OWNER_EMAIL = $ownerEmail
            $env:VD_OWNER_PASSWORD = $ownerPassword
            & $Python (Join-Path $Program 'customer-tools\provision_local_database.py') validate-owner *> (Join-Path $Logs 'owner-validation-recovery.log')
            $validOwner = $LASTEXITCODE -eq 0
            if (!$validOwner) { Write-Output 'Account details or password did not validate. Please try again.' }
        }
        $confirmPassword = $null
        $securePassword.Dispose(); $secureConfirm.Dispose()
        if (!$validOwner) {
            $ownerPassword = $null
            Remove-Item Env:\VD_OWNER_PASSWORD -ErrorAction SilentlyContinue
        }
    } while (!$validOwner)
    Invoke-LoggedPython 'owner' (Join-Path $Logs 'owner-create-recovery.log')

    $env:VD_BACKEND_ROOT = $null
    Remove-Item Env:\VD_OWNER_PASSWORD, Env:\VD_OWNER_USERNAME, Env:\VD_OWNER_EMAIL -ErrorAction SilentlyContinue
    Remove-Item Env:\VD_BOOTSTRAP_DSN, Env:\VD_DATABASE_ADMIN_DSN, Env:\VD_MIGRATOR_PASSWORD, Env:\VD_APP_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:\DATABASE_URL, Env:\DJANGO_SECRET_KEY, Env:\PGPASSWORD, Env:\PGSSLMODE, Env:\PGSSLROOTCERT -ErrorAction SilentlyContinue
    $bootstrapPassword = $null; $migratorPassword = $null; $appPassword = $null; $secretKey = $null; $ownerPassword = $null
    & icacls.exe $BootstrapFile /inheritance:r /grant:r "*$($sid):F" '*S-1-5-18:F' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not protect the temporary bootstrap file for cleanup.' }
    Remove-Item -LiteralPath $BootstrapFile

    $hotfixStart = Join-Path $PSScriptRoot 'Start-VyaparDesk.ps1'
    if (!(Test-Path -LiteralPath $hotfixStart -PathType Leaf)) { throw 'The recovery package is missing its startup fix.' }
    $startBackup = Join-Path $Data 'backups\Start-VyaparDesk.before-pg-recovery.ps1'
    if (!(Test-Path -LiteralPath $startBackup)) { Copy-Item -LiteralPath $StartScript -Destination $startBackup }
    Copy-Item -LiteralPath $hotfixStart -Destination $StartScript -Force

    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $shortcut.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $StartScript + '"'
    $shortcut.WorkingDirectory = $Program
    $shortcut.Save()

    $starter = Start-Process -FilePath (Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe') `
        -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File "' + $StartScript + '"') `
        -PassThru -Wait -WindowStyle Hidden
    if ($starter.ExitCode -ne 0) { throw 'Recovery completed setup, but the application startup health check failed.' }
    Write-Output 'VyaparDesk setup recovery completed. Open https://localhost:8443.'
} catch {
    Write-Output $_.Exception.Message
    Write-Output 'No databases were reset or deleted. Preserve the local data and recovery logs.'
    exit 1
} finally {
    Remove-Item Env:\PGPASSWORD, Env:\PGSSLMODE, Env:\PGSSLROOTCERT -ErrorAction SilentlyContinue
}
