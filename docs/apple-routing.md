# Apple 路由

[文档首页](../README.md) / Apple 路由

Apple 流量按传输用途、Siri 与产品服务分别处理。路由配置不会改变 Apple 账号地区、设备资格或服务端判定。国区 Apple ID 或云上贵州场景，请在客户端切换直连模式。

## 策略组

| 策略组                       | 默认选择       | 范围                                                                                              |
| ---------------------------- | -------------- | ------------------------------------------------------------------------------------------------- |
| `Direct Bulk`          | `Direct`       | 统一大流量直连组；Apple 部分覆盖系统更新、App Store、Apple 媒体传输，以及限定的 iCloud 照片、Drive 和备份数据面；可手动选择代理。 |
| `Siri AI` | 优先美国地区组 | Siri、Apple Intelligence、PCC、中继、国际 iCloud 和部分配置端点；仅使用合格地区候选；开启 `Chain Proxy` 时另加 `Chain Exit` / `Proxy-Auto`；没有合格地区候选时默认拒绝。         |
| `Apple Services`                 | 优先美国地区组 | Apple 产品入口、通用 Apple 域名及 `apple_ip` 兜底；可选 `Direct`，无美国候选时回退 `Proxy`。      |

默认值是配置生成时的初始选择。客户端可能恢复已保存的选择，地区标签也不代表实际出口位置。

## 大流量传输边界

[`direct_bulk.list`](../Rules/direct_bulk.list) 的 Apple 分段收录指定的系统与资源更新、App Store 安装包、Apple TV / iTunes / Apple Music 音视频传输，以及相关 CDN CNAME。iCloud 部分仅覆盖 `blobstore.apple.com`、`p*-content`、`p*-uploadphotosws`、`p*-backupws`、限定区域存储分片和 `cvws` 等数据面。

以下范围不纳入大流量直连：

| 排除范围                                                                        | 原因                              |
| ------------------------------------------------------------------------------- | --------------------------------- |
| `gateway`、`setup`、`drivews`、`ckdatabasews`、`acsegateway` 等                 | 控制面或元数据。                  |
| `gsa`、`gsas`、`ls`、`gs-loc`、`smoot`、`ocsp2`、`cstat`                        | 认证、定位、搜索、校验或遥测。    |
| 其他 `icloud-content.com` 子域、`sharedstreams`、Google 存储域和非传输 `.cn` 域 | 保持对应服务组或 Apple 代理边界。 |

## Siri 与通用 Apple 服务

Siri 精确域与 CNAME 由 [`apple_siri_domains.list`](../Rules/apple_siri_domains.list)、[`apple_icloud_content.list`](../Rules/apple_icloud_content.list) 和 [`apple_siri_regex.list`](../Rules/apple_siri_regex.list) 维护，包含 `gateway.icloud.com`、`setup.icloud.com`、`api-siri-prod.apple.com`、`gateway.fe*.apple-dns.net` 等范围。

产品入口与通用兜底在 Mihomo / Concord / sing-box / Stash 四端统一使用 [`apple_proxy_custom.list`](../Rules/apple_proxy_custom.list)、上游 `apple-tvplus`、`apple_media_regex.list`、上游 `apple` 集合及 [`apple_cdn_regex.list`](../Rules/apple_cdn_regex.list)（已移除含全球 CA `digicert.com` 的第三方 `AppleProxy.yaml`）。完整匹配以规则文件和上游集合为准。

## DNS、Fake-IP 与优先级

| 项目                | 行为                                                                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 大流量组 DNS        | 配置生成时根据组首项决定；默认首项为 `Direct`，使用阿里/腾讯 DoH。客户端切换组内选择不会动态重写 policy。                                       |
| 其他 Apple 域名 DNS | 使用 Siri 组出口；没有合格 Siri 候选时返回 `name_error`。                                                                                       |
| 路由优先级          | Apple 大流量 → Siri → Apple 精确产品域 → 广告 → 通用 Apple 兜底 → 国内规则。                                                                    |
| Fake-IP             | Siri 精确规则免 Fake-IP；大流量和 Apple Services 规则不因此自动豁免。                                                                               |
| UDP/443             | 默认允许支持 UDP 的代理；出口不支持时按相同条件拒绝回退。开启 `Block Proxy QUIC` 时，大流量组的豁免依据生成时的组首项，不随客户端选择动态变化。 |

有关解析顺序和运行时切换的限制，参见 [DNS 分工](dns-whitelist.md)。设备、账号与运营商网络仍需[实机检查](validation.md#实际网络检查)。
