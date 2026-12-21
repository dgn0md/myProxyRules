# DNS 分工与白名单

[文档首页](../README.md) / DNS 分工与白名单

Mihomo 的路由规则决定连接走向，`nameserver-policy` 决定匹配域名使用的解析器。sing-box（1.14+）模板开启 `cache_capacity: 1024` 与 `optimistic`（`10m`）乐观缓存，并与 Mihomo 一样对全量非豁免域名采用统一 Fake-IP：仅 `private`、`apple_siri_*`、`fakeip_filter` 与 `TXT`/`SRV` 等非 `A`/`AAAA` 查询直接命中对应加密 DoH 或 `predefined` 应答（国内默认同时启用阿里 + 腾讯 DoH，海外默认同时启用不发送 ECS 的 Cloudflare + Quad9 DoH，均通过 `evaluate` / `race` / `respond` 并行竞速）；其余国内、大流量直连与代理域名的 `A`/`AAAA` 均先经 `dns_fakeip` 返回 Fake-IP（`HTTPS` Type 65 / `SVCB` Type 64 在本地短路返回空 `NOERROR`），进入 TUN 后还原为原始域名再由 `Direct`（经 `dns_cn` 内部解析）或目标代理出口远端解析，避免无公网 IPv6 的 macOS / Windows 设备在 TUN 中触发 IPv6 Happy Eyeballs 假握手黑洞，同时让 `Direct` 下 5 种 IP 策略出口真正生效；详见 [sing-box 指南](sing-box.md)。两者需要分别检查；相同域名的解析结果与实际连接出口也可能受 Fake-IP 和客户端环境影响。

## 解析器分工

| 查询范围                                       | 默认解析方式                                                                                                                                                                                          |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 加密 DNS 端点的启动解析                        | 阿里/腾讯 IP DoH，用于引导域名形式的加密 DNS 端点。                                                                                                                                                   |
| 代理节点域名                                   | 阿里/腾讯 DoH，使用 `#DIRECT`，避免节点引导依赖代理。                                                                                                                                                 |
| 链式落地节点域名（Mihomo，`Chain Proxy` 开启） | Cloudflare/Quad9 DoH，使用 `#Chain Relay`，经 `proxy-server-nameserver-policy` 跟随 `Chain Relay` 所选地区；IP 形式的节点服务器不生成条目。sing-box 版不变。                                         |
| 显式直连、国内集合、默认直连的大流量组         | 阿里/腾讯 DoH。                                                                                                                                                                                       |
| `Microsoft` / `Google FCM` 指定集合            | 阿里/腾讯 DoH；代理时 Fake-IP 可由远端继续解析（`Game Services` 已置于 `Microsoft` 之前，避免游戏域与 Steam Azure Blob 误走国内 DoH）。                                                                                                  |
| 其他代理服务组                                 | Cloudflare / Quad9 HTTPS DoH，经对应策略组。                                                                                                                                                         |
| 非下载、上传传输类 Apple 域名                  | 经 Siri 组；没有合格候选时返回 `name_error`。                                                                                                                                                         |
| 其他查询                                       | Cloudflare / Quad9 HTTPS DoH，经 `Auto (ex CN,HK)`；该组关闭时经 `Proxy`。                                                                                                                           |
| 私网 / 拦截集合                                | 私网返回 `rcode://success`；广告、HTTPDNS 和浏览器 DoH 探测域按配置返回 `name_error`。                                                                                                                |

sing-box 按服务路由的先后次序处理重叠集合。例如 Microsoft Bulk 在 Microsoft 国内集合之前选择解析方式，Apple 精确产品域在广告集合之前选择解析方式。受限组缺少合格节点时，匹配该组的地址查询返回 NXDOMAIN。

Stash `.stoverride` 覆写直接叠加在已有订阅上使用 `dns: #!replace` 隔离原配置：由于 Stash 不支持 Mihomo `#GroupName` 语法，覆写默认启用 `follow-rule: true`，并在 `rules` 顶部前置国内 DoH 域名/启动 IP 直连规则与海外 DoH 域名及 IPv4 路由规则（`proxy-server-nameserver` 仍保持独立直连阿里/腾讯 DoH）；`nameserver-policy` 与 `fake-ip-filter` 仅引用 `behavior: domain` 规则集（仓库自维护 `Rules/*.list` 中的静态域名条目会自动内联抽取为 `*_dns` domain 集，纯正则集与外部 `classical` 集不进入 Stash DNS/Fake-IP 策略），同时按顺序将 `category-cn-expat` 与 `geolocation-!cn` 排在 `cn` 之前以等价表达 `domestic_cn` 差集。

