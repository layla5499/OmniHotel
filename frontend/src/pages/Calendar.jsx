import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, CalendarSearch, CalendarDays } from 'lucide-react';
import { useData } from '../context/DataContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, Card, DataTable, EmptyState, PageHeader, StatusBadge, Tabs } from '../components/ui.jsx';
import { ReservationModal } from '../components/domain.jsx';
import { addDays, diffDays, eachDay, fmtDate, fmtDow, fmtMoney, overlaps, parseISO, todayISO } from '../services/format.js';
import { blockEndExclusive, blockIsLive, nightsOf } from '../services/rules.js';

const STATUS_OPTIONS = ['pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show'].map((s) => ({ value: s, label: s.replace('_', ' ') }));
const LEGEND = [['confirmed', 'Confirmed'], ['pending', 'Pending'], ['checked_in', 'In house'], ['checked_out', 'Checked out'], ['maintenance', 'Maintenance']];

export default function CalendarPage() {
  const data = useData();
  const { can } = useAuth();
  const nav = useNavigate();
  const today = todayISO();
  const [tab, setTab] = useState('timeline');
  const [span, setSpan] = useState(14);
  const [start, setStart] = useState(addDays(today, -2));
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [open, setOpen] = useState(null);

  const end = addDays(start, span);
  const days = eachDay(start, end);
  const colW = span > 14 ? 40 : span > 7 ? 58 : 110;
  const rooms = data.rooms.filter((r) => r.active && (!typeFilter || r.roomTypeId === typeFilter));
  const visibleRes = useMemo(
    () => data.reservations.filter((r) => !['cancelled', 'no_show'].includes(r.status) && (!statusFilter || r.status === statusFilter) && overlaps(r.checkIn, r.checkOut, start, end)),
    [data.reservations, statusFilter, start, end],
  );
  const blocks = data.maintenanceBlocks.filter((b) => blockIsLive(b) && overlaps(b.startDate, blockEndExclusive(b), start, end));

  const bar = (from, to) => {
    const a = from < start ? start : from;
    const b = to > end ? end : to;
    return { left: diffDays(start, a) * colW + 3, width: Math.max(diffDays(a, b) * colW - 6, 14) };
  };
  const monthLabel = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(parseISO(start));

  return (
    <>
      <PageHeader
        eyebrow="F04 · Reservation calendar"
        title="Reservation calendar"
        description="Room-by-day timeline synchronized with reservations, stays and maintenance blocks. Click a booking to view, edit, cancel or check in."
        actions={can('reservation.create') && <Button variant="primary" icon={CalendarSearch} onClick={() => nav('/booking')}>New reservation</Button>}
      />
      <div className="spread" style={{ marginBottom: 14 }}>
        <Tabs value={tab} onChange={setTab} tabs={[{ value: 'timeline', label: 'Timeline' }, { value: 'list', label: 'List', count: data.reservations.length }]} />
        {tab === 'timeline' && (
          <div className="row">
            <Tabs label="Range" value={span} onChange={setSpan} tabs={[{ value: 7, label: 'Week' }, { value: 14, label: '2 weeks' }, { value: 30, label: 'Month' }]} />
          </div>
        )}
      </div>

      {tab === 'timeline' ? (
        <Card>
          <div className="toolbar">
            <Button size="sm" icon={ChevronLeft} onClick={() => setStart(addDays(start, -span))} aria-label="Previous period" />
            <Button size="sm" onClick={() => setStart(addDays(today, -2))}>Today</Button>
            <Button size="sm" icon={ChevronRight} onClick={() => setStart(addDays(start, span))} aria-label="Next period" />
            <input type="date" className="input" style={{ width: 160 }} value={start} onChange={(e) => e.target.value && setStart(e.target.value)} aria-label="Jump to date" />
            <strong style={{ marginLeft: 6 }}>{monthLabel}</strong>
            <select className="select" style={{ marginLeft: 'auto' }} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Room type filter">
              <option value="">Room type: all</option>
              {data.roomTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Status filter">
              <option value="">Status: all active</option>
              {STATUS_OPTIONS.filter((s) => !['cancelled', 'no_show'].includes(s.value)).map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
          {rooms.length === 0 ? (
            <EmptyState icon={CalendarDays} title="No rooms match this filter" />
          ) : (
            <div className="timeline">
              <div style={{ minWidth: 150 + days.length * colW }}>
                <div style={{ display: 'flex' }}>
                  <div className="tl-corner" style={{ width: 150, flex: 'none', height: 48 }}>Room</div>
                  {days.map((d) => (
                    <div key={d} className={`tl-head ${d === today ? 'today' : ''}`} style={{ width: colW, flex: 'none' }}>
                      <span>{span > 14 ? fmtDow(d).slice(0, 2) : fmtDow(d)}</span>
                      <b>{parseISO(d).getDate()}</b>
                    </div>
                  ))}
                </div>
                {rooms.map((room) => (
                  <div key={room.id} style={{ display: 'flex' }}>
                    <div className="tl-room" style={{ width: 150, flex: 'none' }}>
                      <b>{room.number}</b>
                      <span>{data.idx.roomType[room.roomTypeId]?.name}</span>
                    </div>
                    <div style={{ position: 'relative', display: 'flex' }}>
                      {days.map((d) => (
                        <div key={d} className="tl-cell" style={{ width: colW, flex: 'none', background: d === today ? 'rgba(0,174,255,0.05)' : parseISO(d).getDay() % 6 === 0 ? 'rgba(255,255,255,0.015)' : undefined }} />
                      ))}
                      {blocks.filter((b) => b.roomId === room.id).map((b) => (
                        <div key={b.id} className="tl-bar maintenance" style={bar(b.startDate, blockEndExclusive(b))} title={`Maintenance: ${b.reason} (${fmtDate(b.startDate)} – ${fmtDate(b.endDate)})`}>
                          🔧 {b.reason}
                        </div>
                      ))}
                      {visibleRes.filter((r) => r.roomId === room.id).map((r) => (
                        <button key={r.id} type="button" className={`tl-bar ${r.status}`} style={bar(r.checkIn, r.checkOut)} onClick={() => setOpen(r.id)} title={`${r.code} · ${data.guestName(r.guestId)} · ${fmtDate(r.checkIn)} → ${fmtDate(r.checkOut)} · ${r.status}`}>
                          {data.guestName(r.guestId)} · {r.code}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="pager">
            <div className="legend">
              {LEGEND.map(([k, l]) => <span key={k}><i className={`tl-bar ${k}`} style={{ position: 'static', display: 'inline-block', width: 12, height: 12, padding: 0 }} />{l}</span>)}
            </div>
            <span>{visibleRes.length} reservations in view</span>
          </div>
        </Card>
      ) : (
        <Card>
          <DataTable
            rows={[...data.reservations].sort((a, b) => b.checkIn.localeCompare(a.checkIn))}
            onRowClick={(r) => setOpen(r.id)}
            searchKeys={['code', (r) => data.guestName(r.guestId), (r) => data.idx.room[r.roomId]?.number]}
            searchPlaceholder="Search code, guest or room…"
            filters={[
              { key: 'status', label: 'Status', options: STATUS_OPTIONS },
              { key: 'roomTypeId', label: 'Room type', options: data.roomTypes.map((t) => ({ value: t.id, label: t.name })) },
              {
                key: 'when', label: 'Dates', options: [{ value: 'arr', label: 'Arriving today' }, { value: 'dep', label: 'Departing today' }, { value: 'house', label: 'In house tonight' }, { value: 'next7', label: 'Next 7 days' }, { value: 'past', label: 'Past stays' }],
                test: (r, v) => (v === 'arr' ? r.checkIn === today : v === 'dep' ? r.checkOut === today : v === 'house' ? r.checkIn <= today && today < r.checkOut : v === 'next7' ? r.checkIn > today && r.checkIn <= addDays(today, 7) : r.checkOut < today),
              },
            ]}
            columns={[
              { key: 'code', label: 'Code', sortable: true, render: (r) => <span className="cell-main">{r.code}</span> },
              { key: 'guest', label: 'Guest', sortable: true, sortValue: (r) => data.guestName(r.guestId), render: (r) => data.guestName(r.guestId) },
              { key: 'room', label: 'Room', render: (r) => <>{data.idx.room[r.roomId]?.number}<div className="cell-sub">{data.idx.roomType[r.roomTypeId]?.code}</div></> },
              { key: 'checkIn', label: 'Arrival', sortable: true, render: (r) => fmtDate(r.checkIn) },
              { key: 'checkOut', label: 'Departure', sortable: true, render: (r) => <>{fmtDate(r.checkOut)}<div className="cell-sub">{nightsOf(r)} nights</div></> },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              { key: 'value', label: 'Room total', align: 'right', sortable: true, sortValue: (r) => r.nightlyRate * nightsOf(r), render: (r) => <span className="mono">{fmtMoney(r.nightlyRate * nightsOf(r))}</span> },
            ]}
          />
        </Card>
      )}
      {open && <ReservationModal reservationId={open} onClose={() => setOpen(null)} />}
    </>
  );
}
