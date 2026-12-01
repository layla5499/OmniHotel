# OmniHotel REST API (v1)

Base URL: `/api/v1/` · Interactive docs: `/api/v1/docs/` (Swagger UI) · `/api/v1/redoc/` · OpenAPI 3 schema: `/api/v1/schema/`

All data is fictional. **All payments are simulated** — no real card or mobile-money processing.

## Conventions

| Topic | Rule |
|---|---|
| Auth | `Authorization: Bearer <access>` (JWT). Access token 15 min, refresh token 1 day, rotating; old refresh tokens are blacklisted. |
| Tenancy | Every user belongs to one hotel. All queries are scoped to it; another hotel's records answer **404**. |
| Roles | `guest`, `receptionist`, `housekeeper`, `manager` — enforced server-side (`accounts/permissions.py`). |
| Money | Exact decimal **strings** with 2 places, e.g. `"14000.00"` (KES). Never floats. |
| Dates | `YYYY-MM-DD`. Stays are half-open `[check_in, check_out)`; maintenance blocks are inclusive `[start_date, end_date]`. "Today" = hotel time zone (`Africa/Nairobi`), returned as `time_zone` by `me/` (`hotel.time_zone`) and `hotel/`. Timestamps are ISO 8601 in **UTC** (`…Z`); clients convert them to the hotel time zone for display and "today" comparisons. |
| Actors | Records expose who acted as `*_by_id` + `*_by_name` (e.g. `posted_by_id`, `created_by_id`, `checked_in_by_id`). |
| Lists | Paginated: `?page=2&page_size=50` (max 200) → `{count, next, previous, results}`. `?search=`, `?ordering=-check_in`, plus per-resource filters. |
| Errors | `{"status": 400, "detail": "Please correct the highlighted fields.", "fields": {"check_out": ["Departure must be after arrival."]}, "code": "invalid"}` |

| Status | Meaning |
|---|---|
| 400 | Validation error (`fields` has per-field messages) |
| 401 | Not signed in / token expired |
| 403 | Signed in, but the role may not do this |
| 404 | Not found — **or belongs to another hotel / another guest** |
| 409 | Valid request that conflicts with current state (double booking, wrong status transition, maintenance) |
| 429 | Login rate limit (10/min per client) |

## Endpoints

### Auth, profile, system

| Method & path | Who | Notes |
|---|---|---|
| `POST auth/login/` | anyone | `{username, password}` → `{access, refresh, user}` |
| `POST auth/refresh/` | anyone | `{refresh}` → new `{access, refresh}` |
| `POST auth/logout/` | signed in | `{refresh}` → 205, token blacklisted |
| `POST auth/register/` | anyone | Guest self-registration (creates account + guest profile) |
| `GET me/` | signed in | User, role, hotel (incl. `time_zone`), guest profile id, permission list |
| `GET health/` | anyone | `{"status":"ok","database":"ok"}` (503 if DB down) |
| `GET/PATCH hotel/` | all / manager | Hotel settings (tax rate, check-in/out times) |

### Mandatory features

