# 规则来源与优先级

[文档首页](../README.md) / 规则来源与优先级

[`Script/mihomoScript.js`](../Script/mihomoScript.js) 是分流功能源。客户端通过 HTTP provider 约 86400 秒错峰直接更新上游规则；仓库不筛选、合并或重发布上游成员。原生验证使用的规则快照仅用于本地或 CI 检查。

## 上游与参考来源

| 来源                                                                                                                                   | 用途                                                                         | 使用边界                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [Bett Rules](https://github.com/appshubcc/bett-rules)                                                                                  | 服务、广告、STUN、国内/海外域名与 IP，以及 `cn` 和 `category-cn-expat` 集合。 | `domestic_cn` 按 `cn AND NOT category-cn-expat AND NOT geolocation-!cn` 匹配（与 `geolocation-cn` 互补）；`Game Services`、`BT/PT` 与 `PayPal` 对其上游域名集排除 `.cn`（`NOT DOMAIN-SUFFIX,cn`）以防误拦国内站与高校域名；`BT/PT` 同时使用 `tracker` 与 `category-public-tracker`；Mihomo 用 `meta` 分支 `.mrs`，sing-box 用 `sing` 分支 `.srs`。 |
| [Sukka domestic_cdn](https://ruleset.skk.moe/Clash/non_ip/domestic_cdn.txt)                                                            | 国内 CDN 前置直连与 DNS。                                                    | 保留来源许可；不扩大为通用 CDN 或整家云厂商；sing-box 使用同源 `sing-box/non_ip/domestic_cdn.json`。                                             |
| [Apple 企业网络清单](https://support.apple.com/en-us/101555) · [AppleFlow](https://github.com/Kianuni/AppleFlow)                       | 审查 Apple 传输与控制面的参考。                                              | 项目维护有限范围，不以整个 Apple、Cloudflare 或 `17/8` 替代精细分流；四端统一采用 `apple_proxy_custom`、`apple_tv`、`apple_media_regex` 与 `apple`/`apple_cdn_regex`（不再引入含 `digicert.com` 的第三方 `AppleProxy.yaml`）。 |

## 自维护规则

项目补充规则位于 [`Rules/`](../Rules/)，与动态上游集合共同使用。

| 规则                                                                        | 用途                                                                           |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `apple_*`                                                                   | Apple 大流量、Siri、产品域及 CDN；详见 [Apple 路由](apple-routing.md)。        |
| `direct_bulk`                                                               | 统一大流量直连数据面（原 Apple / Microsoft / 海外游戏 / PikPak 合并），排在 `Siri AI` 与 `AdBlock` 之前，默认首项为 `Direct`。 |
| `proxy_bulk_cdn`                                                            | 必须走代理的海外非控制面大流量媒体/下载 CDN（X `video`/`pbs.twimg.com`、Meta 媒体、TikTok 视频/直播、GitHub 下载、Google GCS 存储与 `gvt1`），优先于相应服务组，走海外 DoH（排除 `static.cdninstagram.com` 与含遥测探测的 `gvt2.com`）。 |
| `mcc_ip`                                                                    | 用户逐批确认的公网 IPv4 /32，仅匹配无域名 TCP/80；详见 [MCC 向导](mcc-ip.md)。 |
| `ai_custom`、`googlefcm_device`、`microsoft_365` | 服务专用补充，保留跨组优先级与 DNS 分工（`ai_custom` 另含 AI 登录鉴权/人机验证 `auth0.com`、`workos.com`、`challenges.cloudflare.com` 与 `hcaptcha.com`，以保持与 AI 主域名同出口；不纳入整个 `cloudflare.com`）。 |
| `*_cdn_regex`                                                               | 服务自有 CDN / CNAME 补充；不将公共 CDN 或公共云根域作为服务专属代理规则。     |
| `domestic_custom_domains`、`domestic_media_custom`、`emby_custom`、`tiktok_custom`、`crypto_custom` | 现有动态集合以外的有限补充。 |

## 路由顺序

匹配按配置中的顺序进行，前面的规则会遮蔽后面的规则。以下是默认配置中的主要层次；具体规则及开关组合以生成配置为准。

1. DNS 接管与安全规则；`Direct Bulk`、Siri 和 Apple 精确产品规则。
2. 广告与私网；代理大流量（`Proxy Bulk`）及前置直连。
3. 明确的服务组规则，随后是通用 Apple 兜底。
4. `dns_domestic_cdn`、`geolocation-cn` 与 `domestic_cn`（已排除 `category-cn-expat` 和 `geolocation-!cn`，且包含 `.cn`）。
5. `category-stun`、`geolocation-!cn`，最后进入 IP 与默认兜底。

IP 规则顺序为 `apple_ip` → `private_ip` → `mcc_ip` → 服务 IP → `cn_ip`，均带 `no-resolve`。代理路由后有同条件的 UDP/443 拒绝回退；开启 `Block Proxy QUIC` 时还会拒绝代理 QUIC，并保留直连例外和生成时首项为 `Direct` 的大流量组（Concord 脚本与 Stash 覆写直接在顶层 `rules` 中展开该 `AND` 逻辑规则）。客户端后续切换组内选择不会动态更新该豁免集合。DNS 的匹配顺序见 [DNS 分工](dns-whitelist.md#dns-policy-匹配顺序)。

## 维护规则时

新增或精简例外前，先核查最新上游集合及实际成员，说明范围、优先级和排除边界，并覆盖正反例：

- **区分纯冗余与有意例外**：同目标组已被上游后缀完全覆盖且无额外优先级作用的条目可精简；承担跨组提权（如 `ai_custom`、`googlefcm_device`、`github_cdn_regex`、`tiktok_custom`）、先于 `AdBlock` 保护及 sing-box 产品域承接（`apple_proxy_custom`）、免 Fake-IP 边界（`apple_siri_*`）或大流量关闭后的代理兜底（`overseas_games_cdn_regex`）的条目须保留。
- **保持内部干净与双端兼容**：规则文件不得含内部重复或被同文件 `DOMAIN-SUFFIX` 遮蔽的条目；所有 `DOMAIN-REGEX` 须同时兼容 Mihomo Go RE2（无 lookaround/反向引用）与 sing-box `.srs` 编译，伴生 `*_cdn_regex` 须以 `(^|\.)` 或 `^` 紧锚定服务自有域。
- **删除 provider 时**：同步检查 `rules`、`fake-ip-filter`、`nameserver-policy`、sing-box 模板和内联依赖；具体要求见[开发原则](development-principles.md)。

`cloudflare.epicgamescdn.com`、`gog-cdn-fastly-cp77.gog.com`、`download.cdp.bethesda.net` 和 `content.cdp.bethesda.net` 的中国大陆 DNS、SNI 与 IP 连通性尚未由本项目实测。下载异常时可以将 `Games Bulk` 切换为代理。参考 [v2fly 游戏下载列表](https://raw.githubusercontent.com/v2fly/domain-list-community/master/data/category-game-platforms-download)。
