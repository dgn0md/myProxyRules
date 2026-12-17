# 本地配置工作台（Mihomo / Concord / sing-box / Stash）

[文档首页](../README.md) / 本地配置工作台

在 Mac 或 Windows 上运行本地工作台，合并一个或多个 Clash / Mihomo YAML 订阅，按需配置多地区 `Cloudflare WARP` 出口池、功能开关与服务组默认出口，并在浏览器中导出 6 种客户端格式：

| 导出格式 | 适用客户端 | 说明 |
| --- | --- | --- |
| `sing-box-config.json` | sing-box `1.14+`（SFI / SFM / SFA） | 全量本地节点 + 原生 `.srs` 规则集；WARP 通过 `endpoints`（WireGuard）接入。 |
| `mihomoScript.custom.js` | Mihomo（Clash Verge Rev / Party 等） | 含定制开关、`warpProfiles` 与 `groupDefaults` 的 Mihomo 覆写脚本。 |
| `concordScript.custom.js` | Concord（FlClash v0.9.6+） | 同源定制覆写脚本；自动选优组使用原生 `smart`，移除不兼容字段并展开 QUIC 逻辑规则。 |
| `mihomo-config.yaml` | Mihomo 命令行 / GUI 全量导入 | 已将当前订阅节点与 WARP WireGuard 节点展开的完整 YAML（含订阅内节点）。 |
| `mihomo-provider.yaml` | Mihomo `proxy-providers` 托管模式 | 保留 HTTPS `proxy-providers` 链接与自定义策略/WARP 配置的 YAML。 |
| `myProxyRules.custom.stoverride` | Stash（iOS / macOS） | 自定义规则与策略组覆写，启用 WARP 时通过 `proxies: #!append` 注入节点。 |

项目始终从 `Script/mihomoScript.js` 单一功能源驱动以上全部目标；sing-box 规则集使用原生 `.srs`，请使用与项目锁定版本兼容的最新稳定版客户端。

## 首次启动

1. 下载本项目完整目录并解压到自己的电脑，保留目录中的所有文件。首次安装需要网络，之后节点更新也需要访问相应订阅和规则来源。
2. **Mac**：打开“终端”，输入 `cd `（末尾有一个空格），将项目文件夹拖入终端并按回车；然后运行：

   ```sh
   chmod +x tools/Start-Workbench.command tools/bootstrap-local-environment.sh tools/nodew tools/npmw
   ./tools/Start-Workbench.command
   ```

   Apple Silicon 和 Intel Mac 均有对应的本地工具链。首次运行自动安装项目所需的工具及依赖。

3. **Windows**：打开项目目录中的 `tools` 文件夹，双击 `Start-Workbench.cmd`。首次运行会下载校验过的项目本地工具及依赖；请保持窗口打开。

## 多地区 Cloudflare WARP 出口池与防错位策略

1. 在工作台 **Cloudflare WARP** 页面开启总开关并添加按地区命名的 WireGuard 配置卡片（支持直接粘贴 `wgcf-profile.conf` 离线解析私钥、IPv4/IPv6、Reserved 与 `162.159.192.1` 端点），每个地区需使用独立私钥与支持 UDP 的机场地区中继组（`relay`）。
2. **`AI`、`Google`、`Meta` 严格防错位模式**：这 3 个服务组默认及 WARP 候选仅使用合规地区组及对应的合规地区 WARP 出口，不暴露无地区过滤的 `Cloudflare WARP` 总入口，也不包含 HK/MO/CN/RU/BY/CU/IR/KP/Crimea/Donetsk/Luhansk 等非合规中继与 WARP 出口；开启 `Chain Proxy` 时额外提供 `Chain Exit` / `Proxy-Auto` 覆盖入口。
3. **`Siri AI` 保持纯净**：`Siri AI` 的 WARP 候选仅限合规地区，不混入非合规 WARP 出口，以保障 PCC、Private Relay 与 Apple DNS 稳定性；开启 `Chain Proxy` 时额外提供 `Chain Exit` / `Proxy-Auto`。
4. **其他服务组与大流量直连组**：`TikTok` 及其他常规服务组与 4 个大流量直连组在开启 `Cloudflare WARP` 时同时获得 `Cloudflare WARP` 总入口与全部启用地区 WARP 出口，可在出口池与各服务组默认项之间自由切换。
5. **sing-box `1.14+` 原生映射**：WARP 通过 WireGuard `endpoints`（经机场地区组 `detour`）实现；当 `peer` 为 IP 字面量（如 `162.159.192.1`）时使用绑定对应 WARP 端点 `detour` 的 `dns_warp_<id>` 加密 HTTPS 解析，当 `peer` 为域名时使用 `dns_cn` 引导解析，且当开启全局 IPv6 开关为关闭时省略 `ipv6` 地址前缀。
4. 在同一台电脑的浏览器打开 **http://127.0.0.1:18847/**。该地址只在本机有效；终端或命令窗口保持打开，按 `Ctrl+C` 停止。

