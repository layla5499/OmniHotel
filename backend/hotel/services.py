"""
OmniHotel business rules (server-side source of truth).

Every state-changing operation runs inside a transaction and locks the tenant's Hotel row
(`SELECT ... FOR UPDATE`) first, which serialises booking-affecting writes per hotel. The PostgreSQL
exclusion constraint `no_double_booking` is the final guarantee against overlapping reservations.

Functions take the acting `user` first and already-typed input (dates, Decimals, ints) produced by the
input serializers; they raise `Invalid` (400, field errors), `Conflict` (409), `PermissionDenied` (403)
or `NotFound` (404).
"""
from __future__ import annotations

import math
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.db.models import Count, Sum
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied

from accounts.models import User
from accounts.permissions import can

from .exceptions import Conflict, Invalid
from .models import (
    AuditLog, CancellationPolicy, Charge, Guest, Hotel, HousekeepingTask, Invoice, MaintenanceBlock, Payment,
    RatePlan, Reservation, Room, RoomType, Stay,
)

MAX_NIGHTS = 30
MAX_CHARGE = Decimal('1000000.00')
CENT = Decimal('0.01')
R = Reservation.Status
HK = HousekeepingTask


# ── helpers ──────────────────────────────────────────────────────────────────
def today() -> date:
    return timezone.localdate()


def money(value) -> Decimal:
    return Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


def pct_of(amount, pct) -> Decimal:
    return money(Decimal(amount) * Decimal(pct) / Decimal(100))


def label(value: str) -> str:
    return value.replace('_', ' ')


def require(user, perm):
    if not can(user, perm):
        raise PermissionDenied()


def require_any(user, perms):
    if not any(can(user, p) for p in perms):
        raise PermissionDenied()


def lock_hotel(user) -> Hotel:
    return Hotel.objects.select_for_update().get(pk=user.hotel_id)


def own(model, user, pk, what='Record', lock=False):
    """Fetch a record of the caller's hotel. Other hotels' records are reported as not found."""
    qs = model.objects.filter(hotel_id=user.hotel_id)
    if lock:
        qs = qs.select_for_update()
    obj = qs.filter(pk=pk).first() if str(pk).isdigit() else None
    if obj is None:
        raise NotFound(f'{what} not found.')
    return obj


def audit(user, action, entity, entity_id, detail, request=None, hotel_id=None):
    ip = None
    if request is not None:
        ip = (request.META.get('HTTP_X_REAL_IP') or request.META.get('REMOTE_ADDR') or '')[:45] or None
    AuditLog.objects.create(
        hotel_id=hotel_id or getattr(user, 'hotel_id', None), user=user if getattr(user, 'pk', None) else None,
        action=action, entity=entity, entity_id=str(entity_id or ''), detail=str(detail)[:300], ip_address=ip,
    )


def guest_for_user(user) -> Guest | None:
    return Guest.objects.filter(user=user, hotel_id=user.hotel_id).first()


def validate_stay_dates(check_in, check_out, *, allow_past=False) -> dict:
    e = {}
    if not isinstance(check_in, date):
        e['check_in'] = ['Select a valid arrival date.']
    if not isinstance(check_out, date):
        e['check_out'] = ['Select a valid departure date.']
    if 'check_in' not in e and not allow_past and check_in < today():
        e['check_in'] = ['Arrival date cannot be in the past.']
    if 'check_in' not in e and 'check_out' not in e:
        if check_out <= check_in:
            e['check_out'] = ['Departure must be after arrival.']
        elif (check_out - check_in).days > MAX_NIGHTS:
            e['check_out'] = [f'Stays are limited to {MAX_NIGHTS} nights.']
    return e


# ── availability primitives ──────────────────────────────────────────────────
def live_blocks(room_ids, start: date, end_excl: date):
    """Scheduled maintenance blocks (inclusive end) overlapping [start, end_excl)."""
    return MaintenanceBlock.objects.filter(
        room_id__in=room_ids, status=MaintenanceBlock.Status.SCHEDULED, start_date__lt=end_excl, end_date__gte=start,
    )


def room_conflicts(room_id, start: date, end_excl: date, ignore_id=None):
    qs = Reservation.objects.filter(room_id=room_id, status__in=Reservation.ACTIVE, check_in__lt=end_excl, check_out__gt=start)
    if ignore_id:
        qs = qs.exclude(pk=ignore_id)
    return qs


def is_room_bookable(room: Room, start, end_excl, ignore_id=None) -> bool:
    return (
        room.is_active
        and not room_conflicts(room.id, start, end_excl, ignore_id).exists()
        and not live_blocks([room.id], start, end_excl).exists()
    )


def open_stay_for_room(room_id):
    return Stay.objects.filter(room_id=room_id, status=Stay.Status.IN_HOUSE).first()


def room_status_map(hotel_id, on: date | None = None) -> dict:
    """Derived operational status for every room of a hotel on a date (one query per concern)."""
    on = on or today()
    rooms = list(Room.objects.filter(hotel_id=hotel_id))
    blocked = set(live_blocks([r.id for r in rooms], on, on + timedelta(days=1)).values_list('room_id', flat=True))
    occupied = set(Stay.objects.filter(hotel_id=hotel_id, status=Stay.Status.IN_HOUSE).values_list('room_id', flat=True))
    out = {}
    for r in rooms:
        if not r.is_active:
            s = 'inactive'
        elif r.id in blocked:
            s = 'maintenance'
        elif r.id in occupied:
            s = 'occupied'
        elif r.housekeeping_status == Room.Housekeeping.DIRTY:
            s = 'dirty'
        elif r.housekeeping_status == Room.Housekeeping.IN_PROGRESS:
            s = 'cleaning'
        else:
            s = 'available'
        out[r.id] = s
    return out


def block_display_status(block: MaintenanceBlock, on: date | None = None) -> str:
    on = on or today()
    if block.status != MaintenanceBlock.Status.SCHEDULED:
        return block.status
    if block.start_date <= on <= block.end_date:
        return 'active'
    if on > block.end_date:
        return 'expired'
    return 'scheduled'


# ── F03 quotes & availability ───────────────────────────────────────────────
def quote(plan: RatePlan, check_in: date, check_out: date) -> dict:
    nights = (check_out - check_in).days
    hotel = plan.hotel
    subtotal = money(plan.nightly_rate * nights)
    tax = pct_of(subtotal, hotel.tax_rate)
    policy = plan.cancellation_policy
    return {
        'rate_plan_id': plan.id, 'nights': nights, 'nightly_rate': plan.nightly_rate, 'subtotal': subtotal,
        'tax_rate': hotel.tax_rate, 'tax': tax, 'total': subtotal + tax, 'currency': hotel.currency,
        'min_nights': plan.min_nights, 'eligible': nights >= plan.min_nights,
        'cancellation_policy': {
            'id': policy.id, 'name': policy.name, 'free_cancel_hours': policy.free_cancel_hours,
            'fee_type': policy.fee_type, 'fee_value': policy.fee_value, 'description': policy.description,
        },
    }


