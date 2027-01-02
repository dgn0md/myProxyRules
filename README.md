# myProxyRules

面向最新稳定版 **Mihomo**、**Concord**、**sing-box（1.14+）** 与 **Stash** 的单源同构精细分流与覆写配置方案。

[核心能力](#核心能力) · [接入方式](#接入方式) · [快速开始](#快速开始) · [默认策略与边界](#默认策略与边界) · [仓库结构](#仓库结构) · [文档导航](#文档导航)

```mermaid
flowchart LR
  SRC["Script/mihomoScript.js (唯一功能源)"] --> MI["Mihomo Raw / CDN (.js / .yaml)"]
  SRC --> CO["Concord Raw / CDN (.js)"]
  SRC --> ST["Stash Raw / CDN (.stoverride)"]
  SRC --> SB["sing-box 1.14+ 模板 (.json)"]
  RULES["Rules/*.list (34 份)"] --> MI
  RULES --> CO
  RULES --> ST
  RULES --> SRS["Rules/sing-box/*.srs (34 份)"]
  SRS --> SB
  SRC --> WB["Workbench (127.0.0.1:18847)"]
  SRS --> WB
  WB --> OUT["6 种客户端导出格式"]
```

---

## 核心能力

| 能力维度 | 核心机制 |
| --- | --- |
| **单源四端同构** | 锁定校验内核 `Mihomo v1.19.36`、`sing-box v1.14.13`；Concord 与 Stash `5.1+` 使用原生 `smart`（Concord 顶层展开 QUIC 规则）；构建器与工作台严格校验标准开关名与布尔值 |
| **订阅隔离与节点整理** | 仅读取节点信息（及受限条件下的 `hosts` 改写），隔离机场 DNS/规则/策略组/控制面；公告过滤、补旗、去重、地区/倍率/家宽归类、保留 TLS SNI、防环路与冗余 RTT |
| **数据面 / 控制面分离** | `Direct Bulk` 承接 Apple/Microsoft/Games/PikPak 纯数据面与 MCC IP；`Proxy Bulk` 承接必须走代理的非控制面媒体/下载 CDN（不含 `Direct`） |
| **精细 Apple 与跨组边界** | 四端统一 `apple_proxy_custom`、`apple_tv`、`apple_media_regex`、`apple`、`apple_cdn_regex`；`Game Services` 先于 `Microsoft`，并对 `Game Services`/`BT/PT`/`Finance/KYC` 排除 `.cn` |
| **严格加密 DNS 与防泄漏** | 拒绝 `system`/`dhcp`/明文/`skip-cert-verify`，无 `direct-nameserver`；国内阿里+腾讯 DoH，海外无 ECS 的 Cloudflare+Quad9 双 DoH；接管 53、拒绝 853、拦截 DoH 探测与 PCDN |
| **链式代理与本地工作台** | `Chain Proxy` 经 `Chain Relay` 地区中转并隔离落地节点（多落地节点时服务组直接列出各节点供单独选择）；[`Workbench/`](Workbench/) 本机一键合并多订阅、安全跳过不兼容节点、导出 6 种格式 |

---

## 接入方式

| 接入方式 | 适用客户端 | 节点与更新机制 | 入口 |
| --- | --- | --- | --- |
| **Mihomo 脚本覆写** | 最新稳定版 Mihomo（支持 `main(config)`） | 订阅更新时执行脚本，处理实际节点与受限 `hosts`；CDN 副本仅脚本本体走 CDN，内部规则集仍指向 Raw | [Raw](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/mihomoScript.js) · [CDN](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/mihomoScript.cdn.js) |
| **Concord 脚本覆写** | 最新 `concord-net/concord`（如 FlClash v0.9.6+） | 同源派生脚本；原生 `smart`、顶层展开 QUIC 规则；CDN 副本仅脚本本体走 CDN | [Raw](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/concordScript.js) · [CDN](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/concordScript.cdn.js) |
| **Mihomo 静态配置** | 支持 `proxy-providers` 的 Mihomo 内核 | HTTP provider 拉取订阅；生成期不读取远端节点与 `hosts`；CDN 副本仅配置本体走 CDN | [Raw](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Config/mihomoConfig.yaml) · [CDN](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Config/mihomoConfig.cdn.yaml) |
| **Stash 覆写** | 最新 Stash `5.1+`（支持 `.stoverride`） | 叠加现有订阅，`#!replace` 替换 DNS/策略组/规则，自动组使用原生 `smart`；保留 Raw/CDN SHA-256 校验行 | [Raw](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Config/myProxyRules.stoverride) · [CDN](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Config/myProxyRules.cdn.stoverride) |
| **本地配置工作台** | macOS / Windows（含 sing-box `1.14+`） | 本机合并多订阅、定制开关/DoH/落地节点，导出 6 种格式 | [工作台指南](docs/sing-box.md) |
| **本地 CLI 展开** | 自定义开关或离线展开订阅 | 直接解析本地订阅 YAML 并展开节点与 `hosts` | [配置模式](docs/feature-matrix.md#配置模式) |

> [!NOTE]
> 静态 YAML 中的 `x-myProxyRules` 仅供构建工具读取，Mihomo 内核不执行该字段。

---

## 快速开始

| 方式 | 操作步骤 |
| --- | --- |
| **Mihomo / Concord 脚本** | 导入订阅 → 绑定上方对应 Raw/CDN 脚本 → 按需调整 `ruleOptionsEnable`（见[功能开关](docs/feature-matrix.md#功能开关)） |
| **Mihomo 静态配置** | 下载 Raw/CDN YAML → 替换 `proxy-providers.Subscription.url` → 关闭额外 DNS 覆写并按需开启 TUN |
| **Stash 覆写** | 保留原订阅 → 启用 Raw/CDN `.stoverride`（需机场 `hosts` 或自定义节点时改用工作台导出） |
| **本地工作台（Mac）** | `chmod +x tools/Start-Workbench.command tools/bootstrap-local-environment.sh tools/nodew tools/npmw && ./tools/Start-Workbench.command` → 打开 `http://127.0.0.1:18847/` |
| **本地工作台（Win）** | 双击 `tools/Start-Workbench.cmd` → 打开 `http://127.0.0.1:18847/` |

工作台可导出：`sing-box-config.json`、`mihomoScript.custom.js`、`concordScript.custom.js`、`mihomo-config.yaml`、`mihomo-provider.yaml`、`myProxyRules.custom.stoverride`（详见[本地配置工作台](docs/sing-box.md)）。

> [!IMPORTANT]
> 禁止提交或公开真实订阅、节点凭证、私钥、密码、日志、本机路径/用户名/设备名或导出配置；`.local/` 必须保持忽略。

---

## 默认策略与边界

### 默认策略组

| 分类 | 策略组 | 默认选择 | 关键说明 |
| --- | --- | --- | --- |
| 核心出口 | `Proxy` | `Auto (ex CN,HK)` | 排除大陆与香港节点，保留台湾节点 |
| 大流量直连 | `Direct Bulk` | `Direct` | Apple / Microsoft / Games / PikPak 纯数据面域及 MCC IP |
| 大流量代理 | `Proxy Bulk` | `Proxy-Auto` | 代理媒体/下载 CDN，不含 `Direct`；异常时可手选对应地区 |
| Apple 服务 | `Apple Location` / `Siri AI` / `Apple Services` | 优先 `🇺🇸 United States` | 均含 `Proxy-Auto`、`Auto (ex CN,HK)` 与全部地区组；`Apple Location` 独立承载 CoreLocation 定位及 `gsp*`/`gspe*.ls.apple.com`（含 `-cn` 与 CDN CNAME），内置 `Direct` 与 `REJECT`（严格保留 `gspe1-ssl` 与 `configuration.ls.apple.com` 归 `Siri AI`）；`Apple Services` 可选 `Direct` |
| 其他海外服务组 | `Google`、`AI`、`Auth/STUN`、`Finance/KYC`、`TikTok`、`Meta` 等 | 美国 / 日本 / `Auto (ex CN,HK)` / `Proxy-Auto` 分级默认 | 均前置 `Proxy-Auto` 与 `Auto (ex CN,HK)`（不含 `Proxy`）并展示全部地区组；支持多级回退链与 `Chain Proxy` 智能默认 |
| 常规服务组 | `Game Services`、`Microsoft`、`Telegram`、`Google FCM` 等 | `Auto (ex CN,HK)` / `Proxy-Auto` | 完整列表见[功能与默认值](docs/feature-matrix.md) |
| 广告拦截 | `AdBlock` | `REJECT` | 拦截上游广告与 HTTPDNS 集合 |

### DNS 解析分工

| 查询类别 | 默认解析路径 |
| --- | --- |
| 加密 DNS 引导 / 代理节点域名 | 阿里/腾讯 IP DoH（引导）；阿里/腾讯 DoH `#DIRECT`（节点域名） |
| 链式落地节点域名（`Chain Proxy` 开启） | Cloudflare / Quad9 HTTPS DoH 经 `Chain Relay`（Mihomo / Concord；sing-box 因 `outbound.domain_resolver` 仅接受单个 server tag 使用所选主海外 DoH 经 `Chain Relay`；Stash 覆写模式无 `proxy-server-nameserver-policy`；IP 节点不生成） |
| 显式直连、国内集合、默认直连的 `Direct Bulk` | 阿里/腾讯 DoH |
| `Microsoft` / `Google FCM` 指定集合 | 阿里/腾讯 DoH（代理连接在 Fake-IP 下由远端继续解析） |
| 代理服务组 / 非传输类 Apple 域名 | 跟随对应服务组 DoH 出口（非传输类 Apple 经 `Siri AI`，无候选返回 `name_error`） |
| 普通默认查询 | Cloudflare / Quad9 HTTPS DoH（无 ECS，经 `Auto (ex CN,HK)` / `Proxy`） |

### 关键边界

| 边界 | 说明 |
| --- | --- |
| **最新稳定版唯一适配** | 仅适配四端最新稳定版内核，无旧内核兼容层、别名迁移或静默降级 |
| **国区 Apple 场景** | 不维持规则级国区直连；国区 Apple ID / 云上贵州请切换客户端为直连模式 |
| **生成期静态策略** | `Direct Bulk` 的 DNS policy 与 `Block Proxy QUIC` 豁免在生成期依据首项确定，运行期不动态重写 |
| **验证表述** | 地区组仅按名称识别；单测/回环检查不等同于实机抓包；DoH / Fake-IP / `no-resolve` 不证明零泄漏 |

---

## 仓库结构

| 目录 | 用途 |
| --- | --- |
| [`Script/`](Script/) | 唯一功能源 [`mihomoScript.js`](Script/mihomoScript.js)、[`concordScript.js`](Script/concordScript.js) 及 CDN 副本 |
| [`Config/`](Config/) | 生成的 Mihomo YAML、Stash `.stoverride` 与 sing-box 模板（Raw / CDN） |
| [`Rules/`](Rules/) | 34 份自维护规则清单（`*.list`）及编译产物 [`Rules/sing-box/*.srs`](Rules/sing-box/) |
| [`Workbench/`](Workbench/) | 本地多端配置工作台前端 |
| [`tools/`](tools/) | 共享模块、构建/校验工具、原生回环验证、启动器与 Windows MCC 向导 |
| [`Icons/`](Icons/) | 自动同步的 Qure-Style-SVG 图标与上游许可记录 |
| [`docs/`](docs/) | 功能矩阵、Apple 路由、DNS 分工、工作台、MCC 与验证文档 |
| [`Test/`](Test/) · [`tests/`](tests/) | 脚本单测、QuickJS/ES2026 校验、四端/工作台回归与隐私扫描 |

---

## 文档导航

| 分类 | 文档 |
| --- | --- |
| **使用与配置** | [本地配置工作台](docs/sing-box.md) · [功能与默认值](docs/feature-matrix.md) · [Apple 路由](docs/apple-routing.md) · [DNS 分工与白名单](docs/dns-whitelist.md) · [Windows MCC 缓存 IP](docs/mcc-ip.md) |
| **开发与维护** | [规则来源与优先级](docs/rule-sources.md) · [开发原则](docs/development-principles.md) · [开发与验证](docs/validation.md) · [测试说明](Test/README.md) · [仓库维护约定](AGENTS.md) |

---

## 来源与许可

| 项目 | 说明 |
| --- | --- |
| **代码来源** | 最初基于 [AIsouler/MyClash](https://github.com/AIsouler/MyClash/commit/4861619be366c7bacabfed6d581bb8c450de1ca1)，现独立维护；MIT 许可见 [LICENSE](LICENSE) 与[上游许可证](docs/upstream/LICENSE) |
| **图标素材** | 来自 [Qure-Style-SVG](https://github.com/aaANDkk/Qure_Style_SVG)（见 [REVISION](Icons/upstream/REVISION)），保留 Koolson/Qure 署名，仅限学习交流非商用，详见[第三方说明](Icons/upstream/THIRD_PARTY_NOTICES.md)与[许可文本](Icons/upstream/licenses/) |
