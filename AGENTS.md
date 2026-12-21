# 仓库维护约定（AGENTS）

适用于本仓库所有贡献者与 AI 助手。修改代码、规则、DNS 或文档前须核对本页及关联规范：[开发原则](docs/development-principles.md)、[国内 DNS 白名单原则](docs/dns-whitelist.md)。

## 1. 项目范围与单一功能源

| 约束项 | 约定 |
| --- | --- |
| **独立维护与署名** | `myProxyRules` 独立演进，不与 MyClash 同步。仅依 MIT 许可保留最初来源（AIsouler/MyClash，`4861619be366c7bacabfed6d581bb8c450de1ca1`）与版权声明，不保留任何旧项目（如 MyClash / Bettbox / Sub-Store）的兼容逻辑、配置键、别名或历史资料。 |
| **唯一功能源** | `Script/mihomoScript.js` 是全仓唯一功能源，也是策略开关、分组目录、正则与路由顺序的单一定义源，同源同构驱动 Mihomo、Concord、sing-box `1.14+` 与 Stash 四端配置。YAML 中的 `x-myProxyRules` 仅供构建工具读取，Mihomo 内核不执行；构建器与工作台仅接受标准开关名与布尔值，遇未知或旧键名直接报错，不做别名迁移。 |
| **最新稳定版唯一适配（零旧兼容）** | 始终以 Mihomo、Concord（`concord-net/concord`）、sing-box `1.14+`、Stash 的最新稳定版内核与当前架构需求为唯一完美适配标准；禁止为旧内核版本、已移除旧功能、旧项目/第三方定制客户端或已更名开关/组名新增、保留或恢复任何兼容层、别名映射、迁移分支或静默降级回退。 |
| **自动化构建** | Concord Raw/CDN 覆写脚本、Mihomo Raw/CDN YAML、Stash Raw/CDN `.stoverride`、`Rules/sing-box/*.srs` 二进制规则集与 `sing-box 1.14+` Raw/CDN 模板与本地节点注入均由校验门禁通过后生成；脚本、Mihomo 与 Stash 产物保留各自 Raw/CDN SHA-256。 |
| **图标规范** | 策略组与地区图标引用 `Icons/svg` 中 Qure-Style-SVG 原始 SVG，不修改素材；同步时保留版权声明、不删除被引用的图标，不补回 CDN 域名直连规则。 |

## 2. 模块化与规则集边界

| 原则 | 要求 |
| --- | --- |
| **动态集合优先** | 优先核查并复用 Bett Rules / Sukka / Blackmatrix7 等现有上游；不为漏匹配业务域名或测试页逐个打补丁。所有仓库独立维护的自定义域名、关键字与 CDN/CNAME 正则均模块化存放在 `Rules/*.list` 并通过 `rule-providers` 引用（不再引用第三方 `apple_cn`），sing-box 版统一由 `Rules/*.list` 自动编译为 `Rules/sing-box/*.srs`；仅运行时动态聚合规则（`domestic_cn`、`block_foreign_quic`）保留内联（sing-box 版用原生 `logical` 规则表达）。 |
| **完善现有规则** | 根据实测域名调整分流时，优先完善现有分流脚本、规则集或正则，在明确且安全的边界内覆盖相关域名；除非确有必要，不为单个域名单独新增脚本或正则。新增或扩大例外仍须满足范围、优先级和回归要求。 |
| **统一开关** | `geolocation-cn` 与 `domestic_cn`（`cn AND NOT category-cn-expat AND NOT geolocation-!cn`，已含 `+.cn`）统一受 `Direct Domestic Services` 控制（与 Apple 分流完全解绑），不增加单厂商开关；`dns_domestic_cdn` 默认启用并保持自身边界；`Direct Bulk` 为统一的纯数据面大流量直连组（`Rules/direct_bulk.list`，合并原 Apple/Microsoft/Games/PikPak 四组及 `mcc_ip`），默认启用且首项为 `Direct`；`Proxy Bulk` 为统一的海外非控制面大流量媒体/下载 CDN 代理组（`Rules/proxy_bulk_cdn.list`），默认启用、不含 `Direct`、优先 `Proxy-Auto`/`Proxy` 并走海外 DoH（不豁免 `Block Proxy QUIC`）。 |
| **客户端直连更新** | 客户端通过 HTTP provider 每 `86400s` 直接更新上游；仓库不筛选、合并或重发布上游成员清单。`mcc_ip` 是经用户逐批确认的自维护公网 IPv4 例外；原生校验快照仅留在忽略目录，不进入发布产物。 |
| **精简无用接口** | 移除无用的专用接口、导出、占位包装和引用；严禁为旧内核回退、已下线功能、历史项目或假设的未来需求保留兼容别名、迁移垫片或冗余包装。跨目标共用逻辑应抽取为清晰注释的共享模块。 |
| **精确例外门槛** | 保留有明确功能依据的 Apple/协议精确例外；新增例外须说明集合无法表达的原因、范围、优先级与回归依据。 |