def search_availability(user, *, check_in, check_out, adults=1, children=0, room_type_id=None, max_rate=None):
    require(user, 'availability.search')
    errors = validate_stay_dates(check_in, check_out)
    if not 1 <= adults <= 8:
        errors['adults'] = ['Adults must be between 1 and 8.']
    if not 0 <= children <= 6:
        errors['children'] = ['Children must be between 0 and 6.']
    if max_rate is not None and max_rate <= 0:
        errors['max_rate'] = ['Maximum rate must be a positive number.']
    if errors:
        raise Invalid(errors)

    party = adults + children
    types = RoomType.objects.filter(hotel_id=user.hotel_id, is_active=True)
    if room_type_id:
        types = types.filter(pk=room_type_id)
    results = []
    for t in types:
        rooms = list(t.rooms.filter(is_active=True).order_by('number'))
        room_ids = [r.id for r in rooms]
        blocked = set(live_blocks(room_ids, check_in, check_out).values_list('room_id', flat=True))
        booked = set(
            Reservation.objects.filter(room_id__in=room_ids, status__in=Reservation.ACTIVE, check_in__lt=check_out, check_out__gt=check_in)
            .values_list('room_id', flat=True)
        )
        free = [r for r in rooms if r.id not in blocked and r.id not in booked]
        plans = t.rate_plans.filter(is_active=True).select_related('hotel', 'cancellation_policy')
        if max_rate is not None:
            plans = plans.filter(nightly_rate__lte=max_rate)
        plan_rows = [
            {'id': p.id, 'code': p.code, 'name': p.name, 'includes_breakfast': p.includes_breakfast, 'quote': quote(p, check_in, check_out)}
            for p in plans
        ]
        if not plan_rows:
            continue
        results.append({
            'room_type': {'id': t.id, 'code': t.code, 'name': t.name, 'capacity': t.capacity, 'beds': t.beds,
                          'size_sqm': t.size_sqm, 'description': t.description, 'base_rate': t.base_rate},
            'capacity_ok': party <= t.capacity,
            'total_rooms': len(rooms),
            'blocked_rooms': len(blocked),
            'available_count': len(free),
            'available_rooms': [{'id': r.id, 'number': r.number, 'floor': r.floor} for r in free],
            'plans': plan_rows,
        })
    return {'check_in': check_in, 'check_out': check_out, 'nights': (check_out - check_in).days, 'adults': adults,
            'children': children, 'results': results}


def quote_for(user, *, rate_plan_id, check_in, check_out):
    require_any(user, ['availability.search'])
    errors = validate_stay_dates(check_in, check_out)
    plan = RatePlan.objects.select_related('hotel', 'cancellation_policy').filter(
        pk=rate_plan_id, hotel_id=user.hotel_id, is_active=True).first()
    if not plan:
        errors['rate_plan_id'] = ['Select a valid rate plan.']
    if errors:
        raise Invalid(errors)
    return quote(plan, check_in, check_out)


# ── invoices ─────────────────────────────────────────────────────────────────
def invoice_lines(inv: Invoice) -> list[dict]:
    res = inv.reservation
    if res.status == R.CANCELLED:
        if res.cancellation_fee > 0:
            return [{'kind': 'cancellation', 'description': f'Cancellation fee — {res.code}', 'quantity': 1,
                     'unit_price': res.cancellation_fee, 'amount': res.cancellation_fee}]
        return []
    n = res.nights
    lines = [{
        'kind': 'room',
        'description': f"{res.room_type.name} · {res.rate_plan.name} · {n} night{'s' if n != 1 else ''}",
        'quantity': n, 'unit_price': res.nightly_rate, 'amount': money(res.nightly_rate * n),
    }]
    for c in res.charges.filter(is_void=False).order_by('posted_at'):
        lines.append({'kind': 'charge', 'charge_id': c.id, 'category': c.category, 'description': c.description,
                      'quantity': c.quantity, 'unit_price': c.unit_price, 'amount': c.amount})
    return lines


def refresh_invoice(inv: Invoice | None) -> Invoice | None:
    """Recompute denormalised totals and derive the status (unless void)."""
    if inv is None:
        return None
    inv.reservation.refresh_from_db()
    hotel = inv.hotel
    subtotal = sum((l['amount'] for l in invoice_lines(inv)), Decimal('0.00'))
    inv.tax_rate = hotel.tax_rate
    inv.subtotal = money(subtotal)
    inv.tax_amount = pct_of(subtotal, hotel.tax_rate)
    inv.total = inv.subtotal + inv.tax_amount
    inv.amount_paid = money(inv.payments.filter(status=Payment.Status.SUCCEEDED).aggregate(s=Sum('amount'))['s'] or 0)
    if inv.status != Invoice.Status.VOID:
        if inv.total > 0 and inv.amount_paid >= inv.total:
            inv.status = Invoice.Status.PAID
        elif inv.amount_paid > 0:
            inv.status = Invoice.Status.PARTIALLY_PAID
        elif inv.reservation.status == R.CHECKED_IN:
            inv.status = Invoice.Status.OPEN
        else:
            inv.status = Invoice.Status.ISSUED
    inv.save()
    return inv


def _next_invoice_number(hotel_id) -> str:
    numbers = Invoice.objects.filter(hotel_id=hotel_id).values_list('number', flat=True)
    top = max([int(n.split('-')[-1]) for n in numbers if n.split('-')[-1].isdigit()] or [5000])
    return f'INV-{top + 1}'


def ensure_invoice(user, res: Reservation, request=None) -> Invoice:
    inv = Invoice.objects.filter(reservation=res).first()
    if inv is None:
        inv = Invoice.objects.create(hotel_id=res.hotel_id, reservation=res, number=_next_invoice_number(res.hotel_id))
        audit(user, 'invoice.create', 'Invoice', inv.id, f'{inv.number} opened for {res.code}', request)
    return inv


def _next_reservation_code(hotel: Hotel) -> str:
    prefix = f'{hotel.reservation_prefix}-'
    codes = Reservation.objects.filter(hotel=hotel, code__startswith=prefix).values_list('code', flat=True)
    top = max([int(c[len(prefix):]) for c in codes if c[len(prefix):].isdigit()] or [1000])
    return f'{prefix}{top + 1}'


