import { useEffect, useState } from 'react';
import { Percent, Wallet, BedDouble, TrendingUp, Ban, Coins, Download } from 'lucide-react';
import { api } from '../services/api.js';
import { useData } from '../context/DataContext.jsx';
import { useAction } from '../hooks/useAction.js';
import { BarChart, BarList, Button, Card, EmptyState, FormAlert, Input, Kpi, PageHeader, Skeleton, StatusBadge, Tabs } from '../components/ui.jsx';
import { addDays, fmtMoney, fmtMoneyShort, fmtPct, fmtShort, todayISO } from '../services/format.js';

const PRESETS = [
  { value: '7', label: '7 days', range: (t) => [addDays(t, -6), t] },
  { value: '30', label: '30 days', range: (t) => [addDays(t, -29), t] },
  { value: 'next14', label: 'Next 14 days', range: (t) => [t, addDays(t, 13)] },
  { value: 'mtd', label: 'Month to date', range: (t) => [`${t.slice(0, 8)}01`, t] },
];

export default function Reports() {
  const data = useData();
  const act = useAction();
  const today = todayISO();
  const [preset, setPreset] = useState('30');
  const [range, setRange] = useState(() => PRESETS[1].range(today));
  const [draft, setDraft] = useState(() => PRESETS[1].range(today));
  const [rep, setRep] = useState(null);

  // Re-run when the range changes or any stored record changes (live refresh after transactions).
  useEffect(() => {
    let live = true;
    api.report({ from: range[0], to: range[1] }).then((r) => live && setRep(r)).catch(() => {});
    return () => {
      live = false;
    };
  }, [range, data.raw]);

  const apply = async (e) => {
    e.preventDefault();
    const r = await act.run(() => api.report({ from: draft[0], to: draft[1] }), { errorTitle: 'Invalid date range' });
    if (r.ok) {
      setPreset('');
      setRange(draft);
    }
  };
  const choose = (v) => {
    const p = PRESETS.find((x) => x.value === v);
    const rg = p.range(today);
    setPreset(v);
    setDraft(rg);
    setRange(rg);
  };
  const exportCsv = () => {
    const head = 'date,rooms_sold,rooms_available,occupancy_pct,room_revenue,extras_revenue,cancellation_fees,collected';
    const lines = rep.series.map((d) => [d.day, d.sold, d.available, d.occupancy.toFixed(1), (d.roomRevenue / 100).toFixed(2), (d.extras / 100).toFixed(2), (d.fees / 100).toFixed(2), (d.collected / 100).toFixed(2)].join(','));
    const blob = new Blob([[head, ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `omnihotel-report-${range[0]}-to-${range[1]}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const k = rep?.kpis;
  return (
    <>
      <PageHeader
        eyebrow="F12 · Occupancy and revenue dashboards"
        title="Occupancy & revenue"
        description="All figures are calculated from stored reservations, charges, cancellation fees and payments — nothing is hard-coded. Revenue is simulated and excludes VAT."
        actions={rep && <Button icon={Download} onClick={exportCsv}>Export CSV</Button>}
      />
      <Card>
        <form className="toolbar" onSubmit={apply} noValidate style={{ alignItems: 'flex-end' }}>
          <Tabs label="Presets" value={preset} onChange={choose} tabs={PRESETS} />
          <div className="row" style={{ marginLeft: 'auto', alignItems: 'flex-start' }}>
            <Input label="From" type="date" value={draft[0]} error={act.errors.from} onChange={(e) => setDraft([e.target.value, draft[1]])} />
            <Input label="To" type="date" value={draft[1]} error={act.errors.to} onChange={(e) => setDraft([draft[0], e.target.value])} />
            <div className="field"><label>&nbsp;</label><Button type="submit" variant="primary" loading={act.pending}>Apply</Button></div>
          </div>
        </form>
        {act.formError && !Object.keys(act.errors).length && <div style={{ padding: '0 20px 14px' }}><FormAlert>{act.formError}</FormAlert></div>}
      </Card>

      {!rep ? (
        <div className="grid grid-4" style={{ marginTop: 18 }}>{[1, 2, 3, 4].map((i) => <Skeleton key={i} h={110} />)}</div>
      ) : (
        <div className="stack" style={{ marginTop: 18 }}>
          <div className="grid grid-4">
            <Kpi label="Occupancy" icon={Percent} value={fmtPct(k.occupancy)} hint={`${k.soldNights} of ${k.availNights} room-nights sold`} />
            <Kpi label="Total revenue" icon={Wallet} value={fmtMoneyShort(k.totalRevenue)} hint={`Rooms ${fmtMoneyShort(k.roomRevenue)} · extras ${fmtMoneyShort(k.extrasRevenue)}`} tone="success" />
            <Kpi label="ADR" icon={BedDouble} value={fmtMoneyShort(k.adr)} hint="Average daily rate (room revenue ÷ nights sold)" tone="info" />
            <Kpi label="RevPAR" icon={TrendingUp} value={fmtMoneyShort(k.revpar)} hint="Room revenue ÷ available room-nights" tone="violet" />
          </div>
          <div className="grid grid-4">
            <Kpi label="Collected" icon={Coins} value={fmtMoneyShort(k.collected)} hint="Simulated payments in period" tone="success" />
            <Kpi label="Outstanding (all)" icon={Wallet} value={fmtMoneyShort(k.outstanding)} hint="Open invoice balances" tone="warning" />
            <Kpi label="New bookings" icon={BedDouble} value={k.bookings} hint="Created in period" />
            <Kpi label="Cancellations" icon={Ban} value={k.cancellations} hint={`Fees ${fmtMoney(k.feeRevenue)}`} tone="danger" />
          </div>
          <div className="grid grid-main">
            <Card title="Daily occupancy" subtitle={`${rep.rooms} active rooms; maintenance-blocked nights excluded from capacity`}>
              <div className="card-body"><BarChart data={rep.series.map((d) => ({ ...d, label: fmtShort(d.day) }))} valueKey="occupancy" labelKey="label" max={100} format={(v) => `${Math.round(v)}%`} /></div>
            </Card>
            <Card title="Occupancy by room type">
              <div className="card-body"><BarList items={rep.byRoomType.map((t) => ({ key: t.key, label: t.label, value: Math.round(t.occupancy * 10) / 10 }))} format={(v) => `${v}%`} /></div>
            </Card>
          </div>
          <div className="grid grid-main">
            <Card title="Daily revenue" subtitle="Room revenue (blue) + service charges (violet)">
              <div className="card-body">
                <BarChart data={rep.series.map((d) => ({ ...d, label: fmtShort(d.day) }))} valueKey="roomRevenue" secondaryKey="extras" labelKey="label" format={(v, axis) => (axis ? fmtMoneyShort(v).replace('KES ', '') : fmtMoney(v))} />
                <div className="legend" style={{ marginTop: 8 }}><span><i style={{ background: 'var(--brand-accent)' }} />Rooms</span><span><i style={{ background: 'var(--violet)' }} />Service charges</span></div>
              </div>
            </Card>
            <Card title="Service revenue by category">
              <div className="card-body"><BarList items={rep.byCategory.map((c) => ({ key: c.key, label: c.label, value: c.amount, color: 'var(--violet)' }))} format={(v) => fmtMoneyShort(v)} /></div>
            </Card>
          </div>
          <div className="grid grid-2">
            <Card title="Revenue by room type">
              {rep.byRoomType.length === 0 ? <EmptyState title="No data" /> : (
                <table className="table">
                  <thead><tr><th>Room type</th><th className="text-right">Nights</th><th className="text-right">Occupancy</th><th className="text-right">Revenue</th></tr></thead>
                  <tbody>{rep.byRoomType.map((t) => <tr key={t.key}><td>{t.label}</td><td className="text-right mono">{t.nights}</td><td className="text-right mono">{fmtPct(t.occupancy)}</td><td className="text-right mono">{fmtMoney(t.revenue)}</td></tr>)}</tbody>
                </table>
              )}
            </Card>
            <Card title="Reservations in period by status">
              {Object.keys(rep.statusCounts).length === 0 ? <EmptyState title="No reservations in this range" /> : (
                <table className="table">
                  <tbody>{Object.entries(rep.statusCounts).sort((a, b) => b[1] - a[1]).map(([s, n]) => <tr key={s}><td><StatusBadge status={s} /></td><td className="text-right mono">{n}</td></tr>)}</tbody>
                </table>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
