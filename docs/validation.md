# 开发与验证

[文档首页](../README.md) / 开发与验证

推送前必须在最终提交上依次通过三项门禁；验证后再有改动须重跑。

## 验证流水线

```mermaid
flowchart LR
  ENV["./tools/bootstrap-local-environment.sh"] --> T["./tools/npmw test"]
  T --> C["./tools/npmw run check"]
  C --> N["./tools/npmw run native:check"]
  N --> CL["清理临时文件"]
  CL --> P["git push"]
```

## 验证命令与范围

| 命令 | 检查范围 |
| --- | --- |
| `./tools/bootstrap-local-environment.sh` | 初始化锁定的 Node.js、npm、Mihomo、sing-box 与规则快照（macOS Apple Silicon / Intel、Linux x86_64） |
| `./tools/npmw test` | 脚本语法、QuickJS、节点处理、配置图、Apple/DNS/路由、Concord/Stash 契约、sing-box 转换、工作台 6 端导出、MCC 规则与隐私扫描 |
| `./tools/npmw run check` | 图标、脚本摘要、CDN 副本、Concord/Mihomo/Stash 可复现性、`.srs` 编译产物、sing-box 模板一致性与 Prettier 格式 |
| `./tools/npmw run native:check` | 锁定版 Mihomo 语法/快照/回环路由 DNS 嗅探健康检查，以及锁定版 sing-box `.srs` 反编译与 `sing-box check` |
| `./tools/npmw run native:refresh-rules` | 更新 `.local/rules/` 中的公开规则快照 |
| `./tools/npmw run diagnose -- --probe-domain setup.icloud.com` | 隔离回环诊断指定域名命中与策略链（支持 `--probe-ip` 与 `--select '组名=成员名'`） |

> [!NOTE]
> 如需在本地推送前自动运行 `.githooks/pre-push`，请执行 `git config core.hooksPath .githooks`。Windows PowerShell 合成采集测试由 Windows CI 运行；闭源 Stash 需在真机实测。

## 验证能力边界

| 验证层级 | 可以证明 | 不能证明 |
| --- | --- | --- |
| **测试与配置检查** | 代码行为、配置结构与产物可复现性 | 实际客户端、网络或账号可用 |
| **原生回环（Mihomo / sing-box）** | 锁定内核与快照下的抽样路由、解析与嗅探 | 真实订阅出口、运营商 DNS 或全部流量被接管 |
| **Windows CI** | 合成的 MCC 采集与确认流程 | 真实 Windows 缓存下载与地址可用 |
| **实机网络检查** | 当前设备与网络下的表现 | 其他设备、网络或未来服务行为 |

DoH、Fake-IP 与 `no-resolve` 本身均不证明零 DNS 泄漏。

## 隐私与样本约束

| 约束项 | 要求 |
| --- | --- |
| **禁止入库** | 本机绝对路径、用户名、主机/设备名、个人邮箱、真实订阅、节点/私钥/密码、出口 IP、日志、缓存、导出配置与运行截图（`.local/`、`AGENTS.override.md`、`*.log` 保持忽略） |
| **合成样本** | 使用 RFC 5737（`192.0.2.0/24`、`198.51.100.0/24`、`203.0.113.0/24`）、RFC 3849（`2001:db8::/32`）、`.example`/`.invalid`/`.test` 与 `example.com`/`.net`/`.org` 及占位凭证（公开快照与 MCC 正例须标注理由） |
| **工作台安全** | 浏览器 `localStorage`、生成配置与诊断详情可能含凭证，勿分享；错误响应仅用固定安全文案，不回显路径或敏感原文 |
| **自动扫描与清理** | `tests/privacy.test.js` 扫描路径、凭证与忽略产物；验证后清理临时文件并确认 `git status` 仅含预期变更 |

## 实际网络检查

| 场景 | 检查项 |
| --- | --- |
| **全平台通用** | TUN 接管、TCP / UDP / QUIC / IPv6、切网与休眠恢复、退出后系统 DNS 恢复 |
| **部署与环境卫生** | 优先使用 TUN 模式并保持 `mixed-port` 留空（避开默认 `7890`），减少 UDP 与非 HTTP 代理连接旁路；日常不启用 HTTPS 解密或安装自签根证书，系统 `hosts` 不改写业务、验证、支付或遥测域名 |
| **Apple 场景** | Siri、Apple News、Apple TV 及国区直连模式切换 |
