# OmniHotel — Requirements Checklist (Challenge 09)

Source of truth: `references/09_OmniHotel_Challenge (2).pdf` and `references/OmniTeckno_HR_Requirements.pdf`
(kept locally, excluded from Git).

Status legend:

| Status | Meaning |
|---|---|
| ✅ Done | Implemented **and** persisted in PostgreSQL via the Django API, verified |
| 🟡 Frontend demo | UI built and interactive; business rules run in a browser-side demo store (`localStorage`). **Not** persisted to a server yet |
| ⬜ Not started | Nothing implemented yet |

> Current phase: **Phase 2 — frontend complete for review.** Nothing is ✅ yet, because the backend
> (Phase 3) has not been started by design.

## Roles (PDF §1)

| Role | Frontend (demo) | Server-side enforcement |
|---|---|---|
| Guest | 🟡 booking portal, own reservations/invoices, profile | ⬜ |
| Receptionist | 🟡 front desk, bookings, guests, charges, billing | ⬜ |
| Housekeeper | 🟡 own housekeeping tasks, room status | ⬜ |
| Manager | 🟡 everything incl. rooms, rates, maintenance, reports, users | ⬜ |

## 7-step workflow (PDF §2)

| # | Step | Frontend (demo) | Backend |
|---|---|---|---|
| 1 | Guest selects dates | 🟡 Book a stay / Booking engine, date validation | ⬜ |
| 2 | Rate quote | 🟡 nightly × nights + VAT, per rate plan | ⬜ |
| 3 | Reservation | 🟡 availability re-checked at confirm time | ⬜ |
| 4 | Arrival check-in | 🟡 Front desk → creates Stay, room Occupied | ⬜ |
| 5 | Service charges | 🟡 posted to in-house reservation, updates invoice | ⬜ |
| 6 | Checkout | 🟡 closes Stay, issues invoice | ⬜ |
| 7 | Room cleaning | 🟡 checkout → room Dirty + auto housekeeping task → completed → room Clean | ⬜ |

## Core business rules (PDF §3)

| Rule | Frontend (demo) | Backend (DB constraint / transaction) |
|---|---|---|
| No double booking | 🟡 overlap check on create/move | ⬜ `select_for_update` + exclusion check |
| Rooms blocked during maintenance | 🟡 excluded from availability; conflicting blocks rejected | ⬜ |
| Check-out triggers cleaning status | 🟡 | ⬜ |

## Mandatory features (PDF §5) — each needs UI, model, API, authZ, validation, success/error state

| ID | Feature | UI screen | Frontend (demo) | Model | API | AuthZ | Validation |
|---|---|---|---|---|---|---|---|
| F01 | Room types & rate plans | Room types & rates | 🟡 | ⬜ | ⬜ | ⬜ | 🟡 client |
| F02 | Room inventory | Rooms | 🟡 | ⬜ | ⬜ | ⬜ | 🟡 client (unique number) |
| F03 | Availability search | Booking engine / Book a stay | 🟡 | ⬜ | ⬜ | ⬜ | 🟡 client |
| F04 | Reservation calendar | Calendar (timeline + list) | 🟡 | ⬜ | ⬜ | ⬜ | 🟡 client |
| F05 | Guest profiles | Guests / My profile | 🟡 | ⬜ | ⬜ | ⬜ | 🟡 client |
| F06 | Check-in & check-out | Front desk | 🟡 | ⬜ | ⬜ | ⬜ | 🟡 client |
| F07 | Housekeeping assignments | Housekeeping | 🟡 | ⬜ | ⬜ | ⬜ | 🟡 client |
| F08 | Maintenance blocking | Maintenance | 🟡 | ⬜ | ⬜ | ⬜ | 🟡 client |
| F09 | Service charges | Service charges | 🟡 | ⬜ | ⬜ | ⬜ | 🟡 client |
| F10 | Invoices & payments (simulated) | Billing | 🟡 | ⬜ | ⬜ | ⬜ | 🟡 client |
| F11 | Cancellation rules | Settings → policies, reservation cancel | 🟡 | ⬜ | ⬜ | ⬜ | 🟡 client |
| F12 | Occupancy & revenue dashboards | Dashboard / Reports | 🟡 computed from stored records | ⬜ | ⬜ | ⬜ | — |

## Integration expectations (PDF §6)

| Item | Status |
|---|---|
| Changes cascade to related status / counts / reports | 🟡 (single shared store) |
| Empty states | 🟡 |
| Form errors (field-level) | 🟡 |
| Confirmation for destructive actions | 🟡 |
| Permission-denied handling | 🟡 client route/action guards (server ⬜) |

## Screens (PDF §7)

Booking engine 🟡 · Calendar 🟡 · Front desk 🟡 · Housekeeping 🟡 · Billing 🟡 · Reports 🟡
Additional: Login, Dashboard, Rooms, Room types & rates, Guests, Maintenance, Service charges,
Users & roles, Settings, Guest portal (Book a stay, My stays, My profile) — all 🟡.

## Database (PDF §8) — ⬜ Phase 3

Hotel, RoomType, Room, RatePlan, Reservation, Guest, Stay, HousekeepingTask, Charge, Invoice
(+ User/Profile, MaintenanceBlock, Payment, CancellationPolicy, AuditLog). FKs, unique constraints,
timestamps, status choices, ownership, indexes, migrations, seed data.

## API (PDF §9) — ⬜ Phase 3

`/api/v1/` list/detail/create/update/transitions, JWT login/refresh/logout, `/me`, role authZ,
pagination, search/filter, consistent errors, OpenAPI docs.

## Deployment (PDF §10) — ⬜ Phase 6

Browser → Nginx (HTTPS) → Gunicorn/Django → PostgreSQL; env vars, production settings, static files,
migrations, `/api/v1/health/`, documented setup.

## Security (PDF §11) — ⬜ Phase 3+

Server-side permissions, hashed passwords, safe input handling, CSRF/CORS, secret management,
audit records, no real customer/payment data.

## Acceptance scenarios (PDF §12) — to be evidenced in Phase 5

| # | Scenario | Status |
|---|---|---|
| 1 | Guest creates valid record, persisted | ⬜ (demo-only now) |
| 2 | Dates → quote → reservation → check-in with visible status | ⬜ (demo-only now) |
| 3 | Invalid request → field-level feedback | ⬜ (client-side only now) |
| 4 | No access to protected actions / other tenant's data | ⬜ |
| 5 | Search, filter, pagination on saved DB records | ⬜ |
| 6 | Report reflects new / updated records | ⬜ (demo-only now) |
| 7 | Clean setup via README + migrations | ⬜ |

## Submission (PDF §13 + HR)

GitHub repo ⬜ · README ⬜ · schema/migrations/seed ⬜ · API docs ⬜ · screenshots ⬜ ·
10–15 min video ⬜ · public deployment URL ⬜ · test credentials ⬜ · architecture diagram 🟡 (docs/ARCHITECTURE.md) ·
known limitations ⬜

## Branding (HR §2)

| Item | Status |
|---|---|
| Official logo (`frontend/public/omniteckno-logo.png`, copied unmodified from `references/logo.png`) on login, sidebar, dashboard | 🟡 |
| Accent `#00AEFF` and background `#060B14` **sampled from the official logo pixels** | ✅ verified from asset |
| Other surface / text tones approximated from the website screenshot | approximation |
| Centralised tokens in `frontend/src/styles/tokens.css` | 🟡 |
| Responsive desktop / tablet / mobile | 🟡 |
