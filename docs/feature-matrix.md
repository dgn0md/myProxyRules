# 功能与默认值

`Script/mihomoScript.js` 是唯一功能源；静态 YAML 从该脚本生成。规则细节见 [规则来源](rule-sources.md)。

## 🎛️ 默认策略

| 功能 | 默认值 | 说明 |
| --- | --- | --- |
| `Apple Bulk Direct` | `Direct` | Apple 系统、媒体及限定 iCloud 数据面；[边界](apple-routing.md)。 |
| `Microsoft Bulk Direct` | `Direct` | Windows、Office、Store 下载及经确认的 MCC 地址。 |
| `Games Bulk Direct` | `Direct` | 已列入规则的海外游戏下载 CDN；商店、社区与任天堂下载不在此组。 |
| `PikPak Bulk Direct` | `Direct` | 匹配限定的 `dl-*` 下载域；控制域仍走 `PikPak`。 |
| Siri / `AppleProxy` | `🇺🇸 United States` | Siri 无合格候选时拒绝；`AppleProxy` 可切换 `Direct`。 |
| `Google` / `AI` / `TikTok` / `Meta` | `🇺🇸 United States` | 受限地区组有筛选；选择缓存可能优先。 |
| `Proxy` | `Auto (ex CN&HK)` | 按名称排除大陆和香港，保留台湾；不是出口归属地检测。 |
| `Microsoft` / `FCM` | `Proxy` | `microsoft_cn` 前置直连，FCM 配套域按专用规则解析。 |

四个大流量组均可独立切换；组首项为 `Direct` 时使用国内 DoH。规则仅覆盖指定数据面，实际可用性依赖网络。

## 🌍 服务分组

| 类别 | 策略组 |
| --- | --- |
| 信息与开发 | `Google`、`AI`、`YouTube`、`GitHub`、`Microsoft`、`FCM` |
| 通讯与社交 | `Telegram`、`TikTok`、`Twitter`、`Meta`、`Line` |
| 内容与工具 | `Netflix`、`Emby`、`PikPak`、`Spotify`、`BT/PT`、`Games`、`EHentai` |
| 交易与赞助 | `Crypto`、`PayPal`、`Patreon` |
| 广告 | `AdBlock`：广告与 HTTPDNS 集合。 |

## 🧩 功能开关

| 默认开启 | 默认关闭 |
| --- | --- |
| 服务组、`Strict DNS Check`、`Direct Domestic Services` | `Block Proxy QUIC`、`Allow LAN`、`Chain Proxy` |
| `TUN`、`Domain Sniffing`、`IPv6`、`Block PCDN` | `Filter Low Rate`、`Filter High Rate` |
| `Region Auto Groups`、`Rate Node Groups`、`Residential Node Group`、`Filter Info Nodes` | `Hide Manual Region Groups`、`All Nodes in Service Groups`、`Prefer IPv4 Nodes`、`Prefer IPv6 Nodes` |

13 组国内厂商的 `AND NOT @!cn` 和 `.cn` 路由受 `Direct Domestic Services` 控制，独立于 Apple 和常驻 `dns_domestic_cdn`。`Block Proxy QUIC` 关闭时，不支持 UDP 的代理出口仍按相同条件拒绝 UDP/443，避免落入后续直连规则。

| 其他特性 | 行为 |
| --- | --- |
| 节点处理 | 过滤公告、补旗、去重和修复 `dialer-proxy`；按地区、倍率与家宽分类。 |
| 订阅隔离 | 覆写/展开仅处理节点；机场 DNS、规则、策略组与控制面不继承；符合条件的 hosts 可用于改写节点 `server`。 |
| 控制面 | 默认关闭外部控制 API，不自动下载 Web UI。 |
| TUN / 嗅探 | 默认 `mips` 栈；HTTP/TLS/QUIC 纯 IP 嗅探可改写目标，不解密 HTTPS。 |
| 测速 | Apple HTTPS 测速地址，期望 `200`，间隔 600 秒，容差 50 毫秒。 |
| 节点 IP 偏好 | IPv4 与 IPv6 偏好同时开启时均不应用；自定义/直连节点不受影响。 |

## 配置模式

| 模式 | 输入 | 关键边界 |
| --- | --- | --- |
| 脚本覆写 | 含 `proxies` 的订阅 + `mihomoScript.js` | 需要客户端支持 `main(config)`；完整处理节点和符合条件的 hosts。 |
| 静态 YAML | 配置中的 `proxy-providers.Subscription.url` | 内核直接拉取订阅；看不到构建期远端节点或机场 hosts。`x-myProxyRules` 仅供构建器读取，修改后需重建。 |
| 本地展开 | 本地选项 YAML + `--subscription` | 完整处理实际节点和 hosts；订阅变化后需重建，输出须放 `.local/` 或显式指定的仓库外临时目录。 |

```sh
./tools/nodew tools/build.js --settings Config/mihomoConfig.yaml --subscription .local/subscription.yaml --output .local/expanded.yaml
```

展开文件包含真实节点，应留在本机；不要提交或分享。旧键 `x-myClashRules` 需迁移为 `x-myProxyRules`。
