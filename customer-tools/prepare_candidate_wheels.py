"""Download exact PyPI Windows x64 wheels into a NEW candidate directory; no installs."""

import argparse
import hashlib
import json
import re
import subprocess
import sys
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath


def prepare(pins: Path, output: Path):
    output.mkdir(exist_ok=False)
    records = []
    libraries = output / "libraries"
    libraries.mkdir()
    for line in pins.read_text().splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        if not re.fullmatch(r"[A-Za-z0-9_.-]+==[0-9][A-Za-z0-9_.+-]*", line):
            raise ValueError("Invalid exact dependency pin")
        name, version = line.split("==")
        url = f"https://pypi.org/pypi/{name}/{version}/json"
        with urllib.request.urlopen(url, timeout=30) as response:
            metadata = json.load(response)
        wheels = [entry for entry in metadata["urls"] if not entry.get("yanked") and
                  entry["filename"].endswith(("-py3-none-any.whl", "-py2.py3-none-any.whl",
                                             "-cp314-cp314-win_amd64.whl"))]
        if len(wheels) != 1:
            raise ValueError(f"No unambiguous supported wheel for {name}=={version}")
        wheel = wheels[0]
        parsed = urllib.parse.urlsplit(wheel["url"])
        if parsed.scheme != "https" or parsed.hostname != "files.pythonhosted.org":
            raise ValueError("Unexpected wheel download origin")
        filename = wheel["filename"]
        if Path(filename).name != filename or "\\" in filename:
            raise ValueError("Invalid wheel filename")
        with urllib.request.urlopen(wheel["url"], timeout=60) as response:
            data = response.read()
        digest = hashlib.sha256(data).hexdigest()
        if digest != wheel["digests"]["sha256"]:
            raise ValueError("Wheel digest mismatch")
        archive_path = output / filename
        with archive_path.open("xb") as archive_file:
            archive_file.write(data)
        # Wheel layouts needing relocation must be reviewed, not guessed.
        with zipfile.ZipFile(archive_path) as archive:
            for member in archive.infolist():
                relative = PurePosixPath(member.filename)
                if (relative.is_absolute() or ".." in relative.parts
                        or "\\" in member.filename or ":" in member.filename
                        or any(p.endswith(".data") for p in relative.parts)
                        or (member.external_attr >> 16) & 0o170000 == 0o120000):
                    raise ValueError("Unexpected wheel layout; stop for review")
                target = libraries.joinpath(*relative.parts)
                if member.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                else:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with target.open("xb") as stream:
                        stream.write(archive.read(member))
        records.append({"name": name, "version": version, "file": filename,
                        "sha256": digest, "url": wheel["url"]})
        print(f"Verified wheel: {name}=={version}", flush=True)
    with (output / "wheel-manifest.json").open("x") as stream:
        json.dump({"candidate_only": True, "target": "CPython 3.14 Windows x64",
                   "wheels": records}, stream, indent=2)
    print(f"Prepared {len(records)} wheels; no global installation performed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pins", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--timeout-seconds", type=int, default=180)
    parser.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.timeout_seconds < 1 or args.timeout_seconds > 1800:
        parser.error("timeout must be between 1 and 1800 seconds")
    if args.worker:
        prepare(args.pins, args.output)
    else:
        # A socket timeout alone does not bound DNS or a continuously slow stream.
        # Use the actual interpreter, not Windows' venv redirector, so timeout
        # terminates only our own worker instead of leaving an orphan child.
        interpreter = getattr(sys, "_base_executable", sys.executable)
        try:
            result = subprocess.run(
                [interpreter, str(Path(__file__).resolve()), "--worker",
                 "--pins", str(args.pins.resolve()), "--output", str(args.output.resolve())],
                timeout=args.timeout_seconds, check=False,
            )
        except subprocess.TimeoutExpired:
            raise SystemExit(
                "Download deadline exceeded; partial output preserved, not releasable."
            )
        raise SystemExit(result.returncode)
