import { useState } from 'react';
import { Plus, Pencil, Tags } from 'lucide-react';
import { api } from '../services/api.js';
import { useData } from '../context/DataContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction } from '../hooks/useAction.js';
import { Button, Card, Checkbox, DataTable, EmptyState, FormAlert, Input, Modal, PageHeader, Select, StatusBadge, Tabs, Textarea, Badge } from '../components/ui.jsx';
import { centsToInput, fmtMoney, toCents } from '../services/format.js';
import { roomStatus } from '../services/rules.js';

export default function RoomTypes() {
  const data = useData();
  const { can } = useAuth();
  const manage = can('roomtype.manage');
  const [tab, setTab] = useState('types');
  const [editType, setEditType] = useState(null);
  const [editPlan, setEditPlan] = useState(null);

  return (
    <>
      <PageHeader
        eyebrow="F01 · Room types and rate plans"
        title="Room types & rates"
        description="Define sellable room categories and their rate plans. Rate changes apply to new bookings; existing reservations keep the rate they were booked at."
        actions={manage && (tab === 'types' ? <Button variant="primary" icon={Plus} onClick={() => setEditType('new')}>New room type</Button> : <Button variant="primary" icon={Plus} onClick={() => setEditPlan('new')}>New rate plan</Button>)}
      />
      <div style={{ marginBottom: 14 }}>
        <Tabs value={tab} onChange={setTab} tabs={[{ value: 'types', label: 'Room types', count: data.roomTypes.length }, { value: 'plans', label: 'Rate plans', count: data.ratePlans.length }]} />
      </div>
      {tab === 'types' ? (
        <Card>
          <DataTable
            rows={data.roomTypes}
            searchKeys={['name', 'code', 'description']}
            searchPlaceholder="Search room types…"
            filters={[{ key: 'active', label: 'Status', options: [{ value: 'true', label: 'Active' }, { value: 'false', label: 'Inactive' }] }]}
            empty={<EmptyState icon={Tags} title="No room types" message="Create your first room type." />}
            columns={[
              { key: 'name', label: 'Room type', sortable: true, render: (t) => <><div className="cell-main">{t.name} <Badge plain>{t.code}</Badge></div><div className="cell-sub">{t.description}</div></> },
              { key: 'capacity', label: 'Sleeps', sortable: true, render: (t) => <>{t.capacity}<div className="cell-sub">{t.beds}</div></> },
              { key: 'rooms', label: 'Rooms', render: (t) => { const rs = data.rooms.filter((r) => r.roomTypeId === t.id); const free = rs.filter((r) => roomStatus(data.raw, r) === 'available').length; return <>{rs.length}<div className="cell-sub">{free} ready now</div></>; } },
              { key: 'plans', label: 'Rate plans', render: (t) => data.ratePlans.filter((p) => p.roomTypeId === t.id && p.active).length },
              { key: 'baseRate', label: 'Base rate', align: 'right', sortable: true, render: (t) => <span className="mono">{fmtMoney(t.baseRate)}</span> },
              { key: 'active', label: 'Status', render: (t) => <StatusBadge status={t.active ? 'active' : 'inactive'} /> },
              { key: 'a', label: '', align: 'right', render: (t) => manage && <Button size="sm" variant="ghost" icon={Pencil} aria-label={`Edit ${t.name}`} onClick={() => setEditType(t)} /> },
            ]}
          />
        </Card>
      ) : (
        <Card>
          <DataTable
            rows={data.ratePlans}
            searchKeys={['name', 'code', (p) => data.idx.roomType[p.roomTypeId]?.name]}
            searchPlaceholder="Search rate plans…"
            filters={[
              { key: 'roomTypeId', label: 'Room type', options: data.roomTypes.map((t) => ({ value: t.id, label: t.name })) },
              { key: 'cancellationPolicyId', label: 'Policy', options: data.cancellationPolicies.map((c) => ({ value: c.id, label: c.name })) },
              { key: 'active', label: 'Status', options: [{ value: 'true', label: 'Active' }, { value: 'false', label: 'Inactive' }] },
            ]}
            empty={<EmptyState icon={Tags} title="No rate plans" />}
            columns={[
              { key: 'name', label: 'Rate plan', sortable: true, render: (p) => <><div className="cell-main">{p.name} <Badge plain>{p.code}</Badge></div><div className="cell-sub">{data.idx.roomType[p.roomTypeId]?.name}{p.includesBreakfast ? ' · breakfast included' : ''}</div></> },
              { key: 'minNights', label: 'Min. nights', sortable: true },
              { key: 'policy', label: 'Cancellation', render: (p) => data.idx.policy[p.cancellationPolicyId]?.name },
              { key: 'bookings', label: 'Active bookings', render: (p) => data.reservations.filter((r) => r.ratePlanId === p.id && ['pending', 'confirmed', 'checked_in'].includes(r.status)).length },
              { key: 'nightlyRate', label: 'Nightly', align: 'right', sortable: true, render: (p) => <span className="mono">{fmtMoney(p.nightlyRate)}</span> },
              { key: 'active', label: 'Status', render: (p) => <StatusBadge status={p.active ? 'active' : 'inactive'} /> },
              { key: 'a', label: '', align: 'right', render: (p) => manage && <Button size="sm" variant="ghost" icon={Pencil} aria-label={`Edit ${p.name}`} onClick={() => setEditPlan(p)} /> },
            ]}
          />
        </Card>
      )}
      {editType && <TypeForm type={editType === 'new' ? null : editType} onClose={() => setEditType(null)} />}
      {editPlan && <PlanForm plan={editPlan === 'new' ? null : editPlan} onClose={() => setEditPlan(null)} />}
    </>
  );
}

