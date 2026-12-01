# OmniHotel — Database schema (PostgreSQL)

Source of truth: `backend/hotel/models.py`, `backend/accounts/models.py` and the migrations in
`backend/*/migrations/`. Tested on PostgreSQL 18; requires the `btree_gist` extension (created by migration
`hotel/0001_initial`).

## Conventions

| Topic | Rule |
|---|---|
| Primary keys | `BIGSERIAL id` on every table (Django `BigAutoField`) |
| Tenancy | every business table has `hotel_id → hotel_hotel.id`; the API filters every query by the caller's hotel |
| Timestamps | `created_at` (indexed) and `updated_at` on every business table; domain timestamps such as `checked_in_at`, `posted_at`, `issued_at`, `completed_at` where relevant |
| Money | `NUMERIC(12,2)` in the hotel currency (KES). Never floating point. The API serialises money as exact strings (`"14000.00"`) |
| Dates | `DATE`. Reservations are half-open `[check_in, check_out)` (the departure night is not sold); maintenance blocks are inclusive `[start_date, end_date]` |
| Status fields | `VARCHAR` with Django `choices`; transitions are only performed by `backend/hotel/services.py` |
| Deletion | business records are never hard-deleted by the API — they are cancelled, voided, completed or deactivated (`is_active=false`), so history and audit stay intact. Foreign keys to history use `ON DELETE PROTECT` |

## Entity–relationship diagram

```mermaid
erDiagram
  hotel_hotel ||--o{ accounts_user : "employs / hosts"
  hotel_hotel ||--o{ hotel_cancellationpolicy : defines
  hotel_hotel ||--o{ hotel_roomtype : offers
  hotel_hotel ||--o{ hotel_room : owns
  hotel_hotel ||--o{ hotel_guest : "has profiles"
  hotel_roomtype ||--o{ hotel_room : classifies
  hotel_roomtype ||--o{ hotel_rateplan : "priced by"
  hotel_cancellationpolicy ||--o{ hotel_rateplan : "applies to"
  accounts_user |o--o| hotel_guest : "guest login (optional)"
  hotel_guest ||--o{ hotel_reservation : books
  hotel_room ||--o{ hotel_reservation : "assigned to"
  hotel_rateplan ||--o{ hotel_reservation : "priced with"
  hotel_reservation ||--o| hotel_stay : "checked in as"
  hotel_reservation ||--o| hotel_invoice : "billed by"
  hotel_reservation ||--o{ hotel_charge : accrues
  hotel_invoice ||--o{ hotel_payment : "settled by (simulated)"
  hotel_room ||--o{ hotel_housekeepingtask : needs
  accounts_user |o--o{ hotel_housekeepingtask : "assigned to"
  hotel_room ||--o{ hotel_maintenanceblock : "blocked by"
  accounts_user |o--o{ hotel_auditlog : performs
```

## Tables

| Table | Purpose | Key columns | Constraints & indexes |
|---|---|---|---|
| `hotel_hotel` | Tenant (property) | `code` (unique), `name`, `currency`, `tax_rate NUMERIC(5,2)`, `check_in_time`, `check_out_time`, `reservation_prefix` | `code` unique |
| `accounts_user` | Login account (Django auth, PBKDF2-hashed password) | `username` (unique), `role` (guest/receptionist/housekeeper/manager), `hotel_id`, `is_active` | index `(hotel_id, role)` |
| `hotel_cancellationpolicy` | F11 rules | `free_cancel_hours`, `fee_type` (percent/nights/none), `fee_value` | unique `(hotel_id, lower(name))`; check `fee_value >= 0` |
| `hotel_roomtype` | F01 categories | `code`, `name`, `capacity`, `base_rate`, `is_active` | unique `(hotel_id, code)`; check `capacity 1–10`, `base_rate > 0` |
| `hotel_rateplan` | F01 prices | `room_type_id`, `code`, `nightly_rate`, `min_nights`, `includes_breakfast`, `cancellation_policy_id` | unique `(room_type_id, code)`; check `nightly_rate > 0`, `min_nights 1–30` |
| `hotel_room` | F02 inventory | `number`, `floor`, `room_type_id`, `housekeeping_status` (clean/dirty/in_progress), `is_active` | unique `(hotel_id, lower(number))`; index on `housekeeping_status` |
| `hotel_guest` | F05 profiles (fictional data only) | `first_name`, `last_name`, `email`, `phone`, `country`, `vip`, `user_id` (optional login) | unique `(hotel_id, lower(email))`; index `(hotel_id, last_name, first_name)` |
| `hotel_reservation` | F04 bookings | `code`, `guest_id`, `room_id`, `room_type_id`, `rate_plan_id`, `check_in`, `check_out`, `adults`, `children`, `status`, `nightly_rate` (locked at booking), `source`, `cancellation_fee`, `cancelled_at` | unique `(hotel_id, code)`; check `check_out > check_in`, `adults >= 1`; **exclusion constraint `no_double_booking`**; indexes `(hotel_id, check_in, check_out)`, `(room_id, check_in)`, `(hotel_id, status)` |
| `hotel_stay` | F06 actual occupancy | `reservation_id` (one-to-one), `room_id`, `status` (in_house/completed), `checked_in_at/by`, `checked_out_at/by` | **partial unique index `one_open_stay_per_room`** `(room_id) WHERE status='in_house'` |
| `hotel_charge` | F09 service charges | `reservation_id`, `category`, `description`, `quantity`, `unit_price`, `amount`, `posted_at/by`, `is_void`, `void_reason` | check `quantity 1–99`, `unit_price > 0`; index on `posted_at` |
| `hotel_invoice` | F10 folio | `reservation_id` (one-to-one), `number`, `status`, `tax_rate`, `subtotal`, `tax_amount`, `total`, `amount_paid`, `issued_at` | unique `(hotel_id, number)` |
| `hotel_payment` | F10 **simulated** payments | `invoice_id`, `amount`, `method` (cash/card_sim/mobile_sim/bank_transfer), `reference`, `status` | check `amount > 0` |
| `hotel_housekeepingtask` | F07 assignments | `room_id`, `reservation_id` (optional), `task_type`, `priority`, `status`, `assigned_to_id`, `due_date`, `started_at`, `completed_at` | **partial unique index `one_open_task_per_room_and_type`** `(room_id, task_type) WHERE status <> 'completed'`; indexes `(hotel_id, status, due_date)`, `(assigned_to_id, status)` |
| `hotel_maintenanceblock` | F08 blocking | `room_id`, `reason`, `start_date`, `end_date` (inclusive), `status` (scheduled/completed/cancelled) | check `end_date >= start_date`; index `(room_id, start_date, end_date)` |
| `hotel_auditlog` | Security audit trail | `user_id`, `action`, `entity`, `entity_id`, `detail`, `ip_address`, `created_at` | index `(hotel_id, created_at DESC)` |
| `token_blacklist_*` | Revoked/rotated JWT refresh tokens (SimpleJWT) | — | — |

