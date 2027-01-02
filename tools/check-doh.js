'use strict';
// Optional direct DoH check for IP-literal bootstrap resolvers; does not prove another ISP's reachability.
const https = require('node:https');
const tls = require('node:tls');
const assert = require('node:assert/strict');
const { build } = require('./build');
// Fixed A query for example.com with transaction ID 0x3742.
const queryPacket = Buffer.from('374201000001000000000000076578616d706c6503636f6d0000010001', 'hex');
async function queryDoh(endpoint) {
  const [address, fragment = ''] = endpoint.split('#');
  const url = new URL(address);
  const certParam = fragment.split('&').find((parameter) => parameter.startsWith('name-cert-verify='));
  const rawCertName = certParam?.slice('name-cert-verify='.length);
  const certificateName = rawCertName ? decodeURIComponent(rawCertName) : undefined;
  if (certParam && !certificateName) {
    throw new Error(`${endpoint}: empty name-cert-verify parameter`);
  }
  url.searchParams.set('dns', queryPacket.toString('base64url'));
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: { accept: 'application/dns-message' },
        timeout: 10000,
        checkServerIdentity: (hostname, certificate) =>
          tls.checkServerIdentity(certificateName || hostname, certificate),
      },
      (res) => {
        const chunks = [];
        let total = 0;
        const MAX_DNS_BYTES = 65535;
        res.on('data', (x) => {
          total += x.length;
          if (total > MAX_DNS_BYTES) {
            req.destroy(new Error(`${endpoint}: DNS response exceeded ${MAX_DNS_BYTES} bytes`));
            return;
          }
          chunks.push(x);
        });
        res.on('error', reject);
        res.on('end', () => {
          try {
            assert.equal(res.statusCode, 200);
            assert.match(res.headers['content-type'], /^application\/dns-message/);
            assert.equal(req.socket.authorized, true, 'TLS certificate validation failed');
            const response = Buffer.concat(chunks);
            assert.ok(response.length >= 12 && response[0] === queryPacket[0] && response[1] === queryPacket[1]);
            assert.ok(response[2] & 0x80, 'not a DNS response');
            assert.equal(response[3] & 15, 0, 'DNS error');
            assert.ok(response.readUInt16BE(6) > 0, 'no DNS answer');
            resolve({ endpoint, transport: 'HTTPS', certificate: 'verified', answers: response.readUInt16BE(6) });
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`${endpoint}: timed out; no plaintext fallback attempted`)));
    req.on('error', reject);
  });
}
async function run() {
  const endpoints = build().config.dns['default-nameserver'];
  const results = await Promise.allSettled(endpoints.map(queryDoh));
  results.forEach((r, i) =>
    console.log(
      JSON.stringify(r.status === 'fulfilled' ? r.value : { endpoint: endpoints[i], error: r.reason.message }),
    ),
  );
  if (results.some((r) => r.status !== 'fulfilled')) process.exitCode = 1;
}
run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
