"""Tiny real Office files for the thumbnail e2e, made without any Office library.

docx / xlsx: a minimal hand-written OOXML zip.  pptx: made by the PowerPoint installed on this PC
(tests/e2e/make_office_fixtures.ps1), or None when there is none.
"""
import io
import subprocess
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CT = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'


def _zip(files):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        for name, text in files:
            z.writestr(name, text)
    return b.getvalue()


def docx_bytes(title="VThink DOCX thumbnail"):
    return _zip([
        ("[Content_Types].xml", CT + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
         '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
         '<Default Extension="xml" ContentType="application/xml"/>'
         '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
        ("_rels/.rels", CT + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
         '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
        ("word/document.xml", CT + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
         f'<w:p><w:r><w:rPr><w:b/><w:sz w:val="56"/></w:rPr><w:t>{title}</w:t></w:r></w:p>'
         '<w:p><w:r><w:t>Second line of the document. Lorem ipsum dolor sit amet.</w:t></w:r></w:p>'
         '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>'
         '</w:body></w:document>'),
    ])


def xlsx_bytes(tag=""):
    rows = ""
    for r in range(1, 6):
        cells = "".join(f'<c r="{"ABCD"[c]}{r}" t="inlineStr"><is><t>{tag}R{r} C{c + 1}</t></is></c>' for c in range(4))
        rows += f'<row r="{r}">{cells}</row>'
    return _zip([
        ("[Content_Types].xml", CT + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
         '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
         '<Default Extension="xml" ContentType="application/xml"/>'
         '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
         '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
        ("_rels/.rels", CT + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
         '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
        ("xl/workbook.xml", CT + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
         '<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
        ("xl/_rels/workbook.xml.rels", CT + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
         '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
        ("xl/worksheets/sheet1.xml", CT + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + rows + '</sheetData></worksheet>'),
    ])


def pptx_bytes(tmp_dir):
    """A real PPTX from the PowerPoint on this PC, or None (no PowerPoint / it failed)."""
    out = Path(tmp_dir) / "sample.pptx"
    try:
        r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
                            str(ROOT / "tests" / "e2e" / "make_office_fixtures.ps1"), "-Out", str(out)],
                           capture_output=True, timeout=120, stdin=subprocess.DEVNULL)
    except Exception:
        return None
    return out.read_bytes() if r.returncode == 0 and out.exists() else None
