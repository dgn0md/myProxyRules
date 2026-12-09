# 🍎 Apple 路由

按传输用途与服务控制面分流；路由不会改变 Apple 账号地区、设备资格或服务端判定。国区 Apple ID 或云上贵州场景请在客户端切换直连模式。

## 策略组

| 组 | 默认出口 | 用途与边界 |
| --- | --- | --- |
| `Apple Bulk Direct` | `Direct` | 系统更新、App Store、Apple 媒体下载，以及限定的 iCloud 照片/Drive/备份数据面。可手动选代理。 |
| `Siri Ai/Apple Intelligence` | `🇺🇸 United States` | Siri、Apple Intelligence、PCC、中继、国际 iCloud 和部分配置端点；无合格候选时拒绝。 |
| `AppleProxy` | `🇺🇸 United States` | 产品入口、普通 Apple 域名及 `apple_ip` 兜底，可选直连。 |

大流量组由 [apple_bulk_direct.list](../Rules/apple_bulk_direct.list) 维护，包含指定 OS/资源、App Store、Apple TV/iTunes/Apple Music 下载域和 CDN CNAME，及 `blobstore.apple.com`、`p*-content`、`p*-uploadphotosws`、`p*-backupws`、区域存储分片与 `cvws` 等限定 iCloud 数据面。

| 不纳入大流量直连 | 原因 |
| --- | --- |
| `gateway`、`setup`、`drivews`、`ckdatabasews`、`acsegateway` 等 | 控制面或元数据。 |
| `gsa`、`gsas`、`ls`、`gs-loc`、`smoot`、`ocsp2`、`cstat` | 认证、定位、搜索、校验或遥测。 |
| 其余 `icloud-content.com`、`sharedstreams`、Google 存储域及非传输 `.cn` 域 | 保持对应服务组或 Apple 代理边界。 |

Siri 精确域与 CNAME 范围由 [apple_siri_domains.list](../Rules/apple_siri_domains.list)、[apple_icloud_content.list](../Rules/apple_icloud_content.list) 和 [apple_siri_regex.list](../Rules/apple_siri_regex.list) 维护；包括 `gateway.icloud.com`、`setup.icloud.com`、`api-siri-prod.apple.com`、`gateway.fe*.apple-dns.net` 等。产品入口与通用兜底见 [apple_proxy_custom.list](../Rules/apple_proxy_custom.list)、`apple` 和 [apple_cdn_regex.list](../Rules/apple_cdn_regex.list)。完整匹配以规则文件为准。

## DNS 与顺序

| 项目 | 行为 |
| --- | --- |
| 大流量组 DNS | 跟随组首项；默认直连时使用阿里/腾讯 DoH，切为代理时跟随目标组。 |
| 其他 Apple 域名 DNS | 统一使用 Siri 组出口；没有合格 Siri 候选时返回 `name_error`。 |
| 匹配优先级 | 大流量 → Siri → Apple 精确产品域 → 广告 → 通用 Apple 兜底 → 国内规则。 |
| Fake-IP | Siri 精确规则免 Fake-IP；大流量及 AppleProxy 规则不因此自动豁免。 |
| UDP/443 | 默认允许支持 UDP 的代理；出口不支持时按相同条件拒绝回退。开启 `Block Proxy QUIC` 可拒绝代理 QUIC，同时保留直连例外。 |

账号状态、真实出口位置和运营商网络仍需自行实测。参见 [DNS 分工](dns-whitelist.md) 和 [验证说明](validation.md)。