# ── F04 / F03 reservations ──────────────────────────────────────────────────
@transaction.atomic
def create_reservation(user, data: dict, request=None) -> Reservation:
    is_guest = user.role == User.Role.GUEST
    require(user, 'reservation.create_own' if is_guest else 'reservation.create')
    hotel = lock_hotel(user)
    check_in, check_out = data.get('check_in'), data.get('check_out')
    adults, children = data.get('adults', 1), data.get('children', 0) or 0
    errors = validate_stay_dates(check_in, check_out)
    plan = RatePlan.objects.select_related('room_type').filter(pk=data.get('rate_plan_id'), hotel=hotel, is_active=True).first()
    if not plan:
        errors['rate_plan_id'] = ['Select a valid rate plan.']
    if not 1 <= adults <= 8:
        errors['adults'] = ['Adults must be between 1 and 8.']
    if not 0 <= children <= 6:
        errors['children'] = ['Children must be between 0 and 6.']
    if plan and adults + children > plan.room_type.capacity:
        errors['adults'] = [f'{plan.room_type.name} sleeps a maximum of {plan.room_type.capacity} guests.']
    if plan and 'check_in' not in errors and 'check_out' not in errors and (check_out - check_in).days < plan.min_nights:
        errors['check_out'] = [f'{plan.name} requires a minimum stay of {plan.min_nights} nights.']

    if is_guest:
        guest = guest_for_user(user)
        if guest is None:
            raise Invalid({}, 'Complete your guest profile before booking.')
    else:
        guest = Guest.objects.filter(pk=data.get('guest_id'), hotel=hotel).first() if data.get('guest_id') else None
        if guest is None:
            errors['guest_id'] = ['Select or create a guest profile.']
    if errors:
        raise Invalid(errors)

    if data.get('room_id'):
        room = Room.objects.filter(pk=data['room_id'], hotel=hotel).first()
        if room is None or room.room_type_id != plan.room_type_id or not room.is_active:
            raise Invalid({'room_id': ['Room does not match the selected room type.']})
        if live_blocks([room.id], check_in, check_out).exists():
            raise Conflict(f'Room {room.number} is blocked for maintenance during these dates.', {'room_id': ['Room under maintenance.']})
        clash = list(room_conflicts(room.id, check_in, check_out).values_list('code', flat=True))
        if clash:
            raise Conflict(f"Room {room.number} is already booked ({', '.join(clash)}). Double booking is not allowed.",
                           {'room_id': ['Already booked for these dates.']})
    else:
        room = next((r for r in Room.objects.filter(hotel=hotel, room_type=plan.room_type, is_active=True).order_by('number')
                     if is_room_bookable(r, check_in, check_out)), None)
        if room is None:
            raise Conflict(f'No {plan.room_type.name} rooms are available for these dates any more. Please search again.')

    status = R.CONFIRMED if is_guest or data.get('status') != R.PENDING else R.PENDING
    res = Reservation.objects.create(
        hotel=hotel, code=_next_reservation_code(hotel), guest=guest, room=room, room_type=plan.room_type, rate_plan=plan,
        check_in=check_in, check_out=check_out, adults=adults, children=children, status=status,
        nightly_rate=plan.nightly_rate, source=Reservation.Source.WEBSITE if is_guest else (data.get('source') or Reservation.Source.DIRECT),
        notes=(data.get('notes') or '').strip()[:500], created_by=user,
    )
    audit(user, 'reservation.create', 'Reservation', res.id, f'{res.code} created for room {room.number} ({check_in} → {check_out})', request)
    return res


@transaction.atomic
def update_reservation(user, pk, data: dict, request=None) -> Reservation:
    require(user, 'reservation.update')
    hotel = lock_hotel(user)
    res = own(Reservation, user, pk, 'Reservation', lock=True)
    in_house = res.status == R.CHECKED_IN
    if res.status not in (R.PENDING, R.CONFIRMED) and not (in_house and 'check_out' in data):
        raise Conflict(f'A {label(res.status)} reservation cannot be edited.')
    check_in = res.check_in if in_house else data.get('check_in', res.check_in)
    check_out = data.get('check_out', res.check_out)
    errors = validate_stay_dates(check_in, check_out, allow_past=in_house or check_in == res.check_in)
    room_id = res.room_id if in_house else data.get('room_id', res.room_id)
    room = Room.objects.select_related('room_type').filter(pk=room_id, hotel=hotel).first()
    if room is None:
        errors['room_id'] = ['Select a valid room.']
    adults = data.get('adults', res.adults)
    children = data.get('children', res.children)
    if not 1 <= adults <= 8:
        errors['adults'] = ['Adults must be between 1 and 8.']
    elif room and adults + children > room.room_type.capacity:
        errors['adults'] = [f'Room {room.number} sleeps a maximum of {room.room_type.capacity}.']
    if errors:
        raise Invalid(errors)
    if live_blocks([room.id], check_in, check_out).exists():
        raise Conflict(f'Room {room.number} is blocked for maintenance in that period.', {'room_id': ['Under maintenance.']})
    clash = list(room_conflicts(room.id, check_in, check_out, res.id).values_list('code', flat=True))
    if clash:
        raise Conflict(f"Room {room.number} is already booked ({', '.join(clash)}).", {'room_id': ['Already booked for these dates.']})

    changes = []
    if room.id != res.room_id:
        changes.append(f'room → {room.number}')
    if check_in != res.check_in or check_out != res.check_out:
        changes.append(f'dates → {check_in} – {check_out}')
    if room.room_type_id != res.room_type_id:
        plan = (RatePlan.objects.filter(room_type=room.room_type, code='BAR', is_active=True).first()
                or RatePlan.objects.filter(room_type=room.room_type, is_active=True).first())
        if plan is None:
            raise Conflict(f'Room type {room.room_type.code} has no active rate plan.')
        res.rate_plan, res.nightly_rate, res.room_type = plan, plan.nightly_rate, room.room_type
        changes.append(f'rate → {plan.name}')
    res.room, res.check_in, res.check_out, res.adults, res.children = room, check_in, check_out, adults, children
    if 'notes' in data:
        res.notes = (data.get('notes') or '').strip()[:500]
    res.save()
    if in_house:
        Stay.objects.filter(reservation=res, status=Stay.Status.IN_HOUSE).update(room=room)
    refresh_invoice(Invoice.objects.filter(reservation=res).first())
    audit(user, 'reservation.update', 'Reservation', res.id, f"{res.code} updated: {', '.join(changes) or 'details'}", request)
    return res


