# 本地配置工作台（Mihomo / Concord / sing-box / Stash）

[文档首页](../README.md) / 本地配置工作台

在 macOS 或 Windows 本机合并多个 Clash / Mihomo YAML 订阅，定制开关、DoH、落地节点与默认出口，导出 6 种客户端配置。

```mermaid
flowchart LR
  S1["HTTPS 订阅"] --> WB["本地工作台 (127.0.0.1:18847)"]
  S2["本地 YAML"] --> WB
  CFG["开关 / DoH / 落地节点"] --> WB
  WB --> E1["sing-box-config.json"]
  WB --> E2["mihomoScript.custom.js"]
  WB --> E3["concordScript.custom.js"]
  WB --> E4["mihomo-config.yaml"]
  WB --> E5["mihomo-provider.yaml"]
  WB --> E6["myProxyRules.custom.stoverride"]
```

## 导出格式

| 文件名 | 适用客户端 | 说明 |
| --- | --- | --- |
| `sing-box-config.json` | sing-box `1.14+`（SFI / SFM / SFA） | 全量本地节点 + 34 份原生 `.srs` 规则集 |
| `mihomoScript.custom.js` | Mihomo（Clash Verge Rev / Party 等） | 含定制开关、`customNodes` 与 `groupDefaults` |
| `concordScript.custom.js` | Concord（FlClash v0.9.6+） | 原生 `smart` 选优、剔除不兼容字段、顶层展开 QUIC 规则 |
| `mihomo-config.yaml` | Mihomo 全量导入 | 已展开订阅节点与自定义节点的完整 YAML |
| `mihomo-provider.yaml` | Mihomo `proxy-providers` 托管 | 保留 HTTPS `proxy-providers` 链接与自定义策略 |
| `myProxyRules.custom.stoverride` | Stash（iOS / macOS） | 定制规则与策略组覆写；自定义节点经 `proxies: #!append` 注入 |

## 启动与使用

| 步骤 | 操作 |
| --- | --- |
| **1. 启动（macOS）** | `chmod +x tools/Start-Workbench.command tools/bootstrap-local-environment.sh tools/nodew tools/npmw && ./tools/Start-Workbench.command`（首次自动安装锁定工具链） |
| **1. 启动（Windows）** | 双击 `tools/Start-Workbench.cmd`（保持窗口打开，`Ctrl+C` 停止） |
| **2. 打开页面** | 浏览器访问 `http://127.0.0.1:18847/`（仅本机可访问） |
| **3. 添加订阅** | 添加一个或多个 HTTPS 订阅或本地 YAML，按需启停来源；同名节点保留并标注来源 |
| **4. 调整配置** | 设置服务开关、默认出口、自定义节点（面板常驻显示，随 `Chain Proxy` 切换 `Custom Nodes` / `Chain Exit` 说明与默认出口候选；开启 `Chain Proxy` 后还可选填自定义 `Chain Relay` 节点名列表，支持每行一个或 JSON 字符串数组，非空时收口 `Chain Relay` 并自动生成 `Chain Relay-Auto`，0 匹配时 `sing-box` 报错、其他端指向 `REJECT`）、mixed 端口（默认不监听，避免默认 `7890`；显式设置时关闭 `Allow LAN` 监听 `127.0.0.1`，开启监听 `::`；工作台允许 `1–65535` 整数，CLI 额外允许 `0` 显式关闭）；国内默认阿里+腾讯 DoH，海外默认无 ECS Cloudflare+Quad9 DoH |
| **5. 生成与导入** | 点击生成并下载；SFI 可通过 AirDrop / 文件导入，SFM 直接导入本地文件。订阅更新时回到页面重新生成导入 |

> [!IMPORTANT]
> 订阅与最后一次配置保存在浏览器 `localStorage`（本地文件刷新后需重选），服务端默认不保存订阅文件或日志。如需跨浏览器/命令行复用，可在「生成与导出 → 本地私有预设」将配置保存至 `.local/profile.yaml`（权限 `0600`）或导出 JSON 备份；生成配置与截图可能含节点凭证，禁止提交或公开分享。

