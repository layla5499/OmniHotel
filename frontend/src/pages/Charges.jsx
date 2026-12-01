import { useState } from 'react';
import { Plus, Ban, ReceiptText } from 'lucide-react';
import { api } from '../services/api.js';
import { useData } from '../context/DataContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction } from '../hooks/useAction.js';
import { Button, Card, ConfirmDialog, DataTable, EmptyState, Kpi, PageHeader, StatusBadge, Textarea } from '../components/ui.jsx';
import { ChargeModal, ReservationModal } from '../components/domain.jsx';
import { dayOf, fmtDateTime, fmtMoney, todayISO } from '../services/format.js';
import { CHARGE_CATEGORIES } from '../services/rules.js';

export default function Charges() {
  const data = useData();
  const { can, user } = useAuth();
  const act = useAction();
  const [add, setAdd] = useState(false);
  const [voiding, setVoiding] = useState(null);
  const [reason, setReason] = useState('');
  const [res, setRes] = useState(null);
  const today = todayISO();
  const live = data.charges.filter((c) => !c.voided);
  const todayTotal = live.filter((c) => dayOf(c.postedAt) === today) /* API timestamps are UTC → compare in hotel time */.reduce((s, c) => s + c.amount, 0);
  const inHouseOpen = live.filter((c) => data.idx.reservation[c.reservationId]?.status === 'checked_in').reduce((s, c) => s + c.amount, 0);

  return (
    <>
      <PageHeader
        eyebrow="F09 · Service charges"
        title="Service charges"
        description="Extras posted to in-house guests flow straight into their invoice. Voids require a reason and are audited."
        actions={can('charge.post') && <Button variant="primary" icon={Plus} onClick={() => setAdd(true)}>Post charge</Button>}
      />
      <div className="grid grid-3" style={{ marginBottom: 18 }}>
        <Kpi label="Posted today" value={fmtMoney(todayTotal)} icon={ReceiptText} />
        <Kpi label="On open folios" value={fmtMoney(inHouseOpen)} icon={ReceiptText} tone="warning" hint="In-house guests, not yet invoiced" />
        <Kpi label="Charges (all time)" value={live.length} icon={ReceiptText} tone="info" hint={`${data.charges.length - live.length} voided`} />
      </div>
      <Card>
        <DataTable
          rows={[...data.charges].sort((a, b) => b.postedAt.localeCompare(a.postedAt))}
          onRowClick={(c) => setRes(c.reservationId)}
          searchKeys={['description', (c) => data.idx.reservation[c.reservationId]?.code, (c) => data.guestName(data.idx.reservation[c.reservationId]?.guestId), (c) => data.idx.room[data.idx.reservation[c.reservationId]?.roomId]?.number]}
          searchPlaceholder="Search description, guest, room or code…"
          filters={[
            { key: 'category', label: 'Category', options: Object.entries(CHARGE_CATEGORIES).map(([value, label]) => ({ value, label })) },
            { key: 'state', label: 'State', options: [{ value: 'posted', label: 'Posted' }, { value: 'void', label: 'Voided' }, { value: 'open', label: 'On open folio' }], test: (c, v) => (v === 'void' ? c.voided : v === 'posted' ? !c.voided : !c.voided && data.idx.reservation[c.reservationId]?.status === 'checked_in') },
          ]}
          empty={<EmptyState icon={ReceiptText} title="No charges yet" message="Post a charge to an in-house guest." />}
          columns={[
            { key: 'postedAt', label: 'Posted', sortable: true, render: (c) => <>{fmtDateTime(c.postedAt)}<div className="cell-sub">by {data.idx.user[c.postedBy]?.name}</div></> },
            { key: 'guest', label: 'Guest / room', render: (c) => { const r = data.idx.reservation[c.reservationId]; return <><div className="cell-main">{data.guestName(r?.guestId)}</div><div className="cell-sub">{r?.code} · room {data.idx.room[r?.roomId]?.number}</div></>; } },
            { key: 'description', label: 'Item', render: (c) => <><span style={{ textDecoration: c.voided ? 'line-through' : undefined }}>{c.description}</span><div className="cell-sub">{CHARGE_CATEGORIES[c.category]} · {c.quantity} × {fmtMoney(c.unitPrice)}</div></> },
            { key: 'state', label: 'State', render: (c) => (c.voided ? <span title={c.voidReason}><StatusBadge status="void" /></span> : <StatusBadge status={data.idx.reservation[c.reservationId]?.status === 'checked_in' ? 'open' : 'issued'} label={data.idx.reservation[c.reservationId]?.status === 'checked_in' ? 'Open folio' : 'Invoiced'} />) },
            { key: 'amount', label: 'Amount', align: 'right', sortable: true, render: (c) => <span className="mono">{fmtMoney(c.amount)}</span> },
            {
              key: 'a', label: '', align: 'right', stop: true,
              render: (c) => !c.voided && can('charge.post') && (data.idx.reservation[c.reservationId]?.status === 'checked_in' || user.role === 'manager') && (
                <Button size="sm" variant="ghost" icon={Ban} aria-label="Void charge" onClick={() => { setVoiding(c); setReason(''); }} />
              ),
            },
          ]}
        />
      </Card>
      {add && <ChargeModal onClose={() => setAdd(false)} />}
      {res && <ReservationModal reservationId={res} onClose={() => setRes(null)} />}
      <ConfirmDialog
        open={!!voiding}
        danger
        title="Void this charge?"
        message={voiding ? `${voiding.description} — ${fmtMoney(voiding.amount)}. The invoice total will be reduced.` : ''}
        confirmLabel="Void charge"
        loading={act.pending}
        onClose={() => setVoiding(null)}
        onConfirm={async () => { const r = await act.run(() => api.voidCharge(voiding.id, { reason }), { success: 'Charge voided' }); if (r.ok) setVoiding(null); }}
      >
        <Textarea label="Reason" required value={reason} error={act.errors.reason} onChange={(e) => setReason(e.target.value)} />
      </ConfirmDialog>
    </>
  );
}