@transaction.atomic
def confirm_reservation(user, pk, request=None) -> Reservation:
    require(user, 'reservation.update')
    lock_hotel(user)
    res = own(Reservation, user, pk, 'Reservation', lock=True)
    if res.status != R.PENDING:
        raise Conflict('Only pending reservations can be confirmed.')
    if room_conflicts(res.room_id, res.check_in, res.check_out, res.id).exists() or live_blocks([res.room_id], res.check_in, res.check_out).exists():
        raise Conflict('The assigned room is no longer free for these dates. Move the reservation to another room first.')
    res.status = R.CONFIRMED
    res.save(update_fields=['status', 'updated_at'])
    audit(user, 'reservation.confirm', 'Reservation', res.id, f'{res.code} confirmed', request)
    return res


def get_reservation_for(user, pk) -> Reservation:
    """Reservation visible to the caller: staff with reservation access, or the owning guest."""
    res = own(Reservation, user, pk, 'Reservation')
    if user.role == User.Role.GUEST:
        g = guest_for_user(user)
        if g is None or res.guest_id != g.id:
            raise NotFound('Reservation not found.')
    else:
        require_any(user, ['reservation.view', 'frontdesk.operate'])
    return res


def cancellation_quote(res: Reservation, now: datetime | None = None) -> dict:
    now = now or timezone.now()
    policy = res.rate_plan.cancellation_policy
    room_total = money(res.nightly_rate * res.nights)
    arrival = timezone.make_aware(datetime.combine(res.check_in, res.hotel.check_in_time), timezone.get_current_timezone())
    hours_before = math.floor((arrival - now).total_seconds() / 3600)
    free = policy.fee_type == CancellationPolicy.FeeType.NONE or (
        policy.free_cancel_hours > 0 and hours_before >= policy.free_cancel_hours)
    fee = Decimal('0.00')
    if not free:
        if policy.fee_type == CancellationPolicy.FeeType.PERCENT:
            fee = pct_of(room_total, policy.fee_value)
        elif policy.fee_type == CancellationPolicy.FeeType.NIGHTS:
            fee = money(res.nightly_rate * min(int(policy.fee_value), res.nights))
    if free:
        reason = ('This policy has no cancellation fee' if policy.fee_type == CancellationPolicy.FeeType.NONE
                  else f'Free cancellation (more than {policy.free_cancel_hours}h before arrival)')
    elif policy.free_cancel_hours == 0:
        reason = f'{policy.name} rate — cancellation is always charged'
    else:
        reason = f'Inside the {policy.free_cancel_hours}h window — {policy.name} fee applies'
    return {'policy': {'id': policy.id, 'name': policy.name, 'free_cancel_hours': policy.free_cancel_hours,
                       'fee_type': policy.fee_type, 'fee_value': policy.fee_value},
            'room_total': room_total, 'fee': fee, 'free': free, 'hours_before': hours_before, 'reason': reason}


def cancel_preview(user, pk) -> dict:
    res = get_reservation_for(user, pk)
    return cancellation_quote(res)


@transaction.atomic
def cancel_reservation(user, pk, reason: str, request=None) -> dict:
    is_guest = user.role == User.Role.GUEST
    require(user, 'reservation.cancel_own' if is_guest else 'reservation.cancel')
    lock_hotel(user)
    res = get_reservation_for(user, pk)
    res = Reservation.objects.select_for_update().get(pk=res.pk)
    if res.status not in (R.PENDING, R.CONFIRMED):
        raise Conflict('Guest is already checked in — use check-out instead.' if res.status == R.CHECKED_IN
                       else f'A {label(res.status)} reservation cannot be cancelled.')
    reason = (reason or '').strip()
    if len(reason) < 3:
        raise Invalid({'reason': ['Please give a short reason (min. 3 characters).']})
    q = cancellation_quote(res)
    res.status = R.CANCELLED
    res.cancelled_at = timezone.now()
    res.cancellation_fee = q['fee']
    res.cancellation_reason = reason[:300]
    res.save()
    inv = Invoice.objects.filter(reservation=res).first()
    if q['fee'] > 0:
        inv = ensure_invoice(user, res, request)
        inv.issued_at = res.cancelled_at
        refresh_invoice(inv)
    elif inv:
        inv.status = Invoice.Status.VOID
        inv.void_reason = 'Reservation cancelled without fee'
        refresh_invoice(inv)
    audit(user, 'reservation.cancel', 'Reservation', res.id,
          f"{res.code} cancelled ({'no fee' if q['free'] else 'fee ' + str(q['fee'])}); room released", request)
    return {'reservation': res, 'fee': q['fee'], 'invoice': inv}


@transaction.atomic
def mark_no_show(user, pk, request=None) -> Reservation:
    require(user, 'frontdesk.operate')
    res = own(Reservation, user, pk, 'Reservation', lock=True)
    if res.status != R.CONFIRMED:
        raise Conflict('Only confirmed reservations can be marked as no-show.')
    if res.check_in > today():
        raise Conflict('A reservation cannot be a no-show before its arrival date.')
    res.status = R.NO_SHOW
    res.save(update_fields=['status', 'updated_at'])
    audit(user, 'reservation.no_show', 'Reservation', res.id, f'{res.code} marked no-show; room released', request)
    return res


# ── F06 check-in / check-out ────────────────────────────────────────────────
@transaction.atomic
def check_in(user, pk, room_id=None, request=None) -> dict:
    require(user, 'frontdesk.operate')
    hotel = lock_hotel(user)
    res = own(Reservation, user, pk, 'Reservation', lock=True)
    t = today()
    if res.status == R.CHECKED_IN:
        raise Conflict(f'{res.code} is already checked in.')
    if res.status == R.PENDING:
        raise Conflict('Confirm the reservation before check-in.')
    if res.status != R.CONFIRMED:
        raise Conflict(f'A {label(res.status)} reservation cannot be checked in.')
    if res.check_in > t:
        raise Conflict(f'Arrival is scheduled for {res.check_in}. Early check-in is only possible on the arrival date.')
    if res.check_out <= t:
        raise Conflict('The departure date has already passed. Update the dates first.')

    if room_id and int(room_id) != res.room_id:
        target = Room.objects.filter(pk=room_id, hotel=hotel).first()
        if target is None or target.room_type_id != res.room_type_id:
            raise Invalid({'room_id': ['Choose a room of the booked type.']})
        if not is_room_bookable(target, t, res.check_out, res.id):
            raise Conflict(f'Room {target.number} is not free for the rest of this stay.', {'room_id': ['Not available.']})
        res.room = target
    room = Room.objects.select_for_update().get(pk=res.room_id)
    if live_blocks([room.id], t, t + timedelta(days=1)).exists():
        raise Conflict(f'Room {room.number} is under maintenance. Assign another room.', {'room_id': ['Under maintenance.']})
    if open_stay_for_room(room.id):
        raise Conflict(f'Room {room.number} is still occupied. Assign another room.', {'room_id': ['Occupied.']})
    if room.housekeeping_status != Room.Housekeeping.CLEAN:
        raise Conflict(f'Room {room.number} is not clean yet ({label(room.housekeeping_status)}). Assign another room or wait for housekeeping.',
                       {'room_id': ['Not clean.']})

    res.status = R.CHECKED_IN
    res.save()
    stay = Stay.objects.create(hotel=hotel, reservation=res, room=room, checked_in_at=timezone.now(), checked_in_by=user)
    inv = refresh_invoice(ensure_invoice(user, res, request))
    audit(user, 'stay.check_in', 'Reservation', res.id, f'{res.code} checked in to room {room.number}', request)
    return {'reservation': res, 'stay': stay, 'invoice': inv}


