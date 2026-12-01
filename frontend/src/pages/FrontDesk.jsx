import { useState } from 'react';
import { LogIn, LogOut, Plus, Eye, ConciergeBell } from 'lucide-react';
import { useData } from '../context/DataContext.jsx';
import { Button, Card, DataTable, EmptyState, Kpi, PageHeader, StatusBadge, Tabs } from '../components/ui.jsx';
import { ChargeModal, CheckInModal, CheckOutModal, ReservationModal } from '../components/domain.jsx';
import { fmtDate, fmtMoney, todayISO } from '../services/format.js';
import { invoiceTotals, nightsOf, roomStatus } from '../services/rules.js';

export default function FrontDesk() {
  const data = useData();
  const today = todayISO();
  const [tab, setTab] = useState('arrivals');
  const [modal, setModal] = useState(null); // {kind, id}

  const arrivals = data.reservations.filter((r) => ['confirmed', 'pending'].includes(r.status) && r.checkIn <= today && r.checkOut > today).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  const inHouse = data.reservations.filter((r) => r.status === 'checked_in');
  const departures = inHouse.filter((r) => r.checkOut <= today);
  const rows = tab === 'arrivals' ? arrivals : tab === 'departures' ? departures : inHouse;
  const balance = (r) => {
    const inv = data.invoices.find((i) => i.reservationId === r.id);
    return inv ? invoiceTotals(data.raw, inv).balance : null;
  };
  const res = modal && data.idx.reservation[modal.id];

  return (
    <>
      <PageHeader eyebrow="F06 · Check-in and check-out" title="Front desk" description="Process today’s arrivals and departures, post service charges and settle folios. Check-out automatically sets the room to dirty and queues housekeeping." />
      <div className="grid grid-4" style={{ marginBottom: 18 }}>
        <Kpi label="Arrivals pending" value={arrivals.length} icon={LogIn} tone="success" hint="Confirmed for today (incl. late)" />
        <Kpi label="In house" value={inHouse.length} icon={ConciergeBell} hint={`${data.rooms.filter((r) => r.active).length} active rooms`} />
        <Kpi label="Departures due" value={departures.length} icon={LogOut} tone="warning" hint="Due out today or overdue" />
        <Kpi label="Rooms ready" value={data.rooms.filter((r) => roomStatus(data.raw, r) === 'available').length} icon={LogIn} tone="info" hint="Clean, vacant, not blocked" />
      </div>
      <div style={{ marginBottom: 14 }}>
        <Tabs value={tab} onChange={setTab} tabs={[{ value: 'arrivals', label: 'Arrivals', count: arrivals.length }, { value: 'inhouse', label: 'In house', count: inHouse.length }, { value: 'departures', label: 'Departures', count: departures.length }]} />
      </div>
      <Card>
        <DataTable
          key={tab}
          rows={rows}
          searchKeys={['code', (r) => data.guestName(r.guestId), (r) => data.idx.room[r.roomId]?.number]}
          searchPlaceholder="Guest, code or room…"
          onRowClick={(r) => setModal({ kind: 'view', id: r.id })}
          empty={<EmptyState icon={tab === 'arrivals' ? LogIn : LogOut} title={tab === 'arrivals' ? 'All arrivals processed' : tab === 'departures' ? 'No departures due' : 'No guests in house'} message="New records appear here automatically." />}
          columns={[
            { key: 'guest', label: 'Guest', render: (r) => <><div className="cell-main">{data.guestName(r.guestId)} {data.idx.guest[r.guestId]?.vip && <StatusBadge status="active" label="VIP" />}</div><div className="cell-sub">{r.code} · {r.adults + r.children} guest(s)</div></> },
            { key: 'room', label: 'Room', render: (r) => { const rm = data.idx.room[r.roomId]; const st = roomStatus(data.raw, rm); return <><strong>{rm?.number}</strong> <span className="cell-sub">{data.idx.roomType[r.roomTypeId]?.code}</span>{r.status !== 'checked_in' && <div><StatusBadge status={st} /></div>}</>; } },
            { key: 'dates', label: 'Stay', render: (r) => <>{fmtDate(r.checkIn)} → {fmtDate(r.checkOut)}<div className="cell-sub">{nightsOf(r)} nights{r.checkIn < today && r.status === 'confirmed' ? ' · late arrival' : ''}</div></> },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            { key: 'bal', label: 'Balance', align: 'right', render: (r) => { const b = balance(r); return b === null ? <span className="subtle">—</span> : <span className="mono" style={{ color: b > 0 ? '#ffc35c' : undefined }}>{fmtMoney(b)}</span>; } },
            {
              key: 'actions', label: '', align: 'right', stop: true,
              render: (r) => (
                <div className="actions">
                  <Button size="sm" variant="ghost" icon={Eye} aria-label="View reservation" onClick={() => setModal({ kind: 'view', id: r.id })} />
                  {r.status === 'checked_in' && <Button size="sm" icon={Plus} onClick={() => setModal({ kind: 'charge', id: r.id })}>Charge</Button>}
                  {r.status === 'confirmed' && <Button size="sm" variant="primary" icon={LogIn} onClick={() => setModal({ kind: 'checkin', id: r.id })}>Check in</Button>}
                  {r.status === 'pending' && <Button size="sm" variant="outline" onClick={() => setModal({ kind: 'view', id: r.id })}>Confirm first</Button>}
                  {r.status === 'checked_in' && <Button size="sm" variant="primary" icon={LogOut} onClick={() => setModal({ kind: 'checkout', id: r.id })}>Check out</Button>}
                </div>
              ),
            },
          ]}
        />
      </Card>
      {modal?.kind === 'view' && <ReservationModal reservationId={modal.id} onClose={() => setModal(null)} />}
      {modal?.kind === 'checkin' && res && <CheckInModal res={res} onClose={() => setModal(null)} />}
      {modal?.kind === 'checkout' && res && <CheckOutModal res={res} onClose={() => setModal(null)} />}
      {modal?.kind === 'charge' && <ChargeModal reservationId={modal.id} onClose={() => setModal(null)} />}
    </>
  );
}
