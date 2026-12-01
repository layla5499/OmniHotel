# OmniHotel — Requirements Checklist (Challenge 09)

Source of truth: `references/09_OmniHotel_Challenge (2).pdf` and `references/OmniTeckno_HR_Requirements.pdf`
(kept locally, excluded from Git).

Status legend:

| Status | Meaning |
|---|---|
| ✅ Done | Implemented and **verified by automated tests** (backend `backend/hotel/tests/` on PostgreSQL; browser E2E `frontend/tests/e2e-*.mjs`) |
| 📄 Documented | Designed, documented and templated, not executed |
| ⬜ Not started | Nothing implemented yet |

> Current phase: **Phase 5 — testing & documentation complete (local).** No browser-only data remains in the app.
> Evidence ([`TESTING.md`](TESTING.md)): backend 23/23 · unit 29/29 · build ✅ · browser workflow 64/64 · modules
> 13/13 · responsive 35/35 · 0 JS errors · 0 server errors. Not deployed (Phase 6 needs approval).

## Roles (PDF §1)

| Role | Frontend (API-backed) | Server-side enforcement |
|---|---|---|
| Guest | ✅ booking portal, own reservations/invoices, profile | ✅ own records only (others → 404) |
| Receptionist | ✅ front desk, bookings, guests, charges, billing | ✅ |
| Housekeeper | ✅ own housekeeping tasks, room status | ✅ own + unassigned tasks only |
| Manager | ✅ everything incl. rooms, rates, maintenance, reports, users | ✅ own hotel only |

## 7-step workflow (PDF §2)

| # | Step | Browser E2E (UI → API → DB) | Backend (API + DB writes) |
|---|---|---|---|
| 1 | Guest selects dates | ✅ | ✅ `GET availability/` (date validation, capacity, blocked rooms excluded) |
| 2 | Rate quote | ✅ | ✅ `POST quotes/` nightly × nights + VAT, policy attached |
| 3 | Reservation | ✅ persists after refresh | ✅ `POST reservations/` re-check under lock, rate locked on booking |
| 4 | Arrival check-in | ✅ | ✅ creates `Stay`, opens invoice, room → occupied |
| 5 | Service charges | ✅ | ✅ `POST charges/` → invoice totals recomputed |
| 6 | Checkout | ✅ + simulated payment | ✅ closes `Stay`, invoice issued, room → dirty, cleaning task created |
| 7 | Room cleaning | ✅ claim → start → room ready | ✅ task start → room cleaning; complete → room clean/available |

Tests: `WorkflowTests.test_complete_booking_to_housekeeping_workflow` (API, 3 roles) and `frontend/tests/e2e-browser.mjs` (real UI, 3 roles, each step re-checked in the database).

## Core business rules (PDF §3)

| Rule | Backend enforcement | Test |
|---|---|---|
| No double booking | ✅ hotel-row lock + re-check, **plus PostgreSQL exclusion constraint** `no_double_booking` | `test_no_double_booking_api`, `test_no_double_booking_database_constraint`, `test_back_to_back_stays_are_allowed` |
| Rooms blocked during maintenance | ✅ excluded from availability, booking/check-in rejected, conflicting blocks rejected | `test_maintenance_blocks_room` |
| Check-out triggers cleaning status | ✅ room → dirty + `checkout_clean` task | workflow test |

## Mandatory features (PDF §5)

| ID | Feature | UI | Model | API | AuthZ | Validation |
|---|---|---|---|---|---|---|
| F01 | Room types & rate plans | ✅ | ✅ | ✅ `room-types/`, `rate-plans/` | ✅ | ✅ |
| F02 | Room inventory | ✅ | ✅ | ✅ `rooms/` (+ derived status) | ✅ | ✅ unique number |
| F03 | Availability search | ✅ | ✅ | ✅ `availability/`, `quotes/` | ✅ | ✅ |
| F04 | Reservation calendar | ✅ | ✅ | ✅ `reservations/`, `calendar/` | ✅ | ✅ |
| F05 | Guest profiles | ✅ | ✅ | ✅ `guests/` | ✅ | ✅ |
| F06 | Check-in & check-out | ✅ | ✅ `Stay` | ✅ `check-in/`, `check-out/`, `stays/` | ✅ | ✅ |
| F07 | Housekeeping assignments | ✅ | ✅ | ✅ `housekeeping-tasks/` + assign/start/complete | ✅ | ✅ |
| F08 | Maintenance blocking | ✅ | ✅ | ✅ `maintenance-blocks/` + complete/cancel | ✅ | ✅ |
| F09 | Service charges | ✅ | ✅ | ✅ `charges/` + void | ✅ | ✅ |
| F10 | Invoices & payments (simulated) | ✅ | ✅ | ✅ `invoices/`, `payments/` | ✅ | ✅ cannot exceed balance |
| F11 | Cancellation rules | ✅ | ✅ | ✅ `cancellation-policies/`, `cancel-preview/`, `cancel/` | ✅ | ✅ |
| F12 | Occupancy & revenue dashboards | ✅ | (computed) | ✅ `reports/summary/`, `reports/dashboard/` | ✅ | ✅ date range |

