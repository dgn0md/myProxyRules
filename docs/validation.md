# 开发与验证说明

唯一功能源为 `Script/mihomoScript.js`，开发与 CI 锁定 **Node.js 24.19.0 / npm 11.17.0**。

## 1. 推送前必过门禁

每次向远端推送前，须在最终提交上依次通过以下三项（验证后若有新改动须重跑；`.githooks/pre-push` 自动执行同一门禁）：

```sh
./tools/npmw test
./tools/npmw run check
./tools/npmw run native:check
```

| 命令 | 验证内容 | 备注 |
| --- | --- | --- |
| `./tools/npmw test` | `Test/run-tests.js`（ES2026 语法 + QuickJS + 节点处理）与 `tests/*.test.js`（配置图、Apple/DNS/国内模块、严格 DNS、选源注册表回归）。 | 全部在本地离线执行。 |
| `./tools/npmw run check` | 图标引用、脚本 SHA-256、CDN 脚本、Mihomo Raw/CDN YAML、四种客户端 profile 生成一致性与 Prettier 代码格式。 | 不代表四个目标应用导入验证。 |
| `./tools/npmw run native:check` | 使用锁定版 Mihomo 内核与公开规则快照，在隔离回环环境校验多选项语法、实际 CONNECT 路由、DNS policy、纯 IP 嗅探、HTTP 200 测速与节点引导解析。 | 刷新快照运行 `./tools/npmw run native:refresh-rules`。 |
| `./tools/npmw run diagnose -- --probe-domain setup.icloud.com` | 在隔离回环 Mihomo 中探查单个域名或 `--probe-ip` 的命中规则与策略链（支持 `--select 'Siri Ai/Apple Intelligence=日本'`）。 | 仅用于隔离策略诊断。 |

> 推送方式约束：门禁通过后使用命令行 `git push` 更新目标远端分支（禁止 `--force`），不查找、读取或配置命令行凭证；未配置本机鉴权时可安装 GitHub CLI 并执行 `gh auth login` 托管 HTTPS 凭证。

## 2. 自动化回归覆盖范围

