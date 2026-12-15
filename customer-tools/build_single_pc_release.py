"""Build one offline Windows local-PC package; never overwrite prior artifacts."""

import argparse
import hashlib
import json
import shutil
import stat
import zipfile
from pathlib import Path, PurePosixPath

PYTHON_ZIP_SHA256 = "90905e64a840557d8c1bc4f5b74db3d7ee85e3ffb217611cac1c7813acea4159"
POSTGRES_ZIP_SHA256 = "e2246ba91d22345bc3d017586c09ede52d9df180b1eeb480f050445f1cad84e2"
CADDY_ZIP_SHA256 = "0a1edc0b799512051c57071ce0e798d3f2cf67dc98171366f1d2b326072e3b06"


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def contained(root: Path, relative: str) -> Path:
    name = PurePosixPath(relative)
    if (
        not name.parts
        or name.is_absolute()
        or ".." in name.parts
        or "." in name.parts
        or "\\" in relative
        or ":" in relative
    ):
        raise ValueError("Unsafe package input path")
    candidate = root.joinpath(*name.parts)
    for part in (root, *[root.joinpath(*name.parts[:i]) for i in range(1, len(name.parts) + 1)]):
        info = part.lstat()
        if stat.S_ISLNK(info.st_mode) or (
            getattr(info, "st_file_attributes", 0)
            & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 1024)
        ):
            raise ValueError("Linked package inputs are not permitted")
    if not candidate.is_file() or not candidate.resolve().is_relative_to(root.resolve()):
        raise ValueError("Package input must be a regular file under its reviewed root")
    return candidate


def copy_file(source: Path, destination: Path):
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists():
        raise FileExistsError("Package path collision; preserving existing content")
    shutil.copyfile(source, destination)


def copy_tree(source: Path, destination: Path):
    if destination.exists():
        raise FileExistsError("Package directory collision; preserving existing content")
    for path in source.rglob("*"):
        if path.is_symlink() or path.is_junction():
            raise ValueError("Linked runtime files are not permitted")
        if path.is_dir():
            continue
        if "__pycache__" in path.parts or path.suffix == ".pyc":
            continue
        relative = path.relative_to(source)
        copy_file(path, destination / relative)


def manifest_for(stage: Path) -> dict:
    files = []
    for path in sorted(stage.rglob("*")):
        if path.is_symlink() or path.is_junction():
            raise ValueError("Package output contains a link")
        if not path.is_file() or path.name in {"release-manifest.json", "release-sha256.txt"}:
            continue
        relative = path.relative_to(stage).as_posix()
        files.append({"path": relative, "sha256": digest(path)})
    return {
        "product": "VyaparDesk",
        "kind": "single-pc-local-release",
        "release_version": "0.1.0-local",
        "files": files,
    }


