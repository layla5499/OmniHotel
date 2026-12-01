# OmniHotel — Testing

## Test suites

| Suite | Location | What it covers | Command |
|---|---|---|---|
| Backend API tests (Django `APITestCase`, PostgreSQL) | `backend/hotel/tests/test_api.py` | Auth (login, refresh rotation, logout blacklist, rate limit, hashing, registration), 7-step workflow, double booking (API + DB constraint), maintenance, cancellation fees, role matrix, guest/tenant isolation, field validation, CRUD + uniqueness, search/filter/pagination, reports, health + OpenAPI | `python manage.py test` (needs `CREATEDB`) or `DJANGO_TEST_SCHEMA=omnihotel_test python manage.py test` |
| Frontend unit checks (Node) | `frontend/tests/workflow.test.mjs` | Shared rule helpers (overlaps, room status, invoice maths, cancellation), the API adapter (exact decimal → cents, record mapping, server totals) and UTC → hotel-day conversion | `node tests/workflow.test.mjs` |
| Production build | `frontend/` | Vite build of the SPA | `npm run build` |
| Browser E2E — workflow | `frontend/tests/e2e-browser.mjs` | Real UI → API → PostgreSQL in headless Chrome: login, all roles × pages, the 7 steps (each step re-checked in the DB), refresh persistence, double booking, validation, permissions, audit log, reports | `node --experimental-websocket tests/e2e-browser.mjs <out-dir>` |
| Browser E2E — modules | `frontend/tests/e2e-modules.mjs` | F01 room types & rates, F02 rooms, F08 maintenance blocking, F11 cancellation through the UI | `node --experimental-websocket tests/e2e-modules.mjs <out-dir>` |
| Browser E2E — responsive | `frontend/tests/e2e-responsive.mjs` | Every role's pages at 390 / 768 / 1024 / 1440 px: no horizontal page scroll, no JS errors, drawer navigation ≤ 1024 px, dialogs fit on phones; writes `docs/screenshots/` | `SHOT_DIR=../docs/screenshots node --experimental-websocket tests/e2e-responsive.mjs <out-dir>` |

Browser tests need both servers running (`runserver` on :8000, `npm run dev` on :5173), seeded demo data and Google
Chrome (`CHROME_PATH` to override). The workflow and module tests **add fictional records** to the database they run
against (they never delete); the responsive test is read-only. Logins are paced to respect the API's 10/min limit.

## Phase 5 results (local, 1 Dec 2026 hotel time)

Environment: Windows 10, Python 3.12, Django 5.2.19, PostgreSQL 18.7, Node 21.7, Chrome headless.
URLs: React http://localhost:5173 · API http://127.0.0.1:8000/api/v1/ · docs http://127.0.0.1:8000/api/v1/docs/

| Suite | Result |
|---|---|
| Backend API tests | **23 passed, 0 failed, 0 errors** (schema-isolated run; real `public` row counts identical before/after) |
| Migrations | 33 applied, 0 pending; `makemigrations --check`: no changes |
| Frontend unit checks | **29 passed, 0 failed** |
| Production build | **PASS** (357 kB JS / 104 kB gzip) |
| Browser E2E — workflow | **64 passed, 0 failed** · 0 JS errors · 0 API 5xx |
| Browser E2E — modules | **13 passed, 0 failed** · 0 JS errors · 0 API 5xx |
| Browser E2E — responsive | **35 passed, 0 failed** · 0 JS errors |
| API server log over all runs | 15,913 requests, **0 × 5xx, 0 tracebacks** |

### Feature matrix

| Feature / requirement | Result | Evidence |
|---|---|---|
| Authentication (JWT login, refresh, logout, session restore after refresh, bad password, rate limit) | PASS | AuthTests (7), E2E login checks |
| Four roles & permissions (server 403/404, UI permission pages) | PASS | PermissionTests, 36 role × page checks |
| Tenant isolation (other hotel → 404) | PASS | TenantIsolationTests |
| F01 Room types & rate plans | PASS | E2E modules (validation, update, plans tab), API CRUD tests |
| F02 Room inventory | PASS | E2E modules (17 rooms, unique number), API tests |
| F03 Availability search | PASS | Step 1 + maintenance exclusion |
| F04 Reservation calendar / reservations | PASS | Step 3, calendar page, API filters |
| F05 Guest profiles | PASS | E2E field validation, guest self-service tests |
| F06 Check-in & check-out | PASS | Steps 4 and 6 |
| F07 Housekeeping assignments | PASS | Step 7 (claim → start → room ready) |
| F08 Maintenance blocking | PASS | conflict refused, block → excluded from availability → cancelled |
| F09 Service charges | PASS | Step 5 (invoice recalculated) |
| F10 Invoices & payments (simulated) | PASS | overpayment rejected, full payment → paid |
| F11 Cancellation rules | PASS | server fee preview, cancel persisted, non-refundable fee test |
| F12 Occupancy & revenue | PASS | reports page, `test_report_reflects_new_records` |
| 7-step workflow, persistence after refresh | PASS | E2E Steps 1–7, reload checks |
| No double booking | PASS | API 409, DB exclusion constraint, stale-quote UI test |
| Responsive layouts | PASS | 35 checks at 4 widths |

### Issues found during Phase 5

| Issue | Type | Resolution |
|---|---|---|
| "Service charges today" and "Completed today" KPIs compared the UTC date of API timestamps with the hotel's date — wrong between 00:00 and 03:00 Nairobi time | **application bug** (Phase 4) | fixed: `dayOf()` converts timestamps to the hotel day; unit check added |
| API docs claimed timestamps carry a `+03:00` offset; the API returns UTC (`Z`) | documentation error | corrected; examples in `API.md` replaced with real captured responses |
| `.gitignore` line `*.log` + `staticfiles/` had merged into one pattern | repo hygiene bug (Phase 3) | fixed; history checked — no `.log`/`staticfiles` ever committed |
| E2E harness failed with a relative output folder (Chrome needs an absolute profile path) | test bug | path resolved to absolute in all three tests |
| Module test clicked a previous run's cancelled block (reused reason text) | test bug | unique reason per run; leftover block #5 cancelled through the UI |
| Screenshots captured before API data replaced loading skeletons | test bug | responsive test waits for skeletons to disappear |
| 1024 px expected to show the fixed sidebar | wrong expectation | design uses the drawer at ≤ 1024 px; test updated |

One application defect (UTC vs. hotel day) was found and fixed; no data was deleted or modified to fix anything.

### Records added to the dev database by Phase 5 runs

Reservations OH-1047 (full workflow, checked out & paid), OH-1048/OH-1049 (double-booking test, cancelled),
OH-1050/OH-1051 (cancellation tests, cancelled); maintenance blocks #5 and #6 (cancelled); one no-op save of the
Standard Queen room type per module run. Nothing was deleted.
