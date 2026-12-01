// Headless check of the Phase 2 demo business rules (no browser needed).
// Run from frontend/:  node tests/workflow.test.mjs
// NOTE: these exercise the browser demo store. The real acceptance tests run against Django in Phase 5.
import assert from 'node:assert/strict';
import * as S from '../src/services/demoStore.js';
import { addDays, dayOf, setTimeZone, todayISO } from '../src/services/format.js';
import { invoiceTotals, roomStatus, isRoomBookable } from '../src/services/rules.js';

let pass = 0;
const t = (name, fn) => {
  try {
    fn();
    pass++;
    console.log('PASS', name);
  } catch (e) {
    console.log('FAIL', name, '->', e.detail || e.message, e.fields ? JSON.stringify(e.fields) : '');
    process.exitCode = 1;
  }
};
const expectErr = (fn, status) => {
  try {
    fn();
  } catch (e) {
    assert.equal(e.status, status, `expected ${status}, got ${e.status}: ${e.detail || e.message}`);
    return e;
  }
  assert.fail('expected an error');
};

const T = todayISO();
const guest = S.login('amina.guest', 'Demo@1234');
const desk = S.login('brian.front', 'Demo@1234');
const hk = S.login('grace.hk', 'Demo@1234');
const mgr = S.login('diana.manager', 'Demo@1234');
const other = S.login('omar.manager', 'Demo@1234');
let res;
let task;
const roomOf = (id) => S.getState().rooms.find((r) => r.id === id);