def build(
    root: Path, python_zip: Path, postgres_zip: Path, caddy_zip: Path, stage: Path, archive: Path
):
    root, python_zip, postgres_zip, caddy_zip, stage, archive = map(
        Path.resolve, (root, python_zip, postgres_zip, caddy_zip, stage, archive)
    )
    if stage.exists() or archive.exists():
        raise FileExistsError("Build output already exists; choose a new name")
    for path in (python_zip, postgres_zip, caddy_zip):
        if not path.is_file() or not path.is_relative_to(root / "tmp"):
            raise ValueError("Runtime archives must be existing files beneath repository/tmp")
    if (
        digest(python_zip) != PYTHON_ZIP_SHA256
        or digest(postgres_zip) != POSTGRES_ZIP_SHA256
        or digest(caddy_zip) != CADDY_ZIP_SHA256
    ):
        raise ValueError("A runtime archive hash differs from the reviewed artifact")

    stage.mkdir(parents=True, exist_ok=False)
    runtime_python = stage / "runtime" / "python"
    with zipfile.ZipFile(python_zip) as bundle:
        for entry in bundle.infolist():
            name = PurePosixPath(entry.filename)
            if name.is_absolute() or ".." in name.parts or ":" in entry.filename:
                raise ValueError("Unsafe Python runtime archive entry")
            if entry.is_dir():
                continue
            target = runtime_python.joinpath(*name.parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            with bundle.open(entry) as src, target.open("xb") as dst:
                shutil.copyfileobj(src, dst)
    pth = runtime_python / "python314._pth"
    pth.write_text(
        "python314.zip\n.\nLib\\site-packages\n..\\..\\backend\nimport site\n", encoding="ascii"
    )

    library_source = (
        root
        / "tmp"
        / "customer-runtime-py314-20261101"
        / "runtime-dependencies-20261103"
        / "libraries"
    )
    if (
        library_source.is_symlink()
        or not library_source.is_dir()
        or not library_source.resolve().is_relative_to(root.resolve())
    ):
        raise ValueError("Reviewed Python runtime library directory is unavailable")
    copy_tree(library_source, runtime_python / "Lib" / "site-packages")

    allowlist = (
        (root / "customer-tools" / "backend-payload-files.txt")
        .read_text(encoding="utf-8")
        .splitlines()
    )
    for relative in allowlist:
        relative = relative.strip()
        if not relative or relative.startswith("#"):
            continue
        if not relative.startswith("backend/") or not relative.endswith(".py"):
            raise ValueError("Backend allowlist contains an unreviewed path")
        source = contained(root, relative)
        copy_file(source, stage / relative)

    frontend = root / "frontend" / "dist"
    if not (frontend / "index.html").is_file():
        raise ValueError("Frontend production build is missing")
    copy_tree(frontend, stage / "frontend")

    pg_source = (
        root / "tmp" / "customer-runtime-py314-20261101" / "postgresql-minimal-review-20261103"
    )
    if (
        pg_source.is_symlink()
        or not pg_source.is_dir()
        or not pg_source.resolve().is_relative_to(root.resolve())
    ):
        raise ValueError("Reviewed PostgreSQL runtime directory is unavailable")
    for folder in ("bin", "lib", "share"):
        copy_tree(pg_source / folder, stage / "postgresql" / folder)
    copy_file(
        contained(pg_source, "server_license.txt"), stage / "postgresql" / "server_license.txt"
    )
    notices = stage / "licenses" / "POSTGRESQL-THIRD-PARTY-NOTICES.txt"
    notices.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(postgres_zip) as postgres_archive:
        entry = "pgsql/commandlinetools_3rd_party_licenses.txt"
        if entry not in postgres_archive.namelist():
            raise ValueError("Pinned PostgreSQL archive is missing command-line tool notices")
        with postgres_archive.open(entry) as source, notices.open("xb") as destination:
            shutil.copyfileobj(source, destination)

    with zipfile.ZipFile(caddy_zip) as bundle:
        for name in ("caddy.exe", "LICENSE"):
            entry = bundle.getinfo(name)
            target = stage / ("caddy.exe" if name == "caddy.exe" else "licenses/CADDY-LICENSE.txt")
            target.parent.mkdir(parents=True, exist_ok=True)
            with bundle.open(entry) as src, target.open("xb") as dst:
                shutil.copyfileobj(src, dst)

    tools = root / "customer-tools"
    include = (
        "serve_local.py",
        "provision_local_database.py",
        "Setup-VyaparDesk.ps1",
        "Start-VyaparDesk.ps1",
        "Stop-VyaparDesk.ps1",
        "Backup-VyaparDesk.ps1",
        "Verify-VyaparDeskRelease.ps1",
    )
    for name in include:
        copy_file(contained(tools, name), stage / "customer-tools" / name)
    copy_file(contained(tools, "local-pc.Caddyfile"), stage / "local-pc.Caddyfile")

    (stage / "INSTALL.txt").write_text(
        "VyaparDesk single-PC local setup\n\n"
        "Requires 64-bit Windows 11. No Python, Node.js, or PostgreSQL installation is required.\n"
        "1. Extract this archive once into a new folder, for example Downloads\\VyaparDesk.\n"
        "2. Open that folder in File Explorer, right-click its address bar, choose Open in Terminal.\n"
        "3. Run: powershell.exe -NoProfile -ExecutionPolicy Bypass "
        "-File .\\customer-tools\\Setup-VyaparDesk.ps1\n"
        "4. Type INSTALL when prompted. Review the certificate prompt and type TRUST only "
        "if you approve HTTPS trust for this Windows user.\n"
        "5. Choose a login name and a strong password when asked; the password is not displayed.\n"
        "6. Open VyaparDesk from the Desktop shortcut. It uses https://localhost:8443/ on this PC.\n"
        "7. To stop, open PowerShell in the installed folder and run "
        ".\\customer-tools\\Stop-VyaparDesk.ps1. To start again, use the shortcut.\n"
        "8. While running, back up with .\\customer-tools\\Backup-VyaparDesk.ps1. "
        "Copy verified backups to protected separate storage.\n\n"
        "This package binds only to localhost. It does not make the app available to LAN devices.\n"
        "Smart App Control may block unsigned software. Do not bypass a warning unless you "
        "independently trust this release. Disabling Smart App Control is a Windows-wide "
        "security decision and may be difficult to reverse.\n"
        "Do not use this package with real billing data until setup, restore, and customer "
        "acceptance checks are complete.\n",
        encoding="utf-8",
    )

    manifest = manifest_for(stage)
    (stage / "release-manifest.json").write_text(
        json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
    )
    (stage / "release-sha256.txt").write_text(
        "\n".join(f"{entry['sha256']} *{entry['path']}" for entry in manifest["files"]) + "\n",
        encoding="ascii",
    )
    archive.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(archive, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for path in sorted(stage.rglob("*")):
            if path.is_file():
                zf.write(path, path.relative_to(stage).as_posix())
    with zipfile.ZipFile(archive) as zf:
        bad = zf.testzip()
        if bad:
            raise ValueError("Built archive failed CRC verification")
        if "release-manifest.json" not in zf.namelist():
            raise ValueError("Release archive is missing its manifest")
    return manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--python-zip", type=Path, required=True)
    parser.add_argument("--postgres-zip", type=Path, required=True)
    parser.add_argument("--caddy-zip", type=Path, required=True)
    parser.add_argument("--stage", type=Path, required=True)
    parser.add_argument("--archive", type=Path, required=True)
    args = parser.parse_args()
    try:
        result = build(
            args.root, args.python_zip, args.postgres_zip, args.caddy_zip, args.stage, args.archive
        )
        print(f"Package created with {len(result['files'])} integrity-checked files.")
    except (OSError, ValueError, zipfile.BadZipFile) as exc:
        print(f"Package build failed safely: {exc}")
        raise SystemExit(1)
