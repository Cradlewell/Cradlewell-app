// Minimal Chrome DevTools Protocol driver for smoke-testing the demo (no dependencies).
// Usage: import { open } from './cdp.mjs'; const page = await open(); ...
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function open({ width = 390, height = 844, port = 9333 } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'cw-chrome-'));
  const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { /* retry */ }
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0; const pending = new Map(); const errors = [];
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') errors.push(`${msg.params.entry.text} ${msg.params.entry.url || ''}`);
  });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const n = ++id; pending.set(n, (m) => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result)));
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });

  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const page = {
    errors, send, evaluate,
    async goto(url) { await send('Page.navigate', { url }); await sleep(900); },
    async reload() { await send('Page.reload', { ignoreCache: true }); await sleep(900); },
    async hash(h) { await evaluate(`location.hash = ${JSON.stringify(h)}`); await sleep(250); },
    text: () => evaluate('document.querySelector("main").innerText'),
    // Click the first visible element whose text includes `label` (buttons/links/[role]).
    async click(label, selector = 'button, a, [role=tab], [role=radio]') {
      const ok = await evaluate(`(() => {
        const els = [...document.querySelectorAll(${JSON.stringify(selector)})].filter(e => e.offsetParent !== null);
        const want = ${JSON.stringify(label)}; const el = els.find(e => (e.innerText || '').trim().includes(want)) || els.find(e => (e.getAttribute('aria-label') || '').includes(want));
        if (!el) return false; if (el.disabled) return 'disabled'; el.click(); return true; })()`);
      if (ok !== true) throw new Error(`click "${label}": ${ok === 'disabled' ? 'element disabled' : 'not found'}`);
      await sleep(250);
    },
    async setInput(selector, value) {
      await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await sleep(200);
    },
    async screenshot(file, full = true) {
      let clip;
      if (full) {
        const h = await evaluate('document.documentElement.scrollHeight');
        clip = { x: 0, y: 0, width, height: Math.min(h, 4000), scale: 1 };
      }
      const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full, clip });
      writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    close() { ws.close(); proc.kill(); },
  };
  return page;
}
