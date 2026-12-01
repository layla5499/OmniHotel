# OmniHotel — Requirements Checklist (Challenge 09)

Source of truth: `references/09_OmniHotel_Challenge (2).pdf` and `references/OmniTeckno_HR_Requirements.pdf`
(kept locally, excluded from Git).

Status legend:

| Status | Meaning |
|---|---|
| ✅ Done | Implemented and **verified by automated tests** (backend: `backend/hotel/tests/`, PostgreSQL) |
| 🟡 Frontend demo | UI built and interactive, but still running on the browser demo store (`localStorage`) |
| ⬜ Not started | Nothing implemented yet |

> Current phase: **Phase 3 — backend complete.** Django REST API + PostgreSQL implement every rule server-side
> (23/23 API tests pass). The React screens are **not yet connected** to the API — that is Phase 4. Until then the
> UI column stays 🟡.

## Roles (PDF §1)

| Role | Frontend | Server-side enforcement |
|---|---|---|
| Guest | 🟡 booking portal, own reservations/invoices, profile | ✅ own records only (others → 404) |
| Receptionist | 🟡 front desk, bookings, guests, charges, billing | ✅ |
| Housekeeper | 🟡 own housekeeping tasks, room status | ✅ own + unassigned tasks only |
| Manager | 🟡 everything incl. rooms, rates, maintenance, reports, users | ✅ own hotel only |

## 7-step workflow (PDF §2)

| # | Step | Frontend | Backend (API + DB writes) |
|---|---|---|---|
| 1 | Guest selects dates | 🟡 | ✅ `GET availability/` (date validation, capacity, blocked rooms excluded) |
| 2 | Rate quote | 🟡 | ✅ `POST quotes/` nightly × nights + VAT, policy attached |
| 3 | Reservation | 🟡 | ✅ `POST reservations/` re-check under lock, rate locked on booking |
| 4 | Arrival check-in | 🟡 | ✅ creates `Stay`, opens invoice, room → occupied |
| 5 | Service charges | 🟡 | ✅ `POST charges/` → invoice totals recomputed |
| 6 | Checkout | 🟡 | ✅ closes `Stay`, invoice issued, room → dirty, cleaning task created |
| 7 | Room cleaning | 🟡 | ✅ task start → room cleaning; complete → room clean/available |

Test: `WorkflowTests.test_complete_booking_to_housekeeping_workflow` runs all 7 steps across 3 roles.

## Core business rules (PDF §3)

| Rule | Backend enforcement | Test |
|---|---|---|
| No double booking | ✅ hotel-row lock + re-check, **plus PostgreSQL exclusion constraint** `no_double_booking` | `test_no_double_booking_api`, `test_no_double_booking_database_constraint`, `test_back_to_back_stays_are_allowed` |
| Rooms blocked during maintenance | ✅ excluded from availability, booking/check-in rejected, conflicting blocks rejected | `test_maintenance_blocks_room` |
| Check-out triggers cleaning status | ✅ room → dirty + `checkout_clean` task | workflow test |

## Mandatory features (PDF §5)

| ID | Feature | UI | Model | API | AuthZ | Validation |
|---|---|---|---|---|---|---|
| F01 | Room types & rate plans | 🟡 | ✅ | ✅ `room-types/`, `rate-plans/` | ✅ | ✅ |
| F02 | Room inventory | 🟡 | ✅ | ✅ `rooms/` (+ derived status) | ✅ | ✅ unique number |
| F03 | Availability search | 🟡 | ✅ | ✅ `availability/`, `quotes/` | ✅ | ✅ |
| F04 | Reservation calendar | 🟡 | ✅ | ✅ `reservations/`, `calendar/` | ✅ | ✅ |
| F05 | Guest profiles | 🟡 | ✅ | ✅ `guests/` | ✅ | ✅ |
| F06 | Check-in & check-out | 🟡 | ✅ `Stay` | ✅ `check-in/`, `check-out/`, `stays/` | ✅ | ✅ |
| F07 | Housekeeping assignments | 🟡 | ✅ | ✅ `housekeeping-tasks/` + assign/start/complete | ✅ | ✅ |
| F08 | Maintenance blocking | 🟡 | ✅ | ✅ `maintenance-blocks/` + complete/cancel | ✅ | ✅ |
| F09 | Service charges | 🟡 | ✅ | ✅ `charges/` + void | ✅ | ✅ |
| F10 | Invoices & payments (simulated) | 🟡 | ✅ | ✅ `invoices/`, `payments/` | ✅ | ✅ cannot exceed balance |
| F11 | Cancellation rules | 🟡 | ✅ | ✅ `cancellation-policies/`, `cancel-preview/`, `cancel/` | ✅ | ✅ |
| F12 | Occupancy & revenue dashboards | 🟡 | (computed) | ✅ `reports/summary/`, `reports/dashboard/` | ✅ | ✅ date range |

