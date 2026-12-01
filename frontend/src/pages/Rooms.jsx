import { useState } from 'react';
import { Plus, Pencil, LayoutGrid, List, BedDouble } from 'lucide-react';
import { api } from '../services/api.js';
import { useData } from '../context/DataContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction } from '../hooks/useAction.js';
import { Button, Card, Checkbox, DataTable, EmptyState, Input, Modal, PageHeader, Select, StatusBadge, Tabs, Textarea, FormAlert } from '../components/ui.jsx';
import { ReservationModal } from '../components/domain.jsx';
import { fmtDate, todayISO } from '../services/format.js';
import { blockDisplayStatus, openStayForRoom, roomStatus } from '../services/rules.js';

const STATUSES = ['available', 'occupied', 'dirty', 'cleaning', 'maintenance', 'inactive'];

export default function Rooms() {
  const data = useData();
  const { can } = useAuth();
  const [view, setView] = useState('grid');
  const [edit, setEdit] = useState(null);
  const [detail, setDetail] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');
  const rows = data.rooms.map((r) => ({ ...r, status: roomStatus(data.raw, r), typeName: data.idx.roomType[r.roomTypeId]?.name }));
  const counts = Object.fromEntries(STATUSES.map((s) => [s, rows.filter((r) => r.status === s).length]));

  return (
    <>
      <PageHeader
        eyebrow="F02 · Room inventory"
        title="Rooms"
        description="Live room status derived from stays, housekeeping and maintenance blocks. Room numbers are unique per hotel."
        actions={can('room.manage') && <Button variant="primary" icon={Plus} onClick={() => setEdit('new')}>Add room</Button>}
      />
      <div className="spread" style={{ marginBottom: 14 }}>
        <Tabs label="Status filter" value={statusFilter} onChange={setStatusFilter} tabs={[{ value: '', label: 'All', count: rows.length }, ...STATUSES.filter((s) => counts[s]).map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1), count: counts[s] }))]} />
        <Tabs label="Layout" value={view} onChange={setView} tabs={[{ value: 'grid', label: <LayoutGrid size={15} aria-label="Grid" /> }, { value: 'list', label: <List size={15} aria-label="List" /> }]} />
      </div>

      {view === 'grid' ? (
        <Card pad>
          {rows.filter((r) => !statusFilter || r.status === statusFilter).length === 0 ? <EmptyState icon={BedDouble} title="No rooms with this status" /> : (
            [...new Set(rows.map((r) => r.floor))].sort((a, b) => a - b).map((floor) => {
              const fr = rows.filter((r) => r.floor === floor && (!statusFilter || r.status === statusFilter));
              if (!fr.length) return null;
              return (
                <div key={floor} style={{ marginBottom: 18 }}>
                  <div className="eyebrow" style={{ marginBottom: 10, color: 'var(--text-subtle)' }}>Floor {floor}</div>
                  <div className="room-grid">
                    {fr.map((r) => (
                      <button key={r.id} type="button" className="room-tile" onClick={() => setDetail(r.id)}>
                        <div className="rt-num">{r.number}</div>
                        <div className="rt-type">{r.typeName}</div>
                        <StatusBadge status={r.status} />
                      </button>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </Card>
      ) : (
        <Card>
          <DataTable
            key={statusFilter}
            rows={rows.filter((r) => !statusFilter || r.status === statusFilter)}
            onRowClick={(r) => setDetail(r.id)}
            searchKeys={['number', 'typeName', 'notes']}
            searchPlaceholder="Search room number or type…"
            filters={[
              { key: 'roomTypeId', label: 'Type', options: data.roomTypes.map((t) => ({ value: t.id, label: t.name })) },
              { key: 'floor', label: 'Floor', options: [...new Set(rows.map((r) => r.floor))].sort().map((f) => ({ value: String(f), label: `Floor ${f}` })) },
            ]}
            columns={[
              { key: 'number', label: 'Room', sortable: true, render: (r) => <span className="cell-main">{r.number}</span> },
              { key: 'typeName', label: 'Type', sortable: true },
              { key: 'floor', label: 'Floor', sortable: true },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              { key: 'housekeeping', label: 'Housekeeping', render: (r) => <StatusBadge status={r.housekeeping} /> },
              { key: 'a', label: '', align: 'right', stop: true, render: (r) => can('room.manage') && <Button size="sm" variant="ghost" icon={Pencil} aria-label={`Edit room ${r.number}`} onClick={() => setEdit(r)} /> },
            ]}
          />
        </Card>
      )}
      {detail && <RoomDetail roomId={detail} onClose={() => setDetail(null)} onEdit={(r) => { setDetail(null); setEdit(r); }} />}
      {edit && <RoomForm room={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function RoomDetail({ roomId, onClose, onEdit }) {
  const data = useData();
  const { can } = useAuth();
  const act = useAction();
  const [res, setRes] = useState(null);
  const room = data.idx.room[roomId];
  const status = roomStatus(data.raw, room);
  const stay = openStayForRoom(data.raw, room.id);
  const today = todayISO();
  const upcoming = data.reservations.filter((r) => r.roomId === room.id && ['pending', 'confirmed', 'checked_in'].includes(r.status)).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  const blocks = data.maintenanceBlocks.filter((b) => b.roomId === room.id).slice(0, 5);
  const tasks = data.housekeepingTasks.filter((t) => t.roomId === room.id).slice(0, 5);
  return (
    <>
      <Modal open size="lg" title={`Room ${room.number}`} description={`${data.idx.roomType[room.roomTypeId]?.name} · floor ${room.floor}`} onClose={onClose}
        footer={
          <>
            {can('housekeeping.manage') && room.housekeeping === 'clean' && !stay && <Button onClick={() => act.run(() => api.setRoomHousekeeping(room.id, 'dirty'), { success: `Room ${room.number} marked dirty` })} loading={act.pending}>Mark dirty</Button>}
            {can('room.manage') && <Button icon={Pencil} onClick={() => onEdit(room)}>Edit room</Button>}
          </>
        }>
        <div className="row" style={{ marginBottom: 14 }}>
          <StatusBadge status={status} />
          <span className="muted">Housekeeping:</span> <StatusBadge status={room.housekeeping} />
          {stay && <span className="muted">· In house: {data.guestName(data.idx.reservation[stay.reservationId]?.guestId)}</span>}
        </div>
        {room.notes && <p className="muted" style={{ marginBottom: 14 }}>{room.notes}</p>}
        <div className="grid grid-2">
          <div>
            <strong>Upcoming & current reservations</strong>
            {upcoming.length === 0 ? <p className="muted" style={{ fontSize: 13 }}>None.</p> : (
              <table className="table"><tbody>
                {upcoming.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => setRes(r.id)}>
                    <td className="cell-main">{r.code}</td><td>{fmtDate(r.checkIn)} → {fmtDate(r.checkOut)}</td><td><StatusBadge status={r.status} /></td>
                  </tr>
                ))}
              </tbody></table>
            )}
          </div>
          <div className="stack" style={{ gap: 14 }}>
            <div>
              <strong>Maintenance</strong>
              {blocks.length === 0 ? <p className="muted" style={{ fontSize: 13 }}>No blocks.</p> : blocks.map((b) => (
                <div key={b.id} className="spread" style={{ fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
                  <span>{b.reason}<div className="cell-sub">{fmtDate(b.startDate)} – {fmtDate(b.endDate)}</div></span><StatusBadge status={blockDisplayStatus(b, today)} />
                </div>
              ))}
            </div>
            <div>
              <strong>Housekeeping</strong>
              {tasks.length === 0 ? <p className="muted" style={{ fontSize: 13 }}>No tasks.</p> : tasks.map((t) => (
                <div key={t.id} className="spread" style={{ fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
                  <span>{t.type.replace('_', ' ')}<div className="cell-sub">due {fmtDate(t.dueDate)} · {data.idx.user[t.assignedTo]?.name || 'unassigned'}</div></span><StatusBadge status={t.status} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </Modal>
      {res && <ReservationModal reservationId={res} onClose={() => setRes(null)} />}
    </>
  );
}

function RoomForm({ room, onClose }) {
  const data = useData();
  const act = useAction();
  const [f, setF] = useState(() => ({ number: '', floor: 1, roomTypeId: '', active: true, notes: '', ...(room || {}) }));
  const submit = async () => {
    const r = await act.run(() => api.saveRoom({ ...f, floor: Number(f.floor) }, room?.id || null), { success: room ? `Room ${f.number} updated` : `Room ${f.number} added`, successMsg: 'Inventory and availability updated.' });
    if (r.ok) onClose();
  };
  return (
    <Modal open title={room ? `Edit room ${room.number}` : 'Add room'} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" loading={act.pending} onClick={submit}>{room ? 'Save changes' : 'Add room'}</Button></>}>
      <div className="form-grid">
        <FormAlert>{act.formError && !Object.keys(act.errors).length ? act.formError : ''}</FormAlert>
        <Input label="Room number" required value={f.number} error={act.errors.number} maxLength={6} onChange={(e) => setF({ ...f, number: e.target.value })} />
        <Input label="Floor" type="number" min={0} max={99} required value={f.floor} error={act.errors.floor} onChange={(e) => setF({ ...f, floor: e.target.value })} />
        <Select className="span-2" label="Room type" required value={f.roomTypeId} placeholder="Select type" error={act.errors.roomTypeId} options={data.roomTypes.map((t) => ({ value: t.id, label: `${t.name} (${t.code})` }))} onChange={(e) => setF({ ...f, roomTypeId: e.target.value })} />
        <Textarea className="span-2" label="Notes" value={f.notes} maxLength={300} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        <Checkbox label="Active (sellable)" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
      </div>
    </Modal>
  );
}
