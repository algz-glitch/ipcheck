"""Build the local tool zip from an explicit list. No data files or local paths."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parent.parent
items = ["local/Start.cmd", "local/verify.cjs", "src/platform-core.js", "README.md"]
items += ["verify-addon/" + name for name in
          ("manifest.json", "popup.css", "popup.html", "popup.js", "probe.js")]
target = root / "IPCheck-Local.zip"
with ZipFile(target, "w") as archive:
    for source in items:
        name = source.split("/", 1)[-1] if source.startswith(("local/", "src/")) else source
        file = ZipInfo(name, (2026, 1, 1, 0, 0, 0))
        file.create_system = 3
        file.external_attr = 0o100644 << 16
        content = (root / source).read_text(encoding="utf-8")
        if name == "verify.cjs":
            content = content.replace("../src/platform-core.js", "./platform-core.js")
        if name.endswith(".cmd"):
            content = content.replace("\n", "\r\n")
        archive.writestr(file, content.encode("utf-8"), compress_type=ZIP_DEFLATED, compresslevel=9)
with ZipFile(target) as archive:
    assert archive.testzip() is None and len(archive.namelist()) == len(items)
    print(target.name, archive.namelist())
