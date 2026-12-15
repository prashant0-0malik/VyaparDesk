# Read-only inventory. Compatible with Windows PowerShell 5.1.
[CmdletBinding()]
param()

Set-StrictMode -Version 2.0

function Get-VyaparDeskHostFacts {
    $facts = @{
        OSKnown = $false; WindowsClient = $false; WindowsBuild = 0
        ArchitectureKnown = $false; X64 = $false
        MemoryKnown = $false; MemoryGiB = 0
        DiskKnown = $false; FreeGiB = 0
        ServicesKnown = $false; ExistingPostgresCount = 0; ExistingAppService = $false
        PortsKnown = $false; OccupiedPorts = @()
        PathsKnown = $false; ExistingAppPath = $false
        PowerShellMajor = $PSVersionTable.PSVersion.Major
    }
    try {
        $os = Get-CimInstance Win32_OperatingSystem -ErrorAction Stop
        $facts.WindowsClient = ($os.ProductType -eq 1)
        $facts.WindowsBuild = [int]$os.BuildNumber
        $facts.OSKnown = $true
    } catch { } # Do not disclose raw exceptions or machine-specific details.
    try {
        $processors = @(Get-CimInstance Win32_Processor -ErrorAction Stop)
        if ($processors.Count -gt 0) {
            $facts.X64 = [Environment]::Is64BitOperatingSystem -and
                (@($processors | Where-Object { $_.Architecture -ne 9 }).Count -eq 0)
            $facts.ArchitectureKnown = $true
        }
    } catch { }
    try {
        $computer = Get-CimInstance Win32_ComputerSystem -ErrorAction Stop
        $facts.MemoryGiB = [math]::Round($computer.TotalPhysicalMemory / 1GB, 1)
        $facts.MemoryKnown = $true
    } catch { }
    try {
        if ([string]::IsNullOrWhiteSpace($env:SystemDrive)) { throw 'Unavailable' }
        $disk = Get-PSDrive -Name $env:SystemDrive.TrimEnd(':') -ErrorAction Stop
        if ($null -eq $disk.Free) { throw 'Unavailable' }
        $facts.FreeGiB = [math]::Round($disk.Free / 1GB, 1)
        $facts.DiskKnown = $true
    } catch { }
    try {
        $services = @(Get-Service -ErrorAction Stop)
        $facts.ExistingPostgresCount = @($services | Where-Object {
            $_.Name -match '(?i)postgres'
        }).Count
        $facts.ExistingAppService = @($services | Where-Object {
            $_.Name -match '(?i)vyapardesk'
        }).Count -gt 0
        $facts.ServicesKnown = $true
    } catch { }
    try {
        # .NET enumerates local listeners without opening connections or binding ports.
        $listeners = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
        $facts.OccupiedPorts = @($listeners | Where-Object {
            $_.Port -in @(8443, 18000, 55432)
        } | ForEach-Object { $_.Port } | Sort-Object -Unique)
        $facts.PortsKnown = $true
    } catch { }
    try {
        $programFiles = [Environment]::GetFolderPath('ProgramFiles')
        $programData = [Environment]::GetFolderPath('CommonApplicationData')
        if (!$programFiles -or !$programData) { throw 'Unavailable' }
        # Presence only: never enumerate contents, read configuration or overwrite paths.
        $facts.ExistingAppPath = (Test-Path -LiteralPath (Join-Path $programFiles 'VyaparDesk') -ErrorAction Stop) -or
            (Test-Path -LiteralPath (Join-Path $programData 'VyaparDesk') -ErrorAction Stop)
        $facts.PathsKnown = $true
    } catch { }
    return $facts
}