## Integration expectations (PDF §6)

| Item | Status |
|---|---|
| Changes cascade to related status / counts / reports | ✅ server-side (`test_report_reflects_new_records`) · UI 🟡 |
| Empty states, form errors, confirmations | 🟡 UI built; ✅ API returns field-level errors |
| Permission-denied handling | ✅ API 401/403/404 · 🟡 UI guards |

## Database (PDF §8)

✅ Hotel, RoomType, Room, RatePlan, Reservation, Guest, Stay, HousekeepingTask, Charge, Invoice + User, CancellationPolicy,
MaintenanceBlock, Payment, AuditLog · FKs · unique/check/exclusion constraints · timestamps · status choices · tenant
ownership · indexes · migrations · seed command (`seed_demo`). Joins and state transitions: `docs/ARCHITECTURE.md`.

## API (PDF §9)

✅ `/api/v1/` list/detail/create/update + status-transition actions · JWT login/refresh/logout · `/me` · role authZ ·
pagination · search/filter/ordering · consistent errors · OpenAPI (`/api/v1/schema/`, `/api/v1/docs/`) · `docs/API.md`.

## Deployment (PDF §10) — Phase 6

| Item | Status |
|---|---|
| Env vars, production settings (`DEBUG=False` hardening, proxy SSL header, HSTS) | ✅ settings; `check --deploy` clean apart from HSTS subdomain/preload (domain-dependent) |
| Health endpoint `/api/v1/health/` | ✅ |
| Nginx, Gunicorn, systemd, HTTPS on a VPS | ⬜ (needs your approval) |

## Security (PDF §11)

| Item | Status |
|---|---|
| Server-side permissions + tenant isolation | ✅ tested |
| Hashed passwords (Django PBKDF2) + password validators | ✅ |
| Safe input handling (ORM only, typed serializers, length limits) | ✅ |
| CORS allow-list (`CORS_ALLOWED_ORIGINS`), CSRF on session/admin, JWT in header | ✅ |
| Secret management (`backend/.env`, git-ignored; `.env.example` committed) | ✅ |
| Audit records (`audit-logs/`, incl. login/logout and every state change) | ✅ |
| Login rate limit (10/min) | ✅ tested |
| No real customer/payment data | ✅ fictional seed, simulated payments |
| Secure file uploads | n/a — no uploads in scope |

## Acceptance scenarios (PDF §12)

| # | Scenario | API | Through the UI |
|---|---|---|---|
| 1 | Guest creates valid record, persisted | ✅ | Phase 4 |
| 2 | Dates → quote → reservation → check-in with status updates | ✅ | Phase 4 |
| 3 | Invalid request → field-level feedback | ✅ | Phase 4 |
| 4 | No access to protected actions / other tenant's data | ✅ | Phase 4 |
| 5 | Search, filter, pagination on saved DB records | ✅ | Phase 4 |
| 6 | Report reflects new / updated records | ✅ | Phase 4 |
| 7 | Clean setup via README + migrations | ✅ locally (migrate + seed_demo on empty DB) | — |

## Submission (PDF §13 + HR)

GitHub repo ⬜ (not pushed — needs permission) · README 🟡 (backend section added) · schema/migrations/seed ✅ ·
API docs ✅ · screenshots ⬜ · walkthrough video ⬜ · deployment URL ⬜ · test credentials ✅ · architecture diagram ✅ ·
known limitations 🟡 (README)

## Branding (HR §2)

Unchanged from Phase 2: official logo on login, sidebar, dashboard; accent `#00AEFF` / background `#060B14` sampled from
the logo file; other tones approximated from the website screenshot.
