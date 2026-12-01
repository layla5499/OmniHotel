# OmniHotel

Hotel Management System for reservations, front desk, housekeeping and billing, built for
**OmniTeckno Challenge 09**. Powered by OmniTeckno.

| Layer | Technology | Status |
|---|---|---|
| Frontend | React 18 + Vite 5 + React Router 6 | Phase 2: built, still on browser demo data (API hookup = Phase 4) |
| Backend | Django 5.2 + Django REST Framework + SimpleJWT | **Phase 3: built and tested (23 API tests)** |
| Database | PostgreSQL 18 | **Phase 3: migrations + fictional seed data** |
| Web server | Nginx reverse proxy + Gunicorn | Phase 6 |
| Hosting | Linux VPS | Phase 6 |

> **Current state (honest):** the Django REST API persists everything in PostgreSQL and enforces all business rules,
> roles and hotel isolation server-side. The React screens are **not wired to the API yet** (Phase 4); they still run
> against the browser demo store (`frontend/src/services/demoStore.js`). See
> [`docs/REQUIREMENTS_CHECKLIST.md`](docs/REQUIREMENTS_CHECKLIST.md).

## Run the backend (Django + PostgreSQL)

Prerequisites: Python 3.12, PostgreSQL 14+ (tested on 18) with an empty database and a role that owns it.
For `manage.py test` the role also needs `CREATEDB` (Django creates and drops a separate `test_<db>` database).

```bash
cd backend
python -m venv .venv
.venv/Scripts/activate            # Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env              # then edit .env: DJANGO_SECRET_KEY, POSTGRES_* (never commit .env)
python manage.py migrate          # creates tables, constraints and the btree_gist extension
python manage.py seed_demo        # fictional demo data (use --reset to re-seed ONLY the demo hotels)
python manage.py runserver        # http://127.0.0.1:8000/api/v1/   docs: /api/v1/docs/
python manage.py test             # 23 end-to-end API tests on PostgreSQL
```

Environment variables are documented in [`backend/.env.example`](backend/.env.example). For local work set
`DJANGO_DEBUG=True`; production keeps `DEBUG=False`, a long random secret key and `DJANGO_SECURE_SSL_REDIRECT=True`
behind Nginx/HTTPS. Optional: `python manage.py createsuperuser` for `/admin/`.

API reference with example requests: [`docs/API.md`](docs/API.md).

## Run the frontend

Prerequisites: Node.js 18+ (tested on 21.7).

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
npm run build      # production bundle in frontend/dist
node tests/workflow.test.mjs   # headless business-rule checks (28)
```

### Fictional test accounts (password `Demo@1234`, same for the API seed and the frontend demo)

| Role | Username |
|---|---|
| Guest | `amina.guest` |
| Receptionist | `brian.front` |
| Housekeeper | `grace.hk` |
| Manager | `diana.manager` |
| Manager, *other hotel* (tenant isolation) | `omar.manager` |

The login page also has one-click buttons for the first four.

### Windows note

If `npm install` fails with `spawn C:\Android\sdk ENOENT`, the system `ComSpec` environment variable
points at the wrong place. Set it to `C:\Windows\System32\cmd.exe`. Alternatively, run Vite directly:
`node node_modules/vite/bin/vite.js`.

## Modules

Login · Dashboard · Booking engine · Reservation calendar · Guest profiles · Front desk · Housekeeping ·
Maintenance · Rooms · Room types & rates · Service charges · Billing & invoices · Occupancy & revenue ·
Users & roles · Settings (hotel, cancellation policies, audit log). Guests also get Book a stay,
My reservations and My profile.

## Docs

* [`docs/REQUIREMENTS_CHECKLIST.md`](docs/REQUIREMENTS_CHECKLIST.md): F01–F12, roles, workflow and acceptance status
* [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): deployment diagram, ERD, state machines, constraints and permission matrix
* [`docs/API.md`](docs/API.md): endpoints per feature (F01–F12), error format, roles, curl walkthrough of the 7-step workflow

## Known limitations (Phase 3)

* The React UI still uses the browser demo store; connecting it to the API is Phase 4.
* Not deployed yet (Nginx/Gunicorn/VPS is Phase 6, pending approval).
* Payments are simulated; there are no refunds (a paid invoice's charges cannot be voided).
* Reports are computed on request (fine for a single hotel's volume; no caching/materialised views).
* Demo passwords are shared fictional credentials. Change `DEMO_PASSWORD` or the account passwords before any public deployment.

## Branding

Uses the official OmniTeckno logo (`frontend/public/omniteckno-logo.png`, unmodified). The accent `#00AEFF` and
the ink background `#060B14` were sampled from the logo file. The other surface and text tones are
approximations based on omniteckno.com. All tokens live in `frontend/src/styles/tokens.css`.

All data is fictional and all payments are simulated.
