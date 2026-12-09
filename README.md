# myProxyRules

面向 **Mihomo** 的全量覆写脚本与静态配置：按服务选择出口，让 DNS 跟随分流，并为大文件传输提供独立直连选择。

## ✨ 功能一览

| 功能 | 默认行为 | 了解更多 |
| --- | --- | --- |
| 🍎 Apple 精细分流 | 下载、Siri / Apple Intelligence、其他 Apple 服务分组；Siri 无合格出口时拒绝 | [Apple 路由](docs/apple-routing.md) |
| 📦 大流量传输 | Apple、Microsoft、海外游戏、PikPak 四组分别控制，默认直连 | [功能与默认值](docs/feature-matrix.md) |
| 🌐 DNS 跟随出口 | 国内白名单走阿里/腾讯 DoH；代理服务跟随策略组；默认使用境外加密 DNS | [DNS 分工](docs/dns-whitelist.md) |
| 🧭 动态服务分流 | 国内厂商排除上游标注的海外子集；Google、AI、GitHub 等服务独立选线 | [规则来源](docs/rule-sources.md) |
| 🧹 节点整理 | 过滤公告、补旗、去重，按地区、倍率与家宽分类；机场配置只接管节点 | [功能与默认值](docs/feature-matrix.md) |
| 🪟 Windows 下载 | 经确认的 MCC 缓存 IP 可进入 Microsoft 大流量组 | [MCC 向导](docs/mcc-ip.md) |

## 🚀 开始使用

| 方式 | 下载 | 如何使用 |
| --- | --- | --- |
| 脚本覆写 | [Raw](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/mihomoScript.js) · [CDN](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/mihomoScript.cdn.js) | 在支持 `main(config)` 的 Mihomo 客户端导入脚本，覆写包含节点的订阅。 |
| 静态配置 | [Raw](https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Config/mihomoConfig.yaml) · [CDN](https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Config/mihomoConfig.cdn.yaml) | 填写 `proxy-providers.Subscription.url` 后导入；内核直接更新订阅。 |

脚本覆写会处理实际节点及符合条件的节点 hosts；静态 provider 无法在构建期读取远端节点名或机场 hosts。需要本地展开时，见[配置模式](docs/feature-matrix.md#配置模式)。规则 provider 每 24 小时更新；脚本和配置由 GitHub Actions 验证并生成。

> 国区 Apple ID 或云上贵州场景，请在客户端切换直连模式。地区标签按节点名称识别，不代表实际出口位置；代理和 DNS 规则也不能保证账号资格、所有设备流量接管或“零泄漏”。

## 📚 文档

| 用户指南 | 开发与维护 |
| --- | --- |
| [功能与默认值](docs/feature-matrix.md) · [Apple 路由](docs/apple-routing.md) | [开发原则](docs/development-principles.md) · [验证说明](docs/validation.md) |
| [DNS 分工](docs/dns-whitelist.md) · [MCC 向导](docs/mcc-ip.md) | [规则来源](docs/rule-sources.md) · [测试说明](Test/README.md) |

贡献前请阅读 [仓库维护约定](AGENTS.md)。

## 📜 来源与许可

代码最初基于 [AIsouler/MyClash](https://github.com/AIsouler/MyClash/commit/4861619be366c7bacabfed6d581bb8c450de1ca1)，现独立维护；版权与 MIT 许可见 [LICENSE](LICENSE) 和 [上游许可证](docs/upstream/LICENSE)。

策略组及地区图标来自 [Qure-Style-SVG](https://github.com/aaANDkk/Qure_Style_SVG)，由计划任务同步；上游版本见 [REVISION](Icons/upstream/REVISION)。图标集包含多种来源，Qure 参考及重绘素材保留 Koolson/Qure 署名，仅供学习交流，不用于商业盈利；详见[第三方说明](Icons/upstream/THIRD_PARTY_NOTICES.md)及[许可文本](Icons/upstream/licenses/)。品牌名称及标志归各自权利人所有，代码许可不取代图标许可。
