import { networkInterfaces } from 'node:os';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { newDB } from './db.mjs';
import service, { purge } from './service.mjs';
const DB = newDB();
const args = process.argv.slice(2);
const port = Number(
  args.includes('--port') ? args[args.indexOf('--port') + 1] : process.env.PORT || 8787
);
const host = args.includes('--host') ? args[args.indexOf('--host') + 1] || '0.0.0.0' : '0.0.0.0';
const hits = new Map();
setInterval(() => {
  hits.clear();
  purge(DB).catch(() => {});
}, 60000).unref();
function allowed(req) {
  const id = req.socket.remoteAddress;
  const count = (hits.get(id) || 0) + 1;
  hits.set(id, count);
  return count <= 4800;
}
createServer(async (req, res) => {
  try {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self)');
    const path = new URL('http://local' + req.url).pathname;
    if (
      ['/engine/ffmpeg-core.js', '/engine/ffmpeg-core.wasm'].includes(path) &&
      req.method === 'GET'
    ) {
      res.setHeader('Cache-Control', 'public,max-age=604800');
      res.setHeader('Content-Type', path.endsWith('wasm') ? 'application/wasm' : 'text/javascript');
      const source = createReadStream(
        'node_modules/@ffmpeg/core/dist/umd/' + path.split('/').at(-1)
      );
      source.on('error', () => {
        if (!res.headersSent) res.writeHead(503);
        res.end();
      });
      source.pipe(res);
      return;
    }
    const init = { method: req.method, headers: req.headers };
    if (req.method === 'POST') {
      if (!allowed(req)) {
        res.writeHead(429);
        res.end();
        return;
      }
      const chunks = [];
      let size = 0;
      for await (const part of req) {
        size += part.length;
        if (size > 850000) {
          res.writeHead(413);
          res.end();
          return;
        }
        chunks.push(part);
      }
      init.body = Buffer.concat(chunks);
    }
    const response = await service.fetch(new Request('http://localhost' + req.url, init), { DB });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (err) {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(port, host, () => {
  console.log('SyncRoom  http://localhost:' + port);
  if (!process.env.RENDER && host === '0.0.0.0') {
    for (const a of Object.values(networkInterfaces()).flat())
      if (a.family === 'IPv4' && !a.internal) console.log('LAN  http://' + a.address + ':' + port);
  }
});
