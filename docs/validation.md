# ✅ 开发与验证

推送前须在最终提交上依次通过以下门禁；若验证后再改动，须重新运行。项目工具链使用锁定的 Node.js / npm，初始化见 `./tools/bootstrap-local-environment.sh`。

| 命令 | 验证内容 |
| --- | --- |
| `./tools/npmw test` | 脚本语法、QuickJS、节点处理、配置图、Apple / DNS / 路由及 MCC 规则。 |
| `./tools/npmw run check` | 图标、脚本摘要、CDN 副本、静态 YAML 可复现性和代码格式。 |
| `./tools/npmw run native:check` | 锁定版 Mihomo 语法、公开规则快照与隔离回环路由、DNS、嗅探、测速及节点引导。 |
| `./tools/npmw run native:refresh-rules` | 刷新本机公开规则快照。 |
| `./tools/npmw run diagnose -- --probe-domain setup.icloud.com` | 隔离回环中查看指定域名命中及策略链；也支持 `--probe-ip` 和 `--select`。 |

本地与 CI 使用合成节点及公开快照；Windows PowerShell 合成测试由 Windows CI 运行。每次验证后清理测试临时文件，保留已校验的工具链与快照。测试套件及约束见 [测试说明](../Test/README.md)。

## 🔬 验证层级

| 层级 | 能证明什么 | 不能证明什么 |
| --- | --- | --- |
| 测试 / 配置检查 | 代码行为、配置结构和生成一致性。 | 实际客户端、网络或账号可用。 |
| Mihomo 原生回环 | 锁定内核与当前快照下的抽样路由和解析行为。 | 真实订阅出口、运营商 DNS 或全部流量已被接管。 |
| Windows CI | 合成采集与确认流程。 | 真实 Windows 缓存下载和地址可用。 |
| 真机检查 | 当前设备和网络下的实际表现。 | 其他设备、网络或未来服务行为。 |

建议在 macOS / Windows / Linux / iOS 实机检查 TUN、TCP/UDP/QUIC/IPv6、切网与休眠恢复、退出后系统 DNS 恢复，以及 Siri / News / TV。不要将真实订阅、节点或设备日志写入跟踪文件；DoH、Fake-IP 和 `no-resolve` 不证明“零 DNS 泄漏”。