## 添加订阅并生成

1. 在“订阅”页面添加一个或多个来源，填写容易辨认的名称，再输入 HTTPS 订阅地址，或选择已下载的 Clash/Mihomo YAML 文件。可逐个启用或停用来源。
2. 在分类工作台中调整服务组开关、各组默认出口、DNS、网络与节点处理选项；需要桌面代理端口时填写 mixed 端口。填写后，关闭 `Allow LAN` 会监听 `127.0.0.1`，开启时会监听 `::`。若开启 `Automation Isolation` 并配置自动化隔离端口（默认 `7891`），Mihomo / Concord / sing-box 会同时启用无歧义测试进程识别、纯 API Key 端点（`ai_api_automation`）分流及仅监听 `127.0.0.1` 的 `automation-in` 入站（Stash `.stoverride` 保留 `ai_api_automation` 域名隔离，并自动省略多端口入站与进程路径正则）。国内加密 DNS 默认同时启用阿里 + 腾讯 DoH 并行竞速，海外加密 DNS 默认同时启用 Cloudflare + Google DoH 并行竞速，均支持多选且至少保留 1 项。
3. 点击生成，检查结果与提示，然后下载 JSON。所有启用来源必须成功拉取且节点可转换，才会生成新配置。同名节点都保留并标明来源，链式引用与受限的 hosts 地址改写只在各自来源内生效。
4. **SFM**：在配置管理中选择本地文件导入下载的 JSON 并启用。**SFI**：通过 AirDrop 或“文件”将 JSON 传到 iPhone/iPad，在 SFI 中新建本地配置并导入文件。具体按钮名称可能随客户端版本变化。
5. 更新时回到同一浏览器，手动重新生成、下载并再次导入；没有后台定时更新，也不提供公网或局域网配置链接。

订阅地址、WARP 私钥、工作台设置与最后一次成功生成的配置保存在本机浏览器存储中；本地文件需在刷新页面后重新选择。清除浏览器站点数据会删除这些记录。生成文件包含节点凭证，应像密码一样保管。订阅和配置不会由工作台保存到服务端文件或日志；网络订阅会由本机进程临时拉取（支持环境变量或系统 HTTP/HTTPS 代理、TUN Fake-IP 场景下的域名解析以及 gzip/deflate/br 压缩响应）。错误响应不回显订阅 URL/原文、粘贴的 wgcf 配置原文、节点凭证或本机绝对路径；本地 `.local/warp/` 自动发现只在 `127.0.0.1` 读取本机忽略目录，设备目录名仅在本机用于区分，仍请勿提交 `.local/` 或分享包含设备名、订阅、节点或私钥的截图。

## 失败与兼容性

