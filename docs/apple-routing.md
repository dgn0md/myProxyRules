# Apple 路由范围与边界

精确规则由 `Script/mihomoScript.js` 生成。规则只控制网络路由与 DNS 出口，不解密 HTTPS，也不改变 Apple 账号、设备资格或服务端策略。本文描述 Mihomo/Stash 输出；其他客户端差异见 [多客户端兼容性](client-compatibility.md)。

## 1. 策略组与开关

| 策略组 / 开关 | 覆盖范围 | 默认出口 | DNS 出口 |
| --- | --- | --- | --- |
| `Siri Ai/Apple Intelligence`（`Apple智能分流`） | Apple Intelligence、Siri、PCC、`apple-native-relay.apple.com`、`api-siri-prod.apple.com`、`gdmf.apple.com`、`gdmf-ados.apple.com`、`mesu.apple.com`、`mesu-cdn.apple.com.akadns.net`、`mesu-cdn.origin-apple.com.akadns.net`、`mesu.g.aaplimg.com`、`swallow.apple.com`、`swallow-apple-com.v.aaplimg.com`、`gateway.icloud.com`、`setup.icloud.com`、`gateway.fe.apple-dns.net`、`gateway.fe2.apple-dns.net`、`tis.gateway.icloud.com`、`bag.itunes.apple.com`、`bag-cdn.itunes-apple.com.akadns.net`、`bag.itunes.g.aaplimg.com`、`configuration.ls.apple.com`、`configuration.apple.com`、`configuration.apple.com.akadns.net`、`gs-loc.apple.com`、国际 `icloud-content.com`、`cp4.cloudflare.com`，以及内联规则集 `apple_siri_regex`（含 `siri`/`guzzoni`/`smoot` 关键字、`mask*.icloud.com` / `mask*.apple-dns.net`（含 Akamai CDN 后缀）、`apple-relay.*`（含 `apple-dns.net` / `mask.apple-dns.net`）、排除 `cn` 段的 `ssl.ls.apple.com`（含 Akamai 与 `aaplimg.com` CDN 伴生后缀）与 `ls-apple.com.akadns.net`，以及排除 `cn`/`china` 段的 `mesu`/`bag`/`configuration`/`gdmf`/`swallow`/`sequoia`/`dejavu`/`gs-loc` 对应 Akamai / `aaplimg.com` CDN 伴生域名与 `((tis.)gateway|setup).icloud.com`、`gateway.fe[0-9]*.apple-dns.net`、`api-siri-prod.apple.com` 对应 Akamai CDN 伴生域名）。 | 默认 `美国`（仅含允许地区，排除港澳陆及受限地区）；无合格候选时 `REJECT`。 | 跟随本组当前选择；无合格候选时 `rcode://name_error`。 |
| `AppleProxy`（兼容旧别名 `Apple Product地区`） | Blackmatrix7 `AppleProxy.yaml` 动态集合、`apple-tvplus` MRS、News/Fitness/Sports/Books 产品入口、`apple_ip`（`no-resolve`）、`apple-dns.com` / `apple-dns.net`，以及 `apple_proxy_domains` / `apple_proxy_regex` 覆盖的非 CN `sf-api-token-service`/`fpinit`/`amd-infra`/`silverbullet-external`/`init`/`client-api`/`entitlements-edge`/`inappcheck`/`mzstorekit`/`bookkeeper`/`search`/`se-edge.itunes.apple.com`、`apps.mzstatic.com`、`xp.apple.com`、`ocsp2.apple.com`、`experiments.apple.com`、`cl1`~`cl5.apple.com`（`cl[0-9]+`）、`iphone-ld.apple.com`、`init.gc.apple.com`、`ontology.health.apple.com`、`amp-api*.(media|music|podcasts|apps).apple.com`、`amp-api*.itunes-apple.com.akadns.net`、`is[0-9]+(-ssl)?.mzstatic.com`、`(p[0-9]+-)?acsegateway.icloud.com` 与对应 Akamai（含 `globalredir.akadns.net`）/`aaplimg.com` CDN CNAME 伴生域名。Siri 精确规则优先。 | 初始 `美国`，可切其他候选或 `直连`。 | 跟随 Siri 组。 |
| `Other Apple Service`（`Apple其他服务`） | 通用 `apple` MRS 集合与 `apple_cdn_regex`（`apple.com`/`icloud.com`/`mzstatic.com`/`cdn-apple.com` 的 Akamai CDN CNAME 伴生域名，含 `globalredir.akadns.net`；Siri 与 AppleProxy 精确/正则优先）。 | 默认 `直连`（由 `Apple其他默认直连` 控制）。 | 跟随 Siri 组。 |
| `apple_cn_regex` / `apple_cn` | 前置 `apple_cn_regex` 匹配含 `cn`/`cnN` 段的 Apple 主机（含 `mzstatic.com`、`apple-mapkit.com`、`apple-cloudkit.com`、`itunes-apple.com.akadns.net` 与 Akamai `globalredir.akadns.net` 后缀）和中国区 iCloud 的 `apzones.com` 后缀，受 `国内服务优先直连` 控制。大陆专用集合另使用固定版本 SukkaW `apple_cn.conf`。[Apple 企业网络清单](https://support.apple.com/en-us/101555) | `直连` | 跟随 Siri 组。 |
| `Apple下载直连`（默认开启） | `updates.cdn-apple.com`、`updates-http.cdn-apple.com`、`assets.cdn-apple.com`、`ml.cdn-apple.com`、`publicassets.cdn-apple.com` 及其 Akamai CDN CNAME（`apple_download_direct_cdn_regex`）。 | `直连`（关闭后交由常规 Apple 规则） | 跟随 Siri 组。 |
| `Apple媒体代理`（默认关闭） | 内联正则 `apple_media_regex`（`buy`/`p*-buy`/`play`/`se*` 等 `itunes.apple.com` 媒体购买接口）。 | 开启后进入 `AppleProxy` | 跟随 Siri 组。 |

Apple 域名规则集使用 Cloudflare 与 Google 的 HTTPS/TCP DoH，请求经 `Siri Ai/Apple Intelligence` 当前所选出口。关闭 `Apple智能分流` 时，仍启用 Apple 域名规则集的配置会保留该组供 DNS 使用。

`gateway.icloud.com`、`setup.icloud.com` 与 CNAME 目标 `gateway.fe.apple-dns.net`、`gateway.fe2.apple-dns.net` 均归入 Siri 组，并由 `apple_siri_domains` 精确匹配、免 Fake-IP，其 Apple 域名 DNS policy 使用 Siri DoH。Mihomo 和 Stash 的 `apple_siri_regex` 还覆盖 `((tis.)gateway|setup).icloud.com` 的 `edgesuite.net`、`edgekey.net`、`akamaized.net`、`akadns.net` CNAME 后缀，以及 `gateway.fe[0-9]*.apple-dns.net` 及其上述四种 CDN CNAME 后缀，因此 `gateway.icloud.com`、`setup.icloud.com` 与 `gateway.fe2.apple-dns.net` 的 Akamai CDN 别名同样走 Siri；其余未命中 Siri 或国内 Apple 规则的 `apple-dns.net` 主机沿用 `AppleProxy` 动态集合。 [gateway.icloud.com 的 DNS 查询记录](https://bash.ws/dig/gateway.icloud.com?history=185898)

`api-siri-prod.apple.com` 与其 `edgesuite.net`、`edgekey.net`、`akamaized.net`、`akadns.net` CNAME 主机显式纳入 `apple_siri_domains`，保证省略了未验证 `apple_siri_regex` 的 Surge、Shadowrocket 和 Quantumult X 配置仍将这些配置的端点形式路由到 Siri 组；Mihomo / Stash 的 `apple_siri_regex` 同时覆盖该主机及上述 CNAME 后缀。

## 2. 规则与 DNS 优先级

| 顺序 | 路由规则 | DNS / Fake-IP 说明 |
| --- | --- | --- |
| 1 | `DST-PORT,53,内置DNS`、`DST-PORT,853,REJECT` | 接管 TUN DNS 53，拦截外部 DoT/DoQ。 |
| 2 | `拦截代理QUIC`（默认开启） | 在规则模式下拒绝代理目标的 UDP/443，覆盖 Siri 与 `Other Apple Service`。`cn`、`cn_ip` 和显式直连规则适用豁免。DNS 查询按各自策略解析。 |
| 3 | `apple_cn_regex`（大陆 Apple 段直连） | 优先于 `apple_siri_regex`，DNS 跟随 Siri 组。 |
| 4 | `apple_siri_domains` + `apple_icloud_content` + `apple_siri_regex` | `apple_siri_domains` 与 `apple_siri_regex` 进入 `fake-ip-filter`（`apple_icloud_content` 保持 Fake-IP）；DNS 跟随 Siri 组。 |
| 5 | `AppleProxy` 精确入口（`apple_proxy_domains`）+ `apple_proxy_regex` + `apple_tv` + 可选 `apple_media_regex` | 全部进入 `fake-ip-filter`（`apple_media_regex` 随 `Apple媒体代理` 启用）；DNS 跟随 Siri 组。 |
| 6 | `Apple下载直连`（5 个 CDN 域名）→ `apple_proxy` 动态集合 | 保护 5 个下载 CDN 不被宽泛 `apple_proxy` 抢占；`apple_proxy` 进入 `fake-ip-filter`（`apple_ip` 不进入），DNS 跟随 Siri 组。 |
| 7 | `AdBlock`（`category-ads-all`、`httpdns`）→ `apple_cn` → `rule-set:apple`（`Other Apple Service`） | Apple 精确规则先于广告与普通 Apple CN 规则。 |
| 8 | IP 规则段：`apple_ip` → `private_ip` → 其他服务 IP → `cn_ip`（均带 `no-resolve`） | 防止 `apple_ip` 被通用 `cn_ip` 先匹配；IP 集合无域名 DNS policy。 |

Mihomo / Stash 在每条代理出口规则后加入同匹配条件的 UDP/443 `REJECT` 回退。关闭 `拦截代理QUIC` 且出口支持 UDP 时连接仍按原规则代理；不支持时请求不会继续命中低优先级直连规则。显式直连目标照常处理。此回退覆盖 Siri、AppleProxy、其他 Apple 服务及其他代理组；`拦截代理QUIC` 开关默认开启，在分流前拒绝代理 UDP/443。

## 3. 已知边界与维护红线

| 边界项 | 说明 |
| --- | --- |
| **共享端点复用** | `icloud-content.com`、`gateway.icloud.com`、`setup.icloud.com`、`ssl.ls.apple.com`、`ls-apple.com.akadns.net` 与配置/定位主机可能被照片、备份、地图、eSIM、Watch 等复用，网络层无法按 HTTPS 路径拆分应用。 |
| **不扩大整域/整网段** | 禁止以整个 `apple.com`、`cloudflare.com`、`icloud.com`、`apple_cdn` 或 `17/8` 代替精细分流或国内 DNS 例外。 |
| **无合格 Siri 候选回退** | `Siri Ai/Apple Intelligence` 无允许地区候选时，Apple CN 及下载直连规则回退阿里/腾讯 DoH。`Apple其他默认直连` 开启时，`Other Apple Service` 的域名规则集也适用该回退。其余 Apple 域名规则集返回 `rcode://name_error`。 |
| **受限地区排除** | `AI`、`Google`、`TikTok`、`Meta` 与 Siri 组均按完整地区名排除香港、澳门、大陆、俄罗斯、白俄罗斯、古巴、伊朗、朝鲜及受制裁地区，保留台湾。 |
| **客户端运行前提** | 部分 Apple 后台服务依赖 TUN / Network Extension 接管。`拦截代理QUIC` 在规则模式下生效。Apple 的 PCC 中继支持从 HTTP/3 回退到 HTTP/2。 [Apple 的中继协议说明](https://security.apple.com/documentation/private-cloud-compute/requestflow#Network-transport) |

## 4. 参考来源

- **Apple 企业网络清单**（`support.apple.com/en-us/101555`）：PCC、Apple Intelligence、Siri、Relay 与资源端点边界。
- **AppleFlow**：PCC / Siri 公开规则参考。
- **Blackmatrix7 `AppleProxy.yaml` / Bett `apple-tvplus` / SukkaW 固定版本 `apple_cn.conf`**：动态集合与大陆 Apple 固定集合。
