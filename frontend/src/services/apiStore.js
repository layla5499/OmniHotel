// API-backed data store (Phase 4). Replaces the browser demo store.
//
// The Django API is the single source of truth. This module:
//   1. loads a hotel-scoped snapshot for the signed-in role (only endpoints that role may read),
//   2. maps API records (snake_case, decimal strings, numeric ids) into the shapes the pages already use
//      (camelCase, integer cents, string ids),
//   3. exposes mutations with the same signatures the pages call; each one sends the request, then reloads
//      the snapshot from PostgreSQL so every screen shows persisted state.
import { ApiError, getAll, http } from './http.js';
import { can } from './permissions.js';
import { setTimeZone } from './format.js';

// ── conversions ──────────────────────────────────────────────────────────────
const sid = (v) => (v === null || v === undefined || v === '' ? null : String(v));
const nid = (v) => (v === null || v === undefined || v === '' ? null : /^\d+$/.test(String(v)) ? Number(v) : v);
/** "1234.50" → 123450 (exact, no float maths). */
export function cents(v) {
  if (v === null || v === undefined || v === '') return 0;
  const s = String(v);
  const neg = s.startsWith('-');
  const [whole, frac = ''] = s.replace('-', '').split('.');
  const c = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return neg ? -c : c;
}
/** 123450 → "1234.50"; invalid input is sent as-is so the server returns a field error. */
const money = (c) => (Number.isInteger(c) ? `${c < 0 ? '-' : ''}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, '0')}` : 'invalid');
const hhmm = (t) => (t ? String(t).slice(0, 5) : '');
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

