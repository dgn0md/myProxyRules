# 功能与默认值

[文档首页](../README.md) / 功能与默认值

分流功能以 [`Script/mihomoScript.js`](../Script/mihomoScript.js) 为准，同源派生 Mihomo、Concord、Stash 与 [sing-box](sing-box.md) 四端配置。

## 默认策略组

| 策略组 | 默认选择 | 用途 |
| --- | --- | --- |
| `Direct Bulk` | `Direct` | Apple / Microsoft / 海外游戏 / PikPak 纯数据面域及 MCC IP；可手选代理 |
| `Proxy Bulk` / `Google FCM` / `Emby` | `Proxy-Auto`（回退 `Auto (ex CN,HK)`） | 低延迟/带宽优先（`Proxy Bulk` 不含 `Direct`、不豁免 QUIC；`Google FCM` 走国内 DoH） |
| `Apple Location` | 优先 `🇺🇸 United States`（`Chain Proxy` 时 `Chain Exit`） | CoreLocation 定位（`gs-loc*`/`cl*`/`iphone-ld*`）及 `gsp*`/`gspe*.ls.apple.com`（含 `-cn` 与 CDN CNAME），内置 `Direct` 与 `REJECT`（sing-box `1.14+` selector 不含 `REJECT`）；保留 `gspe1-ssl`（`/pep/gcc`）与 `configuration.ls.apple.com` 归 `Siri AI` |
| `Siri AI` | 优先 `🇺🇸 United States`（`Chain Proxy` 时 `Chain Exit`） | 缺美国回退 `Auto (ex CN,HK)` → `Proxy-Auto`；含全部地区组 |
| `Apple Services` | 优先 `🇺🇸 United States` | 含 Apple TV+ 及 `apple_ip` 兜底；可选 `Direct`，缺美国回退 `Auto (ex CN,HK)` → `Proxy-Auto` |
| `AI`、`Auth/STUN`、`Finance/KYC`、`Google` | 优先 `🇺🇸 United States`（`Chain Proxy` 时 `Chain Exit`） | 高敏/强地区风控组；缺美国回退 `Auto (ex CN,HK)` → `Proxy-Auto`（均不含 `Proxy` 与 `Direct`、不走国内 DoH；`Finance/KYC` 已并入 `PayPal` 并排除 `.cn`） |
| `TikTok`、`Meta` | 优先 `🇺🇸 United States` | 缺美国回退 `Auto (ex CN,HK)` → `Proxy-Auto`；不默认切落地，可手选 `Chain Exit` |
| `EHentai` | 优先 `🇺🇸 United States` | 高图片流量，缺美国回退 `Auto (ex CN,HK)` → `Proxy-Auto`；可选 `Direct`，不默认切落地 |
| `Crypto` | 优先 `🇯🇵 Japan` | 美/港/大陆均受限；缺日本回退 `🇸🇬 Singapore` → `🇹🇼 Taiwan` → `Auto (ex CN,HK)` → `Proxy-Auto`，不默认切落地 |
| `Microsoft`、`GitHub`、`YouTube`、`Telegram`、`Netflix`、`Spotify`、`Line`、`Game Services`、`PikPak`、`BT/PT`、`Patreon` | `Auto (ex CN,HK)`（回退 `Proxy-Auto`） | 避开大陆与香港；`Microsoft` 指定集合走国内 DoH（`microsoft_cn` 直连）；`BT/PT` 不默认切落地 |
| `X (Twitter)` | `Auto (ex CN,HK)` | 避开大陆与香港共享 IP 风控，回退 `Proxy-Auto`；不默认切落地，可手选 `Chain Exit` |
| `Proxy` | `Auto (ex CN,HK)` | 按名称排除大陆与香港节点，保留台湾节点；无测速候选时回退 `Proxy-Auto` |

