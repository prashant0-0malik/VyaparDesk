# Windows customer release: isolation and acceptance plan

Status: corrected Windows 11 single-PC pilot package `20261103d` was built after a customer-reported setup failure and passed package integrity and Caddy configuration checks. It has not yet been installed on the customer's PC. It is unsigned and is not a generally released or production-certified installer. The earlier Windows LAN installers were withdrawn. This document does not authorize changes to an existing PostgreSQL service.

## Target and current blocker

Initial target is Windows 11 x64, including Home. Windows Server support needs separate verification. Customers should install once on a designated host and use a browser; LAN clients do not need Python, Node.js or PostgreSQL.

**Scope update, 1 November 2026:** the user confirmed this first customer will use only the host PC. The active target is therefore `https://localhost:8443`, with no LAN listener, router change or firewall opening. Earlier LAN acceptance requirements are deferred, not silently treated as verified. No VirtualBox installation is authorized or planned.

The customer has a shared Windows 11 Home computer with an existing PostgreSQL installation and unrelated databases. It must not be used for installation, restart, upgrade or uninstall experiments.

Read-only inspection of the development PC found Windows 11 Home Single Language x64, 15.8 GiB RAM, 269.5 GiB available on C:, firmware virtualization enabled and SLAT support. No hypervisor was reported running. Windows Sandbox executable, Hyper-V PowerShell module, and the checked standard VirtualBox/VMware installation paths were absent. These observations do not prove a VM will boot or that no other virtualization product exists.

The user selected preparation **without VirtualBox** on 30 October 2026. No virtualization software will be installed. The VM approach below is retained only as a possible future isolated test method, not the active next step. A legally licensed guest, suitable resources and explicit approval for driver installation would be required.

Oracle documents Windows hosts and GPLv3 licensing for the base package. Do not install the separately licensed Extension Pack. Microsoft's 90-day Enterprise evaluation can support preliminary testing subject to its terms; it does not verify Windows Home compatibility or license a customer's operating system. Exact Home-edition acceptance remains a release gate.