## Integration expectations (PDF §6)

| Item | Status |
|---|---|
| Changes cascade to related status / counts / reports | ✅ server-side + UI (snapshot reload after every write; E2E checks room status, invoice, task, audit log, reports) |
| Empty states, form errors, confirmations | ✅ server field errors shown under each field (E2E: guest form, overpayment) |
| Permission-denied handling | ✅ API 401/403/404 · UI permission pages + toasts (E2E) |

## Database (PDF §8)

✅ Hotel, RoomType, Room, RatePlan, Reservation, Guest, Stay, HousekeepingTask, Charge, Invoice + User, CancellationPolicy,
MaintenanceBlock, Payment, AuditLog · FKs · unique/check/exclusion constraints · timestamps · status choices · tenant
ownership · indexes · migrations · seed command (`seed_demo`). Schema, joins and state transitions: [`DATABASE.md`](DATABASE.md).

## API (PDF §9)

✅ `/api/v1/` list/detail/create/update + status-transition actions · JWT login/refresh/logout · `/me` · role authZ ·
pagination · search/filter/ordering · consistent errors · OpenAPI (`/api/v1/schema/`, `/api/v1/docs/`) · `docs/API.md`.

## Deployment (PDF §10) — Phase 6 (documented, not executed)

| Item | Status |
|---|---|
| Env vars, production settings (`DEBUG=False` hardening, proxy SSL header, HSTS) | ✅ settings; `check --deploy` clean apart from HSTS subdomain/preload (domain-dependent) |
| Health endpoint `/api/v1/health/` | ✅ |
| Nginx, Gunicorn, systemd, HTTPS on a VPS | 📄 [`DEPLOYMENT.md`](DEPLOYMENT.md) + `deployment/` templates · ⬜ not deployed (needs approval) |
| Responsive UI (390 / 768 / 1024 / 1440 px) | ✅ `e2e-responsive.mjs` 35/35 |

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
| 1 | Guest creates valid record, persisted | ✅ | ✅ |
| 2 | Dates → quote → reservation → check-in with status updates | ✅ | ✅ |
| 3 | Invalid request → field-level feedback | ✅ | ✅ |
| 4 | No access to protected actions / other tenant's data | ✅ | ✅ |
| 5 | Search, filter, pagination on saved DB records | ✅ | ✅ (client-side over API data) |
| 6 | Report reflects new / updated records | ✅ | ✅ |
| 7 | Clean setup via README + migrations | ✅ locally (migrate + seed_demo on empty DB) | — |

## Submission (PDF §13 + HR)

| Item | Status |
|---|---|
| Git repository (private GitHub) | ✅ pushed up to `c8289b0` (Phase 4); Phase 5 commit local until approved |
| README (prerequisites, env vars, install, migrate, seed, run, test, deploy) | ✅ |
| Schema / migrations / sample data | ✅ [`DATABASE.md`](DATABASE.md), `backend/*/migrations/`, `seed_demo` |
| API documentation + example requests | ✅ [`API.md`](API.md) (real responses), OpenAPI at `/api/v1/docs/` |
| Screenshots of each required module | ✅ [`screenshots/`](screenshots/) (desktop + phone) |
| 5–10 min walkthrough video / live demo link | ⬜ not produced (needs a person to record) |
| Deployment URL | ⬜ none — not deployed |
| Test credentials per role (fictional) | ✅ README |
| Architecture diagram | ✅ [`ARCHITECTURE.md`](ARCHITECTURE.md), [`DEPLOYMENT.md`](DEPLOYMENT.md) |
| Known limitations | ✅ README |

## Branding (HR §2)

Unchanged from Phase 2: official logo on login, sidebar, dashboard; accent `#00AEFF` / background `#060B14` sampled from
the logo file; other tones approximated from the website screenshot.