// ── API → frontend mappers ───────────────────────────────────────────────────
const M = {
  user: (u, hotelId) => ({
    id: sid(u.id), hotelId: sid(hotelId), username: u.username, name: u.name, email: u.email || '', role: u.role,
    active: u.active !== false, lastLogin: u.last_login || null,
  }),
  me: (u) => ({
    id: sid(u.id), hotelId: sid(u.hotel?.id), username: u.username, name: u.name, email: u.email, role: u.role, active: true,
    firstName: u.first_name, lastName: u.last_name, guestId: sid(u.guest_id), hotel: u.hotel,
  }),
  hotel: (h) => ({
    id: sid(h.id), code: h.code, name: h.name, city: h.city, address: h.address || '', phone: h.phone || '', email: h.email || '',
    currency: h.currency, taxRate: Number(h.tax_rate), checkInTime: hhmm(h.check_in_time), checkOutTime: hhmm(h.check_out_time),
    timeZone: h.time_zone,
  }),
  policy: (p, H) => ({
    id: sid(p.id), hotelId: H, name: p.name, freeCancelHours: p.free_cancel_hours, feeType: p.fee_type, feeValue: Number(p.fee_value),
    description: p.description || '',
  }),
  roomType: (t, H) => ({
    id: sid(t.id), hotelId: H, code: t.code, name: t.name, capacity: t.capacity, beds: t.beds || '', sizeSqm: t.size_sqm,
    baseRate: cents(t.base_rate), description: t.description || '', active: t.active !== false,
  }),
  ratePlan: (p, H) => ({
    id: sid(p.id), hotelId: H, roomTypeId: sid(p.room_type_id), code: p.code, name: p.name, nightlyRate: cents(p.nightly_rate),
    minNights: p.min_nights, includesBreakfast: !!p.includes_breakfast, cancellationPolicyId: sid(p.cancellation_policy_id), active: p.active !== false,
  }),
  room: (r, H) => ({
    id: sid(r.id), hotelId: H, number: r.number, floor: r.floor, roomTypeId: sid(r.room_type_id), housekeeping: r.housekeeping_status,
    active: r.active !== false, notes: r.notes || '', serverStatus: r.status,
  }),
  guest: (g, H) => ({
    id: sid(g.id), hotelId: H, firstName: g.first_name, lastName: g.last_name, email: g.email, phone: g.phone, country: g.country,
    idDocument: g.id_document || '', vip: !!g.vip, notes: g.notes || '', userId: sid(g.user_id), createdAt: g.created_at,
    reservationCount: g.reservation_count,
  }),
  reservation: (r, H) => ({
    id: sid(r.id), code: r.code, hotelId: H, guestId: sid(r.guest_id), roomId: sid(r.room_id), roomTypeId: sid(r.room_type_id),
    ratePlanId: sid(r.rate_plan_id), checkIn: r.check_in, checkOut: r.check_out, adults: r.adults, children: r.children, status: r.status,
    nightlyRate: cents(r.nightly_rate), source: r.source, notes: r.notes || '', createdAt: r.created_at, createdBy: sid(r.created_by_id),
    cancelledAt: r.cancelled_at, cancellationFee: cents(r.cancellation_fee), cancellationReason: r.cancellation_reason || '',
    guestName: r.guest_name, roomNumber: r.room_number, roomTypeName: r.room_type_name, ratePlanName: r.rate_plan_name,
  }),
  stay: (s, H) => ({
    id: sid(s.id), hotelId: H, reservationId: sid(s.reservation_id), roomId: sid(s.room_id), status: s.status,
    checkedInAt: s.checked_in_at, checkedInBy: sid(s.checked_in_by_id), checkedOutAt: s.checked_out_at, checkedOutBy: sid(s.checked_out_by_id),
  }),
  charge: (c, H) => ({
    id: sid(c.id), hotelId: H, reservationId: sid(c.reservation_id), category: c.category, description: c.description, quantity: c.quantity,
    unitPrice: cents(c.unit_price), amount: cents(c.amount), postedAt: c.posted_at, postedBy: sid(c.posted_by_id), voided: !!c.is_void,
    voidReason: c.void_reason || '',
  }),
  invoice: (i, H) => ({
    id: sid(i.id), number: i.number, hotelId: H, reservationId: sid(i.reservation_id), status: i.status, issuedAt: i.issued_at,
    createdAt: i.created_at, voidReason: i.void_reason || '',
    // Authoritative totals computed by the server (services.refresh_invoice).
    server: { subtotal: cents(i.subtotal), tax: cents(i.tax_amount), taxRate: Number(i.tax_rate), total: cents(i.total), paid: cents(i.amount_paid), balance: cents(i.balance) },
  }),
  payment: (p, H) => ({
    id: sid(p.id), hotelId: H, invoiceId: sid(p.invoice_id), amount: cents(p.amount), method: p.method, reference: p.reference,
    status: p.status, createdAt: p.created_at, createdBy: sid(p.created_by_id),
  }),
  task: (t, H) => ({
    id: sid(t.id), hotelId: H, roomId: sid(t.room_id), reservationId: sid(t.reservation_id), type: t.task_type, priority: t.priority,
    status: t.status, assignedTo: sid(t.assigned_to_id), dueDate: t.due_date, notes: t.notes || '', createdAt: t.created_at,
    startedAt: t.started_at, completedAt: t.completed_at,
  }),
  block: (b, H) => ({
    id: sid(b.id), hotelId: H, roomId: sid(b.room_id), reason: b.reason, startDate: b.start_date, endDate: b.end_date, status: b.status,
    createdBy: sid(b.created_by_id), createdAt: b.created_at, completedAt: b.completed_at,
  }),
  audit: (a, H) => ({ id: sid(a.id), hotelId: H, at: a.created_at, userId: sid(a.user_id), action: a.action, entity: a.entity, entityId: sid(a.entity_id), detail: a.detail }),
};

// ── snapshot state ───────────────────────────────────────────────────────────
const EMPTY = {
  hotels: [], users: [], people: {}, cancellationPolicies: [], roomTypes: [], ratePlans: [], rooms: [], guests: [], reservations: [],
  stays: [], charges: [], invoices: [], payments: [], housekeepingTasks: [], maintenanceBlocks: [], auditLog: [],
};
let state = { ...EMPTY, loaded: false, loadedAt: null };
let session = null; // the signed-in user (frontend shape)
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn(state));

export const getState = () => state;
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let inflight = null;
let queued = false;