t('login rejects bad password', () => expectErr(() => S.login('amina.guest', 'nope'), 401));
t('1. dates: inverted range rejected with field error', () => {
  const e = expectErr(() => S.searchAvailability(guest, { checkIn: addDays(T, 3), checkOut: addDays(T, 1), adults: 2 }), 400);
  assert.ok(e.fields.checkOut);
});
t('1. dates: past arrival rejected', () => {
  const e = expectErr(() => S.searchAvailability(guest, { checkIn: addDays(T, -1), checkOut: addDays(T, 1), adults: 1 }), 400);
  assert.ok(e.fields.checkIn);
});
t('2. rate quote with 16% VAT; maintenance room excluded', () => {
  const r = S.searchAvailability(guest, { checkIn: T, checkOut: addDays(T, 2), adults: 2, children: 0 });
  const std = r.find((x) => x.roomType.code === 'STD');
  const bar = std.plans.find((p) => p.plan.code === 'BAR').quote;
  assert.equal(bar.nights, 2);
  assert.equal(bar.subtotal, 1900000);
  assert.equal(bar.tax, 304000);
  assert.equal(bar.total, 2204000);
  assert.ok(!std.availableRooms.some((rm) => rm.number === '104'));
});
t('3. guest creates reservation (stored, confirmed)', () => {
  res = S.createReservation(guest, { checkIn: T, checkOut: addDays(T, 2), adults: 2, children: 0, ratePlanId: 'rp1' });
  assert.equal(res.status, 'confirmed');
  assert.ok(S.getState().reservations.some((r) => r.id === res.id));
});
t('rule: no double booking on the same room', () => {
  const e = expectErr(() => S.createReservation(desk, { checkIn: T, checkOut: addDays(T, 1), adults: 1, ratePlanId: 'rp1', roomId: res.roomId, guestId: 'g2' }), 409);
  assert.match(e.detail, /already booked/);
});
t('rule: maintenance-blocked room cannot be booked', () => expectErr(() => S.createReservation(desk, { checkIn: T, checkOut: addDays(T, 1), adults: 1, ratePlanId: 'rp1', roomId: 'r104', guestId: 'g2' }), 409));
t('rule: block overlapping a reservation is rejected', () => expectErr(() => S.saveBlock(mgr, { roomId: res.roomId, reason: 'Paint job', startDate: T, endDate: T }), 409));
t('validation: capacity exceeded', () => {
  const e = expectErr(() => S.createReservation(desk, { checkIn: T, checkOut: addDays(T, 1), adults: 5, ratePlanId: 'rp1', guestId: 'g2' }), 400);
  assert.ok(e.fields.adults);
});
t('authZ: guest cannot check in', () => expectErr(() => S.checkIn(guest, res.id), 403));
t('4. check-in creates Stay; room occupied', () => {
  const { stay } = S.checkIn(desk, res.id);
  assert.equal(stay.status, 'in_house');
  assert.equal(roomStatus(S.getState(), roomOf(res.roomId)), 'occupied');
});
t('duplicate check-in rejected', () => expectErr(() => S.checkIn(desk, res.id), 409));
t('5. service charge updates invoice total (integer cents)', () => {
  const inv = () => S.getState().invoices.find((i) => i.reservationId === res.id);
  const before = invoiceTotals(S.getState(), inv()).total;
  S.postCharge(desk, { reservationId: res.id, category: 'restaurant', description: 'Dinner', quantity: 2, unitPrice: 150050 });
  const after = invoiceTotals(S.getState(), inv()).total;
  assert.equal(after - before, 300100 + Math.round(300100 * 0.16));
});
t('validation: invalid charge -> field errors', () => {
  const e = expectErr(() => S.postCharge(desk, { reservationId: res.id, category: 'x', description: '', quantity: 0, unitPrice: -1 }), 400);
  assert.ok(e.fields.category && e.fields.quantity && e.fields.unitPrice && e.fields.description);
});
t('payments: partial -> partially_paid; overpayment rejected', () => {
  const inv = S.getState().invoices.find((i) => i.reservationId === res.id);
  S.recordPayment(desk, { invoiceId: inv.id, amount: 100000, method: 'cash' });
  assert.equal(S.getState().invoices.find((i) => i.id === inv.id).status, 'partially_paid');
  expectErr(() => S.recordPayment(desk, { invoiceId: inv.id, amount: 999999999, method: 'cash' }), 400);
});
t('6. checkout: invoice issued, room dirty, cleaning task created', () => {
  const out = S.checkOut(desk, res.id);
  task = out.task;
  const st = S.getState();
  assert.equal(st.reservations.find((r) => r.id === res.id).status, 'checked_out');
  assert.equal(roomOf(res.roomId).housekeeping, 'dirty');
  assert.equal(roomStatus(st, roomOf(res.roomId)), 'dirty');
  assert.equal(task.type, 'checkout_clean');
  assert.ok(['issued', 'partially_paid'].includes(out.invoice.status));
});
t('authZ: housekeeper cannot work a task assigned to someone else', () => {
  S.assignTask(desk, task.id, 'u5');
  expectErr(() => S.advanceTask(hk, task.id, 'in_progress'), 403);
  S.assignTask(desk, task.id, 'u3');
});
t('7. cleaning: start -> cleaning; complete -> available', () => {
  S.advanceTask(hk, task.id, 'in_progress');
  assert.equal(roomStatus(S.getState(), roomOf(res.roomId)), 'cleaning');
  S.advanceTask(hk, task.id, 'completed');
  assert.equal(roomStatus(S.getState(), roomOf(res.roomId)), 'available');
});
t('cancellation: free outside window, fee inside; room released', () => {
  const far = S.createReservation(guest, { checkIn: addDays(T, 20), checkOut: addDays(T, 22), adults: 1, ratePlanId: 'rp1' });
  assert.equal(S.cancelReservation(guest, far.id, { reason: 'Plans changed' }).fee, 0);
  const near = S.createReservation(desk, { checkIn: addDays(T, 1), checkOut: addDays(T, 3), adults: 1, ratePlanId: 'rp2', guestId: 'g5' });
  assert.equal(S.cancelReservation(desk, near.id, { reason: 'No longer needed' }).fee, 807500 * 2);
  assert.ok(isRoomBookable(S.getState(), roomOf(near.roomId), addDays(T, 1), addDays(T, 3)));
});
t("ownership: guest cannot cancel another guest's reservation", () => expectErr(() => S.cancelReservation(guest, 'res22', { reason: 'test' }), 404));
t('tenant isolation: other hotel gets 404 / only own inventory', () => {
  expectErr(() => S.checkOut(other, 'res16'), 404);
  const r = S.searchAvailability(other, { checkIn: T, checkOut: addDays(T, 1), adults: 1 });
  assert.ok(r.length > 0 && r.every((x) => x.roomType.hotelId === 'h2'));
});
t('authZ: housekeeper cannot add rooms or view reports', () => {
  expectErr(() => S.saveRoom(hk, { number: '999', floor: 9, roomTypeId: 'rt1' }), 403);
  expectErr(() => S.report(hk, { from: T, to: T }), 403);
});
t('validation: duplicate room number in hotel', () => {
  const e = expectErr(() => S.saveRoom(mgr, { number: '101', floor: 1, roomTypeId: 'rt1', active: true }), 400);
  assert.ok(e.fields.number);
});
t('report: 30-day series, sane occupancy, revenue > 0', () => {
  const rep = S.report(mgr, { from: addDays(T, -29), to: T });
  assert.equal(rep.series.length, 30);
  assert.ok(rep.kpis.occupancy > 0 && rep.kpis.occupancy <= 100);
  assert.ok(rep.kpis.totalRevenue > 0);
});
t('report: invalid range rejected', () => expectErr(() => S.report(mgr, { from: T, to: addDays(T, -1) }), 400));

