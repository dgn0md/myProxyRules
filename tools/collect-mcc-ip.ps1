<#
.SYNOPSIS
    Collect confirmed Windows Delivery Optimization MCC ISP cache hosts.
.DESCRIPTION
    The watcher records only public IPv4 /32 addresses in its own local state.
    A user-confirmed batch is sent to the repository's gated GitHub workflow.
    No subscription, URL, peer list, device ID, or download log is saved.
#>
[CmdletBinding()]
param(
    [switch] $Install,
    [switch] $Uninstall,
    [switch] $Watch,
    [ValidateRange(2, 300)] [int] $PollSeconds = 10,
    [string] $StateRoot
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module Microsoft.PowerShell.Management -ErrorAction Stop
Import-Module Microsoft.PowerShell.Utility -ErrorAction Stop
$script:Repository = 'dgn0md/myProxyRules'
$script:Workflow = 'sync-mcc-ip.yml'
$script:RemoteListUrl = 'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Rules/mcc_ip.list'
$script:MaxBatch = 50
$script:Utf8 = New-Object System.Text.UTF8Encoding($false)
if ($env:OS -eq 'Windows_NT') {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
}

function Format-MccError {
    param([string] $Detail)
    if ($Detail -match '^\[MCC-E[0-9]{3}\]') { return $Detail }
    return '[MCC-E099] 未预期的本机错误：' + $Detail
}

function Test-MccPublicIPv4 {
    param([string] $Value)
    if ($Value -notmatch '^\d{1,3}(\.\d{1,3}){3}$') { return $false }
    $address = $null
    if (-not [System.Net.IPAddress]::TryParse($Value, [ref] $address)) { return $false }
    if ($address.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork -or $address.ToString() -ne $Value) {
        return $false
    }
    $octets = $address.GetAddressBytes()
    $a, $b, $c = $octets[0], $octets[1], $octets[2]
    return -not (
        $a -eq 0 -or $a -eq 10 -or $a -eq 127 -or $a -ge 224 -or
        ($a -eq 100 -and $b -ge 64 -and $b -le 127) -or
        ($a -eq 169 -and $b -eq 254) -or
        ($a -eq 172 -and $b -ge 16 -and $b -le 31) -or
        ($a -eq 192 -and $b -eq 0 -and ($c -eq 0 -or $c -eq 2)) -or
        ($a -eq 192 -and $b -eq 88 -and $c -eq 99) -or
        ($a -eq 192 -and $b -eq 168) -or
        ($a -eq 198 -and ($b -eq 18 -or $b -eq 19)) -or
        ($a -eq 198 -and $b -eq 51 -and $c -eq 100) -or
        ($a -eq 203 -and $b -eq 0 -and $c -eq 113)
    )
}

function Read-MccList {
    param([string] $Text)
    $items = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::Ordinal)
    foreach ($raw in ($Text -split "`r?`n")) {
        $line = $raw.Trim()
        if (-not $line -or $line.StartsWith('#')) { continue }
        if ($line -notmatch '^(\d{1,3}(?:\.\d{1,3}){3})/32$' -or -not (Test-MccPublicIPv4 $Matches[1])) {
            throw '[MCC-E002] MCC 列表包含无效或非公网 IPv4 /32。'
        }
        if (-not $items.Add($line)) { throw '[MCC-E002] MCC 列表包含重复地址。' }
    }
    return ,$items
}

function Get-MccSnapshot {
    param([ref] $CachingHosts)
    $result = @{}
    $cached = Read-MccList ''
    $conflicts = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::Ordinal)
    foreach ($job in @(Get-DeliveryOptimizationStatus -ErrorAction Stop)) {
        if ($null -eq $job) { continue }
        $idProp = $job.PSObject.Properties['FileId']
        $hostProp = $job.PSObject.Properties['CacheHost']
        $bytesProp = $job.PSObject.Properties['BytesFromCacheServer']
        $statusProp = $job.PSObject.Properties['Status']
        if ($hostProp -and $statusProp -and [string] $statusProp.Value -eq 'Caching') {
            $cachedHost = ([string] $hostProp.Value).Trim()
            if (Test-MccPublicIPv4 $cachedHost) { [void] $cached.Add("$cachedHost/32") }
        }
        if (-not $idProp -or -not $hostProp -or -not $bytesProp -or -not $statusProp) { continue }
        $id = [string] $idProp.Value
        $hostValue = ([string] $hostProp.Value).Trim()
        $count = [uint64] 0
        if (-not $id -or [string] $statusProp.Value -ne 'Downloading' -or
            -not (Test-MccPublicIPv4 $hostValue) -or
            -not [uint64]::TryParse([string] $bytesProp.Value, [ref] $count)) { continue }
        if ($conflicts.Contains($id)) { continue }
        if ($result.ContainsKey($id)) {
            $result.Remove($id)
            [void] $conflicts.Add($id)
            continue
        }
        $result[$id] = @{ Address = $hostValue; Bytes = $count }
    }
    if ($null -ne $CachingHosts) { $CachingHosts.Value = $cached }
    return $result
}

