# 开发与验证

[文档首页](../README.md) / 开发与验证

本页介绍项目验证命令，以及每一层检查能够说明什么。修改规则或功能时，还应遵循[开发原则](development-principles.md)和[仓库维护约定](../AGENTS.md)。

## 准备环境

提供的引导脚本支持 macOS Apple Silicon、Intel Mac 和 Linux x86_64。在项目根目录初始化工具链和依赖：

```sh
./tools/bootstrap-local-environment.sh
```

后续命令在项目根目录执行。初始化会准备项目使用的 Node.js、npm、Mihomo 和规则快照；具体版本由项目锁定。

## 验证命令

推送前，在最终提交上依次执行以下三项；验证后如果还有改动，需要重新运行。

```sh
./tools/npmw test
./tools/npmw run check
./tools/npmw run native:check
```

| 命令           | 检查范围                                                                                |
| -------------- | --------------------------------------------------------------------------------------- |
| `test`         | 脚本语法、QuickJS、节点处理、配置图、Apple / DNS / 路由、Stash 覆写结构契约、多地区 WARP 出口池与严格防错位策略、sing-box 规则转换、本地工作台 5 端导出与本地节点注入、MCC 规则。 |
| `check`        | 图标、脚本摘要、CDN 副本、静态 YAML / Stash `.stoverride` 可复现性、`.srs` 编译产物、sing-box 模板一致性与代码格式。 |
| `native:check` | 锁定版 Mihomo 语法/快照/回环路由 DNS 嗅探健康检查，以及锁定版 sing-box `.srs` 反编译和全量配置校验（闭源 Stash 需在真机实测）。 |

Windows PowerShell 的合成采集测试由 Windows CI 运行；套件和样本要求见[测试说明](../Test/README.md)。每次验证后清理测试临时文件，保留已校验的工具链和规则快照。

## 刷新快照与诊断

需要更新公开规则快照时：

```sh
./tools/npmw run native:refresh-rules
```

在隔离回环中查看指定域名的规则命中和策略链：

```sh
./tools/npmw run diagnose -- --probe-domain setup.icloud.com
```

诊断也支持 `--probe-ip` 和 `--select '组名=成员名'`。结果反映当前锁定内核、快照和合成环境，不等于真实订阅的连接结果。

## 如何理解结果

| 验证层级        | 可以检查                                     | 不能证明                                      |
| --------------- | -------------------------------------------- | --------------------------------------------- |
| 测试与配置检查  | 代码行为、配置结构和生成结果是否一致。       | 实际客户端、网络或账号可用。                  |
| Mihomo 原生回环 | 当前内核与快照下的抽样路由、解析及相关行为。 | 真实订阅出口、运营商 DNS 或全部流量已被接管。 |
| Windows CI      | 合成的 MCC 采集与确认流程。                  | 真实 Windows 缓存下载和地址可用。             |
| 实际设备检查    | 当前设备与网络下的表现。                     | 其他设备、网络或未来服务行为。                |

## 实际网络检查

按使用场景在 macOS、Windows、Linux 或 iOS 设备上检查 TUN、TCP / UDP / QUIC / IPv6、切网和休眠恢复，以及退出后系统 DNS 的恢复。Apple 场景还应检查 Siri、News 和 TV。

不要将真实订阅、节点或设备日志写入跟踪文件。DoH、Fake-IP 和 `no-resolve` 本身不能证明零 DNS 泄漏。
