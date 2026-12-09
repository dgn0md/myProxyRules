# 🧭 规则来源与优先级

`Script/mihomoScript.js` 是功能源。Mihomo 通过 HTTP provider 每 86400 秒直接更新规则；仓库不筛选、合并或重发布上游成员。原生校验快照仅用于本地/CI 验证。

## 来源

| 来源 | 主要用途 | 边界 |
| --- | --- | --- |
| [Bett Rules](https://github.com/appshubcc/bett-rules) | 服务、广告、STUN、国内/海外域名与 IP；13 组国内厂商及其 `@!cn` 子集。 | 国内厂商按 `AND NOT @!cn` 匹配；`BT/PT` 同时使用 `tracker` 与 `category-public-tracker`。 |
| [Sukka domestic_cdn](https://ruleset.skk.moe/Clash/non_ip/domestic_cdn.txt) | 国内 CDN 前置直连与 DNS。 | 保留来源许可；不扩大为通用 CDN 或整家云厂商。 |
| [Blackmatrix7 AppleProxy](https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/AppleProxy/AppleProxy.yaml) | Apple 产品域动态集合。 | 大流量与 Siri 规则在前；进程规则不生成 DNS policy。 |
| [Apple 企业网络清单](https://support.apple.com/en-us/101555) · [AppleFlow](https://github.com/Kianuni/AppleFlow) | 审查 Apple 传输与控制面边界。 | 自维护有限规则，不代理整个 Apple / Cloudflare / `17/8`。 |
| 项目 [Rules](../Rules/) | 大流量、服务补充和服务专属 CDN/CNAME 规则。 | 公共 CDN / 云根域不能作为服务专属代理规则。 |

## 🧩 自维护补充

| 规则 | 作用 |
| --- | --- |
| `apple_*` | 大流量、Siri、产品域及 CDN；详见 [Apple 路由](apple-routing.md)。 |
| `microsoft_bulk_direct` / `overseas_games_bulk_direct` / `pikpak_bulk_direct` | 限定下载数据面，优先于相应控制域组。 |
| `mcc_ip` | 用户逐批确认的公网 IPv4 /32，仅无域名 TCP/80；见 [MCC](mcc-ip.md)。 |
| `ai_custom` / `googlefcm_device` / `microsoft_365` | 服务专用补充，保留跨组优先级和 DNS 分工。 |
| `*_cdn_regex` | 服务自有 CDN/CNAME 补充；与公共云租户保持边界。 |
| `domestic_custom_domains` / `emby_custom` / `tiktok_custom` / `crypto_custom` | 现有动态集合以外的有限补充。 |

## 🔀 顺序与维护

Apple 大流量/Siri/产品域先于广告和通用 Apple 兜底；Microsoft、游戏、PikPak 大流量规则先于对应控制域和 `microsoft_cn`。服务规则先于 `dns_domestic_cdn`、国内厂商、`geolocation-cn`、`.cn` 和海外兜底。IP 顺序为 `apple_ip` → `private_ip` → `mcc_ip` → 服务 IP → `cn_ip`，均带 `no-resolve`。

每条代理出口规则后有同条件 UDP/443 拒绝回退；开启 `Block Proxy QUIC` 后还会拒绝代理 QUIC，并保留直连例外。DNS 规则见 [DNS 分工](dns-whitelist.md)。

新增例外前先核查上游与实际成员，说明边界和优先级并覆盖正反例；删除 provider 时还须检查 DNS 和内联依赖。具体要求见 [开发原则](development-principles.md)。

`cloudflare.epicgamescdn.com`、`gog-cdn-fastly-cp77.gog.com`、`download.cdp.bethesda.net` 的中国大陆 DNS、SNI 和 IP 连通性尚未由本项目实测；下载异常可将 `Games Bulk Direct` 切换为代理。参考 [v2fly 游戏下载列表](https://raw.githubusercontent.com/v2fly/domain-list-community/master/data/category-game-platforms-download)。
