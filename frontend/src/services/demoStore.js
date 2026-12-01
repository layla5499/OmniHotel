// ─────────────────────────────────────────────────────────────────────────────
// DEMO-ONLY browser data store (Phase 2).
//
// Persists to localStorage so the preview survives a refresh, and implements the
// business rules so the UI can be reviewed end-to-end. It is NOT a security
// boundary: in Phase 3/4 every operation below moves to the Django REST API and
// PostgreSQL, where permissions, hotel isolation and locking are enforced.
// ─────────────────────────────────────────────────────────────────────────────
import { addDays, diffDays, isValidISO, todayISO, eachDay, overlaps } from './format.js';
import { can } from './permissions.js';
import {
  ACTIVE_RES_STATUSES,
  OCCUPYING_STATUSES,
  CHARGE_CATEGORIES,
  PAYMENT_METHODS,
  blockEndExclusive,
  blockIsLive,
  cancellationQuote,
  deriveInvoiceStatus,
  invoiceTotals,
  isRoomBookable,
  nightsOf,
  openStayForRoom,
  roomBlocks,
  roomConflicts,
} from './rules.js';
import { buildSeed, DEMO_PASSWORD } from './seed.js';

const STORAGE_KEY = 'omnihotel.demo.v1';
const MAX_NIGHTS = 30;

export class ApiError extends Error {
  constructor(status, detail, fields = {}) {
    super(detail);
    this.status = status;
    this.detail = detail;
    this.fields = fields;
  }
}
const invalid = (fields, detail = 'Please correct the highlighted fields.') => new ApiError(400, detail, fields);
const forbidden = (detail = 'You do not have permission to perform this action.') => new ApiError(403, detail);
const notFound = (what = 'Record') => new ApiError(404, `${what} not found.`);
const conflict = (detail, fields = {}) => new ApiError(409, detail, fields);

// ── persistence ─────────────────────────────────────────────────────────────
let state = load();
const listeners = new Set();

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === 1) return parsed;
    }
  } catch {
    /* storage unavailable → fall back to fresh seed */
  }
  return buildSeed();
}
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore quota / private mode */
  }
}
function commit(next) {
  state = next;
  save();
  listeners.forEach((fn) => fn(state));
}
export function getState() {
  return state;
}
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function resetDemoData() {
  commit(buildSeed());
}

// ── helpers ────────────────────────────────────────────────────────────────
function draft() {
  return structuredClone(state);
}
function nextId(s, prefix) {
  s.seq += 1;
  return `${prefix}${s.seq}`;
}
function audit(s, user, action, entity, entityId, detail) {
  s.auditLog.unshift({ id: nextId(s, 'al'), hotelId: user.hotelId, at: new Date().toISOString(), userId: user.id, action, entity, entityId, detail });
  s.auditLog = s.auditLog.slice(0, 500);
}
function require(user, perm) {
  if (!user) throw new ApiError(401, 'Authentication required.');
  if (!can(user, perm)) throw forbidden();
}
function requireAny(user, perms) {
  if (!user) throw new ApiError(401, 'Authentication required.');
  if (!perms.some((p) => can(user, p))) throw forbidden();
}
/** Fetch a record in the caller's hotel — other hotels' records look like 404 (tenant isolation). */
function own(s, user, collection, id, what) {
  const rec = s[collection].find((x) => x.id === id);
  if (!rec || rec.hotelId !== user.hotelId) throw notFound(what);
  return rec;
}
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const intIn = (v, min, max) => Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9 ()-]{7,20}$/;

function validateStayDates(checkIn, checkOut, { allowPast = false } = {}) {
  const e = {};
  if (!isValidISO(checkIn)) e.checkIn = ['Select a valid arrival date.'];
  if (!isValidISO(checkOut)) e.checkOut = ['Select a valid departure date.'];
  if (!e.checkIn && !allowPast && checkIn < todayISO()) e.checkIn = ['Arrival date cannot be in the past.'];
  if (!e.checkIn && !e.checkOut) {
    if (checkOut <= checkIn) e.checkOut = ['Departure must be after arrival.'];
    else if (diffDays(checkIn, checkOut) > MAX_NIGHTS) e.checkOut = [`Stays are limited to ${MAX_NIGHTS} nights.`];
  }
  return e;
}

function guestForUser(s, user) {
  return s.guests.find((g) => g.userId === user.id && g.hotelId === user.hotelId);
}
function assertReservationAccess(s, user, res) {
  if (user.role === 'guest') {
    const g = guestForUser(s, user);
    if (!g || res.guestId !== g.id) throw notFound('Reservation');
  } else {
    requireAny(user, ['reservation.view', 'frontdesk.operate']);
  }
}
function nextResCode(s) {
  const max = s.reservations.filter((r) => String(r.code).startsWith('OH-')).reduce((m, r) => Math.max(m, Number(String(r.code).split('-')[1]) || 0), 1000);
  return `OH-${max + 1}`;
}
function nextInvoiceNumber(s) {
  const max = s.invoices.reduce((m, i) => Math.max(m, Number(String(i.number).split('-')[1]) || 0), 5000);
  return `INV-${max + 1}`;
}
function ensureInvoice(s, user, res) {
  let inv = s.invoices.find((i) => i.reservationId === res.id);
  if (!inv) {
    inv = { id: nextId(s, 'inv'), number: nextInvoiceNumber(s), hotelId: res.hotelId, reservationId: res.id, status: 'open', issuedAt: null, createdAt: new Date().toISOString() };
    s.invoices.push(inv);
    audit(s, user, 'invoice.create', 'Invoice', inv.id, `${inv.number} opened for ${res.code}`);
  }
  return inv;
}
function refreshInvoice(s, res) {
  const inv = s.invoices.find((i) => i.reservationId === res.id);
  if (inv) inv.status = deriveInvoiceStatus(s, inv);
}

// ── auth (demo) ────────────────────────────────────────────────────────────
export function login(username, password) {
  const fields = {};
  if (!str(username)) fields.username = ['Username is required.'];
  if (!password) fields.password = ['Password is required.'];
  if (Object.keys(fields).length) throw invalid(fields);
  const user = state.users.find((u) => u.username.toLowerCase() === str(username).toLowerCase());
  if (!user || password !== DEMO_PASSWORD) throw new ApiError(401, 'Invalid username or password.');
  if (!user.active) throw new ApiError(403, 'This account is deactivated. Contact your manager.');
  return { ...user };
}
export function me(userId) {
  const u = state.users.find((x) => x.id === userId && x.active);
  return u ? { ...u } : null;
}

// ── F03 availability & quotes ──────────────────────────────────────────────
export function quote(s, { ratePlanId, checkIn, checkOut }) {
  const plan = s.ratePlans.find((p) => p.id === ratePlanId);
  const nights = diffDays(checkIn, checkOut);
  const hotel = s.hotels.find((h) => h.id === plan.hotelId);
  const subtotal = plan.nightlyRate * nights;
  const tax = Math.round((subtotal * hotel.taxRate) / 100);
  const policy = s.cancellationPolicies.find((c) => c.id === plan.cancellationPolicyId);
  return { ratePlanId: plan.id, nights, nightlyRate: plan.nightlyRate, subtotal, tax, taxRate: hotel.taxRate, total: subtotal + tax, policy, minNights: plan.minNights };
}