@transaction.atomic
def check_out(user, pk, request=None) -> dict:
    require(user, 'frontdesk.operate')
    lock_hotel(user)
    res = own(Reservation, user, pk, 'Reservation', lock=True)
    if res.status != R.CHECKED_IN:
        raise Conflict('Only checked-in guests can be checked out.')
    now = timezone.now()
    room = Room.objects.select_for_update().get(pk=res.room_id)
    res.status = R.CHECKED_OUT
    res.save(update_fields=['status', 'updated_at'])
    Stay.objects.filter(reservation=res, status=Stay.Status.IN_HOUSE).update(
        status=Stay.Status.COMPLETED, checked_out_at=now, checked_out_by=user, updated_at=now)
    # Core rule: check-out triggers cleaning status + a departure-clean task.
    room.housekeeping_status = Room.Housekeeping.DIRTY
    room.save(update_fields=['housekeeping_status', 'updated_at'])
    task = HousekeepingTask.objects.filter(room=room, task_type=HK.Type.CHECKOUT_CLEAN).exclude(status=HK.Status.COMPLETED).first()
    if task is None:
        task = HousekeepingTask.objects.create(
            hotel_id=res.hotel_id, room=room, reservation=res, task_type=HK.Type.CHECKOUT_CLEAN, priority=HK.Priority.HIGH,
            due_date=today(), notes=f'Departure clean after {res.code}.')
    else:
        task.reservation, task.priority, task.status, task.started_at = res, HK.Priority.HIGH, HK.Status.PENDING, None
        task.save()
    inv = ensure_invoice(user, res, request)
    inv.issued_at = now
    refresh_invoice(inv)
    audit(user, 'stay.check_out', 'Reservation', res.id, f'{res.code} checked out of room {room.number}; room set to dirty', request)
    audit(user, 'housekeeping.create', 'HousekeepingTask', task.id, f'Auto-created departure clean for room {room.number}', request)
    return {'reservation': res, 'invoice': inv, 'task': task}


# ── F09 service charges ─────────────────────────────────────────────────────
@transaction.atomic
def post_charge(user, data: dict, request=None) -> Charge:
    require(user, 'charge.post')
    lock_hotel(user)
    errors = {}
    res = Reservation.objects.filter(pk=data.get('reservation_id'), hotel_id=user.hotel_id).first()
    if res is None:
        errors['reservation_id'] = ['Select an in-house reservation.']
    elif res.status != R.CHECKED_IN:
        errors['reservation_id'] = ['Charges can only be posted to checked-in (in-house) guests.']
    if data.get('category') not in Charge.Category.values:
        errors['category'] = ['Select a category.']
    description = (data.get('description') or '').strip()
    if len(description) < 3:
        errors['description'] = ['Description must be at least 3 characters.']
    qty = data.get('quantity')
    if not isinstance(qty, int) or not 1 <= qty <= 99:
        errors['quantity'] = ['Quantity must be a whole number from 1 to 99.']
    unit = data.get('unit_price')
    if unit is None or unit <= 0:
        errors['unit_price'] = ['Enter a positive amount (max 2 decimals).']
    elif unit > MAX_CHARGE:
        errors['unit_price'] = ['Amount exceeds the single-charge limit (KES 1,000,000).']
    if errors:
        raise Invalid(errors)
    charge = Charge.objects.create(
        hotel_id=user.hotel_id, reservation=res, category=data['category'], description=description[:120], quantity=qty,
        unit_price=money(unit), amount=money(unit * qty), posted_at=timezone.now(), posted_by=user)
    refresh_invoice(ensure_invoice(user, res, request))
    audit(user, 'charge.post', 'Charge', charge.id, f'{charge.get_category_display()} {charge.amount} posted to {res.code}', request)
    return charge


@transaction.atomic
def void_charge(user, pk, reason: str, request=None) -> Charge:
    require(user, 'charge.post')
    lock_hotel(user)
    ch = own(Charge, user, pk, 'Charge', lock=True)
    res = ch.reservation
    if ch.is_void:
        raise Conflict('Charge is already void.')
    if res.status != R.CHECKED_IN and user.role != User.Role.MANAGER:
        raise PermissionDenied('Only a manager can void charges after check-out.')
    inv = Invoice.objects.filter(reservation=res).first()
    if inv and inv.status == Invoice.Status.PAID:
        raise Conflict('The invoice is fully paid. A charge cannot be voided after full payment.')
    reason = (reason or '').strip()
    if len(reason) < 3:
        raise Invalid({'reason': ['A reason is required to void a charge.']})
    ch.is_void, ch.void_reason, ch.voided_at, ch.voided_by = True, reason[:200], timezone.now(), user
    ch.save()
    refresh_invoice(inv)
    audit(user, 'charge.void', 'Charge', ch.id, f'Charge voided on {res.code}: {reason}', request)
    return ch


