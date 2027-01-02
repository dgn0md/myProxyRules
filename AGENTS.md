# 仓库维护约定（AGENTS）

适用于本仓库所有贡献者与 AI 助手。改动前核对本页、[开发原则](docs/development-principles.md)与[DNS 分工与白名单](docs/dns-whitelist.md)。

## 1. 项目范围与单一功能源

| 约束项 | 约定 |
| --- | --- |
| **独立维护与署名** | `myProxyRules` 独立演进；依 MIT 许可保留最初来源（AIsouler/MyClash，`4861619be366c7bacabfed6d581bb8c450de1ca1`）与版权声明 |
| **唯一功能源** | `Script/mihomoScript.js` 统一定义开关、分组、正则与路由顺序，同源派生四端配置；`x-myProxyRules` 仅构建器读取，未知键名/非布尔值直接报错 |
| **最新稳定版唯一适配** | 仅适配 Mihomo、Concord（`concord-net/concord`）、sing-box `1.14+`、Stash 最新稳定版内核与当前架构；严禁兼容层、别名映射、迁移分支或静默降级 |
| **改前先比对远端** | 每次修改仓库前先确认当前分支与 upstream（detached HEAD 或无 upstream 新分支单独处理），执行 `git fetch origin <branch>`（存在对应远端分支时），结合 `git status --porcelain`（对照 `.gitignore` 区分未跟踪文件）与 `git rev-list --left-right --count HEAD...origin/<branch>`（有差异时用 `git diff --name-status` 或带引号的 `"HEAD^{tree}"` 轻量比对）核查状态：仅落后且工作区干净时执行 `git merge --ff-only origin/<branch>` 对齐；仅超前且改动来源已确认（或用户明确要求）时才提交推送；来历不明的本地改动、双方分叉或冲突停下报告，严禁 `--force`、`git reset --hard` 或擅自合并 |
| **做事前先升级** | 开始开发、维护或规则/脚本修改前，先核查并将支持内核（`tools/mihomo.lock.json`、`tools/sing-box.lock.json` 及 Concord/Stash 最新稳定契约）与测试验证环境（`.node-version` Active LTS、`.npm-version`、`devDependencies`、`tools/bootstrap-local-environment.sh`、`tools/start-workbench-windows.ps1`、CI 工作流 Actions）升级至最新稳定版，仅接受官方源并严格核验 SHA-256 摘要（官方不可达或遇破坏性变更时说明原因并确认，禁接受未校验镜像哈希或静默降级） |
| **自动化构建** | Concord、Mihomo、Stash、`Rules/sing-box/*.srs` 与 sing-box 模板均经门禁生成；脚本、Mihomo 与 Stash 产物保留 Raw/CDN SHA-256 |
| **图标规范** | 引用 `Icons/svg` 中 Qure-Style-SVG 原素材，不修改素材、不删被引用图标、保留版权声明，不补回 CDN 域名直连规则 |

## 2. 模块化与规则集边界

| 原则 | 要求 |
| --- | --- |
| **动态集合优先** | 优先复用 Bett Rules / Sukka / Blackmatrix7；独立维护规则统一放入 `Rules/*.list` 并编译为 `Rules/sing-box/*.srs`；仅动态聚合（`domestic_cn`、`block_foreign_quic`）保留内联/原生 `logical` |
| **完善现有规则** | 按实测域名调整时优先完善现有脚本、规则集或正则，避免为单一域名新建脚本或正则 |
| **统一开关与分组** | `Direct Domestic Services` 统一控制 `geolocation-cn` 与 `domestic_cn`（`cn AND NOT category-cn-expat AND NOT geolocation-!cn`）；`dns_domestic_cdn` 常驻独立；`Direct Bulk`（含 `mcc_ip`）默认 `Direct`；`Proxy Bulk` 默认优先 `Proxy-Auto`（不含 `Direct`、走海外 DoH、不豁免 QUIC 拦截）；所有服务组均取消 `Proxy`，前置 `Proxy-Auto`、`Auto (ex CN,HK)`（启用 `Chain Proxy` 时其后紧随 `Chain Exit`，存在多个落地节点时同时列出各落地节点名）并展示全部地区组 |
| **客户端直连更新** | 客户端每 `86400s` 直连更新上游；仓库不筛选、合并或重发布上游成员；校验快照仅留 `.local/` |
| **精简无用接口** | 移除死代码、无用导出与占位包装；跨目标共用逻辑抽为共享模块 |
| **精确例外门槛** | 新增例外须说明原因、边界、优先级与回归依据 |

