import { useState } from 'react';
import { Plus, Pencil, Wrench, CheckCheck, XCircle } from 'lucide-react';
import { api } from '../services/api.js';
import { useData } from '../context/DataContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction } from '../hooks/useAction.js';
import { Button, Card, ConfirmDialog, DataTable, EmptyState, FormAlert, Input, Kpi, Modal, PageHeader, Select, StatusBadge, Textarea } from '../components/ui.jsx';
import { addDays, diffDays, fmtDate, fmtDateTime, todayISO } from '../services/format.js';
import { blockDisplayStatus } from '../services/rules.js';

export default function Maintenance() {
  const data = useData();
  const { can } = useAuth();
  const manage = can('maintenance.manage');
  const act = useAction();
  const [edit, setEdit] = useState(null);
  const [close, setClose] = useState(null); // {block, to}
  const today = todayISO();
  const rows = data.maintenanceBlocks.map((b) => ({ ...b, display: blockDisplayStatus(b, today), roomNumber: data.idx.room[b.roomId]?.number }));
  const active = rows.filter((b) => b.display === 'active');
  const scheduled = rows.filter((b) => b.display === 'scheduled');

  return (
    <>
      <PageHeader
        eyebrow="F08 · Maintenance blocking"
        title="Maintenance"
        description="Blocked rooms are removed from availability for the whole period. A block cannot overlap existing reservations — move them first. Completing a block queues a deep clean before the room is sold again."
        actions={manage && <Button variant="primary" icon={Plus} onClick={() => setEdit('new')}>Block a room</Button>}
      />
      <div className="grid grid-3" style={{ marginBottom: 18 }}>
        <Kpi label="Active now" value={active.length} icon={Wrench} tone="danger" hint={active.map((b) => `Room ${b.roomNumber}`).join(', ') || 'No rooms blocked'} />
        <Kpi label="Scheduled" value={scheduled.length} icon={Wrench} tone="info" />
        <Kpi label="Room-nights blocked (next 30 days)" value={rows.filter((b) => ['active', 'scheduled'].includes(b.display)).reduce((s, b) => { const a = b.startDate > today ? b.startDate : today; const e = addDays(b.endDate, 1) < addDays(today, 30) ? addDays(b.endDate, 1) : addDays(today, 30); return s + Math.max(0, diffDays(a, e)); }, 0)} icon={Wrench} />
      </div>
      <Card>
        <DataTable
          rows={rows.sort((a, b) => b.startDate.localeCompare(a.startDate))}
          searchKeys={['roomNumber', 'reason']}
          searchPlaceholder="Search room or reason…"
          filters={[{ key: 'display', label: 'Status', options: ['active', 'scheduled', 'completed', 'cancelled', 'expired'].map((s) => ({ value: s, label: s })) }]}
          empty={<EmptyState icon={Wrench} title="No maintenance blocks" message="All rooms are in service." />}
          columns={[
            { key: 'roomNumber', label: 'Room', sortable: true, render: (b) => <><span className="cell-main">{b.roomNumber}</span><div className="cell-sub">{data.idx.roomType[data.idx.room[b.roomId]?.roomTypeId]?.name}</div></> },
            { key: 'reason', label: 'Reason' },
            { key: 'period', label: 'Period', render: (b) => <>{fmtDate(b.startDate)} – {fmtDate(b.endDate)}<div className="cell-sub">{diffDays(b.startDate, b.endDate) + 1} day(s)</div></> },
            { key: 'display', label: 'Status', render: (b) => <StatusBadge status={b.display} /> },
            { key: 'by', label: 'Created', render: (b) => <>{data.idx.user[b.createdBy]?.name}<div className="cell-sub">{fmtDateTime(b.createdAt)}</div></> },
            {
              key: 'a', label: '', align: 'right',
              render: (b) => manage && ['active', 'scheduled', 'expired'].includes(b.display) && (
                <div className="actions">
                  <Button size="sm" variant="ghost" icon={Pencil} aria-label="Edit block" onClick={() => setEdit(b)} />
                  {b.display !== 'scheduled' && <Button size="sm" variant="success" icon={CheckCheck} onClick={() => setClose({ block: b, to: 'completed' })}>Complete</Button>}
                  {b.display === 'scheduled' && <Button size="sm" variant="danger" icon={XCircle} onClick={() => setClose({ block: b, to: 'cancelled' })}>Cancel</Button>}
                </div>
              ),
            },
          ]}
        />
      </Card>
      {edit && <BlockForm block={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {close && (
        <ConfirmDialog
          open
          danger={close.to === 'cancelled'}
          title={close.to === 'completed' ? `Complete maintenance on room ${close.block.roomNumber}?` : `Cancel the block on room ${close.block.roomNumber}?`}
          message={close.to === 'completed' ? 'The room returns to inventory after a deep-clean task (created automatically) is completed.' : 'The room becomes bookable again for these dates.'}
          confirmLabel={close.to === 'completed' ? 'Complete' : 'Cancel block'}
          loading={act.pending}
          onClose={() => setClose(null)}
          onConfirm={async () => { const r = await act.run(() => api.closeBlock(close.block.id, close.to), { success: close.to === 'completed' ? 'Maintenance completed' : 'Block cancelled' }); if (r.ok) setClose(null); }}
        />
      )}
    </>
  );
}

function BlockForm({ block, onClose }) {
  const data = useData();
  const act = useAction();
  const [f, setF] = useState(() => (block ? { roomId: block.roomId, reason: block.reason, startDate: block.startDate, endDate: block.endDate } : { roomId: '', reason: '', startDate: todayISO(), endDate: addDays(todayISO(), 1) }));
  const submit = async () => {
    const r = await act.run(() => api.saveBlock(f, block?.id || null), { success: block ? 'Block updated' : 'Room blocked', successMsg: 'Availability search now excludes this room for the period.' });
    if (r.ok) onClose();
  };
  return (
    <Modal open title={block ? `Edit block — room ${data.idx.room[block.roomId]?.number}` : 'Block a room for maintenance'} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" loading={act.pending} onClick={submit}>{block ? 'Save' : 'Create block'}</Button></>}>
      <div className="form-grid">
        <div className="span-2"><FormAlert>{act.formError && act.formError !== 'Please correct the highlighted fields.' ? act.formError : ''}</FormAlert></div>
        <Select className="span-2" label="Room" required value={f.roomId} placeholder="Select room" error={act.errors.roomId} options={data.rooms.filter((r) => r.active).map((r) => ({ value: r.id, label: `${r.number} · ${data.idx.roomType[r.roomTypeId]?.name}` }))} onChange={(e) => setF({ ...f, roomId: e.target.value })} />
        <Input label="From" type="date" required value={f.startDate} error={act.errors.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} />
        <Input label="To (inclusive)" type="date" required min={f.startDate} value={f.endDate} error={act.errors.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} />
        <Textarea className="span-2" label="Reason" required value={f.reason} maxLength={200} error={act.errors.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="e.g. Air-conditioning unit replacement" />
      </div>
    </Modal>
  );
}
