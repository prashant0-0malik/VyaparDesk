param([Parameter(Mandatory = $true)][string]$ReleaseDirectory)
$ErrorActionPreference = 'Stop'

$root = [IO.Path]::GetFullPath($ReleaseDirectory)
$manifestPath = Join-Path $root 'release-manifest.json'
$hashListPath = Join-Path $root 'release-sha256.txt'
$verifyScript = Join-Path $root 'customer-tools\Verify-VyaparDeskRelease.ps1'
$fixedCaddyfile = Join-Path $PSScriptRoot 'local-pc.Caddyfile'
$installedCaddyfile = Join-Path $root 'local-pc.Caddyfile'
$expectedPatchHash = '64a37b000662a92faf217874bed67182ab89f2ca66eb9f956c27cd9ab4eb59a5'
$expectedOriginalNestedHash = '8f0263fd7050bbcd8e2a6490ce35b63b36b66750e9e9cb9c68281e6b175aa5b5'

function Assert-OriginalEntries([object]$Manifest, [bool]$AllowPatchedRoot) {
    if ($Manifest.product -ne 'VyaparDesk' -or $Manifest.kind -ne 'single-pc-local-release') {
        throw 'This folder is not a VyaparDesk single-PC release.'
    }
    $nested = @($Manifest.files | Where-Object { $_.path -eq 'customer-tools/local-pc.Caddyfile' })
    if ($nested.Count -ne 1 -or $nested[0].sha256 -ine $expectedOriginalNestedHash) {
        throw 'This is not the expected original 20261103c release; no changes were made.'
    }
    $rootEntries = @($Manifest.files | Where-Object { $_.path -eq 'local-pc.Caddyfile' })
    if ($AllowPatchedRoot) {
        if ($rootEntries.Count -ne 1 -or $rootEntries[0].sha256 -ine $expectedPatchHash) {
            throw 'An unexpected Caddy configuration is present; no changes were made.'
        }
    } elseif ($rootEntries.Count -ne 0) {
        throw 'The package already contains a root Caddyfile; no changes were made.'
    }
}

function Assert-PartialHotfixState([object]$Manifest) {
    Assert-OriginalEntries $Manifest $false
    if (!(Test-Path -LiteralPath $installedCaddyfile -PathType Leaf) -or
        (Get-FileHash -LiteralPath $installedCaddyfile -Algorithm SHA256).Hash -ine $expectedPatchHash) {
        throw 'The release is neither the original nor a recognized partial hotfix; no changes were made.'
    }
    $listed = @($Manifest.files | ForEach-Object { [string]$_.path }) + @('local-pc.Caddyfile')
    $actual = Get-ChildItem -LiteralPath $root -Recurse -File | Where-Object {
        $_.Name -notin @('release-manifest.json','release-sha256.txt')
    } | ForEach-Object { $_.FullName.Substring($root.TrimEnd('\').Length + 1).Replace('\','/') }
    if (@(Compare-Object ($actual | Sort-Object) ($listed | Sort-Object)).Count -ne 0) {
        throw 'The release contains other changes; no changes were made.'
    }
    foreach ($entry in $Manifest.files) {
        $path = Join-Path $root ([string]$entry.path)
        if (!(Test-Path -LiteralPath $path -PathType Leaf) -or
            (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ine [string]$entry.sha256) {
            throw 'An original release file changed; no changes were made.'
        }
    }
}

if (!(Test-Path -LiteralPath $manifestPath -PathType Leaf) -or
    !(Test-Path -LiteralPath $hashListPath -PathType Leaf) -or
    !(Test-Path -LiteralPath $verifyScript -PathType Leaf)) {
    throw 'The extracted release is incomplete; no changes were made.'
}
if (!(Test-Path -LiteralPath $fixedCaddyfile -PathType Leaf) -or
    (Get-FileHash -LiteralPath $fixedCaddyfile -Algorithm SHA256).Hash -ine $expectedPatchHash) {
    throw 'The hotfix file failed its integrity check; no changes were made.'
}

$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$alreadyPatched = @($manifest.files | Where-Object {
    $_.path -eq 'local-pc.Caddyfile' -and $_.sha256 -ieq $expectedPatchHash
}).Count -eq 1
if ($alreadyPatched -and (Test-Path -LiteralPath $installedCaddyfile -PathType Leaf) -and
    (Get-FileHash -LiteralPath $installedCaddyfile -Algorithm SHA256).Hash -ieq $expectedPatchHash) {
    & $verifyScript -ReleaseDirectory $root
    if (!$?) { throw 'Patched release verification failed; retain the folder and stop.' }
    Write-Output 'Hotfix is already applied and release integrity is verified.'
    return
}
try {
    & $verifyScript -ReleaseDirectory $root
    if (!$?) { throw 'Original release verification failed.' }
    Assert-OriginalEntries $manifest $false
    $state = 'original'
} catch {
    $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    Assert-PartialHotfixState $manifest
    $state = 'partial'
}

if ($state -eq 'original') {
    if (Test-Path -LiteralPath $installedCaddyfile) {
        throw 'A root Caddyfile already exists; no file was overwritten.'
    }
    Copy-Item -LiteralPath $fixedCaddyfile -Destination $installedCaddyfile
}

$manifest.files = @($manifest.files) + @([pscustomobject]@{
    path = 'local-pc.Caddyfile'
    sha256 = $expectedPatchHash
})
$manifest.files = @($manifest.files | Sort-Object path)
$manifestText = ($manifest | ConvertTo-Json -Depth 10) + [Environment]::NewLine
$hashText = (($manifest.files | ForEach-Object {
    '{0} *{1}' -f $_.sha256, $_.path
}) -join [Environment]::NewLine) + [Environment]::NewLine
[IO.File]::WriteAllText($manifestPath, $manifestText, [Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText($hashListPath, $hashText, [Text.Encoding]::ASCII)

& $verifyScript -ReleaseDirectory $root
if (!$?) { throw 'Patched release verification failed; retain the folder and stop.' }
Write-Output 'Hotfix applied and release integrity verified. The application runtime and database files were not changed.'