async function fetchSnapshot(user) {
  const H = user.hotelId;
  const may = (...perms) => perms.some((p) => can(user, p));
  // Optional lists: skipped when the role lacks the permission; a 403 (e.g. a role change on the server) degrades
  // to an empty list instead of failing the whole screen.
  const list = (cond, path) => (cond ? getAll(path).catch((e) => (e.status === 403 ? [] : Promise.reject(e))) : Promise.resolve([]));
  const [hotel, users, housekeepers, policies, types, plans, rooms, guests, reservations, stays, charges, invoices, payments, tasks, blocks, audit] =
    await Promise.all([
      http.get('hotel/'),
      list(may('users.manage'), 'users/'),
      may('housekeeping.manage') && !may('users.manage') ? http.get('users/housekeepers/') : Promise.resolve([]),
      list(may('roomtype.view', 'reservation.view', 'settings.manage', 'availability.search'), 'cancellation-policies/'),
      list(may('roomtype.view', 'availability.search'), 'room-types/'),
      list(may('roomtype.view', 'availability.search'), 'rate-plans/'),
      list(may('room.view'), 'rooms/'),
      list(may('guest.view', 'profile.edit_own'), 'guests/'),
      list(may('reservation.view', 'frontdesk.operate', 'reservation.create_own'), 'reservations/'),
      list(may('frontdesk.operate', 'reservation.view'), 'stays/'),
      list(may('charge.view', 'invoice.view_own'), 'charges/'),
      list(may('invoice.view', 'invoice.view_own'), 'invoices/'),
      list(may('payment.record', 'invoice.view', 'invoice.view_own'), 'payments/'),
      list(may('housekeeping.view'), 'housekeeping-tasks/'),
      list(may('maintenance.view'), 'maintenance-blocks/'),
      list(may('audit.view'), 'audit-logs/'),
    ]);

  const h = M.hotel(hotel);
  if (h.timeZone) setTimeZone(h.timeZone);
  const s = {
    ...EMPTY,
    hotels: [h],
    users: users.map((u) => M.user(u, H)),
    cancellationPolicies: policies.map((p) => M.policy(p, H)),
    roomTypes: types.map((t) => M.roomType(t, H)),
    ratePlans: plans.map((p) => M.ratePlan(p, H)),
    rooms: rooms.map((r) => M.room(r, H)),
    guests: guests.map((g) => M.guest(g, H)),
    reservations: reservations.map((r) => M.reservation(r, H)),
    stays: stays.map((x) => M.stay(x, H)),
    charges: charges.map((c) => M.charge(c, H)),
    invoices: invoices.map((i) => M.invoice(i, H)),
    payments: payments.map((p) => M.payment(p, H)),
    housekeepingTasks: tasks.map((t) => M.task(t, H)),
    maintenanceBlocks: blocks.map((b) => M.block(b, H)),
    auditLog: audit.map((a) => M.audit(a, H)),
  };
  // Staff without user-admin rights still need assignable housekeepers and themselves in the user list.
  if (!may('users.manage')) {
    const mine = { id: user.id, hotelId: H, username: user.username, name: user.name, email: user.email, role: user.role, active: true };
    s.users = [mine, ...housekeepers.filter((x) => sid(x.id) !== user.id).map((x) => ({ id: sid(x.id), hotelId: H, username: x.username, name: x.name, email: '', role: 'housekeeper', active: true }))];
  }
  // Names of people referenced by records (posted by, checked in by …) for display only.
  const people = Object.fromEntries(s.users.map((u) => [u.id, { id: u.id, name: u.name }]));
  const remember = (id, name) => id && name && !people[sid(id)] && (people[sid(id)] = { id: sid(id), name });
  charges.forEach((c) => remember(c.posted_by_id, c.posted_by_name));
  stays.forEach((x) => { remember(x.checked_in_by_id, x.checked_in_by_name); remember(x.checked_out_by_id, x.checked_out_by_name); });
  blocks.forEach((b) => remember(b.created_by_id, b.created_by_name));
  payments.forEach((p) => remember(p.created_by_id, p.created_by_name));
  audit.forEach((a) => remember(a.user_id, a.user_name));
  tasks.forEach((t) => remember(t.assigned_to_id, t.assigned_to_name));
  s.people = people;
  // Roles that cannot list rooms (guests) still need room numbers for their own reservations.
  if (!may('room.view')) {
    const seen = new Set();
    s.rooms = reservations
      .filter((r) => !seen.has(r.room_id) && seen.add(r.room_id))
      .map((r) => ({ id: sid(r.room_id), hotelId: H, number: r.room_number, floor: null, roomTypeId: sid(r.room_type_id), housekeeping: 'clean', active: true, notes: '' }));
  }
  return s;
}

/** (Re)load everything the current user may see. Concurrent calls are coalesced. */
export async function refresh() {
  if (!session) return state;
  if (inflight) {
    queued = true;
    return inflight;
  }
  inflight = (async () => {
    try {
      const next = await fetchSnapshot(session);
      state = { ...next, loaded: true, loadedAt: new Date().toISOString(), error: null };
      emit();
      return state;
    } finally {
      inflight = null;
      if (queued) {
        queued = false;
        refresh().catch(() => {});
      }
    }
  })();
  return inflight;
}

