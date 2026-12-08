# Windows MCC 缓存 IP

Windows 传递优化可能直接从 Microsoft Connected Cache（MCC）节点的 IP 下载，因而没有可供域名规则匹配的主机名。[Rules/mcc_ip.list](../Rules/mcc_ip.list) 单独维护经用户确认的公网 IPv4 主机，作为 `Microsoft Bulk Direct` 的一部分，不增加策略组或开关。初始列表可以为空。

## 首次使用

1. 在运行 FlClash 的 Windows 10/11 电脑上，下载 [Start-MCC.cmd](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/tools/Start-MCC.cmd)，保存后双击。向导会从本项目下载采集脚本；也可将两个文件放在同一目录后双击入口。请确认下载来源是本仓库。
2. 按中文提示回答 `y` 或 `n`。缺少 GitHub CLI 时，向导提供通过 `winget` 安装或前往 [GitHub CLI 官网](https://cli.github.com/) 安装的选择；未登录时可由向导启动浏览器登录。登录账号需要能在本仓库运行 Actions，并允许工作流向 `main` 推送。若仓库开启分支保护或 Actions 写入权限受限，需要由仓库管理员配置相应权限。
3. 同意自动监测后，脚本立即启动，以后每次**用户登录 Windows 后**自动运行。开始商店或 Windows 更新下载；发现新增候选地址后，弹窗会列出地址，并询问是否确认这些地址适合直连、是否同步到公开仓库。选择否或网络异常时，候选保留在本机。

入口和登录后的后台进程只对各自的 PowerShell 进程使用 `ExecutionPolicy Bypass`，不修改系统执行策略。安装仅为当前用户创建启动文件，不需要 FlClash 访问项目工作区。向导验证 Windows 传递优化组件能否读取；若系统缺少组件或权限不足，按提示修复后重新运行。登录和联网不是本地观察的前提，但同步前必须满足。

脚本比较同一下载任务的两次状态，只接受 `Downloading` 状态下 `CacheHost` 未变化且 `BytesFromCacheServer` 增长的公网 IPv4；不从普通对等节点采集，也不接受域名、IPv6、私有地址或网段。它定期读取远端列表去重，将本机候选写入 `%LOCALAPPDATA%\myProxyRules\MCC\pending.list`，将远端列表与本机候选的合并副本写入同目录 `mcc_ip.list`。有效监测日序号和各地址最后出现的序号只保存在同目录的 `activity.json`；不保存任务标识、下载链接、传输字节数、对等节点或设备日志。传递优化状态暂时不可读取时，脚本会限频提醒并重试，已保存候选仍可继续处理。

用户确认后，GitHub CLI 启动仓库工作流。工作流验证地址、运行 Windows 采集测试和项目构建、测试及 Mihomo 原生门禁，全部成功后才以非强制方式推送 `main`。脚本在确认远端列表出现地址后才清除本机待同步记录；权限、网络或门禁失败时保留候选并提示。每次最多确认 50 个地址。客户端通过 HTTP provider 每 86400 秒检查规则更新，也可在客户端手动更新规则集。

## 路由与风险

- 命中该列表且无域名的 TCP/80 连接走 `Microsoft Bulk Direct` 当前选择，默认 `Direct`；关闭该组时同步移除 MCC 规则。规则位于 `apple_ip` 和 `private_ip` 之后、其他服务 IP 与 `cn_ip` 之前，使用 `no-resolve`；更前面的域名、安全与国内规则仍可能先命中。该功能不改变 DNS 策略，也不扩大 UDP/QUIC 例外。其他端口不适用此规则；如果实测缓存使用其他端口，需另行确认其用途和范围。
- 缓存地址可能由其他业务共用或日后重新分配，`CacheHost` 与计数增长不能证明这个 IP 永远只用于微软下载，也不能证明直连一定可用。规则可能影响该地址上其他无域名 TCP/80 连接；确认发布前应结合自己的网络情况判断。只有实际观察到缓存字节增长的日期才计为有效监测日；地址连续 90 个有效监测日未出现时，脚本会询问是否从公开列表删除，确认后才同步。首次启用时为现有地址建立基线；没有下载或没有运行脚本的日期不计入。该判断只代表本机观察，其他设备或网络可能仍使用该地址。
- 开启域名嗅探时，已识别域名的连接可能先被域名规则处理，IP 规则不是所有下载都命中的保证。仓库不会上传真实缓存地址，除非用户在确认框中批准该批地址公开同步。
- 采集与规则入口面向 Windows + Mihomo；Stash 产物保留相同规则结构但未做 Stash 真机验证。Surge、Shadowrocket 和 Quantumult X 暂不导出该 TCP/80/IP 复合规则，避免把作用范围扩大为全部协议。

## 停止与清理

在 PowerShell 中运行以下命令可移除登录启动项；已运行的后台进程会在注销时结束：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\myProxyRules\MCC\collect-mcc-ip.ps1" -Uninstall
```

卸载启动项后，本机列表仍保留，避免丢失未同步的候选；不再需要时可手动删除 `%LOCALAPPDATA%\myProxyRules\MCC`。脚本正常完成后删除原子写入产生的临时文件，下次启动时清理中断残留。GitHub Actions 使用临时运行环境，项目本地门禁结束后清理 `.local/tmp/`。

参考：[Microsoft Connected Cache for ISP](https://learn.microsoft.com/en-us/windows/deployment/do/mcc-isp-overview) · [监测传递优化](https://learn.microsoft.com/en-us/windows/deployment/do/waas-delivery-optimization-monitor)。