| Feature | Endpoints | Transitions / actions |
|---|---|---|
| **F01** Room types & rate plans | `room-types/`, `rate-plans/` (list, detail, create, update) | deactivate via `active=false` (blocked if upcoming reservations) |
| **F02** Room inventory | `rooms/` (+ derived `status`: available · occupied · dirty · cleaning · maintenance · inactive) | `POST rooms/{id}/housekeeping/` `{housekeeping_status}` |
| **F03** Availability search | `GET availability/?check_in&check_out&adults&children&room_type_id&max_rate`, `POST quotes/` | — |
| **F04** Reservation calendar | `reservations/` (list, detail, create, `PATCH`), `GET calendar/?from&to` | `confirm/`, `no-show/` |
| **F05** Guest profiles | `guests/` (list, detail, create, update; guests: own profile only) | — |
| **F06** Check-in / check-out | `POST reservations/{id}/check-in/` `{room_id?}`, `POST reservations/{id}/check-out/`, `stays/` | creates/closes `Stay` |
| **F07** Housekeeping | `housekeeping-tasks/` (list, detail, create), `GET users/housekeepers/` | `assign/`, `start/`, `complete/`, `reopen/` |
| **F08** Maintenance blocking | `maintenance-blocks/` (list, detail, create, `PATCH`) | `complete/`, `cancel/` |
| **F09** Service charges | `charges/` (list, detail, create) | `void/` `{reason}` |
| **F10** Invoices & payments | `invoices/` (list, detail with lines), `payments/` (list, create — simulated) | `invoices/{id}/void/` `{reason}` (manager) |
| **F11** Cancellation rules | `cancellation-policies/` (CRUD), `GET reservations/{id}/cancel-preview/` | `POST reservations/{id}/cancel/` `{reason}` |
| **F12** Occupancy & revenue | `GET reports/summary/?from&to`, `GET reports/dashboard/` | — |
| Users & audit | `users/` (manager), `audit-logs/` (manager) | — |

### Useful filters

* `reservations/?status=confirmed,checked_in&from=2026-12-01&to=2026-12-07&room=5&guest=3&arrival=2026-12-01&search=OH-1022`
* `rooms/?status=dirty,cleaning&room_type=2&floor=1&active=true`
* `housekeeping-tasks/?status=pending,in_progress&assigned_to=me` (`me`, `none` or a user id)
* `invoices/?status=issued,partially_paid&outstanding=true`
* `charges/?reservation=12&category=spa&is_void=false&posted_from=2026-11-01`

## Role → permission summary

| Capability | Guest | Receptionist | Housekeeper | Manager |
|---|:-:|:-:|:-:|:-:|
| Search availability, book | own | ✓ | — | ✓ |
| View / modify reservations | own (view, cancel) | ✓ | — | ✓ |
| Check-in / check-out, no-show | — | ✓ | — | ✓ |
| Guest profiles | own | ✓ | — | ✓ |
| Post / void charges | view own folio charges | ✓ (void in-house only) | — | ✓ |
| Invoices / payments | own (simulated pay) | ✓ | — | ✓ (+ void invoice) |
| Housekeeping tasks | — | create, assign | own + unassigned; start/complete own | ✓ |
| Rooms, room types, rate plans | view types/plans | view | view rooms | ✓ manage |
| Maintenance blocks | — | view | — | ✓ manage |
| Reports & dashboard | — | ✓ | — | ✓ |
| Cancellation policy terms | view | view | — | ✓ manage |
| Users, hotel settings, audit log | — | — | — | ✓ |

## Example responses (captured from the running API, fictional seed data)

`POST auth/login/` → 200 (tokens shortened)

```json
{"refresh": "<jwt>", "access": "<jwt>",
 "user": {"id": 4, "username": "diana.manager", "name": "Diana Achieng", "first_name": "Diana", "last_name": "Achieng",
          "email": "diana.manager@example.com", "role": "manager",
          "hotel": {"id": 1, "code": "NBO", "name": "OmniHotel Nairobi", "city": "Nairobi, Kenya", "currency": "KES",
                    "tax_rate": "16.00", "time_zone": "Africa/Nairobi"},
          "guest_id": null, "permissions": ["*"]}}
```

`GET reservations/?status=checked_in&page_size=1&ordering=code` → 200 (selected fields)

```json
{"count": 6, "next": "http://127.0.0.1:8000/api/v1/reservations/?ordering=code&page=2&page_size=1&status=checked_in", "previous": null,
 "results": [{"id": 16, "code": "OH-1016", "status": "checked_in", "guest_id": 4, "guest_name": "Kofi Mensah",
   "room_id": 7, "room_number": "201", "room_type_name": "Deluxe King", "rate_plan_name": "Bed & Breakfast",
   "check_in": "2026-11-29", "check_out": "2026-12-02", "nights": 3, "adults": 2, "children": 0,
   "nightly_rate": "15800.00", "room_total": "47400.00", "source": "direct",
   "invoice": {"id": 16, "number": "INV-5016", "status": "partially_paid", "total": "62872.00", "balance": "47072.00"},
   "stay": {"id": 16, "status": "in_house", "checked_in_at": "2026-11-29T11:35:00Z", "checked_out_at": null}}]}
```