export function searchAvailability(user, params) {
  require(user, 'availability.search');
  const { checkIn, checkOut, adults = 1, children = 0, roomTypeId = '', maxRate = '' } = params;
  const errors = validateStayDates(checkIn, checkOut, { allowPast: false });
  if (!intIn(adults, 1, 8)) errors.adults = ['Adults must be between 1 and 8.'];
  if (!intIn(children, 0, 6)) errors.children = ['Children must be between 0 and 6.'];
  if (maxRate !== '' && !(Number(maxRate) > 0)) errors.maxRate = ['Maximum rate must be a positive number.'];
  if (Object.keys(errors).length) throw invalid(errors);
  const s = state;
  const party = Number(adults) + Number(children);
  const nights = diffDays(checkIn, checkOut);
  return s.roomTypes
    .filter((t) => t.hotelId === user.hotelId && t.active && (!roomTypeId || t.id === roomTypeId))
    .map((t) => {
      const rooms = s.rooms.filter((r) => r.roomTypeId === t.id && r.hotelId === user.hotelId);
      const free = rooms.filter((r) => isRoomBookable(s, r, checkIn, checkOut));
      const blocked = rooms.filter((r) => roomBlocks(s, r.id, checkIn, checkOut).length).length;
      const plans = s.ratePlans
        .filter((p) => p.roomTypeId === t.id && p.active)
        .filter((p) => maxRate === '' || p.nightlyRate <= Number(maxRate) * 100)
        .map((p) => ({ plan: p, quote: quote(s, { ratePlanId: p.id, checkIn, checkOut }), eligible: nights >= p.minNights }));
      return {
        roomType: t,
        capacityOk: party <= t.capacity,
        totalRooms: rooms.length,
        blockedRooms: blocked,
        availableRooms: free,
        plans,
      };
    })
    .filter((x) => x.plans.length > 0);
}

// ── F04/F03 reservations ───────────────────────────────────────────────────
export function createReservation(user, input) {
  const isGuest = user.role === 'guest';
  require(user, isGuest ? 'reservation.create_own' : 'reservation.create');
  const s = draft();
  const errors = validateStayDates(input.checkIn, input.checkOut);
  const plan = s.ratePlans.find((p) => p.id === input.ratePlanId && p.hotelId === user.hotelId && p.active);
  if (!plan) errors.ratePlanId = ['Select a valid rate plan.'];
  const type = plan && s.roomTypes.find((t) => t.id === plan.roomTypeId);
  if (!intIn(input.adults, 1, 8)) errors.adults = ['Adults must be between 1 and 8.'];
  if (!intIn(input.children ?? 0, 0, 6)) errors.children = ['Children must be between 0 and 6.'];
  if (type && Number(input.adults) + Number(input.children || 0) > type.capacity)
    errors.adults = [`${type.name} sleeps a maximum of ${type.capacity} guests.`];
  if (plan && !errors.checkOut && !errors.checkIn && diffDays(input.checkIn, input.checkOut) < plan.minNights)
    errors.checkOut = [`${plan.name} requires a minimum stay of ${plan.minNights} nights.`];

  let guest;
  if (isGuest) {
    guest = guestForUser(s, user);
    if (!guest) throw invalid({}, 'Complete your guest profile before booking.');
  } else if (input.guestId) {
    guest = s.guests.find((g) => g.id === input.guestId && g.hotelId === user.hotelId);
    if (!guest) errors.guestId = ['Select a guest profile.'];
  } else {
    errors.guestId = ['Select or create a guest profile.'];
  }
  if (Object.keys(errors).length) throw invalid(errors);

  // Concurrency-safe in the real API (SELECT … FOR UPDATE). Here: re-check inside the same synchronous commit.
  let room;
  if (input.roomId) {
    room = s.rooms.find((r) => r.id === input.roomId && r.hotelId === user.hotelId);
    if (!room || room.roomTypeId !== plan.roomTypeId) throw invalid({ roomId: ['Room does not match the selected room type.'] });
    if (roomBlocks(s, room.id, input.checkIn, input.checkOut).length)
      throw conflict(`Room ${room.number} is blocked for maintenance during these dates.`, { roomId: ['Room under maintenance.'] });
    const clash = roomConflicts(s, room.id, input.checkIn, input.checkOut);
    if (clash.length)
      throw conflict(`Room ${room.number} is already booked (${clash.map((c) => c.code).join(', ')}). Double booking is not allowed.`, { roomId: ['Already booked for these dates.'] });
  } else {
    room = s.rooms
      .filter((r) => r.hotelId === user.hotelId && r.roomTypeId === plan.roomTypeId)
      .sort((a, b) => a.number.localeCompare(b.number))
      .find((r) => isRoomBookable(s, r, input.checkIn, input.checkOut));
    if (!room) throw conflict(`No ${type.name} rooms are available for these dates any more. Please search again.`);
  }

  const res = {
    id: nextId(s, 'res'),
    code: nextResCode(s),
    hotelId: user.hotelId,
    guestId: guest.id,
    roomId: room.id,
    roomTypeId: plan.roomTypeId,
    ratePlanId: plan.id,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    adults: Number(input.adults),
    children: Number(input.children || 0),
    status: isGuest ? 'confirmed' : input.status === 'pending' ? 'pending' : 'confirmed',
    nightlyRate: plan.nightlyRate,
    source: isGuest ? 'website' : str(input.source) || 'direct',
    notes: str(input.notes).slice(0, 500),
    createdAt: new Date().toISOString(),
    createdBy: user.id,
    cancelledAt: null,
    cancellationFee: 0,
    cancellationReason: '',
  };
  s.reservations.push(res);
  audit(s, user, 'reservation.create', 'Reservation', res.id, `${res.code} created for room ${room.number} (${res.checkIn} → ${res.checkOut})`);
  commit(s);
  return res;
}

