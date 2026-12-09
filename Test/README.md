# 🧪 测试说明

```sh
./tools/npmw test
# 仅运行节点、ES2026 和 QuickJS 测试
./tools/nodew Test/run-tests.js
```

| 套件 | 范围 |
| --- | --- |
| `Test/run-tests.js` | 节点过滤、补旗、去重、分类、hosts 与订阅隔离；ES2026 和 QuickJS。 |
| `tests/*.test.js` | 配置图、服务路由、Apple、国内模块、DNS、MCC 规则和构建一致性。 |
| `tests/mcc-collector.test.ps1` | Windows PowerShell 5.1 下的合成采集、确认、去重与引导；由 Windows CI 运行。 |
| `tools/native-check.js` | Mihomo 语法和隔离回环；实际快照抽样、DNS、HTTP/TLS/QUIC 嗅探及健康检查。 |

新增测试时，从公开快照抽样动态集合并用合成 `.invalid` 域名检查排除边界；分别断言路由和 DNS。快照及临时证据留在忽略目录，不使用真实订阅或节点。

本地/CI 的合成验证不等于真实设备和运营商网络实测。完整门禁见 [验证说明](../docs/validation.md)。