function Find-MccObserved {
    param([hashtable] $Previous, [hashtable] $Current)
    $found = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::Ordinal)
    foreach ($id in $Current.Keys) {
        if (-not $Previous.ContainsKey($id)) { continue }
        $before, $after = $Previous[$id], $Current[$id]
        if ($before.Address -eq $after.Address -and $after.Bytes -gt $before.Bytes) {
            [void] $found.Add("$($after.Address)/32")
        }
    }
    return ,$found
}

function Write-MccAtomic {
    param([string] $Path, [string] $Content)
    if ([System.IO.File]::Exists($Path) -and [System.IO.File]::ReadAllText($Path) -ceq $Content) { return }
    $temp = "$Path.$([guid]::NewGuid().ToString('N')).tmp"
    $backup = "$temp.bak"
    try {
        [System.IO.File]::WriteAllText($temp, $Content, $script:Utf8)
        if ([System.IO.File]::Exists($Path)) {
            [System.IO.File]::Replace($temp, $Path, $backup)
        } else {
            [System.IO.File]::Move($temp, $Path)
        }
    } finally {
        # A sharing violation must not mask a successful write; the monitor retries cleanup.
        try { if ([System.IO.File]::Exists($temp)) { [System.IO.File]::Delete($temp) } } catch { }
        try { if ([System.IO.File]::Exists($backup)) { [System.IO.File]::Delete($backup) } } catch { }
    }
}

function Remove-MccTemporaryFiles {
    param([string] $Root)
    foreach ($file in @(Get-ChildItem -LiteralPath $Root -File -ErrorAction SilentlyContinue)) {
        if ($file.Name -match '^(pending\.list|mcc_ip\.list|pending-run\.json|activity\.json)\.[a-f0-9]{32}\.tmp(\.bak)?$') {
            Remove-Item -LiteralPath $file.FullName -Force
        }
    }
}

function Read-MccPending {
    param([string] $Path)
    if (-not [System.IO.File]::Exists($Path)) { return ,(Read-MccList '') }
    return ,(Read-MccList ([System.IO.File]::ReadAllText($Path)))
}

function Write-MccPending {
    param([string] $Path, [System.Collections.Generic.HashSet[string]] $Items)
    $lines = @($Items | Sort-Object)
    $content = "# Locally observed MCC ISP cache addresses pending synchronization.`n"
    if ($lines.Count) { $content += ($lines -join "`n") + "`n" }
    Write-MccAtomic $Path $content
}

function Write-MccMirror {
    param(
        [string] $Path,
        [System.Collections.Generic.HashSet[string]] $Pending,
        [object] $Remote
    )
    $combined = if ($null -eq $Remote) { Read-MccPending $Path } else { Read-MccList '' }
    if ($null -ne $Remote) { foreach ($entry in $Remote) { [void] $combined.Add($entry) } }
    foreach ($entry in $Pending) { [void] $combined.Add($entry) }
    $content = "# Local mirror of the repository MCC list and pending observations.`n"
    $lines = @($combined | Sort-Object)
    if ($lines.Count) { $content += ($lines -join "`n") + "`n" }
    Write-MccAtomic $Path $content
}

