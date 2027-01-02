# 规则来源与优先级

[文档首页](../README.md) / 规则来源与优先级

[`Script/mihomoScript.js`](../Script/mihomoScript.js) 是分流功能源。客户端每 `86400s` 错峰通过 HTTP provider 更新上游规则；仓库不筛选、合并或重发布上游成员。

## 默认流量匹配优先级

```mermaid
flowchart TD
  S1["1. DNS 53 接管 / 853 拦截 / DoH 探测"] --> S2["2. Direct Bulk (纯数据面直连)"]
  S2 --> S3["3. Apple Location / Siri AI / Apple 精确产品域"]
  S3 --> S4["4. AdBlock / private (私网直连)"]
  S4 --> S5["5. Proxy Bulk (代理媒体与下载 CDN)"]
  S5 --> S6["6. 前置直连 / Wi-Fi Calling / 明确服务组"]
  S6 --> S7["7. Apple 通用兜底 (apple / apple_cdn_regex)"]
  S7 --> S8["8. dns_domestic_cdn / geolocation-cn / domestic_cn"]
  S8 --> S9["9. category-stun (Auth/STUN) / geolocation-!cn"]
  S9 --> S10["10. IP 兜底: apple_ip → private_ip → mcc_ip → 服务 IP → cn_ip"]
  S10 --> S11["11. Final 默认出口"]
```

