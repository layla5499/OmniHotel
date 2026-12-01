import { useState } from 'react';
import { Plus, Pencil, RotateCcw, ShieldCheck, History } from 'lucide-react';
import { api } from '../services/api.js';
import { useData } from '../context/DataContext.jsx';
import { useAction } from '../hooks/useAction.js';
import { useToast } from '../context/ToastContext.jsx';
import { Button, Card, ConfirmDialog, DataTable, EmptyState, FormAlert, Input, Modal, PageHeader, Select, Tabs, Textarea } from '../components/ui.jsx';
import { fmtDateTime } from '../services/format.js';

export default function SettingsPage() {
  const data = useData();
  const [tab, setTab] = useState('hotel');
  return (
    <>
      <PageHeader title="Settings" description="Hotel profile, tax, cancellation rules and the audit trail." />
      <div style={{ marginBottom: 14 }}>
        <Tabs value={tab} onChange={setTab} tabs={[{ value: 'hotel', label: 'Hotel' }, { value: 'policies', label: 'Cancellation policies', count: data.cancellationPolicies.length }, { value: 'audit', label: 'Audit log', count: data.auditLog.length }, { value: 'demo', label: 'Demo data' }]} />
      </div>
      {tab === 'hotel' && <HotelForm />}
      {tab === 'policies' && <Policies />}
      {tab === 'audit' && <Audit />}
      {tab === 'demo' && <DemoReset />}
    </>
  );
}