`Direct Bulk` 与 `Proxy Bulk` 的 DNS 行为见 [DNS 分工](dns-whitelist.md#大流量组-dns)。

## 服务分组目录

| 类别 | 策略组 |
| --- | --- |
| 信息与开发 | `Google`、`AI`、`Auth/STUN`、`YouTube`、`GitHub`、`Microsoft`、`Google FCM` |
| 通讯与社交 | `Telegram`、`TikTok`、`X (Twitter)`、`Meta`、`Line` |
| 内容与工具 | `Netflix`、`Emby`、`PikPak`、`Spotify`、`BT/PT`、`Game Services`、`EHentai` |
| 交易与赞助 | `Crypto`、`Finance/KYC`、`Patreon` |
| Apple 与大流量 | `Apple Location`、`Siri AI`、`Apple Services`、`Direct Bulk`、`Proxy Bulk` |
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
| `Direct Domestic Services` | 控制国内前置直连、`geolocation-cn` 路由、`domestic_cn` 路由与对应 DNS policy；关闭时保留 `geolocation-cn` 的 DNS policy；不控制 Apple、`Direct Bulk`、`Proxy Bulk` 或 `dns_domestic_cdn` |
| `Apple Location` | 对应 `Apple Location` 策略组（默认优先美国，`Chain Proxy` 时默认 `Chain Exit`）；内置 `Direct` 与 `REJECT`（首项设为 `REJECT` 时 Mihomo/Concord/sing-box 对完整集合返回 `name_error`/`NXDOMAIN`，Stash 仅对 `apple_location_dns` 静态域名生效）；关闭时移除定位专用路由与免 Fake-IP |
| `Apple Intelligence` | 对应 `Siri AI` 策略组；关闭时移除 Siri 专用路由，通用 Apple 域名仍经 `Siri AI` 解析 |
| `Block Proxy QUIC` | 开启时拒绝代理 UDP/443，豁免生成期首项为 `Direct` 的 `Direct Bulk` 及开启国内直连时的精确 `domestic_cn` 差集（关闭国内直连时不再保留或豁免 `cn`）；关闭时出口不支持 UDP 仍同条件拒绝（不含 `AdBlock`） |
| `Chain Proxy` | `Chain Relay` 默认 `Proxy-Auto`（可选 `Auto (ex CN,HK)` 与全部地区组）；落地节点不进入地区组防成环；`Chain Exit` 紧随 `Proxy-Auto`、`Auto (ex CN,HK)` 并位于地区组之前（落地节点超过 1 个时在服务组、`Proxy`、`Final` 中紧随 `Chain Exit` 逐个列出，便于不同组分别指定落地）；`Apple Location`/`AI`/`Siri AI`/`Auth/STUN`/`Finance/KYC`/`Google` 默认切 `Chain Exit`（`TikTok`/`Meta`/`X (Twitter)` 保持普通默认，可经客户端手选或 `groupDefaults` 覆盖）；域名型落地节点经 `Chain Relay` 的加密 DoH 解析（sing-box 因 `outbound.domain_resolver` 仅接受单个 server tag 而使用所选主海外 DoH 且仍设 `detour: 'Chain Relay'`；Stash 覆写无 `proxy-server-nameserver-policy`） |
| 服务组开关 | 关闭组仅移除专用路由；必须代理的服务 IP（如 `openai_ip`/`telegram_ip`/`twitter_ip`/`google_ip`）继续走 `Proxy` |
| 节点处理 | 公告过滤、补旗、去重、VMess 缺失 `cipher` 补 `auto`、消解节点与组重名、修复 `dialer-proxy`；IPv4/IPv6 偏好同时开启时不生效 |
| 订阅隔离与控制面 | 只处理节点与受限 `hosts`；默认不启用外部控制 API、不下载 Web UI；默认不监听 `mixed-port`（避免硬编码 `7890`，需本地端口时经 sing-box CLI `--mixed-port` 或工作台显式指定，推荐避开 `7890`）；`bind-address: *`（暴露局域网由 `Allow LAN` 决定）；不安装根证书或改写外部业务/验证/遥测域 `hosts` |
| TUN / 嗅探 / 测速 | 默认 `mips` 栈；HTTP/TLS/QUIC 嗅探不解密 HTTPS；Cloudflare HTTPS 测速（`cp.cloudflare.com/generate_204`）期望 `204`，超时 `3000ms`，间隔 `300s`，容差 `80ms`（Concord 与 Stash `5.1+` 自动组使用原生 `smart`，可在源脚本 `smartPolicyPriority` 配置中性权重：`priority > 1` 优先、`0 < priority < 1` 降权，默认留空；构建器自动按 Concord `factor`、Stash `1 / factor` 换算） |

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
