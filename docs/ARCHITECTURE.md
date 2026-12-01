# OmniHotel — Architecture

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
├── backend/               Django + DRF   (Phase 3)
├── deployment/            nginx/, scripts/, systemd units (Phase 6)
└── docs/
```

## Frontend data flow (Phase 2)

```text
Page ──calls──▶ services/api.js ──(Phase 2)──▶ services/demoStore.js  (localStorage, business rules)
                               └─(Phase 4)──▶ fetch('/api/v1/…')      (Django REST, JWT)
```

Pages never touch storage directly; they call `api.*` functions that return Promises and throw
`ApiError { status, detail, fields }` — the same shape the DRF backend will return
(`{"detail": "...", "errors": {"field": ["msg"]}}`). Swapping the demo store for HTTP calls in Phase 4
does not require page rewrites.

**Important:** the demo store's rule checks are a UX preview only. In Phase 3 every rule is
re-implemented and enforced on the server (permissions, hotel isolation, overlap locking).

## Data model (planned for PostgreSQL — Phase 3)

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
* **MaintenanceBlock**: `scheduled → active → completed`, or `cancelled`.
* **Invoice**: `draft → issued → partially_paid → paid`; `void`.

### Key constraints

* `Room (hotel, number)` unique; `RoomType (hotel, code)` unique; `RatePlan (room_type, code)` unique.
* No overlapping active reservations per room: checked inside a transaction with
  `select_for_update()` on the room row (and a PostgreSQL exclusion constraint on
  `daterange(check_in, check_out)` where feasible).
* Money stored as `DecimalField(max_digits=12, decimal_places=2)`; the demo frontend uses integer
  cents to avoid floating-point errors.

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
