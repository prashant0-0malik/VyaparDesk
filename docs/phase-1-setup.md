# Initial local setup and run commands (Windows PowerShell)

## Prerequisites

- Python 3.12 and Node.js LTS with npm.
- PostgreSQL installed and running locally. This repository does not install or start PostgreSQL for you.

## Configure PostgreSQL

In a PostgreSQL administrative shell, create a local role and database (replace the local password):

```sql
CREATE ROLE vyapardesk LOGIN PASSWORD 'choose-a-local-password';
CREATE DATABASE vyapardesk OWNER vyapardesk;
```

Copy the placeholder environment file and edit the database URL and local secret:

```powershell
Copy-Item .env.example .env
notepad .env
```

Do not commit `.env`. `DATABASE_URL` should use the local role/password, for example `postgresql://<DB_USER>:<DB_PASSWORD>@localhost:5432/vyapardesk`.

## Start backend

```powershell
Set-Location C:\VyaparDesk\backend
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
python manage.py check
python manage.py runserver
```

Then open `http://127.0.0.1:8000/health/`. The endpoint is a liveness check only. Phase 2 adds the initial account/shop migration and authentication/settings API; see `phase-2-setup.md`.

## Start frontend (second PowerShell window)

```powershell
Set-Location C:\VyaparDesk\frontend
npm install
npm run dev
```

Open the Vite URL printed by the command (normally `http://localhost:5173`).

## Checks

```powershell
Set-Location C:\VyaparDesk\backend
python manage.py check
ruff check .
pytest
```

```powershell
Set-Location C:\VyaparDesk\frontend
npm run build
npm run lint
npm test
```

Backend `pytest` uses isolated in-memory SQLite test settings; PostgreSQL development migrations are separate. PostgreSQL concurrency tests require an explicitly selected disposable PostgreSQL test database (see `docs/testing.md`) and must never run against development or production. Never run migrations against production as part of local setup.

