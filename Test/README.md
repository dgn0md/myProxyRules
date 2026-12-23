# 测试说明

[文档首页](../README.md) / 测试说明

推送前完整门禁顺序与验证能力边界见[开发与验证](../docs/validation.md)。

## 运行命令

```sh
# 完整 Node.js 测试套件
./tools/npmw test

# 仅脚本节点处理、ES2026 与 QuickJS 测试
./tools/nodew Test/run-tests.js
```

## 套件范围

| 套件 | 覆盖内容 |
| --- | --- |
| `Test/run-tests.js` | 节点过滤、补旗、去重、分类、hosts 与订阅隔离；Mihomo / Concord Raw 与 CDN 的 ES2026 语法与 QuickJS 输出对照 |
| `tests/*.test.js` | 配置图、服务路由、Apple、国内模块、DNS、MCC 规则、Concord 架构与同构、Stash `.stoverride` 契约与隔离、sing-box 规则集/模板/节点注入、工作台、构建一致性与隐私扫描 |
| `tests/mcc-collector.test.ps1` | Windows PowerShell 5.1 合成采集、确认、去重与向导（由 Windows CI 运行） |
| `tools/native-check.js` | 锁定版 Mihomo 语法、隔离回环、公开快照抽样、DNS、HTTP/TLS/QUIC 嗅探与健康检查 |
| `tools/singbox-native-check.js` | 锁定版 sing-box `.srs` 反编译、模板、全开关组合与本地节点注入 `sing-box check` |

## 合成样本与隐私规范

| 类别 | 规范 |
| --- | --- |
| **IP 地址** | 仅用 RFC 5737 IPv4（`192.0.2.0/24`、`198.51.100.0/24`、`203.0.113.0/24`）与 RFC 3849 IPv6（`2001:db8::/32`） |
| **域名与凭证** | 仅用 `.example` / `.invalid` / `.test` 与 `example.com` / `.net` / `.org` 及明显占位凭证（公开快照采样与 MCC 公网正例须注明理由且不发起连接） |
| **断言要求** | 路由与 DNS 分别断言；涉及开关时覆盖相关组合 |
| **临时文件** | 使用系统临时目录或 `.local/tmp/`，测试结束后清理；严禁写入本机路径、用户名、主机/设备名或真实订阅/凭证 |
