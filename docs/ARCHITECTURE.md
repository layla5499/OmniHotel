# OmniHotel — Architecture

> Status: frontend, API and database are implemented and tested locally (see [`TESTING.md`](TESTING.md)).
> Production deployment is designed and templated ([`DEPLOYMENT.md`](DEPLOYMENT.md)) but **not yet executed**.

## System overview

```mermaid
flowchart TB
  subgraph Browser
    UI["React SPA<br/>pages · components · BookingFlow"]
    FAC["services/api.js<br/>(page facade)"]
    ST["services/apiStore.js<br/>role-aware snapshot + mappers"]
    HT["services/http.js<br/>JWT, refresh, ApiError"]
    UI --> FAC --> ST --> HT
  end
  HT -->|"HTTPS JSON /api/v1"| API
  subgraph Django["Django + DRF"]
    API["views / routers<br/>JWT auth · ActionPermission (roles) · tenant-scoped querysets"]
    SER["serializers<br/>types, field validation, output shapes"]
    SVC["services.py<br/>business rules · transactions · row locks · audit"]
    API --> SER --> SVC
  end
  SVC -->|"ORM (psycopg 3)"| DB[("PostgreSQL<br/>constraints incl. no_double_booking")]
```

## Local development topology (what runs today)

```text
Browser ──▶ http://localhost:5173  Vite dev server (React, HMR)
                 └─ /api/*  proxied ──▶ http://127.0.0.1:8000  Django runserver ──▶ PostgreSQL 127.0.0.1:5432 / omnihotel_db
```

## Target deployment (PDF §10)

```mermaid
flowchart LR
  B["Browser<br/>React SPA (Vite build)"] -->|HTTPS 443| N["Nginx<br/>TLS, static files, reverse proxy"]
  N -->|"/ → frontend/dist"| S[(Static assets)]
  N -->|"/api/ → 127.0.0.1:8000"| G["Gunicorn<br/>Django + DRF"]
  G -->|psycopg| P[("PostgreSQL")]
```

