import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, BedDouble, Users, Coffee, ShieldCheck, ArrowLeft, CheckCircle2, UserPlus, CalendarCheck2 } from 'lucide-react';
import { api } from '../services/api.js';
import { useData } from '../context/DataContext.jsx';
import { useAction } from '../hooks/useAction.js';
import { Button, Card, EmptyState, FormAlert, Input, Select, Textarea, Badge, StatusBadge } from './ui.jsx';
import { GuestModal, ReservationModal } from './domain.jsx';
import { addDays, fmtDate, fmtMoney, todayISO } from '../services/format.js';

const STEPS = ['Dates & guests', 'Rate quote', 'Guest details', 'Confirm'];

function Stepper({ step }) {
  return (
    <ol className="row" style={{ listStyle: 'none', padding: 0, margin: '0 0 18px', gap: 8 }} aria-label="Booking progress">
      {STEPS.map((s, i) => (
        <li key={s} className="row" style={{ gap: 8 }} aria-current={i === step ? 'step' : undefined}>
          <span className="badge plain" style={{ background: i <= step ? 'var(--brand-accent-soft)' : 'var(--surface-2)', color: i <= step ? 'var(--brand-accent)' : 'var(--text-subtle)', borderColor: i === step ? 'var(--brand-accent-ring)' : 'transparent' }}>
            {i + 1}. {s}
          </span>
          {i < STEPS.length - 1 && <span className="subtle">›</span>}
        </li>
      ))}
    </ol>
  );
}

