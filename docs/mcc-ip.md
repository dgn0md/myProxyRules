# Windows MCC 缓存 IP

[文档首页](../README.md) / Windows MCC 缓存 IP

Windows 传递优化可能直接通过 IP 访问 Microsoft Connected Cache（MCC）。用户逐批确认的公网 IPv4 `/32` 写入 [`mcc_ip.list`](../Rules/mcc_ip.list)，由 `Direct Bulk` 处理。

## 工作流程

```mermaid
flowchart LR
  D["传递优化下载/Caching"] --> O["本地观察与候选 (公网 IPv4)"]
  O --> U["人工逐批确认 (≤50 个)"]
  U --> A["GitHub Actions 校验 + 门禁"]
  A --> R["非强制推送 Rules/mcc_ip.list"]
  R --> E["连续 90 个有效监测日未出现 → 确认移除"]
```

## 启动向导

1. 在 Windows 10 / 11 下载并双击 [Start-MCC.cmd](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/tools/Start-MCC.cmd)（自动下载采集脚本）。
2. 按向导设置监测；仅本机观察无需登录，同步仓库需 GitHub CLI 登录及 Actions / `main` 推送权限。
3. 开始 Windows 更新或 Microsoft Store 下载后，逐批确认候选地址（每批最多 50 个，最多排队 100 个同步请求）。

## 观察、确认与同步

| 阶段 | 行为 |
| --- | --- |
| **观察** | 采集 `Caching` 的 `CacheHost`，以及同一任务 `Downloading` 且缓存字节增长时的 `CacheHost`；仅接受公网 IPv4 |
| **判断** | `Caching` 可能是历史记录，不证明当前下载正在使用或直连可用 |
| **同步** | 确认后由 Actions 校验地址、运行 Windows 测试与项目门禁并非强制推送；远端出现地址后清除待同步记录 |
| **失败** | 权限、网络或门禁失败时保留候选；发送结果不确定时按请求标识查询，不自动重复提交 |
| **本地仓库** | 仅在干净 `main`、可快进且差异仅为 MCC 工作流列表提交时自动对齐 |

- 监测窗口每 `10s` 刷新；有候选/同步任务时约 `30s` 查远端，否则约 `5m`。关闭窗口停止本次监测；入口和后台仅对当前进程使用 `ExecutionPolicy Bypass`。

## 路由与过期边界

| 项目 | 行为与边界 |
| --- | --- |
| **路由条件** | 仅无域名 TCP/80 且匹配列表的连接进入 `Direct Bulk`（默认 `Direct`）；关闭组时移除规则，不改 DNS |
| **匹配顺序** | 位于 `apple_ip`、`private_ip` 之后，其他服务 IP 与 `cn_ip` 之前 |
| **地址风险** | IP 可能共享或重分配；其他无域名 TCP/80 连接也可能命中 |
| **过期判断** | 仅实际观察到缓存字节增长的日期计为有效监测日；连续 90 个有效监测日未出现时询问确认后移除 |
| **本机存储** | `%LOCALAPPDATA%\myProxyRules\MCC` 仅存候选、远端镜像、活动序号与同步状态，不存任务标识、链接、字节数、对等节点或设备日志 |

## 故障代码

退出码为 `0` 或 `1`；排查时勿公开含本机路径或候选地址的状态。

| 代码 | 含义与处理 |
| --- | --- |
| `MCC-E001` | 下载采集脚本失败；检查网络和下载来源后重试 |
| `MCC-E002` | 地址列表、批次或参数无效；检查公网 IPv4 `/32`、批次 1–50 与参数冲突 |
| `MCC-E003` | 活动记录格式或计数无效；暂停过期判断并检查 `activity.json` |
| `MCC-E004` | 未找到 GitHub CLI；安装并登录后重开向导 |
| `MCC-E005` | GitHub CLI 请求失败；检查登录、网络与权限，先查 Actions 勿重复提交 |
| `MCC-E006` | Windows 版本、组件、启动目录或环境不满足要求 |
| `MCC-E007` | 向导无法读取传递优化状态；检查服务与读取权限 |
| `MCC-E008` | 同一用户已有监测进程；勿重复启动 |
| `MCC-E009` | 后台暂时无法读取传递优化状态；脚本将自动重试 |
| `MCC-E010` | 活动记录无法读取、校验或写入；暂停过期判断并检查权限 |
| `MCC-E011` | GitHub Actions 失败或取消；查看运行结果，候选仍在本机 |
| `MCC-E012` | 超时未找到工作流；记录保留并继续核查，勿重复发送（人工确认未触发后可删除 `%LOCALAPPDATA%\myProxyRules\MCC\pending-run.json` 重试） |
| `MCC-E013` | 后台确认窗口无法显示；检查交互式桌面并等待重询 |
| `MCC-E014` | 远端列表不可读或已有同步任务；检查网络与现有任务 |
| `MCC-E015` | 工作流成功但远端列表未反映全部操作；核对远端与日志 |
| `MCC-E016` | 无法查询工作流或读取 `pending-run.json`；保留记录并重试 |
| `MCC-E017` | 无法清理中断遗留临时文件；检查目录权限或占用 |
| `MCC-E018` | 本机监测处理失败；检查磁盘与权限，未写入候选暂留内存重试 |
| `MCC-E099` | 未分类本机异常；按系统/PowerShell 提示排查路径或权限 |

## 停止与清理

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\myProxyRules\MCC\collect-mcc-ip.ps1" -Uninstall
```

参考：[Microsoft Connected Cache for ISP](https://learn.microsoft.com/en-us/windows/deployment/do/mcc-isp-overview) · [监测传递优化](https://learn.microsoft.com/en-us/windows/deployment/do/waas-delivery-optimization-monitor)。
