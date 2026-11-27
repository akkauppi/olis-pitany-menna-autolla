import http from 'node:http';
import {relay} from './atlas-relay.mjs';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(fileURLToPath(new URL('./public/', import.meta.url)));
const mime = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json', '.woff2':'font/woff2', '.svg':'image/svg+xml', '.txt':'text/plain; charset=utf-8', '.csv':'text/csv; charset=utf-8' };

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      if (!['GET','HEAD'].includes(req.method)) { res.writeHead(405, { Allow:'GET, HEAD' }); res.end(); return; }
      const requestPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (requestPath === '/api/atlas-source' && req.method === 'GET') { await relay(req.url,res); return; }
      const parts = requestPath.split('/');
      if (parts.some(p => p.startsWith('.') || p.includes('\\') || p.includes('\0'))) throw new Error('Invalid path');
      const target = path.resolve(root, '.' + (['/', '/walks.html'].includes(requestPath) ? '/index.html' : requestPath));
      if (!target.startsWith(root + path.sep) && target !== root) throw new Error('Invalid path');
      if (!(await stat(target)).isFile()) throw new Error('Not a file');
      const contents = await readFile(target);
      res.writeHead(200, {
        'Content-Type': mime[path.extname(target)] || 'application/octet-stream',
        'Content-Length': contents.length,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https://kartat.espoo.fi https://api.hel.fi https://overpass-api.de https://overpass.private.coffee https://maps.mail.ru; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
      });
      res.end(req.method === 'HEAD' ? undefined : contents);
    } catch { res.writeHead(404, { 'Content-Type':'text/plain' }); res.end('Not found'); }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4173);
  const server = createServer();
  server.on('error', error => { console.error(`The local preview could not start: ${error.message}`); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`Espoo on foot → http://127.0.0.1:${port}/`));
}
