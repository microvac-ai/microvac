#!/usr/bin/env python3
"""Check a candidate Archify release against the recorded archive and notices."""

import hashlib
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RECORD = ROOT / "server/doc/archify-distribution"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify(path):
    manifest = json.loads((RECORD / "archive-files.json").read_text())
    if digest(path.read_bytes()) != manifest["sha256"]:
        raise ValueError("archive SHA-256 mismatch")
    with zipfile.ZipFile(path) as archive:
        entries = [item for item in archive.infolist() if not item.is_dir()]
        if len({item.filename for item in entries}) != len(entries):
            raise ValueError("duplicate archive path")
        actual = {item.filename: {"path": item.filename, "size": item.file_size,
                                  "sha256": digest(archive.read(item))} for item in entries}
        expected = {item["path"]: item for item in manifest["files"]}
        if len(expected) != len(manifest["files"]) or actual != expected:
            raise ValueError("archive file inventory mismatch")
        if json.loads(archive.read("archify/package.json"))["version"] != "3.3.5":
            raise ValueError("unexpected package version")
        notices = RECORD / "notices"
        required = ["LICENSE", "LICENSE-MIT", "NOTICE", "THIRD_PARTY_NOTICES.md",
                    "assets/JetBrainsMono-OFL.txt", "explainer/vendor/pele/LICENSE",
                    "story/vendor/parse5-LICENSE.txt", "story/vendor/entities-LICENSE.txt",
                    "modules/code-analysis/LICENSE", "modules/code-analysis/NOTICE",
                    "modules/code-analysis/extract/py/upstream/LICENSE.txt",
                    "modules/code-analysis/vendor/LICENSES.txt",
                    "modules/code-analysis/import/vendor/CODEQL-LICENSE.txt",
                    "modules/code-analysis/import/vendor/OASIS-LICENSE.md",
                    "modules/code-analysis/overlay/vendor/THREE-LICENSE.txt"]
        for relative in required:
            name = "archify/" + relative
            if archive.read(name) != (notices / relative).read_bytes():
                raise ValueError(f"notice mismatch: {name}")
    print(f"Verified archive, {len(entries)} files, and preserved notices; not a legal clearance.")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: verify-distribution.py ARCHIVE.zip")
    try:
        verify(Path(sys.argv[1]))
    except (OSError, ValueError, KeyError, zipfile.BadZipFile) as error:
        sys.exit(str(error))