# ── F10 payments (simulated) ────────────────────────────────────────────────
@transaction.atomic
def record_payment(user, data: dict, request=None) -> Payment:
    is_guest = user.role == User.Role.GUEST
    require(user, 'payment.pay_own' if is_guest else 'payment.record')
    lock_hotel(user)
    inv = Invoice.objects.select_for_update().filter(pk=data.get('invoice_id'), hotel_id=user.hotel_id).first()
    if inv is None:
        raise NotFound('Invoice not found.')
    if is_guest:
        get_reservation_for(user, inv.reservation_id)
    if inv.status == Invoice.Status.VOID:
        raise Conflict('Payments cannot be recorded against a void invoice.')
    refresh_invoice(inv)
    errors = {}
    method = data.get('method')
    if method not in Payment.Method.values or (is_guest and method == Payment.Method.CASH):
        errors['method'] = ['Select a payment method.']
    amount = data.get('amount')
    if amount is None or amount <= 0:
        errors['amount'] = ['Enter a positive amount (max 2 decimals).']
    elif amount > inv.balance:
        errors['amount'] = [f'Amount exceeds the outstanding balance ({inv.balance}).']
    if errors:
        raise Invalid(errors)
    pay = Payment.objects.create(
        hotel_id=user.hotel_id, invoice=inv, amount=money(amount), method=method,
        reference=(data.get('reference') or '').strip()[:40] or f'SIM-{timezone.now():%H%M%S%f}'[:16], created_by=user)
    refresh_invoice(inv)
    audit(user, 'payment.record', 'Payment', pay.id, f'Simulated {pay.get_method_display()} payment of {pay.amount} on {inv.number}', request)
    return pay


@transaction.atomic
def void_invoice(user, pk, reason: str, request=None) -> Invoice:
    require(user, 'invoice.manage')
    if user.role != User.Role.MANAGER:
        raise PermissionDenied('Only managers can void invoices.')
    inv = own(Invoice, user, pk, 'Invoice', lock=True)
    refresh_invoice(inv)
    if inv.amount_paid > 0:
        raise Conflict('Invoice has payments recorded and cannot be voided.')
    if inv.reservation.status == R.CHECKED_IN:
        raise Conflict('Guest is still in house. Check out before voiding.')
    reason = (reason or '').strip()
    if len(reason) < 3:
        raise Invalid({'reason': ['A reason is required.']})
    inv.status, inv.void_reason = Invoice.Status.VOID, reason[:200]
    inv.save()
    audit(user, 'invoice.void', 'Invoice', inv.id, f'{inv.number} voided: {reason}', request)
    return inv


# ── F07 housekeeping ────────────────────────────────────────────────────────
def _active_housekeeper(user, assignee_id):
    return User.objects.filter(pk=assignee_id, hotel_id=user.hotel_id, role=User.Role.HOUSEKEEPER, is_active=True).first()


@transaction.atomic
def create_task(user, data: dict, request=None) -> HousekeepingTask:
    require(user, 'housekeeping.manage')
    lock_hotel(user)
    errors = {}
    room = Room.objects.select_for_update().filter(pk=data.get('room_id'), hotel_id=user.hotel_id).first()
    if room is None:
        errors['room_id'] = ['Select a room.']
    task_type = data.get('task_type')
    if task_type not in HK.Type.values:
        errors['task_type'] = ['Select a task type.']
    if data.get('priority') not in HK.Priority.values:
        errors['priority'] = ['Select a priority.']
    due = data.get('due_date')
    if not isinstance(due, date):
        errors['due_date'] = ['Select a due date.']
    elif due < today():
        errors['due_date'] = ['Due date cannot be in the past.']
    assignee = None
    if data.get('assigned_to_id'):
        assignee = _active_housekeeper(user, data['assigned_to_id'])
        if assignee is None:
            errors['assigned_to_id'] = ['Assignee must be an active housekeeper.']
    if room and task_type in HK.Type.values and HousekeepingTask.objects.filter(room=room, task_type=task_type).exclude(status=HK.Status.COMPLETED).exists():
        errors['task_type'] = [f'Room {room.number} already has an open {label(task_type)} task.']
    if errors:
        raise Invalid(errors)
    task = HousekeepingTask.objects.create(
        hotel_id=user.hotel_id, room=room, task_type=task_type, priority=data['priority'], assigned_to=assignee,
        due_date=due, notes=(data.get('notes') or '').strip()[:300])
    if task_type in (HK.Type.CHECKOUT_CLEAN, HK.Type.DEEP_CLEAN) and room.housekeeping_status == Room.Housekeeping.CLEAN and not open_stay_for_room(room.id):
        room.housekeeping_status = Room.Housekeeping.DIRTY
        room.save(update_fields=['housekeeping_status', 'updated_at'])
    audit(user, 'housekeeping.create', 'HousekeepingTask', task.id, f'{label(task_type)} task created for room {room.number}', request)
    return task


@transaction.atomic
def assign_task(user, pk, assignee_id, request=None) -> HousekeepingTask:
    task = own(HousekeepingTask, user, pk, 'Task', lock=True)
    self_claim = user.role == User.Role.HOUSEKEEPER and assignee_id and int(assignee_id) == user.id and task.assigned_to_id is None
    if not self_claim:
        require(user, 'housekeeping.manage')
    if task.status == HK.Status.COMPLETED:
        raise Conflict('Completed tasks cannot be reassigned.')
    assignee = None
    if assignee_id:
        assignee = _active_housekeeper(user, assignee_id)
        if assignee is None:
            raise Invalid({'assigned_to_id': ['Assignee must be an active housekeeper.']})
    task.assigned_to = assignee
    task.save(update_fields=['assigned_to', 'updated_at'])
    audit(user, 'housekeeping.assign', 'HousekeepingTask', task.id,
          f"Task for room {task.room.number} → {assignee.get_full_name() if assignee else 'unassigned'}", request)
    return task


TASK_TRANSITIONS = {HK.Status.PENDING: {HK.Status.IN_PROGRESS}, HK.Status.IN_PROGRESS: {HK.Status.COMPLETED, HK.Status.PENDING}}


@transaction.atomic
def advance_task(user, pk, to: str, request=None) -> HousekeepingTask:
    require_any(user, ['housekeeping.work', 'housekeeping.manage'])
    task = own(HousekeepingTask, user, pk, 'Task', lock=True)
    if user.role == User.Role.HOUSEKEEPER and task.assigned_to_id != user.id:
        raise PermissionDenied('This task is assigned to someone else.')
    if to not in TASK_TRANSITIONS.get(task.status, set()):
        raise Conflict(f'Cannot move a {label(task.status)} task to {label(to)}.')
    room = Room.objects.select_for_update().get(pk=task.room_id)
    cleaning = task.task_type in HK.CLEANING_TYPES
    occupied = open_stay_for_room(room.id) is not None
    now = timezone.now()
    if to == HK.Status.IN_PROGRESS:
        task.started_at = now
        if cleaning and not occupied:
            room.housekeeping_status = Room.Housekeeping.IN_PROGRESS
    elif to == HK.Status.COMPLETED:
        task.completed_at = now
        if cleaning and not occupied:
            room.housekeeping_status = Room.Housekeeping.CLEAN  # Step 7: room ready for sale again
    else:
        task.started_at = None
        if cleaning and room.housekeeping_status == Room.Housekeeping.IN_PROGRESS:
            room.housekeeping_status = Room.Housekeeping.DIRTY
    task.status = to
    task.save()
    room.save(update_fields=['housekeeping_status', 'updated_at'])
    verb = {'completed': 'complete', 'in_progress': 'start'}.get(to, 'reopen')
    audit(user, f'housekeeping.{verb}', 'HousekeepingTask', task.id,
          f"Room {room.number}: task {label(to)}{' — room ready' if to == HK.Status.COMPLETED and cleaning and not occupied else ''}", request)
    return task


