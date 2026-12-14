# 功能与默认值

[文档首页](../README.md) / 功能与默认值

本页说明策略组的默认选择、主要开关和配置生成方式。分流功能以 [`Script/mihomoScript.js`](../Script/mihomoScript.js) 为准；Mihomo 静态 YAML 与 [sing-box 全平台模板](sing-box.md)均由同一功能定义生成。

## 默认策略

策略组的默认项是生成配置时的初始选择。客户端保存的历史选择可能优先于该默认值；地区组根据节点名称识别，不检测实际出口位置。

| 策略组                           | 默认选择          | 用途                                                                        |
| -------------------------------- | ----------------- | --------------------------------------------------------------------------- |
| `Apple Bulk`              | `Direct`          | Apple 系统、媒体和限定的 iCloud 传输；详见 [Apple 路由](apple-routing.md)。 |
| `Microsoft Bulk`          | `Direct`          | Windows、Office、Store 下载及经确认的 MCC 地址。                            |
| `Games Bulk`              | `Direct`          | 已列入规则的海外游戏下载 CDN；不包含商店、社区及任天堂下载。                |
| `PikPak Bulk`             | `Direct`          | 限定的 `dl-*` 下载域；控制域仍按 `PikPak` 处理。                            |
| `Siri AI`     | 优先美国地区组    | 只使用合格地区候选；没有候选时为 `REJECT`。                                 |
| `Apple Services`                     | 优先美国地区组    | Apple 产品及通用服务；可选 `Direct`，无美国候选时回退 `Proxy`。             |
| `Google`、`AI`、`TikTok`、`Meta` | 优先美国地区组    | 仅使用合格地区候选；没有候选时为 `REJECT`。                                 |
| `Proxy`                          | `Auto (ex CN&HK)` | 按名称排除大陆和香港节点，保留台湾节点。展开时如无测速候选，省略该组，默认 DNS 改经 `Proxy`。                                    |
| `Microsoft`、`Google FCM`               | `Proxy`           | `microsoft_cn` 默认前置直连；两组有专门的 DNS 处理。                        |