export function startSession(user) {
  session = user;
  state = { ...EMPTY, loaded: false, loadedAt: null, error: null };
  emit();
}
export function endSession() {
  session = null;
  state = { ...EMPTY, loaded: false, loadedAt: null, error: null };
  emit();
}

/** Run a mutation, then reload the snapshot so every page shows the persisted state. */
async function mutate(fn, pick) {
  const result = await fn();
  try {
    await refresh();
  } catch {
    /* the change is saved; a failed reload is retried on the next refresh */
  }
  return pick ? pick(result) : result;
}
const H = () => session?.hotelId;
const find = (coll, id) => state[coll].find((x) => x.id === sid(id));

// ── F03 availability & quotes ────────────────────────────────────────────────
export async function searchAvailability(q) {
  const errors = {};
  if (!q.checkIn) errors.checkIn = ['Select a valid arrival date.'];
  if (!q.checkOut) errors.checkOut = ['Select a valid departure date.'];
  if (Object.keys(errors).length) throw new ApiError(400, 'Please correct the highlighted fields.', errors);
  const d = await http.get('availability/', clean({
    check_in: q.checkIn, check_out: q.checkOut, adults: q.adults, children: q.children,
    room_type_id: q.roomTypeId ? nid(q.roomTypeId) : undefined, max_rate: q.maxRate === '' ? undefined : q.maxRate,
  }));
  return d.results.map((r) => {
    const t = find('roomTypes', r.room_type.id) || M.roomType({ ...r.room_type, active: true }, H());
    return {
      roomType: t,
      capacityOk: r.capacity_ok,
      totalRooms: r.total_rooms,
      blockedRooms: r.blocked_rooms,
      availableRooms: r.available_rooms.map((x) => find('rooms', x.id) || { id: sid(x.id), number: x.number, floor: x.floor, roomTypeId: t.id }),
      plans: r.plans.map((p) => {
        const plan = find('ratePlans', p.id) || { id: sid(p.id), code: p.code, name: p.name, includesBreakfast: p.includes_breakfast, roomTypeId: t.id };
        const qt = p.quote;
        return {
          plan,
          eligible: qt.eligible,
          quote: {
            ratePlanId: sid(qt.rate_plan_id), nights: qt.nights, nightlyRate: cents(qt.nightly_rate), subtotal: cents(qt.subtotal),
            tax: cents(qt.tax), taxRate: Number(qt.tax_rate), total: cents(qt.total), minNights: qt.min_nights,
            policy: find('cancellationPolicies', qt.cancellation_policy.id) || M.policy(qt.cancellation_policy, H()),
          },
        };
      }),
    };
  });
}

// ── F04 reservations, F11 cancellation, F06 front desk ──────────────────────
const asReservation = (r) => find('reservations', r.id) || M.reservation(r, H());

export const createReservation = (i) =>
  mutate(() => http.post('reservations/', clean({
    rate_plan_id: nid(i.ratePlanId), check_in: i.checkIn, check_out: i.checkOut, adults: i.adults, children: i.children ?? 0,
    guest_id: i.guestId ? nid(i.guestId) : undefined, room_id: i.roomId ? nid(i.roomId) : undefined,
    notes: i.notes || '', source: i.source || undefined, status: i.status || undefined,
  })), asReservation);

export const updateReservation = (id, i) =>
  mutate(() => http.patch(`reservations/${nid(id)}/`, clean({
    check_in: i.checkIn, check_out: i.checkOut, room_id: i.roomId !== undefined ? nid(i.roomId) : undefined,
    adults: i.adults !== undefined ? Number(i.adults) : undefined, children: i.children !== undefined ? Number(i.children) : undefined, notes: i.notes,
  })), asReservation);

export const confirmReservation = (id) => mutate(() => http.post(`reservations/${nid(id)}/confirm/`), asReservation);
export const markNoShow = (id) => mutate(() => http.post(`reservations/${nid(id)}/no-show/`), asReservation);

