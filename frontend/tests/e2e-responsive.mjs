// Responsive layout test: every role's pages at 390 / 768 / 1024 / 1440 px — no horizontal page scroll, no JS errors,
// drawer navigation at <= 1024px, fixed sidebar above; also writes module screenshots (SHOT_DIR).
// Usage: SHOT_DIR=../docs/screenshots node --experimental-websocket tests/e2e-responsive.mjs e2e-output
// Read-only: it only signs in and views pages (no records are created).
// End-to-end browser test: real React UI (Vite :5173) → Django API (:8000) → PostgreSQL.
// Drives headless Chrome over the DevTools protocol (no extra npm packages).
//
//   node --experimental-websocket tests/e2e-browser.mjs <output-dir-for-screenshots>
//
// Prerequisites: backend running on :8000 with `seed_demo` data, `npm run dev` on :5173, Google Chrome installed
// (override the path with CHROME_PATH). NOTE: it books, checks in/out and pays through the real API, so it ADDS
// fictional records to the database it runs against (it never deletes anything). Use a dev/demo database.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const OUT = path.resolve(process.argv[2] || 'e2e-output'); // absolute: Chrome needs an absolute profile path
const BASE = 'http://localhost:5173';
const API = 'http://127.0.0.1:8000/api/v1';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const created = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);

// ── login pacing (server allows 10 logins/min per client) ─────────────────────
const logins = [];
async function paceLogin() {
  for (;;) {
    const now = Date.now();
    while (logins.length && now - logins[0] > 61000) logins.shift();
    if (logins.length < 8) break;
    await sleep(61000 - (now - logins[0]) + 500);
  }
  logins.push(Date.now());
}

