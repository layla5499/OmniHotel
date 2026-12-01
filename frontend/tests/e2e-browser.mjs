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
  '--headless=new', '--remote-debugging-port=9334', `--user-data-dir=${path.join(OUT, 'profile')}`, '--no-first-run', '--window-size=1440,900', 'about:blank',
], { stdio: 'ignore' });
let wsUrl;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(250);
  try { wsUrl = (await (await fetch('http://127.0.0.1:9334/json/list')).json()).find((t) => t.type === 'page')?.webSocketDebuggerUrl; } catch {}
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
try {
  // ── 0. login page + bad credentials ─────────────────────────────────────────
  await send('Page.navigate', { url: `${BASE}/login` });
  await waitFor(`document.querySelector('form')`);
  check('Login page renders with official logo', (await ev(`document.querySelector('.logo img')?.naturalWidth`)) > 0);
  await paceLogin();
  await ev(`(()=>{const set=(i,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,v);i.dispatchEvent(new Event('input',{bubbles:true}))};const [u,p]=document.querySelectorAll('form input');set(u,'diana.manager');set(p,'wrong-password');document.querySelector('form button[type=submit]').click();return true})()`);
  const badMsg = await waitFor(`document.querySelector('.alert, .form-alert, [role=alert]')?.innerText`);
  check('Wrong password rejected by API with message', /Invalid username or password/.test(badMsg || ''), badMsg);

  // ── 1. route sweep for every role (real API data) ───────────────────────────
  const ROLES = {
    'amina.guest': ['/book', '/my-stays', '/profile', '/dashboard'],
    'grace.hk': ['/housekeeping', '/rooms', '/front-desk'],
    'brian.front': ['/dashboard', '/booking', '/calendar', '/guests', '/front-desk', '/housekeeping', '/maintenance', '/rooms', '/charges', '/billing', '/room-types', '/reports', '/users'],
    'diana.manager': ['/dashboard', '/booking', '/calendar', '/guests', '/front-desk', '/housekeeping', '/maintenance', '/rooms', '/charges', '/billing', '/reports', '/room-types', '/users', '/settings'],
  };
  const expectDenied = { 'amina.guest': ['/dashboard'], 'grace.hk': ['/front-desk'], 'brian.front': ['/users', '/reports'] }; // UI design: reports are manager-only
  for (const [u, routes] of Object.entries(ROLES)) {
    const ok = await uiLogin(u);
    check(`${u}: signs in through the API`, !!ok);
    for (const r of routes) {
      const before = errors.length;
      await go(r);
      const info = await ev(`({ title: document.querySelector('.topbar h1')?.textContent, denied: document.body.innerText.includes('Permission denied'), rows: document.querySelectorAll('tbody tr').length })`);
      const shouldDeny = (expectDenied[u] || []).includes(r);
      check(`${u} ${r}`, info.denied === shouldDeny && errors.length === before, `${info.title} · rows=${info.rows}${info.denied ? ' · permission-denied page' : ''}${errors.length > before ? ' · JS ERRORS ' + errors.slice(before).join(' || ') : ''}`);
      if (u === 'diana.manager' && ['/dashboard', '/calendar', '/reports', '/billing'].includes(r)) await shot(`mgr${r.replace('/', '-')}`);
    }
  }

  // ── 2. seven-step workflow through the UI ───────────────────────────────────
  // Step 1–3: guest selects dates (defaults: today → +2, 2 adults), gets a quote, reserves.
  await uiLogin('amina.guest');
  await go('/book');
  await ev(`document.querySelector('form button[type=submit]').click(); true`);
  const offers = await waitFor(`document.querySelectorAll('.plan-opt').length`);
  check('Step 1 · availability search returns offers from the API', offers > 0, `${offers} rate offers`);
  const quoteText = await ev(`document.querySelector('.plan-opt')?.innerText.replace(/\\s+/g,' ')`);
  await ev(`[...document.querySelectorAll('.plan-opt button')].find(b=>!b.disabled)?.click(); true`);
  await sleep(300);
  check('Step 2 · rate quote shown (nightly × nights + VAT)', /KES/.test(quoteText || ''), quoteText?.slice(0, 120));
  await clickText('button', 'Review booking');
  await sleep(300);
  await shot('w1-guest-review');
  await clickText('button', 'Confirm reservation');
  const doneTitle = await waitFor(`(document.querySelector('.empty h4')?.textContent||'').match(/Reservation OH-\\d+/) && document.querySelector('.empty h4').textContent`);
  const code = doneTitle?.match(/OH-\d+/)?.[0];
  check('Step 3 · reservation created and confirmed', !!code, doneTitle);
  created.push(`reservation ${code} (guest amina.guest)`);
  await shot('w2-guest-confirmed');
  await go('/my-stays');
  await reload();
  const persisted = await waitFor(`document.body.innerText.includes(${JSON.stringify(code)})`);
  check('Reservation persists after a full browser refresh (session restored, data from PostgreSQL)', !!persisted);

  // Step 4: receptionist checks the guest in.
  await uiLogin('brian.front');
  await go('/front-desk');
  check('Step 4 · new reservation listed in today’s arrivals', (await clickInRow(code, 'Check in')) === true);
  await waitFor(`document.querySelector('.modal')`);
  await shot('w3-checkin-modal');
  await clickText('.modal button', 'Complete check-in');
  const tIn = await waitFor(`[...document.querySelectorAll('.toast')].map(t=>t.innerText).join(' ').match(/checked in|Not allowed|failed/i) && [...document.querySelectorAll('.toast')].map(t=>t.innerText.replace(/\\s+/g,' ')).join(' | ')`);
  check('Step 4 · check-in accepted by the API', /checked in/i.test(tIn || ''), tIn);
  const resApi = (await apiAs('brian.front', 'GET', `reservations/?search=${code}`)).data.results[0];
  check('Step 4 · DB: reservation checked_in, stay in_house, invoice open', resApi.status === 'checked_in' && resApi.stay?.status === 'in_house' && resApi.invoice?.status === 'open', `${resApi.status} / ${resApi.stay?.status} / ${resApi.invoice?.status} / room ${resApi.room_number}`);
  const roomNo = resApi.room_number;

  // Step 5: service charge from the in-house list.
  await reload();
  await clickTab('In house');
  await sleep(300);
  check('Step 5 · guest appears under In house', (await clickInRow(code, 'Charge')) === true);
  await waitFor(`document.querySelector('.modal')`);
  await fill('Category', 'restaurant');
  await fill('Description', 'E2E dinner for two (fictional)');
  await fill('Quantity', '2');
  await fill('Unit price', '1500.00');
  await sleep(150);
  await clickText('.modal-foot button, .modal button', 'Post');
  const tCh = await waitFor(`[...document.querySelectorAll('.toast')].map(t=>t.innerText).join(' ').match(/Charge posted|failed|Not allowed/i) && [...document.querySelectorAll('.toast')].map(t=>t.innerText.replace(/\\s+/g,' ')).join(' | ')`);
  check('Step 5 · charge posted', /Charge posted/i.test(tCh || ''), tCh);
  const inv1 = (await apiAs('brian.front', 'GET', `invoices/${resApi.invoice.id}/`)).data;
  check('Step 5 · DB: invoice includes the charge', inv1.lines.some((l) => l.description.includes('E2E dinner')) && inv1.lines.length === 2, `subtotal ${inv1.subtotal}, VAT ${inv1.tax_amount}, total ${inv1.total}`);

  // Step 6: checkout → invoice → simulated payment.
  await reload();
  await clickTab('In house');
  await sleep(300);
  await clickInRow(code, 'Check out');
  await waitFor(`document.querySelector('.modal')`);
  await clickText('.modal-foot button', 'Check out', true);
  const invOpen = await waitFor(`[...document.querySelectorAll('.modal label')].some(l=>l.textContent.startsWith('Amount'))`);
  check('Step 6 · checkout done, invoice opens for settlement', !!invOpen, await toast());
  await shot('w4-invoice-after-checkout');
  const balancePh = await ev(`(()=>{const l=[...document.querySelectorAll('.modal label')].find(l=>l.textContent.startsWith('Amount'));return document.getElementById(l.htmlFor).placeholder})()`);
  await fill('Amount', '999999');
  await clickText('.modal button', 'Record payment');
  const overErr = await waitFor(`document.querySelector('.modal .field-error')?.textContent`);
  check('Validation · overpayment rejected with field-level message', /exceeds the outstanding balance/i.test(overErr || ''), overErr);
  await fill('Amount', balancePh);
  await clickText('.modal button', 'Record payment');
  const tPay = await waitFor(`[...document.querySelectorAll('.toast')].map(t=>t.innerText).join(' ').match(/Payment recorded/i) && 'ok'`);
  check('Step 6 · simulated payment recorded', !!tPay, `KES ${balancePh}`);
  const afterOut = (await apiAs('brian.front', 'GET', `reservations/?search=${code}`)).data.results[0];
  const roomAfterOut = (await apiAs('brian.front', 'GET', `rooms/?search=${roomNo}`)).data.results.find((r) => r.number === roomNo);
  check('Step 6 · DB: checked_out, invoice paid, room dirty', afterOut.status === 'checked_out' && afterOut.invoice.status === 'paid' && roomAfterOut.status === 'dirty', `${afterOut.status} / invoice ${afterOut.invoice.status} / room ${roomNo} ${roomAfterOut.status}`);
  const tasks = (await apiAs('diana.manager', 'GET', `housekeeping-tasks/?room=${roomAfterOut.id}&status=pending`)).data.results;
  check('Step 6 · DB: departure-clean task created automatically', tasks.some((t) => t.task_type === 'checkout_clean' && t.reservation_code === code));

  // Step 7: housekeeper claims, starts and completes the clean.
  await uiLogin('grace.hk');
  await go('/housekeeping');
  await clickTab('Unassigned'); // new departure cleans wait here until a housekeeper claims them
  await sleep(300);
  const rowKey = `${roomNo}`;
  const claim = await ev(`(()=>{const tr=[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes(${JSON.stringify(code)}) || (r.innerText.includes('${rowKey}') && r.innerText.toLowerCase().includes('departure')));if(!tr)return 'no-row';const b=[...tr.querySelectorAll('button')].find(b=>b.textContent.includes('Claim'));if(!b)return 'no-claim';b.click();return true})()`);
  await waitFor(`[...document.querySelectorAll('.toast')].map(t=>t.innerText).join(' ').includes('claimed')`);
  check('Step 7 · housekeeper claims the departure clean', claim === true, String(claim));
  await sleep(400);
  await clickTab('My tasks');
  await sleep(300);
  const start = await ev(`(()=>{const tr=[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes('${rowKey}') && r.innerText.toLowerCase().includes('departure'));const b=tr&&[...tr.querySelectorAll('button')].find(b=>b.textContent.includes('Start'));if(!b)return 'no-start';b.click();return true})()`);
  await waitFor(`[...document.querySelectorAll('.toast')].map(t=>t.innerText).join(' ').includes('Started')`);
  const roomCleaning = (await apiAs('diana.manager', 'GET', `rooms/${roomAfterOut.id}/`)).data.status;
  check('Step 7 · start → room shows cleaning', start === true && roomCleaning === 'cleaning', roomCleaning);
  await sleep(400);
  const done = await ev(`(()=>{const tr=[...document.querySelectorAll('tbody tr')].find(r=>r.innerText.includes('${rowKey}') && r.innerText.toLowerCase().includes('departure'));const b=tr&&[...tr.querySelectorAll('button')].find(b=>b.textContent.includes('Room ready'));if(!b)return 'no-ready';b.click();return true})()`);
  const tReady = await waitFor(`[...document.querySelectorAll('.toast')].map(t=>t.innerText).join(' ').match(/is ready/) && 'ok'`);
  await shot('w5-housekeeping-done');
  const roomFinal = (await apiAs('diana.manager', 'GET', `rooms/${roomAfterOut.id}/`)).data;
  check('Step 7 · complete → room clean and available again', done === true && !!tReady && roomFinal.status === 'available' && roomFinal.housekeeping_status === 'clean', `${roomFinal.housekeeping_status} / ${roomFinal.status}`);

  // Results visible on other screens (manager): dashboard, reports, audit log.
  await uiLogin('diana.manager');
  await go('/settings');
  await clickTab('Audit log');
  const audit = await waitFor(`document.body.innerText.includes(${JSON.stringify(code)}) && 'ok'`);
  check('Audit log (manager UI) shows the workflow records', !!audit);
  await go('/reports');
  const repOk = await waitFor(`document.querySelectorAll('.kpi').length > 0 && 'ok'`);
  check('Reports page renders API-computed KPIs', !!repOk);

  // ── 3. double booking prevented (stale quote in the UI vs. a concurrent booking) ─
  const d = (n) => { const x = new Date(Date.now() + 3 * 3600e3); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const ci = d(40), co = d(42);
  await uiLogin('amina.guest');
  await go('/book');
  await fill('Arrival', ci);
  await fill('Departure', co);
  await fill('Room type', (await apiAs('diana.manager', 'GET', 'room-types/?search=EXE')).data.results[0].id);
  await ev(`document.querySelector('form button[type=submit]').click(); true`);
  await waitFor(`document.querySelectorAll('.plan-opt').length`);
  const availBefore = await ev(`document.querySelector('.offer')?.innerText.match(/(\\d+) of (\\d+) available/)?.[0]`);
  await ev(`[...document.querySelectorAll('.plan-opt button')].find(b=>!b.disabled)?.click(); true`);
  await sleep(200);
  await clickText('button', 'Review booking');
  await sleep(200);
  // Meanwhile the front desk books every remaining Executive Suite for the same dates.
  const exe = (await apiAs('brian.front', 'GET', `availability/?check_in=${ci}&check_out=${co}&adults=2`)).data.results.find((r) => r.room_type.code === 'EXE');
  const guestId = (await apiAs('brian.front', 'GET', 'guests/?search=okafor')).data.results[0].id;
  const blockers = [];
  for (const room of exe.available_rooms) {
    const r = await apiAs('brian.front', 'POST', 'reservations/', { rate_plan_id: exe.plans[0].id, guest_id: guestId, room_id: room.id, check_in: ci, check_out: co, adults: 1 });
    if (r.status === 201) { blockers.push(r.data); created.push(`reservation ${r.data.code} (room ${room.number}, double-booking test — cancelled afterwards)`); }
  }
  const dup = await apiAs('brian.front', 'POST', 'reservations/', { rate_plan_id: exe.plans[0].id, guest_id: guestId, room_id: exe.available_rooms[0].id, check_in: ci, check_out: co, adults: 1 });
  check('Double booking · API rejects a second booking of the same room/dates', dup.status === 409, `${dup.status} ${dup.data?.detail}`);
  await clickText('button', 'Confirm reservation');
  const tDb = await waitFor(`[...document.querySelectorAll('.toast')].map(t=>t.innerText).join(' ').match(/Not allowed|available/i) && [...document.querySelectorAll('.toast')].map(t=>t.innerText.replace(/\\s+/g,' ')).join(' | ')`);
  const soldOut = await waitFor(`document.body.innerText.toLowerCase().includes('sold out') && 'ok'`);
  await shot('w6-double-booking-blocked');
  check('Double booking · guest’s stale booking refused in the UI (409) and results refreshed to Sold out', /Not allowed/i.test(tDb || '') && !!soldOut, `${availBefore} before → ${tDb}`);
  for (const b of blockers) await apiAs('brian.front', 'POST', `reservations/${b.id}/cancel/`, { reason: 'E2E double-booking test cleanup' });

  // ── 4. validation + permission states in the UI ─────────────────────────────
  await uiLogin('brian.front');
  await go('/guests');
  await clickText('button', 'New guest');
  await waitFor(`document.querySelector('.modal')`);
  await fill('First name', 'X');
  await fill('Email', 'not-an-email');
  await clickText('.modal-foot button', 'Create guest');
  const fieldErrs = await waitFor(`document.querySelectorAll('.modal .field-error').length >= 2 && [...document.querySelectorAll('.modal .field-error')].map(e=>e.textContent).join(' | ')`);
  check('Validation · invalid guest shows server field-level errors', !!fieldErrs, fieldErrs);
  await shot('w7-validation');
  await go('/users');
  check('Permission · receptionist sees permission-denied page for Users', !!(await ev(`document.body.innerText.includes('Permission denied')`)));

} catch (e) {
  results.push(`FAIL  test harness exception — ${e.stack || e}`);
}

results.push(`JS errors during run: ${errors.length}`);
errors.forEach((e) => results.push('   ' + e.slice(0, 300)));
results.push(`API 5xx responses seen by the browser: ${httpFailures.length}`);
httpFailures.forEach((e) => results.push('   ' + e));
results.push(`Records written to the dev database by this run: ${created.join('; ') || 'none'}`);
results.push(`Duration: ${Math.round((Date.now() - t0) / 1000)}s`);
console.log(results.join('\n'));
ws.close();
chrome.kill();
process.exit(0);
