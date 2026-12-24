# 功能与默认值

[文档首页](../README.md) / 功能与默认值

分流功能以 [`Script/mihomoScript.js`](../Script/mihomoScript.js) 为准，同源派生 Mihomo、Concord、Stash 与 [sing-box](sing-box.md) 四端配置。

## 默认策略组

| 策略组 | 默认选择 | 用途 |
| --- | --- | --- |
| `Direct Bulk` | `Direct` | Apple / Microsoft / 海外游戏 / PikPak 纯数据面域及 MCC IP；可手选代理 |
| `Proxy Bulk` | `Proxy-Auto` | 海外非控制面媒体/下载 CDN（不含 `Direct`、不豁免 QUIC）；遇地区校验异常可手选对应地区 |
| `Siri AI` | 优先 `🇺🇸 United States` | 含 `Proxy-Auto`、`Auto (ex CN,HK)` 与全部地区组（`Chain Proxy` 开启时 `Chain Exit` 紧随双自动组、位于地区组前） |
| `Apple Services` | 优先 `🇺🇸 United States` | Apple 产品及通用服务与 `apple_ip` 兜底；可选 `Direct`，无美国候选回退 `Proxy-Auto` |
| `Google`、`AI`、`TikTok`、`Meta` | 优先 `🇺🇸 United States` | 含 `Proxy-Auto`、`Auto (ex CN,HK)` 与全部地区组（不含 `Proxy`） |
| `Crypto` / `PayPal` / `Patreon` / `EHentai` | 分别优先 日本 / 美国 / 香港 / 美国 | 对应服务域名及 CDN（`EHentai` 可选 `Direct`） |
| `Proxy` | `Auto (ex CN,HK)` | 按名称排除大陆与香港节点，保留台湾节点；无测速候选时回退 `Proxy-Auto` |
| `Microsoft`、`Google FCM` | `Proxy-Auto` | 指定集合走国内 DoH，`microsoft_cn` 前置直连 |

