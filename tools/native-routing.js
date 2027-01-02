'use strict';
// Local HTTP CONNECT probes against real MRS data. All sockets terminate on loopback.
const path = require('node:path');
const net = require('node:net');
const dgram = require('node:dgram');
const assert = require('node:assert/strict');
const { once } = require('node:events');
/** Find a port available to both transports for the core’s mixed listener. */
async function freePort() {
  for (let attempt = 0; attempt < 64; attempt++) {
    const udp = dgram.createSocket('udp4');
    udp.bind(0, '127.0.0.1');
    await once(udp, 'listening');
    const port = udp.address().port;
    const server = net.createServer();
    try {
      server.listen(port, '127.0.0.1');
      await once(server, 'listening');
    } catch (error) {
      if (server.listening) await new Promise((resolve) => server.close(resolve));
      await new Promise((resolve) => udp.close(resolve));
      if (error.code === 'EADDRINUSE') continue;
      throw error;
    }
    await Promise.all([new Promise((resolve) => server.close(resolve)), new Promise((resolve) => udp.close(resolve))]);
    return port;
  }
  throw new Error('Unable to allocate a free loopback TCP/UDP port after 64 attempts');
}
async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}
/** SOCKS and TCP fixtures terminate traffic locally and record probe activity. */
async function createLoopbackFixtures() {
  const sockets = new Set();
  let datagrams = 0;
  const track = (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    return socket;
  };
  const sink = net.createServer((s) => {
    track(s);
    s.resume();
  });
  const sinkPort = await listen(sink);
  const socks = net.createServer((socket) => {
    track(socket);
    let buffer = Buffer.alloc(0),
      stage = 0;
    socket.on('data', function parse(chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      if (stage === 0) {
        if (buffer.length < 2 || buffer.length < 2 + buffer[1]) return;
        buffer = buffer.subarray(2 + buffer[1]);
        socket.write(Buffer.from([5, 0]));
        stage = 1;
      }
      if (stage === 1) {
        if (buffer.length < 5) return;
        const end = buffer[3] === 1 ? 10 : buffer[3] === 4 ? 22 : 7 + buffer[4];
        if (buffer.length < end) return;
        if (buffer[1] === 3) {
          const udp = dgram.createSocket('udp4');
          udp.on('message', () => {
            datagrams++;
          });
          socket.once('close', () => {
            udp.close();
          });
          udp.bind(0, '127.0.0.1', () => {
            const port = udp.address().port;
            socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, port >> 8, port & 255]));
          });
          stage = 2;
          socket.removeListener('data', parse);
          return;
        }
        // Deliberately ignore requested destination: no external packets can leave this fixture.
        const rest = buffer.subarray(end);
        buffer = Buffer.alloc(0);
        stage = 2;
        socket.removeListener('data', parse);
        const target = track(
          net.connect(sinkPort, '127.0.0.1', () => {
            socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
            if (rest.length) target.write(rest);
            socket.pipe(target);
            target.pipe(socket);
          }),
        );
        socket.once('close', () => target.destroy());
        target.once('close', () => socket.destroy());
      }
    });
  });
  const socksPort = await listen(socks);
  return {
    sinkPort,
    socksPort,
    track,
    udpDatagrams: () => datagrams,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await Promise.all([new Promise((r) => sink.close(r)), new Promise((r) => socks.close(r))]);
    },
  };
}
const APPLE_LOCATION_GROUP = 'Apple Location';
const APPLE_AI_GROUP = 'Siri AI';
const APPLE_PROXY_GROUP = 'Apple Services';
const DIRECT_BULK_GROUP = 'Direct Bulk';
const PROXY_BULK_GROUP = 'Proxy Bulk';
// 仅保留精确例外、AND NOT 排除与跨规则集优先级边界用例；普通规则集成员由 native-check.js 动态抽样覆盖。
const CASES = [
  // Apple AI / Siri 精确与内联正则例外（不依赖外部规则集）
  ['mask.icloud.com', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['mask-h2.icloud.com', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['mask-h2.icloud.com.edgekey.net', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['mask.apple-dns.net', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['mask-t.apple-dns.net', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['mask-api.fe.apple-dns.net', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['apple-relay.apple.com', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['apple-relay.cloudflare.com', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['apple-relay.mask.apple-dns.net', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['cp4.cloudflare.com', APPLE_AI_GROUP],
  ['apple-native-relay.apple.com', APPLE_AI_GROUP],
  ['gdmf.apple.com', APPLE_AI_GROUP],
  ['gdmf-ados.apple.com', APPLE_AI_GROUP],
  ['mesu.apple.com', APPLE_AI_GROUP],
  ['mesu-cdn.apple.com.akadns.net', APPLE_AI_GROUP],
  ['mesu.g.aaplimg.com', APPLE_AI_GROUP],
  ['mesu-cdn.origin-apple.com.akadns.net', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['mesu-cdn.origin-apple.com.akadns.net.invalid', 'Direct'],
  ['mesu-china.apple.com.akadns.net', APPLE_PROXY_GROUP],
  ['swallow.apple.com', APPLE_AI_GROUP],
  ['swallow-apple-com.v.aaplimg.com', APPLE_AI_GROUP],
  ['sequoia-apple-com.v.aaplimg.com', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['dejavu-apple-com.v.aaplimg.com', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['gdmf-ados.v.aaplimg.com', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['configuration.apple.com.akadns.net', APPLE_AI_GROUP],
  ['configuration.g.aaplimg.com', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['gateway.icloud.com', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['gateway.fe.apple-dns.net', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['gateway.fe2.apple-dns.net', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['gateway.fe2.apple-dns.net.edgesuite.net', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['gateway.fe3.apple-dns.net', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['gateway.icloud.com.edgesuite.net', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['setup.icloud.com', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['setup.icloud.com.edgesuite.net', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['tis.gateway.icloud.com', APPLE_AI_GROUP],
  ['guzzoni.apple.com', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['guzzoni-apple-com.v.aaplimg.com', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['api-siri-prod.apple.com', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['api-siri-prod.apple.com.edgesuite.net', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['api-siri-prod.apple.com.edgekey.net', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['api-siri-prod.apple.com.akamaized.net', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['api-siri-prod.apple.com.akadns.net', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['siri.v.aaplimg.com', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['api.smoot.apple.com', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['api.smoot.apple.cn', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['smoot-apple-com.v.aaplimg.com', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['bag.itunes.apple.com', APPLE_AI_GROUP],
  ['bag-cdn.itunes-apple.com.akadns.net', APPLE_AI_GROUP],
  ['bag.itunes.g.aaplimg.com', APPLE_AI_GROUP],
  ['configuration.ls.apple.com', APPLE_AI_GROUP],
  ['configuration.ls.apple.com.edgesuite.net', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['configuration.apple.com', APPLE_AI_GROUP],
  ['gs-loc.apple.com', APPLE_LOCATION_GROUP, 'apple_location'],
  ['gs-loc.apple.com.edgesuite.net', APPLE_LOCATION_GROUP, 'apple_location'],
  ['gs-loc-cn.apple.com', APPLE_LOCATION_GROUP, 'apple_location'],
  ['gs-loc-cn.apple.com.akamaized.net', APPLE_LOCATION_GROUP, 'apple_location'],
  ['gsp85-cn-ssl.ls.apple.com', APPLE_LOCATION_GROUP, 'apple_location'],
  ['gsp85-cn-ssl.ls.apple.com.edgesuite.net', APPLE_LOCATION_GROUP, 'apple_location'],
  ['gspe79-ssl.ls.apple.com', APPLE_LOCATION_GROUP, 'apple_location'],
  ['gspe79-ssl.ls.apple.com.edgekey.net', APPLE_LOCATION_GROUP, 'apple_location'],
  ['gspe79-cdn.g.aaplimg.com', APPLE_LOCATION_GROUP, 'apple_location'],
  ['cl4-cn.ls-apple.com.akadns.net', APPLE_LOCATION_GROUP, 'apple_location'],
  ['gspe1-ssl.ls.apple.com', APPLE_AI_GROUP, 'apple_siri_domains'],
  ['gspe1-ssl.ls.apple.com.edgesuite.net', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['gspe1-ssl.ls.apple.com.aaplimg.com', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['gspe19-2-cn-ssl.ls.apple.com', APPLE_LOCATION_GROUP, 'apple_location'],
  ['gspe35-ssl.ls.apple.com', APPLE_LOCATION_GROUP, 'apple_location'],
  ['gspe35-ssl.ls.apple.com.edgekey.net', APPLE_LOCATION_GROUP, 'apple_location'],
  ['ssl.ls.apple.com', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['gspe35-applecdn-cutover.ls-apple.com.akadns.net', APPLE_LOCATION_GROUP, 'apple_location'],
  ['ls-apple.com.akadns.net', APPLE_AI_GROUP, 'apple_siri_regex'],
  ['gspe79-cn-ssl.ls.apple.com', APPLE_LOCATION_GROUP, 'apple_location'],
  ['gspe79-cn-ssl.ls.apple.com.edgesuite.net', APPLE_LOCATION_GROUP, 'apple_location'],
  ['gsp4-cn.ls.apple.com.edgekey.net.globalredir.akadns.net', APPLE_LOCATION_GROUP, 'apple_location'],
  ['cdn-cn.apple-mapkit.com', APPLE_PROXY_GROUP],
  ['cdn-cn1.apple-mapkit.com', APPLE_PROXY_GROUP],
  ['amp-api-edge-lb-cn.itunes-apple.com.akadns.net', APPLE_PROXY_GROUP, 'apple'],
  ['inappcheck-cn.itunes-apple.com.akadns.net', APPLE_PROXY_GROUP, 'apple'],
  ['is-ssl.mzstatic.com-cn-lb.itunes-apple.com.akadns.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['cl2-cn.apple.com', APPLE_LOCATION_GROUP, 'apple_location'],
  ['cl4-cn.apple.com', APPLE_LOCATION_GROUP, 'apple_location'],
  ['cl4-cn.apple.com.w.cdngslb.com', APPLE_LOCATION_GROUP, 'apple_location'],
  ['icloud.com.cn', APPLE_PROXY_GROUP, 'apple'],
  ['cstat.cdn-apple.com', APPLE_PROXY_GROUP, 'apple'],
  // icloud-content.com 区域分片存储节点/cvws 直连 vs 其余后缀及伪后缀边界（同时供 verifyAppleDnsPolicy 复用）
  ['icloud-content.com', APPLE_AI_GROUP],
  ['siri-probe.icloud-content.com', APPLE_AI_GROUP],
  ['edge-013.hkhkg2.icloud-content.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['ussjc1.icloud-content.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['sesto4.icloud-content.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['cvws.icloud-content.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['cvws.apple-dns.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['edge-013.hkhkg2.icloud-content.com.example.test', 'Direct'],
  // Apple 共享 iCloud 精确主机与子域边界
  ['attester.gateway.icloud.com', APPLE_PROXY_GROUP, 'apple'],
  ['routing-probe.fe2.apple-dns.net', APPLE_PROXY_GROUP, 'apple'],
  ['gateway.fea.apple-dns.net', APPLE_PROXY_GROUP, 'apple'],
  ['digicert.com', 'Proxy'],
  ['volcsirius.com', 'Direct'],
  ['www.sjtu.edu.cn', 'Direct'],
  ['csgo.com.cn', 'Direct'],
  ['paypal.com.cn', 'Direct'],
  ['steamcloudsweden.blob.core.windows.net', 'Game Services'],
  ['static.cdninstagram.com', 'Meta'],
  ['clients2.gvt2.com', 'Google'],
  ['gateway.fe2.apple-dns.net.invalid', 'Direct', undefined, APPLE_AI_GROUP],
  ['gateway.fe3.apple-dns.net.invalid', 'Direct', undefined, APPLE_AI_GROUP],
  // AppleProxy 精确例外（未收录于 apple_proxy.yaml）
  ['default.fe2.apple-dns.com', APPLE_PROXY_GROUP],
  ['news-client-search.apple.com', APPLE_PROXY_GROUP],
  ['fitness.apple.com', APPLE_PROXY_GROUP],
  ['sports.apple.com', APPLE_PROXY_GROUP],
  ['books.apple.com', APPLE_PROXY_GROUP],
  ['sf-api-token-service.itunes.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['sf-api-token-service.itunes.apple.com.edgekey.net', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['fpinit.itunes.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['fpinit-us-w.edge-itunes-apple.com.akadns.net', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['fpinit.itunes.g.aaplimg.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['amd-infra.itunes.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['amd-infra-itunes-apple-com.v.aaplimg.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['silverbullet-external.itunes.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['silverbullet-external.itunes.apple.com.akadns.net', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['silverbullet-external-itunes-apple-com.v.aaplimg.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['init.itunes.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['init.itunes.g.aaplimg.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['client-api.itunes.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['entitlements-edge.itunes.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['inappcheck.itunes.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['inappcheck-lb.itunes-apple.com.akadns.net', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['mzstorekit.itunes.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['bookkeeper.itunes.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['search.itunes.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['se-edge.itunes.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['apps.mzstatic.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['apps.mzstatic.com.edgekey.net', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['xp.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['xp.apple.com.edgesuite.net', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['ocsp2.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['ocsp2-lb.apple.com.akadns.net', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['ocsp2.g.aaplimg.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['experiments.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['experiments.g.aaplimg.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['cl1.apple.com', APPLE_LOCATION_GROUP, 'apple_location'],
  ['cl1-cdn.origin-apple.com.akadns.net', APPLE_LOCATION_GROUP, 'apple_location'],
  ['cl2.apple.com.edgekey.net.globalredir.akadns.net', APPLE_LOCATION_GROUP, 'apple_location'],
  ['cl3.apple.com', APPLE_LOCATION_GROUP, 'apple_location'],
  ['cl5-cdn.origin-apple.com.akadns.net', APPLE_LOCATION_GROUP, 'apple_location'],
  ['iphone-ld.apple.com', APPLE_LOCATION_GROUP, 'apple_location'],
  ['iphone-ld.origin-apple.com.akadns.net', APPLE_LOCATION_GROUP, 'apple_location'],
  ['init.gc.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['init.gc-lb.apple.com.akadns.net', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['init.gc.apple.com.akamaized.net', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['init-gc-apple-com.v.aaplimg.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['ontology.health.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['ontology.health.g.aaplimg.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['ontology-health-apple-com.v.aaplimg.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['amp-api.media.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['amp-api-edge.media.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['amp-api-media-lb.apple.com.akadns.net', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['amp-api.music.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['amp-api-edge.music.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['amp-api.podcasts.apple.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['amp-api-edge-lb.itunes-apple.com.akadns.net', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['is1-ssl.mzstatic.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['is9-ssl.mzstatic.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['is1-ssl.mzstatic.com.edgesuite.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['is9-ssl.mzstatic.com.akamaized.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['p156-acsegateway.icloud.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['p999-acsegateway.icloud.com', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['p999-acsegateway.icloud.com.edgesuite.net', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  ['acsegateway.fe2.apple-dns.net.edgesuite.net', APPLE_PROXY_GROUP, 'apple_proxy_custom'],
  // 苹果大流量直连精确例外 vs 普通 apple 规则集边界（含大陆下载 CDN CNAME 与 iCloud 纯数据面上传/备份）
  ['assets.cdn-apple.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['updates.cdn-apple.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['updates.cdn-apple.com.akamaized.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['updates.g.aaplimg.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['updates.cdn-apple.com.w.kunlunsl.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['updates.cdn-apple.com.cdn.dnsv1.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['updates-http.cdn-apple.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['ml.cdn-apple.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['publicassets.cdn-apple.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['swcdn.apple.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['swcdn.apple.com.edgesuite.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['swcdn-cn.apple.com.edgesuite.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['swcdn.apple.com.chinacache.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['appldnld.apple.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['cds.apple.com.akadns.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['iosapps.itunes.apple.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['iosapps.itunes.apple.com.lxdns.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['iosapps-china.itunes.apple.com.edgesuite.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['osxapps.itunes.apple.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['aod.itunes.apple.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['mvod.itunes.apple.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['hls-svod.itunes.apple.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['s.mzstatic.com.edgesuite.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['p31-content.icloud.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['p31-content.fe2.apple-dns.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['p31-content.icloud.com.akadns.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['p42-uploadphotosws.icloud.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['p42-backupws.icloud.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['us-west-2.blobstore.apple.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['dd-cdn.origin-apple.com.akadns.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['gcs-us-00003.content-storage-upload.googleapis.com', PROXY_BULK_GROUP, 'proxy_bulk_cdn'],
  ['p31-ckdatabasews.icloud.com', APPLE_PROXY_GROUP],
  ['p31-drivews.icloud.com', APPLE_PROXY_GROUP],
  ['p42-sharedstreams.icloud.com', APPLE_PROXY_GROUP],
  ['music.apple.com', APPLE_PROXY_GROUP, 'apple'],
  // 微软 / 海外游戏 / PikPak 大流量直连与对应控制域边界
  ['www.microsoft.com', 'Microsoft'],
  ['res.cdn.office.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['software-static.download.prss.microsoft.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['officecdn-microsoft-com.akamaized.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['officecdn.microsoft.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['download.windowsupdate.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['dl.delivery.mp.microsoft.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['download.microsoft.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['msdl.microsoft.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['officecdn.microsoft.com.edgesuite.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['user.auth.xboxlive.com', 'Game Services'],
  ['fe3.delivery.mp.microsoft.com', 'Microsoft'],
  ['onedrive.live.com', 'Microsoft'],
  ['store.steampowered.com', 'Game Services'],
  ['steamcommunity.com', 'Game Services'],
  ['atum.hac.lp1.d4c.nintendo.net', 'Game Services'],
  ['dl.steam.clngaa.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['cache1-sha1.steamcontent.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['st.dl.pinyuncloud.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['steampipe.akamaized.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['xvcf1.xboxlive.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['assets1.xboxlive.cn', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['epicgames-download1.akamaized.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['download.epicgames.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['egdownload.fastly-edge.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['gs2.ww.prod.dl.playstation.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['gs2.ww.prod.dl.playstation.net.edgesuite.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['blzddist1-a.akamaihd.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['level3.ssl.blizzard.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['origin-a.akamaihd.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['ubistatic1-a.akamaihd.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['uplaypc-s-ubisoft.cdn.ubi.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['gamedownloads-rockstargames-com.akamaized.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['gog-cdn.akamaized.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['riotgamespatcher-a.akamaihd.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['valorant.secure.dyn.riotcdn.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['content.cdp.bethesda.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['dl-a10b-probe.mypikpak.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['dl-z01a-probe.mypikpak.net', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['dl-a10b-probe.pikpakdrive.com', DIRECT_BULK_GROUP, 'direct_bulk'],
  ['api-drive.mypikpak.com', 'PikPak'],
  ['access.mypikpak.com', 'PikPak'],
  ['mypikpak.com', 'PikPak'],
  ['dl.google.com', 'Google'],
  ['objects.githubusercontent.com', PROXY_BULK_GROUP, 'proxy_bulk_cdn'],
  ['video.twimg.com', PROXY_BULK_GROUP, 'proxy_bulk_cdn'],
  ['pbs.twimg.com', PROXY_BULK_GROUP, 'proxy_bulk_cdn'],
  ['scontent-lax3-1.xx.fbcdn.net', PROXY_BULK_GROUP, 'proxy_bulk_cdn'],
  ['v16m.tiktokcdn.com', PROXY_BULK_GROUP, 'proxy_bulk_cdn'],
  ['upload.twitter.com', 'X (Twitter)'],
  ['api16-normal-c-useast1a.tiktokv.com', 'TikTok'],
  ['audio-ak-spotify-com.akamaized.net', 'Spotify'],
  // AI 优先于 Google（避免 Google AI 域名被 Google 组截胡）与补充 AI 端点及 CDN CNAME 正则
  ['gemini.google.com', 'AI', 'ai'],
  ['aistudio.google.com', 'AI', 'ai'],
  ['antigravity.google', 'AI', 'ai'],
  ['openai-api.arkoselabs.com', 'AI'],
  ['challenges.cloudflare.com', 'Auth/STUN', 'auth_custom'],
  ['dash.cloudflare.com', 'Proxy'],
  ['login.auth0.com', 'Auth/STUN', 'auth_custom'],
  ['api.workos.com', 'Auth/STUN', 'auth_custom'],
  ['js.hcaptcha.com', 'Auth/STUN', 'auth_custom'],
  ['api.hcaptcha.com', 'Auth/STUN', 'auth_custom'],
  ['secure.chase.com', 'Finance/KYC', 'finance_kyc'],
  ['app.withpersona.com', 'Finance/KYC', 'finance_kyc'],
  ['cdn.veriff.me', 'Finance/KYC', 'finance_kyc'],
  ['gateway-api.production.braintree-api.com', 'Finance/KYC', 'finance_kyc'],
  ['js.stripe.com', 'Finance/KYC', 'stripe_noncn'],
  ['www.paypal.com', 'Finance/KYC', 'paypal_noncn'],
  ['www.schwab.com', 'Finance/KYC', 'schwab_noncn'],
  ['www.interactivebrokers.com', 'Finance/KYC', 'ibkr_noncn'],
  ['daily-cloudcode-pa.sandbox.googleapis.com', 'AI'],
  ['autopush-cloudcode-pa.sandbox.googleapis.com', 'AI', 'ai_custom'],
  ['daily-antigravity-pa.sandbox.googleapis.com', 'AI', 'ai_custom'],
  ['autopush-generativelanguage.sandbox.googleapis.com', 'AI', 'ai_custom'],
  ['api.anthropic.com.cdn.cloudflare.net', 'AI', 'ai_custom'],
  ['claude.ai.cdn.cloudflare.net', 'AI', 'ai_custom'],
  ['chatgpt.com.cdn.cloudflare.net', 'AI', 'ai_custom'],
  ['codex.openai.com.cdn.cloudflare.net', 'AI', 'ai'],
  ['grok.x.com.cdn.cloudflare.net', 'AI', 'ai_custom'],
  ['api.x.ai.cdn.cloudflare.net', 'AI', 'ai_custom'],
  ['meta.ai.cdn.cloudflare.net', 'AI', 'ai_custom'],
  ['muse.ai.cdn.cloudflare.net', 'AI', 'ai_custom'],
  ['staging-openaicom-storage.azureedge.net', 'AI', 'ai_custom'],
  ['oaidalleapiprodscus.blob.core.windows.net', 'AI', 'ai_custom'],
  ['chatgpt-async-webps-prod-eastus-1.webpubsub.azure.com', 'AI', 'ai_custom'],
  ['production-copilot-host-centralus-02.webpubsub.azure.com', 'AI'],
  ['production-copilot-host-unrelated.webpubsub.azure.com', 'Microsoft', 'microsoft'],
  ['cdn.openaimerge.com', 'AI'],
  ['us-central1-aiplatform.googleapis.com', 'AI', 'ai_custom'],
  ['copilot.github.com', 'AI', 'ai_custom'],
  ['maps.googleapis.com', 'Google', 'google'],
  ['github.map.fastly.net', 'GitHub', 'github_cdn_regex'],
  ['productionresultssa30.blob.core.windows.net', PROXY_BULK_GROUP, 'proxy_bulk_cdn'],
  ['npmregistryv2prod.blob.core.windows.net', PROXY_BULK_GROUP, 'proxy_bulk_cdn'],
  ['unrelated-tenant.blob.core.windows.net', 'Microsoft', 'microsoft'],
  ['telegram.org.cdn.cloudflare.net', 'Telegram', 'telegram_cdn_regex'],
  ['store.steampowered.com.edgesuite.net', 'Game Services', 'overseas_games_cdn_regex'],
  ['api.x.com.cdn.cloudflare.net', 'X (Twitter)', 'twitter_cdn_regex'],
  ['abs.twimg.com.akamaized.net', 'X (Twitter)', 'twitter_cdn_regex'],
  ['p19-tiktokcdn-com.akamaized.net', PROXY_BULK_GROUP, 'proxy_bulk_cdn'],
  ['tiktokv.us.edgekey.net', 'TikTok', 'tiktok_custom'],
  ['tiktokcdn.com.c.worldfcdn.com', PROXY_BULK_GROUP, 'proxy_bulk_cdn'],
  ['byteoversea.com', 'TikTok', 'tiktok_custom'],
  ['open.tiktokapis.com', 'TikTok'],
  ['open-upload.tiktokapis.com', 'TikTok'],
  ['facebook.com.edgekey.net', 'Meta', 'meta_cdn_regex'],
  ['obs.line-scdn.net.edgekey.net', 'Line', 'line_cdn_regex'],
  ['assets.nflxext.com.edgekey.net', 'Netflix', 'netflix_cdn_regex'],
  ['mypikpak.com.cdn.cloudflare.net', 'PikPak', 'pikpak_cdn_regex'],
  ['audio2-ak-spotify-com.akamaized.net', 'Spotify', 'spotify_cdn_regex'],
  ['www.binance.com.cdn.cloudflare.net', 'Crypto', 'crypto_custom'],
  ['api.bybit.tr', 'Crypto'],
  ['api.bybit.kz', 'Crypto', 'cryptocurrency'],
  ['api.bybit.eu', 'Crypto', 'cryptocurrency'],
  ['api-testnet.spark-fintech.com', 'Crypto'],
  ['www.paypal.com.edgekey.net', 'Finance/KYC', 'finance_kyc_cdn_regex'],
  ['stripecdn.map.fastly.net', 'Finance/KYC', 'finance_kyc_cdn_regex'],
  ['www.schwab.com.edgekey.net', 'Finance/KYC', 'finance_kyc_cdn_regex'],
  ['www.equifax.com.cdn.cloudflare.net', 'Finance/KYC', 'finance_kyc_cdn_regex'],
  ['www.patreon.com.cdn.cloudflare.net', 'Patreon', 'patreon_cdn_regex'],
  ['e-hentai.org.cdn.cloudflare.net', 'EHentai', 'ehentai_cdn_regex'],
  ['cloud.zed.dev', 'AI'],
  ['suno.com', 'AI'],
  ['android.apis.google.com', 'Google FCM'],
  ['device-provisioning.googleapis.com', 'Google FCM'],
  ['firebaseinstallations.googleapis.com', 'Google FCM'],
  ['fcm.googleapis.com', 'Google', 'google'],
  ['autodiscover.routing-probe.onmicrosoft.com', 'Microsoft'],
  ['routing-probe.msftidentity.com', 'Microsoft'],
  ['routing-probe.apzones.com', APPLE_PROXY_GROUP, 'apple'],
  ['routing-probe.apzones.com.invalid', 'Direct', 'private'],
  // category-stun 与 Google / 国内厂商的跨规则集优先级边界
  ['stun.l.google.com', 'Google'],
  ['stun.qq.com', 'Direct'],
  ['stun.stunprotocol.org', 'Auth/STUN'],
];
async function verifyRouting({ port, sinkPort, track, api, cases = CASES, skipMissingConnection = false }) {
  const evidence = [];
  for (const [host, expected, payload, excluded, destinationPort = sinkPort] of cases) {
    const socket = track(net.connect(port, '127.0.0.1'));
    let closed = false;
    socket.once('close', () => {
      closed = true;
    });
    try {
      await once(socket, 'connect');
      const sourcePort = String(socket.localPort);
      socket.write(`CONNECT ${host}:${destinationPort} HTTP/1.1\r\nHost: ${host}:${destinationPort}\r\n\r\n`);
      let connectTimer;
      let response;
      try {
        response = await Promise.race([
          once(socket, 'data'),
          new Promise((_, reject) => {
            connectTimer = setTimeout(() => reject(new Error(`CONNECT timeout: ${host}`)), 3000);
          }),
        ]);
      } finally {
        clearTimeout(connectTimer);
      }
      assert.match(response[0].toString(), /^HTTP\/1\.[01] 200\b/);
      socket.resume();
      socket.write('myproxy-routing-probe');
      let connection;
      let active;
      const maxAttempts = skipMissingConnection ? 20 : 80;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        active = (await api('/connections')).connections || [];
        connection = active.find((c) => String(c.metadata.sourcePort) === sourcePort);
        if (connection) break;
        if (closed && skipMissingConnection && attempt >= 1) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      if (!connection && skipMissingConnection) {
        evidence.push({ host, skipped: 'no-active-connection' });
        continue;
      }
      assert.ok(
        connection,
        `No active connection for ${host} (sourcePort=${sourcePort}, closed=${closed}): ${JSON.stringify(active)}`,
      );
      if (expected)
        assert.ok(
          connection.chains.includes(expected),
          `${host}: expected ${expected}; actual ${JSON.stringify(connection)}`,
        );
      if (payload) assert.equal(connection.rulePayload, payload, `${host}: wrong matched rule`);
      if (excluded) assert.ok(!connection.chains.includes(excluded), `${host}: unexpected ${excluded}`);
      evidence.push({
        host,
        expected,
        rule: connection.rule,
        payload: connection.rulePayload,
        chains: connection.chains,
      });
    } finally {
      socket.destroy();
    }
  }
  return evidence;
}
async function verifyAppleDnsPolicy(api) {
  // native-check marks Siri and international iCloud content DNS policies with NXDOMAIN.
  const evidence = [];
  const cases = CASES.filter(([host]) => /(^|\.)icloud-content\.com$/.test(host)).map(([host, expected]) => [
    host,
    expected === APPLE_AI_GROUP ? 3 : 0,
  ]);
  cases.push(
    ['edge-013.hkhkg2.icloud-content.com.example.test', 0],
    ['gateway.icloud.com', 3],
    ['gateway.icloud.com.edgesuite.net', 3],
    ['setup.icloud.com', 3],
    ['setup.icloud.com.edgesuite.net', 3],
    ['gateway.fe.apple-dns.net', 3],
    ['gateway.fe2.apple-dns.net', 3],
    ['gateway.fe2.apple-dns.net.edgesuite.net', 3],
    ['api-siri-prod.apple.com', 3],
    ['api-siri-prod.apple.com.edgesuite.net', 3],
    ['api-siri-prod.apple.com.edgekey.net', 3],
    ['api-siri-prod.apple.com.akamaized.net', 3],
    ['api-siri-prod.apple.com.akadns.net', 3],
    ['gateway.fe3.apple-dns.net', 3],
    ['routing-probe.fe2.apple-dns.net', 0],
    ['gateway.fea.apple-dns.net', 0],
    ['gateway.fe3.apple-dns.net.invalid', 0],
  );
  for (const [host, status] of cases) {
    for (const type of ['A', 'AAAA']) {
      const response = await api(`/dns/query?name=${encodeURIComponent(host)}&type=${type}`);
      assert.equal(response.Status, status, `${host} ${type}: wrong DNS policy: ${JSON.stringify(response)}`);
      evidence.push({ host, type, status: response.Status });
    }
  }
  return evidence;
}
/**
 * Load a pre-verified local snapshot without starting Mihomo's file watcher.
 * `type: 'file'` spawns one fswatch/fsnotify watcher per provider on the parent directory;
 * on macOS (kqueue) each directory watcher opens every sibling file, exhausting RLIMIT_NOFILE
 * across hot reloads (`PUT /configs?force=true`), and on Linux it consumes inotify instances.
 * `type: 'http'` with an existing local `path` and `interval: 0` reads the local file directly
 * without starting a watcher or background pull loop, and points `url` at closed loopback port 1.
 */
function offlineRuleProvider(spec, localPath) {
  return {
    type: 'http',
    url: `http://127.0.0.1:1/${encodeURIComponent(path.basename(localPath))}`,
    path: localPath,
    format: spec.format,
    behavior: spec.behavior,
    interval: 0,
  };
}
module.exports = {
  createLoopbackFixtures,
  verifyRouting,
  verifyAppleDnsPolicy,
  CASES,
  freePort,
  offlineRuleProvider,
};
