# 测试说明

[文档首页](../README.md) / 测试说明

项目测试覆盖脚本、生成配置及 Mihomo 原生行为。推送前的完整命令顺序和验证能力边界见[开发与验证](../docs/validation.md)。

## 运行测试

在项目根目录运行完整 Node.js 测试套件：

```sh
./tools/npmw test
```

仅运行脚本的节点、ES2026 和 QuickJS 测试：

```sh
./tools/nodew Test/run-tests.js
```

## 套件范围

| 套件                           | 覆盖内容                                                                                                                |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `Test/run-tests.js`            | 节点过滤、补旗、去重、分类、hosts 与订阅隔离；Raw 和 CDN 的 ES2026 语法与 QuickJS 完整输出对照。                                                |
| `tests/*.test.js`              | 配置图、服务路由、Apple、国内模块、DNS、MCC 规则、多地区 WARP 出口池与严格防错位、Stash `.stoverride` 契约与隔离校验、sing-box 规则集/模板/本地节点注入、工作台（`tests/workbench.test.js`）和构建一致性。 |
| `tests/mcc-collector.test.ps1` | Windows PowerShell 5.1 下的合成采集、确认、去重和向导；由 Windows CI 运行。                                             |
| `tools/native-check.js`        | Mihomo 语法和隔离回环；公开快照抽样、DNS、HTTP / TLS / QUIC 嗅探及健康检查。通过 `./tools/npmw run native:check` 运行。 |
| `tools/singbox-native-check.js` | 锁定版 sing-box `.srs` 反编译校验，以及模板、全开关组合与 本地节点注入场景的 `sing-box check`。随 `native:check` 一并运行。 |

## 添加回归样本

从公开快照抽样动态集合，并用合成 `.invalid` 域名检查集合外的排除边界。路由与 DNS 应分别断言；涉及开关时覆盖相关组合。

快照和临时证据留在忽略目录，不使用真实订阅或节点。每次测试后清理产生的临时文件。本地或 CI 的合成验证不等于真实设备与运营商网络实测。