function Update-MccActivity {
    param([string] $Path, [object] $Remote, [object] $Observed, [string] $Day)
    $state = @{ version = 1; dayCount = 0; lastDay = ''; hosts = @{} }
    if ([System.IO.File]::Exists($Path)) {
        $old = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
        if ($old.version -ne 1 -or $old.dayCount -lt 0 -or ($old.lastDay -and $old.lastDay -notmatch '^\d{4}-\d{2}-\d{2}$') -or $null -eq $old.hosts) {
            throw '[MCC-E003] MCC 活动记录无效，已暂停过期判断。'
        }
        $state.dayCount = [int] $old.dayCount
        $state.lastDay = [string] $old.lastDay
        foreach ($entry in $old.hosts.PSObject.Properties) {
            [void] (Read-MccList $entry.Name)
            if ($entry.Value -lt 0 -or $entry.Value -gt $state.dayCount) { throw '[MCC-E003] MCC 活动计数无效。' }
            $state.hosts[$entry.Name] = [int] $entry.Value
        }
    }
    # While offline, keep the last known hosts and record observations; never infer removals.
    if ($null -ne $Remote) {
        foreach ($entry in $Remote) {
            if (-not $state.hosts.ContainsKey($entry)) { $state.hosts[$entry] = $state.dayCount }
        }
        foreach ($entry in @($state.hosts.Keys)) {
            if (-not $Remote.Contains($entry)) { $state.hosts.Remove($entry) }
        }
    }
    if ($Observed.Count -and (!$state.lastDay -or [string]::CompareOrdinal($Day, $state.lastDay) -gt 0)) {
        $state.dayCount++
        $state.lastDay = $Day
    }
    foreach ($entry in $Observed) {
        if ($state.hosts.ContainsKey($entry)) { $state.hosts[$entry] = $state.dayCount }
    }
    $expired = @()
    if ($null -ne $Remote) {
        $expired = @($Remote | Where-Object { $state.dayCount - $state.hosts[$_] -ge 90 } | Sort-Object)
    }
    Write-MccAtomic $Path (($state | ConvertTo-Json -Depth 5 -Compress) + "`n")
    return ,$expired
}

function Get-MccRemoteList {
    $uri = $script:RemoteListUrl + '?v=' + [guid]::NewGuid().ToString('N')
    $response = Invoke-WebRequest -Uri $uri -UseBasicParsing -TimeoutSec 20 -ErrorAction Stop
    return ,(Read-MccList ([string] $response.Content))
}

function Invoke-MccGh {
    param([string[]] $Arguments)
    $command = Get-MccGhPath
    if (-not $command) { throw '[MCC-E004] 未找到 GitHub CLI。请重新打开 MCC 安装向导并安装或登录 GitHub CLI；候选 IP 已保存在本机。' }
    $preference = $ErrorActionPreference
    try {
        # Native stderr is not a terminating error in Windows PowerShell 5.1.
        # Keep it out of JSON output and use the process exit code instead.
        $ErrorActionPreference = 'Continue'
        $output = & $command @Arguments 2>$null
        $exitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $preference
    }
    if ($exitCode -ne 0) { throw '[MCC-E005] GitHub 请求失败。请重新打开 MCC 安装向导检查登录，并检查网络及仓库写入权限；候选 IP 已保留。' }
    return ($output -join "`n")
}

function Get-MccGhPath {
    $command = Get-Command gh -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($command) { return $command.Source }
    if ($env:ProgramFiles) {
        $installed = Join-Path $env:ProgramFiles 'GitHub CLI\gh.exe'
        if ([System.IO.File]::Exists($installed)) { return $installed }
    }
    return $null
}

function Show-MccMessage {
    param([string] $Message, [switch] $Question)
    if ($Watch) {
        Add-Type -AssemblyName System.Windows.Forms
        if ($Question) {
            return [System.Windows.Forms.MessageBox]::Show(
                $Message, 'myProxyRules MCC', 'YesNo', 'Question'
            ) -eq [System.Windows.Forms.DialogResult]::Yes
        }
        Show-MccBackgroundWarning $Message
        return
    }
    if ($Question) { return (Read-Host "$Message [y/N]") -match '^(y|yes)$' }
    Write-Host $Message
}

function Start-MccQuestion {
    param([string] $Message)
    # The dialog runs in a separate process so unanswered questions do not stop polling.
    return Start-Job -ArgumentList $Message -ScriptBlock {
        param([string] $Text)
        Add-Type -AssemblyName System.Windows.Forms
        [System.Windows.Forms.MessageBox]::Show(
            $Text, 'myProxyRules MCC', 'YesNo', 'Question'
        ) -eq [System.Windows.Forms.DialogResult]::Yes
    }
}

function Show-MccBackgroundWarning {
    param([string] $Message)
    Write-MccStatus $Message
    # A modal dialog in the watcher would also stop synchronization until dismissed.
    $safeMessage = $Message.Replace("'", "''")
    $command = "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show('$safeMessage', 'myProxyRules MCC')"
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
    try {
        $powershell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
        Start-Process -FilePath $powershell -ArgumentList "-NoProfile -WindowStyle Hidden -EncodedCommand $encoded" -WindowStyle Hidden
    } catch {
        # Notification failure must not stop monitoring or synchronization.
    }
}

function Write-MccStatus {
    param([string] $Message)
    Write-Host "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $Message"
}

