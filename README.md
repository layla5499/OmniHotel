# OmniHotel

Hotel Management System for reservations, front desk, housekeeping and billing, built for
**OmniTeckno Challenge 09**. Powered by OmniTeckno.

![OmniHotel dashboard](docs/screenshots/00-dashboard.png)

| Layer | Technology | Status |
|---|---|---|
| Frontend | React 18 + Vite 5 + React Router 6 | ✅ Connected to the API (JWT); all data from PostgreSQL |
| Backend | Django 5.2 + Django REST Framework + SimpleJWT + drf-spectacular | ✅ 23/23 API tests |
| Database | PostgreSQL 14+ (tested on 18) | ✅ Migrations, constraints, fictional seed data |
| Web server | Nginx reverse proxy + Gunicorn | 📄 Documented & templated ([`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)), not deployed |
| Hosting | Linux VPS | ⬜ Not deployed yet |

> **Current state:** a working MVP that runs locally. Sign-in, every screen and the whole booking-to-housekeeping
> workflow read and write PostgreSQL through the REST API; business rules, roles and hotel isolation are enforced on
> the server. **There is no public deployment URL yet.** All data is fictional and all payments are simulated.

## Contents

* [Features](#features) · [Quick start](#quick-start-local) · [Test accounts](#fictional-test-accounts)
* [Environment variables](#environment-variables) · [Tests](#tests) · [Project layout](#project-layout)
* [Known limitations](#known-limitations) · [Documentation](#documentation) · [Branding](#branding)

## Features

| ID | Feature | Screen(s) | API |
|---|---|---|---|
| F01 | Room types & rate plans | Room types & rates | `room-types/`, `rate-plans/` |
| F02 | Room inventory (live status) | Rooms | `rooms/` |
| F03 | Availability search & quotes | Booking engine, Book a stay | `availability/`, `quotes/` |
| F04 | Reservation calendar | Reservation calendar | `reservations/`, `calendar/` |
| F05 | Guest profiles | Guest profiles, My profile | `guests/` |
| F06 | Check-in & check-out | Front desk | `reservations/{id}/check-in/`, `…/check-out/`, `stays/` |
| F07 | Housekeeping assignments | Housekeeping | `housekeeping-tasks/` (+ assign/start/complete) |
| F08 | Maintenance blocking | Maintenance | `maintenance-blocks/` (+ complete/cancel) |
| F09 | Service charges | Service charges, Front desk | `charges/` (+ void) |
| F10 | Invoices & payments (simulated) | Billing & invoices, My reservations | `invoices/`, `payments/` |
| F11 | Cancellation rules | Settings → policies, reservation cancel | `cancellation-policies/`, `…/cancel-preview/`, `…/cancel/` |
| F12 | Occupancy & revenue dashboards | Dashboard, Occupancy & revenue | `reports/summary/`, `reports/dashboard/` |

**Seven-step workflow:** guest selects dates → rate quote (nightly × nights + 16 % VAT) → reservation → arrival
check-in (stay opened, invoice opened, room occupied) → service charges (invoice recalculated) → check-out (invoice
issued, room **dirty**, departure-clean task created) → housekeeping completes the clean (room **clean/available**).

**Core rules:** no double booking (row lock + PostgreSQL exclusion constraint), rooms blocked during maintenance
(excluded from availability, booking and check-in), check-out triggers cleaning status.

**Roles:** Guest · Receptionist · Housekeeper · Manager, enforced server-side; two seeded hotels demonstrate tenant
isolation. Screenshots of every module: [`docs/screenshots/`](docs/screenshots/).

## Quick start (local)

Prerequisites: **Python 3.12**, **PostgreSQL 14+** (tested on 18) with an empty database owned by the app role,
**Node.js 18+** (tested on 21.7). Windows commands are shown; on Linux/macOS use `source .venv/bin/activate`.

```bash
# 1. Backend
cd backend
python -m venv .venv
.venv/Scripts/activate
pip install -r requirements.txt
cp .env.example .env              # edit: DJANGO_SECRET_KEY, DJANGO_DEBUG=True for local work, POSTGRES_* (never commit .env)
python manage.py migrate          # tables, constraints, btree_gist extension
python manage.py seed_demo        # fictional demo data (--reset re-creates ONLY the two demo hotels)
python manage.py runserver        # API http://127.0.0.1:8000/api/v1/  ·  docs http://127.0.0.1:8000/api/v1/docs/

# 2. Frontend (second terminal)
cd frontend
npm install
npm run dev                       # http://localhost:5173  (Vite proxies /api → 127.0.0.1:8000)
```

Open **http://localhost:5173** and sign in with a test account (the login page has one-click buttons).

| URL | What |
|---|---|
| http://localhost:5173 | React app |
| http://127.0.0.1:8000/api/v1/ | REST API root |
| http://127.0.0.1:8000/api/v1/docs/ · `/redoc/` · `/schema/` | OpenAPI (Swagger UI, ReDoc, raw schema) |
| http://127.0.0.1:8000/api/v1/health/ | Health check (`{"status":"ok","database":"ok"}`) |
| http://127.0.0.1:8000/admin/ | Django admin (after `createsuperuser`) |

Production build: `cd frontend && npm run build` → `frontend/dist`. Deployment: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

**Windows note:** if `npm install` fails with `spawn C:\Android\sdk ENOENT`, the system `ComSpec` variable points at the
wrong place — set it to `C:\Windows\System32\cmd.exe` (or run Vite directly with `node node_modules/vite/bin/vite.js`).

## Fictional test accounts

Password for all: `Demo@1234` (set by `DEMO_PASSWORD` when seeding — change it before any public deployment).

| Role | Username | Home screen |
|---|---|---|
| Guest | `amina.guest` | Book a stay / My reservations |
| Receptionist | `brian.front` | Dashboard, front desk, bookings, billing |
| Housekeeper | `grace.hk` | Housekeeping |
| Manager | `diana.manager` | Everything incl. rooms, rates, maintenance, reports, users, settings |
| Manager, *other hotel* | `omar.manager` | Mombasa hotel only (tenant isolation) |

## Environment variables

Backend (`backend/.env`, template [`backend/.env.example`](backend/.env.example)):

| Variable | Purpose | Example / default |
|---|---|---|
| `DJANGO_SECRET_KEY` | Signing key — long random value (required) | `python -c "import secrets;print(secrets.token_urlsafe(60))"` |
| `DJANGO_DEBUG` | `True` only for local development | `False` |
| `DJANGO_ALLOWED_HOSTS` | Host names served | `localhost,127.0.0.1` |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | Origins for CSRF (admin) | `http://localhost:5173` |
| `DJANGO_SECURE_SSL_REDIRECT` / `DJANGO_HSTS_SECONDS` | HTTPS hardening when `DEBUG=False` | `True` / `3600` |
| `DJANGO_TIME_ZONE` | Hotel time zone ("today", reports) | `Africa/Nairobi` |
| `CORS_ALLOWED_ORIGINS` | Browser origins allowed to call the API | `http://localhost:5173` |
| `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_HOST` / `POSTGRES_PORT` | Database connection (empty password → pgpass file) | `omnihotel_db` / `omnihotel_user` / — / `127.0.0.1` / `5432` |
| `JWT_ACCESS_MINUTES` / `JWT_REFRESH_DAYS` | Token lifetimes | `15` / `1` |
| `LOGIN_THROTTLE_RATE` | Login/registration rate limit | `10/min` |
| `DEMO_PASSWORD` | Password for the fictional seeded accounts | `Demo@1234` |
| `DJANGO_TEST_SCHEMA` | Run tests in a throwaway schema (no `CREATEDB` needed) | `omnihotel_test` |

Frontend (`frontend/.env`, optional): `VITE_API_BASE_URL` (default `/api/v1`, same origin).

## Tests

```bash
cd backend
python manage.py test                                      # 23 API tests (role needs CREATEDB), or:
DJANGO_TEST_SCHEMA=omnihotel_test python manage.py test    # same tests in a throwaway schema, real data untouched

cd frontend
node tests/workflow.test.mjs                               # 29 unit checks (rule helpers, API adapter, time zone)
npm run build                                              # production build
# Browser E2E (both servers running + Chrome); workflow/modules ADD fictional records:
node --experimental-websocket tests/e2e-browser.mjs  e2e-output      # 7-step workflow, roles, double booking …
node --experimental-websocket tests/e2e-modules.mjs  e2e-output      # F01, F02, F08, F11 through the UI
SHOT_DIR=../docs/screenshots node --experimental-websocket tests/e2e-responsive.mjs e2e-output   # 390–1440 px (read-only)
```

Latest results (Phase 5): backend **23/23**, unit **29/29**, build ✅, browser workflow **64/64**, modules **13/13**,
responsive **35/35**, 0 JS errors, 0 server errors. Details and the per-feature PASS matrix:
[`docs/TESTING.md`](docs/TESTING.md).

## Project layout

```text
OmniHotel/
├── backend/                 Django project
│   ├── config/              settings (env-driven), urls, wsgi
│   ├── accounts/            custom User (role + hotel), permission matrix
│   └── hotel/               models, services (business rules), serializers, views, urls, seed command, tests
├── frontend/                React + Vite SPA
│   ├── public/              official OmniTeckno logo
│   ├── src/services/        http.js (JWT client), apiStore.js (API data + mappers), api.js (page facade), rules, format
│   ├── src/pages/ …         one file per module; components/, layouts/, context/, styles/
│   └── tests/               unit checks + browser E2E (workflow, modules, responsive)
├── deployment/              Nginx site + systemd (Gunicorn) templates
└── docs/                    architecture, database, API, deployment, testing, checklist, screenshots
```

## Known limitations

* **Not deployed:** no VPS or public URL yet; deployment is documented and templated but not executed.
* **Client-side lists:** each screen loads the hotel's records (paged API calls) and searches/filters/paginates them in
  the browser. Fine for one hotel's volume; the API's server-side search, filters and pagination are ready for larger data.
* **Freshness:** data reloads after every change, on window focus and every 60 s — no live push (websockets).
* **Payments are simulated** (no gateway); there are no refunds, so a fully paid invoice's charges cannot be voided.
* **Reports** are computed on request (no caching/materialised views); currency is KES only; one time zone per installation.
* **Sessions:** the refresh token is stored in sessionStorage (localStorage with "keep me signed in"); the access token
  lives in memory. An XSS flaw could read the refresh token — mitigated by short lifetimes, rotation and blacklisting.
* **Accounts:** guests can self-register through the API (`auth/register/`), but there is no registration screen, no
  password-reset/e-mail flow and no 2FA. Demo accounts share one fictional password.
* **No file uploads** in scope (none needed), no i18n, no automated CI pipeline yet.
* **Responsive:** navigation becomes a drawer at ≤ 1024 px; very wide tables scroll inside their card on phones.
* `frontend/src/services/demoStore.js` / `seed.js` are the legacy Phase 2 browser demo, kept only for the rule-helper
  unit checks; the app and the production bundle do not include them.

## Documentation

* [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — system & deployment diagrams, request flow, state machines, roles
* [`docs/DATABASE.md`](docs/DATABASE.md) — schema, ERD, constraints, joins, state transitions, seed, backups
* [`docs/API.md`](docs/API.md) — endpoints per feature, conventions, error format, real example responses, curl walkthrough
* [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — Linux VPS with Nginx, Gunicorn, PostgreSQL, HTTPS (not yet executed)
* [`docs/TESTING.md`](docs/TESTING.md) — test suites, commands and the latest results
* [`docs/REQUIREMENTS_CHECKLIST.md`](docs/REQUIREMENTS_CHECKLIST.md) — challenge requirements vs. status
* Interactive API docs: `/api/v1/docs/` on a running backend

## Branding

Uses the official OmniTeckno logo (`frontend/public/omniteckno-logo.png`, unmodified). The accent `#00AEFF` and the
ink background `#060B14` were sampled from the logo file; the other surface and text tones are approximations based
on omniteckno.com. All tokens live in `frontend/src/styles/tokens.css`.

All data is fictional and all payments are simulated.