## 3. 必须保留的核心行为

| 领域 | 硬性要求 |
| --- | --- |
| **节点与订阅隔离** | 保留公告过滤、补旗、零宽处理、去重、地区/倍率/家宽分类、`dialer-proxy` 修复与受限 `hosts` 改写；严禁继承机场 DNS、`fake-ip-filter`、policy、hosts、路由或策略组 |
| **严格加密 DNS** | 拒绝 `system`/`dhcp`、明文 UDP/TCP、`skip-cert-verify` 与私有明文解析；禁止静默回退；发布配置默认不启外部控制 API、不自动下载 Web UI |
| **防泄漏与内核栈** | 接管 TCP/UDP 53、`DST-PORT,853,REJECT`、`use-application-dns.net` 返回 `rcode://name_error`；代理路由后同条件拒绝不支持的 UDP/443 回退（不含 `AdBlock`）；保持 `sniffer.override-destination: true`、`dns.cache-algorithm: lru`、`cache-max-size: 1024`、`disable-keep-alive: true` |
| **无环路与契约校验** | 校验多跳 `dialer-proxy`/`detour` 无环与 UDP 链路、节点 `hosts` 改 IP 时保留 TLS SNI、Concord/Stash 顶层展开逻辑规则、Stash 清理冗余 `0.0.0.0` `hosts` 探测、剔除废弃字段 |
| **Apple 分流边界** | 固定为 `Direct Bulk`（默认 `Direct`）、`Siri AI`（开关 `Apple Intelligence`，默认 `🇺🇸 United States`，含双自动组与全部地区组）、`Apple Services`（默认 `🇺🇸 United States`，可选 `Direct`）；国区切客户端直连模式；不以整个 Apple、Cloudflare 或 `17/8` 代替精细分流 |
| **国内、STUN 与默认顺序** | 前置直连与 `dns_domestic_cdn` 后依次匹配 `geolocation-cn`、`domestic_cn` → `category-stun`（`Auth/STUN`，关闭时回退 `Proxy`，Google STUN 归 `Google`）→ `geolocation-!cn`；`Microsoft` 与多数海外内容/社交/游戏/Tracker/Patreon/GitHub 默认 `Auto (ex CN,HK)`（回退 `Proxy-Auto`；`microsoft_cn` 默认直连）；`Google FCM`/`Proxy Bulk`/`Emby` 默认 `Proxy-Auto`；`Google`/`AI`/`Auth/STUN`/`TikTok`/`Meta`/`Siri AI`/`Apple Services`/`Finance/KYC`/`EHentai` 首项 `🇺🇸 United States`（缺美国回退 `Auto (ex CN,HK)` → `Proxy-Auto`）；`Crypto` 首项 `🇯🇵 Japan`（回退 `🇸🇬 Singapore` → `🇹🇼 Taiwan` → `Auto (ex CN,HK)` → `Proxy-Auto`）；开启 `Chain Proxy` 时 `Apple Location`/`AI`/`Siri AI`/`Auth/STUN`/`Finance/KYC`/`Google` 默认 `Chain Exit`（`TikTok`/`Meta`/`X (Twitter)` 保持普通默认，多落地节点时服务组直接列出各落地节点名供独立选择）；`Game Services`/`BT/PT`/`Finance/KYC` 以 `*_noncn`（`AND NOT DOMAIN-SUFFIX,cn`）同步约束路由与 DNS；IP 固定 `apple_ip` → `private_ip` → `mcc_ip`（仅无域名 TCP/80 → `Direct Bulk`）→ 服务 IP → `cn_ip`（均 `no-resolve`） |

### DNS 解析分工