Validation error — `POST guests/` with `{"first_name":"A","last_name":"","email":"not-an-email","phone":"abc","country":"Kenya"}` → 400

```json
{"status": 400, "detail": "Please correct the highlighted fields.", "code": "invalid",
 "fields": {"first_name": ["First name is required."], "last_name": ["Last name is required."],
            "email": ["Enter a valid email address."], "phone": ["Enter a valid phone number (digits, spaces, +, -)."],
            "country": ["Use a 2-letter country code (e.g. KE)."]}}
```

Permission denied — housekeeper `POST reservations/1/check-in/` → 403

```json
{"status": 403, "detail": "You do not have permission to perform this action.", "fields": {}, "code": "permission_denied"}
```

## Example: the 7-step workflow with curl

```bash
B=http://127.0.0.1:8000/api/v1
login() { curl -s -X POST $B/auth/login/ -H 'Content-Type: application/json' \
  -d "{\"username\":\"$1\",\"password\":\"Demo@1234\"}" | python -c "import sys,json;print(json.load(sys.stdin)['access'])"; }

# 1. Guest selects dates → availability
G=$(login amina.guest)
curl -s "$B/availability/?check_in=2026-12-20&check_out=2026-12-23&adults=2" -H "Authorization: Bearer $G"

# 2. Rate quote (nightly × nights + 16% VAT)
curl -s -X POST $B/quotes/ -H "Authorization: Bearer $G" -H 'Content-Type: application/json' \
  -d '{"rate_plan_id": 3, "check_in": "2026-12-20", "check_out": "2026-12-23"}'

# 3. Reservation (availability re-checked under a row lock; DB exclusion constraint prevents double booking)
curl -s -X POST $B/reservations/ -H "Authorization: Bearer $G" -H 'Content-Type: application/json' \
  -d '{"rate_plan_id": 3, "check_in": "2026-12-20", "check_out": "2026-12-23", "adults": 2}'

# 4. Arrival check-in (receptionist, on the arrival date; room must be clean and not blocked)
R=$(login brian.front)
curl -s -X POST $B/reservations/<id>/check-in/ -H "Authorization: Bearer $R"

# 5. Service charge → invoice totals update
curl -s -X POST $B/charges/ -H "Authorization: Bearer $R" -H 'Content-Type: application/json' \
  -d '{"reservation_id": <id>, "category": "restaurant", "description": "Dinner for two", "quantity": 2, "unit_price": "1500.00"}'

# 6. Check-out → invoice issued, room "dirty", departure-clean task created
curl -s -X POST $B/reservations/<id>/check-out/ -H "Authorization: Bearer $R"
curl -s -X POST $B/payments/ -H "Authorization: Bearer $R" -H 'Content-Type: application/json' \
  -d '{"invoice_id": <invoice id>, "amount": "1000.00", "method": "card_sim"}'

# 7. Room cleaning (housekeeper) → room "clean" / available again
H=$(login grace.hk)
curl -s -X POST $B/housekeeping-tasks/<task id>/assign/ -H "Authorization: Bearer $H" -H 'Content-Type: application/json' -d '{"assigned_to_id": <grace id>}'
curl -s -X POST $B/housekeeping-tasks/<task id>/start/ -H "Authorization: Bearer $H"
curl -s -X POST $B/housekeeping-tasks/<task id>/complete/ -H "Authorization: Bearer $H"
```

Example conflict (double booking):

```json
HTTP/1.1 409 Conflict
{"status": 409, "detail": "Room 205 is already booked (OH-1026). Double booking is not allowed.",
 "fields": {"room_id": ["Already booked for these dates."]}, "code": "conflict"}
```
