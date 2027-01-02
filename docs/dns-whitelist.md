# DNS 分工与白名单

[文档首页](../README.md) / DNS 分工与白名单

路由决定连接走向，`nameserver-policy` / `dns.rules` 决定域名解析路径。

## 解析分流概览

```mermaid
flowchart LR
  Q["DNS 查询"] --> B["私网 / 广告 / HTTPDNS / DoH 探测"]
  Q --> N["加密 DNS 引导 / 代理节点域名"]
  Q --> C["显式直连 / 国内集合 / 默认直连 Direct Bulk / MS & FCM"]
  Q --> G["代理服务组 (含 Proxy Bulk 与非传输 Apple 域)"]
  Q --> D["其余普通查询"]
  B --> B1["private: success / 拦截: name_error"]
  N --> N1["阿里 + 腾讯 DoH (IP 引导 / #DIRECT)"]
  C --> C1["阿里 + 腾讯 DoH"]
  G --> G1["Cloudflare + Quad9 DoH (跟随组出口)"]
  D --> D1["Cloudflare + Quad9 DoH (无 ECS, 经 Auto/Proxy)"]
```

## 三端 DNS 架构对比

| 维度 | Mihomo / Concord | sing-box（1.14+） | Stash（`.stoverride`） |
| --- | --- | --- | --- |
| **加密与缓存** | `lru` 缓存，`cache-max-size: 1024` | `cache_capacity: 1024` + `optimistic: 10m` | `dns: #!replace` 隔离原订阅 |
| **Fake-IP 策略** | 按 `fake-ip-filter` 豁免 | 全量非豁免域名统一 Fake-IP；`HTTPS`/`SVCB` 短路空 `NOERROR` | 仅对 `behavior: domain` 集应用 `fake-ip-filter` |
| **解析出口绑定** | 支持 `#GroupName` / `#DIRECT` | Fake-IP 还原域名后由目标出口解析 | `follow-rule: true` + 顶部 DoH 规则；`proxy-server-nameserver` 直连阿里/腾讯 |
| **特殊规则处理** | 原生 `domestic_cn`、`*_noncn` 与正则集 | 原生 `logical` 与 `.srs` | 自维护 `Rules/*.list` 静态域内联抽取为 `*_dns`（仅覆盖 `DOMAIN`/`DOMAIN-SUFFIX`，不含正则/关键字/`AND`，如 `apple_siri_regex`、`apple_location` 动态项、`direct_bulk` 正则项与 `domestic_media_custom` 正则项；`nameserver-policy` 中的 `*_noncn` 不排除 `.cn`）；`category-cn-expat`、`category-stun` 与 `geolocation-!cn` 前置于 `cn`；`dns_domestic_cdn` 因上游仅发布 `classical` 而不在 `nameserver-policy` 中生效（仍路由直连）；Stash 覆写剔除每条代理规则的 UDP/443 回退拒绝且不生成 `proxy-server-nameserver-policy` |

## 解析器分工

| 查询范围 | 默认解析方式 |
| --- | --- |
| 加密 DNS 端点引导 | 阿里/腾讯 IP DoH |
| 代理节点域名 | 阿里/腾讯 DoH `#DIRECT` |
| 链式落地节点域名（`Chain Proxy` 开启） | Cloudflare / Quad9 HTTPS DoH 经 `Chain Relay`（Mihomo / Concord；sing-box 因 `outbound.domain_resolver` 仅接受单个 server tag 使用所选主海外 DoH 且仍设 `detour: 'Chain Relay'`；Stash 无 `proxy-server-nameserver-policy` 仍使用 `proxy-server-nameserver`；IP 节点不生成） |
| 显式直连、国内集合、生成期首项为 `Direct` 的 `Direct Bulk` / 可直连服务组 | 阿里/腾讯 DoH |
| `Microsoft` / `Google FCM` 指定集合 | 阿里/腾讯 DoH（`Game Services` 先于 `Microsoft`，防止游戏域与 Steam Azure Blob 误走国内 DoH） |
| 其他代理服务组（含 `Proxy Bulk`） | Cloudflare / Quad9 HTTPS DoH，跟随对应策略组 |
| 非下载/上传传输类 Apple 域名 | 经 `Siri AI` 组（`Apple Location` 首项设为 `REJECT` 时，Mihomo / Concord / sing-box 对完整集合返回 `name_error` / `NXDOMAIN`；Stash 仅对 `apple_location_dns` 内的静态域名返回 `name_error`） |
| 其他普通查询 | Cloudflare / Quad9 HTTPS DoH（无 ECS），经 `Auto (ex CN,HK)` / `Proxy` |
| 私网 / 拦截集合 | 私网 `rcode://success`；广告、HTTPDNS、DoH 探测 `rcode://name_error` |

## 大流量组 DNS

| 策略组 | 默认首项 | DNS 行为 | 运行期切换影响 |
| --- | --- | --- | --- |
| `Direct Bulk` | `Direct` | 生成期首项为 `Direct` 时走阿里/腾讯 DoH；否则随目标组出口 | 切换代理后 Fake-IP 由远端解析；`fakeip_filter` 与非 `A`/`AAAA` 不动态重写 |
| `Proxy Bulk` | `Proxy-Auto` | 无 `Direct`，固定经 Cloudflare / Quad9 HTTPS DoH（`#Proxy Bulk`） | 不受 `Block Proxy QUIC` 豁免 |

## DNS policy 匹配顺序

| 顺序 | 匹配范围 |
| --- | --- |
| 1 | 私网与 `use-application-dns.net` |
| 2 | `Direct Bulk` → `Apple Location` → `Siri AI` → Apple 精确产品域 / Apple TV / Apple proxy → 广告 / HTTPDNS |
| 3 | `Proxy Bulk` → 前置直连 / Wi-Fi Calling（`wificalling_us` 免 Fake-IP，跟随地区出口）与服务组 → 通用 Apple 兜底 |
| 4 | `dns_domestic_cdn` → `geolocation-cn` → `domestic_cn` |
| 5 | `category-stun`（`Auth/STUN`，关闭时 `Proxy`）→ `geolocation-!cn` → 默认解析器 |

- `Direct Domestic Services` 控制国内前置直连、`geolocation-cn` 路由以及 `domestic_cn` 路由与 DNS policy；关闭时保留 `geolocation-cn` 的 DNS policy。
- `dns_domestic_cdn`、`Direct Bulk` 与 `Proxy Bulk` 不受该开关控制。

## 安全边界

| 约束 | 说明 |
| --- | --- |
| **无 `direct-nameserver`** | IP 兜底直连不切换国内 DNS，海外解析失败不静默回退国内 |
| **海外无 ECS 双 DoH** | 默认 Cloudflare + Quad9（禁默认 `dns.google` / `dns11.quad9.net`）；节点服务端自身 DNS 仍需自行确认 |
| **严格加密校验** | 拒绝明文 DNS、`system`/`dhcp` 与 `skip-cert-verify`，不继承机场 DNS |
| **端口接管与探测拦截** | 接管 TCP/UDP 53、拒绝 853 DoT/DoQ、拦截浏览器 DoH 探测 |
| **联动检查** | 调整或删除 provider 时同步检查 `rules`、`fake-ip-filter`、`nameserver-policy` 与内联依赖 |

参见 [Apple 路由](apple-routing.md)与[开发与验证](validation.md)。