export function updateReservation(user, id, input) {
  require(user, 'reservation.update');
  const s = draft();
  const res = own(s, user, 'reservations', id, 'Reservation');
  if (!['pending', 'confirmed'].includes(res.status) && !(res.status === 'checked_in' && input.checkOut))
    throw conflict(`A ${res.status.replace('_', ' ')} reservation cannot be edited.`);
  const checkIn = res.status === 'checked_in' ? res.checkIn : input.checkIn ?? res.checkIn;
  const checkOut = input.checkOut ?? res.checkOut;
  const errors = validateStayDates(checkIn, checkOut, { allowPast: res.status === 'checked_in' || checkIn === res.checkIn });
  const roomId = res.status === 'checked_in' ? res.roomId : input.roomId ?? res.roomId;
  const room = s.rooms.find((r) => r.id === roomId && r.hotelId === user.hotelId);
  if (!room) errors.roomId = ['Select a valid room.'];
  const type = room && s.roomTypes.find((t) => t.id === room.roomTypeId);
  const adults = Number(input.adults ?? res.adults);
  const children = Number(input.children ?? res.children);
  if (!intIn(adults, 1, 8)) errors.adults = ['Adults must be between 1 and 8.'];
  if (type && adults + children > type.capacity) errors.adults = [`Room ${room.number} sleeps a maximum of ${type.capacity}.`];
  if (Object.keys(errors).length) throw invalid(errors);
  if (roomBlocks(s, room.id, checkIn, checkOut).length) throw conflict(`Room ${room.number} is blocked for maintenance in that period.`, { roomId: ['Under maintenance.'] });
  const clash = roomConflicts(s, room.id, checkIn, checkOut, res.id);
  if (clash.length) throw conflict(`Room ${room.number} is already booked (${clash.map((c) => c.code).join(', ')}).`, { roomId: ['Already booked for these dates.'] });

  const changes = [];
  if (room.id !== res.roomId) changes.push(`room → ${room.number}`);
  if (checkIn !== res.checkIn || checkOut !== res.checkOut) changes.push(`dates → ${checkIn} – ${checkOut}`);
  if (room.roomTypeId !== res.roomTypeId) {
    const plan = s.ratePlans.find((p) => p.roomTypeId === room.roomTypeId && p.code === 'BAR' && p.active) || s.ratePlans.find((p) => p.roomTypeId === room.roomTypeId && p.active);
    res.ratePlanId = plan.id;
    res.nightlyRate = plan.nightlyRate;
    res.roomTypeId = room.roomTypeId;
    changes.push(`rate → ${plan.name}`);
  }
  Object.assign(res, { roomId: room.id, checkIn, checkOut, adults, children, notes: input.notes !== undefined ? str(input.notes).slice(0, 500) : res.notes });
  if (res.status === 'checked_in') {
    const stay = s.stays.find((x) => x.reservationId === res.id && x.status === 'in_house');
    if (stay) stay.roomId = room.id;
  }
  refreshInvoice(s, res);
  audit(s, user, 'reservation.update', 'Reservation', res.id, `${res.code} updated: ${changes.join(', ') || 'details'}`);
  commit(s);
  return res;
}

export function confirmReservation(user, id) {
  require(user, 'reservation.update');
  const s = draft();
  const res = own(s, user, 'reservations', id, 'Reservation');
  if (res.status !== 'pending') throw conflict('Only pending reservations can be confirmed.');
  if (roomConflicts(s, res.roomId, res.checkIn, res.checkOut, res.id).length || roomBlocks(s, res.roomId, res.checkIn, res.checkOut).length)
    throw conflict('The assigned room is no longer free for these dates. Move the reservation to another room first.');
  res.status = 'confirmed';
  audit(s, user, 'reservation.confirm', 'Reservation', res.id, `${res.code} confirmed`);
  commit(s);
  return res;
}

export function cancelPreview(user, id) {
  const res = state.reservations.find((r) => r.id === id);
  if (!res || res.hotelId !== user.hotelId) throw notFound('Reservation');
  assertReservationAccess(state, user, res);
  return cancellationQuote(state, res);
}

// ── F11 cancellation ───────────────────────────────────────────────────────
export function cancelReservation(user, id, { reason }) {
  const isGuest = user.role === 'guest';
  require(user, isGuest ? 'reservation.cancel_own' : 'reservation.cancel');
  const s = draft();
  const res = s.reservations.find((r) => r.id === id && r.hotelId === user.hotelId);
  if (!res) throw notFound('Reservation');
  assertReservationAccess(s, user, res);
  if (!['pending', 'confirmed'].includes(res.status))
    throw conflict(res.status === 'checked_in' ? 'Guest is already checked in — use check-out instead.' : `A ${res.status.replace('_', ' ')} reservation cannot be cancelled.`);
  if (!str(reason) || str(reason).length < 3) throw invalid({ reason: ['Please give a short reason (min. 3 characters).'] });
  const q = cancellationQuote(s, res);
  res.status = 'cancelled';
  res.cancelledAt = new Date().toISOString();
  res.cancellationFee = q.fee;
  res.cancellationReason = str(reason).slice(0, 300);
  if (q.fee > 0) {
    const inv = ensureInvoice(s, user, res);
    inv.issuedAt = res.cancelledAt;
    inv.status = deriveInvoiceStatus(s, inv);
  } else {
    const inv = s.invoices.find((i) => i.reservationId === res.id);
    if (inv) inv.status = 'void';
  }
  audit(s, user, 'reservation.cancel', 'Reservation', res.id, `${res.code} cancelled (${q.free ? 'no fee' : `fee ${q.fee / 100}`}); room released`);
  commit(s);
  return { reservation: res, fee: q.fee };
}

export function markNoShow(user, id) {
  require(user, 'frontdesk.operate');
  const s = draft();
  const res = own(s, user, 'reservations', id, 'Reservation');
  if (res.status !== 'confirmed') throw conflict('Only confirmed reservations can be marked as no-show.');
  if (res.checkIn > todayISO()) throw conflict('A reservation cannot be a no-show before its arrival date.');
  res.status = 'no_show';
  audit(s, user, 'reservation.no_show', 'Reservation', res.id, `${res.code} marked no-show; room released`);
  commit(s);
  return res;
}

// ── F06 check-in / check-out ───────────────────────────────────────────────
export function checkIn(user, id, { roomId } = {}) {
  require(user, 'frontdesk.operate');
  const s = draft();
  const res = own(s, user, 'reservations', id, 'Reservation');
  const today = todayISO();
  if (res.status === 'checked_in') throw conflict(`${res.code} is already checked in.`);
  if (res.status === 'pending') throw conflict('Confirm the reservation before check-in.');
  if (res.status !== 'confirmed') throw conflict(`A ${res.status.replace('_', ' ')} reservation cannot be checked in.`);
  if (res.checkIn > today) throw conflict(`Arrival is scheduled for ${res.checkIn}. Early check-in is only possible on the arrival date.`);
  if (res.checkOut <= today) throw conflict('The departure date has already passed. Update the dates first.');

  if (roomId && roomId !== res.roomId) {
    const target = s.rooms.find((r) => r.id === roomId && r.hotelId === user.hotelId);
    if (!target || target.roomTypeId !== res.roomTypeId) throw invalid({ roomId: ['Choose a room of the booked type.'] });
    if (!isRoomBookable(s, target, today, res.checkOut, res.id)) throw conflict(`Room ${target.number} is not free for the rest of this stay.`, { roomId: ['Not available.'] });
    res.roomId = target.id;
  }
  const room = s.rooms.find((r) => r.id === res.roomId);
  if (roomBlocks(s, room.id, today, addDays(today, 1)).length) throw conflict(`Room ${room.number} is under maintenance. Assign another room.`, { roomId: ['Under maintenance.'] });
  if (openStayForRoom(s, room.id)) throw conflict(`Room ${room.number} is still occupied. Assign another room.`, { roomId: ['Occupied.'] });
  if (room.housekeeping !== 'clean') throw conflict(`Room ${room.number} is not clean yet (${room.housekeeping.replace('_', ' ')}). Assign another room or wait for housekeeping.`, { roomId: ['Not clean.'] });

  res.status = 'checked_in';
  const stay = { id: nextId(s, 'st'), hotelId: res.hotelId, reservationId: res.id, roomId: room.id, checkedInAt: new Date().toISOString(), checkedInBy: user.id, checkedOutAt: null, checkedOutBy: null, status: 'in_house' };
  s.stays.push(stay);
  ensureInvoice(s, user, res);
  refreshInvoice(s, res);
  audit(s, user, 'stay.check_in', 'Reservation', res.id, `${res.code} checked in to room ${room.number}`);
  commit(s);
  return { reservation: res, stay };
}

