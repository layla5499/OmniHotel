// Module test for F01 room types & rates, F02 rooms, F08 maintenance, F11 cancellation through the real UI.
// Usage: node --experimental-websocket tests/e2e-modules.mjs e2e-output   (needs both servers + Chrome)
// Writes fictional records: one maintenance block (then cancelled) and one guest booking (then cancelled);
// F01 performs a no-op save of the Standard Queen room type. Nothing is deleted.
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
  '--headless=new', '--remote-debugging-port=9335', `--user-data-dir=${path.join(OUT, 'profile')}`, '--no-first-run', '--window-size=1440,900', 'about:blank',
], { stdio: 'ignore' });
let wsUrl;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(250);
  try { wsUrl = (await (await fetch('http://127.0.0.1:9335/json/list')).json()).find((t) => t.type === 'page')?.webSocketDebuggerUrl; } catch {}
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
const d = (n) => { const x = new Date(Date.now() + 3 * 3600e3); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const RUN = `E2E maintenance check ${new Date().toISOString().slice(0, 16)}`; // unique per run
const toastHas = (re) => waitFor(`[...document.querySelectorAll('.toast')].map(t=>t.innerText).join(' ').match(${re}) && [...document.querySelectorAll('.toast')].map(t=>t.innerText.replace(/\\s+/g,' ')).join(' | ')`);
try {
  await uiLogin('diana.manager');

  // ── F01 room types & rate plans ────────────────────────────────────────────
  await go('/room-types');
  const typeRows = await ev(`document.querySelectorAll('tbody tr').length`);
  const std = (await apiAs('diana.manager', 'GET', 'room-types/?search=STD')).data.results.find((t) => t.code === 'STD');
  await ev(`document.querySelector('[aria-label="Edit Standard Queen"]').click(); true`);
  await waitFor(`document.querySelector('.modal')`);
  await fill('Capacity', '0');
  await clickText('.modal-foot button', 'Save', true);
  const capErr = await waitFor(`document.querySelector('.modal .field-error')?.textContent`);
  check('F01 · room types listed from API; invalid capacity rejected under the field', typeRows > 0 && /1–10|1-10/.test(capErr || ''), `${typeRows} types · "${capErr}"`);
  await fill('Capacity', String(std.capacity));
  await clickText('.modal-foot button', 'Save', true);
  const tType = await toastHas('/saved|updated/i');
  const std2 = (await apiAs('diana.manager', 'GET', `room-types/${std.id}/`)).data;
  check('F01 · update saved through the API (no-op save, data unchanged)', !!tType && std2.capacity === std.capacity && std2.base_rate === std.base_rate, `${tType} · capacity ${std2.capacity}, base ${std2.base_rate}`);
  await reload();
  await clickTab('Rate plans');
  const planRows = await waitFor(`[...document.querySelectorAll('tbody tr')].filter(r=>r.innerText.includes('Best Available Rate')).length`);
  const apiPlans = (await apiAs('diana.manager', 'GET', 'rate-plans/')).data.count;
  const tabCount = await ev(`[...document.querySelectorAll('[role=tab]')].find(b=>b.textContent.startsWith('Rate plans'))?.textContent`);
  check('F01 · rate plans tab lists the plans stored in PostgreSQL (after refresh)', planRows > 0 && tabCount.includes(String(apiPlans)), `${planRows} BAR rows · tab "${tabCount}" · API count ${apiPlans}`);

  // ── F02 room inventory ─────────────────────────────────────────────────────
  await go('/rooms');
  const tiles = await ev(`document.querySelectorAll('.room-tile').length`);
  check('F02 · room inventory from API with derived status', tiles === 17, `${tiles} rooms`);
  await ev(`[...document.querySelectorAll('.room-tile')].find(t=>t.querySelector('.rt-num')?.textContent.trim()==='101').click(); true`);
  await sleep(300);
  await clickText('button', 'Edit room');
  await waitFor(`[...document.querySelectorAll('.modal label')].some(l=>l.textContent.startsWith('Room number'))`);
  await fill('Room number', '102');
  await clickText('.modal-foot button', 'Save changes');
  const dupErr = await waitFor(`document.querySelector('.modal .field-error')?.textContent`);
  check('F02 · duplicate room number rejected by the server (unique per hotel)', /already exists/i.test(dupErr || ''), dupErr);
  const r101 = (await apiAs('diana.manager', 'GET', 'rooms/?search=101')).data.results.find((r) => r.number === '101');
  check('F02 · room 101 unchanged in DB after the rejected edit', !!r101, `room ${r101?.number} ${r101?.status}`);

  // ── F08 maintenance blocking ───────────────────────────────────────────────
  const r303 = (await apiAs('diana.manager', 'GET', 'rooms/?search=303')).data.results.find((r) => r.number === '303');
  const r205 = (await apiAs('diana.manager', 'GET', 'rooms/?search=205')).data.results.find((r) => r.number === '205');
  await go('/maintenance');
  await clickText('button', 'Block a room');
  await waitFor(`document.querySelector('.modal')`);
  await fill('Room', r205.id);
  await fill('From', d(3));
  await fill('To (inclusive)', d(4));
  await fill('Reason', `${RUN} (fictional)`);
  await clickText('.modal-foot button', 'Create block');
  const tConf = await toastHas('/Not allowed|reservations/i');
  check('F08 · block overlapping existing reservations refused (409)', /active reservations/i.test(tConf || ''), tConf);
  await fill('Room', r303.id);
  await fill('From', d(60));
  await fill('To (inclusive)', d(61));
  await clickText('.modal-foot button', 'Create block');
  const tBlock = await toastHas('/created|blocked|saved/i');
  await reload();
  const blk = (await apiAs('diana.manager', 'GET', `maintenance-blocks/?room=${r303.id}&status=scheduled`)).data.results.find((b) => b.start_date === d(60));
  const shown = await ev(`document.body.innerText.includes(${JSON.stringify(RUN)})`);
  check('F08 · block created via UI, persisted, visible after refresh', !!tBlock && !!blk && shown, `${tBlock} · block #${blk?.id} ${blk?.start_date}→${blk?.end_date}`);
  if (blk) created.push(`maintenance block #${blk.id} (room 303, cancelled afterwards)`);
  const avail = (await apiAs('diana.manager', 'GET', `availability/?check_in=${d(60)}&check_out=${d(61)}&room_type_id=${r303.room_type_id}`)).data.results[0];
  check('F08 · blocked room excluded from availability for those dates', !avail.available_rooms.some((x) => x.id === r303.id) && avail.blocked_rooms >= 1, `available: ${avail.available_rooms.map((x) => x.number).join(', ')}`);
  const cancelBtn = await ev(`(()=>{const tr=[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${JSON.stringify(RUN)}) && [...r.querySelectorAll('button')].some(b=>b.textContent.trim()==='Cancel'));const b=tr&&[...tr.querySelectorAll('button')].find(b=>b.textContent.trim()==='Cancel');if(!b)return false;b.click();return true})()`);
  await waitFor(`[...document.querySelectorAll('.modal button')].some(b=>b.textContent.includes('Cancel block'))`);
  await clickText('.modal button', 'Cancel block');
  await toastHas('/cancel/i');
  const blk2 = blk && (await apiAs('diana.manager', 'GET', `maintenance-blocks/${blk.id}/`)).data;
  check('F08 · block cancelled through UI confirmation dialog; room released', cancelBtn && blk2?.status === 'cancelled', blk2?.status);

  await go('/settings');
  await clickTab('Cancellation policies');
  const pol = await waitFor(`['Flexible','Moderate','Non-refundable'].every(n=>document.body.innerText.includes(n)) && 'ok'`);
  check('F11 · cancellation policies listed from API (manager settings)', !!pol);

  // ── F11 cancellation by the guest (server fee preview) ────────────────────
  await uiLogin('amina.guest');
  await go('/book');
  await fill('Arrival', d(50));
  await fill('Departure', d(52));
  await fill('Room type', std.id);
  await ev(`document.querySelector('form button[type=submit]').click(); true`);
  await waitFor(`document.querySelectorAll('.plan-opt').length`);
  await ev(`(()=>{const o=[...document.querySelectorAll('.plan-opt')].find(o=>o.innerText.includes('Best Available Rate'));o.querySelector('button').click();return true})()`);
  await sleep(250);
  await clickText('button', 'Review booking');
  await sleep(250);
  await clickText('button', 'Confirm reservation');
  const code = await waitFor(`(document.querySelector('.empty h4')?.textContent||'').match(/OH-\\d+/)?.[0]`);
  check('F11 · guest booked a flexible-rate stay for the cancellation test', !!code, code);
  created.push(`reservation ${code} (guest, flexible rate, cancelled by the test)`);
  await go('/my-stays');
  await ev(`[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes('${code}')).click(); true`);
  await waitFor(`document.querySelector('.modal')`);
  await clickText('.modal button', 'Cancel reservation');
  const top = `[...document.querySelectorAll('.modal')].pop()`;
  await waitFor(`${top}.innerText.includes('Keep reservation')`);
  const prev = await waitFor(`!document.body.innerText.includes('Checking the fee') && ${top}.querySelector('.form-alert')?.innerText`);
  await fill('Reason', 'E2E cancellation test (fictional)');
  await ev(`[...${top}.querySelectorAll('.modal-foot button')].find(b=>b.textContent.includes('Cancel reservation')).click(); true`);
  const tCan = await toastHas('/cancelled/i');
  await reload();
  const rc = (await apiAs('brian.front', 'GET', `reservations/?search=${code}`)).data.results[0];
  await clickTab('Past & cancelled'); // cancelled stays move from "Upcoming" to this tab
  const showsCancelled = await waitFor(`[...document.querySelectorAll('tbody tr')].some(r=>r.innerText.includes('${code}') && /cancel/i.test(r.innerText))`);
  check('F11 · server fee preview shown; cancellation persisted with the policy fee', /Free cancellation/i.test(prev || '') && !!tCan && rc.status === 'cancelled' && rc.cancellation_fee === '0.00' && showsCancelled, `preview "${(prev || '').replace(/\s+/g, ' ').slice(0, 80)}" · ${rc.status}, fee ${rc.cancellation_fee}`);
} catch (e) {
  results.push(`FAIL  test harness exception — ${e.stack || e}`);
}
results.push(`JS errors during run: ${errors.length}`);
errors.forEach((e) => results.push('   ' + e.slice(0, 300)));
results.push(`API 5xx responses seen by the browser: ${httpFailures.length}`);
results.push(`Records written by this run: ${created.join('; ') || 'none'}`);
results.push(`Duration: ${Math.round((Date.now() - t0) / 1000)}s`);
console.log(results.join('\n'));
ws.close();
chrome.kill();
process.exit(0);
