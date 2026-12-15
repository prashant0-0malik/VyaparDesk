import hashlib
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from prepare_candidate_wheels import prepare


class CandidateWheelTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="vyapardesk-wheel-test-"))
        self.pins = self.root / "pins.txt"
        self.pins.write_text("demo==1.0\n")
        self.output = self.root / "new-candidate"

    def run_download(self, member="demo/__init__.py", wrong_hash=False, foreign=False):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr(member, "# synthetic fixture")
        data = stream.getvalue()
        metadata = {"urls": [{"filename": "demo-1.0-py3-none-any.whl",
                              "url": "https://files.pythonhosted.org/demo.whl",
                              "digests": {"sha256": hashlib.sha256(data).hexdigest()}}]}
        if wrong_hash:
            metadata["urls"][0]["digests"]["sha256"] = "0" * 64
        if foreign:
            metadata["urls"][0]["url"] = "https://unapproved.invalid/demo.whl"
        with patch("urllib.request.urlopen", side_effect=[
            io.BytesIO(json.dumps(metadata).encode()), io.BytesIO(data),
        ]):
            prepare(self.pins, self.output)

    def test_hash_verified_and_manifest_written(self):
        self.run_download()
        manifest = json.loads((self.output / "wheel-manifest.json").read_text())
        self.assertTrue(manifest["candidate_only"])
        self.assertTrue((self.output / "libraries/demo/__init__.py").is_file())

    def test_existing_output_preserved(self):
        self.output.mkdir()
        with self.assertRaises(FileExistsError):
            self.run_download()

    def test_bad_hash_never_extracts(self):
        with self.assertRaises(ValueError):
            self.run_download(wrong_hash=True)
        self.assertEqual(list((self.output / "libraries").iterdir()), [])

    def test_foreign_download_origin_rejected(self):
        with self.assertRaises(ValueError):
            self.run_download(foreign=True)

    def test_archive_traversal_rejected(self):
        with self.assertRaises(ValueError):
            self.run_download(member="../outside.py")
        self.assertFalse((self.output / "outside.py").exists())

    def test_relocation_requires_review(self):
        with self.assertRaises(ValueError):
            self.run_download(member="demo.data/purelib/demo.py")


if __name__ == "__main__":
    unittest.main()
