import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from build_payload import build_payload, safe_file


class PayloadTests(unittest.TestCase):
    def setUp(self):
        # Keep synthetic artifacts for inspection. Never clean existing folders.
        self.root = Path(tempfile.mkdtemp(prefix="vyapardesk-payload-test-"))
        (self.root / "backend").mkdir()
        (self.root / "backend/app.py").write_text("# synthetic application\n")
        (self.root / ".env").write_text("SYNTHETIC_SENTINEL=not-a-secret\n")
        self.front = self.root / "front"
        self.front.mkdir()
        (self.front / "index.html").write_text("<html>synthetic</html>")
        (self.front / "assets").mkdir()
        (self.front / "assets/app.js").write_text("console.log('synthetic')")
        self.allow = self.root / "files.txt"
        self.allow.write_text("backend/app.py\n")
        self.output = self.root / "payload.zip"

    def build(self):
        return build_payload(self.root, self.front, self.allow, self.output)

    def test_payload_excludes_unselected_files_and_has_hashes(self):
        result = self.build()
        self.assertFalse(result["customer_ready"])
        with zipfile.ZipFile(self.output) as archive:
            self.assertNotIn(".env", archive.namelist())
            self.assertNotIn("SYNTHETIC_SENTINEL", str([archive.read(p)
                                                     for p in archive.namelist()]))
            self.assertEqual(json.loads(archive.read("payload-manifest.json")), result)

    def test_output_is_never_overwritten(self):
        self.output.write_bytes(b"keep me")
        with self.assertRaises(FileExistsError):
            self.build()
        self.assertEqual(self.output.read_bytes(), b"keep me")

    def test_missing_file_creates_no_archive(self):
        self.allow.write_text("backend/missing.py\n")
        with self.assertRaises(FileNotFoundError):
            self.build()
        self.assertFalse(self.output.exists())

    def test_traversal_rejected(self):
        for name in ("../file", "C:/file", "/file", "backend\\app.py"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                safe_file(self.root, name)

    def test_duplicates_rejected(self):
        self.allow.write_text("backend/app.py\nbackend/app.py\n")
        with self.assertRaises(ValueError):
            self.build()

    def test_configuration_not_allowed(self):
        self.allow.write_text("backend/.env\n")
        with self.assertRaises(ValueError):
            self.build()

    def test_source_maps_rejected(self):
        (self.front / "assets/app.js.map").write_text("{}")
        with self.assertRaises(ValueError):
            self.build()

    def test_unexpected_frontend_files_rejected(self):
        (self.front / ".env").write_text("synthetic")
        with self.assertRaises(ValueError):
            self.build()


if __name__ == "__main__":
    unittest.main()