### 大流量组的 DNS

生成配置时，统一大流量直连组 `Direct Bulk`（`direct_bulk`）的 DNS policy 根据组的首项确定。默认首项为 `Direct`，因此使用阿里/腾讯 DoH；如果生成时首项不是 `Direct`，则使用目标组的解析路径。

统一的代理大流量组 `Proxy Bulk`（`proxy_bulk_cdn`）不提供 `Direct`，默认首项为 `Proxy-Auto`（未开启 `Chain Proxy` 时回退 `Proxy`），固定使用 Cloudflare / Quad9 HTTPS DoH 并经 `#Proxy Bulk` 出口解析，且不会被 `Block Proxy QUIC` 豁免。

在客户端将组内选择从 `Direct` 切换为代理后，sing-box 在 Fake-IP 下会将连接还原为原始域名并交由目标代理出口远端解析；但 `fakeip_filter` 与非 `A`/`AAAA` 查询仍按生成时的 DNS policy 执行，不会动态重写已有 DNS 规则。排查解析问题时，应同时检查当前配置中的 `nameserver-policy` / `dns.rules`、客户端选择和 Fake-IP 行为。

## DNS policy 匹配顺序

下表概括主要集合的优先级，实际规则以生成配置为准。路由顺序另见[规则来源与优先级](rule-sources.md#路由顺序)。

| 顺序 | 主要范围                                                                                                          |
| ---- | ----------------------------------------------------------------------------------------------------------------- |
| 1    | 私网与 `use-application-dns.net`。                                                                                |
| 2    | `Direct Bulk` → Siri → Apple 精确产品域、Apple TV 和 Apple proxy → 广告 / HTTPDNS。                                |
| 3    | `Proxy Bulk` → 前置直连与服务组 → 通用 Apple 兜底。                                                               |
| 4    | `dns_domestic_cdn` → `geolocation-cn` → `domestic_cn`（`cn AND NOT category-cn-expat AND NOT geolocation-!cn`）。 |
| 5    | `category-stun` → `geolocation-!cn` → 默认解析器。                                                                |

`Direct Domestic Services` 控制 `geolocation-cn` 路由以及 `domestic_cn` 路由和对应 DNS policy；关闭时 `geolocation-cn` 的 DNS policy 仍保留。`dns_domestic_cdn`、`Direct Bulk` 和 `Proxy Bulk` 不受该开关控制。上游排除集只反映已标注的成员，不证明剩余域名全部位于大陆。

## 安全与维护边界

- 不配置通用 `direct-nameserver`：仅因 IP 兜底直连的查询不会自动切换为国内 DNS，国外解析失败也不会静默回退国内 DNS。
- 国外加密 DNS 默认采用不发送 EDNS Client Subnet (ECS) 的 DoH 并保留双 DoH 冗余/竞速（`cloudflare-dns.com` + `dns.quad9.net`，不使用会转发 ECS 的 `dns.google` 或 `dns11.quad9.net`），以避免向权威 DNS 与 CDN 暴露代理出口网段；若代理流量经 Fake-IP 由远端节点解析，仍需留意节点服务端自身上游 DNS 是否发送 ECS。
- 严格检查针对脚本生成的 DNS：拒绝明文 DNS、`system` / `dhcp` 和跳过证书校验；不继承机场 DNS 设置。
- 接管 TCP/UDP 53，拒绝 853 DoT/DoQ，并处理浏览器 DoH 探测。实际效果仍取决于系统流量是否被接管；DoH 提供商可以看到查询域名。
- 调整或删除 provider 时，同时检查 `rules`、`fake-ip-filter`、`nameserver-policy` 和内联依赖，并分别验证路由与 DNS。

参见 [Apple 路由](apple-routing.md)与[开发与验证](validation.md)。
