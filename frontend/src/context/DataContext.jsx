import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { getState, subscribe } from '../services/api.js';
import { useAuth } from './AuthContext.jsx';

const DataContext = createContext(null);

/**
 * Exposes the hotel-scoped dataset for the signed-in user.
 * Phase 2: reads from the demo store. Phase 4: replaced by API queries per page.
 */
export function DataProvider({ children }) {
  const [raw, setRaw] = useState(getState);
  const { user } = useAuth();
  useEffect(() => subscribe(setRaw), []);

  const data = useMemo(() => {
    if (!user) return null;
    const H = user.hotelId;
    const scope = (arr) => arr.filter((x) => x.hotelId === H);
    const d = {
      raw,
      hotel: raw.hotels.find((h) => h.id === H),
      users: scope(raw.users),
      roomTypes: scope(raw.roomTypes),
      ratePlans: scope(raw.ratePlans),
      rooms: scope(raw.rooms).sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })),
      guests: scope(raw.guests),
      reservations: scope(raw.reservations),
      stays: scope(raw.stays),
      charges: scope(raw.charges),
      invoices: scope(raw.invoices),
      payments: scope(raw.payments),
      housekeepingTasks: scope(raw.housekeepingTasks),
      maintenanceBlocks: scope(raw.maintenanceBlocks),
      cancellationPolicies: scope(raw.cancellationPolicies),
      auditLog: scope(raw.auditLog),
    };
    // Guests only ever see their own profile, reservations and invoices.
    if (user.role === 'guest') {
      const me = d.guests.find((g) => g.userId === user.id);
      d.guests = me ? [me] : [];
      d.reservations = d.reservations.filter((r) => me && r.guestId === me.id);
      const ids = new Set(d.reservations.map((r) => r.id));
      d.invoices = d.invoices.filter((i) => ids.has(i.reservationId));
      d.charges = d.charges.filter((c) => ids.has(c.reservationId));
      d.payments = d.payments.filter((p) => d.invoices.some((i) => i.id === p.invoiceId));
      d.stays = d.stays.filter((s) => ids.has(s.reservationId));
      d.housekeepingTasks = [];
      d.maintenanceBlocks = [];
      d.auditLog = [];
      d.users = d.users.filter((u) => u.id === user.id);
      d.me = me;
    }
    const byId = (arr) => Object.fromEntries(arr.map((x) => [x.id, x]));
    d.idx = {
      roomType: byId(d.roomTypes),
      ratePlan: byId(d.ratePlans),
      room: byId(d.rooms),
      guest: byId(d.guests),
      user: byId(scope(raw.users)),
      policy: byId(d.cancellationPolicies),
      reservation: byId(d.reservations),
    };
    d.guestName = (id) => {
      const g = d.idx.guest[id];
      return g ? `${g.firstName} ${g.lastName}` : '—';
    };
    d.roomLabel = (id) => (d.idx.room[id] ? `Room ${d.idx.room[id].number}` : '—');
    return d;
  }, [raw, user]);

  return <DataContext.Provider value={data}>{children}</DataContext.Provider>;
}

export const useData = () => useContext(DataContext);
