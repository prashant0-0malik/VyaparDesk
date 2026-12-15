$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
. (Join-Path $PSScriptRoot 'Test-VyaparDeskHost.ps1')
$script:passed = 0
function Assert-Check([bool]$Condition, [string]$Message) {
    if (!$Condition) { throw $Message }
    $script:passed++
}
function New-GoodFacts {
    return @{
        OSKnown=$true; WindowsClient=$true; WindowsBuild=26100
        ArchitectureKnown=$true; X64=$true; MemoryKnown=$true; MemoryGiB=16
        DiskKnown=$true; FreeGiB=100; ServicesKnown=$true; ExistingPostgresCount=0
        ExistingAppService=$false; PortsKnown=$true; OccupiedPorts=@()
        PathsKnown=$true; ExistingAppPath=$false; PowerShellMajor=5
    }
}
function Has-Status($Report, [string]$Name, [string]$Status) {
    return @($Report.Checks | Where-Object { $_.Check -eq $Name -and $_.Status -eq $Status }).Count -eq 1
}
$facts = New-GoodFacts
$result = Test-VyaparDeskHostFacts $facts
Assert-Check ($result.Result -eq 'INVENTORY_COMPLETE') 'Clean synthetic baseline should complete inventory.'
Assert-Check (!$result.CustomerReady) 'Inventory must never certify readiness.'
foreach ($field in @('OSKnown','ArchitectureKnown','MemoryKnown','DiskKnown','ServicesKnown','PortsKnown','PathsKnown')) {
    $facts = New-GoodFacts
    $facts[$field] = $false
    $result = Test-VyaparDeskHostFacts $facts
    Assert-Check ($result.Result -eq 'REVIEW_REQUIRED') "Unknown $field must not pass."
    Assert-Check (@($result.Checks | Where-Object { $_.Status -eq 'UNKNOWN' }).Count -eq 1) "Missing unknown check for $field."
}
$facts = New-GoodFacts; $facts.WindowsBuild = 19045
Assert-Check (Has-Status (Test-VyaparDeskHostFacts $facts) 'Windows' 'BLOCKED') 'Windows 10 must be blocked.'
$facts = New-GoodFacts; $facts.WindowsClient = $false
Assert-Check (Has-Status (Test-VyaparDeskHostFacts $facts) 'Windows' 'BLOCKED') 'Server is not the initial target.'
$facts = New-GoodFacts; $facts.X64 = $false
Assert-Check (Has-Status (Test-VyaparDeskHostFacts $facts) 'Architecture' 'BLOCKED') 'ARM/32-bit must be blocked.'
$facts = New-GoodFacts; $facts.ExistingPostgresCount = 2
Assert-Check (Has-Status (Test-VyaparDeskHostFacts $facts) 'Existing PostgreSQL' 'REVIEW') 'Existing PostgreSQL needs review.'
$facts = New-GoodFacts; $facts.ExistingAppService = $true; $facts.ExistingAppPath = $true
$result = Test-VyaparDeskHostFacts $facts
Assert-Check (Has-Status $result 'Existing app service' 'REVIEW') 'Do not reuse an existing service.'
Assert-Check (Has-Status $result 'Install locations' 'REVIEW') 'Do not overwrite existing paths.'
$facts = New-GoodFacts; $facts.OccupiedPorts = @(8443,55432)
$result = Test-VyaparDeskHostFacts $facts
Assert-Check (Has-Status $result 'Proposed ports' 'REVIEW') 'Occupied ports need review.'
Assert-Check (($result | ConvertTo-Json -Depth 5) -match '55432') 'Report conflicting port.'
$facts = New-GoodFacts; $facts.MemoryGiB = 4; $facts.FreeGiB = 2
$result = Test-VyaparDeskHostFacts $facts
Assert-Check (Has-Status $result 'Memory' 'REVIEW') 'Low memory requires capacity review.'
Assert-Check (Has-Status $result 'System disk' 'REVIEW') 'Low disk requires capacity review.'

# Exercise unavailable inventory without querying the host at all for these sources.
function Get-CimInstance { throw 'Synthetic access denied' }
function Get-Service { throw 'Synthetic access denied' }
$inventory = Get-VyaparDeskHostFacts
Assert-Check (!$inventory.OSKnown -and !$inventory.ArchitectureKnown -and !$inventory.MemoryKnown) 'Denied CIM must not be treated as a supported host.'
Assert-Check (!$inventory.ServicesKnown) 'Denied service enumeration must not mean no PostgreSQL.'
Write-Output "PASS: $script:passed assertions. Synthetic checker tests only; no installer/database tests."
