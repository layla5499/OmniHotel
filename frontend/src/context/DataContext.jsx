import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { RefreshCw, ServerCrash } from 'lucide-react';
import { getState, refresh, subscribe } from '../services/apiStore.js';
import { useAuth } from './AuthContext.jsx';
import { Button, EmptyState, Skeleton } from '../components/ui.jsx';

const DataContext = createContext(null);
const POLL_MS = 60_000;

/**
 * Hotel-scoped dataset for the signed-in user, loaded from the Django API (PostgreSQL).
 * The server already scopes every list to the user's hotel and, for guests, to their own records.
 * Reloaded after every change, when the tab regains focus, and every minute (so e.g. the front desk
 * sees a room turn clean when housekeeping completes it on another device).
 */
export function DataProvider({ children }) {
  const { user } = useAuth();
  const [raw, setRaw] = useState(getState);
  const [error, setError] = useState(null);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => subscribe(setRaw), []);

  const load = async () => {
    setRetrying(true);
    try {
      await refresh();
      setError(null);
    } catch (e) {
      if (e.status !== 401) setError(e);
    } finally {
      setRetrying(false);
    }
  };

  useEffect(() => {
    if (!user) return undefined;
    load();
    const onFocus = () => refresh().catch(() => {});
    window.addEventListener('focus', onFocus);
    const t = setInterval(() => document.visibilityState === 'visible' && refresh().catch(() => {}), POLL_MS);
    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const data = useMemo(() => {
    if (!user || !raw.loaded) return null;
    const d = {
      raw,
      hotel: raw.hotels[0],
      users: raw.users,
      roomTypes: raw.roomTypes,
      ratePlans: raw.ratePlans,
      rooms: [...raw.rooms].sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })),
      guests: raw.guests,
      reservations: raw.reservations,
      stays: raw.stays,
      charges: raw.charges,
      invoices: raw.invoices,
      payments: raw.payments,
      housekeepingTasks: raw.housekeepingTasks,
      maintenanceBlocks: raw.maintenanceBlocks,
      cancellationPolicies: raw.cancellationPolicies,
      auditLog: raw.auditLog,
      loadedAt: raw.loadedAt,
    };
    if (user.role === 'guest') d.me = d.guests.find((g) => g.userId === user.id) || d.guests[0];
    const byId = (arr) => Object.fromEntries(arr.map((x) => [x.id, x]));
    d.idx = {
      roomType: byId(d.roomTypes),
      ratePlan: byId(d.ratePlans),
      room: byId(d.rooms),
      guest: byId(d.guests),
      user: { ...raw.people, ...byId(d.users) },
      policy: byId(d.cancellationPolicies),
      reservation: byId(d.reservations),
    };
    d.guestName = (id) => {
      const g = d.idx.guest[id];
      if (g) return `${g.firstName} ${g.lastName}`;
      return d.reservations.find((r) => r.guestId === id)?.guestName || '—';
    };
    d.roomLabel = (id) => (d.idx.room[id] ? `Room ${d.idx.room[id].number}` : '—');
    return d;
  }, [raw, user]);

  if (user && !data) {
    if (error)
      return (
        <div className="shell-loading">
          <div className="card" style={{ maxWidth: 520 }}>
            <EmptyState
              icon={ServerCrash}
              title="Could not load hotel data"
              message={error.detail || 'The OmniHotel API did not respond.'}
              action={<Button variant="primary" icon={RefreshCw} loading={retrying} onClick={load}>Try again</Button>}
            />
          </div>
        </div>
      );
    return (
      <div className="shell-loading" role="status" aria-live="polite">
        <div className="stack" style={{ width: 'min(560px, 92vw)', gap: 12 }}>
          <span className="muted">Loading hotel data…</span>
          <Skeleton h={18} />
          <Skeleton h={120} />
          <Skeleton h={18} />
        </div>
      </div>
    );
  }

  return <DataContext.Provider value={data}>{children}</DataContext.Provider>;
}

export const useData = () => useContext(DataContext);