- 代理路由后均附带同条件 UDP/443 拒绝回退（不含 `AdBlock`）；开启 `Block Proxy QUIC` 时拒绝代理 QUIC 并豁免直连、生成期首项为 `Direct` 的 `Direct Bulk` 及开启国内直连时的精确 `domestic_cn` 差集。
- `Game Services`、`BT/PT`、`Finance/KYC` 在 Mihomo/Concord 通过内联 `*_noncn` 差集（`AND NOT DOMAIN-SUFFIX,cn`）同步约束路由与 DNS；Stash 顶层展开为 `AND` 规则，其 `nameserver-policy` 受限于仅接受 `behavior: domain` 集。
- DNS 匹配顺序见 [DNS 分工](dns-whitelist.md#dns-policy-匹配顺序)。

## 上游与参考来源

| 来源 | 用途 | 使用边界 |
| --- | --- | --- |
| [Bett Rules](https://github.com/appshubcc/bett-rules) | 服务、广告、STUN、国内/海外域名与 IP、`cn` 与 `category-cn-expat` | `domestic_cn` = `cn AND NOT category-cn-expat AND NOT geolocation-!cn`；`Game Services`/`BT/PT`/`Finance/KYC` 排除 `.cn`；`BT/PT` 含 `tracker` 与 `category-public-tracker`；Mihomo 用 `meta` `.mrs`，sing-box 用 `sing` `.srs` |
| [Sukka domestic_cdn](https://ruleset.skk.moe/Clash/non_ip/domestic_cdn.txt) | 国内 CDN 前置直连与 DNS | 保留来源许可；不扩大为通用 CDN 或整家云厂商；sing-box 使用同源 `sing-box/non_ip/domestic_cdn.json` |
| [Apple 企业网络清单](https://support.apple.com/en-us/101555) · [AppleFlow](https://github.com/Kianuni/AppleFlow) | 审查 Apple 传输与控制面的参考 | 保持精细范围，不以整个 Apple、Cloudflare 或 `17/8` 替代；四端统一采用 `apple_proxy_custom`、`apple_tv`、`apple_media_regex`、`apple` 与 `apple_cdn_regex` |

## 自维护规则（34 份 `Rules/*.list`）

| 分类 | 文件 | 职责与边界 |
| --- | --- | --- |
| **大流量直连** | `direct_bulk.list` | Apple / Microsoft / 海外游戏 / PikPak 纯数据面下载与上传域，先于 `Siri AI` 与 `AdBlock`，默认 `Direct` |
| **大流量代理** | `proxy_bulk_cdn.list` | X、Meta（含 `scontent.whatsapp.net`、`fbcdn-a.akamaihd.net`、`fbcdn.com`、`friendfeed-media.com`）、TikTok（含 `tiktokeu-cdn`/`tiktokrow-cdn`/`ttcdn-us`/`muscdn`/`tiktokstaticb`）、GitHub 下载（含 S3 Release/附件存储桶）、Google GCS 存储与 `gvt1` 非控制面 CDN；排除 `static.cdninstagram.com`、`static.whatsapp.net` 与 `gvt2.com` |
| **MCC IP** | `mcc_ip.list` | 用户逐批确认的公网 IPv4 `/32`，仅无域名 TCP/80；见 [MCC 向导](mcc-ip.md) |
| **运营商 Wi-Fi Calling** | `wificalling_us.list`、`wificalling_hk.list` | 美国（AT&T / T-Mobile / Ultra Mobile / Red Pocket / Verizon 的 ePDG、授权校验、VVM/E911 与 `mcc310–316.pub.3gppnetwork.org`）直指 `🇺🇸 United States`；香港（`mcc454.pub.3gppnetwork.org`）直指 `🇭🇰 Hong Kong`；缺对应地区组时回退 `Proxy`，排在 `domestic_cn` 与 `geolocation-!cn` 之前以避开上游 `cn` 误含 `+.3gppnetwork.org` |
| **Apple 精细集** | `apple_location`、`apple_siri_domains`、`apple_icloud_content`、`apple_siri_regex`、`apple_proxy_custom`、`apple_media_regex`、`apple_cdn_regex` | CoreLocation 定位独立集（`gs-loc*`/`cl*`/`iphone-ld*` 及 `gsp*`/`gspe*.ls.apple.com` 与 CDN CNAME，支持组内手选 `REJECT`；排除 `gspe1-*` 并保留 `configuration.ls.apple.com` 归 `Siri AI`）、Siri 免 Fake-IP、控制面与设备/应用证明域（`devicecheck.apple.com`、`appattest.apple.com`）、产品域、媒体与 CDN 兜底；见 [Apple 路由](apple-routing.md) |
| **服务精确补充** | `auth_custom`、`finance_kyc`、`ai_custom`、`googlefcm_device`、`microsoft_365`、`tiktok_custom`、`crypto_custom`、`emby_custom` | 跨组提权与补充；`auth_custom`（`auth0.com`、`workos.com`、`challenges.cloudflare.com`、`hcaptcha.com`）先于 `AI` 与业务组匹配并与非 Google STUN 共用 `Auth/STUN`；`ai_custom` 另补未入上游的错误上报、功能开关与 CDN CNAME 正则域；`finance_kyc` 搭配上游 `stripe`/`paypal`/`schwab`/`ibkr`（均排除 `.cn`）补充美区支付跨境、银行券商、信用局、反欺诈/设备指纹（含 `sift.com`、`siftscience.com`）与 KYC/活体身份核验（含 `braintree-api.com` 及副域名/SDK 域；不收录 `wise`/`revolut`/`airwallex`/`worldfirst`/`adyen`/`moomoo` 与离岸加密货币平台） |
| **国内补充** | `domestic_custom_domains`、`domestic_media_custom` | 动态集合之外的国内站点与直连影视动漫有限补充 |
| **伴生 CDN 正则（12 份）** | `github`、`telegram`、`overseas_games`、`twitter`、`meta`、`line`、`netflix`、`pikpak`、`spotify`、`finance_kyc`、`patreon`、`ehentai` 各 `*_cdn_regex.list` | 以 `(^|\.)` 或 `^` 紧锚定服务自有域（`finance_kyc_cdn_regex` 已并入原 `paypal_cdn_regex` 并补充 Stripe/美区银行券商/信用局/IRS/SSA/AU10TIX CDN CNAME），不泛放公共 CDN 或公共云根域 |

## 规则维护准则

| 检查项 | 要求 |
| --- | --- |
| **区分纯冗余与有意例外** | 同组已被上游覆盖且无额外优先级作用的条目可精简；跨组提权（`ai_custom`/`googlefcm_device`/`github_cdn_regex`/`tiktok_custom`）、先于 `AdBlock` 保护（`apple_proxy_custom`）、免 Fake-IP（`apple_siri_*`）及代理兜底（`overseas_games_cdn_regex`）必须保留 |
| **内部干净与双端兼容** | 禁含内部重复或同文件 `DOMAIN-SUFFIX` 自遮蔽；`DOMAIN-REGEX` 兼容 Mihomo Go RE2（无 lookaround/反向引用）与 sing-box `.srs` 编译 |
| **删除 provider 联动** | 同步核查 `rules`、`fake-ip-filter`、`nameserver-policy`、sing-box 模板与内联依赖（见[开发原则](development-principles.md)） |

> [!NOTE]
> `cloudflare.epicgamescdn.com`、`gog-cdn-fastly-cp77.gog.com`、`download.cdp.bethesda.net`、`content.cdp.bethesda.net`，以及 Microsoft 新增的 `mcr.microsoft.com`、`cdn.winget.microsoft.com`、`edgeupdates.microsoft.com`、`software-download.microsoft.com`、`update.code.visualstudio.com`、`packages.microsoft.com`、`amupdatedl*.microsoft.com` 等的大陆直连连通性/速度尚未由本项目实测（部分可能存在波动）；异常时可将 `Direct Bulk` 切为代理。参考 [v2fly 游戏下载列表](https://raw.githubusercontent.com/v2fly/domain-list-community/master/data/category-game-platforms-download)。