export default function BookingFlow({ mode = 'staff' }) {
  const data = useData();
  const search = useAction();
  const book = useAction();
  const isGuest = mode === 'guest';
  const [step, setStep] = useState(0);
  const [q, setQ] = useState({ checkIn: todayISO(), checkOut: addDays(todayISO(), 2), adults: 2, children: 0, roomTypeId: '', maxRate: '' });
  const [results, setResults] = useState(null);
  const [pick, setPick] = useState(null); // { roomType, plan, quote, roomId }
  const [details, setDetails] = useState({ guestId: '', notes: '', source: 'phone', status: 'confirmed' });
  const [guestQ, setGuestQ] = useState('');
  const [newGuest, setNewGuest] = useState(false);
  const [done, setDone] = useState(null);
  const [view, setView] = useState(null);

  const runSearch = async (e) => {
    e?.preventDefault();
    const r = await search.run(() => api.searchAvailability({ ...q, adults: Number(q.adults), children: Number(q.children) }), { errorTitle: 'Search failed' });
    if (r.ok) {
      setResults(r.result);
      setPick(null);
      setStep(1);
    }
  };

  const guestOptions = useMemo(() => {
    const n = guestQ.trim().toLowerCase();
    return data.guests
      .filter((g) => !n || `${g.firstName} ${g.lastName} ${g.email} ${g.phone}`.toLowerCase().includes(n))
      .slice(0, 50)
      .map((g) => ({ value: g.id, label: `${g.firstName} ${g.lastName} · ${g.email}` }));
  }, [data.guests, guestQ]);

  const confirm = async () => {
    const r = await book.run(
      () => api.createReservation({ ...q, adults: Number(q.adults), children: Number(q.children), ratePlanId: pick.plan.id, roomId: pick.roomId || undefined, guestId: details.guestId, notes: details.notes, source: details.source, status: details.status }),
      { success: (res) => `Reservation ${res.code} created`, successMsg: (res) => `Room ${data.idx.room[res.roomId]?.number ?? ''} held ${fmtDate(res.checkIn)} → ${fmtDate(res.checkOut)}.` },
    );
    if (r.ok) setDone(r.result);
    else if (r.error.status === 409) {
      // Inventory changed since the quote → refresh results so the user sees reality.
      setStep(1);
      runSearch();
    }
  };

  const reset = () => {
    setDone(null);
    setStep(0);
    setResults(null);
    setPick(null);
    setDetails({ guestId: '', notes: '', source: 'phone', status: 'confirmed' });
  };

  if (done) {
    const room = data.idx.room[done.roomId];
    return (
      <Card pad>
        <EmptyState
          icon={CheckCircle2}
          title={`Reservation ${done.code} is ${done.status}`}
          message={`${data.idx.roomType[done.roomTypeId]?.name} · room ${room?.number} · ${fmtDate(done.checkIn)} → ${fmtDate(done.checkOut)}. It now appears on the calendar, front-desk arrivals and dashboard.`}
          action={
            <div className="row" style={{ justifyContent: 'center' }}>
              {isGuest ? <Link className="btn btn-primary" to="/my-stays">View my reservations</Link> : <Button variant="primary" onClick={() => setView(done.id)}>Open reservation</Button>}
              {!isGuest && <Link className="btn" to="/calendar">See calendar</Link>}
              <Button variant="ghost" onClick={reset}>New booking</Button>
            </div>
          }
        />
        {view && <ReservationModal reservationId={view} onClose={() => setView(null)} />}
      </Card>
    );
  }

  return (
    <div className="stack">
      <Stepper step={step} />
      <Card title="1. When are you staying?" subtitle="Availability excludes overlapping reservations and rooms blocked for maintenance.">
        <form className="card-body" onSubmit={runSearch} noValidate>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', alignItems: 'start' }}>
            <Input label="Arrival" type="date" required min={todayISO()} value={q.checkIn} error={search.errors.checkIn} onChange={(e) => setQ({ ...q, checkIn: e.target.value, checkOut: e.target.value >= q.checkOut ? addDays(e.target.value, 1) : q.checkOut })} />
            <Input label="Departure" type="date" required min={addDays(q.checkIn || todayISO(), 1)} value={q.checkOut} error={search.errors.checkOut} onChange={(e) => setQ({ ...q, checkOut: e.target.value })} />
            <Input label="Adults" type="number" min={1} max={8} required value={q.adults} error={search.errors.adults} onChange={(e) => setQ({ ...q, adults: e.target.value })} />
            <Input label="Children" type="number" min={0} max={6} value={q.children} error={search.errors.children} onChange={(e) => setQ({ ...q, children: e.target.value })} />
            <Select label="Room type" value={q.roomTypeId} placeholder="Any" options={data.roomTypes.filter((t) => t.active).map((t) => ({ value: t.id, label: t.name }))} onChange={(e) => setQ({ ...q, roomTypeId: e.target.value })} />
            <Input label="Max nightly (KES)" inputMode="numeric" value={q.maxRate} error={search.errors.maxRate} placeholder="No limit" onChange={(e) => setQ({ ...q, maxRate: e.target.value.replace(/[^\d]/g, '') })} />
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
            <Button type="submit" variant="primary" icon={Search} loading={search.pending}>Check availability</Button>
          </div>
        </form>
      </Card>

      {step >= 1 && results && (
        <Card title="2. Choose a room & rate" subtitle={`${fmtDate(q.checkIn)} → ${fmtDate(q.checkOut)} · ${q.adults} adult(s)${Number(q.children) ? `, ${q.children} child(ren)` : ''}. Prices include VAT in the total.`}>
          {results.length === 0 ? (
            <EmptyState icon={BedDouble} title="No rates match your filters" message="Try another room type or raise the maximum nightly rate." />
          ) : (
            results.map((r) => {
              const soldOut = r.availableRooms.length === 0;
              return (
                <div className="offer" key={r.roomType.id}>
                  <div>
                    <div className="row" style={{ marginBottom: 4 }}>
                      <h4>{r.roomType.name}</h4>
                      {soldOut ? <Badge variant="danger">Sold out</Badge> : <Badge variant="success">{r.availableRooms.length} of {r.totalRooms} available</Badge>}
                      {r.blockedRooms > 0 && <Badge variant="warning">{r.blockedRooms} under maintenance</Badge>}
                      {!r.capacityOk && <Badge variant="danger">Max {r.roomType.capacity} guests</Badge>}
                    </div>
                    <p className="muted" style={{ fontSize: 13 }}>{r.roomType.description}</p>
                    <p className="subtle row" style={{ fontSize: 12, marginTop: 4, gap: 14 }}>
                      <span className="row" style={{ gap: 4 }}><Users size={13} /> up to {r.roomType.capacity}</span>
                      <span className="row" style={{ gap: 4 }}><BedDouble size={13} /> {r.roomType.beds}</span>
                      {r.roomType.sizeSqm && <span>{r.roomType.sizeSqm} m²</span>}
                    </p>
                    {r.plans.map(({ plan, quote, eligible }) => {
                      const disabled = soldOut || !r.capacityOk || !eligible;
                      const selected = pick?.plan.id === plan.id;
                      return (
                        <div className="plan-opt" key={plan.id} style={selected ? { borderColor: 'var(--brand-accent)' } : undefined}>
                          <div>
                            <strong style={{ fontSize: 14 }}>{plan.name}</strong>
                            <div className="subtle row" style={{ fontSize: 12, gap: 10 }}>
                              {plan.includesBreakfast && <span className="row" style={{ gap: 4 }}><Coffee size={12} /> Breakfast</span>}
                              <span className="row" style={{ gap: 4 }}><ShieldCheck size={12} /> {quote.policy?.name}</span>
                              {!eligible && <span style={{ color: '#ffc35c' }}>Min. {plan.minNights} nights</span>}
                            </div>
                          </div>
                          <div className="row">
                            <div style={{ textAlign: 'right' }}>
                              <div className="mono" style={{ fontWeight: 800 }}>{fmtMoney(quote.total)}</div>
                              <div className="subtle mono" style={{ fontSize: 11 }}>{fmtMoney(quote.nightlyRate)} × {quote.nights} + VAT {quote.taxRate}%</div>
                            </div>
                            <Button size="sm" variant={selected ? 'primary' : 'outline'} disabled={disabled} onClick={() => { setPick({ roomType: r.roomType, plan, quote, rooms: r.availableRooms, roomId: '' }); setStep(2); }}>
                              {selected ? 'Selected' : 'Select'}
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div />
                </div>
              );
            })
          )}
        </Card>
      )}

      {step >= 2 && pick && (
        <Card title="3. Guest details">
          <div className="card-body stack" style={{ gap: 14 }}>
            {isGuest ? (
              data.me ? (
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <strong>{data.me.firstName} {data.me.lastName}</strong>
                    <div className="muted" style={{ fontSize: 13 }}>{data.me.email} · {data.me.phone}</div>
                  </div>
                  <Link to="/profile" className="btn btn-sm">Edit profile</Link>
                </div>
              ) : (
                <FormAlert>Complete your guest profile before booking.</FormAlert>
              )
            ) : (
              <div className="form-grid">
                <Input label="Find guest" type="search" value={guestQ} onChange={(e) => setGuestQ(e.target.value)} placeholder="Name, email or phone" />
                <div className="field">
                  <label>&nbsp;</label>
                  <Button icon={UserPlus} onClick={() => setNewGuest(true)}>New guest profile</Button>
                </div>
                <Select className="span-2" label="Guest" required value={details.guestId} placeholder={guestOptions.length ? 'Select guest' : 'No guests match — create one'} options={guestOptions} error={book.errors.guestId} onChange={(e) => setDetails({ ...details, guestId: e.target.value })} />
                <Select label="Room (optional)" value={pick.roomId} placeholder="Auto-assign first available" options={pick.rooms.map((rm) => ({ value: rm.id, label: `Room ${rm.number} · floor ${rm.floor}` }))} error={book.errors.roomId} onChange={(e) => setPick({ ...pick, roomId: e.target.value })} />
                <Select label="Booking source" value={details.source} options={['phone', 'walk_in', 'direct', 'corporate', 'website'].map((s) => ({ value: s, label: s.replace('_', '-') }))} onChange={(e) => setDetails({ ...details, source: e.target.value })} />
                <Select label="Status" value={details.status} options={[{ value: 'confirmed', label: 'Confirmed' }, { value: 'pending', label: 'Pending (tentative hold)' }]} onChange={(e) => setDetails({ ...details, status: e.target.value })} />
              </div>
            )}
            <Textarea label="Special requests" value={details.notes} maxLength={500} placeholder="e.g. Late arrival, extra pillows" onChange={(e) => setDetails({ ...details, notes: e.target.value })} />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button variant="ghost" icon={ArrowLeft} onClick={() => setStep(1)}>Back</Button>
              <Button variant="primary" disabled={!isGuest && !details.guestId} onClick={() => setStep(3)}>Review booking</Button>
            </div>
          </div>
        </Card>
      )}

      {step >= 3 && pick && (
        <Card title="4. Review & confirm">
          <div className="card-body stack" style={{ gap: 14 }}>
            <FormAlert>{book.formError && !Object.keys(book.errors).length ? book.formError : ''}</FormAlert>
            {Object.keys(book.errors).length > 0 && <FormAlert>{book.formError} {Object.values(book.errors).flat().join(' ')}</FormAlert>}
            <div className="grid grid-2">
              <dl className="dl">
                <dt>Guest</dt><dd>{isGuest ? `${data.me?.firstName} ${data.me?.lastName}` : data.guestName(details.guestId)}</dd>
                <dt>Stay</dt><dd>{fmtDate(q.checkIn)} → {fmtDate(q.checkOut)} ({pick.quote.nights} nights)</dd>
                <dt>Room</dt><dd>{pick.roomType.name}{pick.roomId ? ` · room ${data.idx.room[pick.roomId]?.number}` : ' · assigned on confirm'}</dd>
                <dt>Rate</dt><dd>{pick.plan.name}</dd>
                <dt>Policy</dt><dd className="muted">{pick.quote.policy?.description}</dd>
                {!isGuest && <><dt>Status</dt><dd><StatusBadge status={details.status} /></dd></>}
              </dl>
              <div className="totals" style={{ margin: 0, width: '100%' }}>
                <div><span className="muted">{fmtMoney(pick.quote.nightlyRate)} × {pick.quote.nights} nights</span><span className="mono">{fmtMoney(pick.quote.subtotal)}</span></div>
                <div><span className="muted">VAT {pick.quote.taxRate}%</span><span className="mono">{fmtMoney(pick.quote.tax)}</span></div>
                <div className="grand"><span>Total</span><span className="mono">{fmtMoney(pick.quote.total)}</span></div>
                <p className="subtle" style={{ fontSize: 12 }}>Payment is taken at the hotel (simulated). Service charges are added during the stay.</p>
              </div>
            </div>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button variant="ghost" icon={ArrowLeft} onClick={() => setStep(2)}>Back</Button>
              <Button variant="primary" icon={CalendarCheck2} loading={book.pending} onClick={confirm}>Confirm reservation</Button>
            </div>
          </div>
        </Card>
      )}

      {newGuest && <GuestModal onClose={() => setNewGuest(false)} onSaved={(g) => { setDetails((d) => ({ ...d, guestId: g.id })); setGuestQ(''); }} />}
    </div>
  );
}