export function checkOut(user, id) {
  require(user, 'frontdesk.operate');
  const s = draft();
  const res = own(s, user, 'reservations', id, 'Reservation');
  if (res.status !== 'checked_in') throw conflict('Only checked-in guests can be checked out.');
  const stay = s.stays.find((x) => x.reservationId === res.id && x.status === 'in_house');
  const room = s.rooms.find((r) => r.id === res.roomId);
  const now = new Date().toISOString();
  res.status = 'checked_out';
  if (stay) Object.assign(stay, { status: 'completed', checkedOutAt: now, checkedOutBy: user.id });
  // Business rule: check-out triggers cleaning status + housekeeping task.
  room.housekeeping = 'dirty';
  const task = { id: nextId(s, 'hk'), hotelId: res.hotelId, roomId: room.id, reservationId: res.id, type: 'checkout_clean', priority: 'high', status: 'pending', assignedTo: null, dueDate: todayISO(), notes: `Departure clean after ${res.code}.`, createdAt: now, startedAt: null, completedAt: null };
  s.housekeepingTasks.unshift(task);
  const inv = ensureInvoice(s, user, res);
  inv.issuedAt = now;
  inv.status = deriveInvoiceStatus(s, inv);
  audit(s, user, 'stay.check_out', 'Reservation', res.id, `${res.code} checked out of room ${room.number}; room set to dirty`);
  audit(s, user, 'housekeeping.create', 'HousekeepingTask', task.id, `Auto-created departure clean for room ${room.number}`);
  commit(s);
  return { reservation: res, invoice: inv, task, totals: invoiceTotals(s, inv) };
}

// ── F09 service charges ────────────────────────────────────────────────────
export function postCharge(user, input) {
  require(user, 'charge.post');
  const s = draft();
  const errors = {};
  const res = s.reservations.find((r) => r.id === input.reservationId && r.hotelId === user.hotelId);
  if (!res) errors.reservationId = ['Select an in-house reservation.'];
  else if (res.status !== 'checked_in') errors.reservationId = ['Charges can only be posted to checked-in (in-house) guests.'];
  if (!CHARGE_CATEGORIES[input.category]) errors.category = ['Select a category.'];
  if (str(input.description).length < 3) errors.description = ['Description must be at least 3 characters.'];
  if (!intIn(input.quantity, 1, 99)) errors.quantity = ['Quantity must be a whole number from 1 to 99.'];
  if (!Number.isInteger(input.unitPrice) || input.unitPrice <= 0) errors.unitPrice = ['Enter a positive amount (max 2 decimals).'];
  else if (input.unitPrice > 100000000) errors.unitPrice = ['Amount exceeds the single-charge limit (KES 1,000,000).'];
  if (Object.keys(errors).length) throw invalid(errors);
  const charge = {
    id: nextId(s, 'ch'), hotelId: user.hotelId, reservationId: res.id, category: input.category,
    description: str(input.description).slice(0, 120), quantity: Number(input.quantity), unitPrice: input.unitPrice,
    amount: input.unitPrice * Number(input.quantity), postedAt: new Date().toISOString(), postedBy: user.id, voided: false, voidReason: '',
  };
  s.charges.push(charge);
  ensureInvoice(s, user, res);
  refreshInvoice(s, res);
  audit(s, user, 'charge.post', 'Charge', charge.id, `${CHARGE_CATEGORIES[charge.category]} ${charge.amount / 100} posted to ${res.code}`);
  commit(s);
  return charge;
}

export function voidCharge(user, id, { reason }) {
  require(user, 'charge.post');
  const s = draft();
  const ch = own(s, user, 'charges', id, 'Charge');
  const res = s.reservations.find((r) => r.id === ch.reservationId);
  if (ch.voided) throw conflict('Charge is already void.');
  if (res.status !== 'checked_in' && user.role !== 'manager') throw forbidden('Only a manager can void charges after check-out.');
  const inv = s.invoices.find((i) => i.reservationId === res.id);
  if (inv && inv.status === 'paid') throw conflict('The invoice is fully paid. Void is not possible — issue a refund in the backend phase.');
  if (str(reason).length < 3) throw invalid({ reason: ['A reason is required to void a charge.'] });
  ch.voided = true;
  ch.voidReason = str(reason);
  refreshInvoice(s, res);
  audit(s, user, 'charge.void', 'Charge', ch.id, `Charge voided on ${res.code}: ${ch.voidReason}`);
  commit(s);
  return ch;
}

// ── F10 payments (simulated) ───────────────────────────────────────────────
export function recordPayment(user, input) {
  const isGuest = user.role === 'guest';
  require(user, isGuest ? 'payment.pay_own' : 'payment.record');
  const s = draft();
  const inv = s.invoices.find((i) => i.id === input.invoiceId && i.hotelId === user.hotelId);
  if (!inv) throw notFound('Invoice');
  const res = s.reservations.find((r) => r.id === inv.reservationId);
  if (isGuest) assertReservationAccess(s, user, res);
  if (inv.status === 'void') throw conflict('Payments cannot be recorded against a void invoice.');
  const { balance } = invoiceTotals(s, inv);
  const errors = {};
  if (!PAYMENT_METHODS[input.method] || (isGuest && input.method === 'cash')) errors.method = ['Select a payment method.'];
  if (!Number.isInteger(input.amount) || input.amount <= 0) errors.amount = ['Enter a positive amount (max 2 decimals).'];
  else if (input.amount > balance) errors.amount = [`Amount exceeds the outstanding balance (${(balance / 100).toFixed(2)}).`];
  if (Object.keys(errors).length) throw invalid(errors);
  const pay = {
    id: nextId(s, 'pay'), hotelId: user.hotelId, invoiceId: inv.id, amount: input.amount, method: input.method,
    reference: str(input.reference).slice(0, 40) || `SIM-${Date.now().toString().slice(-6)}`,
    status: 'succeeded', createdAt: new Date().toISOString(), createdBy: user.id,
  };
  s.payments.push(pay);
  inv.status = deriveInvoiceStatus(s, inv);
  audit(s, user, 'payment.record', 'Payment', pay.id, `Simulated ${PAYMENT_METHODS[pay.method]} payment of ${pay.amount / 100} on ${inv.number}`);
  commit(s);
  return pay;
}

export function voidInvoice(user, id, { reason }) {
  require(user, 'invoice.manage');
  if (user.role !== 'manager') throw forbidden('Only managers can void invoices.');
  const s = draft();
  const inv = own(s, user, 'invoices', id, 'Invoice');
  const { paid } = invoiceTotals(s, inv);
  if (paid > 0) throw conflict('Invoice has payments recorded and cannot be voided.');
  const res = s.reservations.find((r) => r.id === inv.reservationId);
  if (res.status === 'checked_in') throw conflict('Guest is still in house. Check out before voiding.');
  if (str(reason).length < 3) throw invalid({ reason: ['A reason is required.'] });
  inv.status = 'void';
  audit(s, user, 'invoice.void', 'Invoice', inv.id, `${inv.number} voided: ${str(reason)}`);
  commit(s);
  return inv;
}