F03 (availability) and F12 (reports/dashboards) have no tables of their own: they are computed from
reservations, rooms, maintenance blocks, charges, payments and invoices at request time.

## The double-booking guarantee

```sql
ALTER TABLE hotel_reservation ADD CONSTRAINT no_double_booking
  EXCLUDE USING gist (room_id WITH =, daterange(check_in, check_out, '[)') WITH &&)
  WHERE (status IN ('pending', 'confirmed', 'checked_in'));
```

Two layers protect the rule:

1. Every booking-affecting write (`create`, `update`, `confirm`, `check-in`, maintenance block) runs in a transaction
   that first locks the hotel row (`SELECT … FOR UPDATE`) and re-checks overlaps, so the user receives a clear 409
   message.
2. If two requests ever raced past step 1, PostgreSQL rejects the second insert. The API turns that into a 409.
   Cancelled, no-show and checked-out reservations no longer hold the room, so back-to-back stays and re-booking
   after a cancellation are allowed.

## How records are joined

* **Reservation → everything:** `reservation.guest_id`, `room_id`, `room_type_id`, `rate_plan_id → cancellation_policy_id`.
  `Stay` and `Invoice` are one-to-one with the reservation; `Charge` rows hang off the reservation; `Payment` rows
  hang off the invoice.
* **Invoice lines** are not stored. They are produced on read (`services.invoice_lines`): one room line
  (`nightly_rate × nights`) plus every non-void charge, or a single cancellation-fee line for a cancelled booking. The
  totals (`subtotal`, `tax_amount`, `total`, `amount_paid`) are stored and recomputed by `services.refresh_invoice()`
  after every charge, void, payment, date change, check-out or cancellation, so lists and reports can query them.
* **Rate locking:** `reservation.nightly_rate` is copied from the rate plan at booking time; editing a rate plan never
  changes existing bookings.
* **Room status shown in the UI** is derived (`services.room_status_map`) in this priority order: `inactive` (room
  deactivated) › `maintenance` (a scheduled block covers today) › `occupied` (an in-house stay) › `dirty` / `cleaning`
  (`housekeeping_status`) › `available`.
* **Guest accounts:** `hotel_guest.user_id` links a guest login to its profile. Guests only ever see reservations,
  invoices, payments and charges reachable from their own profile.

## State transitions (enforced in `services.py`)

```text
Reservation      pending ─confirm→ confirmed ─check-in→ checked_in ─check-out→ checked_out
                 pending|confirmed ─cancel→ cancelled (policy fee → invoice)   confirmed ─no-show→ no_show
Stay             in_house ─check-out→ completed
Room             clean ─check-out→ dirty ─task start→ in_progress ─task complete→ clean
                 (maintenance completed → dirty + deep-clean task)
HousekeepingTask pending ─start→ in_progress ─complete→ completed   (in_progress ─reopen→ pending)
MaintenanceBlock scheduled ─complete→ completed | ─cancel→ cancelled   (shown as active/expired by date)
Invoice          open (guest in house) → issued (check-out / cancellation fee) → partially_paid → paid ;  → void
```

Invalid transitions (for example checking in a pending or cancelled booking, checking in before the arrival date or
into a dirty room, voiding a paid invoice) are rejected with HTTP 409 and a human-readable reason.

## Seed data

`python manage.py seed_demo` creates two fictional hotels (Nairobi `NBO` and Mombasa `MBA`, the second one for tenant
isolation tests), seven users covering all four roles, 4 policies, 5 room types, 9 rate plans, 19 rooms, 15 guests,
34 reservations across every status, 21 stays, 19 charges, 22 invoices, 18 simulated payments, 6 housekeeping tasks,
3 maintenance blocks and audit entries — with dates relative to "today" in the hotel's time zone.
`seed_demo --reset` deletes **only** those two demo hotels and their data before seeding again.

## Backup / restore (operations)

```bash
pg_dump -Fc -h 127.0.0.1 -U omnihotel_user omnihotel_db > omnihotel_$(date +%F).dump   # keep dumps OUT of Git
pg_restore --clean --if-exists -h 127.0.0.1 -U omnihotel_user -d omnihotel_db omnihotel_YYYY-MM-DD.dump
```