| 回归维度 | 核心断言 |
| --- | --- |
| **Apple 与 Siri/PCC** | `apple_ip` 先于 `cn_ip`；`apple_cn_regex`（包括 `api.smoot.apple.cn`、`cdn-cn*.apple-mapkit.com`、`*-cn*.itunes-apple.com.akadns.net`、`*.edgekey.net.globalredir.akadns.net` 与 `cl*-cn.apple.com`）前置直连；`apple_siri_regex`（含 `siri`/`guzzoni`/`smoot`、`gateway.fe[0-9]*.apple-dns.net` 及其 CDN CNAME 后缀、`mask*.icloud.com`/`mask*.apple-dns.net`（含 Akamai 后缀）、`apple-relay.*`、非 CN 的 `ssl.ls.apple.com`（含 Akamai/`aaplimg.com` 后缀）/`ls-apple.com.akadns.net`、非 CN/China 的 `mesu`/`bag`/`configuration`/`gdmf`/`swallow`/`sequoia`/`dejavu`/`gs-loc` 对应 Akamai/`aaplimg.com` CDN 伴生域名及 `((tis.)gateway|setup).icloud.com` 对应 Akamai CDN 伴生域名）及 `apple-native-relay.apple.com`、`api-siri-prod.apple.com`、`gdmf.apple.com`、`gdmf-ados.apple.com`、`mesu.apple.com`、`mesu-cdn.apple.com.akadns.net`、`mesu-cdn.origin-apple.com.akadns.net`、`mesu.g.aaplimg.com`、`swallow.apple.com`、`swallow-apple-com.v.aaplimg.com`、`gateway.icloud.com`、`setup.icloud.com`、`gateway.fe.apple-dns.net`、`gateway.fe2.apple-dns.net`、`tis.gateway.icloud.com`、`bag.itunes.apple.com`、`bag-cdn.itunes-apple.com.akadns.net`、`bag.itunes.g.aaplimg.com`、`configuration.ls.apple.com`、`configuration.apple.com`、`configuration.apple.com.akadns.net`、`gs-loc.apple.com` 进入 Siri 组并免 Fake-IP；`apple_download_direct_cdn_regex` 保持 5 个下载域的 Akamai CNAME 直连；`apple_proxy_domains` 与 `apple_proxy_regex` 将非 CN 的 `sf-api-token-service`/`fpinit`/`amd-infra`/`silverbullet-external`/`init`/`client-api`/`entitlements-edge`/`inappcheck`/`mzstorekit`/`bookkeeper`/`search`/`se-edge.itunes.apple.com`、`apps.mzstatic.com`、`xp.apple.com`、`ocsp2.apple.com`、`experiments.apple.com`、`cl1`~`cl5.apple.com`（`cl[0-9]+`）、`iphone-ld.apple.com`、`init.gc.apple.com`、`ontology.health.apple.com`、`amp-api*.(media|music|podcasts|apps).apple.com`、`amp-api*.itunes-apple.com.akadns.net`、泛化前缀 `is[0-9]+(-ssl)?.mzstatic.com`、`(p[0-9]+-)?acsegateway.icloud.com` 及对应 Akamai（含 `globalredir.akadns.net`）/`aaplimg.com` CDN CNAME 归入 `AppleProxy`（优先于 `AdBlock` 与 `apple_cdn_regex`），且 `apple_proxy_domains`、`apple_proxy_regex`、`apple_tv`、可选 `apple_media_regex` 与 `apple_proxy` 随开关进入 `fake-ip-filter`；`apple` 与 `apple_cdn_regex` 进入 `Other Apple Service`，所有启用的 Apple 域名规则集跟随 Siri 组解析；`apple_proxy`/`apple_tv` 从实际快照抽样验证。 |
| **服务组 CDN/CNAME 正则** | `ai_cdn_regex`（Anthropic/Claude、OpenAI/ChatGPT/Codex、xAI/Grok、Meta AI/Muse、OpenRouter/Groq/Mistral/Cohere/Windsurf/Codeium 等 Cloudflare CNAME，OpenAI/OAI Azure Edge/Front Door/Blob 与 ChatGPT WebPubSub，以及 Google AI/Gemini/Antigravity/CloudCode/Vertex 环境变体）、`github_cdn_regex`、`telegram_cdn_regex`、`overseas_games_cdn_regex`、`tiktok_cdn_regex`（含 `worldfcdn` 与 `tiktok_custom` 字节海外共享域）、`twitter_cdn_regex`、`meta_cdn_regex`、`line_cdn_regex`、`netflix_cdn_regex`、`pikpak_cdn_regex`、`spotify_cdn_regex`、`crypto_cdn_regex`、`paypal_cdn_regex`、`patreon_cdn_regex` 与 `ehentai_cdn_regex` 覆盖正例命中、跨组优先级（`AI` 先于 `Google`/`GitHub`/`Microsoft`/`Twitter`）与负例排除边界，且 DNS policy 跟随对应服务组。 |
| **DNS 与防泄漏** | 国内 policy 与节点引导使用阿里/腾讯 DoH `#DIRECT`；默认查询使用 Cloudflare 与 Google 的 HTTPS/TCP DoH；`default-nameserver` 使用阿里/腾讯 IP DoH；验证 13 组国内厂商 `AND NOT` 命中/排除、`geolocation-cn`、`+.cn`、白名单 CDN、游戏下载直连与名单外查询（回环上游计数器，不产生公网业务查询）。 |
| **官方端点与公共 Tracker** | 回环验证 TikTok API、OpenAI CDN、Copilot Web PubSub、GitHub Actions / Packages、Microsoft 365、Bybit 区域 API、Epic 下载及 FCM 设备主机的首条匹配。覆盖共享 Azure 和相似域名的排除边界、`apzones.com` 的前置直连开关与 Siri DNS policy，以及从 `public_tracker` 与 `tracker` 差集中抽取的实际成员。 |
| **嗅探与测速** | 合成 QUIC v1/v2 Initial 与 HTTP/TLS 验证纯 IP 嗅探与目标改写。以合成 `udp: false` 出口验证 Siri、GitHub 和漏网之鱼的 UDP/443 按原匹配条件拒绝回退；`udp: true` 出口验证 Siri QUIC 仍走 Siri 组。默认 `拦截代理QUIC` 下，QUIC 回环验证 Siri 与 GitHub 的 UDP/443 拒绝、国内和显式直连例外，以及 Fastly TCP/443 与 UDP/8443 的正常分流。本地 TLS 代理模拟 200/204/500/302/超时，验证 Apple HTTPS 200 测速期望状态。 |
| **可选缓存压测** | `MYPROXY_CACHE_BENCH=1 ./tools/npmw run native:check` 对比 ARC/LRU 合成负载表现，仅作参考，不作门禁。 |

## 3. CI 与真机验收边界

- **CI 门禁**：`Verify full overrides` 与 `Sync script and generate config` 均须通过行为与 Mihomo 原生校验后才会提交生成产物；远程状态以 GitHub Actions 页面为准。
- **不等于真机实测**：本地与 CI 通过仅证明当前工具链、公开快照与合成节点下的配置行为，**不证明**真实订阅出口、Apple 账号资格、设备 TUN 覆盖、运营商 DNS 路径或“零 DNS 泄漏”。
- `gateway.icloud.com`、`setup.icloud.com` 及其合成 CDN 别名 `gateway.icloud.com.edgesuite.net`、`setup.icloud.com.edgesuite.net` 与 `gateway.fe.apple-dns.net`、`gateway.fe2.apple-dns.net`、其合成 CDN 别名 `gateway.fe2.apple-dns.net.edgesuite.net`、`api-siri-prod.apple.com` 及其四种 CDN CNAME 主机与合成的 `gateway.fe3.apple-dns.net` 通过原生回环验证 Siri 路由及 A/AAAA 的 Siri DoH policy。QUIC 原生回环还验证 `api-siri-prod.apple.com`、`gateway.fe2.apple-dns.net` 与 CDN CNAME 通过 UDP 出口代理，或在出口 `udp: false` 时命中全局同匹配条件拒绝。相邻主机验证 `AppleProxy` 后缀回退，伪后缀验证精确匹配边界。
- **真机检查项**：在 macOS / Windows / Linux / iOS 实机验证 TUN（`mips` 栈）、TCP/UDP/QUIC/IPv6 分流、切网与休眠恢复、退出后系统 DNS 恢复，以及 Siri / News / TV 实际表现。设备日志与真实订阅严禁写入仓库跟踪文件。

关联文档：[国内 DNS 白名单原则](dns-whitelist.md) · [Apple 路由说明](apple-routing.md) · [规则来源说明](rule-sources.md)
