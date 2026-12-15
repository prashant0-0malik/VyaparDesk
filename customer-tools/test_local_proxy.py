"""Bounded HTTPS proxy smoke test with synthetic content; never connects to Django/PG."""

import argparse
import json
import os
import socket
import ssl
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import HTTPSHandler, ProxyHandler, Request, build_opener


class SyntheticBackend(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        payload = json.dumps({"synthetic": True,
                              "scheme": self.headers.get("X-Forwarded-Proto"),
                              "forwarded": self.headers.get("Forwarded")}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *_args):
        pass


def main(binary):
    # Fail before starting anything if the proposed test ports are in use.
    for port in (8443, 18000):
        with socket.socket() as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            probe.bind(("127.0.0.1", port))
    workspace = Path(tempfile.mkdtemp(prefix="vyapardesk-synthetic-proxy-"))
    frontend = workspace / "frontend"
    frontend.mkdir()
    (frontend / "index.html").write_text("<html>SYNTHETIC PROXY TEST ONLY</html>")
    (frontend / "assets").mkdir()
    (frontend / "assets/test.js").write_text("/* synthetic */")
    environment = os.environ.copy()
    environment.update({
        "VYAPARDESK_FRONTEND_ROOT": str(frontend),
        "XDG_DATA_HOME": str(workspace / "data"),
        "XDG_CONFIG_HOME": str(workspace / "config"),
    })
    backend = ThreadingHTTPServer(("127.0.0.1", 18000), SyntheticBackend)
    thread = threading.Thread(target=backend.serve_forever, daemon=True)
    thread.start()
    child = None
    try:
        # Retain synthetic diagnostics; do not output their contents automatically.
        with (workspace / "proxy.log").open("x") as log:
            child = subprocess.Popen(
                [str(binary), "run", "--adapter", "caddyfile", "--config",
                 str(Path(__file__).with_name("local-pc.Caddyfile"))],
                env=environment, stdout=log, stderr=log,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            root = workspace / "data/caddy/pki/authorities/local/root.crt"
            deadline = time.monotonic() + 20
            while not root.exists():
                if child.poll() is not None or time.monotonic() > deadline:
                    raise RuntimeError("Isolated proxy did not initialize within 20 seconds")
                time.sleep(0.1)
            context = ssl.create_default_context(cafile=str(root))
            opener = build_opener(ProxyHandler({}), HTTPSHandler(context=context))

            def fetch(path, method="GET", headers=None):
                request = Request("https://localhost:8443" + path,
                                  method=method, headers=headers or {})
                try:
                    return opener.open(request, timeout=3)
                except HTTPError as response:
                    return response

            while True:
                try:
                    with fetch("/dashboard") as response:
                        assert response.status == 200
                        assert b"SYNTHETIC PROXY TEST ONLY" in response.read()
                        assert response.headers["Cache-Control"] == "no-store"
                    break
                except URLError:
                    if time.monotonic() > deadline:
                        raise RuntimeError("HTTPS proxy did not become ready") from None
                    time.sleep(0.1)
            with fetch("/assets/test.js") as response:
                assert response.status == 200
            with fetch("/assets/missing.js") as response:
                assert response.status == 404
            with fetch("/dashboard", method="POST") as response:
                assert response.status == 405
            with fetch("/api/example", headers={
                "X-Forwarded-Proto": "http", "Forwarded": "proto=http",
            }) as response:
                data = json.load(response)
                assert data == {"synthetic": True, "scheme": "https", "forwarded": None}
            with fetch("/ready/") as response:
                assert json.load(response)["synthetic"] is True
            print("PASS: 8 HTTPS proxy assertions; synthetic backend only, no database.")
    finally:
        if child and child.poll() is None:
            child.terminate()  # Only the process created by this test.
            child.wait(timeout=10)
        backend.shutdown()
        backend.server_close()
        thread.join(timeout=5)
    print("Test-owned listeners stopped; synthetic files retained; Windows trust unchanged.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--caddy", type=Path, required=True)
    main(parser.parse_args().caddy.resolve())
