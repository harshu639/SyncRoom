import { readFileSync, readdirSync } from 'node:fs';
import { extname, relative, join } from 'node:path';
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
};
const files = new Map();
for (const f of readdirSync('public', { recursive: true, withFileTypes: true })) {
  if (!f.isFile()) continue;
  const file = join(f.parentPath, f.name),
    key = '/' + relative('public', file).replaceAll('\\', '/');
  const type = mime[extname(file)];
  if (type) files.set(key, { type, data: readFileSync(file) });
}
export function serveAsset(path, req) {
  if (!['GET', 'HEAD'].includes(req.method))
    return new Response('Method not allowed', { status: 405 });
  if (path === '/') path = '/index.html';
  const file = files.get(path);
  if (!file) return new Response('Not found', { status: 404 });
  const headers = {
    'Content-Type': file.type,
    'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=3600' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': ['/convert-worker.js', '/tracks-worker.js'].includes(path)
      ? "default-src 'none'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'"
      : "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  };
  return new Response(req.method === 'HEAD' ? null : file.data, { headers });
}