// Phase 4 API adapter: exact money conversion and record mapping (no floats, string ids, camelCase).
const { cents, mappers } = await import('../src/services/apiStore.js');
t('time zone: UTC API timestamps map to the hotel calendar day', () => {
  setTimeZone('Africa/Nairobi');
  assert.equal(dayOf('2026-11-30T22:30:00Z'), '2026-12-01'); // 01:30 in Nairobi is already the next day
  assert.equal(dayOf('2026-12-01T20:59:00Z'), '2026-12-01');
  assert.equal(dayOf('2026-12-01T21:00:00Z'), '2026-12-02');
});
t('adapter: decimal strings convert to exact integer cents', () => {
  assert.equal(cents('14000.00'), 1400000);
  assert.equal(cents('0.10'), 10);
  assert.equal(cents('1234.5'), 123450);
  assert.equal(cents('-75.05'), -7505);
  assert.equal(cents(null), 0);
  assert.equal(cents('0.10') + cents('0.20'), cents('0.30')); // integer sums: no 0.1 + 0.2 float drift
});
t('adapter: API reservation maps to the page shape', () => {
  const r = mappers.reservation({ id: 7, code: 'OH-1040', guest_id: 3, room_id: 12, room_type_id: 1, rate_plan_id: 2, check_in: '2026-12-01',
    check_out: '2026-12-03', adults: 2, children: 0, status: 'confirmed', nightly_rate: '8075.00', source: 'website', notes: '',
    created_at: '2026-12-01T06:00:00+03:00', created_by_id: 1, cancelled_at: null, cancellation_fee: '0.00', cancellation_reason: '' }, '1');
  assert.equal(r.id, '7');
  assert.equal(r.roomId, '12');
  assert.equal(r.nightlyRate, 807500);
  assert.equal(r.checkIn, '2026-12-01');
});
t('adapter: invoice keeps the server totals authoritative', () => {
  const inv = mappers.invoice({ id: 5, number: 'INV-5023', reservation_id: 7, status: 'partially_paid', subtotal: '19150.00', tax_amount: '3064.00',
    tax_rate: '16.00', total: '22214.00', amount_paid: '20000.00', balance: '2214.00', issued_at: null, created_at: '2026-12-01T06:00:00+03:00' }, '1');
  const totals = invoiceTotals({ reservations: [], charges: [], roomTypes: [], ratePlans: [], hotels: [], payments: [] }, inv);
  assert.equal(totals.total, 2221400);
  assert.equal(totals.balance, 221400);
  assert.equal(totals.paid, 2000000);
});

console.log(`\n${pass} checks passed${process.exitCode ? ' - SOME FAILED' : ''}`);