## 3. 必须保留的核心行为

修改时须保留对应回归。

### 节点处理

保留地区、倍率、家宽分类，以及公告过滤、补旗、零宽字符处理、去重、`dialer-proxy` 修复与节点 hosts 改写。

### 机场配置隔离

覆写/展开订阅时**只处理节点信息**；机场 DNS、`fake-ip-filter`、DNS policy、hosts、路由、策略组等不得进入输出。机场 hosts 仅在满足条件时用于改写节点 `server`。

### 严格加密 DNS

默认拒绝 `system`/`dhcp`、明文 UDP/TCP、`skip-cert-verify` 和私有明文解析，不得静默回退；严格校验针对脚本生成的 DNS。

### 控制面最小化

发布配置默认不启用外部控制 API，也不自动下载 Web 控制面。

### DNS 解析分工

① 显式直连域名/后缀、`Direct Bulk`（当首项为 `Direct` 时）、`dns_domestic_cdn`、`geolocation-cn`、`domestic_cn`（`cn AND NOT category-cn-expat AND NOT geolocation-!cn`）、`Microsoft`/`Google FCM` 本地解析 → **阿里/腾讯 DoH**；② 代理服务组目标（含 `Proxy Bulk` 与非下载/上传传输类 Apple 域名集）→ **跟随对应服务组出口**；③ 普通默认查询与海外加密 DNS → **默认不发送 EDNS Client Subnet (ECS) 的加密 DoH 并保留双 DoH 冗余/竞速（Cloudflare DoH + Quad9 DoH，HTTPS/TCP；禁止默认使用会转发 ECS 的 `dns.google` 或 `dns11.quad9.net`）**，经 `#Auto (ex CN,HK)`（关闭该组时 `#Proxy`）；④ 节点域名引导 → **阿里/腾讯 DoH `#DIRECT`**；⑤ `default-nameserver` → **阿里/腾讯 IP DoH**（仅用于启动解析加密 DNS 端点）；⑥ 仅因 IP 兜底直连的查询不切换国内 DNS，不配置 `direct-nameserver`。

### 防泄漏与内核栈

接管 TCP/UDP 53、`DST-PORT,853,REJECT`、`use-application-dns.net` 返回 `rcode://name_error`；每条代理路由后按相同匹配条件拒绝不受支持的 UDP/443，避免降级到后续直连规则；`Block Proxy QUIC` 开启时拒绝代理目标的 UDP/443 并豁免国内集合、显式直连与默认首项为 `Direct` 的大流量直连组；`sniffer.override-destination: true`、`dns.cache-algorithm: lru`、`cache-max-size: 1`、`disable-keep-alive: true`。严格校验四端不存在逻辑/路由/DNS/节点链路环路及多余 RTT（包含多跳 `dialer-proxy`/`detour` 成环与 UDP 链路校验、节点 `hosts` 改写为 IP 时保留 TLS SNI、Concord/Stash 避免 `classical` 规则集嵌套引用而在顶层展开逻辑规则、Stash 清理冗余 `0.0.0.0` `hosts` 探测、按各最新稳定内核契约剔除废弃或不支持字段）。

### Apple 分流边界