// ── F07 housekeeping ───────────────────────────────────────────────────────
const HK_TYPES = ['checkout_clean', 'stayover', 'deep_clean', 'inspection', 'turndown'];
export function createTask(user, input) {
  require(user, 'housekeeping.manage');
  const s = draft();
  const errors = {};
  const room = s.rooms.find((r) => r.id === input.roomId && r.hotelId === user.hotelId);
  if (!room) errors.roomId = ['Select a room.'];
  if (!HK_TYPES.includes(input.type)) errors.type = ['Select a task type.'];
  if (!['low', 'normal', 'high'].includes(input.priority)) errors.priority = ['Select a priority.'];
  if (!isValidISO(input.dueDate)) errors.dueDate = ['Select a due date.'];
  else if (input.dueDate < todayISO()) errors.dueDate = ['Due date cannot be in the past.'];
  if (input.assignedTo) {
    const hk = s.users.find((u) => u.id === input.assignedTo && u.hotelId === user.hotelId && u.role === 'housekeeper' && u.active);
    if (!hk) errors.assignedTo = ['Assignee must be an active housekeeper.'];
  }
  if (room && s.housekeepingTasks.some((t) => t.roomId === room.id && t.type === input.type && t.status !== 'completed'))
    errors.type = [`Room ${room.number} already has an open ${input.type.replace('_', ' ')} task.`];
  if (Object.keys(errors).length) throw invalid(errors);
  const task = { id: nextId(s, 'hk'), hotelId: user.hotelId, roomId: room.id, reservationId: null, type: input.type, priority: input.priority, status: 'pending', assignedTo: input.assignedTo || null, dueDate: input.dueDate, notes: str(input.notes).slice(0, 300), createdAt: new Date().toISOString(), startedAt: null, completedAt: null };
  if (['checkout_clean', 'deep_clean'].includes(task.type) && room.housekeeping === 'clean' && !openStayForRoom(s, room.id)) room.housekeeping = 'dirty';
  s.housekeepingTasks.unshift(task);
  audit(s, user, 'housekeeping.create', 'HousekeepingTask', task.id, `${task.type.replace('_', ' ')} task created for room ${room.number}`);
  commit(s);
  return task;
}

export function assignTask(user, id, assignedTo) {
  const s = draft();
  const task = own(s, user, 'housekeepingTasks', id, 'Task');
  const selfClaim = user.role === 'housekeeper' && assignedTo === user.id && !task.assignedTo;
  if (!selfClaim) require(user, 'housekeeping.manage');
  if (task.status === 'completed') throw conflict('Completed tasks cannot be reassigned.');
  if (assignedTo) {
    const hk = s.users.find((u) => u.id === assignedTo && u.hotelId === user.hotelId && u.role === 'housekeeper' && u.active);
    if (!hk) throw invalid({ assignedTo: ['Assignee must be an active housekeeper.'] });
  }
  task.assignedTo = assignedTo || null;
  const name = s.users.find((u) => u.id === assignedTo)?.name || 'unassigned';
  audit(s, user, 'housekeeping.assign', 'HousekeepingTask', task.id, `Task for room ${s.rooms.find((r) => r.id === task.roomId).number} → ${name}`);
  commit(s);
  return task;
}

export function advanceTask(user, id, to) {
  requireAny(user, ['housekeeping.work', 'housekeeping.manage']);
  const s = draft();
  const task = own(s, user, 'housekeepingTasks', id, 'Task');
  if (user.role === 'housekeeper' && task.assignedTo !== user.id) throw forbidden('This task is assigned to someone else.');
  const room = s.rooms.find((r) => r.id === task.roomId);
  const allowed = { pending: ['in_progress'], in_progress: ['completed', 'pending'] };
  if (!(allowed[task.status] || []).includes(to)) throw conflict(`Cannot move a ${task.status.replace('_', ' ')} task to ${to.replace('_', ' ')}.`);
  const isCleaning = task.type !== 'inspection' && task.type !== 'turndown';
  if (to === 'in_progress') {
    task.startedAt = new Date().toISOString();
    if (isCleaning && !openStayForRoom(s, room.id)) room.housekeeping = 'in_progress';
  } else if (to === 'completed') {
    task.completedAt = new Date().toISOString();
    if (isCleaning && !openStayForRoom(s, room.id)) room.housekeeping = 'clean';
  } else if (to === 'pending') {
    task.startedAt = null;
    if (isCleaning && room.housekeeping === 'in_progress') room.housekeeping = 'dirty';
  }
  task.status = to;
  audit(s, user, `housekeeping.${to === 'completed' ? 'complete' : to === 'in_progress' ? 'start' : 'reopen'}`, 'HousekeepingTask', task.id, `Room ${room.number}: task ${to.replace('_', ' ')}${to === 'completed' && isCleaning ? ' — room ready' : ''}`);
  commit(s);
  return task;
}

// ── F08 maintenance ────────────────────────────────────────────────────────
export function saveBlock(user, input, id = null) {
  require(user, 'maintenance.manage');
  const s = draft();
  const errors = {};
  const room = s.rooms.find((r) => r.id === input.roomId && r.hotelId === user.hotelId);
  if (!room) errors.roomId = ['Select a room.'];
  if (str(input.reason).length < 4) errors.reason = ['Describe the reason (min. 4 characters).'];
  if (!isValidISO(input.startDate)) errors.startDate = ['Select a start date.'];
  if (!isValidISO(input.endDate)) errors.endDate = ['Select an end date.'];
  if (!errors.startDate && !errors.endDate && input.endDate < input.startDate) errors.endDate = ['End date must be on or after the start date.'];
  if (!errors.endDate && input.endDate < todayISO()) errors.endDate = ['End date cannot be in the past.'];
  if (Object.keys(errors).length) throw invalid(errors);
  const endEx = addDays(input.endDate, 1);
  const clash = roomConflicts(s, room.id, input.startDate, endEx);
  if (clash.length)
    throw conflict(
      `Room ${room.number} has active reservations in this period (${clash.map((c) => c.code).join(', ')}). Move them to another room before blocking.`,
      { roomId: ['Conflicts with reservations.'] },
    );
  const other = s.maintenanceBlocks.find((b) => b.id !== id && b.roomId === room.id && blockIsLive(b) && overlaps(input.startDate, endEx, b.startDate, blockEndExclusive(b)));
  if (other) throw conflict(`Room ${room.number} already has a maintenance block overlapping these dates.`, { startDate: ['Overlaps an existing block.'] });
  let block;
  if (id) {
    block = own(s, user, 'maintenanceBlocks', id, 'Maintenance block');
    if (!blockIsLive(block)) throw conflict('Completed or cancelled blocks cannot be edited.');
    Object.assign(block, { roomId: room.id, reason: str(input.reason), startDate: input.startDate, endDate: input.endDate });
    audit(s, user, 'maintenance.update', 'MaintenanceBlock', block.id, `Room ${room.number} block updated (${input.startDate} → ${input.endDate})`);
  } else {
    block = { id: nextId(s, 'mb'), hotelId: user.hotelId, roomId: room.id, reason: str(input.reason).slice(0, 200), startDate: input.startDate, endDate: input.endDate, status: 'scheduled', createdBy: user.id, createdAt: new Date().toISOString(), completedAt: null };
    s.maintenanceBlocks.unshift(block);
    audit(s, user, 'maintenance.create', 'MaintenanceBlock', block.id, `Room ${room.number} blocked: ${block.reason}`);
  }
  commit(s);
  return block;
}