| 查询范围 | 解析方式 |
| --- | --- |
| 加密 DNS 引导（`default-nameserver`） | 阿里/腾讯 IP DoH |
| 代理节点域名引导 | 阿里/腾讯 DoH `#DIRECT` |
| 显式直连、`Direct Bulk` 或默认首项为 `Direct` 的可直连服务组、`dns_domestic_cdn`、`geolocation-cn`、`domestic_cn`、`Microsoft`/`Google FCM` 本地解析 | 阿里/腾讯 DoH |
| 代理服务组（含 `Proxy Bulk` 与非传输类 Apple 域） | 跟随对应服务组出口 |
| 普通默认查询与海外加密 DNS | 无 ECS 双 DoH（Cloudflare + Quad9，HTTPS/TCP；禁默认 `dns.google`、`dns11.quad9.net`），经 `#Auto (ex CN,HK)`（关闭时 `#Proxy`） |

仅因 IP 兜底直连的查询不切换国内 DNS，不配置 `direct-nameserver`。

## 4. MCC 地址维护

| 项目 | 约束 |
| --- | --- |
| **采集与确认** | 仅通过 [Windows MCC 向导](docs/mcc-ip.md) 逐批确认；仅采集缓存字节增长与 `Caching` 状态中的公网 IPv4 /32（后者不单独计有效监测日）；不预置未实测地址 |
| **自动同步边界** | 后台比对由 Windows 脚本独立执行；仅在干净 `main`、可快进、无其他差异且提交来自 MCC 工作流时自动同步 |
| **过期与门禁** | 连续 90 个有效监测日未出现并经用户确认后方可移除；推送仍须通过全部门禁 |

## 5. 文档、隐私与推送门禁

| 约束项 | 要求 |
| --- | --- |
| **文档同步** | 变更功能、默认值、组名或 DNS/路由时同步核对 `README.md`、`docs/sing-box.md`、`docs/apple-routing.md`、`docs/dns-whitelist.md`、`docs/feature-matrix.md`、`docs/rule-sources.md`、`docs/validation.md`、`Test/README.md` |
| **严谨表述** | 区分静态 provider 与 `--subscription` 本地展开；不将单测/解析等同实机抓包或服务可用性实测；DoH/Fake-IP/`no-resolve` 不作为零泄漏证明 |
| **隐私红线** | 禁交真实订阅、节点/私钥/密码、日志、出口 IP、缓存、运行证据、本机绝对路径、用户名、主机/设备名或个人邮箱；样本使用 RFC 5737 / RFC 3849、`.example`/`.invalid`/`.test` 与 `example.com`/`.net`/`.org` 及合成凭证（公开快照与 MCC 正例须标注理由）；唯一公开例外为确认后的 MCC `/32`（仅写 `Rules/mcc_ip.list`） |
| **工作台隐私** | 仅监听 `127.0.0.1`；错误响应禁回显订阅 URL/原文、配置原文、凭证或本机路径；`.local/` 不入库 |
| **提交前检查** | 核查 `git status`、差异与暂存区（确认不含 `.local/`、`AGENTS.override.md`、日志、导出配置等），运行 `tests/privacy.test.js` |
| **推送前必过门禁** | 最终提交依次通过：`./tools/npmw test` → `./tools/npmw run check` → `./tools/npmw run native:check`（验证后再改动须重跑） |
| **清理与推送** | 升级、同步、审查审计或验证通过后，自动清理 `.local/tmp/` 与会话临时审查/解码产物（如 `scratch/` 报告与中间文件）、`.local/rules/<platform>/` 中不在当前 `manifest.json` 内的过期规则快照、已失效的旧版本工具链/内核目录与归档，以及平台隔离前的旧根目录残留（如旧 `node-v*`、`mihomo/v*`、`sing-box/v*`、`native/downloads/` 根目录旧归档、`.local/rules/` 根目录旧扁平快照、`.local/toolchain/npm/` 根目录旧 npm、`.local/npm-cache/` 根目录旧缓存、`node_modules/` 根目录旧依赖与历史平台空目录），仅保留当前锁定版本、按平台隔离目录（含 `node_modules/.platform/`）及私有本地数据；直接命令行 `git push`（禁 `--force`、不读写凭证）；未鉴权时引导 `gh auth login`，不用 MCP 全文推送 |