function Start-MccSync {
    param([string[]] $Batch, [string] $RunFile, [ValidateSet('add', 'remove')] [string] $Operation = 'add')
    if ($Batch.Count -lt 1 -or $Batch.Count -gt $script:MaxBatch) { throw '[MCC-E002] MCC 批次必须包含 1 至 50 个地址。' }
    foreach ($entry in $Batch) { [void] (Read-MccList $entry) }
    [void] (Invoke-MccGh @('api', 'user', '--jq', '.login'))
    $requestId = [guid]::NewGuid().ToString()
    $addresses = @($Batch | ForEach-Object { $_.Substring(0, $_.Length - 3) }) -join ','
    # Persist the approved request before dispatch: a lost response may still mean GitHub accepted it.
    $run = @{ requestId = $requestId; operation = $Operation; candidates = @($Batch); createdUtc = [DateTime]::UtcNow.ToString('o') }
    Write-MccAtomic $RunFile (($run | ConvertTo-Json -Compress) + "`n")
    [void] (Invoke-MccGh @('workflow', 'run', $script:Workflow, '--repo', $script:Repository,
        '--ref', 'main', '-f', "candidates=$addresses", '-f', "request_id=$requestId", '-f', "operation=$Operation"))
}

function Get-MccRunStatus {
    param([object] $Run)
    $raw = Invoke-MccGh @('run', 'list', '--repo', $script:Repository, '--workflow', $script:Workflow,
        '--event', 'workflow_dispatch', '--limit', '50', '--json', 'displayTitle,status,conclusion')
    foreach ($item in @($raw | ConvertFrom-Json)) {
        if ($item.displayTitle -eq "MCC IP $($Run.requestId)") {
            if ($item.status -ne 'completed') { return 'running' }
            if ($item.conclusion -eq 'success') { return 'success' }
            return 'failed'
        }
    }
    return 'pending'
}

