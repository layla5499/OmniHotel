import { useState } from 'react';
import { Plus, Play, CheckCheck, RotateCcw, SprayCan, Hand } from 'lucide-react';
import { api } from '../services/api.js';
import { useData } from '../context/DataContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction } from '../hooks/useAction.js';
import { Button, Card, DataTable, EmptyState, FormAlert, Input, Kpi, Modal, PageHeader, Select, StatusBadge, Tabs, Textarea } from '../components/ui.jsx';
import { dayOf, fmtDate, fmtDateTime, todayISO } from '../services/format.js';
import { roomStatus } from '../services/rules.js';

const TYPES = { checkout_clean: 'Departure clean', stayover: 'Stay-over service', deep_clean: 'Deep clean', inspection: 'Inspection', turndown: 'Turndown' };

export default function Housekeeping() {
  const data = useData();
  const { user, can } = useAuth();
  const act = useAction();
  const manage = can('housekeeping.manage');
  const isHK = user.role === 'housekeeper';
  const [tab, setTab] = useState(isHK ? 'mine' : 'open');
  const [create, setCreate] = useState(false);
  const housekeepers = data.users.filter((u) => u.role === 'housekeeper' && u.active);
  const tasks = data.housekeepingTasks;
  const open = tasks.filter((t) => t.status !== 'completed');
  const mine = open.filter((t) => t.assignedTo === user.id);
  const unassigned = open.filter((t) => !t.assignedTo);
  const done = tasks.filter((t) => t.status === 'completed');
  const rows = { mine, open, unassigned, done }[tab];
  const dirtyRooms = data.rooms.filter((r) => ['dirty', 'cleaning'].includes(roomStatus(data.raw, r)));

  const move = (t, to) => {
    const room = data.idx.room[t.roomId]?.number;
    act.run(() => api.advanceTask(t.id, to), { success: to === 'completed' ? `Room ${room} is ready` : to === 'in_progress' ? `Started room ${room}` : `Task reopened` });
  };

  return (
    <>
      <PageHeader
        eyebrow="F07 · Housekeeping assignments"
        title="Housekeeping"
        description={isHK ? 'Your assigned rooms. Start a task when you enter the room and complete it when it is ready for the next guest.' : 'Assign cleaning tasks and track room readiness. Check-out creates departure-clean tasks automatically.'}
        actions={manage && <Button variant="primary" icon={Plus} onClick={() => setCreate(true)}>New task</Button>}
      />
      <div className="grid grid-4" style={{ marginBottom: 18 }}>
        <Kpi label={isHK ? 'My open tasks' : 'Open tasks'} value={isHK ? mine.length : open.length} icon={SprayCan} />
        <Kpi label="Unassigned" value={unassigned.length} icon={Hand} tone="warning" />
        <Kpi label="Rooms needing cleaning" value={dirtyRooms.length} icon={SprayCan} tone="danger" hint={dirtyRooms.map((r) => r.number).join(', ') || 'All clean'} />
        <Kpi label="Completed today" value={done.filter((t) => t.completedAt && dayOf(t.completedAt) === todayISO()).length} icon={CheckCheck} tone="success" />
      </div>
      <div style={{ marginBottom: 14 }}>
        <Tabs value={tab} onChange={setTab} tabs={[
          ...(isHK ? [{ value: 'mine', label: 'My tasks', count: mine.length }] : []),
          { value: 'open', label: 'All open', count: open.length },
          { value: 'unassigned', label: 'Unassigned', count: unassigned.length },
          { value: 'done', label: 'Completed', count: done.length },
        ]} />
      </div>
      <Card>
        <DataTable
          key={tab}
          rows={[...rows].sort((a, b) => ({ high: 0, normal: 1, low: 2 }[a.priority] - { high: 0, normal: 1, low: 2 }[b.priority]) || a.dueDate.localeCompare(b.dueDate))}
          searchKeys={[(t) => data.idx.room[t.roomId]?.number, (t) => TYPES[t.type], 'notes', (t) => data.idx.user[t.assignedTo]?.name]}
          searchPlaceholder="Room, type or assignee…"
          filters={[
            { key: 'type', label: 'Type', options: Object.entries(TYPES).map(([value, label]) => ({ value, label })) },
            { key: 'priority', label: 'Priority', options: ['high', 'normal', 'low'].map((p) => ({ value: p, label: p })) },
            ...(isHK ? [] : [{ key: 'assignedTo', label: 'Assignee', options: housekeepers.map((h) => ({ value: h.id, label: h.name })) }]),
          ]}
          empty={<EmptyState icon={SprayCan} title={tab === 'mine' ? 'No tasks assigned to you' : 'No tasks here'} message={tab === 'mine' ? 'Claim an unassigned task or wait for the supervisor.' : 'Tasks appear automatically after check-out.'} />}
          columns={[
            { key: 'room', label: 'Room', render: (t) => { const rm = data.idx.room[t.roomId]; return <><div className="cell-main">{rm?.number}</div><div className="cell-sub">{data.idx.roomType[rm?.roomTypeId]?.code} · <StatusBadge status={roomStatus(data.raw, rm)} /></div></>; } },
            { key: 'type', label: 'Task', render: (t) => <>{TYPES[t.type]}<div className="cell-sub">{t.notes}</div></> },
            { key: 'priority', label: 'Priority', render: (t) => <StatusBadge status={t.priority} /> },
            { key: 'dueDate', label: 'Due', render: (t) => <span style={{ color: t.dueDate < todayISO() && t.status !== 'completed' ? '#ff8197' : undefined }}>{fmtDate(t.dueDate)}</span> },
            {
              key: 'assignedTo', label: 'Assigned to', stop: true,
              render: (t) => manage && t.status !== 'completed' ? (
                <select className="select" style={{ minWidth: 150, minHeight: 32, padding: '4px 30px 4px 10px' }} value={t.assignedTo || ''} aria-label="Assign housekeeper"
                  onChange={(e) => act.run(() => api.assignTask(t.id, e.target.value || null), { success: e.target.value ? `Assigned to ${data.idx.user[e.target.value]?.name}` : 'Task unassigned' })}>
                  <option value="">Unassigned</option>
                  {housekeepers.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                </select>
              ) : (data.idx.user[t.assignedTo]?.name || <span className="subtle">Unassigned</span>),
            },
            { key: 'status', label: 'Status', render: (t) => <>{<StatusBadge status={t.status} />}{t.completedAt && <div className="cell-sub">{fmtDateTime(t.completedAt)}</div>}</> },
            {
              key: 'actions', label: '', align: 'right', stop: true,
              render: (t) => {
                const mineTask = t.assignedTo === user.id;
                const canWork = manage || mineTask;
                return (
                  <div className="actions">
                    {isHK && !t.assignedTo && t.status !== 'completed' && <Button size="sm" variant="outline" icon={Hand} disabled={act.pending} onClick={() => act.run(() => api.assignTask(t.id, user.id), { success: 'Task claimed' })}>Claim</Button>}
                    {canWork && t.status === 'pending' && <Button size="sm" icon={Play} disabled={act.pending} onClick={() => move(t, 'in_progress')}>Start</Button>}
                    {canWork && t.status === 'in_progress' && <Button size="sm" variant="ghost" icon={RotateCcw} aria-label="Return to pending" disabled={act.pending} onClick={() => move(t, 'pending')} />}
                    {canWork && t.status === 'in_progress' && <Button size="sm" variant="success" icon={CheckCheck} disabled={act.pending} onClick={() => move(t, 'completed')}>Room ready</Button>}
                  </div>
                );
              },
            },
          ]}
        />
      </Card>
      {create && <TaskForm housekeepers={housekeepers} onClose={() => setCreate(false)} />}
    </>
  );
}

function TaskForm({ housekeepers, onClose }) {
  const data = useData();
  const act = useAction();
  const [f, setF] = useState({ roomId: '', type: 'checkout_clean', priority: 'normal', assignedTo: '', dueDate: todayISO(), notes: '' });
  const submit = async () => {
    const r = await act.run(() => api.createTask(f), { success: 'Task created', successMsg: f.assignedTo ? `Assigned to ${data.idx.user[f.assignedTo]?.name}.` : 'Waiting for assignment.' });
    if (r.ok) onClose();
  };
  return (
    <Modal open title="New housekeeping task" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" loading={act.pending} onClick={submit}>Create task</Button></>}>
      <div className="form-grid">
        <FormAlert>{act.formError && !Object.keys(act.errors).length ? act.formError : ''}</FormAlert>
        <Select label="Room" required value={f.roomId} placeholder="Select room" error={act.errors.roomId} options={data.rooms.map((r) => ({ value: r.id, label: `${r.number} — ${roomStatus(data.raw, r)}` }))} onChange={(e) => setF({ ...f, roomId: e.target.value })} />
        <Select label="Task type" required value={f.type} error={act.errors.type} options={Object.entries(TYPES).map(([value, label]) => ({ value, label }))} onChange={(e) => setF({ ...f, type: e.target.value })} />
        <Select label="Priority" value={f.priority} error={act.errors.priority} options={['high', 'normal', 'low'].map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) }))} onChange={(e) => setF({ ...f, priority: e.target.value })} />
        <Input label="Due date" type="date" required min={todayISO()} value={f.dueDate} error={act.errors.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />
        <Select className="span-2" label="Assign to" value={f.assignedTo} placeholder="Leave unassigned" error={act.errors.assignedTo} options={housekeepers.map((h) => ({ value: h.id, label: h.name }))} onChange={(e) => setF({ ...f, assignedTo: e.target.value })} />
        <Textarea className="span-2" label="Instructions" value={f.notes} maxLength={300} onChange={(e) => setF({ ...f, notes: e.target.value })} />
      </div>
    </Modal>
  );
}