保留组名：`Direct Bulk`（默认 `Direct`，可选 `Proxy` 与可用地区）、`Siri AI`（开关 `Apple Intelligence`，默认 `🇺🇸 United States`，无合格候选时 `REJECT`）、`Apple Services`（默认 `🇺🇸 United States`，可选 `Direct`）。取消 `Other Apple Service`、第三方 `apple_cn` 与内联 `apple_cn_regex`，不再维持规则级国区 Apple 业务直连（切换国区 Apple ID 或云上贵州时请直接将客户端切换为直连模式）。`Rules/direct_bulk.list`（`direct_bulk`）的 Apple 分段仅覆盖 OS/资源更新、App Store 安装包、Apple TV/iTunes/Apple Music 音视频分发、`is[0-9]*(-ssl)?.mzstatic.com`/`a[0-9]+`/`s[0-9]*` 静态资产、保守范围 iCloud 照片/Drive/备份纯数据面（`blobstore.apple.com`、`p*-content`、`p*-uploadphotosws`、`p*-backupws`、`icloud-content.com` 区域分片存储机房节点 `<cc><city><num>`/`edge-*` 及 `cvws.icloud-content.com`/`cvws.apple-dns.net`）及全球与中国大陆（Akamai/`aaplimg.com`/`akadns.net`/`fe*.apple-dns.net`/昆仑/网宿/蓝汛/腾讯 CDN/金山云及 `-cn`/`-china` 下载节点）CDN CNAME，严格剔除其余 `icloud-content.com` 子域（保留在 Siri 组）、`gcs-*.content-storage-*.googleapis.com`（归入 `Proxy Bulk`）、`sharedstreams`、控制面元数据（`gateway`/`setup`/`ckdatabasews`/`drivews`/`docws`/`btserver`/`acsegateway`）、定位（`ls`/`gs-loc`/`cl*`）、搜索（`smoot`）、认证（`gsa`/`gsas`）、校验（`ocsp2`）、遥测（`cstat`）及非传输 `.cn` 域，并置于 Siri/Apple Services 规则之前；默认首项为 `Direct` 时走国内 DoH。`gateway.icloud.com`、`setup.icloud.com`、`gateway.fe.apple-dns.net`、`gateway.fe2.apple-dns.net`、`api-siri-prod.apple.com`、`tis.gateway.icloud.com`、`configuration.ls.apple.com`、`configuration.apple.com`、`gs-loc.apple.com` 与 `mask*.apple-dns.net` / `apple-relay*.apple-dns.net` 归入 Siri 组；`rule-set:apple` 与 `apple_cdn_regex` 并入 `Apple Services`（置于 `AdBlock` 之后、`dns_domestic_cdn`/`geolocation-cn`/`domestic_cn` 之前，关闭 `Apple Services` 时回退 `Proxy`）。所有非下载/上传传输类 Apple 域名规则集统一使用 Siri 组的 DoH 出口，无合格 Siri 候选时全部返回 `rcode://name_error`。`Block Proxy QUIC` 默认关闭（放行代理 UDP/443；开启时拒绝代理目标的 UDP/443，含 Siri，并豁免国内集合、显式直连规则及默认首项为 `Direct` 的 `Direct Bulk`）；不以整个 Apple/Cloudflare/`17/8` 代替精细分流。

### 国内集合与 STUN

前置服务组与 `dns_domestic_cdn` 之后依次匹配 `geolocation-cn` 与 `domestic_cn`（`cn AND NOT category-cn-expat AND NOT geolocation-!cn`，覆盖含 `.cn`、国内游戏及出海排除后大陆域名的路由与 DNS）。`category-stun` 置于国内域名之后、`geolocation-!cn` 之前指向 `Proxy`（Google STUN 归 `Google` 组，不以全局 UDP 3478/19302 抢占分流）。

### 策略组与 IP 顺序

取消 `负载均衡` 与 `微软默认直连`；`Microsoft`/`Google FCM` 首项为 `Proxy`（`microsoft_cn` 直连默认开启）；`Google`/`AI`/`TikTok`/`Meta`/Siri 组首项为 `🇺🇸 United States`。IP 顺序固定：`apple_ip` → `private_ip` → `mcc_ip`（仅无域名 TCP/80，进入 `Direct Bulk`）→ 服务 IP → `cn_ip`（均带 `no-resolve`）。