## 命令行一键导出（复用 `.local/profile.yaml` 与订阅缓存）

```sh
# 1. 初始化私有预设模板（仅本机使用，.local/ 已被 .gitignore 忽略）
./tools/npmw run export:local -- --init

# 2. 按预设批量导出到 .local/out/（默认复用 .local/cache/subscriptions/ 缓存，权限 0600）
./tools/npmw run export:local

# 3. 需要拉取最新订阅时加 --refresh；临时只出某几端可加 --target
./tools/npmw run export:local -- --refresh
./tools/npmw run export:local -- --target mihomo-script,concord-script
```

- 仅导出 `mihomo-script` / `concord-script` / `stash-stoverride` / `mihomo-provider` 时不拉取订阅节点。
- 预设可与工作台「从 `.local` 读取 / 保存到 `.local`」双向同步，也可在工作台通过「导入 / 导出预设 JSON」备份恢复。

## 兼容性与内核参数

| 类别 | 当前行为 |
| --- | --- |
| **失败与跳过** | 订阅拉取失败、YAML 无效或无可用节点时中止更新并保留上一份配置；工作台与 `local-profile.js` 默认开启**跳过无法转换的节点**（跳过问题节点及依赖链并展示告警，关闭则遇错即停；sing-box CLI 默认严格中止，需加 `--skip-unsupported` 开启） |
| **支持协议** | `ss`（含 AEAD / 2022 / `none` 加密白名单）、`vmess`、`vless`、`trojan`、`hysteria2`、`tuic`、`anytls`、`hysteria`、`socks5`、`http`（含兼容的 `udp`、`mport`、`ech-opts`、`disable-sni`、uTLS `fingerprint`、`xudp`、VLESS `encryption: none`；自定义节点支持自动转换 Clash 格式 `wireguard` 为原生 sing-box `endpoint`；sing-box 1.14 不支持证书 SHA-256 `fingerprint` 固定） |
| **订阅隔离** | 仅读取节点与符合 Mihomo 受限改写条件的 `hosts`；机场自带 DNS、策略组与规则不进入输出 |
| **路由与嗅探** | `53` 劫持与 `853` 拦截前置；其余流量限定 `http`/`tls`/`quic`/`dns` 的 `100ms` 嗅探；代理出口完全不支持 UDP 且 `Block Proxy QUIC` 关闭时自动补 UDP/443 `reject` |
| **TUN / 缓存 / 测速** | `mtu: 1500`、`udp_timeout: 2m`、`prefer_ipv4`/`prefer_ipv6` `fallback_delay: 150ms`；`cache_file` 关闭 `store_fakeip`；规则集约 `24h` 错峰更新；单节点地区省略 `*-Auto`，`urltest` 使用 `cp.cloudflare.com/generate_204`、`interval: 5m`、`tolerance: 80`、`idle_timeout: 15m` |
| **统一 Fake-IP** | 国内、大流量直连与代理域统一 Fake-IP（豁免 `private`、`fakeip_filter`、`apple_siri_*` 与拦截集），本地短路 `HTTPS`/`SVCB` 返回空 `NOERROR`，兼容无公网 IPv6 的 macOS / Windows |
| **客户端差异** | sing-box 官方客户端无隐藏手动地区组能力，工作台仍保留该开关供 Mihomo / Concord / Stash 导出使用并在说明中注明生效范围 |

## 隐私与安全

- 工作台仅监听 `127.0.0.1`；错误/跳过详情只保留来源、原因与节点名称/类型，不回显订阅 URL、配置原文、密码/UUID/私钥或本机路径。
- 网络拉取支持环境变量/系统 HTTP(S) 代理、Fake-IP 域名解析及 `gzip`/`deflate`/`br` 压缩响应。

模板位于 `Config/singboxTemplate*.json`，规则集位于 `Rules/sing-box/`；验证命令见[开发与验证](validation.md)。