`Direct Bulk` 与 `Proxy Bulk` 的 DNS 行为见 [DNS 分工](dns-whitelist.md#大流量组-dns)。

## 服务分组目录

| 类别 | 策略组 |
| --- | --- |
| 信息与开发 | `Google`、`AI`、`YouTube`、`GitHub`、`Microsoft`、`Google FCM` |
| 通讯与社交 | `Telegram`、`TikTok`、`X (Twitter)`、`Meta`、`Line` |
| 内容与工具 | `Netflix`、`Emby`、`PikPak`、`Spotify`、`BT/PT`、`Game Services`、`EHentai` |
| 交易与赞助 | `Crypto`、`PayPal`、`Patreon` |
| Apple 与大流量 | `Siri AI`、`Apple Services`、`Direct Bulk`、`Proxy Bulk` |
| 拦截 | `AdBlock`（首项 `REJECT`，处理广告与 HTTPDNS） |

## 功能开关

开关仅接受标准键名与布尔值；脚本模式在 `ruleOptionsEnable` 配置，静态模式在 `x-myProxyRules.options` 配置（修改后须重建）。

| 类别 | 默认开启 (`true`) | 默认关闭 (`false`) |
| --- | --- | --- |
| **分流与服务** | 全部服务组、`Direct Bulk`、`Proxy Bulk`、`Direct Domestic Services` | `Block Proxy QUIC` |
| **网络与安全** | `Strict DNS Check`、`TUN`、`Domain Sniffing`、`IPv6`、`Block PCDN` | `Allow LAN`、`Chain Proxy` |
| **节点与分组** | `Manual`、`Auto (ex CN,HK)`、`Region Auto Groups`、`Rate Node Groups`、`Residential Node Group`、`Filter Info Nodes` | `Hide Manual Region Groups`、`All Nodes in Service Groups`、`Filter Low Rate`、`Filter High Rate`、`Prefer IPv4 Nodes`、`Prefer IPv6 Nodes` |

## 关键行为说明

| 项目 | 行为 |
| --- | --- |
| `Direct Domestic Services` | 控制 `geolocation-cn` 路由、`domestic_cn` 路由与对应 DNS policy；关闭时保留 `geolocation-cn` 的 DNS policy；不控制 Apple、`Direct Bulk`、`Proxy Bulk` 或 `dns_domestic_cdn` |
| `Apple Intelligence` | 对应 `Siri AI` 策略组；关闭时移除 Siri 专用路由，通用 Apple 域名仍经 `Siri AI` 解析 |
| `Block Proxy QUIC` | 开启时拒绝代理 UDP/443，豁免生成期首项为 `Direct` 的 `Direct Bulk` 及开启国内直连时的精确 `domestic_cn` 差集（关闭国内直连时不再保留或豁免 `cn`）；关闭时出口不支持 UDP 仍同条件拒绝（不含 `AdBlock`） |
| `Chain Proxy` | `Chain Relay` 可选 `Proxy-Auto`、`Auto (ex CN,HK)` 与全部地区组；落地节点不进入地区组防成环；`Chain Exit` 紧随 `Proxy-Auto`、`Auto (ex CN,HK)` 并位于地区组之前（不含 `Manual`/`Auto`/`AdBlock`）；域名型落地节点经 `Chain Relay` 的加密 DoH 解析 |
| 服务组开关 | 关闭组仅移除专用路由；必须代理的服务 IP（如 `openai_ip`/`telegram_ip`/`twitter_ip`/`google_ip`）继续走 `Proxy` |
| 节点处理 | 公告过滤、补旗、去重、VMess 缺失 `cipher` 补 `auto`、消解节点与组重名、修复 `dialer-proxy`；IPv4/IPv6 偏好同时开启时不生效 |
| 订阅隔离与控制面 | 只处理节点与受限 `hosts`；默认不启用外部控制 API、不下载 Web UI；`bind-address: *`（暴露局域网由 `Allow LAN` 决定） |
| TUN / 嗅探 / 测速 | 默认 `mips` 栈；HTTP/TLS/QUIC 嗅探不解密 HTTPS；Apple HTTPS 测速期望 `200`，间隔 `600s`，容差 `50ms` |

## 配置模式

| 模式 | 输入 | 节点处理与特点 |
| --- | --- | --- |
| **脚本覆写** | 订阅 + `mihomoScript.js` / `concordScript.js` | 客户端执行 `main(config)` 处理实际节点与受限 `hosts`；Concord 使用原生 `smart` 并顶层展开 QUIC 规则 |
| **静态 YAML** | `proxy-providers.Subscription.url` | 内核直拉订阅；生成期看不到远端节点名或机场 `hosts` |
| **Stash 覆写** | 已有订阅 + `.stoverride` | `#!replace` 隔离原 DNS/策略组/规则，`include-all` 汇聚订阅节点 |
| **本地展开** | 选项 YAML + 本地订阅 YAML | 解析并展开实际节点与受限 `hosts`；订阅更新后需重展开 |

### 本地 CLI 构建与展开

```sh
# 修改静态开关（先复制 Config/mihomoConfig.yaml 到 .local/settings.yaml 并编辑）
./tools/nodew tools/build.js --settings .local/settings.yaml --output .local/my-config.yaml

# 本地展开 Mihomo 订阅
./tools/nodew tools/build.js --settings Config/mihomoConfig.yaml --subscription .local/subscription.yaml --output .local/expanded.yaml

# 本地展开 sing-box 1.14+ 订阅
./tools/nodew tools/build-singbox.js --subscription .local/subscription.yaml --output .local/singbox-expanded.json --cdn
```

> [!CAUTION]
> 包含订阅链接或节点的副本与生成文件只能保存在 `.local/` 或仓库外临时目录，禁止提交或分享。