* Linux VPS, systemd units for Gunicorn, Nginx terminates TLS (Let's Encrypt).
* All secrets via environment variables (`.env` on server, never committed; `.env.example` in repo).
* Health endpoint: `GET /api/v1/health/`.

## Repository layout

```text
OmniHotel/
├── frontend/              React 18 + Vite 5 + React Router 6
│   ├── public/omniteckno-logo.png   (official logo, unmodified)
│   └── src/
│       ├── components/    reusable UI (Button, DataTable, Modal, Field, Badge, charts …)
│       ├── layouts/       AppLayout (sidebar + topbar)
│       ├── pages/         one file per module
│       ├── routes/        route table + role guards
│       ├── services/      api facade, demo store, permissions, formatting
│       ├── context/       Auth, Data, Toast providers
│       ├── hooks/
│       └── styles/        tokens.css (brand tokens) + app.css
├── backend/               Django 5.2 + DRF 3.x
│   ├── config/            settings (env-driven), urls (/api/v1/, /admin/, OpenAPI docs)
│   ├── accounts/          custom User (role + hotel FK), permission matrix + DRF permission class
│   └── hotel/             models, services.py (business rules), serializers, views, urls,
│                          exceptions (error format), management/commands/seed_demo.py, tests/
├── deployment/            nginx/omnihotel.conf, systemd/omnihotel-gunicorn.service (templates)
└── docs/
```

## Frontend data flow

```text
Page ──▶ services/api.js ──▶ services/apiStore.js ──▶ services/http.js ──fetch──▶ /api/v1/… (Django REST, JWT)
            (same function       (role-aware snapshot,     (Bearer access token in memory,
             signatures as        mappers API⇄UI shape,      rotating refresh token, 401 → refresh
             Phase 2)             reload after every write)  → retry, errors → ApiError)
```

* After sign-in, `apiStore` loads only the endpoints the role may read; each mutation calls the API and then reloads
  the snapshot, so every screen shows what PostgreSQL holds (and the same data after a browser refresh).
* Mapping: snake_case → camelCase, decimal strings → integer cents (exact), numeric ids → strings. Invoice totals and
  today's room status come from the server (authoritative).
* "Today" and timestamps use the hotel time zone sent by the API (`Africa/Nairobi`), not the browser's.
* Loading (skeleton / session-restore screen), error (retry card), field-level validation (server messages under each
  field), 403 → "Permission denied" toasts/pages, 409 → "Not allowed" with the server's reason.

Pages never touch storage or `fetch` directly; they call `api.*` functions that return Promises and throw
`ApiError { status, detail, fields }`, mirroring the DRF error body
(`{"status": 400, "detail": "...", "fields": {"field": ["msg"]}}`).

**The server is the authority.** Every business rule, permission and tenant boundary is enforced in
`backend/hotel/services.py` and the DRF permission classes. The frontend keeps a few pure helpers
(`services/rules.js`) only for instant display (e.g. a calendar's future room status or a local fee estimate shown
until the server's preview arrives); writes are always validated by the API.

## Backend request flow

```text
HTTP ─▶ JWTAuthentication ─▶ ActionPermission (role matrix) ─▶ ViewSet (tenant-scoped queryset)
     ─▶ input serializer (types) ─▶ services.* (transaction + SELECT … FOR UPDATE on the Hotel row,
        business validation, state transitions, audit log) ─▶ PostgreSQL constraints ─▶ output serializer
```

## Data model (PostgreSQL)

Full table-by-table explanation: [`DATABASE.md`](DATABASE.md).

Implemented in `backend/hotel/models.py` and `backend/accounts/models.py`; migration
`hotel/migrations/0001_initial.py` (also enables the `btree_gist` extension). `UserProfile` below is the
custom `accounts.User` (role + hotel). Every business table has `hotel_id` (tenant), `created_at`, `updated_at`.

```mermaid
erDiagram
  Hotel ||--o{ RoomType : has
  Hotel ||--o{ Room : has
  Hotel ||--o{ Guest : has
  Hotel ||--o{ UserProfile : employs
  Hotel ||--o{ CancellationPolicy : defines
  RoomType ||--o{ Room : classifies
  RoomType ||--o{ RatePlan : priced_by
  CancellationPolicy ||--o{ RatePlan : applies_to
  Guest ||--o{ Reservation : books
  Room ||--o{ Reservation : assigned
  RatePlan ||--o{ Reservation : priced_with
  Reservation ||--o| Stay : becomes
  Reservation ||--o{ Charge : accrues
  Reservation ||--o| Invoice : billed_by
  Invoice ||--o{ Payment : settled_by
  Room ||--o{ HousekeepingTask : needs
  Room ||--o{ MaintenanceBlock : blocked_by
  UserProfile ||--o{ HousekeepingTask : assigned_to
  UserProfile ||--o{ AuditLog : performs
```

### State machines

* **Reservation**: `pending → confirmed → checked_in → checked_out`; `pending|confirmed → cancelled`;
  `confirmed → no_show`.
* **Room housekeeping**: `clean → dirty` (on checkout) `→ in_progress → clean`.
* **Room display status** (derived): `maintenance` (active block) › `occupied` (open Stay) ›
  `dirty`/`cleaning` › `available`.
* **HousekeepingTask**: `pending → in_progress → completed`.
* **MaintenanceBlock**: stored `scheduled → completed | cancelled`; displayed `scheduled / active / expired`
  derived from today's date. Completing a started block sets the room `dirty` and queues a deep clean.
* **Invoice**: `open` (guest in house) `→ issued` (checkout / cancellation fee) `→ partially_paid → paid`; `void`.
  Totals (`subtotal`, `tax_amount`, `total`, `amount_paid`) are recomputed by `services.refresh_invoice()`
  after every charge, payment, date change or checkout.
* **Stay**: `in_house → completed` (one per reservation; partial unique index: one in-house stay per room).

Joins: `Reservation` → `Guest`, `Room`, `RoomType`, `RatePlan` (→ `CancellationPolicy`); `Stay`/`Invoice` are
one-to-one with `Reservation`; `Charge` → `Reservation`; `Payment` → `Invoice`; `HousekeepingTask` → `Room`
(+ optional `Reservation`, assignee `User`); `MaintenanceBlock` → `Room`. The rate is copied onto the
reservation (`nightly_rate`) at booking time so later rate-plan edits never change existing bookings.

### Key constraints

* `Room (hotel, number)` unique; `RoomType (hotel, code)` unique; `RatePlan (room_type, code)` unique.
* `Room (hotel, lower(number))`, `Guest (hotel, lower(email))`, `CancellationPolicy (hotel, lower(name))`,
  `Reservation (hotel, code)`, `Invoice (hotel, number)` unique.
* **No double booking** — two layers: (1) every booking-affecting write runs in a transaction that locks the
  hotel row (`SELECT … FOR UPDATE`) and re-checks overlaps; (2) PostgreSQL exclusion constraint
  `no_double_booking`: `EXCLUDE USING gist (room_id WITH =, daterange(check_in, check_out) WITH &&)
  WHERE status IN ('pending','confirmed','checked_in')`. A race that slips past (1) fails at (2) and is
  returned as HTTP 409.
* Partial unique indexes: one in-house `Stay` per room; one open `HousekeepingTask` per (room, type).
* Check constraints: `check_out > check_in`, `end_date >= start_date`, positive money, capacity/quantity ranges.
* Money stored as `DecimalField(max_digits=12, decimal_places=2)` and serialised as exact strings; the
  demo frontend uses integer cents to avoid floating-point errors.

## Roles & permissions (summary)

| Capability | Guest | Receptionist | Housekeeper | Manager |
|---|:-:|:-:|:-:|:-:|
| Search availability / quote | ✔ | ✔ | | ✔ |
| Create reservation | own | ✔ | | ✔ |
| Cancel reservation | own, per policy | ✔ | | ✔ |
| Guest profiles | own | ✔ | | ✔ |
| Check-in / check-out | | ✔ | | ✔ |
| Post service charges | | ✔ | | ✔ |
| Invoices & payments | own (view/pay) | ✔ | | ✔ |
| Housekeeping tasks | | create / assign / view | own tasks: start / complete | ✔ |
| Rooms | | view | view | ✔ |
| Room types, rate plans, policies | view (via quote) | view | | ✔ |
| Maintenance blocks | | view | | ✔ |
| Reports & dashboards | | dashboard | | ✔ |
| Users & roles | | | | ✔ |

All data is scoped to the user's hotel (tenant). Two seeded hotels exist to demonstrate isolation.