// ── API helper (verification from outside the browser) ───────────────────────
const tokens = {};
async function apiAs(user, method, p, body) {
  if (!tokens[user]) {
    await paceLogin();
    const r = await fetch(`${API}/auth/login/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: user, password: 'Demo@1234' }) });
    tokens[user] = (await r.json()).access;
  }
  const r = await fetch(`${API}/${p}`, { method, headers: { Authorization: `Bearer ${tokens[user]}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}

// ── browser ───────────────────────────────────────────────────────────────────
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=9338', `--user-data-dir=${path.join(OUT, 'profile')}`, '--no-first-run', '--window-size=1440,900', 'about:blank',
], { stdio: 'ignore' });
let wsUrl;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(250);
  try { wsUrl = (await (await fetch('http://127.0.0.1:9338/json/list')).json()).find((t) => t.type === 'page')?.webSocketDebuggerUrl; } catch {}
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => (ws.onopen = r));
let mid = 0;
const pending = new Map();
const errors = [];
const httpFailures = [];
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push('console.error: ' + msg.params.args.map((a) => a.value ?? a.description).join(' '));
  if (msg.method === 'Network.responseReceived' && msg.params.response.url.includes('/api/') && msg.params.response.status >= 500) httpFailures.push(`${msg.params.response.status} ${msg.params.response.url}`);
};
const send = (method, params = {}) => new Promise((r) => { const i = ++mid; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send('Runtime.enable');
await send('Page.enable');
await send('Network.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64')); };
async function waitFor(expr, timeout = 12000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const v = await ev(`(()=>{try{return ${expr}}catch(e){return null}})()`);
    if (v) return v;
    await sleep(150);
  }
  return null;
}
const ready = () => waitFor(`document.querySelector('.topbar h1') && !document.body.innerText.includes('Loading hotel data') && !document.body.innerText.includes('Restoring your session')`, 20000);
async function go(p) { await send('Page.navigate', { url: BASE + p }); await sleep(300); return ready(); }
async function reload() { await send('Page.reload', { ignoreCache: true }); await sleep(300); return ready(); }
const toast = () => ev(`[...document.querySelectorAll('.toast')].map(t=>t.innerText.replace(/\\s+/g,' ')).join(' | ')`);
const clickText = (scope, text, exact = false) => ev(`(()=>{const b=[...document.querySelectorAll('${scope}')].find(b=>!b.disabled && (${exact} ? b.textContent.trim()===${JSON.stringify(text)} : b.textContent.includes(${JSON.stringify(text)})));if(b){b.click();return true}return false})()`);
const clickInRow = (code, text) => ev(`(()=>{const tr=[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${JSON.stringify(code)}));if(!tr)return 'no-row';const b=[...tr.querySelectorAll('button')].find(b=>b.textContent.includes(${JSON.stringify(text)}));if(!b)return 'no-button';b.click();return true})()`);
const fill = (labelStart, value) => ev(`(()=>{const l=[...document.querySelectorAll('.modal label, form label')].find(l=>l.textContent.trim().startsWith(${JSON.stringify(labelStart)}));if(!l)return 'no-label';const el=document.getElementById(l.htmlFor);const proto=el.tagName==='SELECT'?HTMLSelectElement.prototype:el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(String(value))});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
const clickTab = (label) => ev(`(()=>{const b=[...document.querySelectorAll('[role=tab], .tabs button')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(label)}));if(b){b.click();return true}return false})()`);

const NAMES = { 'amina.guest': 'Amina Wanjiru', 'brian.front': 'Brian Otieno', 'grace.hk': 'Grace Mutua', 'diana.manager': 'Diana Achieng' };
async function uiLogin(username) {
  await paceLogin();
  // Clear the session from a static same-origin file (no SPA running → no token refresh racing the clear).
  await send('Page.navigate', { url: `${BASE}/omniteckno-logo.png` });
  await sleep(400);
  await ev(`localStorage.clear(); sessionStorage.clear(); true`);
  await send('Page.navigate', { url: `${BASE}/login` });
  await waitFor(`document.querySelector('.demo-accounts button')`);
  await ev(`[...document.querySelectorAll('.demo-accounts button')].find(b=>b.textContent.includes('${username}')).click(); true`);
  const ok = await ready();
  const who = await ev(`document.querySelector('.user-chip strong')?.textContent`);
  if (!ok || who !== NAMES[username]) throw new Error(`login as ${username} failed (signed in as: ${who})`);
  return ok;
}


const t0 = Date.now();
const SHOTS = process.env.SHOT_DIR || OUT;
mkdirSync(SHOTS, { recursive: true });
const shotTo = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.result.data, 'base64')); };
const VIEWPORTS = [
  { name: 'phone', w: 390, h: 844, mobile: true },
  { name: 'tablet', w: 768, h: 1024, mobile: true },
  { name: 'laptop', w: 1024, h: 768, mobile: false },
  { name: 'desktop', w: 1440, h: 900, mobile: false },
];
const ROLES = {
  'amina.guest': ['/book', '/my-stays', '/profile'],
  'grace.hk': ['/housekeeping', '/rooms'],
  'brian.front': ['/dashboard', '/booking', '/calendar', '/front-desk', '/guests', '/charges', '/billing'],
  'diana.manager': ['/dashboard', '/booking', '/calendar', '/front-desk', '/housekeeping', '/billing', '/reports', '/rooms', '/room-types', '/maintenance', '/guests', '/charges', '/users', '/settings'],
};
// Submission screenshots of the six required modules (+ a few extras), manager view.
const MODULE_SHOTS = { '/booking': '01-booking-engine', '/calendar': '02-calendar', '/front-desk': '03-front-desk', '/housekeeping': '04-housekeeping', '/billing': '05-billing', '/reports': '06-reports', '/dashboard': '00-dashboard', '/rooms': '07-rooms', '/maintenance': '08-maintenance', '/room-types': '09-room-types-rates', '/guests': '10-guests', '/charges': '11-service-charges', '/users': '12-users-roles', '/settings': '13-settings' };
const setVp = (v) => send('Emulation.setDeviceMetricsOverride', { width: v.w, height: v.h, deviceScaleFactor: 1, mobile: v.mobile });
const summary = {};
try {
  await setVp(VIEWPORTS[3]);
  await send('Page.navigate', { url: `${BASE}/login` });
  await waitFor(`document.querySelector('form')`);
  await shotTo('login-desktop');
  for (const v of VIEWPORTS.slice(0, 2)) {
    await setVp(v);
    await sleep(300);
    const ov = await ev(`document.documentElement.scrollWidth - innerWidth`);
    check(`login @${v.name} ${v.w}px: no horizontal page scroll`, ov <= 0, `overflow ${ov}px`);
    await shotTo(`login-${v.name}`);
  }
  for (const [u, pages] of Object.entries(ROLES)) {
    await setVp(VIEWPORTS[3]);
    await uiLogin(u);
    for (const v of VIEWPORTS) {
      await setVp(v);
      let worst = 0;
      const bad = [];
      for (const p of pages) {
        const before = errors.length;
        await go(p);
        await waitFor(`!document.querySelector('.skeleton')`, 8000); // wait until API data has replaced the loading placeholders
        await sleep(250);
        const ov = await ev(`document.documentElement.scrollWidth - innerWidth`);
        worst = Math.max(worst, ov);
        if (ov > 0 || errors.length > before) bad.push(`${p} overflow=${ov}px${errors.length > before ? ' JS-ERROR' : ''}`);
        if (u === 'diana.manager' && v.name === 'desktop' && MODULE_SHOTS[p]) await shotTo(MODULE_SHOTS[p]);
        if (u === 'diana.manager' && v.name === 'phone' && ['/dashboard', '/front-desk', '/calendar'].includes(p)) await shotTo(`mobile${p.replace('/', '-')}`);
        if (u === 'grace.hk' && v.name === 'phone' && p === '/housekeeping') await shotTo('mobile-housekeeping');
        if (u === 'amina.guest' && v.name === 'phone' && p === '/book') await shotTo('mobile-guest-book');
        if (u === 'amina.guest' && v.name === 'desktop' && p === '/my-stays') await shotTo('14-guest-my-reservations');
      }
      summary[`${u}@${v.name}`] = bad.length ? bad.join('; ') : 'ok';
      check(`${u} @${v.name} (${v.w}px): ${pages.length} pages, no horizontal scroll, no JS errors`, bad.length === 0, bad.join('; '));
      if (v.w <= 1024) { // design: navigation becomes a drawer at <= 1024px (CSS breakpoint)
        const menuVisible = await ev(`(()=>{const b=document.querySelector('.menu-btn');return !!b && getComputedStyle(b).display!=='none'})()`);
        await ev(`document.querySelector('.menu-btn')?.click(); true`);
        await sleep(350);
        const drawerOpen = await ev(`!!document.querySelector('.sidebar.open')`);
        const navLinks = await ev(`document.querySelectorAll('.sidebar.open nav a').length`);
        if (u === 'diana.manager' && v.name === 'phone') await shotTo('mobile-navigation');
        await ev(`document.querySelector('.scrim.open')?.click(); true`);
        await sleep(250);
        const closed = await ev(`!document.querySelector('.sidebar.open')`);
        check(`${u} @${v.name}: menu button opens/closes navigation drawer`, menuVisible && drawerOpen && navLinks > 0 && closed, `links=${navLinks}`);
      } else {
        const sidebarShown = await ev(`getComputedStyle(document.querySelector('.sidebar')).transform === 'none' || document.querySelector('.sidebar').getBoundingClientRect().left >= 0`);
        const menuHidden = await ev(`(()=>{const b=document.querySelector('.menu-btn');return !b || getComputedStyle(b).display==='none'})()`);
        check(`${u} @${v.name}: fixed sidebar visible, menu button hidden`, sidebarShown && menuHidden);
      }
    }
  }
  // A dialog on a phone must fit the screen.
  await uiLogin('brian.front');
  await setVp(VIEWPORTS[0]);
  await go('/front-desk');
  await clickTab('In house');
  await sleep(300);
  await ev(`[...document.querySelectorAll('tbody tr button')].find(b=>b.textContent.includes('Charge'))?.click(); true`);
  await waitFor(`document.querySelector('.modal')`);
  const modalFits = await ev(`(()=>{const r=document.querySelector('.modal').getBoundingClientRect();return r.left>=0 && r.right<=innerWidth+1})()`);
  await shotTo('mobile-charge-dialog');
  check('phone 390px: charge dialog fits the screen width', modalFits);
} catch (e) {
  results.push(`FAIL  test harness exception — ${e.stack || e}`);
}
results.push(`JS errors during run: ${errors.length}`);
errors.forEach((e) => results.push('   ' + e.slice(0, 300)));
results.push(`API 5xx responses: ${httpFailures.length}`);
results.push(`Duration: ${Math.round((Date.now() - t0) / 1000)}s`);
console.log(results.join('\n'));
ws.close();
chrome.kill();
process.exit(0);
