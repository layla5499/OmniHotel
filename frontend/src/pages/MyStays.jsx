import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Luggage, Receipt, Hotel } from 'lucide-react';
import { useData } from '../context/DataContext.jsx';
import { Button, Card, DataTable, EmptyState, PageHeader, StatusBadge, Tabs } from '../components/ui.jsx';
import { InvoiceModal, ReservationModal } from '../components/domain.jsx';
import { fmtDate, fmtMoney, todayISO } from '../services/format.js';
import { invoiceTotals, nightsOf } from '../services/rules.js';

export default function MyStays() {
  const data = useData();
  const [tab, setTab] = useState('upcoming');
  const [open, setOpen] = useState(null);
  const [inv, setInv] = useState(null);
  const today = todayISO();
  const upcoming = data.reservations.filter((r) => ['pending', 'confirmed', 'checked_in'].includes(r.status)).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  const past = data.reservations.filter((r) => !['pending', 'confirmed', 'checked_in'].includes(r.status)).sort((a, b) => b.checkIn.localeCompare(a.checkIn));
  const rows = tab === 'upcoming' ? upcoming : tab === 'past' ? past : [];

  return (
    <>
      <PageHeader title="My reservations" description="View your bookings, cancel within the policy terms and settle invoices (simulated payment)." actions={<Link to="/book" className="btn btn-primary"><Hotel size={16} /> Book a stay</Link>} />
      <div style={{ marginBottom: 16 }}>
        <Tabs value={tab} onChange={setTab} tabs={[{ value: 'upcoming', label: 'Upcoming & current', count: upcoming.length }, { value: 'past', label: 'Past & cancelled', count: past.length }, { value: 'invoices', label: 'Invoices', count: data.invoices.length }]} />
      </div>
      {tab !== 'invoices' ? (
        <Card>
          <DataTable
            rows={rows}
            onRowClick={(r) => setOpen(r.id)}
            empty={<EmptyState icon={Luggage} title={tab === 'upcoming' ? 'No upcoming stays' : 'No past stays'} message="Bookings you make appear here." action={<Link to="/book" className="btn btn-outline">Find a room</Link>} />}
            columns={[
              { key: 'code', label: 'Reservation', render: (r) => <span className="cell-main">{r.code}</span> },
              { key: 'room', label: 'Room', render: (r) => <>{data.idx.roomType[r.roomTypeId]?.name}<div className="cell-sub">Room {data.idx.room[r.roomId]?.number}</div></> },
              { key: 'dates', label: 'Dates', render: (r) => <>{fmtDate(r.checkIn)} → {fmtDate(r.checkOut)}<div className="cell-sub">{nightsOf(r)} nights{r.status === 'confirmed' && r.checkIn === today ? ' · arriving today' : ''}</div></> },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              { key: 'total', label: 'Room total', align: 'right', render: (r) => <span className="mono">{fmtMoney(r.nightlyRate * nightsOf(r))}</span> },
            ]}
          />
        </Card>
      ) : (
        <Card>
          <DataTable
            rows={data.invoices}
            onRowClick={(i) => setInv(i.id)}
            empty={<EmptyState icon={Receipt} title="No invoices yet" message="An invoice opens when you check in, or if a cancellation fee applies." />}
            columns={[
              { key: 'number', label: 'Invoice', render: (i) => <span className="cell-main">{i.number}</span> },
              { key: 'res', label: 'Reservation', render: (i) => data.idx.reservation[i.reservationId]?.code },
              { key: 'status', label: 'Status', render: (i) => <StatusBadge status={i.status} /> },
              { key: 'total', label: 'Total', align: 'right', render: (i) => <span className="mono">{fmtMoney(invoiceTotals(data.raw, i).total)}</span> },
              { key: 'bal', label: 'Balance', align: 'right', render: (i) => <span className="mono">{fmtMoney(invoiceTotals(data.raw, i).balance)}</span> },
              { key: 'a', label: '', align: 'right', render: (i) => <Button size="sm" variant="outline">{invoiceTotals(data.raw, i).balance > 0 && i.status !== 'void' ? 'View & pay' : 'View'}</Button> },
            ]}
          />
        </Card>
      )}
      {open && <ReservationModal reservationId={open} onClose={() => setOpen(null)} />}
      {inv && <InvoiceModal invoiceId={inv} onClose={() => setInv(null)} />}
    </>
  );
}
