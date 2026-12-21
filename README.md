# myProxyRules

面向最新稳定版 **Mihomo**、**Concord**、**sing-box（1.14+）** 与 **Stash** 的单源同构精细分流与覆写配置方案。项目以 [`Script/mihomoScript.js`](Script/mihomoScript.js) 为全仓唯一功能源，统一派生四端配置与 29 份原生 `.srs` 二进制规则集；不保留任何旧内核、旧功能或旧项目兼容层。

[核心能力](#核心能力) · [选择接入方式](#选择接入方式) · [快速开始](#快速开始) · [默认策略与边界](#默认策略与边界) · [仓库结构](#仓库结构) · [文档导航](#文档导航)

---

## 核心能力

- **单源四端同构**：由 [`Script/mihomoScript.js`](Script/mihomoScript.js) 同步生成 Mihomo Raw/CDN 覆写脚本与静态 YAML、Concord Raw/CDN 覆写脚本（自动选优组采用原生 `smart`，顶层展开 QUIC 逻辑规则并剔除不兼容字段）、Stash Raw/CDN `.stoverride`、29 份 [`Rules/sing-box/*.srs`](Rules/sing-box/) 与 sing-box `1.14+` 模板（CI 锁定校验内核：`Mihomo v1.19.35`、`sing-box v1.14.9`）。构建器与工作台严格校验标准开关名与布尔值，遇未知键名直接报错。
- **订阅隔离与节点整理**：覆写或展开订阅时**仅读取节点信息**（及满足受限条件用于改写节点 `server` 的 `hosts`），彻底隔离机场自带 DNS、规则、策略组与控制面；自动过滤公告、补旗、去重、归类地区/倍率/家宽、修复 `dialer-proxy`；节点域名改写为 IP 时保留 TLS SNI，并严格校验多跳链路、策略组与 DNS 引导无环路、无冗余 RTT。
- **控制面与数据面分离**：
  - **`Direct Bulk`**（[`direct_bulk.list`](Rules/direct_bulk.list)，默认开启、首项为 `Direct`）：合并 Apple / Microsoft / 海外游戏 / PikPak 的纯数据面下载/上传域及无域名 TCP/80 的公网 MCC IP（详见[MCC 向导](docs/mcc-ip.md)）；已排除商店前端 API、元数据与潜在控制面子域。
  - **`Proxy Bulk`**（[`proxy_bulk_cdn.list`](Rules/proxy_bulk_cdn.list)，默认开启、不含 `Direct`、优先 `Proxy-Auto` / `Proxy`）：覆盖必须走代理的海外非控制面媒体/下载 CDN（X `video`/`pbs.twimg.com`、Meta `scontent`/`video` 媒体、TikTok 视频/直播、GitHub 下载/容器/产物、Google GCS 存储与 `gvt1`），排除 `static.cdninstagram.com` 与含遥测探测的 `gvt2.com`。
- **精细 Apple 与跨组边界**：四端统一采用 `apple_proxy_custom`、`apple_tv`、`apple_media_regex` 与上游 `apple`/`apple_cdn_regex`（不再引入含全球 CA `digicert.com` 的第三方 `AppleProxy.yaml`）；Siri/Spotlight/Private Relay 正则紧锚定 Apple 域名并补齐核心静态 `DOMAIN` 覆盖（兼顾 Stash 免 Fake-IP 与 DNS 策略）；`Game Services` 置于 `Microsoft` 之前，避免 Xbox/Bethesda/Steam Azure Blob 误走国内 DoH；`Game Services`、`BT/PT` 与 `PayPal` 对上游域名集排除 `.cn`，并前置保护 `edu.cn`。
- **严格加密 DNS 与防泄漏边界**：默认拒绝 `system`/`dhcp`、明文 UDP/TCP 与 `skip-cert-verify`，不配置通用 `direct-nameserver`；国内默认阿里 + 腾讯 DoH 并行，海外默认不发送 ECS 的 Cloudflare + Quad9 HTTPS DoH 并行冗余/竞速；接管 53 端口、拒绝 853、拦截 DoH 探测与 PCDN，代理路由后按同条件拒绝不支持 UDP 出口的 UDP/443 回退；开启 `Block Proxy QUIC` 时拒绝代理 QUIC 并豁免直连集合与默认直连的大流量组；sing-box 采用统一 Fake-IP 与本地 `HTTPS`/`SVCB` 短路以兼容无公网 IPv6 环境。
- **链式代理与本地可视化工作台**：开启 `Chain Proxy` 时可经 `Chain Relay` 选择地区中转并隔离落地节点防成环，同时将 `Chain Exit` 与 `Proxy-Auto` 加入策略组。[`Workbench/`](Workbench/) 仅监听 `127.0.0.1:18847`，支持 macOS / Windows 一键启动、多订阅合并、安全跳过不兼容节点及一键导出 6 种客户端格式。

---

## 选择接入方式

| 接入方式 | 适用客户端 / 场景 | 节点与更新机制 | 入口 |
| --- | --- | --- | --- |
| **Mihomo 脚本覆写** | 支持 `main(config)` 的最新稳定版 Mihomo 客户端 | 订阅更新时由客户端执行脚本，处理实际节点与受限 `hosts` | [Raw 脚本](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/mihomoScript.js) · [CDN 脚本](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/mihomoScript.cdn.js) |
| **Concord 脚本覆写** | 基于最新 `concord-net/concord` 的客户端（如 FlClash v0.9.6+） | 同源派生脚本；自动选优组采用原生 `smart`，顶层展开 QUIC 规则 | [Raw 脚本](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/concordScript.js) · [CDN 脚本](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/concordScript.cdn.js) |
| **Mihomo 静态配置** | 支持 `proxy-providers` 的 Mihomo 内核/客户端 | 内核按 HTTP provider 拉取订阅；生成期不读取远端节点名或机场 `hosts` | [Raw 配置](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Config/mihomoConfig.yaml) · [CDN 配置](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Config/mihomoConfig.cdn.yaml) |
| **Stash 覆写** | 支持 `.stoverride` 的最新 Stash 客户端 | 叠加在已有订阅上，通过 `#!replace` 完整替换 DNS、策略组与规则 | [Raw 覆写](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Config/myProxyRules.stoverride) · [CDN 覆写](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Config/myProxyRules.cdn.stoverride) |
| **本地可视化工作台** | macOS / Windows 定制多端配置（含 sing-box `1.14+`） | 本机浏览器合并多份订阅、配置开关/DoH/落地节点，导出 6 种格式 | [本地工作台指南](docs/sing-box.md) |
| **本地 CLI 展开** | 修改默认开关，或离线展开本地订阅为 YAML / JSON | 直接解析本地订阅 YAML 并展开节点与 `hosts`；订阅变更后需重生成 | [配置模式说明](docs/feature-matrix.md#配置模式) |

> [!NOTE]
> **静态 provider** 在生成期看不到远端节点名与机场 `hosts`（区别于脚本覆写与 `--subscription` 本地展开模式）。静态 YAML 中的 `x-myProxyRules` 仅供构建工具读取，Mihomo 内核不会直接执行该字段。

---

## 快速开始

### 1. Mihomo / Concord 脚本覆写

1. 在支持 JavaScript 覆写（`main(config)`）的最新稳定版 Mihomo 或 Concord 客户端中导入订阅。
2. 绑定上方对应的 **Raw / CDN 脚本**。
3. 更新后确认策略组节点分类正常；如需调整开关，可在脚本 `ruleOptionsEnable` 中修改，详见[功能开关](docs/feature-matrix.md#功能开关)。

### 2. Mihomo 静态配置

1. 下载 **Raw 配置** 或 **CDN 配置**，在本地副本中将 `proxy-providers.Subscription.url` 占位地址替换为你的订阅地址。
2. 导入客户端后关闭额外的 DNS 覆写；如需系统级接管，按客户端说明开启 TUN。
3. 确认订阅拉取成功且策略组节点列表已刷新。

### 3. Stash 覆写（直接叠加）

1. 在 Stash 中保留并启用原有订阅（无需改动订阅地址）。
2. 导入并启用 **Raw / CDN 覆写**（`.stoverride`），自动以 `#!replace` 隔离并替换订阅的 `hosts`、`dns`、`proxy-groups`、`rule-providers` 与 `rules`。
3. 如订阅依赖机场内置 `hosts` 解析节点域名，或需要定制开关/DoH/自建落地节点，请改用本地工作台导出 `myProxyRules.custom.stoverride`。

### 4. 本地可视化工作台（6 种客户端格式导出）

1. 下载或克隆本仓库完整目录至 macOS（Apple Silicon / Intel）或 Windows。
2. 启动工作台（首次启动自动准备锁定的本地运行时与依赖）：
   - **macOS**：`chmod +x tools/Start-Workbench.command tools/bootstrap-local-environment.sh tools/nodew tools/npmw && ./tools/Start-Workbench.command`
   - **Windows**：双击 `tools/Start-Workbench.cmd`
3. 浏览器打开 `http://127.0.0.1:18847/`，添加一个或多个 Clash / Mihomo 订阅（HTTPS 链接或本地 YAML），按需配置开关、DoH、链式落地节点与默认出口，导出所需格式：`sing-box-config.json`、`mihomoScript.custom.js`、`concordScript.custom.js`、`mihomo-config.yaml`、`mihomo-provider.yaml` 或 `myProxyRules.custom.stoverride`。

完整步骤、协议范围与排错见[本地配置工作台](docs/sing-box.md)。

> [!IMPORTANT]
> 请勿提交或公开分享包含真实订阅链接、节点凭证、私钥、密码、运行日志、本机绝对路径、用户名/设备名或导出配置的副本与截图；`.local/` 必须保持忽略。

---

## 默认策略与边界

### 策略组默认选择

| 分类 | 策略组 | 默认选择 | 说明 |
| --- | --- | --- | --- |
| **核心出口** | `Proxy` | `Auto (ex CN,HK)` | 排除大陆与香港节点，保留台湾节点（Concord 版使用原生 `smart`） |
| **大流量直连** | `Direct Bulk` | `Direct` | Apple / Microsoft / Games / PikPak 纯数据面下载/上传域及 MCC IP |
| **大流量代理** | `Proxy Bulk` | `Proxy-Auto` / `Proxy` | 必须走代理的非控制面媒体/下载 CDN，不含 `Direct`；默认出口可能与锁定美国的服务控制面不同地区，异常时可手选对应地区 |
| **Apple 服务** | `Siri AI` / `Apple Services` | 优先 `🇺🇸 United States` | `Siri AI` 无合格地区候选时为 `REJECT`；`Apple Services` 可选 `Direct` |
| **受限服务组** | `Google`、`AI`、`TikTok`、`Meta` | 优先 `🇺🇸 United States` | 仅使用合格地区候选；无候选时拒绝 |
| **常规服务组** | `Game Services`、`Microsoft`、`Google FCM`、`YouTube`、`GitHub`、`Telegram` 等 | `Proxy` 或对应地区 | `Game Services` 位于 `Microsoft` 之前；完整列表见[功能与默认值](docs/feature-matrix.md) |
| **广告拦截** | `AdBlock` | `REJECT` | 拦截上游广告与 HTTPDNS 集合 |

### DNS 解析分工

| 查询类别 | 默认解析路径 |
| --- | --- |
| 加密 DNS 端点引导 / 代理节点域名 | 阿里/腾讯 IP DoH（引导）；阿里/腾讯 DoH `#DIRECT`（节点域名） |
| 链式落地节点域名（`Chain Proxy` 开启） | Cloudflare / Quad9 HTTPS DoH `#Chain Relay`（Mihomo / Concord） |
| 显式直连、国内集合、默认直连的 `Direct Bulk` | 阿里/腾讯 DoH |
| `Microsoft` / `Google FCM` 指定集合 | 阿里/腾讯 DoH（代理连接在 Fake-IP 下由远端继续解析） |
| 代理服务组目标 / 非传输类 Apple 域名 | 跟随对应服务组 DoH 出口（非传输类 Apple 统一经 `Siri AI`，无候选返回 `name_error`） |
| 普通默认查询 | Cloudflare / Quad9 HTTPS DoH（默认不发送 ECS，经 `Auto (ex CN,HK)` / `Proxy`） |

### 使用边界与注意事项

- **仅适配最新稳定版内核**：不兼容旧版内核特性或已废弃配置键，不提供旧开关名/旧组名别名迁移。
- **国区 Apple 场景**：不再维持规则级国区 Apple 业务直连；使用国区 Apple ID 或云上贵州时，请在客户端切换为**直连模式**。
- **生成期静态策略**：`Direct Bulk` 的 DNS policy 与 `Block Proxy QUIC` 豁免集合在**生成配置时**依据组首项确定，运行期手动切换组选择不会动态重写。
- **验证与安全表述**：地区分组仅依据节点名称识别，不代表真实出口位置；单测、配置解析与离线回环检查不等同于实机抓包或服务可用性实测；DoH / Fake-IP / `no-resolve` 本身均不作为“零泄漏”证明。

---

## 仓库结构

| 目录 | 用途 |
| --- | --- |
| [`Script/`](Script/) | 唯一功能源 [`mihomoScript.js`](Script/mihomoScript.js)、同源生成的 [`concordScript.js`](Script/concordScript.js) 及各自 CDN 副本 |
| [`Config/`](Config/) | 自动生成的 Mihomo YAML、Stash `.stoverride` 与 sing-box 模板（均含 Raw / CDN） |
| [`Rules/`](Rules/) | 29 份仓库自维护分流与 CDN 正则清单（`*.list`）及编译产物 [`Rules/sing-box/*.srs`](Rules/sing-box/) |
| [`Workbench/`](Workbench/) | 四端本地可视化配置工作台前端与本机服务 |
| [`tools/`](tools/) | 共享模块、四端构建/校验工具、原生回环验证、启动器与 Windows MCC 向导 |
| [`Icons/`](Icons/) | 自动同步的 Qure-Style-SVG 策略组与地区图标及上游许可记录 |
| [`docs/`](docs/) | 功能矩阵、Apple 路由、DNS 分工、工作台、MCC 与开发验证文档 |
| [`Test/`](Test/) · [`tests/`](tests/) | 脚本单测、QuickJS/ES2026 校验、四端/工作台回归与隐私扫描测试 |

---

## 文档导航

**使用与配置**

- [本地配置工作台](docs/sing-box.md) — Mac / Windows 一键启动、6 种客户端格式导出与 `.srs` 说明
- [功能与默认值](docs/feature-matrix.md) — 策略组、标准开关全表与四端配置模式
- [Apple 路由](docs/apple-routing.md) — `Direct Bulk`（Apple 段）、`Siri AI` 与 `Apple Services` 边界
- [DNS 分工与白名单](docs/dns-whitelist.md) — 解析器分工、`nameserver-policy` 顺序与安全边界
- [Windows MCC 缓存 IP](docs/mcc-ip.md) — 传递优化缓存地址观察、逐批确认与同步

**开发与维护**

- [规则来源与优先级](docs/rule-sources.md) — 上游集合（Bett Rules / Sukka）、自维护规则与路由顺序
- [开发原则](docs/development-principles.md) — 最新稳定版唯一适配、动态集合优先与零旧兼容原则
- [开发与验证](docs/validation.md) — 环境初始化、构建/校验/原生回环验证与实机检查清单
- [测试说明](Test/README.md) — 测试套件结构与合成样本规范
- [仓库维护约定](AGENTS.md) — 架构约束、隐私红线与推送前门禁

---

## 来源与许可

- 代码最初基于 [AIsouler/MyClash](https://github.com/AIsouler/MyClash/commit/4861619be366c7bacabfed6d581bb8c450de1ca1)，现完全独立演进维护，不与上游同步亦不保留兼容逻辑；版权与 MIT 许可见 [LICENSE](LICENSE) 与[上游许可证](docs/upstream/LICENSE)。
- 策略组及地区图标来自 [Qure-Style-SVG](https://github.com/aaANDkk/Qure_Style_SVG)，由计划任务定期同步，上游版本记录见 [REVISION](Icons/upstream/REVISION)。图标集包含多种来源，Qure 参考及重绘素材保留 Koolson/Qure 署名，仅供学习交流、不用于商业盈利，详见[第三方说明](Icons/upstream/THIRD_PARTY_NOTICES.md)与[许可文本](Icons/upstream/licenses/)。品牌名称与标志归各自权利人所有，代码许可不取代图标许可。