export function closeBlock(user, id, to) {
  require(user, 'maintenance.manage');
  const s = draft();
  const block = own(s, user, 'maintenanceBlocks', id, 'Maintenance block');
  if (!blockIsLive(block)) throw conflict('This block is already closed.');
  if (!['completed', 'cancelled'].includes(to)) throw invalid({}, 'Unknown transition.');
  block.status = to;
  block.completedAt = new Date().toISOString();
  const room = s.rooms.find((r) => r.id === block.roomId);
  if (to === 'completed' && block.startDate <= todayISO() && !openStayForRoom(s, room.id)) {
    room.housekeeping = 'dirty'; // returning from maintenance requires a clean before sale
    s.housekeepingTasks.unshift({ id: nextId(s, 'hk'), hotelId: room.hotelId, roomId: room.id, reservationId: null, type: 'deep_clean', priority: 'normal', status: 'pending', assignedTo: null, dueDate: todayISO(), notes: `Post-maintenance clean (${block.reason}).`, createdAt: new Date().toISOString(), startedAt: null, completedAt: null });
  }
  audit(s, user, `maintenance.${to === 'completed' ? 'complete' : 'cancel'}`, 'MaintenanceBlock', block.id, `Room ${room.number} block ${to}${to === 'completed' ? ' — deep clean queued before release' : ''}`);
  commit(s);
  return block;
}

// ── F01/F02 configuration CRUD ─────────────────────────────────────────────
export function saveRoomType(user, input, id = null) {
  require(user, 'roomtype.manage');
  const s = draft();
  const errors = {};
  const code = str(input.code).toUpperCase();
  if (!/^[A-Z0-9]{2,6}$/.test(code)) errors.code = ['Code must be 2–6 letters/digits.'];
  else if (s.roomTypes.some((t) => t.hotelId === user.hotelId && t.code === code && t.id !== id)) errors.code = ['This code is already used in your hotel.'];
  if (str(input.name).length < 3) errors.name = ['Name must be at least 3 characters.'];
  if (!intIn(input.capacity, 1, 10)) errors.capacity = ['Capacity must be 1–10 guests.'];
  if (!Number.isInteger(input.baseRate) || input.baseRate <= 0) errors.baseRate = ['Enter a positive base rate.'];
  if (input.sizeSqm !== '' && input.sizeSqm != null && !intIn(input.sizeSqm, 5, 500)) errors.sizeSqm = ['Size must be 5–500 m².'];
  if (Object.keys(errors).length) throw invalid(errors);
  const data = { code, name: str(input.name), capacity: Number(input.capacity), beds: str(input.beds), sizeSqm: input.sizeSqm ? Number(input.sizeSqm) : null, baseRate: input.baseRate, description: str(input.description).slice(0, 400), active: !!input.active };
  let rec;
  if (id) {
    rec = own(s, user, 'roomTypes', id, 'Room type');
    if (!data.active && s.reservations.some((r) => r.roomTypeId === id && ACTIVE_RES_STATUSES.includes(r.status) && r.checkOut >= todayISO()))
      throw conflict('This room type has upcoming reservations and cannot be deactivated.');
    const roomsTooSmall = s.reservations.some((r) => r.roomTypeId === id && ACTIVE_RES_STATUSES.includes(r.status) && r.adults + r.children > data.capacity);
    if (roomsTooSmall) throw invalid({ capacity: ['Existing reservations exceed this capacity.'] });
    Object.assign(rec, data);
    audit(s, user, 'roomtype.update', 'RoomType', id, `Room type ${code} updated`);
  } else {
    rec = { id: nextId(s, 'rt'), hotelId: user.hotelId, ...data };
    s.roomTypes.push(rec);
    audit(s, user, 'roomtype.create', 'RoomType', rec.id, `Room type ${code} created`);
  }
  commit(s);
  return rec;
}

export function saveRatePlan(user, input, id = null) {
  require(user, 'roomtype.manage');
  const s = draft();
  const errors = {};
  const code = str(input.code).toUpperCase();
  const type = s.roomTypes.find((t) => t.id === input.roomTypeId && t.hotelId === user.hotelId);
  if (!type) errors.roomTypeId = ['Select a room type.'];
  if (!/^[A-Z0-9]{2,6}$/.test(code)) errors.code = ['Code must be 2–6 letters/digits.'];
  else if (type && s.ratePlans.some((p) => p.roomTypeId === type.id && p.code === code && p.id !== id)) errors.code = ['This code already exists for the room type.'];
  if (str(input.name).length < 3) errors.name = ['Name must be at least 3 characters.'];
  if (!Number.isInteger(input.nightlyRate) || input.nightlyRate <= 0) errors.nightlyRate = ['Enter a positive nightly rate.'];
  else if (input.nightlyRate > 200000000) errors.nightlyRate = ['Rate is unrealistically high.'];
  if (!intIn(input.minNights, 1, 30)) errors.minNights = ['Minimum nights must be 1–30.'];
  if (!s.cancellationPolicies.some((c) => c.id === input.cancellationPolicyId && c.hotelId === user.hotelId)) errors.cancellationPolicyId = ['Select a cancellation policy.'];
  if (Object.keys(errors).length) throw invalid(errors);
  const data = { roomTypeId: type.id, code, name: str(input.name), nightlyRate: input.nightlyRate, minNights: Number(input.minNights), includesBreakfast: !!input.includesBreakfast, cancellationPolicyId: input.cancellationPolicyId, active: !!input.active };
  let rec;
  if (id) {
    rec = own(s, user, 'ratePlans', id, 'Rate plan');
    Object.assign(rec, data);
    audit(s, user, 'rateplan.update', 'RatePlan', id, `Rate plan ${type.code}/${code} updated (existing reservations keep their booked rate)`);
  } else {
    rec = { id: nextId(s, 'rp'), hotelId: user.hotelId, ...data };
    s.ratePlans.push(rec);
    audit(s, user, 'rateplan.create', 'RatePlan', rec.id, `Rate plan ${type.code}/${code} created`);
  }
  commit(s);
  return rec;
}

export function saveRoom(user, input, id = null) {
  require(user, 'room.manage');
  const s = draft();
  const errors = {};
  const number = str(input.number);
  if (!/^[A-Za-z0-9-]{1,6}$/.test(number)) errors.number = ['Room number must be 1–6 letters, digits or dashes.'];
  else if (s.rooms.some((r) => r.hotelId === user.hotelId && r.number.toLowerCase() === number.toLowerCase() && r.id !== id)) errors.number = [`Room ${number} already exists in this hotel.`];
  if (!intIn(input.floor, 0, 99)) errors.floor = ['Floor must be 0–99.'];
  const type = s.roomTypes.find((t) => t.id === input.roomTypeId && t.hotelId === user.hotelId);
  if (!type) errors.roomTypeId = ['Select a room type.'];
  if (Object.keys(errors).length) throw invalid(errors);
  let rec;
  if (id) {
    rec = own(s, user, 'rooms', id, 'Room');
    const future = s.reservations.filter((r) => r.roomId === id && ACTIVE_RES_STATUSES.includes(r.status));
    if (type.id !== rec.roomTypeId && future.length) throw conflict(`Room ${rec.number} has active reservations; its type cannot change.`, { roomTypeId: ['Has active reservations.'] });
    if (!input.active && future.length) throw conflict(`Room ${rec.number} has active reservations (${future.map((f) => f.code).join(', ')}); it cannot be deactivated.`);
    Object.assign(rec, { number, floor: Number(input.floor), roomTypeId: type.id, active: !!input.active, notes: str(input.notes).slice(0, 300) });
    audit(s, user, 'room.update', 'Room', id, `Room ${number} updated`);
  } else {
    rec = { id: nextId(s, 'r'), hotelId: user.hotelId, number, floor: Number(input.floor), roomTypeId: type.id, housekeeping: 'clean', active: input.active !== false, notes: str(input.notes).slice(0, 300) };
    s.rooms.push(rec);
    audit(s, user, 'room.create', 'Room', rec.id, `Room ${number} added (${type.code})`);
  }
  commit(s);
  return rec;
}

