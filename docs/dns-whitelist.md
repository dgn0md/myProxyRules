# 🌐 DNS 分工与白名单

本页与 [开发原则](development-principles.md) 共同约束 Mihomo 的解析边界。DNS policy 与路由须分别验证。

## 解析器分工

| 查询 | 默认解析方式 |
| --- | --- |
| 启动加密 DNS 端点 | 阿里/腾讯 IP DoH，仅用于引导解析。 |
| 代理节点域名 | 阿里/腾讯 DoH `#DIRECT`，避免启动时依赖代理。 |
| 显式直连、国内集合、默认直连的大流量组、`Microsoft` / `FCM` 指定集合 | 阿里/腾讯 DoH；大流量组改变首项时随目标组变化。 |
| 代理服务组 | Cloudflare / Google HTTPS DoH，经对应策略组。 |
| 非下载/上传传输类 Apple 域名 | 经 Siri 组；无合格候选时返回 `name_error`。 |
| 其他查询 | Cloudflare / Google HTTPS DoH，经 `Auto (ex CN&HK)`；该组关闭时经 `Proxy`。 |
| 私网 / 拦截 | 严格模式下 `private` 返回 `rcode://success`；广告、HTTPDNS 与浏览器 DoH 探测域按配置返回 `name_error`。 |

## 匹配顺序

| 顺序 | 主要规则 |
| --- | --- |
| 1 | 私网与 `use-application-dns.net`。 |
| 2 | Apple 大流量 → Siri → Apple 精确产品域 / Apple TV / Apple proxy → 广告 / HTTPDNS。 |
| 3 | Microsoft、游戏、PikPak 大流量 → 前置直连与服务组 → 通用 Apple 兜底。 |
| 4 | `dns_domestic_cdn` → 13 组国内厂商 `AND NOT @!cn` → `geolocation-cn` → `.cn`。 |
| 5 | `category-stun` → `geolocation-!cn` → 默认解析器。 |

`Direct Domestic Services` 控制国内厂商和 `.cn`，不控制常驻 `dns_domestic_cdn` / `geolocation-cn`，也不控制四个大流量组。海外子集只反映上游标注，不能证明剩余域名全部位于大陆。

## 🔒 维护边界

- 不配置通用 `direct-nameserver`；仅因 IP 兜底直连的域名不自动切换国内 DNS，国外解析失败不静默回退国内 DNS。
- 严格模式拒绝生成配置中的明文 DNS、`system` / `dhcp` 和跳过证书校验；不继承机场 DNS 设置。
- 清理 provider 时同时检查 `rules`、`fake-ip-filter`、`nameserver-policy` 和内联依赖。
- 接管 TCP/UDP 53、拒绝 853 DoT/DoQ 并处理浏览器 DoH 探测；这不证明所有设备流量已接管或“零 DNS 泄漏”。DoH 提供商仍可看到查询域名。

详见 [Apple 路由](apple-routing.md) · [规则来源](rule-sources.md) · [验证说明](validation.md)。