Sources: [Oracle VirtualBox documentation](https://docs.oracle.com/en/virtualization/virtualbox/7.0/user/Introduction.html), [Microsoft Windows evaluation](https://www.microsoft.com/en-us/evalcenter/evaluate-windows-11-enterprise).

## Package contract

- Bundle a reviewed, pinned Python runtime and runtime dependencies, built React assets, a production WSGI server and a reviewed HTTPS frontend/proxy. No Vite or Django development server on customer installs.
- Bundle a dedicated PostgreSQL runtime with its own data directory, service name, loopback port and random credentials. Never discover and reuse another application's cluster merely because PostgreSQL is installed.
- Reserve separate program and persistent-data locations. Restrict secret/data permissions. Preserve customer data during repair, upgrade and ordinary uninstall; data removal requires a separate explicit operation.
- Use an allowlist for package inputs. Exclude development `.env`, databases, logs, test artifacts, source-control metadata and customer data. Include dependency licenses, pinned versions and artifact provenance.
- Verify signed upstream downloads/checksums before packaging. A checksum stored beside an artifact proves consistency only, not publisher authenticity. Never repair an integrity failure by rewriting the expected hash on the customer's machine.
- Preflight OS, privilege, disk, paths, service names and ports before changes. Report conflicts without stopping unrelated processes. Track only installer-owned resources and make interrupted setup resumable.
- Retain Django's non-development security checks: explicit hosts/origin, HTTPS, secure cookies and database TLS. Do not bypass SSL checks to reuse an unrelated database. Certificate trust/renewal for the host and LAN clients needs a tested design.
- No public exposure or automatic broad firewall rules. LAN binding and certificate trust changes need an explicit installation choice and acceptance tests.
- Provide a launcher, protected diagnostics, backup/restore workflow and clear recovery instructions. Do not print credentials in diagnostics or install logs.

The existing application includes Waitress and WhiteNoise runtime dependencies, but these alone do not provide services, frontend routing, HTTPS, backups or a tested installer. Backend requirements currently use version ranges; a reproducible runtime lock must be established and verified before release.

## Current non-VM workflow

1. The customer reported Windows blocking the downloaded checker. At that time, no permission to change Smart App Control had been reported, so the checker was not retried on the customer PC. The unsigned checker remains a developer test tool, not an application installer. The customer supplied read-only built-in Windows command output instead; see the evidence below.
2. Review the JSON output. `INVENTORY_COMPLETE` is not installation approval; `REVIEW_REQUIRED` includes unknown checks and existing services. Never remove software or rewrite checksums to obtain a passing result. Existing PostgreSQL must remain independent.
3. Proposed dedicated ports are HTTPS 8443, backend 18000 and PostgreSQL 55432. These are planning values, not reserved ports or active services. Recheck immediately before any later approved setup. RAM/disk thresholds (8/20 GiB) are planning baselines, not measured production capacity requirements.
4. Continue building the installer with its safety contract above. Agree on LAN hostname, HTTPS trust, backup destination and maintenance window before customer installation. Do not relax production settings to bypass those decisions.
5. A first installation without isolated acceptance evidence is a supervised pilot, not a verified general customer release. It requires review of existing paths/software, a recovery plan, and explicit authorization before changing the customer's system. No business data should be entered until billing and recovery checks pass.

The checker does not detect all portable installations, inspect ACLs, test firewall rules or reserve ports. It deliberately excludes host/user names, service command lines, database names, credentials and configuration contents from its report. Checks that cannot be performed are reported as unknown.

## Deferred isolated test procedure

1. Obtain approval for virtualization installation and confirm guest licensing/edition. Create a clean guest with no host drive shares, no real data, no bridged networking and no port forwarding. Use NAT only for approved prerequisite downloads, then disconnect if not needed.
2. Take a clean VM snapshot. Transfer only the reviewed release artifact into the guest. Never attach the development database or copy development secrets.
3. Test clean install, invalid/unsupported OS, missing privilege, insufficient space, occupied ports and interrupted/retried install. Verify no global Python/Node changes are required.
4. In a separate guest snapshot, create an unrelated synthetic PostgreSQL installation. Verify its service configuration, files and synthetic records remain unchanged through app install, repair, upgrade and uninstall.
5. Exercise login/logout, CSRF, owner isolation, shop settings, catalogue/manual mixed invoices, preview, finalization/idempotency, numbering, payments/reversals/cancellation, history, exports and all print sizes. Use only synthetic records.
6. Restart the guest and test automatic startup, readiness, browser launch, database outage recovery, logs and secret permissions. Run PostgreSQL-specific concurrency checks inside the isolated environment.
7. Verify backup contents by restoring into a separately created test instance. Test failed backup, disk-full behavior and alert visibility. Verify app/configuration/secret recovery separately.
8. Upgrade from the previous test release with synthetic invoices; verify snapshots and amounts remain unchanged. Rehearse failed migration recovery without assuming app rollback reverses the schema.
9. Test removal/repair preserving data. Reinstall and verify retained data. Never perform these tests on the development PC's real application or the customer's shared Dell.
10. Rehearse LAN access with isolated test clients and trusted HTTPS. Verify no database exposure, no direct backend bypass and no certificate warnings. Exact Windows Home and intended client browser testing must pass before offering that supported configuration.

Record actual commands, versions, hashes and outcomes per test; distinguish passed, failed, blocked and untested. A VM snapshot is not a substitute for a verified PostgreSQL backup.

## Evidence today

- Git inspected; pre-existing `README.md` deletion and untracked project work preserved.
- Hardware/environment inventory executed read-only; no services, Windows features or databases changed.
- Runtime requirements and existing architecture, readiness and runbook documents inspected.
- Installer build, VM installation, Windows service lifecycle, customer-host compatibility, LAN TLS and backup/restore acceptance: **not performed**.
- No claim of customer readiness. VirtualBox was declined. Customer read-only output is recorded below; trusted signing and unverified installation/recovery behavior remain blockers.

## Checker verification on 30 October 2026

- `powershell.exe -NoProfile -File customer-tools\Test-HostChecker.ps1`: blocked by execution policy; no tests ran in this attempt.
- `powershell.exe -NoProfile -ExecutionPolicy Bypass -File customer-tools\Test-HostChecker.ps1`: **28 assertions passed**, covering baseline, unknown inventory, unsupported OS/architecture, existing PostgreSQL/app resources, low capacity, occupied ports and denied inventory. This bypass was process-local.
- PowerShell parser checks for both scripts: passed.
- `powershell.exe -NoProfile -ExecutionPolicy Bypass -File customer-tools\Test-VyaparDeskHost.ps1`: ran on the development PC with read-only OS access; exit 2 (`REVIEW_REQUIRED`), because an existing PostgreSQL service was detected. Other inventory checks passed. No databases were contacted or changed.
- Application regression suites, installer/service lifecycle, customer PC inventory and LAN tests: not run as part of this checker-only change. The application source is unchanged.
- `cmd.exe /d /c "echo.| customer-tools\Check-this-PC.cmd"`: launcher executed successfully; preserved expected exit 2 and displayed the review message. This exercised the launcher noninteractively, not by double-clicking Explorer.
- `VyaparDesk-PC-Check-20261030-v1.zip`: built from an explicit three-file allowlist (`Check-this-PC.cmd`, `Test-VyaparDeskHost.ps1`, `CHECK-FIRST.txt`). All archived content hashes matched the originals. SHA256: `CC00917204B038108846BD2D0435E822DF65422F82D1B80680FA53C63ACFBC4D`. This checks integrity, not publisher identity. The archive is only a checker, not the application installer.

See [deployment architecture](deployment-architecture.md), [production readiness](production-readiness.md) and [backup and recovery](backup-and-recovery.md) for application and operational requirements that continue to apply.

## Customer evidence and signing gate (30 October 2026)

User-supplied output, not independently executed by this agent on the customer host:

- Windows 11 Home Single Language x64, build 26200.
- `Get-Service -Name "*postgres*","*vyapardesk*" -ErrorAction SilentlyContinue | Format-Table Name,Status`: returned `postgresql-x64-18 Running`; no VyaparDesk-named service was displayed. Service presence alone says nothing about database ownership or contents.
- `netstat -ano -p tcp | findstr /C:":8443 " /C:":18000 " /C:":55432 "`: no matching output. These ports were not reported in TCP entries then; they are not reserved and must be rechecked.
- Customer disk/memory, paths/ACLs, LAN routing, certificate trust, restart, backup/recovery and actual installation remain unverified.

The downloaded checker was reportedly blocked by Smart App Control. The local `Get-AuthenticodeSignature` check confirms `Test-VyaparDeskHost.ps1` is `NotSigned`; exact customer event details have not been inspected. Microsoft documents trusted code signing as the appropriate publisher route and says there is no individual-app Smart App Control bypass. A ZIP checksum or self-signed local certificate does not establish that distribution trust. A signed outer installer also does not by itself verify every bundled executable/library or all application behavior.

The user confirmed they have no code-signing certificate or signing-service account. No certificate was purchased, signing identity provisioned, account created or system trust changed. Choosing a signing provider requires publisher eligibility/identity and budget decisions. Do not promise acceptance on the customer's device until the final signed artifact and all required runtime paths have been tested there under unchanged protection settings.

Official sources consulted: [Microsoft signing guidance](https://learn.microsoft.com/en-us/windows/apps/develop/smart-app-control/code-signing-for-smart-app-control), [Smart App Control FAQ](https://support.microsoft.com/en-us/windows/security/threat-malware-protection/smart-app-control-frequently-asked-questions). No customer data or source code was sent to these services.

## Internal application payload preparation

New developer-only tools under `customer-tools/`:

- `backend-payload-files.txt`: explicit reviewed application source/migration allowlist (accounts 0001 and billing through 0009). No tests, `.env`, database, logs or runtime directories are copied.
- `build_frontend.mjs`: builds to a new absolute directory, refuses existing output, disables Vite dotenv loading and removes `VITE_*` variables only in the child process. Does not change the checkout environment or running frontend. It uses existing local dependencies and does not upgrade them.
- `build_payload.py`: packages the allowlisted source and fresh frontend assets, rejects links/unsafe paths/unexpected frontend files, refuses existing archives, creates per-file SHA256 metadata and reopens/verifies the archive. It never imports Django or reads a database.
- `test_payload.py`: synthetic tests, retained temporary artifacts, no application database access.

This is an **internal review payload**, not an installer and not for customer transfer. It lacks Python/PostgreSQL runtime distributions, dependency wheels/lock, licenses for bundled dependencies, service supervisor, HTTPS/secret configuration, account provisioning, backup automation and trusted signing. These still need implementation and verification; the payload is not advertised as runnable.

Commands actually executed from `C:\VyaparDesk` unless noted:

| Check | Result |
|---|---|
| `backend\.venv\Scripts\python.exe -m unittest discover -s customer-tools -p test_payload.py -v` | First attempt: all 8 errored during setup because sandbox temporary directories denied writes. Repeated with approved unsandboxed test execution: **8 passed**. Only synthetic temp files were used. |
| `backend\.venv\Scripts\ruff.exe check customer-tools/build_payload.py customer-tools/test_payload.py` | Passed. |
| `npm exec tsc -- --noEmit` (frontend directory) | Passed. |
| `node ..\customer-tools\build_frontend.mjs C:\VyaparDesk\frontend\.codex-build-check-20261030-release-payload1` (frontend directory) | Initial helper attempted the CJS Vite entry and failed `build is not a function`; corrected to the ESM entry. Rerun passed: 49 modules, HTML + CSS + JS emitted. Existing dist preserved. |
| `backend\.venv\Scripts\python.exe customer-tools\build_payload.py --frontend frontend\.codex-build-check-20261030-release-payload1 --output VyaparDesk-INTERNAL-payload-20261030-v1.zip` | Passed; 41 payload files verified against their hashes, plus manifest. |
| `Get-AuthenticodeSignature -LiteralPath customer-tools/Test-VyaparDeskHost.ps1` | `NotSigned`, confirming no publisher signature exists for this checker. |
| `git check-ignore .env` | `.env` remains ignored; contents not read or exposed. |

Internal ZIP SHA256: `EDF1E747FF07FB4138AF10DC849E8B771690912B4C15B7D8F3E46F9705AAC3F7`. The manifest verifies contents, not publisher authenticity. Actual application regression suites, service installation, PostgreSQL concurrency, migrations, recovery and customer runtime tests were **not run in this packaging-only change**. No application code/settings or development database was modified. No Windows features/services were changed, no existing files deleted, and no commit/push/deployment occurred. The pre-existing README deletion is preserved.

## Single-PC serving preparation, 1 November 2026

Implemented developer-side components (not yet included in the old internal ZIP):

- `customer-tools/local-pc.Caddyfile`: HTTPS at localhost:8443 bound to 127.0.0.1 only; no admin listener, automatic port-80 redirect listener, HTTP/3 listener or automatic trust-store installation. API/admin/Django static/health/readiness go to loopback Waitress. Frontend routes use SPA fallback; missing assets stay 404, unsupported frontend methods stay 405. The production frontend directory is supplied separately through `VYAPARDESK_FRONTEND_ROOT` and must contain only reviewed built assets.
- `customer-tools/serve_local.py`: Waitress on 127.0.0.1:18000 only. Requires production settings and the exact localhost origin. Rejects PostgreSQL port 5432, non-loopback hosts, the postgres administrator identity, other database names and endpoint overrides in DSN query options. Proposed dedicated database/role names are `vyapardesk_local`/`vyapardesk_local_app`, port 55432, with TLS required. This validates configuration; it does not prove cluster ownership. It does not initialize a database, migrate, create accounts or install services.
- `customer-tools/test_local_server.py`: mocks application/server startup, verifies settings failures occur before startup and sensitive input is not reflected in error messages.
- `customer-tools/test_local_proxy.py`: bounded loopback-only HTTPS exercise with synthetic frontend/backend, its own retained temp directory and CA. The HTTP client trusts that CA only for this test and ignores outbound proxy settings. Existing occupied ports cause refusal. Only the Caddy child and HTTP server created by the test are stopped afterward.

The actual runtime supervisor still needs to inject protected environment variables. Existing Django production requirements (strong secret, secure cookies, HTTPS/HSTS, private PostgreSQL TLS) remain unchanged. The customer shortcut must open the HTTPS localhost address, not port 18000. A local HTTPS CA and publisher code-signing identity solve different problems; neither requires internet hosting. CA trust setup needs a narrowly scoped, explicitly reviewed installation step, not a browser warning bypass. Any process under the same Windows account can potentially reach loopback services; production-grade protection also depends on Windows account and file permissions, not loopback alone.

### Current test evidence

- `backend\.venv\Scripts\python.exe -m unittest discover -s customer-tools -p test_local_server.py -v`: **3 test methods passed**, including subcases for invalid settings, database identities/endpoints and SSL overrides. No Django/database initialization.
- `backend\.venv\Scripts\ruff.exe check customer-tools/serve_local.py customer-tools/test_local_server.py customer-tools/test_local_proxy.py`: passed.
- Downloaded official Caddy **2.11.7** Windows amd64 archive to the ignored project `tmp/local-pc-validation-20261101/` directory. SHA256 matched official GitHub release metadata: `0a1edc0b799512051c57071ce0e798d3f2cf67dc98171366f1d2b326072e3b06`. Extracted only `caddy.exe`, ran `version`; no installation. Release metadata: `https://api.github.com/repos/caddyserver/caddy/releases/tags/v2.11.7`.
- `caddy.exe adapt --adapter caddyfile --config customer-tools/local-pc.Caddyfile` with a process-local frontend directory: passed. Adapted JSON inspected: one listener `127.0.0.1:8443`, admin disabled, automatic HTTP redirects disabled. Output retained under the ignored validation directory.
- `backend\.venv\Scripts\python.exe customer-tools/test_local_proxy.py --caddy tmp/local-pc-validation-20261101/caddy.exe`: passed, **8 HTTPS assertions**, on two runs (second explicitly excludes outbound proxies). Tests verify trusted local TLS, frontend deep link/no-store, existing and missing assets, method rejection, forwarded-header replacement/removal, and readiness route forwarding to the **synthetic** backend. This is not a real billing/DB readiness or installation test.
- `Get-AuthenticodeSignature -LiteralPath tmp/local-pc-validation-20261101/caddy.exe`: **NotSigned**. Its upstream checksum matched, but this does not establish Windows publisher trust. Do not claim the customer's Smart App Control problem is solved. Review runtime signing/distribution along with the outer installer.
- No existing development processes stopped; test-created processes were stopped. No development DB access, migrations, certificate trust modifications, services installed, firewall changes, commits, pushes or deployment.

### Remaining handoff gates

The user has no signing identity and the customer has reported blocking of downloaded code. Local operation itself does not require purchasing a certificate, but downloaded components must be accepted under unchanged customer protection settings before distribution is called usable. Do not assume a renamed ZIP, manual copy or unsigned vendor executable will be accepted. No paid service has been chosen.

Still unfinished: reviewed portable runtime/dependency bundle and redistribution notices; dedicated TLS-enabled database provisioning with ownership/ACL checks; protected secret generation; service/startup/repair design; first account creation; backup scheduling and verified recovery; actual Windows Home restart/upgrade/uninstall acceptance and runtime trust. The original customer PostgreSQL instance must not be reused or reconfigured. The current components are progress toward a single-PC installer, not an installer or a completed customer handoff.

Technical references: [Caddy global options](https://caddyserver.com/docs/caddyfile/options), [Waitress proxy arguments](https://docs.pylonsproject.org/projects/waitress/en/stable/arguments.html).

## Prerequisite handling and runtime candidate, 1 November 2026

The customer reiterated that installed prerequisites are unknown. Do not turn the presence of the PostgreSQL service into an assumption that all dependencies exist. Target behavior:

| Component | Customer setup policy |
|---|---|
| Python | Bundle an application-local, versioned runtime; never depend on PATH or replace an existing Python installation. |
| Django/Waitress/other Python dependencies | Bundle exact-version, hash-verified Windows wheels in the private runtime; never install globally. |
| Node.js/npm | Build React on the developer machine; neither should be required on the customer PC. |
| PostgreSQL | Provision an independent application-owned cluster/runtime. Do not connect to/reconfigure existing port 5432. |
| HTTPS frontend | Bundle and verify the selected proxy; local CA trust requires explicit setup and testing. |
| Windows runtime libraries | Verify the private runtime's loading on the target. Missing OS/runtime components must produce a clear stop; no assumption of their presence or silent global replacement. |
| Ports/paths | Recheck immediately before installation. Preserve conflicts and failed-attempt directories; never delete unknown files to proceed. |
| Windows application protection | Keep protection enabled; report blocked components. No unsigned release may be described as guaranteed to run. |

The user approved **testing Python 3.14 separately**, not changing global Python or the current development virtual environment. Python.org states that Python 3.12.10 was the last 3.12 release with Windows binary installers; subsequent 3.12 security releases are source-only. Candidate: Python 3.14.10 official Windows x64 embeddable archive, published SHA256 `90905e64a840557d8c1bc4f5b74db3d7ee85e3ffb217611cac1c7813acea4159`. Sources: [Python 3.12 security releases](https://www.python.org/downloads/release/python-31212/), [Python 3.14.10](https://www.python.org/downloads/release/python-31410/). This candidate is not approved for customer use until compatibility and package verification succeed.

Added `runtime-candidate-pins.txt` and separate `runtime-test-pins.txt`, pinning versions actually inspected in the existing environment. Test packages must not ship in the customer runtime. Added `prepare_candidate_wheels.py`: obtains wheel metadata from PyPI, requires the exact pinned version and an unambiguous compatible Windows x64/pure-Python wheel, verifies SHA256, rejects unsafe archive paths/unsupported relocation layouts and refuses an existing output directory. It does not use pip/global installation or import Django. Successful preparation records artifact URLs and hashes in a candidate manifest. A failed/partial directory is retained and is not a distributable package.

`backend\.venv\Scripts\python.exe -m unittest discover -s customer-tools -p test_candidate_wheels.py -v`: **6 passed**, synthetic network mocks only. Ruff on both new Python files: passed.

Backend baseline was rerun with process-only synthetic settings and SQLite tests, never the development database. First invocation mistakenly set DEBUG=false/production redirects: **42 failed, 18 passed, 2 skipped**. Corrected invocation explicitly sets `PYTHON_DOTENV_DISABLED=1`, development test settings, a generated process-only key and `DATABASE_URL=sqlite:///:memory:`: **60 passed, 2 skipped in 60.71 seconds**. The skipped tests require PostgreSQL; this does not establish PostgreSQL concurrency or Python 3.14 behavior. No application security defaults were changed to obtain the result.

Runtime/dependency downloads and Python 3.14 compatibility verification are tracked in the execution record below. No customer installation instructions should present these preparation artifacts as a finished installer.

### Runtime preparation execution record

- Official Python 3.14.10 embeddable ZIP downloaded into `tmp/customer-runtime-py314-20261101/`; SHA256 matched the published value above. Extracted into that folder's `python/` directory. `python.exe --version` returned **Python 3.14.10**; `Get-AuthenticodeSignature` returned **Valid**. No global Python installation/registry/PATH changes.
- A parallel 90-second HttpClient download retry timed out and did not produce a second runtime. The original slower download subsequently completed and was verified.
- Candidate interpreter compiled all **49** backend application/configuration Python source files in memory and imported stdlib `ssl`/`sqlite3` successfully. This is syntax/stdlib verification only, not full application or PostgreSQL compatibility.
- Attempted `backend\.venv\Scripts\python.exe customer-tools/prepare_candidate_wheels.py --pins customer-tools/runtime-candidate-pins.txt --output tmp/customer-runtime-py314-20261101/runtime-dependencies`; it stalled without verified wheel output. An independent HttpClient GET to `https://pypi.org/pypi/Django/5.2.18/json` timed out after 15 seconds. The reason for network unavailability is unconfirmed; do not assume the customer network or firewall is at fault.
- Stopped only the identified downloader child after confirming its virtualenv launcher parent and exact task command. Partial artifacts were preserved. A first attempt to stop it refused because two Python processes matched; inspection established that they were this task's virtualenv launcher and child before the child was stopped. No user/development servers or PostgreSQL services were stopped.
- Added a separate worker with a hard total download deadline (default 180 seconds, maximum 1800) so a slow stream cannot keep future CLI attempts running indefinitely. The worker uses the actual interpreter instead of the virtualenv redirector. The six mocked downloader tests and Ruff passed again. The new real-network deadline path has not yet been exercised end to end.
- Exact corrected baseline command, run in `backend/`: `.venv\Scripts\python.exe -c "import os,secrets,pytest; os.environ.update(PYTHON_DOTENV_DISABLED='1',DJANGO_ENVIRONMENT='development',DJANGO_DEBUG='true',DJANGO_SECRET_KEY=secrets.token_urlsafe(64),DATABASE_URL='sqlite:///:memory:',DJANGO_ALLOWED_HOSTS='localhost,testserver',FRONTEND_ORIGIN='http://localhost:5173'); raise SystemExit(pytest.main(['-q','--maxfail=1']))"` — **60 passed, 2 skipped** on the existing Python 3.12 environment.
- `npm test -- --maxWorkers=1`, run in `frontend/`: **26 tests passed in 5 files**.
- Full Python 3.14 app tests, PostgreSQL tests, runtime dependency completeness, customer prerequisites, installer execution, restart and recovery: **blocked/not performed**, not passed. Test dependencies were not downloaded because the runtime dependency step did not finish.
- No new customer release ZIP was produced. Existing artifacts were retained. Development data, `.env`, global installations, service/firewall/trust settings, and README deletion were preserved. No commits/pushes/deployment.

Next build prerequisite: restore/confirm access from the build environment to PyPI and its official artifact host, then retry in a new output directory and verify wheels before running the full suite under the isolated interpreter. Do not weaken TLS validation or switch to an unreviewed package mirror to bypass download failure. Even successful candidate tests will not by themselves finish database provisioning, service management, signing/trust acceptance or backups.

### Download blocker cleared and candidate tests, 3 November 2026

The user confirmed PyPI opens in their browser. A new bounded HttpClient metadata GET from the build environment returned HTTP 200. No firewall, proxy, TLS or antivirus settings were changed to obtain access; the earlier timeout cause remains unknown.

Executed both commands with the separate `tmp/customer-runtime-py314-20261101/python/python.exe`:

```text
customer-tools/prepare_candidate_wheels.py --pins customer-tools/runtime-candidate-pins.txt --output tmp/customer-runtime-py314-20261101/runtime-dependencies-20261103 --timeout-seconds 180
customer-tools/prepare_candidate_wheels.py --pins customer-tools/runtime-test-pins.txt --output tmp/customer-runtime-py314-20261101/test-dependencies-20261103 --timeout-seconds 180
```

Both completed: **12 runtime wheels and 7 test wheels** downloaded from official PyPI artifact URLs, SHA256-verified, and extracted into new directories. Earlier partial directories preserved. No global installation. Generated `customer-tools/requirements-win-py314-candidate.lock.txt` from the verified runtime manifest, with exact versions and hashes; test dependencies excluded. This is still a candidate-specific Windows x64 lock, not a customer release certification.

For test execution only, saved the candidate interpreter's original `python314._pth` as `python314._pth.before-tests`, then added the two new library directories and the repository backend directory to that candidate's path. This is a **developer test configuration**, not a relocatable runtime to copy to the customer. Global Python, the existing virtualenv and application settings were unchanged.

Import checks passed: Django 5.2.18, psycopg 3.3.6 using its **binary** implementation, pytest 8.4.2. No database connection was made by those checks.

From `backend/`, executed:

```powershell
..\tmp\customer-runtime-py314-20261101\python\python.exe -c "import os,secrets,pytest; os.environ.update(PYTHON_DOTENV_DISABLED='1',DJANGO_ENVIRONMENT='development',DJANGO_DEBUG='true',DJANGO_SECRET_KEY=secrets.token_urlsafe(64),DATABASE_URL='sqlite:///:memory:',DJANGO_ALLOWED_HOSTS='localhost,testserver',FRONTEND_ORIGIN='http://localhost:5173'); raise SystemExit(pytest.main(['-q','--maxfail=1']))"
```

Result on **Python 3.14.10: 60 passed, 2 skipped in 36.79 seconds**. The skipped tests are PostgreSQL-specific; this verifies the SQLite regression suite under the candidate runtime, not PostgreSQL concurrency, customer installation, restart or backups. Frontend tests were not repeated in this follow-up because frontend source/dependencies were unchanged. No new customer ZIP, migrations on development PostgreSQL, services, accounts, purchases, trust changes, commits or pushes. `.env` remains ignored and unread; the README deletion remains intact.

Next implementation/verification target is independent PostgreSQL provisioning and recovery with synthetic data, isolated from the existing cluster. Runtime relocation, process management, browser trust, package acceptance under Smart App Control, first account setup and customer acceptance remain open.

### Approved isolated PostgreSQL drill, 3 November 2026

The user explicitly authorized a separate synthetic cluster on the development PC, with no service registration or changes to existing PostgreSQL. Added `customer-tools/verify_isolated_postgres.py` to perform this drill. The harness refuses an existing output directory, requires a new path below repository `tmp`, refuses port 5432, checks port availability and verifies the connected server's data directory before creating databases. It skips dotenv loading and uses generated process-only application secrets. The test-only initdb password file is retained inside a folder restricted to the current Windows user and SYSTEM; it is not included in source or logs. Never distribute these test artifacts.

The harness uses the existing PostgreSQL **binaries only**; it does not reuse their configured data directory or service. Authentication is SCRAM; this test cluster has **TLS disabled** on loopback. Therefore this is migration/concurrency/recovery evidence, not verification of the proposed customer database TLS/provisioning package.

Command that ultimately passed, from `C:\VyaparDesk`:

```powershell
.\tmp\customer-runtime-py314-20261101\python\python.exe customer-tools/verify_isolated_postgres.py --work tmp/postgres-customer-drill-20261103c --pg-bin 'C:\Program Files\PostgreSQL\18\bin' --port 55441
```

| Check | Actual result |
|---|---|
| Ruff on the new harness | Passed. |
| Dedicated cluster | PostgreSQL **18.6**, localhost **127.0.0.1:55441**, Python **3.14.10**. New data directory `tmp/postgres-customer-drill-20261103c/cluster`. |
| Fresh source DB | Created `vd_drill_source`; `manage.py migrate --noinput` passed, **28 migration records**, custom user `accounts.User`. |
| Django / schema checks | `manage.py check` passed; `manage.py makemigrations --check --dry-run` reported **No changes detected**. |
| PostgreSQL tests | `python -m pytest -c pytest-postgres.ini apps/billing/tests/test_postgres_concurrency.py -q`: **2 passed in 4.52s**, none skipped. Tested concurrent invoice allocation, same-key finalization replay and concurrent overpayment rejection. |
| Synthetic application records | One user/shop, finalized invoice and line, tax breakdown, numbering state, idempotency result, two audit events and a partial payment. Verified remaining balance 88.00 after a 30.00 payment against 118.00. No real customer data. |
| Backup | `pg_dump -Fc -d vd_drill_source -f <new synthetic.dump>` passed; **80,022 bytes**. `pg_restore --list <dump>` passed. |
| Separate restore | Created empty `vd_drill_restore` inside the new test cluster; `pg_restore --exit-on-error --no-owner -d vd_drill_restore <dump>` passed. No overwrite/clean option used. |
| Data verification | Ordered row fingerprints and row counts matched across every accounts/billing table and Django migration history, including saved invoice values and payment data. Empty tables were also compared; this fixture contains no reversals or catalogue entries. |
| Restored application | `manage.py check` and `manage.py migrate --check` passed against the restored database. |
| Shutdown | `pg_ctl -D <exact new cluster path> -m fast -w -t 30 stop` passed. Independent `pg_ctl status` returned **no server running** (expected status 3). |

Backup SHA256: `2b2a24ce073ebebbb4c2dda73b74d5e31a1f9b5d9c8837f00ffe55c2e92b56c9`. Data fingerprint: `c37ef595989b02b60f37eed46cfd556434ae217210943f470e3b2cbebebdaf34`. Redacted command logs and non-secret `result.json` remain in the protected test directory. The concurrency fixture created/dropped only its own synthetic test schemas inside the new source database. The two main test databases and all files were retained.

Two earlier attempts are preserved and are **not** counted as passes:

1. `tmp/postgres-customer-drill-20261103`: Windows initdb rejected `--pwfile=-`. It stopped before initialization. Corrected to a protected, generated test-password file.
2. `tmp/postgres-customer-drill-20261103b`: PostgreSQL started, but inherited output pipes prevented the Python wrapper from observing command completion; startup wrapper timed out after 120 seconds. Stopped only that exact test cluster using pg_ctl. Corrected startup to use DEVNULL handles while PostgreSQL retains its own log. Reran the complete drill in a new directory, not over either earlier attempt.

No development or customer database was connected to, reset, restored over, migrated or deleted. No system PostgreSQL configuration, Windows service, firewall or certificate store was changed. No global Python changes, commits, pushes, deployment or README recreation. This closes the isolated PostgreSQL concurrency and synthetic recovery test gate for the candidate interpreter. It does **not** complete portable PostgreSQL redistribution, customer TLS/ACL setup, automatic startup, scheduled backups, Windows protection acceptance, upgrade/uninstall testing or the customer installer.

### PostgreSQL distribution and Windows trust gate, 3 November 2026

Inspected the installed PostgreSQL 18 runtime read-only to assess a future bundle. `postgres.exe`, `initdb.exe`, `pg_ctl.exe`, `pg_dump.exe`, `pg_restore.exe`, `psql.exe`, `createdb.exe`, `createuser.exe`, `pg_isready.exe`, and `pg_basebackup.exe` all report Authenticode status **NotSigned** in this local installation. The installed `lib/` holds 123 files totalling 35.8 MiB; `share/` holds 13 regular files. This inventory does **not** authorize copying that installation or data. Redistribution rights, clean-artifact provenance, dependent DLLs, licenses/notices, file permissions and Windows protection acceptance are not yet established.

The Caddy validation binary also reported `NotSigned` in the prior check. Python 3.14.10 `python.exe` reports `Valid`, but signing one binary does not confer trust on the rest. Therefore the present bundle candidate would be blocked by a customer policy that rejects these PostgreSQL/Caddy executables. At the time of this runtime inventory, the user had not yet reported customer permission to change Smart App Control. On 3 November 2026, the user subsequently reported that the customer gave permission to disable it. See the approval note below; Windows protection behavior still requires direct verification on the customer PC.

Until that gate is resolved, the device is **not ready for installation**. No end-user prerequisites have been confirmed or installed. The customer-side PostgreSQL service output confirmed an existing service and open-listener snapshot only; do not reuse it. The local candidate test also used plaintext transport on loopback, so it does not verify PostgreSQL TLS. No installer, service, shortcut or backup scheduler has been completed. Do not represent the staged review payload or checker as a runnable product.

### Customer approval regarding Smart App Control, 3 November 2026

The user reports explicit permission from the customer to disable Smart App Control on the customer's PC for this installation. This resolves consent between the user and customer. Windows does not provide an app-specific Smart App Control allow toggle; disabling it changes protection for the device more broadly, not only VyaparDesk. The installer must not change this setting automatically. The customer must decide and make any change directly. Microsoft now documents that recent Windows 11 updates allow re-enabling it through Windows Security, while some older/update states may still require a reset or reinstall; check that PC's current update and settings state before turning it off. Do not promise it is a temporary switch. Customer consent does not itself verify the installer or runtime. See [Microsoft's current Smart App Control FAQ](https://support.microsoft.com/en-us/windows/security/threat-malware-protection/smart-app-control-frequently-asked-questions) and [October 2026 Windows 11 update notes](https://support.microsoft.com/en-us/servicing/os/windows-11/2026/10/kb5127648-windows-11-24h2-25h2-26h2-security-update).

### Official PostgreSQL archive inspection, 3 November 2026

The user reaffirmed PostgreSQL as a requirement. EDB's public PostgreSQL binaries page links its Windows x64 archive for PostgreSQL 18.6 to `https://sbp.enterprisedb.com/getfile.jsp?fileid=1260609`, which redirected over HTTPS to `get.enterprisedb.com/postgresql/postgresql-18.6-5-windows-x64-binaries.zip`. Page says these are archives of files from the EDB installer and are intended for expert users. A HEAD request returned 200, ZIP, 384,620,317 bytes. The archive was downloaded to `tmp/customer-runtime-py314-20261101/postgresql-18.6-windows-x64-binaries-edb.zip`. SHA256 measured locally: `E2246BA91D22345BC3D017586C09EDE52D9DF180B1EEB480F050445F1CAD84E2`. EDB's page did not publish an independent digest in the inspected response; this locally measured hash records transfer consistency but does not authenticate publisher identity.

Read the archive listing without extraction: 22,098 entries total; the proposed minimal top-level `pgsql/bin`, `pgsql/lib`, and `pgsql/share` selection is about 171.7 MiB (3,069 entries before exclusions), including 38 executables. It contains EDB's `server_license.txt` and third-party license notices. PostgreSQL executables in the locally installed copy were unsigned; the downloaded archive's signatures and all transitive DLL requirements have not yet been tested. The archive also contains substantial pgAdmin/StackBuilder material that is not needed for VyaparDesk and should not be bundled. No archive files have been extracted or installed; neither PostgreSQL instance was changed.

Source: [EDB PostgreSQL binaries archive page](https://www.enterprisedb.com/download-postgresql-binaries). The EDB installer documentation says Windows graphical installation requires administrator privileges, while this archive is offered for expert use. If the bundle approach proves impractical, a separate official EDB installer on a distinct data directory/service/port is the fallback; it must still be tested beside the customer's existing PostgreSQL installation.

The EDB archive was extracted safely to `tmp/customer-runtime-py314-20261101/postgresql-minimal-review-20261103/`: 1,609 selected PostgreSQL bin/library/share/server-license entries, 140.6 MiB uncompressed. Archive paths were checked for traversal and only an explicit top-level runtime selection was extracted. No pgAdmin/StackBuilder or live cluster data is staged. All 9 tested CLI programs (`postgres`, `initdb`, `pg_ctl`, `pg_isready`, `pg_dump`, `pg_restore`, `psql`, `createdb`, `createuser`) report version 18.6 and start successfully. `postgres.exe` and `initdb.exe` report `NotSigned`.

Bundled-runtime verification command, from repository root:

```powershell
.\tmp\customer-runtime-py314-20261101\python\python.exe customer-tools/verify_isolated_postgres.py --work tmp/postgres-bundled-pg-customer-drill-20261103 --pg-bin 'C:\VyaparDesk\tmp\customer-runtime-py314-20261101\postgresql-minimal-review-20261103\bin' --port 55442
```

Passed end to end: initdb with SCRAM; start the new cluster on loopback; fresh Django migrations/check/no-drift; **2 PostgreSQL concurrency tests passed**; create synthetic invoice, line, audit/idempotency and partial-payment data; custom-format backup, listing and restore to the second fresh database; record/migration fingerprints match; Django check and migration check on restore; stop the test cluster. No Windows service registration, TLS setup or existing PostgreSQL connection. Result and synthetic artifact paths are in `tmp/postgres-bundled-pg-customer-drill-20261103/result.json`.

### Local customer-runtime preparation update, 3 November 2026

This update records a verification-only iteration. It does not constitute a customer installer or installation approval.

- Repository checks at start: current branch was not changed; existing `README.md` deletion and untracked application/docs/tool work were preserved. No commit, push, deployment, database migration, or development-database connection occurred in this iteration.
- Ports 5173, 8000, 8443, 18000, 55432, 55442, 55447, and 55448 had no listener in the final local snapshot. This is a snapshot only, not a guarantee for a later installation.
- `backend/.venv/Scripts/python.exe -m ruff check ..\customer-tools` — **passed** after formatting two long lines (one in the downloader helper, one in the PostgreSQL drill harness).
- From `backend/`, the complete application suite was run with an in-memory SQLite URL and generated test-only secret: **60 passed, 2 skipped in 154.67s**. The skips are PostgreSQL-only tests; SQLite does not validate row locking or PostgreSQL concurrency.
- Frontend `npm test -- --maxWorkers=1`, with `TEMP` and `TMP` pointed at a new directory under `tmp`: **26 passed in 5 files**. The initial attempt using the sandbox's default temporary directory failed with Windows `EPERM` rename errors; no application test ran in that attempt.
- Frontend `npm run lint` — **passed** (it completed in the same shell sequence as the production build). `npm run build` — **passed**, TypeScript check and Vite production build completed. Vite wrote the generated `frontend/dist` output.
- With explicit test-only environment variables, `manage.py check` — **passed**; `manage.py makemigrations --check --dry-run` against in-memory SQLite — **No changes detected**. No migrations were applied to PostgreSQL.
- Customer-tool tests with `TEMP` and `TMP` redirected to a new ignored `tmp` folder: **17 passed**. The first run without this redirection had 14 temp-directory permission failures caused by the sandbox temp location; it was not an application defect.
- Caddy 2.11.7 internal-CA startup generated localhost certificate files in an isolated `tmp` location. The HTTP request did not complete in this sandbox, so HTTPS serving/trust is **inconclusive**. The first Caddy harness accidentally used a literal storage placeholder and created a generated eight-file directory at the repository root. It was ACL-restricted to the current account and moved intact to `tmp/caddy-literal-storage-20261103a`; private-key values were not read or printed.
- An attempted TLS PostgreSQL drill using Caddy's localhost certificate did **not** complete. PostgreSQL logged that its test server reached “ready to accept connections,” but the bounded external readiness probe could not reach it in this execution environment. The session was stopped and the exact synthetic cluster was confirmed stopped. No SQL query completed and no application data was changed by that probe. This TLS integration is **inconclusive**, not passed. A further 120-second bounded full-drill retry also stalled in `initdb` before producing configuration; its exact test command session was stopped, and the resulting partial synthetic files/password artifact were retained with restricted ACLs. No server from that attempt was started.
- Four initial `initdb` attempts stalled under the restricted shell and left partial test directories/password artifacts retained under `tmp`; none was used as a database. A fifth bounded elevated synthetic run completed `initdb` but PostgreSQL could not open the locally generated Caddy leaf certificate (`Input/output error`). Copying that generated certificate into a separately restricted test folder was denied by the environment. The test server exited before readiness and no SQL ran. These results block verification of PostgreSQL TLS in this environment; they do not verify the customer machine. Task-generated test folders containing generated credentials or local CA material were ACL-restricted to the current Windows account and SYSTEM; no values were displayed. The earlier full PostgreSQL 18.6 concurrency + backup/restore drill remains historical evidence only and was not rerun here.

### Current customer-install status

The old `VyaparDesk-*-20261030-*.zip` files remain retired and must not be used. A new, self-contained single-PC pilot archive is described in the 3 November 2026 addendum below. It bundles the application and its Python, PostgreSQL, and Caddy runtimes so the customer does not have to install those prerequisites separately. The candidate still needs a supervised install and acceptance on the actual customer PC. The customer's existing PostgreSQL service and databases must remain separate and untouched.

### Single-PC package candidate, 3 November 2026

This addendum supersedes the earlier statements that no installable archive or setup scripts existed; the earlier test evidence and limitations remain historical.

- Built `tmp/VyaparDesk-Local-Win11-20261103c.zip` from an explicit source allowlist and pinned runtime archives. It is for one local Windows 11 x64 account and binds HTTPS, Django, and PostgreSQL to localhost only. It is not a LAN package. Archive size: **96,445,385 bytes**. SHA-256: `AF58210AA7C92F59C269F6DE10AE95BD82043D5DCA6DDDEADB3DD3663288C4BA`.
- It includes embedded Python 3.14.10 and runtime wheels, the built React app, PostgreSQL 18.6 binaries with the server license and command-line third-party notices, Caddy 2.11.7, setup/start/stop/backup/release-verification scripts, and first-run instructions. The Python wheel license notices remain in their `.dist-info/licenses` directories; Python's own license file is part of its embedded distribution. The package does not include the development `.env`, Git metadata, real database data, or test data.
- Setup creates a new PostgreSQL data directory under the current Windows user's LocalAppData, uses port 55432 and SCRAM, enables TLS using a localhost certificate, and creates separate migration and application roles. It does not reuse or alter another PostgreSQL service. The application, backend, and database listen only on loopback. Setup requests explicit confirmation before adding its local CA to the current user's Root certificate store; it does not change machine-wide trust, firewall, or Smart App Control settings.
- Setup asks for a first shop-owner login and validates the password without echoing it. No public sign-up endpoint is part of the application. The desktop shortcut starts the local database/backend/proxy and opens `https://localhost:8443/`. The stop script preserves the database. The backup script creates and structurally verifies a PostgreSQL dump; a copy to separate protected storage and a restore drill remain manual.
- Review found and fixed three actual setup defects before this candidate: the app role name check disagreed with the role provisioner; runtime SQL grants were directed to PostgreSQL's default `postgres` database rather than the application database; and scripts incorrectly treated their `customer-tools` subdirectory as the package/install root. The installer now also checks for an existing desktop shortcut before writing files, refuses to run elevated, and clears temporary credential environment variables after provisioning.
- Fresh archive check for candidate `c`: extracted to `tmp/VyaparDesk-Local-Win11-20261103c-extracted`; running `customer-tools/Verify-VyaparDeskRelease.ps1` with no explicit path correctly resolved the package root and passed for **6,434 files**. Bundled runtime import passed (`Django 5.2.18`, `psycopg 3.3.6`); bundled PostgreSQL `postgres`/`initdb` reported 18.6 and Caddy reported 2.11.7. The integrity check ran before any runtime-generated files were added to the extracted test copy. The earlier candidate `b` remains preserved.
- `customer-tools` Ruff checks passed. The targeted installer-tool tests passed: **6 tests** (server configuration/loopback guards and the PostgreSQL database-target/grant regression). All five PowerShell installer/utility scripts parsed in PowerShell. Setup itself was not run on this PC because it would create an installation and alter the current user's certificate trust store.
- A fresh isolated synthetic PostgreSQL 18.6 cluster using the bundled binaries and a generated test certificate chain passed: initdb, TLS connection verification, fresh migrations, Django check, migration drift check, PostgreSQL concurrency suite (**2 passed**), synthetic invoice/payment seed, backup, restore into a separate database, matching application/migration fingerprints, restored Django/migration checks, and clean stop. Test data and files were retained under `tmp/postgres-release-drill-20261103e`; the existing development PostgreSQL service/database was not used. This proves the bundled PostgreSQL/runtime migration/recovery path in isolation, not the customer PC setup or first browser login.
- A separate in-memory SQLite check of the first-owner helper passed. Full app regression evidence from the same preparation run: backend SQLite **60 passed, 2 skipped** (PostgreSQL-only cases); frontend Vitest **26 passed**; frontend lint/build and Django check/migration drift passed. Earlier tests are not a substitute for the customer PC install.
- One initial test invocation failed because the harness used a relative PostgreSQL binary path; the harness now resolves it absolutely. A second failed because the release runtime intentionally has no pytest dependency; the final harness accepts the project's isolated venv for its PostgreSQL-only test runner, and the complete rerun passed. An unprivileged initdb invocation stalled; the explicitly approved isolated run completed. All artifacts from those attempts were retained; no existing database was touched.
- The application scripts' PowerShell parse checks and utility tests do not establish a successful Smart App Control outcome on the customer's PC. The candidate is unsigned. The customer reports permission to disable Smart App Control, but Windows protection behavior must be decided and performed by the customer directly; disabling it is broader than an app exception. A publisher signing identity would be needed to distribute under a trusted publisher path without this limitation. The bundled test did not install its CA into the development user's trust store or launch the full packaged browser stack.
- Do not enter real customer/billing data until the customer's normal-user install succeeds, login/shop setup and synthetic billing smoke tests pass, a backup is copied off the host, and a restore has been verified in a separate test database. The candidate is suitable only for a supervised, synthetic-data pilot on one PC, not general distribution or a claim of production readiness.

### Corrected package after customer HTTPS setup failure, 3 November 2026

The customer ran candidate `20261103c`; release verification passed, then setup stopped at “Local HTTPS setup failed.” Inspection of the exact archive layout and setup script confirmed the defect: the builder stored `local-pc.Caddyfile` under `customer-tools/`, while setup and start expected it at the install root. The Caddy storage environment variable was also not connected to Caddy's storage configuration, so setup's expected certificate paths were not guaranteed. This was a package defect, not a PostgreSQL or password problem. The customer's setup sequence exited before PostgreSQL initialization, shop-owner creation, and importing a certificate into Windows trust. The partial program/data folders and logs must be preserved; candidate `c` must not be rerun.

Candidate `20261103d` fixes both issues: the Caddyfile is placed at the package/install root, and its global `storage file_system` option uses the protected VyaparDesk data path. The corrected Caddyfile passed Caddy 2.11.7 `validate`. In an isolated local test, Caddy created its CA and localhost certificate under the configured temporary storage root and remained running; the HTTPS request itself was blocked by the execution sandbox, so browser/request success is unverified. The package builder passed CRC and SHA-256 verification for all 6,434 files, including the root Caddyfile. Archive size is 96,445,387 bytes; SHA-256 is `9DB029D458E328D6DBB6D039150260D5331A75AFBCF64C706AA66B97C625448A`.

The full v4 package is not required to recover this specific setup. A 3-file hotfix archive, `tmp/VyaparDesk-Caddy-Hotfix-20261103.zip` (3,339 bytes; SHA-256 `9FB08EE9509915712272F515398A385D1EE6E4F5BD5E3E193218BE4C411F7BEA`), applies the corrected root Caddyfile to the original extracted v3 release and updates that folder's integrity manifest. It verifies all original release files first and the patched release afterward. This hotfix was applied and verified, then run a second time to confirm its already-applied path, on a retained copy of the exact v3 stage. The original v3 ZIP and stage were not modified.

For an earlier failure that stopped before importing/trusting a Caddy certificate, the Caddy hotfix instructions above describe a preserve-and-retry process. The later initdb error below happened after certificate trust and requires its specific resume patch instead; do not rename the partial folders for that case. The existing PostgreSQL service was not changed. The old v3 Caddy attempt may have created files under the default roaming Caddy data path; leave them in place.

### Recovery for PostgreSQL bootstrap-password ACL failure, 3 November 2026

The customer applied the Caddy hotfix and retried setup. It reached the certificate trust prompt, then bundled `initdb` failed to read `%LOCALAPPDATA%\VyaparDesk\secrets\bootstrap-password.txt` with `Permission denied`. A local synthetic reproduction confirmed the installer was using `icacls` directory inheritance flags (`(OI)(CI)`) on a file. The corrected approach grants the current Windows user and SYSTEM explicit full control on that one temporary password file. Recovery mode does not recursively reapply ACLs to existing app/data trees. No password value was logged or inspected.

The installer now has a narrowly guarded `-ResumeAfterInitdbPermissionFailure` mode. It requires the exact prior `initdb.log` error, both existing installation folders, no `PG_VERSION`, no completed settings files, an empty PostgreSQL data directory, and no conflicting shortcut or ports. It preserves the existing Caddy data and only updates the installer script before retrying initialization. It refuses to proceed if the database directory shows signs of initialization or contains unexpected data. The user's existing PostgreSQL service is not used.

The first recovery patch attempt safely stopped because the captured `initdb.log` did not contain the exact console error. It made no release or install changes. For the customer who already has release `20261103c` extracted and has received this exact console error, use the v3 small recovery hotfix `tmp/VyaparDesk-Initdb-Recovery-Hotfix-20261103-v3.zip` (9,146 bytes; SHA-256 `B09286A6E813D4B09B29CE19476DB6E383386F9DCA3F8800FEB05926B051512B`) instead of downloading the full release again. It supports only the verified `20261103c` release with the Caddy hotfix. It requires the explicit `-ConfirmConsoleReportedPermissionError` switch because the user has confirmed the console output, then still enforces that the temporary password file exists and no database/settings or non-empty PostgreSQL data directory exists. Extract it separately, apply it to the existing extracted release, and continue only if it verifies 6,435 files. Run the updated setup with both `-ResumeAfterInitdbPermissionFailure` and `-ConfirmConsoleReportedInitdbPermissionFailure` as described in the included instructions. Do not rename or delete the partial folders for this recovery path.

The v3 recovery ZIP and setup script passed PowerShell parsing. The patch script was exercised against a retained copy of the Caddy-patched release with a synthetic log lacking the console error and an explicit confirmation switch; it verified all 6,435 files before and after patching and confirmed its already-applied path. During the customer's resumed attempt, the old file ACL also denied PowerShell's `WriteAllText`, which occurs before the v3 script's ACL repair. Reproduction confirmed that an explicit per-file ACL repair for the current Windows user and SYSTEM restores write access. For this already-extracted v3 package, first run the `icacls.exe` repair on only `%LOCALAPPDATA%\VyaparDesk\secrets\bootstrap-password.txt`, then rerun the same resume command; no ZIP download is needed. The source installer is updated to repair the file ACL before writing its generated password on future packages.

On this development PC, the exact ACL reproduction first failed with the old directory-only ACL, then direct `icacls` repair gave the current user/SYSTEM explicit access and a synthetic overwrite passed. A full initdb rerun under the available PowerShell command harness stalled during initialization after reading the file, so that particular end-to-end initdb check is **inconclusive**; the earlier isolated PostgreSQL release drill is separate historical evidence and does not establish this customer's complete install. The customer must run the recovery once and report the actual outcome. No migration, application database creation, development database change, customer database change, commit, push, or deployment occurred during this correction.