四个大流量组可以分别在客户端选择出口。其 DNS policy 在生成时依据策略组**首项**确定：首项为 `Direct` 时使用国内 DoH。客户端之后切换组内选择不会重新生成 DNS policy；详见 [DNS 分工](dns-whitelist.md#大流量组的-dns)。

## 服务分组

| 类别       | 策略组                                                              |
| ---------- | ------------------------------------------------------------------- |
| 信息与开发 | `Google`、`AI`、`YouTube`、`GitHub`、`Microsoft`、`Google FCM`             |
| 通讯与社交 | `Telegram`、`TikTok`、`X (Twitter)`、`Meta`、`Line`                     |
| 内容与工具 | `Netflix`、`Emby`、`PikPak`、`Spotify`、`BT/PT`、`Game Services`、`EHentai` |
| 交易与赞助 | `Crypto`、`PayPal`、`Patreon`                                       |
| 广告       | `AdBlock`，处理广告与 HTTPDNS 集合                                  |

## 功能开关

开关使用布尔值 `true` 或 `false`。脚本模式在脚本的 `ruleOptionsEnable` 中配置；静态配置的开关位于 `x-myProxyRules.options`，修改后须由构建器重新生成，直接修改该字段不会改变 Mihomo 当前执行的规则。

| 类型       | 默认开启                                                                                                             | 默认关闭                                                                                                                                    |
| ---------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 分流       | 服务组、四个大流量组、`Direct Domestic Services`                                                                     | `Block Proxy QUIC`                                                                                                                          |
| 网络       | `Strict DNS Check`、`TUN`、`Domain Sniffing`、`IPv6`、`Block PCDN`                                                   | `Allow LAN`、`Chain Proxy`                                                                                                                  |
| 节点与分组 | `Manual`、`Auto (ex CN&HK)`、`Region Auto Groups`、`Rate Node Groups`、`Residential Node Group`、`Filter Info Nodes` | `Hide Manual Region Groups`、`All Nodes in Service Groups`、`Filter Low Rate`、`Filter High Rate`、`Prefer IPv4 Nodes`、`Prefer IPv6 Nodes` |

`Direct Domestic Services` 控制 `geolocation-cn`、`domestic_cn`（含 `.cn`、国内通用及已排除出海企业的国内集合）及相关国内直连路由；它不控制 Apple 分流、四个大流量组或常驻的 `dns_domestic_cdn`。关闭后，`geolocation-cn` 路由与 `domestic_cn` 路由及对应 `domestic_cn` DNS policy 移除，但 `geolocation-cn` 的 DNS policy 保留。

`Block Proxy QUIC` 默认关闭；代理出口不支持 UDP 时，同条件的拒绝规则仍会阻止 UDP/443 落入后续直连规则。开启该开关时，首项为 `Direct` 的大流量组在生成配置时进入豁免集合；客户端之后切换组内选择不会动态更新该集合。

策略组开关控制该组的专用路由。必须代理的服务 IP 在关闭对应组时继续使用 `Proxy`。关闭 `Apple Intelligence` 会移除 Siri 专用路由，通用 Apple 域名仍可通过 Siri 选择组解析。

构建器接受已有的开关别名。显式填写标准键时，以它的布尔值为准。若只有多个旧别名，其中任一为 `true` 即启用该开关。生成的 YAML 使用标准键。Bettbox 中 `Apple Intelligence` 开关对应 `Siri AI` 策略组。

| 其他行为   | 说明                                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------- |
| 节点处理   | 过滤公告、补旗并按地区、倍率与家宽分类。展开时消解节点与策略组的重名，并同步修复订阅内的中继引用。                                      |
| 订阅隔离   | 覆写或展开时只处理节点；不继承机场 DNS、路由、策略组与控制面。符合条件的 hosts 可用于改写节点 `server`。 |
| 控制面     | 默认不启用外部控制 API，也不自动下载 Web UI。                                                            |
| TUN 与嗅探 | 默认使用 `mips` 栈；HTTP、TLS 和 QUIC 嗅探可为纯 IP 连接补充域名，不解密 HTTPS。                         |
| 自动测速   | 使用 Apple HTTPS 测速地址，期望状态 `200`；间隔 600 秒，自动选择组容差为 50 毫秒。                       |
| IP 偏好    | `Prefer IPv4 Nodes` 和 `Prefer IPv6 Nodes` 同时开启时均不应用；自定义及直连节点不受影响。                |

## 配置模式

| 模式      | 输入                                    | 节点处理与更新                                              |
| --------- | --------------------------------------- | ----------------------------------------------------------- |
| 脚本覆写  | 含 `proxies` 的订阅与 `mihomoScript.js` | 客户端执行 `main(config)`，处理实际节点与符合条件的 hosts。 |
| 静态 YAML | `proxy-providers.Subscription.url`      | 内核直接拉取订阅；生成时看不到远端节点名或机场 hosts。      |
| Stash 覆写 | 已有订阅 + `Config/myProxyRules[.cdn].stoverride` | 直接叠加在已有订阅上，以 `#!replace` 隔离原 DNS/策略组/规则，通过 `include-all` 汇聚订阅节点；不提供本地开关/订阅编译，也不改写机场 `hosts`。 |
| 本地展开  | 选项 YAML 与已解析的订阅 YAML           | 处理实际节点与符合条件的 hosts；订阅变化后需要重新展开。    |

### 修改静态配置的开关

1. 获取项目仓库并[初始化环境](validation.md#准备环境)，将 `Config/mihomoConfig.yaml` 复制到 `.local/settings.yaml`。
2. 编辑副本中的 `x-myProxyRules.options`，按需填写 `proxy-providers.Subscription.url`。
3. 运行以下命令，然后在客户端导入生成的 `.local/my-config.yaml`：

```sh
./tools/nodew tools/build.js --settings .local/settings.yaml --output .local/my-config.yaml
```

配置副本和生成结果可能包含订阅地址或自定义节点，不要提交或分享。

### 在本地展开订阅

本地展开示例：先将含 `proxies` 的订阅 YAML 保存到 `.local/subscription.yaml`，再运行：

```sh
./tools/nodew tools/build.js --settings Config/mihomoConfig.yaml --subscription .local/subscription.yaml --output .local/expanded.yaml
```

生成文件包含实际节点，只能保存在 `.local/` 或显式指定的仓库外临时目录，不要提交或分享。静态配置中的旧键 `x-myClashRules` 需要迁移为 `x-myProxyRules`。

若要直接将同一份 Clash/Mihomo YAML 订阅展开为 **sing-box 1.14+** 完整配置（支持 `--cdn`、`--mixed-port` 与 `--settings`），可执行：

```sh
./tools/nodew tools/build-singbox.js --subscription .local/subscription.yaml --output .local/singbox-expanded.json --cdn
```

详细用法与协议支持见 [sing-box 全平台适配](sing-box.md)。

有关构建工具和验证命令，参见[开发与验证](validation.md)。