function Install-MccWatcher {
    param([string] $Root)
    if (-not $env:WINDIR) { throw '[MCC-E006] 自动启动仅支持 Windows。' }
    [void] (New-Item -ItemType Directory -Force -Path $Root)
    $destination = Join-Path $Root 'collect-mcc-ip.ps1'
    if ([System.IO.Path]::GetFullPath($PSCommandPath) -ne [System.IO.Path]::GetFullPath($destination)) {
        Copy-Item -LiteralPath $PSCommandPath -Destination $destination -Force
    }
    $startup = [Environment]::GetFolderPath('Startup')
    if (-not $startup) { throw '[MCC-E006] 无法访问 Windows 启动文件夹。' }
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut((Join-Path $startup 'myProxyRules MCC.lnk'))
    $shortcut.TargetPath = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$destination`" -Watch"
    $shortcut.WorkingDirectory = $Root
    $shortcut.Save()
    $existing = $null
    if ([System.Threading.Mutex]::TryOpenExisting('Local\myProxyRules-MCC-Watcher', [ref] $existing)) {
        $existing.Dispose()
        Write-Host 'MCC 监测已在运行；如当前没有监测窗口，注销并重新登录 Windows 后将显示更新后的窗口。'
    } else {
        Start-Process -FilePath $shortcut.TargetPath -ArgumentList $shortcut.Arguments
        Write-Host '已请求启动 MCC 监测窗口，以后每次登录 Windows 后自动运行。请查看该窗口确认监测状态。'
    }
    Write-Host '请保持监测窗口打开，并开始商店或系统更新下载。发现新缓存地址时，会先询问是否公开同步。'
}

function Remove-MccWatcher {
    $startup = [Environment]::GetFolderPath('Startup')
    if (-not $startup) { throw '[MCC-E006] 无法访问 Windows 启动文件夹。' }
    $shortcut = Join-Path $startup 'myProxyRules MCC.lnk'
    if (Test-Path -LiteralPath $shortcut) { Remove-Item -LiteralPath $shortcut }
    Write-Host '已移除开机启动快捷方式；已经运行的监测进程会在注销时结束。'
}

function Start-MccSetup {
    param([string] $Root)
    Write-Host 'myProxyRules MCC 缓存 IP 监测'
    Write-Host '记录 Caching 状态的公网 IPv4 和下载中缓存字节增长的公网 IPv4；公开同步前会逐批询问。'
    if ($env:OS -ne 'Windows_NT' -or $PSVersionTable.PSVersion -lt [version] '5.1') {
        throw '[MCC-E006] 请在支持 Delivery Optimization 的 Windows 10/11 上使用 Windows PowerShell 5.1。'
    }
    if (-not (Get-Command Get-DeliveryOptimizationStatus -ErrorAction SilentlyContinue)) {
        throw '[MCC-E006] 未找到 Windows Delivery Optimization 组件。请检查系统版本和该 Windows 功能，启用后重试。'
    }
    try {
        Get-DeliveryOptimizationStatus -ErrorAction Stop | Out-Null
    } catch {
        throw '[MCC-E007] 无法读取 Windows 传递优化状态。请检查传递优化服务和当前用户的读取权限，再重试。'
    }

    $ghPath = Get-MccGhPath
    if (-not $ghPath) {
        Write-Host '缺少 GitHub CLI；它用于登录 GitHub 并在你确认后同步地址。'
        $winget = Get-Command winget -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($winget -and (Show-MccMessage '是否使用 Windows 软件包管理器安装 GitHub CLI？' -Question)) {
            & $winget.Source install --id GitHub.cli --exact --source winget
            if ($LASTEXITCODE -ne 0) { Write-Host '自动安装未完成。' }
            $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
                [Environment]::GetEnvironmentVariable('Path', 'User')
            $ghPath = Get-MccGhPath
        }
        if (-not $ghPath) {
            Write-Host '请从 https://cli.github.com/ 安装 GitHub CLI，然后重新运行本向导。'
            Write-Host '仍可先启用监测；安装并登录前，发现的地址只保存在本机。'
        }
    }
    if ($ghPath) {
        $signedIn = $false
        try { [void] (Invoke-MccGh @('api', 'user', '--jq', '.login')); $signedIn = $true } catch { }
        if (-not $signedIn) {
            Write-Host '尚未确认 GitHub 登录状态；请同时确保网络可用。'
            if (Show-MccMessage '是否现在打开 GitHub 登录？' -Question) {
                & $ghPath auth login --hostname github.com --web --git-protocol https
                if ($LASTEXITCODE -ne 0) { Write-Host '登录未完成。可稍后重新运行本向导。' }
            }
        } else {
            Write-Host 'GitHub CLI 已登录。'
        }
    }
    if (Show-MccMessage '是否启用登录后自动监测，并立即开始？' -Question) {
        Install-MccWatcher $Root
    } elseif (Show-MccMessage '是否只运行一次约 10 秒的检测？' -Question) {
        Start-MccMonitor $Root
    } else {
        Write-Host '未启用自动监测。需要时可再次运行本向导。'
    }
}

function Start-MccMonitor {
    param([string] $Root)
    [void] (New-Item -ItemType Directory -Force -Path $Root)
    $mutex = New-Object System.Threading.Mutex($false, 'Local\myProxyRules-MCC-Watcher')
    $locked = $false
    $questionJob = $null
    try {
        try {
            $locked = $mutex.WaitOne(0)
        } catch [System.Threading.AbandonedMutexException] {
            # An interrupted previous process released ownership; this process now owns it.
            $locked = $true
        }
        if (-not $locked) { throw '[MCC-E008] 当前用户的 MCC 监测已在运行。' }
        if ($Watch) { Write-MccStatus "监测已启动，每 $PollSeconds 秒检查一次。关闭此窗口会停止本次监测；下次登录后重新启动。" }
        $nextCleanupWarning = [DateTime]::MinValue
        $nextCycleWarning = [DateTime]::MinValue
        $unwritten = Read-MccList ''
        $unrecorded = Read-MccList ''
        $pendingFile = Join-Path $Root 'pending.list'
        $mirrorFile = Join-Path $Root 'mcc_ip.list'
        $runFile = Join-Path $Root 'pending-run.json'
        $activityFile = Join-Path $Root 'activity.json'
        $previous = @{}
        try { $previous = Get-MccSnapshot } catch { if (-not $Watch) { throw } }
        $nextPrompt = [DateTime]::MinValue
        $nextRunCheck = [DateTime]::MinValue
        $nextRemoteCheck = [DateTime]::MinValue
        $nextSnapshotWarning = [DateTime]::MinValue
        $nextRemoteWarning = [DateTime]::MinValue
        $nextRunWarning = [DateTime]::MinValue
        $nextActivityWarning = [DateTime]::MinValue
        $nextExpiryPrompt = [DateTime]::MinValue
        $remote = $null
        do {
            try {
                Remove-MccTemporaryFiles $Root
                $nextCleanupWarning = [DateTime]::MinValue
            } catch {
                if ([DateTime]::UtcNow -ge $nextCleanupWarning) {
                    Show-MccBackgroundWarning '[MCC-E017] 无法清理本机临时文件；请检查 MCC 目录权限或文件占用，脚本会继续重试。'
                    $nextCleanupWarning = [DateTime]::UtcNow.AddHours(24)
                }
            }
            Start-Sleep -Seconds $PollSeconds
            try {
                try {
                    $caching = Read-MccList ''
                    $current = Get-MccSnapshot ([ref] $caching)
                    $observed = Find-MccObserved $previous $current
                    $previous = $current
                    $snapshotOk = $true
                    $nextSnapshotWarning = [DateTime]::MinValue
                } catch {
                    $previous = @{}
                    $snapshotOk = $false
                    if (-not $Watch) { throw }
                    $observed = Read-MccList ''
                    $caching = Read-MccList ''
                    if ([DateTime]::UtcNow -ge $nextSnapshotWarning) {
                        Show-MccBackgroundWarning '[MCC-E009] 暂时无法读取 Windows 传递优化状态，采集将继续重试。已保存的候选和同步任务不受影响；请检查服务及读取权限。'
                        $nextSnapshotWarning = [DateTime]::UtcNow.AddHours(24)
                    }
                }
                foreach ($entry in $observed) {
                    [void] $unwritten.Add($entry)
                    [void] $unrecorded.Add($entry)
                }
                foreach ($entry in $caching) { [void] $unwritten.Add($entry) }
                $pending = Read-MccPending $pendingFile
                if ([DateTime]::UtcNow -ge $nextRemoteCheck) {
                    try {
                        $remote = Get-MccRemoteList
                        $nextRemoteWarning = [DateTime]::MinValue
                        $nextRemoteCheck = [DateTime]::UtcNow.AddMinutes(5)
                    } catch {
                        $remote = $null
                        $nextRemoteCheck = [DateTime]::UtcNow.AddMinutes(1)
                        if ($Watch -and [DateTime]::UtcNow -ge $nextRemoteWarning) {
                            Show-MccBackgroundWarning '[MCC-E014] 暂时无法读取远端列表；本机候选保留，监测会继续重试。'
                            $nextRemoteWarning = [DateTime]::UtcNow.AddHours(24)
                        }
                    }
                }
                foreach ($entry in $unwritten) {
                    if ($null -eq $remote -or -not $remote.Contains($entry)) { [void] $pending.Add($entry) }
                }
                if ($null -ne $remote -and -not [System.IO.File]::Exists($runFile)) {
                    foreach ($entry in @($pending)) { if ($remote.Contains($entry)) { [void] $pending.Remove($entry) } }
                }
                Write-MccPending $pendingFile $pending
                $unwritten.Clear()
                $expired = @()
                if ($null -ne $remote -or [System.IO.File]::Exists($activityFile)) {
                    try {
                        $expired = Update-MccActivity $activityFile $remote $unrecorded ([DateTime]::Now.ToString('yyyy-MM-dd'))
                        $unrecorded.Clear()
                        $nextActivityWarning = [DateTime]::MinValue
                    } catch {
                        if ([DateTime]::UtcNow -ge $nextActivityWarning) {
                            Show-MccBackgroundWarning '[MCC-E010] MCC 活动记录异常，已暂停过期剔除；请检查本机 activity.json。其他采集和同步继续运行。'
                            $nextActivityWarning = [DateTime]::UtcNow.AddHours(24)
                        }
                    }
                }

                if ([System.IO.File]::Exists($runFile) -and [DateTime]::UtcNow -ge $nextRunCheck) {
                    $nextRunCheck = [DateTime]::UtcNow.AddSeconds(60)
                    try {
                        $run = Get-Content -LiteralPath $runFile -Raw | ConvertFrom-Json
                        $status = Get-MccRunStatus $run
                        if ($status -eq 'success') {
                            $verified = Get-MccRemoteList
                            $remote = $verified
                            $nextRemoteCheck = [DateTime]::UtcNow.AddMinutes(5)
                            $removing = $run.PSObject.Properties['operation'] -and $run.operation -eq 'remove'
                            foreach ($entry in @($run.candidates)) {
                                if (-not $removing -and $verified.Contains($entry)) { [void] $pending.Remove($entry) }
                            }
                            Write-MccPending $pendingFile $pending
                            $unverified = @($run.candidates | Where-Object {
                                if ($removing) { $verified.Contains($_) } else { -not $verified.Contains($_) }
                            })
                            Remove-Item -LiteralPath $runFile
                            if ($unverified.Count) {
                                $nextPrompt = [DateTime]::UtcNow.AddHours(24)
                                $nextExpiryPrompt = [DateTime]::UtcNow.AddHours(24)
                                Show-MccMessage '[MCC-E015] MCC 工作流已完成，但远端列表尚未反映全部操作；请检查远端列表和 GitHub Actions。未确认的候选仍保留在本机。'
                            } else {
                                Show-MccMessage 'MCC 同步工作流已成功，远端列表已确认。'
                            }
                        } elseif ($status -eq 'failed') {
                            Remove-Item -LiteralPath $runFile
                            $nextPrompt = [DateTime]::UtcNow.AddHours(24)
                            $nextExpiryPrompt = [DateTime]::UtcNow.AddHours(24)
                            Show-MccMessage '[MCC-E011] MCC 同步失败，候选地址仍保留在本机。请检查 GitHub Actions 的运行结果。'
                        } elseif ($status -eq 'pending' -and [DateTime]::UtcNow -gt ([DateTime] $run.createdUtc).ToUniversalTime().AddMinutes(10)) {
                            Remove-Item -LiteralPath $runFile
                            $nextPrompt = [DateTime]::UtcNow.AddHours(24)
                            $nextExpiryPrompt = [DateTime]::UtcNow.AddHours(24)
                            Show-MccMessage '[MCC-E012] 未找到本次 MCC 工作流，候选地址仍保留在本机。请检查 GitHub Actions。'
                        }
                        $nextRunWarning = [DateTime]::MinValue
                    } catch {
                        # Keep the in-flight record and retry: an offline check is not a failed run.
                        if ([DateTime]::UtcNow -ge $nextRunWarning) {
                            Show-MccBackgroundWarning '[MCC-E016] 无法核查同步任务或本机任务记录；已保留记录并继续重试，请检查网络、登录和 pending-run.json。'
                            $nextRunWarning = [DateTime]::UtcNow.AddHours(24)
                        }
                    }
                }
                # Revalidate the exact batch after a background dialog: observations or the
                # remote list may have changed while the user was deciding.
                if ($null -ne $questionJob -and $questionJob.State -in @('Completed', 'Failed', 'Stopped')) {
                    $answer = $false
                    $questionFailed = $questionJob.State -ne 'Completed'
                    try {
                        if (-not $questionFailed) { $answer = (Receive-Job $questionJob -ErrorAction Stop) -eq $true }
                    } catch { $questionFailed = $true }
                    Remove-Job $questionJob -Force -ErrorAction SilentlyContinue
                    $questionJob = $null
                    if ($questionFailed) { Show-MccMessage '[MCC-E013] MCC 确认窗口无法显示；本次未提交，稍后将重新询问。' }
                    if ($answer -and ($null -eq $remote -or [System.IO.File]::Exists($runFile))) {
                        Show-MccMessage '[MCC-E014] MCC 远端列表不可用或已有同步任务；本次确认未提交，稍后将重新询问。'
                    }
                    if ($answer -and $null -ne $remote -and -not [System.IO.File]::Exists($runFile)) {
                        $valid = $true
                        foreach ($entry in $questionBatch) {
                            if ($questionOperation -eq 'add' -and (-not $pending.Contains($entry) -or $remote.Contains($entry))) { $valid = $false }
                            if ($questionOperation -eq 'remove' -and $expired -notcontains $entry) { $valid = $false }
                        }
                        if ($valid) {
                            try {
                                Start-MccSync $questionBatch $runFile $questionOperation
                                Show-MccMessage '已开始 MCC 同步。GitHub 将先运行项目门禁，通过后才会推送。'
                            } catch {
                                Show-MccMessage ((Format-MccError $_.Exception.Message) + ' 如果请求已发送，脚本会继续核查工作流；请勿重复提交。')
                            }
                        } else {
                            Show-MccMessage 'MCC 候选或活动状态已变化，本次确认未提交；如仍需要，将重新询问。'
                        }
                    }
                }
                if ($null -eq $questionJob -and $pending.Count -and $null -ne $remote -and -not [System.IO.File]::Exists($runFile) -and
                    [DateTime]::UtcNow -ge $nextPrompt) {
                    $batch = @($pending | Sort-Object | Select-Object -First $script:MaxBatch)
                    $message = "发现 MCC 缓存 IP：$($batch -join ', ')`n`n" +
                        'Caching 可能是历史记录，不代表当前正在下载。同步会把地址写入公开仓库，规则只覆盖无域名的 TCP/80。共享或重新分配的 IP 可能影响其他连接。确认适合直连并同步吗？'
                    if ($Watch) {
                        $questionBatch = $batch
                        $questionOperation = 'add'
                        $questionJob = Start-MccQuestion $message
                    } elseif (Show-MccMessage $message -Question) {
                        try {
                            Start-MccSync $batch $runFile
                            Show-MccMessage '已开始 MCC 同步。GitHub 将先运行项目门禁，通过后才会推送。'
                        } catch {
                            Show-MccMessage ((Format-MccError $_.Exception.Message) + ' 如果请求已发送，脚本会继续核查工作流；请勿重复提交。')
                        }
                    }
                    $nextPrompt = [DateTime]::UtcNow.AddHours(24)
                }
                if ($null -eq $questionJob -and $expired.Count -and $null -ne $remote -and -not [System.IO.File]::Exists($runFile) -and
                    [DateTime]::UtcNow -ge $nextExpiryPrompt) {
                    $batch = @($expired | Select-Object -First $script:MaxBatch)
                    $message = "以下 MCC 地址已连续 90 个有效监测日未出现：$($batch -join ', ')`n`n" +
                        '其他设备或网络可能仍在使用这些地址。确认从公开规则列表删除并同步吗？'
                    if ($Watch) {
                        $questionBatch = $batch
                        $questionOperation = 'remove'
                        $questionJob = Start-MccQuestion $message
                    } elseif (Show-MccMessage $message -Question) {
                        try {
                            Start-MccSync $batch $runFile 'remove'
                            Show-MccMessage '已开始同步删除。GitHub 将先运行项目门禁，通过后才会推送。'
                        } catch { Show-MccMessage ((Format-MccError $_.Exception.Message) + ' 如果请求已发送，脚本会继续核查工作流；请勿重复提交。') }
                    }
                    $nextExpiryPrompt = [DateTime]::UtcNow.AddHours(24)
                }
                if (-not $Watch -and -not $observed.Count -and -not $pending.Count) {
                    Show-MccMessage '本次未发现新增 MCC IP；请在商店或系统更新下载期间重试。'
                } elseif (-not $Watch -and $pending.Count -and $null -eq $remote) {
                    Show-MccMessage '[MCC-E014] 候选 IP 已保存，但暂时无法读取远端列表；联网后可再次运行。'
                }
                Write-MccMirror $mirrorFile $pending $remote
                if ($Watch) {
                    $snapshotStatus = if ($snapshotOk) { '状态读取正常' } else { '状态读取失败，正在重试' }
                    $remoteStatus = if ($null -ne $remote) { '远端列表可用' } else { '远端列表不可用，正在重试' }
                    $syncStatus = if ([System.IO.File]::Exists($runFile)) { '同步任务待核查' } else { '无进行中的同步任务' }
                    Write-MccStatus "$snapshotStatus；本轮观察到 $($observed.Count) 个增长地址；Caching 地址 $($caching.Count) 个；待确认 $($pending.Count) 个；$remoteStatus；$syncStatus。"
                    $observedText = if ($observed.Count) { (@($observed | Sort-Object) -join ', ') } else { '无' }
                    $pendingText = if ($pending.Count) { (@($pending | Sort-Object) -join ', ') } else { '无' }
                    $cachingText = if ($caching.Count) { (@($caching | Sort-Object) -join ', ') } else { '无' }
                    $remoteText = if ($null -eq $remote) { '暂不可用' } elseif ($remote.Count) { (@($remote | Sort-Object) -join ', ') } else { '空' }
                    Write-MccStatus "本轮增长：$observedText`n  Caching 地址：$cachingText`n  本机待确认：$pendingText`n  远端项目列表：$remoteText"
                }
                $nextCycleWarning = [DateTime]::MinValue
            } catch {
                if (-not $Watch) { throw }
                if ([DateTime]::UtcNow -ge $nextCycleWarning) {
                    Show-MccBackgroundWarning '[MCC-E018] 本机监测处理失败；请检查 MCC 状态文件和目录权限。尚未写入的候选暂留内存，脚本会重试。'
                    $nextCycleWarning = [DateTime]::UtcNow.AddHours(24)
                }
            }
        } while ($Watch)
    } finally {
        if ($null -ne $questionJob) { Remove-Job $questionJob -Force -ErrorAction SilentlyContinue }
        if ($locked) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    try {
        if (-not $StateRoot) {
            if (-not $env:LOCALAPPDATA) { throw '[MCC-E006] LOCALAPPDATA 不可用。' }
            $StateRoot = Join-Path $env:LOCALAPPDATA 'myProxyRules\MCC'
        }
        if ($Install -and $Uninstall) { throw '[MCC-E002] 请只选择安装或移除其中一项。' }
        if ($Install) { Install-MccWatcher $StateRoot }
        elseif ($Uninstall) { Remove-MccWatcher }
        elseif ($Watch) { Start-MccMonitor $StateRoot }
        else { Start-MccSetup $StateRoot }
    } catch {
        Show-MccMessage (Format-MccError $_.Exception.Message)
        exit 1
    }
}
