# 动态规则来源与依赖边界

唯一活动规则源为 `Script/mihomoScript.js`，客户端通过 HTTP rule provider 每 `86400s` 直接拉取上游。维护或换源前须遵守 [开发原则](development-principles.md) 与 [国内 DNS 白名单原则](dns-whitelist.md)。

## 1. 上游来源总表

| 来源 | 用途 | 格式 / 更新 | 关键边界 |
| --- | --- | --- | --- |
| [Bett Rules](https://github.com/appshubcc/bett-rules) | 常规服务、`geolocation-cn`/`!cn`、`category-stun`、`category-ads-all`、`httpdns`、`category-games-!cn` + `category-game-platforms-download@cn`、`tracker`、`category-public-tracker`、`apple-tvplus`、`openai` 等域名与 IP MRS。 | `mrs` / 客户端每 `86400s` 更新 | `BT/PT` 保留原 `tracker`，并用 `public_tracker` 订阅 `category-public-tracker` 补充公共 Tracker。 |
| [Bett 13 组国内厂商集合](https://github.com/appshubcc/bett-rules/tree/meta/geo/geosite) | `alibaba`、`bilibili`、`bytedance`、`chinamobile`、`chinatelecom`、`chinaunicom`、`huaweicloud`、`jd`、`netease`、`sina`、`tencent`、`xiaomi`、`xiaohongshu`（共 26 个 provider，含同源 `@!cn`，汇总为单一内联规则集 `domestic_vendors` 供路由与 DNS 复用）。 | `mrs` / `domestic AND NOT domestic_noncn` | 路由与 DNS 统一受 `国内服务优先直连` 控制；百度/银行/美团/拼多多/知乎已由 `geolocation-cn` 覆盖，不重复加载；阿里含阿里云/优酷，腾讯含腾讯云，字节含火山引擎。 |
| [SukkaW Surge（固定提交）](https://github.com/SukkaW/Surge/blob/0afc9c2ee92aadbf79ce1c9caf03f724135073ea/Source/non_ip/apple_cn.conf) | 大陆专用 Apple `apple_cn` 文本规则。 | `classical/text` / 固定提交 | 保持 Siri/Apple 诊断可复现；不推断 IP 归属地。 |
| [Sukka domestic_cdn](https://ruleset.skk.moe/Clash/non_ip/domestic_cdn.txt) & [microsoft_cdn](https://ruleset.skk.moe/Clash/non_ip/microsoft_cdn.txt) | `dns_domestic_cdn`、`dns_microsoft_cdn`（前置直连路由短路命中 + 国内 DoH）。 | `classical/text` / 客户端每 `86400s` 更新 | 沿用 AGPL-3.0 声明；不扩大为通用 CDN 或整厂商。 |
| [Blackmatrix7 AppleProxy](https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/AppleProxy/AppleProxy.yaml) | `apple_proxy` 动态集合，统一进入 `AppleProxy` 组。 | `classical/yaml` / 客户端每 `86400s` 更新 | Siri/PCC/国际 iCloud 精确规则排在它之前；`PROCESS-NAME` 不生成 DNS policy。 |
| [Apple 企业网络清单](https://support.apple.com/en-us/101555) & [AppleFlow](https://github.com/Kianuni/AppleFlow) | 界定 PCC、Apple Intelligence、Siri、Relay 与资源端点的精确例外边界。 | 精确规则与内联正则（见脚本） | 不复制整份第三方大清单，也不代理整个 Apple / Cloudflare / `17/8`。 |
| [OpenAI 支持地区](https://developers.openai.com/api/docs/supported-countries) / BIS / OFAC | 为 `AI`、`Google`、`TikTok`、`Meta` 与 Siri 组的受限地区排除提供参考。 | 按完整地区组名排除 | 排除港澳陆、俄白及受制裁地区，保留台湾。 |

## 2. 其他客户端规则源选择（`tools/build-targets.js`）

选源顺序固定为：**已验证的同上游客户端原生版 → 已验证的客户端原生回退（Blackmatrix7）→ 省略（写 `COMPATIBILITY: omitted` 注释）**。

| Provider / 上游 | 同上游审查结论 | Surge / Shadowrocket / Quantumult X 选择 |
| --- | --- | --- |
| `apple_cn`（SukkaW 固定提交） | Surge / Shadowrocket 可直接读取；QX 无等价同源版。 | Surge / Shadowrocket 用同源 URL；QX 省略。 |
| `apple_proxy`（Blackmatrix7 YAML） | 各目标目录规则类型与成员数不同，未判为逐条等价。 | 回退各客户端 Blackmatrix7 原生 `AppleProxy.list`。 |
| Bett domain MRS | `.list`/`.yaml` 为通用 payload，目标语义未逐项验证。 | 19 个已声明服务回退 Blackmatrix7 原生列表，其余省略。 |
| Bett IP-CIDR / DNS 专用 / `AND NOT` 组合 | 无法在目标客户端证明等价。 | 全部保守省略，不以更宽的 GeoIP 或通用名单替代。 |

> 回退到 Blackmatrix7 的 19 个 Bett 服务：`googlefcm`、`youtube`、`google`、`github`、`microsoft`、`apple`、`telegram`、`tiktok`、`twitter`、`meta`、`line`、`netflix`、`pikpak`、`spotify`、`cryptocurrency`、`paypal`、`patreon`、`ehentai`、`category-ads-all`（由 `tests/build-targets.test.js` 回归）。

## 3. Provider 类型与关键优先级

| Provider 类型 | 路由与 DNS 行为 |
| --- | --- |
| `domain` MRS / `inline` / `classical` | 代理服务组 DNS 跟随对应组，常规直连目标使用阿里/腾讯 DoH。Apple 域名规则集统一使用 Siri 组解析。`apple` 与 `apple_cdn_regex` 的连接走 `Other Apple Service`。每条代理出口规则后按相同匹配条件增加 UDP/443 `REJECT` 回退，关闭 `拦截代理QUIC` 且出口不支持 UDP 时阻止后续规则意外直连；直接命中显式直连规则时不触发。精确域名例外模块化为内联 `domain` 规则集（如 `apple_siri_domains`、`apple_icloud_content`、`apple_proxy_domains`、`apple_other_domains`、`apple_download_direct`、`domestic_custom_domains`、`ai_custom`、`tiktok_custom`、`emby_custom`、`cn_tld`），正则与复合逻辑通过内联 `classical` 规则集（`apple_cn_regex`、`apple_siri_regex`、`apple_media_regex`、`apple_download_direct_cdn_regex`、`apple_cdn_regex`、`ai_cdn_regex`、`github_cdn_regex`、`telegram_cdn_regex`、`overseas_games_cdn_regex`、`tiktok_cdn_regex`、`twitter_cdn_regex`、`meta_cdn_regex`、`line_cdn_regex`、`netflix_cdn_regex`、`pikpak_cdn_regex`、`spotify_cdn_regex`、`crypto_cdn_regex`、`paypal_cdn_regex`、`patreon_cdn_regex`、`ehentai_cdn_regex`、`emby_keyword`、`domestic_vendors`、`block_foreign_quic`）生效。默认开启 `拦截代理QUIC`，`block_foreign_quic` 按 UDP/443 匹配，复用 `cn`、`cn_ip` 与生成配置的直连规则作为例外。 |
| `ipcidr` MRS | 仅参与连接路由（全部带 `no-resolve`），无域名 DNS policy；顺序固定为 `apple_ip` → `private_ip` → 服务 IP（关闭组或极简模式时必代理服务 IP 回退 `默认代理`）→ `cn_ip`。 |
| 保留的小规模精确例外 | 上游快照未覆盖的 `domestic_custom_domains`（`fsend.cn`、`ctaiot.com`、`international-gfe.download.nvidia.com`）、`emby_custom`（`mb3admin.com`、`nubebelle.com`）、Apple 专项内联集和下表所列的服务补充端点。 |

## 4. 官方服务端点补充

| 集合 | 边界与优先级 | 来源 |
| --- | --- | --- |
| `googlefcm_device` | 精确匹配 Android 设备接口、设备注册与 Firebase Installations 三个主机。在通用 `Google` 之前进入 `FCM`，DNS 使用国内 DoH。消息发送 API `fcm.googleapis.com` 仍由 `Google` 处理。 | [Firebase 网络要求](https://firebase.google.com/docs/cloud-messaging/network-configuration) |
| `ai_custom` / `ai_cdn_regex` | 补充 OpenAI 专用 CDN 主机及官方清单中的 Copilot Web PubSub 主机，在 `GitHub` / `Microsoft` 之前进入 `AI`。 | [OpenAI 网络清单](https://help.openai.com/en/articles/9247338-network-recommendations-for-chatgpt-errors-on-web-and-apps) · [GitHub 官方端点](https://api.github.com/meta) |
| `github_cdn_regex` | 用 GitHub 专用的 Actions 数字编号与 Packages 存储账户名匹配 Azure Blob 主机，先于 `Microsoft`。其他 Azure Blob 租户继续用通用规则。 | [GitHub 官方端点](https://api.github.com/meta) |
| `microsoft_365` | 补充全球端点清单中的 Microsoft 365 专用命名空间与客户端配置主机，DNS 使用国内 DoH。共享证书服务和泛 Azure API Management 保持各自的通用分流。 | [Microsoft 365 全球端点](https://learn.microsoft.com/en-us/microsoft-365/enterprise/urls-and-ip-address-ranges) |
| `tiktok_custom` / `crypto_region_api` | TikTok API 和上传使用 `tiktokapis.com` 后缀。Bybit 地区接口按官方精确主机匹配，包括公布的测试网地址。 | [TikTok 上传文档](https://developers.tiktok.com/docs/en/content-posting-api-get-started-upload-content) · [Bybit API 文档](https://bybit-exchange.github.io/docs/v5/guide) |
| `overseas_games_cdn_regex` | Epic 专用编号下载主机进入 `海外游戏`。国内下载直连集合继续优先。 | [Epic 网络清单](https://www.epicgames.com/help/c-36624475/c-35761596/which-domains-need-to-be-whitelisted-to-reach-the-epic-servers-a15422130) |
| `apple_cn_regex` | 中国区 iCloud 的 `apzones.com` 走前置直连规则，随 `国内服务优先直连` 同步启停。 | [Apple 企业网络清单](https://support.apple.com/en-us/101555) |
| 未使用清理 | 清理 provider 时同时扫描 `rules`、`dns` 及内联 provider 依赖，绝不误删仅供 DNS 使用的集合。 |