export function setRoomHousekeeping(user, id, value) {
  require(user, 'housekeeping.manage');
  const s = draft();
  const room = own(s, user, 'rooms', id, 'Room');
  if (!['clean', 'dirty'].includes(value)) throw invalid({}, 'Unknown housekeeping status.');
  room.housekeeping = value;
  audit(s, user, 'room.housekeeping', 'Room', id, `Room ${room.number} marked ${value}`);
  commit(s);
  return room;
}

// ── F05 guests ─────────────────────────────────────────────────────────────
export function saveGuest(user, input, id = null) {
  const s = draft();
  const isSelf = user.role === 'guest';
  if (isSelf) {
    require(user, 'profile.edit_own');
    const g = guestForUser(s, user);
    if (!g || g.id !== id) throw forbidden('You can only edit your own profile.');
  } else require(user, 'guest.manage');
  const errors = {};
  if (str(input.firstName).length < 2) errors.firstName = ['First name is required.'];
  if (str(input.lastName).length < 2) errors.lastName = ['Last name is required.'];
  if (!EMAIL_RE.test(str(input.email))) errors.email = ['Enter a valid email address.'];
  else if (s.guests.some((g) => g.hotelId === user.hotelId && g.email.toLowerCase() === str(input.email).toLowerCase() && g.id !== id)) errors.email = ['A guest with this email already exists.'];
  if (!PHONE_RE.test(str(input.phone))) errors.phone = ['Enter a valid phone number (digits, spaces, +, -).'];
  if (!/^[A-Z]{2}$/.test(str(input.country).toUpperCase())) errors.country = ['Use a 2-letter country code (e.g. KE).'];
  if (Object.keys(errors).length) throw invalid(errors);
  const data = { firstName: str(input.firstName), lastName: str(input.lastName), email: str(input.email).toLowerCase(), phone: str(input.phone), country: str(input.country).toUpperCase() };
  if (!isSelf) Object.assign(data, { vip: !!input.vip, notes: str(input.notes).slice(0, 500), idDocument: str(input.idDocument).slice(0, 40) });
  let rec;
  if (id) {
    rec = own(s, user, 'guests', id, 'Guest');
    Object.assign(rec, data);
    if (isSelf) {
      const u = s.users.find((x) => x.id === user.id);
      u.name = `${data.firstName} ${data.lastName}`;
    }
    audit(s, user, 'guest.update', 'Guest', id, `Guest ${data.firstName} ${data.lastName} updated`);
  } else {
    rec = { id: nextId(s, 'g'), hotelId: user.hotelId, vip: false, notes: '', idDocument: '', userId: null, createdAt: new Date().toISOString(), ...data };
    s.guests.push(rec);
    audit(s, user, 'guest.create', 'Guest', rec.id, `Guest ${data.firstName} ${data.lastName} created`);
  }
  commit(s);
  return rec;
}

// ── F11 policies / hotel settings ──────────────────────────────────────────
export function savePolicy(user, input, id = null) {
  require(user, 'settings.manage');
  const s = draft();
  const errors = {};
  if (str(input.name).length < 3) errors.name = ['Name must be at least 3 characters.'];
  else if (s.cancellationPolicies.some((p) => p.hotelId === user.hotelId && p.name.toLowerCase() === str(input.name).toLowerCase() && p.id !== id)) errors.name = ['A policy with this name exists.'];
  if (!intIn(input.freeCancelHours, 0, 720)) errors.freeCancelHours = ['Free-cancellation window must be 0–720 hours.'];
  if (!['percent', 'nights', 'none'].includes(input.feeType)) errors.feeType = ['Select a fee type.'];
  if (input.feeType === 'percent' && !intIn(input.feeValue, 1, 100)) errors.feeValue = ['Percentage must be 1–100.'];
  if (input.feeType === 'nights' && !intIn(input.feeValue, 1, 30)) errors.feeValue = ['Nights must be 1–30.'];
  if (Object.keys(errors).length) throw invalid(errors);
  const data = { name: str(input.name), freeCancelHours: Number(input.freeCancelHours), feeType: input.feeType, feeValue: input.feeType === 'none' ? 0 : Number(input.feeValue), description: str(input.description).slice(0, 300) };
  let rec;
  if (id) {
    rec = own(s, user, 'cancellationPolicies', id, 'Policy');
    Object.assign(rec, data);
    audit(s, user, 'policy.update', 'CancellationPolicy', id, `Cancellation policy “${data.name}” updated`);
  } else {
    rec = { id: nextId(s, 'cp'), hotelId: user.hotelId, ...data };
    s.cancellationPolicies.push(rec);
    audit(s, user, 'policy.create', 'CancellationPolicy', rec.id, `Cancellation policy “${data.name}” created`);
  }
  commit(s);
  return rec;
}

export function saveHotel(user, input) {
  require(user, 'settings.manage');
  const s = draft();
  const h = own(s, user, 'hotels', user.hotelId, 'Hotel');
  const errors = {};
  if (str(input.name).length < 3) errors.name = ['Hotel name is required.'];
  if (!EMAIL_RE.test(str(input.email))) errors.email = ['Enter a valid email.'];
  if (!PHONE_RE.test(str(input.phone))) errors.phone = ['Enter a valid phone number.'];
  const tax = Number(input.taxRate);
  if (!Number.isInteger(tax) || tax < 0 || tax > 30) errors.taxRate = ['Tax rate must be a whole percentage 0–30.'];
  if (!/^\d{2}:\d{2}$/.test(input.checkInTime || '')) errors.checkInTime = ['Use HH:MM.'];
  if (!/^\d{2}:\d{2}$/.test(input.checkOutTime || '')) errors.checkOutTime = ['Use HH:MM.'];
  if (Object.keys(errors).length) throw invalid(errors);
  Object.assign(h, { name: str(input.name), address: str(input.address), email: str(input.email), phone: str(input.phone), taxRate: tax, checkInTime: input.checkInTime, checkOutTime: input.checkOutTime });
  s.invoices.filter((i) => i.hotelId === h.id).forEach((i) => (i.status = deriveInvoiceStatus(s, i)));
  audit(s, user, 'hotel.update', 'Hotel', h.id, 'Hotel settings updated');
  commit(s);
  return h;
}

