import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BedDouble, LogIn, LogOut, Users, SprayCan, Wallet, Percent, Wrench, CalendarSearch, Activity } from 'lucide-react';
import { api } from '../services/api.js';
import { useData } from '../context/DataContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { BarChart, Card, EmptyState, Kpi, Logo, Skeleton, StatusBadge } from '../components/ui.jsx';
import { ReservationModal } from '../components/domain.jsx';
import { addDays, fmtDate, fmtDateTime, fmtMoneyShort, fmtPct, fmtShort, todayISO } from '../services/format.js';
import { roomStatus } from '../services/rules.js';

export default function Dashboard() {
  const data = useData();
  const { user, can } = useAuth();
  const [rep, setRep] = useState(null);
  const [open, setOpen] = useState(null);
  const today = todayISO();

  // Re-query whenever underlying records change, so KPIs refresh after each transaction.
  useEffect(() => {
    let live = true;
    api.report({ from: addDays(today, -13), to: addDays(today, 6) }).then((r) => live && setRep(r)).catch(() => live && setRep(false));
    return () => {
      live = false;
    };
  }, [data.raw, today]);

  const arrivals = data.reservations.filter((r) => r.checkIn === today && ['confirmed', 'pending'].includes(r.status));
  const departures = data.reservations.filter((r) => r.checkOut <= today && r.status === 'checked_in');
  const inHouse = data.reservations.filter((r) => r.status === 'checked_in');
  const statuses = data.rooms.filter((r) => r.active).map((r) => roomStatus(data.raw, r));
  const count = (s) => statuses.filter((x) => x === s).length;
  const occToday = rep?.series?.find((d) => d.day === today);
  const openTasks = data.housekeepingTasks.filter((t) => t.status !== 'completed').length;

  const list = (rows, kind) =>
    rows.length === 0 ? (
      <EmptyState icon={kind === 'in' ? LogIn : LogOut} title={kind === 'in' ? 'No arrivals left today' : 'No departures pending'} />
    ) : (
      <table className="table">
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="clickable" onClick={() => setOpen(r.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpen(r.id)}>
              <td><div className="cell-main">{data.guestName(r.guestId)}</div><div className="cell-sub">{r.code} · {data.idx.roomType[r.roomTypeId]?.name}</div></td>
              <td>Room {data.idx.room[r.roomId]?.number}</td>
              <td className="text-right"><StatusBadge status={r.status} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    );

  return (
    <div className="stack">
      <section className="card hero-strip">
        <div className="row" style={{ gap: 18 }}>
          <Logo height={44} />
          <div>
            <div className="eyebrow">{data.hotel.name} · {fmtDate(today)}</div>
            <h2>Good {new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'}, <span>{user.name.split(' ')[0]}</span></h2>
          </div>
        </div>
        <div className="row">
          {can('reservation.create') && <Link className="btn btn-primary" to="/booking"><CalendarSearch size={16} /> New booking</Link>}
          {can('frontdesk.operate') && <Link className="btn btn-outline" to="/front-desk">Open front desk</Link>}
        </div>
      </section>

      <div className="grid grid-4">
        <Kpi label="Occupancy tonight" icon={Percent} value={rep ? fmtPct(occToday?.occupancy ?? 0) : <Skeleton h={30} w={90} />} hint={rep ? `${occToday?.sold ?? 0} of ${occToday?.available ?? 0} sellable rooms` : ' '} />
        <Kpi label="Arrivals today" icon={LogIn} value={arrivals.length} hint={`${inHouse.length} guests in house`} tone="success" />
        <Kpi label="Departures due" icon={LogOut} value={departures.length} hint="Checked-in guests leaving today" tone="warning" />
        <Kpi label="Revenue (14 days)" icon={Wallet} value={rep ? fmtMoneyShort(rep.kpis.totalRevenue) : <Skeleton h={30} w={120} />} hint={rep ? `ADR ${fmtMoneyShort(rep.kpis.adr)} · collected ${fmtMoneyShort(rep.kpis.collected)}` : ' '} tone="violet" />
      </div>

      <div className="grid grid-main">
        <Card title="Occupancy — last 14 days & next 7" subtitle="Computed from stored reservations; maintenance-blocked rooms are excluded from capacity." actions={can('reports.view') && <Link to="/reports" className="btn btn-sm btn-ghost">Full report →</Link>}>
          <div className="card-body">
            {rep ? <BarChart data={rep.series.map((d) => ({ ...d, label: fmtShort(d.day) }))} valueKey="occupancy" labelKey="label" max={100} format={(v) => `${Math.round(v)}%`} /> : rep === false ? <EmptyState title="Could not load report" /> : <Skeleton h={200} />}
          </div>
        </Card>
        <Card title="Room status now" subtitle={`${data.rooms.filter((r) => r.active).length} active rooms`} actions={<Link to="/rooms" className="btn btn-sm btn-ghost">Rooms →</Link>}>
          <div className="card-body stack" style={{ gap: 12 }}>
            {[
              ['available', 'Available & clean', BedDouble],
              ['occupied', 'Occupied', Users],
              ['dirty', 'Dirty — needs cleaning', SprayCan],
              ['cleaning', 'Cleaning in progress', SprayCan],
              ['maintenance', 'Maintenance block', Wrench],
            ].map(([k, label, Icon]) => (
              <div className="spread" key={k}>
                <span className="row muted"><Icon size={15} /> {label}</span>
                <span className="row"><strong className="mono">{count(k)}</strong> <StatusBadge status={k} label=" " /></span>
              </div>
            ))}
            <div className="divider" style={{ margin: '4px 0' }} />
            <div className="spread"><span className="muted">Open housekeeping tasks</span><Link to="/housekeeping"><strong>{openTasks}</strong></Link></div>
          </div>
        </Card>
      </div>

      <div className="grid grid-3">
        <Card title="Arrivals today" subtitle="Click to check in">{list(arrivals, 'in')}</Card>
        <Card title="Departures due" subtitle="Click to check out">{list(departures, 'out')}</Card>
        <Card title="Recent activity" subtitle="Audit trail" actions={<Activity size={16} className="subtle" />}>
          {data.auditLog.length === 0 ? <EmptyState title="No activity yet" /> : (
            <ul style={{ listStyle: 'none', margin: 0, padding: '6px 20px 14px' }}>
              {data.auditLog.slice(0, 7).map((a) => (
                <li key={a.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', fontSize: 13 }}>
                  <div>{a.detail}</div>
                  <div className="subtle" style={{ fontSize: 11 }}>{data.idx.user[a.userId]?.name || 'System'} · {fmtDateTime(a.at)}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {open && <ReservationModal reservationId={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
