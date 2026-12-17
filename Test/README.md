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
| `Test/run-tests.js`            | 节点过滤、补旗、去重、分类、hosts 与订阅隔离；Mihomo / Concord Raw 与 CDN 的 ES2026 语法与 QuickJS 完整输出对照。                                                |
| `tests/*.test.js`              | 配置图、服务路由、Apple、国内模块、DNS、MCC 规则、多地区 WARP 出口池与严格防错位、Concord 架构合规与同构对齐、Stash `.stoverride` 契约与隔离校验、sing-box 规则集/模板/本地节点注入、工作台（`tests/workbench.test.js`）、构建一致性和跟踪文件隐私扫描（`tests/privacy.test.js`）。 |
| `tests/mcc-collector.test.ps1` | Windows PowerShell 5.1 下的合成采集、确认、去重和向导；由 Windows CI 运行。                                             |
| `tools/native-check.js`        | Mihomo 语法和隔离回环（含 `Automation Isolation` 双端口与纯 API Key 域名隔离探测）；公开快照抽样、DNS、HTTP / TLS / QUIC 嗅探及健康检查。通过 `./tools/npmw run native:check` 运行。 |
| `tools/singbox-native-check.js` | 锁定版 sing-box `.srs` 反编译校验，以及模板、全开关组合（含链式代理与自动化隔离）和本地节点注入场景的 `sing-box check`。随 `native:check` 一并运行。 |

## 添加回归样本

从公开快照抽样动态集合，并用合成 `.invalid` 域名检查集合外的排除边界。路由与 DNS 应分别断言；涉及开关时覆盖相关组合。

合成节点、DNS、MCC 负例和链路样本必须使用 RFC 5737 文档 IPv4（`192.0.2.0/24`、`198.51.100.0/24`、`203.0.113.0/24`）、RFC 3849 文档 IPv6（`2001:db8::/32`）、`.example` / `.invalid` / `.test` TLD 与 `example.com` / `example.net` / `example.org` 保留域；密码、UUID、WARP 密钥等使用明显合成的占位值，例如 `x`、`test` 或重复字节的 Base64。不要用可能指向真实资源的 `1.2.3.x`、`2.2.2.x`、`unrelated.com` 或 `*.example-node.biz` 充当假样本。MCC 公网地址正例因校验逻辑明确拒绝非公网地址而保留公开字面量，不连接这些地址，并在测试中注明原因；公开快照采样同样注明来源。

测试与 fixture 不得包含本机绝对路径、系统用户名、主机名/设备目录名、个人邮箱、真实订阅、节点凭据、日志或导出配置。需要写入文件的测试使用系统临时目录或忽略的 `.local/tmp/`，并在结束后清理。每次测试后清理产生的临时文件；本地或 CI 的合成验证不等于真实设备与运营商网络实测。
