"""Packs extension/ for the site's download link, and tells the site which version is the newest.
Raise the version in extension/manifest.json and run this after every change to the extension."""
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parent
source = root / "extension"
with ZipFile(root / "docs/balances-update-extension.zip", "w") as archive:
    for file in sorted(f for f in source.rglob("*") if f.is_file()):
        info = ZipInfo("balances-update-extension/" + file.relative_to(source).as_posix(), (2026, 1, 1, 0, 0, 0))
        info.compress_type = ZIP_DEFLATED
        archive.writestr(info, file.read_bytes())
version = json.loads((source / "manifest.json").read_text(encoding="utf-8"))["version"]
(root / "docs/version.js").write_text(f'"use strict";\n// Written by make_zip.py\nconst LATEST = "{version}";\n', encoding="utf-8", newline="\n")
