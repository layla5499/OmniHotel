# OmniHotel

Hotel Management System for reservations, front desk, housekeeping and billing, built for
**OmniTeckno Challenge 09**. Powered by OmniTeckno.

| Layer | Technology | Status |
|---|---|---|
| Frontend | React 18 + Vite 5 + React Router 6 | **Phase 2: built, demo data in the browser** |
| Backend | Django + Django REST Framework | Phase 3 (not started) |
| Database | PostgreSQL | Phase 3 (not started) |
| Web server | Nginx reverse proxy + Gunicorn | Phase 6 |
| Hosting | Linux VPS | Phase 6 |

> **Current state (honest):** every screen and workflow runs in the browser against a demo store
> (`frontend/src/services/demoStore.js`). It keeps fictional data in `localStorage` and enforces the business
> rules so the UX can be reviewed. It is **not** server persistence or a security boundary. Those come
> with the Django API. See [`docs/REQUIREMENTS_CHECKLIST.md`](docs/REQUIREMENTS_CHECKLIST.md).

## Run the frontend

Prerequisites: Node.js 18+ (tested on 21.7).

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
npm run build      # production bundle in frontend/dist
node tests/workflow.test.mjs   # headless business-rule checks (28)
```

### Fictional test accounts (password `Demo@1234`)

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
* [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): deployment diagram, ERD, state machines and permission matrix

## Branding

Uses the official OmniTeckno logo (`frontend/public/omniteckno-logo.png`, unmodified). The accent `#00AEFF` and
the ink background `#060B14` were sampled from the logo file. The other surface and text tones are
approximations based on omniteckno.com. All tokens live in `frontend/src/styles/tokens.css`.

All data is fictional and all payments are simulated.
