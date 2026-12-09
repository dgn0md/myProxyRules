# sing-box 全平台适配指南

[文档首页](../README.md) / sing-box 全平台适配

项目提供面向 **sing-box 1.12+ / 1.14+** 的全平台配置模板与 Sub-Store 节点注入脚本，可在 **iOS / iPadOS（官方 SFI）**、**macOS（官方 SFM / CLI）**、**Windows / Linux / Android** 复用同一套服务组、大流量直连、Apple 分流、严格加密 DoH 与二进制规则集（`.srs`）。

## 入口文件

| 产物 | 用途 | 入口 |
| --- | --- | --- |
| **Raw 模板** | Sub-Store 文件管理关联模板（直连 GitHub Raw） | [`Config/singboxTemplate.json`](../Config/singboxTemplate.json) |
| **CDN 模板** | Sub-Store 文件管理关联模板（jsDelivr CDN） | [`Config/singboxTemplate.cdn.json`](../Config/singboxTemplate.cdn.json) |
| **Sub-Store 脚本** | 节点清洗、地区/倍率/家宽分组与跨平台参数覆盖 | [`Script/substoreSingbox.js`](../Script/substoreSingbox.js) |
| **CDN 脚本副本** | jsDelivr CDN 镜像 | [`Script/substoreSingbox.cdn.js`](../Script/substoreSingbox.cdn.js) |
| **二进制规则集** | 由 `Rules/*.list` 编译生成（v3 headless `.srs`） | [`Rules/sing-box/`](../Rules/sing-box/) |

## 在 Sub-Store 中使用（iOS / iPadOS / macOS / Windows 通用）

1. 在 Sub-Store 的**订阅**或**组合订阅**中添加你的节点来源（脚本仅读取转换后的节点出站，不继承机场 DNS、路由或策略组）。
2. 进入 Sub-Store **文件管理**，新建文件：
   - **类型**：`通用` / `File`
   - **来源**：`远程`，填写 `singboxTemplate.json` 或 `singboxTemplate.cdn.json` 的 Raw/CDN 地址。
3. 在该文件下添加 **脚本操作（Script Operator）**：
   - 填写 `substoreSingbox.js`（或 `substoreSingbox.cdn.js`）地址，并通过 `#` 传入订阅名和可选参数，例如：
   - **iOS / iPadOS（SFI）**：`https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/substoreSingbox.js#name=你的订阅名&type=0`
   - **macOS / Windows（开启本地 `mixed` 端口给终端工具）**：`https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/substoreSingbox.js#name=你的订阅名&type=0&mixedPort=7890`
4. 保存后复制该文件的 Sub-Store 订阅链接，在客户端（SFI / SFM / SFA / sing-box 1.12+ 客户端）作为 Remote Profile 导入并启用。

> [!NOTE]
> 请使用 **sing-box 1.12+**（推荐 **1.14+**）核心；1.11 及更早版本不支持新版 Typed DNS Server、`predefined` DNS Action 与路由 `action` 语法。

## Sub-Store `#参数` 说明

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `name` | 必填 | Sub-Store 中的订阅或组合订阅名称 |
| `type` | `0` (`subscription`) | `0` / `subscription` 为单订阅，`1` / `collection` 为组合订阅 |
| `mixedPort` | 关闭 | 设为 `1–65535`（如 `7890`）添加本地 `mixed-in` 入站；设为 `0` 或 `false` 移除 |
| `allowLan` | `false` | 配合 `mixedPort` 使用，`true` 时监听 `::`，否则监听 `127.0.0.1` |
| `ipv6` | `true` | 同步控制 `tun-in` IPv6 地址、`fakeip.inet6_range` 与 `dns.strategy` |
| `blockProxyQuic` | `false` | `true` 时提前拒绝代理 UDP/443，豁免 `cn`、直连集与默认 `Direct` 的大流量组 |
| `directDomestic` | `true` | 控制国内前置直连、`geolocation-cn` 路由与 `domestic_cn` 路由/DNS |
| `dnsCn` | `ali` | 国内 DoH 提供商：`ali`（`223.5.5.5`）或 `tencent`（`1.12.12.12`） |
| `dnsForeign` | `cloudflare` | 海外 DoH 提供商：`cloudflare`（`1.1.1.1`）或 `google`（`8.8.8.8`） |
| `filterInfoNodes` | `true` | 过滤公告、面板与非地区信息节点 |
| `filterLowRate` / `filterHighRate` | `false` | 过滤低倍率 / 高倍率节点 |
| `regionAutoGroups` / `rateNodeGroups` / `residentialNodeGroup` | `true` | 控制地区测速组、倍率组与家宽组生成 |
| `allNodesInServiceGroups` | `false` | 在普通服务组中追加全部保留节点 |
| `preferIpv4Nodes` / `preferIpv6Nodes` | `false` | 仅单边开启时为代理节点设置 `prefer_ipv4` / `prefer_ipv6` |

