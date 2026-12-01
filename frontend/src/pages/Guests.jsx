import { useState } from 'react';
import { UserPlus, Pencil, Users } from 'lucide-react';
import { useData } from '../context/DataContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, Card, DataTable, EmptyState, Modal, PageHeader, StatusBadge } from '../components/ui.jsx';
import { GuestModal, ReservationModal } from '../components/domain.jsx';
import { fmtDate, fmtDateTime, fmtMoney } from '../services/format.js';
import { invoiceTotals, nightsOf } from '../services/rules.js';

export default function Guests() {
  const data = useData();
  const { can } = useAuth();
  const [edit, setEdit] = useState(null); // guest | 'new'
  const [detail, setDetail] = useState(null);
  const [res, setRes] = useState(null);
  const stats = (g) => {
    const rs = data.reservations.filter((r) => r.guestId === g.id);
    const stays = rs.filter((r) => ['checked_in', 'checked_out'].includes(r.status));
    const spend = data.invoices.filter((i) => rs.some((r) => r.id === i.reservationId) && i.status !== 'void').reduce((s, i) => s + invoiceTotals(data.raw, i).paid, 0);
    const current = rs.find((r) => r.status === 'checked_in');
    const next = rs.filter((r) => r.status === 'confirmed').sort((a, b) => a.checkIn.localeCompare(b.checkIn))[0];
    return { rs, stays: stays.length, spend, current, next };
  };
  const g = detail && data.idx.guest[detail];
  const gs = g && stats(g);

  return (
    <>
      <PageHeader eyebrow="F05 · Guest profiles" title="Guest profiles" description="Fictional guest records linked to reservations, stays and invoices." actions={can('guest.manage') && <Button variant="primary" icon={UserPlus} onClick={() => setEdit('new')}>New guest</Button>} />
      <Card>
        <DataTable
          rows={[...data.guests].sort((a, b) => a.lastName.localeCompare(b.lastName))}
          onRowClick={(r) => setDetail(r.id)}
          searchKeys={['firstName', 'lastName', 'email', 'phone', (r) => `${r.firstName} ${r.lastName}`]}
          searchPlaceholder="Search name, email or phone…"
          filters={[
            { key: 'vip', label: 'VIP', options: [{ value: 'yes', label: 'VIP only' }, { value: 'no', label: 'Non-VIP' }], test: (r, v) => (v === 'yes' ? r.vip : !r.vip) },
            { key: 'country', label: 'Country', options: [...new Set(data.guests.map((x) => x.country))].sort().map((c) => ({ value: c, label: c })) },
            { key: 'state', label: 'Stay status', options: [{ value: 'house', label: 'In house' }, { value: 'upcoming', label: 'Has upcoming booking' }], test: (r, v) => { const s = stats(r); return v === 'house' ? !!s.current : !!s.next; } },
          ]}
          empty={<EmptyState icon={Users} title="No guest profiles" message="Create a guest to start booking." />}
          columns={[
            { key: 'name', label: 'Guest', sortable: true, sortValue: (r) => r.lastName, render: (r) => <><div className="cell-main">{r.firstName} {r.lastName} {r.vip && <StatusBadge status="active" label="VIP" />}</div><div className="cell-sub">{r.email}</div></> },
            { key: 'phone', label: 'Phone', render: (r) => <span className="mono">{r.phone}</span> },
            { key: 'country', label: 'Country', sortable: true },
            { key: 'stays', label: 'Stays', align: 'right', render: (r) => stats(r).stays },
            { key: 'status', label: 'Current', render: (r) => { const s = stats(r); return s.current ? <StatusBadge status="checked_in" /> : s.next ? <span className="cell-sub">Next: {fmtDate(s.next.checkIn)}</span> : <span className="subtle">—</span>; } },
            { key: 'a', label: '', align: 'right', stop: true, render: (r) => can('guest.manage') && <Button size="sm" variant="ghost" icon={Pencil} aria-label={`Edit ${r.firstName}`} onClick={() => setEdit(r)} /> },
          ]}
        />
      </Card>

      {g && (
        <Modal open size="lg" title={`${g.firstName} ${g.lastName}`} description={`${g.email} · ${g.phone} · ${g.country}`} onClose={() => setDetail(null)}
          footer={can('guest.manage') && <Button icon={Pencil} onClick={() => setEdit(g)}>Edit profile</Button>}>
          <div className="grid grid-3" style={{ marginBottom: 16 }}>
            <div className="card kpi"><span className="kpi-label">Reservations</span><span className="kpi-value">{gs.rs.length}</span></div>
            <div className="card kpi"><span className="kpi-label">Completed / current stays</span><span className="kpi-value">{gs.stays}</span></div>
            <div className="card kpi"><span className="kpi-label">Paid to date</span><span className="kpi-value" style={{ fontSize: 20 }}>{fmtMoney(gs.spend)}</span></div>
          </div>
          <dl className="dl" style={{ marginBottom: 16 }}>
            <dt>ID ref.</dt><dd>{g.idDocument || '—'}</dd>
            <dt>Notes</dt><dd className="muted">{g.notes || '—'}</dd>
            <dt>Created</dt><dd>{fmtDateTime(g.createdAt)}</dd>
            <dt>Online account</dt><dd>{g.userId ? 'Linked' : 'None'}</dd>
          </dl>
          <strong>Reservation history</strong>
          {gs.rs.length === 0 ? <p className="muted">No reservations yet.</p> : (
            <table className="table" style={{ marginTop: 8 }}>
              <tbody>
                {[...gs.rs].sort((a, b) => b.checkIn.localeCompare(a.checkIn)).map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => setRes(r.id)}>
                    <td className="cell-main">{r.code}</td>
                    <td>{fmtDate(r.checkIn)} → {fmtDate(r.checkOut)} <span className="cell-sub">({nightsOf(r)}n)</span></td>
                    <td>Room {data.idx.room[r.roomId]?.number}</td>
                    <td className="text-right"><StatusBadge status={r.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Modal>
      )}
      {edit && <GuestModal guest={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {res && <ReservationModal reservationId={res} onClose={() => setRes(null)} />}
    </>
  );
}