// ── users & roles ──────────────────────────────────────────────────────────
export function saveUser(user, input, id = null) {
  require(user, 'users.manage');
  const s = draft();
  const errors = {};
  const username = str(input.username).toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) errors.username = ['3–30 chars: lowercase letters, digits, dot, dash, underscore.'];
  else if (s.users.some((u) => u.username === username && u.id !== id)) errors.username = ['Username is taken.'];
  if (str(input.name).length < 3) errors.name = ['Full name is required.'];
  if (!EMAIL_RE.test(str(input.email))) errors.email = ['Enter a valid email.'];
  if (!['receptionist', 'housekeeper', 'manager', 'guest'].includes(input.role)) errors.role = ['Select a role.'];
  if (Object.keys(errors).length) throw invalid(errors);
  let rec;
  if (id) {
    rec = own(s, user, 'users', id, 'User');
    if (rec.id === user.id && (input.role !== 'manager' || !input.active)) throw conflict('You cannot remove your own manager access or deactivate yourself.');
    if (rec.role !== input.role && (rec.role === 'guest' || input.role === 'guest')) throw invalid({ role: ['Guest accounts cannot be converted to staff (or vice versa).'] });
    const before = rec.role;
    Object.assign(rec, { username, name: str(input.name), email: str(input.email).toLowerCase(), role: input.role, active: !!input.active });
    if (!rec.active) s.housekeepingTasks.filter((t) => t.assignedTo === rec.id && t.status !== 'completed').forEach((t) => (t.assignedTo = null));
    audit(s, user, 'user.update', 'User', id, `User ${username} updated${before !== rec.role ? ` (role ${before} → ${rec.role})` : ''}${rec.active ? '' : ' — deactivated'}`);
  } else {
    if (input.role === 'guest') throw invalid({ role: ['Guest accounts are created through guest self-registration (backend phase).'] });
    rec = { id: nextId(s, 'u'), hotelId: user.hotelId, username, name: str(input.name), email: str(input.email).toLowerCase(), role: input.role, active: true };
    s.users.push(rec);
    audit(s, user, 'user.create', 'User', rec.id, `User ${username} created as ${rec.role}`);
  }
  commit(s);
  return rec;
}

// ── F12 reports ────────────────────────────────────────────────────────────
export function report(user, { from, to }) {
  require(user, 'dashboard.view');
  const errors = {};
  if (!isValidISO(from)) errors.from = ['Select a start date.'];
  if (!isValidISO(to)) errors.to = ['Select an end date.'];
  if (!errors.from && !errors.to && to < from) errors.to = ['End date must be on or after start date.'];
  if (!errors.from && !errors.to && diffDays(from, to) > 366) errors.to = ['Range is limited to one year.'];
  if (Object.keys(errors).length) throw invalid(errors);
  const s = state;
  const H = user.hotelId;
  const toEx = addDays(to, 1);
  const days = eachDay(from, toEx);
  const rooms = s.rooms.filter((r) => r.hotelId === H && r.active);
  const res = s.reservations.filter((r) => r.hotelId === H);
  const occupying = res.filter((r) => OCCUPYING_STATUSES.includes(r.status));
  const blocks = s.maintenanceBlocks.filter((b) => b.hotelId === H && (blockIsLive(b) || b.status === 'completed'));
  const inRange = (iso) => iso >= from && iso < toEx;

  const series = days.map((day) => {
    const sold = occupying.filter((r) => r.checkIn <= day && day < r.checkOut);
    const blocked = rooms.filter((rm) => blocks.some((b) => b.roomId === rm.id && b.startDate <= day && day < (b.status === 'completed' && b.completedAt ? (b.completedAt.slice(0, 10) < blockEndExclusive(b) ? b.completedAt.slice(0, 10) : blockEndExclusive(b)) : blockEndExclusive(b)))).length;
    const available = rooms.length - blocked;
    const roomRevenue = sold.reduce((sum, r) => sum + r.nightlyRate, 0);
    const extras = s.charges.filter((c) => c.hotelId === H && !c.voided && c.postedAt && localDay(c.postedAt) === day).reduce((sum, c) => sum + c.amount, 0);
    const fees = res.filter((r) => r.status === 'cancelled' && r.cancellationFee > 0 && r.cancelledAt && localDay(r.cancelledAt) === day).reduce((sum, r) => sum + r.cancellationFee, 0);
    const collected = s.payments.filter((p) => p.hotelId === H && p.status === 'succeeded' && localDay(p.createdAt) === day).reduce((sum, p) => sum + p.amount, 0);
    return { day, sold: sold.length, available, blocked, occupancy: available ? (sold.length / available) * 100 : 0, roomRevenue, extras, fees, collected };
  });
  const sum = (k) => series.reduce((a, x) => a + x[k], 0);
  const soldNights = sum('sold');
  const availNights = sum('available');
  const roomRevenue = sum('roomRevenue');
  const extrasRevenue = sum('extras');
  const feeRevenue = sum('fees');
  const byCategory = Object.keys(CHARGE_CATEGORIES)
    .map((k) => ({ key: k, label: CHARGE_CATEGORIES[k], amount: s.charges.filter((c) => c.hotelId === H && !c.voided && c.category === k && inRange(localDay(c.postedAt))).reduce((a, c) => a + c.amount, 0) }))
    .filter((x) => x.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  const byRoomType = s.roomTypes
    .filter((t) => t.hotelId === H)
    .map((t) => {
      const nights = series.reduce((a, d) => a + occupying.filter((r) => r.roomTypeId === t.id && r.checkIn <= d.day && d.day < r.checkOut).length, 0);
      const rev = series.reduce((a, d) => a + occupying.filter((r) => r.roomTypeId === t.id && r.checkIn <= d.day && d.day < r.checkOut).reduce((x, r) => x + r.nightlyRate, 0), 0);
      const count = rooms.filter((r) => r.roomTypeId === t.id).length;
      return { key: t.id, label: t.name, nights, revenue: rev, occupancy: count ? (nights / (count * days.length)) * 100 : 0 };
    });
  const created = res.filter((r) => inRange(localDay(r.createdAt)));
  const statusCounts = res
    .filter((r) => overlaps(r.checkIn, r.checkOut, from, toEx))
    .reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] || 0) + 1 }), {});
  const invoices = s.invoices.filter((i) => i.hotelId === H && i.status !== 'void');
  const outstanding = invoices.reduce((a, i) => a + Math.max(0, invoiceTotals(s, i).balance), 0);
  return {
    from, to, days: days.length, rooms: rooms.length, series,
    kpis: {
      occupancy: availNights ? (soldNights / availNights) * 100 : 0,
      soldNights, availNights, roomRevenue, extrasRevenue, feeRevenue,
      totalRevenue: roomRevenue + extrasRevenue + feeRevenue,
      collected: sum('collected'),
      adr: soldNights ? Math.round(roomRevenue / soldNights) : 0,
      revpar: availNights ? Math.round(roomRevenue / availNights) : 0,
      bookings: created.length,
      cancellations: res.filter((r) => r.status === 'cancelled' && r.cancelledAt && inRange(localDay(r.cancelledAt))).length,
      outstanding,
    },
    byCategory, byRoomType, statusCounts,
  };
}
function localDay(isoTs) {
  const d = new Date(isoTs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export { nightsOf };
