// Demo server. Usage: npm start  ->  app: http://localhost:5173   admin dashboard: http://localhost:5173/admin
// Serves the static app and the dashboard, plus the MySQL-backed API (server/api.mjs).
// Without MySQL running the app still works on its own (offline demo data).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi, startAutoCover } from './server/api.mjs';
import { connect, config } from './server/db.mjs';
import { legalPage } from './server/legal-pages.mjs';

const root = fileURLToPath(new URL('.', import.meta.url)); // the project folder, wherever the server is started from
const port = Number(process.env.PORT) || 5173;
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};
const allowed = ['index.html', 'src', 'vendor', 'assets', 'admin'];
// Addresses that open the admin dashboard straight away at "/" (also "/admin" as everywhere). Other addresses
// (localhost) keep the family web app at "/". Set ADMIN_HOSTS in .env.local to change the list.
const adminHosts = (process.env.ADMIN_HOSTS ?? 'admin.cradlewell.com').toLowerCase().split(/[\s,]+/).filter(Boolean);
const hostOf = (req) => String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');

createServer(async (req, res) => {
  // A broken address (e.g. "/%E0") must get "400", never stop the server.
  let url, path;
  try { url = new URL(req.url, 'http://x'); path = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end('Bad request'); return; }
  if (url.pathname.startsWith('/api/')) {
    try { await handleApi(req, res, url); } catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500).end(); }
    return;
  }
  // Privacy Policy, Terms, Refund Policy and account deletion: public pages on every address (for the Play Store).
  const legal = req.method === 'GET' || req.method === 'HEAD' ? legalPage(path) : null;
  if (legal) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }).end(req.method === 'HEAD' ? undefined : legal); return; }
  if (path === '/') path = adminHosts.includes(hostOf(req)) ? '/admin/index.html' : '/index.html';
  if (path === '/admin' || path === '/admin/') path = '/admin/index.html';
  const file = normalize(join(root, path));
  const rel = relative(root, file);
  const top = rel.split(sep)[0];
  if (rel.startsWith('..') || !allowed.includes(top)) { res.writeHead(404).end('Not found'); return; }
  try {
    if (!(await stat(file)).isFile()) throw new Error();
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, async () => {
  console.log(`Cradlewell app:   http://localhost:${port}
Admin dashboard: http://localhost:${port}/admin  (password in .env.local)`);
  startAutoCover(); // runs even if MySQL starts later: each check connects first
  try { await connect(); console.log(`MySQL connected: ${config.host}:${config.port}/${config.database}`); }
  catch (e) { console.log(`MySQL not connected (${e.code ?? e.message}). The app runs offline; start MySQL with: npm run db`); }
});
