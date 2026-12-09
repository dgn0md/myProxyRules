# 🪟 Windows MCC 缓存 IP

Windows 传递优化可能直接通过 IP 访问 Microsoft Connected Cache（MCC）。[mcc_ip.list](../Rules/mcc_ip.list) 保存经用户逐批确认的公网 IPv4 /32，交由 `Microsoft Bulk Direct` 处理。

## 开始使用

1. 在 Windows 10/11 的 Mihomo 使用环境中下载并双击 [Start-MCC.cmd](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/tools/Start-MCC.cmd)。入口会下载本项目采集脚本；也可将两者放在同一目录。
2. 按向导提示设置。同步到本仓库需要 GitHub CLI 登录、运行 Actions 的权限以及工作流向 `main` 推送的权限；缺少 CLI 时向导提供安装指引。本地观察不要求登录或联网。
3. 同意自动监测后，开始 Windows 更新或商店下载。候选地址需逐批确认适合直连和公开同步；待确认期间继续监测，候选或活动状态改变时需重新确认。选择否或网络失败时候选保留本机。

| 流程 | 行为与边界 |
| --- | --- |
| 观察 | 采集 `Caching` 的 `CacheHost`，以及同一任务 `Downloading` 时地址未变且缓存字节增长的 `CacheHost`。仅接受公网 IPv4；不采集普通对等节点。 |
| 确认 | `Caching` 可能是历史记录，不证明当前下载或直连可用；每批最多确认 50 个地址。窗口可能显示敏感地址，请勿公开。 |
| 同步 | 确认后由 GitHub Actions 校验地址、运行 Windows 采集测试和项目门禁，再非强制推送；远端出现地址后才清除待同步记录。 |
| 失败 | 权限、网络或门禁失败时保留候选；发送结果不确定时按请求标识继续查询，不自动重复提交。 |
| 本地仓库 | 仓库内启动时自动关联；单独下载时可指定仓库或留空。仅在干净 `main`、可快进且差异仅为 MCC 工作流列表提交时自动对齐。 |

监测窗口每 10 秒刷新；有候选或同步任务时约每 30 秒检查远端，否则约每 5 分钟。关闭窗口停止本次监测；设置自动启动后，下次登录再次运行。旧版隐藏进程升级后可能需要注销再登录。入口和后台仅为当前 PowerShell 进程使用 `ExecutionPolicy Bypass`，不修改系统执行策略。

## 路由与过期

| 项目 | 说明 |
| --- | --- |
| 命中 | 仅无域名 TCP/80、匹配列表的连接进入 `Microsoft Bulk Direct`，默认 `Direct`；关闭组时移除规则，不改变 DNS。 |
| 优先级 | 在 `apple_ip`、`private_ip` 之后，其他服务 IP 和 `cn_ip` 之前；前面的域名或安全规则可能先命中。 |
| 风险 | IP 可能共用或重新分配；地址出现在缓存状态不代表永久专用或直连可用，其他无域名 TCP/80 连接也可能受影响。 |
| 过期 | 仅实际观察到缓存字节增长的日期算有效监测日；连续 90 个有效监测日未出现时询问是否删除，确认后才同步。其他设备可能仍使用。 |

本机 `%LOCALAPPDATA%\myProxyRules\MCC` 保存候选、远端列表镜像、活动序号与同步状态，不保存任务标识、下载链接、传输字节数、对等节点或设备日志。实际地址只在用户确认后公开；运行状态不另存日志。

## 🛠️ 诊断

窗口和命令行的 `[MCC-E...]` 标识可识别的故障，退出码为 `0` 或 `1`。请勿公开包含本机路径或候选地址的状态。

| 代码 | 含义与处理 |
| --- | --- |
| `MCC-E001` | 入口下载采集脚本失败；检查网络和下载来源后重试。 |
| `MCC-E002` | 地址列表、批次或启动参数无效；检查是否为不重复的公网 IPv4 /32、批次是否为 1–50 个，以及参数是否冲突。 |
| `MCC-E003` | 活动记录格式或计数无效；停止过期判断，检查本机 `activity.json`，不要直接删除记录后假定旧地址已完成 90 天观察。 |
| `MCC-E004` | 未找到 GitHub CLI；安装并登录后重新打开向导。 |
| `MCC-E005` | GitHub CLI 请求失败；检查登录、网络、Actions 和仓库权限。发送结果不确定时先查看任务记录及 Actions，勿重复提交。 |
| `MCC-E006` | Windows 版本、组件、启动目录或本机环境不满足要求；检查系统及提示的路径。 |
| `MCC-E007` | 向导无法读取传递优化状态；检查服务与当前用户的读取权限。 |
| `MCC-E008` | 同一用户已有监测进程；避免同时启动另一份。 |
| `MCC-E009` | 后台暂时无法读取传递优化状态；检查服务与权限，脚本会重试。 |
| `MCC-E010` | 活动记录无法读取、校验或写入；暂停过期判断，检查 `activity.json` 与目录权限。 |
| `MCC-E011` | GitHub Actions 任务失败或取消；查看对应运行结果，候选仍在本机。 |
| `MCC-E012` | 超时仍未找到本次工作流；先检查 GitHub Actions，避免重复发送。 |
| `MCC-E013` | 后台确认窗口无法显示；本次未提交，检查交互式桌面并等待重新询问。 |
| `MCC-E014` | 远端列表不可读或已有同步任务；检查网络与现有任务，候选仍在本机。 |
| `MCC-E015` | 工作流成功但远端列表尚未反映全部操作；检查远端列表和运行结果。 |
| `MCC-E016` | 无法查询工作流或读取本机 `pending-run.json`；检查网络、登录和该文件，记录会保留并重试。 |
| `MCC-E017` | 无法清理中断遗留的临时文件；检查本机 MCC 目录权限或文件占用，监测会继续重试。 |
| `MCC-E018` | 本机监测处理失败；检查状态文件、磁盘与目录权限。尚未写入的候选暂留进程内存并重试，进程终止前仍未写入则可能丢失。 |
| `MCC-E099` | 未分类的本机异常；后续说明来自系统或 PowerShell，请检查对应路径、权限或错误详情。 |

工作流内部失败请查看对应 Actions 日志；暂时性故障会限频提示并重试。

## 停止与清理

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\myProxyRules\MCC\collect-mcc-ip.ps1" -Uninstall
```

卸载移除登录启动项，已运行进程在注销时结束；本机列表保留，可在确认不再需要后删除目录。脚本会清理正常和中断遗留的临时文件。

参考：[Microsoft Connected Cache for ISP](https://learn.microsoft.com/en-us/windows/deployment/do/mcc-isp-overview) · [监测传递优化](https://learn.microsoft.com/en-us/windows/deployment/do/waas-delivery-optimization-monitor)。
