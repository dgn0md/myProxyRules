# sing-box 全平台适配指南

[文档首页](../README.md) / sing-box 全平台适配

项目提供面向 **sing-box 1.12+ / 1.14+** 的全平台配置方案，支持 **本地直接转换 Clash / Mihomo YAML 订阅（免 Sub-Store / Docker）** 与 **Sub-Store 远程模板注入** 两种接入方式，可在 **iOS / iPadOS（官方 SFI）**、**macOS（官方 SFM / CLI）**、**Windows / Linux / Android** 复用同一套服务组、大流量直连、Apple 分流、严格加密 DoH 与二进制规则集（`.srs`）。

> [!NOTE]
> 请使用 **sing-box 1.12+**（推荐 **1.14+**）核心；1.11 及更早版本不支持新版 Typed DNS Server、`predefined` DNS Action 与路由 `action` 语法。

## 入口文件

| 产物 | 用途 | 入口 |
| --- | --- | --- |
| **本地构建转换器** | 读取 Clash YAML 或 sing-box JSON 订阅并直接展开为 `.json` | [`tools/build-singbox.js`](../tools/build-singbox.js) · [`tools/clash-to-singbox.js`](../tools/clash-to-singbox.js) |
| **Raw 模板** | Sub-Store 文件管理关联模板（直连 GitHub Raw） | [`Config/singboxTemplate.json`](../Config/singboxTemplate.json) |
| **CDN 模板** | Sub-Store 文件管理关联模板（jsDelivr CDN） | [`Config/singboxTemplate.cdn.json`](../Config/singboxTemplate.cdn.json) |
| **Sub-Store 脚本** | 节点清洗、地区/倍率/家宽分组与跨平台参数覆盖 | [`Script/substoreSingbox.js`](../Script/substoreSingbox.js) |
| **CDN 脚本副本** | jsDelivr CDN 镜像 | [`Script/substoreSingbox.cdn.js`](../Script/substoreSingbox.cdn.js) |
| **二进制规则集** | 由 `Rules/*.list` 编译生成（v3 headless `.srs`） | [`Rules/sing-box/`](../Rules/sing-box/) |

---

## 方式一：本地将 Clash YAML 转为 sing-box 配置（免 Sub-Store / Docker）

不需要部署 NAS Docker 或 Sub-Store，直接把机场提供的 Clash / Mihomo YAML（或 sing-box JSON）订阅通过一条命令即可展开为完整的 sing-box `.json` 配置。

### 操作步骤

