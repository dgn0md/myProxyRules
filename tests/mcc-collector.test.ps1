$ErrorActionPreference = 'Stop'
Import-Module Microsoft.PowerShell.Management -ErrorAction Stop
Import-Module Microsoft.PowerShell.Utility -ErrorAction Stop
$repo = Split-Path -Parent $PSScriptRoot
. (Join-Path $repo 'tools/collect-mcc-ip.ps1')

function Assert-True([bool] $Value, [string] $Message) {
    if (-not $Value) { throw $Message }
}
function Assert-Throws([scriptblock] $Block, [string] $Message) {
    $threw = $false
    try { & $Block } catch { $threw = $true }
    if (-not $threw) { throw $Message }
}

$dir = Join-Path $repo ".local/tmp/mcc-collector-test-$([guid]::NewGuid().ToString('N'))"
[void] (New-Item -ItemType Directory -Force -Path $dir)
try {
    foreach ($address in @('1.0.0.1', '8.8.8.8', '172.15.1.1', '192.0.1.1')) {
        Assert-True (Test-MccPublicIPv4 $address) "Valid public IP rejected: $address"
    }
    foreach ($address in @('0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.1.1',
            '172.16.0.1', '192.0.0.1', '192.0.2.1', '192.168.1.1', '198.18.0.1',
            '198.51.100.1', '203.0.113.1', '224.0.0.1', '255.255.255.255', '01.2.3.4',
            '2001:db8::1', 'example.com')) {
        Assert-True (-not (Test-MccPublicIPv4 $address)) "Invalid IP accepted: $address"
    }
    Assert-True ((Format-MccError 'disk error') -match '^\[MCC-E099\]') 'Unexpected errors lack a diagnostic code'
    Assert-True ((Format-MccError '[MCC-E005] request failed') -match '^\[MCC-E005\]') 'Known diagnostic code was not preserved'
    # Repository synchronization must never overwrite local work or absorb unrelated commits.
    $fixtureRepo = Join-Path $dir 'repository'
    [void] (New-Item -ItemType Directory -Force -Path (Join-Path $fixtureRepo 'Rules'))
    Write-MccPending (Join-Path $fixtureRepo 'Rules/mcc_ip.list') (Read-MccList '1.0.0.1/32')
    $originalRepoTest = ${function:Test-MccRepository}
    $originalGit = ${function:Invoke-MccGit}
    $global:mccGitMode = 'dirty'
    $global:mccGitCalls = @()
    function Test-MccRepository { param([string] $RepositoryRoot); return $true }
    function Invoke-MccGit {
        param([string] $RepositoryRoot, [string[]] $GitArguments)
        $global:mccGitCalls += ,($GitArguments -join ' ')
        switch ($GitArguments[0]) {
            'branch' { return 'main' }
            'status' { if ($global:mccGitMode -eq 'dirty') { return ' M local-file' }; return '' }
            'diff' {
                switch ($global:mccGitMode) {
                    'other' { return 'README.md' }
                    'srs-only' { return 'Rules/sing-box/mcc_ip.srs' }
                    'clean-with-srs' { return "Rules/mcc_ip.list`nRules/sing-box/mcc_ip.srs" }
                    default { return 'Rules/mcc_ip.list' }
                }
            }
            'log' { if ($global:mccGitMode -eq 'untrusted') { return "someone`tchore: update confirmed MCC cache hosts" }; return "github-actions[bot]`tchore: update confirmed MCC cache hosts" }
            default { return '' }
        }
    }
    $repoRemote = Read-MccList "1.0.0.1/32`n8.8.8.8/32"
    $result = Sync-MccRepository $fixtureRepo $repoRemote
    Assert-True ($result -match '有改动' -and $global:mccGitCalls -notcontains 'merge --ff-only origin/main') 'Dirty repository was merged'
    $global:mccGitMode = 'other'; $global:mccGitCalls = @()
    $result = Sync-MccRepository $fixtureRepo $repoRemote
    Assert-True ($result -match '其他变更' -and $global:mccGitCalls -notcontains 'merge --ff-only origin/main') 'Unrelated remote changes were merged'
    $global:mccGitMode = 'srs-only'; $global:mccGitCalls = @()
    $result = Sync-MccRepository $fixtureRepo $repoRemote
    Assert-True ($result -match '其他变更' -and $global:mccGitCalls -notcontains 'merge --ff-only origin/main') 'SRS-only remote diff without mcc_ip.list was merged'
    $global:mccGitMode = 'untrusted'; $global:mccGitCalls = @()
    $result = Sync-MccRepository $fixtureRepo $repoRemote
    Assert-True ($result -match '非 MCC' -and $global:mccGitCalls -notcontains 'merge --ff-only origin/main') 'Non-workflow commit was merged'
    $global:mccGitMode = 'clean'; $global:mccGitCalls = @()
    $result = Sync-MccRepository $fixtureRepo $repoRemote
    Assert-True ($result -match '快进对齐' -and $global:mccGitCalls -contains 'merge --ff-only origin/main') 'Approved workflow update did not fast-forward'
    $global:mccGitMode = 'clean-with-srs'; $global:mccGitCalls = @()
    $result = Sync-MccRepository $fixtureRepo $repoRemote
    Assert-True ($result -match '快进对齐' -and $global:mccGitCalls -contains 'merge --ff-only origin/main') 'Approved workflow update with mcc_ip.srs did not fast-forward'
    Set-Item Function:Test-MccRepository $originalRepoTest
    Set-Item Function:Invoke-MccGit $originalGit
    $items = Read-MccList "# comment`n1.0.0.1/32`n"
    Assert-True ($items.Count -eq 1 -and $items.Contains('1.0.0.1/32')) 'Valid list did not parse'
    Assert-Throws { Read-MccList "1.0.0.1/32`n1.0.0.1/32`n" } 'Duplicate accepted'
    Assert-Throws { Read-MccList '1.0.0.0/24' } 'Network range accepted'

    $activityFile = Join-Path $dir 'activity.json'
    $known = Read-MccList "1.0.0.1/32`n8.8.8.8/32`n"
    $both = Read-MccList "1.0.0.1/32`n8.8.8.8/32`n"
    $firstOnly = Read-MccList '1.0.0.1/32'
    $date = [datetime]::new(2026, 1, 1)
    [void] (Update-MccActivity $activityFile $known $both $date.ToString('yyyy-MM-dd'))
    for ($i = 1; $i -le 89; $i++) {
        $expired = Update-MccActivity $activityFile $known $firstOnly $date.AddDays($i).ToString('yyyy-MM-dd')
    }
    Assert-True ($expired.Count -eq 0) 'Address expired before 90 valid days'
    $expired = Update-MccActivity $activityFile $known $firstOnly $date.AddDays(90).ToString('yyyy-MM-dd')
    Assert-True ($expired.Count -eq 1 -and $expired[0] -eq '8.8.8.8/32') 'Address did not expire after 90 valid days'
    $savedExpiredActivity = [IO.File]::ReadAllText($activityFile)
    $expired = Update-MccActivity $activityFile $known $both $date.AddDays(90).ToString('yyyy-MM-dd')
    Assert-True ($expired.Count -eq 0) 'Observed address stayed expired'
    $noActivity = Read-MccList ''
    [void] (Update-MccActivity $activityFile $known $noActivity $date.AddDays(200).ToString('yyyy-MM-dd'))
    $state = Get-Content -LiteralPath $activityFile -Raw | ConvertFrom-Json
    Assert-True ($state.dayCount -eq 91) 'Inactive dates counted as monitoring days'
    # An offline observation must refresh the host and never propose removals.
    [IO.File]::WriteAllText($activityFile, $savedExpiredActivity)
    $offlineExpired = Update-MccActivity $activityFile $null $both $date.AddDays(91).ToString('yyyy-MM-dd')
    Assert-True ($offlineExpired.Count -eq 0) 'Offline activity proposed a removal'
    $afterOffline = Update-MccActivity $activityFile $known $noActivity $date.AddDays(92).ToString('yyyy-MM-dd')
    Assert-True ($afterOffline.Count -eq 0) 'Offline observation was lost and could cause an incorrect expiry'

    $global:mccPhase = 0
    function Get-DeliveryOptimizationStatus {
        if ($global:mccPhase -eq 0) {
            return @(
                [pscustomobject] @{ FileId = 'active'; Status = 'Downloading'; CacheHost = '1.0.0.1'; BytesFromCacheServer = 10 },
                [pscustomobject] @{ FileId = 'changed'; Status = 'Downloading'; CacheHost = '8.8.8.8'; BytesFromCacheServer = 10 },
                [pscustomobject] @{ FileId = 'private'; Status = 'Downloading'; CacheHost = '10.0.0.1'; BytesFromCacheServer = 10 },
                [pscustomobject] @{ Status = 'Caching'; CacheHost = '8.8.4.4'; BytesFromCacheServer = 0 },
                [pscustomobject] @{ Status = 'Caching'; CacheHost = '192.168.1.1'; BytesFromCacheServer = 10 }
            )
        }
        return @(
            [pscustomobject] @{ FileId = 'active'; Status = 'Downloading'; CacheHost = '1.0.0.1'; BytesFromCacheServer = 20 },
            [pscustomobject] @{ FileId = 'changed'; Status = 'Downloading'; CacheHost = '1.0.0.1'; BytesFromCacheServer = 20 },
            [pscustomobject] @{ FileId = 'paused'; Status = 'Paused'; CacheHost = '8.8.8.8'; BytesFromCacheServer = 20 },
            [pscustomobject] @{ Status = 'Caching'; CacheHost = '8.8.4.4'; BytesFromCacheServer = 0 }
        )
    }
    $caching = $null
    $before = Get-MccSnapshot ([ref] $caching)
    Assert-True ($caching.Count -eq 1 -and $caching.Contains('8.8.4.4/32')) 'Caching hosts were not collected independently of file ID and byte count'
    $global:mccPhase = 1
    $after = Get-MccSnapshot
    $found = Find-MccObserved $before $after
    Assert-True ($found.Count -eq 1 -and $found.Contains('1.0.0.1/32')) 'Snapshot correlation admitted the wrong hosts'
    $pendingFile = Join-Path $dir 'pending.list'
    Write-MccPending $pendingFile $found
    $loaded = Read-MccPending $pendingFile
    Assert-True ($loaded.Count -eq 1 -and $loaded.Contains('1.0.0.1/32')) 'Pending list did not round-trip'
    $text = [IO.File]::ReadAllText($pendingFile)
    Write-MccPending $pendingFile $loaded
    Assert-True ([IO.File]::ReadAllText($pendingFile) -ceq $text) 'Duplicate update changed pending list'

    # Test the actual double-click entry point from a path containing spaces.
    if ($env:OS -eq 'Windows_NT') {
        $launcherDir = Join-Path $dir 'launcher with spaces'
        [void] (New-Item -ItemType Directory -Force -Path $launcherDir)
        $launcher = Join-Path $launcherDir 'Start-MCC.cmd'
        Copy-Item -LiteralPath (Join-Path $repo 'tools/Start-MCC.cmd') -Destination $launcher
        [IO.File]::WriteAllText((Join-Path $launcherDir 'collect-mcc-ip.ps1'), "Write-Host 'MCC_LAUNCHER_OK'`r`nexit 0`r`n")
        $launchOutput = & $env:ComSpec /d /c "echo.|`"$launcher`"" 2>&1
        $launchExit = $LASTEXITCODE
        Assert-True ($launchExit -eq 0 -and (($launchOutput -join "`n") -match 'MCC_LAUNCHER_OK')) 'Windows launcher failed'
    }

    # Windows PowerShell 5.1 must not treat a successful native stderr message as failure
    # or include it in the JSON/stdout consumed by the watcher.
    if ($env:OS -eq 'Windows_NT') {
        $global:mccGhFixture = Join-Path $dir 'fake-gh.cmd'
        [IO.File]::WriteAllText($global:mccGhFixture,
            "@echo off`r`nif `%1==fail exit /b 1`r`necho warning 1>&2`r`necho ok`r`nexit /b 0`r`n")
        function Get-MccGhPath { return $global:mccGhFixture }
        Assert-True ((Invoke-MccGh @('success')).Trim() -eq 'ok') 'Native stderr polluted or failed a successful gh request'
        Assert-Throws { Invoke-MccGh @('fail') } 'Native gh failure was accepted'
        # GitHub Actions propagates LASTEXITCODE after a successful PowerShell script.
        $global:LASTEXITCODE = 0
    }

    $global:mccGhCalls = @()
    $global:mccRunFile = Join-Path $dir 'pending-run.json'
    $global:mccDispatchFail = $false
    function Invoke-MccGh([string[]] $Arguments) {
        $global:mccGhCalls += ,$Arguments
        if ($Arguments[0] -eq 'workflow') {
            Assert-True ([IO.File]::Exists($global:mccRunFile)) 'Dispatch preceded durable approved request'
            if ($global:mccDispatchFail) { throw 'Synthetic lost dispatch response' }
        }
        return ''
    }
    $runFile = $global:mccRunFile
    Start-MccSync @('1.0.0.1/32') $runFile
    $run = Get-Content -LiteralPath $runFile -Raw | ConvertFrom-Json
    Assert-True ($run.candidates.Count -eq 1 -and $run.candidates[0] -eq '1.0.0.1/32') 'Run state missing candidate'
    Assert-True ($global:mccGhCalls.Count -eq 2) 'GitHub CLI was not called as expected'
    Assert-True (($global:mccGhCalls[1] -join ' ') -match 'candidates=1\.0\.0\.1') 'Workflow did not receive host'
    Assert-Throws { Start-MccSync @('10.0.0.1/32') $runFile } 'Invalid batch submitted'
    $global:mccDispatchFail = $true
    Assert-Throws { Start-MccSync @('1.0.0.1/32') $runFile } 'Lost dispatch response was ignored'
    $uncertainRun = Get-Content -LiteralPath $runFile -Raw | ConvertFrom-Json
    Assert-True ($uncertainRun.candidates[0] -eq '1.0.0.1/32') 'Uncertain dispatch lost the approved request'
    $global:mccDispatchFail = $false
    Start-MccSync @('1.0.0.1/32') $runFile 'remove'
    $removal = Get-Content -LiteralPath $runFile -Raw | ConvertFrom-Json
    Assert-True ($removal.operation -eq 'remove' -and (($global:mccGhCalls[-1] -join ' ') -match 'operation=remove')) 'Removal operation was not submitted'

    $originalGh = ${function:Invoke-MccGh}
    function Invoke-MccGh([string[]] $Arguments) {
        if ($Arguments[1] -eq 'list') { return '[{"databaseId":123,"displayTitle":"MCC IP sample","status":"in_progress","conclusion":""}]' }
        return '{"jobs":[{"name":"validate-and-push","status":"in_progress","steps":[{"name":"Verify generated artifacts","status":"in_progress"}]}]}'
    }
    Assert-True ((Get-MccRunStatus ([pscustomobject] @{ requestId = 'sample' })) -eq 'running' -and $script:mccRunDetail -eq 'validate-and-push / Verify generated artifacts') 'Running workflow step was not shown'
    function Invoke-MccGh([string[]] $Arguments) {
        return '[{"databaseId":123,"displayTitle":"MCC IP failed-request","status":"completed","conclusion":"failure"},{"databaseId":124,"displayTitle":"MCC IP other-request","status":"completed","conclusion":"success"}]'
    }
    Assert-True ((Get-MccRunStatus ([pscustomobject] @{ requestId = 'failed-request' })) -eq 'failed') 'Unrelated successful workflow masked the requested failure'
    Assert-True ((Get-MccRunStatus ([pscustomobject] @{ requestId = 'other-request' })) -eq 'success') 'Requested successful workflow was not matched'
    Assert-True ((Get-MccRunStatus ([pscustomobject] @{ requestId = 'missing-request' })) -eq 'pending') 'Unrelated workflows matched a missing request'
    Set-Item Function:Invoke-MccGh $originalGh

    # Exercise the standalone monitoring flow without network access or Windows services.
    $global:mccPhase = 0
    $global:mccConfirmed = $true
    $global:mccSubmitted = @()
    function Start-Sleep { param([int] $Seconds) }
    function Get-MccRemoteList { return ,(Read-MccList "# existing`n8.8.8.8/32`n") }
    function Show-MccMessage { param([string] $Message, [switch] $Question); if ($Question) { return $global:mccConfirmed } }
    function Start-MccSync { param([string[]] $Batch, [string] $RunFile, [string] $Operation = 'add'); $global:mccSubmitted += $Operation }
    function Get-DeliveryOptimizationStatus {
        $global:mccPhase++
        return @(
            [pscustomobject] @{ FileId = 'new'; Status = 'Downloading'; CacheHost = '1.0.0.1'; BytesFromCacheServer = $global:mccPhase },
            [pscustomobject] @{ FileId = 'remote'; Status = 'Downloading'; CacheHost = '8.8.8.8'; BytesFromCacheServer = $global:mccPhase }
        )
    }
    $approvedDir = Join-Path $dir 'approved'
    Start-MccMonitor $approvedDir
    $approved = Read-MccPending (Join-Path $approvedDir 'pending.list')
    $mirror = Read-MccPending (Join-Path $approvedDir 'mcc_ip.list')
    Assert-True ($approved.Count -eq 1 -and $approved.Contains('1.0.0.1/32')) 'Monitor failed to compare with remote'
    Assert-True ($mirror.Count -eq 2 -and $mirror.Contains('1.0.0.1/32') -and $mirror.Contains('8.8.8.8/32')) 'Local mirror is incomplete'
    Assert-True ($global:mccSubmitted.Count -eq 1 -and $global:mccSubmitted[0] -eq 'add') 'Approved IP was not submitted'

    $global:mccConfirmed = $false
    $global:mccSubmitted = @()
    $declinedDir = Join-Path $dir 'declined'
    Start-MccMonitor $declinedDir
    $declined = Read-MccPending (Join-Path $declinedDir 'pending.list')
    Assert-True ($declined.Count -eq 1 -and $global:mccSubmitted.Count -eq 0) 'Declined IP was submitted or discarded'

    # Cached hosts become candidates even with no growth, but do not count as an active day.
    function Get-DeliveryOptimizationStatus { return [pscustomobject] @{ Status = 'Caching'; CacheHost = '8.8.4.4'; BytesFromCacheServer = 0 } }
    $cachedDir = Join-Path $dir 'cached'
    Start-MccMonitor $cachedDir
    $cachedPending = Read-MccPending (Join-Path $cachedDir 'pending.list')
    $cachedActivity = Get-Content -LiteralPath (Join-Path $cachedDir 'activity.json') -Raw | ConvertFrom-Json
    Assert-True ($cachedPending.Contains('8.8.4.4/32') -and $cachedActivity.dayCount -eq 0 -and $global:mccSubmitted.Count -eq 0) 'Cached candidate was lost, treated as an active day, or submitted without consent'

    # A completed workflow may become visible in the remote list after a delay.
    $syncDir = Join-Path $dir 'sync-reconcile'
    [void] (New-Item -ItemType Directory -Force -Path $syncDir)
    $syncRun = Join-Path $syncDir 'pending-run.json'
    Write-MccPending (Join-Path $syncDir 'pending.list') (Read-MccList '8.8.4.4/32')
    [IO.File]::WriteAllText($syncRun, '{"requestId":"test","operation":"add","candidates":["8.8.4.4/32"],"createdUtc":"2026-01-01T00:00:00Z"}')
    function Get-MccRunStatus { param($Run); return 'success' }
    Start-MccMonitor $syncDir
    Assert-True ((Test-Path -LiteralPath $syncRun) -and (Read-MccPending (Join-Path $syncDir 'pending.list')).Contains('8.8.4.4/32')) 'Unreflected successful sync was not retained for retry'
    function Get-MccRemoteList { return ,(Read-MccList "8.8.8.8/32`n8.8.4.4/32`n") }
    function Get-MccRunStatus { param($Run); return 'running' }
    Start-MccMonitor $syncDir
    Assert-True ((Test-Path -LiteralPath $syncRun) -and -not (Read-MccPending (Join-Path $syncDir 'pending.list')).Contains('8.8.4.4/32')) 'Remote confirmation was ignored while a sync is running'
    function Get-MccRunStatus { param($Run); return 'success' }
    Start-MccMonitor $syncDir
    Assert-True (-not (Test-Path -LiteralPath $syncRun) -and -not (Read-MccPending (Join-Path $syncDir 'pending.list')).Contains('8.8.4.4/32')) 'Remote confirmation did not clear the pending candidate'
    # A dispatch that cannot yet be found remains uncertain even after ten minutes.
    [IO.File]::WriteAllText($syncRun, '{"requestId":"test","operation":"add","candidates":["8.8.4.4/32"],"createdUtc":"2020-01-01T00:00:00Z"}')
    Write-MccPending (Join-Path $syncDir 'pending.list') (Read-MccList '8.8.4.4/32')
    function Get-MccRemoteList { return ,(Read-MccList '8.8.8.8/32') }
    function Get-MccRunStatus { param($Run); return 'pending' }
    $global:mccSubmitted = @()
    Start-MccMonitor $syncDir
    Assert-True ((Test-Path -LiteralPath $syncRun) -and (Read-MccPending (Join-Path $syncDir 'pending.list')).Contains('8.8.4.4/32') -and $global:mccSubmitted.Count -eq 0) 'Uncertain dispatch was discarded or submitted again'
    Remove-Item Function:Get-MccRunStatus
    function Get-MccRemoteList { return ,(Read-MccList "# existing`n8.8.8.8/32`n") }

    # A stale host is removed only after an explicit confirmation.
    $staleDir = Join-Path $dir 'stale'
    [void] (New-Item -ItemType Directory -Force -Path $staleDir)
    [IO.File]::WriteAllText((Join-Path $staleDir 'activity.json'), $savedExpiredActivity)
    function Get-MccRemoteList { return ,(Read-MccList "1.0.0.1/32`n8.8.8.8/32`n") }
    function Get-DeliveryOptimizationStatus {
        $global:mccPhase++
        return [pscustomobject] @{ FileId = 'new'; Status = 'Downloading'; CacheHost = '1.0.0.1'; BytesFromCacheServer = $global:mccPhase }
    }
    $global:mccConfirmed = $false
    $global:mccSubmitted = @()
    Start-MccMonitor $staleDir
    Assert-True ($global:mccSubmitted.Count -eq 0) 'Declined removal was submitted'
    $global:mccConfirmed = $true
    Start-MccMonitor $staleDir
    Assert-True ($global:mccSubmitted.Count -eq 1 -and $global:mccSubmitted[0] -eq 'remove') 'Confirmed removal was not submitted'
    function Get-MccRemoteList { return ,(Read-MccList "# existing`n8.8.8.8/32`n") }

    # Offline operation keeps the last remote mirror and adds pending observations.
    $offlineMirror = Join-Path $dir 'offline-mirror.list'
    Write-MccPending $offlineMirror (Read-MccList '8.8.8.8/32')
    Write-MccMirror $offlineMirror $declined $null
    $offline = Read-MccPending $offlineMirror
    Assert-True ($offline.Count -eq 2 -and $offline.Contains('1.0.0.1/32') -and $offline.Contains('8.8.8.8/32')) 'Offline mirror lost addresses'
    $orphan = Join-Path $dir ('pending.list.' + ('a' * 32) + '.tmp')
    $backup = $orphan + '.bak'
    [IO.File]::WriteAllText($orphan, 'interrupted')
    [IO.File]::WriteAllText($backup, 'interrupted')
    Remove-MccTemporaryFiles $dir
    Assert-True (-not [IO.File]::Exists($orphan) -and -not [IO.File]::Exists($backup)) 'Interrupted atomic write was not cleaned'
    Assert-True (@(Get-ChildItem -LiteralPath $dir -Recurse -Filter '*.tmp').Count -eq 0) 'Temporary files were not cleaned'

    # A broken Delivery Optimization service must not block already saved candidates.
    $script:Watch = $true
    $global:mccWarnings = 0
    function Get-DeliveryOptimizationStatus { throw 'Synthetic service failure' }
    function Show-MccBackgroundWarning { param([string] $Message); $global:mccWarnings++ }
    function Start-MccQuestion { param([string] $Message); $script:Watch = $false; return $null }
    function Show-MccMessage {
        param([string] $Message, [switch] $Question)
        if ($Question) { $script:Watch = $false; return $false }
    }
    Start-MccMonitor $declinedDir
    $afterFailure = Read-MccPending (Join-Path $declinedDir 'pending.list')
    Assert-True ($global:mccWarnings -eq 1 -and $afterFailure.Contains('1.0.0.1/32')) 'Service failure blocked pending candidates or missed the warning'
    # An unanswered background confirmation must not stop collection, and declining
    # it must not submit anything after multiple monitoring iterations.
    $script:Watch = $true
    $global:mccPhase = 0
    $global:mccSubmitted = @()
    $global:mccStatusLines = @()
    function Show-MccDashboard { param([string] $Summary, [string] $Addresses, [string] $Work); $global:mccStatusLines += "$Summary`n$Addresses`n当前工作：$Work" }
    $global:mccFakeJob = [pscustomobject] @{ State = 'Running' }
    function Start-MccQuestion { param([string] $Message); return $global:mccFakeJob }
    function Receive-Job { param($Job); $script:Watch = $false; return $false }
    function Remove-Job { param($Job, [switch] $Force) }
    function Get-DeliveryOptimizationStatus {
        $global:mccPhase++
        if ($global:mccPhase -ge 4) { $global:mccFakeJob.State = 'Completed' }
        return [pscustomobject] @{ FileId = 'new'; Status = 'Downloading'; CacheHost = '1.0.0.1'; BytesFromCacheServer = $global:mccPhase }
    }
    Start-MccMonitor (Join-Path $dir 'background-question')
    Assert-True ($global:mccPhase -ge 4 -and $global:mccSubmitted.Count -eq 0) 'Background confirmation stopped polling or submitted without consent'
    Assert-True (($global:mccStatusLines -join "`n") -match '状态读取正常；本轮观察到 1 个增长地址；Caching 地址 0 个；待确认 1 个；远端列表可用') 'Monitor did not show a useful successful polling status'
    Assert-True (($global:mccStatusLines -join "`n") -match '本轮增长：1\.0\.0\.1/32\s+Caching 地址：无\s+本机待确认：1\.0\.0\.1/32\s+远端项目列表：8\.8\.8\.8/32') 'Monitor did not show observed, pending and remote IPs separately'
    Assert-True (($global:mccStatusLines -join "`n") -match '当前工作：读取 Windows 传递优化状态' -and ($global:mccStatusLines -join "`n") -match '当前工作：本轮完成') 'Monitor did not show the actual work and completion'
    $script:Watch = $false
    Remove-Item Function:Start-MccQuestion, Function:Receive-Job, Function:Remove-Job
    # A transient state-file failure must retain observations and retry on recovery.
    $script:Watch = $true
    $global:mccPhase = 0
    $global:mccFailedWrite = $false
    $global:mccFailedCleanup = $false
    $originalCleanup = ${function:Remove-MccTemporaryFiles}
    function Remove-MccTemporaryFiles {
        param([string] $Root)
        if (-not $global:mccFailedCleanup) { $global:mccFailedCleanup = $true; throw 'Synthetic cleanup failure' }
        & $originalCleanup $Root
    }
    $originalWriteMccPending = ${function:Write-MccPending}
    function Write-MccPending {
        param([string] $Path, [System.Collections.Generic.HashSet[string]] $Items)
        if (-not $global:mccFailedWrite) { $global:mccFailedWrite = $true; throw 'Synthetic write failure' }
        & $originalWriteMccPending $Path $Items
    }
    function Start-MccQuestion { param([string] $Message); return $null }
    function Get-DeliveryOptimizationStatus {
        $global:mccPhase++
        if ($global:mccPhase -ge 3) { $script:Watch = $false }
        return [pscustomobject] @{ FileId = 'new'; Status = 'Downloading'; CacheHost = '1.0.0.1'; BytesFromCacheServer = $global:mccPhase }
    }
    $recoveredDir = Join-Path $dir 'recovered-write'
    [void] (New-Item -ItemType Directory -Force -Path $recoveredDir)
    $recoveredOrphan = Join-Path $recoveredDir ('pending.list.' + ('b' * 32) + '.tmp')
    [IO.File]::WriteAllText($recoveredOrphan, 'interrupted')
    Start-MccMonitor $recoveredDir
    $recovered = Read-MccPending (Join-Path $recoveredDir 'pending.list')
    Assert-True ($global:mccFailedWrite -and $recovered.Contains('1.0.0.1/32')) 'Transient write failure lost an observation'
    Assert-True ($global:mccFailedCleanup -and -not [IO.File]::Exists($recoveredOrphan)) 'Cleanup did not recover after a temporary failure'
    Set-Item Function:Remove-MccTemporaryFiles $originalCleanup
    Set-Item Function:Write-MccPending $originalWriteMccPending
    Remove-Item Function:Start-MccQuestion
    # Restore a working synthetic command for the setup checks below.
    function Get-DeliveryOptimizationStatus { return @() }

    # First-run setup needs no arguments and still enables local monitoring without gh.
    $previousOs = $env:OS
    $env:OS = 'Windows_NT'
    $global:mccInstalled = $false
    $global:mccPrompts = @()
    function Get-MccGhPath { return $null }
    function Show-MccMessage {
        param([string] $Message, [switch] $Question)
        if ($Question) {
            $global:mccPrompts += $Message
            return $Message -eq '是否启用登录后自动监测，并立即开始？'
        }
    }
    function Install-MccWatcher { param([string] $Root); $global:mccInstalled = $true }
    try {
        Start-MccSetup (Join-Path $dir 'setup')
        Assert-True $global:mccInstalled 'First-run setup did not enable monitoring'
        Assert-True ($global:mccPrompts -contains '是否启用登录后自动监测，并立即开始？') 'First-run setup did not request consent'
    } finally {
        $env:OS = $previousOs
    }
    Write-Host 'MCC PowerShell synthetic collector checks passed'
} finally {
    Remove-Variable mccPhase, mccGhCalls, mccConfirmed, mccSubmitted, mccInstalled, mccPrompts, mccGhFixture, mccWarnings, mccRunFile, mccDispatchFail, mccFakeJob, mccFailedWrite, mccFailedCleanup, mccStatusLines, mccGitMode, mccGitCalls -Scope Global -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
}