- 订阅拉取失败、YAML 无效，或所有启用来源最终均无可用节点时，整个更新停止；页面显示来源、原因与详情，上一份成功配置仍可下载。对于单个节点的不兼容问题（如不支持的协议、证书 SHA-256 `fingerprint` 固定或中转链路失效），工作台默认开启**节点与代理 → 跳过无法转换的节点**：跳过问题节点及依赖它的链式节点并展示黄色告警明细，绝不静默丢弃安全校验；若关闭该开关，则任一节点不兼容即中止更新（与 CLI 默认严格模式一致；CLI 可用 `--skip-unsupported` 开启跳过）。错误或跳过详情只保留必要的来源、原因与节点名称/类型，不回显密码、UUID、私钥或服务器字段；生成配置与节点名称仍可能包含敏感信息，请勿公开分享。
- 目前转换覆盖 `ss`、`vmess`、`vless`、`trojan`、`hysteria2`、`tuic`、`anytls`、`hysteria`、`socks5` 和 `http` 的已实现字段（包含兼容的 `udp`、`mport`、`ech-opts`、`disable-sni`、uTLS `fingerprint`、`xudp`、VLESS `encryption: none`、数值密码及空传输/未启用 TLS 默认字段；sing-box 1.14 不支持证书 SHA-256 `fingerprint` 固定）。无法忠实转换的节点可通过工作台“跳过无法转换的节点”跳过，或在严格模式下停用对应来源后重试。
- 仅使用各来源的节点和符合 Mihomo 受限改写条件的 `hosts`；机场自带 DNS、策略组和分流规则不进入生成结果。默认出口不可用时使用该组允许的后备出口并提示；受限组没有合格候选时拒绝流量。
- 路由将 `53` 端口 DNS 劫持与 `853` 端口拦截前置，其余流量使用限定 `http`/`tls`/`quic`/`dns` 的 `100ms` 嗅探；`tun` 默认使用 `mtu: 1500` 与 `udp_timeout: 2m`，`prefer_ipv4`/`prefer_ipv6` 出口配置 `150ms` `fallback_delay`；`cache_file` 保留规则集与手选组持久化并关闭 `store_fakeip`；远程 `rule_set` 按约 `24h` 错峰更新，单节点地区省略冗余 `*-Auto` 测速组且 `urltest` `idle_timeout` 为 `15m`；当 `Block Proxy QUIC` 关闭且生成结果中的代理出口完全不支持 UDP（如 `udp: false` 或 `http` 节点）时，自动补充对应代理 UDP/443 的 `reject` 快速降级规则。
- DNS 对国内、大流量直连与代理域名统一启用 Fake-IP（仅豁免 `private`、`fakeip_filter`、`apple_siri_*` 与拦截集），并在本地对 `HTTPS`/`SVCB` 查询短路返回空 `NOERROR`：TUN 捕获流量后将 Fake-IP 还原为原始域名交由 `Direct`（内部按 `dns_cn` 与所选 IP 策略拨号）或代理出口远端解析，使同一份开启 `IPv6` 的配置在无公网 IPv6 的 macOS（SFM）与 Windows 环境下也可正常直连国内双栈站点，并激活 `Direct` 下的全部 5 种 IP 策略选择。
- sing-box 官方客户端没有隐藏手动地区组的对应能力，因此该选项在页面中显示但不能启用。配置生成后仍应在自己的设备和网络中验证，特别是实际节点可用性与 DNS 分流。

## 自动化隔离三层边界与脚本调用示例

开启 `Automation Isolation` 后，90% 常见自动化场景无需改代码即可自动隔离：

1. **主通道（TUN / `7890`）· 主账号高敏业务**：浏览器 Web 端 AI、绑定个人订阅账号（OAuth）的 IDE/CLI 编程助手（包括走 `api.anthropic.com` 的 Claude Code）以及风控查验严格的平台（如 `openrouter.ai` / `api.openrouter.ai`）继续走默认通道，使登录态与 `AI` 组所选独享落地 IP（如 `Chain Exit`）保持一致。
2. **零配置自动隔离（第 1 层进程 + 第 2 层纯 API Key 端点）**：
   - 无头浏览器（Playwright / Puppeteer / Selenium / `chrome-headless-shell` / `*driver`）及 `curl`/`wget`/`k6`/`wrk` 等命令行工具自动进入 `Automation` 组（私网与国内照常直连）；
   - `api.openai.com`、`generativelanguage.googleapis.com`、`api.groq.com` 等纯 API Key 推理端点（`Rules/ai_api_automation.list`）直接走 `Automation` 组，无需配任何代理环境变量。
3. **兜底隔离端口（`127.0.0.1:7891`）· 通用 `python`/`node` 脚本**：仅当你用通用 `python3`/`node` 脚本高频请求 `api.anthropic.com` 或抓普通网页时，才需要显式指向 `127.0.0.1:7891`：

```sh
# 仅对单条脚本临时注入隔离端口，不污染全局环境
HTTP_PROXY=http://127.0.0.1:7891 \
HTTPS_PROXY=http://127.0.0.1:7891 \
ALL_PROXY=socks5h://127.0.0.1:7891 \
NO_PROXY=localhost,127.0.0.1,::1 \
python3 batch_eval.py
```

开发者可参考 [开发与验证](validation.md) 执行构建与原生校验。模板文件位于 `Config/singboxTemplate*.json`，规则集位于 `Rules/sing-box/`。
