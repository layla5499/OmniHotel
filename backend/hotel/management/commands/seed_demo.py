"""
Seed FICTIONAL demo data (mirrors frontend/src/services/seed.js), with dates relative to today.

    python manage.py seed_demo            # refuses if demo hotels already exist
    python manage.py seed_demo --reset    # deletes ONLY the demo hotels (NBO, MBA) and their data/users, then re-seeds

All names, emails, phone numbers and document numbers are invented. Payments are simulated.
"""
from datetime import datetime, time, timedelta
from decimal import Decimal

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from accounts.models import User
from hotel import services
from hotel.models import (
    AuditLog, CancellationPolicy, Charge, Guest, Hotel, HousekeepingTask, Invoice, MaintenanceBlock, Payment, RatePlan,
    Reservation, Room, RoomType, Stay,
)

DEMO_HOTEL_CODES = ('NBO', 'MBA')


def K(shillings):
    return Decimal(shillings).quantize(Decimal('0.01'))


class Command(BaseCommand):
    help = 'Seed fictional OmniHotel demo data (two hotels, four roles, full workflow history).'

    def add_arguments(self, parser):
        parser.add_argument('--reset', action='store_true', help='Delete the demo hotels and their data first.')

    def handle(self, *args, reset=False, **opts):
        existing = Hotel.objects.filter(code__in=DEMO_HOTEL_CODES)
        if existing.exists() and not reset:
            raise CommandError('Demo data already exists. Re-run with --reset to delete ONLY the demo hotels and seed again.')
        with transaction.atomic():
            if reset:
                self._wipe(existing)
            self._seed()
        self.stdout.write(self.style.SUCCESS('Demo data seeded. Accounts (fictional): amina.guest, brian.front, grace.hk, '
                                             'diana.manager, peter.hk, faith.front, omar.manager (other hotel).'))

    def _wipe(self, hotels):
        ids = list(hotels.values_list('id', flat=True))
        AuditLog.objects.filter(hotel_id__in=ids).delete()
        Payment.objects.filter(hotel_id__in=ids).delete()
        Invoice.objects.filter(hotel_id__in=ids).delete()
        Charge.objects.filter(hotel_id__in=ids).delete()
        HousekeepingTask.objects.filter(hotel_id__in=ids).delete()
        MaintenanceBlock.objects.filter(hotel_id__in=ids).delete()
        Stay.objects.filter(hotel_id__in=ids).delete()
        Reservation.objects.filter(hotel_id__in=ids).delete()
        Guest.objects.filter(hotel_id__in=ids).delete()
        Room.objects.filter(hotel_id__in=ids).delete()
        RatePlan.objects.filter(hotel_id__in=ids).delete()
        RoomType.objects.filter(hotel_id__in=ids).delete()
        CancellationPolicy.objects.filter(hotel_id__in=ids).delete()
        User.objects.filter(hotel_id__in=ids, is_superuser=False).delete()
        User.objects.filter(hotel_id__in=ids).update(hotel=None)
        Hotel.objects.filter(id__in=ids).delete()

    def _seed(self):
        T = services.today()
        tz = timezone.get_current_timezone()

        def d(n):
            return T + timedelta(days=n)

        def ts(day_offset, hh=10, mm=0):
            return timezone.make_aware(datetime.combine(d(day_offset), time(hh % 24, mm % 60)), tz)

        # Hotels (tenants)
        h1 = Hotel.objects.create(code='NBO', name='OmniHotel Nairobi', city='Nairobi, Kenya', address='12 Riverside Drive, Nairobi (fictional)',
                                  phone='+254 700 000 100', email='frontdesk@omnihotel-nairobi.example', tax_rate=16, reservation_prefix='OH')
        h2 = Hotel.objects.create(code='MBA', name='OmniHotel Mombasa', city='Mombasa, Kenya', address='4 Coral Way, Mombasa (fictional)',
                                  phone='+254 700 000 200', email='frontdesk@omnihotel-mombasa.example', tax_rate=16, reservation_prefix='OM')

        # Users (4 roles + a manager of another hotel for tenant-isolation tests)
        pw = settings.DEMO_PASSWORD
        U = {}
        for key, hotel, username, first, last, role in [
            ('u1', h1, 'amina.guest', 'Amina', 'Wanjiru', 'guest'),
            ('u2', h1, 'brian.front', 'Brian', 'Otieno', 'receptionist'),
            ('u3', h1, 'grace.hk', 'Grace', 'Mutua', 'housekeeper'),
            ('u4', h1, 'diana.manager', 'Diana', 'Achieng', 'manager'),
            ('u5', h1, 'peter.hk', 'Peter', 'Kamau', 'housekeeper'),
            ('u6', h1, 'faith.front', 'Faith', 'Njeri', 'receptionist'),
            ('u7', h2, 'omar.manager', 'Omar', 'Said', 'manager'),
        ]:
            u = User(username=username, first_name=first, last_name=last, email=f'{username}@example.com', role=role, hotel=hotel)
            u.set_password(pw)
            u.save()
            U[key] = u

        # Cancellation policies (F11)
        cp1 = CancellationPolicy.objects.create(hotel=h1, name='Flexible', free_cancel_hours=48, fee_type='nights', fee_value=1,
                                                description='Free cancellation until 48 hours before arrival; afterwards one night is charged.')
        cp2 = CancellationPolicy.objects.create(hotel=h1, name='Moderate', free_cancel_hours=168, fee_type='percent', fee_value=50,
                                                description='Free cancellation until 7 days before arrival; afterwards 50% of the room total.')
        cp3 = CancellationPolicy.objects.create(hotel=h1, name='Non-refundable', free_cancel_hours=0, fee_type='percent', fee_value=100,
                                                description='Discounted rate. Cancellation at any time is charged 100% of the room total.')
        cp4 = CancellationPolicy.objects.create(hotel=h2, name='Flexible', free_cancel_hours=24, fee_type='nights', fee_value=1,
                                                description='Free until 24 hours before arrival.')

        # Room types (F01)
        def rt(hotel, code, name, cap, beds, size, rate, desc):
            return RoomType.objects.create(hotel=hotel, code=code, name=name, capacity=cap, beds=beds, size_sqm=size, base_rate=K(rate), description=desc)

        rt1 = rt(h1, 'STD', 'Standard Queen', 2, '1 Queen', 24, 9500, 'Comfortable queen room with city view, work desk and rain shower.')
        rt2 = rt(h1, 'DLX', 'Deluxe King', 2, '1 King', 32, 14000, 'Spacious king room with garden view, lounge chair and espresso machine.')
        rt3 = rt(h1, 'FAM', 'Family Suite', 4, '1 King + 2 Single', 48, 22000, 'Two-room suite for families with a separate children’s room.')
        rt4 = rt(h1, 'EXE', 'Executive Suite', 3, '1 King + Sofa bed', 60, 32000, 'Top-floor suite with private lounge access and skyline balcony.')
        rt5 = rt(h2, 'OCN', 'Ocean View', 2, '1 King', 30, 16000, 'Sea-facing room.')

        # Rate plans (F01)
        def rp(hotel, room_type, code, name, rate, min_n, bb, policy):
            return RatePlan.objects.create(hotel=hotel, room_type=room_type, code=code, name=name, nightly_rate=K(rate), min_nights=min_n,
                                           includes_breakfast=bb, cancellation_policy=policy)

        P = {
            'rp1': rp(h1, rt1, 'BAR', 'Best Available Rate', 9500, 1, False, cp1),
            'rp2': rp(h1, rt1, 'NRF', 'Advance Saver (non-refundable)', 8075, 2, False, cp3),
            'rp3': rp(h1, rt2, 'BAR', 'Best Available Rate', 14000, 1, False, cp1),
            'rp4': rp(h1, rt2, 'BB', 'Bed & Breakfast', 15800, 1, True, cp1),
            'rp5': rp(h1, rt2, 'NRF', 'Advance Saver (non-refundable)', 11900, 2, False, cp3),
            'rp6': rp(h1, rt3, 'BAR', 'Best Available Rate', 22000, 1, False, cp2),
            'rp7': rp(h1, rt3, 'BB', 'Family Bed & Breakfast', 25500, 2, True, cp2),
            'rp8': rp(h1, rt4, 'BAR', 'Best Available Rate', 32000, 1, True, cp2),
            'rp9': rp(h2, rt5, 'BAR', 'Best Available Rate', 16000, 1, False, cp4),
        }

        # Rooms (F02)
        types = {'rt1': rt1, 'rt2': rt2, 'rt3': rt3, 'rt4': rt4}
        R = {}
        for number, floor, t in [
            ('101', 1, 'rt1'), ('102', 1, 'rt1'), ('103', 1, 'rt1'), ('104', 1, 'rt1'), ('105', 1, 'rt1'), ('106', 1, 'rt1'),
            ('201', 2, 'rt2'), ('202', 2, 'rt2'), ('203', 2, 'rt2'), ('204', 2, 'rt2'), ('205', 2, 'rt2'),
            ('301', 3, 'rt3'), ('302', 3, 'rt3'), ('303', 3, 'rt3'), ('304', 3, 'rt3'),
            ('401', 4, 'rt4'), ('402', 4, 'rt4'),
        ]:
            R[f'r{number}'] = Room.objects.create(hotel=h1, room_type=types[t], number=number, floor=floor)
        R['m101'] = Room.objects.create(hotel=h2, room_type=rt5, number='101', floor=1)
        R['m102'] = Room.objects.create(hotel=h2, room_type=rt5, number='102', floor=1)

        # Guests (F05) — fictional
        G = {}
        guest_defs = [
            ('g1', 'Amina', 'Wanjiru', 'KE', True), ('g2', 'Daniel', 'Mwangi', 'KE', False), ('g3', 'Sarah', 'Lindqvist', 'SE', False),
            ('g4', 'Kofi', 'Mensah', 'GH', True), ('g5', 'Priya', 'Raman', 'IN', False), ('g6', 'Lucas', 'Moreau', 'FR', False),
            ('g7', 'Halima', 'Abdi', 'KE', True), ('g8', 'Tomas', 'Herrera', 'ES', False), ('g9', 'Wanjiku', 'Kariuki', 'KE', False),
            ('g10', 'Emeka', 'Okafor', 'NG', False), ('g11', 'Hannah', 'Becker', 'DE', False), ('g12', 'Joseph', 'Mutiso', 'KE', False),
            ('g13', 'Yuki', 'Tanaka', 'JP', False), ('g14', 'Grace', 'Akinyi', 'KE', False),
        ]
        for i, (key, first, last, country, vip) in enumerate(guest_defs):
            G[key] = Guest.objects.create(
                hotel=h1, user=U['u1'] if key == 'g1' else None, first_name=first, last_name=last, country=country, vip=vip,
                email=f'{first.lower()}.{last.lower()}@example.com', phone=f'+254 700 {100 + i * 7:03d} {200 + i * 13:03d}',
                id_document=f'FICT-{1000 + i * 37}', notes='Prefers high floor. Fictional VIP profile.' if vip else '')
            Guest.objects.filter(pk=G[key].pk).update(created_at=ts(-40 + i))
        G['mg1'] = Guest.objects.create(hotel=h2, first_name='Zawadi', last_name='Hamisi', country='KE', email='zawadi.hamisi@example.com',
                                        phone='+254 700 900 900', id_document='FICT-9001')

        # Reservations (F04): [code, room, ci, co, status, guest, plan, adults, children]
        res_defs = [
            ('OH-1001', 'r101', -28, -25, 'checked_out', 'g2', 'rp1', 1, 0), ('OH-1002', 'r201', -27, -24, 'checked_out', 'g3', 'rp3', 2, 0),
            ('OH-1003', 'r301', -26, -22, 'checked_out', 'g4', 'rp6', 2, 2), ('OH-1004', 'r102', -22, -19, 'checked_out', 'g5', 'rp2', 2, 0),
            ('OH-1005', 'r202', -20, -16, 'checked_out', 'g6', 'rp4', 2, 0), ('OH-1006', 'r401', -18, -15, 'checked_out', 'g7', 'rp8', 2, 0),
            ('OH-1007', 'r103', -15, -12, 'checked_out', 'g8', 'rp1', 1, 0), ('OH-1008', 'r203', -12, -9, 'checked_out', 'g9', 'rp3', 2, 0),
            ('OH-1009', 'r302', -10, -6, 'checked_out', 'g10', 'rp7', 2, 1), ('OH-1010', 'r105', -8, -5, 'checked_out', 'g11', 'rp1', 1, 0),
            ('OH-1011', 'r204', -7, -4, 'checked_out', 'g12', 'rp5', 2, 0), ('OH-1012', 'r101', -6, -3, 'checked_out', 'g2', 'rp1', 1, 0),
            ('OH-1013', 'r402', -5, -2, 'checked_out', 'g13', 'rp8', 2, 0), ('OH-1014', 'r102', -4, -1, 'checked_out', 'g3', 'rp1', 1, 0),
            ('OH-1015', 'r202', -3, 0, 'checked_out', 'g14', 'rp3', 2, 0), ('OH-1016', 'r201', -2, 1, 'checked_in', 'g4', 'rp4', 2, 0),
            ('OH-1017', 'r301', -3, 2, 'checked_in', 'g5', 'rp6', 2, 2), ('OH-1018', 'r103', -1, 0, 'checked_in', 'g6', 'rp1', 1, 0),
            ('OH-1019', 'r401', -2, 0, 'checked_in', 'g7', 'rp8', 2, 0), ('OH-1020', 'r203', -1, 3, 'checked_in', 'g8', 'rp3', 2, 0),
            ('OH-1021', 'r106', -4, 1, 'checked_in', 'g14', 'rp1', 2, 0), ('OH-1022', 'r101', 0, 3, 'confirmed', 'g9', 'rp1', 2, 0),
            ('OH-1023', 'r204', 0, 2, 'confirmed', 'g10', 'rp3', 1, 0), ('OH-1024', 'r302', 0, 4, 'confirmed', 'g1', 'rp6', 2, 1),
            ('OH-1025', 'r102', 2, 5, 'confirmed', 'g11', 'rp2', 2, 0), ('OH-1026', 'r205', 3, 6, 'confirmed', 'g12', 'rp4', 2, 0),
            ('OH-1027', 'r303', 5, 9, 'confirmed', 'g13', 'rp6', 3, 1), ('OH-1028', 'r402', 7, 10, 'pending', 'g2', 'rp8', 2, 0),
            ('OH-1029', 'r105', 9, 12, 'confirmed', 'g1', 'rp1', 2, 0), ('OH-1030', 'r201', 4, 7, 'confirmed', 'g3', 'rp3', 2, 0),
            ('OH-1031', 'r205', -1, 2, 'cancelled', 'g4', 'rp3', 2, 0), ('OH-1032', 'r304', 10, 12, 'cancelled', 'g9', 'rp6', 2, 2),
            ('OH-1033', 'r105', -1, 1, 'no_show', 'g12', 'rp1', 1, 0),
        ]
        sources = ['direct', 'walk_in', 'phone', 'website', 'corporate']
        RES, offsets = {}, {}
        for i, (code, room, ci, co, status, guest, plan, adults, children) in enumerate(res_defs):
            p = P[plan]
            r = Reservation.objects.create(
                hotel=h1, code=code, guest=G[guest], room=R[room], room_type=p.room_type, rate_plan=p, check_in=d(ci), check_out=d(co),
                adults=adults, children=children, status=status, nightly_rate=p.nightly_rate, source=sources[i % 5],
                notes='Late arrival expected (fictional note).' if i % 6 == 0 else '', created_by=U['u1'] if guest == 'g1' else U['u2'],
                cancelled_at=ts(ci - 1, 16) if status == 'cancelled' else None,
                cancellation_fee=p.nightly_rate if code == 'OH-1031' else 0,
                cancellation_reason=('Flight rescheduled (late cancellation)' if code == 'OH-1031' else 'Change of travel plans') if status == 'cancelled' else '')
            Reservation.objects.filter(pk=r.pk).update(created_at=ts(ci - 6 - (i % 5), 9 + (i % 8)))
            RES[code], offsets[code] = r, (ci, co)
        p9 = P['rp9']
        om = Reservation.objects.create(hotel=h2, code='OM-2001', guest=G['mg1'], room=R['m101'], room_type=rt5, rate_plan=p9, check_in=d(1),
                                        check_out=d(3), adults=2, status='confirmed', nightly_rate=p9.nightly_rate, source='website', created_by=U['u7'])
        Reservation.objects.filter(pk=om.pk).update(created_at=ts(-3))

        # Stays (F06)
        for i, (code, r) in enumerate(RES.items()):
            if r.status not in ('checked_in', 'checked_out'):
                continue
            ci, co = offsets[code]
            done = r.status == 'checked_out'
            Stay.objects.create(hotel=h1, reservation=r, room=r.room, status='completed' if done else 'in_house', checked_in_at=ts(ci, 14, 20 + i),
                                checked_in_by=U['u2'], checked_out_at=ts(co, 10, 15 + i) if done else None, checked_out_by=U['u6'] if done else None)

        # Service charges (F09): [code, day, category, description, qty, unit]
        for i, (code, off, cat, desc, qty, unit) in enumerate([
            ('OH-1001', -27, 'restaurant', 'Dinner — Riverside Grill', 1, 3200), ('OH-1002', -26, 'laundry', 'Laundry — 6 items', 6, 350),
            ('OH-1003', -25, 'spa', 'Family pool cabana', 1, 4500), ('OH-1003', -24, 'room_service', 'In-room breakfast', 4, 1500),
            ('OH-1005', -18, 'minibar', 'Minibar — soft drinks & snacks', 5, 450), ('OH-1006', -17, 'spa', 'Deep-tissue massage (60 min)', 2, 6500),
            ('OH-1006', -16, 'transport', 'Airport transfer (JKIA)', 1, 4500), ('OH-1008', -11, 'restaurant', 'Lunch — Courtyard Café', 2, 1800),
            ('OH-1009', -8, 'room_service', 'Room service dinner', 3, 2200), ('OH-1011', -6, 'parking', 'Secure parking', 3, 500),
            ('OH-1013', -4, 'restaurant', 'Chef’s tasting menu', 2, 7500), ('OH-1014', -3, 'laundry', 'Express pressing — suit', 1, 900),
            ('OH-1015', -2, 'minibar', 'Minibar — juices', 3, 400), ('OH-1016', -1, 'restaurant', 'Dinner — Riverside Grill', 2, 3400),
            ('OH-1017', -2, 'room_service', 'Kids menu & desserts', 4, 950), ('OH-1017', -1, 'spa', 'Family pool cabana', 1, 4500),
            ('OH-1019', -1, 'transport', 'Airport transfer (JKIA)', 1, 4500), ('OH-1020', 0, 'minibar', 'Minibar — sparkling water', 2, 350),
            ('OH-1021', -2, 'laundry', 'Laundry — 4 items', 4, 350),
        ]):
            Charge.objects.create(hotel=h1, reservation=RES[code], category=cat, description=desc, quantity=qty, unit_price=K(unit),
                                  amount=K(unit) * qty, posted_at=ts(off, 19, 10 + i), posted_by=U['u2'])

        # Invoices (F10) + simulated payments
        number = 5001
        methods = ['card_sim', 'mobile_sim', 'cash', 'bank_transfer']
        pay_n = 0
        for code, r in RES.items():
            if not (r.status in ('checked_in', 'checked_out') or (r.status == 'cancelled' and r.cancellation_fee > 0)):
                continue
            ci, co = offsets[code]
            issued = None if r.status == 'checked_in' else (r.cancelled_at if r.status == 'cancelled' else ts(co, 10, 30))
            inv = Invoice.objects.create(hotel=h1, reservation=r, number=f'INV-{number}', issued_at=issued)
            number += 1
            Invoice.objects.filter(pk=inv.pk).update(created_at=r.cancelled_at if r.status == 'cancelled' else ts(ci, 14, 20))
            inv.refresh_from_db()
            services.refresh_invoice(inv)
            amount = Decimal('0')
            if r.status == 'checked_out':
                amount = services.money(inv.total / 2) if code == 'OH-1013' else inv.total
            elif r.status == 'cancelled':
                amount = inv.total
            elif code in ('OH-1016', 'OH-1020'):
                amount = r.nightly_rate
            if amount > 0:
                pay_n += 1
                pay = Payment.objects.create(hotel=h1, invoice=inv, amount=amount, method=methods[pay_n % 4],
                                             reference=f'SIM-{700000 + pay_n * 1371}'[:10], created_by=U['u6'])
                when = ts(ci, 14, 30) if r.status == 'checked_in' else ts(-1 if r.status == 'cancelled' else co, 10, 40)
                Payment.objects.filter(pk=pay.pk).update(created_at=when)
                services.refresh_invoice(inv)

        # Housekeeping (F07) — room 202 is being cleaned after today's departure
        Room.objects.filter(pk=R['r202'].pk).update(housekeeping_status='in_progress')
        for room, code, ttype, prio, status, who, due, notes, started, completed in [
            ('r202', 'OH-1015', 'checkout_clean', 'high', 'in_progress', 'u3', 0, 'Departure clean after OH-1015.', ts(0, 10, 45), None),
            ('r102', 'OH-1014', 'checkout_clean', 'high', 'completed', 'u5', -1, '', ts(-1, 11), ts(-1, 12, 5)),
            ('r106', 'OH-1021', 'stayover', 'normal', 'pending', 'u3', 0, 'Fresh towels and linen change.', None, None),
            ('r301', 'OH-1017', 'stayover', 'normal', 'pending', 'u5', 0, 'Extra cot requested.', None, None),
            ('r402', None, 'inspection', 'low', 'pending', None, 1, 'Supervisor inspection before VIP arrival.', None, None),
            ('r101', 'OH-1012', 'checkout_clean', 'high', 'completed', 'u3', -3, '', ts(-3, 11), ts(-3, 11, 50)),
        ]:
            HousekeepingTask.objects.create(hotel=h1, room=R[room], reservation=RES.get(code), task_type=ttype, priority=prio, status=status,
                                            assigned_to=U.get(who), due_date=d(due), notes=notes, started_at=started, completed_at=completed)

        # Maintenance (F08) — room 104 blocked now, 304 later, 303 done
        MaintenanceBlock.objects.create(hotel=h1, room=R['r104'], reason='Air-conditioning unit replacement', start_date=d(-1), end_date=d(2), created_by=U['u4'])
        MaintenanceBlock.objects.create(hotel=h1, room=R['r304'], reason='Bathroom re-tiling', start_date=d(5), end_date=d(8), created_by=U['u4'])
        MaintenanceBlock.objects.create(hotel=h1, room=R['r303'], reason='Window seal repair', start_date=d(-14), end_date=d(-12), status='completed',
                                        created_by=U['u4'], completed_at=ts(-12, 16))

        for user, action, entity, detail in [
            (U['u6'], 'stay.check_out', 'Reservation', 'OH-1015 checked out of room 202'),
            (U['u6'], 'housekeeping.create', 'HousekeepingTask', 'Auto-created departure clean for room 202'),
            (U['u3'], 'housekeeping.start', 'HousekeepingTask', 'Cleaning started in room 202'),
            (U['u4'], 'maintenance.create', 'MaintenanceBlock', 'Room 104 blocked: Air-conditioning unit replacement'),
            (None, 'system.seed', 'System', 'Fictional demo data seeded'),
        ]:
            AuditLog.objects.create(hotel=h1, user=user, action=action, entity=entity, detail=detail)
