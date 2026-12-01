// Pure business-rule helpers over the data state. Shared by the demo store, seed builder and UI.
// These will be re-implemented server-side in Django (Phase 3); the shapes match the planned API.
import { addDays, diffDays, overlaps, pctOf, todayISO } from './format.js';

export const ACTIVE_RES_STATUSES = ['pending', 'confirmed', 'checked_in'];
export const OCCUPYING_STATUSES = ['confirmed', 'checked_in', 'checked_out'];

export const CHARGE_CATEGORIES = {
  restaurant: 'Restaurant',
  room_service: 'Room service',
  minibar: 'Minibar',
  laundry: 'Laundry',
  spa: 'Spa & wellness',
  transport: 'Airport transfer',
  parking: 'Parking',
  other: 'Other',
};

export const PAYMENT_METHODS = {
  cash: 'Cash',
  card_sim: 'Card (simulated)',
  mobile_sim: 'Mobile money (simulated)',
  bank_transfer: 'Bank transfer (simulated)',
};

export const nightsOf = (r) => diffDays(r.checkIn, r.checkOut);

/** Maintenance block covers startDate..endDate inclusive → half-open [startDate, endDate+1). */
export const blockEndExclusive = (b) => addDays(b.endDate, 1);
export const blockIsLive = (b) => b.status === 'scheduled' || b.status === 'active';
export function blockDisplayStatus(b, today = todayISO()) {
  if (b.status === 'cancelled' || b.status === 'completed') return b.status;
  if (b.startDate <= today && today < blockEndExclusive(b)) return 'active';
  if (today >= blockEndExclusive(b)) return 'expired';
  return 'scheduled';
}

export function roomBlocks(state, roomId, from, toExcl) {
  return state.maintenanceBlocks.filter(
    (b) => b.roomId === roomId && blockIsLive(b) && overlaps(from, toExcl, b.startDate, blockEndExclusive(b)),
  );
}

export function roomConflicts(state, roomId, from, toExcl, ignoreReservationId = null) {
  return state.reservations.filter(
    (r) =>
      r.roomId === roomId &&
      r.id !== ignoreReservationId &&
      ACTIVE_RES_STATUSES.includes(r.status) &&
      overlaps(from, toExcl, r.checkIn, r.checkOut),
  );
}

export function isRoomBookable(state, room, from, toExcl, ignoreReservationId = null) {
  return (
    room.active &&
    roomConflicts(state, room.id, from, toExcl, ignoreReservationId).length === 0 &&
    roomBlocks(state, room.id, from, toExcl).length === 0
  );
}

export function openStayForRoom(state, roomId) {
  return state.stays.find((s) => s.roomId === roomId && s.status === 'in_house');
}

/** Derived operational room status shown across the app. */
export function roomStatus(state, room, date = todayISO()) {
  if (!room) return 'available';
  // Today's status is derived by the server (it sees blocks/stays the current role may not list).
  if (room.serverStatus && date === todayISO()) return room.serverStatus;
  if (!room.active) return 'inactive';
  if (roomBlocks(state, room.id, date, addDays(date, 1)).length) return 'maintenance';
  if (openStayForRoom(state, room.id)) return 'occupied';
  if (room.housekeeping === 'dirty') return 'dirty';
  if (room.housekeeping === 'in_progress') return 'cleaning';
  return 'available';
}

export function cancellationQuote(state, reservation, now = new Date()) {
  const plan = state.ratePlans.find((p) => p.id === reservation.ratePlanId);
  const policy = state.cancellationPolicies.find((p) => p.id === plan?.cancellationPolicyId);
  const roomTotal = reservation.nightlyRate * nightsOf(reservation);
  if (!policy) return { policy: null, fee: 0, free: true, hoursBefore: null, reason: 'No policy attached' };
  const arrival = new Date(`${reservation.checkIn}T14:00:00`);
  const hoursBefore = Math.floor((arrival - now) / 3600000);
  // freeCancelHours = 0 means "never free" (non-refundable); feeType 'none' means always free.
  const free = policy.feeType === 'none' || (policy.freeCancelHours > 0 && hoursBefore >= policy.freeCancelHours);
  let fee = 0;
  if (!free) {
    if (policy.feeType === 'percent') fee = pctOf(roomTotal, policy.feeValue);
    else if (policy.feeType === 'nights') fee = reservation.nightlyRate * Math.min(policy.feeValue, nightsOf(reservation));
  }
  return {
    policy,
    fee,
    free,
    hoursBefore,
    reason: free
      ? policy.feeType === 'none'
        ? 'This policy has no cancellation fee'
        : `Free cancellation (more than ${policy.freeCancelHours}h before arrival)`
      : policy.freeCancelHours === 0
        ? `${policy.name} rate — cancellation is always charged`
        : `Inside the ${policy.freeCancelHours}h window — ${policy.name} fee applies`,
  };
}

export function invoiceLines(state, invoice) {
  const res = state.reservations.find((r) => r.id === invoice.reservationId);
  const lines = [];
  if (!res) return lines;
  if (res.status === 'cancelled') {
    if (res.cancellationFee > 0)
      lines.push({ key: 'fee', kind: 'cancellation', description: `Cancellation fee — ${res.code}`, quantity: 1, unitPrice: res.cancellationFee, amount: res.cancellationFee });
    return lines;
  }
  const n = nightsOf(res);
  const type = state.roomTypes.find((t) => t.id === res.roomTypeId);
  const plan = state.ratePlans.find((p) => p.id === res.ratePlanId);
  lines.push({
    key: 'room',
    kind: 'room',
    description: `${type?.name || 'Room'} · ${plan?.name || 'Rate'} · ${n} night${n === 1 ? '' : 's'}`,
    quantity: n,
    unitPrice: res.nightlyRate,
    amount: res.nightlyRate * n,
  });
  state.charges
    .filter((c) => c.reservationId === res.id && !c.voided)
    .forEach((c) =>
      lines.push({ key: c.id, kind: 'charge', category: c.category, description: c.description, quantity: c.quantity, unitPrice: c.unitPrice, amount: c.amount }),
    );
  return lines;
}

export function invoiceTotals(state, invoice) {
  if (invoice?.server) return { lines: invoiceLines(state, invoice), ...invoice.server }; // authoritative server totals
  const hotel = state.hotels.find((h) => h.id === invoice.hotelId);
  const lines = invoiceLines(state, invoice);
  const subtotal = lines.reduce((s, l) => s + l.amount, 0);
  const tax = pctOf(subtotal, hotel?.taxRate ?? 16);
  const total = subtotal + tax;
  const paid = state.payments
    .filter((p) => p.invoiceId === invoice.id && p.status === 'succeeded')
    .reduce((s, p) => s + p.amount, 0);
  return { lines, subtotal, tax, taxRate: hotel?.taxRate ?? 16, total, paid, balance: total - paid };
}

/** Status after any change to lines/payments. 'open' = guest still in house. */
export function deriveInvoiceStatus(state, invoice) {
  if (invoice.server) return invoice.status;
  if (invoice.status === 'void') return 'void';
  const { total, paid } = invoiceTotals(state, invoice);
  if (total > 0 && paid >= total) return 'paid';
  if (paid > 0) return 'partially_paid';
  const res = state.reservations.find((r) => r.id === invoice.reservationId);
  return res && res.status === 'checked_in' ? 'open' : 'issued';
}
