# myProxyRules

面向最新稳定版 **Mihomo**、**Concord**、**sing-box（1.14+）** 与 **Stash** 的单源同构精细分流与覆写配置方案。项目以 [`Script/mihomoScript.js`](Script/mihomoScript.js) 为全仓唯一功能源，统一定义策略组、标准开关、DNS 分工与路由顺序，并自动化生成 Concord 覆写脚本、Mihomo 静态配置、Stash `.stoverride`、原生 `.srs` 二进制规则集与 sing-box 全平台模板；不保留任何旧内核、旧功能或旧项目兼容层。

[核心特性](#核心特性) · [选择接入方式](#选择接入方式) · [快速开始](#快速开始) · [默认策略与边界](#默认策略与边界) · [仓库结构](#仓库结构) · [文档导航](#文档导航)

---

## 核心特性

- **单一功能源，四端同构（仅适配最新稳定版）**：由 [`Script/mihomoScript.js`](Script/mihomoScript.js) 统一派生 Mihomo Raw/CDN 覆写脚本与静态 YAML、Concord Raw/CDN 覆写脚本（自动选优组采用原生 `smart`，顶层展开 QUIC 逻辑规则并剔除不支持字段）、Stash Raw/CDN `.stoverride`、32 份 [`Rules/sing-box/*.srs`](Rules/sing-box/) 二进制规则集与 sing-box `1.14+` 模板（CI 锁定校验内核：`Mihomo v1.19.35`、`sing-box v1.14.9`）。构建器与工作台严格校验标准开关名与布尔值，遇未知键名直接报错。
- **机场配置隔离、节点整理与防回环**：覆写或展开订阅时**仅读取节点信息**（以及满足受限条件用于改写节点 `server` 的 `hosts`），彻底隔离订阅自带 DNS、规则、策略组与控制面；自动过滤公告、补齐国旗、折叠空格、去重、归类地区/倍率/家宽、修复 `dialer-proxy`；节点域名改写为 IP 时保留 TLS SNI，并在多跳代理链路、策略组与 DNS 引导中严格校验无环路、无冗余 RTT 与真实 UDP 支持。
- **多地区 Cloudflare WARP 出口池与链式代理**：支持按地区配置多套 WireGuard WARP（工作台内置 `wgcf-profile.conf` 离线解析及本机 `.local/warp/` 自动发现），仅在存在支持 UDP 节点的地区激活对应出口；`AI`、`Google`、`Meta`、`Siri AI` 强制执行严格防错位策略；开启 `Chain Proxy` 时可在 `Chain Relay` 选择地区中转，并将自建落地节点隔离出地区组以防成环。
- **三层自动化隔离（`Automation Isolation`）**：可选开启，开箱自动完成两层零配置分流与一层兜底隔离：① 自动识别无头测试浏览器（`chrome-headless-shell`、`*driver` 及 Playwright / Puppeteer / Selenium 路径）与 `curl`/`wget`/`k6`/`wrk` 等命令行工具直达 `Automation` 组（私网/国内直连，不误伤 `node`/`python3`/主力浏览器/IDE）；② 自动将 `api.openai.com`、`generativelanguage.googleapis.com` 等纯 API Key 推理端点（[`ai_api_automation.list`](Rules/ai_api_automation.list)，刻意保留 `api.anthropic.com` 与查验严格的 `openrouter.ai` 在 `AI` 组）路由至 `Automation` 组；③ 额外提供仅监听 `127.0.0.1:7891` 的回环入口供通用 `python`/`node` 脚本显式指定（Mihomo / Concord / sing-box 全支持；Stash `.stoverride` 保留纯 API Key 域名隔离并省略多端口与路径正则）。
- **纯数据面大流量直连与 MCC 向导**：将 `Apple Bulk`、`Microsoft Bulk`、`Games Bulk`、`PikPak Bulk` 与各自控制域组解耦，默认首项为 `Direct` 并可手动切换出口；Windows 传递优化的公网 MCC 缓存 IP 可通过[独立向导](docs/mcc-ip.md)逐批确认后进入 `Microsoft Bulk`（仅限无域名 TCP/80）。
- **精细 Apple 三层分流**：划分 `Apple Bulk`（系统更新、App Store、媒体及限定 iCloud 数据面）、`Siri AI`（Siri / Apple Intelligence / PCC / 中继与核心控制面，无合格地区候选时 `REJECT`）与 `Apple Services`（产品入口与通用服务，可选 `Direct`）；不再维护规则级国区 Apple 直连。
- **严格加密 DNS 与防泄漏边界**：默认拒绝 `system`/`dhcp`、明文 UDP/TCP 与 `skip-cert-verify`，不配置通用 `direct-nameserver`；国内默认阿里 + 腾讯 DoH 并行，海外默认 Cloudflare + Google HTTPS DoH 并行；接管 53 端口、拒绝 853、拦截浏览器 DoH 探测与 PCDN，并在代理路由后按同条件拒绝不支持 UDP 出口的 UDP/443 回退；开启 `Block Proxy QUIC` 时拒绝代理 QUIC 并豁免直连集合与默认直连的大流量组；sing-box 采用统一 Fake-IP 与本地 `HTTPS`/`SVCB` 短路以兼容无公网 IPv6 的桌面与移动端环境。
- **本地可视化工作台（6 种客户端格式导出）**：[`Workbench/`](Workbench/) 仅监听 `127.0.0.1:18847`，支持 macOS / Windows 一键启动、多 Clash/Mihomo 订阅合并、安全跳过无法转换节点、可视化调整开关/DoH/多地区 WARP/自建落地节点与默认出口，并一键导出 `sing-box-config.json`、`mihomoScript.custom.js`、`concordScript.custom.js`、`mihomo-config.yaml`、`mihomo-provider.yaml` 与 `myProxyRules.custom.stoverride`。

---

## 选择接入方式

| 接入方式 | 适用客户端 / 场景 | 节点与更新机制 | 入口 |
| --- | --- | --- | --- |
| **Mihomo 脚本覆写** | 支持执行 `main(config)` 的最新 Mihomo 客户端 | 每次更新订阅时由客户端执行脚本，处理实际节点与受限 `hosts` | [Raw 脚本](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/mihomoScript.js) · [CDN 脚本](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/mihomoScript.cdn.js) |
| **Concord 脚本覆写** | 基于最新 `concord-net/concord` 的客户端（如 FlClash v0.9.6+） | 同源派生脚本；自动选优组采用原生 `smart`，展开顶层 QUIC 规则并剔除不兼容字段 | [Raw 脚本](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/concordScript.js) · [CDN 脚本](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/concordScript.cdn.js) |
| **Mihomo 静态配置** | 支持 `proxy-providers` 的 Mihomo 内核/客户端 | 由内核按 HTTP provider 拉取订阅；生成阶段不读取远端节点名或机场 `hosts` | [Raw 配置](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Config/mihomoConfig.yaml) · [CDN 配置](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Config/mihomoConfig.cdn.yaml) |
| **Stash 覆写** | 支持 `.stoverride` 的最新 Stash 客户端 | 叠加在已有订阅上，通过 `#!replace` 完整替换 DNS、策略组与规则；不读取机场 `hosts` | [Raw 覆写](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Config/myProxyRules.stoverride) · [CDN 覆写](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Config/myProxyRules.cdn.stoverride) |
| **本地可视化工作台** | Mac / Windows 定制多端配置（Mihomo / Concord / sing-box `1.14+` / Stash） | 本机浏览器合并多份订阅、配置 WARP / 链式落地并导出 6 种客户端格式 | [本地工作台指南](docs/sing-box.md) |
| **本地 CLI 展开** | 需修改默认开关，或离线展开本地订阅为 Mihomo YAML / sing-box JSON | 直接解析本地订阅 YAML 并展开节点与 `hosts`；订阅变更后需重新生成 | [配置模式说明](docs/feature-matrix.md#配置模式) |

> [!NOTE]
> 各接入方式共享同一套路由与 DNS 分工，但**静态 provider** 在生成期无法读取远端节点与机场 `hosts`（区别于脚本模式或 `--subscription` 本地展开模式）。静态 YAML 中的 `x-myProxyRules` 仅供构建工具在生成期读取，且严格校验标准开关名与布尔值，Mihomo 内核不会直接执行该字段。

---

## 快速开始

### 1. Mihomo / Concord 脚本覆写

1. 在支持 JavaScript 覆写（`main(config)`）的最新稳定版 Mihomo 或 Concord 客户端中导入节点订阅。
2. Mihomo 客户端导入上方的 **Mihomo 脚本覆写（Raw / CDN）**；基于 `concord-net/concord` 的客户端导入 **Concord 脚本覆写（Raw / CDN）**，并绑定到该订阅。
3. 启用后检查策略组节点是否正常归类；如需调整默认开关，可在脚本 `ruleOptionsEnable` 中修改，详见[功能开关](docs/feature-matrix.md#功能开关)。

### 2. Mihomo 静态配置

1. 下载上方的 **Raw 配置** 或 **CDN 配置**，在本地副本中将 `proxy-providers.Subscription.url` 占位地址替换为你的订阅地址并保留其余字段。
2. 导入 Mihomo 客户端后关闭客户端额外的 DNS 覆写，如需系统级接管请按客户端说明开启 TUN。
3. 确认订阅拉取成功，并检查策略组内节点列表是否已刷新。

### 3. Stash 覆写（直接叠加）

1. 在 Stash 中保留并启用原有订阅配置（无需更改订阅地址）。
2. 导入并启用 **Raw 覆写** 或 **CDN 覆写**（`.stoverride`）；覆写通过 `#!replace` 隔离并替换订阅原有的 `hosts`、`dns`、`proxy-groups`、`rule-providers` 与 `rules`，仅保留原有节点与 `proxy-providers`。
3. 若订阅依赖机场内置 `hosts` 解析节点域名，静态覆写无法改写节点地址；如需定制开关、DoH 或 WARP，请改用本地工作台导出 `myProxyRules.custom.stoverride`。

### 4. Mihomo / Concord / sing-box（1.14+）/ Stash 本地工作台

1. 下载或克隆本仓库完整目录至 macOS（Apple Silicon / Intel）或 Windows 电脑。
2. 在项目根目录启动工作台（首次启动会自动准备锁定的本地运行时与依赖）：
   - **macOS**：`chmod +x tools/Start-Workbench.command tools/bootstrap-local-environment.sh tools/nodew tools/npmw && ./tools/Start-Workbench.command`
   - **Windows**：双击 `tools/Start-Workbench.cmd`
3. 在本机浏览器打开 `http://127.0.0.1:18847/`，添加一个或多个 Clash / Mihomo 订阅（HTTPS 链接或本地 YAML），按需启用多地区 `Cloudflare WARP` 出口池、链式落地节点、策略开关与默认出口，导出所需的 6 种格式之一（`sing-box-config.json`、`mihomoScript.custom.js`、`concordScript.custom.js`、`mihomo-config.yaml`、`mihomo-provider.yaml` 或 `myProxyRules.custom.stoverride`）。

完整步骤、协议支持范围、WARP 严格防错位规则与排错说明见[本地配置工作台](docs/sing-box.md)。

> [!IMPORTANT]
> 请勿提交或公开分享包含真实订阅链接、节点凭证、WARP 私钥、代理密码、运行日志、本机绝对路径、用户名/设备目录名或导出配置的副本、截图与错误详情；`.local/` 与本地 WARP 设备目录必须保持忽略。

---

## 默认策略与边界

### 策略组默认选择

| 分类 | 策略组 | 默认选择 | 说明 |
| --- | --- | --- | --- |
| **核心出口** | `Proxy` | `Auto (ex CN,HK)` | 自动测速排除大陆与香港节点，保留台湾节点（Concord 版使用原生 `smart`） |
| **大流量直连** | `Apple Bulk`、`Microsoft Bulk`、`Games Bulk`、`PikPak Bulk` | `Direct` | 仅覆盖限定的纯数据面下载/上传域及已确认的 MCC IP |
| **Apple 服务** | `Siri AI` / `Apple Services` | 优先 `🇺🇸 United States` | `Siri AI` 无合格地区候选时为 `REJECT`；`Apple Services` 可选 `Direct` |
| **受限服务组** | `Google`、`AI`、`TikTok`、`Meta` | 优先 `🇺🇸 United States` | 仅使用合格地区候选；开启 `Cloudflare WARP` 时严格过滤合规出口，无候选时拒绝 |
| **自动化隔离** | `Automation`（开启 `Automation Isolation` 时） | 优先 `🇺🇸 United States` | 自动承接无歧义测试/压测进程、纯 API Key 推理端点与 `127.0.0.1:7891` 回环入站；严格排除 `Chain Exit` 与 `Custom Nodes` |
| **常规服务组** | `Microsoft`、`Google FCM`、`YouTube`、`GitHub`、`Telegram` 等 | `Proxy` 或对应地区 | `microsoft_cn` 与国内媒体/域名补充默认前置直连；完整列表见[功能与默认值](docs/feature-matrix.md) |
| **广告拦截** | `AdBlock` | `REJECT` | 拦截上游广告与 HTTPDNS 集合 |

### DNS 解析分工

| 查询类别 | 默认解析路径 |
| --- | --- |
| 加密 DNS 端点引导 / 代理节点域名 | 阿里/腾讯 IP DoH（引导）；阿里/腾讯 DoH `#DIRECT`（节点域名） |
| 链式落地节点域名（`Chain Proxy` 开启） | Cloudflare / Google HTTPS DoH `#Chain Relay`（Mihomo / Concord `proxy-server-nameserver-policy`） |
| 显式直连、国内集合、默认首项为 `Direct` 的大流量组 | 阿里/腾讯 DoH |
| `Microsoft` / `Google FCM` 指定集合 | 阿里/腾讯 DoH（代理连接由远端在 Fake-IP 下继续解析） |
| 代理服务组目标 / 非传输类 Apple 域名 | 跟随对应服务组 DoH 出口（非传输类 Apple 统一经 `Siri AI` 出口，无候选返回 `name_error`） |
| Cloudflare WARP 内层 DNS | Mihomo/Concord 启用 `remote-dns-resolve` 走加密 DoH；sing-box 使用绑定对应 WARP `detour` 的 `dns_warp_<id>`（域名端点经 `dns_cn` 解析并校验无环） |
| 普通默认查询 | Cloudflare / Google HTTPS DoH（经 `Auto (ex CN,HK)`，关闭该组时经 `Proxy`） |

### 使用边界与注意事项

- **仅适配最新稳定版内核**：仓库产物围绕 Mihomo、Concord、sing-box `1.14+` 与 Stash 最新稳定版设计，不兼容旧版内核特性或已废弃配置键。
- **国区 Apple 场景**：不再维持规则级国区 Apple 业务直连；使用国区 Apple ID 或云上贵州时，请直接在客户端切换为**直连模式**。
- **生成期静态策略**：四个大流量组的 DNS policy 与 `Block Proxy QUIC` 豁免集合均在**配置生成时**依据组首项确定，运行期在客户端内手动切换大流量组出口不会动态重写 DNS 策略或 QUIC 豁免。
- **地区与安全说明**：地区分组仅依据节点名称关键字识别，不代表实际出口位置；单测与本地离线回环检查不能替代真机网络实测或证明 Apple 等服务可用性，DoH / Fake-IP / `no-resolve` 本身亦不能单独证明全系统环境下的“零泄漏”。

---

## 仓库结构

| 目录 / 文件 | 用途 |
| --- | --- |
| [`Script/`](Script/) | 唯一功能源 [`mihomoScript.js`](Script/mihomoScript.js)、同源生成的 [`concordScript.js`](Script/concordScript.js) 及各自 CDN 副本（共 4 份脚本） |
| [`Config/`](Config/) | 自动生成的 Mihomo 静态 YAML（Raw / CDN）、Stash `.stoverride`（Raw / CDN）与 sing-box 模板（Raw / CDN） |
| [`Rules/`](Rules/) | 32 份仓库自维护分流与 CDN 正则清单（`*.list`）及编译产物 [`Rules/sing-box/*.srs`](Rules/sing-box/) |
| [`Workbench/`](Workbench/) | Mihomo / Concord / sing-box / Stash 本地可视化配置工作台前端与本机服务 |
| [`tools/`](tools/) | 共享模块、四端构建/校验工具、原生回环验证、工作台启动器与 Windows MCC 缓存 IP 向导 |
| [`Icons/`](Icons/) | 自动同步的 Qure-Style-SVG 策略组与地区图标及上游许可记录 |
| [`docs/`](docs/) | 功能矩阵、Apple 路由、DNS 分工、工作台、MCC 与开发验证文档 |
| [`Test/`](Test/) · [`tests/`](tests/) | 脚本单元测试、QuickJS/ES2026 校验、Concord/Stash/sing-box/工作台回归与隐私扫描测试 |

---

## 文档导航

**使用与配置**

- [本地配置工作台](docs/sing-box.md)：Mac / Windows 一键启动、6 种客户端格式导出、多地区 Cloudflare WARP 出口池与 `.srs` 规则集说明
- [功能与默认值](docs/feature-matrix.md)：策略组、标准开关全表与四端配置模式
- [Apple 路由](docs/apple-routing.md)：`Apple Bulk`、`Siri AI` 与 `Apple Services` 的分流与 DNS 边界
- [DNS 分工与白名单](docs/dns-whitelist.md)：解析器分工、`nameserver-policy` 优先级与安全边界
- [Windows MCC 缓存 IP](docs/mcc-ip.md)：Windows 传递优化缓存地址观察、逐批确认、同步与故障代码

**开发与维护**

- [规则来源与优先级](docs/rule-sources.md)：上游集合（Bett Rules / Sukka / Blackmatrix7）、自维护规则与匹配顺序
- [开发原则](docs/development-principles.md)：最新稳定版唯一适配、动态集合优先、防回环与零旧兼容原则
- [开发与验证](docs/validation.md)：环境初始化、测试/构建/原生回环校验命令与实机检查清单
- [测试说明](Test/README.md)：测试套件结构与合成样本规范
- [仓库维护约定](AGENTS.md)：架构约束、隐私红线与推送前门禁要求

---

## 来源与许可

- 代码最初基于 [AIsouler/MyClash](https://github.com/AIsouler/MyClash/commit/4861619be366c7bacabfed6d581bb8c450de1ca1)，现完全独立演进维护，不与上游同步亦不保留兼容逻辑；版权与 MIT 许可见 [LICENSE](LICENSE) 和[上游许可证](docs/upstream/LICENSE)。
- 策略组及地区图标来自 [Qure-Style-SVG](https://github.com/aaANDkk/Qure_Style_SVG)，由计划任务定期同步，上游版本记录见 [REVISION](Icons/upstream/REVISION)。图标集包含多种来源，Qure 参考及重绘素材保留 Koolson/Qure 署名，仅供学习交流、不用于商业盈利，详见[第三方说明](Icons/upstream/THIRD_PARTY_NOTICES.md)及[许可文本](Icons/upstream/licenses/)。品牌名称与标志归各自权利人所有，代码许可不取代图标许可。
