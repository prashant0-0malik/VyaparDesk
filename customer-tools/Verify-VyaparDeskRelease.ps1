param([string]$ReleaseDirectory = '')
$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($ReleaseDirectory)) {
    $ReleaseDirectory = Split-Path -Parent $PSScriptRoot
}
$root = [IO.Path]::GetFullPath($ReleaseDirectory)
$manifestPath = Join-Path $root 'release-manifest.json'
if (!(Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw 'Release manifest is missing.' }
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.product -ne 'VyaparDesk' -or $manifest.kind -ne 'single-pc-local-release') {
    throw 'This is not a VyaparDesk local release.'
}
foreach ($entry in $manifest.files) {
    $relative = [string]$entry.path
    if (!$relative -or $relative.Contains('..') -or [IO.Path]::IsPathRooted($relative) -or $relative.Contains(':')) {
        throw 'Unsafe path in release manifest.'
    }
    $path = Join-Path $root $relative
    if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw "Release file missing: $relative" }
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ine [string]$entry.sha256) {
        throw "Release integrity check failed: $relative"
    }
}
$actual = Get-ChildItem -LiteralPath $root -Recurse -File | Where-Object {
    $_.Name -notin @('release-manifest.json','release-sha256.txt')
} | ForEach-Object { $_.FullName.Substring($root.TrimEnd('\').Length + 1).Replace('\','/') }
$expected = @($manifest.files | ForEach-Object { [string]$_.path })
if (@(Compare-Object ($actual | Sort-Object) ($expected | Sort-Object)).Count -ne 0) {
    throw 'Unexpected or missing files exist in the release folder.'
}
Write-Output ("Release integrity verified for {0} files." -f $expected.Count)
Write-Output 'This verifies file integrity only; it does not authenticate who produced the release.'