export async function cancelPreview(id) {
  const q = await http.get(`reservations/${nid(id)}/cancel-preview/`);
  return {
    policy: find('cancellationPolicies', q.policy.id) || M.policy(q.policy, H()),
    fee: cents(q.fee), free: q.free, hoursBefore: q.hours_before, reason: q.reason, roomTotal: cents(q.room_total),
  };
}

export const cancelReservation = (id, { reason }) =>
  mutate(() => http.post(`reservations/${nid(id)}/cancel/`, { reason: reason ?? '' }), (r) => ({ reservation: asReservation(r), fee: cents(r.fee) }));

export const checkIn = (id, { roomId } = {}) =>
  mutate(() => http.post(`reservations/${nid(id)}/check-in/`, clean({ room_id: roomId ? nid(roomId) : undefined })), (r) => ({
    reservation: asReservation(r),
    stay: state.stays.find((s) => s.reservationId === sid(r.id)) || null,
  }));

export const checkOut = (id) =>
  mutate(() => http.post(`reservations/${nid(id)}/check-out/`), (r) => ({
    reservation: asReservation(r),
    invoice: state.invoices.find((x) => x.reservationId === sid(r.id)) || (r.invoice ? { id: sid(r.invoice.id) } : null),
    task: r.housekeeping_task ? M.task(r.housekeeping_task, H()) : null,
  }));

// ── F09 charges, F10 invoices & payments ─────────────────────────────────────
export const postCharge = (i) =>
  mutate(() => http.post('charges/', {
    reservation_id: nid(i.reservationId), category: i.category, description: i.description ?? '', quantity: i.quantity, unit_price: money(i.unitPrice),
  }), (c) => M.charge(c, H()));

export const voidCharge = (id, { reason }) => mutate(() => http.post(`charges/${nid(id)}/void/`, { reason: reason ?? '' }), (c) => M.charge(c, H()));

export const recordPayment = (i) =>
  mutate(() => http.post('payments/', clean({ invoice_id: nid(i.invoiceId), amount: money(i.amount), method: i.method, reference: i.reference || undefined })),
    (p) => M.payment(p, H()));

export const voidInvoice = (id, { reason }) => mutate(() => http.post(`invoices/${nid(id)}/void/`, { reason: reason ?? '' }), (i) => M.invoice(i, H()));

// ── F07 housekeeping ─────────────────────────────────────────────────────────
export const createTask = (i) =>
  mutate(() => http.post('housekeeping-tasks/', clean({
    room_id: nid(i.roomId), task_type: i.type, priority: i.priority, due_date: i.dueDate,
    assigned_to_id: i.assignedTo ? nid(i.assignedTo) : null, notes: i.notes || '',
  })), (t) => M.task(t, H()));

export const assignTask = (id, assignedTo) =>
  mutate(() => http.post(`housekeeping-tasks/${nid(id)}/assign/`, { assigned_to_id: assignedTo ? nid(assignedTo) : null }), (t) => M.task(t, H()));

const TASK_ACTION = { in_progress: 'start', completed: 'complete', pending: 'reopen' };
export function advanceTask(id, to) {
  const action = TASK_ACTION[to];
  if (!action) return Promise.reject(new ApiError(400, 'Unknown task transition.'));
  return mutate(() => http.post(`housekeeping-tasks/${nid(id)}/${action}/`), (t) => M.task(t, H()));
}

export const setRoomHousekeeping = (id, value) =>
  mutate(() => http.post(`rooms/${nid(id)}/housekeeping/`, { housekeeping_status: value }), (r) => M.room(r, H()));

// ── F08 maintenance ──────────────────────────────────────────────────────────
export function saveBlock(i, id = null) {
  const body = { room_id: nid(i.roomId), reason: i.reason ?? '', start_date: i.startDate || null, end_date: i.endDate || null };
  return mutate(() => (id ? http.patch(`maintenance-blocks/${nid(id)}/`, body) : http.post('maintenance-blocks/', body)), (b) => M.block(b, H()));
}
export const closeBlock = (id, to) =>
  mutate(() => http.post(`maintenance-blocks/${nid(id)}/${to === 'completed' ? 'complete' : 'cancel'}/`), (b) => M.block(b, H()));

// ── F01 / F02 configuration ──────────────────────────────────────────────────
const upsert = (path, id, body) => (id ? http.patch(`${path}${nid(id)}/`, body) : http.post(path, body));