@transaction.atomic
def set_room_housekeeping(user, pk, value: str, request=None) -> Room:
    require(user, 'housekeeping.manage')
    room = own(Room, user, pk, 'Room', lock=True)
    if value not in (Room.Housekeeping.CLEAN, Room.Housekeeping.DIRTY):
        raise Invalid({'housekeeping_status': ['Unknown housekeeping status.']})
    room.housekeeping_status = value
    room.save(update_fields=['housekeeping_status', 'updated_at'])
    audit(user, 'room.housekeeping', 'Room', room.id, f'Room {room.number} marked {value}', request)
    return room


# ── F08 maintenance ─────────────────────────────────────────────────────────
@transaction.atomic
def save_block(user, data: dict, pk=None, request=None) -> MaintenanceBlock:
    require(user, 'maintenance.manage')
    lock_hotel(user)
    errors = {}
    room = Room.objects.filter(pk=data.get('room_id'), hotel_id=user.hotel_id).first()
    if room is None:
        errors['room_id'] = ['Select a room.']
    reason = (data.get('reason') or '').strip()
    if len(reason) < 4:
        errors['reason'] = ['Describe the reason (min. 4 characters).']
    start, end = data.get('start_date'), data.get('end_date')
    if not isinstance(start, date):
        errors['start_date'] = ['Select a start date.']
    if not isinstance(end, date):
        errors['end_date'] = ['Select an end date.']
    if 'start_date' not in errors and 'end_date' not in errors and end < start:
        errors['end_date'] = ['End date must be on or after the start date.']
    if 'end_date' not in errors and end < today():
        errors['end_date'] = ['End date cannot be in the past.']
    if errors:
        raise Invalid(errors)
    end_excl = end + timedelta(days=1)
    clash = list(room_conflicts(room.id, start, end_excl).values_list('code', flat=True))
    if clash:
        raise Conflict(f"Room {room.number} has active reservations in this period ({', '.join(clash)}). Move them to another room before blocking.",
                       {'room_id': ['Conflicts with reservations.']})
    other = live_blocks([room.id], start, end_excl)
    if pk:
        other = other.exclude(pk=pk)
    if other.exists():
        raise Conflict(f'Room {room.number} already has a maintenance block overlapping these dates.', {'start_date': ['Overlaps an existing block.']})
    if pk:
        block = own(MaintenanceBlock, user, pk, 'Maintenance block', lock=True)
        if block.status != MaintenanceBlock.Status.SCHEDULED:
            raise Conflict('Completed or cancelled blocks cannot be edited.')
        block.room, block.reason, block.start_date, block.end_date = room, reason[:200], start, end
        block.save()
        audit(user, 'maintenance.update', 'MaintenanceBlock', block.id, f'Room {room.number} block updated ({start} → {end})', request)
    else:
        block = MaintenanceBlock.objects.create(hotel_id=user.hotel_id, room=room, reason=reason[:200], start_date=start, end_date=end, created_by=user)
        audit(user, 'maintenance.create', 'MaintenanceBlock', block.id, f'Room {room.number} blocked: {block.reason}', request)
    return block


@transaction.atomic
def close_block(user, pk, to: str, request=None) -> MaintenanceBlock:
    require(user, 'maintenance.manage')
    block = own(MaintenanceBlock, user, pk, 'Maintenance block', lock=True)
    if block.status != MaintenanceBlock.Status.SCHEDULED:
        raise Conflict('This block is already closed.')
    if to not in (MaintenanceBlock.Status.COMPLETED, MaintenanceBlock.Status.CANCELLED):
        raise Invalid({}, 'Unknown transition.')
    block.status, block.completed_at = to, timezone.now()
    block.save()
    room = Room.objects.select_for_update().get(pk=block.room_id)
    queued = False
    if to == MaintenanceBlock.Status.COMPLETED and block.start_date <= today() and not open_stay_for_room(room.id):
        room.housekeeping_status = Room.Housekeeping.DIRTY  # returning from maintenance requires a clean before sale
        room.save(update_fields=['housekeeping_status', 'updated_at'])
        if not HousekeepingTask.objects.filter(room=room, task_type=HK.Type.DEEP_CLEAN).exclude(status=HK.Status.COMPLETED).exists():
            HousekeepingTask.objects.create(hotel_id=room.hotel_id, room=room, task_type=HK.Type.DEEP_CLEAN, priority=HK.Priority.NORMAL,
                                            due_date=today(), notes=f'Post-maintenance clean ({block.reason}).')
        queued = True
    audit(user, f"maintenance.{'complete' if to == 'completed' else 'cancel'}", 'MaintenanceBlock', block.id,
          f"Room {room.number} block {to}{' — deep clean queued before release' if queued else ''}", request)
    return block


