// Minimal CDP driver (Node >= 22, no deps): screenshot pages and dump their DOM.
// Usage: node cdp-shot.mjs <base-url> <outdir> <prefix> <path:name[:clickText]> ...
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const [base, out, prefix, ...pages] = process.argv.slice(2);
const chrome = process.env.CHROME || '/usr/bin/google-chrome';
const port = 9300 + Math.floor(Math.random() * 500);
const prof = mkdtempSync(join(tmpdir(), 'cdp-'));
const proc = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pend = new Map();
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
try {
  let target;
  for (let i = 0; i < 50 && !target; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); target = l.find((t) => t.type === 'page'); } catch {} if (!target) await sleep(200); }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } });
  await send('Page.enable'); await send('Runtime.enable');
  const evalJs = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
  for (const spec of pages) {
    const [path, name, click] = spec.split(':');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: base + path });
    await sleep(6000);
    if (click) { await evalJs(`(()=>{const b=[...document.querySelectorAll('button,a')].find(x=>x.textContent.includes(${JSON.stringify(click)}));if(b)b.click();return !!b})()`); await sleep(2500); }
    const h = Math.min(6000, await evalJs('Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)'));
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(800);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `${prefix}-${name}.png`), Buffer.from(shot.data, 'base64'));
    writeFileSync(join(out, `${prefix}-${name}.html`), await evalJs('document.documentElement.outerHTML'));
    console.log(`  ${join(out, `${prefix}-${name}.png`)} (${h}px)`);
  }
} catch (e) { console.error('cdp-shot error:', e.message); process.exitCode = 1; }
finally { try { ws?.close(); } catch {} proc.kill('SIGKILL'); await sleep(300); rmSync(prof, { recursive: true, force: true }); }