1. 首次使用前，在项目根目录[初始化本地环境](validation.md#准备环境)：
   ```sh
   ./tools/bootstrap-local-environment.sh
   ```
2. 将机场下载的 Clash YAML 订阅保存为 `.local/subscription.yaml`（`.local/` 已由 `.gitignore` 忽略，不要提交或分享真实订阅与生成文件）。
3. 执行以下命令生成完整 sing-box 配置：
   ```sh
   ./tools/nodew tools/build-singbox.js --subscription .local/subscription.yaml --output .local/singbox-expanded.json --cdn
   ```
4. 导入客户端：
   - **iOS / iPadOS（SFI）**：将 `.local/singbox-expanded.json` 通过 **AirDrop** 或 **iCloud Drive** 传到设备，在 SFI 中选择 `Profiles → New Profile → Local → Import` 导入并启用。
   - **macOS（SFM） / Windows / Linux**：直接在客户端导入 `.local/singbox-expanded.json`；需要给本地终端提供代理端口时，生成时加上 `--mixed-port 7890`。

### 常用命令示例

```sh
# 1. iOS / iPadOS 常用（使用 CDN 拉取规则集）
./tools/nodew tools/build-singbox.js --subscription .local/subscription.yaml --output .local/singbox-expanded.json --cdn

# 2. macOS / Windows 桌面端（额外开启 127.0.0.1:7890 mixed 端口）
./tools/nodew tools/build-singbox.js --subscription .local/subscription.yaml --output .local/singbox-expanded.json --cdn --mixed-port 7890

# 3. 复用与 Mihomo 相同的自定义开关或 customProxies
cp Config/mihomoConfig.yaml .local/settings.yaml
# 按需编辑 .local/settings.yaml 中的 x-myProxyRules.options / customProxies
./tools/nodew tools/build-singbox.js --settings .local/settings.yaml --subscription .local/subscription.yaml --output .local/singbox-expanded.json --cdn
```

### 命令行参数说明

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `--subscription <path>` | 无 | 必填（展开模式）。支持 Clash/Mihomo YAML（含 `proxies:`）或 sing-box JSON（含 `outbounds:` 或节点数组） |
| `--output <path>` | `.local/singbox-expanded.json` | 输出路径。含订阅或自定义节点时仅允许写入 `.local/` 或仓库外路径 |
| `--cdn` | 关闭（使用 GitHub Raw） | 规则集改用 jsDelivr CDN 链接（国内网络推荐） |
| `--mixed-port <port>` | 不生成 `mixed-in` | 设为 `1–65535`（如 `7890`）添加本地 `mixed-in` 入站；配合 `Allow LAN` 开关控制监听地址 |
| `--settings <path>` | 使用默认开关 | 读取含 `x-myProxyRules` 的 YAML（与 Mihomo 通用），应用功能开关与 `customProxies` |
| `--dns-cn <ali\|tencent>` | `ali` | 国内加密 DoH：`ali`（`223.5.5.5`）或 `tencent`（`1.12.12.12`） |
| `--dns-foreign <cloudflare\|google>` | `cloudflare` | 海外加密 DoH：`cloudflare`（`1.1.1.1`）或 `google`（`8.8.8.8`） |

### Clash YAML 协议支持与隔离行为

| 支持范围 | 说明 |
| --- | --- |
| **支持转换的协议** | `ss`（含 `obfs`/`v2ray-plugin` 与 `udp-over-tcp`）、`vmess`（含 `ws`/`grpc`/`h2`/`http`/`httpupgrade` 与 `?ed=` early data）、`vless`（含 `flow`、`reality` 与 `utls`）、`trojan`、`hysteria2`（含跳跃端口 `ports`、上下行带宽与 `salamander` obfs）、`tuic`、`anytls`、`hysteria`、`socks5`、`http` |
| **不兼容协议处理** | 遇到 sing-box 1.14+ 不支持的旧协议（如 `ssr`）会自动跳过并在终端提示，不影响其余节点转换；`direct`、`reject`、`rematch` 占位项自动剔除 |
| **机场配置隔离** | 只读取订阅中的 `proxies` 及满足条件的 `hosts`（用于改写节点 `server`）；订阅自带的 `dns`、`fake-ip-filter`、路由规则与策略组不会进入输出 |
| **节点整理与链式** | 自动执行公告过滤、零宽字符剥离、补全地区国旗、重名去重、地区/倍率/家宽分组与 `dialer-proxy` → `detour` 引用修复；`customProxies` 也支持直接填 Clash 节点格式 |

> [!TIP]
> 本仓库内置的 Node.js 测试与 `tools/singbox-native-check.js` 已使用合成样本与 `sing-box check` 校验了上述全部协议字段与配置结构；首次生成后仍建议在真实设备与网络下做[实机检查](validation.md#实际网络检查)。

---

## 方式二：在 Sub-Store 中使用（远程自动更新）

适合已有本地、NAS 或自托管 Sub-Store 并希望客户端定时自动拉取更新的场景。

1. 在 Sub-Store 的**订阅**或**组合订阅**中添加你的节点来源（脚本仅读取转换后的节点出站，不继承机场 DNS、路由或策略组）。
2. 进入 Sub-Store **文件管理**，新建文件：
   - **类型**：`通用` / `File`
   - **来源**：`远程`，填写 `singboxTemplate.json` 或 `singboxTemplate.cdn.json` 的 Raw/CDN 地址。
3. 在该文件下添加 **脚本操作（Script Operator）**：
   - 填写 `substoreSingbox.js`（或 `substoreSingbox.cdn.js`）地址，并通过 `#` 传入订阅名和可选参数，例如：
   - **iOS / iPadOS（SFI）**：`https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/substoreSingbox.js#name=你的订阅名&type=0`
   - **macOS / Windows（开启本地 `mixed` 端口给终端工具）**：`https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/substoreSingbox.js#name=你的订阅名&type=0&mixedPort=7890`
4. 保存后复制该文件的 Sub-Store 订阅链接，在客户端（SFI / SFM / SFA / sing-box 1.12+ 客户端）作为 Remote Profile 导入并启用。

### Sub-Store `#参数` 说明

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

---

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