# ── F12 reports ─────────────────────────────────────────────────────────────
def report(user, date_from: date, date_to: date) -> dict:
    require(user, 'dashboard.view')
    errors = {}
    if not isinstance(date_from, date):
        errors['from'] = ['Select a start date.']
    if not isinstance(date_to, date):
        errors['to'] = ['Select an end date.']
    if not errors and date_to < date_from:
        errors['to'] = ['End date must be on or after start date.']
    if not errors and (date_to - date_from).days > 366:
        errors['to'] = ['Range is limited to one year.']
    if errors:
        raise Invalid(errors)

    H = user.hotel_id
    to_excl = date_to + timedelta(days=1)
    days = [date_from + timedelta(days=i) for i in range((to_excl - date_from).days)]
    rooms = list(Room.objects.filter(hotel_id=H, is_active=True).values('id', 'room_type_id'))
    room_ids = [r['id'] for r in rooms]
    occupying = list(Reservation.objects.filter(hotel_id=H, status__in=Reservation.OCCUPYING, check_in__lt=to_excl, check_out__gt=date_from)
                     .values('room_type_id', 'check_in', 'check_out', 'nightly_rate'))
    blocks = list(MaintenanceBlock.objects.filter(hotel_id=H, room_id__in=room_ids, start_date__lt=to_excl, end_date__gte=date_from)
                  .exclude(status=MaintenanceBlock.Status.CANCELLED).values('room_id', 'start_date', 'end_date', 'status', 'completed_at'))
    tz = timezone.get_current_timezone()

    def local_day(ts):
        return timezone.localtime(ts, tz).date()

    def block_end_excl(b):
        end = b['end_date'] + timedelta(days=1)
        if b['status'] == 'completed' and b['completed_at']:
            end = min(end, local_day(b['completed_at']))
        return end

    start_dt = timezone.make_aware(datetime.combine(date_from, datetime.min.time()), tz)
    end_dt = timezone.make_aware(datetime.combine(to_excl, datetime.min.time()), tz)
    charges = list(Charge.objects.filter(hotel_id=H, is_void=False, posted_at__gte=start_dt, posted_at__lt=end_dt).values('posted_at', 'amount', 'category'))
    fees = list(Reservation.objects.filter(hotel_id=H, status=R.CANCELLED, cancellation_fee__gt=0, cancelled_at__gte=start_dt, cancelled_at__lt=end_dt)
                .values('cancelled_at', 'cancellation_fee'))
    payments = list(Payment.objects.filter(hotel_id=H, status=Payment.Status.SUCCEEDED, created_at__gte=start_dt, created_at__lt=end_dt).values('created_at', 'amount'))

    series = []
    by_type_nights, by_type_rev = {}, {}
    for d in days:
        sold = [r for r in occupying if r['check_in'] <= d < r['check_out']]
        blocked = len({b['room_id'] for b in blocks if b['start_date'] <= d < block_end_excl(b)})
        available = len(rooms) - blocked
        room_rev = sum((r['nightly_rate'] for r in sold), Decimal('0.00'))
        for r in sold:
            by_type_nights[r['room_type_id']] = by_type_nights.get(r['room_type_id'], 0) + 1
            by_type_rev[r['room_type_id']] = by_type_rev.get(r['room_type_id'], Decimal('0.00')) + r['nightly_rate']
        series.append({
            'day': d, 'sold': len(sold), 'available': available, 'blocked': blocked,
            'occupancy': round(len(sold) / available * 100, 2) if available else 0,
            'room_revenue': room_rev,
            'extras': sum((c['amount'] for c in charges if local_day(c['posted_at']) == d), Decimal('0.00')),
            'fees': sum((f['cancellation_fee'] for f in fees if local_day(f['cancelled_at']) == d), Decimal('0.00')),
            'collected': sum((p['amount'] for p in payments if local_day(p['created_at']) == d), Decimal('0.00')),
        })

    def total(key):
        return sum((x[key] for x in series), Decimal('0.00') if key not in ('sold', 'available') else 0)

    sold_n, avail_n = total('sold'), total('available')
    room_rev, extras_rev, fee_rev = total('room_revenue'), total('extras'), total('fees')
    by_category = {}
    for c in charges:
        by_category[c['category']] = by_category.get(c['category'], Decimal('0.00')) + c['amount']
    labels = dict(Charge.Category.choices)
    reservations = Reservation.objects.filter(hotel_id=H)
    status_counts = dict(
        reservations.filter(check_in__lt=to_excl, check_out__gt=date_from)
        .order_by().values('status').annotate(n=Count('id')).values_list('status', 'n')
    )
    rooms_per_type = {}
    for r in rooms:
        rooms_per_type[r['room_type_id']] = rooms_per_type.get(r['room_type_id'], 0) + 1
    outstanding = Decimal('0.00')
    for inv in Invoice.objects.filter(hotel_id=H).exclude(status=Invoice.Status.VOID).only('total', 'amount_paid'):
        outstanding += max(Decimal('0.00'), inv.total - inv.amount_paid)

    return {
        'from': date_from, 'to': date_to, 'days': len(days), 'rooms': len(rooms), 'series': series,
        'kpis': {
            'occupancy': round(sold_n / avail_n * 100, 2) if avail_n else 0,
            'sold_nights': sold_n, 'available_nights': avail_n,
            'room_revenue': room_rev, 'extras_revenue': extras_rev, 'fee_revenue': fee_rev,
            'total_revenue': room_rev + extras_rev + fee_rev,
            'collected': total('collected'),
            'adr': money(room_rev / sold_n) if sold_n else Decimal('0.00'),
            'revpar': money(room_rev / avail_n) if avail_n else Decimal('0.00'),
            'bookings': reservations.filter(created_at__gte=start_dt, created_at__lt=end_dt).count(),
            'cancellations': reservations.filter(status=R.CANCELLED, cancelled_at__gte=start_dt, cancelled_at__lt=end_dt).count(),
            'outstanding': outstanding,
        },
        'by_category': sorted([{'key': k, 'label': labels.get(k, k), 'amount': v} for k, v in by_category.items() if v > 0],
                              key=lambda x: x['amount'], reverse=True),
        'by_room_type': [
            {'key': t.id, 'label': t.name, 'nights': by_type_nights.get(t.id, 0), 'revenue': by_type_rev.get(t.id, Decimal('0.00')),
             'occupancy': round(by_type_nights.get(t.id, 0) / (rooms_per_type.get(t.id, 0) * len(days)) * 100, 2) if rooms_per_type.get(t.id) else 0}
            for t in RoomType.objects.filter(hotel_id=H)
        ],
        'status_counts': status_counts,
    }


def dashboard(user) -> dict:
    """Today's operational snapshot (front desk + housekeeping + finance)."""
    require(user, 'dashboard.view')
    H, t = user.hotel_id, today()
    status = room_status_map(H, t)
    counts = {}
    for s in status.values():
        counts[s] = counts.get(s, 0) + 1
    res = Reservation.objects.filter(hotel_id=H)
    return {
        'date': t,
        'room_status': counts,
        'arrivals_today': res.filter(check_in=t, status__in=[R.PENDING, R.CONFIRMED]).count(),
        'departures_today': res.filter(check_out=t, status=R.CHECKED_IN).count(),
        'in_house': res.filter(status=R.CHECKED_IN).count(),
        'open_housekeeping_tasks': HousekeepingTask.objects.filter(hotel_id=H).exclude(status=HK.Status.COMPLETED).count(),
        'active_maintenance_blocks': live_blocks(list(status.keys()), t, t + timedelta(days=1)).count(),
        'outstanding_balance': sum((max(Decimal('0'), i.total - i.amount_paid) for i in Invoice.objects.filter(hotel_id=H).exclude(status=Invoice.Status.VOID)), Decimal('0.00')),
    }
