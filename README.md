# myProxyRules

面向 Mihomo 与 sing-box 的全量覆写与分流配置。项目按服务选择出口，为 DNS 配置对应的解析路径，并将适合大文件传输的流量交给独立策略组。

[开始使用](#开始使用) · [sing-box 全平台指南](docs/sing-box.md) · [功能与默认值](docs/feature-matrix.md) · [Apple 路由](docs/apple-routing.md) · [DNS 分工](docs/dns-whitelist.md) · [开发与验证](docs/validation.md)

---

## 选择接入方式

| 方式                | 适用场景                                                                         | 入口                                                                                                                                                                                             |
| ------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Mihomo 脚本覆写** | 客户端支持执行 `main(config)`，需要处理订阅中的实际节点及符合条件的节点 hosts。  | [Raw 脚本](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/mihomoScript.js) · [CDN 脚本](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/mihomoScript.cdn.js)     |
| **Mihomo 静态配置** | 使用 Mihomo 通过 HTTP provider 拉取节点订阅。                                    | [Raw 配置](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Config/mihomoConfig.yaml) · [CDN 配置](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Config/mihomoConfig.cdn.yaml) |
| **sing-box 全平台** | iOS/iPadOS (SFI)、macOS (SFM/CLI)、Windows/Android，支持**本地一键转换 Clash YAML** 或通过 Sub-Store 注入节点。 | [本地转换与使用指南](docs/sing-box.md) · [Raw 模板](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Config/singboxTemplate.json) · [Sub-Store 脚本](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/substoreSingbox.js)（[CDN 模板](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Config/singboxTemplate.cdn.json) · [CDN 脚本](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/substoreSingbox.cdn.js)） |

两种方式共享同一套分流功能，但节点处理能力不同。需要在本地将订阅展开为完整配置时，参见[配置模式](docs/feature-matrix.md#配置模式)。

## 开始使用

### 使用脚本覆写

1. 在支持 `main(config)` 的 Mihomo 客户端中，先导入包含节点的订阅。
2. 导入上方的 Raw 或 CDN 脚本，并将其应用到该订阅。具体入口名称因客户端而异。
3. 启用配置后，在策略组中检查节点和服务出口。需要调整默认开关时，参见[功能开关](docs/feature-matrix.md#功能开关)。

脚本仅使用订阅的节点信息；符合条件的 hosts 映射可用于改写节点地址。订阅中的 DNS、规则与策略组不会被继承。

### 使用静态配置

1. 下载上方的 Raw 或 CDN YAML，在本地副本中找到 `proxy-providers.Subscription.url`。
2. 将该字段的占位地址替换为节点订阅地址，保留同一 provider 的其他配置。
3. 将配置导入 Mihomo 客户端并启用。关闭客户端额外的 DNS 覆写；需要接管系统流量时，按客户端要求启用 TUN。
4. 检查订阅是否更新成功，以及策略组中是否出现可用节点。

静态 provider 由内核拉取订阅，生成配置时无法读取远端节点名或机场 hosts。`x-myProxyRules` 是构建选项，不会由 Mihomo 直接执行；更改开关后需要重新生成配置。不要提交包含真实订阅地址的配置副本。

### 使用 sing-box（Clash YAML 本地转换 / Sub-Store）

- **本地一键转换 Clash YAML**（免 Sub-Store / Docker）：将机场订阅保存为 `.local/subscription.yaml`，运行以下命令生成完整 `.json` 后通过 AirDrop / iCloud 导入 SFI/SFM（桌面端需本地代理可加 `--mixed-port 7890`）：
  ```sh
  ./tools/nodew tools/build-singbox.js --subscription .local/subscription.yaml --output .local/singbox-expanded.json --cdn
  ```
- **Sub-Store 远程自动更新**：在 Sub-Store 文件管理关联 `singboxTemplate.json` 并挂载 `substoreSingbox.js#name=你的订阅名&type=0`。详细参数与协议支持参见 [sing-box 全平台适配](docs/sing-box.md)。

## 默认行为

- **服务分流**：Google、AI、GitHub、Microsoft 等服务使用独立策略组；节点按名称整理为地区、倍率和家宽分组。
- **大流量传输**：Apple、Microsoft、海外游戏和 PikPak 分别设有大流量组，默认选择 `Direct`；控制面仍按各自服务规则处理。
- **DNS 分工**：国内直连集合使用阿里/腾讯 DoH，代理服务的解析按配置选择出口；普通查询使用 Cloudflare/Google DoH。
- **Apple 服务**：Siri / Apple Intelligence、Apple 产品服务和限定的大流量传输分别处理。没有合格的 Siri 地区候选时，相应请求会被拒绝。

国区 Apple ID 或云上贵州场景，请在客户端切换直连模式。地区标签来自节点名称，不代表实际出口位置；规则也不能保证账号资格、所有设备流量被接管或零 DNS 泄漏。

## 文档

**使用与配置**

- [sing-box 全平台适配](docs/sing-box.md)：Clash YAML 一键转 sing-box、Sub-Store 参数与 `.srs` 规则集。
- [功能与默认值](docs/feature-matrix.md)：策略组、开关和三种配置模式。
- [Apple 路由](docs/apple-routing.md)：传输、Siri 和产品服务的分流边界。
- [DNS 分工与白名单](docs/dns-whitelist.md)：解析器、匹配顺序和安全边界。
- [Windows MCC 缓存 IP](docs/mcc-ip.md)：观察缓存地址、逐批确认和故障处理。

**开发与维护**

- [规则来源与优先级](docs/rule-sources.md)：上游集合、自维护规则和匹配顺序。
- [开发原则](docs/development-principles.md)：规则维护、精确例外和回归要求。
- [开发与验证](docs/validation.md)：验证命令、覆盖范围和实际网络检查。
- [测试说明](Test/README.md)：测试套件及样本要求。

贡献前请阅读[仓库维护约定](AGENTS.md)。

## 来源与许可

代码最初基于 [AIsouler/MyClash](https://github.com/AIsouler/MyClash/commit/4861619be366c7bacabfed6d581bb8c450de1ca1)，现独立维护；版权与 MIT 许可见 [LICENSE](LICENSE) 和[上游许可证](docs/upstream/LICENSE)。

策略组及地区图标来自 [Qure-Style-SVG](https://github.com/aaANDkk/Qure_Style_SVG)，由计划任务同步；上游版本见 [REVISION](Icons/upstream/REVISION)。图标集包含多种来源，Qure 参考及重绘素材保留 Koolson/Qure 署名，仅供学习交流，不用于商业盈利；详见[第三方说明](Icons/upstream/THIRD_PARTY_NOTICES.md)及[许可文本](Icons/upstream/licenses/)。品牌名称及标志归各自权利人所有，代码许可不取代图标许可。
