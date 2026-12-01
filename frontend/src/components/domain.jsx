import { useEffect, useMemo, useState } from 'react';
import { LogIn, LogOut, Ban, CheckCircle2, Pencil, Plus, Printer, Receipt, CreditCard, UserX, CalendarClock } from 'lucide-react';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useData } from '../context/DataContext.jsx';
import { useAction } from '../hooks/useAction.js';
import { Button, Checkbox, ConfirmDialog, FormAlert, Input, Modal, Select, StatusBadge, Textarea, EmptyState } from './ui.jsx';
import { centsToInput, fmtDate, fmtDateTime, fmtMoney, todayISO, toCents, titleCase } from '../services/format.js';
import { CHARGE_CATEGORIES, PAYMENT_METHODS, cancellationQuote, invoiceTotals, isRoomBookable, nightsOf, roomStatus } from '../services/rules.js';

/* ═════════ Reservation detail (central workflow hub) ═════════ */
export function ReservationModal({ reservationId, onClose }) {
  const data = useData();
  const { user, can } = useAuth();
  const res = data.idx.reservation[reservationId];
  const [sub, setSub] = useState(null); // 'edit' | 'cancel' | 'checkin' | 'charge' | 'invoice' | 'checkout' | 'noshow'
  const act = useAction();
  if (!reservationId) return null;
  if (!res)
    return (
      <Modal open title="Reservation" onClose={onClose}>
        <EmptyState title="Reservation not found" message="It may belong to another hotel or you may not have access." />
      </Modal>
    );

  const guest = data.idx.guest[res.guestId];
  const room = data.idx.room[res.roomId];
  const type = data.idx.roomType[res.roomTypeId];
  const plan = data.idx.ratePlan[res.ratePlanId];
  const stay = data.stays.find((s) => s.reservationId === res.id);
  const invoice = data.invoices.find((i) => i.reservationId === res.id);
  const totals = invoice ? invoiceTotals(data.raw, invoice) : null;
  const charges = data.charges.filter((c) => c.reservationId === res.id);
  const today = todayISO();
  const staff = user.role !== 'guest';
  const fd = can('frontdesk.operate');

  return (
    <>
      <Modal
        open
        size="lg"
        title={`Reservation ${res.code}`}
        description={`${guest ? `${guest.firstName} ${guest.lastName}` : 'Guest'} · ${type?.name} · ${fmtDate(res.checkIn)} → ${fmtDate(res.checkOut)}`}
        onClose={onClose}
        footer={
          <>
            {res.status === 'pending' && can('reservation.update') && (
              <Button icon={CheckCircle2} variant="outline" loading={act.pending} onClick={() => act.run(() => api.confirmReservation(res.id), { success: `${res.code} confirmed` })}>Confirm</Button>
            )}
            {['pending', 'confirmed'].includes(res.status) && can('reservation.update') && <Button icon={Pencil} onClick={() => setSub('edit')}>Edit</Button>}
            {res.status === 'checked_in' && can('reservation.update') && <Button icon={CalendarClock} onClick={() => setSub('edit')}>Extend / shorten</Button>}
            {['pending', 'confirmed'].includes(res.status) && (can('reservation.cancel') || can('reservation.cancel_own')) && (
              <Button icon={Ban} variant="danger" onClick={() => setSub('cancel')}>Cancel reservation</Button>
            )}
            {res.status === 'confirmed' && fd && res.checkIn <= today && <Button icon={UserX} variant="ghost" onClick={() => setSub('noshow')}>No-show</Button>}
            {res.status === 'checked_in' && can('charge.post') && <Button icon={Plus} onClick={() => setSub('charge')}>Add charge</Button>}
            {invoice && <Button icon={Receipt} onClick={() => setSub('invoice')}>Invoice</Button>}
            {res.status === 'confirmed' && fd && (
              <Button icon={LogIn} variant="primary" disabled={res.checkIn > today} title={res.checkIn > today ? `Arrival is ${fmtDate(res.checkIn)}` : undefined} onClick={() => setSub('checkin')}>Check in</Button>
            )}
            {res.status === 'checked_in' && fd && <Button icon={LogOut} variant="primary" onClick={() => setSub('checkout')}>Check out</Button>}
          </>
        }
      >
        <div className="grid grid-2">
          <dl className="dl">
            <dt>Status</dt>
            <dd><StatusBadge status={res.status} /></dd>
            <dt>Guest</dt>
            <dd>{guest ? `${guest.firstName} ${guest.lastName}` : '—'} {guest?.vip && <StatusBadge status="active" label="VIP" />}</dd>
            {staff && <><dt>Contact</dt><dd className="muted">{guest?.email}<br />{guest?.phone}</dd></>}
            <dt>Party</dt>
            <dd>{res.adults} adult{res.adults > 1 ? 's' : ''}{res.children ? `, ${res.children} child${res.children > 1 ? 'ren' : ''}` : ''}</dd>
            <dt>Source</dt>
            <dd>{titleCase(res.source)}</dd>
            <dt>Booked</dt>
            <dd>{fmtDateTime(res.createdAt)}</dd>
          </dl>
          <dl className="dl">
            <dt>Room</dt>
            <dd>{room ? `${room.number} · ${type?.name}` : '—'} {staff && room && <StatusBadge status={roomStatus(data.raw, room)} />}</dd>
            <dt>Stay</dt>
            <dd>{fmtDate(res.checkIn)} → {fmtDate(res.checkOut)} ({nightsOf(res)} nights)</dd>
            <dt>Rate</dt>
            <dd>{plan?.name} · {fmtMoney(res.nightlyRate)}/night</dd>
            <dt>Policy</dt>
            <dd className="muted">{data.idx.policy[plan?.cancellationPolicyId]?.name || '—'}</dd>
            {stay && <><dt>Checked in</dt><dd>{fmtDateTime(stay.checkedInAt)}</dd></>}
            {stay?.checkedOutAt && <><dt>Checked out</dt><dd>{fmtDateTime(stay.checkedOutAt)}</dd></>}
            {res.status === 'cancelled' && <><dt>Cancelled</dt><dd>{fmtDateTime(res.cancelledAt)} · fee {fmtMoney(res.cancellationFee)}<div className="muted">{res.cancellationReason}</div></dd></>}
          </dl>
        </div>
        {res.notes && <><div className="divider" /><p className="muted"><strong style={{ color: 'var(--text)' }}>Notes:</strong> {res.notes}</p></>}
        <div className="divider" />
        <div className="spread" style={{ marginBottom: 10 }}>
          <strong>Folio</strong>
          {invoice && <span className="row"><span className="muted">{invoice.number}</span><StatusBadge status={invoice.status} /></span>}
        </div>
        {totals ? (
          <>
            <table className="table">
              <tbody>
                {totals.lines.map((l) => (
                  <tr key={l.key}>
                    <td>{l.description}</td>
                    <td className="text-right mono">{fmtMoney(l.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="totals" style={{ marginTop: 10 }}>
              <div><span className="muted">Subtotal</span><span className="mono">{fmtMoney(totals.subtotal)}</span></div>
              <div><span className="muted">VAT {totals.taxRate}%</span><span className="mono">{fmtMoney(totals.tax)}</span></div>
              <div className="grand"><span>Total</span><span className="mono">{fmtMoney(totals.total)}</span></div>
              <div><span className="muted">Paid</span><span className="mono">{fmtMoney(totals.paid)}</span></div>
              <div><strong>Balance</strong><strong className="mono">{fmtMoney(totals.balance)}</strong></div>
            </div>
          </>
        ) : (
          <p className="muted">
            Estimated room total {fmtMoney(res.nightlyRate * nightsOf(res))} (+ VAT). A folio opens at check-in{res.status === 'cancelled' ? '; no fee was charged for this cancellation.' : '.'}
          </p>
        )}
        {charges.some((c) => c.voided) && <p className="subtle" style={{ fontSize: 12, marginTop: 8 }}>{charges.filter((c) => c.voided).length} voided charge(s) excluded.</p>}
      </Modal>

      {sub === 'edit' && <EditReservationModal res={res} onClose={() => setSub(null)} />}
      {sub === 'cancel' && <CancelModal res={res} onClose={() => setSub(null)} />}
      {sub === 'checkin' && <CheckInModal res={res} onClose={() => setSub(null)} />}
      {sub === 'checkout' && <CheckOutModal res={res} onClose={() => setSub(null)} />}
      {sub === 'charge' && <ChargeModal reservationId={res.id} onClose={() => setSub(null)} />}
      {sub === 'invoice' && invoice && <InvoiceModal invoiceId={invoice.id} onClose={() => setSub(null)} />}
      {sub === 'noshow' && (
        <ConfirmDialog
          open
          danger
          title={`Mark ${res.code} as no-show?`}
          message="The room will be released for the remaining nights. This cannot be undone."
          confirmLabel="Mark no-show"
          loading={act.pending}
          onClose={() => setSub(null)}
          onConfirm={async () => { const r = await act.run(() => api.markNoShow(res.id), { success: `${res.code} marked no-show` }); if (r.ok) setSub(null); }}
        />
      )}
    </>
  );
}

export function EditReservationModal({ res, onClose }) {
  const data = useData();
  const act = useAction();
  const inHouse = res.status === 'checked_in';
  const [f, setF] = useState({ checkIn: res.checkIn, checkOut: res.checkOut, roomId: res.roomId, adults: res.adults, children: res.children, notes: res.notes });
  const roomOptions = data.rooms
    .filter((r) => r.active)
    .map((r) => {
      const ok = f.checkOut > f.checkIn && isRoomBookable(data.raw, r, f.checkIn, f.checkOut, res.id);
      return { value: r.id, label: `${r.number} · ${data.idx.roomType[r.roomTypeId]?.name}${ok || r.id === res.roomId ? '' : ' — unavailable'}`, disabled: !ok && r.id !== res.roomId };
    });
  const save = async () => {
    const r = await act.run(() => api.updateReservation(res.id, { ...f, adults: Number(f.adults), children: Number(f.children) }), { success: `${res.code} updated` });
    if (r.ok) onClose();
  };
  return (
    <Modal open title={inHouse ? `Change departure — ${res.code}` : `Edit ${res.code}`} description="Availability is re-checked on save. Moving to another room type applies that type’s best available rate." onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" loading={act.pending} onClick={save}>Save changes</Button></>}>
      <div className="form-grid">
        <FormAlert>{act.formError && !Object.keys(act.errors).length ? act.formError : ''}</FormAlert>
        <Input label="Arrival" type="date" value={f.checkIn} disabled={inHouse} error={act.errors.checkIn} onChange={(e) => setF({ ...f, checkIn: e.target.value })} required />
        <Input label="Departure" type="date" value={f.checkOut} min={inHouse ? todayISO() : f.checkIn} error={act.errors.checkOut} onChange={(e) => setF({ ...f, checkOut: e.target.value })} required />
        <Select className="span-2" label="Room" value={f.roomId} disabled={inHouse} options={roomOptions} error={act.errors.roomId} onChange={(e) => setF({ ...f, roomId: e.target.value })} />
        {!inHouse && <Input label="Adults" type="number" min={1} max={8} value={f.adults} error={act.errors.adults} onChange={(e) => setF({ ...f, adults: e.target.value })} />}
        {!inHouse && <Input label="Children" type="number" min={0} max={6} value={f.children} error={act.errors.children} onChange={(e) => setF({ ...f, children: e.target.value })} />}
        <Textarea className="span-2" label="Notes" value={f.notes} maxLength={500} onChange={(e) => setF({ ...f, notes: e.target.value })} />
      </div>
    </Modal>
  );
}

export function CancelModal({ res, onClose }) {
  const data = useData();
  const act = useAction();
  const [reason, setReason] = useState('');
  // Estimate locally for an instant answer, then replace it with the server's authoritative preview.
  const estimate = useMemo(() => cancellationQuote(data.raw, res), [data.raw, res]);
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState('');
  useEffect(() => {
    let live = true;
    api.cancelPreview(res.id).then((p) => live && setPreview(p)).catch((e) => live && setPreviewError(e.detail));
    return () => {
      live = false;
    };
  }, [res.id]);
  const q = preview || estimate;
  const submit = async () => {
    const r = await act.run(() => api.cancelReservation(res.id, { reason }), {
      success: `${res.code} cancelled`,
      successMsg: (x) => (x.fee ? `Cancellation fee ${fmtMoney(x.fee)} invoiced. Room released.` : 'No fee. The room is available again.'),
    });
    if (r.ok) onClose();
  };
  return (
    <Modal open size="sm" title={`Cancel ${res.code}?`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Keep reservation</Button><Button variant="danger" loading={act.pending} onClick={submit}>Cancel reservation</Button></>}>
      <div className="stack" style={{ gap: 14 }}>
        <FormAlert kind={q.free ? 'info' : 'warn'}>
          <strong>{q.policy?.name || 'No policy'}:</strong> {q.reason}.
          <br />
          {q.free ? 'No cancellation fee will be charged.' : `A fee of ${fmtMoney(q.fee)} (+ VAT) will be invoiced.`}
        </FormAlert>
        {!preview && !previewError && <p className="subtle" style={{ fontSize: 12 }}>Checking the fee with the server…</p>}
        {previewError && <p className="subtle" style={{ fontSize: 12 }}>Fee preview unavailable ({previewError}); the server applies the policy when you confirm.</p>}
        <p className="muted" style={{ fontSize: 13 }}>{q.policy?.description}</p>
        <Textarea label="Reason" required value={reason} error={act.errors.reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Change of travel plans" />
      </div>
    </Modal>
  );
}

export function CheckInModal({ res, onClose }) {
  const data = useData();
  const act = useAction();
  const today = todayISO();
  const assigned = data.idx.room[res.roomId];
  const assignedStatus = roomStatus(data.raw, assigned);
  const candidates = data.rooms.filter((r) => r.roomTypeId === res.roomTypeId && r.active && (r.id === res.roomId || (isRoomBookable(data.raw, r, today, res.checkOut, res.id) && roomStatus(data.raw, r) === 'available')));
  const [roomId, setRoomId] = useState(assignedStatus === 'available' ? res.roomId : candidates.find((c) => roomStatus(data.raw, c) === 'available')?.id || res.roomId);
  const guest = data.idx.guest[res.guestId];
  const submit = async () => {
    const r = await act.run(() => api.checkIn(res.id, { roomId }), { success: `${guest.firstName} ${guest.lastName} checked in`, successMsg: `Room ${data.idx.room[roomId].number} is now occupied. Folio opened.` });
    if (r.ok) onClose();
  };
  return (
    <Modal open size="sm" title={`Check in ${res.code}`} description={`${guest?.firstName} ${guest?.lastName} · ${nightsOf(res)} nights · departs ${fmtDate(res.checkOut)}`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" icon={LogIn} loading={act.pending} onClick={submit}>Complete check-in</Button></>}>
      <div className="stack" style={{ gap: 14 }}>
        {assignedStatus !== 'available' && <FormAlert kind="warn">Assigned room {assigned.number} is <strong>{assignedStatus}</strong>. Choose a clean room of the same type.</FormAlert>}
        <FormAlert>{act.formError && !Object.keys(act.errors).length ? act.formError : ''}</FormAlert>
        <Select label="Room" value={roomId} error={act.errors.roomId} onChange={(e) => setRoomId(e.target.value)}
          options={candidates.map((r) => ({ value: r.id, label: `${r.number} — ${roomStatus(data.raw, r)}` }))} />
        <p className="subtle" style={{ fontSize: 12 }}>ID document on file: {guest?.idDocument || 'not recorded'} (fictional). Check-in creates a Stay record and opens the guest folio.</p>
      </div>
    </Modal>
  );
}

export function CheckOutModal({ res, onClose }) {
  const data = useData();
  const act = useAction();
  const [showInvoice, setShowInvoice] = useState(null);
  const invoice = data.invoices.find((i) => i.reservationId === res.id);
  const totals = invoice ? invoiceTotals(data.raw, invoice) : null;
  const room = data.idx.room[res.roomId];
  const early = res.checkOut > todayISO();
  const submit = async () => {
    const r = await act.run(() => api.checkOut(res.id), { success: `${res.code} checked out`, successMsg: `Room ${room.number} set to dirty; cleaning task created.` });
    if (r.ok) setShowInvoice(r.result.invoice.id);
  };
  if (showInvoice) return <InvoiceModal invoiceId={showInvoice} onClose={onClose} />;
  return (
    <Modal open size="sm" title={`Check out ${res.code}?`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Not yet</Button><Button variant="primary" icon={LogOut} loading={act.pending} onClick={submit}>Check out</Button></>}>
      <div className="stack" style={{ gap: 12 }}>
        {early && <FormAlert kind="warn">Early departure: booked until {fmtDate(res.checkOut)}. Booked nights remain chargeable under the rate terms.</FormAlert>}
        {totals && totals.balance > 0 ? (
          <FormAlert kind="warn">Outstanding balance <strong>{fmtMoney(totals.balance)}</strong>. You can settle it now from the invoice, or check out and leave the invoice open for payment.</FormAlert>
        ) : (
          <FormAlert kind="info">Folio is settled.</FormAlert>
        )}
        <p className="muted">Checking out closes the stay, issues invoice {invoice?.number}, sets room {room.number} to <strong>dirty</strong> and creates a high-priority housekeeping task.</p>
        {invoice && <Button variant="outline" icon={CreditCard} onClick={() => setShowInvoice(invoice.id)}>Open invoice / take payment first</Button>}
      </div>
    </Modal>
  );
}

/* ═════════ Service charge form ═════════ */
export function ChargeModal({ reservationId, onClose }) {
  const data = useData();
  const act = useAction();
  const inHouse = data.reservations.filter((r) => r.status === 'checked_in');
  const [f, setF] = useState({ reservationId: reservationId || '', category: '', description: '', quantity: 1, unitPrice: '' });
  const cents = toCents(f.unitPrice);
  const total = Number.isFinite(cents) && Number(f.quantity) > 0 ? cents * Number(f.quantity) : 0;
  const submit = async () => {
    const r = await act.run(
      () => api.postCharge({ ...f, quantity: Number(f.quantity), unitPrice: Number.isFinite(cents) ? cents : NaN }),
      { success: 'Charge posted', successMsg: `${fmtMoney(total)} added to ${data.idx.reservation[f.reservationId]?.code}. Invoice updated.` },
    );
    if (r.ok) onClose();
  };
  return (
    <Modal open title="Post service charge" description="Charges can only be posted to in-house guests and update the folio immediately." onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" loading={act.pending} onClick={submit}>Post {total ? fmtMoney(total) : 'charge'}</Button></>}>
      <div className="form-grid">
        <Select className="span-2" label="In-house reservation" required value={f.reservationId} placeholder="Select guest / room" error={act.errors.reservationId} disabled={!!reservationId}
          options={inHouse.map((r) => ({ value: r.id, label: `${r.code} · Room ${data.idx.room[r.roomId]?.number} · ${data.guestName(r.guestId)}` }))} onChange={(e) => setF({ ...f, reservationId: e.target.value })} />
        <Select label="Category" required value={f.category} placeholder="Select category" error={act.errors.category}
          options={Object.entries(CHARGE_CATEGORIES).map(([value, label]) => ({ value, label }))} onChange={(e) => setF({ ...f, category: e.target.value })} />
        <Input label="Description" required value={f.description} maxLength={120} error={act.errors.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="e.g. Dinner — Riverside Grill" />
        <Input label="Quantity" type="number" min={1} max={99} required value={f.quantity} error={act.errors.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} />
        <Input label="Unit price (KES)" inputMode="decimal" required value={f.unitPrice} error={act.errors.unitPrice} onChange={(e) => setF({ ...f, unitPrice: e.target.value })} placeholder="0.00" />
      </div>
    </Modal>
  );
}

/* ═════════ Invoice + simulated payment ═════════ */
export function InvoiceModal({ invoiceId, onClose }) {
  const data = useData();
  const { user, can } = useAuth();
  const act = useAction();
  const inv = data.invoices.find((i) => i.id === invoiceId);
  const [pay, setPay] = useState(null);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  useEffect(() => {
    if (inv && pay === null) setPay({ amount: '', method: user.role === 'guest' ? 'card_sim' : 'cash', reference: '' });
  }, [inv, pay, user.role]);
  if (!inv) return null;
  const res = data.idx.reservation[inv.reservationId];
  const guest = data.idx.guest[res?.guestId];
  const room = data.idx.room[res?.roomId];
  const t = invoiceTotals(data.raw, inv);
  const payments = data.payments.filter((p) => p.invoiceId === inv.id);
  const canPay = inv.status !== 'void' && t.balance > 0 && (can('payment.record') || can('payment.pay_own'));
  const methods = Object.entries(PAYMENT_METHODS).filter(([k]) => user.role !== 'guest' || k !== 'cash');

  const submitPay = async () => {
    const cents = toCents(pay.amount);
    const r = await act.run(() => api.recordPayment({ invoiceId: inv.id, amount: Number.isFinite(cents) ? cents : NaN, method: pay.method, reference: pay.reference }), {
      success: 'Payment recorded (simulated)',
      successMsg: `${fmtMoney(cents)} applied to ${inv.number}.`,
    });
    if (r.ok) setPay({ amount: '', method: pay.method, reference: '' });
  };

  return (
    <>
      <Modal open size="lg" title={`Invoice ${inv.number}`} description={`${res?.code} · ${guest ? `${guest.firstName} ${guest.lastName}` : ''}`} onClose={onClose}
        footer={
          <>
            {can('invoice.manage') && user.role === 'manager' && inv.status !== 'void' && t.paid === 0 && res?.status !== 'checked_in' && <Button variant="danger" onClick={() => setVoidOpen(true)}>Void invoice</Button>}
            <Button icon={Printer} onClick={() => window.print()}>Print</Button>
            <Button variant="primary" onClick={onClose}>Done</Button>
          </>
        }>
        <div className="invoice stack">
          <div className="inv-head">
            <div>
              <strong style={{ fontSize: 18 }}>{data.hotel.name}</strong>
              <div className="muted" style={{ fontSize: 13 }}>{data.hotel.address}<br />{data.hotel.phone} · {data.hotel.email}</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <StatusBadge status={inv.status} />
              <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>
                Issued {inv.issuedAt ? fmtDateTime(inv.issuedAt) : '— (guest in house)'}
                <br />Room {room?.number} · {fmtDate(res?.checkIn)} → {fmtDate(res?.checkOut)}
              </div>
            </div>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Description</th><th className="text-right">Qty</th><th className="text-right">Unit</th><th className="text-right">Amount</th></tr></thead>
              <tbody>
                {t.lines.map((l) => (
                  <tr key={l.key}>
                    <td>{l.description}{l.category && <div className="cell-sub">{CHARGE_CATEGORIES[l.category]}</div>}</td>
                    <td className="text-right mono">{l.quantity}</td>
                    <td className="text-right mono">{fmtMoney(l.unitPrice)}</td>
                    <td className="text-right mono">{fmtMoney(l.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="totals">
            <div><span className="muted">Subtotal</span><span className="mono">{fmtMoney(t.subtotal)}</span></div>
            <div><span className="muted">VAT {t.taxRate}%</span><span className="mono">{fmtMoney(t.tax)}</span></div>
            <div className="grand"><span>Total</span><span className="mono">{fmtMoney(t.total)}</span></div>
            <div><span className="muted">Paid</span><span className="mono">− {fmtMoney(t.paid)}</span></div>
            <div><strong>Balance due</strong><strong className="mono">{fmtMoney(t.balance)}</strong></div>
          </div>
          <div>
            <strong>Payments</strong>
            {payments.length === 0 ? <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>No payments recorded.</p> : (
              <table className="table" style={{ marginTop: 6 }}>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id}><td>{fmtDateTime(p.createdAt)}</td><td>{PAYMENT_METHODS[p.method]}</td><td className="muted mono">{p.reference}</td><td><StatusBadge status={p.status} /></td><td className="text-right mono">{fmtMoney(p.amount)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {canPay && pay && (
            <div className="card card-pad no-print" style={{ background: 'var(--surface-2)' }}>
              <div className="spread" style={{ marginBottom: 12 }}>
                <strong>Record payment</strong>
                <span className="subtle" style={{ fontSize: 12 }}>Simulated — no real card or mobile-money processing</span>
              </div>
              <div className="form-grid">
                <Input label="Amount (KES)" inputMode="decimal" value={pay.amount} error={act.errors.amount} placeholder={centsToInput(t.balance)} onChange={(e) => setPay({ ...pay, amount: e.target.value })}
                  hint={<button type="button" className="btn-ghost" style={{ background: 'none', border: 0, color: 'var(--brand-accent)', cursor: 'pointer', padding: 0, font: 'inherit' }} onClick={() => setPay({ ...pay, amount: centsToInput(t.balance) })}>Pay full balance</button>} />
                <Select label="Method" value={pay.method} error={act.errors.method} options={methods.map(([value, label]) => ({ value, label }))} onChange={(e) => setPay({ ...pay, method: e.target.value })} />
                <Input className="span-2" label="Reference (optional)" value={pay.reference} maxLength={40} onChange={(e) => setPay({ ...pay, reference: e.target.value })} placeholder="Auto-generated if empty" />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
                <Button variant="primary" icon={CreditCard} loading={act.pending} onClick={submitPay}>Record payment</Button>
              </div>
            </div>
          )}
        </div>
      </Modal>
      <ConfirmDialog open={voidOpen} danger title={`Void ${inv.number}?`} message="Voided invoices are excluded from receivables. This action is audited." confirmLabel="Void invoice" loading={act.pending}
        onClose={() => setVoidOpen(false)}
        onConfirm={async () => { const r = await act.run(() => api.voidInvoice(inv.id, { reason: voidReason }), { success: `${inv.number} voided` }); if (r.ok) setVoidOpen(false); }}>
        <Textarea label="Reason" required value={voidReason} error={act.errors.reason} onChange={(e) => setVoidReason(e.target.value)} />
      </ConfirmDialog>
    </>
  );
}

/* ═════════ Guest profile form ═════════ */
export function GuestModal({ guest, onClose, onSaved, self = false }) {
  const act = useAction();
  const [f, setF] = useState(() => ({ firstName: '', lastName: '', email: '', phone: '', country: 'KE', idDocument: '', vip: false, notes: '', ...(guest || {}) }));
  const submit = async () => {
    const r = await act.run(() => api.saveGuest(f, guest?.id || null), { success: guest ? 'Guest profile updated' : 'Guest profile created' });
    if (r.ok) {
      onSaved?.(r.result);
      onClose();
    }
  };
  return (
    <Modal open title={guest ? `Edit ${guest.firstName} ${guest.lastName}` : 'New guest profile'} description="Use fictional details only — no real personal data." onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" loading={act.pending} onClick={submit}>{guest ? 'Save changes' : 'Create guest'}</Button></>}>
      <GuestFields f={f} setF={setF} errors={act.errors} self={self} />
    </Modal>
  );
}
export function GuestFields({ f, setF, errors, self }) {
  return (
    <div className="form-grid">
      <Input label="First name" required value={f.firstName} error={errors.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} autoComplete="off" />
      <Input label="Last name" required value={f.lastName} error={errors.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} autoComplete="off" />
      <Input label="Email" type="email" required value={f.email} error={errors.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="off" />
      <Input label="Phone" required value={f.phone} error={errors.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="+254 700 000 000" autoComplete="off" />
      <Input label="Country (ISO code)" required maxLength={2} value={f.country} error={errors.country} onChange={(e) => setF({ ...f, country: e.target.value.toUpperCase() })} />
      {!self && <Input label="ID document ref." value={f.idDocument} maxLength={40} onChange={(e) => setF({ ...f, idDocument: e.target.value })} hint="Fictional reference only" />}
      {!self && <Textarea className="span-2" label="Preferences / notes" value={f.notes} maxLength={500} onChange={(e) => setF({ ...f, notes: e.target.value })} />}
      {!self && <Checkbox label="VIP guest" checked={!!f.vip} onChange={(e) => setF({ ...f, vip: e.target.checked })} />}
    </div>
  );
}