function Test-VyaparDeskHostFacts {
    param([Parameter(Mandatory = $true)][hashtable]$Facts)
    $checks = New-Object 'System.Collections.Generic.List[object]'
    function Add-Check([string]$Name, [string]$Status, [string]$Detail) {
        $checks.Add([pscustomobject]@{ Check = $Name; Status = $Status; Detail = $Detail })
    }
    if ($Facts.PowerShellMajor -lt 5) {
        Add-Check 'PowerShell' 'BLOCKED' 'Windows PowerShell 5.1 or later is required.'
    } else { Add-Check 'PowerShell' 'PASS' 'Compatible major version detected.' }
    if (!$Facts.OSKnown) {
        Add-Check 'Windows' 'UNKNOWN' 'Windows edition/build could not be inspected.'
    } elseif (!$Facts.WindowsClient -or $Facts.WindowsBuild -lt 22000) {
        Add-Check 'Windows' 'BLOCKED' 'Current package target is Windows 11 client, not Windows Server or Windows 10.'
    } else { Add-Check 'Windows' 'PASS' 'Windows client build meets the Windows 11 baseline; exact release testing remains required.' }
    if (!$Facts.ArchitectureKnown) {
        Add-Check 'Architecture' 'UNKNOWN' 'Processor architecture could not be inspected.'
    } elseif (!$Facts.X64) {
        Add-Check 'Architecture' 'BLOCKED' 'Current target requires x64; ARM64 and 32-bit are not supported.'
    } else { Add-Check 'Architecture' 'PASS' 'x64 detected.' }
    if (!$Facts.MemoryKnown) {
        Add-Check 'Memory' 'UNKNOWN' 'Installed memory could not be inspected.'
    } elseif ($Facts.MemoryGiB -lt 8) {
        Add-Check 'Memory' 'REVIEW' 'Less than the proposed 8 GiB planning baseline. Capacity must be assessed.'
    } else { Add-Check 'Memory' 'PASS' ('Installed memory: {0} GiB. This is not a load test.' -f $Facts.MemoryGiB) }
    if (!$Facts.DiskKnown) {
        Add-Check 'System disk' 'UNKNOWN' 'Free space could not be inspected.'
    } elseif ($Facts.FreeGiB -lt 20) {
        Add-Check 'System disk' 'REVIEW' 'Less than the proposed 20 GiB free-space baseline. Data and backup capacity must be planned.'
    } else { Add-Check 'System disk' 'PASS' ('Available space: {0} GiB. Backup storage still needs planning.' -f $Facts.FreeGiB) }
    if (!$Facts.ServicesKnown) {
        Add-Check 'Services' 'UNKNOWN' 'Service inventory could not be inspected; do not assume no services exist.'
    } else {
        if ($Facts.ExistingAppService) {
            Add-Check 'Existing app service' 'REVIEW' 'A VyaparDesk-named service exists. Identify ownership before any installation.'
        } else { Add-Check 'Existing app service' 'PASS' 'No VyaparDesk-named service detected.' }
        if ($Facts.ExistingPostgresCount -gt 0) {
            Add-Check 'Existing PostgreSQL' 'REVIEW' 'PostgreSQL service detected. Preserve it; the planned app instance must be independent.'
        } else { Add-Check 'Existing PostgreSQL' 'PASS' 'No PostgreSQL-named service detected; portable instances are not ruled out.' }
    }
    if (!$Facts.PortsKnown) {
        Add-Check 'Proposed ports' 'UNKNOWN' 'TCP listeners could not be inspected.'
    } elseif (@($Facts.OccupiedPorts).Count -gt 0) {
        Add-Check 'Proposed ports' 'REVIEW' ('Occupied proposed ports: {0}. Do not stop their owners. Choose and recheck alternatives.' -f ($Facts.OccupiedPorts -join ', '))
    } else { Add-Check 'Proposed ports' 'PASS' '8443 (HTTPS), 18000 (backend), 55432 (dedicated PostgreSQL) are not listening now. They are not reserved.' }
    if (!$Facts.PathsKnown) {
        Add-Check 'Install locations' 'UNKNOWN' 'Proposed application directory presence could not be inspected.'
    } elseif ($Facts.ExistingAppPath) {
        Add-Check 'Install locations' 'REVIEW' 'A proposed VyaparDesk program/data directory exists. Preserve and inspect before installation.'
    } else { Add-Check 'Install locations' 'PASS' 'Proposed VyaparDesk program/data directories were not found. Other old locations are not ruled out.' }
    $needsReview = @($checks | Where-Object { $_.Status -ne 'PASS' }).Count -gt 0
    return [pscustomobject]@{
        FormatVersion = 1
        Result = $(if ($needsReview) { 'REVIEW_REQUIRED' } else { 'INVENTORY_COMPLETE' })
        CustomerReady = $false
        Checks = @($checks.ToArray())
        Limitations = 'Read-only inventory, not an installer or certification. TLS, privileges, endpoint protection, backups, restart, migrations, LAN and billing remain unverified. No databases were accessed.'
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    $report = Test-VyaparDeskHostFacts -Facts (Get-VyaparDeskHostFacts)
    $report | ConvertTo-Json -Depth 5
    if ($report.Result -eq 'REVIEW_REQUIRED') { exit 2 }
    exit 0
}
