from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


project = Path(__file__).resolve().parents[1]
sources = project / "integration" / "hub-extension"
output = project / "dist" / "ZHN_Hub_Connect.zip"
files = [
    sources / "manifest.json",
    sources / "background.js",
    sources / "pages.js",
    sources / "zhn-bridge.js",
    sources / "tai-hd-hang-loat.js",
    project / "dist" / "centers.mjs",
    project / "dist" / "domain.mjs",
    project / "dist" / "hub-protocol.mjs",
    project / "dist" / "sources.mjs",
]

with ZipFile(output, "w") as archive:
    for path in files:
        info = ZipInfo(path.name)
        archive.writestr(info, path.read_bytes(), compress_type=ZIP_DEFLATED)
