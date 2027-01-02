param([switch]$Verify)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$Local = Join-Path $Root '.local'
$Modules = Join-Path $Root 'node_modules'
foreach ($Directory in @($Local, $Modules)) {
    if ((Test-Path -LiteralPath $Directory) -and ((Get-Item -Force -LiteralPath $Directory).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "拒绝使用链接目录：$Directory"
    }
}
$NodeVersion = (Get-Content -Raw '.node-version').Trim()
$NpmVersion = (Get-Content -Raw '.npm-version').Trim()
if ($NodeVersion -ne '26.15.1') { throw 'Node 版本没有对应的 Windows 锁定摘要，请更新启动脚本。' }
$Cpu = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
switch ($Cpu) {
    'AMD64' { $Platform = 'win-x64'; $Expected = 'd2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e' }
    'ARM64' { $Platform = 'win-arm64'; $Expected = '41319cc1ed09ff2ec785fcc23343867d03e9479c5ebed3546a7fa50fb220729a' }
    default { throw "不支持此 Windows 处理器：$Cpu" }
}
$Toolchain = Join-Path $Local 'toolchain'
$NodeDir = Join-Path $Toolchain "node-v$NodeVersion-$Platform"
$Node = Join-Path $NodeDir 'node.exe'
$ArchiveName = "node-v$NodeVersion-$Platform.zip"
$Archive = Join-Path $Toolchain "downloads\$ArchiveName"
$RuntimePlatform = $Platform -replace '^win-', 'win32-'
$NpmPrefix = Join-Path $Toolchain "npm\$RuntimePlatform"
$DependencyPrefix = Join-Path $Modules ".platform\$RuntimePlatform"
foreach ($Directory in @($Toolchain, (Join-Path $Local 'tmp'), (Join-Path $Local 'home'), (Join-Path $Toolchain 'npm'), $NpmPrefix, (Join-Path $Modules '.platform'), $DependencyPrefix, (Join-Path $DependencyPrefix 'node_modules'))) {
    if ((Test-Path -LiteralPath $Directory) -and ((Get-Item -Force -LiteralPath $Directory).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "拒绝使用链接目录：$Directory"
    }
}
$NpmCli = Join-Path $NpmPrefix 'node_modules\npm\bin\npm-cli.js'
@($Toolchain, (Split-Path $Archive), (Join-Path $Local 'home'), (Join-Path $Local 'tmp'), (Join-Path $Local 'npm-cache'), (Join-Path $NpmPrefix 'etc')) | ForEach-Object { New-Item -Force -ItemType Directory $_ | Out-Null }
if (-not (Test-Path (Join-Path $NpmPrefix 'etc\npmrc'))) { New-Item -ItemType File (Join-Path $NpmPrefix 'etc\npmrc') | Out-Null }
$env:HOME = Join-Path $Local "home\$RuntimePlatform"
$env:USERPROFILE = $env:HOME
$env:APPDATA = Join-Path $env:HOME 'AppData\Roaming'
$env:LOCALAPPDATA = Join-Path $env:HOME 'AppData\Local'
$env:TEMP = Join-Path $Local "tmp\$RuntimePlatform"
$env:TMP = $env:TEMP
$env:npm_config_userconfig = Join-Path $Root '.npmrc'
$env:npm_config_globalconfig = Join-Path $NpmPrefix 'etc\npmrc'
$env:npm_config_cache = Join-Path $Local "npm-cache\$RuntimePlatform"
$env:npm_config_global = 'false'
$env:npm_config_registry = 'https://registry.npmjs.org/'
$env:NODE_USE_ENV_PROXY = '1'
$env:MYPROXY_LOCAL_RUNTIME = '1'
Remove-Item Env:NODE_PATH, Env:NODE_OPTIONS, Env:npm_config_prefix -ErrorAction SilentlyContinue
$env:NODE_OPTIONS = '--require="' + ((Join-Path $PSScriptRoot 'runtime-isolation.js') -replace '\\', '/') + '"'
@($env:HOME, $env:TEMP, $env:npm_config_cache) | ForEach-Object { New-Item -Force -ItemType Directory $_ | Out-Null }
$CurrentNodeVer = if (Test-Path $Node) { try { (& $Node --version 2>$null) } catch { '' } } else { '' }
if ($LASTEXITCODE -ne 0) { $CurrentNodeVer = '' }
if ($CurrentNodeVer -ne "v$NodeVersion") {
    if (-not (Test-Path $Archive)) {
        Write-Host "首次启动：下载 Node.js $NodeVersion..."
        try { Invoke-WebRequest -TimeoutSec 120 -UseBasicParsing "https://nodejs.org/dist/v$NodeVersion/$ArchiveName" -OutFile "$Archive.part" }
        catch {
            Remove-Item -Force "$Archive.part" -ErrorAction SilentlyContinue
            Write-Host '官方地址不可用，尝试华为云镜像。'
            Invoke-WebRequest -TimeoutSec 120 -UseBasicParsing "https://mirrors.huaweicloud.com/nodejs/$NodeVersion/$ArchiveName" -OutFile "$Archive.part"
        }
        Move-Item -Force "$Archive.part" $Archive
    }
    if ((Get-FileHash -Algorithm SHA256 $Archive).Hash.ToLowerInvariant() -ne $Expected) {
        Remove-Item -Force $Archive
        throw 'Node 归档 SHA-256 不匹配，已停止安装。'
    }
    $Extract = Join-Path $Toolchain 'windows-extract'
    Remove-Item -Recurse -Force $Extract -ErrorAction SilentlyContinue
    Expand-Archive -LiteralPath $Archive -DestinationPath $Extract
    Remove-Item -Recurse -Force $NodeDir -ErrorAction SilentlyContinue
    Move-Item (Join-Path $Extract "node-v$NodeVersion-$Platform") $NodeDir
    Remove-Item -Recurse -Force $Extract
}
if ((& $Node --version) -ne "v$NodeVersion") { throw '本地 Node 版本校验失败。' }
$env:MYPROXY_NODE_BIN = $Node
$env:MYPROXY_NPM_CLI = $NpmCli
$env:PATH = "$NodeDir;$(Join-Path $DependencyPrefix 'node_modules\.bin');$env:PATH"
$BundledNpm = Join-Path $NodeDir 'node_modules\npm\bin\npm-cli.js'
$ActualNpm = if (Test-Path $NpmCli) { try { (& $Node $NpmCli --version 2>$null) } catch { '' } } else { '' }
if ($LASTEXITCODE -ne 0) { $ActualNpm = '' }
if ($ActualNpm -ne $NpmVersion) {
    Write-Host "安装项目本地 npm $NpmVersion..."
    & $Node $BundledNpm install --prefix $NpmPrefix "npm@$NpmVersion" --save-exact --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw '安装本地 npm 失败。' }
}
if ((& $Node $NpmCli --version) -ne $NpmVersion) { throw '本地 npm 版本校验失败。' }
$DependencyLock = Join-Path $DependencyPrefix 'package-lock.json'
$LockMatches = (Test-Path -LiteralPath $DependencyLock) -and ((Get-FileHash -Algorithm SHA256 -LiteralPath $DependencyLock).Hash -eq (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $Root 'package-lock.json')).Hash)
if (-not (Test-Path (Join-Path $DependencyPrefix 'node_modules\yaml')) -or -not $LockMatches) {
    Write-Host '安装项目依赖...'
    New-Item -ItemType Directory -Force -Path $DependencyPrefix | Out-Null
    Copy-Item -LiteralPath (Join-Path $Root 'package.json'), (Join-Path $Root 'package-lock.json') -Destination $DependencyPrefix -Force
    & (Join-Path $PSScriptRoot 'npmw.cmd') ci --prefix $DependencyPrefix --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) {
        Remove-Item -Force -LiteralPath $DependencyLock -ErrorAction SilentlyContinue
        throw '安装项目依赖失败。'
    }
}
& (Join-Path $PSScriptRoot 'nodew.cmd') (Join-Path $PSScriptRoot 'clean-stale-local.js') --toolchain-only
if ($LASTEXITCODE -ne 0) { throw '清理过期本地工具链失败。' }
if ($Verify) {
    & (Join-Path $PSScriptRoot 'nodew.cmd') --test (Join-Path $Root 'tests\workbench.test.js')
    exit $LASTEXITCODE
}
Write-Host '请在浏览器打开 http://127.0.0.1:18847/，完成配置后下载导入。'
Write-Host '保持此窗口开启；按 Ctrl+C 停止工作台。'
& (Join-Path $PSScriptRoot 'nodew.cmd') (Join-Path $Root 'tools\workbench.js')
exit $LASTEXITCODE
