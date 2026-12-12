import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VERIFY = ROOT / "scripts/archify/verify-distribution.py"


class VerificationTest(unittest.TestCase):
    def test_rejects_an_unrecognized_archive(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = Path(directory) / "archive.zip"
            with zipfile.ZipFile(archive, "w") as output:
                output.writestr("archify/package.json", json.dumps({"version": "3.3.5"}))
            result = subprocess.run([sys.executable, str(VERIFY), str(archive)], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("archive SHA-256 mismatch", result.stderr)


if __name__ == "__main__":
    unittest.main()