function TypeForm({ type, onClose }) {
  const act = useAction();
  const [f, setF] = useState(() => (type ? { ...type, baseRate: centsToInput(type.baseRate), sizeSqm: type.sizeSqm ?? '' } : { code: '', name: '', capacity: 2, beds: '', sizeSqm: '', baseRate: '', description: '', active: true }));
  const submit = async () => {
    const cents = toCents(f.baseRate);
    const r = await act.run(() => api.saveRoomType({ ...f, capacity: Number(f.capacity), sizeSqm: f.sizeSqm === '' ? '' : Number(f.sizeSqm), baseRate: Number.isFinite(cents) ? cents : NaN }, type?.id || null), { success: type ? 'Room type updated' : 'Room type created' });
    if (r.ok) onClose();
  };
  return (
    <Modal open title={type ? `Edit ${type.name}` : 'New room type'} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" loading={act.pending} onClick={submit}>Save</Button></>}>
      <div className="form-grid">
        <FormAlert>{act.formError && !Object.keys(act.errors).length ? act.formError : ''}</FormAlert>
        <Input label="Code" required value={f.code} maxLength={6} error={act.errors.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} hint="Unique per hotel, e.g. DLX" />
        <Input label="Name" required value={f.name} error={act.errors.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Input label="Capacity (guests)" type="number" min={1} max={10} required value={f.capacity} error={act.errors.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} />
        <Input label="Beds" value={f.beds} onChange={(e) => setF({ ...f, beds: e.target.value })} placeholder="1 King" />
        <Input label="Size (m²)" type="number" value={f.sizeSqm} error={act.errors.sizeSqm} onChange={(e) => setF({ ...f, sizeSqm: e.target.value })} />
        <Input label="Base rate (KES / night)" inputMode="decimal" required value={f.baseRate} error={act.errors.baseRate} onChange={(e) => setF({ ...f, baseRate: e.target.value })} />
        <Textarea className="span-2" label="Description" value={f.description} maxLength={400} onChange={(e) => setF({ ...f, description: e.target.value })} />
        <Checkbox label="Active (bookable)" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
      </div>
    </Modal>
  );
}

function PlanForm({ plan, onClose }) {
  const data = useData();
  const act = useAction();
  const [f, setF] = useState(() => (plan ? { ...plan, nightlyRate: centsToInput(plan.nightlyRate) } : { roomTypeId: '', code: '', name: '', nightlyRate: '', minNights: 1, includesBreakfast: false, cancellationPolicyId: '', active: true }));
  const submit = async () => {
    const cents = toCents(f.nightlyRate);
    const r = await act.run(() => api.saveRatePlan({ ...f, minNights: Number(f.minNights), nightlyRate: Number.isFinite(cents) ? cents : NaN }, plan?.id || null), { success: plan ? 'Rate plan updated' : 'Rate plan created', successMsg: 'New quotes use this rate immediately.' });
    if (r.ok) onClose();
  };
  return (
    <Modal open title={plan ? `Edit ${plan.name}` : 'New rate plan'} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" loading={act.pending} onClick={submit}>Save</Button></>}>
      <div className="form-grid">
        <FormAlert>{act.formError && !Object.keys(act.errors).length ? act.formError : ''}</FormAlert>
        <Select className="span-2" label="Room type" required value={f.roomTypeId} placeholder="Select room type" error={act.errors.roomTypeId} options={data.roomTypes.map((t) => ({ value: t.id, label: t.name }))} onChange={(e) => setF({ ...f, roomTypeId: e.target.value })} />
        <Input label="Code" required value={f.code} maxLength={6} error={act.errors.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} hint="Unique per room type, e.g. BAR" />
        <Input label="Name" required value={f.name} error={act.errors.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Input label="Nightly rate (KES)" inputMode="decimal" required value={f.nightlyRate} error={act.errors.nightlyRate} onChange={(e) => setF({ ...f, nightlyRate: e.target.value })} />
        <Input label="Minimum nights" type="number" min={1} max={30} required value={f.minNights} error={act.errors.minNights} onChange={(e) => setF({ ...f, minNights: e.target.value })} />
        <Select className="span-2" label="Cancellation policy" required value={f.cancellationPolicyId} placeholder="Select policy" error={act.errors.cancellationPolicyId} options={data.cancellationPolicies.map((c) => ({ value: c.id, label: `${c.name} — ${c.description}` }))} onChange={(e) => setF({ ...f, cancellationPolicyId: e.target.value })} />
        <Checkbox label="Breakfast included" checked={f.includesBreakfast} onChange={(e) => setF({ ...f, includesBreakfast: e.target.checked })} />
        <Checkbox label="Active (shown in quotes)" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
      </div>
    </Modal>
  );
}