export const saveRoomType = (i, id = null) =>
  mutate(() => upsert('room-types/', id, {
    code: i.code ?? '', name: i.name ?? '', capacity: i.capacity === '' ? null : i.capacity, beds: i.beds || '',
    size_sqm: i.sizeSqm === '' || i.sizeSqm === null || i.sizeSqm === undefined ? null : i.sizeSqm, base_rate: money(i.baseRate),
    description: i.description || '', active: !!i.active,
  }), (t) => M.roomType(t, H()));

export const saveRatePlan = (i, id = null) =>
  mutate(() => upsert('rate-plans/', id, {
    room_type_id: nid(i.roomTypeId), code: i.code ?? '', name: i.name ?? '', nightly_rate: money(i.nightlyRate),
    min_nights: i.minNights === '' ? null : i.minNights, includes_breakfast: !!i.includesBreakfast,
    cancellation_policy_id: nid(i.cancellationPolicyId), active: !!i.active,
  }), (p) => M.ratePlan(p, H()));

export const saveRoom = (i, id = null) =>
  mutate(() => upsert('rooms/', id, {
    number: i.number ?? '', floor: i.floor === '' ? null : i.floor, room_type_id: nid(i.roomTypeId), active: i.active !== false, notes: i.notes || '',
  }), (r) => M.room(r, H()));

// ── F05 guests ───────────────────────────────────────────────────────────────
export function saveGuest(i, id = null) {
  const isSelf = session?.role === 'guest';
  const body = { first_name: i.firstName ?? '', last_name: i.lastName ?? '', email: i.email ?? '', phone: i.phone ?? '', country: i.country ?? '' };
  if (!isSelf) Object.assign(body, { vip: !!i.vip, notes: i.notes || '', id_document: i.idDocument || '' });
  return mutate(() => upsert('guests/', id, body), (g) => M.guest(g, H()));
}

// ── F11 policies, hotel settings, users ──────────────────────────────────────
export const savePolicy = (i, id = null) =>
  mutate(() => upsert('cancellation-policies/', id, {
    name: i.name ?? '', free_cancel_hours: i.freeCancelHours === '' ? null : i.freeCancelHours, fee_type: i.feeType,
    fee_value: i.feeType === 'none' ? 0 : i.feeValue === '' ? null : i.feeValue, description: i.description || '',
  }), (p) => M.policy(p, H()));

export const saveHotel = (i) =>
  mutate(() => http.patch('hotel/', {
    name: i.name ?? '', address: i.address || '', email: i.email ?? '', phone: i.phone ?? '', tax_rate: i.taxRate === '' ? null : i.taxRate,
    check_in_time: i.checkInTime || null, check_out_time: i.checkOutTime || null,
  }), (h) => M.hotel(h));

export const saveUser = (i, id = null) =>
  mutate(() => upsert('users/', id, clean({
    username: i.username ?? '', name: i.name ?? '', email: i.email ?? '', role: i.role, active: id ? !!i.active : true,
    password: i.password ? i.password : undefined,
  })), (u) => M.user(u, H()));

// ── F12 reports ──────────────────────────────────────────────────────────────
export async function report({ from, to }) {
  const r = await http.get('reports/summary/', { from, to });
  const k = r.kpis;
  return {
    from: r.from, to: r.to, days: r.days, rooms: r.rooms,
    series: r.series.map((d) => ({
      day: d.day, sold: d.sold, available: d.available, blocked: d.blocked, occupancy: Number(d.occupancy),
      roomRevenue: cents(d.room_revenue), extras: cents(d.extras), fees: cents(d.fees), collected: cents(d.collected),
    })),
    kpis: {
      occupancy: Number(k.occupancy), soldNights: k.sold_nights, availNights: k.available_nights, roomRevenue: cents(k.room_revenue),
      extrasRevenue: cents(k.extras_revenue), feeRevenue: cents(k.fee_revenue), totalRevenue: cents(k.total_revenue), collected: cents(k.collected),
      adr: cents(k.adr), revpar: cents(k.revpar), bookings: k.bookings, cancellations: k.cancellations, outstanding: cents(k.outstanding),
    },
    byCategory: r.by_category.map((c) => ({ key: c.key, label: c.label, amount: cents(c.amount) })),
    byRoomType: r.by_room_type.map((t) => ({ key: sid(t.key), label: t.label, nights: t.nights, revenue: cents(t.revenue), occupancy: Number(t.occupancy) })),
    statusCounts: r.status_counts,
  };
}

export { M as mappers };