## 4. MCC 地址维护

`Rules/mcc_ip.list` 是受控的自维护集合，使用 [Windows MCC 说明](docs/mcc-ip.md) 中的无参数向导观察与逐批确认；采集缓存字节增长及 `Caching` 状态中出现的公网 IPv4 /32，后者可能是历史记录，不单独计为有效监测日；永不预置未经实测的真实地址。该列表的后台远端比对由 Windows 脚本独立执行，不依赖 AI 会话。用户授权自动同步由 MCC 向导确认并由 MCC 工作流生成的远端列表更新；其他来源的列表差异仍须确认对应批次已获用户批准。自动对齐仅在关联仓库处于干净的 `main`、目标可快进且远端仅含 MCC 工作流列表提交时执行，不扩大既有推送授权。地址可能共享或重新分配；仅在连续 90 个有效监测日未出现并经用户确认后移除，其他设备可能仍会使用；涉及列表的推送仍须通过全部门禁。

## 5. 文档、隐私与推送门禁

| 约束项 | 要求 |
| --- | --- |
| **文档同步** | 修改功能、默认值、组名或 DNS/路由行为时，同步检查 `README.md`、`docs/sing-box.md`、`docs/apple-routing.md`、`docs/dns-whitelist.md`、`docs/feature-matrix.md`、`docs/rule-sources.md`、`docs/validation.md`、`Test/README.md`。 |
| **严谨表述** | 区分静态 provider 与 `--subscription` 本地展开模式；不将单测/配置解析描述为实机抓包或 Apple 服务可用性实测；缓存/Fake-IP/DoH/`no-resolve` 均不作为“零泄漏”证明。 |
| **隐私红线** | 不得提交机场链接、密码、订阅地址、真实节点或私钥等凭证、设备日志、出口 IP、缓存或运行证据；不得写入本机绝对路径、系统用户名、主机名/设备名、个人邮箱或其他设备标识。测试样本须使用 RFC 5737 / RFC 3849 文档地址、`.example` / `.invalid` / `.test` TLD 与 `example.com` / `example.net` / `example.org` 保留域及明显合成的占位凭证，公开快照样本和 MCC 公网正例须在测试说明标注理由，快照与临时证据留在忽略目录。唯一公开例外是用户逐批确认的 MCC 公网 IPv4 /32，可写入 `Rules/mcc_ip.list`；不得附带下载链接、设备或任务标识、流量计数、对等节点或其他运行数据。 |
| **工作台隐私** | 工作台只监听 `127.0.0.1`；错误响应不得回显订阅 URL 或原文、粘贴的配置原文、节点凭证或本机绝对路径/目录列表，诊断详情只保留必要的来源、原因与节点名称/类型。浏览器本地存储、生成配置、告警/跳过详情仍可能含订阅、私钥或节点信息，禁止提交或公开分享；`.local/` 不得入库。 |
| **提交前隐私检查** | 提交或推送前检查 `git status`、差异与暂存区，确认未包含 `.local/`、`AGENTS.override.md`、日志、导出配置、临时证据、真实订阅/节点或本机标识，并运行 `tests/privacy.test.js`。 |
| **推送前必过门禁** | 每次推送前须在最终提交上依次通过 `./tools/npmw test`、`./tools/npmw run check`、`./tools/npmw run native:check`（验证后若再改动须重跑）。 |
| **验证后自动清理** | 每次运行测试、校验或原生验证完成后，自动清理测试与验证过程产生的临时文件与目录，保持项目文件夹干净，不把日志、导出配置或临时证据留在跟踪或暂存范围。 |
| **推送方式** | 门禁通过后直接使用命令行 `git push` 更新目标远端分支（禁止 `--force`，不查找、读取或配置命令行凭证）；若未配置本机鉴权，引导用户安装并登录 `gh`（`gh auth login`）以走原生增量推送，不使用 MCP 全文推送。 |