function HotelForm() {
  const data = useData();
  const act = useAction();
  const [f, setF] = useState(() => ({ ...data.hotel }));
  return (
    <Card title="Hotel profile" subtitle={`Tenant code ${data.hotel.code} · currency ${data.hotel.currency}`}>
      <form className="card-body" noValidate onSubmit={(e) => { e.preventDefault(); act.run(() => api.saveHotel(f), { success: 'Hotel settings saved', successMsg: 'Open invoice totals recalculated.' }); }}>
        <div className="form-grid">
          <Input label="Hotel name" required value={f.name} error={act.errors.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Input label="Address" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
          <Input label="Email" required value={f.email} error={act.errors.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          <Input label="Phone" required value={f.phone} error={act.errors.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          <Input label="VAT rate (%)" type="number" min={0} max={30} value={f.taxRate} error={act.errors.taxRate} onChange={(e) => setF({ ...f, taxRate: e.target.value })} hint="Applied to room and service lines" />
          <div className="form-grid" style={{ gap: 12 }}>
            <Input label="Check-in time" type="time" value={f.checkInTime} error={act.errors.checkInTime} onChange={(e) => setF({ ...f, checkInTime: e.target.value })} />
            <Input label="Check-out time" type="time" value={f.checkOutTime} error={act.errors.checkOutTime} onChange={(e) => setF({ ...f, checkOutTime: e.target.value })} />
          </div>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
          <Button type="submit" variant="primary" loading={act.pending}>Save settings</Button>
        </div>
      </form>
    </Card>
  );
}

function Policies() {
  const data = useData();
  const [edit, setEdit] = useState(null);
  const describeFee = (p) => (p.feeType === 'none' ? 'No fee' : p.feeType === 'percent' ? `${p.feeValue}% of room total` : `${p.feeValue} night(s)`);
  return (
    <Card title="Cancellation policies" subtitle="F11 · Attached to rate plans. A cancellation inside the window is charged the fee; outside it is free and the room is released." actions={<Button variant="primary" size="sm" icon={Plus} onClick={() => setEdit('new')}>New policy</Button>}>
      <DataTable
        rows={data.cancellationPolicies}
        searchKeys={['name', 'description']}
        empty={<EmptyState icon={ShieldCheck} title="No policies" />}
        columns={[
          { key: 'name', label: 'Policy', render: (p) => <><div className="cell-main">{p.name}</div><div className="cell-sub">{p.description}</div></> },
          { key: 'freeCancelHours', label: 'Free until', render: (p) => (p.freeCancelHours ? `${p.freeCancelHours}h before arrival` : 'Never') },
          { key: 'fee', label: 'Fee inside window', render: describeFee },
          { key: 'plans', label: 'Rate plans', render: (p) => data.ratePlans.filter((r) => r.cancellationPolicyId === p.id).length },
          { key: 'a', label: '', align: 'right', render: (p) => <Button size="sm" variant="ghost" icon={Pencil} aria-label={`Edit ${p.name}`} onClick={() => setEdit(p)} /> },
        ]}
      />
      {edit && <PolicyForm p={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Card>
  );
}

function PolicyForm({ p, onClose }) {
  const act = useAction();
  const [f, setF] = useState(() => (p ? { ...p } : { name: '', freeCancelHours: 48, feeType: 'nights', feeValue: 1, description: '' }));
  const submit = async () => {
    const r = await act.run(() => api.savePolicy({ ...f, freeCancelHours: Number(f.freeCancelHours), feeValue: Number(f.feeValue) }, p?.id || null), { success: p ? 'Policy updated' : 'Policy created', successMsg: 'Applies to future cancellations on linked rate plans.' });
    if (r.ok) onClose();
  };
  return (
    <Modal open title={p ? `Edit ${p.name}` : 'New cancellation policy'} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" loading={act.pending} onClick={submit}>Save</Button></>}>
      <div className="form-grid">
        <FormAlert>{act.formError && !Object.keys(act.errors).length ? act.formError : ''}</FormAlert>
        <Input className="span-2" label="Name" required value={f.name} error={act.errors.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Input label="Free cancellation until (hours before arrival)" type="number" min={0} max={720} value={f.freeCancelHours} error={act.errors.freeCancelHours} onChange={(e) => setF({ ...f, freeCancelHours: e.target.value })} hint="0 = never free" />
        <Select label="Fee type" value={f.feeType} error={act.errors.feeType} options={[{ value: 'nights', label: 'Number of nights' }, { value: 'percent', label: '% of room total' }, { value: 'none', label: 'No fee' }]} onChange={(e) => setF({ ...f, feeType: e.target.value })} />
        {f.feeType !== 'none' && <Input label={f.feeType === 'percent' ? 'Fee %' : 'Nights charged'} type="number" min={1} max={f.feeType === 'percent' ? 100 : 30} value={f.feeValue} error={act.errors.feeValue} onChange={(e) => setF({ ...f, feeValue: e.target.value })} />}
        <Textarea className="span-2" label="Guest-facing description" value={f.description} maxLength={300} onChange={(e) => setF({ ...f, description: e.target.value })} />
      </div>
    </Modal>
  );
}

function Audit() {
  const data = useData();
  return (
    <Card title="Audit log" subtitle="Every create, update and state transition is recorded with user and timestamp.">
      <DataTable
        rows={data.auditLog}
        pageSize={15}
        searchKeys={['detail', 'action', (a) => data.idx.user[a.userId]?.name]}
        searchPlaceholder="Search audit trail…"
        filters={[{ key: 'entity', label: 'Entity', options: [...new Set(data.auditLog.map((a) => a.entity))].sort().map((e) => ({ value: e, label: e })) }]}
        empty={<EmptyState icon={History} title="No audit records yet" />}
        columns={[
          { key: 'at', label: 'When', render: (a) => <span className="nowrap">{fmtDateTime(a.at)}</span> },
          { key: 'user', label: 'User', render: (a) => data.idx.user[a.userId]?.name || '—' },
          { key: 'action', label: 'Action', render: (a) => <span className="mono subtle">{a.action}</span> },
          { key: 'detail', label: 'Detail' },
        ]}
      />
    </Card>
  );
}

function DemoReset() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  return (
    <Card title="Demo data" subtitle="Frontend preview only. Removed once the Django API is connected.">
      <div className="card-body stack" style={{ gap: 12 }}>
        <p className="muted">The preview keeps its fictional data in this browser’s local storage so changes survive a refresh. Resetting restores the original seed (dates are regenerated relative to today).</p>
        <div><Button variant="danger" icon={RotateCcw} onClick={() => setOpen(true)}>Reset demo data</Button></div>
      </div>
      <ConfirmDialog open={open} danger title="Reset all demo data?" message="All reservations, charges, payments and settings changed in this browser will be replaced by the original seed." confirmLabel="Reset data" loading={pending}
        onClose={() => setOpen(false)}
        onConfirm={async () => { setPending(true); await api.resetDemoData(); setPending(false); setOpen(false); toast.success('Demo data reset'); }} />
    </Card>
  );
}
