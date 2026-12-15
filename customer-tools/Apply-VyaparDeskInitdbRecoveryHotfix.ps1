param(
    [Parameter(Mandatory = $true)][string]$ReleaseDirectory,
    [switch]$ConfirmConsoleReportedPermissionError
)
$ErrorActionPreference = 'Stop'

$root = [IO.Path]::GetFullPath($ReleaseDirectory)
$manifestPath = Join-Path $root 'release-manifest.json'
$hashListPath = Join-Path $root 'release-sha256.txt'
$verifyScript = Join-Path $root 'customer-tools\Verify-VyaparDeskRelease.ps1'
$replacementSetup = Join-Path $PSScriptRoot 'Setup-VyaparDesk.ps1'
$setupRelative = 'customer-tools/Setup-VyaparDesk.ps1'
$expectedOldSetupHashes = @(
    '57603561d2c37a4036a3fa43e2f06e8b9d2cafad299a612df3d62624fa20e493',
    '9f9e560741fd356f59a9d456f5358d496f64297e6de73a5a19bc7c24f6aa2460',
    '8514e68e8977f520c6a53a0bd26ec5d3417ba9a095f1287f47650b0509fb15db'
)
$expectedCaddyHash = '64a37b000662a92faf217874bed67182ab89f2ca66eb9f956c27cd9ab4eb59a5'

if (!(Test-Path -LiteralPath $manifestPath -PathType Leaf) -or
    !(Test-Path -LiteralPath $hashListPath -PathType Leaf) -or
    !(Test-Path -LiteralPath $verifyScript -PathType Leaf) -or
    !(Test-Path -LiteralPath $replacementSetup -PathType Leaf)) {
    throw 'The extracted release or recovery patch is incomplete; no changes were made.'
}

$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.product -ne 'VyaparDesk' -or $manifest.kind -ne 'single-pc-local-release') {
    throw 'This is not a VyaparDesk single-PC release; no changes were made.'
}
$caddyEntry = @($manifest.files | Where-Object { $_.path -eq 'local-pc.Caddyfile' })
if ($caddyEntry.Count -ne 1 -or $caddyEntry[0].sha256 -ine $expectedCaddyHash) {
    throw 'This patch only supports the verified 20261103c release with the Caddy hotfix; no changes were made.'
}
$setupEntry = @($manifest.files | Where-Object { $_.path -eq $setupRelative })
if ($setupEntry.Count -ne 1) { throw 'The expected installer entry is missing or duplicated; no changes were made.' }
$oldHash = [string]$setupEntry[0].sha256
$newHash = (Get-FileHash -LiteralPath $replacementSetup -Algorithm SHA256).Hash.ToLowerInvariant()
$currentSetup = Join-Path $root 'customer-tools\Setup-VyaparDesk.ps1'
$currentHash = (Get-FileHash -LiteralPath $currentSetup -Algorithm SHA256).Hash.ToLowerInvariant()

if ($currentHash -eq $newHash -and $oldHash -eq $newHash) {
    & $verifyScript -ReleaseDirectory $root
    if (!$?) { throw 'Recovery-patched release verification failed; retain the folder and stop.' }
    Write-Output 'The initdb recovery patch is already applied and release integrity is verified.'
    return
}
if ($currentHash -ne $oldHash -and $currentHash -ne $newHash) {
    throw 'The setup script has an unrecognized version; no files were overwritten.'
}
if ($oldHash -notin $expectedOldSetupHashes -and $oldHash -ne $newHash) {
    throw 'The release manifest is not the expected version; no changes were made.'
}

& $verifyScript -ReleaseDirectory $root
if (!$?) { throw 'Release verification failed; no files were changed.' }

# Check that this patch is being applied for the known incomplete user-local install.
$program = Join-Path $env:LOCALAPPDATA 'Programs\VyaparDesk'
$data = Join-Path $env:LOCALAPPDATA 'VyaparDesk'
$failedLog = Join-Path $data 'logs\initdb.log'
$pgData = Join-Path $data 'postgresql'
if (!(Test-Path -LiteralPath $program -PathType Container) -or
    !(Test-Path -LiteralPath $failedLog -PathType Leaf)) {
    throw 'The expected incomplete local installation was not found; no changes were made.'
}
$failureText = [IO.File]::ReadAllText($failedLog)
if ($failureText -notmatch 'could not open file.*bootstrap-password\.txt.*Permission denied' -and
    !$ConfirmConsoleReportedPermissionError) {
    throw 'The setup log does not match the verified password-file error; no changes were made.'
}
$bootstrapFile = Join-Path $data 'secrets\bootstrap-password.txt'
if (!(Test-Path -LiteralPath $bootstrapFile -PathType Leaf)) {
    throw 'The expected temporary bootstrap-password file is missing; no changes were made.'
}
if ((Test-Path -LiteralPath (Join-Path $pgData 'PG_VERSION')) -or
    (Test-Path -LiteralPath (Join-Path $data 'settings.env')) -or
    (Test-Path -LiteralPath (Join-Path $data 'maintenance.env'))) {
    throw 'A database or completed settings file exists; this recovery patch will not overwrite it.'
}
if (Test-Path -LiteralPath $pgData -PathType Container) {
    if (@(Get-ChildItem -LiteralPath $pgData -Force).Count -gt 0) {
        throw 'The PostgreSQL data folder is not empty; the patch will not overwrite it.'
    }
}

Copy-Item -LiteralPath $replacementSetup -Destination $currentSetup -Force
$setupEntry[0].sha256 = $newHash
$manifest.files = @($manifest.files | Sort-Object path)
$manifestText = ($manifest | ConvertTo-Json -Depth 10) + [Environment]::NewLine
$hashText = (($manifest.files | ForEach-Object {
    '{0} *{1}' -f $_.sha256, $_.path
}) -join [Environment]::NewLine) + [Environment]::NewLine
[IO.File]::WriteAllText($manifestPath, $manifestText, [Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText($hashListPath, $hashText, [Text.Encoding]::ASCII)

& $verifyScript -ReleaseDirectory $root
if (!$?) { throw 'Patched release verification failed; retain the folder and stop.' }
Write-Output 'Recovery patch applied. Release integrity is verified; no database was changed.'
