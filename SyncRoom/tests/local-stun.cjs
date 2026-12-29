// Loopback-only RFC 5389 Binding responder for isolated browser tests.
// Gives Chromium a route when host interface enumeration is unavailable.
// Never listens on public interfaces or handles application data.
const udp = require('node:dgram').createSocket('udp4');
udp.on('message', (m, peer) => {
  if (m.length < 20 || m.readUInt16BE() !== 1 || m.readUInt32BE(4) !== 0x2112a442) return;
  const res = Buffer.alloc(32);
  res.writeUInt16BE(0x101);
  res.writeUInt16BE(12, 2);
  m.copy(res, 4, 4, 20);
  res.writeUInt16BE(0x20, 20);
  res.writeUInt16BE(8, 22);
  res[25] = 1;
  res.writeUInt16BE(peer.port ^ 0x2112, 26);
  peer.address.split('.').forEach((n, i) => (res[28 + i] = Number(n) ^ m[4 + i]));
  udp.send(res, peer.port, peer.address);
});
udp.bind(3478, '127.0.0.1');
