"""
End-to-end API tests against PostgreSQL (seeded fictional data).

Covers the 7-step workflow, the three core business rules, the 12 feature endpoints, authentication,
role authorization, tenant isolation, validation errors, pagination/search/filter and reporting.
"""
from datetime import timedelta
from decimal import Decimal

from django.core.cache import cache
from django.core.management import call_command
from django.db import IntegrityError, transaction
from rest_framework.test import APITestCase

from accounts.models import User
from hotel import services
from hotel.models import HousekeepingTask, Invoice, RatePlan, Reservation, Room

API = '/api/v1'
PW = 'Demo@1234'


class Base(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', verbosity=0)

    def setUp(self):
        cache.clear()  # reset the login rate limiter between tests

    def login(self, username):
        self.client.credentials()
        r = self.client.post(f'{API}/auth/login/', {'username': username, 'password': PW}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
        return r.data

    def day(self, n):
        return (services.today() + timedelta(days=n)).isoformat()

    def plan(self, room_type_code, plan_code='BAR', hotel='NBO'):
        return RatePlan.objects.get(hotel__code=hotel, room_type__code=room_type_code, code=plan_code)

    def room(self, number, hotel='NBO'):
        return Room.objects.get(hotel__code=hotel, number=number)

    def res(self, code):
        return Reservation.objects.get(code=code)


class AuthTests(Base):
    def test_login_me_refresh_logout(self):
        data = self.login('diana.manager')
        self.assertEqual(data['user']['role'], 'manager')
        self.assertEqual(data['user']['hotel']['code'], 'NBO')
        me = self.client.get(f'{API}/me/')
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.data['username'], 'diana.manager')

        r = self.client.post(f'{API}/auth/refresh/', {'refresh': data['refresh']}, format='json')
        self.assertEqual(r.status_code, 200)
        new_refresh = r.data['refresh']
        # rotation: the old refresh token is blacklisted
        self.assertEqual(self.client.post(f'{API}/auth/refresh/', {'refresh': data['refresh']}, format='json').status_code, 401)

        self.assertEqual(self.client.post(f'{API}/auth/logout/', {'refresh': new_refresh}, format='json').status_code, 205)
        self.assertEqual(self.client.post(f'{API}/auth/refresh/', {'refresh': new_refresh}, format='json').status_code, 401)

    def test_bad_credentials_and_missing_fields(self):
        r = self.client.post(f'{API}/auth/login/', {'username': 'diana.manager', 'password': 'wrong'}, format='json')
        self.assertEqual(r.status_code, 401)
        self.assertEqual(r.data['detail'], 'Invalid username or password.')
        r = self.client.post(f'{API}/auth/login/', {}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('username', r.data['fields'])
        self.assertIn('password', r.data['fields'])

    def test_login_is_rate_limited(self):
        codes = [self.client.post(f'{API}/auth/login/', {'username': 'diana.manager', 'password': 'wrong'}, format='json').status_code
                 for _ in range(11)]
        self.assertEqual(codes[:10], [401] * 10)
        self.assertEqual(codes[10], 429)

    def test_passwords_are_hashed(self):
        u = User.objects.get(username='brian.front')
        self.assertNotEqual(u.password, PW)
        self.assertTrue(u.password.startswith(('pbkdf2_', 'argon2', 'bcrypt')))

    def test_unauthenticated_is_401(self):
        self.client.credentials()
        r = self.client.get(f'{API}/reservations/')
        self.assertEqual(r.status_code, 401)
        self.assertIn('detail', r.data)

    def test_guest_registration(self):
        r = self.client.post(f'{API}/auth/register/', {
            'hotel_code': 'NBO', 'username': 'new.guest', 'password': 'Sunny-Beach-2026', 'first_name': 'Neema',
            'last_name': 'Otieno', 'email': 'neema.otieno@example.com', 'phone': '+254 700 555 111', 'country': 'ke'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.data['role'], 'guest')
        self.assertIsNotNone(r.data['guest_id'])
        bad = self.client.post(f'{API}/auth/register/', {'hotel_code': 'XXX', 'username': 'A', 'password': '123', 'first_name': 'N',
                                                         'last_name': 'O', 'email': 'bad', 'phone': 'x', 'country': 'Kenya'}, format='json')
        self.assertEqual(bad.status_code, 400)
        for f in ('hotel_code', 'username', 'password', 'first_name', 'last_name', 'email', 'phone', 'country'):
            self.assertIn(f, bad.data['fields'])

    def test_health_and_openapi(self):
        self.client.credentials()
        self.assertEqual(self.client.get(f'{API}/health/').data, {'status': 'ok', 'database': 'ok'})
        r = self.client.get(f'{API}/schema/')
        self.assertEqual(r.status_code, 200)
        self.assertIn(b'/api/v1/reservations/', r.content)


class WorkflowTests(Base):
    """Steps 1–7: dates → quote → reservation → check-in → charges → checkout → cleaning."""

    def test_complete_booking_to_housekeeping_workflow(self):
        # Step 1: guest selects arrival today (a realistic same-day booking) — availability search
        self.login('amina.guest')
        ci, co = self.day(0), self.day(3)
        std_room = self.room('105')  # clean and free for the next three nights in the seed
        r = self.client.get(f'{API}/availability/', {'check_in': ci, 'check_out': co, 'adults': 2})
        self.assertEqual(r.status_code, 200, r.content)
        std = next(x for x in r.data['results'] if x['room_type']['code'] == 'STD')
        self.assertIn(std_room.id, [x['id'] for x in std['available_rooms']])

        # Step 2: rate quote (nightly × nights + 16% VAT)
        plan = self.plan('STD')
        q = self.client.post(f'{API}/quotes/', {'rate_plan_id': plan.id, 'check_in': ci, 'check_out': co}, format='json')
        self.assertEqual(q.status_code, 200)
        self.assertEqual(Decimal(q.data['subtotal']), Decimal('28500.00'))
        self.assertEqual(Decimal(q.data['tax']), Decimal('4560.00'))
        self.assertEqual(Decimal(q.data['total']), Decimal('33060.00'))

        # Step 3: reservation (persisted, visible to the guest)
        r = self.client.post(f'{API}/reservations/', {'rate_plan_id': plan.id, 'room_id': std_room.id, 'check_in': ci, 'check_out': co,
                                                      'adults': 2}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.data['status'], 'confirmed')
        res_id, room_id = r.data['id'], r.data['room_id']
        mine = self.client.get(f'{API}/reservations/')
        self.assertIn(res_id, [x['id'] for x in mine.data['results']])

        # Step 4: arrival check-in by the receptionist
        self.login('brian.front')
        r = self.client.post(f'{API}/reservations/{res_id}/check-in/', {}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.data['status'], 'checked_in')
        self.assertEqual(r.data['stay']['status'], 'in_house')
        room = self.client.get(f'{API}/rooms/{room_id}/').data
        self.assertEqual(room['status'], 'occupied')
        inv_id = r.data['invoice']['id']
        self.assertEqual(r.data['invoice']['status'], 'open')

        # Step 5: service charge → invoice updated
        r = self.client.post(f'{API}/charges/', {'reservation_id': res_id, 'category': 'restaurant', 'description': 'Dinner for two',
                                                 'quantity': 2, 'unit_price': '1500.00'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        inv = self.client.get(f'{API}/invoices/{inv_id}/').data
        self.assertEqual(Decimal(inv['subtotal']), Decimal('31500.00'))  # 3 × 9,500 + 3,000
        self.assertEqual(Decimal(inv['total']), Decimal('36540.00'))
        self.assertEqual(len(inv['lines']), 2)

        # Step 6: checkout → invoice issued, room dirty, cleaning task auto-created
        r = self.client.post(f'{API}/reservations/{res_id}/check-out/', {}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.data['status'], 'checked_out')
        self.assertEqual(r.data['invoice']['status'], 'issued')
        task_id = r.data['housekeeping_task']['id']
        self.assertEqual(r.data['housekeeping_task']['task_type'], 'checkout_clean')
        self.assertEqual(self.client.get(f'{API}/rooms/{room_id}/').data['status'], 'dirty')

        # Simulated payment in two parts; cannot exceed the balance
        over = self.client.post(f'{API}/payments/', {'invoice_id': inv_id, 'amount': '99999.00', 'method': 'card_sim'}, format='json')
        self.assertEqual(over.status_code, 400)
        self.assertIn('amount', over.data['fields'])
        self.assertEqual(self.client.post(f'{API}/payments/', {'invoice_id': inv_id, 'amount': '20000.00', 'method': 'cash'}, format='json').status_code, 201)
        self.assertEqual(Invoice.objects.get(pk=inv_id).status, 'partially_paid')
        self.assertEqual(self.client.post(f'{API}/payments/', {'invoice_id': inv_id, 'amount': '16540.00', 'method': 'mobile_sim'}, format='json').status_code, 201)
        self.assertEqual(Invoice.objects.get(pk=inv_id).status, 'paid')

        # Step 7: housekeeper claims, starts and completes the clean → room available again
        self.login('grace.hk')
        self.assertEqual(self.client.post(f'{API}/housekeeping-tasks/{task_id}/assign/', {'assigned_to_id': User.objects.get(username='grace.hk').id}, format='json').status_code, 200)
        r = self.client.post(f'{API}/housekeeping-tasks/{task_id}/start/')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(Room.objects.get(pk=room_id).housekeeping_status, 'in_progress')
        r = self.client.post(f'{API}/housekeeping-tasks/{task_id}/complete/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.client.get(f'{API}/rooms/{room_id}/').data['status'], 'available')

        # Audit trail recorded each step
        self.login('diana.manager')
        actions = [a['action'] for a in self.client.get(f'{API}/audit-logs/', {'page_size': 50}).data['results']]
        for a in ('reservation.create', 'stay.check_in', 'charge.post', 'stay.check_out', 'payment.record', 'housekeeping.complete'):
            self.assertIn(a, actions)

    def test_check_in_rules(self):
        self.login('brian.front')
        future = self.res('OH-1025')  # arrives in 2 days
        r = self.client.post(f'{API}/reservations/{future.id}/check-in/')
        self.assertEqual(r.status_code, 409)
        self.assertIn('Early check-in', r.data['detail'])
        pending = self.res('OH-1028')
        self.assertEqual(self.client.post(f'{API}/reservations/{pending.id}/check-in/').status_code, 409)
        # a dirty room blocks check-in
        today_res = self.res('OH-1022')
        Room.objects.filter(pk=today_res.room_id).update(housekeeping_status='dirty')
        r = self.client.post(f'{API}/reservations/{today_res.id}/check-in/')
        self.assertEqual(r.status_code, 409)
        self.assertIn('room_id', r.data['fields'])


class BusinessRuleTests(Base):
    def test_no_double_booking_api(self):
        self.login('brian.front')
        taken = self.res('OH-1026')  # room 205, +3 → +6
        guest_id = taken.guest_id
        r = self.client.post(f'{API}/reservations/', {'rate_plan_id': self.plan('DLX').id, 'guest_id': guest_id, 'room_id': taken.room_id,
                                                      'check_in': self.day(4), 'check_out': self.day(5), 'adults': 1}, format='json')
        self.assertEqual(r.status_code, 409)
        self.assertIn('Double booking', r.data['detail'])
        # moving another reservation onto those dates is also rejected
        other = self.res('OH-1030')
        r = self.client.patch(f'{API}/reservations/{other.id}/', {'room_id': taken.room_id}, format='json')
        self.assertEqual(r.status_code, 409)

    def test_no_double_booking_database_constraint(self):
        taken = self.res('OH-1026')
        clone = Reservation(hotel=taken.hotel, code='OH-9999', guest=taken.guest, room=taken.room, room_type=taken.room_type,
                            rate_plan=taken.rate_plan, check_in=taken.check_in, check_out=taken.check_out, nightly_rate=taken.nightly_rate)
        with self.assertRaises(IntegrityError), transaction.atomic():
            clone.save()

    def test_back_to_back_stays_are_allowed(self):
        self.login('brian.front')
        taken = self.res('OH-1026')
        r = self.client.post(f'{API}/reservations/', {'rate_plan_id': self.plan('DLX').id, 'guest_id': taken.guest_id, 'room_id': taken.room_id,
                                                      'check_in': taken.check_out.isoformat(), 'check_out': (taken.check_out + timedelta(days=1)).isoformat(),
                                                      'adults': 1}, format='json')
        self.assertEqual(r.status_code, 201, r.content)

    def test_maintenance_blocks_room(self):
        self.login('diana.manager')
        room104 = self.room('104')  # blocked -1 → +2
        r = self.client.get(f'{API}/availability/', {'check_in': self.day(0), 'check_out': self.day(1), 'room_type_id': room104.room_type_id})
        std = r.data['results'][0]
        self.assertNotIn(room104.id, [x['id'] for x in std['available_rooms']])
        self.assertGreaterEqual(std['blocked_rooms'], 1)
        self.assertEqual(self.client.get(f'{API}/rooms/{room104.id}/').data['status'], 'maintenance')
        # direct booking on the blocked room is rejected
        r = self.client.post(f'{API}/reservations/', {'rate_plan_id': self.plan('STD').id, 'guest_id': self.res('OH-1022').guest_id,
                                                      'room_id': room104.id, 'check_in': self.day(1), 'check_out': self.day(2)}, format='json')
        self.assertEqual(r.status_code, 409)
        # a block that overlaps an existing reservation is rejected
        r = self.client.post(f'{API}/maintenance-blocks/', {'room_id': self.res('OH-1026').room_id, 'reason': 'Leak repair',
                                                            'start_date': self.day(3), 'end_date': self.day(4)}, format='json')
        self.assertEqual(r.status_code, 409)
        self.assertIn('room_id', r.data['fields'])
        # completing a block queues a deep clean before the room returns to sale
        block = room104.maintenance_blocks.get(status='scheduled')
        r = self.client.post(f'{API}/maintenance-blocks/{block.id}/complete/')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(HousekeepingTask.objects.filter(room=room104, task_type='deep_clean', status='pending').exists())
        self.assertEqual(self.client.get(f'{API}/rooms/{room104.id}/').data['status'], 'dirty')

    def test_cancellation_policies(self):
        self.login('brian.front')
        # Non-refundable: always charged (100% of room total)
        guest = self.res('OH-1022').guest_id
        r = self.client.post(f'{API}/reservations/', {'rate_plan_id': self.plan('STD', 'NRF').id, 'guest_id': guest,
                                                      'check_in': self.day(20), 'check_out': self.day(22), 'adults': 1}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        nrf = r.data['id']
        preview = self.client.get(f'{API}/reservations/{nrf}/cancel-preview/').data
        self.assertFalse(preview['free'])
        self.assertEqual(Decimal(preview['fee']), Decimal('16150.00'))
        no_reason = self.client.post(f'{API}/reservations/{nrf}/cancel/', {'reason': ''}, format='json')
        self.assertEqual(no_reason.status_code, 400)
        self.assertIn('reason', no_reason.data['fields'])
        r = self.client.post(f'{API}/reservations/{nrf}/cancel/', {'reason': 'Plans changed'}, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['status'], 'cancelled')
        self.assertEqual(r.data['invoice']['status'], 'issued')
        # Flexible, far ahead: free; the room is released
        flex = self.res('OH-1029')
        self.assertTrue(self.client.get(f'{API}/reservations/{flex.id}/cancel-preview/').data['free'])
        r = self.client.post(f'{API}/reservations/{flex.id}/cancel/', {'reason': 'Trip cancelled'}, format='json')
        self.assertEqual(Decimal(r.data['cancellation_fee']), Decimal('0.00'))
        # checked-in reservations cannot be cancelled
        self.assertEqual(self.client.post(f'{API}/reservations/{self.res("OH-1016").id}/cancel/', {'reason': 'test'}, format='json').status_code, 409)


class PermissionTests(Base):
    def test_role_matrix(self):
        self.login('grace.hk')  # housekeeper
        self.assertEqual(self.client.post(f'{API}/reservations/{self.res("OH-1022").id}/check-in/').status_code, 403)
        self.assertEqual(self.client.get(f'{API}/reservations/').status_code, 403)
        self.assertEqual(self.client.get(f'{API}/invoices/').status_code, 403)
        self.assertEqual(self.client.get(f'{API}/housekeeping-tasks/').status_code, 200)

        self.login('brian.front')  # receptionist
        self.assertEqual(self.client.post(f'{API}/rooms/', {'number': '999', 'floor': 9, 'room_type_id': self.room('101').room_type_id}, format='json').status_code, 403)
        self.assertEqual(self.client.get(f'{API}/users/').status_code, 403)
        self.assertEqual(self.client.get(f'{API}/reports/summary/').status_code, 200)
        self.assertEqual(self.client.post(f'{API}/maintenance-blocks/', {}, format='json').status_code, 403)

        self.login('amina.guest')  # guest
        self.assertEqual(self.client.get(f'{API}/reports/summary/').status_code, 403)
        own_charges = self.client.get(f'{API}/charges/', {'page_size': 100})  # own folio only
        self.assertEqual(own_charges.status_code, 200)
        self.assertTrue(all(c['reservation_code'] in ('OH-1024', 'OH-1029') for c in own_charges.data['results']))
        self.assertEqual(self.client.post(f'{API}/charges/', {}, format='json').status_code, 403)
        self.assertEqual(self.client.post(f'{API}/reservations/{self.res("OH-1022").id}/check-in/').status_code, 403)

    def test_guest_sees_only_own_records(self):
        self.login('amina.guest')
        codes = {x['code'] for x in self.client.get(f'{API}/reservations/', {'page_size': 100}).data['results']}
        self.assertEqual(codes, {'OH-1024', 'OH-1029'})
        self.assertEqual(self.client.get(f'{API}/reservations/{self.res("OH-1022").id}/').status_code, 404)
        self.assertEqual(self.client.post(f'{API}/reservations/{self.res("OH-1022").id}/cancel/', {'reason': 'not mine'}, format='json').status_code, 404)
        guests = self.client.get(f'{API}/guests/').data['results']
        self.assertEqual(len(guests), 1)
        self.assertNotIn('notes', guests[0])
        # a guest cannot escalate VIP flag on their own profile
        r = self.client.patch(f"{API}/guests/{guests[0]['id']}/", {'phone': '+254 711 000 000', 'vip': False}, format='json')
        self.assertEqual(r.status_code, 200)
        self.login('diana.manager')
        self.assertTrue(self.client.get(f"{API}/guests/{guests[0]['id']}/").data['vip'])

    def test_housekeeper_cannot_work_other_peoples_tasks(self):
        task = HousekeepingTask.objects.get(room__number='301', room__hotel__code='NBO', status='pending')  # assigned to peter.hk
        self.login('grace.hk')
        self.assertEqual(self.client.post(f'{API}/housekeeping-tasks/{task.id}/start/').status_code, 403)
        self.assertNotIn(task.id, [t['id'] for t in self.client.get(f'{API}/housekeeping-tasks/', {'page_size': 100}).data['results']])

    def test_manager_cannot_demote_self(self):
        me = self.login('diana.manager')['user']
        r = self.client.patch(f"{API}/users/{me['id']}/", {'role': 'receptionist'}, format='json')
        self.assertEqual(r.status_code, 400)


class TenantIsolationTests(Base):
    def test_other_hotel_data_is_invisible(self):
        self.login('omar.manager')  # Mombasa manager
        codes = {x['code'] for x in self.client.get(f'{API}/reservations/').data['results']}
        self.assertEqual(codes, {'OM-2001'})
        nbo = self.res('OH-1022')
        self.assertEqual(self.client.get(f'{API}/reservations/{nbo.id}/').status_code, 404)
        self.assertEqual(self.client.post(f'{API}/reservations/{nbo.id}/cancel/', {'reason': 'cross-tenant'}, format='json').status_code, 404)
        self.assertEqual(self.client.get(f'{API}/rooms/{self.room("101").id}/').status_code, 404)
        # referencing another hotel's rate plan behaves as invalid input
        r = self.client.post(f'{API}/reservations/', {'rate_plan_id': self.plan('DLX').id, 'guest_id': nbo.guest_id,
                                                      'check_in': self.day(5), 'check_out': self.day(6)}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('rate_plan_id', r.data['fields'])
        self.assertEqual(self.client.get(f'{API}/hotel/').data['code'], 'MBA')
        self.assertEqual(self.client.get(f'{API}/rooms/').data['count'], 2)


class ValidationAndListTests(Base):
    def test_field_level_errors(self):
        self.login('brian.front')
        r = self.client.post(f'{API}/reservations/', {'rate_plan_id': self.plan('STD').id, 'check_in': self.day(-3), 'check_out': self.day(-5),
                                                      'adults': 0}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.data['detail'], 'Please correct the highlighted fields.')
        for f in ('check_in', 'adults', 'guest_id'):
            self.assertIn(f, r.data['fields'])
        r = self.client.post(f'{API}/guests/', {'first_name': 'A', 'last_name': '', 'email': 'not-an-email', 'phone': 'abc', 'country': 'Kenya'}, format='json')
        self.assertEqual(r.status_code, 400)
        for f in ('first_name', 'email', 'phone', 'country'):
            self.assertIn(f, r.data['fields'])
        r = self.client.post(f'{API}/charges/', {'reservation_id': self.res('OH-1022').id, 'category': 'spa', 'description': 'x',
                                                 'quantity': 0, 'unit_price': '-5'}, format='json')
        self.assertEqual(r.status_code, 400)
        for f in ('reservation_id', 'description', 'quantity', 'unit_price'):
            self.assertIn(f, r.data['fields'])

    def test_manager_config_crud_and_uniqueness(self):
        self.login('diana.manager')
        std = self.room('101').room_type_id
        r = self.client.post(f'{API}/rooms/', {'number': '501', 'floor': 5, 'room_type_id': std}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        dup = self.client.post(f'{API}/rooms/', {'number': '501', 'floor': 5, 'room_type_id': std}, format='json')
        self.assertEqual(dup.status_code, 400)
        self.assertIn('number', dup.data['fields'])
        # rooms with active reservations cannot be deactivated
        r = self.client.patch(f"{API}/rooms/{self.res('OH-1022').room_id}/", {'active': False}, format='json')
        self.assertEqual(r.status_code, 400)
        r = self.client.post(f'{API}/room-types/', {'code': 'PNT', 'name': 'Penthouse', 'capacity': 4, 'base_rate': '55000.00'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        r = self.client.post(f'{API}/rate-plans/', {'room_type_id': r.data['id'], 'code': 'BAR', 'name': 'Best Available Rate', 'nightly_rate': '55000.00',
                                                    'min_nights': 1, 'cancellation_policy_id': self.plan('STD').cancellation_policy_id}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        r = self.client.post(f'{API}/cancellation-policies/', {'name': 'flexible', 'free_cancel_hours': 24, 'fee_type': 'nights', 'fee_value': 1}, format='json')
        self.assertEqual(r.status_code, 400)  # case-insensitive duplicate name

    def test_search_filter_pagination(self):
        self.login('brian.front')
        r = self.client.get(f'{API}/reservations/', {'page_size': 5})
        self.assertEqual(len(r.data['results']), 5)
        self.assertGreaterEqual(r.data['count'], 33)
        self.assertIsNotNone(r.data['next'])
        r = self.client.get(f'{API}/reservations/', {'status': 'checked_in'})
        self.assertEqual(r.data['count'], 6)
        r = self.client.get(f'{API}/reservations/', {'search': 'Lindqvist'})
        self.assertTrue(all(x['guest_name'] == 'Sarah Lindqvist' for x in r.data['results']))
        self.assertGreater(r.data['count'], 0)
        r = self.client.get(f'{API}/rooms/', {'status': 'occupied'})
        self.assertEqual(r.data['count'], 6)
        r = self.client.get(f'{API}/guests/', {'search': 'okafor'})
        self.assertEqual(r.data['count'], 1)
        r = self.client.get(f'{API}/calendar/', {'from': self.day(0), 'to': self.day(6)})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.data['rooms']), 17)


class ReportTests(Base):
    def test_report_reflects_new_records(self):
        self.login('diana.manager')
        t = self.day(0)
        before = self.client.get(f'{API}/reports/summary/', {'from': t, 'to': t}).data['kpis']
        self.login('brian.front')
        res = self.res('OH-1016')  # in house
        self.client.post(f'{API}/charges/', {'reservation_id': res.id, 'category': 'spa', 'description': 'Massage', 'quantity': 1,
                                             'unit_price': '5000.00'}, format='json')
        self.login('diana.manager')
        after = self.client.get(f'{API}/reports/summary/', {'from': t, 'to': t}).data['kpis']
        self.assertEqual(Decimal(after['extras_revenue']) - Decimal(before['extras_revenue']), Decimal('5000.00'))
        bad = self.client.get(f'{API}/reports/summary/', {'from': self.day(5), 'to': self.day(0)})
        self.assertEqual(bad.status_code, 400)
        self.assertIn('to', bad.data['fields'])
        dash = self.client.get(f'{API}/reports/dashboard/').data
        self.assertEqual(dash['in_house'], 6)
        self.assertEqual(dash['room_status']['maintenance'], 1)
