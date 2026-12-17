# myProxyRules

面向 **Mihomo**、**Concord**、**sing-box（1.14+）** 与 **Stash** 的全量精细分流与覆写配置方案。项目以 [`Script/mihomoScript.js`](Script/mihomoScript.js) 为唯一功能源，统一定义策略组、功能开关、DNS 分工与路由顺序，并自动生成 Concord 覆写脚本、Mihomo 静态配置、Stash `.stoverride`、原生 `.srs` 二进制规则集与 sing-box 模板。

[核心特性](#核心特性) · [选择接入方式](#选择接入方式) · [快速开始](#快速开始) · [默认策略与边界](#默认策略与边界) · [仓库结构](#仓库结构) · [文档导航](#文档导航)

---

## 核心特性

- **单一功能源，多端同构**：由 [`Script/mihomoScript.js`](Script/mihomoScript.js) 统一生成 Concord Raw/CDN 覆写脚本、Mihomo Raw/CDN 配置、Stash `.stoverride`、31 份 [`Rules/sing-box/*.srs`](Rules/sing-box/) 规则集与 sing-box `1.14+` 模板，保持各端规则优先级与 DNS 策略一致（CI 锁定校验内核：`Mihomo v1.19.35`、`sing-box v1.14.9`）。
- **机场配置隔离与节点整理**：覆写或展开订阅时**仅读取节点信息**（以及满足受限条件用于改写节点 `server` 的 `hosts`），彻底丢弃订阅自带的 DNS、规则、策略组与控制面；自动过滤流量/到期公告、补齐国旗、按名称归类地区/倍率/家宽分组，并修复 `dialer-proxy` 引用。
- **纯数据面大流量直连**：将 `Apple Bulk`、`Microsoft Bulk`、`Games Bulk`、`PikPak Bulk` 与各自控制面解耦，默认首项为 `Direct`，同时保留手动切换出口的能力；Windows 传递优化的公网 MCC 缓存 IP 可通过[独立向导](docs/mcc-ip.md)逐批确认后进入 `Microsoft Bulk`（仅限无域名 TCP/80）。
- **精细 Apple 分流**：区分 `Apple Bulk`（系统更新、App Store、媒体及限定 iCloud 数据面）、`Siri AI`（Siri / Apple Intelligence / PCC / 中继与核心控制面，无合格地区候选时拒绝）与 `Apple Services`（产品入口与通用服务）。
- **严格加密 DNS 与防泄漏边界**：默认拒绝 `system`/`dhcp`、明文 UDP/TCP 与 `skip-cert-verify`，不配置通用 `direct-nameserver`；国内直连集合与默认直连的大流量组走阿里/腾讯 DoH，代理服务组跟随各自出口，普通默认查询走 Cloudflare/Google HTTPS DoH；接管 53 端口、拒绝 853、拦截浏览器 DoH 探测，并在代理路由后按同条件拒绝不受支持的 UDP/443 回退。
- **sing-box 本地可视化工作台**：内置 [`Workbench/`](Workbench/) 本机浏览器工作台，支持在 macOS 与 Windows 上合并多份 Clash / Mihomo YAML 订阅、可视化调整开关与默认出口，导出包含原生 `.srs` 规则集的 JSON 导入 SFI / SFM 等客户端。

---

## 选择接入方式

| 接入方式 | 适用客户端 / 场景 | 节点与更新机制 | 入口 |
| --- | --- | --- | --- |
| **Mihomo 脚本覆写** | 支持执行 `main(config)` 的 Mihomo 客户端 | 每次更新订阅时由客户端运行脚本，处理实际节点与符合条件的 `hosts` | [Raw 脚本](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/mihomoScript.js) · [CDN 脚本](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/mihomoScript.cdn.js) |
| **Concord 脚本覆写** | 基于 `concord-net/concord` 的客户端（如 FlClash v0.9.6+） | 同源导出脚本，自动选优组采用原生 `smart` 并移除不支持字段，由客户端运行脚本 | [Raw 脚本](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/concordScript.js) · [CDN 脚本](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/concordScript.cdn.js) |
| **Mihomo 静态配置** | 支持 `proxy-providers` 的 Mihomo 内核/客户端 | 由内核按 HTTP provider 拉取订阅；生成阶段不读取远端节点名或机场 `hosts` | [Raw 配置](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Config/mihomoConfig.yaml) · [CDN 配置](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Config/mihomoConfig.cdn.yaml) |
| **Stash 覆写** | 支持 `.stoverride` 的 Stash 客户端 | 直接叠加在已有订阅上，通过 `#!replace` 替换原 DNS、策略组与分流规则；不读取机场 `hosts` 或提供本地编译 | [Raw 覆写](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Config/myProxyRules.stoverride) · [CDN 覆写](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Config/myProxyRules.cdn.stoverride) |
| **本地可视化工作台** | Mac / Windows 生成定制配置并导入 Mihomo / Concord / sing-box `1.14+` / Stash | 在本机浏览器合并订阅、配置多地区 `Cloudflare WARP` 出口池并导出 6 种客户端配置 | [本地工作台指南](docs/sing-box.md) |
| **本地 CLI 展开** | 需修改默认开关，或离线展开订阅为完整 Mihomo YAML / sing-box JSON | 直接解析本地订阅 YAML 并展开节点与 `hosts`；订阅变更后需重新生成 | [配置模式说明](docs/feature-matrix.md#配置模式) |

> [!NOTE]
> 上述接入方式共享同一套分流与 DNS 设计，但**静态 provider** 无法在生成期读取远端节点与机场 `hosts`。如需自定义静态 YAML 中的 `x-myProxyRules` 开关，请先用构建工具重新生成，Mihomo 内核不会直接执行该字段。

---

## 快速开始

### 1. Mihomo / Concord 脚本覆写

1. 在支持 JavaScript 覆写（`main(config)`）的 Mihomo 或 Concord 客户端中导入节点订阅。
2. Mihomo 客户端导入上方的 **Mihomo 脚本覆写（Raw / CDN）**，基于 `concord-net/concord` 的客户端导入 **Concord 脚本覆写（Raw / CDN）**，并绑定到该订阅（不同客户端的入口名称可能为“覆写脚本 / Script / Extend Script”）。
3. 启用配置后检查策略组节点是否正常归类；如需调整默认功能开关，可在脚本的 `ruleOptionsEnable` 中修改，详见[功能开关](docs/feature-matrix.md#功能开关)。

### 2. Mihomo 静态配置

1. 下载上方的 **Raw 配置** 或 **CDN 配置**，在本地副本中将 `proxy-providers.Subscription.url` 的占位地址替换为你的订阅地址，保留其余字段。
2. 将本地副本导入 Mihomo 客户端并启用；关闭客户端自带的额外 DNS 覆写，如需接管系统流量请按客户端要求开启 TUN。
3. 确认订阅拉取成功，并检查策略组内是否已出现可用节点。

### 3. Stash 覆写（直接叠加）

1. 在 Stash 中保留并启用你原有的机场订阅配置（不需要修改订阅地址）。
2. 导入上方的 **Raw 覆写** 或 **CDN 覆写**（`.stoverride`）并启用即可；覆写通过 `#!replace` 完整替换订阅自带的 `hosts`、`dns`、`proxy-groups`、`rule-providers` 与 `rules`，仅保留订阅原有节点与 `proxy-providers`。
3. 如订阅依赖机场内置 `hosts` 解析节点域名，静态覆写无法改写节点地址；该模式亦不提供本地自定义开关或订阅展开编译。

### 4. Mihomo / Concord / sing-box（1.14+）/ Stash 本地工作台

1. 下载或克隆本仓库完整目录至 macOS（Apple Silicon / Intel）或 Windows 电脑。
2. 按平台启动本地工作台（首次运行会自动准备项目本地运行环境与依赖）：
   - **macOS**：在项目根目录执行 `chmod +x tools/Start-Workbench.command tools/bootstrap-local-environment.sh tools/nodew tools/npmw && ./tools/Start-Workbench.command`
   - **Windows**：双击 `tools/Start-Workbench.cmd`
3. 在本机浏览器打开 `http://127.0.0.1:18847/`，添加一个或多个 Clash / Mihomo 订阅（HTTPS 链接或本地 YAML），按需启用多地区 `Cloudflare WARP` 出口池、调整策略开关与默认出口，导出所需客户端格式（`sing-box-config.json`、`mihomoScript.custom.js`、`concordScript.custom.js`、`mihomo-config.yaml`、`mihomo-provider.yaml` 或 `myProxyRules.custom.stoverride`）。

完整步骤、协议兼容范围、WARP 严格防错位规则与排错说明见 [本地配置工作台](docs/sing-box.md)。

> [!IMPORTANT]
> 请勿提交或公开分享包含真实订阅链接、节点凭证、WARP 私钥、代理密码、运行日志、本机绝对路径、用户名/设备目录名或导出配置的副本、截图与错误详情；`.local/` 及本地 WARP 设备目录必须保持忽略。

---

## 默认策略与边界

### 策略组默认选择

| 分类 | 策略组 | 默认选择 | 说明 |
| --- | --- | --- | --- |
| **核心出口** | `Proxy` | `Auto (ex CN,HK)` | 自动测速排除大陆与香港节点，保留台湾节点 |
| **大流量直连** | `Apple Bulk`、`Microsoft Bulk`、`Games Bulk`、`PikPak Bulk` | `Direct` | 仅覆盖限定的纯数据面下载/上传域及已确认的 MCC IP |
| **Apple 服务** | `Siri AI` / `Apple Services` | 优先 `🇺🇸 United States` | `Siri AI` 无合格地区候选时为 `REJECT`；`Apple Services` 可选 `Direct` |
| **受限服务组** | `Google`、`AI`、`TikTok`、`Meta` | 优先 `🇺🇸 United States` | 仅使用合格地区候选；无候选时拒绝流量 |
| **常规服务组** | `Microsoft`、`Google FCM`、`YouTube`、`GitHub`、`Telegram` 等 | `Proxy` 或对应地区 | `microsoft_cn` 默认前置直连；完整列表见[功能与默认值](docs/feature-matrix.md) |
| **广告拦截** | `AdBlock` | `REJECT` | 拦截上游广告与 HTTPDNS 集合 |

### DNS 解析分工

| 查询类别 | 默认解析路径 |
| --- | --- |
| 加密 DNS 端点引导 / 代理节点域名 | 阿里/腾讯 IP DoH（引导）；阿里/腾讯 DoH `#DIRECT`（节点域名） |
| 显式直连、国内集合、默认首项为 `Direct` 的大流量组 | 阿里/腾讯 DoH |
| `Microsoft` / `Google FCM` 指定集合 | 阿里/腾讯 DoH（代理连接由远端在 Fake-IP 下继续解析） |
| 代理服务组目标 / 非传输类 Apple 域名 | 跟随对应服务组 DoH 出口（非传输类 Apple 统一经 Siri 出口，无候选返回 `name_error`） |
| 普通默认查询 | Cloudflare / Google HTTPS DoH（经 `Auto (ex CN,HK)`，关闭时经 `Proxy`） |

### 使用边界与注意事项

- **国区 Apple 场景**：本仓库不再维护规则级国区 Apple 业务直连；使用国区 Apple ID 或云上贵州时，请直接在客户端切换为**直连模式**。
- **动态切换与静态策略**：四个大流量组的 DNS policy 与 `Block Proxy QUIC` 豁免均在**配置生成时**依据组首项确定，客户端运行期切换组内选择不会动态重写 DNS policy。
- **地区与安全声明**：地区分组仅根据节点名称关键字识别，不代表真实落地位置；路由规则不能保证账号资格或服务可用性，DoH / Fake-IP / `no-resolve` 亦不能单独证明在所有设备与系统环境下“零泄漏”。

---

## 仓库结构

| 目录 / 文件 | 用途 |
| --- | --- |
| [`Script/`](Script/) | 唯一功能源 [`mihomoScript.js`](Script/mihomoScript.js)、同源生成的 [`concordScript.js`](Script/concordScript.js) 及各自 CDN 副本 |
| [`Config/`](Config/) | 自动生成的 Mihomo 静态配置（Raw / CDN）、Stash `.stoverride` 覆写（Raw / CDN）与 sing-box 模板（Raw / CDN） |
| [`Rules/`](Rules/) | 31 份仓库自维护分流与 CDN 正则清单（`*.list`）及编译产物 [`Rules/sing-box/*.srs`](Rules/sing-box/) |
| [`Workbench/`](Workbench/) | Mihomo / Concord / sing-box / Stash 本地可视化配置工作台前端与本机服务 |
| [`tools/`](tools/) | 构建、校验、原生回环验证、工作台启动器与 Windows MCC 缓存 IP 向导 |
| [`Icons/`](Icons/) | 自动同步的 Qure-Style-SVG 策略组与地区图标及上游许可记录 |
| [`docs/`](docs/) | 功能矩阵、Apple 路由、DNS 分工、sing-box、MCC 与开发验证文档 |
| [`Test/`](Test/) · [`tests/`](tests/) | 脚本单元测试、QuickJS 兼容校验、配置回归与 sing-box / MCC 测试套件 |

---

## 文档导航

**使用与配置**

- [本地配置工作台](docs/sing-box.md)：Mac / Windows 一键启动、多端导出、多地区 Cloudflare WARP 出口池与 `.srs` 规则集说明
- [功能与默认值](docs/feature-matrix.md)：策略组、开关全表与各客户端配置模式
- [Apple 路由](docs/apple-routing.md)：`Apple Bulk`、`Siri AI` 与 `Apple Services` 的分流与 DNS 边界
- [DNS 分工与白名单](docs/dns-whitelist.md)：解析器分工、`nameserver-policy` 优先级与安全边界
- [Windows MCC 缓存 IP](docs/mcc-ip.md)：Windows 传递优化缓存地址观察、逐批确认、同步与故障代码

**开发与维护**

- [规则来源与优先级](docs/rule-sources.md)：上游集合（Bett Rules / Sukka / Blackmatrix7）、自维护规则与匹配顺序
- [开发原则](docs/development-principles.md)：动态集合优先、大流量准入门槛、精确例外与回归要求
- [开发与验证](docs/validation.md)：环境初始化、测试/构建/原生回环校验命令与实机检查清单
- [测试说明](Test/README.md)：测试套件结构与合成样本规范
- [仓库维护约定](AGENTS.md)：架构约束、隐私红线与推送前门禁要求

---

## 来源与许可

- 代码最初基于 [AIsouler/MyClash](https://github.com/AIsouler/MyClash/commit/4861619be366c7bacabfed6d581bb8c450de1ca1)，现独立演进维护，不与上游同步；版权与 MIT 许可见 [LICENSE](LICENSE) 和[上游许可证](docs/upstream/LICENSE)。
- 策略组及地区图标来自 [Qure-Style-SVG](https://github.com/aaANDkk/Qure_Style_SVG)，由计划任务定期同步，上游版本记录见 [REVISION](Icons/upstream/REVISION)。图标集包含多种来源，Qure 参考及重绘素材保留 Koolson/Qure 署名，仅供学习交流、不用于商业盈利，详见[第三方说明](Icons/upstream/THIRD_PARTY_NOTICES.md)及[许可文本](Icons/upstream/licenses/)。品牌名称与标志归各自权利人所有，代码许可不取代图标许可。