## 与 Mihomo 版的关键对齐与差异

1. **同构混合 DNS（严格加密 DoH）**：
   - `route.default_domain_resolver` 与 `direct` 出口固定使用 `dns_cn`（IP 字面量 HTTPS DoH + TLS 证书主机名校验），绝不回退明文或 `local`。
   - `private` 返回 `predefined NOERROR`；`use-application-dns.net`、广告/HTTPDNS 与 B 站 PCDN 返回 `predefined NXDOMAIN`；`apple_bulk_direct` / `microsoft_bulk_direct` / `overseas_games_bulk_direct` / `pikpak_bulk_direct`、国内前置、`dns_domestic_cdn`、`geolocation-cn`、`domestic_cn` 与 `apple_siri_*`（免 Fake-IP）均先于 `dns_fakeip` 走各自真实 DoH。
   - 其余代理服务域名：`A`/`AAAA`（且不在 `fakeip_filter`）命中 `dns_fakeip` 交由出口远端解析；`fakeip_filter` 及 iOS 高频的 `HTTPS` (Type 65) / `SVCB` 等非 `A`/`AAAA` 查询跳过 `dns_fakeip`，按服务组精确路由到对应的加密 `detour` DoH（`Microsoft`/`Google FCM` 走 `dns_cn`，非传输 Apple 域走 `dns_siri`）。
   - 无合格地区候选的受限组（如仅含香港节点时的 `Siri AI`、`Google`、`AI`、`TikTok`、`Meta`）会自动从策略组、Fake-IP 规则与 DNS 服务器中剔除，对应路由改写为 `action: "reject"`，对应 DNS 改写为 `predefined NXDOMAIN`。
2. **AppleProxy 边界（零新增第三方镜像依赖）**：
   - 由于 `blackmatrix7/ios_rule_script` 未官方发布 sing-box `.srs`，sing-box 版由 `apple_proxy_custom`、`apple_tv`、`apple_media_regex`（`AdBlock` 前）配合 `bett-rules@sing` 的 `apple` 与 `apple_cdn_regex`（国内兜底前）承接。
3. **无冗余 UDP/443 回退规则**：
   - sing-box 命中路由规则后不会因节点不支持 UDP 而继续向下匹配到直连，因此无需复制每条代理规则的 UDP/443 拒绝回退。
4. **本地离线展开（无需 Sub-Store，支持直接转换 Clash/Mihomo YAML 订阅）**：
   - 将机场下载的 Clash/Mihomo YAML（或 sing-box JSON）保存至 `.local/subscription.yaml`，一条命令直接转换为可导入 SFI / SFM / Windows 的完整 sing-box `.json`（自动隔离机场 DNS、规则与策略组，并处理符合条件的节点 `hosts` 改写）：
     ```sh
     ./tools/nodew tools/build-singbox.js --subscription .local/subscription.yaml --output .local/singbox-expanded.json
     ```
   - 常用附加参数：`--cdn`（改用 jsDelivr CDN 拉取规则集）、`--mixed-port 7890`（macOS / Windows 开启本地代理端口）、`--settings .local/settings.yaml`（复用 `x-myProxyRules.options` 开关与自定义节点）。
   - 生成文件仅允许保存在 `.local/` 或仓库外路径；在 Mac 上可直接通过 **AirDrop / iCloud Drive** 传到 iPhone/iPad，在 **sing-box (SFI)** 中选择 `Profiles → New Profile → Local → Import` 导入。
   - 本地展开支持转换 `ss`、`vmess`、`vless`（含 Reality/Vision/gRPC）、`trojan`、`hysteria2`（含跳跃端口与 obfs）、`tuic`、`anytls`、`hysteria`、`socks5`、`http` 节点；遇到不兼容协议（如 `ssr`）会自动跳过并提示。
