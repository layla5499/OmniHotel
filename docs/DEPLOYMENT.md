# OmniHotel — Deployment guide (Linux VPS)

> **Status: documented, NOT yet executed.** No server has been provisioned and nothing is deployed. Phase 6 runs these
> steps only after written approval. Config templates live in [`deployment/`](../deployment/).

## Target architecture

```mermaid
flowchart LR
  B["Browser<br/>React SPA"] -->|"HTTPS :443"| N["Nginx<br/>TLS (Let's Encrypt), gzip,<br/>static files, reverse proxy"]
  N -->|"/  → frontend/dist (index.html fallback)"| S[("React build")]
  N -->|"/static/ → backend/staticfiles"| A[("Django admin assets")]
  N -->|"/api/ and /admin/ → 127.0.0.1:8000"| G["Gunicorn (systemd)<br/>Django + DRF"]
  G -->|"psycopg 3, localhost:5432"| P[("PostgreSQL 14+<br/>omnihotel_db")]
```

* The SPA and the API share one origin (`https://<domain>`), so the browser needs no CORS; the API is never exposed
  directly (Gunicorn listens on `127.0.0.1` only).
* PostgreSQL listens on localhost only; the firewall allows 22, 80 and 443.

## 1. Server preparation (Ubuntu 22.04/24.04)

```bash
sudo apt update && sudo apt -y upgrade
sudo apt -y install python3 python3-venv python3-pip postgresql postgresql-contrib nginx git ufw certbot python3-certbot-nginx
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt -y install nodejs   # build only
sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable
sudo adduser --system --group --home /srv/omnihotel omnihotel
```

## 2. PostgreSQL

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE omnihotel_user LOGIN PASSWORD '<generate-a-strong-password>';
CREATE DATABASE omnihotel_db OWNER omnihotel_user;
\c omnihotel_db
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- needed by the double-booking constraint
SQL
```

The application role only needs to own its database. `CREATEDB` is **not** needed in production (tests can run with
`DJANGO_TEST_SCHEMA`, see the README).

## 3. Code and backend

```bash
sudo -u omnihotel git clone https://github.com/<owner>/OmniHotel.git /srv/omnihotel/app   # private repo: use a deploy key
cd /srv/omnihotel/app/backend
sudo -u omnihotel python3 -m venv .venv
sudo -u omnihotel .venv/bin/pip install -r requirements.txt          # includes gunicorn on Linux
sudo -u omnihotel cp .env.example .env && sudo chmod 600 .env        # then edit it — never commit it
```

Production `backend/.env` (values are placeholders):

```dotenv
DJANGO_SECRET_KEY=<python -c "import secrets; print(secrets.token_urlsafe(60))">
DJANGO_DEBUG=False
DJANGO_ALLOWED_HOSTS=hotel.example.com
DJANGO_CSRF_TRUSTED_ORIGINS=https://hotel.example.com
DJANGO_SECURE_SSL_REDIRECT=True
DJANGO_HSTS_SECONDS=3600
CORS_ALLOWED_ORIGINS=https://hotel.example.com
POSTGRES_DB=omnihotel_db
POSTGRES_USER=omnihotel_user
POSTGRES_PASSWORD=<the password from step 2>
POSTGRES_HOST=127.0.0.1
POSTGRES_PORT=5432
DEMO_PASSWORD=<change before seeding a public demo>
```

```bash
sudo -u omnihotel .venv/bin/python manage.py check --deploy
sudo -u omnihotel .venv/bin/python manage.py migrate
sudo -u omnihotel .venv/bin/python manage.py collectstatic --noinput
sudo -u omnihotel .venv/bin/python manage.py seed_demo            # fictional demo data (optional)
sudo -u omnihotel .venv/bin/python manage.py createsuperuser     # optional, for /admin/
```

## 4. Frontend build

```bash
cd /srv/omnihotel/app/frontend
sudo -u omnihotel npm ci
sudo -u omnihotel npm run build        # → frontend/dist (VITE_API_BASE_URL defaults to /api/v1, same origin)
```

## 5. Gunicorn (systemd)

```bash
sudo cp /srv/omnihotel/app/deployment/systemd/omnihotel-gunicorn.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now omnihotel-gunicorn
sudo systemctl status omnihotel-gunicorn
curl -s http://127.0.0.1:8000/api/v1/health/        # {"status":"ok","database":"ok"}
```

## 6. Nginx + HTTPS

```bash
sudo cp /srv/omnihotel/app/deployment/nginx/omnihotel.conf /etc/nginx/sites-available/omnihotel
sudo sed -i 's/hotel.example.com/<your-domain>/g' /etc/nginx/sites-available/omnihotel
sudo ln -s /etc/nginx/sites-available/omnihotel /etc/nginx/sites-enabled/ && sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d <your-domain> --redirect          # obtains the certificate and enables HTTP→HTTPS
```

## 7. Verify

```bash
curl -s https://<your-domain>/api/v1/health/                      # {"status":"ok","database":"ok"}
curl -sI https://<your-domain>/ | head -1                          # HTTP/2 200
curl -s -o /dev/null -w '%{http_code}\n' https://<your-domain>/api/v1/reservations/   # 401 without a token
```

Then sign in through the browser with each role and run the 7-step workflow (or run
`frontend/tests/e2e-browser.mjs` against the server with `BASE`/`API` pointed at it — it adds fictional records).

## Updating a running server

```bash
cd /srv/omnihotel/app && sudo -u omnihotel git pull --ff-only
cd backend && sudo -u omnihotel .venv/bin/pip install -r requirements.txt \
  && sudo -u omnihotel .venv/bin/python manage.py migrate && sudo -u omnihotel .venv/bin/python manage.py collectstatic --noinput
cd ../frontend && sudo -u omnihotel npm ci && sudo -u omnihotel npm run build
sudo systemctl restart omnihotel-gunicorn
```

## Backups

Nightly `pg_dump -Fc omnihotel_db` to a directory outside the repository (see `docs/DATABASE.md`); keep `.env` and dumps
out of Git (`*.dump`, `*.sql` and `.env` are git-ignored).

## Security checklist for go-live

- [ ] `DJANGO_DEBUG=False`, long random `DJANGO_SECRET_KEY`, `.env` mode 600 and owned by the service user
- [ ] `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, `CORS_ALLOWED_ORIGINS` set to the real domain only
- [ ] HTTPS with automatic renewal (`systemctl list-timers | grep certbot`), HSTS enabled
- [ ] Gunicorn bound to 127.0.0.1, PostgreSQL bound to localhost, `ufw` allows only 22/80/443
- [ ] Demo passwords changed (or demo accounts disabled) on any publicly reachable instance
- [ ] `python manage.py check --deploy` passes (the HSTS subdomain/preload warnings are a domain decision)
