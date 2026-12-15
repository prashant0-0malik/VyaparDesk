"""Build an internal review payload, never an installer. Does not import Django."""

import argparse
import hashlib
import json
import stat
import zipfile
from pathlib import Path, PurePosixPath


def safe_file(root: Path, relative: str) -> Path:
    name = PurePosixPath(relative)
    if name.is_absolute() or any(p in {"..", "."} for p in name.parts):
        raise ValueError("Unsafe relative input path")
    if "\\" in relative or ":" in relative or not name.parts:
        raise ValueError("Unsafe relative input path")
    candidate = root
    for part in name.parts:
        candidate = candidate / part
        info = candidate.lstat()
        if stat.S_ISLNK(info.st_mode) or (
            getattr(info, "st_file_attributes", 0)
            & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 1024)
        ):
            raise ValueError("Linked inputs are not permitted")
    if not candidate.is_file() or not candidate.resolve().is_relative_to(root.resolve()):
        raise ValueError("Input is not a regular file beneath the source root")
    return candidate


def build_payload(root: Path, frontend: Path, allowlist: Path, output: Path) -> dict:
    if output.exists():
        raise FileExistsError("Output already exists; existing work is preserved")
    names = [line.strip() for line in allowlist.read_text().splitlines()
             if line.strip() and not line.startswith("#")]
    if not names or len(set(names)) != len(names):
        raise ValueError("Empty or duplicate allowlist")
    files = {}
    for name in names:
        if not (name.startswith("backend/") and name.endswith(".py")):
            raise ValueError("Only reviewed backend Python sources are permitted")
        if any(part.startswith(".") or part in {"tests", "__pycache__"}
               for part in PurePosixPath(name).parts):
            raise ValueError("Hidden files and test directories are not permitted")
        files[name] = safe_file(root, name).read_bytes()

    safe_file(frontend, "index.html")
    # Vite's output is supplied from a fresh, env-disabled build directory.
    for path in sorted(frontend.rglob("*")):
        relative = path.relative_to(frontend).as_posix()
        if path.is_symlink() or path.is_junction():
            raise ValueError("Linked frontend input is not permitted")
        if path.is_dir():
            continue
        if relative != "index.html" and not (
            relative.startswith("assets/") and path.suffix in {".js", ".css"}
        ):
            raise ValueError("Unexpected frontend build file; review before packaging")
        files[f"frontend/{relative}"] = safe_file(frontend, relative).read_bytes()
    files["PAYLOAD-NOT-INSTALLER.txt"] = (
        "Internal review payload only. No Python/PostgreSQL runtime, dependencies, "
        "service manager, TLS configuration, signing or installer is included. "
        "Do not distribute this as an installable release.\n"
    ).encode()
    manifest = {
        "format": 1,
        "kind": "internal-review-payload",
        "customer_ready": False,
        "files": {name: hashlib.sha256(data).hexdigest()
                  for name, data in sorted(files.items())},
    }
    # Exclusive creation preserves prior artifacts even if a collision occurs.
    with zipfile.ZipFile(output, "x", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in sorted(files.items()):
            archive.writestr(name, data)
        archive.writestr("payload-manifest.json", json.dumps(manifest, indent=2) + "\n")
    with zipfile.ZipFile(output) as archive:
        if set(archive.namelist()) != set(files) | {"payload-manifest.json"}:
            raise ValueError("Unexpected archive entries")
        for name, expected in manifest["files"].items():
            if hashlib.sha256(archive.read(name)).hexdigest() != expected:
                raise ValueError("Archive content verification failed")
    return manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frontend", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    source_root = Path(__file__).resolve().parents[1]
    try:
        result = build_payload(source_root, args.frontend,
                               Path(__file__).with_name("backend-payload-files.txt"),
                               args.output)
    except (OSError, ValueError, zipfile.BadZipFile):
        raise SystemExit("Payload build failed. Inputs/output need review; no installer produced.")
    print(f"Verified {len(result['files'])} payload files. NOT an installer.")
