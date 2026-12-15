# Phase 2 setup and verification (Windows PowerShell)

The development application uses the local PostgreSQL database configured in the root `.env`. Keep credentials in `.env`; `.env.example` contains placeholders only. The initial accounts migration includes the custom user model and shop settings table.

## Apply or inspect migrations

```powershell
Set-Location C:\VyaparDesk\backend
.\.venv\Scripts\python.exe manage.py check
.\.venv\Scripts\python.exe manage.py showmigrations
.\.venv\Scripts\python.exe manage.py migrate
```

`AUTH_USER_MODEL` is `accounts.User` and must remain configured before migrations. Do not change the user model after initial migration without planning a data migration.

## Run the application

Backend, in one PowerShell window:

```powershell
Set-Location C:\VyaparDesk\backend
.\.venv\Scripts\python.exe manage.py runserver
```

Frontend, in a second PowerShell window:

```powershell
Set-Location C:\VyaparDesk\frontend
npm run dev
```

Open the Vite URL printed in the frontend window. The API is proxied to Django. Use the login screen to authenticate, then save the one shop profile under Shop settings. Local HTTP development should use `DJANGO_DEBUG=true`; production must use HTTPS and `DJANGO_DEBUG=false`.

## Run checks and tests

```powershell
Set-Location C:\VyaparDesk\backend
.\.venv\Scripts\python.exe manage.py check
.\.venv\Scripts\ruff.exe check .
.\.venv\Scripts\pytest.exe
```

```powershell
Set-Location C:\VyaparDesk\frontend
npm run build
npm run lint
npm test
```

Automated backend tests use a fresh in-memory SQLite database to avoid granting `CREATEDB` to the application's PostgreSQL role. Application development and migrations continue to use PostgreSQL. Phase 2 does not implement invoices, tax calculations, payments, invoice numbering, exports, printing, inventory, or accounting.
