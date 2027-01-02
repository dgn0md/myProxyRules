# Apple 路由

[文档首页](../README.md) / Apple 路由

Apple 流量按传输数据面、Siri 与产品服务分层处理。国区 Apple ID 或云上贵州场景请在客户端切换为**直连模式**。

## 分层路由流程

```mermaid
flowchart TD
  A["Apple 流量"] --> B{"纯数据面下载/上传?"}
  B -->|是| B1["Direct Bulk (默认 Direct, 国内 DoH)"]
  B -->|否| L{"Apple CoreLocation 定位?"}
  L -->|是| L1["Apple Location (免 Fake-IP, 优先 US, 可选 Direct/REJECT)"]
  L -->|否| C{"Siri / PCC / 中继 / 控制面?"}
  C -->|是| C1["Siri AI (免 Fake-IP, 优先 US, 含双自动组与全部地区组)"]
  C -->|否| D{"精确产品域 / Apple TV?"}
  D -->|是| D1["Apple Services (先于 AdBlock)"]
  D -->|否| E["AdBlock 过滤后 → 通用 apple / apple_cdn_regex / apple_ip → Apple Services"]
```

## 策略组

| 策略组 | 默认选择 | 范围 |
| --- | --- | --- |
| `Direct Bulk` | `Direct` | Apple 分段覆盖系统更新、App Store、Apple 媒体传输及限定 iCloud 数据面；可手选代理 |
| `Apple Location` | 优先美国地区组 | CoreLocation 定位（`gs-loc*`、`cl[0-9]+*`、`iphone-ld*`）及 `gsp*`/`gspe*.ls.apple.com`（含 `-cn` 与 CDN CNAME）；先于 `Siri AI`、`Apple Services` 与 `AdBlock`，免 Fake-IP，内置 `Direct` 与 **`REJECT`**（Mihomo / Concord / Stash 可在组内直接切 `REJECT` 屏蔽辅助定位与地图定位瓦片；sing-box `1.14+` 因移除 `block` outbound 不在 selector 内置 `REJECT`，但在工作台 / `groupDefaults` 设为 `REJECT` 时会转为路由 `action: "reject"` 与 DNS `NXDOMAIN`）。严格保留 `gspe1-ssl.ls.apple.com`（`/pep/gcc` 国家代码检测）与 `configuration.ls.apple.com` 归 `Siri AI`；切 `REJECT` 时 Apple Maps 瓦片与资源将受影响 |
| `Siri AI` | 优先美国地区组 | Siri、Apple Intelligence、PCC、中继、国际 iCloud 与配置端点；含 `Proxy-Auto`、`Auto (ex CN,HK)` 与全部地区组（`Chain Proxy` 开启时 `Chain Exit` 紧随双自动组、位于地区组前） |
| `Apple Services` | 优先美国地区组 | Apple 产品入口、通用 Apple 域名及 `apple_ip` 兜底；可选 `Direct`，缺美国回退 `Auto (ex CN,HK)` → `Proxy-Auto` |

> [!NOTE]
> 默认值为生成期初始选择；客户端已保存选择可能覆盖默认值，地区标签不代表实际出口位置。

## 大流量传输边界（`direct_bulk.list` Apple 段）

| 纳入直连数据面 | 严格排除（保留代理 / Siri 边界） |
| --- | --- |
| OS 与资源更新、App Store 安装包 | `gateway`、`setup`、`drivews`、`ckdatabasews`、`acsegateway`（控制面/元数据） |
| Apple TV / iTunes / Apple Music 音视频分发 | `gsa`、`gsas`、`ls`、`gs-loc`、`smoot`、`ocsp2`、`cstat`（认证/定位/搜索/校验/遥测） |
| `is[0-9]*(-ssl)?.mzstatic.com`、`a[0-9]+`、`s[0-9]*` 及 CDN CNAME | 其余 `icloud-content.com` 子域与 `sharedstreams` |
| `blobstore.apple.com`、`p*-content`、`p*-uploadphotosws`、`p*-backupws`、区域分片节点、`cvws.icloud-content.com`、`cvws.apple-dns.net` | `gcs-*.content-storage-*.googleapis.com`（归 `Proxy Bulk`）及非传输 `.cn` 域 |

## 规则集构成

| 归属 | 规则集 |
| --- | --- |
| **定位独立分组** | [`apple_location.list`](../Rules/apple_location.list)（`gs-loc.apple.com`、`gs-loc-cn.apple.com`、`cl1–cl5.apple.com`、`cl2-cn.apple.com`、`cl4-cn.apple.com`、`iphone-ld.apple.com` 及 `gsp*`/`gspe*.ls.apple.com` 与对应 CDN CNAME；排除 `gspe1-*` 并保留 `configuration.ls.apple.com` 归 `Siri AI`、`apple-mapkit.com` 归 `Apple Services`） |
| **Siri 与控制面** | [`apple_siri_domains.list`](../Rules/apple_siri_domains.list)、[`apple_icloud_content.list`](../Rules/apple_icloud_content.list)、[`apple_siri_regex.list`](../Rules/apple_siri_regex.list)（含 `gateway.icloud.com`、`setup.icloud.com`、`api-siri-prod.apple.com`、`devicecheck.apple.com`、`appattest.apple.com`、`gateway.fe*.apple-dns.net`、`mask*`、`apple-relay*`） |
| **产品入口与通用兜底** | [`apple_proxy_custom.list`](../Rules/apple_proxy_custom.list)、上游 `apple-tvplus`、[`apple_media_regex.list`](../Rules/apple_media_regex.list)、上游 `apple`、[`apple_cdn_regex.list`](../Rules/apple_cdn_regex.list) |

## DNS、Fake-IP 与 QUIC

| 项目 | 行为 |
| --- | --- |
| **大流量组 DNS** | 生成期首项为 `Direct` 时走阿里/腾讯 DoH；运行期切换不重写 policy |
| **其他 Apple 域名 DNS** | 统一经 `Siri AI` 出口（若 `Apple Location` 首项设为 `REJECT`，Mihomo / Concord / sing-box 对完整集合返回 `name_error` / `NXDOMAIN`；Stash `apple_location_dns` 仅覆盖静态域名条目，正则/`AND` 定位域在 DNS 阶段不拦截或免 Fake-IP） |
| **路由优先级** | `Direct Bulk` → `Apple Location` → `Siri AI` → Apple 精确产品域 → `AdBlock` → 通用 Apple 兜底 → 国内规则 |
| **Fake-IP** | `Apple Location` 与 `Siri AI` 精确规则免 Fake-IP；`Direct Bulk` 与 `Apple Services` 不因此豁免 |
| **UDP/443（QUIC）** | 默认放行支持 UDP 的代理（不支持时同条件拒绝）；开启 `Block Proxy QUIC` 时按生成期首项决定 `Direct Bulk` 豁免 |

参见 [DNS 分工](dns-whitelist.md)与[实机检查](validation.md#实际网络检查)。
