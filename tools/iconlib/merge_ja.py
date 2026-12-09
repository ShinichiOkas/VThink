"""Merge the Japanese icon names (field `ja`) of the icon library into web/icons/catalog.json.

The library's catalog viewer (tools/iconlib/catalog-viewer.html) embeds {file, cat, name, ja, d} for every icon.
Run after tools/make-icon-catalog.ps1 regenerates catalog.json (which only knows the English names):
    .venv\\Scripts\\python tools/iconlib/merge_ja.py
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
html = (ROOT / "tools" / "iconlib" / "catalog-viewer.html").read_text(encoding="utf-8")
ja = {m.group(1): m.group(2) for m in re.finditer(r'\{"file": "([^"]+)", "cat": "[^"]*", "name": "[^"]*", "ja": "([^"]*)"', html)}
cat_path = ROOT / "web" / "icons" / "catalog.json"
cat = json.loads(cat_path.read_text(encoding="utf-8-sig"))
miss = 0
for ic in cat["icons"]:
    if ic["file"] in ja:
        ic["ja"] = ja[ic["file"]]
    else:
        miss += 1
cat_path.write_text(json.dumps(cat, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print(f"{len(cat['icons'])} icons, {len(ja)} names found, {miss} without ja")
