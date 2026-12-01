import { useMemo, useState } from 'react';
import { Receipt, Wallet, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useData } from '../context/DataContext.jsx';
import { Button, Card, DataTable, EmptyState, Kpi, PageHeader, StatusBadge, Tabs } from '../components/ui.jsx';
import { InvoiceModal } from '../components/domain.jsx';
import { fmtDateTime, fmtMoney } from '../services/format.js';
import { PAYMENT_METHODS, invoiceTotals } from '../services/rules.js';

export default function Billing() {
  const data = useData();
  const [tab, setTab] = useState('invoices');
  const [open, setOpen] = useState(null);
  const rows = useMemo(
    () => data.invoices.map((i) => ({ ...i, t: invoiceTotals(data.raw, i), res: data.idx.reservation[i.reservationId] })).sort((a, b) => b.number.localeCompare(a.number)),
    [data],
  );
  const live = rows.filter((r) => r.status !== 'void');
  const outstanding = live.reduce((s, r) => s + Math.max(0, r.t.balance), 0);
  const collected = data.payments.filter((p) => p.status === 'succeeded').reduce((s, p) => s + p.amount, 0);

  return (
    <>
      <PageHeader eyebrow="F10 · Invoices and payments" title="Billing & invoices" description="Itemized invoices combine room nights, service charges, cancellation fees and VAT. Payments are simulated — no real card or mobile-money data is processed or stored." />
      <div className="grid grid-4" style={{ marginBottom: 18 }}>
        <Kpi label="Outstanding" value={fmtMoney(outstanding)} icon={AlertCircle} tone="warning" hint={`${live.filter((r) => r.t.balance > 0).length} invoices with balance`} />
        <Kpi label="Collected (all time)" value={fmtMoney(collected)} icon={Wallet} tone="success" />
        <Kpi label="Open folios" value={rows.filter((r) => r.status === 'open').length} icon={Receipt} hint="Guests currently in house" />
        <Kpi label="Paid invoices" value={rows.filter((r) => r.status === 'paid').length} icon={CheckCircle2} tone="info" />
      </div>
      <div style={{ marginBottom: 14 }}>
        <Tabs value={tab} onChange={setTab} tabs={[{ value: 'invoices', label: 'Invoices', count: rows.length }, { value: 'payments', label: 'Payments', count: data.payments.length }]} />
      </div>
      <Card>
        {tab === 'invoices' ? (
          <DataTable
            rows={rows}
            onRowClick={(r) => setOpen(r.id)}
            searchKeys={['number', (r) => r.res?.code, (r) => data.guestName(r.res?.guestId)]}
            searchPlaceholder="Invoice, reservation or guest…"
            filters={[
              { key: 'status', label: 'Status', options: ['open', 'issued', 'partially_paid', 'paid', 'void'].map((s) => ({ value: s, label: s.replace('_', ' ') })) },
              { key: 'bal', label: 'Balance', options: [{ value: 'due', label: 'Balance due' }, { value: 'settled', label: 'Settled' }], test: (r, v) => (v === 'due' ? r.t.balance > 0 && r.status !== 'void' : r.t.balance <= 0) },
            ]}
            empty={<EmptyState icon={Receipt} title="No invoices" message="Invoices open automatically at check-in." />}
            columns={[
              { key: 'number', label: 'Invoice', sortable: true, render: (r) => <><div className="cell-main">{r.number}</div><div className="cell-sub">{r.issuedAt ? `Issued ${fmtDateTime(r.issuedAt)}` : 'Open folio'}</div></> },
              { key: 'guest', label: 'Guest', render: (r) => <>{data.guestName(r.res?.guestId)}<div className="cell-sub">{r.res?.code} · room {data.idx.room[r.res?.roomId]?.number}</div></> },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              { key: 'total', label: 'Total', align: 'right', sortable: true, sortValue: (r) => r.t.total, render: (r) => <span className="mono">{fmtMoney(r.t.total)}</span> },
              { key: 'paid', label: 'Paid', align: 'right', render: (r) => <span className="mono">{fmtMoney(r.t.paid)}</span> },
              { key: 'balance', label: 'Balance', align: 'right', sortable: true, sortValue: (r) => r.t.balance, render: (r) => <strong className="mono" style={{ color: r.t.balance > 0 && r.status !== 'void' ? '#ffc35c' : undefined }}>{fmtMoney(r.t.balance)}</strong> },
              { key: 'a', label: '', align: 'right', render: (r) => <Button size="sm" variant="outline">{r.t.balance > 0 && r.status !== 'void' ? 'Take payment' : 'View'}</Button> },
            ]}
          />
        ) : (
          <DataTable
            rows={[...data.payments].sort((a, b) => b.createdAt.localeCompare(a.createdAt))}
            onRowClick={(p) => setOpen(p.invoiceId)}
            searchKeys={['reference', (p) => data.invoices.find((i) => i.id === p.invoiceId)?.number]}
            searchPlaceholder="Reference or invoice…"
            filters={[{ key: 'method', label: 'Method', options: Object.entries(PAYMENT_METHODS).map(([value, label]) => ({ value, label })) }]}
            empty={<EmptyState icon={Wallet} title="No payments" />}
            columns={[
              { key: 'createdAt', label: 'Date', sortable: true, render: (p) => fmtDateTime(p.createdAt) },
              { key: 'inv', label: 'Invoice', render: (p) => { const i = data.invoices.find((x) => x.id === p.invoiceId); return <>{i?.number}<div className="cell-sub">{data.guestName(data.idx.reservation[i?.reservationId]?.guestId)}</div></>; } },
              { key: 'method', label: 'Method', render: (p) => PAYMENT_METHODS[p.method] },
              { key: 'reference', label: 'Reference', render: (p) => <span className="mono muted">{p.reference}</span> },
              { key: 'status', label: 'Status', render: (p) => <StatusBadge status={p.status} /> },
              { key: 'amount', label: 'Amount', align: 'right', sortable: true, render: (p) => <span className="mono">{fmtMoney(p.amount)}</span> },
            ]}
          />
        )}
      </Card>
      {open && <InvoiceModal invoiceId={open} onClose={() => setOpen(null)} />}
    </>
  );
}
